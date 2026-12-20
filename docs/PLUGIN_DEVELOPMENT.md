# DeskDock 插件开发指南（含主题配色规范）

DeskDock 的第三方扩展以**商店插件包**的形式分发，运行在受控隔离的 iframe 沙箱中，既可以提供功能模块（支持侧边栏视图、首页 Bento 卡片与桌面独立微组件三端复用），也可以声明**全局 UI 主题配色**供用户在系统设置中选择启用。

---

## 1. 插件包结构与商店协议

DeskDock 通过模块商店 HTTP API（默认 `http://127.0.0.1:8787`，可在「模块管理 → 模块商店」切换源）拉取目录和安装包。

### 商店接口契约

1. **目录列表**：`GET /api/modules`
   ```json
   {
     "storeName": "My DeskDock Store",
     "apiVersion": 1,
     "modules": [
       {
         "id": "forest-theme",
         "name": "森系暗绿",
         "version": "1.0.0",
         "author": "your-name",
         "description": "沉静森林绿深浅双色主题，附带配色预览卡",
         "category": "外观",
         "iconName": "sparkles",
         "accentColor": "#58c996",
         "permissions": [],
         "theme": { "...": "见第 3 节" },
         "sizeBytes": 1820,
         "sha256": "<entryHtml 的 64 位小写 SHA-256>",
         "updatedAt": "2026-12-20T00:00:00Z"
       }
     ]
   }
   ```
2. **安装包下载**：`GET /api/modules/<plugin_id>/package`
   ```json
   {
     "manifest": { "...": "完整 PluginManifest" },
     "entryHtml": "<!doctype html>...",
     "sha256": "<entryHtml UTF-8 字节的 64 位小写 SHA-256>",
     "sizeBytes": 1820
   }
   ```

### 安全与体积限制

| 项目             | 限制                                                                                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manifest.id`    | 长度 1~28；必须以小写字母或数字开头；仅允许 `a-z`、`0-9`、`-`；不可使用 Windows 保留名（`con`、`prn`、`aux`、`nul`、`com1`~`com9`、`lpt1`~`lpt9`） |
| 整包 JSON 体积   | `<= 2 MB`                                                                                                                                          |
| `entryHtml` 体积 | `1 B ~ 1.5 MB`（非空 UTF-8 HTML）                                                                                                                  |
| 完整性校验       | 安装时必须严格匹配 `sha256(entryHtml)`                                                                                                             |
| 沙箱权限         | `sandbox="allow-scripts allow-forms"`（无 `allow-same-origin`），通过宿主自动注入的 `window.DeskDockPlugin` 令牌桥通信                             |

---

## 2. `manifest.json` 字段说明

| 字段             | 类型                     | 必填 | 说明                                                                                                              |
| ---------------- | ------------------------ | ---- | ----------------------------------------------------------------------------------------------------------------- |
| `id`             | `string`                 | 是   | 插件唯一标识，需满足上述 ID 规范                                                                                  |
| `name`           | `string`                 | 是   | 显示名称（同时作为主题在「外观配色」列表中的标题）                                                                |
| `version`        | `string`                 | 是   | 版本号，如 `"1.0.0"`                                                                                              |
| `author`         | `string`                 | 是   | 作者名                                                                                                            |
| `description`    | `string`                 | 是   | 插件简介                                                                                                          |
| `category`       | `string`                 | 是   | 分类标签，如 `"效率"`、`"外观"`、`"AI"`                                                                           |
| `iconName`       | `string`                 | 否   | 图标名，默认 `"puzzle"`；可选：`timer`、`sparkles`、`code`、`globe`、`terminal`、`bot`、`wrench`、`puzzle`        |
| `accentColor`    | `string`                 | 否   | 插件图标主色（`#RRGGBB`），默认 `"#0A84FF"`                                                                       |
| `accentGradient` | `string`                 | 否   | 可选图标渐变，仅接受 `linear-gradient(...)` 纯字符白名单格式                                                      |
| `permissions`    | `string[]`               | 否   | 所需能力权限：`storage`（本地存储）、`clipboard`（剪贴板写入）、`notify`（桌面提示）、`network`（代理 POST 请求） |
| `settingsSchema` | `SettingSectionSchema[]` | 否   | 声明式设置表单（支持 `toggle`、`segmented`、`select`、`slider`、`text`、`secret`）                                |
| `theme`          | `PluginTheme`            | 否   | **全局 UI 主题配色定义**（见下一节）                                                                              |

