# 开发与构建

## 环境要求

- Node.js 20+
- Rust 稳定工具链，Windows 需要 MSVC 构建工具
- WebView2 运行时（Windows 11 自带）

## 常用命令

```bash
npm install
npm test
npm run dev
```

检查和构建：

```bash
npm run typecheck
npm run lint
cd src-tauri && cargo test
npm run package
npm run package:no-bundle
```

`npm run package` 会构建 Rust 后端和前端，并在 `src-tauri/target/release/bundle/nsis/` 生成 NSIS 安装包；`npm run package:no-bundle` 只构建可执行文件。

## 官方仓库配置

构建时后端会按 `SKILLPACK_OFFICIAL_REPO`、`GITHUB_REPOSITORY`、git `origin` 的顺序识别官方仓库；`SKILLPACK_OFFICIAL_BRANCH` 可以覆盖官方索引地址中的分支。

发布前请确认识别到的仓库和默认分支与索引地址一致；否则应用会只使用内置索引离线运行，直到用户在设置中填写自定义索引地址。

## Registry 工具

Node CLI 和 registry 脚本用于仓库维护：

```bash
npm run cli
npm run registry:build
npm run registry:check
npm run registry:verify
npm run registry:gate
```

来源配置和发布流程见 [registry/README.md](../registry/README.md)。

## 自动化 UI 测试隐藏窗口

主窗口默认以隐藏状态创建，并在启动流程中显示。在 Windows 上做自动化 UI 测试时，可设置环境变量 `SKILLPACK_E2E_HIDDEN=1`（或传入 `--hidden` 启动参数）跳过 `show()`，测试窗口不会出现、抢焦点或在任务栏闪烁。WebView2 仍会正常初始化，并可通过远程调试控制（`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port> --remote-allow-origins=*`）；未设置该变量时生产运行行为不受影响。
