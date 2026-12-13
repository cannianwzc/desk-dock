# DeskDock

轻量级 Windows 贴边侧边栏桌面管理工具（Tauri v2 + React + TypeScript + Rust）。

## 核心特性（v0.1 原型）

- **贴边自动滑出 / 收起**：默认停靠在屏幕右侧，鼠标靠近屏幕边缘（含拖拽文件到边缘时）自动平滑滑出，移开自动收起；支持一键钉住、切换左右停靠边、系统托盘控制。
- **文件拖拽收纳**：支持直接将本地文件/文件夹拖入侧边栏分组收纳，仅记录安全索引，**不搬运、不删除原文件**；支持即时搜索、一键打开、在资源管理器中定位文件。
- **积木式模块化扩展**：内置 `DockModuleDefinition` 注册机制，后续可按需挂载/开关新积木模块而不臃肿。

## 目录结构

详见 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

## 常用命令

```bash
# 安装前端依赖
npm install

# 启动桌面端开发模式
npm run tauri:dev

# 代码质量检查（TS 类型 + ESLint + Prettier）
npm run check

# Rust 代码检查
cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings

# 构建 Windows 安装包
npm run tauri:build
```
