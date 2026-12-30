const API = "https://minghsin-money-api.leekgame.workers.dev";
const $ = (id) => document.getElementById(id);
const fmt = (n) => (n < 0 ? "-" : "") + Math.abs(n).toLocaleString("zh-TW");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let state = { people: [], transactions: [], claims: [], announcements: [], contacts: [], events: [], audit_log: [], setup_required: false };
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
  if (kind === "ok" && msg) showToast(msg);
}
let toastTimer = null;
function showToast(msg) {
  const t = $("toastBar"); if (!t) return;
  $("toastText").textContent = String(msg).replace(/^✓\s*/, "");
  const svg = t.querySelector(".toast-check");
  if (svg) { const clone = svg.cloneNode(true); svg.replaceWith(clone); }
  t.classList.remove("show"); void t.offsetWidth; t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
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
  $("totalBalance").dataset.num = total;
  $("totalBalance").textContent = "$" + fmt(total);
  $("peopleCount").dataset.num = people.length;
  $("peopleCount").textContent = people.length + " 人";
  const negCount = people.filter((p) => p.balance < 0).length;
  $("negativeCount").dataset.num = negCount;
  $("negativeCount").textContent = negCount + " 人";

  const now = new Date(Date.now() + 8 * 3600 * 1000);
  const ym = now.getUTCFullYear() + "-" + String(now.getUTCMonth() + 1).padStart(2, "0");
  let monthIn = 0, monthOut = 0;
  (state.transactions || []).forEach((t) => {
    if (!String(t.date).startsWith(ym) || isBonusTx(t)) return;
    if (t.amount > 0) monthIn += t.amount; else monthOut += -t.amount;
  });
  $("monthIn").textContent = "$" + fmt(monthIn);
  $("monthOut").textContent = "$" + fmt(monthOut);

  const list = [...people].sort((a, b) => a.balance - b.balance);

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
  const monthPrefix = isoDate(new Date()).slice(0, 7);
  let mIn = 0, mOut = 0;
  for (const t of txs) {
    if (!String(t.date).startsWith(monthPrefix)) continue;
    if (t.amount > 0) mIn += t.amount; else mOut += -t.amount;
  }
  $("detailMonthIn").textContent = "$" + fmt(mIn);
  $("detailMonthOut").textContent = "$" + fmt(mOut);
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
  $("claimsUnpaid").dataset.num = all.unpaid;
  $("claimsUnpaid").textContent = "$" + fmt(all.unpaid);
  $("claimsPaid").dataset.num = all.paid;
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
    showToast("✓ 請領已儲存");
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
const annExpanded = new Set();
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
    const expanded = annExpanded.has(a.id);
    const shownComments = expanded ? comments : comments.slice(-3);
    const hiddenCount = comments.length - shownComments.length;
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
        ${shownComments.map((c) => `<div class="ann-comment"><span class="ann-comment-main"><b>${esc(c.author)}</b>：${esc(c.body)}${c.image ? `<br><img class="ann-comment-img" src="${c.image}" alt="" data-ann-img="${c.image}">` : ""}
          ${(isAdmin() || (me() && c.author === me().username))
            ? `<button type="button" class="ann-comment-del" data-comment-del="${c.id}">刪除</button>` : ""}</span><span class="ann-comment-time">${commentTime(c)}</span></div>`).join("")}
        ${hiddenCount > 0 || expanded && comments.length > 3 ? `<button type="button" class="ann-expand" data-ann-expand="${a.id}">${expanded ? "收起留言" : `展開全部留言（還有 ${hiddenCount} 則）`}</button>` : ""}
        ${me() ? `<div class="ann-comment-form">
          <input type="text" maxlength="500" placeholder="留言..." data-comment-input="${a.id}">
          <label class="mini-btn comment-photo-btn">＋<input type="file" accept="image/*" hidden data-comment-photo="${a.id}"></label>
          <button type="button" class="mini-btn" data-comment-send="${a.id}">送出</button>
        </div>` : ""}
      </div>
    </article>`;
  }).join("") : `<div class="empty">目前沒有公告</div>`;
  document.querySelectorAll("[data-ann-expand]").forEach((el) =>
    el.addEventListener("click", () => {
      const id = Number(el.dataset.annExpand);
      if (annExpanded.has(id)) annExpanded.delete(id); else annExpanded.add(id);
      renderBoard();
    }));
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
    const wasEditing = !!editingAnnId;
    resetAnnForm();
    $("annSheet").classList.add("hidden");
    await loadState();
    showToast(wasEditing ? "✓ 公告已更新" : "✓ 已發布公告");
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
      <div class="cal-day ${red ? "weekend" : ""}">${d.getDate()}</div>
      ${evs.length ? `<span class="cal-dot"></span>` : ""}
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
    const overdueDays = Math.round((new Date(today) - new Date(t.due)) / 86400000);
    const dueTxt = t.allDone ? t.due.slice(5).replace("-", "/")
      : t.due < today ? `已逾期 ${overdueDays} 天・${t.due.slice(5).replace("-", "/")}`
      : t.due === today ? `今天到期・${t.due.slice(5).replace("-", "/")}`
      : `期限 ${t.due.slice(5).replace("-", "/")}`;
    const myAsg = me() ? t.asg.find((a) => a.username === me().username) : null;
    const canEdit = isAdmin() || (me() && t.author === me().username);
    return `<article class="todo-card ${t.allDone ? "done" : dueCls ? "todo-" + dueCls : ""}">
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
    showToast("✓ 待辦已儲存");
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

const FUND_TEMPLATE_B64 = {"_rels/.rels": "PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiIHN0YW5kYWxvbmU9InllcyI/Pg0KPFJlbGF0aW9uc2hpcHMgeG1sbnM9Imh0dHA6Ly9zY2hlbWFzLm9wZW54bWxmb3JtYXRzLm9yZy9wYWNrYWdlLzIwMDYvcmVsYXRpb25zaGlwcyI+PFJlbGF0aW9uc2hpcCBJZD0icklkMyIgVHlwZT0iaHR0cDovL3NjaGVtYXMub3BlbnhtbGZvcm1hdHMub3JnL29mZmljZURvY3VtZW50LzIwMDYvcmVsYXRpb25zaGlwcy9leHRlbmRlZC1wcm9wZXJ0aWVzIiBUYXJnZXQ9ImRvY1Byb3BzL2FwcC54bWwiLz48UmVsYXRpb25zaGlwIElkPSJySWQyIiBUeXBlPSJodHRwOi8vc2NoZW1hcy5vcGVueG1sZm9ybWF0cy5vcmcvcGFja2FnZS8yMDA2L3JlbGF0aW9uc2hpcHMvbWV0YWRhdGEvY29yZS1wcm9wZXJ0aWVzIiBUYXJnZXQ9ImRvY1Byb3BzL2NvcmUueG1sIi8+PFJlbGF0aW9uc2hpcCBJZD0icklkMSIgVHlwZT0iaHR0cDovL3NjaGVtYXMub3BlbnhtbGZvcm1hdHMub3JnL29mZmljZURvY3VtZW50LzIwMDYvcmVsYXRpb25zaGlwcy9vZmZpY2VEb2N1bWVudCIgVGFyZ2V0PSJ4bC93b3JrYm9vay54bWwiLz48L1JlbGF0aW9uc2hpcHM+", "xl/workbook.xml": "PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiIHN0YW5kYWxvbmU9InllcyI/Pg0KPHdvcmtib29rIHhtbG5zPSJodHRwOi8vc2NoZW1hcy5vcGVueG1sZm9ybWF0cy5vcmcvc3ByZWFkc2hlZXRtbC8yMDA2L21haW4iIHhtbG5zOnI9Imh0dHA6Ly9zY2hlbWFzLm9wZW54bWxmb3JtYXRzLm9yZy9vZmZpY2VEb2N1bWVudC8yMDA2L3JlbGF0aW9uc2hpcHMiIHhtbG5zOm1jPSJodHRwOi8vc2NoZW1hcy5vcGVueG1sZm9ybWF0cy5vcmcvbWFya3VwLWNvbXBhdGliaWxpdHkvMjAwNiIgbWM6SWdub3JhYmxlPSJ4MTUgeHIgeHI2IHhyMTAgeHIyIiB4bWxuczp4MTU9Imh0dHA6Ly9zY2hlbWFzLm1pY3Jvc29mdC5jb20vb2ZmaWNlL3NwcmVhZHNoZWV0bWwvMjAxMC8xMS9tYWluIiB4bWxuczp4cj0iaHR0cDovL3NjaGVtYXMubWljcm9zb2Z0LmNvbS9vZmZpY2Uvc3ByZWFkc2hlZXRtbC8yMDE0L3JldmlzaW9uIiB4bWxuczp4cjY9Imh0dHA6Ly9zY2hlbWFzLm1pY3Jvc29mdC5jb20vb2ZmaWNlL3NwcmVhZHNoZWV0bWwvMjAxNi9yZXZpc2lvbjYiIHhtbG5zOnhyMTA9Imh0dHA6Ly9zY2hlbWFzLm1pY3Jvc29mdC5jb20vb2ZmaWNlL3NwcmVhZHNoZWV0bWwvMjAxNi9yZXZpc2lvbjEwIiB4bWxuczp4cjI9Imh0dHA6Ly9zY2hlbWFzLm1pY3Jvc29mdC5jb20vb2ZmaWNlL3NwcmVhZHNoZWV0bWwvMjAxNS9yZXZpc2lvbjIiPjxmaWxlVmVyc2lvbiBhcHBOYW1lPSJ4bCIgbGFzdEVkaXRlZD0iNyIgbG93ZXN0RWRpdGVkPSI3IiBydXBCdWlsZD0iMzA2MjUiLz48d29ya2Jvb2tQciBkZWZhdWx0VGhlbWVWZXJzaW9uPSIyMDIzMDAiLz48bWM6QWx0ZXJuYXRlQ29udGVudCB4bWxuczptYz0iaHR0cDovL3NjaGVtYXMub3BlbnhtbGZvcm1hdHMub3JnL21hcmt1cC1jb21wYXRpYmlsaXR5LzIwMDYiPjxtYzpDaG9pY2UgUmVxdWlyZXM9IngxNSI+PHgxNWFjOmFic1BhdGggdXJsPSJDOlxVc2Vyc1xVc2VyXERlc2t0b3BcIiB4bWxuczp4MTVhYz0iaHR0cDovL3NjaGVtYXMubWljcm9zb2Z0LmNvbS9vZmZpY2Uvc3ByZWFkc2hlZXRtbC8yMDEwLzExL2FjIi8+PC9tYzpDaG9pY2U+PC9tYzpBbHRlcm5hdGVDb250ZW50Pjx4cjpyZXZpc2lvblB0ciByZXZJRExhc3RTYXZlPSIwIiBkb2N1bWVudElkPSIxM19uY3I6MV97MTBDQTRGMTEtODYwNS00NjI0LUEwOTEtQkU1Nzc0MUY1MkRGfSIgeHI2OmNvYXV0aFZlcnNpb25MYXN0PSI0NyIgeHI2OmNvYXV0aFZlcnNpb25NYXg9IjQ3IiB4cjEwOnVpZExhc3RTYXZlPSJ7MDAwMDAwMDAtMDAwMC0wMDAwLTAwMDAtMDAwMDAwMDAwMDAwfSIvPjxib29rVmlld3M+PHdvcmtib29rVmlldyB4V2luZG93PSItMTEwIiB5V2luZG93PSItMTEwIiB3aW5kb3dXaWR0aD0iMTk0MjAiIHdpbmRvd0hlaWdodD0iMTAzMDAiIHhyMjp1aWQ9InswMDAwMDAwMC0wMDBELTAwMDAtRkZGRi1GRkZGMDAwMDAwMDB9Ii8+PC9ib29rVmlld3M+PHNoZWV0cz48c2hlZXQgbmFtZT0i5bel5L2c6KGoMSIgc2hlZXRJZD0iMiIgcjppZD0icklkMSIvPjwvc2hlZXRzPjxjYWxjUHIgY2FsY0lkPSIxOTEwMjkiLz48ZXh0THN0PjxleHQgdXJpPSJ7QjU4QjAzOTItNEYxRi00MTkwLUJCNjQtNURGMzU3MURDRTVGfSIgeG1sbnM6eGNhbGNmPSJodHRwOi8vc2NoZW1hcy5taWNyb3NvZnQuY29tL29mZmljZS9zcHJlYWRzaGVldG1sLzIwMTgvY2FsY2ZlYXR1cmVzIj48eGNhbGNmOmNhbGNGZWF0dXJlcz48eGNhbGNmOmZlYXR1cmUgbmFtZT0ibWljcm9zb2Z0LmNvbTpSRCIvPjx4Y2FsY2Y6ZmVhdHVyZSBuYW1lPSJtaWNyb3NvZnQuY29tOlNpbmdsZSIvPjx4Y2FsY2Y6ZmVhdHVyZSBuYW1lPSJtaWNyb3NvZnQuY29tOkZWIi8+PHhjYWxjZjpmZWF0dXJlIG5hbWU9Im1pY3Jvc29mdC5jb206Q05NVE0iLz48eGNhbGNmOmZlYXR1cmUgbmFtZT0ibWljcm9zb2Z0LmNvbTpMRVRfV0YiLz48eGNhbGNmOmZlYXR1cmUgbmFtZT0ibWljcm9zb2Z0LmNvbTpMQU1CREFfV0YiLz48eGNhbGNmOmZlYXR1cmUgbmFtZT0ibWljcm9zb2Z0LmNvbTpBUlJBWVRFWFRfV0YiLz48L3hjYWxjZjpjYWxjRmVhdHVyZXM+PC9leHQ+PC9leHRMc3Q+PC93b3JrYm9vaz4=", "xl/theme/theme1.xml": "PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiIHN0YW5kYWxvbmU9InllcyI/Pg0KPGE6dGhlbWUgeG1sbnM6YT0iaHR0cDovL3NjaGVtYXMub3BlbnhtbGZvcm1hdHMub3JnL2RyYXdpbmdtbC8yMDA2L21haW4iIG5hbWU9Ik9mZmljZSDkvYjmma/kuLvpoYwiPjxhOnRoZW1lRWxlbWVudHM+PGE6Y2xyU2NoZW1lIG5hbWU9Ik9mZmljZSI+PGE6ZGsxPjxhOnN5c0NsciB2YWw9IndpbmRvd1RleHQiIGxhc3RDbHI9IjAwMDAwMCIvPjwvYTpkazE+PGE6bHQxPjxhOnN5c0NsciB2YWw9IndpbmRvdyIgbGFzdENscj0iRkZGRkZGIi8+PC9hOmx0MT48YTpkazI+PGE6c3JnYkNsciB2YWw9IjBFMjg0MSIvPjwvYTpkazI+PGE6bHQyPjxhOnNyZ2JDbHIgdmFsPSJFOEU4RTgiLz48L2E6bHQyPjxhOmFjY2VudDE+PGE6c3JnYkNsciB2YWw9IjE1NjA4MiIvPjwvYTphY2NlbnQxPjxhOmFjY2VudDI+PGE6c3JnYkNsciB2YWw9IkU5NzEzMiIvPjwvYTphY2NlbnQyPjxhOmFjY2VudDM+PGE6c3JnYkNsciB2YWw9IjE5NkIyNCIvPjwvYTphY2NlbnQzPjxhOmFjY2VudDQ+PGE6c3JnYkNsciB2YWw9IjBGOUVENSIvPjwvYTphY2NlbnQ0PjxhOmFjY2VudDU+PGE6c3JnYkNsciB2YWw9IkEwMkI5MyIvPjwvYTphY2NlbnQ1PjxhOmFjY2VudDY+PGE6c3JnYkNsciB2YWw9IjRFQTcyRSIvPjwvYTphY2NlbnQ2PjxhOmhsaW5rPjxhOnNyZ2JDbHIgdmFsPSI0Njc4ODYiLz48L2E6aGxpbms+PGE6Zm9sSGxpbms+PGE6c3JnYkNsciB2YWw9Ijk2NjA3RCIvPjwvYTpmb2xIbGluaz48L2E6Y2xyU2NoZW1lPjxhOmZvbnRTY2hlbWUgbmFtZT0iT2ZmaWNlIj48YTptYWpvckZvbnQ+PGE6bGF0aW4gdHlwZWZhY2U9IkFwdG9zIERpc3BsYXkiIHBhbm9zZT0iMDIxMTAwMDQwMjAyMDIwMjAyMDQiLz48YTplYSB0eXBlZmFjZT0iIi8+PGE6Y3MgdHlwZWZhY2U9IiIvPjxhOmZvbnQgc2NyaXB0PSJKcGFuIiB0eXBlZmFjZT0i5ri444K044K344OD44KvIExpZ2h0Ii8+PGE6Zm9udCBzY3JpcHQ9IkhhbmciIHR5cGVmYWNlPSLrp5HsnYAg6rOg65SVIi8+PGE6Zm9udCBzY3JpcHQ9IkhhbnMiIHR5cGVmYWNlPSLnrYnnur8gTGlnaHQiLz48YTpmb250IHNjcmlwdD0iSGFudCIgdHlwZWZhY2U9IuaWsOe0sOaYjumrlCIvPjxhOmZvbnQgc2NyaXB0PSJBcmFiIiB0eXBlZmFjZT0iVGltZXMgTmV3IFJvbWFuIi8+PGE6Zm9udCBzY3JpcHQ9IkhlYnIiIHR5cGVmYWNlPSJUaW1lcyBOZXcgUm9tYW4iLz48YTpmb250IHNjcmlwdD0iVGhhaSIgdHlwZWZhY2U9IlRhaG9tYSIvPjxhOmZvbnQgc2NyaXB0PSJFdGhpIiB0eXBlZmFjZT0iTnlhbGEiLz48YTpmb250IHNjcmlwdD0iQmVuZyIgdHlwZWZhY2U9IlZyaW5kYSIvPjxhOmZvbnQgc2NyaXB0PSJHdWpyIiB0eXBlZmFjZT0iU2hydXRpIi8+PGE6Zm9udCBzY3JpcHQ9IktobXIiIHR5cGVmYWNlPSJNb29sQm9yYW4iLz48YTpmb250IHNjcmlwdD0iS25kYSIgdHlwZWZhY2U9IlR1bmdhIi8+PGE6Zm9udCBzY3JpcHQ9Ikd1cnUiIHR5cGVmYWNlPSJSYWF2aSIvPjxhOmZvbnQgc2NyaXB0PSJDYW5zIiB0eXBlZmFjZT0iRXVwaGVtaWEiLz48YTpmb250IHNjcmlwdD0iQ2hlciIgdHlwZWZhY2U9IlBsYW50YWdlbmV0IENoZXJva2VlIi8+PGE6Zm9udCBzY3JpcHQ9IllpaWkiIHR5cGVmYWNlPSJNaWNyb3NvZnQgWWkgQmFpdGkiLz48YTpmb250IHNjcmlwdD0iVGlidCIgdHlwZWZhY2U9Ik1pY3Jvc29mdCBIaW1hbGF5YSIvPjxhOmZvbnQgc2NyaXB0PSJUaGFhIiB0eXBlZmFjZT0iTVYgQm9saSIvPjxhOmZvbnQgc2NyaXB0PSJEZXZhIiB0eXBlZmFjZT0iTWFuZ2FsIi8+PGE6Zm9udCBzY3JpcHQ9IlRlbHUiIHR5cGVmYWNlPSJHYXV0YW1pIi8+PGE6Zm9udCBzY3JpcHQ9IlRhbWwiIHR5cGVmYWNlPSJMYXRoYSIvPjxhOmZvbnQgc2NyaXB0PSJTeXJjIiB0eXBlZmFjZT0iRXN0cmFuZ2VsbyBFZGVzc2EiLz48YTpmb250IHNjcmlwdD0iT3J5YSIgdHlwZWZhY2U9IkthbGluZ2EiLz48YTpmb250IHNjcmlwdD0iTWx5bSIgdHlwZWZhY2U9IkthcnRpa2EiLz48YTpmb250IHNjcmlwdD0iTGFvbyIgdHlwZWZhY2U9IkRva0NoYW1wYSIvPjxhOmZvbnQgc2NyaXB0PSJTaW5oIiB0eXBlZmFjZT0iSXNrb29sYSBQb3RhIi8+PGE6Zm9udCBzY3JpcHQ9Ik1vbmciIHR5cGVmYWNlPSJNb25nb2xpYW4gQmFpdGkiLz48YTpmb250IHNjcmlwdD0iVmlldCIgdHlwZWZhY2U9IlRpbWVzIE5ldyBSb21hbiIvPjxhOmZvbnQgc2NyaXB0PSJVaWdoIiB0eXBlZmFjZT0iTWljcm9zb2Z0IFVpZ2h1ciIvPjxhOmZvbnQgc2NyaXB0PSJHZW9yIiB0eXBlZmFjZT0iU3lsZmFlbiIvPjxhOmZvbnQgc2NyaXB0PSJBcm1uIiB0eXBlZmFjZT0iQXJpYWwiLz48YTpmb250IHNjcmlwdD0iQnVnaSIgdHlwZWZhY2U9IkxlZWxhd2FkZWUgVUkiLz48YTpmb250IHNjcmlwdD0iQm9wbyIgdHlwZWZhY2U9Ik1pY3Jvc29mdCBKaGVuZ0hlaSIvPjxhOmZvbnQgc2NyaXB0PSJKYXZhIiB0eXBlZmFjZT0iSmF2YW5lc2UgVGV4dCIvPjxhOmZvbnQgc2NyaXB0PSJMaXN1IiB0eXBlZmFjZT0iU2Vnb2UgVUkiLz48YTpmb250IHNjcmlwdD0iTXltciIgdHlwZWZhY2U9Ik15YW5tYXIgVGV4dCIvPjxhOmZvbnQgc2NyaXB0PSJOa29vIiB0eXBlZmFjZT0iRWJyaW1hIi8+PGE6Zm9udCBzY3JpcHQ9Ik9sY2siIHR5cGVmYWNlPSJOaXJtYWxhIFVJIi8+PGE6Zm9udCBzY3JpcHQ9Ik9zbWEiIHR5cGVmYWNlPSJFYnJpbWEiLz48YTpmb250IHNjcmlwdD0iUGhhZyIgdHlwZWZhY2U9IlBoYWdzcGEiLz48YTpmb250IHNjcmlwdD0iU3lybiIgdHlwZWZhY2U9IkVzdHJhbmdlbG8gRWRlc3NhIi8+PGE6Zm9udCBzY3JpcHQ9IlN5cmoiIHR5cGVmYWNlPSJFc3RyYW5nZWxvIEVkZXNzYSIvPjxhOmZvbnQgc2NyaXB0PSJTeXJlIiB0eXBlZmFjZT0iRXN0cmFuZ2VsbyBFZGVzc2EiLz48YTpmb250IHNjcmlwdD0iU29yYSIgdHlwZWZhY2U9Ik5pcm1hbGEgVUkiLz48YTpmb250IHNjcmlwdD0iVGFsZSIgdHlwZWZhY2U9Ik1pY3Jvc29mdCBUYWkgTGUiLz48YTpmb250IHNjcmlwdD0iVGFsdSIgdHlwZWZhY2U9Ik1pY3Jvc29mdCBOZXcgVGFpIEx1ZSIvPjxhOmZvbnQgc2NyaXB0PSJUZm5nIiB0eXBlZmFjZT0iRWJyaW1hIi8+PC9hOm1ham9yRm9udD48YTptaW5vckZvbnQ+PGE6bGF0aW4gdHlwZWZhY2U9IkFwdG9zIE5hcnJvdyIgcGFub3NlPSIwMjExMDAwNDAyMDIwMjAyMDIwNCIvPjxhOmVhIHR5cGVmYWNlPSIiLz48YTpjcyB0eXBlZmFjZT0iIi8+PGE6Zm9udCBzY3JpcHQ9IkpwYW4iIHR5cGVmYWNlPSLmuLjjgrTjgrfjg4Pjgq8iLz48YTpmb250IHNjcmlwdD0iSGFuZyIgdHlwZWZhY2U9IuunkeydgCDqs6DrlJUiLz48YTpmb250IHNjcmlwdD0iSGFucyIgdHlwZWZhY2U9Iuetiee6vyIvPjxhOmZvbnQgc2NyaXB0PSJIYW50IiB0eXBlZmFjZT0i5paw57Sw5piO6auUIi8+PGE6Zm9udCBzY3JpcHQ9IkFyYWIiIHR5cGVmYWNlPSJBcmlhbCIvPjxhOmZvbnQgc2NyaXB0PSJIZWJyIiB0eXBlZmFjZT0iQXJpYWwiLz48YTpmb250IHNjcmlwdD0iVGhhaSIgdHlwZWZhY2U9IlRhaG9tYSIvPjxhOmZvbnQgc2NyaXB0PSJFdGhpIiB0eXBlZmFjZT0iTnlhbGEiLz48YTpmb250IHNjcmlwdD0iQmVuZyIgdHlwZWZhY2U9IlZyaW5kYSIvPjxhOmZvbnQgc2NyaXB0PSJHdWpyIiB0eXBlZmFjZT0iU2hydXRpIi8+PGE6Zm9udCBzY3JpcHQ9IktobXIiIHR5cGVmYWNlPSJEYXVuUGVuaCIvPjxhOmZvbnQgc2NyaXB0PSJLbmRhIiB0eXBlZmFjZT0iVHVuZ2EiLz48YTpmb250IHNjcmlwdD0iR3VydSIgdHlwZWZhY2U9IlJhYXZpIi8+PGE6Zm9udCBzY3JpcHQ9IkNhbnMiIHR5cGVmYWNlPSJFdXBoZW1pYSIvPjxhOmZvbnQgc2NyaXB0PSJDaGVyIiB0eXBlZmFjZT0iUGxhbnRhZ2VuZXQgQ2hlcm9rZWUiLz48YTpmb250IHNjcmlwdD0iWWlpaSIgdHlwZWZhY2U9Ik1pY3Jvc29mdCBZaSBCYWl0aSIvPjxhOmZvbnQgc2NyaXB0PSJUaWJ0IiB0eXBlZmFjZT0iTWljcm9zb2Z0IEhpbWFsYXlhIi8+PGE6Zm9udCBzY3JpcHQ9IlRoYWEiIHR5cGVmYWNlPSJNViBCb2xpIi8+PGE6Zm9udCBzY3JpcHQ9IkRldmEiIHR5cGVmYWNlPSJNYW5nYWwiLz48YTpmb250IHNjcmlwdD0iVGVsdSIgdHlwZWZhY2U9IkdhdXRhbWkiLz48YTpmb250IHNjcmlwdD0iVGFtbCIgdHlwZWZhY2U9IkxhdGhhIi8+PGE6Zm9udCBzY3JpcHQ9IlN5cmMiIHR5cGVmYWNlPSJFc3RyYW5nZWxvIEVkZXNzYSIvPjxhOmZvbnQgc2NyaXB0PSJPcnlhIiB0eXBlZmFjZT0iS2FsaW5nYSIvPjxhOmZvbnQgc2NyaXB0PSJNbHltIiB0eXBlZmFjZT0iS2FydGlrYSIvPjxhOmZvbnQgc2NyaXB0PSJMYW9vIiB0eXBlZmFjZT0iRG9rQ2hhbXBhIi8+PGE6Zm9udCBzY3JpcHQ9IlNpbmgiIHR5cGVmYWNlPSJJc2tvb2xhIFBvdGEiLz48YTpmb250IHNjcmlwdD0iTW9uZyIgdHlwZWZhY2U9Ik1vbmdvbGlhbiBCYWl0aSIvPjxhOmZvbnQgc2NyaXB0PSJWaWV0IiB0eXBlZmFjZT0iQXJpYWwiLz48YTpmb250IHNjcmlwdD0iVWlnaCIgdHlwZWZhY2U9Ik1pY3Jvc29mdCBVaWdodXIiLz48YTpmb250IHNjcmlwdD0iR2VvciIgdHlwZWZhY2U9IlN5bGZhZW4iLz48YTpmb250IHNjcmlwdD0iQXJtbiIgdHlwZWZhY2U9IkFyaWFsIi8+PGE6Zm9udCBzY3JpcHQ9IkJ1Z2kiIHR5cGVmYWNlPSJMZWVsYXdhZGVlIFVJIi8+PGE6Zm9udCBzY3JpcHQ9IkJvcG8iIHR5cGVmYWNlPSJNaWNyb3NvZnQgSmhlbmdIZWkiLz48YTpmb250IHNjcmlwdD0iSmF2YSIgdHlwZWZhY2U9IkphdmFuZXNlIFRleHQiLz48YTpmb250IHNjcmlwdD0iTGlzdSIgdHlwZWZhY2U9IlNlZ29lIFVJIi8+PGE6Zm9udCBzY3JpcHQ9Ik15bXIiIHR5cGVmYWNlPSJNeWFubWFyIFRleHQiLz48YTpmb250IHNjcmlwdD0iTmtvbyIgdHlwZWZhY2U9IkVicmltYSIvPjxhOmZvbnQgc2NyaXB0PSJPbGNrIiB0eXBlZmFjZT0iTmlybWFsYSBVSSIvPjxhOmZvbnQgc2NyaXB0PSJPc21hIiB0eXBlZmFjZT0iRWJyaW1hIi8+PGE6Zm9udCBzY3JpcHQ9IlBoYWciIHR5cGVmYWNlPSJQaGFnc3BhIi8+PGE6Zm9udCBzY3JpcHQ9IlN5cm4iIHR5cGVmYWNlPSJFc3RyYW5nZWxvIEVkZXNzYSIvPjxhOmZvbnQgc2NyaXB0PSJTeXJqIiB0eXBlZmFjZT0iRXN0cmFuZ2VsbyBFZGVzc2EiLz48YTpmb250IHNjcmlwdD0iU3lyZSIgdHlwZWZhY2U9IkVzdHJhbmdlbG8gRWRlc3NhIi8+PGE6Zm9udCBzY3JpcHQ9IlNvcmEiIHR5cGVmYWNlPSJOaXJtYWxhIFVJIi8+PGE6Zm9udCBzY3JpcHQ9IlRhbGUiIHR5cGVmYWNlPSJNaWNyb3NvZnQgVGFpIExlIi8+PGE6Zm9udCBzY3JpcHQ9IlRhbHUiIHR5cGVmYWNlPSJNaWNyb3NvZnQgTmV3IFRhaSBMdWUiLz48YTpmb250IHNjcmlwdD0iVGZuZyIgdHlwZWZhY2U9IkVicmltYSIvPjwvYTptaW5vckZvbnQ+PC9hOmZvbnRTY2hlbWU+PGE6Zm10U2NoZW1lIG5hbWU9Ik9mZmljZSI+PGE6ZmlsbFN0eWxlTHN0PjxhOnNvbGlkRmlsbD48YTpzY2hlbWVDbHIgdmFsPSJwaENsciIvPjwvYTpzb2xpZEZpbGw+PGE6Z3JhZEZpbGwgcm90V2l0aFNoYXBlPSIxIj48YTpnc0xzdD48YTpncyBwb3M9IjAiPjxhOnNjaGVtZUNsciB2YWw9InBoQ2xyIj48YTpsdW1Nb2QgdmFsPSIxMTAwMDAiLz48YTpzYXRNb2QgdmFsPSIxMDUwMDAiLz48YTp0aW50IHZhbD0iNjcwMDAiLz48L2E6c2NoZW1lQ2xyPjwvYTpncz48YTpncyBwb3M9IjUwMDAwIj48YTpzY2hlbWVDbHIgdmFsPSJwaENsciI+PGE6bHVtTW9kIHZhbD0iMTA1MDAwIi8+PGE6c2F0TW9kIHZhbD0iMTAzMDAwIi8+PGE6dGludCB2YWw9IjczMDAwIi8+PC9hOnNjaGVtZUNscj48L2E6Z3M+PGE6Z3MgcG9zPSIxMDAwMDAiPjxhOnNjaGVtZUNsciB2YWw9InBoQ2xyIj48YTpsdW1Nb2QgdmFsPSIxMDUwMDAiLz48YTpzYXRNb2QgdmFsPSIxMDkwMDAiLz48YTp0aW50IHZhbD0iODEwMDAiLz48L2E6c2NoZW1lQ2xyPjwvYTpncz48L2E6Z3NMc3Q+PGE6bGluIGFuZz0iNTQwMDAwMCIgc2NhbGVkPSIwIi8+PC9hOmdyYWRGaWxsPjxhOmdyYWRGaWxsIHJvdFdpdGhTaGFwZT0iMSI+PGE6Z3NMc3Q+PGE6Z3MgcG9zPSIwIj48YTpzY2hlbWVDbHIgdmFsPSJwaENsciI+PGE6c2F0TW9kIHZhbD0iMTAzMDAwIi8+PGE6bHVtTW9kIHZhbD0iMTAyMDAwIi8+PGE6dGludCB2YWw9Ijk0MDAwIi8+PC9hOnNjaGVtZUNscj48L2E6Z3M+PGE6Z3MgcG9zPSI1MDAwMCI+PGE6c2NoZW1lQ2xyIHZhbD0icGhDbHIiPjxhOnNhdE1vZCB2YWw9IjExMDAwMCIvPjxhOmx1bU1vZCB2YWw9IjEwMDAwMCIvPjxhOnNoYWRlIHZhbD0iMTAwMDAwIi8+PC9hOnNjaGVtZUNscj48L2E6Z3M+PGE6Z3MgcG9zPSIxMDAwMDAiPjxhOnNjaGVtZUNsciB2YWw9InBoQ2xyIj48YTpsdW1Nb2QgdmFsPSI5OTAwMCIvPjxhOnNhdE1vZCB2YWw9IjEyMDAwMCIvPjxhOnNoYWRlIHZhbD0iNzgwMDAiLz48L2E6c2NoZW1lQ2xyPjwvYTpncz48L2E6Z3NMc3Q+PGE6bGluIGFuZz0iNTQwMDAwMCIgc2NhbGVkPSIwIi8+PC9hOmdyYWRGaWxsPjwvYTpmaWxsU3R5bGVMc3Q+PGE6bG5TdHlsZUxzdD48YTpsbiB3PSIxMjcwMCIgY2FwPSJmbGF0IiBjbXBkPSJzbmciIGFsZ249ImN0ciI+PGE6c29saWRGaWxsPjxhOnNjaGVtZUNsciB2YWw9InBoQ2xyIi8+PC9hOnNvbGlkRmlsbD48YTpwcnN0RGFzaCB2YWw9InNvbGlkIi8+PGE6bWl0ZXIgbGltPSI4MDAwMDAiLz48L2E6bG4+PGE6bG4gdz0iMTkwNTAiIGNhcD0iZmxhdCIgY21wZD0ic25nIiBhbGduPSJjdHIiPjxhOnNvbGlkRmlsbD48YTpzY2hlbWVDbHIgdmFsPSJwaENsciIvPjwvYTpzb2xpZEZpbGw+PGE6cHJzdERhc2ggdmFsPSJzb2xpZCIvPjxhOm1pdGVyIGxpbT0iODAwMDAwIi8+PC9hOmxuPjxhOmxuIHc9IjI1NDAwIiBjYXA9ImZsYXQiIGNtcGQ9InNuZyIgYWxnbj0iY3RyIj48YTpzb2xpZEZpbGw+PGE6c2NoZW1lQ2xyIHZhbD0icGhDbHIiLz48L2E6c29saWRGaWxsPjxhOnByc3REYXNoIHZhbD0ic29saWQiLz48YTptaXRlciBsaW09IjgwMDAwMCIvPjwvYTpsbj48L2E6bG5TdHlsZUxzdD48YTplZmZlY3RTdHlsZUxzdD48YTplZmZlY3RTdHlsZT48YTplZmZlY3RMc3QvPjwvYTplZmZlY3RTdHlsZT48YTplZmZlY3RTdHlsZT48YTplZmZlY3RMc3QvPjwvYTplZmZlY3RTdHlsZT48YTplZmZlY3RTdHlsZT48YTplZmZlY3RMc3Q+PGE6b3V0ZXJTaGR3IGJsdXJSYWQ9IjU3MTUwIiBkaXN0PSIxOTA1MCIgZGlyPSI1NDAwMDAwIiBhbGduPSJjdHIiIHJvdFdpdGhTaGFwZT0iMCI+PGE6c3JnYkNsciB2YWw9IjAwMDAwMCI+PGE6YWxwaGEgdmFsPSI2MzAwMCIvPjwvYTpzcmdiQ2xyPjwvYTpvdXRlclNoZHc+PC9hOmVmZmVjdExzdD48L2E6ZWZmZWN0U3R5bGU+PC9hOmVmZmVjdFN0eWxlTHN0PjxhOmJnRmlsbFN0eWxlTHN0PjxhOnNvbGlkRmlsbD48YTpzY2hlbWVDbHIgdmFsPSJwaENsciIvPjwvYTpzb2xpZEZpbGw+PGE6c29saWRGaWxsPjxhOnNjaGVtZUNsciB2YWw9InBoQ2xyIj48YTp0aW50IHZhbD0iOTUwMDAiLz48YTpzYXRNb2QgdmFsPSIxNzAwMDAiLz48L2E6c2NoZW1lQ2xyPjwvYTpzb2xpZEZpbGw+PGE6Z3JhZEZpbGwgcm90V2l0aFNoYXBlPSIxIj48YTpnc0xzdD48YTpncyBwb3M9IjAiPjxhOnNjaGVtZUNsciB2YWw9InBoQ2xyIj48YTp0aW50IHZhbD0iOTMwMDAiLz48YTpzYXRNb2QgdmFsPSIxNTAwMDAiLz48YTpzaGFkZSB2YWw9Ijk4MDAwIi8+PGE6bHVtTW9kIHZhbD0iMTAyMDAwIi8+PC9hOnNjaGVtZUNscj48L2E6Z3M+PGE6Z3MgcG9zPSI1MDAwMCI+PGE6c2NoZW1lQ2xyIHZhbD0icGhDbHIiPjxhOnRpbnQgdmFsPSI5ODAwMCIvPjxhOnNhdE1vZCB2YWw9IjEzMDAwMCIvPjxhOnNoYWRlIHZhbD0iOTAwMDAiLz48YTpsdW1Nb2QgdmFsPSIxMDMwMDAiLz48L2E6c2NoZW1lQ2xyPjwvYTpncz48YTpncyBwb3M9IjEwMDAwMCI+PGE6c2NoZW1lQ2xyIHZhbD0icGhDbHIiPjxhOnNoYWRlIHZhbD0iNjMwMDAiLz48YTpzYXRNb2QgdmFsPSIxMjAwMDAiLz48L2E6c2NoZW1lQ2xyPjwvYTpncz48L2E6Z3NMc3Q+PGE6bGluIGFuZz0iNTQwMDAwMCIgc2NhbGVkPSIwIi8+PC9hOmdyYWRGaWxsPjwvYTpiZ0ZpbGxTdHlsZUxzdD48L2E6Zm10U2NoZW1lPjwvYTp0aGVtZUVsZW1lbnRzPjxhOm9iamVjdERlZmF1bHRzPjxhOmxuRGVmPjxhOnNwUHIvPjxhOmJvZHlQci8+PGE6bHN0U3R5bGUvPjxhOnN0eWxlPjxhOmxuUmVmIGlkeD0iMiI+PGE6c2NoZW1lQ2xyIHZhbD0iYWNjZW50MSIvPjwvYTpsblJlZj48YTpmaWxsUmVmIGlkeD0iMCI+PGE6c2NoZW1lQ2xyIHZhbD0iYWNjZW50MSIvPjwvYTpmaWxsUmVmPjxhOmVmZmVjdFJlZiBpZHg9IjEiPjxhOnNjaGVtZUNsciB2YWw9ImFjY2VudDEiLz48L2E6ZWZmZWN0UmVmPjxhOmZvbnRSZWYgaWR4PSJtaW5vciI+PGE6c2NoZW1lQ2xyIHZhbD0idHgxIi8+PC9hOmZvbnRSZWY+PC9hOnN0eWxlPjwvYTpsbkRlZj48L2E6b2JqZWN0RGVmYXVsdHM+PGE6ZXh0cmFDbHJTY2hlbWVMc3QvPjxhOmV4dExzdD48YTpleHQgdXJpPSJ7MDVBNEMyNUMtMDg1RS00MzQwLTg1QTMtQTU1MzFFNTEwREIyfSI+PHRobTE1OnRoZW1lRmFtaWx5IHhtbG5zOnRobTE1PSJodHRwOi8vc2NoZW1hcy5taWNyb3NvZnQuY29tL29mZmljZS90aGVtZW1sLzIwMTIvbWFpbiIgbmFtZT0iT2ZmaWNlIFRoZW1lIiBpZD0iezJFMTQyQTJDLUNEMTYtNDJENi04NzNBLUMyNkQyQTA1MDZGQX0iIHZpZD0iezFCRERGRjUyLTZDRDYtNDBBNS1BQjNDLTY4RUIyRjFFNEQwQX0iLz48L2E6ZXh0PjwvYTpleHRMc3Q+PC9hOnRoZW1lPg==", "xl/styles.xml": "PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiIHN0YW5kYWxvbmU9InllcyI/Pg0KPHN0eWxlU2hlZXQgeG1sbnM9Imh0dHA6Ly9zY2hlbWFzLm9wZW54bWxmb3JtYXRzLm9yZy9zcHJlYWRzaGVldG1sLzIwMDYvbWFpbiIgeG1sbnM6bWM9Imh0dHA6Ly9zY2hlbWFzLm9wZW54bWxmb3JtYXRzLm9yZy9tYXJrdXAtY29tcGF0aWJpbGl0eS8yMDA2IiBtYzpJZ25vcmFibGU9IngxNGFjIHgxNnIyIHhyIiB4bWxuczp4MTRhYz0iaHR0cDovL3NjaGVtYXMubWljcm9zb2Z0LmNvbS9vZmZpY2Uvc3ByZWFkc2hlZXRtbC8yMDA5LzkvYWMiIHhtbG5zOngxNnIyPSJodHRwOi8vc2NoZW1hcy5taWNyb3NvZnQuY29tL29mZmljZS9zcHJlYWRzaGVldG1sLzIwMTUvMDIvbWFpbiIgeG1sbnM6eHI9Imh0dHA6Ly9zY2hlbWFzLm1pY3Jvc29mdC5jb20vb2ZmaWNlL3NwcmVhZHNoZWV0bWwvMjAxNC9yZXZpc2lvbiI+PG51bUZtdHMgY291bnQ9IjYiPjxudW1GbXQgbnVtRm10SWQ9IjQzIiBmb3JtYXRDb2RlPSJfLSogIywjIzAuMDBfLTtcLSogIywjIzAuMDBfLTtfLSogJnF1b3Q7LSZxdW90Oz8/Xy07Xy1AXy0iLz48bnVtRm10IG51bUZtdElkPSIxNzYiIGZvcm1hdENvZGU9IiZxdW90OyQmcXVvdDsjLCMjMCIvPjxudW1GbXQgbnVtRm10SWQ9IjE3NyIgZm9ybWF0Q29kZT0ieXl5eS9tL2Q7QCIvPjxudW1GbXQgbnVtRm10SWQ9IjE3OCIgZm9ybWF0Q29kZT0iXy0qICMsIyMwXy07XC0qICMsIyMwXy07Xy0qICZxdW90Oy0mcXVvdDs/P18tO18tQF8tIi8+PG51bUZtdCBudW1GbXRJZD0iMTc5IiBmb3JtYXRDb2RlPSJbJC00MDRdZS9tL2Q7QCIvPjxudW1GbXQgbnVtRm10SWQ9IjE4MCIgZm9ybWF0Q29kZT0iJnF1b3Q7JCZxdW90OyMsIyMwO1tSZWRdJnF1b3Q7JCZxdW90OyMsIyMwIi8+PC9udW1GbXRzPjxmb250cyBjb3VudD0iMTEiIHgxNGFjOmtub3duRm9udHM9IjEiPjxmb250PjxzeiB2YWw9IjEyIi8+PG5hbWUgdmFsPSLlvq7ou5/mraPpu5Hpq5QiLz48L2ZvbnQ+PGZvbnQ+PHN6IHZhbD0iOSIvPjxuYW1lIHZhbD0i57Sw5piO6auUIi8+PGZhbWlseSB2YWw9IjMiLz48Y2hhcnNldCB2YWw9IjEzNiIvPjwvZm9udD48Zm9udD48c3ogdmFsPSIxMiIvPjxuYW1lIHZhbD0i5b6u6Luf5q2j6buR6auUIi8+PGZhbWlseSB2YWw9IjIiLz48Y2hhcnNldCB2YWw9IjEzNiIvPjwvZm9udD48Zm9udD48Yi8+PHN6IHZhbD0iMjQiLz48Y29sb3IgdGhlbWU9IjEiLz48bmFtZSB2YWw9IuW+rui7n+ato+m7kemrlCIvPjxmYW1pbHkgdmFsPSIyIi8+PGNoYXJzZXQgdmFsPSIxMzYiLz48L2ZvbnQ+PGZvbnQ+PGIvPjxzeiB2YWw9IjIyIi8+PG5hbWUgdmFsPSLlvq7ou5/mraPpu5Hpq5QiLz48ZmFtaWx5IHZhbD0iMiIvPjxjaGFyc2V0IHZhbD0iMTM2Ii8+PC9mb250Pjxmb250PjxzeiB2YWw9IjkiLz48bmFtZSB2YWw9IuaWsOe0sOaYjumrlCIvPjxmYW1pbHkgdmFsPSIyIi8+PGNoYXJzZXQgdmFsPSIxMzYiLz48c2NoZW1lIHZhbD0ibWlub3IiLz48L2ZvbnQ+PGZvbnQ+PGIvPjxzeiB2YWw9IjE0Ii8+PGNvbG9yIHRoZW1lPSIxIi8+PG5hbWUgdmFsPSLlvq7ou5/mraPpu5Hpq5QiLz48ZmFtaWx5IHZhbD0iMiIvPjxjaGFyc2V0IHZhbD0iMTM2Ii8+PC9mb250Pjxmb250PjxzeiB2YWw9IjEyIi8+PG5hbWUgdmFsPSLmlrDntLDmmI7pq5QiLz48ZmFtaWx5IHZhbD0iMSIvPjxjaGFyc2V0IHZhbD0iMTM2Ii8+PC9mb250Pjxmb250PjxiLz48c3ogdmFsPSIxMiIvPjxuYW1lIHZhbD0i5b6u6Luf5q2j6buR6auUIi8+PGZhbWlseSB2YWw9IjIiLz48Y2hhcnNldCB2YWw9IjEzNiIvPjwvZm9udD48Zm9udD48Yi8+PHN6IHZhbD0iMTIiLz48Y29sb3IgdGhlbWU9IjEiLz48bmFtZSB2YWw9IuW+rui7n+ato+m7kemrlCIvPjxmYW1pbHkgdmFsPSIyIi8+PGNoYXJzZXQgdmFsPSIxMzYiLz48L2ZvbnQ+PGZvbnQ+PHN6IHZhbD0iMTIiLz48Y29sb3IgdGhlbWU9IjEiLz48bmFtZSB2YWw9Iuaomealt+mrlCIvPjxmYW1pbHkgdmFsPSI0Ii8+PGNoYXJzZXQgdmFsPSIxMzYiLz48L2ZvbnQ+PC9mb250cz48ZmlsbHMgY291bnQ9IjQiPjxmaWxsPjxwYXR0ZXJuRmlsbCBwYXR0ZXJuVHlwZT0ibm9uZSIvPjwvZmlsbD48ZmlsbD48cGF0dGVybkZpbGwgcGF0dGVyblR5cGU9ImdyYXkxMjUiLz48L2ZpbGw+PGZpbGw+PHBhdHRlcm5GaWxsIHBhdHRlcm5UeXBlPSJzb2xpZCI+PGZnQ29sb3IgdGhlbWU9IjAiLz48YmdDb2xvciBpbmRleGVkPSI2NCIvPjwvcGF0dGVybkZpbGw+PC9maWxsPjxmaWxsPjxwYXR0ZXJuRmlsbCBwYXR0ZXJuVHlwZT0ic29saWQiPjxmZ0NvbG9yIHRoZW1lPSI5IiB0aW50PSIwLjc5OTk4MTY4ODg5NDMxNDQyIi8+PGJnQ29sb3IgaW5kZXhlZD0iNjQiLz48L3BhdHRlcm5GaWxsPjwvZmlsbD48L2ZpbGxzPjxib3JkZXJzIGNvdW50PSIyOSI+PGJvcmRlcj48bGVmdC8+PHJpZ2h0Lz48dG9wLz48Ym90dG9tLz48ZGlhZ29uYWwvPjwvYm9yZGVyPjxib3JkZXI+PGxlZnQgc3R5bGU9InRoaW4iPjxjb2xvciBhdXRvPSIxIi8+PC9sZWZ0PjxyaWdodCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L3JpZ2h0Pjx0b3Agc3R5bGU9InRoaW4iPjxjb2xvciBhdXRvPSIxIi8+PC90b3A+PGJvdHRvbSBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L2JvdHRvbT48ZGlhZ29uYWwvPjwvYm9yZGVyPjxib3JkZXI+PGxlZnQgc3R5bGU9Im1lZGl1bSI+PGNvbG9yIGF1dG89IjEiLz48L2xlZnQ+PHJpZ2h0IHN0eWxlPSJtZWRpdW0iPjxjb2xvciBhdXRvPSIxIi8+PC9yaWdodD48dG9wIHN0eWxlPSJtZWRpdW0iPjxjb2xvciBhdXRvPSIxIi8+PC90b3A+PGJvdHRvbSBzdHlsZT0ibWVkaXVtIj48Y29sb3IgYXV0bz0iMSIvPjwvYm90dG9tPjxkaWFnb25hbC8+PC9ib3JkZXI+PGJvcmRlcj48bGVmdCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L2xlZnQ+PHJpZ2h0IHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvcmlnaHQ+PHRvcCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L3RvcD48Ym90dG9tLz48ZGlhZ29uYWwvPjwvYm9yZGVyPjxib3JkZXI+PGxlZnQgc3R5bGU9Im1lZGl1bSI+PGNvbG9yIGF1dG89IjEiLz48L2xlZnQ+PHJpZ2h0Lz48dG9wIHN0eWxlPSJtZWRpdW0iPjxjb2xvciBhdXRvPSIxIi8+PC90b3A+PGJvdHRvbSBzdHlsZT0ibWVkaXVtIj48Y29sb3IgYXV0bz0iMSIvPjwvYm90dG9tPjxkaWFnb25hbC8+PC9ib3JkZXI+PGJvcmRlcj48bGVmdCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L2xlZnQ+PHJpZ2h0Lz48dG9wIHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvdG9wPjxib3R0b20vPjxkaWFnb25hbC8+PC9ib3JkZXI+PGJvcmRlcj48bGVmdCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L2xlZnQ+PHJpZ2h0IHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvcmlnaHQ+PHRvcCBzdHlsZT0ibWVkaXVtIj48Y29sb3IgaW5kZXhlZD0iNjQiLz48L3RvcD48Ym90dG9tIHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvYm90dG9tPjxkaWFnb25hbC8+PC9ib3JkZXI+PGJvcmRlcj48bGVmdCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L2xlZnQ+PHJpZ2h0IHN0eWxlPSJtZWRpdW0iPjxjb2xvciBpbmRleGVkPSI2NCIvPjwvcmlnaHQ+PHRvcCBzdHlsZT0ibWVkaXVtIj48Y29sb3IgaW5kZXhlZD0iNjQiLz48L3RvcD48Ym90dG9tIHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvYm90dG9tPjxkaWFnb25hbC8+PC9ib3JkZXI+PGJvcmRlcj48bGVmdCBzdHlsZT0ibWVkaXVtIj48Y29sb3IgaW5kZXhlZD0iNjQiLz48L2xlZnQ+PHJpZ2h0IHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvcmlnaHQ+PHRvcCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L3RvcD48Ym90dG9tIHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvYm90dG9tPjxkaWFnb25hbC8+PC9ib3JkZXI+PGJvcmRlcj48bGVmdCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L2xlZnQ+PHJpZ2h0IHN0eWxlPSJtZWRpdW0iPjxjb2xvciBpbmRleGVkPSI2NCIvPjwvcmlnaHQ+PHRvcCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L3RvcD48Ym90dG9tIHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvYm90dG9tPjxkaWFnb25hbC8+PC9ib3JkZXI+PGJvcmRlcj48bGVmdCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L2xlZnQ+PHJpZ2h0IHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvcmlnaHQ+PHRvcC8+PGJvdHRvbSBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L2JvdHRvbT48ZGlhZ29uYWwvPjwvYm9yZGVyPjxib3JkZXI+PGxlZnQgc3R5bGU9Im1lZGl1bSI+PGNvbG9yIGluZGV4ZWQ9IjY0Ii8+PC9sZWZ0PjxyaWdodCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L3JpZ2h0Pjx0b3AvPjxib3R0b20gc3R5bGU9Im1lZGl1bSI+PGNvbG9yIGluZGV4ZWQ9IjY0Ii8+PC9ib3R0b20+PGRpYWdvbmFsLz48L2JvcmRlcj48Ym9yZGVyPjxsZWZ0IHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvbGVmdD48cmlnaHQgc3R5bGU9InRoaW4iPjxjb2xvciBhdXRvPSIxIi8+PC9yaWdodD48dG9wLz48Ym90dG9tIHN0eWxlPSJtZWRpdW0iPjxjb2xvciBpbmRleGVkPSI2NCIvPjwvYm90dG9tPjxkaWFnb25hbC8+PC9ib3JkZXI+PGJvcmRlcj48bGVmdC8+PHJpZ2h0Lz48dG9wIHN0eWxlPSJ0aGluIj48Y29sb3IgaW5kZXhlZD0iNjQiLz48L3RvcD48Ym90dG9tIHN0eWxlPSJ0aGluIj48Y29sb3IgaW5kZXhlZD0iNjQiLz48L2JvdHRvbT48ZGlhZ29uYWwvPjwvYm9yZGVyPjxib3JkZXI+PGxlZnQgc3R5bGU9InRoaW4iPjxjb2xvciBpbmRleGVkPSI2NCIvPjwvbGVmdD48cmlnaHQgc3R5bGU9Im1lZGl1bSI+PGNvbG9yIGluZGV4ZWQ9IjY0Ii8+PC9yaWdodD48dG9wIHN0eWxlPSJ0aGluIj48Y29sb3IgaW5kZXhlZD0iNjQiLz48L3RvcD48Ym90dG9tLz48ZGlhZ29uYWwvPjwvYm9yZGVyPjxib3JkZXI+PGxlZnQvPjxyaWdodCBzdHlsZT0ibWVkaXVtIj48Y29sb3IgaW5kZXhlZD0iNjQiLz48L3JpZ2h0Pjx0b3Agc3R5bGU9Im1lZGl1bSI+PGNvbG9yIGluZGV4ZWQ9IjY0Ii8+PC90b3A+PGJvdHRvbSBzdHlsZT0ibWVkaXVtIj48Y29sb3IgaW5kZXhlZD0iNjQiLz48L2JvdHRvbT48ZGlhZ29uYWwvPjwvYm9yZGVyPjxib3JkZXI+PGxlZnQvPjxyaWdodC8+PHRvcCBzdHlsZT0ibWVkaXVtIj48Y29sb3IgaW5kZXhlZD0iNjQiLz48L3RvcD48Ym90dG9tIHN0eWxlPSJtZWRpdW0iPjxjb2xvciBpbmRleGVkPSI2NCIvPjwvYm90dG9tPjxkaWFnb25hbC8+PC9ib3JkZXI+PGJvcmRlcj48bGVmdCBzdHlsZT0ibWVkaXVtIj48Y29sb3IgaW5kZXhlZD0iNjQiLz48L2xlZnQ+PHJpZ2h0Lz48dG9wLz48Ym90dG9tIHN0eWxlPSJ0aGluIj48Y29sb3IgaW5kZXhlZD0iNjQiLz48L2JvdHRvbT48ZGlhZ29uYWwvPjwvYm9yZGVyPjxib3JkZXI+PGxlZnQgc3R5bGU9Im1lZGl1bSI+PGNvbG9yIGluZGV4ZWQ9IjY0Ii8+PC9sZWZ0PjxyaWdodCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L3JpZ2h0Pjx0b3Agc3R5bGU9Im1lZGl1bSI+PGNvbG9yIGluZGV4ZWQ9IjY0Ii8+PC90b3A+PGJvdHRvbSBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L2JvdHRvbT48ZGlhZ29uYWwvPjwvYm9yZGVyPjxib3JkZXI+PGxlZnQgc3R5bGU9Im1lZGl1bSI+PGNvbG9yIGluZGV4ZWQ9IjY0Ii8+PC9sZWZ0PjxyaWdodC8+PHRvcCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L3RvcD48Ym90dG9tIHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvYm90dG9tPjxkaWFnb25hbC8+PC9ib3JkZXI+PGJvcmRlcj48bGVmdC8+PHJpZ2h0IHN0eWxlPSJtZWRpdW0iPjxjb2xvciBpbmRleGVkPSI2NCIvPjwvcmlnaHQ+PHRvcCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L3RvcD48Ym90dG9tIHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvYm90dG9tPjxkaWFnb25hbC8+PC9ib3JkZXI+PGJvcmRlcj48bGVmdC8+PHJpZ2h0IHN0eWxlPSJtZWRpdW0iPjxjb2xvciBpbmRleGVkPSI2NCIvPjwvcmlnaHQ+PHRvcCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L3RvcD48Ym90dG9tLz48ZGlhZ29uYWwvPjwvYm9yZGVyPjxib3JkZXI+PGxlZnQgc3R5bGU9InRoaW4iPjxjb2xvciBhdXRvPSIxIi8+PC9sZWZ0PjxyaWdodC8+PHRvcC8+PGJvdHRvbSBzdHlsZT0ibWVkaXVtIj48Y29sb3IgaW5kZXhlZD0iNjQiLz48L2JvdHRvbT48ZGlhZ29uYWwvPjwvYm9yZGVyPjxib3JkZXI+PGxlZnQvPjxyaWdodCBzdHlsZT0ibWVkaXVtIj48Y29sb3IgaW5kZXhlZD0iNjQiLz48L3JpZ2h0Pjx0b3AvPjxib3R0b20gc3R5bGU9Im1lZGl1bSI+PGNvbG9yIGluZGV4ZWQ9IjY0Ii8+PC9ib3R0b20+PGRpYWdvbmFsLz48L2JvcmRlcj48Ym9yZGVyPjxsZWZ0IHN0eWxlPSJtZWRpdW0iPjxjb2xvciBpbmRleGVkPSI2NCIvPjwvbGVmdD48cmlnaHQgc3R5bGU9InRoaW4iPjxjb2xvciBhdXRvPSIxIi8+PC9yaWdodD48dG9wIHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvdG9wPjxib3R0b20vPjxkaWFnb25hbC8+PC9ib3JkZXI+PGJvcmRlcj48bGVmdCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L2xlZnQ+PHJpZ2h0Lz48dG9wIHN0eWxlPSJtZWRpdW0iPjxjb2xvciBpbmRleGVkPSI2NCIvPjwvdG9wPjxib3R0b20gc3R5bGU9InRoaW4iPjxjb2xvciBhdXRvPSIxIi8+PC9ib3R0b20+PGRpYWdvbmFsLz48L2JvcmRlcj48Ym9yZGVyPjxsZWZ0Lz48cmlnaHQgc3R5bGU9Im1lZGl1bSI+PGNvbG9yIGluZGV4ZWQ9IjY0Ii8+PC9yaWdodD48dG9wIHN0eWxlPSJtZWRpdW0iPjxjb2xvciBpbmRleGVkPSI2NCIvPjwvdG9wPjxib3R0b20gc3R5bGU9InRoaW4iPjxjb2xvciBhdXRvPSIxIi8+PC9ib3R0b20+PGRpYWdvbmFsLz48L2JvcmRlcj48Ym9yZGVyPjxsZWZ0IHN0eWxlPSJtZWRpdW0iPjxjb2xvciBpbmRleGVkPSI2NCIvPjwvbGVmdD48cmlnaHQvPjx0b3Agc3R5bGU9InRoaW4iPjxjb2xvciBhdXRvPSIxIi8+PC90b3A+PGJvdHRvbSBzdHlsZT0ibWVkaXVtIj48Y29sb3IgYXV0bz0iMSIvPjwvYm90dG9tPjxkaWFnb25hbC8+PC9ib3JkZXI+PGJvcmRlcj48bGVmdC8+PHJpZ2h0IHN0eWxlPSJ0aGluIj48Y29sb3IgYXV0bz0iMSIvPjwvcmlnaHQ+PHRvcCBzdHlsZT0idGhpbiI+PGNvbG9yIGF1dG89IjEiLz48L3RvcD48Ym90dG9tIHN0eWxlPSJtZWRpdW0iPjxjb2xvciBhdXRvPSIxIi8+PC9ib3R0b20+PGRpYWdvbmFsLz48L2JvcmRlcj48L2JvcmRlcnM+PGNlbGxTdHlsZVhmcyBjb3VudD0iMyI+PHhmIG51bUZtdElkPSIwIiBmb250SWQ9IjAiIGZpbGxJZD0iMCIgYm9yZGVySWQ9IjAiLz48eGYgbnVtRm10SWQ9IjQzIiBmb250SWQ9IjIiIGZpbGxJZD0iMCIgYm9yZGVySWQ9IjAiIGFwcGx5Rm9udD0iMCIgYXBwbHlGaWxsPSIwIiBhcHBseUJvcmRlcj0iMCIgYXBwbHlBbGlnbm1lbnQ9IjAiIGFwcGx5UHJvdGVjdGlvbj0iMCI+PGFsaWdubWVudCB2ZXJ0aWNhbD0iY2VudGVyIi8+PC94Zj48eGYgbnVtRm10SWQ9IjAiIGZvbnRJZD0iNyIgZmlsbElkPSIwIiBib3JkZXJJZD0iMCIvPjwvY2VsbFN0eWxlWGZzPjxjZWxsWGZzIGNvdW50PSI0OCI+PHhmIG51bUZtdElkPSIwIiBmb250SWQ9IjAiIGZpbGxJZD0iMCIgYm9yZGVySWQ9IjEiIHhmSWQ9IjAiIGFwcGx5Qm9yZGVyPSIxIiBhcHBseUFsaWdubWVudD0iMSI+PGFsaWdubWVudCB2ZXJ0aWNhbD0iY2VudGVyIi8+PC94Zj48eGYgbnVtRm10SWQ9IjAiIGZvbnRJZD0iMCIgZmlsbElkPSIwIiBib3JkZXJJZD0iMSIgeGZJZD0iMCIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImNlbnRlciIgdmVydGljYWw9ImNlbnRlciIvPjwveGY+PHhmIG51bUZtdElkPSIzIiBmb250SWQ9IjAiIGZpbGxJZD0iMCIgYm9yZGVySWQ9IjEiIHhmSWQ9IjAiIGFwcGx5TnVtYmVyRm9ybWF0PSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0icmlnaHQiIHZlcnRpY2FsPSJjZW50ZXIiLz48L3hmPjx4ZiBudW1GbXRJZD0iMCIgZm9udElkPSIwIiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIwIiB4ZklkPSIwIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgdmVydGljYWw9ImNlbnRlciIvPjwveGY+PHhmIG51bUZtdElkPSIwIiBmb250SWQ9IjAiIGZpbGxJZD0iMCIgYm9yZGVySWQ9IjgiIHhmSWQ9IjAiIGFwcGx5Qm9yZGVyPSIxIiBhcHBseUFsaWdubWVudD0iMSI+PGFsaWdubWVudCBob3Jpem9udGFsPSJjZW50ZXIiIHZlcnRpY2FsPSJjZW50ZXIiLz48L3hmPjx4ZiBudW1GbXRJZD0iMCIgZm9udElkPSIwIiBmaWxsSWQ9IjAiIGJvcmRlcklkPSI5IiB4ZklkPSIwIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0iY2VudGVyIiB2ZXJ0aWNhbD0iY2VudGVyIi8+PC94Zj48eGYgbnVtRm10SWQ9IjE3NyIgZm9udElkPSI2IiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIxMyIgeGZJZD0iMCIgYXBwbHlOdW1iZXJGb3JtYXQ9IjEiIGFwcGx5Rm9udD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImxlZnQiIHZlcnRpY2FsPSJjZW50ZXIiLz48L3hmPjx4ZiBudW1GbXRJZD0iMCIgZm9udElkPSI4IiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIxIiB4ZklkPSIyIiBhcHBseUZvbnQ9IjEiIGFwcGx5Qm9yZGVyPSIxIiBhcHBseUFsaWdubWVudD0iMSI+PGFsaWdubWVudCBob3Jpem9udGFsPSJjZW50ZXIiIHZlcnRpY2FsPSJjZW50ZXIiIHdyYXBUZXh0PSIxIi8+PC94Zj48eGYgbnVtRm10SWQ9IjE3OCIgZm9udElkPSI4IiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIxIiB4ZklkPSIxIiBhcHBseU51bWJlckZvcm1hdD0iMSIgYXBwbHlGb250PSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0iY2VudGVyIiB2ZXJ0aWNhbD0iY2VudGVyIiB3cmFwVGV4dD0iMSIvPjwveGY+PHhmIG51bUZtdElkPSIwIiBmb250SWQ9IjgiIGZpbGxJZD0iMiIgYm9yZGVySWQ9IjEiIHhmSWQ9IjIiIGFwcGx5Rm9udD0iMSIgYXBwbHlGaWxsPSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0ibGVmdCIgdmVydGljYWw9ImNlbnRlciIgd3JhcFRleHQ9IjEiLz48L3hmPjx4ZiBudW1GbXRJZD0iMTc4IiBmb250SWQ9IjgiIGZpbGxJZD0iMiIgYm9yZGVySWQ9IjEiIHhmSWQ9IjEiIGFwcGx5TnVtYmVyRm9ybWF0PSIxIiBhcHBseUZvbnQ9IjEiIGFwcGx5RmlsbD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImNlbnRlciIgdmVydGljYWw9ImNlbnRlciIgd3JhcFRleHQ9IjEiLz48L3hmPjx4ZiBudW1GbXRJZD0iMTc4IiBmb250SWQ9IjgiIGZpbGxJZD0iMiIgYm9yZGVySWQ9IjEiIHhmSWQ9IjEiIGFwcGx5TnVtYmVyRm9ybWF0PSIxIiBhcHBseUZvbnQ9IjEiIGFwcGx5RmlsbD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9InJpZ2h0IiB2ZXJ0aWNhbD0iY2VudGVyIiB3cmFwVGV4dD0iMSIvPjwveGY+PHhmIG51bUZtdElkPSIxNzkiIGZvbnRJZD0iOCIgZmlsbElkPSIyIiBib3JkZXJJZD0iMSIgeGZJZD0iMiIgYXBwbHlOdW1iZXJGb3JtYXQ9IjEiIGFwcGx5Rm9udD0iMSIgYXBwbHlGaWxsPSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0ibGVmdCIgdmVydGljYWw9ImNlbnRlciIgd3JhcFRleHQ9IjEiLz48L3hmPjx4ZiBudW1GbXRJZD0iMTc5IiBmb250SWQ9IjkiIGZpbGxJZD0iMiIgYm9yZGVySWQ9IjEiIHhmSWQ9IjIiIGFwcGx5TnVtYmVyRm9ybWF0PSIxIiBhcHBseUZvbnQ9IjEiIGFwcGx5RmlsbD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImxlZnQiIHZlcnRpY2FsPSJjZW50ZXIiIHdyYXBUZXh0PSIxIi8+PC94Zj48eGYgbnVtRm10SWQ9IjE3OCIgZm9udElkPSI4IiBmaWxsSWQ9IjMiIGJvcmRlcklkPSIzIiB4ZklkPSIxIiBhcHBseU51bWJlckZvcm1hdD0iMSIgYXBwbHlGb250PSIxIiBhcHBseUZpbGw9IjEiIGFwcGx5Qm9yZGVyPSIxIiBhcHBseUFsaWdubWVudD0iMSI+PGFsaWdubWVudCBob3Jpem9udGFsPSJyaWdodCIgdmVydGljYWw9ImNlbnRlciIgc2hyaW5rVG9GaXQ9IjEiLz48L3hmPjx4ZiBudW1GbXRJZD0iNDkiIGZvbnRJZD0iOCIgZmlsbElkPSIzIiBib3JkZXJJZD0iMTQiIHhmSWQ9IjIiIGFwcGx5TnVtYmVyRm9ybWF0PSIxIiBhcHBseUZvbnQ9IjEiIGFwcGx5RmlsbD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImxlZnQiIHZlcnRpY2FsPSJjZW50ZXIiIHdyYXBUZXh0PSIxIi8+PC94Zj48eGYgbnVtRm10SWQ9IjE3NyIgZm9udElkPSI4IiBmaWxsSWQ9IjAiIGJvcmRlcklkPSI0IiB4ZklkPSIyIiBhcHBseU51bWJlckZvcm1hdD0iMSIgYXBwbHlGb250PSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0iY2VudGVyIiB2ZXJ0aWNhbD0iY2VudGVyIiBzaHJpbmtUb0ZpdD0iMSIvPjwveGY+PHhmIG51bUZtdElkPSIxNzYiIGZvbnRJZD0iOCIgZmlsbElkPSIwIiBib3JkZXJJZD0iMiIgeGZJZD0iMiIgYXBwbHlOdW1iZXJGb3JtYXQ9IjEiIGFwcGx5Rm9udD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImNlbnRlciIgdmVydGljYWw9ImNlbnRlciIgc2hyaW5rVG9GaXQ9IjEiLz48L3hmPjx4ZiBudW1GbXRJZD0iMTc4IiBmb250SWQ9IjgiIGZpbGxJZD0iMCIgYm9yZGVySWQ9IjQiIHhmSWQ9IjEiIGFwcGx5TnVtYmVyRm9ybWF0PSIxIiBhcHBseUZvbnQ9IjEiIGFwcGx5Qm9yZGVyPSIxIiBhcHBseUFsaWdubWVudD0iMSI+PGFsaWdubWVudCBob3Jpem9udGFsPSJjZW50ZXIiIHZlcnRpY2FsPSJjZW50ZXIiIHNocmlua1RvRml0PSIxIi8+PC94Zj48eGYgbnVtRm10SWQ9IjE4MCIgZm9udElkPSI4IiBmaWxsSWQ9IjAiIGJvcmRlcklkPSI0IiB4ZklkPSIyIiBhcHBseU51bWJlckZvcm1hdD0iMSIgYXBwbHlGb250PSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0iY2VudGVyIiB2ZXJ0aWNhbD0iY2VudGVyIiBzaHJpbmtUb0ZpdD0iMSIvPjwveGY+PHhmIG51bUZtdElkPSIxODAiIGZvbnRJZD0iOCIgZmlsbElkPSIwIiBib3JkZXJJZD0iMTYiIHhmSWQ9IjIiIGFwcGx5TnVtYmVyRm9ybWF0PSIxIiBhcHBseUZvbnQ9IjEiIGFwcGx5Qm9yZGVyPSIxIiBhcHBseUFsaWdubWVudD0iMSI+PGFsaWdubWVudCBob3Jpem9udGFsPSJjZW50ZXIiIHZlcnRpY2FsPSJjZW50ZXIiIHNocmlua1RvRml0PSIxIi8+PC94Zj48eGYgbnVtRm10SWQ9IjE4MCIgZm9udElkPSI4IiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIxNSIgeGZJZD0iMiIgYXBwbHlOdW1iZXJGb3JtYXQ9IjEiIGFwcGx5Rm9udD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImNlbnRlciIgdmVydGljYWw9ImNlbnRlciIgc2hyaW5rVG9GaXQ9IjEiLz48L3hmPjx4ZiBudW1GbXRJZD0iMTc3IiBmb250SWQ9IjgiIGZpbGxJZD0iMCIgYm9yZGVySWQ9IjE3IiB4ZklkPSIyIiBhcHBseU51bWJlckZvcm1hdD0iMSIgYXBwbHlGb250PSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0iY2VudGVyIiB2ZXJ0aWNhbD0iY2VudGVyIi8+PC94Zj48eGYgbnVtRm10SWQ9IjAiIGZvbnRJZD0iOCIgZmlsbElkPSIwIiBib3JkZXJJZD0iMTAiIHhmSWQ9IjIiIGFwcGx5Rm9udD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImNlbnRlciIgdmVydGljYWw9ImNlbnRlciIvPjwveGY+PHhmIG51bUZtdElkPSIxNzgiIGZvbnRJZD0iOCIgZmlsbElkPSIwIiBib3JkZXJJZD0iMTAiIHhmSWQ9IjEiIGFwcGx5TnVtYmVyRm9ybWF0PSIxIiBhcHBseUZvbnQ9IjEiIGFwcGx5Qm9yZGVyPSIxIiBhcHBseUFsaWdubWVudD0iMSI+PGFsaWdubWVudCBob3Jpem9udGFsPSJjZW50ZXIiIHZlcnRpY2FsPSJjZW50ZXIiLz48L3hmPjx4ZiBudW1GbXRJZD0iMCIgZm9udElkPSIzIiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIxOCIgeGZJZD0iMCIgYXBwbHlGb250PSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0ibGVmdCIgdmVydGljYWw9ImNlbnRlciIgc2hyaW5rVG9GaXQ9IjEiLz48L3hmPjx4ZiBudW1GbXRJZD0iMCIgZm9udElkPSIzIiBmaWxsSWQ9IjAiIGJvcmRlcklkPSI2IiB4ZklkPSIwIiBhcHBseUZvbnQ9IjEiIGFwcGx5Qm9yZGVyPSIxIiBhcHBseUFsaWdubWVudD0iMSI+PGFsaWdubWVudCBob3Jpem9udGFsPSJsZWZ0IiB2ZXJ0aWNhbD0iY2VudGVyIiBzaHJpbmtUb0ZpdD0iMSIvPjwveGY+PHhmIG51bUZtdElkPSIwIiBmb250SWQ9IjMiIGZpbGxJZD0iMCIgYm9yZGVySWQ9IjciIHhmSWQ9IjAiIGFwcGx5Rm9udD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImxlZnQiIHZlcnRpY2FsPSJjZW50ZXIiIHNocmlua1RvRml0PSIxIi8+PC94Zj48eGYgbnVtRm10SWQ9IjE3NyIgZm9udElkPSI2IiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIxOSIgeGZJZD0iMCIgYXBwbHlOdW1iZXJGb3JtYXQ9IjEiIGFwcGx5Rm9udD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImxlZnQiIHZlcnRpY2FsPSJjZW50ZXIiLz48L3hmPjx4ZiBudW1GbXRJZD0iMTc3IiBmb250SWQ9IjYiIGZpbGxJZD0iMCIgYm9yZGVySWQ9IjIwIiB4ZklkPSIwIiBhcHBseU51bWJlckZvcm1hdD0iMSIgYXBwbHlGb250PSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0ibGVmdCIgdmVydGljYWw9ImNlbnRlciIvPjwveGY+PHhmIG51bUZtdElkPSIxNzciIGZvbnRJZD0iOCIgZmlsbElkPSIwIiBib3JkZXJJZD0iOCIgeGZJZD0iMiIgYXBwbHlOdW1iZXJGb3JtYXQ9IjEiIGFwcGx5Rm9udD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImNlbnRlciIgdmVydGljYWw9ImNlbnRlciIgd3JhcFRleHQ9IjEiLz48L3hmPjx4ZiBudW1GbXRJZD0iNDkiIGZvbnRJZD0iOCIgZmlsbElkPSIwIiBib3JkZXJJZD0iOSIgeGZJZD0iMiIgYXBwbHlOdW1iZXJGb3JtYXQ9IjEiIGFwcGx5Rm9udD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImNlbnRlciIgdmVydGljYWw9ImNlbnRlciIgd3JhcFRleHQ9IjEiLz48L3hmPjx4ZiBudW1GbXRJZD0iMTc3IiBmb250SWQ9IjgiIGZpbGxJZD0iMiIgYm9yZGVySWQ9IjgiIHhmSWQ9IjIiIGFwcGx5TnVtYmVyRm9ybWF0PSIxIiBhcHBseUZvbnQ9IjEiIGFwcGx5RmlsbD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImNlbnRlciIgdmVydGljYWw9ImNlbnRlciIgd3JhcFRleHQ9IjEiLz48L3hmPjx4ZiBudW1GbXRJZD0iNDkiIGZvbnRJZD0iOCIgZmlsbElkPSIyIiBib3JkZXJJZD0iOSIgeGZJZD0iMiIgYXBwbHlOdW1iZXJGb3JtYXQ9IjEiIGFwcGx5Rm9udD0iMSIgYXBwbHlGaWxsPSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0ibGVmdCIgdmVydGljYWw9ImNlbnRlciIgd3JhcFRleHQ9IjEiLz48L3hmPjx4ZiBudW1GbXRJZD0iMCIgZm9udElkPSIxMCIgZmlsbElkPSIwIiBib3JkZXJJZD0iNSIgeGZJZD0iMCIgYXBwbHlGb250PSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0iY2VudGVyIiB2ZXJ0aWNhbD0iY2VudGVyIiBzaHJpbmtUb0ZpdD0iMSIvPjwveGY+PHhmIG51bUZtdElkPSIwIiBmb250SWQ9IjEwIiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIyMSIgeGZJZD0iMCIgYXBwbHlGb250PSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0iY2VudGVyIiB2ZXJ0aWNhbD0iY2VudGVyIiBzaHJpbmtUb0ZpdD0iMSIvPjwveGY+PHhmIG51bUZtdElkPSIwIiBmb250SWQ9IjEwIiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIyMiIgeGZJZD0iMCIgYXBwbHlGb250PSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0iY2VudGVyIiB2ZXJ0aWNhbD0iY2VudGVyIiBzaHJpbmtUb0ZpdD0iMSIvPjwveGY+PHhmIG51bUZtdElkPSIwIiBmb250SWQ9IjEwIiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIyMyIgeGZJZD0iMCIgYXBwbHlGb250PSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0iY2VudGVyIiB2ZXJ0aWNhbD0iY2VudGVyIiBzaHJpbmtUb0ZpdD0iMSIvPjwveGY+PHhmIG51bUZtdElkPSIxNzgiIGZvbnRJZD0iMiIgZmlsbElkPSIwIiBib3JkZXJJZD0iMyIgeGZJZD0iMSIgYXBwbHlOdW1iZXJGb3JtYXQ9IjEiIGFwcGx5Rm9udD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImNlbnRlciIgdmVydGljYWw9ImNlbnRlciIvPjwveGY+PHhmIG51bUZtdElkPSIxNzgiIGZvbnRJZD0iMiIgZmlsbElkPSIwIiBib3JkZXJJZD0iMTIiIHhmSWQ9IjEiIGFwcGx5TnVtYmVyRm9ybWF0PSIxIiBhcHBseUZvbnQ9IjEiIGFwcGx5Qm9yZGVyPSIxIiBhcHBseUFsaWdubWVudD0iMSI+PGFsaWdubWVudCBob3Jpem9udGFsPSJjZW50ZXIiIHZlcnRpY2FsPSJjZW50ZXIiLz48L3hmPjx4ZiBudW1GbXRJZD0iMCIgZm9udElkPSIyIiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIzIiB4ZklkPSIyIiBhcHBseUZvbnQ9IjEiIGFwcGx5Qm9yZGVyPSIxIiBhcHBseUFsaWdubWVudD0iMSI+PGFsaWdubWVudCBob3Jpem9udGFsPSJjZW50ZXIiIHZlcnRpY2FsPSJjZW50ZXIiLz48L3hmPjx4ZiBudW1GbXRJZD0iMCIgZm9udElkPSIyIiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIxMiIgeGZJZD0iMiIgYXBwbHlGb250PSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0iY2VudGVyIiB2ZXJ0aWNhbD0iY2VudGVyIi8+PC94Zj48eGYgbnVtRm10SWQ9IjE3NyIgZm9udElkPSIyIiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIyNCIgeGZJZD0iMiIgYXBwbHlOdW1iZXJGb3JtYXQ9IjEiIGFwcGx5Rm9udD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImNlbnRlciIgdmVydGljYWw9ImNlbnRlciIvPjwveGY+PHhmIG51bUZtdElkPSIxNzciIGZvbnRJZD0iMiIgZmlsbElkPSIwIiBib3JkZXJJZD0iMTEiIHhmSWQ9IjIiIGFwcGx5TnVtYmVyRm9ybWF0PSIxIiBhcHBseUZvbnQ9IjEiIGFwcGx5Qm9yZGVyPSIxIiBhcHBseUFsaWdubWVudD0iMSI+PGFsaWdubWVudCBob3Jpem9udGFsPSJjZW50ZXIiIHZlcnRpY2FsPSJjZW50ZXIiLz48L3hmPjx4ZiBudW1GbXRJZD0iMCIgZm9udElkPSI4IiBmaWxsSWQ9IjAiIGJvcmRlcklkPSIyNSIgeGZJZD0iMiIgYXBwbHlGb250PSIxIiBhcHBseUJvcmRlcj0iMSIgYXBwbHlBbGlnbm1lbnQ9IjEiPjxhbGlnbm1lbnQgaG9yaXpvbnRhbD0iY2VudGVyIiB2ZXJ0aWNhbD0iY2VudGVyIi8+PC94Zj48eGYgbnVtRm10SWQ9IjAiIGZvbnRJZD0iOCIgZmlsbElkPSIwIiBib3JkZXJJZD0iMjYiIHhmSWQ9IjIiIGFwcGx5Rm9udD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImNlbnRlciIgdmVydGljYWw9ImNlbnRlciIvPjwveGY+PHhmIG51bUZtdElkPSIwIiBmb250SWQ9IjgiIGZpbGxJZD0iMyIgYm9yZGVySWQ9IjI3IiB4ZklkPSIyIiBhcHBseUZvbnQ9IjEiIGFwcGx5RmlsbD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImNlbnRlciIgdmVydGljYWw9ImNlbnRlciIvPjwveGY+PHhmIG51bUZtdElkPSIwIiBmb250SWQ9IjgiIGZpbGxJZD0iMyIgYm9yZGVySWQ9IjI4IiB4ZklkPSIyIiBhcHBseUZvbnQ9IjEiIGFwcGx5RmlsbD0iMSIgYXBwbHlCb3JkZXI9IjEiIGFwcGx5QWxpZ25tZW50PSIxIj48YWxpZ25tZW50IGhvcml6b250YWw9ImNlbnRlciIgdmVydGljYWw9ImNlbnRlciIvPjwveGY+PC9jZWxsWGZzPjxjZWxsU3R5bGVzIGNvdW50PSIzIj48Y2VsbFN0eWxlIG5hbWU9IuS4gOiIrCIgeGZJZD0iMCIgYnVpbHRpbklkPSIwIi8+PGNlbGxTdHlsZSBuYW1lPSLkuIDoiKwgMiIgeGZJZD0iMiIgeHI6dWlkPSJ7M0E2RUE1NTMtODhGOS00OUUxLUI5QzItMDZFMEIwNzkwNkQwfSIvPjxjZWxsU3R5bGUgbmFtZT0i5Y2D5YiG5L2NIiB4ZklkPSIxIiBidWlsdGluSWQ9IjMiLz48L2NlbGxTdHlsZXM+PGR4ZnMgY291bnQ9IjAiLz48dGFibGVTdHlsZXMgY291bnQ9IjAiIGRlZmF1bHRUYWJsZVN0eWxlPSJUYWJsZVN0eWxlTWVkaXVtMiIgZGVmYXVsdFBpdm90U3R5bGU9IlBpdm90U3R5bGVMaWdodDE2Ii8+PGV4dExzdD48ZXh0IHVyaT0ie0VCNzlERUYyLTgwQjgtNDNlNS05NUJELTU0Q0JEREY5MDIwQ30iIHhtbG5zOngxND0iaHR0cDovL3NjaGVtYXMubWljcm9zb2Z0LmNvbS9vZmZpY2Uvc3ByZWFkc2hlZXRtbC8yMDA5LzkvbWFpbiI+PHgxNDpzbGljZXJTdHlsZXMgZGVmYXVsdFNsaWNlclN0eWxlPSJTbGljZXJTdHlsZUxpZ2h0MSIvPjwvZXh0PjxleHQgdXJpPSJ7OTI2MEE1MTAtRjMwMS00NmE4LTg2MzUtRjUxMkQ2NEJFNUY1fSIgeG1sbnM6eDE1PSJodHRwOi8vc2NoZW1hcy5taWNyb3NvZnQuY29tL29mZmljZS9zcHJlYWRzaGVldG1sLzIwMTAvMTEvbWFpbiI+PHgxNTp0aW1lbGluZVN0eWxlcyBkZWZhdWx0VGltZWxpbmVTdHlsZT0iVGltZVNsaWNlclN0eWxlTGlnaHQxIi8+PC9leHQ+PC9leHRMc3Q+PC9zdHlsZVNoZWV0Pg==", "docProps/core.xml": "PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiIHN0YW5kYWxvbmU9InllcyI/Pg0KPGNwOmNvcmVQcm9wZXJ0aWVzIHhtbG5zOmNwPSJodHRwOi8vc2NoZW1hcy5vcGVueG1sZm9ybWF0cy5vcmcvcGFja2FnZS8yMDA2L21ldGFkYXRhL2NvcmUtcHJvcGVydGllcyIgeG1sbnM6ZGM9Imh0dHA6Ly9wdXJsLm9yZy9kYy9lbGVtZW50cy8xLjEvIiB4bWxuczpkY3Rlcm1zPSJodHRwOi8vcHVybC5vcmcvZGMvdGVybXMvIiB4bWxuczpkY21pdHlwZT0iaHR0cDovL3B1cmwub3JnL2RjL2RjbWl0eXBlLyIgeG1sbnM6eHNpPSJodHRwOi8vd3d3LnczLm9yZy8yMDAxL1hNTFNjaGVtYS1pbnN0YW5jZSI+PGNwOmxhc3RNb2RpZmllZEJ5PuWVvuWQiSDlsI88L2NwOmxhc3RNb2RpZmllZEJ5PjxjcDpsYXN0UHJpbnRlZD4yMDI2LTEyLTI5VDA4OjI2OjIzWjwvY3A6bGFzdFByaW50ZWQ+PGRjdGVybXM6bW9kaWZpZWQgeHNpOnR5cGU9ImRjdGVybXM6VzNDRFRGIj4yMDI2LTEyLTI5VDA4OjM0OjQxWjwvZGN0ZXJtczptb2RpZmllZD48L2NwOmNvcmVQcm9wZXJ0aWVzPg==", "docProps/app.xml": "PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiIHN0YW5kYWxvbmU9InllcyI/Pg0KPFByb3BlcnRpZXMgeG1sbnM9Imh0dHA6Ly9zY2hlbWFzLm9wZW54bWxmb3JtYXRzLm9yZy9vZmZpY2VEb2N1bWVudC8yMDA2L2V4dGVuZGVkLXByb3BlcnRpZXMiIHhtbG5zOnZ0PSJodHRwOi8vc2NoZW1hcy5vcGVueG1sZm9ybWF0cy5vcmcvb2ZmaWNlRG9jdW1lbnQvMjAwNi9kb2NQcm9wc1ZUeXBlcyI+PEFwcGxpY2F0aW9uPk1pY3Jvc29mdCBFeGNlbDwvQXBwbGljYXRpb24+PERvY1NlY3VyaXR5PjA8L0RvY1NlY3VyaXR5PjxTY2FsZUNyb3A+ZmFsc2U8L1NjYWxlQ3JvcD48SGVhZGluZ1BhaXJzPjx2dDp2ZWN0b3Igc2l6ZT0iMiIgYmFzZVR5cGU9InZhcmlhbnQiPjx2dDp2YXJpYW50Pjx2dDpscHN0cj7lt6XkvZzooag8L3Z0Omxwc3RyPjwvdnQ6dmFyaWFudD48dnQ6dmFyaWFudD48dnQ6aTQ+MTwvdnQ6aTQ+PC92dDp2YXJpYW50PjwvdnQ6dmVjdG9yPjwvSGVhZGluZ1BhaXJzPjxUaXRsZXNPZlBhcnRzPjx2dDp2ZWN0b3Igc2l6ZT0iMSIgYmFzZVR5cGU9Imxwc3RyIj48dnQ6bHBzdHI+5bel5L2c6KGoMTwvdnQ6bHBzdHI+PC92dDp2ZWN0b3I+PC9UaXRsZXNPZlBhcnRzPjxMaW5rc1VwVG9EYXRlPmZhbHNlPC9MaW5rc1VwVG9EYXRlPjxTaGFyZWREb2M+ZmFsc2U8L1NoYXJlZERvYz48SHlwZXJsaW5rc0NoYW5nZWQ+ZmFsc2U8L0h5cGVybGlua3NDaGFuZ2VkPjxBcHBWZXJzaW9uPjE2LjAzMDA8L0FwcFZlcnNpb24+PC9Qcm9wZXJ0aWVzPg=="};
function exportFund() {
  // 用 Huang 原本的 Excel 格式當範本，只把明細填進去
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
  const cell = (ref, val, style, isNum) =>
    `<c r="${ref}"${style == null ? "" : ` s="${style}"`}${isNum ? "" : ' t="inlineStr"'}>${isNum ? `<v>${val}</v>` : `<is><t xml:space="preserve">${esc(val)}</t></is>`}</c>`;
  const empty = (ref, style) => `<c r="${ref}" s="${style}"/>`;
  const rows = [];
  rows.push(`<row r="1" spans="1:6" ht="31">${cell("A1", `${roc(fundMonth)}\u3000\u3000\u3000\u3000零用金請款單-明新安居`, 25)}${empty("B1",26)}${empty("C1",26)}${empty("D1",26)}${empty("E1",26)}${empty("F1",27)}</row>`);
  rows.push(`<row r="2" spans="1:6" ht="31" customHeight="1">${cell("A2", "請款人：黃浚易", 28)}${empty("B2",6)}${empty("C2",6)}${empty("D2",6)}${empty("E2",6)}${empty("F2",29)}</row>`);
  rows.push(`<row r="3" spans="1:6" ht="16">${cell("A3","日   期",30)}${cell("B3","摘   要",7)}${cell("C3","支出",8)}${cell("D3","營業稅",8)}${cell("E3","合計",8)}${cell("F3","憑證",31)}</row>`);
  const detailRows = Math.max(list.length, 36);
  for (let i = 0; i < detailRows; i++) {
    const r = 4 + i, c = list[i];
    if (!c) {
      rows.push(`<row r="${r}" spans="1:6" ht="30" customHeight="1">${empty("A"+r,32)}${empty("B"+r,12)}${empty("C"+r,10)}${empty("D"+r,11)}${empty("E"+r,11)}${empty("F"+r,33)}</row>`);
      continue;
    }
    const tax = taxOf(c);
    const detail = (c.person ? c.person + "・" : "") + c.detail + (c.proof ? "" : "(沒證明)");
    rows.push(`<row r="${r}" spans="1:6" ht="30" customHeight="1">` +
      cell("A" + r, rocDate(c.date), 4) + cell("B" + r, detail, null) +
      cell("C" + r, c.amount - tax, 2, true) +
      (tax ? cell("D" + r, tax, 2, true) : cell("D" + r, "－", 1)) +
      cell("E" + r, c.amount, 2, true) + cell("F" + r, c.voucher || "", 5) + `</row>`);
  }
  const tr = 4 + detailRows;
  rows.push(`<row r="${tr}" spans="1:6" ht="30" customHeight="1" thickBot="1">${cell("A"+tr,"合計",46)}${empty("B"+tr,47)}<c r="C${tr}" s="14"><f>SUM(C4:C${tr-1})</f><v>${total-taxTotal}</v></c><c r="D${tr}" s="14"><f>SUM(D4:D${tr-1})</f><v>${taxTotal}</v></c><c r="E${tr}" s="14"><f>SUM(E4:E${tr-1})</f><v>${total}</v></c>${empty("F"+tr,15)}</row>`);
  rows.push(`<row r="${tr+1}" spans="1:6" ht="30" customHeight="1" thickBot="1">${cell("A"+(tr+1),"零用金保管",16)}${cell("B"+(tr+1),fund,17,true)}${cell("C"+(tr+1),"本期請款",18)}<c r="D${tr+1}" s="19"><f>SUM(E${tr})</f><v>${total}</v></c>${empty("E"+(tr+1),20)}${empty("F"+(tr+1),21)}</row>`);
  rows.push(`<row r="${tr+2}" spans="1:6" ht="22.5" customHeight="1">${cell("A"+(tr+2),"核准",22)}${cell("B"+(tr+2),"覆核",23)}${cell("C"+(tr+2),"會計",24)}${cell("D"+(tr+2),"工地主管",24)}${cell("E"+(tr+2),"申請人",44)}${empty("F"+(tr+2),45)}</row>`);
  rows.push(`<row r="${tr+3}" spans="1:6">${empty("A"+(tr+3),42)}${empty("B"+(tr+3),40)}${empty("C"+(tr+3),38)}${empty("D"+(tr+3),38)}${empty("E"+(tr+3),34)}${empty("F"+(tr+3),35)}</row>`);
  rows.push(`<row r="${tr+4}" spans="1:6" ht="16" thickBot="1">${empty("A"+(tr+4),43)}${empty("B"+(tr+4),41)}${empty("C"+(tr+4),39)}${empty("D"+(tr+4),39)}${empty("E"+(tr+4),36)}${empty("F"+(tr+4),37)}</row>`);
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:F${tr+4}"/><sheetViews><sheetView tabSelected="1" zoomScale="55" zoomScaleNormal="55" workbookViewId="0"><selection activeCell="A1" sqref="A1"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15.5"/><cols><col min="1" max="1" width="10.92578125" style="3" customWidth="1"/><col min="2" max="2" width="27.5703125" style="3" customWidth="1"/><col min="3" max="4" width="9.640625" style="3" customWidth="1"/><col min="5" max="5" width="10.640625" style="3" customWidth="1"/><col min="6" max="6" width="13.640625" style="3" customWidth="1"/><col min="7" max="16384" width="9.140625" style="3"/></cols><sheetData>${rows.join("")}</sheetData><mergeCells count="10"><mergeCell ref="A2:F2"/><mergeCell ref="A1:F1"/><mergeCell ref="A${tr}:B${tr}"/><mergeCell ref="D${tr+1}:F${tr+1}"/><mergeCell ref="E${tr+2}:F${tr+2}"/><mergeCell ref="A${tr+3}:A${tr+4}"/><mergeCell ref="B${tr+3}:B${tr+4}"/><mergeCell ref="C${tr+3}:C${tr+4}"/><mergeCell ref="D${tr+3}:D${tr+4}"/><mergeCell ref="E${tr+3}:F${tr+4}"/></mergeCells><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="portrait"/></worksheet>`;
  const b64bytes = (b64) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const files = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": sheet,
  };
  for (const [name, b64] of Object.entries(FUND_TEMPLATE_B64)) files[name] = b64bytes(b64);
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
    const nameBytes = enc.encode(name), data = content instanceof Uint8Array ? content : enc.encode(content), crc = crc32(data);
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
    showToast("✓ 明細已儲存");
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
/* 餐費數字滾動：點進餐費管理時總額／人數／負餘額從 0 滾到正確數字 */
function animateMealNumbers() {
  odometer($("totalBalance"));
  animateNumbers([["peopleCount", "", " 人"], ["negativeCount", "", " 人"]]);
}
function animateClaimsNumbers() {
  odometer($("claimsUnpaid")); odometer($("claimsPaid"));
}
/* 數字翻牌：每一位像里程表上下翻 */
function odometer(el) {
  if (!el || el.dataset.num === undefined) return;
  const target = Number(el.dataset.num);
  const sign = target < 0 ? "-" : "";
  const s = fmt(Math.abs(target));
  el.innerHTML = sign + "$" + [...s].map((c) => c === "," ? '<span class="odo-comma">,</span>'
    : `<span class="odo-digit"><span class="odo-strip">${[0,1,2,3,4,5,6,7,8,9].map((d) => `<span>${d}</span>`).join("")}</span></span>`).join("");
  const digits = [...s].filter((c) => c !== ",").map(Number);
  const strips = el.querySelectorAll(".odo-strip");
  requestAnimationFrame(() => requestAnimationFrame(() => {
    strips.forEach((st, i) => {
      st.style.transitionDelay = ((strips.length - 1 - i) * 0.07) + "s";
      st.style.transform = `translateY(${-digits[i] * 1.15}em)`;
    });
  }));
}
function animateNumbers(list) {
  list.forEach(([id, pre, suf]) => {
    const el = $(id); if (!el || el.dataset.num === undefined) return;
    const target = Number(el.dataset.num), t0 = performance.now();
    const step = (t) => {
      const k = Math.min((t - t0) / 700, 1);
      const v = Math.round(target * (1 - Math.pow(1 - k, 3)));
      el.textContent = pre + fmt(v) + suf;
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
function moveNavPill() {
  const pill = $("navPill"); if (!pill) return;
  const active = document.querySelector(".nav-btn.active");
  if (!active) { pill.style.opacity = "0"; return; }
  pill.style.opacity = "1";
  pill.style.left = active.offsetLeft + "px";
  pill.style.width = active.offsetWidth + "px";
}
window.addEventListener("resize", moveNavPill);
function showView() {
  document.querySelectorAll(".nav-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.section === currentSection));
  requestAnimationFrame(moveNavPill);
  $("mealTabs").classList.toggle("hidden", currentSection !== "meal");
  document.querySelectorAll("[data-meal-tab]").forEach((b) =>
    b.classList.toggle("active", b.dataset.mealTab === currentMealTab));
  const viewId = currentSection === "meal" ? "view-" + currentMealTab : "view-" + currentSection;
  document.querySelectorAll(".view").forEach((v) =>
    v.classList.toggle("active", v.id === viewId));
  if (showView._last !== viewId) {
    showView._last = viewId;
    const el = $(viewId);
    if (el) {
      el.classList.remove("page-enter"); void el.offsetWidth;
      el.classList.add("page-enter");
      setTimeout(() => el.classList.remove("page-enter"), 700);
    }
  }
}
let navDragged = false;
(function initNavDrag() {
  const nav = document.querySelector(".bottom-nav");
  const pill = $("navPill");
  if (!nav || !pill) return;
  let startX = 0, dragging = false;
  nav.addEventListener("pointerdown", (e) => { startX = e.clientX; dragging = false; });
  nav.addEventListener("pointermove", (e) => {
    if (!e.buttons) return;
    if (!dragging && Math.abs(e.clientX - startX) < 12) return;
    dragging = true; navDragged = true;
    nav.classList.add("nav-dragging");
    const r = nav.getBoundingClientRect();
    const btns = [...nav.querySelectorAll(".nav-btn")];
    const w = btns[0].offsetWidth;
    let x = e.clientX - r.left - w / 2;
    x = Math.max(10, Math.min(r.width - w - 10, x));
    pill.style.opacity = "1"; pill.style.left = x + "px"; pill.style.width = w + "px";
  });
  nav.addEventListener("pointerup", (e) => {
    if (!dragging) return;
    dragging = false; nav.classList.remove("nav-dragging");
    const r = nav.getBoundingClientRect();
    const btns = [...nav.querySelectorAll(".nav-btn")];
    const i = Math.max(0, Math.min(btns.length - 1, Math.floor((e.clientX - r.left) / r.width * btns.length)));
    btns[i].click();
    setTimeout(() => { navDragged = false; }, 50);
  });
})();
document.querySelectorAll(".nav-btn").forEach((btn) =>
  btn.addEventListener("click", () => {
    if (navDragged && btn.dataset.section !== currentSection) { /* 拖曳放開觸發的 click 照常切換 */ }
    currentSection = btn.dataset.section; showView(); renderFund();
    if (currentSection === "meal") animateMealNumbers();
    if (currentSection === "claims") animateClaimsNumbers();
  }));
document.querySelectorAll("[data-meal-tab]").forEach((btn) =>
  btn.addEventListener("click", () => { currentMealTab = btn.dataset.mealTab; showView(); }));
$("calPeopleAdd").addEventListener("click", openPeoplePicker);
$("peopleClose").addEventListener("click", () => $("peopleSheet").classList.add("hidden"));
$("peopleDone").addEventListener("click", () => $("peopleSheet").classList.add("hidden"));
$("notifyBtn").addEventListener("click", () => { renderNotify(); refreshPushBtn(); $("notifySheet").classList.remove("hidden"); });
$("notifyClose").addEventListener("click", () => { $("notifySheet").classList.add("hidden"); markNotifyRead(); });
$("overviewBtn").addEventListener("click", () => { currentSection = "overview"; showView(); });
document.querySelectorAll("[data-overview-go]").forEach((btn) =>
  btn.addEventListener("click", () => { currentSection = btn.dataset.overviewGo; showView(); renderFund(); renderAssets(); if (currentSection === "meal") animateMealNumbers(); if (currentSection === "claims") animateClaimsNumbers(); }));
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
        if (perm === "granted") { await subscribePush(); showToast("✓ 手機通知已開啟"); }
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
    showToast(`✓ 已加入 ${r.added} 筆到零用金表單`);
  } catch (e) { alert(e.message); }
  fundImporting = false;
});

$("fundBatchBtn").addEventListener("click", () => {
  fundBatchMode = !fundBatchMode;
  if (!fundBatchMode) fundSelected.clear();
  renderFund();
});

/* ---------- 下拉刷新 ---------- */
(function () {
  let startY = null, pulling = false, refreshing = false;
  const bar = () => $("ptrBar"), txt = () => $("ptrText");
  const sheetOpen = () => !!document.querySelector(".sheet-backdrop:not(.hidden)");
  document.addEventListener("touchstart", (e) => {
    if (refreshing || window.scrollY > 0 || sheetOpen() || !token()) { startY = null; return; }
    startY = e.touches[0].clientY; pulling = false;
  }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (startY === null || refreshing) return;
    const dy = e.touches[0].clientY - startY;
    if (dy <= 0) { if (pulling) { bar().style.height = "0"; pulling = false; } return; }
    pulling = true;
    const h = Math.min(dy * 0.45, 72);
    bar().style.height = h + "px";
    txt().textContent = h >= 52 ? "放開刷新" : "下拉刷新";
  }, { passive: true });
  document.addEventListener("touchend", async () => {
    if (startY === null || refreshing) return;
    const h = parseInt(bar().style.height) || 0;
    startY = null; pulling = false;
    if (h < 52) { bar().style.height = "0"; return; }
    refreshing = true;
    bar().style.height = "44px";
    txt().innerHTML = '<span class="spin">↻</span> 刷新中…';
    try { await loadState(); txt().textContent = "✓ 已更新"; }
    catch (e) { txt().textContent = "刷新失敗，請稍後再試"; }
    setTimeout(() => { bar().style.height = "0"; refreshing = false; }, 600);
  }, { passive: true });
})();
