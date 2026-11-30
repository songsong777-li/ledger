/* ==========================================================
 * app.js — 主逻辑
 * ========================================================== */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------------- 状态 ---------------- */
const S = {
  cats: [],
  accounts: [],
  month: { y: new Date().getFullYear(), m: new Date().getMonth() + 1 },
  statsRange: 'month',
  statsMonth: { y: new Date().getFullYear(), m: new Date().getMonth() + 1 },
  editing: null,
  draft: null,
  parsed: [],
  parseSelected: new Set(),
  subOk: null,
  catMgrType: 'expense',
  monthTx: [],
};

/* ---------------- 工具 ---------------- */

function fmtMoney(cents, sign) {
  const v = Math.abs(cents || 0) / 100;
  const s = v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (sign ? sign : '') + s;
}
function fmtShort(cents) {
  const v = Math.abs(cents || 0) / 100;
  if (v >= 10000) return (v / 10000).toFixed(1) + '万';
  return v.toFixed(0);
}
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function dayLabel(ts) {
  const d = new Date(ts);
  const today = dayKey(Date.now());
  const y = new Date(Date.now() - 86400000);
  const k = dayKey(ts);
  if (k === today) return '今天';
  if (k === dayKey(y.getTime())) return '昨天';
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
function timeStr(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function toLocalInput(ts) {
  const d = new Date(ts);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
function esc(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function catById(id) { return S.cats.find(c => c.id === id); }
function accById(id) { return S.accounts.find(a => a.id === id); }

/* ---------------- Toast / Dialog ---------------- */

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2000);
}

function confirmBox(title, text, okText, danger) {
  return new Promise(resolve => {
    $('#dlgBody').innerHTML = `<b>${esc(title)}</b>${esc(text || '')}`;
    const acts = $('#dlgActs');
    acts.innerHTML = `
      <button data-r="0">取消</button>
      <button data-r="1" class="${danger ? 'danger' : ''}">${esc(okText || '确定')}</button>`;
    acts.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      $('#dialog').classList.remove('show');
      $('#mask').classList.remove('show');
      resolve(b.dataset.r === '1');
    };
    $('#dialog').classList.add('show');
    $('#mask').classList.add('show');
  });
}

/* ---------------- Sheet 管理 ---------------- */

function openSheet(id) {
  $('#mask').classList.add('show');
  $('#' + id).classList.add('show');
}
function closeSheet(id) {
  $('#' + id).classList.remove('show');
  if (!$$('.sheet.show').length && !$('#dialog').classList.contains('show')) {
    $('#mask').classList.remove('show');
  }
}
function closeAllSheets() {
  $$('.sheet').forEach(s => s.classList.remove('show'));
  $('#dialog').classList.remove('show');
  $('#mask').classList.remove('show');
}

function openSub(title, html, onOk, okText) {
  $('#subTitle').textContent = title;
  $('#subBody').innerHTML = html;
  $('#subOk').textContent = okText || '确定';
  $('#subOk').style.display = onOk ? '' : 'none';
  S.subOk = onOk;
  openSheet('sheetSub');
}

/* ---------------- 数据加载 ---------------- */

async function loadBasics() {
  S.cats = (await dbGetAll('cats')).sort((a, b) => a.order - b.order);
  S.accounts = (await dbGetAll('accounts')).sort((a, b) => a.order - b.order);
}

/* ---------------- 首页渲染 ---------------- */

async function renderHome() {
  const { y, m } = S.month;
  const txs = await getMonthTx(y, m);
  S.monthTx = txs;

  let expense = 0, income = 0;
  txs.forEach(t => {
    if (t.type === 'expense') expense += t.amount;
    else if (t.type === 'income') income += t.amount;
  });

  const now = new Date();
  const isCurMonth = (y === now.getFullYear() && m === now.getMonth() + 1);
  const budgetTotal = await metaGet('budgetTotal', 0);
  const remain = budgetTotal - expense;

  $('#homeTitle').textContent = isCurMonth ? '明细' : `${y}年${m}月`;
  $('#sumLabel').textContent = isCurMonth ? '本月支出' : '当月支出';
  $('#sumMain').innerHTML = `<small>¥</small>${fmtMoney(expense)}`;
  $('#sumIncome').textContent = '¥' + fmtMoney(income);
  $('#sumBalance').textContent = (income - expense >= 0 ? '¥' : '-¥') + fmtMoney(income - expense);
  $('#sumBudget').textContent = budgetTotal ? (remain >= 0 ? '¥' + fmtMoney(remain) : '-¥' + fmtMoney(-remain)) : '未设置';

  renderDaily(txs, expense, budgetTotal, isCurMonth);
  renderTxList(txs, isCurMonth);
}

function renderDaily(txs, expense, budgetTotal, isCurMonth) {
  const el = $('#dailyCard');
  const todayK = dayKey(Date.now());
  const todayTx = txs.filter(t => dayKey(t.ts) === todayK);
  const todayExp = todayTx.filter(t => t.type === 'expense').reduce((a, b) => a + b.amount, 0);

  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = Math.max(0, daysInMonth - now.getDate() + 1);

  let text = '';
  if (!isCurMonth) {
    const cnt = txs.length;
    text = `这月共 ${cnt} 笔记录，支出 ¥${fmtMoney(expense)}。`;
  } else if (txs.length === 0) {
    text = '本月还没有记录。点下方 ＋ 记第一笔，或粘贴支付短信自动入账。';
  } else {
    const parts = [];
    parts.push(todayTx.length
      ? `今天记了 ${todayTx.length} 笔，支出 ¥${fmtMoney(todayExp)}。`
      : '今天还没有记账。');
    if (budgetTotal) {
      const usedPct = Math.round(expense / budgetTotal * 100);
      if (daysLeft <= 1) {
        parts.push(`本月预算已用 ${usedPct}%，今天是本月最后一天。`);
      } else {
        const perDay = Math.max(0, budgetTotal - expense) / daysLeft;
        parts.push(`本月预算已用 ${usedPct}%，剩 ${daysLeft} 天，日均可用 ¥${fmtMoney(perDay)}。`);
      }
    } else {
      parts.push(`本月共 ${txs.length} 笔，支出 ¥${fmtMoney(expense)}。`);
    }
    text = parts.join('');
  }

  el.innerHTML = `
    <div class="card" style="margin-top:12px">
      <div class="daily">
        <div class="d-ico">☀️</div>
        <div class="d-body">
          <div class="d-title">今日速览</div>
          <div class="d-text">${esc(text)}</div>
        </div>
      </div>
      <div class="daily-act" id="dailyPaste">
        <span>📋</span>
        <span>粘贴支付短信 / 截图文字，自动识别入账</span>
        <span style="margin-left:auto;color:var(--text3);font-weight:400">›</span>
      </div>
    </div>`;

  const dp = $('#dailyPaste');
  if (dp) dp.onclick = () => openParse();
}

function renderTxList(txs, isCurMonth) {
  const el = $('#homeList');
  if (!txs.length) {
    el.innerHTML = `<div class="empty">
      <div class="e-ico">📝</div>
      <div class="e-t">${isCurMonth ? '本月还没有账目' : '这个月没有记录'}</div>
      <div class="e-s">点下方 ＋ 记一笔<br>或用「粘贴识别」把支付短信自动转成账目</div>
    </div>`;
    return;
  }

  // 按日分组
  const groups = new Map();
  txs.forEach(t => {
    const k = dayKey(t.ts);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  });
  const keys = [...groups.keys()].sort().reverse();

  let html = '';
  for (const k of keys) {
    const arr = groups.get(k).sort((a, b) => b.ts - a.ts);
    const exp = arr.filter(t => t.type === 'expense').reduce((a, b) => a + b.amount, 0);
    const inc = arr.filter(t => t.type === 'income').reduce((a, b) => a + b.amount, 0);
    const d = new Date(arr[0].ts);
    let sum = [];
    if (exp) sum.push(`支出 ${fmtMoney(exp)}`);
    if (inc) sum.push(`收入 ${fmtMoney(inc)}`);

    html += `<div class="day-group">
      <div class="day-head">
        <span class="dh-date">${dayLabel(arr[0].ts)} ${WEEK[d.getDay()]}</span>
        <span class="dh-sum">${sum.join(' · ')}</span>
      </div>
      <div class="day-body">${arr.map(t => txRow(t)).join('')}</div>
    </div>`;
  }
  el.innerHTML = html;

  $$('.tx-item', el).forEach(node => {
    node.onclick = () => openEditor(node.dataset.id);
  });
}

function txRow(t) {
  const c = catById(t.catId);
  const a = accById(t.accId);
  const isInc = t.type === 'income';
  const isTr = t.type === 'transfer';
  const icon = c ? c.icon : (isTr ? '🔄' : '📦');
  const name = t.merchant || (c ? c.name : '未分类');
  const subParts = [];
  if (c) subParts.push(c.name);
  if (a) subParts.push(a.name);
  if (t.note) subParts.push(t.note);
  subParts.push(timeStr(t.ts));
  if (t.source === 'shortcut' || t.source === 'paste') subParts.push('自动');

  return `<div class="tx-item" data-id="${t.id}">
    <div class="tx-ico">${icon}</div>
    <div class="tx-mid">
      <div class="tx-name">${esc(name)}</div>
      <div class="tx-sub">${esc(subParts.join(' · '))}</div>
    </div>
    <div class="tx-amt ${isInc ? 'income' : 'expense'}">
      ${isTr ? '' : (isInc ? '+' : '-')}${fmtMoney(t.amount)}
    </div>
  </div>`;
}

/* ---------------- 记一笔 ---------------- */

function newDraft(type) {
  const lastAcc = localStorage.getItem('lastAcc') || 'acc_wechat';
  return {
    id: null,
    type: type || 'expense',
    amountStr: '0',
    catId: '',
    accId: lastAcc,
    merchant: '',
    note: '',
    ts: Date.now(),
  };
}

async function openEditor(idOrNull) {
  if (idOrNull) {
    const t = await dbGet('tx', idOrNull);
    if (!t) return;
    S.draft = {
      id: t.id,
      type: t.type,
      amountStr: fromCents(t.amount),
      catId: t.catId,
      accId: t.accId,
      merchant: t.merchant,
      note: t.note,
      ts: t.ts,
      source: t.source,
      toAccId: t.toAccId,
    };
    $('#edTitle').textContent = '编辑';
    $('#edDelete').style.display = '';
  } else {
    S.draft = newDraft();
    $('#edTitle').textContent = '记一笔';
    $('#edDelete').style.display = 'none';
  }
  syncEditorUI();
  openSheet('sheetEditor');
}

function syncEditorUI() {
  const d = S.draft;
  $$('#edType button').forEach(b => {
    b.classList.toggle('on', b.dataset.type === d.type);
    b.classList.toggle('income-on', b.dataset.type === 'income');
  });
  $('#edAmountText').textContent = d.amountStr.includes('.') || d.amountStr.length > 0
    ? formatAmtStr(d.amountStr) : '0.00';
  $('#edAmount').classList.toggle('zero', d.amountStr === '0' || d.amountStr === '');
  $('#edMerchant').value = d.merchant || '';
  $('#edNote').value = d.note || '';
  $('#edTime').value = toLocalInput(d.ts);

  // 账户下拉
  const sel = $('#edAccount');
  sel.innerHTML = S.accounts.filter(a => !a.archived)
    .map(a => `<option value="${a.id}">${a.icon} ${esc(a.name)}</option>`).join('');
  sel.value = d.accId;
  if (!sel.value && S.accounts.length) { sel.value = S.accounts[0].id; S.draft.accId = S.accounts[0].id; }

  renderEditorCats();
}

function formatAmtStr(s) {
  if (!s) return '0.00';
  const n = parseFloat(s);
  if (isNaN(n)) return '0.00';
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function renderEditorCats() {
  const d = S.draft;
  const list = S.cats.filter(c => !c.archived && c.type === (d.type === 'transfer' ? 'expense' : d.type));
  // 按使用频率排序
  const freq = {};
  S.monthTx.forEach(t => { if (t.catId) freq[t.catId] = (freq[t.catId] || 0) + 1; });
  const sorted = [...list].sort((a, b) => (freq[b.id] || 0) - (freq[a.id] || 0));

  $('#edCats').innerHTML = sorted.map(c => `
    <button class="cat-cell ${c.id === d.catId ? 'on' : ''}" data-cat="${c.id}">
      <span class="c-ico">${c.icon}</span>
      <span class="c-name">${esc(c.name)}</span>
    </button>`).join('');

  $$('#edCats .cat-cell').forEach(b => {
    b.onclick = () => {
      S.draft.catId = b.dataset.cat;
      $$('#edCats .cat-cell').forEach(x => x.classList.toggle('on', x === b));
    };
  });
}

function renderKeypad() {
  const keys = ['1', '2', '3', '⌫', '4', '5', '6', 'OK', '7', '8', '9', '.', '0', '←'];
  const el = $('#edKeypad');
  el.innerHTML = keys.map(k => {
    if (k === 'OK') return `<button class="k-ok" data-k="ok">完成</button>`;
    if (k === '⌫') return `<button class="k-fn" data-k="del">⌫</button>`;
    if (k === '←') return `<button class="k-fn" data-k="clr" style="grid-column:span 2">清空</button>`;
    return `<button data-k="${k}">${k}</button>`;
  }).join('');

  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const k = b.dataset.k;
    const d = S.draft;
    let s = d.amountStr === '0' ? '' : d.amountStr;

    if (k === 'ok') { saveEditor(); return; }
    if (k === 'del') { s = s.slice(0, -1); }
    else if (k === 'clr') { s = ''; }
    else if (k === '.') { if (s.includes('.')) return; if (!s) s = '0'; s += '.'; }
    else {
      // 数字
      if (s.includes('.') && s.split('.')[1].length >= 2) return;
      if (s.replace('.', '').length >= 9) return;
      if (s === '0') s = k; else s += k;
    }
    d.amountStr = s || '0';
    $('#edAmountText').textContent = d.amountStr === '0' ? '0.00' : formatAmtStr(d.amountStr);
    $('#edAmount').classList.toggle('zero', d.amountStr === '0' || d.amountStr === '');
  };
}

async function saveEditor() {
  const d = S.draft;
  const amount = toCents(d.amountStr || '0');
  if (!amount) { toast('请先输入金额'); return; }
  if (!d.catId) { toast('请选择一个分类'); return; }

  d.merchant = $('#edMerchant').value.trim();
  d.note = $('#edNote').value.trim();
  d.accId = $('#edAccount').value;
  const tv = $('#edTime').value;
  if (tv) d.ts = new Date(tv).getTime();

  const payload = {
    id: d.id || undefined,
    type: d.type,
    amount,
    catId: d.catId,
    accId: d.accId,
    merchant: d.merchant,
    note: d.note,
    ts: d.ts,
    source: d.source || 'manual',
  };

  if (d.id) await updateTx({ ...(await dbGet('tx', d.id)), ...payload });
  else await addTx(payload);

  localStorage.setItem('lastAcc', d.accId);
  closeSheet('sheetEditor');
  toast(d.id ? '已更新' : '已记账');
  await refreshAll();
}

async function deleteCurrentTx() {
  const d = S.draft;
  if (!d?.id) return;
  const ok = await confirmBox('删除这笔记录？', '删除后无法恢复', '删除', true);
  if (!ok) return;
  await deleteTx(d.id);
  closeSheet('sheetEditor');
  toast('已删除');
  await refreshAll();
}

/* ---------------- 统计 ---------------- */

function rangeOf(kind, base) {
  const now = base || new Date();
  const y = now.getFullYear(), m = now.getMonth() + 1;
  const t = (yy, mm, dd) => new Date(yy, mm - 1, dd, 0, 0, 0, 0).getTime();
  if (kind === 'month') return { start: t(y, m, 1), end: t(y, m + 1, 1), label: `${m}月` };
  if (kind === 'lastMonth') {
    const d = new Date(y, m - 2, 1);
    return { start: t(d.getFullYear(), d.getMonth() + 1, 1), end: t(y, m, 1), label: `${d.getMonth() + 1}月` };
  }
  if (kind === 'year') return { start: t(y, 1, 1), end: t(y + 1, 1, 1), label: `${y}年` };
  if (kind === '3m') return { start: t(y, m - 2, 1), end: t(y, m + 1, 1), label: '近三月' };
  return { start: t(y, m, 1), end: t(y, m + 1, 1), label: '' };
}

async function renderStats() {
  const r = rangeOf(S.statsRange);
  const txs = await getRangeTx(r.start, r.end);
  const expTx = txs.filter(t => t.type === 'expense');
  const incTx = txs.filter(t => t.type === 'income');
  const exp = expTx.reduce((a, b) => a + b.amount, 0);
  const inc = incTx.reduce((a, b) => a + b.amount, 0);

  // 分类汇总
  const byCat = new Map();
  expTx.forEach(t => {
    const k = t.catId || 'none';
    byCat.set(k, (byCat.get(k) || 0) + t.amount);
  });
  const catRank = [...byCat.entries()].sort((a, b) => b[1] - a[1]);

  const days = Math.max(1, Math.round((r.end - r.start) / 86400000));
  const avg = exp / days;
  let maxDay = { ts: 0, amount: 0 };
  const byDay = new Map();
  expTx.forEach(t => {
    const k = dayKey(t.ts);
    byDay.set(k, (byDay.get(k) || 0) + t.amount);
  });
  byDay.forEach((v, k) => { if (v > maxDay.amount) maxDay = { ts: new Date(k).getTime(), amount: v }; });

  // 近 6 个月趋势
  const trend = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const s = d.getTime(), e = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
    const list = await getRangeTx(s, e);
    trend.push({
      label: (d.getMonth() + 1) + '月',
      amount: list.filter(t => t.type === 'expense').reduce((a, b) => a + b.amount, 0),
      cur: i === 0,
    });
  }
  const trendMax = Math.max(...trend.map(t => t.amount), 1);

  const CAT_COLORS = ['#FF9F0A', '#FF6B6B', '#4D9FFF', '#52C41A', '#9254DE', '#13C2C2', '#F759AB', '#FAAD14', '#597EF7', '#8C8C8C'];

  // 环形图
  let donut = '';
  if (catRank.length) {
    const total = exp || 1;
    const R = 56, C = 2 * Math.PI * R;
    let off = 0;
    const segs = catRank.slice(0, 8).map(([cid, amt], i) => {
      const pct = amt / total;
      const len = pct * C;
      const dash = `${len} ${C - len}`;
      const el = `<circle cx="66" cy="66" r="${R}" fill="none" stroke="${CAT_COLORS[i % CAT_COLORS.length]}"
        stroke-width="15" stroke-dasharray="${dash}" stroke-dashoffset="${-off}"
        stroke-linecap="butt" style="transition:stroke-dasharray .6s"/>`;
      off += len;
      return el;
    }).join('');
    donut = `<div class="donut-wrap">
      <div class="donut">
        <svg width="132" height="132" viewBox="0 0 132 132">
          <circle cx="66" cy="66" r="${R}" fill="none" stroke="var(--line2)" stroke-width="15"/>
          ${segs}
        </svg>
        <div class="d-center">
          <span class="dc-l">总支出</span>
          <span class="dc-v">¥${fmtShort(exp)}</span>
        </div>
      </div>
      <div class="legend">
        ${catRank.slice(0, 6).map(([cid, amt], i) => {
          const c = catById(cid);
          return `<div class="lg-row">
            <span class="lg-dot" style="background:${CAT_COLORS[i % CAT_COLORS.length]}"></span>
            <span class="lg-name">${c ? esc(c.name) : '未分类'}</span>
            <span class="lg-val">${Math.round(amt / (exp || 1) * 100)}%</span>
          </div>`;
        }).join('')}
      </div>
    </div>`;
  } else {
    donut = `<div class="empty" style="padding:30px 0"><div class="e-ico">🫧</div><div class="e-s">这段时间没有支出记录</div></div>`;
  }

  $('#statsBody').innerHTML = `
    <div class="card" style="padding:16px">
      <div style="display:flex;text-align:center">
        <div style="flex:1">
          <div style="font-size:12px;color:var(--text3)">支出</div>
          <div class="num" style="font-size:20px;font-weight:650;margin-top:3px">${fmtMoney(exp)}</div>
        </div>
        <div style="width:1px;background:var(--line2)"></div>
        <div style="flex:1">
          <div style="font-size:12px;color:var(--text3)">收入</div>
          <div class="num" style="font-size:20px;font-weight:650;margin-top:3px;color:var(--income)">${fmtMoney(inc)}</div>
        </div>
        <div style="width:1px;background:var(--line2)"></div>
        <div style="flex:1">
          <div style="font-size:12px;color:var(--text3)">结余</div>
          <div class="num" style="font-size:20px;font-weight:650;margin-top:3px">${fmtMoney(inc - exp)}</div>
        </div>
      </div>
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line2);font-size:12px;color:var(--text2);display:flex;justify-content:space-between">
        <span>日均支出 <b class="num">¥${fmtMoney(avg)}</b></span>
        <span>${expTx.length} 笔</span>
      </div>
    </div>

    <div class="card chart-card" style="margin-top:12px">
      <div class="c-head">
        <span class="ch-t">近 6 个月支出</span>
        <span class="ch-v">${maxDay.amount ? '最高单日 ¥' + fmtShort(maxDay.amount) : ''}</span>
      </div>
      <div class="bars">
        ${trend.map(t => `
          <div class="bar-col ${t.cur ? 'cur' : ''}">
            <div class="b-bar ${t.amount === 0 ? 'empty' : ''}" style="height:${t.amount === 0 ? 3 : Math.max(4, t.amount / trendMax * 100)}%"></div>
            <span class="b-lbl">${t.label}</span>
          </div>`).join('')}
      </div>
    </div>

    <div class="card chart-card" style="margin-top:12px">
      <div class="c-head"><span class="ch-t">支出构成</span><span class="ch-v">${r.label}</span></div>
      ${donut}
    </div>

    ${catRank.length ? `<div class="sec-title">分类排行<span class="more">${catRank.length} 类</span></div>
    <div class="card" style="padding:4px 16px 12px">
      ${catRank.map(([cid, amt], i) => {
        const c = catById(cid);
        const pct = amt / (exp || 1) * 100;
        return `<div class="rank-item">
          <div class="rank-ico">${c ? c.icon : '📦'}</div>
          <div class="rank-mid">
            <div class="rank-top">
              <span>${c ? esc(c.name) : '未分类'}</span>
              <span class="num">¥${fmtMoney(amt)} <span class="r-pct">${pct.toFixed(0)}%</span></span>
            </div>
            <div class="rank-bar"><i style="width:${Math.max(2, pct)}%;background:${CAT_COLORS[i % CAT_COLORS.length]}"></i></div>
          </div>
        </div>`;
      }).join('')}
    </div>` : ''}

    <div style="height:20px"></div>`;
}

