# skillpack

A local-first desktop app built with Tauri v2 and React for installing, managing, and checking the content of agent skills across Claude Code, Codex, OpenCode, Gemini CLI, Grok, OpenClaw, Hermes, and Pi. The desktop backend is written in Rust and uses the system WebView2 runtime on Windows.

![Dashboard](docs/screenshots/dashboard.png)

## What it does

- Detect installed agents and their skills directories.
- Scan your home folder and one optional folder for skill directories; nothing is added until you confirm.
- Install a local skill folder into multiple agents in one action, with a review step for content findings, duplicate versions, and per-target retries.
- Discover a curated registry of skills, inspect source, stars, license, content and permissions, and compatibility, then install from a pinned commit.
- List, search, filter, inspect, bulk sync, and remove installed packages and local skills; package rows expand to their skills and components.
- Check installed skills one by one or all at once, with cancel, progress, attention and confidence filters, grouping by skill or file, and file reveal.
- Export and import configuration, inspect data paths, and see app versions under Settings.
- Check records come from install time or the last check; the UI labels them instead of presenting them as live results.

## Workbench

The Overview is a workbench: start actions for adding, discovering, finding agent directories, refreshing the store, and checking content; a dismissible setup checklist; attention rows for drift, check results, and index updates; recent installs; and live agent status. The sidebar collapses to an icon rail and remembers the choice. Settings opens as a modal over the current page from the sidebar footer gear, the native Settings menu item, or Ctrl/Cmd+,. The command palette (Ctrl/Cmd+K) filters nav and actions by fuzzy score, supports arrow keys and Enter, and disables actions that need a configured store.

Installed groups registry skills by package and expands packages by default, with local skills kept separate. Clicking a skill row copies its invocation command for the installed Agent; a details button opens the skill panel, and a menu lists other Agent syntaxes when they differ. Clicking a package header collapses or expands it, while its info button opens package details and actions. Search stays visible, filters and sorting live in a collapsible panel, and Manage reveals checkboxes plus bulk sync and removal. In the Chinese interface, package and skill descriptions show translations with an English-original toggle in the header. `/agents?scan=1`, `/audit?all=1`, `/audit?attention=review`, and `/skills?status=drift` deep links run once and clear their query parameter.

## Agent paths

Each Agent's skills directory is resolved in this order: a path saved in skillpack's config, then the tool's official environment override (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `XDG_CONFIG_HOME` for OpenCode, `GEMINI_CLI_HOME`, `GROK_HOME`, `HERMES_HOME`, `PI_CODING_AGENT_DIR`), then the default folder under the user home. Agents shows where the path came from and lets you edit, browse, or reset it; WSL/UNC paths can be entered manually. When `SKILLPACK_HOME` points somewhere other than the real user home, Agents shows a custom-data-folder banner so simulated paths are not mistaken for a real installation.

## Agent surfaces

Supported Agents share their user-level skills directory across local surfaces that use the same user profile (on Windows, `~` is the user folder):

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

Installing into an Agent's own target makes the skill available to all local surfaces using that profile. Exceptions:

- Claude Code and Hermes do not read the shared `.agents/skills` directory by default; keep the Agent's own target selected.
- Hermes named profiles have separate skills directories and do not fall back to the default profile.
- OpenClaw loads skills in the Gateway; for a remote Gateway, install on the Gateway host or use workspace/extra directories.
- Remote/cloud sessions and clients attached to a remote server use the remote machine's filesystem, not this computer's user directories.
- Project-level skill directories in a repository are separate from the user-level targets skillpack manages.
- Environment overrides can make surfaces resolve different directories; trust the resolved path shown on the Agents page.

## Privacy and updates

Local install, list, remove, sync, and content check flows stay offline. A bundled index is kept as an offline fallback; when the build detects a GitHub repository (or `SKILLPACK_OFFICIAL_REPO` is set), the official index is fetched from that repository's `registry/index.json`. Opening Discover or Installed checks the small `index.meta.json` at most once per configured interval (daily by default, weekly or off in Settings); the full index is fetched only when you click Refresh, and remote installs download that entry's pinned archive with hash verification. There is no telemetry, and skill code is never executed.

