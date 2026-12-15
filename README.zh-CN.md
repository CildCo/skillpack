# skillpack

基于 Tauri v2 和 React 的本地优先桌面应用，用来跨 Claude Code、Codex、OpenCode、Gemini CLI、Grok、OpenClaw、Hermes、Pi 安装、管理、同步和审计 agent skill。桌面后端使用 Rust，Windows 下使用系统 WebView2 运行时。

![概览](docs/screenshots/dashboard.png)

## 它能做什么

- 检测本机已安装的 Agent 和它们的 skills 目录。
- 扫描用户主目录和一个可选文件夹，自动发现 skill 目录；确认后才会添加。
- 一次把本地 skill 文件夹安装到多个 Agent；安装前可查看审计、重复版本并按目标重试。
- 在精选商店里查看来源、星标、许可证、审计和兼容性，再从固定 commit 安装。
- 搜索、筛选、查看、批量同步和移除已安装的包与本地技能；包行可以展开查看其中的技能和组件。
- 逐个或全部审计已安装 skill，支持取消、进度、严重度筛选、按 skill/文件分组和定位文件。
- 在设置里导出/导入配置、查看数据路径和应用版本。
- 审计快照可能来自安装时或上次审计；界面会标注来源，不把它当成实时结果。

## 工作台

概览页是工作台：提供添加、发现、查找目录、刷新商店、审计全部等入口；可关闭的初次设置清单；需要同步、快照风险和索引更新的提醒；最近安装列表和 Agent 状态。侧边栏可收起为图标栏并记住状态。设置从侧边栏底部齿轮、原生菜单“设置…”或 Ctrl/Cmd+, 以弹窗形式覆盖当前页面打开。命令面板（Ctrl/Cmd+K）按模糊评分筛选导航和操作，支持方向键和回车，未配置商店时禁用刷新操作。

已安装页按包聚合注册表技能并默认展开，本地技能单独分组。点击技能行会复制该技能在当前目标 Agent 下的调用命令；行尾详情按钮打开技能详情面板，存在不同语法时可通过菜单复制其他 Agent 的命令。点击包行可收起或展开，包行右侧信息按钮打开包详情和管理操作。搜索框常驻，筛选和排序收在可展开面板中，“管理”模式才显示复选框和批量同步/移除。中文界面下包和技能描述显示中文译文，页头提供英文原文切换。`/agents?scan=1`、`/audit?all=1`、`/audit?severity=high`、`/skills?status=drift` 这些入口只触发一次，并会清除查询参数。

## Agent 路径

每个 Agent 的 skills 目录按以下顺序解析：skillpack 配置里保存的路径 → 工具官方环境变量（`CLAUDE_CONFIG_DIR`、`CODEX_HOME`、OpenCode 用 `XDG_CONFIG_HOME`、`GEMINI_CLI_HOME`、`GROK_HOME`、`HERMES_HOME`、`PI_CODING_AGENT_DIR`）→ 用户目录下的默认位置。Agents 会标注路径来源，并允许编辑、浏览或恢复默认；WSL/UNC 路径可以手动填写。当 `SKILLPACK_HOME` 指向真实用户目录以外的地方时，Agents 顶部会显示“自定义数据目录”提示，避免把模拟路径误认为真实安装。

## 多端与技能目录

已支持的 Agent 在使用同一用户配置目录的本地入口之间共享用户级技能目录（Windows 下 `~` 是用户目录）：

| Agent       | 本地入口                                       | 用户级技能目录                                                 |
| ----------- | ---------------------------------------------- | -------------------------------------------------------------- |
| Claude Code | CLI、桌面版 Code 会话                          | `~/.claude/skills`                                             |
| Codex       | CLI、IDE 扩展、桌面 App                        | `~/.agents/skills`（共享）和 `~/.codex/skills`（兼容）         |
| OpenCode    | TUI、无头/服务端/Web、桌面 App                 | `~/.config/opencode/skills` 和 `~/.agents/skills`              |
| Gemini CLI  | 交互、无头、ACP/编辑器模式                     | `~/.gemini/skills` 和 `~/.agents/skills`                       |
| Grok        | TUI、无头、ACP/编辑器、daemon                  | `~/.grok/skills` 和 `~/.agents/skills`                         |
| OpenClaw    | Gateway、CLI、Web UI、桌面/macOS App、消息渠道 | `~/.openclaw/skills`、`~/.agents/skills` 和 workspace 技能目录 |
| Hermes      | CLI/TUI、Gateway、Dashboard、Desktop/GUI、ACP  | 默认 profile 目录（Windows 为 `%LOCALAPPDATA%\hermes\skills`） |
| Pi          | CLI/TUI、无头/JSON/RPC、packages               | `~/.pi/agent/skills` 和 `~/.agents/skills`                     |

安装到 Agent 自己的目标后，使用同一 profile 的本地入口都能看到该技能。例外情况：