---

## 3. 如何为 DeskDock 编写全局主题配色（`manifest.theme`）

### 3.1 设计原则：声明式 + 用户主动选择

- 插件在 `manifest.theme` 中**声明**色板，**不会**在安装后静默覆盖用户的当前界面。
- 当插件处于**已启用**状态且 `manifest.theme` 通过宿主校验后，该配色会自动出现在 **「系统设置 → 外观配色」** 中，卡片右下角带有 `插件` 标识（对应内部 ID 为 `plugin:<manifest.id>`）。
- 用户点击选中后，**主侧边栏、所有内置积木、独立桌面微组件以及运行中的插件沙箱**都会实时切换到这套配色。
- 如果用户停用或卸载了该插件，DeskDock 会自动安全回退到默认配色（`酒红微光`），不会导致界面损坏。

> **提示**：你既可以做一个**纯主题插件**（`entryHtml` 放一张精美的色板预览/介绍页），也可以让功能型插件顺带提供一套专属主题。

### 3.2 `manifest.theme` 结构

`theme` 包含 `dark`（深色模式）和 `light`（浅色模式）两个可选键；**至少提供一个有效模式**即可生效。每个模式里只需填写想覆盖的颜色键，未填写的键会自动回退到默认「酒红微光」对应模式的颜色。

```json
{
  "theme": {
    "dark": {
      "panel": "#1b221e",
      "card": "#232d27",
      "rail": "#151b18",
      "glow": "#2e8b6a",
      "dusk": "#416788",
      "primary": "#eef6f1",
      "secondary": "#bccbc2",
      "muted": "#93a69b",
      "accent": "#6ce0b1",
      "danger": "#ff968a",
      "warning": "#e9c67f",
      "success": "#7ee0a8"
    },
    "light": {
      "panel": "#f4faf6",
      "card": "#ffffff",
      "rail": "#e8f2ec",
      "glow": "#6ac8a4",
      "dusk": "#7fa8cb",
      "primary": "#1d2d25",
      "secondary": "#496155",
      "muted": "#647c70",
      "accent": "#157a55",
      "danger": "#b9332b",
      "warning": "#8d580d",
      "success": "#1a7449"
    }
  }
}
```

### 3.3 12 个配色 Token 全表

所有键名严格限定在以下 12 个，宿主会自动把它们注入为 `--tone-<key>` 并通过 `color-mix()` 派生出整套面板、卡片、边框、悬浮态、微光渐变和图标渐变：

| 键名        | 作用                                         | 主要派生出的全局 CSS 变量                                                                    |
| ----------- | -------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `panel`     | 主工作台/桌面小组件底色                      | `--surface-panel-native`、`--surface-panel-solid`、`--surface-overlay`                       |
| `card`      | 卡片、输入框默认底色                         | `--surface-card`、`--surface-card-hover`、`--surface-input`                                  |
| `rail`      | 左侧导航条底色与深色输入框底色               | `.dock-rail` 背景、标题栏微染底色、深色 `--surface-input`                                    |
| `glow`      | 左上角氛围微光色 & 图标渐变辅色              | `.dock-shell` / `.dock-rail` 顶部渐变、`--icon-rose`、`--icon-dusk`                          |
| `dusk`      | 左下角氛围微光色 & 图标渐变辅色              | `.dock-shell` / `.dock-rail` 底部渐变、`--icon-dusk`、`--icon-sage`                          |
| `primary`   | 主文字颜色（同时参与描边/浅底色混合）        | `--text-primary`、`--surface-subtle`、`--border-panel`、`--border-card`                      |
| `secondary` | 次级说明文字颜色                             | `--text-secondary`                                                                           |
| `muted`     | 占位符、辅助时间、弱提示文字颜色             | `--text-muted`                                                                               |
| `accent`    | 全局主强调色（选中态、主按钮、开关、聚焦环） | `--accent`、`--accent-hover`、`--accent-soft`、`--accent-ring`、`--peek-pill`、`--icon-rose` |
| `danger`    | 危险/错误/紧急状态色                         | `--danger`、`--danger-soft`                                                                  |
| `warning`   | 警告/便签/重要状态色                         | `--warning`、`--warning-soft`、`--warning-ring`                                              |
| `success`   | 成功/完成状态色                              | `--success`、`--icon-sage`                                                                   |

