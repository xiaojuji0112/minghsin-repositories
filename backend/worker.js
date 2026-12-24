// 明新工務所 API
// Balances are always computed from the transaction ledger, never stored.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
  "Access-Control-Max-Age": "86400",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...CORS },
  });
}
const err = (msg, status = 400) => json({ error: msg }, status);

function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256(text) {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
async function hashPassword(password, saltHex) {
  const salt = Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, key, 256);
  return hex(bits);
}
function randomHex(bytes) {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)).buffer);
}
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function getSetting(db, key) {
  const row = await db.prepare("SELECT value FROM settings WHERE key=?").bind(key).first();
  return row ? row.value : null;
}
async function setSetting(db, key, value) {
  await db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .bind(key, value).run();
}

async function authContext(req, db) {
  const auth = req.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return null;
  const row = await db.prepare(
    "SELECT expires_at, account_id, username, role FROM sessions WHERE token_hash=?")
    .bind(await sha256(token)).first();
  if (!row || row.expires_at <= Date.now()) return null;
  // Sessions issued before accounts existed are the original admin.
  return { accountId: row.account_id, username: row.username || "admin",
           role: row.role || "admin" };
}

async function rateLimited(db, ip) {
  const since = Date.now() - 10 * 60 * 1000;
  const row = await db.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE ip=? AND ts>?")
    .bind(ip, since).first();
  return row.n >= 10;
}
async function recordAttempt(db, ip) {
  await db.prepare("INSERT INTO login_attempts(ip,ts) VALUES(?,?)").bind(ip, Date.now()).run();
  await db.prepare("DELETE FROM login_attempts WHERE ts<?").bind(Date.now() - 24 * 3600 * 1000).run();
}

async function issueSession(db, account = null) {
  const token = randomHex(32);
  const now = Date.now();
  await db.prepare(
    "INSERT INTO sessions(token_hash,expires_at,created_at,account_id,username,role) VALUES(?,?,?,?,?,?)")
    .bind(await sha256(token), now + 30 * 24 * 3600 * 1000, now,
          account ? account.id : null, account ? account.username : "admin",
          account ? account.role : "admin").run();
  await db.prepare("DELETE FROM sessions WHERE expires_at<?").bind(now).run();
  return token;
}

function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || "")) return false;
  const d = new Date(s + "T00:00:00Z");
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}
function validAmount(n) {
  return Number.isInteger(n) && n !== 0 && Math.abs(n) <= 1000000;
}
function validClaimMonth(v) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(v || "") ? v : null;
}
function cleanText(s, max) {
  return String(s ?? "").trim().slice(0, max);
}

async function audit(db, actor, action, target, detail) {
  try {
    await db.prepare("INSERT INTO audit_log(actor,action,target,detail) VALUES(?,?,?,?)")
      .bind(actor, action, target, detail).run();
  } catch (e) { /* audit must never break the main action */ }
}

async function state(db, me = null) {
  const people = (await db.prepare(
    `SELECT p.id, p.name, p.sort, p.active, p.avatar,
            COALESCE(SUM(t.amount),0) AS balance,
            COUNT(t.id) AS tx_count
     FROM people p LEFT JOIN transactions t ON t.person_id=p.id
     GROUP BY p.id ORDER BY p.sort, p.id`).all()).results;
  const txs = (await db.prepare(
    "SELECT id, person_id, date, amount, note FROM transactions ORDER BY date, id").all()).results;
  const claims = (await db.prepare(
    "SELECT id, person_id, date, detail, amount, proof_given, claimed, created_by, voucher FROM claims ORDER BY date DESC, id DESC").all()).results;
  const announcements = (await db.prepare(
    "SELECT id, title, body, author, category, views, images, created_at, updated_at FROM announcements ORDER BY id DESC").all()).results;
  const annComments = me ? (await db.prepare(
    "SELECT id, ann_id, author, body, image, created_at FROM ann_comments ORDER BY id").all()).results : [];
  // Contacts contain phone numbers: only logged-in users receive them.
  const contacts = me ? (await db.prepare(
    "SELECT id, name, phone, title, note, category, person, landline FROM contacts ORDER BY category, sort, id").all()).results : [];
  const setupRequired = !(await getSetting(db, "admin_password_hash"));
  const events = me ? (await db.prepare(
    "SELECT id, date, title, note, category, author, people FROM events ORDER BY date, id").all()).results : [];
  const auditLog = []; // 操作紀錄改點進去才載入（/api/audit），進站不抓
  const todos = me ? (await db.prepare(
    "SELECT id, title, note, due, author FROM todos ORDER BY due, id").all()).results : [];
  const todoAssignees = me ? (await db.prepare(
    "SELECT todo_id, username, status FROM todo_assignees ORDER BY todo_id, username").all()).results : [];
  const fundClaims = me && me.role === "admin" ? (await db.prepare(
    "SELECT id, date, person, detail, amount, proof, status, author, voucher, source_claim_id, claim_month, calc_tax FROM fund_claims ORDER BY date DESC, id DESC").all()).results : [];
  const assetItems = me ? (await db.prepare(
    "SELECT id, category, name, brand, model, spec, photos, note, author FROM asset_items ORDER BY category, id").all()).results : [];
  const assetUnits = me ? (await db.prepare(
    "SELECT id, item_id, code, name, brand, model, spec, photos, keeper, status, note FROM asset_units ORDER BY id").all()).results : [];
  const assetLogs = me ? (await db.prepare(
    "SELECT id, unit_id, type, reason, photo, cost, date, author, created_at FROM asset_logs ORDER BY id DESC LIMIT 500").all()).results : [];
  const accountNames = me ? (await db.prepare(
    "SELECT username FROM accounts WHERE username <> 'admin' ORDER BY id").all()).results.map((r) => r.username) : [];
  const pettyFund = me && me.role === "admin" ? Number(await getSetting(db, "petty_fund") || 0) : 0;
  const lastMonthClaim = me && me.role === "admin" ? Number(await getSetting(db, "last_month_claim") || 0) : 0;
  let fundMonths = [];
  if (me && me.role === "admin") {
    try { fundMonths = JSON.parse(await getSetting(db, "fund_months") || "[]").filter((m) => validClaimMonth(m)); } catch (e) { fundMonths = []; }
  }
  return { people, transactions: txs, claims, announcements, ann_comments: annComments, contacts, events, todos, todo_assignees: todoAssignees, fund_claims: fundClaims, asset_items: assetItems, asset_units: assetUnits, asset_logs: assetLogs, petty_fund: pettyFund, last_month_claim: lastMonthClaim, fund_months: fundMonths, audit_log: auditLog, setup_required: setupRequired, account_names: accountNames, me };
}