/* ---------------- 预算 ---------------- */

async function renderBudget() {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth() + 1;
  const txs = await getMonthTx(y, m);
  const expTx = txs.filter(t => t.type === 'expense');
  const exp = expTx.reduce((a, b) => a + b.amount, 0);

  const total = await metaGet('budgetTotal', 0);
  const daysInMonth = new Date(y, m, 0).getDate();
  const daysLeft = Math.max(0, daysInMonth - now.getDate() + 1);
  const remain = total - exp;
  const pct = total ? Math.min(100, exp / total * 100) : 0;

  // 分类预算
  const budgets = (await getAllBudgets()).filter(b => b.catId !== 'all');
  const catExp = new Map();
  expTx.forEach(t => catExp.set(t.catId, (catExp.get(t.catId) || 0) + t.amount));

  let html = `
    <div class="card" style="padding:18px 18px 16px">
      <div style="text-align:center">
        <div class="bh-l">本月预算</div>
        <div class="bh-v num" style="font-size:30px;font-weight:700;letter-spacing:-1px;margin:4px 0">¥${fmtMoney(total)}</div>
        <div class="bh-s" style="font-size:13px;color:var(--text2)">
          已用 <b class="num">¥${fmtMoney(exp)}</b> · 剩余 <b class="num" style="color:${remain < 0 ? 'var(--expense)' : 'var(--text)'}">¥${fmtMoney(Math.abs(remain))}</b>
        </div>
      </div>
      <div class="progress ${pct >= 100 ? 'danger' : (pct >= 80 ? 'warn' : '')}"><i style="width:${pct}%"></i></div>
      <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text2);padding:0 4px">
        <span>${pct.toFixed(0)}% 已使用</span>
        <span>${daysLeft <= 1 ? '本月最后一天' : daysLeft + ' 天 · 日均 ¥' + fmtMoney(daysLeft ? Math.max(0, remain) / daysLeft : 0)}</span>
      </div>
    </div>`;

  // 消费节奏：本月每日支出柱
  const byDay = new Array(daysInMonth).fill(0);
  expTx.forEach(t => {
    const d = new Date(t.ts).getDate();
    byDay[d - 1] += t.amount;
  });
  const dayMax = Math.max(...byDay, 1);
  const todayD = now.getDate();
  const busiest = byDay.indexOf(Math.max(...byDay));

  html += `<div class="card chart-card" style="margin-top:12px">
    <div class="c-head">
      <span class="ch-t">消费节奏</span>
      <span class="ch-v">${Math.max(...byDay) > 0 ? '最高 ' + (busiest + 1) + '日 ¥' + fmtShort(Math.max(...byDay)) : '本月暂无支出'}</span>
    </div>
    <div class="pace-bars">
      ${byDay.map((v, i) => `<div class="pace-col ${i + 1 === todayD ? 'today' : ''} ${v === 0 ? 'zero' : ''}">
        <i style="height:${v === 0 ? 2 : Math.max(4, v / dayMax * 100)}%"></i>
      </div>`).join('')}
    </div>
    <div class="pace-axis"><span>1日</span><span>15日</span><span>${daysInMonth}日</span></div>
  </div>`;

  if (!total) {
    html += `<div class="card" style="margin-top:12px;padding:24px;text-align:center">
      <div style="font-size:32px;margin-bottom:8px">🎯</div>
      <div style="font-size:14px;color:var(--text2);line-height:1.6">还没有设置预算<br>设置后可以看到每日可用额度与超支提醒</div>
      <div style="margin-top:14px"><button class="big-btn" id="btnSetBudgetQuick">设置本月预算</button></div>
    </div>`;
  }

  // 分类预算
  const rows = budgets.map(b => {
    const c = catById(b.catId);
    if (!c) return '';
    const used = catExp.get(b.catId) || 0;
    const p = Math.min(100, used / b.amount * 100);
    return `<div class="bud-item">
      <div class="tx-ico">${c.icon}</div>
      <div class="bud-mid">
        <div class="bud-top">
          <span class="bt-n">${esc(c.name)}</span>
          <span class="bt-v">${fmtMoney(used)} / ${fmtMoney(b.amount)}</span>
        </div>
        <div class="progress ${p >= 100 ? 'danger' : (p >= 80 ? 'warn' : '')}" style="margin:0;height:6px">
          <i style="width:${p}%"></i>
        </div>
      </div>
    </div>`;
  }).filter(Boolean).join('');

  html += `<div class="sec-title">分类预算<span class="more" id="btnCatBudget">管理</span></div>`;
  html += rows
    ? `<div class="card">${rows}</div>`
    : `<div class="card" style="padding:22px 20px;text-align:center;font-size:13px;color:var(--text3);line-height:1.7">
        还没有分类预算<br><span style="color:var(--primary);font-weight:550" id="btnCatBudget2">去添加</span>，单独控制餐饮、购物
      </div>`;

  // 本月超支分类提醒
  const overs = budgets.filter(b => (catExp.get(b.catId) || 0) > b.amount);
  if (overs.length) {
    html += `<div class="card" style="margin-top:12px;padding:14px 16px;background:var(--expense-soft)">
      <div style="font-size:13px;color:var(--expense);font-weight:600;margin-bottom:4px">⚠️ ${overs.length} 个分类已超支</div>
      <div style="font-size:12px;color:var(--text2);line-height:1.6">
        ${overs.map(b => {
          const c = catById(b.catId);
          const over = (catExp.get(b.catId) || 0) - b.amount;
          return `${c ? c.name : ''} 超 ¥${fmtMoney(over)}`;
        }).join('、')}
      </div>
    </div>`;
  }

  html += `<div style="height:20px"></div>`;
  $('#budgetBody').innerHTML = html;

  const bind = (id, fn) => { const e = $('#' + id); if (e) e.onclick = fn; };
  bind('btnSetBudgetQuick', editBudget);
  bind('btnCatBudget', editBudget);
  bind('btnCatBudget2', editBudget);
}

