/* ==========================================================
 * db.js — IndexedDB 数据层
 * 金额统一以「分」为单位的整数存储，避免浮点误差
 * ========================================================== */

const DB_NAME = 'ledger';
const DB_VER = 1;

let _db = null;

function openDB() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('tx')) {
        const s = db.createObjectStore('tx', { keyPath: 'id' });
        s.createIndex('ts', 'ts');
        s.createIndex('catId', 'catId');
        s.createIndex('accId', 'accId');
        s.createIndex('merchant', 'merchant');
      }
      if (!db.objectStoreNames.contains('cats')) {
        const s = db.createObjectStore('cats', { keyPath: 'id' });
        s.createIndex('type', 'type');
        s.createIndex('order', 'order');
      }
      if (!db.objectStoreNames.contains('accounts')) {
        const s = db.createObjectStore('accounts', { keyPath: 'id' });
        s.createIndex('order', 'order');
      }
      if (!db.objectStoreNames.contains('budgets')) {
        db.createObjectStore('budgets', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('rules')) {
        db.createObjectStore('rules', { keyPath: 'merchant' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

function txStore(names, mode) {
  return openDB().then(db => db.transaction(names, mode));
}

function reqP(req) {
  return new Promise((res, rej) => {
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

/* ---------------- 通用 CRUD ---------------- */

async function dbGetAll(store) {
  const t = await txStore([store], 'readonly');
  return reqP(t.objectStore(store).getAll());
}

async function dbGet(store, key) {
  const t = await txStore([store], 'readonly');
  return reqP(t.objectStore(store).get(key));
}

async function dbPut(store, obj) {
  const t = await txStore([store], 'readwrite');
  const r = reqP(t.objectStore(store).put(obj));
  await r;
  return obj;
}

async function dbPutMany(store, arr) {
  const t = await txStore([store], 'readwrite');
  const os = t.objectStore(store);
  arr.forEach(o => os.put(o));
  return new Promise((res, rej) => { t.oncomplete = () => res(true); t.onerror = () => rej(t.error); });
}

async function dbDel(store, key) {
  const t = await txStore([store], 'readwrite');
  await reqP(t.objectStore(store).delete(key));
  return true;
}

async function dbClear(store) {
  const t = await txStore([store], 'readwrite');
  await reqP(t.objectStore(store).clear());
  return true;
}

/* ---------------- 交易 ---------------- */

function newId(prefix) {
  return (prefix || 'x') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

/** 金额解析：'12.34' -> 1234 分 */
function toCents(v) {
  if (typeof v === 'number') return Math.round(v * 100);
  const s = String(v).replace(/[^\d.\-]/g, '');
  if (!s) return 0;
  return Math.round(parseFloat(s) * 100) || 0;
}

/** 分 -> '12.34' */
function fromCents(c) {
  const n = (c || 0) / 100;
  return n.toFixed(2);
}

async function addTx(tx) {
  const now = Date.now();
  const rec = {
    id: tx.id || newId('t'),
    type: tx.type || 'expense', // expense | income | transfer
    amount: Math.abs(tx.amount | 0),
    catId: tx.catId || '',
    accId: tx.accId || 'acc_wechat',
    toAccId: tx.toAccId || '',
    merchant: tx.merchant || '',
    note: tx.note || '',
    ts: tx.ts || now,
    createdAt: now,
    source: tx.source || 'manual',
    tags: tx.tags || [],
  };
  await dbPut('tx', rec);
  // 商户 -> 分类 学习
  if (rec.merchant && rec.catId && rec.type !== 'transfer') {
    await learnRule(rec.merchant, rec.catId, rec.type);
  }
  return rec;
}

async function updateTx(rec) {
  await dbPut('tx', rec);
  if (rec.merchant && rec.catId) await learnRule(rec.merchant, rec.catId, rec.type);
  return rec;
}

async function deleteTx(id) {
  return dbDel('tx', id);
}

async function getMonthTx(year, month) {
  // month: 1-12
  const start = new Date(year, month - 1, 1, 0, 0, 0, 0).getTime();
  const end = new Date(year, month, 1, 0, 0, 0, 0).getTime();
  const t = await txStore(['tx'], 'readonly');
  const idx = t.objectStore('tx').index('ts');
  return reqP(idx.getAll(IDBKeyRange.bound(start, end, false, true)));
}

async function getRangeTx(startTs, endTs) {
  const t = await txStore(['tx'], 'readonly');
  const idx = t.objectStore('tx').index('ts');
  return reqP(idx.getAll(IDBKeyRange.bound(startTs, endTs, false, true)));
}

async function getAllTx() {
  const all = await dbGetAll('tx');
  return all.sort((a, b) => b.ts - a.ts);
}

/* ---------------- 商户规则（智能分类） ---------------- */

function normMerchant(m) {
  return String(m || '')
    .toLowerCase()
    .replace(/[\s\-_·~,，。.()（）【】\[\]"'`]/g, '')
    .replace(/(有限公司|有限责任公司|股份公司|分公司|科技|网络|信息|服务|商贸|贸易|实业|集团|门店|店|铺)$/g, '')
    .slice(0, 30);
}

async function learnRule(merchant, catId, type) {
  const key = normMerchant(merchant);
  if (!key || key.length < 2) return;
  const old = await dbGet('rules', key);
  await dbPut('rules', {
    merchant: key,
    raw: merchant,
    catId,
    type: type || 'expense',
    count: (old?.count || 0) + 1,
    lastTs: Date.now(),
  });
}

/** 根据商户名前缀模糊匹配已学规则 */
async function guessCatByMerchant(merchant) {
  const key = normMerchant(merchant);
  if (!key) return null;
  const rules = await dbGetAll('rules');
  if (!rules.length) return null;
  let best = null;
  for (const r of rules) {
    if (key.includes(r.merchant) || r.merchant.includes(key)) {
      const score = r.merchant.length * 10 + r.count;
      if (!best || score > best.score) best = { ...r, score };
    }
  }
  return best;
}

/* ---------------- 预算 ---------------- */

/** 取某月生效的预算：优先专月，其次 * 全局 */
async function getBudget(year, month, catId) {
  const mk = `${year}-${String(month).padStart(2, '0')}`;
  const global = await dbGet('budgets', `b|*|${catId || 'all'}`);
  const monthly = await dbGet('budgets', `b|${mk}|${catId || 'all'}`);
  const rec = monthly || global;
  return rec ? rec.amount : 0;
}

async function setBudget(year, month, catId, amount) {
  const mk = month ? `${year}-${String(month).padStart(2, '0')}` : '*';
  const id = `b|${mk}|${catId || 'all'}`;
  if (!amount) { await dbDel('budgets', id); return; }
  await dbPut('budgets', { id, month: mk, catId: catId || 'all', amount: Math.round(amount * 100) });
}

async function getAllBudgets() {
  return dbGetAll('budgets');
}

/* ---------------- meta ---------------- */

async function metaGet(key, def) {
  const r = await dbGet('meta', key);
  return r === undefined || r === null ? def : r.value;
}
async function metaSet(key, value) {
  return dbPut('meta', { key, value });
}

/* ---------------- 默认数据 ---------------- */

const DEFAULT_CATS = [
  // 支出
  { name: '餐饮', icon: '🍚', color: '#FF7A45', type: 'expense' },
  { name: '交通', icon: '🚇', color: '#40A9FF', type: 'expense' },
  { name: '购物', icon: '🛍️', color: '#F759AB', type: 'expense' },
  { name: '居家', icon: '🏠', color: '#9254DE', type: 'expense' },
  { name: '娱乐', icon: '🎮', color: '#36CFC9', type: 'expense' },
  { name: '医疗', icon: '💊', color: '#FF4D4F', type: 'expense' },
  { name: '教育', icon: '📚', color: '#597EF7', type: 'expense' },
  { name: '通讯', icon: '📱', color: '#73D13D', type: 'expense' },
  { name: '人情', icon: '🎁', color: '#FF85C0', type: 'expense' },
  { name: '房租', icon: '🏡', color: '#B37FEB', type: 'expense' },
  { name: '水电', icon: '💡', color: '#FADB14', type: 'expense' },
  { name: '旅行', icon: '✈️', color: '#13C2C2', type: 'expense' },
  { name: '宠物', icon: '🐱', color: '#FFA940', type: 'expense' },
  { name: '其他', icon: '📦', color: '#8C8C8C', type: 'expense' },
  // 收入
  { name: '工资', icon: '💰', color: '#52C41A', type: 'income' },
  { name: '奖金', icon: '🏆', color: '#FAAD14', type: 'income' },
  { name: '理财', icon: '📈', color: '#1890FF', type: 'income' },
  { name: '红包', icon: '🧧', color: '#FF4D4F', type: 'income' },
  { name: '报销', icon: '🧾', color: '#13C2C2', type: 'income' },
  { name: '兼职', icon: '💼', color: '#722ED1', type: 'income' },
  { name: '其他', icon: '📥', color: '#8C8C8C', type: 'income' },
];

const DEFAULT_ACCOUNTS = [
  { name: '微信', icon: '💬', color: '#07C160', type: 'pay' },
  { name: '支付宝', icon: '🅰️', color: '#1677FF', type: 'pay' },
  { name: '银行卡', icon: '💳', color: '#D4380D', type: 'bank' },
  { name: '信用卡', icon: '🏦', color: '#531DAB', type: 'credit' },
  { name: '现金', icon: '💵', color: '#52C41A', type: 'cash' },
];

async function seedIfEmpty() {
  const done = await metaGet('seeded', false);
  if (done) return false;

  const cats = DEFAULT_CATS.map((c, i) => ({
    id: 'c_' + i + '_' + c.type,
    name: c.name,
    icon: c.icon,
    color: c.color,
    type: c.type,
    order: i,
    parentId: '',
    archived: false,
  }));
  await dbPutMany('cats', cats);

  const accs = DEFAULT_ACCOUNTS.map((a, i) => ({
    id: ['acc_wechat', 'acc_alipay', 'acc_bank', 'acc_credit', 'acc_cash'][i],
    name: a.name,
    icon: a.icon,
    color: a.color,
    type: a.type,
    order: i,
    initial: 0,
    archived: false,
  }));
  await dbPutMany('accounts', accs);

  await metaSet('seeded', true);
  await metaSet('budgetTotal', 500000); // 5000 元/月，单位分
  await metaSet('firstDay', 1);
  return true;
}

async function exportAll() {
  const [tx, cats, accounts, budgets, rules, meta] = await Promise.all([
    dbGetAll('tx'), dbGetAll('cats'), dbGetAll('accounts'),
    dbGetAll('budgets'), dbGetAll('rules'), dbGetAll('meta'),
  ]);
  return { app: 'ledger', version: 1, exportedAt: new Date().toISOString(), tx, cats, accounts, budgets, rules, meta };
}

async function importAll(data, mode) {
  // mode: 'replace' | 'merge'
  if (mode === 'replace') {
    for (const s of ['tx', 'cats', 'accounts', 'budgets', 'rules', 'meta']) await dbClear(s);
  }
  if (data.cats?.length) await dbPutMany('cats', data.cats);
  if (data.accounts?.length) await dbPutMany('accounts', data.accounts);
  if (data.budgets?.length) await dbPutMany('budgets', data.budgets);
  if (data.rules?.length) await dbPutMany('rules', data.rules);
  if (data.meta?.length) {
    const keep = mode === 'merge' ? await dbGetAll('meta') : [];
    const km = new Map(keep.map(m => [m.key, m]));
    data.meta.forEach(m => { if (!km.has(m.key) || mode === 'replace') km.set(m.key, m); });
    await dbPutMany('meta', [...km.values()]);
  }
  if (data.tx?.length) {
    if (mode === 'merge') {
      const exist = new Set((await dbGetAll('tx')).map(t => t.id));
      await dbPutMany('tx', data.tx.filter(t => !exist.has(t.id)));
    } else {
      await dbPutMany('tx', data.tx);
    }
  }
  await metaSet('seeded', true);
  return true;
}
