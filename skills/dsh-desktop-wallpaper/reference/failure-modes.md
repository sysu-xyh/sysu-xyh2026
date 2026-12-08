# 各失败方案的实测现象与判定方法

本文件记录的都是**实际发生过的结果**，不是推测。每条都给出“怎么判定它失败了”，方便后来者快速排除。

---

## 1. 直接修改 `app.asar`（替换前端资源字节）

**做法**：把壁纸以 base64 数据 URL 注入前端 `index-*.css` / `vendor-*.js`，用等长替换（不改变 asar 头部与偏移）。

**现象**：应用**启动即白屏**；用户不得不重装组件才恢复。

**原因**：`vendor-*.js` 是 Vite 预打包模块，文件尾部可能仍属于某个模块的数据；替换尾部字节破坏了模块结构，页面初始化抛错。

**判定**：改动后窗口白屏 / 渲染器报模块解析错误。

**结论**：不要用。壁纸这种纯视觉需求绝不值得改应用自身的安装文件。

---

## 2. 浏览器用户脚本（Tampermonkey）

**做法**：写 userscript，匹配 `http://127.0.0.1:19387/*`，注入视频层。

**现象**：桌面窗口里毫无效果。

**原因**：桌面窗口是 Electron 自定义协议页面 `dsh-app://app/`，**不运行浏览器扩展**。user-script 只在真实浏览器里生效。

**判定**：渲染器里 `location.href` 是 `dsh-app://app/`（而不是 `http://127.0.0.1:19387/`）。

**附注**：如果用户**愿意改用浏览器**打开同一个 UI（`dsh web ... ` 打印的 `http://127.0.0.1:<port>/?token=...`），用户脚本这条路是可行且已实测的（视频 4K H.264 正常播放、循环、`z-index:-1` 叠加正确）。但它需要用户换工作窗口。

---

## 3. Chrome/Edge 扩展（`--load-extension`）

**做法**：MV3 扩展 + content script + `web_accessible_resources`（自带 mp4），启动参数加 `--load-extension=<dir>`。

**现象**：扩展本身没问题（在普通 `http` 页面上实测成功：图层注入、`video` 3840x2160 播放、CSS 生效、胶囊正常）。但在 DSH 窗口里**完全不注入**。

**判定**（在 DSH 窗口的渲染器里执行）：

```js
!!document.getElementById('<扩展注入的节点 id>')     // false
typeof chrome !== 'undefined' && !!chrome.runtime    // false  <- 关键
```

**原因**：Chromium 扩展的 content script 默认不注入自定义协议（非 http/https/file）页面。

**结论**：只要目标窗口是 `dsh-app://`，扩展方案不可行。启动参数加上后进程命令行里确实能看到 `--load-extension`，所以"参数没生效"不是原因，别在这上面浪费时间。

---

## 4. 调试端口 + 外部注入器（DevTools 协议 agent）

**做法**：DSH 以 `--remote-debugging-port=9222` 启动；外部 Node 进程连 CDP，往页面里注入图层（并每 3 秒巡检自愈）。

**效果**：**能稳定工作**（实测：注入后 6s/14s 仍在，视频时间轴推进；故意删除图层后 3 秒内自动补回）。

**但它有三个硬伤**：

1. **端口必须在启动那一刻给**，事后加不了 → 用户"自己点图标启动"的实例没有端口，注入器连不上，壁纸必然不出现。
2. 于是就会演化出"必须用专用启动器启动"或"检测到没端口就重启应用"的怪行为 —— 用户明确反感。
3. **自动化重启应用会杀掉调用者自己的会话**：如果你（AI/脚本）就在那个应用里跑命令，`taskkill` 会把自己的执行环境一起杀掉，命令永远拿不到结果（本项目的多次失败都源于此）。

