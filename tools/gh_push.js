// 用 GitHub REST API 推送静态文件（绕过被阻断的 git 协议）
// 用法: GH_TOKEN=xxx node tools/gh_push.js <owner> <repo> <dir> [branch]
const fs = require('fs');
const path = require('path');

const [owner, repo, dir] = process.argv.slice(2);
const branch = process.argv[5] || 'main';
const token = process.env.GH_TOKEN;
if (!owner || !repo || !dir || !token) {
  console.error('用法: GH_TOKEN=xxx node tools/gh_push.js <owner> <repo> <dir> [branch]');
  process.exit(1);
}

const API = 'https://api.github.com';
const SKIP = new Set(['.git', 'node_modules', 'shots']);

async function api(method, url, body) {
  const res = await fetch(API + url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'ledger-deploy',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { /* 非 JSON */ }
  if (!res.ok) {
    const msg = json && (json.message || JSON.stringify(json.errors)) || text.slice(0, 200);
    throw new Error(`${method} ${url} -> ${res.status} ${msg}`);
  }
  return json;
}

function walk(base, rel = '') {
  const out = [];
  for (const name of fs.readdirSync(path.join(base, rel))) {
    if (SKIP.has(name)) continue;
    const relPath = rel ? `${rel}/${name}` : name;
    const abs = path.join(base, relPath);
    const st = fs.statSync(abs);
    if (st.isDirectory()) out.push(...walk(base, relPath));
    else out.push(relPath);
  }
  return out;
}

(async () => {
  const files = walk(dir);
  console.log(`文件数: ${files.length}`);

  // 1. 上传 blob
  const tree = [];
  for (const f of files) {
    const abs = path.join(dir, f);
    const b64 = fs.readFileSync(abs).toString('base64');
    const blob = await api('POST', `/repos/${owner}/${repo}/git/blobs`, {
      content: b64,
      encoding: 'base64',
    });
    tree.push({ path: f.replace(/\\/g, '/'), mode: '100644', type: 'blob', sha: blob.sha });
    console.log(`  blob ${f} -> ${blob.sha.slice(0, 8)}`);
  }

  // 2. 建 tree
  const newTree = await api('POST', `/repos/${owner}/${repo}/git/trees`, { tree });
  console.log(`tree -> ${newTree.sha.slice(0, 8)}`);

  // 3. 建 commit（无父提交）
  const commit = await api('POST', `/repos/${owner}/${repo}/git/commits`, {
    message: 'feat: 离线优先记账 PWA',
    tree: newTree.sha,
    parents: [],
  });
  console.log(`commit -> ${commit.sha.slice(0, 8)}`);

  // 4. 建/更新 分支引用
  try {
    await api('POST', `/repos/${owner}/${repo}/git/refs`, {
      ref: `refs/heads/${branch}`,
      sha: commit.sha,
    });
    console.log(`ref refs/heads/${branch} 已创建`);
  } catch (e) {
    await api('PATCH', `/repos/${owner}/${repo}/git/refs/heads/${branch}`, {
      sha: commit.sha,
      force: true,
    });
    console.log(`ref refs/heads/${branch} 已更新`);
  }

  console.log('完成');
})().catch(err => {
  console.error('失败:', err.message);
  process.exit(1);
});
