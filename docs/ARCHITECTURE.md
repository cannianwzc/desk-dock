# DeskDock 架构规范

DeskDock 的设计目标是：**一个轻量、干净、可长期演进的 Windows 贴边工作台底座**。核心功能以“积木模块”形态接入，按需开关，不堆砌杂乱代码。

## 1. 分层边界（ESLint + Rust Clippy 强制守护）

```text
src/
├── bridge/         # 唯一允许导入 @tauri-apps/* 的 IPC 桥接层
│   ├── runtime.ts          # 运行时探测、BridgeError 与 invokeBridge 统一解包
│   ├── dockBridge.ts       # 窗口吸附/主题/背景图/模块开关控制（含浏览器有状态 Mock）
│   ├── systemBridge.ts     # 跨模块共享系统能力（写剪贴板文本、打开安全外链）
│   ├── fsBridge.ts         # 本地文件元数据、系统图标与原生文件拖拽
│   ├── clipboardBridge.ts  # 剪贴板监听、原图/文本粘贴与预览缓存
│   └── storageBridge.ts    # 通用按 moduleId 隔离的串行 JSON 持久化与损坏识别
├── store/          # 宿主级 Zustand 状态（useDockStore、useToastStore）
├── components/     # 纯宿主壳层组件（SidebarShell、SettingsPanel、ModuleManagerPanel、ErrorBoundary）
├── types/          # 跨层共享 TypeScript 契约（Dock / FS / Module / Toast）
└── modules/        # 可插拔功能积木（严格禁止跨模块与反向耦合宿主）
    ├── registry.ts         # 积木注册中心（开发期自动校验 ID 合法性与唯一性）
    ├── file-shelf/         # 核心积木 #1：文件收纳盒
    └── clipboard-history/  # 功能积木 #2：剪贴板历史（含常驻后台监听组件）

src-tauri/src/
├── infra/          # 横切基础设施（tracing 滚动日志 + panic hook、原子落盘、锁恢复观测）
├── platform/       # 统一 Win32 / DWM / COM / 外部前台窗口追踪抽象层
├── modules/        # 后端插件注册表（BackendModule Trait + ModuleRegistry）
├── models/         # 强类型 IPC 序列化模型（dock / shelf / clipboard / storage）
├── error.rs        # 结构化 IPC 错误契约 { code, message, retryable }
├── commands/       # 薄 Tauri 命令层（全量 I/O 与 Win32 命令异步 spawn_blocking）
└── services/       # 核心业务领域服务（dock / storage / clipboard / file_meta / icon_extract / tray）
```

### 强制架构约束

1. **单向依赖**：业务组件严禁直接调用 `@tauri-apps/*` 或 `@/bridge/*`（含相对路径绕过），由 `eslint.config.js` 自动拦截。
2. **积木完全隔离**：任意 `src/modules/<A>/**` 严禁导入 `src/modules/<B>/**`、宿主 `@/store/*`、`@/components/*` 或 `dockBridge`，仅通过 `DockModuleHostContext`（`edge`、`isHorizontal`、`theme`、`isVisible`、`acquireDragLock`、`notify`）及通用桥接层通信。
3. **三层容错隔离**：根级 `ErrorBoundary` + 视口级模块 `ErrorBoundary` + 后台组件静默 `ErrorBoundary`，单积木异常绝不拖垮整个工作台。
4. **严格质量门禁**：前端通过 `npm run check`（TypeScript + ESLint + Prettier）；后端通过 `cargo clippy --all-targets -- -D warnings` 与 `cargo test`。

## 2. 如何零侵入新增一个功能积木

1. 在 `src/modules/<your-module>/` 下创建独立目录（含 `types.ts`、`store/`、`components/`、`index.ts`），实现 `DockModuleDefinition`（含 `id`、`category`、`accentGradient`、`version`、`enabledByDefault`、`component`、可选 `backgroundComponent`）。
2. 在 `src/modules/registry.ts` 的 `REGISTERED_MODULES` 中登记。
3. 若需持久化数据，直接调用 `storageBridge.loadModule('<your-module>', fallback, sanitize)` / `saveModule(...)`，Rust 端自动隔离落盘至 `%APPDATA%\com.cannianwzc.deskdock\modules\<your-module>.json`，无需修改任何后端存储代码。
4. 若新积木需要独立 Rust 后台服务，只需实现 `BackendModule` Trait 并在 `src-tauri/src/lib.rs` 注册进 `ModuleRegistry`，即可自动接入启动、动态启停与优雅停机生命周期。