**若确需调试**：把"杀应用 + 重启 + 探测"放进**独立于调用者进程树的计划任务**（`Register-ScheduledTask` + `Start-ScheduledTask`），不要直接 `taskkill`；并且**工作目录**要设对，否则会得到误导性的 `ERR_MODULE_NOT_FOUND`（Electron 用 `ELECTRON_RUN_AS_NODE=1` 跑 `-e` 时，解析基准是当前工作目录，不是脚本所在目录）。

---

## 5. 通过插件面板“添加插件 → 输入本地目录”

**做法**：在插件页填入本地插件目录，点安装。

**现象**：有时 profile 的 `package.json` 里写出了依赖，但 `node_modules/@local/<pkg>` **没有正确链接**（或链接指向了后来不可用的路径）；重启后启动报：

```
web boot: 1 entry did not activate
@local/<pkg>: failed
```

**判定**：命令行复现最快 ——

```powershell
cd $env:DSH_HOME\profiles\desktop
node -e "import('@local/<pkg>').then(m=>console.log('OK')).catch(e=>console.log('FAIL',e.code,e.message))"
```

`FAIL ERR_MODULE_NOT_FOUND` / `failed to import` 就是链接/路径问题，不是插件代码问题。

**对策**：用 `scripts/install-plugin.ps1`（它会同时处理依赖、bundles、junction、lock 四处并自检）。

---

## 6. 插件装了、代码也跑了，但图层几秒后消失

**现象**（最迷惑人的一条）：

```
[dsh-wallpaper] layer inserted into <body> | body children 4
[dsh-wallpaper] live wallpaper v1.3 installed; readyState = complete
layer: false                      <- 但图层不在
```

且用 `MutationObserver` 监听 DOM，**没有任何移除记录**。

**原因**：应用启动流程会**释放**这个客户端条目 → 触发插件的 `ctx.effect(teardown)` → 图层被插件自己的清理逻辑移除。Observer 抓不到，是因为移除发生在插件的清理函数里（属于"我们自己的代码"），不是外部 DOM 操作。

**判定**：插件里注册过 `ctx.effect(...)`；日志尾行打印了、图层却没了。

**对策**：**不要注册 teardown**，让图层独立于插件生命周期（用胶囊按钮/刷新页面来关闭）。

---

## 7. 壁纸被不透明界面挡住

**现象**：图层与视频都正常（日志、`video.currentTime` 都在推进），但肉眼看不出壁纸。

**原因**：界面面板用的是**硬编码颜色**，不是 `--dsw-alias-*` 变量：

| 节点类名 | 背景 |
|---|---|
| `*_frame*` | `rgb(27,27,28)` |
| `*_sidebarCol*` | `rgb(27,27,28)` |
| `*_centerCol*` / `*_root*` | `rgb(21,21,23)` |

只改 CSS 变量是**无效**的（实测：变量确实变成了 `rgba(5,7,12,.55)`，但面板颜色没变）。

**判定**：在渲染器里枚举大面积元素的计算样式，找出 `backgroundColor` 不透明的节点。

**对策**：用 `[class*="_frame"]` 这类属性选择器覆盖（构建哈希会变，别写死完整类名），并配合暗角渐变保证文字可读。

---

## 8. 装了插件、依赖也解析得通，但壁纸完全不出现（**最容易被漏掉的一条**）

**现象**：重启后没有胶囊、没有图层，左下角什么都没有；但**既不报错也不进启动报错列表**（不是 `entry did not activate`，是压根没这个 entry）。启动图（`window.__DSH_BOOT__` 或页面 `<script>`/`<link>` 列表）里**从来就没有** `@local/dsh-wallpaper-live/client.js&rev=...` 这一条。

**判定**（不改动应用、不重启，30 秒内出结论）：

```powershell
$prof = "$env:DSH_HOME\profiles\desktop"
(Get-Content "$prof\package.json" -Raw -Encoding UTF8 | ConvertFrom-Json).dsh.profile.bundles
```

列表里**看不到** `@local/dsh-wallpaper-live` → 就是这一条。注意此时 `dependencies` 里有它、`import()` 也 `OK`，所以"包能解析"**不能**证明它会加载。

