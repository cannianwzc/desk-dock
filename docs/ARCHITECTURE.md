# DeskDock 架构规范

DeskDock 的设计目标是：**一个轻量、干净、可长期演进的 Windows 贴边工作台与桌面微组件底座**。核心能力以「积木模块」与「桌面微组件」形态接入，按需开关、边界清晰，避免代码腐化。

## 1. 目录与分层边界（ESLint + Rust Clippy 强制守护）

```text
src/
├── main.tsx                # 双入口路由：主侧边栏（App）与独立桌面微组件（?widget=<id> 懒加载 DesktopWidgetApp）
├── App.tsx                 # 宿主根壳：主题/背景/焦点策略、托盘跳转监听、三层 ErrorBoundary
├── bridge/                 # 唯一允许导入 @tauri-apps/* 的 IPC 桥接层
│   ├── runtime.ts          # 运行时探测、BridgeError 与 invokeBridge 统一解包
│   ├── dockBridge.ts       # 窗口吸附/主题/背景图/模块开关/开机自启控制（含浏览器 Mock）
│   ├── systemBridge.ts     # 跨模块共享系统能力（写剪贴板文本、安全外链、白名单系统快捷动作）
│   ├── fsBridge.ts         # 本地文件元数据、原生系统图标缓存与文件拖拽
│   ├── clipboardBridge.ts  # 剪贴板图文监听、无焦点回贴与缩略图预览读取
│   ├── storageBridge.ts    # 按 moduleId 隔离的串行 JSON 持久化 + 跨窗口实时同步事件
│   └── widgetBridge.ts     # 独立桌面微组件生命周期、层级（desktop/topmost）、透明度与坐标同步
├── store/                  # 宿主级 Zustand 状态（useDockStore、useToastStore）
├── components/             # 纯宿主壳层组件（SidebarShell、ModuleRail、SettingsPanel、ModuleManagerPanel、DockBackgroundLayer、ToastOverlay、ErrorBoundary）
├── types/                  # 跨层共享 TypeScript 契约（dock / fs / module / widget）
├── widgets/                # 首页 Bento 卡片与固定到桌面微组件复用层
│   ├── registry.ts         # 5 款微组件注册表（clock / todos / launcher / files / clipboard）
│   ├── DesktopWidgetApp.tsx        # 独立微组件窗口壳（拖拽、贴桌面/置顶切换、3 档透明度、免抢焦点）
│   ├── DesktopWidgetsSection.tsx   # 系统设置内嵌桌面微组件集中管理卡片与一键全部收回
│   └── *Widget.tsx         # 5 款微组件内容视图（首页与桌面窗口共用同一套 Store 与视图）
└── modules/                # 可插拔功能积木（严格禁止跨模块与反向耦合宿主）
    ├── registry.ts         # 积木注册中心（开发期自动校验 ID 合法性与唯一性）
    ├── home/               # 积木 #1：自定义首页（Bento 仪表盘布局与显隐编排）
    ├── file-shelf/         # 核心积木 #2：文件收纳盒（分组拖拽、路径索引、存在性检查）
    ├── clipboard-history/  # 积木 #3：剪贴板历史（含常驻后台图文监听组件）
    ├── quick-notes/        # 积木 #4：待办便签（待办清单与便签卡片）
    └── quick-launcher/     # 积木 #5：快捷指令启动器（网址 / 路径 / 白名单系统动作）

src-tauri/
├── nsis/hooks.nsh          # 中文 NSIS 安装向导开机自启勾选页、/AUTOSTART 静默参数与卸载清理
└── src/
    ├── infra/              # 横切基础设施（tracing 滚动日志 + panic hook、原子落盘、锁恢复观测）
    ├── platform/           # 统一 Win32 / DWM / COM / 窗口样式巩固与外部前台窗口追踪层
    ├── modules/            # 后端插件注册表（BackendModule Trait + ModuleRegistry）
    ├── models/             # 强类型 IPC 序列化模型（dock / shelf / clipboard / storage / widget）
    ├── error.rs            # 结构化 IPC 错误契约 { code, message, retryable }
    ├── commands/           # 薄 Tauri 命令层（全量 I/O 与 Win32 命令异步 spawn_blocking）
    └── services/           # 核心业务领域服务
        ├── dock/           # 三方位吸附几何引擎（geometry.rs）与事件驱动状态机（controller.rs）
        ├── desktop_widgets.rs  # 多窗口桌面微组件管理、拖动防抖落盘、HWND_BOTTOM/TOPMOST 巩固
        ├── storage.rs      # 配置与模块 JSON 原子读写、背景图校验与跨窗口更新广播
        ├── clipboard.rs    # Win32 原生剪贴板事件监听与异步回贴
        ├── clipboard_image.rs  # DIB/RGBA 解码、原图与缩略图双文件存储与孤儿清理
        ├── file_meta.rs    # 本地路径安全检查、外链协议校验与资源管理器定位
        ├── icon_extract.rs # O(1) LRU 系统图标提取缓存
        ├── quick_action.rs # 8 项枚举白名单 Windows 系统快捷动作执行器
        ├── autostart.rs    # HKCU\...\Run 原生注册表开机自启服务
        └── tray.rs         # 系统托盘菜单（展开/收起、钉住、收回全部桌面小组件、退出）
```