async function editBudget() {
  const total = await metaGet('budgetTotal', 0) / 100;
  const budgets = (await getAllBudgets()).filter(b => b.catId !== 'all');
  const bmap = new Map(budgets.map(b => [b.catId, b.amount / 100]));
  const expCats = S.cats.filter(c => c.type === 'expense' && !c.archived);

  openSub('设置预算', `
    <div class="pad">
      <div class="card" style="padding:14px 16px;display:flex;align-items:center;gap:12px">
        <span style="font-size:14px;color:var(--text2);width:64px">月度总预算</span>
        <input id="bdTotal" type="number" inputmode="decimal" value="${total || ''}" placeholder="如 5000"
          style="flex:1;text-align:right;font-size:20px;font-weight:650;font-variant-numeric:tabular-nums">
        <span style="color:var(--text3)">元</span>
      </div>
      <div class="hint">设为 0 或留空表示不设总预算。</div>

      <div class="sec-title" style="margin-top:6px">分类预算（选填）</div>
      <div class="card" style="padding:0 16px">
        ${expCats.map(c => `
          <div class="form-row" style="padding-left:0;padding-right:0">
            <span style="width:26px;font-size:17px">${c.icon}</span>
            <span class="f-label" style="width:auto;flex:1;color:var(--text)">${esc(c.name)}</span>
            <input class="bd-cat" data-cat="${c.id}" type="number" inputmode="decimal"
              value="${bmap.get(c.id) || ''}" placeholder="不限"
              style="width:80px;text-align:right;font-variant-numeric:tabular-nums">
            <span style="color:var(--text3);font-size:13px">元</span>
          </div>`).join('')}
      </div>
      <div style="height:20px"></div>
    </div>`, async () => {
    const t = parseFloat($('#bdTotal').value) || 0;
    await metaSet('budgetTotal', Math.round(t * 100));
    for (const inp of $$('.bd-cat')) {
      const v = parseFloat(inp.value) || 0;
      await setBudget(0, null, inp.dataset.cat, v);
    }
    closeSheet('sheetSub');
    toast('预算已保存');
    await renderBudget();
  });
}