#### 自动计算 `--on-accent`（强调色按钮前景色）

插件**不需要**也无法手动指定 `--on-accent`。宿主会根据你的 `accent` 亮度自动挑选高对比度前景色，保证主按钮和徽章清晰可读：

1. 若 `contrast(accent, #271820) >= 4.5`，使用 `#271820`（适合深色模式下偏亮的柔粉、浅蓝、薄荷绿等强调色）；
2. 否则若 `contrast(accent, #ffffff) >= 4.5`，使用 `#ffffff`（适合浅色模式下较深的酒红、深蓝、墨绿等强调色）；
3. 否则兜底使用 `#000000`。

### 3.4 安全校验与 WCAG 对比度门禁

宿主在加载插件主题时（见 [palettes.ts](../src/theme/palettes.ts)）会执行严格校验，防止样式注入或不可读配色：

1. **格式白名单**：颜色值**必须是 6 位十六进制 `#RRGGBB`**（大小写不敏感，如 `#f29ab4`）。
   - 不支持 `#fff` 简写、`#rrggbbaa` 带透明通道、`rgb()`、`hsl()`、`var()`、`url()` 或任何 CSS 表达式；非法值会被静默忽略。
   - 不在 12 个白名单内的自定义键会被忽略，不会注入到宿主 DOM。
2. **至少有一个有效色值**：某个模式（`dark` 或 `light`）中必须至少有 1 个合法颜色键才视为该模式有效。
3. **强制对比度检查（WCAG）**：对 `panel`、`card`、`rail` 三个背景逐一校验：
   - 主文字对比度：`contrast(primary, bg) >= 4.5`
   - 强调色对比度：`contrast(accent, bg) >= 3.0`
   - 任一背景不达标，该模式会被整组拒绝（回退为默认色板；若 `dark` 和 `light` 均不通过，则该插件不会出现在外观配色列表中）。

### 3.5 排查清单：为什么我的主题没有出现在「外观配色」里？

- 插件是否处于**已启用**状态？（停用中的插件不会提供主题）
- 颜色值是不是写成了 3 位（`#333`）或带透明度的 8 位 / `rgba(...)`？请改为标准 6 位 `#RRGGBB`。
- 是否忘了同时调整 `primary` 或 `accent` 导致对比度不达标？
  - 常见踩坑：只改了 `dark.panel` 为较浅颜色，却沿用了浅色 `primary`，导致 `contrast(primary, panel) < 4.5`；或者 `accent` 太暗导致在深灰卡片上 `contrast(accent, card) < 3.0`。
- 如果只想提供一个模式（例如仅 `dark`），另一模式（`light`）可以省略，宿主会自动用默认浅色补齐，避免半成品模式校验失败。

---

## 4. 插件页面内部如何跟随宿主主题

无论你的插件是否声明 `manifest.theme`，都强烈建议在 `entryHtml` 中使用宿主注入的 CSS 变量，这样用户切深浅色、切任意配色、或把插件固定到桌面调透明框浓度时，插件界面都会**零闪动实时同步**。

### 4.1 宿主自动同步的 23 个 CSS 变量

宿主会在首次握手（`host:init`）以及每次主题、配色或桌面透明框样式变化时（`host:theme`），自动将以下变量写入插件 iframe 的 `:root`（`document.documentElement.style`）：

- **文字**：`--text-primary`、`--text-secondary`、`--text-muted`
- **表面**：`--surface-panel-solid`、`--surface-overlay`、`--surface-card`、`--surface-card-hover`、`--surface-subtle`、`--surface-subtle-hover`、`--surface-input`
- **边框**：`--border-card`、`--border-card-hover`、`--border-divider`
- **强调色**：`--accent`、`--accent-soft`、`--accent-hover`、`--accent-ring`、`--on-accent`
- **语义色**：`--success`、`--danger`、`--danger-soft`、`--warning`、`--warning-soft`

