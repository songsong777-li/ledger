/**
 * 端到端数据可靠性测试：记账 → 导出备份 → 清空 → 恢复 → 校验
 * 这是换设备唯一的救命手段，必须零差错。
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');

const TARGET = process.argv[2] || 'http://127.0.0.1:8765/';
const PORT = 9334;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function httpJson(path) {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${PORT}${path}`, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅', name, detail || ''); }
  else { fail++; console.log('  ❌', name, detail || ''); }
}

(async () => {
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    `--remote-debugging-port=${PORT}`,
    '--user-data-dir=' + require('os').tmpdir() + '/e2e-' + Date.now(),
    'about:blank'
  ], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await httpJson('/json/list');
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch (e) {}
    await sleep(250);
  }
  if (!wsUrl) { console.log('FAIL: Chrome 未就绪'); chrome.kill(); process.exit(1); }

  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', ev => {
    const raw = typeof ev === 'string' ? ev : (ev.data || ev);
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise(res => {
    const mid = ++id; pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await new Promise(r => ws.addEventListener('open', r));

  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
    return r?.result?.value;
  };

  await send('Page.enable');
  await send('Page.navigate', { url: TARGET });
  await sleep(2500);

  console.log('\n=== 1. 初始状态 ===');
  const init = await evaluate(`(async () => {
    const all = await getAllTx();
    return { tx: all.length, cats: (await dbGetAll('cats')).length, accs: (await dbGetAll('accounts')).length };
  })()`);
  console.log('  记录数:', init.tx, '| 分类:', init.cats, '| 账户:', init.accs);
  check('默认分类已初始化', init.cats >= 10, `(${init.cats} 个)`);
  check('默认账户已初始化', init.accs >= 3, `(${init.accs} 个)`);

  console.log('\n=== 2. 记 3 笔账（含收入/支出/转账）===');
  const created = await evaluate(`(async () => {
    const now = Date.now();
    const cats = await dbGetAll('cats');
    const food = cats.find(c => c.name && c.name.includes('餐'));
    const a1 = await addTx({ type: 'expense', amount: 3550,  catId: food ? food.id : '', accId: 'acc_wechat', merchant: '麦当劳', ts: now - 86400000 });
    const a2 = await addTx({ type: 'expense', amount: 880,   catId: '', accId: 'acc_alipay', merchant: '地铁', ts: now - 3600000 });
    const a3 = await addTx({ type: 'income',  amount: 1200000, catId: '', accId: 'acc_bank', merchant: '工资', ts: now });
    const all = await getAllTx();
    return {
      count: all.length,
      sumExpense: all.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0),
      sumIncome: all.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0),
      foodId: food ? food.id : '',
      rules: (await dbGetAll('rules')).length,
    };
  })()`);
  check('已写入 3 笔', created.count === 3, `(${created.count} 笔)`);
  check('支出合计 = 4430 分（¥44.30）', created.sumExpense === 4430, `(实际 ${created.sumExpense})`);
  check('收入合计 = 1200000 分（¥12000.00）', created.sumIncome === 1200000, `(实际 ${created.sumIncome})`);
  check('商户规则已学习', created.rules >= 1, `(${created.rules} 条)`);

  console.log('\n=== 3. 导出备份 ===');
  const backup = await evaluate(`(async () => {
    const d = await exportAll();
    window.__backup = d;
    return {
      app: d.app, version: d.version,
      tx: d.tx.length, cats: d.cats.length, accs: d.accounts.length,
      budgets: d.budgets.length, rules: d.rules.length, meta: d.meta.length,
      bytes: JSON.stringify(d).length,
    };
  })()`);
  console.log('  备份内容: tx=' + backup.tx, 'cats=' + backup.cats, 'accs=' + backup.accs,
              'budgets=' + backup.budgets, 'rules=' + backup.rules, 'meta=' + backup.meta,
              '| ' + backup.bytes + ' 字节');
  check('备份含全部 3 笔', backup.tx === 3);
  check('备份含分类', backup.cats >= 10);
  check('备份含商户规则', backup.rules >= 1);
  check('备份标记正确', backup.app === 'ledger' && backup.version === 1);

  console.log('\n=== 4. 格式自检（能否被 JSON 完整往返）===');
  const roundtrip = await evaluate(`(() => {
    const s = JSON.stringify(window.__backup);
    const back = JSON.parse(s);
    return {
      ok: back.tx.length === 3,
      first: back.tx[0] && { amount: back.tx[0].amount, merchant: back.tx[0].merchant, ts: back.tx[0].ts },
      sorted: back.tx.every(t => typeof t.amount === 'number' && typeof t.ts === 'number'),
    };
  })()`);
  check('JSON 往返无损', roundtrip.ok && roundtrip.sorted, `(首笔: ${JSON.stringify(roundtrip.first)})`);

  console.log('\n=== 5. 清空后恢复（模拟换手机）===');
  const restored = await evaluate(`(async () => {
    await importAll({ app:'ledger', version:1, tx:[], cats:[], accounts:[], budgets:[], rules:[], meta:[] }, 'replace');
    const empty = await getAllTx();
    await importAll(window.__backup, 'replace');
    const all = await getAllTx();
    return {
      emptyCount: empty.length,
      count: all.length,
      sumExpense: all.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0),
      hasMc: all.some(t => t.merchant === '麦当劳' && t.amount === 3550),
      cats: (await dbGetAll('cats')).length,
      accs: (await dbGetAll('accounts')).length,
      rules: (await dbGetAll('rules')).length,
      budgets: (await dbGetAll('budgets')).length,
    };
  })()`);
  check('清空生效', restored.emptyCount === 0, `(${restored.emptyCount} 笔)`);
  check('恢复后 3 笔齐全', restored.count === 3, `(${restored.count} 笔)`);
  check('金额未失真', restored.sumExpense === 4430, `(支出 ${restored.sumExpense} 分)`);
  check('商户字段保留', restored.hasMc === true);
  check('分类已恢复', restored.cats >= 10, `(${restored.cats} 个)`);
  check('账户已恢复', restored.accs >= 3, `(${restored.accs} 个)`);
  check('商户规则已恢复', restored.rules >= 1, `(${restored.rules} 条)`);

  console.log('\n=== 6. 重复导入不产生重复数据（merge 模式）===');
  const merged = await evaluate(`(async () => {
    await importAll(window.__backup, 'merge');
    const all = await getAllTx();
    return { count: all.length };
  })()`);
  check('合并导入不重复', merged.count === 3, `(${merged.count} 笔)`);

  console.log('\n=== 7. 界面渲染校验 ===');
  await send('Page.reload');
  await sleep(2200);
  const ui = await evaluate(`({
    title: document.title,
    tabs: document.querySelectorAll('.tab').length,
    hasAmount: /44\\.30|12,?000|¥/.test(document.body.innerText),
    text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 90)
  })`);
  check('页面正常渲染', ui.tabs >= 4 && ui.title === '记账', `(title=${ui.title}, tab=${ui.tabs})`);
  console.log('  首屏:', ui.text);

  console.log('\n=========================================');
  console.log(`  通过 ${pass} 项，失败 ${fail} 项`);
  console.log('=========================================');

  ws.close(); chrome.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常:', e.message); process.exit(1); });