/* ---------------- 我的 ---------------- */

async function renderMine() {
  const all = await dbGetAll('tx');
  const totalTx = all.length;
  const rules = await dbGetAll('rules');
  const cats = S.cats.length;
  const first = all.length ? Math.min(...all.map(t => t.ts)) : 0;

  $('#mineBody').innerHTML = `
    <div class="card" style="padding:16px">
      <div style="display:flex;align-items:center;gap:14px">
        <div style="width:50px;height:50px;border-radius:16px;background:linear-gradient(140deg,#FFC145,#FF9F0A);display:grid;place-items:center;font-size:24px">🐝</div>
        <div>
          <div style="font-size:16px;font-weight:650">我的账本</div>
          <div style="font-size:12px;color:var(--text3);margin-top:2px">
            ${totalTx} 笔记录${first ? ' · 自 ' + dayKey(first).slice(0, 7) : ''}
          </div>
        </div>
      </div>
    </div>

    <div class="sec-title">快捷入账</div>
    <div class="list-group">
      <div class="list-row" id="mPaste">
        <div class="lr-ico" style="background:var(--primary-soft)">📋</div>
        <div class="lr-t">粘贴识别</div>
        <div class="lr-v">短信 / 账单</div>
        <div class="lr-chev">›</div>
      </div>
      <div class="list-row" id="mAuto">
        <div class="lr-ico" style="background:var(--income-soft)">⚡</div>
        <div class="lr-t">自动记账设置</div>
        <div class="lr-v">快捷指令</div>
        <div class="lr-chev">›</div>
      </div>
    </div>

    <div class="sec-title">账本设置</div>
    <div class="list-group">
      <div class="list-row" id="mCats">
        <div class="lr-ico" style="background:var(--primary-soft)">🏷️</div>
        <div class="lr-t">分类管理</div>
        <div class="lr-v">${cats} 个</div>
        <div class="lr-chev">›</div>
      </div>
      <div class="list-row" id="mAccs">
        <div class="lr-ico" style="background:var(--income-soft)">💳</div>
        <div class="lr-t">账户管理</div>
        <div class="lr-v">${S.accounts.length} 个</div>
        <div class="lr-chev">›</div>
      </div>
      <div class="list-row" id="mRules">
        <div class="lr-ico" style="background:rgba(77,159,255,.14)">🧠</div>
        <div class="lr-t">商户智能分类</div>
        <div class="lr-v">已学 ${rules.length} 家</div>
        <div class="lr-chev">›</div>
      </div>
    </div>

    <div class="sec-title">数据</div>
    <div class="list-group">
      <div class="list-row" id="mExport">
        <div class="lr-ico" style="background:rgba(146,84,222,.14)">📤</div>
        <div class="lr-t">导出备份</div>
        <div class="lr-v">JSON / CSV</div>
        <div class="lr-chev">›</div>
      </div>
      <div class="list-row" id="mImport">
        <div class="lr-ico" style="background:rgba(19,194,194,.14)">📥</div>
        <div class="lr-t">导入备份</div>
        <div class="lr-chev">›</div>
      </div>
      <div class="list-row danger" id="mClear">
        <div class="lr-ico" style="background:var(--expense-soft)">🗑️</div>
        <div class="lr-t">清空所有数据</div>
        <div class="lr-chev">›</div>
      </div>
    </div>

    <div class="sec-title">关于</div>
    <div class="list-group">
      <div class="list-row" id="mAbout">
        <div class="lr-ico" style="background:var(--card2)">ℹ️</div>
        <div class="lr-t">使用说明</div>
        <div class="lr-chev">›</div>
      </div>
    </div>

    <div class="hint" style="text-align:center;padding-top:20px">
      数据全部保存在本机浏览器，不上传任何服务器<br>
      建议每周导出一次备份
    </div>
    <div style="height:10px"></div>`;

  $('#mPaste').onclick = () => openParse();
  $('#mAuto').onclick = showAutomationGuide;
  $('#mCats').onclick = () => openCatManager('expense');
  $('#mAccs').onclick = openAccManager;
  $('#mRules').onclick = openRulesManager;
  $('#mExport').onclick = openExport;
  $('#mImport').onclick = openImport;
  $('#mClear').onclick = clearAll;
  $('#mAbout').onclick = showAbout;
}

function openRulesManager() {
  dbGetAll('rules').then(rules => {
    rules.sort((a, b) => b.count - a.count);
    openSub('商户智能分类', `
      <div class="pad">
        <div class="hint" style="padding-top:0">
          记录带有商户名的账目后，这里会自动记住「商户 → 分类」。下次粘贴同一商户的支付信息时，分类自动填好。
        </div>
        ${rules.length ? `<div class="card" style="padding:0 16px">
          ${rules.map(r => {
            const c = catById(r.catId);
            return `<div class="form-row" style="padding-left:0;padding-right:0">
              <span style="flex:1;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.raw || r.merchant)}</span>
              <span style="font-size:13px;color:var(--text2)">${c ? c.icon + ' ' + esc(c.name) : '—'}</span>
              <span style="font-size:11px;color:var(--text3);width:36px;text-align:right">×${r.count}</span>
            </div>`;
          }).join('')}
        </div>` : `<div class="empty" style="padding:30px 0"><div class="e-ico">🧠</div><div class="e-s">还没有学习记录</div></div>`}
      </div>`, null);
  });
}

/* ---------------- 分类管理 ---------------- */

const ICON_SET = ['🍚', '🍜', '☕', '🍰', '🚇', '🚕', '✈️', '⛽', '🛍️', '👕', '👟', '💄', '🏠', '🛋️', '💡', '🧹',
  '🎮', '🎬', '🎵', '🏋️', '💊', '🏥', '📚', '✏️', '📱', '💻', '🎁', '🧧', '🏡', '💧', '🐱', '🐶',
  '💰', '🏆', '📈', '🧾', '💼', '📦', '🚗', '🎓', '🍺', '🎂', '🧸', '🩺', '🏦', '💳', '🔧', '🌱'];