**原因**：`dsh.profile.bundles` 才是插件树的组合依据。`<app.asar>\dsh\node_modules\@deepseek-ai\dsh-app-boot\lib\index.js` 里的官方注释写明：Bundles 是 manifest 声明了 `"dsh": {"bundle": {"patch": "./cordis.patch.yml"}}` 的 npm 包，插件树就是**按 `dsh.profile.bundles` 的顺序**把每个 bundle 的 patch 列表依次应用到空条目列表上，最后再叠 profile 自己的 patch。

所以这三个概念是三件事，缺一不可：

| 位置 | 决定什么 | 缺了会怎样 |
|---|---|---|
| `dependencies` | 能不能 `import()` 到这个包 | `ERR_MODULE_NOT_FOUND` / `entry did not activate` |
| `node_modules/@local/<pkg>` junction | 包文件在不在磁盘上可解析 | 同上，或指向断掉的路径 |
| **`dsh.profile.bundles`** | **进不进插件树、加载器会不会加载它** | **静默不加载：不报错、无日志、无条目** |

**对策**：把包名加进 `dsh.profile.bundles`（放在 `@deepseek-ai/dsh-web-app` 之后即可），然后**重启应用**。`scripts/install-plugin.ps1` 已包含这一步；手工装的话这是最容易漏的一步。

> 排查顺序建议：先用上面那条命令看 `bundles`，再看 junction，最后才看 `import()`。反过来（先查 `import()`）会被 `OK` 误导，以为一切正常。

---

## 9. 拔掉可移动盘后壁纸消失

**现象**：盘在时一切正常；拔盘重启后没有壁纸，也不报错（只是没有）。

**原因**：profile 的依赖是 `link:<插件目录>`，而插件目录在可移动盘上 → 模块解析失败。

**判定**：

```powershell
Get-Item "$env:DSH_HOME\profiles\desktop\node_modules\@local\<pkg>" | Select-Object LinkType,Target
```

Target 指向可移动盘 = 隐患。

**对策**：插件目录放在固定本地盘，并同步修正 `package.json`(依赖)、junction、`pnpm-lock.yaml` 三处。
---

# 元教训（给 Agent 自己，不是给壁纸的）

以上八条是"壁纸这件事"的失败档案；下面这些是**做任何宿主应用内改动时都适用**的方法论。本项目为此付出的代价最大：一次白屏 + 一次重装组件 + 多次会话被打断。

## M1. 永远不要在宿主应用内部执行"会杀掉宿主"的操作

**事实**：如果你正在 DSH 里运行命令，`taskkill /IM "DeepSeek Harness.exe"` 会**连同你自己的执行环境一起杀掉**。后果：命令永远拿不到结果、日志停在半路、会话中断，用户只看到"你怎么又把自己挂了"。

**更隐蔽的一点**：连**批处理脚本也会跟着死** —— 即使用 `Start-Process` 把它"脱离"启动，如果它由宿主拉起，仍可能随宿主进程树一起终止（实测：kill 之后批处理日志就停在那一步，再无下文）。

**正确做法**：

- 需要"重启宿主"的验证，交给**独立于调用者进程树的机制**（计划任务 `Register-ScheduledTask` + `Start-ScheduledTask`，或让用户手动完成）。
- 让脚本把结果写进**文件**，事后读文件；不要依赖"命令的返回值"。
- 若必须直接 kill，就先假定**你接下来的命令拿不到结果**，并把后续步骤设计成由外部机制继续执行。

## M2. 平台限制要先验证，不要先动手

两条血本无归的路线都是"先实现、后验证"造成的：

| 先验证就能发现 | 于是可以省掉 |
|---|---|
| Electron 窗口是自定义协议 `dsh-app://`，Chromium 扩展的 content script **不注入**（`chrome.runtime` 对页面都不可见） | 整套 MV3 扩展的实现与调试 |
| 桌面窗口不运行浏览器用户脚本 | Tampermonkey 方案的实现 |