Installed compares local lock entries with the current index and marks packages or skills as “Update available”. Updates require confirmation, download and verify the new pinned version, and replace every installed target; a failed target keeps the old version. Installed skills are never upgraded silently, and a stale index never falls back to the latest branch automatically.

Index publishing: the GitHub index changes only after a maintainer merges the PR created by `registry-build.yml`; clients see new versions after refreshing their index.

## Language

The interface supports English and Simplified Chinese. English is the default; change it under Settings → Language. Package and skill descriptions include Simplified Chinese machine translations: in the Chinese interface they are shown with an “English original” toggle in the package detail, while full SKILL.md instructions remain in English. Translations are generated at build time and fall back to English when missing or stale. The native menu (File, Edit, View, Window, Help) follows the selected interface language; the packaged build hides reload and developer tools. Skill names, repository names, and license IDs stay in their original language.

## Discover

Discover reads the registry index on refresh and checks the meta summary when it opens. It shows the source, pinned commit, repository stars, license, content summary, and tested-agent badges. Source labels mean: Official source = maintained by the project or vendor; Community source = community-maintained. They describe the source only, not content safety. Maintainer install checks remain internal. Remote installs are hashed and checked locally; packages with scripts or auto-run items ask for confirmation before installing. Community and unknown-license entries require an explicit confirmation. Package and skill descriptions show Chinese translations in the Chinese interface; the package detail has an “English original” toggle and a machine-translation note.

Discover reads the registry index on refresh and checks the meta summary when it opens. Installed also checks for index updates when due and shows a refresh banner. The registry index is built from `registry/sources.yaml`, `registry/directories/*.yaml`, and `registry/marketplaces.yaml` by `.github/workflows/registry-build.yml`; the workflow fills the index URL from the GitHub repository and default branch. Source addresses live in the registry, so adding a source or entry does not require an app release. Every entry pins repo, path, commit, and hash; the app reconstructs the archive URL from those values instead of trusting a stored download link. Installed packages marked “Update available” can be updated individually or in bulk; updates re-check content and roll back on failure. See `registry/README.md`.

![Discover](docs/screenshots/discover.png)

## Troubleshooting

The app writes a JSON-lines log to `~/.skillpack/logs/app.log` (rotated to `app.log.1` at 1 MB). Settings → Data shows the exact path and has an **Open logs folder** button. Logged events include app start with versions, page navigation, install/remove/sync/content check results, configuration changes and imports, IPC errors, renderer console errors, and renderer crashes. File contents, tokens, and registry URLs are not logged.

If the renderer fails, the window shows an error panel with **Reload app** and **Copy details** instead of going blank. A crashed renderer is reloaded automatically up to twice in a minute; after that a native dialog offers Reload or Quit.

## Development

Prerequisites: Node.js 20+, a stable Rust toolchain with the MSVC build tools on Windows, and the WebView2 runtime (built into Windows 11).

```bash
npm install
npm test
npm run dev
```

Renderer and shared tests run with Vitest. Rust backend tests run with `cd src-tauri && cargo test`. The Node CLI and registry build scripts remain available for repository tooling (`npm run cli`, `npm run registry:build`).

## Build

```bash
npm run package
```

This builds the Rust backend and renderer and produces an NSIS installer at `src-tauri/target/release/bundle/nsis/`. To build only the executable without an installer, run `npm run package:no-bundle`.

The build detects the official repository from `SKILLPACK_OFFICIAL_REPO`, `GITHUB_REPOSITORY`, or the git `origin` remote; use `SKILLPACK_OFFICIAL_BRANCH` to override the detected branch. Make sure the repository and default branch match the index URL before release; without one, the app runs offline from the bundled index.

## Limits

- v1 supports local folders and the curated GitHub registry; npm distribution comes later.
- Only targets verified to read installed skills are listed. Other tools can be added as custom directories, but that is not an official support claim.
- The registry indexes several hundred community skills. Source labels describe who maintains the repository, not content safety.
- Target paths follow each tool's default location or environment override; edit them on the Agents page if detection differs.
- Content checks are heuristic; they show what the scanner can see and do not guarantee safety.

## License

MIT
