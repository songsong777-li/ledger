/**
 * 用 Chrome DevTools Protocol 驱动 headless Chrome 截图与交互测试
 * 不依赖任何第三方包
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9333;
const OUT = path.join(__dirname, '..', 'shots');
const URL_BASE = 'http://127.0.0.1:8765/';

if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getWsUrl() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await res.json();
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch (e) { /* retry */ }
    await sleep(250);
  }
  throw new Error('Chrome 未就绪');
}

let msgId = 0;
const pending = new Map();
let ws;

function send(method, params) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error('timeout ' + method)); }
    }, 20000);
  });
}

async function evaluate(expr, awaitPromise) {
  const r = await send('Runtime.evaluate', {
    expression: expr,
    awaitPromise: !!awaitPromise,
    returnByValue: true,
    userGesture: true,
  });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result?.value;
}

async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
  console.log('  📸', name + '.png');
}

async function main() {
  const chrome = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    '--user-data-dir=' + path.join(require('os').tmpdir(), 'cdp-profile-' + Date.now()),
    '--no-first-run',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-color-profile=srgb',
    'about:blank',
  ], { stdio: 'ignore' });

  const wsUrl = await getWsUrl();
  ws = new WebSocket(wsUrl);

  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    }
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
  });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

  // 深色/浅色由 media 决定，这里强制浅色
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: 'light' }],
  });

  console.log('\n▶ 打开首页（空态）');
  await send('Page.navigate', { url: URL_BASE });
  await sleep(1800);
  await shot('01-home-empty');

  // 收集控制台错误
  const errs = await evaluate(`window.__errs || []`);
  console.log('  页面错误:', errs.length ? errs : '无');

  console.log('\n▶ 写入测试数据');
  const seedCode = `(async () => {
    const cats = S.cats, accs = S.accounts;
    const find = n => cats.find(c => c.name === n)?.id || '';
    const now = Date.now();
    const D = 86400000;
    const data = [
      ['expense', 3250, '餐饮', 'acc_wechat', '美团外卖', now - 3600000*2],
      ['expense', 990, '餐饮', 'acc_alipay', '瑞幸咖啡', now - 3600000*5],
      ['expense', 1860, '交通', 'acc_alipay', '滴滴出行', now - 3600000*8],
      ['expense', 39900, '购物', 'acc_bank', '京东商城', now - D*1],
      ['expense', 21850, '水电', 'acc_alipay', '国家电网', now - D*1.5],
      ['expense', 6800, '娱乐', 'acc_wechat', '万达影城', now - D*2],
      ['expense', 12800, '餐饮', 'acc_wechat', '海底捞', now - D*3],
      ['expense', 4500, '交通', 'acc_alipay', '地铁', now - D*4],
      ['expense', 25800, '居家', 'acc_bank', '宜家家居', now - D*5],
      ['expense', 3800, '餐饮', 'acc_wechat', '星巴克', now - D*6],
      ['expense', 15800, '购物', 'acc_alipay', '天猫超市', now - D*8],
      ['expense', 6600, '医疗', 'acc_wechat', '大药房', now - D*9],
      ['income', 1500000, '工资', 'acc_bank', '公司代发', now - D*7],
      ['income', 20000, '红包', 'acc_wechat', '张三', now - D*10],
    ];
    for (const [type, amount, catName, accId, merchant, ts] of data) {
      await addTx({ type, amount, catId: find(catName), accId, merchant, ts, source: 'manual' });
    }
    await refreshAll();
    return 'seeded ' + data.length;
  })()`;
  console.log(' ', await evaluate(seedCode, true));
  await sleep(900);
  await shot('02-home-list');

  console.log('\n▶ 记一笔');
  await evaluate(`openEditor(null)`);
  await sleep(600);
  // 点几个数字键
  await evaluate(`
    ['2','5','.','5','0'].forEach(k => {
      document.querySelector('#edKeypad [data-k="'+k+'"]')?.click();
    });
    document.querySelector('#edCats .cat-cell')?.click();
  `);
  await sleep(400);
  await shot('03-editor');

  console.log('\n▶ 关闭编辑器，进入统计');
  await evaluate(`closeAllSheets()`);
  await sleep(300);
  await evaluate(`document.querySelector('.tab[data-page="stats"]').click()`);
  await sleep(1200);
  await shot('04-stats-top');
  // 滚到底看排行
  await evaluate(`document.querySelector('#page-stats').scrollTop = 600`);
  await sleep(500);
  await shot('05-stats-rank');

  console.log('\n▶ 预算');
  await evaluate(`document.querySelector('.tab[data-page="budget"]').click()`);
  await sleep(900);
  await shot('06-budget');

  console.log('\n▶ 我的');
  await evaluate(`document.querySelector('.tab[data-page="mine"]').click()`);
  await sleep(900);
  await shot('07-mine');

  console.log('\n▶ 粘贴识别');
  await evaluate(`openParse('【招商银行】您账户1234于11月30日10:30在星巴克消费人民币38.00元')`);
  await sleep(500);
  await evaluate(`doParse()`);
  await sleep(900);
  await shot('08-parse');

  console.log('\n▶ 暗色模式');
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: 'dark' }],
  });
  await evaluate(`closeAllSheets()`);
  await evaluate(`document.querySelector('.tab[data-page="home"]').click()`);
  await sleep(800);
  await shot('09-home-dark');
  await evaluate(`document.querySelector('.tab[data-page="stats"]').click()`);
  await sleep(1000);
  await shot('10-stats-dark');

  console.log('\n▶ 控制台错误检查');
  const errs2 = await evaluate(`(window.__errs||[]).slice(0,10)`);
  console.log('  错误:', errs2.length ? errs2 : '无');

  ws.close();
  chrome.kill();
  await sleep(300);
  process.exit(0);
}

main().catch(async e => {
  console.error('FAILED:', e.message);
  try { ws && ws.close(); } catch (_) {}
  process.exit(1);
});
