# skillpack

**Install, inspect, and keep agent skills in sync across every coding agent you use.**

[English](README.md) | [简体中文](README.zh-CN.md)

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![Platform: Windows](https://img.shields.io/badge/platform-Windows%20x64-0078D4.svg)
![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB.svg)

![skillpack Overview](docs/screenshots/overview.png)

skillpack is a local-first Windows desktop app for managing agent skills from one place. It detects supported agents, installs local or curated remote skills, shows what each skill contains, and keeps installed packages consistent across targets.

## Highlights

- **One workspace for every agent** — detect supported agent folders, install a skill into multiple targets at once, copy the right invocation command, and remove or repair installs.
- **Curated Discover catalog** — browse a reviewed registry, inspect source repository, pinned commit, license, content summary, and compatibility before installing.
- **Install with verification** — every remote entry is pinned to a commit, checked against expected hashes, and downloaded without executing skill code.
- **Content and permission overview** — see whether a skill is docs-only or ships scripts/hooks, with review items surfaced before installation or updates.
- **Safe updates** — installed packages are compared with the current index; updates require confirmation, replace every installed target, and keep the old version if a target fails.
- **Favorites and notes** — pin frequently used skills to a dedicated page with your own reminders.
- **Local-first by design** — local management works offline, no telemetry is collected, and remote index checks are lightweight and configurable.

## Screenshots

| Overview                                   | Installed packages                                    |
| ------------------------------------------ | ----------------------------------------------------- |
| ![Overview](docs/screenshots/overview.png) | ![Installed packages](docs/screenshots/installed.png) |
| **Discover**                               | **Package details**                                   |
| ![Discover](docs/screenshots/discover.png) | ![Package details](docs/screenshots/package.png)      |

## Install

Download the latest **Windows x64 installer** from the Releases page, run the NSIS setup, and launch skillpack.

On first launch:

1. Open **Agents** and confirm the detected skill folders.
2. Add a local skill folder or pick one from **Discover**.
3. Manage, update, or remove packages from **Installed**.

> Current builds target Windows x64 with WebView2. Other platforms are not officially supported yet.

## Supported agents

skillpack manages skills for Claude Code, Codex, OpenCode, Gemini CLI, Grok, OpenClaw, Hermes, and Pi. Each agent's directory is resolved from skillpack configuration, its official environment override, or its default user folder.

See [Agent paths and surfaces](docs/agents.md) for the full directory table, environment variables, and agent-specific notes.

## Privacy and update model

- Local add, list, sync, remove, and content check flows work offline.
- The app ships with a bundled index and can fetch an official GitHub index when configured.
- Opening Discover or Installed checks a small `index.meta.json` at most once per configured interval; the full index is fetched only when you refresh, with a longer timeout and automatic jsDelivr fallback if the official GitHub raw source is unavailable.
- Remote skills download from a pinned commit and are checked against stored hashes before writing to agent folders.
- Skill code is never executed. Content checks are heuristic and help you review what a skill contains; they are not a security guarantee.
- Installed skills are not upgraded silently. Updates are explicit, confirmed, and rolled back if a target fails.

More detail: [Updates and registry](docs/updates.md) and [Registry maintenance](registry/README.md).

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

## Troubleshooting

Logs are written to `~/.skillpack/logs/app.log`. Settings → Data can open the data and log folders, run a consistency check, and clean unused cache. See [Troubleshooting](docs/troubleshooting.md) for recovery details.

## Limitations

- Windows x64 is the current packaged target.
- Built-in targets are limited to agents verified to read skills from the managed folders; other tools can be added manually but are not official targets.
- The registry includes community-maintained entries; source labels describe who maintains a repository, not whether its contents are safe.
- Content checks are heuristic and may miss issues.

## License

[MIT](LICENSE)
