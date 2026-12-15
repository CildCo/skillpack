# Agent paths and surfaces

skillpack resolves each agent's skills directory in this order:

1. A path saved in skillpack configuration.
2. The tool's official environment override.
3. The default folder under the user home.

The Agents page shows which source was used and lets you edit, browse, reset, or manually enter a WSL/UNC path. When `SKILLPACK_HOME` points outside the real user home, the page shows a custom-data-folder notice so simulated paths are not mistaken for real installations.

## Supported agents

| Agent       | Local surfaces                                              | User-level skills directory                                           |
| ----------- | ----------------------------------------------------------- | --------------------------------------------------------------------- |
| Claude Code | CLI, desktop Code sessions                                  | `~/.claude/skills`                                                    |
| Codex       | CLI, IDE extension, desktop app                             | `~/.agents/skills` (shared) and `~/.codex/skills` (compatible)        |
| OpenCode    | TUI, headless/server/web, desktop app                       | `~/.config/opencode/skills` and `~/.agents/skills`                    |
| Gemini CLI  | Interactive, headless, ACP/editor mode                      | `~/.gemini/skills` and `~/.agents/skills`                             |
| Grok        | TUI, headless, ACP/editor, daemon                           | `~/.grok/skills` and `~/.agents/skills`                               |
| OpenClaw    | Gateway, CLI, web UI, desktop/macOS app, messaging channels | `~/.openclaw/skills`, `~/.agents/skills`, and workspace skills        |
| Hermes      | CLI/TUI, gateway, dashboard, desktop/GUI, ACP               | Default profile directory (`%LOCALAPPDATA%\hermes\skills` on Windows) |
| Pi          | CLI/TUI, headless/JSON/RPC, packages                        | `~/.pi/agent/skills` and `~/.agents/skills`                           |

## Environment overrides

| Agent       | Environment variable                |
| ----------- | ----------------------------------- |
| Claude Code | `CLAUDE_CONFIG_DIR`                 |
| Codex       | `CODEX_HOME`                        |
| OpenCode    | `XDG_CONFIG_HOME`                   |
| Gemini CLI  | `GEMINI_CLI_HOME`                   |
| Grok        | `GROK_HOME`                         |
| OpenClaw    | Resolved from its own configuration |
| Hermes      | `HERMES_HOME`                       |
| Pi          | `PI_CODING_AGENT_DIR`               |

## Notes

- Claude Code and Hermes do not read the shared `.agents/skills` directory by default; keep the agent's own target selected.
- Hermes named profiles use separate skills directories and do not fall back to the default profile.
- OpenClaw loads skills in the Gateway. For a remote Gateway, install on the Gateway host or use workspace/extra directories.
- Remote or cloud sessions use the remote machine's filesystem, not this computer's user directories.
- Project-level skill directories inside a repository are separate from user-level targets managed by skillpack.
- Environment overrides can make different surfaces resolve different folders; trust the path shown on the Agents page.
