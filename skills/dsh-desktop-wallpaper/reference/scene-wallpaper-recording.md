# 从 scene 类壁纸得到循环视频（录制 + 周期检测 + 循环编码）

> **一条命令跑完全部**（第 2–4 步已脚本化）：
>
> ```powershell
> powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\record-scene-wallpaper.ps1 `
>   -OutDir D:\dsh-wallpaper\assets -Seconds 16
> ```
>
> 它会清场 → `ddagrab` 录制 → 灰度相关找周期 → 编码一个周期 → 输出首帧/末帧对比图 `seam-check.png`。
> 本文其余部分是**为什么**要这么做，以及脚本里每个判断的实测依据。

适用：工坊条目只有 `scene.pkg`（Wallpaper Engine 的 **scene** 工程），没有 mp4 可转码，
而用户要的是「像视频壁纸那样动的背景」。

**这套流程不下载、不破解、不重打包任何素材**：Wallpaper Engine 已经在用户本机正常渲染，
我们只是把它渲染出来的画面录成一段可循环的视频，供用户自己的插件使用（版权口径见文末）。

---

## 0. 先判定类型（30 秒）

```powershell
$dir = '<SteamLibrary>\steamapps\workshop\content\431960\<publishedFileId>'
Get-ChildItem $dir -File | Select-Object Name, Length
Get-Content (Join-Path $dir 'project.json') -Raw
```

| 看到的 | 含义 | 该怎么办 |
|---|---|---|
| `*.mp4` / `*.webm` | video 类 | 直接转码成 1080p60（见 `performance.md`），**不要**录屏 |
| `scene.pkg` + `project.json` 里 `"type": "scene"` | scene 类（网格 + 着色器逐帧算） | 走本文的录制流程 |
| `project.json` 里 `"type": "web"` | 网页类 | 用内嵌页面的视频源，或同样录屏 |

`scene.pkg` 自带一个 `PKGV0024` 目录表（`u32 名称长度 | 名称 | u32 偏移 | u32 长度`），
可列出 137+ 条目：`.tex`（纹理，占绝大多数体积）、`.mdl`（puppet 网格）、`.json`（scene.json）、
`.vert`/`.frag`（着色器）。**这些都不是视频帧**，所以没有"抽取视频流"这条路。

`preview.gif` 只有 200×200、2 秒量级，**只能当封面缩略图，绝不能当壁纸**。

---

## 1. 让 Wallpaper Engine 真的在动

WE 的默认策略会让"看起来没在动"：

| WE 设置 | 默认 | 影响 |
|---|---|---|
| `playbackmaximized` | `pause` | **有最大化窗口时壁纸暂停** |
| `playbackfocus` | `run` | 失焦仍运行 |
| `unpauseaero` | `true` | Aero 相关自动取消暂停 |

位于 `<Steam>\steamapps\common\wallpaper_engine\config.json` 的
`wallpaperconfig.selectedwallpapers.Monitor<N>.file` 就是当前生效的那件。
录制前用 `Shell.Application.MinimizeAll()` 把窗口全最小化，WE 才会跑起来。

---

## 2. 录制：用 GPU 桌面复制，不要用 gdigrab

```
-f lavfi -i "ddagrab=output_idx=0:framerate=60:video_size=1920x1080:draw_mouse=0" -vf "hwdownload,format=bgra"
```

| 方式 | 实测帧率 | 结论 |
|---|---|---|
| `-f gdigrab`（CPU BitBlt） | ~24fps | ❌ 会抖动，动画节奏失真 |
| `-f lavfi ddagrab`（GPU 桌面复制） | **59fps 稳定** | ✅ 用这个 |

录制前必须清场，否则画面里会混入系统 UI：

1. 隐藏任务栏：`FindWindow('Shell_TrayWnd', $null)` 与 `Shell_SecondaryTrayWnd` → `ShowWindow(h, 0)`；
2. 隐藏桌面上的自启小工具（例如 python 桌宠：枚举所有 `pythonw.exe` 的可见窗口，用 **`ShowWindowAsync`** 隐藏）；
3. 隐藏 shell 浮层宿主：`ShellExperienceHost`、`StartMenuExperienceHost`；
4. `Shell.Application.MinimizeAll()`，等 1 秒以上让动画稳定；
5. **在桌面空白处点一下**（`SetCursorPos` + `mouse_event`）——
   Windows 11 的**快速设置面板 / 通知浮层**这类 XAML island 不是独立可枚举窗口，隐藏不了，**点一下才收起来**；
6. 等 ~2.5 秒再开录，结束时在 `finally` 里恢复所有窗口与前台窗口。

> 录制参数用 `-crf 12 -preset ultrafast`：这只是**中间母版**，画质优先、体积无所谓。

### PowerShell 三个会静默毁掉录制结果的坑

| 坑 | 症状 | 正确写法 |
|---|---|---|
| `$args` 是自动变量 | 参数传不进 ffmpeg，报 `not enough frames to estimate rate` | 改名 `$ffArgs` |
| `"$Fps:video_size=..."` | `$Fps:` 被当成作用域限定符，字符串被吞 | `"${Fps}:video_size=..."` |
| `$ErrorActionPreference='Stop'` + 管道 | ffmpeg 的 stderr 变成 NativeCommandError，管道中途被杀 → **产出无 moov 的坏 mp4**（`moov atom not found`） | `Start-Process ... -Wait -RedirectStandardError <file> -RedirectStandardOutput <file>` |

---

## 3. 找天然循环点（别硬切）

scene 动画的位移往往**不是整周期**的，硬接会看到跳。做法是把帧缩小成灰度做相关性：

```powershell
# 960 帧 × 192×108 灰度，共 960×20736 字节
ffmpeg -v error -i capture.mp4 -vf "scale=192:108,format=gray" -f rawvideo -pix_fmt gray cap.gray
```

然后对每个候选周期 `p`，比较 `frames[i]` 与 `frames[i+p]`（按 30 帧块取平均绝对差），
取差值最小、且**足够长**的 `p`（避免拿到"1 帧差"这种噪声底）。

**两个必须自己算的坑（`record-scene-wallpaper.ps1` 已处理）**：

1. **声明的帧率不是每帧真实时长**。同一个 16 秒母版，`ffprobe` 报 `avg_frame_rate 58.06`
   但灰度提取出来是 **960 帧**——用 `1/58.06` 当步长，273 帧会被算成 4.70s，
   而实际编码出来是 **4.55s**（60fps）。
   正确做法：`frameStep = format.duration / frameCount`，再用 `period × frameStep` 换算秒数。
2. **代价面是平的，精确并列会挑错**。实测最优 273 帧(0.390) 与 275 帧(0.391) 只差 0.001，
   并列时排序可能选中"隐含帧率 60.4fps"的周期。
   正确做法：取"落在最优 +10% 容差内"的候选集合（本例 66 个），
   在其中优先选 **隐含帧率最接近标称采集帧率** 的那个。

实测数据（929 帧声明 / 960 帧实际、16 秒的 scene 录制）：

| 候选周期 | 秒 | 平均绝对差 | 判定 |
|---|---|---|---|
| 1 帧 | 0.017 | **0.013** | 噪声底（相邻帧几乎相同） |
| 259 帧 | 4.32 | 0.534 | 可用但偏短 |
| **511 帧** | **8.52** | **0.476** | ✅ 取这个 |
| 600 帧 | 10.00 | 1.345 | 明显不是周期 |
| 720 帧 | 12.00 | 1.564 | 明显不是周期 |

判据：选 **差值最小** 且 **时长 ≥ 3 秒** 的那一个；接缝 PSNR 能到 **y ≥ 35dB** 就可以直接硬切，
低于 30dB 才需要考虑交叉淡化。

---

## 4. 编码成可循环的 1080p60

```powershell
ffmpeg -hide_banner -loglevel warning -ss 0.5 -i capture.mp4 -frames:v 511 -an `
  -vf "scale=1920:1080:flags=lanczos,fps=60" `
  -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -movflags +faststart -y loop.mp4
