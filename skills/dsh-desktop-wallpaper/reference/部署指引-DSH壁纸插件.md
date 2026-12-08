# 部署指引 · 给 DSH 桌面版装动态壁纸（含开关与透明度胶囊）

> 适用：DeepSeek Harness **桌面版**（Electron，本机路径 `D:\deepseek\`）。
> 这份文档只讲**怎么装、怎么用、怎么改、怎么卸**。想改代码看 `开发参考-插件实现规格.md`；
> 遇到怪事先查 `踩坑警示-DSH界面透明度与输入栏.md`。
>
> 全流程约 10 分钟，**不需要改 DSH 安装目录里的任何文件**，全部可回滚。

---

## 1. 装完是什么样

- DSH 窗口背后循环播放一段视频，侧栏 / 对话区 / 输入栏呈半透明，文字仍然可读；
- 右下角一个胶囊 `● wallpaper ON · 1920x1080`，点开是 5 个滑块 + 两个按钮；
- 拖动即时生效，自动记住；点「关闭壁纸」后界面**完全恢复原生**。

---

## 2. 前置条件（先核对，缺一不可）

| 项 | 要求 | 怎么核对 |
|---|---|---|
| DSH 桌面版 | 已安装并能正常启动 | `D:\deepseek\DeepSeek Harness.exe` 存在 |
| Node.js | ≥ 18，用于跑本地视频服务 | `node -v`（本机为 `C:\Program Files\nodejs\node.exe`） |
| 素材 | 一段 mp4 + 一张海报图（可选） | 建议 1080p60；4K120 解码会掉帧 |
| 磁盘 | 插件 + 素材约几十 MB（本机素材 23 MB） | 视频放本地固定盘，别只留在 U 盘 |

> 视频**必须**通过本地 HTTP 提供，不能直接 `file://` 引用：DSH 页面是 `dsh-app://` 协议，直连本地文件会被 CORS 拦。

---

## 3. 部署四步

### 步骤 1 · 放素材

```
D:\deepseek-wallpaper\
  assets\
    wallpaper-1080p60.mp4     ← 首选（1080p60，解码最省）
    wallpaper.webp            ← 首帧海报，避免启动黑屏
```

服务器按此顺序查找，命中第一个就用：`assets/wallpaper-1080p60.mp4` → `wallpaper.mp4` → 内置的 workshop 原片路径。

### 步骤 2 · 起本地视频服务（端口 8787）

任选一种：

- **双击** `start-video-server-silent.vbs` —— 无黑窗，推荐；
- 或双击 `start-wallpaper.bat` —— 有窗口，方便看日志；
- 或命令行：`node D:\deepseek-wallpaper\wallpaper-server.mjs`

验证（浏览器打开任一即可）：

```
http://127.0.0.1:8787/wallpaper.mp4     → 应直接播放视频
http://127.0.0.1:8787/wallpaper.webp    → 应显示海报
```

> 端口被占用时脚本会提示"probably already running"并正常退出，不会重复起。
> 这一步失败，壁纸一定不出现——先解决它，再往下走。

### 步骤 3 · 注册插件到 desktop profile

插件目录：`D:\deepseek-wallpaper\plugin`（含 `package.json` / `index.js` / `client.js` / `cordis.patch.yml`）。

编辑 `C:\Users\33006\.dsh\profiles\desktop\package.json`，**加两处**：

```json
{
  "dependencies": {
    "@local/dsh-wallpaper-live": "link:D:/deepseek-wallpaper/plugin"
  },
  "dsh": {
    "profile": {
      "bundles": [ "...原有项", "@local/dsh-wallpaper-live" ]
    }
  }
}
```

要点：

- 用 `link:` 指目录，**不要** `npm install` 一份拷贝（否则改代码要重装）；
- `bundles` 里加在原有项之后即可，顺序影响不大；
- 保存必须是 **UTF-8**；改完 **重启 DSH**（首次注册必须重启，之后改代码只需刷新页面）。

### 步骤 4 · 验证

