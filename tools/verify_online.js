// 验证线上 https 链接：页面渲染 + Service Worker 注册 + 控制台错误
// Node 22 内置全局 WebSocket，无需第三方包
const http = require('http');

const TARGET = process.argv[2] || 'http://127.0.0.1:8765/';
const PORT = 9300 + Math.floor(Math.random() * 90);  // 别占死端口：本机别的软件可能用 9333
const { spawn } = require('child_process');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function httpJson(path) {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${PORT}${path}`, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

(async () => {
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    `--remote-debugging-port=${PORT}`,
    '--user-data-dir=C:/Users/李劲松/WorkBuddy/记账软件/.tmp-profile',
    'about:blank'
  ], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await httpJson('/json/list');
      const page = list.find(t => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch (e) {}
    await sleep(250);
  }
  if (!wsUrl) { console.log('FAIL: Chrome 未就绪'); chrome.kill(); process.exit(1); }

  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const logs = [];

  ws.addEventListener('message', ev => {
    const raw = typeof ev === 'string' ? ev : (ev.data || ev);
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      logs.push('console.error: ' + (m.params.args || []).map(a => a.value || a.description || '').join(' '));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      logs.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    }
  });

  const send = (method, params = {}) => new Promise(res => {
    const mid = ++id;
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });

  await new Promise(r => ws.addEventListener('open', r));
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: TARGET });
  await sleep(4000);

  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    return r?.result?.value;
  };

  const info = await evalJs(`(async () => {
    const out = {};
    out.title = document.title;
    out.tabs = document.querySelectorAll('.tabbar .tab, .tab').length;
    out.text = (document.body.innerText || '').slice(0, 120).replace(/\\s+/g, ' ');
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      out.sw = regs.length;
      out.scope = regs[0]?.scope || '';
      if (!regs.length) {
        try { await navigator.serviceWorker.register('sw.js'); out.swAfter = (await navigator.serviceWorker.getRegistrations()).length; }
        catch (e) { out.swErr = e.message; }
      }
    } else out.sw = 'unsupported';
    // 缓存清单
    try {
      const keys = await caches.keys();
      out.caches = keys;
      let n = 0;
      for (const k of keys) { const c = await caches.open(k); n += (await c.keys()).length; }
      out.cached = n;
    } catch (e) { out.cached = 'err:' + e.message; }
    out.secure = window.isSecureContext;
    return out;
  })()`);

  console.log('URL      :', TARGET);
  console.log('title    :', info?.title);
  console.log('secure   :', info?.secure);
  console.log('tab 数量  :', info?.tabs);
  console.log('SW 注册  :', info?.sw, info?.swAfter !== undefined ? ('-> 手动注册后 ' + info.swAfter) : '', info?.swErr ? ('err=' + info.swErr) : '');
  console.log('SW scope :', info?.scope || '(无)');
  console.log('离线缓存 :', info?.cached, '条 |', (info?.caches || []).join(','));
  console.log('首屏文本  :', info?.text);
  console.log('JS 错误  :', logs.length ? logs.join(' | ') : '无');

  if (process.env.SHOT_OUT) {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    require('fs').writeFileSync(process.env.SHOT_OUT, Buffer.from(r.data, 'base64'));
    console.log('截图     :', process.env.SHOT_OUT);
  }

  // 断网测试：验证 Service Worker 真能离线启动
  if (process.env.OFFLINE_TEST === '1') {
    await send('Network.enable');
    await send('Network.emulateNetworkConditions', {
      offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0
    });
    await sleep(500);
    await send('Page.reload', { ignoreCache: false });
    await sleep(3000);
    const off = await evalJs(`({
      title: document.title,
      tabs: document.querySelectorAll('.tab').length,
      text: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 60),
      online: navigator.onLine
    })`);
    console.log('--- 断网重载 ---');
    console.log('  navigator.onLine :', off?.online);
    console.log('  title            :', off?.title);
    console.log('  tab 数量          :', off?.tabs);
    console.log('  首屏文本          :', off?.text);
    console.log('  离线启动          :', (off?.tabs >= 4 && off?.title) ? '成功 ✅' : '失败 ❌');
  }

  ws.close();
  chrome.kill();
  process.exit(0);
})();
