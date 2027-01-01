# Pi Rover 浏览器扩展 — 真实浏览器功能验证手册（通用）

如何在**真实 Chrome + 真实加载的 MV3 扩展**下验证 Pi Rover 的**任意功能**：
页面 UI 交互、IndexedDB 读写、`chrome.*` API、port/SW 通信、文件下载、manifest/构建产物。

本手册不绑定某个具体功能。核心是一套可复用的测试 harness（见第 8 节与技能内的
[`../scripts/e2e-harness.mjs`](../scripts/e2e-harness.mjs)），你只需要为新功能编写一个
**场景配置**（启动前种子数据 + 打开页面 + 操作 + 断言）。文末附录 A 是已跑通的「会话导出」
参考场景（可运行版本：[`../scripts/example-export-scenario.mjs`](../scripts/example-export-scenario.mjs)
与自包含脚本 [`../scripts/self-contained-smoke.mjs`](../scripts/self-contained-smoke.mjs)）。

> 路径说明：本手册最初写在 `/tmp`，文中部分命令以 `/tmp/rover-*.mjs` 举例；技能内的权威副本在
> `../scripts/`，且 harness 默认按自身位置推导 `<repo>/apps/extension/dist/chromium`，不再依赖 `/tmp`。

---

## 1. 什么时候用它 / 不用它

**适合：**
- 验证扩展页面（sidepanel / options / content script 注入页）的真实渲染与点击；
- 验证 IndexedDB（`pi_browser_extension`）、`chrome.storage`、port 消息、service worker 生命周期；
- 验证真实文件下载、剪贴板、`chrome.tabs/scripting/debugger` 等 API 的实际行为；
- 构建产物（`apps/extension/dist/chromium`）的端到端冒烟，作为 node 环境 vitest 的补充。

**不适合（继续用 vitest 单测）：**
- 纯函数/序列化/匹配/归一化逻辑——`apps/extension/test/*.test.ts` 更快更确定；
- 网络协议细节、MCP/HTTP client——用 mock server；
- 跨浏览器矩阵与 CI 长跑——本手册是本地有头冒烟方案。

**自动化覆盖不到的：** 真正的 Chrome 侧边栏开合（原生容器 UI）、`chrome://` 页面、
系统「另存为」对话框、扩展安装弹窗。这些只能人工或借助专门的 Chrome 测试基建。

---

## 2. 总体模型

```
Puppeteer (Node)
  └─ Chrome for Testing 131（独立 user-data-dir，--load-extension=apps/extension/dist/chromium）
       ├─ Service Worker（扩展后台，CDP target 可连）
       ├─ chrome-extension://<id>/options.html     （普通标签页，可自动化）
       ├─ chrome-extension://<id>/sidepanel.html  （当普通标签页打开，可自动化）
       └─ 任意 http(s) 页面（验证 content script / browser tools 时打开）
```

关键简化：**sidepanel 页面可以脱离侧边栏容器，作为普通标签页打开**。它加载的是同一个
`sidepanel.html`、同一套 React 与 port 自动重连逻辑；唯一差别是外层容器尺寸/开合由 Chrome 管。
因此绝大多数 sidepanel 功能都能在标签页里自动化，再用固定视口（如 420×800）模拟窄面板。

测试数据策略：**优先直接写存储（IndexedDB / chrome.storage）构造前置状态，而不是驱动真实模型**。
这样测试确定、快速、离线可跑；模型相关逻辑由单测和少量录制/ mock 覆盖。

---

## 3. 环境准备（本机已验证的版本事实）

- 系统 `/usr/bin/google-chrome` = **145**：命令行 `--load-extension` 已失效（启动后没有
  `service-worker.js` target），CDP `Extensions.loadUnpacked` 返回 `Method not available`。
  **不要用系统 Chrome 145 跑本方案。**
- 可用的 Chrome for Testing（支持 `--load-extension`，本机已有）：
  ```
  ~/.cache/puppeteer/chrome/linux-131.0.6778.204/chrome-linux64/chrome
  ```
  缺失时安装：
  ```bash
  npx -y @puppeteer/browsers install chrome@131 --path ~/.cache/puppeteer
  ```
  > 新版本 Chrome for Testing 对 `--load-extension` 的支持以 puppeteer 官方推荐版本为准；
  > 131 是本机验证可用的版本。