### 4.2 最小可运行 `entryHtml` 模板

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>森系暗绿主题</title>
    <style>
      * {
        box-sizing: border-box;
      }
      html,
      body {
        margin: 0;
        padding: 0;
        background: transparent;
        color: var(--text-primary, #f6f1f4);
        font-family: 'Segoe UI Variable', 'Microsoft YaHei UI', system-ui, sans-serif;
        font-size: 12px;
      }
      .wrap {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .card {
        background: var(--surface-card, rgba(42, 42, 48, 0.76));
        border: 1px solid var(--border-card, rgba(255, 255, 255, 0.08));
        border-radius: 12px;
        padding: 12px;
      }
      .muted {
        color: var(--text-secondary, #cbc3ca);
        margin: 6px 0 0;
        line-height: 1.5;
      }
      .btn {
        margin-top: 10px;
        border: 0;
        border-radius: 8px;
        padding: 6px 12px;
        font-weight: 600;
        cursor: pointer;
        background: var(--accent, #f29ab4);
        color: var(--on-accent, #271820);
      }
      .btn:hover {
        background: var(--accent-hover, var(--accent));
      }
    </style>
  </head>
  <body>
    <div class="wrap">
      <section class="card">
        <strong>森系暗绿主题</strong>
        <p class="muted">前往「系统设置 → 外观配色」选择本插件即可应用到整个 DeskDock 界面。</p>
        <button id="ping" class="btn" type="button">测试主题按钮与提示</button>
      </section>
    </div>

    <script>
      window.addEventListener('deskdock:ready', async () => {
        const settings = await window.DeskDockPlugin.getSettings();
        console.log('Plugin ready, settings:', settings);
      });

      document.getElementById('ping').addEventListener('click', () => {
        window.DeskDockPlugin.notify('当前按钮颜色自动跟随 --accent / --on-accent', 'success');
      });
    </script>
  </body>
</html>
```

> **编写要点**：
>
> - `body` 设为 `background: transparent`，这样嵌入侧边栏和桌面透明框时才能自然透出底层的毛玻璃与氛围微光。
> - 使用 `var(--accent)` 作为按钮背景时，文字颜色请务必使用 `var(--on-accent)` 而不是写死 `#ffffff`，以免浅亮强调色（如柔粉、浅蓝、薄荷绿）上白字看不清。

---

## 5. `window.DeskDockPlugin` SDK 速查

宿主会在加载 `index.html` 时自动向 `</head>` 前注入桥接脚本并暴露只读对象 `window.DeskDockPlugin`，并在初始化完成后触发 `deskdock:ready` 事件：

| 方法                           | 所需权限                | 说明                                                                                                      |
| ------------------------------ | ----------------------- | --------------------------------------------------------------------------------------------------------- |
| `notify(message, kind?)`       | 无（建议声明 `notify`） | 弹出宿主 Toast；`kind` 可选 `'info' \| 'success' \| 'warning' \| 'error'`                                 |
| `copyText(text)`               | `clipboard`             | 写入系统剪贴板                                                                                            |
| `loadData()`                   | `storage`               | 读取当前插件隔离存储的 JSON 数据（文件位于 `%APPDATA%\com.cannianwzc.deskdock\modules\plugin-<id>.json`） |
| `saveData(data)`               | `storage`               | 持久化当前插件 JSON 数据                                                                                  |
| `getSettings()`                | 无                      | 获取用户按 `settingsSchema` 配置好的设置对象（含默认值合并）                                              |
| `onSettingsChange(cb)`         | 无                      | 监听用户在设置面板修改参数，返回取消订阅函数                                                              |
| `httpPost(url, headers, body)` | `network`               | 通过 Rust 后端受控代理发起 POST 请求，返回 `{ status, body }`                                             |

---

## 6. 本地验证与发布检查清单

1. **计算 `sha256`**：对最终的 `entryHtml` UTF-8 字节计算 64 位小写 SHA-256 写入包响应。
2. **启动本地商店源**：让 `GET /api/modules` 和 `GET /api/modules/<id>/package` 返回合法 JSON，并在 DeskDock「模块管理 → 模块商店」填入本地地址安装测试。
3. **测试全部视图**：
   - 在「系统设置 → 外观配色」中分别切换 **深色 / 浅色** 检查预览图与选中状态；
   - 切回首页、待办便签、设置页，检查主按钮（`--on-accent`）与弱文字（`--text-muted`）可读性；
   - 将任一微组件固定到桌面，检查透明框与置顶模式下的配色表现；
   - 停用或卸载插件，确认自动平滑回退到默认「酒红微光」。
