# Troubleshooting

## Logs

The app writes JSON-lines logs to `~/.skillpack/logs/app.log` and rotates to `app.log.1` at 1 MB. Settings → Data shows the exact path, has an **Open logs folder** button, and includes a **Recent activity** panel that shows the latest actions and errors in plain language (refreshed on demand; it reads the existing log files and does not create new storage). Each IPC call carries an `actionId` (written on every event from that call) so related entries can be followed in the log. Error entries include a machine-readable `code` (for example `CONTENT_BLOCKED`). Interactive native dialogs (folder picker, config export/import) are excluded from slow-IPC noise. Logs include app startup versions, navigation, install/remove/sync/content-check results (`content.checked` for live re-checks), configuration changes, IPC errors, renderer console errors, renderer crashes, and per-agent probe issues (`agents.probe.issue`). File contents and tokens are not logged; a custom registry URL is logged with credentials removed.

## Data consistency

Settings → Data → Consistency check can inspect:

- Lock entries and installed folders
- Installed file hashes against the lock hash (reported as a hash mismatch)
- Package component files and runtime folders
- Unused source cache folders
- Leftover hooks in Claude settings
- Old hook backup files

**Clean unused cache** removes source caches not referenced by installed skills. It does not affect installed skills.

## Renderer recovery

If the renderer fails, the window shows an error panel with **Reload app** and **Copy details** instead of a blank page. A crashed renderer is reloaded automatically up to twice in a minute; after that a native dialog offers Reload or Quit.

## Custom data folder

When `SKILLPACK_HOME` points outside the real user home, the Agents page shows a notice. To manage the real user installation again, unset `SKILLPACK_HOME` and restart the app.

## Native hooks

Package hooks are only installed for Claude Code and only when explicitly selected. Removing a package or updating its components keeps hooks removed or updated through the same flow. If Claude settings cannot be read, the app reports the failure instead of assuming cleanup succeeded.

## Agent detection and refresh

Agent interpreter versions are cached per executable fingerprint (path, size, modification time) in `~/.skillpack/cache/agents-probe.json`. Opening the Agents page renders the cached snapshot immediately and checks changed or stale entries in the background; results arrive through an `agents-updated` event. A manual refresh recalculates agent folders and conflicts and reuses cached results for successful CLIs whose executable fingerprint is unchanged; missing, changed, failed, or timed-out entries are probed again. Failed version checks retry with backoff (30s, 1m, 5m, 30m) and each failed probe is also logged as `agents.probe.issue` with the error kind. The first probe runs up to four CLIs concurrently. Latest version lookups are cached for six hours in `~/.skillpack/cache/agents-latest.json`. Clearing the registry cache does not remove these files.

## App updates

App update checks read `https://github.com/CildCo/skillpack/releases/latest/download/latest.json` and download the installer from GitHub Releases, so the network must reach `github.com` and `release-assets.githubusercontent.com`. If GitHub is slow or blocked, turn on a proxy/VPN for the update check, or download the installer manually from GitHub Releases. Checks time out after 15 seconds; failures are logged as `ipc.error` with channel `app:updateCheck` and leave the current version unchanged.

## Blocked installs and host verification

When the install check is set to Strict mode and a package has review items, installation is blocked and the dialog shows **Install blocked** with an **Open settings** button; the error log records code `CONTENT_BLOCKED`. Host visibility checks (codex, gemini, opencode) reuse a per-target result for 10 seconds and coalesce concurrent checks into one CLI call; failures are not cached, and `skills.verify` logs include `cached` and `durationMs`.