- 驱动库 `puppeteer-core`（不自带 Chromium）。本仓库未依赖它，三种获取方式任选：
  1. 借用本机其他仓库的安装（本次用的）：
     `/home/jianxin_yang/Workspaces/Github/langchainjs/node_modules/puppeteer-core`（v22.14.0）；
  2. 在临时目录 `npm i puppeteer-core@22`；
  3. 用 `npm i puppeteer`（会下载匹配的 Chrome，注意它默认的 Chrome 版本与扩展开关兼容性）。
- 受限/容器环境加 `--no-sandbox`（否则 `No usable sandbox!` FATAL）。
- 被测产物：
  ```bash
  pnpm build:chromium           # 产出 apps/extension/dist/chromium（改代码后必须重新 build）
  ```
- 扩展关键标识（来自 `apps/extension/src/background/conversation-store.ts`、`apps/extension/manifest/`）：
  - IndexedDB 库名 `pi_browser_extension`，store `conversations`，keyPath `id`；
  - 页面 `options.html`（`options_ui.open_in_tab: true`）、`sidepanel.html`；
  - 后台入口 `service-worker.js`；
  - 权限：`storage,tabs,activeTab,windows,scripting,alarms,notifications,sidePanel,debugger`。

---

## 4. 标准测试生命周期（任何场景都按这 6 步）

1. **构建产物**：`pnpm build:chromium`（测试跑的是 `apps/extension/dist/`，不是 src/）。
2. **启动隔离 Chrome**：临时 `userDataDir` + `--load-extension` + 远程调试（puppeteer 自动）。
3. **定位扩展 ID 与 Service Worker**：CDP `Target.getTargets` 找 `service-worker.js`，
   从 URL 取 host 得到 `extId`；需要直接执行后台代码时可连 SW target（见 6.4）。
4. **建立前置状态**：打开扩展 origin 页面后，用 `page.evaluate` 写 IndexedDB /
   `chrome.storage.local`，或通过 SW 的 port 发消息（见 6.3）。
5. **执行场景**：打开目标页面（options/sidepanel/http 页），用 Puppeteer 选择器与
   `evaluate` 做点击/输入/等待；下载用 CDP 定向到临时目录。
6. **断言与清理**：读 DOM/存储/下载文件断言；`browser.close()` 后删除临时 profile。

每个场景必须**自包含、可重复**：用独立临时 profile（互不污染）、固定/唯一的种子 ID、
测试结束清理自己写入的数据（或直接整体删除 profile）。

---

## 5. 启动与扩展定位（通用模板）

