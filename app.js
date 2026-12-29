const API = "https://minghsin-money-api.leekgame.workers.dev";
const $ = (id) => document.getElementById(id);
const fmt = (n) => (n < 0 ? "-" : "") + Math.abs(n).toLocaleString("zh-TW");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let state = { people: [], transactions: [], claims: [], announcements: [], contacts: [], events: [], audit_log: [], setup_required: false };
let sortByBalance = true;
let monthCursor = new Date(); monthCursor.setDate(1);
let detailPersonId = null;

// Default: login lasts only for this tab session (closing the page = log in again).
// With 「記住我」 checked at login, it persists in localStorage (30-day session).
let rememberLogin = false;
const storeSet = (k, v) => { try { (rememberLogin ? localStorage : sessionStorage).setItem(k, v); } catch {} };
const storeGet = (k) => { try { return sessionStorage.getItem(k) || localStorage.getItem(k) || ""; } catch { return ""; } };
const storeDel = (k) => { try { sessionStorage.removeItem(k); localStorage.removeItem(k); } catch {} };
const token = () => storeGet("mm_admin_token");
const me = () => state.me || (token()
  ? { username: storeGet("mm_username") || "admin",
      role: storeGet("mm_role") || "admin" } : null);
const isAdmin = () => !!me() && me().role === "admin";
const isEmployee = () => !!me() && me().role === "employee";
const canClaim = () => isAdmin() || isEmployee();

async function api(path, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token()) headers.Authorization = "Bearer " + token();
  const res = await fetch(API + path, { ...options, headers, cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || "連線失敗，請稍後再試"); e.status = res.status; throw e; }
  return data;
}

function setLocked(locked) {
  document.body.classList.toggle("locked", locked);
  if (locked) $("loginSheet").classList.remove("hidden");
}
let firstLoad = true;
function setGlow(pct) {
  const f = $("glowFill"), h = $("glowHead"), t = $("glowPct");
  if (!f) return;
  f.style.width = pct + "%"; h.style.left = pct + "%"; t.textContent = Math.round(pct) + "%";
}
function hideGlow() {
  const o = $("loadingOverlay");
  if (o) { o.classList.add("done"); setTimeout(() => o.remove(), 400); }
}
const cacheKey = () => "mm_cache_" + (storeGet("mm_username") || "admin");
function saveCache(version) {
  try {
    const c = { ...state }; delete c.audit_log;
    localStorage.setItem(cacheKey(), JSON.stringify({ version, state: c }));
  } catch (e) { /* 空間不足就不用快取 */ }
}
function readCache() {
  try { return JSON.parse(localStorage.getItem(cacheKey()) || "null"); } catch (e) { return null; }
}
async function loadState() {
  const showGlow = firstLoad;
  let glowTimer = null, glowPct = 0;
  // 本機快取：先顯示手機裡的舊資料，只向系統問有沒有新資料
  if (showGlow && token()) {
    const cached = readCache();
    if (cached && cached.state && cached.state.me) {
      state = cached.state;
      // 進度條照跑，只是快取命中時跑得快
      let p = 0;
      const fast = setInterval(() => { p = Math.min(100, p + 22); setGlow(p); if (p >= 100) clearInterval(fast); }, 90);
      setLocked(false); firstLoad = false;
      setTimeout(hideGlow, 550);
      try { renderAll(); } catch (e) { hideGlow(); throw e; }
      try {
        const v = await api("/api/version");
        if (v.version === cached.version) return; // 沒新資料，不用整包抓
        state = await api("/api/state");
        renderAll(); saveCache(v.version);
      } catch (e) { /* 檢查失敗就先用快取 */ }
      return;
    }
  }
  if (showGlow) {
    glowTimer = setInterval(() => { glowPct = Math.min(90, glowPct + Math.random() * 14); setGlow(glowPct); }, 180);
  }
  try {
    state = await api("/api/state");
  } catch (e) {
    if (!token() || e.status === 401) {
      storeDel("mm_admin_token");
      storeDel("mm_username");
      storeDel("mm_role");
      state.me = null;
      renderAdmin();
      setLocked(true);
      if (showGlow) { clearInterval(glowTimer); firstLoad = false; const o = $("loadingOverlay"); if (o) o.remove(); }
      return;
    }
    if (showGlow) { clearInterval(glowTimer); firstLoad = false; hideGlow(); }
    throw e;
  }
  setLocked(!state.me && !state.setup_required ? true : !state.me);
  try { renderAll(); } catch (e) {
    if (showGlow) { clearInterval(glowTimer); firstLoad = false; hideGlow(); }
    throw e;
  }
  if (state.me) api("/api/version").then((v) => saveCache(v.version)).catch(() => {});
  if (showGlow) {
    clearInterval(glowTimer); setGlow(100); firstLoad = false;
    setTimeout(hideGlow, 250);
  }
}

function setStatus(id, msg, kind = "") {
  const el = $(id); el.textContent = msg; el.className = "status " + kind;
}

/* ---------- home ---------- */
const AVATAR_COLORS = ["#dc2626","#ea580c","#ca8a04","#16a34a","#0891b2","#2563eb","#7c3aed","#db2777","#0d9488","#b45309","#4d7c0f","#be123c","#1d4ed8","#9333ea"];
function avatarHtml(p, size) {
  if (p.avatar) return `<img class="avatar-img" src="${p.avatar}" alt="" style="width:${size}px;height:${size}px">`;
  const color = AVATAR_COLORS[p.id % AVATAR_COLORS.length];
  const ch = esc(p.name.slice(-1));
  return `<span class="avatar-img avatar-initial" style="width:${size}px;height:${size}px;background:${color};font-size:${Math.round(size*0.45)}px">${ch}</span>`;
}
// 備註含「獎金」的儲值不計入總計（個人餘額照算）。
const isBonusTx = (t) => String(t.note || "").includes("獎金");
const bonusTotal = () => (state.transactions || []).filter(isBonusTx).reduce((s, t) => s + t.amount, 0);
function renderHome() {
  const people = state.people.filter((p) => p.active);
  const total = people.reduce((s, p) => s + p.balance, 0) - bonusTotal();
  $("totalBalance").textContent = "$" + fmt(total);
  $("peopleCount").textContent = people.length + " 人";
  $("negativeCount").textContent = people.filter((p) => p.balance < 0).length + " 人";

  const q = $("searchInput").value.trim();
  let list = people.filter((p) => !q || p.name.includes(q));
  if (sortByBalance) list = [...list].sort((a, b) => a.balance - b.balance);
  $("sortBtn").textContent = sortByBalance ? "餘額低→高" : "原順序";

  $("peopleList").innerHTML = list.length ? list.map((p) => `
    <button type="button" class="person-card ${p.balance < 0 ? "negative" : p.balance > 1000 ? "rich" : ""}"
      data-person="${p.id}">
      <div class="card-main">
        <div class="name">${esc(p.name)}</div>
        <div class="balance">$${fmt(p.balance)}</div>
        <div class="meta">${p.balance < 0 ? "欠錢還錢" : ""}</div>
      </div>
      ${p.balance < 0 ? avatarHtml(p, 70) : ""}
    </button>`).join("")
    : `<div class="empty">找不到這個人</div>`;
  document.querySelectorAll("[data-person]").forEach((el) =>
    el.addEventListener("click", () => openDetail(Number(el.dataset.person))));
}

/* ---------- detail ---------- */
function openDetail(personId) {
  detailPersonId = personId;
  const p = state.people.find((x) => x.id === personId);
  if (!p) return;
  $("detailName").textContent = p.name;
  const bal = $("detailBalance");
  bal.textContent = "餐費剩餘 $" + fmt(p.balance);
  bal.className = p.balance < 0 ? "negative" : "";
  const txs = state.transactions.filter((t) => t.person_id === personId);
  let running = 0;
  const rows = txs.map((t) => { running += t.amount; return { ...t, running }; }).reverse();
  $("detailList").innerHTML = rows.length ? rows.map((t) => `
    <div class="detail-row">
      <div>
        <div class="d-date">${esc(t.date)}</div>
        <div class="d-note">${t.amount > 0 ? "儲值" : "扣餐費"}${t.note ? "・" + esc(t.note) : ""}</div>
        ${isAdmin() ? `<div class="row-actions">
          <button type="button" data-edit="${t.id}">修改</button>
          <button type="button" class="del" data-del="${t.id}">刪除</button></div>` : ""}
      </div>
      <div>
        <div class="d-amount ${t.amount > 0 ? "pos" : "neg"}">${t.amount > 0 ? "+" : ""}${fmt(t.amount)}</div>
        <div class="d-running">餘額 $${fmt(t.running)}</div>
      </div>
    </div>`).join("")
    : `<div class="empty">還沒有紀錄</div>`;
  $("detailSheet").classList.remove("hidden");
  document.querySelectorAll("[data-del]").forEach((el) =>
    el.addEventListener("click", () => deleteTx(Number(el.dataset.del))));
  document.querySelectorAll("[data-edit]").forEach((el) =>
    el.addEventListener("click", () => editTx(Number(el.dataset.edit))));
}

async function deleteTx(id) {
  if (!confirm("確定刪除這筆紀錄？餘額會重新計算。")) return;
  try {
    await api("/api/transactions/" + id, { method: "DELETE" });
    await loadState(); openDetail(detailPersonId);
  } catch (e) { alert(e.message); }
}