### 强制架构约束

1. **单向依赖**：业务组件与 `src/components/**` 严禁直接调用 `@tauri-apps/*` 或 `@/bridge/*`（含相对路径绕过），由 `eslint.config.js` 自动拦截。
2. **积木完全隔离**：任意 `src/modules/<A>/**` 严禁导入 `src/modules/<B>/**`、宿主 `@/store/*`、`@/components/*` 或 `dockBridge`，仅通过 `DockModuleHostContext`（`edge`、`isHorizontal`、`theme`、`isVisible`、`acquireDragLock`、`notify`、`openModule`）及通用桥接层通信。
3. **跨窗口数据同步**：任一窗口（主侧边栏或独立桌面微组件）写入模块数据后，后端广播 `storage://module-updated`，各窗口 `storageBridge.onModuleUpdated` 自动拉取最新状态，保证多窗口一致且无竞态写覆盖。
4. **三层容错隔离**：根级 `ErrorBoundary` + 视口级模块 `ErrorBoundary` + 后台组件静默 `ErrorBoundary`，单积木异常绝不拖垮整个工作台。
5. **严格质量门禁**：前端通过 `npm run check`（TypeScript + ESLint + Prettier）；后端通过 `cargo fmt --check`、`cargo clippy --all-targets -- -D warnings` 与 `cargo test`。

## 2. 如何零侵入新增一个功能积木

1. 在 `src/modules/<your-module>/` 下创建独立目录（含 `types.ts`、`store/`、`components/`、`index.ts`），实现 `DockModuleDefinition`（含 `id`、`category`、`accentGradient`、`version`、`enabledByDefault`、`component`、可选 `backgroundComponent`）。
2. 在 `src/modules/registry.ts` 的 `REGISTERED_MODULES` 中登记，并按懒加载 chunk 方式接入。
3. 若需持久化数据，直接调用 `storageBridge.loadModule('<your-module>', fallback, sanitize)` / `saveModule(...)`，Rust 端自动隔离落盘至 `%APPDATA%\com.cannianwzc.deskdock\modules\<your-module>.json`，无需修改任何后端存储代码。
4. 若新积木需要独立 Rust 后台服务，只需实现 `BackendModule` Trait 并在 `src-tauri/src/lib.rs` 注册进 `ModuleRegistry`，即可自动接入启动、动态启停与优雅停机生命周期。
5. 若希望该积木同时支持「首页 Bento 卡片」与「固定到桌面微组件」，在 `src/widgets/` 添加对应视图组件并在 `src/widgets/registry.ts` 与 `src-tauri/src/models/widget.rs` 的 `WidgetId` 中登记即可复用完整多窗口能力。