重启 DSH 后，窗口右下角应出现胶囊。若有控制台（或 `--remote-debugging-port=9222` 后用 CDP）可跑：

```js
window.__dshWallpaperVersion                            // => '2.3.0+carrier-cache'
document.getElementById('dsh-live-wallpaper')           // => <div>（壁纸层）
document.querySelector('#dsh-live-wallpaper video').readyState   // => 4（可播放）
!!document.getElementById('dsh-live-wallpaper-on')      // => true（透明规则已注入）
window.__dshWallpaperComposer                           // => {count, color, band, layers:[…]}
```

四条全对 = 部署完成。没出现胶囊 → 看 §8。

---

## 4. 日常使用

| 操作 | 效果 |
|---|---|
| 点胶囊 | 展开/收起面板 |
| 拖滑块 | 实时生效，松手自动保存 |
| 恢复默认 | 回到 `cordis.patch.yml` 里的初始值（清掉个人设置） |
| 关闭壁纸 | UI 立刻回到原生不透明状态；再点「开启壁纸」恢复 |
| 重启 app / 刷新页面 | 设置自动沿用 |

滑块含义（**数值越小越透**）：

| 滑块 | 控制 | 建议区间 |
|---|---|---|
| 主框架 | 顶栏、窗口外壳 | 0–0.5 |
| 侧栏 | 左侧会话列表 | 0–0.5 |
| 对话区 | 消息列表背景 | 0.2–0.5 |
| 输入栏 | 底部输入条（输入框 + 其后遮罩） | 0.2–0.5 |
| 暗压 | 壁纸上的统一压暗**倍率** | 0（不压）– 2（加倍） |

> 文字看不清时：把「暗压」往右拉，或把对应区块往右拉，两条路都行。

---

## 5. 开机自启（可选）

### 5.1 视频服务开机自启

新建计划任务（登录时触发、隐藏窗口）：

```
程序：  wscript.exe
参数：  "D:\deepseek-wallpaper\start-video-server-silent.vbs"
触发器：登录时
```

本机已有一个同类任务 `DeepSeek Harness Live Wallpaper`，**当前状态是 Disabled**。
若想启用：

```powershell
Enable-ScheduledTask  -TaskName "DeepSeek Harness Live Wallpaper"   # 启用
Get-ScheduledTaskInfo -TaskName "DeepSeek Harness Live Wallpaper"   # 看上次结果（0 = 成功）
Disable-ScheduledTask -TaskName "DeepSeek Harness Live Wallpaper"   # 停用
Unregister-ScheduledTask -TaskName "DeepSeek Harness Live Wallpaper" # 删除
```

> ⚠️ 该任务调的是**旧的一键启动脚本** `start-wallpaper-with-app.bat`，它会给 app 加
> `--remote-debugging-port=9222` 并拉起旧版 `wallpaper-agent.mjs`。**旧 agent 与现在的插件都会抢着改样式**，
> 同时跑会出现胶囊闪烁 / 日志刷 `another painter owns the style tag`。
> 用插件方案时：**只要视频服务自启**，不要启用这个任务；或者把它改成只执行
> `wscript.exe "D:\deepseek-wallpaper\start-video-server-silent.vbs"`。

### 5.2 旧方案（agent / CDP，已弃用，仅留档）

`start-wallpaper-with-app.vbs`、`wallpaper-agent.mjs`、`launch-debug.bat` 属于旧路线：靠 9222 端口注入 CSS。
现在渲染由插件负责，**不需要**调试端口，也不需要 agent。留着不碍事，但别和新方案同时开。

---

## 6. 调参

### 6.1 改默认值（对所有人生效）

`D:\deepseek-wallpaper\plugin\cordis.patch.yml`：

```yaml
- insert:
    - id: dsh-wallpaper-live
      name: '@local/dsh-wallpaper-live'
      config:
        frame: 0.42      # 主框架
        sidebar: 0.40    # 侧栏
        center: 0.34     # 对话区
        dock: 0.34       # 输入栏
        scrim: 1         # 暗压倍率（0–2）
```

