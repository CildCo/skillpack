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

## 签名应用发布

推送 `v*` 标签会触发 `App release` 工作流：在 Windows 上构建签名的 NSIS 安装包，通过 `scripts/update-release-assets.mjs` 生成发布资源，并创建或更新 GitHub Release（包含安装包、`.sha256`、`.sig` 和 `latest.json`）。

仓库需要配置两个 Actions Secret：

- `TAURI_SIGNING_PRIVATE_KEY`：Tauri 更新器私钥内容（私钥文件不要提交到版本库）。
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`：该私钥的密码。

对应公钥保存在 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey` 中。本地签名构建前也需设置这两个环境变量，再运行 `npm run package`。请自行离线备份私钥和密码：丢失后已安装版本将无法接受后续更新；持有私钥的人可以发布受信任的更新。

发布步骤：

1. 更新 `package.json`、`src-tauri/Cargo.toml` 和 `src-tauri/tauri.conf.json` 中的 `version`。
2. 运行测试和检查。
3. 提交并推送 `main`。
4. 创建并推送标签 `v<version>`（或基于该标签运行 `App release` 工作流）。
5. 确认 Release 中包含安装包、`.sha256`、`.sig` 和 `latest.json`，并核对下载文件的校验和。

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
