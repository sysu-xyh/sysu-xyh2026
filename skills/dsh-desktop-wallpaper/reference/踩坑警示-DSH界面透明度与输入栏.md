# 踩坑警示：给 DSH 界面做「透明度」时最容易翻车的四件事

> 这不是教程。**想把壁纸装起来用，看同目录的 `部署指引-DSH壁纸插件.md`；
> 想改代码，看 `开发参考-插件实现规格.md`。** 本文只记录实现过程中真实踩到的坑、当时的错误假设、
> 以及最终被真机数据推翻或确认的结论 —— 后来的实现者照着这段走，可以少走两天弯路。

日期：2026-12-08 · 项目：DSH 实时壁纸插件 `@local/dsh-wallpaper-live` v2.3.0 · 结论：**已修复并在真机（Electron 宿主）上验证**

---

## 0. 一句话结论

「按 dist 里的 CSS-module 类名改样式」这条路在 DSH 上必定失败：**构建产物与运行版本不是同一套类名**，且关键面板往往是**多层叠加绘制**、渐变还会把 alpha 盖回去。唯一可靠的做法是「按 role 找节点 → `elementFromPoint` 取绘制链 → 内联 `!important` 盖章」。

---

## 1. 问题现象

壁纸开启后，右下角的调节胶囊里拖动「输入栏」滑块，**输入栏（对话区最下方的输入条）的底色纹丝不动**，仍是一条 `rgb(44,44,46)` 的实色带；主框架 / 侧栏 / 对话区三个滑块正常。重启 app 后依旧。

---

## 2. 根因

### 2.1 选择器写错了构建

旧代码依据构建产物 dist 里的 CSS-module 类名去找节点：

```
_tabHost_123xe_164 / _editor_61ozo_1 / _dockScrim / _emptyTabHost
```

但**实际运行的 app 渲染的是另一套 CSS-module 哈希名**，这些选择器在真机 DOM 上一个都匹配不到。诊断证据（CDP 读取）：

```
paint = { count: 1, layers: [], ... }   // 命中 1 条带，但链上没有任何"有绘制"的层
```

即规则注入成功、节点抓不到 → 滑块空转。同理，仅有样式表规则也不可靠：应用用的是 `background:` **简写**，同权重下会把 `background-color` 重置掉，且节点重挂载后规则失效。

### 2.2 输入栏其实是「两层」叠的

真机实测到的两层（关键数值）：

| 节点 | 位置/尺寸 | 实际绘制 |
|---|---|---|
| `GRgSLq_card`（输入框本体） | `[439,688,677,98]` | `background-color: rgb(44,44,46)`（实色，就是截图里的灰条） |
| `an3WzG_composerSeat`（外框/底槽） | `[280,688,995,128]` | `linear-gradient(透明 0px → rgb(21,21,23) 36px)`（36px 往下变实色） |

另有 `an3WzG_composerStack`、`GRgSLq_row / root / input / grow / scroll` 等兄弟节点。

**结论：只改其中一层不够。** 必须把两层都处理掉——用一层承载目标透明度，其余层压成全透明。

### 2.3 第二个易踩的坑：从 computed 读渐变会「自我衰减」

改渐变透明度时若直接读 `getComputedStyle(el).backgroundImage` 再改写回：第二次读到的是**自己上一轮写进去的值**，alpha 会被反复相乘，连拖几次滑块后输入栏悄悄变成全透明。

---

## 3. 修复方案（`plugin/client.js`）

### 3.1 定位：按「角色」找，不按类名找

```js
var COMPOSER_ANCHORS = [
  '[class*="composerSeat"]', '[class*="composerStack"]',
  '[class*="_composer"]', '[class*="_editor_"]', '[class*="_tabHost"]'
];
var PAINT_ATTR = 'data-dsh-wp-painted';
```

命中锚点（宽 ≥ 120、高 ≥ 8）后，在带上取 **4 个采样点**（底-18、顶+16、左+40、右-40），用 `document.elementFromPoint` 逐层向上收集 **12 层内所有"真在绘制"的节点**（`alphaOf(bg) > 0.02` 或 `background-image !== none`），再用"面积"过滤掉页面级大容器（> 带上下各 24px）。

### 3.2 承载策略：面积最大者当 carrier，其余 blank

```js
stamp(el, color, carrier):
  carrier 且无渐变  -> background-color = color
  carrier 且有渐变  -> background-image = retint(原始渐变, color)
  非 carrier        -> 两层全部透明 + backdrop-filter: none
  统一加 !important，并打标 data-dsh-wp-painted="carrier|blank"
```

### 3.3 渐变重着色 `retint()`：只改 alpha，保留形状

```js
var R = /color\(\s*srgb[^)]*\)|rgba?\([^)]*\)/g;
// 透明度≈0 的停靠点 -> rgba(0,0,0,0)  (保持"透明→着色"的过渡形状)
// 其余停靠点         -> 目标色
```

并且 **首次见到节点时把原始渐变缓存到 `el.__dshWpImg`**，之后一律从缓存重着色：

