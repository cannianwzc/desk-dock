# DeskDock

轻量级 Windows 贴边侧边栏桌面工作台（Tauri v2 + React 19 + TypeScript + Tailwind CSS v4 + Rust）。面向日常办公场景，以「积木模块 + 可固定桌面微组件」为核心，按需开关，不堆砌冗余功能。

## 核心特性

- **三方位自由贴边滑出**：支持按住顶部自由拖动并自动吸附至屏幕**左 / 右 / 上**三侧边缘；鼠标靠近或拖入文件时平滑展开，移开自动收起，支持钉住常驻与多显示器高 DPI 适配。
- **不抢焦点、不占任务栏**：默认应用 Win32 `WS_EX_TOOLWINDOW` 与 `WS_EX_NOACTIVATE`，不进入任务栏与 `Alt+Tab` 列表；点击条目/按钮不抢夺外部应用输入光标，仅在聚焦输入框时短暂解锁键盘输入。
- **日夜双主题与个性化背景**：集成 Windows 11 原生 Acrylic / Mica 材质，支持分别上传日间 / 夜间背景图并实时调节背景透明度。
- **5 大可插拔官方积木**（左侧模块栏支持拖拽排序，在「积木扩展」中按需启停）：
  1. **自定义首页（`home`）**：Bento 卡片式总览，支持卡片自由显隐、排序与 1/2 列宽度切换。
  2. **文件收纳盒（`file-shelf`）**：拖拽本地文件与文件夹分组收纳，**仅保存路径索引，不搬运、不修改原文件**；支持分组拖拽重排、跨分组拖放、网格/列表切换、即时搜索、一键打开与资源管理器定位。
  3. **剪贴板历史（`clipboard-history`）**：基于原生 Win32 事件监听文本与图片复制记录，支持点选免切窗口直接回贴、原图/缩略图分离缓存与常用项固定；停用积木即自动停止后台监听。
  4. **待办便签（`quick-notes`）**：轻量待办清单与便签卡片，支持置顶、状态筛选与快速录入。
  5. **快捷指令启动器（`quick-launcher`）**：支持一键打开网址、本地路径/应用，以及 8 项严格白名单校验的 Windows 系统快捷动作（锁屏、截图、计算器、记事本、资源管理器、任务管理器、系统设置、清空回收站）。
- **固定到桌面（Pin-to-Desktop 微组件）**：可将「时钟问候、今日待办、快捷启动、常用文件、剪贴板速取」5 款组件独立固定到桌面；支持**贴桌面（`HWND_BOTTOM`） / 置顶悬浮（`HWND_TOPMOST`）**双层模式、3 档透明度、自由拖动防抖记忆坐标、与主侧边栏实时数据同步，并可在系统设置或托盘菜单一键全部收回。
- **中文安装向导与开机自启**：内置简体中文 NSIS 安装包，安装完成页与系统设置均支持一键开关 Windows 开机自启（卸载自动清理注册表项）。

## 环境要求

- **操作系统**：Windows 10 / Windows 11（x64），已安装 Microsoft Edge WebView2 Runtime（Windows 11 默认内置）
- **Node.js**：20 LTS 及以上
- **Rust 工具链**：Rust `>= 1.77`（`stable-x86_64-pc-windows-msvc`）与 Visual Studio C++ Build Tools

## 快速开始与常用命令

> 以下命令兼容 Windows PowerShell 5.1 及 bash。

```powershell
# 1. 安装前端依赖
npm install

# 2. 启动桌面端开发模式（Vite 热更新 + Rust 后端）
npm run tauri:dev
```

### 质量检查与测试

```powershell
# 前端全量门禁（TypeScript 类型检查 + ESLint 架构隔离规则 + Prettier 格式校验）
npm run check

# Rust 格式检查、Clippy 严格模式与单元测试
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

### 生产打包（Windows Release + 中文 NSIS 安装包）

```powershell
# 推荐：仅构建中文 NSIS 安装包（输出位于 src-tauri/target/release/bundle/nsis/）
npx tauri build --bundles nsis

# 或构建全部默认产物
npm run tauri:build
```

## 本地数据、日志与安全设计

- **数据与日志目录**：所有配置、模块数据、剪贴板图片缩略图与按日滚动日志均保存在本机 `%APPDATA%\com.cannianwzc.deskdock\` 下，不上传云端。
- **原子落盘与容错**：所有配置文件采用临时文件原子替换写入；检测到损坏 JSON 时自动备份为 `.corrupt.<ts>.bak` 并安全回退，避免数据静默丢失。
- **最小权限与白名单**：文件收纳仅记录路径索引；快捷系统动作使用 Rust 枚举白名单与原生 Win32 API 执行，禁止任意命令行拼接注入；前端通过严格 CSP 与 ESLint 边界规则隔离。

## 架构文档

目录结构、前后端分层约束与新增功能积木指南详见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。
