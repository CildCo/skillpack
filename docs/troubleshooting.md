# Troubleshooting

## Logs

The app writes JSON-lines logs to `~/.skillpack/logs/app.log` and rotates to `app.log.1` at 1 MB. Settings → Data shows the exact path and has an **Open logs folder** button. Logs include app startup versions, navigation, install/remove/sync/content-check results, configuration changes, IPC errors, renderer console errors, and renderer crashes. File contents, tokens, and registry URLs are not logged.

## Data consistency

Settings → Data → Consistency check can inspect:

- Lock entries and installed folders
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

Agent interpreter versions are cached per executable fingerprint (path, size, modification time) in `~/.skillpack/cache/agents-probe.json`. Opening the Agents page renders the cached snapshot immediately and checks changed or stale entries in the background; results arrive through an `agents-updated` event. A manual refresh forces a fresh local probe, while latest version lookups are cached for six hours in `~/.skillpack/cache/agents-latest.json`. Failed version checks retry with backoff (30s, 1m, 5m, 30m). Clearing the registry cache does not remove these files.