```

**`fps=60` 不能省**：桌面录制出来的容器是 VFR（可变帧率），不加恒定帧率滤镜时
`-frames:v` 只截到帧数、时长却按时间戳算，结果会多出尾部冻结帧
（实测：511 帧本该 8.5167s，写成 8.8667s → 尾部多冻 0.35s，循环时一眼可见）。

| 产物 | 字节 | 备注 |
|---|---|---|
| 母版录制（crf12 ultrafast，16s） | 26.3 MB | 留档，将来换参数可重切 |
| **循环视频（511 帧 / 8.5167s / 60fps）** | **2.11 MB** | 1.98 Mbps，比母版小 12× |
| 封面（t=3s 单帧 webp q82） | 26 KB | 无视频时显示的静态图 |

接缝验证：

```powershell
ffmpeg -v error -i loop.mp4 -vf "select='eq(n\,0)+eq(n\,510)',scale=192:108,format=gray" -vsync 0 -f rawvideo -pix_fmt gray seam.gray
# 比较两帧平均绝对差；实测 35.7dB PSNR ≈ 肉眼无差
```

---

## 5. 装进视频服务

把 `loop.mp4` 覆盖到素材目录里的现役文件名（服务按**固定文件名**提供），然后**必须重启服务**
——`wallpaper-server.mjs` 启动时 `readFileSync` 进内存，换文件不重启就还是旧片。

```powershell
# 备份旧素材 → 覆盖 → 重启计划任务
Copy-Item "$assets\wallpaper-1080p60.mp4" "$assets\wallpaper-1080p60.mp4.bak-<旧id>" -Force
Copy-Item .\loop.mp4 "$assets\wallpaper-1080p60.mp4" -Force
Stop-Process -Id (Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -like '*wallpaper-server.mjs*' }).ProcessId -Force
Start-ScheduledTask -TaskName 'DSH Wallpaper Video Server'
```

**缓存头必须是 `no-store`**（不是 `public, max-age=3600`）：否则换壁纸后浏览器继续播旧视频，
用户会以为"没换成功"。服务里视频与封面两处都要改。

验证（`Invoke-WebRequest` 必须带 `-UseBasicParsing`，否则在非交互会话里报"朗读和提示功能不可用"）：

```powershell
Invoke-WebRequest -Uri 'http://127.0.0.1:8787/wallpaper.mp4' -UseBasicParsing -Method Head |
  Select-Object StatusCode, @{n='len';e={$_.Headers['Content-Length']}}, @{n='cache';e={$_.Headers['Cache-Control']}}
# 期望：200 / 与文件字节数一致 / no-store
```

---

## 6. 换样式要重录（不是改参数就行）

scene 类壁纸的属性（丝袜颜色、季节/时段、开关项……）都存在
`project.json` 的 `general.properties` 里，由 **WE 自己在渲染时应用**。
Agent 改不了这些属性，也解析不了 `scene.pkg` 里的网格。

所以：**让用户在 WE 里切好样式 → 确认桌面上看到的就是想要的样子 → 重新录制一遍**。
重录成本很低（本文第 2–5 步全套脚本化后约 3–5 分钟）。

---

## 版权与合规

- 只录**用户本机已订阅、已装、自己看着的**画面，产物留在用户本机供自己使用。
- **不要**把生成的 mp4 / webp 提交进开源仓库，也不要用它去分发他人作品；仓库里只放代码与占位 URL。
- 工坊页面的预览图（`preview_url`）同样是作者作品，仅限本机使用。
