/**
 * URL 直达入账测试（给快捷指令用的那条路）
 * 覆盖：?text= / ?text=&auto=1 / ?b64= / #text= / 含 % 的文本 / 刷新不重复入账 / 自动入账开关
 * 用法: node tools/test_url.js
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const HTTP_PORT = 8766;
const CDP_PORT = 9300 + Math.floor(Math.random() * 90);
// 传第二个参数可以对线上跑：node tools/test_url.js https://xxx/ledger/
const REMOTE = process.argv[2] || '';
const BASE = REMOTE || `http://127.0.0.1:${HTTP_PORT}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};

function startServer() {
  return new Promise(res => {
    const srv = http.createServer((req, rsp) => {
      let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
      if (p === '/' || p.endsWith('/')) p += 'index.html';
      const file = path.join(ROOT, p);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        rsp.writeHead(404); rsp.end('nf'); return;
      }
      rsp.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(rsp);
    });
    srv.listen(HTTP_PORT, '127.0.0.1', () => res(srv));
  });
}

function httpJson(p) {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${CDP_PORT}${p}`, r => {
      let d = ''; r.on('data', c => d += c);
      r.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅', name, detail === undefined ? '' : detail); }
  else { fail++; console.log('  ❌', name, detail === undefined ? '' : detail); }
}

const SMS = '【招商银行】您账户1234于11月30日10:30在星巴克消费人民币38.00元，余额1000.00元';

(async () => {
  const srv = REMOTE ? { close() {} } : await startServer();

  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    `--remote-debugging-port=${CDP_PORT}`,
    '--user-data-dir=' + path.join(os.tmpdir(), 'urltest-' + Date.now()),
    'about:blank',
  ], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await httpJson('/json/list');
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch (e) { /* retry */ }
    await sleep(250);
  }
  if (!wsUrl) { console.log('FAIL: Chrome 未就绪'); chrome.kill(); srv.close(); process.exit(1); }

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

  const errors = [];
  ws.addEventListener('message', ev => {
    const raw = typeof ev === 'string' ? ev : (ev.data || ev);
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params?.exceptionDetails?.exception?.description || 'exception');
    }
  });

  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
    return r?.result?.value;
  };

  await send('Runtime.enable');
  await send('Page.enable');

  const nav = async (url, wait = 2200) => {
    await send('Page.navigate', { url });
    await sleep(wait);
  };

  const state = () => ev(`(async () => {
    const tx = await dbGetAll('tx');
    return {
      n: tx.length,
      last: tx.length ? { amt: tx[tx.length-1].amount, m: tx[tx.length-1].merchant, t: tx[tx.length-1].type } : null,
      search: location.search,
      hash: location.hash,
      sheet: document.querySelector('#sheetParse').classList.contains('show'),
      parsed: (typeof S !== 'undefined' && S.parsed) ? S.parsed.length : -1,
      items: document.querySelectorAll('#psResult .parse-item').length,
    };
  })()`);

  const enc = s => encodeURIComponent(s);
  const b64 = s => Buffer.from(s, 'utf8').toString('base64');

  console.log(`\n=== URL 直达入账（${BASE}） ===`);

  // 1. 只识别、不入账
  await nav(BASE + '?text=' + enc(SMS));
  let st = await state();
  check('无 auto：弹出识别面板', st.sheet === true);
  check('无 auto：识别到 1 笔', st.parsed === 1 && st.items === 1, `parsed=${st.parsed} items=${st.items}`);
  check('无 auto：没有偷偷入账', st.n === 0, `n=${st.n}`);
  check('处理后地址栏已清空', st.search === '', `search="${st.search}"`);

  // 2. auto=1 直接入账
  await nav(BASE + '?text=' + enc(SMS) + '&auto=1');
  st = await state();
  check('auto=1：直接入账 1 笔', st.n === 1, `n=${st.n}`);
  check('auto=1：金额 38.00 元', st.last && st.last.amt === 3800, st.last ? `${st.last.amt}分` : 'null');
  check('auto=1：方向为支出', st.last && st.last.t === 'expense', st.last && st.last.t);
  check('auto=1：商户取到星巴克', !!st.last && /星巴克/.test(st.last.m || ''), st.last && st.last.m);
  check('auto=1：不弹面板', st.sheet === false);

  // 3. 刷新不重复入账（参数已在第 2 步被抹掉，刷新不该再记一笔）
  await send('Page.reload');
  await sleep(2000);
  st = await state();
  check('刷新不会重复入账', st.n === 1, `n=${st.n}`);

  // 4. 文本里带 % 不会炸（老版本在这里会 URIError）
  const pct = '【微信支付】你已成功支付25.50元，收款方：美团外卖 满100%返10';
  errors.length = 0;
  await nav(BASE + '?text=' + enc(pct) + '&auto=1');
  st = await state();
  check('含 % 的文本能正常解析入账', st.n === 2, `n=${st.n}`);
  check('含 % 的文本无 JS 异常', errors.length === 0, errors.join(' | '));
  check('含 % 的文本金额 25.50', st.last && st.last.amt === 2550, st.last && `${st.last.amt}分`);

  // 5. b64 传参（原始 base64 里含 + 和 /，最容易被 URL 搞坏）
  await nav(BASE + '?b64=' + b64(SMS) + '&auto=1');
  st = await state();
  check('b64 传参可入账', st.n === 3, `n=${st.n}`);
  check('b64 中文未乱码（商户=星巴克）', st.last && /星巴克/.test(st.last.m || ''), st.last && st.last.m);

  // 6. # 后传参
  await nav(BASE + '#text=' + enc(SMS) + '&auto=1');
  st = await state();
  check('# 传参可入账', st.n === 4, `n=${st.n}`);
  check('# 传参后 hash 已清空', st.hash === '', `hash="${st.hash}"`);

  // 7. 自动入账开关（meta）生效：不带 auto 也直接入账
  await ev(`metaSet('autoApply', true)`);
  await nav(BASE + '?text=' + enc(SMS));
  st = await state();
  check('打开"直接入账"开关后，不带 auto 也直接入账', st.n === 5, `n=${st.n}`);
  await ev(`metaSet('autoApply', false)`);

  // 8. 认不出来的内容：不要静默，弹面板让人看
  await nav(BASE + '?text=' + enc('【顺丰速运】您的快递已到菜鸟驿站，取件码8-2-1234') + '&auto=1');
  st = await state();
  check('认不出账目时不入账', st.n === 5, `n=${st.n}`);
  check('认不出账目时把原文摆出来', st.sheet === true);

  // 9. 全程零 JS 异常
  check('全程无未捕获异常', errors.length === 0, errors.join(' | '));

  console.log(`\n=== 结果: ${pass}/${pass + fail} 通过, ${fail} 失败 ===\n`);

  ws.close();
  chrome.kill();
  srv.close();
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('测试崩溃:', e.message);
  process.exit(1);
});