```js
if (carrier && !el.__dshWpImg) el.__dshWpImg = cs.backgroundImage;
var base = el.__dshWpImg && el.__dshWpImg !== 'none' ? el.__dshWpImg : null;
```

关闭壁纸 `clearComposer()` 时连同 `delete el.__dshWpImg` 一起还原，保证原始 UI 无损复原。

### 3.4 时机：所有会引起重排/重挂载的路径都要重涂

- `restyle()`（滑块变化）→ 重涂
- `turnOn()` → 重涂；`turnOff()` → 清除
- `start()` 启动时立即涂一次
- `MutationObserver(document.documentElement, {childList, subtree, attributes, attributeFilter:['class','style']})` + `requestAnimationFrame` 节流
- `window.resize`、以及 2000ms 的自愈定时器 `healTimer`
- `diag()`：每 3s 把采样链写入 `localStorage['dsh.wallpaper.diag.v1']`，便于排障

---

## 4. 真机验证（CDP 直连 `127.0.0.1:9222`）

### 4.1 滑块 ↔ 配置字段映射（注意，别猜）

`#dsh-wp-dock input[type=range]` 共 **5** 个：

| 索引 | 名称 | 字段 | 范围 |
|---|---|---|---|
| 0 | 主框架 | `frame` | 0–100 |
| 1 | 侧栏 | `sidebar` | 0–100 |
| 2 | 对话区 | `center` | 0–100 |
| **3** | **输入栏** | **`dock`** | 0–100 |
| 4 | 暗压 | `scrim` | 0–**200** |

### 4.2 连续扫滑块：不再衰减

`92 → 0 → 48 → 100 → 20 → 48` 六连扫，`composerSeat` 的渐变 alpha 依次为：

```
0.92 / 0 / 0.48 / rgb(21,21,23) 实色 / 0.2 / 0.48
```

### 4.3 冷加载：配置持久化并立即生效

整页 reload 后：

```
store  = {"frame":0,"sidebar":0,"center":0,"dock":0.34,"scrim":0.13}
paint  = {"color":"rgba(21,21,23,0.34)", "layers":["an3WzG_composerSeat"], ...}
链上：GRgSLq_card = rgba(0,0,0,0)   GRgSLq_root = rgba(0,0,0,0)   （均被 blank）
```

### 4.4 视觉对比

![输入栏 0% / 34% / 92%](E:/deepseek/.tmp/dock-compare.png)

- **0%**：完全透明，连底部状态栏都透出壁纸；
- **34%**（用户当前设置）：玻璃感，文字仍可读；
- **92%**：顶部 36px 的深色过渡又能看出来，接近原始实色。

---

## 5. 使用方式

1. 右下角胶囊 → 展开 `WALLPAPER` 面板；
2. 拖「**输入栏**」滑块（数值越小越透），松手即写入 `localStorage['dsh.wallpaper.settings.v1']` 自动记忆；
3. 改完插件**不需要重启 app**，刷新页面即可（`Page.reload` 会重新拉取插件 bundle）。

> 配置种子：`plugin/cordis.patch.yml` 里的 `dock: 0.34` 只是初始默认值；用户在胶囊里调过的值优先（localStorage 覆盖 config）。

---

## 6. 排障速查

| 现象 | 检查 | 处理 |
|---|---|---|
| 滑块无效 | `__dshWallpaperComposer.layer` 是否含 `composerSeat` / `card` | 类名又变了 → 补 `COMPOSER_ANCHORS` |
| 多调几次变全透明 | 是否缓存了 `__dshWpImg` | 见 3.3，必须从原始渐变重着色 |
| 关壁纸后有残留 | `document.querySelectorAll('[data-dsh-wp-painted]')` | 应为空；不为空说明 `clearComposer()` 没跑 |
| 插件没加载 | `__dshWallpaperVersion`、控制台 `[dsh-wallpaper]` 日志 | 整页 reload（带 `ignoreCache`） |

---

## 7. 本次顺带记录的经验

1. **不要按 dist CSS 猜类名**：构建哈希与运行版本可能不一致，优先按 role + `elementFromPoint` 取链。
2. **改他人 UI 用内联 `!important` 盖章**，比注入样式表规则更抗重挂载与 `background:` 简写重置。
3. **改渐变透明度必须缓存原始值**，否则读 computed 会读到自己的写入，alpha 逐次衰减。
4. **Electron 不要试图用自定义 userData 起第二实例**（`Invalid file descriptor to ICU data` / `DSH_DESKTOP_PRIMARY_RUNTIME_DIR is required`），直接给真实实例加 `--remote-debugging-port=9222` 重启一次，之后 CDP 常驻调试。
5. **含中文的源码只用 `edit` 工具改**：PowerShell 5.1 `Get-Content -Raw` + `Set-Content -Encoding UTF8` 往返会按 GBK 读坏中文注释。

以上 5 条亦已追加到 `C:\Users\33006\.dsh\lessons.md`。