let editingTxId = null;
function editTx(id) {
  const t = state.transactions.find((x) => x.id === id);
  if (!t) return;
  editingTxId = id;
  $("editAmount").value = t.amount;
  $("editDate").value = t.date;
  $("editNote").value = t.note || "";
  setStatus("editStatus", "");
  $("editBox").classList.remove("hidden");
  $("editBox").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function saveEditTx() {
  const amount = Number($("editAmount").value);
  if (!Number.isInteger(amount) || amount === 0) {
    setStatus("editStatus", "金額不正確", "error"); return;
  }
  try {
    await api("/api/transactions/" + editingTxId, {
      method: "PUT",
      body: JSON.stringify({ date: $("editDate").value, amount, note: $("editNote").value.trim() }),
    });
    $("editBox").classList.add("hidden");
    editingTxId = null;
    await loadState(); openDetail(detailPersonId);
  } catch (e) { setStatus("editStatus", e.message, "error"); }
}

/* ---------- month table ---------- */
function renderMonth() {
  const y = monthCursor.getFullYear(), m = monthCursor.getMonth();
  $("monthLabel").textContent = `${y} 年 ${m + 1} 月`;
  const days = new Date(y, m + 1, 0).getDate();
  const prefix = `${y}-${String(m + 1).padStart(2, "0")}-`;
  const byPersonDay = new Map();
  for (const t of state.transactions) {
    if (!t.date.startsWith(prefix)) continue;
    const key = t.person_id + "|" + Number(t.date.slice(8));
    byPersonDay.set(key, (byPersonDay.get(key) || 0) + t.amount);
  }
  $("monthHint").textContent = isAdmin()
    ? "紅色＝儲值　綠色＝扣餐費　點任一格可修改金額"
    : "紅色＝儲值　綠色＝扣餐費　左欄為目前總餘額";
  let html = "<tr><th>姓名</th><th>餐費剩餘</th>";
  const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
  for (let d = 1; d <= days; d++) {
    const wd = new Date(y, m, d).getDay();
    html += `<th class="${wd === 0 || wd === 6 ? "weekend" : ""}">${m + 1}/${d}<br><span class="weekday">(${WEEK[wd]})</span></th>`;
  }
  html += "</tr>";
  for (const p of state.people.filter((x) => x.active)) {
    html += `<tr><td>${esc(p.name)}</td><td class="balance-cell ${p.balance < 0 ? "neg" : "pos"}">${fmt(p.balance)}</td>`;
    for (let d = 1; d <= days; d++) {
      const v = byPersonDay.get(p.id + "|" + d) || 0;
      const date = prefix + String(d).padStart(2, "0");
      html += `<td class="${v > 0 ? "pos" : v < 0 ? "neg" : "zero"}${isAdmin() ? " editable" : ""}"
        data-cell-person="${p.id}" data-cell-date="${date}">${v === 0 ? 0 : fmt(v)}</td>`;
    }
    html += "</tr>";
  }
  // Bottom stats, same as the spreadsheet: total, daily remaining, daily change amount.
  const opening = state.transactions
    .filter((t) => !isBonusTx(t) && t.date < prefix + "01")
    .reduce((s, t) => s + t.amount, 0);
  const dailySum = new Array(days + 1).fill(0);
  for (const t of state.transactions) {
    if (!isBonusTx(t) && t.date.startsWith(prefix)) dailySum[Number(t.date.slice(8))] += t.amount;
  }
  const total = state.people.filter((x) => x.active).reduce((s, p) => s + p.balance, 0) - bonusTotal();
  html += `<tr class="total-row"><td>總計</td><td class="balance-cell">${fmt(total)}</td>` +
    `<td colspan="${days}"></td></tr>`;
  let cum = opening;
  let remainRow = `<tr class="stat-row"><td colspan="2">每日剩餘金額</td>`;
  let pctRow = `<tr class="stat-row"><td colspan="2">每日增減金額</td>`;
  for (let d = 1; d <= days; d++) {
    cum += dailySum[d];
    const diff = dailySum[d];
    remainRow += `<td>${fmt(cum)}</td>`;
    pctRow += `<td class="${diff > 0 ? "pos" : diff < 0 ? "neg" : "zero"}">${diff > 0 ? "+" : ""}${fmt(diff)}</td>`;
  }
  html += remainRow + "</tr>" + pctRow + "</tr>";
  $("monthTable").innerHTML = html;
  if (isAdmin()) {
    document.querySelectorAll("[data-cell-person]").forEach((el) =>
      el.addEventListener("click", () =>
        openCellEditor(Number(el.dataset.cellPerson), el.dataset.cellDate)));
  }
}

/* ---------- month cell editor (admin only) ---------- */
let cellCtx = null; // { personId, date, editingId }
let cellType = "deduct";

function setCellType(type) {
  cellType = type;
  $("cellTypeDeduct").classList.toggle("active", type === "deduct");
  $("cellTypeTopup").classList.toggle("active", type === "topup");
}

function cellTxs() {
  return state.transactions.filter(
    (t) => t.person_id === cellCtx.personId && t.date === cellCtx.date);
}

function fillCellForm(tx) {
  cellCtx.editingId = tx ? tx.id : null;
  if (tx) {
    setCellType(tx.amount > 0 ? "topup" : "deduct");
    $("cellAmount").value = Math.abs(tx.amount);
    $("cellNote").value = tx.note || "";
  } else {
    setCellType("deduct");
    $("cellAmount").value = "";
    $("cellNote").value = "";
  }
  $("cellClear").classList.toggle("hidden", !tx);
  $("cellSave").textContent = tx ? "儲存修改" : "新增這筆";
  document.querySelectorAll("#cellTxList .detail-row").forEach((el) =>
    el.classList.toggle("selected", Number(el.dataset.cellTx) === cellCtx.editingId));
}

function openCellEditor(personId, date) {
  if (!isAdmin()) return;
  const p = state.people.find((x) => x.id === personId);
  if (!p) return;
  cellCtx = { personId, date, editingId: null };
  $("cellTitle").textContent = p.name;
  $("cellSubtitle").textContent = date + "　目前餘額 $" + fmt(p.balance);
  const txs = cellTxs();
  $("cellTxList").innerHTML = txs.length > 1 ? txs.map((t) => `
    <div class="detail-row" data-cell-tx="${t.id}">
      <div><div class="d-note">${t.amount > 0 ? "儲值" : "扣餐費"}${t.note ? "・" + esc(t.note) : ""}</div>
      <div class="d-date">點這筆來修改</div></div>
      <div class="d-amount ${t.amount > 0 ? "pos" : "neg"}">${t.amount > 0 ? "+" : ""}${fmt(t.amount)}</div>
    </div>`).join("") : "";
  document.querySelectorAll("[data-cell-tx]").forEach((el) =>
    el.addEventListener("click", () =>
      fillCellForm(cellTxs().find((t) => t.id === Number(el.dataset.cellTx)))));
  $("cellNew").classList.toggle("hidden", txs.length <= 1);
  setStatus("cellStatus", "");
  fillCellForm(txs.length === 1 ? txs[0] : txs.length > 1 ? txs[0] : null);
  $("cellSheet").classList.remove("hidden");
}

async function saveCell() {
  const amount = Number($("cellAmount").value);
  if (!Number.isInteger(amount) || amount < 0) {
    setStatus("cellStatus", "請輸入正確金額", "error"); return;
  }
  const signed = cellType === "deduct" ? -amount : amount;
  $("cellSave").disabled = true;
  try {
    if (amount === 0) {
      if (cellCtx.editingId)
        await api("/api/transactions/" + cellCtx.editingId, { method: "DELETE" });
    } else if (cellCtx.editingId) {
      const t = cellTxs().find((x) => x.id === cellCtx.editingId);
      await api("/api/transactions/" + cellCtx.editingId, {
        method: "PUT",
        body: JSON.stringify({ date: cellCtx.date, amount: signed, note: $("cellNote").value.trim() || (t ? t.note : "") }),
      });
    } else {
      await api("/api/transactions", {
        method: "POST",
        body: JSON.stringify({ person_id: cellCtx.personId, date: cellCtx.date, amount: signed, note: $("cellNote").value.trim() }),
      });
    }
    const personId = cellCtx.personId, date = cellCtx.date;
    $("cellSheet").classList.add("hidden");
    await loadState();
    const p = state.people.find((x) => x.id === personId);
    setStatus("monthStatus", `已更新 ${p.name} ${date}，目前餘額 $${fmt(p.balance)}`, "ok");
  } catch (e) { setStatus("cellStatus", e.message, "error"); }
  $("cellSave").disabled = false;
}

/* ---------- admin ---------- */
function renderAdmin() {
  const user = me();
  $("adminBtn").textContent = !user ? "登入" : user.role === "admin" ? "管理員" : user.username;
  $("adminBtn").classList.toggle("on", !!user);
  $("adminGate").classList.toggle("hidden", isAdmin());
  $("adminPanel").classList.toggle("hidden", !isAdmin());
  if (isAdmin()) renderPeopleAdmin();
  const setup = state.setup_required;
  $("loginTitle").textContent = setup ? "首次設定管理員密碼" : "登入";
  $("loginSubtitle").textContent = setup
    ? "輸入一次性設定碼，並設定管理員密碼（帳號 admin）" : "";
  $("loginSubtitle").classList.toggle("hidden", !setup);
  $("setupCodeRow").classList.toggle("hidden", !setup);
  $("confirmRow").classList.toggle("hidden", !setup);
  $("loginBtn").textContent = setup ? "設定密碼並登入" : "登入";
  $("loginForm").classList.toggle("hidden", !!user);
  $("loginInfo").classList.toggle("hidden", !user);
  if (user) $("loginWho").textContent =
    `目前登入：${user.username}（${user.role === "admin" ? "管理員" : "員工"}）`;
  if (isAdmin()) loadAccounts();
}

let accountsCache = [];
async function loadAccounts() {
  try {
    const data = await api("/api/accounts");
    accountsCache = data.accounts;
    $("accountList").innerHTML = accountsCache.map((a) => `
      <div class="detail-row">
        <div>
          <div class="d-note"><b>${esc(a.username)}</b>
            <span class="badge ${a.role === "admin" ? "on" : ""}">${a.role === "admin" ? "管理員" : "員工"}</span></div>
          <div class="d-date">最後上線：${a.last_login_at ? new Date(a.last_login_at).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "尚未登入"}</div>
          <div class="row-actions">
            <button type="button" data-acc-role="${a.id}">${a.role === "admin" ? "改為員工" : "改為管理員"}</button>
            <button type="button" data-acc-pw="${a.id}">重設密碼</button>
            <button type="button" class="del" data-acc-del="${a.id}">刪除</button>
          </div>
        </div>
      </div>`).join("");
    document.querySelectorAll("[data-acc-role]").forEach((el) =>
      el.addEventListener("click", () => changeAccountRole(Number(el.dataset.accRole))));
    document.querySelectorAll("[data-acc-pw]").forEach((el) =>
      el.addEventListener("click", () => resetAccountPassword(Number(el.dataset.accPw))));
    document.querySelectorAll("[data-acc-del]").forEach((el) =>
      el.addEventListener("click", () => deleteAccount(Number(el.dataset.accDel))));
  } catch (e) { setStatus("accountStatus", e.message, "error"); }
}

async function changeAccountRole(id) {
  const a = accountsCache.find((x) => x.id === id);
  if (!a) return;
  const role = a.role === "admin" ? "employee" : "admin";
  if (!confirm(`確定把 ${a.username} 改為${role === "admin" ? "管理員" : "員工"}？`)) return;
  try {
    await api("/api/accounts/" + id, { method: "PUT", body: JSON.stringify({ role }) });
    await loadState();
    setStatus("accountStatus", `已把 ${a.username} 改為${role === "admin" ? "管理員" : "員工"}`, "ok");
  } catch (e) { setStatus("accountStatus", e.message, "error"); }
}

async function resetAccountPassword(id) {
  const a = accountsCache.find((x) => x.id === id);
  if (!a) return;
  const password = prompt(`輸入 ${a.username} 的新密碼（至少 6 個字元）`);
  if (!password) return;
  try {
    await api("/api/accounts/" + id, { method: "PUT", body: JSON.stringify({ password }) });
    setStatus("accountStatus", `已重設 ${a.username} 的密碼`, "ok");
  } catch (e) { setStatus("accountStatus", e.message, "error"); }
}

async function deleteAccount(id) {
  const a = accountsCache.find((x) => x.id === id);
  if (!a || !confirm(`確定刪除帳號 ${a.username}？`)) return;
  try {
    await api("/api/accounts/" + id, { method: "DELETE" });
    await loadState();
    setStatus("accountStatus", `已刪除帳號 ${a.username}`, "ok");
  } catch (e) { setStatus("accountStatus", e.message, "error"); }
}

async function handleLogin() {
  const password = $("adminPassword").value;
  try {
    let data;
    if (state.setup_required) {
      if (password !== $("adminPassword2").value) throw new Error("兩次密碼不一樣");
      data = await api("/api/setup", {
        method: "POST",
        body: JSON.stringify({ code: $("setupCode").value.trim(), password }),
      });
    } else {
      data = await api("/api/login", {
        method: "POST",
        body: JSON.stringify({ username: $("loginUsername").value.trim(), password }),
      });
    }
    rememberLogin = $("rememberMe").checked;
    storeSet("mm_admin_token", data.token);
    storeSet("mm_username", data.username || "admin");
    storeSet("mm_role", data.role || "admin");
    $("adminPassword").value = ""; $("adminPassword2").value = ""; $("setupCode").value = "";
    setStatus("gateStatus", "");
    $("loginSheet").classList.add("hidden");
    await loadState();
  } catch (e) { setStatus("gateStatus", e.message, "error"); }
}

/* ---------- petty-cash claims （零用金請領） ---------- */
let claimPersonId = null;
let editingClaimId = null;

function personClaims(personId) {
  return (state.claims || []).filter((c) => c.person_id === personId);
}
function claimSums(list) {
  return {
    unpaid: list.filter((c) => !c.claimed).reduce((s, c) => s + c.amount, 0),
    paid: list.filter((c) => c.claimed).reduce((s, c) => s + c.amount, 0),
  };
}

function renderClaims() {
  const all = claimSums(state.claims || []);
  $("claimsUnpaid").textContent = "$" + fmt(all.unpaid);
  $("claimsPaid").textContent = "$" + fmt(all.paid);
  $("claimsPeople").innerHTML = state.people.filter((p) => p.active).map((p) => {
    const list = personClaims(p.id);
    const s = claimSums(list);
    return `
    <button type="button" class="person-card claim-card" data-claim-person="${p.id}">
      <div class="name">${esc(p.name)}</div>
      <div class="balance">$${fmt(s.unpaid)}</div>
      <div class="claim-meta">未請款${s.unpaid ? " <b>待請</b>" : ""}・已請款 $${fmt(s.paid)}・${list.length} 筆</div>
    </button>`;
  }).join("");
  document.querySelectorAll("[data-claim-person]").forEach((el) =>
    el.addEventListener("click", () => openClaims(Number(el.dataset.claimPerson))));
}

let auditPage = 0;
function renderAudit() {
  const logs = isAdmin() ? (state.audit_log || []) : [];
  const pages = Math.max(1, Math.ceil(logs.length / 20));
  auditPage = Math.min(auditPage, pages - 1);
  const page = logs.slice(auditPage * 20, auditPage * 20 + 20);
  $("auditList").innerHTML = page.length ? page.map((l) => `
    <div class="audit-row">
      <span class="a-time">${esc(String(l.created_at || "").replace("T", " ").slice(0, 16))}</span>
      <span class="a-action">${esc(l.actor)} ${esc(l.action)}</span>
      ${l.target ? `（${esc(l.target)}）` : ""}<br>${esc(l.detail)}
    </div>`).join("")
    : `<div class="empty">還沒有操作紀錄</div>`;
  $("auditPageInfo").textContent = `第 ${auditPage + 1} / ${pages} 頁（共 ${logs.length} 筆）`;
  $("auditPrev").disabled = auditPage <= 0;
  $("auditNext").disabled = auditPage >= pages - 1;
}

function resetClaimForm() {
  editingClaimId = null;
  $("claimFormTitle").textContent = "新增請領";
  $("claimSubmit").textContent = "新增請領";
  $("claimCancel").classList.add("hidden");
  $("claimDate").value = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
  $("claimAmount").value = ""; $("claimDetail").value = ""; $("claimVoucher").value = "";
  $("claimProof").checked = false; $("claimClaimed").checked = false;
  setStatus("claimFormStatus", "");
}

function openClaims(personId) {
  claimPersonId = personId;
  const p = state.people.find((x) => x.id === personId);
  if (!p) return;
  const list = personClaims(personId);
  const s = claimSums(list);
  $("claimName").textContent = p.name;
  $("claimTotals").textContent = `未請款 $${fmt(s.unpaid)}・已請款 $${fmt(s.paid)}`;
  $("claimForm").classList.toggle("hidden", !canClaim());
  $("claimClaimed").disabled = !isAdmin();
  if (canClaim() && editingClaimId === null) resetClaimForm();
  $("claimList").innerHTML = list.length ? `<div class="table-wrap"><table class="fund-table claim-table">
    <tr><th>日期</th><th>明細</th><th>憑證號碼</th><th>金額</th>
    <th style="text-align:center">證明</th><th style="text-align:center">狀態</th><th></th></tr>` +
    list.map((c) => `<tr>
      <td>${esc(c.date.slice(5).replace("-", "/"))}</td>
      <td>${esc(c.detail)}</td>
      <td>${esc(c.voucher || "")}</td>
      <td style="font-weight:700">$${fmt(c.amount)}</td>
      <td style="text-align:center">${canClaim()
        ? `<label class="check"><input type="checkbox" data-claim-proof="${c.id}" ${c.proof_given ? "checked" : ""}></label>`
        : (c.proof_given ? "✓" : '<span style="color:var(--red);font-weight:800">未給</span>')}</td>
      <td style="text-align:center"><span style="display:inline-flex;align-items:center;gap:6px"><span class="fund-badge ${c.claimed ? "s2" : "s1"}">${c.claimed ? "已請款" : "未請款"}</span>${isAdmin() ? `<input type="checkbox" data-claim-claimed="${c.id}" ${c.claimed ? "checked" : ""}>` : ""}</span></td>
      <td style="white-space:nowrap">${(isAdmin() || c.created_by === (me() && me().username))
        ? `<button type="button" class="mini-btn" data-claim-edit="${c.id}">修改</button>
           <button type="button" class="mini-btn del" data-claim-del="${c.id}">刪除</button>` : ""}</td>
    </tr>`).join("") + `</table></div>`
    : `<div class="empty">還沒有請領紀錄</div>`;
  $("claimSheet").classList.remove("hidden");
  document.querySelectorAll("[data-claim-proof]").forEach((el) =>
    el.addEventListener("change", () => toggleClaim(Number(el.dataset.claimProof), "proof_given", el.checked)));
  document.querySelectorAll("[data-claim-claimed]").forEach((el) =>
    el.addEventListener("change", () => toggleClaim(Number(el.dataset.claimClaimed), "claimed", el.checked)));
  document.querySelectorAll("[data-claim-edit]").forEach((el) =>
    el.addEventListener("click", () => editClaim(Number(el.dataset.claimEdit))));
  document.querySelectorAll("[data-claim-del]").forEach((el) =>
    el.addEventListener("click", () => deleteClaim(Number(el.dataset.claimDel))));
}

async function toggleClaim(id, field, value) {
  const c = (state.claims || []).find((x) => x.id === id);
  if (!c) return;
  try {
    await api("/api/claims/" + id, {
      method: "PUT",
      body: JSON.stringify({ ...c, [field]: value }),
    });
    await loadState(); openClaims(claimPersonId);
  } catch (e) { alert(e.message); openClaims(claimPersonId); }
}

function editClaim(id) {
  const c = (state.claims || []).find((x) => x.id === id);
  if (!c) return;
  editingClaimId = id;
  $("claimFormTitle").textContent = "修改請領";
  $("claimSubmit").textContent = "儲存修改";
  $("claimCancel").classList.remove("hidden");
  $("claimDate").value = c.date;
  $("claimAmount").value = c.amount;
  $("claimDetail").value = c.detail;
  $("claimVoucher").value = c.voucher || "";
  $("claimProof").checked = !!c.proof_given;
  $("claimClaimed").checked = !!c.claimed;
  setStatus("claimFormStatus", "");
  $("claimForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function submitClaim() {
  const amount = Number($("claimAmount").value);
  const detail = $("claimDetail").value.trim();
  if (!Number.isInteger(amount) || amount <= 0) {
    setStatus("claimFormStatus", "請輸入正確金額", "error"); return;
  }
  if (!detail) { setStatus("claimFormStatus", "請輸入明細", "error"); return; }
  const body = {
    person_id: claimPersonId, date: $("claimDate").value, detail, amount,
    voucher: $("claimVoucher").value.trim(), proof_given: $("claimProof").checked, claimed: $("claimClaimed").checked,
  };
  $("claimSubmit").disabled = true;
  try {
    if (editingClaimId)
      await api("/api/claims/" + editingClaimId, { method: "PUT", body: JSON.stringify(body) });
    else
      await api("/api/claims", { method: "POST", body: JSON.stringify(body) });
    editingClaimId = null;
    await loadState(); openClaims(claimPersonId);
  } catch (e) { setStatus("claimFormStatus", e.message, "error"); }
  $("claimSubmit").disabled = false;
}

async function deleteClaim(id) {
  if (!confirm("確定刪除這筆請領紀錄？")) return;
  try {
    await api("/api/claims/" + id, { method: "DELETE" });
    if (editingClaimId === id) editingClaimId = null;
    await loadState(); openClaims(claimPersonId);
  } catch (e) { alert(e.message); }
}

/* ---------- bulletin board （布告欄） ---------- */
let editingAnnId = null;
let annImageData = [];

function resetAnnForm() {
  editingAnnId = null;
  $("boardFormTitle").textContent = "發布公告";
  $("annSubmit").textContent = "發布公告";
  $("annTitle").value = ""; $("annBody").value = ""; $("annCategory").value = "一般公告";
  annImageData = []; $("annImages").value = ""; renderAnnImgPreview();
  setStatus("annStatus", "");
}

let boardCat = "全部";
function annDate(a) {
  const t = Date.parse(String(a.created_at || "").replace(" ", "T") + "Z");
  if (isNaN(t)) return "";
  const d = new Date(t + 8 * 3600000);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
function commentTime(c) {
  const t = Date.parse(String(c.created_at || "").replace(" ", "T") + "Z");
  if (isNaN(t)) return "";
  const d = new Date(t + 8 * 3600000);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
function renderBoard() {
  $("annOpenBtn").classList.toggle("hidden", !me());
  const cats = ["全部", "一般公告", "工地通知", "安全宣導", "活動訊息"];
  $("boardCats").innerHTML = cats.map((c) =>
    `<button type="button" class="board-cat${c === boardCat ? " active" : ""}" data-board-cat="${c}">${c}</button>`).join("");
  document.querySelectorAll("[data-board-cat]").forEach((el) =>
    el.addEventListener("click", () => { boardCat = el.dataset.boardCat; renderBoard(); }));
  const list = (state.announcements || []).filter((a) => boardCat === "全部" || (a.category || "一般公告") === boardCat);
  $("boardList").innerHTML = list.length ? list.map((a) => {
    const cat = a.category || "一般公告";
    const comments = (state.ann_comments || []).filter((c) => c.ann_id === a.id);
    return `<article class="ann-card cat-${cat}">
      <div class="ann-top"><span class="ann-tag">${esc(cat)}</span>
        <span class="ann-date">${esc(annDate(a))}</span></div>
      <h3>${esc(a.title)}</h3>
      ${a.body ? `<div class="ann-body">${esc(a.body)}</div>` : ""}
      ${annImagesHtml(a)}
      <div class="ann-foot">
        <span class="ann-author"><span class="ann-avatar">${esc((a.author || "?").slice(-1))}</span>${esc(a.author || "")}</span>
        <span class="ann-stats"><span>💬 留言 ${comments.length}</span></span>
      </div>
      ${(isAdmin() || (me() && a.author === me().username)) ? `<div class="row-actions">
        <button type="button" data-ann-edit="${a.id}">修改</button>
        <button type="button" class="del" data-ann-del="${a.id}">刪除</button></div>` : ""}
      <div class="ann-comments">
        ${comments.map((c) => `<div class="ann-comment"><span class="ann-comment-main"><b>${esc(c.author)}</b>：${esc(c.body)}${c.image ? `<br><img class="ann-comment-img" src="${c.image}" alt="" data-ann-img="${c.image}">` : ""}
          ${(isAdmin() || (me() && c.author === me().username))
            ? `<button type="button" class="ann-comment-del" data-comment-del="${c.id}">刪除</button>` : ""}</span><span class="ann-comment-time">${commentTime(c)}</span></div>`).join("")}
        ${me() ? `<div class="ann-comment-form">
          <input type="text" maxlength="500" placeholder="留言..." data-comment-input="${a.id}">
          <label class="mini-btn comment-photo-btn">＋<input type="file" accept="image/*" hidden data-comment-photo="${a.id}"></label>
          <button type="button" class="mini-btn" data-comment-send="${a.id}">送出</button>
        </div>` : ""}
      </div>
    </article>`;
  }).join("") : `<div class="empty">目前沒有公告</div>`;
  document.querySelectorAll("[data-ann-edit]").forEach((el) =>
    el.addEventListener("click", () => editAnn(Number(el.dataset.annEdit))));
  document.querySelectorAll("[data-ann-del]").forEach((el) =>
    el.addEventListener("click", () => deleteAnn(Number(el.dataset.annDel))));
  document.querySelectorAll("[data-comment-send]").forEach((el) =>
    el.addEventListener("click", () => sendComment(Number(el.dataset.commentSend))));
  document.querySelectorAll("[data-comment-input]").forEach((el) =>
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") sendComment(Number(el.dataset.commentInput)); }));
  document.querySelectorAll("[data-comment-photo]").forEach((el) =>
    el.addEventListener("change", async () => {
      const f = el.files[0]; if (!f) return;
      commentPhotos[Number(el.dataset.commentPhoto)] = await compressPhoto(f);
      el.closest(".ann-comment-form").querySelector("[data-comment-input]").placeholder = "已選照片，輸入留言或直接送出";
      el.value = "";
    }));
  document.querySelectorAll("[data-comment-del]").forEach((el) =>
    el.addEventListener("click", async () => {
      if (!confirm("確定刪除這則留言？")) return;
      try { await api("/api/ann-comments/" + el.dataset.commentDel, { method: "DELETE" }); await loadState(); }
      catch (e) { alert(e.message); }
    }));
}

const sendingComments = new Set();
const commentPhotos = {};
async function sendComment(annId) {
  if (sendingComments.has(annId)) return;
  const input = document.querySelector(`[data-comment-input="${annId}"]`);
  const text = input.value.trim();
  const image = commentPhotos[annId] || "";
  if (!text && !image) return;
  sendingComments.add(annId);
  input.value = ""; delete commentPhotos[annId];
  try {
    await api(`/api/announcements/${annId}/comments`, { method: "POST", body: JSON.stringify({ body: text, image }) });
    await loadState();
  } catch (e) { alert(e.message); }
  sendingComments.delete(annId);
}
function annImagesHtml(a) {
  let imgs = [];
  try { imgs = JSON.parse(a.images || "[]"); } catch (e) { imgs = []; }
  if (!Array.isArray(imgs) || !imgs.length) return "";
  return `<div class="ann-images">${imgs.map((src) => `<img src="${src}" alt="" data-ann-img="${src}">`).join("")}</div>`;
}
function renderAnnImgPreview() {
  $("annImgPreview").innerHTML = annImageData.map((src, i) =>
    `<span class="pv"><img src="${src}" alt=""><button type="button" data-ann-img-del="${i}">✕</button></span>`).join("");
  document.querySelectorAll("[data-ann-img-del]").forEach((el) =>
    el.addEventListener("click", () => { annImageData.splice(Number(el.dataset.annImgDel), 1); renderAnnImgPreview(); }));
}
function editAnn(id) {
  const a = (state.announcements || []).find((x) => x.id === id);
  if (!a) return;
  editingAnnId = id;
  $("boardFormTitle").textContent = "修改公告";
  $("annSubmit").textContent = "儲存修改";
  $("annTitle").value = a.title;
  $("annBody").value = a.body || "";
  $("annCategory").value = a.category || "一般公告";
  try { annImageData = JSON.parse(a.images || "[]"); } catch (e) { annImageData = []; }
  if (!Array.isArray(annImageData)) annImageData = [];
  $("annImages").value = ""; renderAnnImgPreview();
  setStatus("annStatus", "");
  $("annSheet").classList.remove("hidden");
}

async function submitAnn() {
  const title = $("annTitle").value.trim();
  if (!title) { setStatus("annStatus", "請輸入公告標題", "error"); return; }
  const body = { title, body: $("annBody").value.trim(), category: $("annCategory").value, images: annImageData };
  $("annSubmit").disabled = true;
  try {
    if (editingAnnId)
      await api("/api/announcements/" + editingAnnId, { method: "PUT", body: JSON.stringify(body) });
    else
      await api("/api/announcements", { method: "POST", body: JSON.stringify(body) });
    resetAnnForm();
    $("annSheet").classList.add("hidden");
    await loadState();
  } catch (e) { setStatus("annStatus", e.message, "error"); }
  $("annSubmit").disabled = false;
}

async function deleteAnn(id) {
  if (!confirm("確定刪除這則公告？")) return;
  try {
    await api("/api/announcements/" + id, { method: "DELETE" });
    if (editingAnnId === id) resetAnnForm();
    await loadState();
  } catch (e) { alert(e.message); }
}

/* ---------- contacts （通訊錄，登入後才看得到） ---------- */
let editingContactId = null;
let contactCat = "office";

function resetContactForm() {
  editingContactId = null;
  $("contactFormTitle").textContent = "新增聯絡人";
  $("contactSubmit").textContent = "新增聯絡人";
  $("contactCancel").classList.add("hidden");
  $("contactName").value = ""; $("contactTitle").value = "";
  $("contactPhone").value = ""; $("contactNote").value = "";
  $("contactPerson").value = ""; $("contactLandline").value = "";
  setStatus("contactStatus", "");
}

function renderContacts() {
  const loggedIn = !!me();
  $("contactsGate").classList.toggle("hidden", loggedIn);
  $("contactsMain").classList.toggle("hidden", !loggedIn);
  $("contactForm").classList.toggle("hidden", !isAdmin());
  if (!loggedIn) return;
  const vendor = contactCat === "vendor";
  document.querySelectorAll("[data-contact-cat]").forEach((b) =>
    b.classList.toggle("active", b.dataset.contactCat === contactCat));
  $("contactPersonRow").classList.toggle("hidden", !vendor);
  $("contactLandlineRow").classList.toggle("hidden", !vendor);
  const q = $("contactSearch").value.trim();
  const list = (state.contacts || []).filter((c) =>
    (c.category || "office") === contactCat &&
    (!q || [c.name, c.title, c.person, c.phone, c.landline]
      .some((v) => (v || "").includes(q))));
  const tel = (v) => v
    ? `<a class="phone" href="tel:${esc(v.replace(/[^0-9+]/g, ""))}">${esc(v)}</a>` : "—";
  const head = vendor
    ? "<tr><th>廠商</th><th>工程項目</th><th>聯絡人</th><th>手機</th><th>市話</th><th>備註</th>"
    : "<tr><th>姓名</th><th>職稱</th><th>電話</th><th>備註</th>";
  const cols = (vendor ? 6 : 4) + (isAdmin() ? 1 : 0);
  $("contactTable").innerHTML = head + (isAdmin() ? "<th>操作</th>" : "") + "</tr>" +
    (list.length ? list.map((c) => `
    <tr>
      <td class="c-name${vendor ? " c-wrap10" : ""}">${esc(c.name)}</td>
      <td class="c-wrap6">${esc(c.title || "—")}</td>
      ${vendor ? `<td class="c-wrap6">${esc(c.person || "—")}</td>` : ""}
      <td>${tel(c.phone)}</td>
      ${vendor ? `<td>${tel(c.landline)}</td>` : ""}
      <td class="c-note">${esc(c.note || "—")}</td>
      ${isAdmin() ? `<td><div class="row-actions">
        <button type="button" data-contact-edit="${c.id}">修改</button>
        <button type="button" class="del" data-contact-del="${c.id}">刪除</button></div></td>` : ""}
    </tr>`).join("")
    : `<tr><td colspan="${cols}" class="c-empty">找不到聯絡人</td></tr>`);
  document.querySelectorAll("[data-contact-edit]").forEach((el) =>
    el.addEventListener("click", () => editContact(Number(el.dataset.contactEdit))));
  document.querySelectorAll("[data-contact-del]").forEach((el) =>
    el.addEventListener("click", () => deleteContact(Number(el.dataset.contactDel))));
}

function editContact(id) {
  const c = (state.contacts || []).find((x) => x.id === id);
  if (!c) return;
  editingContactId = id;
  $("contactFormTitle").textContent = "修改聯絡人";
  $("contactSubmit").textContent = "儲存修改";
  $("contactCancel").classList.remove("hidden");
  $("contactName").value = c.name;
  $("contactTitle").value = c.title || "";
  $("contactPhone").value = c.phone || "";
  $("contactNote").value = c.note || "";
  $("contactPerson").value = c.person || "";
  $("contactLandline").value = c.landline || "";
  setStatus("contactStatus", "");
  $("contactForm").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function submitContact() {
  const name = $("contactName").value.trim();
  if (!name) { setStatus("contactStatus", "請輸入姓名", "error"); return; }
  const body = {
    name, title: $("contactTitle").value.trim(),
    phone: $("contactPhone").value.trim(), note: $("contactNote").value.trim(),
    person: $("contactPerson").value.trim(),
    landline: $("contactLandline").value.trim(),
    category: contactCat,
  };
  $("contactSubmit").disabled = true;
  try {
    if (editingContactId)
      await api("/api/contacts/" + editingContactId, { method: "PUT", body: JSON.stringify(body) });
    else
      await api("/api/contacts", { method: "POST", body: JSON.stringify(body) });
    resetContactForm();
    await loadState();
    setStatus("contactStatus", "已儲存 " + name, "ok");
  } catch (e) { setStatus("contactStatus", e.message, "error"); }
  $("contactSubmit").disabled = false;
}

async function deleteContact(id) {
  const c = (state.contacts || []).find((x) => x.id === id);
  if (!c || !confirm(`確定刪除聯絡人 ${c.name}？`)) return;
  try {
    await api("/api/contacts/" + id, { method: "DELETE" });
    if (editingContactId === id) resetContactForm();
    await loadState();
  } catch (e) { alert(e.message); }
}

/* ---------- change my password / export ---------- */
async function changeMyPassword() {
  const oldPw = $("myOldPassword").value, newPw = $("myNewPassword").value;
  if (!oldPw || newPw.length < 6) {
    setStatus("myPwStatus", "請輸入目前密碼，新密碼至少 6 個字元", "error"); return;
  }
  $("myChangePwBtn").disabled = true;
  try {
    const r = await api("/api/change-password", { method: "POST",
      body: JSON.stringify({ old_password: oldPw, new_password: newPw }) });
    storeSet("mm_admin_token", r.token);
    $("myOldPassword").value = ""; $("myNewPassword").value = "";
    setStatus("myPwStatus", "密碼已更改，下次登入請用新密碼", "ok");
  } catch (e) { setStatus("myPwStatus", e.message, "error"); }
  $("myChangePwBtn").disabled = false;
}

function exportMonthCsv() {
  const y = monthCursor.getFullYear(), m = monthCursor.getMonth();
  const days = new Date(y, m + 1, 0).getDate();
  const prefix = `${y}-${String(m + 1).padStart(2, "0")}-`;
  const byPersonDay = new Map();
  const dailySum = new Array(days + 1).fill(0);
  let opening = 0;
  for (const t of state.transactions) {
    if (!isBonusTx(t) && t.date < prefix + "01") opening += t.amount;
    if (!t.date.startsWith(prefix)) continue;
    const d = Number(t.date.slice(8));
    if (!isBonusTx(t)) dailySum[d] += t.amount;
    const key = t.person_id + "|" + d;
    byPersonDay.set(key, (byPersonDay.get(key) || 0) + t.amount);
  }
  const escCsv = (v) => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v;
  const rows = [["姓名", "餐費剩餘", ...Array.from({ length: days }, (_, i) => `${m + 1}/${i + 1}`)]];
  const people = state.people.filter((x) => x.active);
  for (const p of people) {
    rows.push([p.name, p.balance,
      ...Array.from({ length: days }, (_, i) => byPersonDay.get(p.id + "|" + (i + 1)) || 0)]);
  }
  const total = people.reduce((sum, p) => sum + p.balance, 0) - bonusTotal();
  rows.push(["總計", total, ...Array(days).fill("")]);
  let cum = opening;
  const remain = ["每日剩餘金額", ""], change = ["每日增減金額", ""];
  for (let d = 1; d <= days; d++) { cum += dailySum[d]; remain.push(cum); change.push(dailySum[d]); }
  rows.push(remain, change);
  const csv = "\uFEFF" + rows.map((r) => r.map(escCsv).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `餐費月表-${y}-${String(m + 1).padStart(2, "0")}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function renderPeopleAdmin() {
  const list = state.people.filter((p) => p.active);
  $("peopleAdminList").innerHTML = list.map((p) => `
    <div class="field-row" style="margin-bottom:8px;align-items:center">
      ${avatarHtml(p, 38)}
      <input class="grow text-input" type="text" maxlength="30" value="${esc(p.name)}"
        data-person-name="${p.id}">
      <button class="chip-btn" type="button" data-person-rename="${p.id}">改名</button>
      <label class="chip-btn" style="cursor:pointer">頭像
        <input type="file" accept="image/*" class="hidden" data-person-avatar="${p.id}">
      </label>
      <button class="chip-btn danger" type="button" data-person-del="${p.id}" data-person-del-name="${esc(p.name)}">刪除</button>
    </div>`).join("");
  document.querySelectorAll("[data-person-avatar]").forEach((el) =>
    el.addEventListener("change", () => uploadAvatar(Number(el.dataset.personAvatar), el.files[0])));
  document.querySelectorAll("[data-person-del]").forEach((el) =>
    el.addEventListener("click", async () => {
      if (!confirm(`確定刪除「${el.dataset.personDelName}」？他的餐費紀錄和零用金請領會一起刪掉，不能復原。`)) return;
      try { await api("/api/people/" + el.dataset.personDel, { method: "DELETE" }); await loadState(); }
      catch (e) { alert(e.message); }
    }));
  document.querySelectorAll("[data-person-rename]").forEach((el) =>
    el.addEventListener("click", async () => {
      const id = Number(el.dataset.personRename);
      const input = document.querySelector(`[data-person-name="${id}"]`);
      const name = input.value.trim();
      if (!name) { setStatus("personStatus", "名字不能空白", "error"); return; }
      try {
        await api("/api/people/" + id, { method: "PUT", body: JSON.stringify({ name }) });
        await loadState();
        setStatus("personStatus", "已改名為 " + name + "（帳號與通訊錄同步）", "ok");
      } catch (e) { setStatus("personStatus", e.message, "error"); }
    }));
}

async function uploadAvatar(id, file) {
  if (!file) return;
  const p = state.people.find((x) => x.id === id);
  try {
    const url = URL.createObjectURL(file);
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const size = 160, canvas = document.createElement("canvas");
    canvas.width = size; canvas.height = size;
    const side = Math.min(img.width, img.height);
    canvas.getContext("2d").drawImage(img,
      (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
    URL.revokeObjectURL(url);
    const avatar = canvas.toDataURL("image/jpeg", 0.82);
    await api("/api/people/" + id, { method: "PUT",
      body: JSON.stringify({ name: p.name, avatar }) });
    await loadState();
    setStatus("personStatus", "已更新 " + p.name + " 的頭像", "ok");
  } catch (e) { setStatus("personStatus", "頭像上傳失敗：" + e.message, "error"); }
}

/* ---------- calendar （行事曆，桌曆式） ---------- */
const HOLIDAYS = {
  "2026-01-01":"元旦","2026-02-15":"小年夜","2026-02-16":"除夕","2026-02-17":"春節","2026-02-18":"春節","2026-02-19":"春節","2026-02-20":"補假","2026-02-27":"補假","2026-02-28":"和平紀念日","2026-04-03":"補假","2026-04-04":"兒童節","2026-04-05":"清明節","2026-04-06":"補假","2026-05-01":"勞動節","2026-06-19":"端午節","2026-09-25":"中秋節","2026-09-28":"教師節","2026-10-09":"補假","2026-10-10":"國慶日","2026-10-25":"光復節","2026-10-26":"補假","2026-12-25":"行憲紀念日",
  "2027-01-01":"元旦","2027-02-04":"小年夜","2027-02-05":"除夕","2027-02-06":"春節","2027-02-07":"春節","2027-02-08":"春節","2027-02-09":"補假","2027-02-10":"補假","2027-02-28":"和平紀念日","2027-03-01":"補假","2027-04-04":"兒童節","2027-04-05":"清明節","2027-04-06":"補假","2027-04-30":"補假","2027-05-01":"勞動節","2027-06-09":"端午節","2027-09-15":"中秋節","2027-09-28":"教師節","2027-10-10":"國慶日","2027-10-11":"補假","2027-10-25":"光復節","2027-12-24":"補假","2027-12-25":"行憲紀念日","2027-12-31":"補假"
};
let calCursor = new Date(); calCursor.setDate(1);
let calSelected = null, editingEventId = null;
const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;

function resetCalForm() {
  editingEventId = null;
  $("calFormTitle").textContent = "新增行程";
  $("calSubmit").textContent = "新增行程";
  $("calCancel").classList.add("hidden");
  $("calDelete").classList.add("hidden");
  $("calTitle").value = ""; $("calTime").value = ""; $("calCategory").value = "施工";
  fillCalPeople([]);
  setStatus("calStatus", "");
}

function eventPeople(e) { try { return JSON.parse(e.people || "[]"); } catch { return []; } }
let calSelectedPeople = new Set();
function fillCalPeople(selected) {
  calSelectedPeople = new Set(selected);
  renderCalPeopleChips();
}
function renderCalPeopleChips() {
  $("calPeopleChips").innerHTML = [...calSelectedPeople].map((n) =>
    `<span class="people-chip" data-cal-chip="${esc(n)}">${esc(n)} ✕</span>`).join("");
  document.querySelectorAll("[data-cal-chip]").forEach((el) =>
    el.addEventListener("click", () => { calSelectedPeople.delete(el.dataset.calChip); renderCalPeopleChips(); }));
}
function openPeoplePicker() {
  const names = state.account_names || [];
  $("peoplePickList").innerHTML = names.map((n) =>
    `<button type="button" class="people-pick${calSelectedPeople.has(n) ? " on" : ""}" data-people-pick="${esc(n)}">${esc(n)}</button>`).join("");
  document.querySelectorAll("[data-people-pick]").forEach((el) =>
    el.addEventListener("click", () => {
      const n = el.dataset.peoplePick;
      calSelectedPeople.has(n) ? calSelectedPeople.delete(n) : calSelectedPeople.add(n);
      el.classList.toggle("on");
      renderCalPeopleChips();
    }));
  $("peopleSheet").classList.remove("hidden");
}
function renderCalendar() {
  const y = calCursor.getFullYear(), m = calCursor.getMonth();
  $("calLabel").textContent = `${y} 年 ${m + 1} 月`;
  const first = new Date(y, m, 1), start = new Date(y, m, 1 - first.getDay());
  const today = isoDate(new Date());
  if (!calSelected) calSelected = today;
  const byDate = new Map();
  for (const e of [...(state.events || [])].sort((a,b)=>String(a.note||"99").localeCompare(String(b.note||"99")))) {
    if (!byDate.has(e.date)) byDate.set(e.date, []);
    byDate.get(e.date).push(e);
  }
  let html = ["日","一","二","三","四","五","六"].map((w, i) =>
    `<div class="cal-head ${i === 0 || i === 6 ? "weekend" : ""}">${w}</div>`).join("");
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const iso = isoDate(d), wd = d.getDay();
    const holiday = HOLIDAYS[iso];
    const red = wd === 0 || wd === 6 || holiday;
    const evs = byDate.get(iso) || [];
    html += `<div class="cal-cell ${d.getMonth() !== m ? "other" : ""} ${iso === today ? "today" : ""} ${iso === calSelected ? "selected" : ""}" data-cal-date="${iso}">
      <div class="cal-day ${red ? "weekend" : ""}">${d.getDate()}${evs.length ? `<span class="cal-dot"></span>` : ""}${holiday ? ` <span class="cal-holiday">${holiday}</span>` : ""}</div>
      ${evs.slice(0,2).map((e) => `<div class="cal-event">${/^\d{2}:\d{2}$/.test(e.note||"") ? esc(e.note) + " " : ""}${esc(e.title)}</div>`).join("")}
    </div>`;
  }
  $("calGrid").innerHTML = html;
  document.querySelectorAll("[data-cal-date]").forEach((el) =>
    el.addEventListener("click", () => {
      calSelected = el.dataset.calDate;
      renderCalendar();
    }));
  if (!$("calDate").value) $("calDate").value = calSelected;
  const dayEvents = byDate.get(calSelected) || [];
  const selDate = new Date(calSelected + "T00:00:00");
  const weekNames = ["日","一","二","三","四","五","六"];
  $("calDayList").innerHTML =
    `<div class="cal-day-head"><div><span style="font-size:19px;font-weight:800">${calSelected === today ? "本日行程" : "當日行程"}</span>` +
    `<span class="cal-date-label">${selDate.getMonth() + 1}月${selDate.getDate()}日 星期${weekNames[selDate.getDay()]}</span></div>` +
    `<span class="cal-count">共 ${dayEvents.length} 項</span></div>` +
    `<div class="cal-day-scroll">` +
    (dayEvents.length ? dayEvents.map((e) => `
      <div class="cal-item" data-event-open="${e.id}">
        <span class="cal-time cal-time-${esc(e.category || "施工")}">${/^\d{2}:\d{2}$/.test(e.note||"") ? esc(e.note) : "全天"}</span>
        <div class="cal-item-main"><div class="cal-item-title">${esc(e.title)}</div>
          <div class="cal-item-author">${esc(e.author || "")}${eventPeople(e).length ? `・標記：${esc(eventPeople(e).join("、"))}` : ""}</div></div>
        <span class="cal-tag cal-tag-${esc(e.category || "施工")}">${esc(e.category || "施工")}</span>
      </div>`).join("")
      : `<div class="empty">這天還沒有行程</div>`) + `</div>` +
    `<button id="calAddBtn" class="primary-btn" type="button">＋ 新增行程</button>`;
  $("calAddBtn").addEventListener("click", () => {
    resetCalForm(); $("calDate").value = calSelected;
    $("calSheet").classList.remove("hidden");
  });
  document.querySelectorAll("[data-event-open]").forEach((el) =>
    el.addEventListener("click", () => editEvent(Number(el.dataset.eventOpen))));
}

function editEvent(id) {
  const e = (state.events || []).find((x) => x.id === id);
  if (!e) return;
  editingEventId = id;
  $("calFormTitle").textContent = "修改行程";
  $("calSubmit").textContent = "儲存修改";
  $("calCancel").classList.remove("hidden");
  $("calDelete").classList.remove("hidden");
  $("calDate").value = e.date; $("calTitle").value = e.title; $("calTime").value = /^\d{2}:\d{2}$/.test(e.note||"") ? e.note : "";
  $("calCategory").value = e.category || "施工";
  fillCalPeople(eventPeople(e));
  $("calSheet").classList.remove("hidden");
  setStatus("calStatus", "");
}

async function submitEvent() {
  const date = $("calDate").value, title = $("calTitle").value.trim();
  if (!date || !title) { setStatus("calStatus", "請選日期並輸入行程", "error"); return; }
  const people = [...calSelectedPeople];
  const body = { date, title, note: $("calTime").value, category: $("calCategory").value, people };
  $("calSubmit").disabled = true;
  try {
    if (editingEventId)
      await api("/api/events/" + editingEventId, { method: "PUT", body: JSON.stringify(body) });
    else
      await api("/api/events", { method: "POST", body: JSON.stringify(body) });
    calSelected = date;
    calCursor = new Date(date + "T00:00:00"); calCursor.setDate(1);
    resetCalForm();
    $("calSheet").classList.add("hidden");
    await loadState();
    setStatus("calStatus", "已儲存 " + title, "ok");
  } catch (e) { setStatus("calStatus", e.message, "error"); }
  $("calSubmit").disabled = false;
}

async function deleteEvent(id) {
  const e = (state.events || []).find((x) => x.id === id);
  if (!e || !confirm(`確定刪除行程「${e.title}」？`)) return;
  try {
    await api("/api/events/" + id, { method: "DELETE" });
    if (editingEventId === id) resetCalForm();
    $("calSheet").classList.add("hidden");
    await loadState();
  } catch (err) { alert(err.message); }
}


/* ---------- todos （工作待辦） ---------- */
let editingTodoId = null;
const TODO_STATUS = ["未回覆", "已回覆", "已完成"];

function todoAssignees(id) {
  return (state.todo_assignees || []).filter((a) => a.todo_id === id);
}
function renderTodos() {
  const today = isoDate(new Date());
  const mine = me() ? (state.todo_assignees || []).filter(
    (a) => a.username === me().username && a.status === 0).length : 0;
  const rem = $("todoReminder");
  rem.classList.toggle("hidden", !mine);
  if (mine) rem.textContent = `你有 ${mine} 件待辦未回覆，點這裡查看`;
  const list = [...(state.todos || [])].map((t) => {
    const asg = todoAssignees(t.id);
    return { ...t, asg, allDone: asg.length > 0 && asg.every((a) => a.status === 2) };
  }).sort((a, b) => (a.allDone - b.allDone) || a.due.localeCompare(b.due) || a.id - b.id);
  $("todoList").innerHTML = list.length ? list.map((t) => {
    const replied = t.asg.filter((a) => a.status >= 1).length;
    const dueCls = t.allDone ? "" : t.due < today ? "overdue" : t.due === today ? "today" : "";
    const dueTxt = t.allDone ? t.due.slice(5).replace("-", "/")
      : t.due < today ? `已逾期・${t.due.slice(5).replace("-", "/")}`
      : t.due === today ? `今天到期・${t.due.slice(5).replace("-", "/")}`
      : `期限 ${t.due.slice(5).replace("-", "/")}`;
    const myAsg = me() ? t.asg.find((a) => a.username === me().username) : null;
    const canEdit = isAdmin() || (me() && t.author === me().username);
    return `<article class="todo-card ${t.allDone ? "done" : ""}">
      <div class="todo-head"><div class="todo-title">${esc(t.title)}</div>
      <div class="todo-due ${dueCls}">${dueTxt}</div></div>
      <div class="todo-meta">${t.note ? esc(t.note) + " ・ " : ""}建立者：${esc(t.author || "")} ・ 進度 ${replied}/${t.asg.length} 已回覆${t.allDone ? " ・ 全部完成 ✓" : ""}</div>
      <div class="todo-chips">${t.asg.map((a) =>
        `<span class="todo-chip s${a.status}">${esc(a.username)} ${a.status === 2 ? "✓ " : ""}${TODO_STATUS[a.status]}</span>`).join("")}</div>
      ${myAsg && !t.allDone ? `<div class="todo-mybtns">
        <button type="button" class="b1" data-todo-status="${t.id}:1">我已回覆</button>
        <button type="button" class="b2" data-todo-status="${t.id}:2">我已完成</button></div>` : ""}
      ${canEdit ? `<div class="row-actions">
        <button type="button" data-todo-edit="${t.id}">修改</button>
        <button type="button" class="del" data-todo-del="${t.id}">刪除</button></div>` : ""}
    </article>`;
  }).join("") : `<div class="empty">目前沒有待辦</div>`;
  document.querySelectorAll("[data-todo-status]").forEach((el) =>
    el.addEventListener("click", async () => {
      const [id, st] = el.dataset.todoStatus.split(":").map(Number);
      try { await api(`/api/todos/${id}/status`, { method: "PUT", body: JSON.stringify({ status: st }) }); await loadState(); }
      catch (e) { alert(e.message); }
    }));
  document.querySelectorAll("[data-todo-edit]").forEach((el) =>
    el.addEventListener("click", () => editTodo(Number(el.dataset.todoEdit))));
  document.querySelectorAll("[data-todo-del]").forEach((el) =>
    el.addEventListener("click", () => deleteTodo(Number(el.dataset.todoDel))));
}
function fillTodoPeople(selected) {
  $("todoPeople").innerHTML = (state.account_names || []).map((n) =>
    `<label><input type="checkbox" value="${esc(n)}" ${selected.includes(n) ? "checked" : ""}>${esc(n)}</label>`).join("");
}
function openTodoForm(todo) {
  editingTodoId = todo ? todo.id : null;
  $("todoFormTitle").textContent = todo ? "修改待辦" : "新增待辦";
  $("todoSubmit").textContent = todo ? "儲存修改" : "新增待辦";
  $("todoTitle").value = todo ? todo.title : "";
  $("todoNote").value = todo ? (todo.note || "") : "";
  $("todoDue").value = todo ? todo.due : isoDate(new Date());
  fillTodoPeople(todo ? todoAssignees(todo.id).map((a) => a.username) : []);
  setStatus("todoFormStatus", "");
  $("todoSheet").classList.remove("hidden");
}
function editTodo(id) {
  const t = (state.todos || []).find((x) => x.id === id);
  if (t) openTodoForm(t);
}
async function submitTodo() {
  const title = $("todoTitle").value.trim();
  const assignees = [...document.querySelectorAll("#todoPeople input:checked")].map((i) => i.value);
  if (!title) { setStatus("todoFormStatus", "請輸入事情", "error"); return; }
  if (!$("todoDue").value) { setStatus("todoFormStatus", "請選期限", "error"); return; }
  if (!assignees.length) { setStatus("todoFormStatus", "請至少選一個人", "error"); return; }
  const body = { title, note: $("todoNote").value.trim(), due: $("todoDue").value, assignees };
  $("todoSubmit").disabled = true;
  try {
    if (editingTodoId) await api("/api/todos/" + editingTodoId, { method: "PUT", body: JSON.stringify(body) });
    else await api("/api/todos", { method: "POST", body: JSON.stringify(body) });
    $("todoSheet").classList.add("hidden");
    await loadState();
  } catch (e) { setStatus("todoFormStatus", e.message, "error"); }
  $("todoSubmit").disabled = false;
}
async function deleteTodo(id) {
  if (!confirm("確定刪除這筆待辦？")) return;
  try { await api("/api/todos/" + id, { method: "DELETE" }); await loadState(); }
  catch (e) { alert(e.message); }
}


/* ---------- petty-cash fund application （零用金申請，獨立於零用金管理） ---------- */
let editingFundId = null;
let fundMonth = null;
let fundBatchMode = false;
const fundSelected = new Set();
const FUND_STATUS = ["待請領", "已請領未放款", "已放款"];
function renderFund() {
  const ofr = $("overviewFundRow"); if (ofr) ofr.classList.toggle("hidden", !isAdmin());
  const list = state.fund_claims || [];
  const fund = Number(state.petty_fund || 0);
  const spent = list.filter((c) => c.status < 2).reduce((s, c) => s + c.amount, 0);
  const unpaid = list.filter((c) => c.status === 1).reduce((s, c) => s + c.amount, 0);
  $("fundRemaining").textContent = "$" + fmt(fund - spent);
  $("fundRemainingNote").textContent = `實際剩餘 $${fmt(fund)} － 明細合計 $${fmt(spent)}`;
  $("fundUnpaid").textContent = "$" + fmt(Number(state.last_month_claim || 0));
  $("fundAdminBar").classList.toggle("hidden", !isAdmin());
  if (isAdmin() && document.activeElement !== $("fundAmount")) $("fundAmount").value = fund || "";
  if (isAdmin() && document.activeElement !== $("fundLastMonth")) $("fundLastMonth").value = Number(state.last_month_claim || 0) || "";
  const extraMonths = [...(state.fund_months || []), ...JSON.parse(localStorage.getItem("mm_fund_months") || "[]")]
    .filter((m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m));
  const curMonth = isoDate(new Date()).slice(0, 7);
  const months = [...new Set([...list.map((c) => c.claim_month || c.date.slice(0, 7)), ...extraMonths, curMonth])].sort().reverse();
  if (!fundMonth) fundMonth = curMonth;
  const rocLabel = (m) => `${Number(m.slice(0, 4)) - 1911}年${Number(m.slice(5))}月`;
  $("fundMonths").innerHTML = months.map((m) =>
    `<button type="button" class="board-cat${m === fundMonth ? " active" : ""}" data-fund-month="${m}">${rocLabel(m)}</button>`).join("") +
    `<button type="button" class="board-cat" id="fundAddMonth">＋ 新增月份</button>` +
    `<span style="margin-left:auto;color:#f2c94c;font-weight:800">${rocLabel(fundMonth)}合計 $${fmt(list.filter((c) => fundMonth === "all" || (c.claim_month || c.date.slice(0, 7)) === fundMonth).reduce((s2, c) => s2 + c.amount, 0))}</span>`;
  document.querySelectorAll("[data-fund-month]").forEach((el) =>
    el.addEventListener("click", () => { fundMonth = el.dataset.fundMonth; fundSelected.clear(); renderFund(); }));
  $("fundAddMonth").addEventListener("click", async () => {
    const cur = new Date();
    const def = `${cur.getFullYear() - 1911}年${cur.getMonth() + 1}月`;
    const input = prompt("新增月份（民國年，例如 116年1月）", def);
    if (!input) return;
    const m = input.trim().match(/^(\d{2,3})\s*年\s*(\d{1,2})\s*月?$/);
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) { alert("格式要像 116年1月"); return; }
    const ym = `${Number(m[1]) + 1911}-${String(Number(m[2])).padStart(2, "0")}`;
    const extra = JSON.parse(localStorage.getItem("mm_fund_months") || "[]");
    if (!extra.includes(ym)) { extra.push(ym); localStorage.setItem("mm_fund_months", JSON.stringify(extra)); }
    fundMonth = ym;
    fundSelected.clear();
    try { await api("/api/fund-months", { method: "POST", body: JSON.stringify({ claim_month: ym }) }); await loadState(); }
    catch (e) { renderFund(); }
  });
  const view = list.filter((c) => fundMonth === "all" || (c.claim_month || c.date.slice(0, 7)) === fundMonth);
  const selTotal = view.filter((c) => fundSelected.has(c.id)).reduce((s2, c) => s2 + c.amount, 0);
  $("fundBatchBar").className = fundBatchMode ? "fund-batch-bar" : "hidden";
  $("fundBatchBar").innerHTML = fundBatchMode ?
    `<span><b>批量操作中・已選 ${fundSelected.size} 筆 $${fmt(selTotal)}</b></span>
     <span style="display:flex;gap:8px;flex-wrap:wrap">
       <button type="button" class="mini-btn" data-fund-batch-status="1">改已請領未放款</button>
       <button type="button" class="mini-btn" data-fund-batch-status="2">改已放款</button>
       <button type="button" class="mini-btn" data-fund-batch-status="0">改待請領</button>
       <button type="button" class="mini-btn" id="fundBatchMove">移到月份</button>
       <button type="button" class="mini-btn" id="fundBatchAll">全選</button>
       <button type="button" class="mini-btn" id="fundBatchDone">完成</button>
     </span>` : "";
  if (fundBatchMode) {
    document.querySelectorAll("[data-fund-batch-status]").forEach((el) =>
      el.addEventListener("click", async () => {
        if (!fundSelected.size) { alert("請先勾選項目"); return; }
        const st = Number(el.dataset.fundBatchStatus);
        if (!confirm(`確定把已選 ${fundSelected.size} 筆改為「${FUND_STATUS[st]}」？`)) return;
        try {
          await api("/api/fund-batch", { method: "POST", body: JSON.stringify({ ids: [...fundSelected], status: st }) });
          fundSelected.clear();
          await loadState();
        } catch (e) { alert(e.message); }
      }));
    $("fundBatchMove").addEventListener("click", async () => {
      if (!fundSelected.size) { alert("請先勾選項目"); return; }
      const curYm = fundMonth === "all" ? isoDate(new Date()).slice(0, 7) : fundMonth;
      const input = prompt("移到哪個月份？（民國年，例如 116年1月）", rocLabel(curYm));
      if (!input) return;
      const roc = input.trim().match(/^(\d{2,3})\s*年\s*(\d{1,2})\s*月?$/);
      const west = input.trim().match(/^(\d{4})-(\d{1,2})$/);
      const mm = roc ? Number(roc[2]) : west ? Number(west[2]) : 0;
      if ((!roc && !west) || mm < 1 || mm > 12) { alert("格式要像 116年1月"); return; }
      const ym = `${roc ? Number(roc[1]) + 1911 : Number(west[1])}-${String(mm).padStart(2, "0")}`;
      try {
        await api("/api/fund-batch", { method: "POST", body: JSON.stringify({ ids: [...fundSelected], claim_month: ym }) });
        fundSelected.clear();
        fundMonth = ym;
        await loadState();
      } catch (e) { alert(e.message); }
    });
    $("fundBatchAll").addEventListener("click", () => {
      const allSel = view.every((c) => fundSelected.has(c.id));
      view.forEach((c) => allSel ? fundSelected.delete(c.id) : fundSelected.add(c.id));
      renderFund();
    });
    $("fundBatchDone").addEventListener("click", () => { fundBatchMode = false; fundSelected.clear(); renderFund(); });
  }
  const rows = view.map((c) => {
    const canEdit = isAdmin() || (me() && c.author === me().username);
    return `<tr>${fundBatchMode ? `<td style="width:36px;text-align:center"><input type="checkbox" data-fund-sel="${c.id}" ${fundSelected.has(c.id) ? "checked" : ""} style="width:20px;height:20px"></td>` : ""}
      <td>${esc(c.date.slice(5).replace("-", "/"))}</td>
      <td>${esc(c.person ? c.person + "・" + c.detail : c.detail)}</td><td>${esc(c.voucher || "")}</td><td style="font-weight:700">$${fmt(c.amount)}</td>
      <td style="text-align:center">${c.proof ? "✓" : '<span style="color:var(--red);font-weight:800">未給</span>'}</td>
      <td style="text-align:center"><span class="fund-badge s${c.status}">${c.status === 1 ? "未放款" : FUND_STATUS[c.status]}</span></td>
      <td style="white-space:nowrap">${canEdit && !fundBatchMode ? `<button type="button" class="mini-btn" data-fund-edit="${c.id}">修改</button>
      <button type="button" class="mini-btn del" data-fund-del="${c.id}">刪除</button>` : ""}</td></tr>`;
  }).join("");
  $("fundTable").innerHTML = `<tr>${fundBatchMode ? "<th></th>" : ""}<th>日期</th><th>明細</th><th>憑證號碼</th>
    <th>金額</th><th style="text-align:center">證明</th>
    <th style="text-align:center">狀態</th><th></th></tr>` +
    (rows || `<tr><td colspan="8" class="empty">這個月目前沒有請領明細</td></tr>`);
  $("fundTotalRow").innerHTML = `<span>未放款合計</span><span style="color:#ea580c">$${fmt(list.reduce((s2, c) => s2 + c.amount, 0))}</span>`;
  document.querySelectorAll("[data-fund-sel]").forEach((el) =>
    el.addEventListener("change", () => {
      const id = Number(el.dataset.fundSel);
      el.checked ? fundSelected.add(id) : fundSelected.delete(id);
      renderFund();
    }));
  document.querySelectorAll("[data-fund-edit]").forEach((el) =>
    el.addEventListener("click", () => openFundForm(list.find((c) => c.id === Number(el.dataset.fundEdit)))));
  document.querySelectorAll("[data-fund-del]").forEach((el) =>
    el.addEventListener("click", async () => {
      if (!confirm("確定刪除這筆請領？")) return;
      try { await api("/api/fund-claims/" + el.dataset.fundDel, { method: "DELETE" }); await loadState(); }
      catch (e) { alert(e.message); }
    }));
}

function exportFund() {
  const all = state.fund_claims || [];
  const list = [...all]
    .filter((c) => !fundMonth || (c.claim_month || c.date.slice(0, 7)) === fundMonth)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const fund = Number(state.petty_fund || 0);
  const roc = (ym) => `${Number(ym.slice(0, 4)) - 1911}/${Number(ym.slice(5))}月`;
  const rocDate = (d) => `${Number(d.slice(0, 4)) - 1911}/${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  const taxOf = (c) => c.calc_tax ? Math.round(c.amount / 21) : 0;
  const total = list.reduce((s2, c) => s2 + c.amount, 0);
  const taxTotal = list.reduce((s2, c) => s2 + taxOf(c), 0);
  // styles: 0 default, 1 title, 2 month, 3 header, 4 center, 5 money, 6 total-label, 7 total-money, 8 label, 9 big-money, 10 right-gray
  const rowsXml = [];
  const cell = (ref, val, style, isNum) =>
    `<c r="${ref}" s="${style}"${isNum ? "" : ' t="inlineStr"'}>${isNum ? `<v>${val}</v>` : `<is><t>${esc(val)}</t></is>`}</c>`;
  rowsXml.push(`<row r="1" ht="36" customHeight="1">${cell("A1", roc(fundMonth), 2)}${cell("B1", "零用金請款單－明新安居", 1)}</row>`);
  rowsXml.push(`<row r="2" ht="24" customHeight="1">${cell("A2", "請款人：黃浚易", 0)}${["B","C","D","E"].map((c2) => cell(c2 + "2", "", 0)).join("")}${cell("F2", `共 ${list.length} 筆`, 10)}</row>`);
  rowsXml.push(`<row r="3" ht="26" customHeight="1">${["日　期", "摘　要", "支　出", "營業稅", "合　計", "憑證"].map((t, i) => cell("ABCDEF"[i] + "3", t, 3)).join("")}</row>`);
  list.forEach((c, i) => {
    const r = 4 + i, tax = taxOf(c);
    const detail = (c.person ? c.person + "・" : "") + c.detail;
    rowsXml.push(`<row r="${r}" ht="22" customHeight="1">` +
      cell("A" + r, rocDate(c.date), 4) + cell("B" + r, detail, 0) +
      cell("C" + r, c.amount - tax, 5, true) +
      (tax ? cell("D" + r, tax, 5, true) : cell("D" + r, "－", 4)) +
      cell("E" + r, c.amount, 5, true) + cell("F" + r, c.voucher || "", 4) + `</row>`);
  });
  const tr = 4 + list.length;
  rowsXml.push(`<row r="${tr}" ht="28" customHeight="1">${cell("A" + tr, "", 6)}${cell("B" + tr, "合　計", 6)}${cell("C" + tr, total - taxTotal, 7, true)}${taxTotal ? cell("D" + tr, taxTotal, 7, true) : cell("D" + tr, "－", 6)}${cell("E" + tr, total, 7, true)}${cell("F" + tr, "", 6)}</row>`);
  rowsXml.push(`<row r="${tr + 1}" ht="28" customHeight="1">${cell("A" + (tr + 1), "零用金保管", 8)}${cell("B" + (tr + 1), fund, 9, true)}${cell("C" + (tr + 1), "本期請款", 8)}${cell("D" + (tr + 1), total, 9, true)}${cell("E" + (tr + 1), "", 8)}${cell("F" + (tr + 1), "", 8)}</row>`);
  rowsXml.push(`<row r="${tr + 2}" ht="26" customHeight="1">${cell("A" + (tr + 2), "核　准", 3)}${cell("B" + (tr + 2), "會　計", 3)}${cell("C" + (tr + 2), "工地主管", 3)}${cell("D" + (tr + 2), "", 3)}${cell("E" + (tr + 2), "申請人", 3)}${cell("F" + (tr + 2), "", 3)}</row>`);
  rowsXml.push(`<row r="${tr + 3}" ht="60" customHeight="1">${["A","B","C","D","E","F"].map((c2) => cell(c2 + (tr + 3), "", 0)).join("")}</row>`);
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<dimension ref="A1:F${tr + 3}"/>
<sheetViews><sheetView workbookViewId="0"><selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>
<sheetFormatPr baseColWidth="8" defaultRowHeight="15"/>
<cols><col min="1" max="1" width="15" customWidth="1"/><col min="2" max="2" width="44" customWidth="1"/><col min="3" max="3" width="12" customWidth="1"/><col min="4" max="4" width="10" customWidth="1"/><col min="5" max="5" width="12" customWidth="1"/><col min="6" max="6" width="17" customWidth="1"/></cols>
<sheetData>${rowsXml.join("")}</sheetData>
<mergeCells count="7"><mergeCell ref="B1:F1"/><mergeCell ref="A2:E2"/><mergeCell ref="D${tr + 1}:F${tr + 1}"/><mergeCell ref="C${tr + 2}:D${tr + 2}"/><mergeCell ref="E${tr + 2}:F${tr + 2}"/><mergeCell ref="C${tr + 3}:D${tr + 3}"/><mergeCell ref="E${tr + 3}:F${tr + 3}"/></mergeCells>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0"/><numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0"/></numFmts>
<fonts count="4"><font><sz val="12"/><name val="微軟正黑體"/></font><font><b/><sz val="18"/><name val="微軟正黑體"/></font><font><b/><sz val="14"/><name val="微軟正黑體"/></font><font><color rgb="FF888888"/><sz val="11"/><name val="微軟正黑體"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF2F7"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFCEEE2"/></patternFill></fill></fills>
<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/></border><border><left style="medium"><color auto="1"/></left><right style="medium"><color auto="1"/></right><top style="medium"><color auto="1"/></top><bottom style="medium"><color auto="1"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="11">
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyNumberFormat="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="164" fontId="2" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="165" fontId="2" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyNumberFormat="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const files = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="零用金請款單" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": sheet,
    "xl/styles.xml": styles,
  };
  const blob = zipStore(files);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `零用金請款單-${roc(fundMonth)}.xlsx`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function zipStore(files) {
  const enc = new TextEncoder();
  const crcTable = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (bytes) => {
    let c = 0xFFFFFFFF;
    for (const b of bytes) c = crcTable[(c ^ b) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  };
  const parts = [], central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = enc.encode(name), data = enc.encode(content), crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true);
    head.setUint16(6, 0x0800, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, data.length, true); head.setUint32(22, data.length, true);
    head.setUint16(26, nameBytes.length, true);
    parts.push(new Uint8Array(head.buffer), nameBytes, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
    cen.setUint16(28, nameBytes.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cenSize = central.reduce((s2, p) => s2 + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  const count = Object.keys(files).length;
  end.setUint16(8, count, true); end.setUint16(10, count, true);
  end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)],
    { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

function openFundForm(c) {
  editingFundId = c ? c.id : null;
  $("fundFormTitle").textContent = c ? "修改請領" : "新增請領";
  $("fundSubmit").textContent = c ? "儲存修改" : "新增請領";
  $("fundDate").value = c ? c.date : isoDate(new Date());
  $("fundDetail").value = c ? c.detail : "";
  $("fundClaimAmount").value = c ? c.amount : "";
  $("fundVoucher").value = c ? (c.voucher || "") : "";
  $("fundProof").checked = c ? !!c.proof : false;
  $("fundCalcTax").checked = c ? !!c.calc_tax : false;
  $("fundClaimStatus").value = c ? String(c.status) : "0";
  $("fundClaimMonth").value = c ? (c.claim_month || c.date.slice(0, 7)) : (fundMonth && fundMonth !== "all" ? fundMonth : isoDate(new Date()).slice(0, 7));
  setStatus("fundFormStatus", "");
  $("fundSheet").classList.remove("hidden");
}
async function submitFund() {
  const body = { date: $("fundDate").value, person: "",
    detail: $("fundDetail").value.trim(), amount: Number($("fundClaimAmount").value),
    voucher: $("fundVoucher").value.trim(), proof: $("fundProof").checked, status: Number($("fundClaimStatus").value), claim_month: $("fundClaimMonth").value, calc_tax: $("fundCalcTax").checked };
  if (!body.date || !body.detail || !body.amount)
    { setStatus("fundFormStatus", "請填日期、明細與金額", "error"); return; }
  $("fundSubmit").disabled = true;
  try {
    if (editingFundId) await api("/api/fund-claims/" + editingFundId, { method: "PUT", body: JSON.stringify(body) });
    else await api("/api/fund-claims", { method: "POST", body: JSON.stringify(body) });
    $("fundSheet").classList.add("hidden");
    await loadState();
  } catch (e) { setStatus("fundFormStatus", e.message, "error"); }
  $("fundSubmit").disabled = false;
}


/* ---------- notifications （工作待辦逾期提醒） ---------- */
let notifyAutoShown = false;
function notifyItems() {
  if (!me()) return [];
  const today = new Date(isoDate(new Date()) + "T00:00:00");
  const items = [];
  for (const t of state.todos || []) {
    const unreplied = todoAssignees(t.id).filter((a) => a.status === 0 &&
      (a.username === me().username || isAdmin()));
    if (!unreplied.length) continue;
    const days = Math.round((new Date(t.due + "T00:00:00") - today) / 86400000);
    if (days > 5) continue;
    const stage = days <= 0 ? "today" : days <= 1 ? "d1" : "d5";
    items.push({ todo: t, days, stage,
      group: days <= 0 ? "今天逾期" : "即將逾期",
      who: unreplied.map((a) => a.username).join("、"),
      key: t.id + ":" + stage });
  }
  for (const e of state.events || []) {
    if (!eventPeople(e).includes(me().username)) continue;
    if (e.date < isoDate(new Date())) continue;
    items.push({ event: e, days: 99, group: "行程標記",
      key: "ev:" + e.id + ":" + e.date + ":" + e.title });
  }
  return items.sort((a, b) => a.days - b.days);
}
function notifyReadKey() { return "mm_notify_read_" + (me() ? me().username : ""); }
function notifyReadSet() {
  try { return new Set(JSON.parse(localStorage.getItem(notifyReadKey()) || "[]")); }
  catch { return new Set(); }
}
function renderNotify() {
  const items = notifyItems();
  const read = notifyReadSet();
  const unread = items.filter((i) => !read.has(i.key));
  $("notifyDot").classList.toggle("hidden", !unread.length);
  const groupHtml = (name) => {
    const g = items.filter((i) => i.group === name);
    if (!g.length) return "";
    return `<div class="notify-group${name === "今天逾期" ? " urgent" : ""}">${name}（${g.length}）</div>` +
      g.map((i) => `<div class="notify-item" data-notify-go="${i.todo.id}">
        <div class="n-title">${esc(i.todo.title)}${read.has(i.key) ? "" : " 🔴"}</div>
        <div class="n-meta">期限 ${i.todo.due.slice(5).replace("-", "/")}${i.days < 0 ? `・已逾期 ${-i.days} 天` : i.days === 0 ? "・今天到期" : `・剩 ${i.days} 天`}・未回覆：${esc(i.who)}</div>
      </div>`).join("");
  };
  const evGroup = (() => {
    const g = items.filter((i) => i.group === "行程標記");
    if (!g.length) return "";
    return `<div class="notify-group">行程標記（${g.length}）</div>` + g.map((i) => {
      const d = new Date(i.event.date + "T00:00:00");
      return `<div class="notify-item" data-notify-cal="1">
        <div class="n-title">你已被標記：${esc(i.event.title)}${read.has(i.key) ? "" : " 🔴"}</div>
        <div class="n-meta">${d.getMonth() + 1}月${d.getDate()}日${/^\d{2}:\d{2}$/.test(i.event.note || "") ? " " + i.event.note : ""}・${esc(i.event.category || "施工")}・${esc(i.event.author || "")} 標記</div>
      </div>`;
    }).join("");
  })();
  $("notifyBody").innerHTML = items.length
    ? groupHtml("今天逾期") + groupHtml("即將逾期") + evGroup
    : `<div class="empty">目前沒有待辦通知</div>`;
  document.querySelectorAll("[data-notify-cal]").forEach((el) =>
    el.addEventListener("click", () => {
      markNotifyRead();
      $("notifySheet").classList.add("hidden");
      currentSection = "calendar"; showView();
    }));
  document.querySelectorAll("[data-notify-go]").forEach((el) =>
    el.addEventListener("click", () => {
      markNotifyRead();
      $("notifySheet").classList.add("hidden");
      currentSection = "todos"; showView();
    }));
  if (unread.length && !notifyAutoShown) {
    notifyAutoShown = true;
    refreshPushBtn();
    $("notifySheet").classList.remove("hidden");
  }
}
function markNotifyRead() {
  const read = notifyReadSet();
  notifyItems().forEach((i) => read.add(i.key));
  localStorage.setItem(notifyReadKey(), JSON.stringify([...read]));
  renderNotify();
}

function renderAll() { renderHome(); renderMonth(); renderAdmin(); renderClaims(); renderBoard(); renderContacts(); renderCalendar(); renderTodos(); renderAudit(); renderFund(); renderNotify(); showView(); }

/* ---------- wiring ---------- */
let currentSection = "board";
let currentMealTab = "home";
function showView() {
  document.querySelectorAll(".nav-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.section === currentSection));
  $("mealTabs").classList.toggle("hidden", currentSection !== "meal");
  document.querySelectorAll("[data-meal-tab]").forEach((b) =>
    b.classList.toggle("active", b.dataset.mealTab === currentMealTab));
  const viewId = currentSection === "meal" ? "view-" + currentMealTab : "view-" + currentSection;
  document.querySelectorAll(".view").forEach((v) =>
    v.classList.toggle("active", v.id === viewId));
}
document.querySelectorAll(".nav-btn").forEach((btn) =>
  btn.addEventListener("click", () => { currentSection = btn.dataset.section; showView(); renderFund(); }));
document.querySelectorAll("[data-meal-tab]").forEach((btn) =>
  btn.addEventListener("click", () => { currentMealTab = btn.dataset.mealTab; showView(); }));
$("calPeopleAdd").addEventListener("click", openPeoplePicker);
$("peopleClose").addEventListener("click", () => $("peopleSheet").classList.add("hidden"));
$("peopleDone").addEventListener("click", () => $("peopleSheet").classList.add("hidden"));
$("notifyBtn").addEventListener("click", () => { renderNotify(); refreshPushBtn(); $("notifySheet").classList.remove("hidden"); });
$("notifyClose").addEventListener("click", () => { $("notifySheet").classList.add("hidden"); markNotifyRead(); });
$("overviewBtn").addEventListener("click", () => { currentSection = "overview"; showView(); });
document.querySelectorAll("[data-overview-go]").forEach((btn) =>
  btn.addEventListener("click", () => { currentSection = btn.dataset.overviewGo; showView(); renderFund(); renderAssets(); }));
$("adminBtn").addEventListener("click", () => {
  if (isAdmin()) { currentSection = "admin"; showView(); renderFund(); }
  else $("loginSheet").classList.remove("hidden");
});
$("loginClose").addEventListener("click", () => {
  if (me()) $("loginSheet").classList.add("hidden");
});
$("loginSheet").addEventListener("click", (e) => {
  if (e.target === $("loginSheet") && me()) $("loginSheet").classList.add("hidden");
});
$("addAccountOpenBtn").addEventListener("click", () => $("accountSheet").classList.remove("hidden"));
$("accountClose").addEventListener("click", () => $("accountSheet").classList.add("hidden"));
$("addAccountBtn").addEventListener("click", async () => {
  const username = $("newUsername").value.trim();
  const password = $("newAccountPassword").value;
  if (!username) { setStatus("accountSheetStatus", "請輸入帳號", "error"); return; }
  if (password.length < 6) { setStatus("accountSheetStatus", "密碼至少 6 個字元", "error"); return; }
  try {
    await api("/api/accounts", {
      method: "POST",
      body: JSON.stringify({ username, password, role: $("newAccountRole").value }),
    });
    $("newUsername").value = ""; $("newAccountPassword").value = "";
    await loadState();
    $("accountSheet").classList.add("hidden");
    setStatus("accountStatus", "已新增帳號 " + username, "ok");
  } catch (e) { setStatus("accountStatus", e.message, "error"); }
});
$("claimClose").addEventListener("click", () => $("claimSheet").classList.add("hidden"));
$("claimSheet").addEventListener("click", (e) => {
  if (e.target === $("claimSheet")) $("claimSheet").classList.add("hidden");
});
$("claimSubmit").addEventListener("click", submitClaim);
$("claimCancel").addEventListener("click", resetClaimForm);
$("annSubmit").addEventListener("click", submitAnn);
$("annImages").addEventListener("change", async (e) => {
  for (const f of [...e.target.files].slice(0, 4 - annImageData.length))
    annImageData.push(await compressPhoto(f));
  e.target.value = ""; renderAnnImgPreview();
});
document.addEventListener("click", (e) => {
  const img = e.target.closest("[data-ann-img]");
  if (img) window.open(img.src, "_blank");
});
$("contactSearch").addEventListener("input", renderContacts);
document.querySelectorAll("[data-contact-cat]").forEach((b) =>
  b.addEventListener("click", () => { contactCat = b.dataset.contactCat; resetContactForm(); renderContacts(); }));
$("contactSubmit").addEventListener("click", submitContact);
$("contactCancel").addEventListener("click", resetContactForm);
$("myChangePwBtn").addEventListener("click", changeMyPassword);
$("exportBtn").addEventListener("click", exportMonthCsv);
$("calPrev").addEventListener("click", () => { calCursor.setMonth(calCursor.getMonth() - 1); renderCalendar(); });
$("calNext").addEventListener("click", () => { calCursor.setMonth(calCursor.getMonth() + 1); renderCalendar(); });
$("calDelete").addEventListener("click", () => { if (editingEventId) deleteEvent(editingEventId); });
$("calToday").addEventListener("click", () => { calCursor = new Date(); calSelected = isoDate(new Date()); renderCalendar(); });
$("calSubmit").addEventListener("click", submitEvent);
$("calCancel").addEventListener("click", resetCalForm);
$("calClose").addEventListener("click", () => $("calSheet").classList.add("hidden"));
$("annOpenBtn").addEventListener("click", () => { resetAnnForm(); $("annSheet").classList.remove("hidden"); });
document.querySelectorAll("[data-admin-tab]").forEach((btn) =>
  btn.addEventListener("click", () => {
    const t = btn.dataset.adminTab;
    if (t === "audit") { auditPage = 0; currentSection = "audit"; showView();
      $("auditList").innerHTML = '<p class="muted">載入中…</p>';
      api("/api/audit").then((d) => { state.audit_log = d.audit_log || []; renderAudit(); })
        .catch(() => { $("auditList").innerHTML = '<p class="muted">載入失敗，請再試一次</p>'; });
      return; }
    document.querySelectorAll("[data-admin-tab]").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll("[data-admin-panel]").forEach((pn) =>
      pn.classList.toggle("hidden", pn.dataset.adminPanel !== t));
  }));
$("auditBackBtn").addEventListener("click", () => { currentSection = "admin"; showView(); });
$("auditPrev").addEventListener("click", () => { auditPage--; renderAudit(); });
$("auditNext").addEventListener("click", () => { auditPage++; renderAudit(); });
$("fundExportBtn").addEventListener("click", exportFund);
$("fundOpenBtn").addEventListener("click", () => openFundForm(null));
$("fundClose").addEventListener("click", () => $("fundSheet").classList.add("hidden"));
$("fundSubmit").addEventListener("click", submitFund);
$("fundSaveBtn").addEventListener("click", async () => {
  try {
    await api("/api/fund", { method: "PUT", body: JSON.stringify({ amount: Number($("fundAmount").value), last_month: Number($("fundLastMonth").value) }) });
    await loadState(); setStatus("fundAdminStatus", "已儲存", "ok");
  } catch (e) { setStatus("fundAdminStatus", e.message, "error"); }
});
$("todoOpenBtn").addEventListener("click", () => openTodoForm(null));
$("todoClose").addEventListener("click", () => $("todoSheet").classList.add("hidden"));
$("todoSubmit").addEventListener("click", submitTodo);
$("todoReminder").addEventListener("click", () => { currentSection = "todos"; showView(); });
$("annClose").addEventListener("click", () => { resetAnnForm(); $("annSheet").classList.add("hidden"); });
$("searchInput").addEventListener("input", renderHome);
$("sortBtn").addEventListener("click", () => { sortByBalance = !sortByBalance; renderHome(); });
$("prevMonth").addEventListener("click", () => { monthCursor.setMonth(monthCursor.getMonth() - 1); renderMonth(); });
$("nextMonth").addEventListener("click", () => { monthCursor.setMonth(monthCursor.getMonth() + 1); renderMonth(); });
$("cellTypeDeduct").addEventListener("click", () => setCellType("deduct"));
$("cellTypeTopup").addEventListener("click", () => setCellType("topup"));
$("cellSave").addEventListener("click", saveCell);
$("cellNew").addEventListener("click", () => fillCellForm(null));
$("cellClear").addEventListener("click", () => { $("cellAmount").value = 0; saveCell(); });
$("cellClose").addEventListener("click", () => $("cellSheet").classList.add("hidden"));
$("cellSheet").addEventListener("click", (e) => {
  if (e.target === $("cellSheet")) $("cellSheet").classList.add("hidden");
});
$("editSave").addEventListener("click", saveEditTx);
$("detailClose").addEventListener("click", () => {
  $("detailSheet").classList.add("hidden");
  $("editBox").classList.add("hidden");
});
$("detailSheet").addEventListener("click", (e) => {
  if (e.target === $("detailSheet")) $("detailSheet").classList.add("hidden");
});
$("loginBtn").addEventListener("click", handleLogin);
$("adminPassword").addEventListener("keydown", (e) => { if (e.key === "Enter") handleLogin(); });
$("addPersonBtn").addEventListener("click", async () => {
  const name = $("newPersonName").value.trim();
  if (!name) { setStatus("personStatus", "請輸入姓名", "error"); return; }
  try {
    await api("/api/people", { method: "POST", body: JSON.stringify({ name }) });
    $("newPersonName").value = "";
    await loadState();
    setStatus("personStatus", "已新增 " + name, "ok");
  } catch (e) { setStatus("personStatus", e.message, "error"); }
});
$("changePasswordBtn").addEventListener("click", async () => {
  try {
    const data = await api("/api/change-password", {
      method: "POST",
      body: JSON.stringify({ old_password: $("oldPassword").value, new_password: $("newPassword").value }),
    });
    storeSet("mm_admin_token", data.token);
    if (data.username) storeSet("mm_username", data.username);
    if (data.role) storeSet("mm_role", data.role);
    $("oldPassword").value = ""; $("newPassword").value = "";
    setStatus("settingStatus", "密碼已更換", "ok");
  } catch (e) { setStatus("settingStatus", e.message, "error"); }
});
async function doLogout() {
  try { await api("/api/logout", { method: "POST", body: "{}" }); } catch {}
  try { localStorage.removeItem(cacheKey()); } catch (e) {}
  storeDel("mm_admin_token");
  storeDel("mm_username");
  storeDel("mm_role");
  state.me = null;
  await loadState().catch(() => { renderAdmin(); setLocked(true); });
}
$("logoutBtn").addEventListener("click", doLogout);
$("sheetLogoutBtn").addEventListener("click", doLogout);

if (!token()) { renderAdmin(); setLocked(true); }
loadState().catch((e) => setStatus("homeStatus", "載入失敗：" + e.message, "error"));


/* ---------- 資產管理 ---------- */
const ASSET_CATS = [
  ["🔌","電動工具"],["🔧","手工具"],["📐","測量儀器"],["🔋","電氣及供電設備"],
  ["🏗️","施工設備"],["🪜","梯具及高空設備"],["⛑️","安全防護用品"],["💻","辦公設備"],
  ["🪑","家具及生活設備"],["🛒","交通及搬運設備"],["🧯","消防及緊急設備"],
  ["🚧","圍籬及交通管制設備"],["📦","其他用品"]];
const ASSET_PRESETS = {
  "電動工具":["充電式電鑽", "插電式電鑽", "充電式起子機", "衝擊起子機", "電動扳手", "震動電鑽", "電動鎚鑽", "四溝鎚鑽", "六角電鎚", "電動破碎機", "砂輪機", "大型砂輪機", "切斷機", "圓鋸機", "線鋸機", "電動切磚機", "石材切割機", "電動砂磨機", "電動攪拌機", "混凝土震動棒", "電動抽水機", "沉水馬達", "高壓清洗機", "工業吸塵器", "空氣壓縮機", "電動吹風機", "熱風槍", "電動噴漆機", "電動鋼筋切斷機", "電動鋼筋彎曲機", "電動套絲機", "電動熱熔機", "雷射水平儀", "電動打氣機", "電焊機", "發電機", "電動抽風機", "電動釘槍"],
  "手工具":["工具箱", "活動板手", "梅花板手組", "開口板手組", "套筒板手組", "電工工具組", "水管鉗", "老虎鉗", "尖嘴鉗", "鋼筋剪", "鐵鎚", "大槌", "鐵撬", "手動油壓工具"],
  "測量儀器":["全站儀", "水準儀", "經緯儀", "雷射水平儀", "雷射測距儀", "電子測距儀", "測量三腳架", "稜鏡組", "電子水平儀"],
  "電氣及供電設備":["發電機", "臨時配電箱", "移動式配電箱", "電纜捲盤", "移動式工作燈", "LED投射燈", "移動式照明設備", "電動工具充電設備"],
  "施工設備":["混凝土攪拌機", "平板夯", "夯實機", "電焊機", "氬焊機", "氧乙炔切割設備", "電動吊車", "手拉吊車", "電動套絲機", "空壓機", "沉水馬達", "移動式抽風機"],
  "梯具及高空設備":["A字梯", "鋁梯", "伸縮梯", "活動鷹架", "移動式工作平台", "鋁合金工作平台", "高空作業車"],
  "安全防護用品":["全身式安全帶", "防墜器", "安全母索設備", "安全護欄", "移動式護欄", "救生圈", "AED自動體外心臟電擊器"],
  "辦公設備":["桌上型電腦", "筆記型電腦", "電腦螢幕", "印表機", "事務機", "掃描器", "投影機", "數位相機", "攝影機", "監視器", "對講機", "無線電", "路由器", "網路交換器", "電話機", "碎紙機"],
  "家具及生活設備":["辦公桌", "辦公椅", "會議桌", "會議椅", "文件櫃", "鐵櫃", "置物櫃", "工具櫃", "冷氣機", "電風扇", "冰箱", "飲水機", "微波爐", "電熱水器", "除濕機", "洗衣機", "流動廁所", "組合屋"],
  "交通及搬運設備":["手推車", "平板推車", "油壓拖板車", "搬運台車", "電動堆高機", "棧板", "物料架", "貨架"],
  "消防及緊急設備":["ABC乾粉滅火器", "CO2滅火器", "消防水帶", "消防栓箱", "急救箱", "擔架", "緊急照明設備", "AED"],
  "圍籬及交通管制設備":["活動圍籬", "施工圍籬", "鐵製拒馬", "塑膠拒馬", "防撞桶", "太陽能警示燈", "移動式交通號誌"],
  "其他用品":["其他"]};
let currentAssetCat = "", currentAssetItemId = null, currentAssetUnitId = null;
let editingAssetItemId = null, assetPhotoData = [];
const assetItems = () => state.asset_items || [];
const assetUnits = () => state.asset_units || [];
const unitsOf = (itemId) => assetUnits().filter(u => u.item_id === itemId);
const validUnitsOf = (itemId) => unitsOf(itemId).filter(u => u.status !== "已報廢");
function assetPhotosOf(item) { try { return JSON.parse(item.photos || "[]"); } catch { return []; } }
function renderAssets() {
  const units = assetUnits().filter(u => u.status !== "已報廢");
  const broken = units.filter(u => u.status === "故障損壞").length;
  $("assetStats").innerHTML = `
    <div class="asset-stat"><span>🔨 總項目</span><strong>${ASSET_CATS.length}</strong><small>分類</small></div>
    <div class="asset-stat total"><span>📦 總數量</span><strong>${units.length}</strong><small>件</small></div>
    <div class="asset-stat warn"><span>⚠️ 損壞數量</span><strong>${broken}</strong><small>件</small></div>`;
  $("assetCatList").innerHTML = ASSET_CATS.map(([ico, cat]) => {
    const ids = assetItems().filter(i => i.category === cat).map(i => i.id);
    const total = assetUnits().filter(u => ids.includes(u.item_id) && u.status !== "已報廢").length;
    const desc = (ASSET_PRESETS[cat] || []).slice(0, 3).join("、") + "等";
    return `<button type="button" class="overview-row" data-asset-cat="${cat}">
      <span class="overview-ico">${ico}</span>
      <span class="asset-cat-main">${cat}<span class="asset-cat-desc">${desc}</span></span>
      <span class="count-badge">${total} 件</span><span class="overview-arrow">›</span></button>`;
  }).join("");
  document.querySelectorAll("[data-asset-cat]").forEach(btn =>
    btn.addEventListener("click", () => {
      currentAssetCat = btn.dataset.assetCat;
      currentSection = "assetitems"; showView(); renderAssetItems();
    }));
}
function renderAssetItems() {
  $("assetCatTitle").textContent = currentAssetCat;
  const q = ($("assetSearch").value || "").trim();
  const items = assetItems().filter(i => i.category === currentAssetCat &&
    (!q || i.name.includes(q) || (i.brand || "").includes(q)));
  $("assetItemList").innerHTML = items.length ? items.map(i => {
    const us = validUnitsOf(i.id);
    const n = (st) => us.filter(u => u.status === st).length;
    return `<button type="button" class="overview-row asset-item-row" data-asset-item="${i.id}">
      <span class="asset-item-main"><span class="asset-item-name">${esc(i.name)}</span>
      <span class="d-note">總 ${us.length} · 正常 ${n("正常使用")} · 故障 ${n("故障損壞")} · 維修中 ${n("維修中")}</span></span>
      <span class="overview-arrow">›</span></button>`;
  }).join("") : `<div class="overview-row">這個分類還沒有品項</div>`;
  document.querySelectorAll("[data-asset-item]").forEach(el =>
    el.addEventListener("click", () => {
      currentAssetItemId = Number(el.dataset.assetItem);
      currentSection = "assetunits"; showView(); renderAssetUnits();
    }));
}
function renderAssetUnits() {
  const item = assetItems().find(i => i.id === currentAssetItemId);
  if (!item) return;
  $("assetItemTitle").textContent = item.name;
  const us = unitsOf(item.id);
  $("assetUnitList").innerHTML = us.length ? us.map(u => {
    const up = assetPhotosOf(u)[0];
    return `<button type="button" class="overview-row" data-asset-unit="${u.id}">
      ${up ? `<img class="asset-thumb" src="${up}" alt="">` : ""}
      <span>${esc(u.code)}<span class="d-note asset-unit-sub">${esc(u.brand || "")}${u.model ? " · " + esc(u.model) : ""}${u.spec ? " · " + esc(u.spec) : ""}</span><span class="d-note asset-unit-sub">${esc(u.keeper || "")}</span></span>
      <span class="count-badge">${esc(u.status)}</span>
      <span class="overview-arrow">›</span></button>`;
  }).join("") : `<div class="overview-row">沒有設備</div>`;
  document.querySelectorAll("[data-asset-unit]").forEach(el =>
    el.addEventListener("click", () => {
      currentAssetUnitId = Number(el.dataset.assetUnit);
      currentSection = "assetdetail"; showView(); renderAssetDetail();
    }));
}
function renderAssetDetail() {
  const u = assetUnits().find(x => x.id === currentAssetUnitId);
  if (!u) return;
  const item = assetItems().find(i => i.id === u.item_id) || {};
  const logs = (state.asset_logs || []).filter(l => l.unit_id === u.id);
  const photos = assetPhotosOf(u);
  $("assetDetailBody").innerHTML = `
    <div class="panel">
      <h2>${esc(u.name || item.name || "")}</h2>
      ${photos.length ? `<div class="asset-photos">${photos.map(p => `<img src="${p}" alt="">`).join("")}</div>` : ""}
      <div class="detail-list">
        <div class="detail-row"><span>資產編號</span><b>${esc(u.code)}</b></div>
        <div class="detail-row"><span>品牌／型號</span><b>${esc(u.brand || "—")}${u.model ? " · " + esc(u.model) : ""}</b></div>
        <div class="detail-row"><span>規格</span><b>${esc(u.spec || "—")}</b></div>
        <div class="detail-row"><span>目前狀態</span><b>${esc(u.status)}</b></div>
        <div class="detail-row"><span>保管人</span><b>${esc(u.keeper || "—")}</b></div>
        <div class="detail-row"><span>備註</span><b>${esc(u.note || "—")}</b></div>
      </div>
      <button id="assetEditUnitBtn" class="primary-btn" type="button">編輯</button>
      <button id="assetDeleteUnitBtn" class="primary-btn danger" type="button">刪除</button>
    </div>
    <div class="panel"><h2>故障及維修歷史</h2>
      ${logs.length ? logs.map(l => `<div class="detail-row"><div>
        <b>${esc(l.type)}</b> ${esc(l.date || "")}
        <div class="d-note">${esc(l.reason || "")}${l.cost ? ` · 費用 $${Number(l.cost).toLocaleString()}` : ""} · ${esc(l.author || "")}</div>
        ${l.photo ? `<img class="asset-log-photo" src="${l.photo}" alt="">` : ""}
      </div></div>`).join("") : `<p class="d-note">尚無紀錄</p>`}
    </div>`;
  $("assetEditUnitBtn").addEventListener("click", () => openAssetUnitSheet(u));
  $("assetDeleteUnitBtn").addEventListener("click", async () => {
    if (!confirm(`確定刪除這一件（${u.code}）？`)) return;
    await api(`/api/asset-units/${u.id}`, { method: "DELETE" });
    await loadState(); currentSection = "assetunits"; showView(); renderAssets(); renderAssetUnits();
  });
}
async function compressPhoto(file) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 800 / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.75);
}
function openAssetSheet(item) {
  editingAssetItemId = item ? item.id : null;
  assetPhotoData = item ? assetPhotosOf(item) : [];
  $("assetSheetTitle").textContent = item ? "編輯品項" : "新增資產";
  $("assetCategory").innerHTML = ASSET_CATS.map(([, c]) => `<option>${c}</option>`).join("");
  $("assetCategory").value = item ? item.category : (currentAssetCat || ASSET_CATS[0][1]);
  fillAssetItemSelect(item ? item.name : "");
  $("assetName").value = item ? item.name : "";
  $("assetBrand").value = item ? (item.brand || "") : "";
  $("assetModel").value = item ? (item.model || "") : "";
  $("assetSpec").value = item ? (item.spec || "") : "";
  $("assetQtyField").classList.toggle("hidden", !!item);
  $("assetQty").value = 1;
$("assetKeeper").value = "";
  $("assetNote").value = item ? (item.note || "") : "";
  $("assetPhotos").value = "";
  renderAssetPhotoPreview();
  $("assetSheet").classList.remove("hidden");
}
function fillAssetItemSelect(selected) {
  const presets = ASSET_PRESETS[$("assetCategory").value] || [];
  $("assetItemSelect").innerHTML = presets.map(n => `<option>${n}</option>`).join("") +
    `<option value="__custom">自行輸入</option>`;
  if (selected && presets.includes(selected)) $("assetItemSelect").value = selected;
  else if (selected) $("assetItemSelect").value = "__custom";
  $("assetNameField").classList.toggle("hidden", $("assetItemSelect").value !== "__custom");
}
$("assetCategory").addEventListener("change", () => fillAssetItemSelect(""));
$("assetItemSelect").addEventListener("change", () =>
  $("assetNameField").classList.toggle("hidden", $("assetItemSelect").value !== "__custom"));
function renderAssetPhotoPreview() {
  $("assetPhotoPreview").innerHTML = assetPhotoData.map(p => `<img src="${p}" alt="">`).join("");
}
$("assetPhotos").addEventListener("change", async (e) => {
  for (const f of [...e.target.files].slice(0, 6)) assetPhotoData.push(await compressPhoto(f));
  assetPhotoData = assetPhotoData.slice(0, 6);
  renderAssetPhotoPreview();
});
$("assetAddBtn").addEventListener("click", () => openAssetSheet(null));
$("assetClose").addEventListener("click", () => $("assetSheet").classList.add("hidden"));
$("assetBackBtn").addEventListener("click", () => { currentSection = "assets"; showView(); renderAssets(); });
$("assetUnitsBackBtn").addEventListener("click", () => { currentSection = "assetitems"; showView(); renderAssetItems(); });
$("assetDetailBackBtn").addEventListener("click", () => { currentSection = "assetunits"; showView(); renderAssetUnits(); });
$("assetSearch").addEventListener("input", renderAssetItems);
let assetSaving = false;
$("assetSaveBtn").addEventListener("click", async () => {
  if (assetSaving) return; assetSaving = true; $("assetSaveBtn").disabled = true;
  const payload = { category: $("assetCategory").value,
    name: $("assetItemSelect").value === "__custom" ? $("assetName").value.trim() : $("assetItemSelect").value,
    brand: $("assetBrand").value.trim(), model: $("assetModel").value.trim(),
    spec: $("assetSpec").value.trim(), photos: assetPhotoData, note: $("assetNote").value.trim() };
  try {
    if (editingAssetItemId) {
      await api(`/api/asset-items/${editingAssetItemId}`, { method: "PUT", body: JSON.stringify(payload) });
    } else {
      Object.assign(payload, { qty: Number($("assetQty").value) || 1,
        keeper: $("assetKeeper").value.trim() });
      await api("/api/asset-items", { method: "POST", body: JSON.stringify(payload) });
    }
    $("assetSheet").classList.add("hidden");
    await loadState(); renderAssets();
    if (currentSection === "assetitems") renderAssetItems();
    if (currentSection === "assetdetail") renderAssetDetail();
  } catch (e) { setStatus("assetSheetStatus", e.message, "error"); }
  assetSaving = false; $("assetSaveBtn").disabled = false;
});
let assetUnitPhotoData = [];
function openAssetUnitSheet(u) {
  $("assetUnitSheetTitle").textContent = u.code;
  assetUnitPhotoData = assetPhotosOf(u);
  $("assetUnitPhotos").value = "";
  $("assetUnitPhotoPreview").innerHTML = assetUnitPhotoData.map(p => `<img src="${p}" alt="">`).join("");
  $("assetUnitName").value = u.name || "";
  $("assetUnitBrand").value = u.brand || "";
  $("assetUnitModel").value = u.model || "";
  $("assetUnitSpec").value = u.spec || "";
  $("assetUnitStatus").value = u.status;
  $("assetLogReason").value = ""; $("assetLogPhoto").value = "";
  $("assetLogDate").value = isoDate(new Date()); $("assetLogCost").value = "";
  $("assetUnitKeeper").value = u.keeper || "";
  $("assetUnitNote").value = u.note || "";
  $("assetUnitSheet").classList.remove("hidden");
}
$("assetUnitClose").addEventListener("click", () => $("assetUnitSheet").classList.add("hidden"));
$("assetUnitPhotos").addEventListener("change", async (e) => {
  for (const f of [...e.target.files].slice(0, 6)) assetUnitPhotoData.push(await compressPhoto(f));
  assetUnitPhotoData = assetUnitPhotoData.slice(0, 6);
  $("assetUnitPhotoPreview").innerHTML = assetUnitPhotoData.map(p => `<img src="${p}" alt="">`).join("");
});
let assetUnitSaving = false;
$("assetUnitSaveBtn").addEventListener("click", async () => {
  if (assetUnitSaving) return; assetUnitSaving = true; $("assetUnitSaveBtn").disabled = true;
  try {
    const photoFile = $("assetLogPhoto").files[0];
    await api(`/api/asset-units/${currentAssetUnitId}`, { method: "PUT", body: JSON.stringify({
      name: $("assetUnitName").value.trim(), brand: $("assetUnitBrand").value.trim(),
      model: $("assetUnitModel").value.trim(), spec: $("assetUnitSpec").value.trim(),
      photos: assetUnitPhotoData,
      status: $("assetUnitStatus").value, log_reason: $("assetLogReason").value.trim(),
      log_photo: photoFile ? await compressPhoto(photoFile) : "",
      log_date: $("assetLogDate").value, log_cost: Number($("assetLogCost").value) || 0,
      keeper: $("assetUnitKeeper").value.trim(),
      note: $("assetUnitNote").value.trim() }) });
    $("assetUnitSheet").classList.add("hidden");
    await loadState(); renderAssets(); renderAssetDetail();
  } catch (e) { setStatus("assetUnitSheetStatus", e.message, "error"); }
  assetUnitSaving = false; $("assetUnitSaveBtn").disabled = false;
});
$("assetUnitDeleteBtn").addEventListener("click", async () => {
  if (!confirm("確定刪除這件設備？")) return;
  await api(`/api/asset-units/${currentAssetUnitId}`, { method: "DELETE" });
  $("assetUnitSheet").classList.add("hidden");
  await loadState(); currentSection = "assetunits"; showView(); renderAssets(); renderAssetUnits();
});

// ---- 手機推播通知 ----
const VAPID_PUBLIC = "BEw48x7ZsjmYEF8IbR3rsXXC2j7j3KdKMUJukGOmSQkz5zxV3A761rWJit-N2CkwGJGhY0TIcqkP7_mN23vCf-c";
function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}
function ensurePushBtn() {
  let btn = $("pushEnableBtn");
  if (!btn) {
    // 舊版首頁快取可能沒有這顆按鈕，程式自己補上，避免新舊檔案混版時按鈕消失。
    btn = document.createElement("button");
    btn.id = "pushEnableBtn";
    btn.className = "primary-btn hidden";
    btn.type = "button";
    btn.style.marginBottom = "12px";
    btn.textContent = "🔔 開啟手機通知";
    const body = $("notifyBody");
    if (body && body.parentNode) body.parentNode.insertBefore(btn, body);
  }
  if (btn && !btn.dataset.pushBound) {
    btn.dataset.pushBound = "1";
    btn.addEventListener("click", async () => {
      try {
        const perm = await Notification.requestPermission();
        if (perm === "granted") { await subscribePush(); alert("手機通知已開啟"); }
        else alert("沒有允許通知，之後可在手機設定裡開啟");
      } catch (e) { alert("開啟失敗：" + e.message); }
      refreshPushBtn();
    });
  }
  return btn;
}
async function refreshPushBtn() {
  const btn = ensurePushBtn();
  if (!btn) return;
  if (!me()) { btn.classList.add("hidden"); return; }
  if (!pushSupported()) {
    btn.textContent = "手機通知需從主畫面圖示開啟（iOS 16.4 以上）";
    btn.disabled = true;
    btn.classList.remove("hidden");
    return;
  }
  if (Notification.permission === "granted") {
    btn.textContent = "🔔 手機通知已開啟";
    btn.disabled = true;
    btn.classList.remove("hidden");
    subscribePush().catch(() => {});
  } else if (Notification.permission === "denied") {
    btn.textContent = "手機通知被封鎖，請到設定開啟";
    btn.disabled = true;
    btn.classList.remove("hidden");
  } else {
    btn.textContent = "🔔 開啟手機通知";
    btn.disabled = false;
    btn.classList.remove("hidden");
  }
}
async function subscribePush() {
  const reg = await navigator.serviceWorker.register("sw.js");
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const key = Uint8Array.from(atob(VAPID_PUBLIC.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  }
  await api("/api/push-subscribe", { method: "POST", body: JSON.stringify(sub.toJSON()) });
}
ensurePushBtn();
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" })
    .then((reg) => reg.update())
    .catch(() => {});
}

// ---- 從零用金管理匯入 ----
function fundImportCandidates() {
  const imported = new Set((state.fund_claims || []).map((c) => c.source_claim_id).filter(Boolean));
  const nameOf = (pid) => ((state.people || []).find((p) => p.id === pid) || {}).name || "";
  return (state.claims || []).filter((c) => c.claimed && !imported.has(c.id))
    .map((c) => ({ ...c, person: nameOf(c.person_id) }));
}
function renderFundImport() {
  const list = fundImportCandidates();
  $("fundImportList").innerHTML = list.length ? list.map((c) =>
    `<label class="fund-import-row">
      <input type="checkbox" data-fund-import="${c.id}" checked>
      <span class="fund-import-main"><b>${esc(c.person)}・${esc(c.detail)}</b>
      <small>${esc(c.date.slice(5).replace("-", "/"))}${c.voucher ? "・" + esc(c.voucher) : ""}</small></span>
      <b>$${fmt(c.amount)}</b>
    </label>`).join("")
    : `<div class="empty">目前沒有已請款、待匯入的項目</div>`;
  updateFundImportBtn();
  document.querySelectorAll("[data-fund-import]").forEach((el) =>
    el.addEventListener("change", updateFundImportBtn));
}
function updateFundImportBtn() {
  const list = fundImportCandidates();
  const checked = [...document.querySelectorAll("[data-fund-import]:checked")].map((el) => Number(el.dataset.fundImport));
  const total = list.filter((c) => checked.includes(c.id)).reduce((s, c) => s + c.amount, 0);
  $("fundImportSubmit").textContent = `加入零用金表單（已選 ${checked.length} 筆・$${fmt(total)}）`;
  $("fundImportSubmit").disabled = !checked.length;
}
$("fundImportBtn").addEventListener("click", () => { renderFundImport(); $("fundImportSheet").classList.remove("hidden"); });
$("fundImportClose").addEventListener("click", () => $("fundImportSheet").classList.add("hidden"));
let fundImporting = false;
$("fundImportSubmit").addEventListener("click", async () => {
  if (fundImporting) return;
  const ids = [...document.querySelectorAll("[data-fund-import]:checked")].map((el) => Number(el.dataset.fundImport));
  if (!ids.length) return;
  fundImporting = true;
  try {
    const r = await api("/api/fund-import", { method: "POST", body: JSON.stringify({ claim_ids: ids, claim_month: fundMonth && fundMonth !== "all" ? fundMonth : isoDate(new Date()).slice(0, 7) }) });
    $("fundImportSheet").classList.add("hidden");
    await loadState();
    alert(`已加入 ${r.added} 筆到零用金表單`);
  } catch (e) { alert(e.message); }
  fundImporting = false;
});

$("fundBatchBtn").addEventListener("click", () => {
  fundBatchMode = !fundBatchMode;
  if (!fundBatchMode) fundSelected.clear();
  renderFund();
});