async function openCatManager(type) {
  S.catMgrType = type || 'expense';
  const render = async () => {
    const cats = S.cats.filter(c => c.type === S.catMgrType).sort((a, b) => a.order - b.order);
    openSub('分类管理', `
      <div class="pad">
        <div class="seg" style="width:100%;justify-content:stretch;margin-bottom:12px">
          <button data-t="expense" class="${S.catMgrType === 'expense' ? 'on' : ''}" style="flex:1">支出分类</button>
          <button data-t="income" class="${S.catMgrType === 'income' ? 'on' : ''}" style="flex:1">收入分类</button>
        </div>
        <div class="card" style="padding:0 16px">
          ${cats.map(c => `
            <div class="form-row" style="padding-left:0;padding-right:0" data-cat="${c.id}">
              <span style="width:26px;font-size:17px">${c.icon}</span>
              <span style="flex:1;font-size:15px">${esc(c.name)}</span>
              <span style="color:var(--text3);font-size:13px">编辑</span>
            </div>`).join('')}
        </div>
        <button class="big-btn" id="cmAdd" style="margin-top:14px">＋ 新增分类</button>
        <div class="hint">点击分类可改名、换图标。删除分类不会删除已有账目。</div>
      </div>`, null);

    $$('#subBody .seg button').forEach(b => {
      b.onclick = () => { S.catMgrType = b.dataset.t; render(); };
    });
    $$('#subBody [data-cat]').forEach(row => {
      row.onclick = () => editCat(row.dataset.cat, render);
    });
    $('#cmAdd').onclick = () => editCat(null, render);
  };
  render();
}

function editCat(id, after) {
  const c = id ? catById(id) : null;
  const isNew = !c;
  const cat = c || { name: '', icon: '📦', type: S.catMgrType, color: '#8C8C8C' };

  openSub(isNew ? '新增分类' : '编辑分类', `
    <div class="pad">
      <div class="card" style="padding:0 16px">
        <div class="form-row" style="padding-left:0;padding-right:0">
          <span class="f-label">名称</span>
          <input id="catName" value="${esc(cat.name)}" placeholder="如 餐饮" maxlength="8">
        </div>
      </div>
      <div class="sec-title">选择图标</div>
      <div class="icon-picker" id="catIcons">
        ${ICON_SET.map(i => `<button data-i="${i}" class="${i === cat.icon ? 'on' : ''}">${i}</button>`).join('')}
      </div>
      ${!isNew ? `<button class="big-btn" id="catDel" style="margin-top:16px;background:var(--expense-soft);color:var(--expense);box-shadow:none">删除这个分类</button>` : ''}
      <div style="height:16px"></div>
    </div>`, async () => {
    const name = $('#catName').value.trim();
    if (!name) { toast('请输入分类名称'); return; }
    const iconEl = $('#catIcons .on');
    const icon = iconEl ? iconEl.dataset.i : '📦';
    const rec = c
      ? { ...c, name, icon }
      : { id: newId('c'), name, icon, type: S.catMgrType, color: '#8C8C8C', order: Date.now(), archived: false };
    await dbPut('cats', rec);
    await loadBasics();
    closeSheet('sheetSub');
    toast(isNew ? '已添加' : '已保存');
    await refreshAll();
    if (after) after();
  });

  $$('#catIcons button').forEach(b => {
    b.onclick = () => {
      $$('#catIcons button').forEach(x => x.classList.toggle('on', x === b));
    };
  });
  const del = $('#catDel');
  if (del) del.onclick = async () => {
    const ok = await confirmBox('删除分类「' + cat.name + '」？', '已有账目会变成未分类', '删除', true);
    if (!ok) return;
    await dbDel('cats', id);
    await loadBasics();
    closeSheet('sheetSub');
    toast('已删除');
    await refreshAll();
    if (after) after();
  };
}

/* ---------------- 账户管理 ---------------- */

async function openAccManager() {
  const render = async () => {
    const accs = [...S.accounts].sort((a, b) => a.order - b.order);
    openSub('账户管理', `
      <div class="pad">
        <div class="card" style="padding:0 16px">
          ${accs.map(a => `
            <div class="form-row" style="padding-left:0;padding-right:0" data-acc="${a.id}">
              <span style="width:26px;font-size:17px">${a.icon}</span>
              <span style="flex:1;font-size:15px">${esc(a.name)}</span>
              <span style="color:var(--text3);font-size:13px">编辑</span>
            </div>`).join('')}
        </div>
        <button class="big-btn" id="amAdd" style="margin-top:14px">＋ 新增账户</button>
        <div class="hint">账户用于标记每笔钱从哪里出，比如微信、支付宝、某张银行卡。</div>
      </div>`, null);
    $$('#subBody [data-acc]').forEach(r => r.onclick = () => editAcc(r.dataset.acc, render));
    $('#amAdd').onclick = () => editAcc(null, render);
  };
  render();
}

function editAcc(id, after) {
  const a = id ? accById(id) : null;
  const isNew = !a;
  const acc = a || { name: '', icon: '💳' };
  const icons = ['💬', '🅰️', '💳', '🏦', '💵', '🐷', '📈', '🎫', '🏪', '💎'];

  openSub(isNew ? '新增账户' : '编辑账户', `
    <div class="pad">
      <div class="card" style="padding:0 16px">
        <div class="form-row" style="padding-left:0;padding-right:0">
          <span class="f-label">名称</span>
          <input id="accName" value="${esc(acc.name)}" placeholder="如 招商银行" maxlength="10">
        </div>
      </div>
      <div class="sec-title">图标</div>
      <div class="icon-picker" id="accIcons">
        ${icons.map(i => `<button data-i="${i}" class="${i === acc.icon ? 'on' : ''}">${i}</button>`).join('')}
      </div>
      ${!isNew ? `<button class="big-btn" id="accDel" style="margin-top:16px;background:var(--expense-soft);color:var(--expense);box-shadow:none">删除这个账户</button>` : ''}
      <div style="height:16px"></div>
    </div>`, async () => {
    const name = $('#accName').value.trim();
    if (!name) { toast('请输入账户名称'); return; }
    const ic = $('#accIcons .on');
    const icon = ic ? ic.dataset.i : '💳';
    const rec = a ? { ...a, name, icon } : { id: newId('a'), name, icon, type: 'pay', order: Date.now(), initial: 0 };
    await dbPut('accounts', rec);
    await loadBasics();
    closeSheet('sheetSub');
    toast('已保存');
    await refreshAll();
    if (after) after();
  });

  $$('#accIcons button').forEach(b => b.onclick = () => $$('#accIcons button').forEach(x => x.classList.toggle('on', x === b)));
  const del = $('#accDel');
  if (del) del.onclick = async () => {
    const ok = await confirmBox('删除账户「' + acc.name + '」？', '已有账目保留，但不再显示该账户', '删除', true);
    if (!ok) return;
    await dbDel('accounts', id);
    await loadBasics();
    closeSheet('sheetSub');
    toast('已删除');
    await refreshAll();
    if (after) after();
  };
}

/* ---------------- 粘贴识别 ---------------- */

async function openParse(prefill) {
  // 剪贴板读取必须紧贴用户手势，先读再操作 DOM
  let clip = '';
  if (!prefill) {
    try { clip = await navigator.clipboard.readText(); } catch (e) { clip = ''; }
  }
  $('#psInput').value = prefill || clip || '';
  $('#psResult').innerHTML = '';
  S.parsed = [];
  S.parseSelected = new Set();
  openSheet('sheetParse');
}

async function doParse() {
  const text = $('#psInput').value.trim();
  if (!text) { toast('请先粘贴内容'); return; }
  const res = parseAnything(text);
  if (!res.length) {
    $('#psResult').innerHTML = `<div class="empty" style="padding:30px 20px">
      <div class="e-ico">🤔</div>
      <div class="e-t">没识别出账目</div>
      <div class="e-s">可能是通知类短信，或格式特殊。<br>你可以手动记一笔。</div>
    </div>`;
    return;
  }

  // 补全分类与账户 id
  for (const r of res) {
    const c = S.cats.find(x => x.name === r.catName && x.type === r.type)
      || S.cats.find(x => x.name === r.catName)
      || S.cats.find(x => x.type === r.type && x.name === '其他');
    r.catId = c ? c.id : '';
    // 商户规则优先
    if (r.merchant) {
      const g = await guessCatByMerchant(r.merchant);
      if (g && catById(g.catId)) r.catId = g.catId;
    }
    if (!accById(r.accId)) r.accId = S.accounts[0]?.id || 'acc_wechat';
    r._ok = true;
  }
  S.parsed = res;
  S.parseSelected = new Set(res.map((_, i) => i));
  renderParseResult();
}

function renderParseResult() {
  const res = S.parsed;
  $('#psResult').innerHTML = `
    <div class="pad" style="padding-top:0">
      <div class="sec-title" style="margin-top:0">识别到 ${res.length} 笔<span class="more" id="psToggle">全不选</span></div>
    </div>
    <div class="card" style="margin:0 16px">
      ${res.map((r, i) => {
        const c = catById(r.catId);
        const on = S.parseSelected.has(i);
        return `<div class="parse-item ${on ? 'on' : ''}" data-i="${i}">
          <div class="p-check">✓</div>
          <div class="p-mid">
            <div class="p-t">${esc(r.merchant || (c ? c.name : '未知商户'))}</div>
            <div class="p-s">${c ? c.icon + ' ' + esc(c.name) : '未分类'} · ${dayKey(r.ts).slice(5)} ${timeStr(r.ts)} · 置信 ${Math.round(r.confidence * 100)}%</div>
          </div>
          <div class="p-a" style="color:${r.type === 'income' ? 'var(--income)' : 'var(--text)'}">
            ${r.type === 'income' ? '+' : '-'}${fmtMoney(r.amount)}
          </div>
        </div>`;
      }).join('')}
    </div>
    <div class="pad">
      <button class="big-btn" id="psApply">入账 ${S.parseSelected.size} 笔</button>
      <div class="hint">勾选错误的可点掉。入账后可在明细里编辑分类。</div>
    </div>`;

  $$('#psResult .parse-item').forEach(el => {
    el.onclick = () => {
      const i = +el.dataset.i;
      if (S.parseSelected.has(i)) S.parseSelected.delete(i); else S.parseSelected.add(i);
      renderParseResult();
    };
  });
  const tg = $('#psToggle');
  if (tg) tg.onclick = () => {
    if (S.parseSelected.size === S.parsed.length) S.parseSelected.clear();
    else S.parsed.forEach((_, i) => S.parseSelected.add(i));
    renderParseResult();
  };
  const ap = $('#psApply');
  if (ap) ap.onclick = applyParsed;
}