改完**重启 DSH**（config 只在启动时读）。已用胶囊调过的值存在 localStorage 里，优先级更高——
想看到新默认值，去胶囊点一次「恢复默认」。

### 6.2 换壁纸

替换 `assets\wallpaper-1080p60.mp4`（同时换 `wallpaper.webp` 海报），**重启视频服务**；
app 侧不用动，刷新页面即可（视频带 `no-store`，不会播到旧缓存）。

---

## 7. 升级与卸载

### 升级插件代码

直接覆盖 `D:\deepseek-wallpaper\plugin\client.js`，然后**刷新页面**（`Ctrl+R`）。
因为是 `link:` 安装，不需要重装。首次改 `package.json` 的 `dsh` 字段才需要重启 app。

### 卸载（完全回滚）

1. 点胶囊 →「关闭壁纸」（或直接跳过，卸载也会清干净）；
2. 编辑 `%USERPROFILE%\.dsh\profiles\desktop\package.json`：删掉 `dependencies` 里的
   `@local/dsh-wallpaper-live` 和 `bundles` 里的同名项；
3. 重启 DSH —— UI 恢复原生，无任何残留；
4. 收尾：结束 `wallpaper-server.mjs` 进程、删除 `D:\deepseek-wallpaper\` 目录。

> DSH 安装目录（`D:\deepseek`）与 `app.asar` 自始至终没有被修改，所以"卸载"只是改一个 JSON。

---

## 8. 故障速查

| 现象 | 先查 | 处理 |
|---|---|---|
| 右下角没有胶囊 | 控制台有无 `[dsh-wallpaper] live wallpaper v2.3 installed` | 没有 → 插件没加载：检查 profile `package.json` 两处、重启 app |
| 胶囊显示 `loading` 不变 | `http://127.0.0.1:8787/wallpaper.mp4` 能播吗 | 起视频服务；确认 `assets` 里有片子 |
| 胶囊显示 `autoplay blocked` | 窗口是否被系统策略拦了自动播放 | 点一下窗口任意处即可恢复（插件会自动重试） |
| 壁纸在、但界面还是实色 | `!!document.getElementById('dsh-live-wallpaper-on')` | false → 点胶囊「关闭壁纸」再「开启壁纸」 |
| 某个区块滑块没反应 | §8 的 `__dshWallpaperComposer` 输出 | 交给 `踩坑警示-DSH界面透明度与输入栏.md` 第 6 节排障表 |
| 切换会话后又变实色 | 是否同时开了旧 agent | 关掉 agent（§5.2），插件每 2s 会自愈 |
| 视频卡顿 | 片子是否 4K120 | 换成 1080p60（`assets/wallpaper-1080p60.mp4`） |

---

## 9. 文件清单（哪些是"必须"，哪些是"历史遗留"）

| 文件 | 作用 | 必须 |
|---|---|---|
| `plugin\client.js` | 渲染 + 胶囊 + 透明度（核心） | ✅ |
| `plugin\package.json` / `index.js` / `cordis.patch.yml` | 插件清单与默认参数 | ✅ |
| `wallpaper-server.mjs` | 本地视频服务（8787） | ✅ |
| `start-video-server-silent.vbs` / `start-wallpaper.bat` | 静默/可见启动视频服务 | ✅ |
| `assets\wallpaper-1080p60.mp4` / `.webp` | 素材 | ✅ |
| `wallpaper-agent.mjs` + `start-wallpaper-with-app.*` + `launch-debug.bat` | **旧方案**（CDP 注入），已弃用 | ❌ 留档 |
| `live-wallpaper.user.js` + `start-wallpaper.bat` 的浏览器用法 | 浏览器/油猴路线，已弃用 | ❌ 留档 |

---

## 10. 一句话备忘

> **只要三件事同时在：视频服务（8787）在跑、插件在 profile 里注册、app 正常启动。**
> 不需要调试端口，不需要 agent，改动只需刷新页面。
