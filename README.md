<div align="center">

<img src="src-tauri/icons/128x128.png" alt="skillpack icon" width="96" height="96">

# skillpack

### One local-first home for your coding-agent skills

Install once, inspect what is inside, and keep skills in sync across Claude Code, Codex, OpenCode, Gemini CLI, Grok, OpenClaw, Hermes, and Pi.

[English](README.md) | [简体中文](README.zh-CN.md)

[![Latest release](https://img.shields.io/github/v/release/CildCo/skillpack?style=flat&label=version&color=2f6f5e)](https://github.com/CildCo/skillpack/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/CildCo/skillpack/total?style=flat&color=2f6f5e)](https://github.com/CildCo/skillpack/releases/latest)
![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D4?style=flat)
![Tauri v2](https://img.shields.io/badge/built%20with-Tauri%202-24C8DB?style=flat)
![License](https://img.shields.io/badge/license-MIT-blue?style=flat)
![Local-first](https://img.shields.io/badge/local--first-no%20telemetry-0f6b46?style=flat)

**[Download](#download) · [Features](#features) · [Screenshots](#screenshots) · [Quick Start](#quick-start) · [FAQ](#faq) · [Docs](#docs)**

</div>

![skillpack Overview](docs/screenshots/overview.png)

## Why skillpack?

Coding agents each keep their skills in their own folders. Installing one skill for several agents usually means copying directories by hand, updating every copy separately, and opening scripts or hooks just to understand what a skill does. It is hard to see what changed, whether an install is healthy, or when an open session will pick up a new skill.

skillpack turns that into one local desktop workflow:

|                | Without skillpack                          | With skillpack                                                         |
| -------------- | ------------------------------------------ | ---------------------------------------------------------------------- |
| **Installing** | Copy folders into each Agent one by one    | Detect targets and install to several Agents at once                   |
| **Checking**   | Open files and guess what a skill contains | Review capabilities, scripts, hooks, and flagged patterns in one place |
| **Updating**   | Re-download and overwrite copies by hand   | Confirm explicit updates with rollback on failure                      |
| **Managing**   | Remember paths and invocation commands     | See versions, sync state, conflicts, and commands from one window      |

## Features

### One workspace for every Agent

- **Environment overview** — On first open, detect local CLIs, current and latest versions, skills directories, and installation conflicts.
- **Multi-target install** — Install one skill to several Agents at once and copy the right invocation command from its row.
- **Sync, repair, and remove** — Keep targets aligned, spot drift, and clean up copies without hunting through folders.
- **Session-aware checks** — Reuse recent probe results while switching pages, then refresh quietly when they become stale.

### Inspect before you install

- **Curated Discover catalog** — Browse reviewed sources with repository, pinned commit, license, content summary, and compatibility before installing.
- **Explainable content checks** — Static rules cover scripts, hidden characters, hook configuration, metadata permissions, and package install scripts. Each result explains what was found and what to review.
- **File preview and coverage** — Open one result at a time, preview the source file with the relevant line highlighted, and see which files were scanned or skipped.
- **Trust a version** — Mark a reviewed content version as trusted. Trust applies only to that checked content and expires when the files change.

### Safe, explicit updates

- **Pinned and verified** — Remote skills download from pinned commits and are checked against stored hashes before writing to Agent folders.
- **No silent upgrades** — Updates require confirmation, replace every installed target together, and keep the old version if a target fails.
- **Signed app updates** — Check for a new skillpack version on startup or in **Settings → About**, confirm, and install after signature verification. See [Updates and registry](docs/updates.md#app-updates).
- **Content confirmations** — Packages with hooks or flagged content ask before installation or update; strict mode can block review items.
- **Skill code is never executed** — skillpack installs and inspects files only. Content checks are heuristic guidance, not a safety guarantee.

### Built for daily use

- **Favorites and notes** — Pin frequently used skills to a dedicated page with your own reminders.
- **Readable diagnostics** — **Settings → Data → Recent activity** turns recent actions and errors into plain-language rows, with correlation IDs linking them to local logs.
- **Clear Agent guidance** — After an install or update, a compact note explains that open sessions may need a new session or restart, with a Claude Code `/reload-skills` hint.
- **Local-first by design** — Local management works offline, no telemetry is collected, and the app ships with an offline index.
- **Lightweight index checks** — Metadata checks follow a daily, weekly, or disabled interval. Full index refreshes use ETags, hash validation, and automatic jsDelivr fallback.

## Screenshots

<table>
<tr>
<td align="center" width="50%">
<img src="docs/screenshots/overview.png" alt="skillpack overview showing attention items, detected agents, and recently installed skills" width="100%"><br>
<sub><b>Overview</b> — what needs attention and what to do next</sub>
</td>
<td align="center" width="50%">
<img src="docs/screenshots/agents.png" alt="skillpack Agents page showing detected CLI versions, skills folders, and installation conflicts" width="100%"><br>
<sub><b>Agents</b> — versions, paths, and installation conflicts</sub>
</td>
</tr>
<tr>
<td align="center" width="50%">
<img src="docs/screenshots/discover.png" alt="skillpack Discover catalog with curated packages, licenses, and compatibility" width="100%"><br>
<sub><b>Discover</b> — browse curated sources and inspect packages</sub>
</td>
<td align="center" width="50%">
<img src="docs/screenshots/content-check.png" alt="skillpack Content check page with a summary list, compact findings, and an expanded finding detail" width="100%"><br>
<sub><b>Content check</b> — summary list, compact findings, and detailed evidence</sub>
</td>
</tr>
<tr>
<td align="center" width="50%">
<img src="docs/screenshots/installed.png" alt="skillpack Installed page with server packages, local skills, and available updates" width="100%"><br>
<sub><b>Installed</b> — packages collapsed by default, local skills, and update controls</sub>
</td>
<td align="center" width="50%">
<img src="docs/screenshots/package.png" alt="skillpack package detail page with skills, source information, and update actions" width="100%"><br>
<sub><b>Package details</b> — skills, source, and update actions in one view</sub>
</td>
</tr>
</table>

## Supported agents

skillpack manages skills for eight coding agents. Each directory is resolved from skillpack configuration, the tool's official environment override, or the default user folder.

| Agent       | User-level skills directory                                           | Environment override                |
| ----------- | --------------------------------------------------------------------- | ----------------------------------- |
| Claude Code | `~/.claude/skills`                                                    | `CLAUDE_CONFIG_DIR`                 |
| Codex       | `~/.agents/skills`, `~/.codex/skills`                                 | `CODEX_HOME`                        |
| OpenCode    | `~/.config/opencode/skills`, `~/.agents/skills`                       | `XDG_CONFIG_HOME`                   |
| Gemini CLI  | `~/.gemini/skills`, `~/.agents/skills`                                | `GEMINI_CLI_HOME`                   |
| Grok        | `~/.grok/skills`, `~/.agents/skills`                                  | `GROK_HOME`                         |
| OpenClaw    | `~/.openclaw/skills`, `~/.agents/skills`, workspace skills            | Resolved from its own configuration |
| Hermes      | Default profile directory (`%LOCALAPPDATA%\hermes\skills` on Windows) | `HERMES_HOME`                       |
| Pi          | `~/.pi/agent/skills`, `~/.agents/skills`                              | `PI_CODING_AGENT_DIR`               |

Full directory notes, surface differences, and caveats: [Agent paths and surfaces](docs/agents.md).

## Download

[**Download the latest Windows x64 installer**](https://github.com/CildCo/skillpack/releases/latest)

| Requirement | Details                                                         |
| ----------- | --------------------------------------------------------------- |
| OS          | Windows 10 or Windows 11, x64                                   |
| Runtime     | Microsoft Edge WebView2 Runtime                                 |
| Installer   | NSIS setup, per-user install                                    |
| Checksum    | `skillpack_<version>_x64-setup.exe.sha256` on the Releases page |

Verify a downloaded installer:

```powershell
certutil -hashfile skillpack_<version>_x64-setup.exe SHA256
```

> Current builds target Windows x64. Other platforms are not officially packaged yet.

## Quick Start

1. **Check your environment** — Open **Agents**. skillpack detects each Agent's version, skills folder, and any installation conflicts.
2. **Add or discover a skill** — Add a local folder from **Installed → Add skill**, or pick a source from **Discover** and inspect its content summary first.
3. **Choose targets and install** — Install to one or more Agents at once, then manage, sync, or remove copies from **Installed**.
4. **Refresh open sessions** — Already-open Agent sessions may need a new session or restart before a new or updated skill appears. For Claude Code, try `/reload-skills` first.

## Privacy and safety

- **Local-first** — Local add, list, sync, remove, and content check flows work offline, and no telemetry is collected.
- **Skill code is never executed** — skillpack only reads, checks, and writes skill files.
- **Pinned remote installs** — Remote entries resolve to a pinned commit and are verified against stored hashes before writing.
- **Explicit updates** — Installed skills are never upgraded silently; updates are confirmed and rolled back if a target fails.
- **Transparent index refresh** — Opening Discover or Installed checks a small metadata file at most once per configured interval; the full index is fetched only on refresh and never trusts download links from the index.
- **No server to run** — The production desktop app embeds its interface and does not listen on a local port.

Content checks are heuristic. They help you spot things worth reviewing, but they cannot guarantee that a skill is safe. Use the source, maintainer, and your own judgement before installing.

More detail: [Updates and registry](docs/updates.md) and [Registry maintenance](registry/README.md).

## FAQ

**Does skillpack run my skill code?**
No. It installs, copies, and statically inspects files. Hooks and scripts are only executed later by the Agent you install them into.

**Do I need to start a server or open a port?**
No. skillpack is a local desktop app; production builds embed the interface and do not run a local web server.

**Will it overwrite an existing skill with the same name?**
No. A same-name skill from a different source is kept separate, and replacing a different version requires explicit confirmation.

**Do already-open Agent sessions load new skills immediately?**
It depends on the Agent and version. Start a new session first; if the skill still does not appear, restart the Agent client. Claude Code can try `/reload-skills` without restarting.

**Where are configuration, installed state, and logs stored?**
Under `~/.skillpack` in your user folder. **Settings → Data** shows the exact path, opens the folders, provides a plain-language **Recent activity** view, and runs consistency checks and cache cleanup. See [Troubleshooting](docs/troubleshooting.md).

**How do I manage an Agent that is not in the built-in list?**
Add its skills directory as a custom directory on the **Agents** page. Built-in targets are limited to Agents verified to read skills from the managed folders. See [Agent paths and surfaces](docs/agents.md).

**How do updates work?**
The local lock file is compared with the current registry index. Updates are explicit, re-check content before applying, replace all installed targets together, and restore the previous files if a target fails. See [Updates and registry](docs/updates.md).

**Why is only Windows x64 packaged right now?**
The current release targets Windows x64 with WebView2. Other platforms are not officially supported yet.

## Development

Requirements: Node.js 20+, Rust stable with MSVC build tools on Windows, and WebView2.

```bash
npm install
npm test
npm run dev
```

Useful commands:

```bash
npm run typecheck
npm run lint
cd src-tauri && cargo test
npm run package
```

`npm run package` builds the Rust backend and renderer and writes an NSIS installer under `src-tauri/target/release/bundle/nsis/`. See [Development and build](docs/development.md) for details.

## Contributing

- Suggest a new skill source by following [registry/submissions/README.md](registry/submissions/README.md).
- Open an issue for bugs or feature requests using the repository issue templates.
- Keep public content free of private paths, credentials, and personal information.

## Docs

- [Agent paths and surfaces](docs/agents.md)
- [Updates and registry](docs/updates.md)
- [Development and build](docs/development.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Registry maintenance](registry/README.md)

## License

[MIT](LICENSE)
