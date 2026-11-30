/**
 * 查询独立浏览器窗口里的 GitHub 登录状态
 * 用法：node tools/gh_status.js [目标URL]
 *   带 URL 参数时会导航到该地址（仅已登录时导航）
 */
const http = require('http');

const PORT = 9444;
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

(async () => {
  let wsUrl = null;
  for (let i = 0; i < 10; i++) {
    try {
      const list = await httpJson('/json/list');
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch (e) {}
    await sleep(300);
  }
  if (!wsUrl) { console.log('NO_BROWSER'); process.exit(2); }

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
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    return r?.result?.value;
  };

  const target = process.argv[2];
  if (target) {
    await send('Page.enable');
    await send('Page.navigate', { url: target });
    await sleep(2500);
  }

  const info = await evaluate(`(async () => {
    const meta = document.querySelector('meta[name="user-login"]');
    const login = meta ? meta.getAttribute('content') : '';
    return {
      url: location.href,
      title: document.title,
      login: login || '',
      loggedIn: !!login,
      hasSignInForm: !!document.querySelector('input[name="login"]'),
      bodyStart: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 160),
    };
  })()`);

  console.log('URL      :', info.url);
  console.log('TITLE    :', info.title);
  console.log('已登录   :', info.loggedIn ? ('是 → ' + info.login) : '否');
  if (!info.loggedIn) console.log('页面内容 :', info.bodyStart);

  ws.close();
  process.exit(info.loggedIn ? 0 : 1);
})().catch(e => { console.log('ERR', e.message); process.exit(3); });