async function applyParsed() {
  const list = [...S.parseSelected].map(i => S.parsed[i]).filter(Boolean);
  if (!list.length) { toast('请至少选择一笔'); return; }
  for (const r of list) {
    await addTx({
      type: r.type,
      amount: r.amount,
      catId: r.catId,
      accId: r.accId,
      merchant: r.merchant,
      note: r.raw ? '' : '',
      ts: r.ts,
      source: 'paste',
    });
  }
  closeSheet('sheetParse');
  toast(`已入账 ${list.length} 笔`);
  await refreshAll();
}

/* ---------------- 导出 / 导入 ---------------- */

async function shareOrDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
  const file = new File([blob], filename, { type: mime || 'text/plain' });

  // iOS 优先走系统分享（可存到「文件」App / iCloud）
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
  return true;
}

/* ---- 备份超期提醒：数据只在本机，忘了导出就真没了 ---- */

const BACKUP_DAYS = 7;

async function markBackedUp() {
  await metaSet('lastBackupAt', Date.now());
  await metaSet('backupNagSnooze', 0);
  renderBackupNag();
}

async function renderBackupNag() {
  const box = $('#backupNag');
  if (!box) return;

  const total = (await getAllTx()).length;
  const last = (await metaGet('lastBackupAt', 0)) || 0;

  // 账本是空的、或者刚用过没几天，不打扰
  if (!total) { box.innerHTML = ''; return; }
  const days = last ? Math.floor((Date.now() - last) / 86400000) : 999;

  // 首次使用还没导过：给 3 天宽限，别一进门就弹
  if (!last) {
    await metaSet('lastBackupAt', Date.now());
    box.innerHTML = '';
    return;
  }
  const snooze = (await metaGet('backupNagSnooze', 0)) || 0;
  if (days < BACKUP_DAYS || snooze > Date.now()) { box.innerHTML = ''; return; }

  box.innerHTML = `
    <div class="nag" id="nagBox">
      <div class="nag-t">📤 已经 ${days} 天没备份了</div>
      <div class="nag-d">数据只存在这台手机里，清缓存或换机就没了。花 10 秒导一份到「文件」或 iCloud。</div>
      <div class="nag-acts">
        <button class="nag-btn" id="nagLater">稍后</button>
        <button class="nag-btn primary" id="nagNow">立即导出</button>
      </div>
    </div>`;

  $('#nagNow').onclick = openExport;
  $('#nagLater').onclick = async () => {
    // 点「稍后」就再宽限 3 天，免得每次开都挡着
    await metaSet('backupNagSnooze', Date.now() + 3 * 86400000);
    renderBackupNag();
  };
}

function openExport() {
  openSub('导出备份', `
    <div class="pad">
      <div class="hint" style="padding-top:0">建议把备份存到「文件」App 或 iCloud，换手机时可完整恢复。</div>
      <div class="list-group">
        <div class="list-row" id="expJson">
          <div class="lr-ico" style="background:var(--primary-soft)">🗂️</div>
          <div class="lr-t">完整备份（JSON）</div>
          <div class="lr-chev">›</div>
        </div>
        <div class="list-row" id="expCsv">
          <div class="lr-ico" style="background:var(--income-soft)">📊</div>
          <div class="lr-t">账目表格（CSV）</div>
          <div class="lr-chev">›</div>
        </div>
      </div>
      <div class="hint">JSON 含全部分类、账户、预算与商户规则，可完整恢复；CSV 可用 Excel / 表格软件打开查看。</div>
    </div>`, null);

  $('#expJson').onclick = async () => {
    const data = await exportAll();
    const d = new Date();
    const name = `账本备份_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
    await shareOrDownload(name, JSON.stringify(data, null, 2), 'application/json');
    await markBackedUp();
    toast('已导出');
  };

  $('#expCsv').onclick = async () => {
    const all = (await getAllTx()).sort((a, b) => a.ts - b.ts);
    const head = '日期,时间,类型,金额,分类,账户,商户,备注\n';
    const rows = all.map(t => {
      const c = catById(t.catId), a = accById(t.accId);
      const d = new Date(t.ts);
      const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const type = t.type === 'income' ? '收入' : (t.type === 'transfer' ? '转账' : '支出');
      const q = s => `"${String(s || '').replace(/"/g, '""')}"`;
      return [ds, timeStr(t.ts), type, fromCents(t.amount), q(c ? c.name : ''), q(a ? a.name : ''), q(t.merchant), q(t.note)].join(',');
    }).join('\n');
    const name = `账目明细_${dayKey(Date.now())}.csv`;
    // 加 BOM 让 Excel 正确识别 UTF-8
    await shareOrDownload(name, '\uFEFF' + head + rows, 'text/csv;charset=utf-8');
    toast('已导出');
  };
}

function openImport() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json,application/json';
  inp.onchange = async () => {
    const f = inp.files[0];
    if (!f) return;
    try {
      const txt = await f.text();
      const data = JSON.parse(txt);
      if (!data.tx) throw new Error('格式不对');
      const merge = await confirmBox('合并导入？', `备份含 ${data.tx.length} 笔记录。选「合并」保留现有数据，选「取消」后再问我覆盖。`, '合并导入');
      if (merge) {
        await importAll(data, 'merge');
      } else {
        const rep = await confirmBox('覆盖导入？', '将清空现有全部数据，用备份替换。', '覆盖', true);
        if (!rep) return;
        await importAll(data, 'replace');
      }
      await loadBasics();
      await refreshAll();
      toast('导入完成');
    } catch (e) {
      toast('导入失败：' + e.message);
    }
  };
  inp.click();
}

async function clearAll() {
  const ok = await confirmBox('清空所有数据？', '包括全部账目、分类、预算与商户规则，无法恢复。建议先导出备份。', '清空', true);
  if (!ok) return;
  const ok2 = await confirmBox('再确认一次', '真的要清空吗？此操作不可撤销。', '确认清空', true);
  if (!ok2) return;
  for (const s of ['tx', 'cats', 'accounts', 'budgets', 'rules', 'meta']) await dbClear(s);
  await seedIfEmpty();
  await loadBasics();
  await refreshAll();
  toast('已清空');
}

/* ---------------- 说明页 ---------------- */

function showAbout() {
  openSub('使用说明', `
    <div class="pad">
      <div class="card" style="padding:16px">
        <div style="font-size:15px;font-weight:650;margin-bottom:8px">三种记账方式</div>
        <div style="font-size:13px;color:var(--text2);line-height:1.8">
          <b style="color:var(--text)">1. 手动</b><br>点底部中间的 ＋，输金额、选分类即可。<br><br>
          <b style="color:var(--text)">2. 粘贴识别</b><br>收到微信/支付宝/银行短信后，复制内容 → 进「我的 → 粘贴识别」→ 自动解析金额商户并入账。支持一次粘贴多条。<br><br>
          <b style="color:var(--text)">3. 快捷指令自动</b><br>配置后短信一到就自动识别，你只需打开账本确认。
        </div>
      </div>
      <div class="card" style="padding:16px;margin-top:12px">
        <div style="font-size:15px;font-weight:650;margin-bottom:8px">数据安全</div>
        <div style="font-size:13px;color:var(--text2);line-height:1.8">
          · 全部数据只存在这台手机的浏览器里<br>
          · 不联网、不上传、无账号<br>
          · 请在「我的 → 导出备份」定期备份到 iCloud 或「文件」<br>
          · 卸载 App / 清理 Safari 数据会丢失，务必先备份
        </div>
      </div>
      <div style="height:16px"></div>
    </div>`, null);
}

