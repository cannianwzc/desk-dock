# DeskDock

轻量级、免费、全本地运行的 **Windows 贴边侧边栏桌面工作台**（Tauri v2 + React 19 + TypeScript + Tailwind CSS v4 + Rust）。面向日常办公与桌面整理场景，以「**自由容器画布 + 多实例组件库 + 独立桌面微组件 + 插件扩展**」为核心，按需拼装、不抢焦点、无广告无云端上传。

> **小白直接安装**：前往本仓库右侧 [Releases 页面](https://github.com/cannianwzc/desk-dock/releases/latest) 下载 `DeskDock_x.x.x_x64-setup.exe`（简体中文安装向导），双击一路下一步即可使用。

## 核心特性

- **三方位磁吸贴边 + 不抢焦点**：按住顶部拖动即可吸附屏幕 **左 / 右 / 上** 三侧边缘；鼠标靠近或拖入文件平滑展开，移开自动收起，支持钉住常驻。原生 Win32 `WS_EX_TOOLWINDOW` + `WS_EX_NOACTIVATE`，**不占任务栏、不进 `Alt+Tab`、点击按钮不抢当前应用输入光标**。
- **日夜双壁纸 + 轻透玻璃 + 可扩展配色**：
  - 内置 **「酒红微光」** 与 **「雾蓝」** 两套深浅双模式配色，支持分别上传 **日间 / 夜间两张自定义壁纸** 并实时调节背景显现度。
  - 配色体系支持 **第三方插件声明式扩展**，详见 [插件开发与主题配色指南](docs/PLUGIN_DEVELOPMENT.md)。
- **首页「双层容器 + 多实例组件库」自由画布**：
  - 支持随时 **新增容器**、拖右下角自由调整容器与组件宽高（12 栅格密集自动吸附贴合），容器间可并排贴合或独立分组。
  - 打开 **「组件库」** 可直接按住任意组件拖入指定容器位置；**同一组件可拖出多个副本并独立命名与配置**（例如两张文件格分别绑定不同文件分组、两张待办分别聚焦紧急任务与全部待办）。
  - 容器与组件标题支持单个或一键隐藏，开启极简纯净模式。
- **6 大内置实用组件 + 跨卡片拖拽联动**：
  1. **待办清单（`todos`）**：完整视图采用三栏布局（分类与标签计数 / 任务列表 / 详情与带进度条的检查项），支持优先级筛选与首页双栏直改。
  2. **随手便签（`notes`）**：独立多行速记卡片，支持双击编辑、置顶与一键复制。
  3. **文件收纳盒（`file-shelf`）**：拖拽本地文件与文件夹分组收纳，**仅保存路径索引，不搬运、不修改原文件**；首页支持按分组绑定多张文件格卡片。
  4. **剪贴板历史（`clipboard-history`）**：原生 Win32 监听文本与图片截图，点击无需切换窗口直接回贴，支持按文本/图片/置顶筛选。
  5. **快捷指令启动器（`quick-launcher`）**：一键打开网址、本地路径/应用，以及 8 项白名单 Windows 系统快捷动作（锁屏、区域截图、计算器、记事本、资源管理器、任务管理器、系统设置、终端）。
  6. **时钟问候（`clock`）**：实时时间、日期星期与自定义问候语。
- **无损桌面虚拟整理（「桌面整理」积木）**：自动扫描 Windows 桌面并按规则分为多个透明玻璃虚拟盒子（常用软件、办公文档、文件夹、图片媒体、压缩与安装包及自定义关键词盒子），**全程不移动原文件**；支持一键网格铺开、双击标题栏卷起/展开、盒内搜索、右键无损改归属，以及 **一键隐藏/恢复 Windows 原生桌面图标**（默认退出软件自动恢复 + 托盘随时一键恢复）。
- **一键「固定到桌面」透明微组件**：6 款内置组件、桌面虚拟盒子及已装商店插件均可独立钉在 Windows 桌面上，支持 **贴桌面底层（防 `Win+D` 隐藏） / 悬浮置顶** 双层切换、双击卷起与透明度调节，数据与主侧边栏实时同步。
- **沙箱插件商店**：支持按需安装第三方功能模块与主题插件（iframe 沙箱隔离 + SHA-256 完整性校验），停用或卸载自动释放资源。

## 环境要求（开发者源码运行）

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
npx tauri build
```

## 本地数据、日志与安全设计

- **全本地离线存储**：所有配置、模块数据、壁纸、剪贴板缩略图与滚动日志均保存在本机 `%APPDATA%\com.cannianwzc.deskdock\` 下，不上传云端。
- **原子落盘与容错**：配置文件采用临时文件原子替换写入；检测到损坏 JSON 自动备份为 `.corrupt.<ts>.bak` 并安全回退。
- **最小权限与沙箱隔离**：文件收纳仅记录路径索引；快捷系统动作走 Rust 枚举白名单；商店插件运行在无 `allow-same-origin` 的隔离沙箱中。

## 文档索引

- 架构与分层规范：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 插件开发与主题配色规范：[docs/PLUGIN_DEVELOPMENT.md](docs/PLUGIN_DEVELOPMENT.md)
