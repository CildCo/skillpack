# Agent 路径与入口

skillpack 按以下顺序解析每个 Agent 的技能目录：

1. skillpack 配置里保存的路径。
2. 工具官方环境变量。
3. 用户目录下的默认位置。

Agents 页面会显示路径来源，并支持编辑、浏览、恢复默认或手动填写 WSL/UNC 路径。当 `SKILLPACK_HOME` 指向真实用户目录以外时，页面会显示“自定义数据目录”提示，避免把模拟路径当成真实安装。

## 支持的 Agent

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

## 环境变量覆盖

| Agent       | 环境变量              |
| ----------- | --------------------- |
| Claude Code | `CLAUDE_CONFIG_DIR`   |
| Codex       | `CODEX_HOME`          |
| OpenCode    | `XDG_CONFIG_HOME`     |
| Gemini CLI  | `GEMINI_CLI_HOME`     |
| Grok        | `GROK_HOME`           |
| OpenClaw    | 由自身配置解析        |
| Hermes      | `HERMES_HOME`         |
| Pi          | `PI_CODING_AGENT_DIR` |

## 注意事项

- Claude Code 和 Hermes 默认不读取共享的 `.agents/skills` 目录，安装时请保留 Agent 自己的目标。
- Hermes 的命名 profile 有独立技能目录，不会回退到默认 profile。
- OpenClaw 由 Gateway 加载技能；远程 Gateway 需要安装到 Gateway 所在主机，或使用 workspace/额外目录。
- 云/远程会话，以及连接到远程服务器的客户端，使用远程机器的文件系统，不读取本机用户目录。
- 仓库内的项目级技能目录与 skillpack 管理的用户级目标相互独立。
- 环境变量覆盖会让不同入口解析到不同目录；请以 Agents 页面显示的实际路径为准。