```js
import puppeteer from "puppeteer-core";

const browser = await puppeteer.launch({
  executablePath: process.env.ROVER_CHROME ?? "<chrome-for-testing-131>/chrome",
  headless: false,                 // 有头最稳；需要无人值守可试 "new"
  userDataDir: await mkdtemp(join(tmpdir(), "rover-e2e-profile-")),
  args: [
    "--no-sandbox",
    `--disable-extensions-except=${EXT_DIR}`,
    `--load-extension=${EXT_DIR}`,
    "--no-first-run",
    "--no-default-browser-check",
    // 测 content script / 跨域时按需：
    // "--disable-web-security",  // 仅在明确需要时，会改变安全语义
  ],
});

// 关键：puppeteer-core 22 没有可用的 browser.workers()，用 CDP target 解析。
const root = await browser.target().createCDPSession();
let extId = null;
for (let i = 0; i < 30 && !extId; i++) {
  const { targetInfos } = await root.send("Target.getTargets");
  const sw = targetInfos.find((t) => t.url.includes("service-worker.js"));
  if (sw) extId = new URL(sw.url).host;
  if (!extId) await new Promise((r) => setTimeout(r, 500));
}
const ext = (path) => `chrome-extension://${extId}/${path}`;
```

扩展 ID 对同一绝对路径的未打包扩展是稳定的，但**动态解析最省心**，换机器/路径无需改脚本。

---

## 6. 通用操作手册

### 6.1 打开与等待页面

```js
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });          // options/桌面页
// sidepanel 场景用：await page.setViewport({ width: 420, height: 800 });
await page.goto(ext("sidepanel.html"), { waitUntil: "domcontentloaded" });
await page.waitForSelector("body", { timeout: 10_000 });
```

React 异步渲染：优先 `waitForSelector` / `waitForText`，固定 `sleep` 只用于 port 重连、
菜单动画、下载落盘等没有更好信号的地方，并集中成常量。

### 6.2 操作 DOM 与 Radix 组件

```js
// 文本/角色定位（Radix Dropdown/Dialog 用 portal，节点挂在 body 末端）
const item = await page.evaluateHandle((reSrc) => {
  const re = new RegExp(reSrc);
  return [...document.querySelectorAll('[role="menuitem"],[role="option"],button')]
    .find((el) => re.test(el.textContent ?? ""));
}, "导出为 Markdown|Export as Markdown");
await item.asElement()?.click();
```

经验规则：
- **用精确的 role + 文案匹配**，不要用 `[role=menuitem], div, button` 并集抓“包含文案的外层容器”，
  会点到不可交互的 div，表现为菜单不关闭、事件不触发。
- 触发器是带 `aria-haspopup` 的按钮；找不到稳定 class 时用其内部图标
  （如 `b.querySelector("svg.lucide-chevron-down")`）反查。
- 两个浮层操作之间：`await page.keyboard.press("Escape")` 后等 ~300ms 再开下一个。
- Puppeteer 22 的 `page.$('role/menuitem[name="x"]')` 可能被当 CSS 解析报错；
  用 `evaluateHandle` 或标准 CSS + 文案过滤最稳。
- 表单：`await page.type(selector, text)` 触发 React onChange；复选/开关优先点
  `[role="switch"]`/`label`，不要直接改 DOM 属性（React 状态不会更新）。

### 6.3 构造前置状态：三种注入方式（按优先级）

**A. 直接写 IndexedDB（最常用，会话/例程等持久数据）**

必须先导航到扩展 origin 页面（`ext("options.html")`），`page.evaluate` 内：

```js
await page.evaluate(async (record) => {
  const db = await new Promise((res, rej) => {
    const r = indexedDB.open("pi_browser_extension");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  await new Promise((res, rej) => {
    const tx = db.transaction("conversations", "readwrite");
    tx.objectStore("conversations").put(record);   // 或 add/clear/delete
    tx.oncomplete = res; tx.onerror = () => rej(tx.error);
  });
}, seedRecord);
```

注意 IDB 升级：直接 `open(name)` 用现有 version 即可；不要在注入里触发 `onupgradeneeded`
（store 已由扩展代码创建）。数据形状对照 `apps/extension/src/shared/types.ts` 与对应 store 模块。

**B. 直接写 `chrome.storage.local`（设置、模型配置、选中项）**

在扩展 origin 页面的 `evaluate` 里：

```js
await page.evaluate(async (patch) => {
  await chrome.storage.local.set(patch);
}, { pi_browser_settings: { locale: "en-US", /* …完整设置 */ } });
```

键名与默认值查 `apps/extension/src/shared/storage.ts`。注意 UI 可能订阅 storage 变化自动刷新。

**C. 走真实 port 协议（验证消息/SW 编排时）**

在页面上下文里用扩展自己的 `browser.runtime.connect({ name: PI_PORT })` 发消息，
或直接驱动 UI（更接近真实用户）。协议定义见 `apps/extension/src/shared/protocol.ts`
（`UiToSwMessage` / `SwToUiMessage`、`ResponseEnvelope`、`Snapshot`）。
需要断言 SW 内部状态时，连接 service worker target 执行（6.4）。

### 6.4 连接 Service Worker / 后台 target

```js
const { targetInfos } = await root.send("Target.getTargets");
const swInfo = targetInfos.find((t) => t.url.includes("service-worker.js"));
const swTarget = await browser.waitForTarget((t) => t.url().includes("service-worker.js"));
const swWorker = await swTarget.worker();        // Puppeteer Worker
// 在 SW 全局作用域执行（可访问 chrome.*、模块作用域不直接可见）：
await swWorker.evaluate(async () => {
  const tabs = await chrome.tabs.query({});
  return tabs.length;
});
```

SW 可能因 MV3 回收重启；长测试里若发现 worker 失效，重新 `waitForTarget`。

### 6.5 验证下载（CDP 定向 + 读回文件）

```js
const downloadDir = join(userDataDir, "downloads");
const client = await page.createCDPSession();
await client.send("Browser.setDownloadBehavior", {
  behavior: "allow",
  downloadPath: downloadDir,   // 绝对路径；目录不存在会自动创建
  eventsEnabled: true,
});
// 触发点击后：
await new Promise((r) => setTimeout(r, 1200));    // 小文件的简单等待
const files = await readdir(downloadDir).catch(() => []);
const content = await readFile(join(downloadDir, files[0]), "utf8");
```

- **每个会触发下载的 page target 各发一次** `setDownloadBehavior` 最保险。
- 更确定的做法是监听 `Browser.downloadProgress`（`state === "completed"` 且有 guid）
  或 `Browser.downloadWillBegin`，用 Promise 等完成事件替代固定延时。
- 多轮下载之间 `await rm(downloadDir, { recursive: true, force: true })` 清空，
  否则旧文件会让“新文件出现”的断言误判。
- 下载文件名可能被 Chrome 追加 ` (1)`；用前缀/扩展名匹配，不要写死全名。
- 这验证的是扩展用 Blob+`a[download]` 触发的下载；系统“另存为”对话框不在自动化范围。

### 6.6 验证 content script / 浏览器工具（需要 http 页面）

```js
const web = await browser.newPage();
await web.goto("https://example.com", { waitUntil: "load" });
// 扩展的 content script 会按 manifest 注入；用 web.evaluate 检查页面被读取/修改的痕迹。
// 若功能依赖 chrome.debugger（CDP 附着），注意 Puppeteer 自身也在用 CDP，
// 同一 target 上多个 CDP 客户端通常共存，但 debugger 附着状态可能互相影响，需实测。
```

离线/稳定场景优先用本地静态服务器或 `data:`/`about:blank` 页面（注意 content script 的
match pattern 通常不匹配这些 scheme）；需要真实域名时 example.com 较稳定。

### 6.7 网络与 console 取证

```js
page.on("console", (m) => console.log("[page]", m.type(), m.text()));
page.on("pageerror", (e) => console.log("[pageerror]", e.message));
const reqs = [];
page.on("requestfinished", (r) => reqs.push(r.url()));
```

调试断言失败时先开这两个日志；扩展后台日志在 SW target 的 console（可对 sw session 监听
`Runtime.consoleAPICalled`，或直接用 `swWorker` 的事件）。

---

## 7. 断言、等待与测试组织

- **断言层级**（从强到弱）：下载/存储里的**持久产物** > DOM 文本/角色 > 截图人工核对。
  优先读回 IDB / 文件 / `chrome.storage` 做结构化断言（`JSON.parse`、字段、条数）。
- 一个场景一个临时 profile + 一组带前缀的唯一 ID（如 `e2e_<feature>_1`），避免串数据。
- 场景间不要共享 page；每个场景新建 page 并导航，避免 React 状态/浮层残留。
- 把通用流程沉到 harness：`launchExtension()`、`seedIdb()`、`openExtensionPage()`、
  `clickByRoleText()`、`expectDownload()`（见 [`../scripts/e2e-harness.mjs`](../scripts/e2e-harness.mjs)）。
- 脚本退出码：全部断言通过 `process.exit(0)`，否则 `1`，便于以后接 git hook/CI。
- 截图取证：失败分支 `await page.screenshot({ path: "/tmp/e2e-fail.png", fullPage: true })`。

---

## 8. 通用 Harness（场景无关）

[`../scripts/e2e-harness.mjs`](../scripts/e2e-harness.mjs) 导出以下能力（无测试框架依赖，node 直接跑）：

```js
import {
  launchExtension,     // (opts?) => ctx { browser, extId, rootSession, userDataDir, downloadDir, config }
  openPage,            // (ctx, { path?|url?, width?, height?, settleMs?, dumpConsole? }) => Page（自动允许下载）
  extensionUrl,        // (ctx, "sidepanel.html") => "chrome-extension://<id>/sidepanel.html"
  seedIdb,             // (page, { db?, store, records }) => 对任意 store 做 put  upsert
  readIdbAll,          // (page, { db?, store }) => 读全量记录
  setStorage,          // (page, patch) => chrome.storage.local.set
  clickByRoleText,     // (page, { role?, pattern, settleMs? }) => boolean，精确 role + 文案
  clickByText,         // (page, pattern, scope?) => boolean，跨 button/a/tab 等
  allowDownloads,      // (cdpSession, dir) => 给某个 target 配置下载目录
  waitForDownload,     // (page, ctx, { timeoutMs?, pollFallbackMs? }) => filename（CDP 完成事件 + 目录轮询兜底）
  listDownloads,       // (ctx) => string[]
  readDownload,        // (ctx, filename) => utf8 string
  clearDownloads,      // (ctx) => 清空下载目录
  attachConsole,       // (page) => 转发 console/pageerror
  cleanup,             // (ctx) => 关浏览器 + 删临时 profile
  makeReporter,        // () => { check(name, ok, detail?), failures, print() }
} from "../scripts/e2e-harness.mjs";
```

已跑通的参考场景：[`../scripts/example-export-scenario.mjs`](../scripts/example-export-scenario.mjs)
（从仓库根运行 `node ./.agents/skills/rover-browser-testing/scripts/example-export-scenario.mjs`，
7/7 通过；需先 `pnpm build:chromium` 并提供 `puppeteer-core`），它演示了 seedIdb → options 点击 →
下载断言 → sidepanel 菜单 → MD/JSON 断言的完整骨架。复制它改成你的功能即可。

一个新功能的测试脚本骨架：

```js
import { launchExtension, openPage, seedIdb, clickByRoleText, clickByText, waitForDownload, cleanup, makeReporter } from "../scripts/e2e-harness.mjs";

const r = makeReporter();
const ctx = await launchExtension({});
try {
  const page = await openPage(ctx, { path: "options.html" });
  await seedIdb(page, { store: "routines", records: [
    /* 按 apps/extension/src/shared/routines.ts 的 Routine 形状构造 */
  ]});
  await page.reload({ waitUntil: "domcontentloaded" });

  // …操作 + 断言，例如：
  // await clickByText(page, /General|通用/);
  // await clickByRoleText(page, { role: "menuitem", pattern: /Export/ });
  // const file = await waitForDownload(page, ctx);  // 文件名；或固定等待后用 listDownloads/readDownload
  // r.check("产物正确", file.endsWith(".json"), file);
} catch (e) {
  r.check("scenario run", false, e?.stack ?? String(e));
} finally {
  r.print();
  await cleanup(ctx);
  process.exit(r.failures.length ? 1 : 0);
}
```

> Harness 是从一次性脚本抽取的通用层；`waitForDownload` 用 CDP 事件做确定性等待，
> 替换经验文档早期版本里的固定 sleep。若 CDP 事件在你的 Chrome 版本上不稳定，
> 退回“点击后 sleep 1.2s + readdir”的简单模式（附录 A 即用此模式验证过）。

---

## 9. 常见故障排查

| 现象 | 原因 / 处理 |
| --- | --- |
| 启动后找不到 `service-worker.js` target | Chrome 太新（145 移除 `--load-extension`）；换 Chrome for Testing 131，确认参数路径正确、`apps/extension/dist/chromium/manifest.json` 存在 |
| `No usable sandbox!` | 加 `--no-sandbox`（仅限本机/容器测试） |
| `browser.workers is not a function` | puppeteer-core 22 用 CDP `Target.getTargets` 或 `browser.waitForTarget(...).worker()` |
| `Extensions.loadUnpacked` Method not available | 该 CDP 域在当前构建不可用；用 `--load-extension` 启动参数，不要依赖运行时加载 |
| 点菜单文案没反应/菜单不关闭 | 点到了外层容器；用 `[role="menuitem"]` + 精确文案，取 `asElement()` 点击 |
| 下载目录为空 | 没给该 target 发 `Browser.setDownloadBehavior`；或目录在另一个 user-data 下；多 target 各发一次 |
| 改了 `apps/extension/src/` 但行为没变 | 跑的是 `apps/extension/dist/`；重新 `pnpm build:chromium` |
| IDB 注入报 `NotFoundError` store | store 名/库名错或扩展没初始化过 DB；先正常打开一次扩展页面让其建库，再注入 |
| React 输入后状态没更新 | 直接设 DOM value 不触发 React；用 `page.type` 或触发原生 input 事件 |
| 端口/快照一直 connecting | 直接开的 sidepanel 标签页后台 SW 可能被回收；确认 SW target 存在，重开页面；检查 `chrome://extensions` 里 SW 是否报错 |
| 脚本异常后残留 Chrome/目录 | 只删临时 profile：`rm -rf /tmp/rover-e2e-profile-* /tmp/rover-smoke-profile-*`。这些前缀是 profile 专用；**不要**用 `/tmp/rover-*` 这类宽 glob 清理（本手册写作时曾因此误删同名前缀的脚本）。脚本 `finally` 通常已清理 |

调试时打开详细日志：给 `launchExtension` 传 `dumpConsole: true`（harness 支持），
或手动 `page.on("console")` / `page.on("pageerror")`。

---

## 10. 与仓库现有自动化的关系

- `apps/extension/vitest.config.ts`：node 环境跑 `apps/extension/test/**/*.test.ts`，覆盖纯逻辑与部分组件/工具。
  提交前至少 `pnpm test`（全量，秒级）与 `pnpm check`（biome+tsc）。
- 本手册的真实浏览器脚本是**本地手动/可选 e2e**，目前不在 `pnpm test` 内（需要下载 Chrome 与有头环境）。
  若以后要固化进 CI，建议放到 `apps/extension/e2e/` 并加独立 script，使用 puppeteer 缓存的
  Chrome for Testing 与 `--headless=new`，不要依赖系统 Chrome。
- 提交注意：若仓库配置 pre-commit hook，应在仓库根运行 `pnpm check`。若其 tsc 因**与你改动无关的既有环境问题**
  失败，按仓库规则不要自行 `--no-verify`，除非用户明确授权；优先保证
  `pnpm check`、相关测试与构建通过，并在交付说明中写清 hook 失败的归属。

---

## 附录 A：参考场景 — 会话导出（已跑通，13/13）

目的：验证 sidepanel 单会话导出 Markdown/JSON、Options 导出全部 JSON。

种子数据：向 `conversations` store `put` 一条 `conv_smoke_1`，`messages` 覆盖
user 文本、assistant（thinking + text + toolCall `c1`）、toolResult（同 `c1`，text `OK`）。

断言要点：
1. SW target 存在，得到 extId；
2. Options 点「General/通用」→「导出全部」→ 下载
   `pi-rover-conversations-<ts>.json`，`JSON.parse` 后
   `format==="pi-rover-conversations"`、`count>=1`、含 `conv_smoke_1`；
3. 打开 `sidepanel.html`（420×800），`body.innerText` 含注入的答案/工具名（证明快照渲染）；
4. header 下拉 → `[role=menuitem]` 点「导出为 JSON」→ 下载 `<标题>-<ts>.json`；
5. 清空目录、Escape、重开 → 「导出为 Markdown」→ 下载 `.md`，读全文断言含
   标题、`conv_smoke_1`、`## User`、thinking 文本、答案、工具名、参数 JSON、配对结果、`<details>`；
6. 配对 toolResult 不应再出现第二个 `## Tool result` 段。

可运行脚本共三份：通用库 [`../scripts/e2e-harness.mjs`](../scripts/e2e-harness.mjs)、基于它的场景
[`../scripts/example-export-scenario.mjs`](../scripts/example-export-scenario.mjs)（推荐复制起点）、早期自包含版本
[`../scripts/self-contained-smoke.mjs`](../scripts/self-contained-smoke.mjs)（固定 sleep 等待下载，无外部库抽象）。

## 附录 B：扩展存储速查

- IndexedDB `pi_browser_extension`：
  - `conversations`：`ConversationRecord`（`apps/extension/src/shared/types.ts`，消息为 `unknown[]`，
    运行时是 pi-ai `User/Assistant/ToolResult/System` 消息）。
  - 其余 store 以 `apps/extension/src/background/*-store.ts`、`apps/extension/src/background/routines/` 为准。
- `chrome.storage.local`：设置键与默认值在 `apps/extension/src/shared/storage.ts`（如 `pi_browser_settings`、
  选中模型 id 等）；敏感的模型 `apiKey` 也在本地配置中，测试用独立 profile，勿用真实密钥。
- Port：name `pi-browser-sidepanel`（`PI_PORT`）；消息联合 `apps/extension/src/shared/protocol.ts`。
