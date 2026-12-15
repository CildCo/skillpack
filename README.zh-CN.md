# skillpack

**在一个桌面应用里安装、查看并同步多个 Agent 使用的技能。**

[English](README.md) | [简体中文](README.zh-CN.md)

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![Platform: Windows](https://img.shields.io/badge/platform-Windows%20x64-0078D4.svg)
![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB.svg)

![skillpack 概览](docs/screenshots/overview.png)

skillpack 是一个本地优先的 Windows 桌面工具，用来统一管理不同 Agent 的技能。它可以识别已支持的 Agent 目录，安装本地技能或精选商店来源的技能，展示技能包含的内容，并让多个目标目录保持同步。

## 核心能力

- **多 Agent 统一管理**：识别支持的 Agent 技能目录，一次安装到多个目标，复制对应的调用命令，并支持修复、同步和移除。
- **精选 Discover 商店**：浏览经过整理的技能索引，查看来源仓库、固定 commit、许可证、内容摘要和兼容性。
- **可校验的安装流程**：远程技能固定到具体 commit，写入前校验哈希；不会执行技能里的代码。
- **内容与权限预览**：区分纯文档技能和包含脚本/hook 的技能，在安装或更新前提示需要留意的地方。
- **明确可控的更新**：已安装包会与当前索引比较；更新前确认，失败时保留旧版本，不会静默升级。
- **常用技能与备注**：把高频技能固定到独立页面，并添加自己的使用提醒。
- **本地优先**：本地管理工作离线可用，没有遥测；远程索引检查是轻量级且可配置的。

## 界面截图

| 概览                                   | 已安装包                                    |
| -------------------------------------- | ------------------------------------------- |
| ![概览](docs/screenshots/overview.png) | ![已安装包](docs/screenshots/installed.png) |
| **发现**                               | **包详情**                                  |
| ![发现](docs/screenshots/discover.png) | ![包详情](docs/screenshots/package.png)     |

## 安装

从 Releases 页面下载最新的 **Windows x64 安装包**，运行 NSIS 安装程序后启动 skillpack。

第一次使用推荐三步：

1. 打开 **Agents** 页面，确认自动检测到的技能目录。
2. 添加本地技能文件夹，或从 **Discover** 选择一个技能包。
3. 在 **已安装** 页面管理、更新或移除技能。

> 当前发布包面向 Windows x64，依赖 WebView2；其他平台暂未正式支持。

## 支持的 Agent

skillpack 支持管理 Claude Code、Codex、OpenCode、Gemini CLI、Grok、OpenClaw、Hermes 和 Pi 的技能。每个 Agent 的技能目录会按 skillpack 配置、官方环境变量、默认用户目录的顺序解析。

完整的目录表、环境变量和不同入口说明见 [Agent 路径与入口](docs/agents.zh-CN.md)。

## 隐私与更新方式

- 本地添加、列表、同步、移除和内容检查都可以离线完成。
- 应用内置一份索引作为离线后备；配置官方仓库后可以获取 GitHub 上的官方索引。
- 打开 Discover 或已安装页时，最多按设置的周期检查一次小型 `index.meta.json`；完整索引只在你主动刷新时下载，并使用更长的超时时间，官方 GitHub raw 来源不可用时会自动回退到 jsDelivr 镜像。
- 远程技能从固定 commit 下载，并在写入 Agent 目录前做哈希校验。
- 不会执行技能代码。内容检查是启发式辅助信息，帮助了解技能内容，不代表安全保证。
- 已安装技能不会静默升级；更新需要确认，单个目标失败会保留旧版本。

更多说明见 [更新与索引机制](docs/updates.zh-CN.md) 和 [Registry 维护说明](registry/README.md)。

## 开发

环境要求：Node.js 20+、Rust 稳定工具链（Windows 需要 MSVC 构建工具）和 WebView2。

```bash
npm install
npm test
npm run dev
```

常用命令：

```bash
npm run typecheck
npm run lint
cd src-tauri && cargo test
npm run package
```

`npm run package` 会构建 Rust 后端和前端，并在 `src-tauri/target/release/bundle/nsis/` 生成 NSIS 安装包。详细说明见 [开发与构建](docs/development.zh-CN.md)。

## 参与贡献

- 按 [registry/submissions/README.md](registry/submissions/README.md) 提交新的技能来源。
- 遇到问题或有功能建议时，通过仓库的 Issue 模板反馈。
- 公开内容请勿包含私人路径、凭据或个人隐私信息。

## 排查问题

日志保存在 `~/.skillpack/logs/app.log`。设置 → 数据 可以打开数据和日志目录、执行一致性检查以及清理未使用的缓存。更多内容见 [排查问题](docs/troubleshooting.zh-CN.md)。

## 当前限制

- 当前打包目标为 Windows x64。
- 内置目标只包含已验证会读取对应技能目录的 Agent；其他工具可作为自定义目录添加，但不属于官方支持范围。
- 索引包含社区维护的条目；来源标签只说明维护方，不代表内容安全。
- 内容检查是启发式的，可能遗漏问题。

## 许可证

[MIT](LICENSE)