async function showAutomationGuide() {
  const base = location.origin + location.pathname.replace(/[^/]*$/, '');
  const link = base + '?text=';
  const autoOn = !!(await metaGet('autoApply', false));

  openSub('自动记账设置', `
    <div class="pad">
      <div class="card" style="padding:16px;border-left:3px solid var(--primary)">
        <div style="font-size:15px;font-weight:650;margin-bottom:8px">先说清楚这条限制</div>
        <div style="font-size:13px;color:var(--text2);line-height:1.85">
          快捷指令的「打开 App」只能列出<b style="color:var(--text)">装进系统的原生 App</b>，
          主屏网页版不在这个名单里，链接也唤不醒它。<br>
          所以网页版只有两条能走通的路：
        </div>
        <div style="font-size:13px;color:var(--text2);line-height:1.9;margin-top:8px">
          <b style="color:var(--text)">① 剪贴板</b> —— 多按一次，数据最稳（方案 A）<br>
          <b style="color:var(--text)">② URL 直达</b> —— 真正零点击，走 Safari 那份数据（方案 B）
        </div>
      </div>

      <button class="big-btn" id="auGuide" style="margin-top:12px">打开分步操作清单（可勾进度）</button>

      <div class="card" style="padding:16px;margin-top:12px">
        <div style="font-size:15px;font-weight:650;margin-bottom:6px">方案 A · 剪贴板（推荐先用这个）</div>
        <div style="font-size:12px;color:var(--text3);margin-bottom:10px">3 个操作，数据留在主屏 App 里，不会被系统清理</div>
        <div style="font-size:13px;color:var(--text2);line-height:1.9">
          新建快捷指令，按顺序加 <b style="color:var(--text)">3 个操作</b>：<br>
          ① <b style="color:var(--text)">截屏</b><br>
          ② <b style="color:var(--text)">从图像中提取文本</b> → 图像选「截屏」<br>
          ③ <b style="color:var(--text)">拷贝到剪贴板</b> → 内容选「提取的文本」
        </div>
        <div style="font-size:12px;color:var(--text2);line-height:1.75;margin-top:12px">
          用法：付完款停在那张「支付成功」页 → 双击手机背面 → 点主屏「记账」图标 →
          我的 → 粘贴识别 → 右上「粘贴」（粘完自动识别）→ 核对确认。
        </div>
        <div style="margin-top:12px;padding:10px 12px;background:var(--primary-soft);border-radius:10px;font-size:12px;line-height:1.75;color:var(--text2)">
          <b style="color:var(--primary-d)">为什么最后还要点一下图标：</b>
          主屏网页 App 的数据不受 Safari 的「7 天清缓存」影响，这是它最大的价值；
          代价就是快捷指令叫不动它。想省掉这一次点击，看方案 B。
        </div>
      </div>

      <div class="card" style="padding:16px;margin-top:12px">
        <div style="font-size:15px;font-weight:650;margin-bottom:6px">方案 B · URL 直达（零点击）</div>
        <div style="font-size:12px;color:var(--text3);margin-bottom:10px">截个屏就自动记完账，全程不用碰屏幕</div>
        <div style="font-size:13px;color:var(--text);font-weight:600;margin-top:4px">第 0 步：换一个「书签模式」的图标</div>
        <div style="font-size:13px;color:var(--text2);line-height:1.9;margin-top:4px">
          <b>iOS 26</b>：Safari 打开账本 → 分享 → 添加到主屏幕 →
          把「<b style="color:var(--text)">以网页 App 打开</b>」<b style="color:var(--expense)">关掉</b> → 添加<br>
          <b>更早的系统</b>：新建快捷指令，只放一个「打开 URL」，填账本地址 →
          长按这个快捷指令 → 添加到主屏幕，用这个图标当入口
        </div>
        <div style="font-size:13px;color:var(--text);font-weight:600;margin-top:14px">第 1 步：快捷指令 5 个操作</div>
        <div style="font-size:13px;color:var(--text2);line-height:1.9;margin-top:4px">
          ① 截屏　② 从图像中提取文本<br>
          ③ <b style="color:var(--text)">URL 编码</b>（输入选「提取的文本」）<br>
          ④ <b style="color:var(--text)">文本</b>：输入下面这段链接，再把「URL 编码后的文本」变量插到末尾<br>
          ⑤ <b style="color:var(--text)">打开 URL</b>，输入选上一步的文本
        </div>
        <div style="margin-top:10px;padding:10px 12px;background:var(--card2);border-radius:10px;font-size:12px;line-height:1.7;color:var(--text2);word-break:break-all;font-family:ui-monospace,Menlo,monospace">
          ${esc(link)}&lt;编码后的文本&gt;&amp;auto=1
        </div>
        <button class="big-btn" id="auCopy" style="margin-top:10px">复制链接前缀</button>
        <div class="hint" style="padding:8px 0 0">
          <code>auto=1</code> 表示识别完直接入账；去掉它就是「打开后等我确认」。
        </div>
        <div style="margin-top:12px;padding:10px 12px;background:var(--expense-soft);border-radius:10px;font-size:12px;line-height:1.8;color:var(--text2)">
          <b style="color:var(--expense)">方案 B 的代价，必须知道：</b><br>
          ① 链接只能在浏览器里打开，所以账本数据存在 <b>Safari 那份容器</b>里，
          和主屏网页 App 的<b>不是同一份</b>——两者别混着用，选一个当唯一入口。<br>
          ② Safari 会清理「7 天没打开过」的站点本地数据。
          只要常打开就没事，但请把<b>每周导出一次备份</b>当铁律。
        </div>
      </div>

      <div class="list-group" style="margin-top:12px;border-radius:14px;overflow:hidden">
        <div class="list-row" id="auAutoRow" style="background:var(--card)">
          <div class="lr-ico" style="background:var(--income-soft)">⚡</div>
          <div class="lr-t">URL 直达时直接入账<span style="display:block;font-size:12px;color:var(--text3);margin-top:2px">拿不准的条目仍会停下来问你</span></div>
          <div class="switch ${autoOn ? 'on' : ''}" id="auAutoSw"></div>
        </div>
      </div>

      <div class="card" style="padding:16px;margin-top:12px">
        <div style="font-size:15px;font-weight:650;margin-bottom:6px">把方案 A 绑到「双击背面」</div>
        <div style="font-size:12px;color:var(--text3);margin-bottom:10px">这样连截屏都不用自己按</div>
        <div style="font-size:13px;color:var(--text2);line-height:1.9">
          设置 → 辅助功能 → 触控 → 轻点背面 → 轻点两下 → 选刚建的快捷指令<br>
          有「操作按钮」的机型（15 Pro 及以上）也可以绑到操作按钮，比双击背面更不容易误触。
        </div>
      </div>

      <div class="card" style="padding:16px;margin-top:12px">
        <div style="font-size:15px;font-weight:650;margin-bottom:6px">短信全自动</div>
        <div style="font-size:12px;color:var(--text3);margin-bottom:10px">只要你收得到消费短信，就完全不用动手</div>
        <div style="font-size:13px;color:var(--text2);line-height:1.9">
          1. 快捷指令 → 底部「自动化」→ 右上 ＋<br>
          2. 选「信息」→「信息包含」→ 填关键词<br>
          3. 执行方式选「立即运行」，关掉「运行前询问」<br>
          4. 方案 A 就加「拷贝到剪贴板」，方案 B 就接第 1 步的 ③④⑤<br>
          5. 建议建 3 个自动化：<b style="color:var(--text)">消费</b>（银行）、
          <b style="color:var(--text)">支付成功</b>（支付宝）、<b style="color:var(--text)">到账</b>（收入）
        </div>
      </div>

      <div class="card" style="padding:16px;margin-top:12px">
        <div style="font-size:15px;font-weight:650;margin-bottom:6px">每日记账提醒</div>
        <div style="font-size:13px;color:var(--text2);line-height:1.9">
          快捷指令 → 自动化 → 个人自动化 → <b style="color:var(--text)">时间</b> → 每天 21:30<br>
          → 添加操作「显示通知」，内容填「今天花了多少？点开账本看看」
        </div>
        <div class="hint" style="padding:10px 0 0">
          iOS 不允许网页应用在后台推送带实时数据的通知，所以「日报」做成了打开即见的
          <b>今日速览</b>卡片。要每天推真实数字，得配一个轻量后端。
        </div>
      </div>

      <div class="hint">
        <b>为什么不能直接监听微信/支付宝通知</b>：iOS 沙盒禁止第三方应用读取其他 App 的通知，
        这是系统级限制，任何 App（包括装成原生）都做不到。截屏识别和短信是 iPhone 上唯一可靠的两个自动入口。
        <br><br>
        <b>想要「真·原生全自动」</b>：得打包一个原生 App（AltStore 自签，7 天要重新签一次）。
        可以随时找我做，但先确认上面两条路确实不够用。
      </div>
      <div style="height:16px"></div>
    </div>`, null);

  const copyBtn = $('#auCopy');
  if (copyBtn) copyBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast('链接前缀已复制');
    } catch (e) { toast('复制失败，请长按上方链接手动复制'); }
  };

  const gBtn = $('#auGuide');
  if (gBtn) gBtn.onclick = () => {
    closeAllSheets();
    location.href = base + 'setup.html';
  };

  const sw = $('#auAutoSw');
  if (sw) sw.parentElement.onclick = async () => {
    const on = !sw.classList.contains('on');
    sw.classList.toggle('on', on);
    await metaSet('autoApply', on);
    toast(on ? 'URL 直达将直接入账' : 'URL 直达会先等你确认');
  };
}

/* ---------------- 月份切换 ---------------- */

function openMonthPicker(onPick, base) {
  const d = base || S.month;
  const years = [];
  const nowY = new Date().getFullYear();
  for (let y = nowY; y >= nowY - 3; y--) years.push(y);

  openSub('选择月份', `
    <div class="pad">
      <div class="card" style="padding:16px">
        <div style="font-size:13px;color:var(--text2);margin-bottom:10px">年份</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${years.map(y => `<button class="chip ${y === d.y ? 'on' : ''}" data-y="${y}">${y}</button>`).join('')}
        </div>
        <div style="font-size:13px;color:var(--text2);margin:14px 0 10px">月份</div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">
          ${Array.from({ length: 12 }, (_, i) => i + 1).map(m =>
            `<button class="chip ${m === d.m ? 'on' : ''}" data-m="${m}" style="text-align:center">${m}月</button>`).join('')}
        </div>
      </div>
    </div>`, () => {
    closeSheet('sheetSub');
    if (onPick) onPick(S._pickedY || d.y, S._pickedM || d.m);
  });

  S._pickedY = d.y; S._pickedM = d.m;
  $$('#subBody [data-y]').forEach(b => b.onclick = () => {
    S._pickedY = +b.dataset.y;
    $$('#subBody [data-y]').forEach(x => x.classList.toggle('on', x === b));
  });
  $$('#subBody [data-m]').forEach(b => b.onclick = () => {
    S._pickedM = +b.dataset.m;
    $$('#subBody [data-m]').forEach(x => x.classList.toggle('on', x === b));
  });
}

