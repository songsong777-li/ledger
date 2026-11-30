# 部署记录与维护手册（GitHub Pages）

> ✅ **已上线**
> **https://songsong777-li.github.io/ledger/**
>
> 仓库：`songsong777-li/ledger`（Public） · 发布分支：`main` + `/ (root)`
> GitHub 账号：`songsong777-li`（id 222543419）

为什么必须用固定域名：iPhone 上 PWA 的数据按 **origin（域名）** 隔离。
用临时隧道或临时预览链接记账，域名一换，旧账本在新域名下就"消失"了。
`*.github.io` 是永久域名，所以这里的账目可以长期累积。

---

## 一、线上验证结果（2026-11-30 实测）

用真实浏览器连线上地址跑完整检查：

| 检查项 | 结果 |
|---|---|
| HTTPS 安全上下文 | ✅ `isSecureContext = true` |
| 页面渲染 | ✅ 5 个 Tab 正常，标题「记账」 |
| Service Worker | ✅ 注册成功，scope = `/ledger/` |
| 离线缓存 | ✅ 10 个资源写入（`ledger-static-v1.0.5`） |
| **断网后重载** | ✅ 成功（掐断网络后仍完整加载） |
| 控制台 JS 错误 | 无 |

---

## 二、以后改代码怎么更新线上

⚠️ **这台机器上 `git push` 是走不通的**（已实测）：
- 直连 `github.com` → TLS 被重置（`schannel: server closed abruptly`）
- 走代理 → `CONNECT tunnel failed, response 502`
- 只有 `api.github.com` 通

所以更新走 **GitHub REST API**，用仓库里的脚本：

```bash
cd "C:/Users/李劲松/WorkBuddy/记账软件"

# 1. 把最新代码同步到发布目录
rm -rf "C:/Users/李劲松/WorkBuddy/gh-upload"/* "C:/Users/李劲松/WorkBuddy/gh-upload"/.nojekyll
cp -r index.html manifest.webmanifest sw.js css js icons "C:/Users/李劲松/WorkBuddy/gh-upload/"
printf '' > "C:/Users/李劲松/WorkBuddy/gh-upload/.nojekyll"

# 2. 用 token 推送（token 只在环境变量里，不落盘）
GH_TOKEN=你的token node tools/gh_push.js songsong777-li ledger "C:/Users/李劲松/WorkBuddy/gh-upload" main
```

`tools/gh_push.js` 做的事：逐个文件建 blob → 建 tree → 建 commit → 强制更新 `main`。
推送后 Pages 会在 30～60 秒内自动重建，**地址和数据都不受影响**。

**改了样式或 JS，务必把 `sw.js` 里的 `VERSION` 加一**（当前 `v1.0.5`），
否则手机会一直吃旧缓存看不到更新。

> 脚本踩过的坑（已处理）：空仓库调 `git/blobs` 会返回 `409 Git Repository is empty`。
> 现在仓库已有首个提交，不会再遇到；若哪天新建别的仓库，先用
> `PUT /repos/{owner}/{repo}/contents/README.md` 造一个初始提交即可。

---

## 三、备用手法：网页上传（不依赖本地环境）

1. 打开 https://github.com/songsong777-li/ledger
2. 点 **Add file → Upload files**，把 `gh-upload` 里的内容全选拖进去
3. Commit changes
4. 等 1 分钟，Pages 自动重建

> 若 `.nojekyll` 没拖上去（Windows 默认隐藏点文件）：**Add file → Create new file**，
> 文件名填 `.nojekyll`，内容留空，提交即可。

---

## 四、手机安装（Safari，3 步）

1. **Safari** 打开 https://songsong777-li.github.io/ledger/ （不要用微信内置浏览器）
2. 底部 **分享** → **添加到主屏幕**
3. 确认「**以网页 App 打开**」是 **开启** 状态 → 添加

这个开关必须开着：它让存储独立，不会被 Safari 的 7 天清缓存策略清掉。

---

## 五、常见问题

**Q：手机打开是 404？**
等 1～2 分钟。还不行：仓库 → Settings → Pages，确认是 `main` + `/ (root)`。

**Q：打开后显示源码文本？**
文件被放进了子文件夹。仓库根目录必须直接看到 `index.html`。

**Q：加到主屏后白屏？**
先在 Safari 里正常访问一次让缓存写入，再重新添加到主屏。

**Q：想换手机 / 换域名？**
应用内「我的 → 导出备份」存 JSON，新设备导入即可。**每周做一次**，这是唯一迁移手段。

**Q：数据存在哪？**
只存在手机浏览器的 IndexedDB 里，仓库里只有程序代码，没有任何账目。代码公开无隐私风险。

---

## 六、当初的首次部署步骤（留档）

1. `POST /user/repos` 建仓库 `ledger`（Public，不 auto_init）
2. `PUT /contents/README.md` 造初始提交（空仓库不能直接建 blob）
3. `node tools/gh_push.js` 推全部 13 个文件
4. `POST /repos/{owner}/{repo}/pages`，`source = {branch: main, path: /}`
5. 轮询 `GET /pages` 直到 `status = built`（本次约 20 秒）