**做法**：任何"注入/挂载/扩展"类方案，先用**一次最小探测**确认目标页面/进程**接受这种注入方式**（例如在渲染器里读 `location.href`、读 `typeof chrome.runtime`），再写实现。

## M3. 视觉需求绝不值得改动宿主的安装文件

**事实**：替换 `app.asar` 里 Vite 预打包模块的字节 → **启动即白屏**（用户不得不重装组件才恢复）。

**判据**：如果"改坏了"会导致应用**无法启动**，而需求只是"好看一点"，那就是收益/风险严重不匹配。

**做法**：优先选择**可卸载、可回滚、失败只影响功能不影响启动**的注入点（客户端插件 / 用户脚本 / 扩展）；把"改安装文件"排在最后，且必须有等长替换 + 字节级备份 + 启动前校验。

## M4. 内容寻址的模块，改完源码必须重启宿主

**事实**：客户端插件以 `plugins/??<包名>/client.js&rev=<内容哈希>` 提供。改了 `client.js` 后只刷新页面，启动图里的 `rev` 仍是旧的 → 拉取 404 → 插件被卸载、图层消失（日志里"新版本 installed"与"404"同时出现）。

**做法**：改完客户端代码 → **完整重启宿主**，不要指望热更新/刷新。

## M5. 验证脚本的"工作目录"会造成假失败

**事实**：用 `ELECTRON_RUN_AS_NODE=1 ... -e "import('<pkg>')"` 验证包解析时，**解析基准是当前工作目录**。目录不对 → `ERR_MODULE_NOT_FOUND`，而实际安装是好的（本项目因此误判过一次）。

**做法**：验证模块解析前先切到 profile 目录；把"工作目录"写进验证脚本本身，而不是依赖调用者的习惯。

## M6. 结论要从证据里来，不要从"文档意图"里来

多次出现"文档说应该是这样、实际行为是那样"：

- 客户端条目**会被启动流程释放**（于是 teardown 撤掉了图层）—— 文档没写；
- 插件面板装本地目录会**漏掉 node_modules 链接** —— 文档没写；
- **技能发现只在技能根下第 1 层找 `SKILL.md`**，所以仓库的 `skills/<name>/` 布局不会被发现 —— 文档没写。

**做法**：对关键行为做**最小可判定的实验**（读日志、读 DOM、读 `__DSH_BOOT__`），用观察到的现象下结论；文档只用来**选方向**，不用来**下结论**。

## M7. 改动宿主状态前，先备份"可还原的最小集"

实际有用的备份只有三类，且都很便宜：

1. profile 的 `package.json` / `cordis.patch.yml` / `pnpm-lock.yaml`（几百字节）；
2. 被改文件的原字节（哪怕只记偏移与长度）；
3. 计划任务的名称与参数（便于 `Unregister`）。

**不要**因为"反正能重装"就省掉这一步 —— 用户重装一次的成本远高于你备份一次的成本。

## M8. 先问"能不能不改"，再问"怎么改"

最终可用的方案（本地安装的客户端插件）**不碰任何应用文件**；而所有"改文件"的路线都失败了。同类需求里，优先级应该是：

1. **官方扩展点**（插件 / 配置 / 主题），且安装物在**固定本地盘**；
2. **外部注入**（浏览器用户脚本、扩展）—— 前提是先验证协议/载体是否接受；
3. **改打包产物**（`app.asar` 等）—— 最后手段，且必须可回滚。

## M9. 把"用户的一句话"当成最高优先级线索

本项目两次关键转折都来自用户一句话，而不是我的探测：

- "拔掉 U 盘重启就不行了" → 直接指向"插件装在可移动盘、`link:` 解析失败"；
- "你自检之后又自己重启才出壁纸，这不很怪吗" → 逼我砍掉"依赖调试端口"的歪路。

**做法**：当用户描述一个"看起来奇怪"的现象时，先把它当作**根因的强提示**去验证，而不是先辩解方案可行性。
