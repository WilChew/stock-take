# 多门店盘点（Stock Take）轻量级 Web 应用

极简 **3 文件方案**，直接将数据写入 Google Sheets，支持免费托管到 GitHub Pages 或 Cloudflare Pages。

## 文件说明

| 文件 | 作用 |
| :--- | :--- |
| `index.html` | 单文件前端应用（已合并 HTML + CSS + JavaScript），手机/电脑双模式扫码 |
| `Code.gs` | Google Apps Script 后端，接收扫码数据并按分行自动创建工作表（Tab）写入 |
| `README.md` | 部署与使用说明 |

---

## 第一步：在 Google Sheets 部署 `Code.gs` 并获取 Web App URL

1. 新建一个 Google Sheets 表格（例如命名为 `Stock Take 2026`）。
2. 点击顶部菜单 **扩展程序（Extensions）→ Apps Script**。
3. 清空默认代码，将本目录的 `Code.gs` 全部内容粘贴进去，按 `Ctrl + S`（Mac 为 `Cmd + S`）保存。
4. 点击右上角 **部署（Deploy）→ 新建部署（New deployment）**。
5. 点击左侧齿轮图标，选择类型 **Web 应用（Web app）**：
   - **说明**：可填 `Stock Take v1`
   - **执行身份（Execute as）**：选择 **我（Me）**
   - **谁可以访问（Who has access）**：选择 **所有人（Anyone）**
6. 点击 **部署**，首次部署需要点击「授予权限」→ 选择你的 Google 账号 → 若提示未验证应用，点击「高级 → 转至……（不安全）」→ 允许。
7. 复制生成的 **Web 应用网址**（以 `/exec` 结尾）。
8. **验证是否成功**：直接在浏览器打开这个 `/exec` 网址，如果页面显示：
   ```json
   {"status":"ok","message":"Stock Take Web App is running."}
   ```
   说明后端已经部署成功！

> **提示（可选）：不同 Branch 写入完全独立的 Google Sheets 文件**
> - 默认模式下，所有分行会自动在**同一个** Google Sheets 文件内按 `branch` 名称创建不同的工作表（Tab），零配置、最省心。
> - 如果以后需要让某家门店单独写入另一份 Google Sheets 文件，只需打开 `Code.gs`，在顶部的 `BRANCH_SPREADSHEET_MAP` 中填入 `{ 'Penang': '该表格的ID' }`，然后重新部署新版本即可。

---

## 第二步：把 Web App URL 填入 `index.html`

1. 用记事本或 VS Code 打开 `index.html`。
2. 找到顶部的 `CONFIG` 配置区：
   ```javascript
   const CONFIG = {
     // 部署 Code.gs 后得到的 Web App URL（以 /exec 结尾）
     APPS_SCRIPT_URL: 'YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL',

     // 首页未带 ?branch= 参数时显示的预设分行下拉列表（可自由增删）
     PRESET_BRANCHES: ['Penang', 'KL01', 'JB01'],
     ...
   ```
3. 将 `YOUR_GOOGLE_APPS_SCRIPT_WEB_APP_URL` 替换成你刚刚复制的 `/exec` 网址。
4. 根据实际需要修改 `PRESET_BRANCHES`（也可以不改，首页依然支持手动输入任意新分行名）。
5. 保存 `index.html`。

---

## 第三步：免费部署前端（必须使用 HTTPS 才能调用手机摄像头）

### 方式 A：GitHub Pages（推荐）
1. 登录 GitHub，新建一个 Public 仓库（例如 `stock-take`）。
2. 点击 **Add file → Upload files**，上传 `index.html`（也可以把 `Code.gs`、`README.md` 一起传上去方便备份）。
3. 进入仓库 **Settings → Pages**：
   - **Branch** 选择 `main`（文件夹选 `/ (root)`），点击 **Save**。
4. 等待 1~2 分钟，刷新页面即可看到你的 HTTPS 链接，例如：
   `https://你的用户名.github.io/stock-take/`

### 方式 B：Cloudflare Pages
1. 登录 Cloudflare Dashboard → **Workers & Pages → Create → Pages → Upload assets**。
2. 给项目起个名字（例如 `stock-take`），直接拖入包含 `index.html` 的文件夹并点击 **Deploy site**。
3. 几秒钟即可获得 HTTPS 链接，例如：
   `https://stock-take.pages.dev/`

---

## 第四步：生成并分发各分行的固定链接

只需要在部署好的网址后面加上 `?branch=分行名`，例如：

- `https://你的域名/?branch=Penang`
- `https://你的域名/?branch=KL01`
- `https://你的域名/?branch=JB01`

也可以直接打开不带参数的首页，使用内置的 **「选择或创建分行链接」** 工具一键生成并复制各门店的专属链接（甚至可以做成二维码贴在门店或发到工作群）。

店员打开专属链接后：
1. 顶部会锁定显示所属分行（不可误改）。
2. 先选择或输入 **Round（第几轮）**，会自动保存在手机/电脑本地，刷新不用重填。
3. 使用 **手机摄像头扫码** 或 **USB/蓝牙扫码枪 + 手动输入** 开始盘点。

---

## 常见问题排查

1. **手机点击「开启摄像头扫码」提示无法开启？**
   - 必须通过 **HTTPS** 链接访问（直接双击本地打开的 `file://` 或 `http://` 会被浏览器拦截摄像头）。
   - 确认浏览器已授予摄像头权限。
2. **修改了 `Code.gs` 后前端没有生效？**
   - 在 Apps Script 页面，必须点击 **部署 → 管理部署 → 编辑（铅笔图标）→ 版本选择「新版本」→ 部署**，改动才会生效（URL 保持不变）。
3. **带 `0` 开头的条码（例如 `001234567890`）会丢掉前导零吗？**
   - 不会。`Code.gs` 在新建表头时已将 `D:D` 列设置为纯文本格式，且每次写入条码前都会对目标单元格执行 `setNumberFormat('@')`。
4. **现场网络抖动导致某条记录显示「❌ 失败」怎么办？**
   - 底部「最近扫码记录」会保留原始时间和条码，直接点击该条记录右侧的 **「重试」** 按钮即可重新上传。