- Claude Code 和 Hermes 默认不读取共享的 `.agents/skills` 目录，安装时请保留 Agent 自己的目标。
- Hermes 的命名 profile 有独立的技能目录，不会回退到默认 profile。
- OpenClaw 由 Gateway 加载技能；如果使用远程 Gateway，需要安装到 Gateway 所在主机，或使用 workspace/额外目录。
- 云/远程会话，以及连接到远程服务器的客户端，使用远程机器的文件系统，不读取本机用户目录。
- 仓库内的项目级技能目录与 skillpack 管理的用户级目标相互独立。
- 环境变量覆盖会让不同入口解析到不同目录；以 Agents 页面显示的实际路径为准。

## 隐私与更新

本地安装、列表、移除、同步和审计保持离线。应用内置一份索引作为离线后备；如果构建时检测到 GitHub 仓库地址（或设置了 `SKILLPACK_OFFICIAL_REPO`），默认从该仓库的 `registry/index.json` 获取官方索引。打开 Discover 或已安装页时，最多每天检查一次小体积的 `index.meta.json`（可在设置里改为每周或关闭），完整索引只在你点“刷新索引”时请求；安装远程条目时只下载该条目的固定归档并校验哈希。没有遥测，不执行 skill 代码。

已安装页面会把本地锁文件与当前索引比较，显示“可更新”。更新需要用户确认，会先下载并校验新版本，再替换所有已安装目标；单个目标失败时保留旧版本。应用不会静默升级已安装技能，也不会把旧索引中的固定版本自动改成最新分支。

索引更新发布流程：维护者合并 `registry-build.yml` 生成的 PR 后，GitHub 上的 `registry/index.json` 才会变化；用户在客户端刷新索引后才能看到新版本。

## 语言

界面支持 English 和简体中文，默认 English；可在“设置 → 语言”切换。包和技能描述附带简体中文机器翻译：中文界面在页头提供“英文原文”切换，完整的 SKILL.md 说明仍为英文。译文在构建时生成，缺失或与英文不一致时回退到英文。原生菜单（文件、编辑、视图、窗口、帮助）跟随界面语言切换；打包版不显示重新加载和开发者工具。技能名称、仓库名和许可证缩写保持原文。

## 商店

Discover 在刷新时读取索引，打开时检查 meta 摘要，展示来源、固定 commit、仓库星标、许可证、审计摘要和已验证的 Agent。远程安装会在本地重新校验 hash 并审计；高危默认阻断。社区条目和许可证不明的条目需要二次确认。

Discover 读取当前索引并检查 meta 摘要；已安装页面也会在有需要时检查索引更新，并在顶部提示“索引有更新”。索引条目固定 repo、path、commit 和 hash；应用据此重建下载地址，不信任索引里保存的下载链接。可见“可更新”的包可以单包或批量更新，更新前会重新检查内容并在失败时保留旧版本。细节见 `registry/README.md`。

![商店](docs/screenshots/discover.png)

## 排查问题

应用会把 JSON 行日志写到 `~/.skillpack/logs/app.log`（超过 1 MB 时轮转为 `app.log.1`）。设置 → 数据 会显示实际路径，并提供“打开日志目录”按钮。记录的内容包括：启动版本信息、页面切换、安装/移除/同步/审计结果、配置修改与导入、IPC 错误、渲染进程控制台错误和崩溃。不会记录文件内容、令牌或商店地址。

渲染进程出错时，窗口会显示错误面板和“重新加载 / 复制详情”，不会直接白屏。渲染进程崩溃会在一分钟内自动重载最多两次；之后弹出原生对话框，让你选择重新加载或退出。

## 开发

前置条件：Node.js 20+、Rust 稳定工具链（Windows 需要 MSVC 构建工具）、WebView2 运行时（Windows 11 自带）。

```bash
npm install
npm test
npm run dev
```

界面和共享代码测试使用 Vitest；Rust 后端测试使用 `cd src-tauri && cargo test`。Node CLI 和商店索引构建脚本仍保留用于仓库工具链（`npm run cli`、`npm run registry:build`）。

## 构建

```bash
npm run package
```

构建 Rust 后端和前端，并在 `src-tauri/target/release/bundle/nsis/` 生成 NSIS 安装包。如果只需要可执行文件、不需要安装包，运行 `npm run package:no-bundle`。

应用构建时会从 `SKILLPACK_OFFICIAL_REPO`、`GITHUB_REPOSITORY` 或 git `origin` 自动识别官方仓库，默认分支也可用 `SKILLPACK_OFFICIAL_BRANCH` 指定。发布前请确认仓库和默认分支与 `registry/index.json` 的地址一致；否则应用会只使用内置索引离线运行。

## 限制

- 第一版支持本地文件夹和精选 GitHub 索引；npm 分发后续再做。
- 只列出已验证会读取安装技能的目标。其他工具可以作为自定义目录添加，但不属于官方支持范围。
- 索引收录数百个社区 skill；verified 只包含在 Claude Code 和 Codex 中安装并审计过的条目。
- 目标路径按各工具的默认位置或环境变量解析；如检测有误，可在 Agents 页面修改。
- 审计是启发式的，只给证据，不保证绝对安全。

## 许可证

MIT