/* ---------------- 搜索 ---------------- */

async function openSearch() {
  const all = await getAllTx();
  openSub('搜索账目', `
    <div class="pad" style="padding-bottom:0">
      <input id="searchInput" placeholder="搜商户、备注、金额…"
        style="width:100%;background:var(--card);border-radius:12px;padding:12px 14px;font-size:15px">
    </div>
    <div id="searchResult"></div>`, null);
  $('#subOk').style.display = 'none';

  const render = (q) => {
    const el = $('#searchResult');
    if (!q) { el.innerHTML = `<div class="hint" style="text-align:center;padding:30px">输入关键词开始搜索</div>`; return; }
    const ql = q.toLowerCase();
    const res = all.filter(t => {
      const c = catById(t.catId);
      return (t.merchant || '').toLowerCase().includes(ql)
        || (t.note || '').toLowerCase().includes(ql)
        || (c && c.name.includes(q))
        || fromCents(t.amount).includes(q);
    }).slice(0, 100);
    if (!res.length) { el.innerHTML = `<div class="empty" style="padding:30px"><div class="e-s">没有匹配的账目</div></div>`; return; }
    el.innerHTML = `<div class="hint" style="padding:12px 16px 6px">找到 ${res.length} 笔</div>
      <div class="card" style="margin:0 16px">${res.map(t => txRow(t)).join('')}</div>
      <div style="height:20px"></div>`;
    $$('#searchResult .tx-item').forEach(n => n.onclick = () => {
      closeSheet('sheetSub');
      openEditor(n.dataset.id);
    });
  };
  render('');
  const inp = $('#searchInput');
  inp.oninput = () => render(inp.value.trim());
  setTimeout(() => inp.focus(), 350);
}

/* ---------------- URL 参数入账 ---------------- */

// 接收外部传进来的文本，支持三种写法：
//   ?text=<URL编码文本>        识别后停在确认页
//   ?text=<文本>&auto=1        识别无误直接入账（全自动）
//   ?b64=<Base64(UTF-8)>       同上，中文不会被编码搞坏
//   #text=... / #b64=...       放 # 后面，避免链接被别的环节截断
function readIncoming() {
  const parse = (qs) => {
    let p;
    try { p = new URLSearchParams(qs); } catch (e) { return { text: '', auto: false }; }
    let t = p.get('text') || '';
    const b = p.get('b64');
    if (!t && b) {
      try {
        // URLSearchParams 会把 base64 里的 + 变成空格，先换回来；顺手兼容 base64url
        let s = b.replace(/-/g, '+').replace(/_/g, '/')
                 .replace(/\s+/g, '+')
                 .replace(/[^A-Za-z0-9+/=]/g, '');
        while (s.length % 4) s += '=';
        const bin = atob(s);
        const bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0));
        t = new TextDecoder('utf-8').decode(bytes);
      } catch (e) { t = ''; }
    }
    return { text: (t || '').trim(), auto: p.get('auto') === '1' };
  };
  const fromSearch = parse(location.search);
  if (fromSearch.text) return fromSearch;
  return parse(location.hash.replace(/^#/, ''));
}

async function handleUrlParams() {
  const inc = readIncoming();
  if (!inc.text) return;
  // 先把参数从地址栏抹掉：之后刷新、回退都不会重复入账
  try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
  await receiveIncoming(inc.text, inc.auto);
}

async function receiveIncoming(text, auto) {
  if (!text) return;
  const wantAuto = auto || !!(await metaGet('autoApply', false));

  $('#psInput').value = text;
  $('#psResult').innerHTML = '';
  S.parsed = [];
  S.parseSelected = new Set();

  await doParse();                       // 先解析，不急着弹层

  if (!S.parsed.length) {                // 没认出账目：把原文摆出来让人改
    openSheet('sheetParse');
    return;
  }

  // 全自动也要守底线：有低置信度的条目就停下来让人看一眼
  const low = S.parsed.filter(r => r.confidence < 0.6);
  if (wantAuto && !low.length) {
    S.parseSelected = new Set(S.parsed.map((_, i) => i));
    const n = S.parsed.length;
    await applyParsed();
    toast(`已自动入账 ${n} 笔`);
    return;
  }

  openSheet('sheetParse');
  toast(wantAuto ? '有条目拿不准，确认后入账' : `识别到 ${S.parsed.length} 笔，确认后入账`);
}

/* ---------------- 刷新 ---------------- */

async function refreshAll() {
  await renderHome();
  await renderBackupNag();
  const active = $('.page.active')?.id;
  if (active === 'page-stats') await renderStats();
  if (active === 'page-budget') await renderBudget();
  if (active === 'page-mine') await renderMine();
}

/* ---------------- 事件绑定 ---------------- */

function bindEvents() {
  // Tab 切换
  $$('.tab[data-page]').forEach(t => {
    t.onclick = async () => {
      const page = t.dataset.page;
      $$('.tab').forEach(x => x.classList.toggle('active', x === t));
      $$('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + page));
      if (page === 'stats') await renderStats();
      if (page === 'budget') await renderBudget();
      if (page === 'mine') await renderMine();
    };
  });

  $('#btnAdd').onclick = () => openEditor(null);
  $('#edCancel').onclick = () => closeSheet('sheetEditor');
  $('#edDelete').onclick = deleteCurrentTx;

  $$('#edType button').forEach(b => {
    b.onclick = () => {
      S.draft.type = b.dataset.type;
      if (S.draft.type === 'transfer') S.draft.catId = '';
      else {
        const cur = catById(S.draft.catId);
        if (cur && cur.type !== S.draft.type) S.draft.catId = '';
      }
      syncEditorUI();
    };
  });

  $('#edMerchant').oninput = async (e) => {
    const v = e.target.value.trim();
    S.draft.merchant = v;
    if (!v || S.draft._guessed) return;
    const g = await guessCatByMerchant(v);
    if (g && catById(g.catId)) {
      S.draft.catId = g.catId;
      S.draft._guessed = true;
      renderEditorCats();
    }
  };

  $('#mask').onclick = () => {
    if ($('#dialog').classList.contains('show')) return;
    closeAllSheets();
  };
  $('#psCancel').onclick = () => closeSheet('sheetParse');
  $('#psParse').onclick = doParse;
  $('#psPaste').onclick = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (!t) { toast('剪贴板是空的'); return; }
      $('#psInput').value = t;
      toast('已粘贴，正在识别');
      await doParse();   // 粘完直接识别，少按一次
    } catch (e) { toast('无法读取剪贴板，请长按输入框粘贴'); }
  };
  $('#subCancel').onclick = () => closeSheet('sheetSub');
  $('#subOk').onclick = () => { if (S.subOk) S.subOk(); };

  $('#btnSearch').onclick = openSearch;  $('#btnCalendar').onclick = () => openMonthPicker(async (y, m) => {
    S.month = { y, m };
    await renderHome();
  });
  $('#btnStatsMonth').onclick = () => openMonthPicker(async (y, m) => {
    S.statsMonth = { y, m };
    await renderStats();
  }, S.statsMonth);

  $$('#statSwitch .chip').forEach(c => {
    c.onclick = async () => {
      $$('#statSwitch .chip').forEach(x => x.classList.toggle('on', x === c));
      S.statsRange = c.dataset.range;
      await renderStats();
    };
  });

  $('#btnBudgetEdit').onclick = editBudget;

  // iOS 系统键盘弹出时收起自定义数字键盘，避免两套键盘重叠
  ['#edMerchant', '#edNote', '#edTime'].forEach(sel => {
    const el = $(sel);
    if (!el) return;
    el.addEventListener('focus', () => document.body.classList.add('kb-input'));
    el.addEventListener('blur', () => document.body.classList.remove('kb-input'));
  });

  // 从后台回到前台时刷新
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshAll();
  });
}

/* ---------------- 启动 ---------------- */

async function boot() {
  try {
    const seeded = await seedIfEmpty();
    await loadBasics();
    const now = new Date();
    S.month = { y: now.getFullYear(), m: now.getMonth() + 1 };
    S.statsMonth = { ...S.month };
    renderKeypad();
    bindEvents();
    await refreshAll();
    handleUrlParams();
    // 页面已经在 Safari 里开着时，快捷指令带 #参数 过来只会触发 hash 变化，不会重新加载
    window.addEventListener('hashchange', () => { handleUrlParams(); });
    if (seeded) {
      setTimeout(() => toast('欢迎使用，点 ＋ 记第一笔'), 600);
    }
  } catch (e) {
    document.body.innerHTML = `<div style="padding:40px;font-family:sans-serif;color:#333">
      <h2>启动出错</h2><pre style="white-space:pre-wrap;font-size:12px">${esc(e.message)}\n${esc(e.stack || '')}</pre>
    </div>`;
  }

  // Service Worker
  if ('serviceWorker' in navigator) {
    try { await navigator.serviceWorker.register('./sw.js'); } catch (e) { /* ignore */ }
  }
}

boot();