export default {
  async fetch(req, env, ctx) {
    const db = env.DB;
    const url = new URL(req.url);
    const path = url.pathname;
    const ip = req.headers.get("CF-Connecting-IP") || "unknown";
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });

    try {
      if (path === "/health") return json({ ok: true });
      if (path === "/api/state" && req.method === "GET") {
        const me = await authContext(req, db);
        // Whole site is login-only; setup screen is the only exception.
        if (!me && (await getSetting(db, "admin_password_hash")))
          return err("需要登入", 401);
        return json(await state(db, me));
      }

      if (path === "/api/version" && req.method === "GET") {
        const me = await authContext(req, db);
        if (!me) return err("需要登入", 401);
        const r = await db.prepare(`SELECT
          (SELECT COUNT(*)||'-'||COALESCE(MAX(id),0)||'-'||COALESCE(SUM(LENGTH(name)),0)||'-'||COALESCE(SUM(LENGTH(COALESCE(avatar,''))),0) FROM people) a,
          (SELECT COUNT(*)||'-'||COALESCE(MAX(id),0)||'-'||COALESCE(SUM(amount),0) FROM transactions) b,
          (SELECT COUNT(*)||'-'||COALESCE(MAX(id),0)||'-'||COALESCE(SUM(amount),0)||'-'||COALESCE(SUM(claimed),0)||'-'||COALESCE(SUM(proof_given),0) FROM claims) c,
          (SELECT COUNT(*)||'-'||COALESCE(MAX(id),0)||'-'||COALESCE(SUM(LENGTH(title)+LENGTH(COALESCE(body,''))+LENGTH(COALESCE(images,''))),0) FROM announcements) d,
          (SELECT COUNT(*)||'-'||COALESCE(MAX(id),0)||'-'||COALESCE(SUM(LENGTH(body)+LENGTH(COALESCE(image,''))),0) FROM ann_comments) e,
          (SELECT COUNT(*)||'-'||COALESCE(MAX(id),0)||'-'||COALESCE(SUM(LENGTH(name)+LENGTH(COALESCE(phone,''))),0) FROM contacts) f,
          (SELECT COUNT(*)||'-'||COALESCE(MAX(id),0)||'-'||COALESCE(SUM(LENGTH(title)),0) FROM events) g,
          (SELECT COUNT(*)||'-'||COALESCE(MAX(id),0) FROM todos) h,
          (SELECT COUNT(*)||'-'||COALESCE(SUM(status),0) FROM todo_assignees) i,
          (SELECT COUNT(*)||'-'||COALESCE(MAX(id),0)||'-'||COALESCE(SUM(amount),0)||'-'||COALESCE(SUM(status),0) FROM fund_claims) j,
          (SELECT COUNT(*)||'-'||COALESCE(MAX(id),0) FROM asset_items) k,
          (SELECT COUNT(*)||'-'||COALESCE(MAX(id),0)||'-'||COALESCE(SUM(LENGTH(COALESCE(photos,''))),0) FROM asset_units) l,
          (SELECT COUNT(*)||'-'||COALESCE(MAX(id),0) FROM asset_logs) m,
          (SELECT COALESCE(GROUP_CONCAT(key||'='||value,';'),'') FROM settings WHERE key IN ('petty_fund','last_month_claim','fund_months')) n,
          (SELECT COUNT(*)||'-'||COALESCE(MAX(id),0) FROM accounts) o`).first();
        return json({ version: Object.values(r).join("|") });
      }
      if (path === "/api/audit" && req.method === "GET") {
        const me = await authContext(req, db);
        if (!me || me.role !== "admin") return err("需要管理員權限", 403);
        const rows = (await db.prepare(
          "SELECT id, actor, action, target, detail, created_at FROM audit_log ORDER BY id DESC LIMIT 200").all()).results;
        return json({ audit_log: rows });
      }
      if (path === "/api/setup" && req.method === "POST") {
        if (await getSetting(db, "admin_password_hash")) return err("管理員密碼已設定", 409);
        if (await rateLimited(db, ip)) return err("嘗試次數過多，請 10 分鐘後再試", 429);
        const body = await req.json().catch(() => ({}));
        const expected = await getSetting(db, "setup_code_hash");
        const code = cleanText(body.code, 64);
        if (!expected || !timingSafeEqual(await sha256(code), expected)) {
          await recordAttempt(db, ip);
          return err("設定碼不正確", 401);
        }
        const password = String(body.password ?? "");
        if (password.length < 6 || password.length > 72) return err("密碼需 6–72 個字元");
        const salt = randomHex(16);
        await setSetting(db, "admin_password_salt", salt);
        await setSetting(db, "admin_password_hash", await hashPassword(password, salt));
        await db.prepare("DELETE FROM settings WHERE key='setup_code_hash'").run();
        return json({ ok: true, token: await issueSession(db) });
      }

      if (path === "/api/login" && req.method === "POST") {
        if (await rateLimited(db, ip)) return err("嘗試次數過多，請 10 分鐘後再試", 429);
        const body = await req.json().catch(() => ({}));
        const username = cleanText(body.username, 40) || "admin";
        const account = await db.prepare(
          "SELECT id, username, password_hash, salt, role FROM accounts WHERE username=?")
          .bind(username).first();
        if (!account) {
          await recordAttempt(db, ip);
          return err("帳號或密碼不正確", 401);
        }
        const candidate = await hashPassword(String(body.password ?? ""), account.salt);
        if (!timingSafeEqual(candidate, account.password_hash)) {
          await recordAttempt(db, ip);
          return err("帳號或密碼不正確", 401);
        }
        await db.prepare("UPDATE accounts SET last_login_at=? WHERE id=?")
          .bind(Date.now(), account.id).run();
        return json({ ok: true, token: await issueSession(db, account),
                      username: account.username, role: account.role });
      }

      // Everything below needs a login. Meal/board/accounts are admin-only;
      // employees may only add petty-cash claims and tick proof-given.
      const me = await authContext(req, db);
      if (!me) return err("需要登入", 401);
      const isAdminUser = me.role === "admin";
      const adminOnly = () => err("只有管理員可以操作", 403);

      if (path === "/api/push-subscribe" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const endpoint = String(body.endpoint || "");
        const p256dh = String(body.keys?.p256dh || "");
        const auth = String(body.keys?.auth || "");
        if (!endpoint.startsWith("https://") || !p256dh || !auth) return err("訂閱資料不正確");
        await db.prepare(
          "INSERT INTO push_subs(username,endpoint,p256dh,auth) VALUES(?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET username=excluded.username, p256dh=excluded.p256dh, auth=excluded.auth")
          .bind(me.username, endpoint.slice(0, 1000), p256dh.slice(0, 200), auth.slice(0, 100)).run();
        return json({ ok: true });
      }
      if (path === "/api/logout" && req.method === "POST") {
        const token = (req.headers.get("Authorization") || "").slice(7);
        await db.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(token)).run();
        return json({ ok: true });
      }

      if (path === "/api/change-password" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const account = await db.prepare(
          "SELECT id, username, password_hash, salt, role FROM accounts WHERE username=?")
          .bind(me.username).first();
        if (!account) return err("找不到帳號", 404);
        if (!timingSafeEqual(await hashPassword(String(body.old_password ?? ""), account.salt),
                             account.password_hash))
          return err("目前密碼不正確", 401);
        const password = String(body.new_password ?? "");
        if (password.length < 6 || password.length > 72) return err("新密碼需 6–72 個字元");
        const newSalt = randomHex(16);
        const newHash = await hashPassword(password, newSalt);
        await db.prepare("UPDATE accounts SET password_hash=?, salt=? WHERE id=?")
          .bind(newHash, newSalt, account.id).run();
        if (account.username === "admin") {
          await setSetting(db, "admin_password_salt", newSalt);
          await setSetting(db, "admin_password_hash", newHash);
        }
        await db.prepare("DELETE FROM sessions WHERE username=?").bind(me.username).run();
        return json({ ok: true, token: await issueSession(db, account),
                      username: account.username, role: account.role });
      }

      // Account management （後台設定）: admin only.
      if (path === "/api/accounts" && req.method === "GET") {
        if (!isAdminUser) return adminOnly();
        const rows = (await db.prepare(
          "SELECT id, username, role, created_at, last_login_at FROM accounts ORDER BY id").all()).results;
        return json({ accounts: rows });
      }
      if (path === "/api/accounts" && req.method === "POST") {
        if (!isAdminUser) return adminOnly();
        const body = await req.json().catch(() => ({}));
        const username = cleanText(body.username, 40);
        const password = String(body.password ?? "");
        const role = body.role === "admin" ? "admin" : "employee";
        if (!username || /[<>&"'\s]/.test(username)) return err("帳號不正確");
        if (password.length < 6 || password.length > 72) return err("密碼需 6–72 個字元");
        const salt = randomHex(16);
        try {
          const r = await db.prepare(
            "INSERT INTO accounts(username,password_hash,salt,role) VALUES(?,?,?,?)")
            .bind(username, await hashPassword(password, salt), salt, role).run();
          return json({ ok: true, id: r.meta.last_row_id });
        } catch (e) { return String(e).includes("UNIQUE") ? err("已有相同帳號", 409) : err("新增失敗，資料庫寫入額度可能已用完，請明天再試", 503); }
      }
      const accountMatch = path.match(/^\/api\/accounts\/(\d+)$/);
      if (accountMatch && req.method === "PUT") {
        if (!isAdminUser) return adminOnly();
        const body = await req.json().catch(() => ({}));
        const target = await db.prepare("SELECT id, username, role FROM accounts WHERE id=?")
          .bind(Number(accountMatch[1])).first();
        if (!target) return err("找不到帳號", 404);
        const role = body.role === "admin" ? "admin" : body.role === "employee" ? "employee" : target.role;
        if (target.role === "admin" && role !== "admin") {
          const admins = await db.prepare(
            "SELECT COUNT(*) AS n FROM accounts WHERE role='admin'").first();
          if (admins.n <= 1) return err("至少要保留一個管理員帳號");
        }
        const password = String(body.password ?? "");
        if (password) {
          if (password.length < 6 || password.length > 72) return err("密碼需 6–72 個字元");
          const salt = randomHex(16);
          const hash = await hashPassword(password, salt);
          await db.prepare("UPDATE accounts SET role=?, password_hash=?, salt=? WHERE id=?")
            .bind(role, hash, salt, target.id).run();
          if (target.username === "admin") {
            await setSetting(db, "admin_password_salt", salt);
            await setSetting(db, "admin_password_hash", hash);
          }
          await db.prepare("DELETE FROM sessions WHERE username=? AND token_hash<>?")
            .bind(target.username, await sha256((req.headers.get("Authorization") || "").slice(7))).run();
        } else {
          await db.prepare("UPDATE accounts SET role=? WHERE id=?").bind(role, target.id).run();
        }
        await db.prepare("UPDATE sessions SET role=? WHERE username=?").bind(role, target.username).run();
        return json({ ok: true });
      }
      if (accountMatch && req.method === "DELETE") {
        if (!isAdminUser) return adminOnly();
        const target = await db.prepare("SELECT id, username, role FROM accounts WHERE id=?")
          .bind(Number(accountMatch[1])).first();
        if (!target) return err("找不到帳號", 404);
        if (target.username === me.username) return err("不能刪除自己目前登入的帳號");
        if (target.role === "admin") {
          const admins = await db.prepare(
            "SELECT COUNT(*) AS n FROM accounts WHERE role='admin'").first();
          if (admins.n <= 1) return err("至少要保留一個管理員帳號");
        }
        await db.prepare("DELETE FROM accounts WHERE id=?").bind(target.id).run();
        await db.prepare("DELETE FROM sessions WHERE username=?").bind(target.username).run();
        return json({ ok: true });
      }

      if (path === "/api/people" && req.method === "POST") {
        if (!isAdminUser) return adminOnly();
        const body = await req.json().catch(() => ({}));
        const name = cleanText(body.name, 30);
        if (!name || /[<>&"']/.test(name)) return err("名稱不正確");
        const row = await db.prepare("SELECT COALESCE(MAX(sort),0)+1 AS s FROM people").first();
        try {
          const r = await db.prepare("INSERT INTO people(name,sort) VALUES(?,?)").bind(name, row.s).run();
          return json({ ok: true, id: r.meta.last_row_id });
        } catch (e) { return String(e).includes("UNIQUE") ? err("已有同名人員", 409) : err("新增失敗，資料庫寫入額度可能已用完，請明天再試", 503); }
      }

      const personMatch = path.match(/^\/api\/people\/(\d+)$/);
      if (personMatch && req.method === "PUT") {
        if (!isAdminUser) return adminOnly();
        const body = await req.json().catch(() => ({}));
        const name = cleanText(body.name, 30);
        if (!name || /[<>&"']/.test(name)) return err("名稱不正確");
        const old = await db.prepare("SELECT name FROM people WHERE id=?")
          .bind(Number(personMatch[1])).first();
        if (!old) return err("找不到這個人", 404);
        const avatar = typeof body.avatar === "string" ? body.avatar : null;
        if (avatar !== null && avatar !== "" &&
            (!avatar.startsWith("data:image/") || avatar.length > 300000))
          return err("頭像圖片太大或格式不正確");
        try {
          if (avatar !== null)
            await db.prepare("UPDATE people SET name=?, active=?, avatar=? WHERE id=?")
              .bind(name, body.active === false ? 0 : 1, avatar, Number(personMatch[1])).run();
          else
            await db.prepare("UPDATE people SET name=?, active=? WHERE id=?")
              .bind(name, body.active === false ? 0 : 1, Number(personMatch[1])).run();
        } catch (e) { return String(e).includes("UNIQUE") ? err("已有同名人員", 409) : err("修改失敗，資料庫寫入額度可能已用完，請明天再試", 503); }
        if (old.name !== name) {
          // Keep account, sessions, claim author and office contact in sync.
          await db.prepare("UPDATE accounts SET username=? WHERE username=?").bind(name, old.name).run();
          await db.prepare("UPDATE sessions SET username=? WHERE username=?").bind(name, old.name).run();
          await db.prepare("UPDATE claims SET created_by=? WHERE created_by=?").bind(name, old.name).run();
          await db.prepare("UPDATE contacts SET name=? WHERE category='office' AND name=?").bind(name, old.name).run();
          await audit(db, me.username, "修改人員名字", old.name, `${old.name}→${name}`);
        }
        return json({ ok: true });
      }
      if (personMatch && req.method === "DELETE") {
        if (!isAdminUser) return adminOnly();
        const old = await db.prepare("SELECT name FROM people WHERE id=?")
          .bind(Number(personMatch[1])).first();
        if (!old) return err("找不到這個人", 404);
        await db.prepare("DELETE FROM transactions WHERE person_id=?").bind(Number(personMatch[1])).run();
        await db.prepare("DELETE FROM claims WHERE person_id=?").bind(Number(personMatch[1])).run();
        await db.prepare("DELETE FROM people WHERE id=?").bind(Number(personMatch[1])).run();
        await audit(db, me.username, "刪除人員", old.name, "含餐費紀錄與零用金請領");
        return json({ ok: true });
      }

      if (path === "/api/transactions" && req.method === "POST") {
        if (!isAdminUser) return adminOnly();
        const body = await req.json().catch(() => ({}));
        const personId = Number(body.person_id);
        const amount = Number(body.amount);
        if (!Number.isInteger(personId) || !validDate(body.date) || !validAmount(amount))
          return err("日期或金額不正確");
        const person = await db.prepare("SELECT id, name FROM people WHERE id=?").bind(personId).first();
        if (!person) return err("找不到這個人", 404);
        const r = await db.prepare("INSERT INTO transactions(person_id,date,amount,note) VALUES(?,?,?,?)")
          .bind(personId, body.date, amount, cleanText(body.note, 60)).run();
        return json({ ok: true, id: r.meta.last_row_id });
      }

      const txMatch = path.match(/^\/api\/transactions\/(\d+)$/);
      if (txMatch && req.method === "PUT") {
        if (!isAdminUser) return adminOnly();
        const body = await req.json().catch(() => ({}));
        const amount = Number(body.amount);
        if (!validDate(body.date) || !validAmount(amount)) return err("日期或金額不正確");
        await db.prepare("UPDATE transactions SET date=?, amount=?, note=?, updated_at=datetime('now') WHERE id=?")
          .bind(body.date, amount, cleanText(body.note, 60), Number(txMatch[1])).run();
        return json({ ok: true });
      }
      if (txMatch && req.method === "DELETE") {
        if (!isAdminUser) return adminOnly();
        await db.prepare("DELETE FROM transactions WHERE id=?").bind(Number(txMatch[1])).run();
        return json({ ok: true });
      }

      // Petty-cash claims （零用金請領）: per person, proof + claimed checkboxes.
      if (path === "/api/claims" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const personId = Number(body.person_id);
        const amount = Number(body.amount);
        const detail = cleanText(body.detail, 120);
        if (!Number.isInteger(personId) || !validDate(body.date) ||
            !Number.isInteger(amount) || amount <= 0 || amount > 1000000 || !detail)
          return err("日期、明細或金額不正確");
        const person = await db.prepare("SELECT id, name FROM people WHERE id=?").bind(personId).first();
        if (!person) return err("找不到這個人", 404);
        const r = await db.prepare(
          "INSERT INTO claims(person_id,date,detail,amount,proof_given,claimed,created_by,voucher) VALUES(?,?,?,?,?,?,?,?)")
          .bind(personId, body.date, detail, amount, body.proof_given ? 1 : 0,
                isAdminUser && body.claimed ? 1 : 0, me.username, cleanText(body.voucher, 50)).run();
        await audit(db, me.username, "新增請領", person.name,
          `${body.date} ${detail} $${amount}` +
          (body.proof_given ? "（證明已給）" : "") +
          (isAdminUser && body.claimed ? "（已請款）" : ""));
        return json({ ok: true, id: r.meta.last_row_id });
      }
      const claimMatch = path.match(/^\/api\/claims\/(\d+)$/);
      if (claimMatch && req.method === "PUT") {
        const body = await req.json().catch(() => ({}));
        const amount = Number(body.amount);
        const detail = cleanText(body.detail, 120);
        if (!validDate(body.date) || !Number.isInteger(amount) || amount <= 0 || amount > 1000000 || !detail)
          return err("日期、明細或金額不正確");
        const existing = await db.prepare("SELECT * FROM claims WHERE id=?")
          .bind(Number(claimMatch[1])).first();
        if (!existing) return err("找不到這筆請領", 404);
        if (!isAdminUser) {
          // Employees: tick proof-given on any claim; edit only their own;
          // the claimed flag is admin-only.
          const own = existing.created_by === me.username;
          const onlyProof = body.date === existing.date && detail === existing.detail &&
            amount === existing.amount && cleanText(body.voucher, 50) === (existing.voucher || "");
          if (!own && !onlyProof) return adminOnly();
          if (!!body.claimed !== !!existing.claimed) return err("已請款勾選只有管理員可以改", 403);
        }
        await db.prepare(
          "UPDATE claims SET date=?, detail=?, amount=?, proof_given=?, claimed=?, voucher=?, updated_at=datetime('now') WHERE id=?")
          .bind(body.date, detail, amount, body.proof_given ? 1 : 0,
                isAdminUser ? (body.claimed ? 1 : 0) : existing.claimed,
                cleanText(body.voucher, 50), Number(claimMatch[1])).run();
        {
          const owner = await db.prepare("SELECT name FROM people WHERE id=?")
            .bind(existing.person_id).first();
          const changes = [];
          if (body.date !== existing.date) changes.push(`日期 ${existing.date}→${body.date}`);
          if (detail !== existing.detail) changes.push(`明細 ${existing.detail}→${detail}`);
          if (amount !== existing.amount) changes.push(`金額 $${existing.amount}→$${amount}`);
          if (!!body.proof_given !== !!existing.proof_given)
            changes.push(body.proof_given ? "勾選證明已給" : "取消證明已給");
          const newClaimed = isAdminUser ? !!body.claimed : !!existing.claimed;
          if (newClaimed !== !!existing.claimed)
            changes.push(newClaimed ? "勾選已請款" : "取消已請款");
          await audit(db, me.username, "修改請領", owner ? owner.name : "",
            changes.length ? changes.join("；") : `${body.date} ${detail} $${amount}`);
        }
        return json({ ok: true });
      }
      if (claimMatch && req.method === "DELETE") {
        const existing = await db.prepare("SELECT * FROM claims WHERE id=?")
          .bind(Number(claimMatch[1])).first();
        if (!existing) return err("找不到這筆請領", 404);
        if (!isAdminUser && existing.created_by !== me.username) return adminOnly();
        await db.prepare("DELETE FROM claims WHERE id=?").bind(Number(claimMatch[1])).run();
        const owner = await db.prepare("SELECT name FROM people WHERE id=?")
          .bind(existing.person_id).first();
        await audit(db, me.username, "刪除請領", owner ? owner.name : "",
          `${existing.date} ${existing.detail} $${existing.amount}`);
        return json({ ok: true });
      }

      // Bulletin board （布告欄）: any logged-in user posts; own posts editable,
      // admin can edit/delete all.
      if (path === "/api/announcements" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const title = cleanText(body.title, 80);
        if (!title) return err("請輸入公告標題");
        const cats = ["一般公告","工地通知","安全宣導","活動訊息"];
        const cat = cats.includes(body.category) ? body.category : "一般公告";
        const imgs = Array.isArray(body.images) ? body.images.filter((x) => typeof x === "string" && x.startsWith("data:image/") && x.length <= 400000).slice(0, 4) : [];
        const r = await db.prepare("INSERT INTO announcements(title,body,author,category,images) VALUES(?,?,?,?,?)")
          .bind(title, cleanText(body.body, 2000), me.username, cat, JSON.stringify(imgs)).run();
        ctx.waitUntil(pushToAll(db, { title: "明新工務所・" + cat, body: title }, me.username));
        return json({ ok: true, id: r.meta.last_row_id });
      }
      const annMatch = path.match(/^\/api\/announcements\/(\d+)$/);
      if (annMatch && (req.method === "PUT" || req.method === "DELETE")) {
        const ann = await db.prepare("SELECT author FROM announcements WHERE id=?")
          .bind(Number(annMatch[1])).first();
        if (!ann) return err("找不到公告", 404);
        if (!isAdminUser && ann.author !== me.username)
          return err("只能修改或刪除自己發的公告", 403);
        if (req.method === "DELETE") {
          await db.prepare("DELETE FROM ann_comments WHERE ann_id=?").bind(Number(annMatch[1])).run();
          await db.prepare("DELETE FROM announcements WHERE id=?").bind(Number(annMatch[1])).run();
          return json({ ok: true });
        }
        const body = await req.json().catch(() => ({}));
        const title = cleanText(body.title, 80);
        if (!title) return err("請輸入公告標題");
        const cats = ["一般公告","工地通知","安全宣導","活動訊息"];
        const cat = cats.includes(body.category) ? body.category : "一般公告";
        const imgs = Array.isArray(body.images) ? body.images.filter((x) => typeof x === "string" && x.startsWith("data:image/") && x.length <= 400000).slice(0, 4) : [];
        await db.prepare("UPDATE announcements SET title=?, body=?, category=?, images=?, updated_at=datetime('now') WHERE id=?")
          .bind(title, cleanText(body.body, 2000), cat, JSON.stringify(imgs), Number(annMatch[1])).run();
        return json({ ok: true });
      }

      // Contacts （通訊錄）: admin edits; any logged-in user reads via /api/state.
      if (path === "/api/contacts" && req.method === "POST") {
        if (!isAdminUser) return adminOnly();
        const body = await req.json().catch(() => ({}));
        const name = cleanText(body.name, 30);
        if (!name || /[<>&"']/.test(name)) return err("名稱不正確");
        const category = body.category === "vendor" ? "vendor" : "office";
        const row = await db.prepare(
          "SELECT COALESCE(MAX(sort),0)+1 AS s FROM contacts WHERE category=?").bind(category).first();
        const r = await db.prepare(
          "INSERT INTO contacts(name,phone,title,note,sort,category,person,landline) VALUES(?,?,?,?,?,?,?,?)")
          .bind(name, cleanText(body.phone, 60), cleanText(body.title, 80),
                cleanText(body.note, 200), row.s, category,
                cleanText(body.person, 60), cleanText(body.landline, 80)).run();
        return json({ ok: true, id: r.meta.last_row_id });
      }
      const contactMatch = path.match(/^\/api\/contacts\/(\d+)$/);
      if (contactMatch && req.method === "PUT") {
        if (!isAdminUser) return adminOnly();
        const body = await req.json().catch(() => ({}));
        const name = cleanText(body.name, 30);
        if (!name || /[<>&"']/.test(name)) return err("名稱不正確");
        await db.prepare(
          "UPDATE contacts SET name=?, phone=?, title=?, note=?, person=?, landline=?, updated_at=datetime('now') WHERE id=?")
          .bind(name, cleanText(body.phone, 60), cleanText(body.title, 80),
                cleanText(body.note, 200), cleanText(body.person, 60),
                cleanText(body.landline, 80), Number(contactMatch[1])).run();
        return json({ ok: true });
      }
      if (contactMatch && req.method === "DELETE") {
        if (!isAdminUser) return adminOnly();
        await db.prepare("DELETE FROM contacts WHERE id=?").bind(Number(contactMatch[1])).run();
        return json({ ok: true });
      }

      // Calendar （行事曆）: any logged-in user can add/edit/delete.
      if (path === "/api/events" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const title = cleanText(body.title, 80);
        if (!validDate(body.date) || !title) return err("日期或行程名稱不正確");
        const cats = ["施工","材料","會議","其他"];
        const cat = cats.includes(body.category) ? body.category : "施工";
        const ppl = JSON.stringify(Array.isArray(body.people) ? body.people.filter((x) => typeof x === "string").slice(0, 30) : []);
        const r = await db.prepare("INSERT INTO events(date,title,note,category,author,people) VALUES(?,?,?,?,?,?)")
          .bind(body.date, title, cleanText(body.note, 300), cat, me.username, ppl).run();
        await audit(db, me.username, "新增行程", body.date, title);
        ctx.waitUntil(pushTo(db, JSON.parse(ppl), { title: "明新工務所・行程標記", body: `${body.date} ${title}` }, me.username));
        return json({ ok: true, id: r.meta.last_row_id });
      }
      const eventMatch = path.match(/^\/api\/events\/(\d+)$/);
      if (eventMatch && req.method === "PUT") {
        const body = await req.json().catch(() => ({}));
        const title = cleanText(body.title, 80);
        if (!validDate(body.date) || !title) return err("日期或行程名稱不正確");
        const old = await db.prepare("SELECT date,title FROM events WHERE id=?")
          .bind(Number(eventMatch[1])).first();
        if (!old) return err("找不到這個行程", 404);
        const cats = ["施工","材料","會議","其他"];
        const cat = cats.includes(body.category) ? body.category : "施工";
        const ppl = JSON.stringify(Array.isArray(body.people) ? body.people.filter((x) => typeof x === "string").slice(0, 30) : []);
        await db.prepare("UPDATE events SET date=?, title=?, note=?, category=?, people=?, updated_at=datetime('now') WHERE id=?")
          .bind(body.date, title, cleanText(body.note, 300), cat, ppl, Number(eventMatch[1])).run();
        await audit(db, me.username, "修改行程", body.date, `${old.title}→${title}`);
        return json({ ok: true });
      }
      if (eventMatch && req.method === "DELETE") {
        const old = await db.prepare("SELECT date,title FROM events WHERE id=?")
          .bind(Number(eventMatch[1])).first();
        if (!old) return err("找不到這個行程", 404);
        await db.prepare("DELETE FROM events WHERE id=?").bind(Number(eventMatch[1])).run();
        await audit(db, me.username, "刪除行程", old.date, old.title);
        return json({ ok: true });
      }

      // Todos （工作待辦）: any logged-in user can create; creator/admin edit/delete;
      // assignees update their own status (0 未回覆 1 已回覆 2 已完成）.
      if (path === "/api/todos" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const title = cleanText(body.title, 80);
        const names = Array.isArray(body.assignees) ? [...new Set(body.assignees.map((n) => cleanText(n, 30)).filter(Boolean))].slice(0, 40) : [];
        if (!title || !validDate(body.due) || !names.length) return err("請填標題、期限，並至少選一個人");
        const r = await db.prepare("INSERT INTO todos(title,note,due,author) VALUES(?,?,?,?)")
          .bind(title, cleanText(body.note, 500), body.due, me.username).run();
        for (const n of names)
          await db.prepare("INSERT OR IGNORE INTO todo_assignees(todo_id,username,status) VALUES(?,?,0)")
            .bind(r.meta.last_row_id, n).run();
        await audit(db, me.username, "新增待辦", body.due, `${title}（${names.join("、")}）`);
        ctx.waitUntil(pushTo(db, names, { title: "明新工務所・工作待辦", body: `${title}（期限 ${body.due}）` }, me.username));
        return json({ ok: true, id: r.meta.last_row_id });
      }
      const todoStatusMatch = path.match(/^\/api\/todos\/(\d+)\/status$/);
      if (todoStatusMatch && req.method === "PUT") {
        const body = await req.json().catch(() => ({}));
        const status = Number(body.status);
        if (![0, 1, 2].includes(status)) return err("狀態不正確");
        const who = isAdminUser && body.username ? cleanText(body.username, 30) : me.username;
        const r = await db.prepare("UPDATE todo_assignees SET status=? WHERE todo_id=? AND username=?")
          .bind(status, Number(todoStatusMatch[1]), who).run();
        if (!r.meta.changes) return err("你不在這筆待辦的名單裡", 403);
        await audit(db, me.username, "待辦狀態", who, ["未回覆", "已回覆", "已完成"][status]);
        return json({ ok: true });
      }
      const todoMatch = path.match(/^\/api\/todos\/(\d+)$/);
      if (todoMatch && (req.method === "PUT" || req.method === "DELETE")) {
        const old = await db.prepare("SELECT title, due, author FROM todos WHERE id=?")
          .bind(Number(todoMatch[1])).first();
        if (!old) return err("找不到這筆待辦", 404);
        if (!isAdminUser) return adminOnly();
        if (req.method === "DELETE") {
          await db.prepare("DELETE FROM todo_assignees WHERE todo_id=?").bind(Number(todoMatch[1])).run();
          await db.prepare("DELETE FROM todos WHERE id=?").bind(Number(todoMatch[1])).run();
          await audit(db, me.username, "刪除待辦", old.due, old.title);
          return json({ ok: true });
        }
        const body = await req.json().catch(() => ({}));
        const title = cleanText(body.title, 80);
        const names = Array.isArray(body.assignees) ? [...new Set(body.assignees.map((n) => cleanText(n, 30)).filter(Boolean))].slice(0, 40) : [];
        if (!title || !validDate(body.due) || !names.length) return err("請填標題、期限，並至少選一個人");
        await db.prepare("UPDATE todos SET title=?, note=?, due=?, updated_at=datetime('now') WHERE id=?")
          .bind(title, cleanText(body.note, 500), body.due, Number(todoMatch[1])).run();
        const cur = (await db.prepare("SELECT username FROM todo_assignees WHERE todo_id=?")
          .bind(Number(todoMatch[1])).all()).results.map((x) => x.username);
        for (const n of cur) if (!names.includes(n))
          await db.prepare("DELETE FROM todo_assignees WHERE todo_id=? AND username=?")
            .bind(Number(todoMatch[1]), n).run();
        for (const n of names)
          await db.prepare("INSERT OR IGNORE INTO todo_assignees(todo_id,username,status) VALUES(?,?,0)")
            .bind(Number(todoMatch[1]), n).run();
        await audit(db, me.username, "修改待辦", body.due, title);
        return json({ ok: true });
      }

      // Petty-cash fund application （零用金申請）: separate from claims management.
      // status: 0 待請領 1 已請領未放款 2 已放款
      if (path === "/api/fund" && req.method === "PUT") {
        if (!isAdminUser) return adminOnly();
        const body = await req.json().catch(() => ({}));
        const amount = Math.round(Number(body.amount));
        if (!Number.isFinite(amount) || amount < 0 || amount > 100000000) return err("金額不正確");
        await setSetting(db, "petty_fund", String(amount));
        const lastMonth = Math.round(Number(body.last_month));
        if (Number.isFinite(lastMonth) && lastMonth >= 0 && lastMonth <= 100000000)
          await setSetting(db, "last_month_claim", String(lastMonth));
        await audit(db, me.username, "設定零用金實際剩餘", "", String(amount));
        return json({ ok: true });
      }
      if (path === "/api/fund-months" && req.method === "POST") {
        if (!isAdminUser) return adminOnly();
        const body = await req.json().catch(() => ({}));
        const ym = validClaimMonth(body.claim_month);
        if (!ym) return err("月份格式不正確");
        let months = [];
        try { months = JSON.parse(await getSetting(db, "fund_months") || "[]").filter((m) => validClaimMonth(m)); } catch (e) { months = []; }
        if (!months.includes(ym)) { months.push(ym); await setSetting(db, "fund_months", JSON.stringify(months.slice(-60))); }
        return json({ ok: true, fund_months: months });
      }
      if (path === "/api/fund-import" && req.method === "POST") {
        if (!isAdminUser) return adminOnly();
        const body = await req.json().catch(() => ({}));
        const ids = Array.isArray(body.claim_ids)
          ? [...new Set(body.claim_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 100) : [];
        if (!ids.length) return err("請至少選一筆");
        const claimMonth = validClaimMonth(body.claim_month) || new Date().toISOString().slice(0, 7);
        let added = 0;
        for (const id of ids) {
          const c = await db.prepare(
            `SELECT c.id, c.date, c.detail, c.amount, c.proof_given, c.voucher, p.name AS person
             FROM claims c LEFT JOIN people p ON p.id=c.person_id
             WHERE c.id=? AND c.claimed=1`).bind(id).first();
          if (!c) continue;
          const dup = await db.prepare("SELECT id FROM fund_claims WHERE source_claim_id=?").bind(id).first();
          if (dup) continue;
          await db.prepare(
            "INSERT INTO fund_claims(date,person,detail,amount,proof,status,author,voucher,source_claim_id,claim_month,calc_tax) VALUES(?,?,?,?,?,0,?,?,?,?,?)")
            .bind(c.date, c.person || "", c.detail, c.amount, c.proof_given ? 1 : 0, me.username, c.voucher || "", id, claimMonth, (c.voucher && c.voucher !== "收據" && c.voucher !== "繳費證明") ? 1 : 0).run();
          added++;
        }
        await audit(db, me.username, "匯入零用金請款", "", `共 ${added} 筆`);
        return json({ ok: true, added });
      }
      if (path === "/api/fund-batch" && req.method === "POST") {
        if (!isAdminUser) return adminOnly();
        const body = await req.json().catch(() => ({}));
        const status = Number(body.status);
        const moveMonth = validClaimMonth(body.claim_month);
        const ids = Array.isArray(body.ids)
          ? [...new Set(body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500) : [];
        if ((!moveMonth && ![0, 1, 2].includes(status)) || !ids.length) return err("請選項目與狀態");
        let changed = 0;
        for (const id of ids) {
          const r = moveMonth
            ? await db.prepare("UPDATE fund_claims SET claim_month=? WHERE id=?").bind(moveMonth, id).run()
            : await db.prepare("UPDATE fund_claims SET status=? WHERE id=?").bind(status, id).run();
          changed += r.meta.changes || 0;
        }
        await audit(db, me.username, "批量改零用金狀態", "", moveMonth ? `${changed} 筆 → ${moveMonth}` : `${changed} 筆 → ${["待請領", "已請領未放款", "已放款"][status]}`);
        return json({ ok: true, changed });
      }
      if (path === "/api/fund-claims" && req.method === "POST") {
        if (!isAdminUser) return adminOnly();
        const body = await req.json().catch(() => ({}));
        const person = cleanText(body.person, 30), detail = cleanText(body.detail, 200);
        const amount = Math.round(Number(body.amount));
        const status = [0, 1, 2].includes(Number(body.status)) ? Number(body.status) : 0;
        if (!validDate(body.date) || !detail || !amount || amount <= 0) return err("請填日期、明細與金額");
        const voucher = cleanText(body.voucher, 50);
        const claimMonth = validClaimMonth(body.claim_month) || body.date.slice(0, 7);
        const r = await db.prepare("INSERT INTO fund_claims(date,person,detail,amount,proof,status,author,voucher,claim_month,calc_tax) VALUES(?,?,?,?,?,?,?,?,?,?)")
          .bind(body.date, person, detail, amount, body.proof ? 1 : 0, status, me.username, voucher, claimMonth, body.calc_tax ? 1 : 0).run();
        await audit(db, me.username, "新增零用金申請", person, `${detail} $${amount} ${["待請領","已請領未放款","已放款"][status]}`);
        return json({ ok: true, id: r.meta.last_row_id });
      }
      const fundMatch = path.match(/^\/api\/fund-claims\/(\d+)$/);
      if (fundMatch && (req.method === "PUT" || req.method === "DELETE")) {
        const old = await db.prepare("SELECT person, detail, amount, author FROM fund_claims WHERE id=?")
          .bind(Number(fundMatch[1])).first();
        if (!old) return err("找不到這筆申請", 404);
        if (!isAdminUser) return adminOnly();
        if (req.method === "DELETE") {
          await db.prepare("DELETE FROM fund_claims WHERE id=?").bind(Number(fundMatch[1])).run();
          await audit(db, me.username, "刪除零用金申請", old.person, `${old.detail} $${old.amount}`);
          return json({ ok: true });
        }
        const body = await req.json().catch(() => ({}));
        const person = cleanText(body.person, 30), detail = cleanText(body.detail, 200);
        const amount = Math.round(Number(body.amount));
        const status = [0, 1, 2].includes(Number(body.status)) ? Number(body.status) : 0;
        if (!validDate(body.date) || !detail || !amount || amount <= 0) return err("請填日期、明細與金額");
        const claimMonth = validClaimMonth(body.claim_month) || body.date.slice(0, 7);
        await db.prepare("UPDATE fund_claims SET date=?, person=?, detail=?, amount=?, proof=?, status=?, voucher=?, claim_month=?, calc_tax=? WHERE id=?")
          .bind(body.date, person, detail, amount, body.proof ? 1 : 0, status, cleanText(body.voucher, 50), claimMonth, body.calc_tax ? 1 : 0, Number(fundMatch[1])).run();
        await audit(db, me.username, "修改零用金申請", person, `${detail} $${amount} ${["待請領","已請領未放款","已放款"][status]}`);
        return json({ ok: true });
      }

      const annViewMatch = path.match(/^\/api\/announcements\/(\d+)\/view$/);
      if (annViewMatch && req.method === "POST") {
        await db.prepare("UPDATE announcements SET views=views+1 WHERE id=?").bind(Number(annViewMatch[1])).run();
        return json({ ok: true });
      }
      const annCommentMatch = path.match(/^\/api\/announcements\/(\d+)\/comments$/);
      if (annCommentMatch && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const text = cleanText(body.body, 500);
        const image = typeof body.image === "string" && body.image.startsWith("data:image/") && body.image.length <= 400000 ? body.image : "";
        if (!text && !image) return err("請輸入留言");
        const ann = await db.prepare("SELECT id, title, author FROM announcements WHERE id=?")
          .bind(Number(annCommentMatch[1])).first();
        if (!ann) return err("找不到這則公告", 404);
        const r = await db.prepare("INSERT INTO ann_comments(ann_id,author,body,image) VALUES(?,?,?,?)")
          .bind(Number(annCommentMatch[1]), me.username, text, image).run();
        ctx.waitUntil(pushTo(db, [ann.author],
          { title: "明新工務所・公告留言", body: `${me.username}：${text || "傳了一張照片"}` }, me.username));
        return json({ ok: true, id: r.meta.last_row_id });
      }
      const commentMatch = path.match(/^\/api\/ann-comments\/(\d+)$/);
      if (commentMatch && req.method === "DELETE") {
        const c = await db.prepare("SELECT author FROM ann_comments WHERE id=?")
          .bind(Number(commentMatch[1])).first();
        if (!c) return err("找不到這則留言", 404);
        if (!isAdminUser && c.author !== me.username) return err("只有留言者或管理員可以刪除", 403);
        await db.prepare("DELETE FROM ann_comments WHERE id=?").bind(Number(commentMatch[1])).run();
        return json({ ok: true });
      }

      // Assets （資產管理）: logged-in users manage; reads via /api/state.
      const ASSET_STATUS = ["正常使用","故障損壞","維修中","已報廢"];
      const validPhotos = (v) => {
        if (!Array.isArray(v)) return "[]";
        const arr = v.filter(x => typeof x === "string" && x.startsWith("data:image/") && x.length <= 400000).slice(0, 6);
        return JSON.stringify(arr);
      };
      if (path === "/api/asset-items" && req.method === "POST") {
        const body = await req.json().catch(() => ({}));
        const category = cleanText(body.category, 40), name = cleanText(body.name, 80);
        const qty = Math.min(200, Math.max(1, Math.round(Number(body.qty) || 1)));
        const dup = await db.prepare("SELECT id FROM asset_items WHERE category=? AND name=? AND brand=? AND model=?")
          .bind(category, name, cleanText(body.brand, 60), cleanText(body.model, 60)).first();
        let itemId;
        if (dup && !body.force_new) {
          itemId = dup.id;
        } else {
          const r = await db.prepare("INSERT INTO asset_items(category,name,brand,model,spec,photos,note,author) VALUES(?,?,?,?,?,?,?,?)")
            .bind(category, name, cleanText(body.brand, 60), cleanText(body.model, 60), cleanText(body.spec, 120),
              validPhotos(body.photos), cleanText(body.note, 300), me.username).run();
          itemId = r.meta.last_row_id;
        }
        const year = new Date(Date.now() + 8 * 3600e3).getUTCFullYear();
        const last = await db.prepare("SELECT code FROM asset_units WHERE code LIKE ? ORDER BY id DESC LIMIT 1")
          .bind(`AST-${year}-%`).first();
        let seq = last ? Number(last.code.slice(-4)) : 0;
        const codes = [];
        for (let i = 0; i < qty; i++) {
          seq++;
          const code = `AST-${year}-${String(seq).padStart(4, "0")}`;
          codes.push(code);
          await db.prepare("INSERT INTO asset_units(item_id,code,name,brand,model,spec,photos,keeper,status,note) VALUES(?,?,?,?,?,?,?,?,?,?)")
            .bind(itemId, code, name, cleanText(body.brand, 60), cleanText(body.model, 60),
              cleanText(body.spec, 120), validPhotos(body.photos), cleanText(body.keeper, 40),
              "正常使用", cleanText(body.note, 300)).run();
        }
        await audit(db, me.username, "新增資產", category, `${name} x${qty} ${codes[0]}~${codes[codes.length-1]}`);
        return json({ ok: true, item_id: itemId, codes });
      }
      const assetItemMatch = path.match(/^\/api\/asset-items\/(\d+)$/);
      if (assetItemMatch && (req.method === "PUT" || req.method === "DELETE")) {
        const old = await db.prepare("SELECT category, name FROM asset_items WHERE id=?")
          .bind(Number(assetItemMatch[1])).first();
        if (!old) return err("找不到這個品項", 404);
        if (req.method === "DELETE") {
          await db.prepare("DELETE FROM asset_logs WHERE unit_id IN (SELECT id FROM asset_units WHERE item_id=?)")
            .bind(Number(assetItemMatch[1])).run();
          await db.prepare("DELETE FROM asset_units WHERE item_id=?").bind(Number(assetItemMatch[1])).run();
          await db.prepare("DELETE FROM asset_items WHERE id=?").bind(Number(assetItemMatch[1])).run();
          await audit(db, me.username, "刪除資產品項", old.category, old.name);
          return json({ ok: true });
        }
        const body = await req.json().catch(() => ({}));
        const name = cleanText(body.name, 80);
        await db.prepare("UPDATE asset_items SET category=?, name=?, brand=?, model=?, spec=?, photos=?, note=? WHERE id=?")
          .bind(cleanText(body.category, 40) || old.category, name, cleanText(body.brand, 60),
            cleanText(body.model, 60), cleanText(body.spec, 120), validPhotos(body.photos),
            cleanText(body.note, 300), Number(assetItemMatch[1])).run();
        await audit(db, me.username, "修改資產品項", old.category, name);
        return json({ ok: true });
      }
      const assetUnitMatch = path.match(/^\/api\/asset-units\/(\d+)$/);
      if (assetUnitMatch && (req.method === "PUT" || req.method === "DELETE")) {
        const old = await db.prepare("SELECT code, status FROM asset_units WHERE id=?")
          .bind(Number(assetUnitMatch[1])).first();
        if (!old) return err("找不到這件設備", 404);
        if (req.method === "DELETE") {
          await db.prepare("DELETE FROM asset_logs WHERE unit_id=?").bind(Number(assetUnitMatch[1])).run();
          await db.prepare("DELETE FROM asset_units WHERE id=?").bind(Number(assetUnitMatch[1])).run();
          await audit(db, me.username, "刪除設備", old.code, "");
          return json({ ok: true });
        }
        const body = await req.json().catch(() => ({}));
        const status = ASSET_STATUS.includes(body.status) ? body.status : old.status;
        await db.prepare("UPDATE asset_units SET name=?, brand=?, model=?, spec=?, photos=?, keeper=?, status=?, note=? WHERE id=?")
          .bind(cleanText(body.name, 80), cleanText(body.brand, 60), cleanText(body.model, 60),
            cleanText(body.spec, 120), validPhotos(body.photos), cleanText(body.keeper, 40),
            status, cleanText(body.note, 300), Number(assetUnitMatch[1])).run();
        if (status !== old.status || cleanText(body.log_reason, 300)) {
          const photo = typeof body.log_photo === "string" && body.log_photo.startsWith("data:image/") && body.log_photo.length <= 400000 ? body.log_photo : "";
          await db.prepare("INSERT INTO asset_logs(unit_id,type,reason,photo,cost,date,author) VALUES(?,?,?,?,?,?,?)")
            .bind(Number(assetUnitMatch[1]), status, cleanText(body.log_reason, 300), photo,
              Math.max(0, Math.round(Number(body.log_cost) || 0)),
              validDate(body.log_date) ? body.log_date : "", me.username).run();
        }
        await audit(db, me.username, "修改設備狀態", old.code, `${old.status} -> ${status}`);
        return json({ ok: true });
      }

      return err("找不到這個功能", 404);
    } catch (e) {
      return err("伺服器錯誤，請稍後再試", 500);
    }
  },
};

// ---- Web Push (phone notifications for home-screen PWA) ----
const b64uToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
const bytesToB64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info }, key, len * 8));
}
async function sendPush(db, sub, payloadObj) {
  const pub = await getSetting(db, "vapid_public");
  const jwk = JSON.parse(await getSetting(db, "vapid_private_jwk") || "null");
  if (!pub || !jwk) return;
  const endpoint = sub.endpoint;
  const aud = new URL(endpoint).origin;
  const header = bytesToB64u(new TextEncoder().encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToB64u(new TextEncoder().encode(JSON.stringify(
    { aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:admin@example.com" })));
  const signKey = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signKey,
    new TextEncoder().encode(`${header}.${claims}`));
  const jwt = `${header}.${claims}.${bytesToB64u(sig)}`;
  // Payload encryption (RFC 8291, aes128gcm)
  const uaPublic = b64uToBytes(sub.p256dh);
  const authSecret = b64uToBytes(sub.auth);
  const asKeys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", asKeys.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asKeys.privateKey, 256));
  const keyInfo = new Uint8Array([...new TextEncoder().encode("WebPush: info\0"), ...uaPublic, ...asPublic]);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, new TextEncoder().encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, new TextEncoder().encode("Content-Encoding: nonce\0"), 12);
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const plain = new Uint8Array([...new TextEncoder().encode(JSON.stringify(payloadObj)), 2]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plain));
  const rs = new Uint8Array([0, 0, 16, 0]);
  const body = new Uint8Array([...salt, ...rs, asPublic.length, ...asPublic, ...cipher]);
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Authorization": `vapid t=${jwt}, k=${pub}`,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      "TTL": "86400",
    },
    body,
  });
  if (res.status === 404 || res.status === 410)
    await db.prepare("DELETE FROM push_subs WHERE endpoint=?").bind(endpoint).run();
}
async function pushTo(db, usernames, payloadObj, exceptUser) {
  try {
    const targets = [...new Set(usernames)].filter((u) => u && u !== exceptUser);
    if (!targets.length) return;
    const rows = (await db.prepare(
      `SELECT username, endpoint, p256dh, auth FROM push_subs WHERE username IN (${targets.map(() => "?").join(",")})`)
      .bind(...targets).all()).results;
    await Promise.allSettled(rows.map((r) => sendPush(db, r, payloadObj)));
  } catch (e) { /* push must never break the main action */ }
}
async function pushToAll(db, payloadObj, exceptUser) {
  try {
    const rows = (await db.prepare("SELECT username, endpoint, p256dh, auth FROM push_subs").all()).results;
    await Promise.allSettled(rows.filter((r) => r.username !== exceptUser).map((r) => sendPush(db, r, payloadObj)));
  } catch (e) { /* ignore */ }
}
