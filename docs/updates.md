# Updates and registry

## Index model

The registry is built from `registry/sources.yaml`, `registry/directories/*.yaml`, and `registry/marketplaces.yaml`. Every entry pins a repository, path, commit, and content hash. The app reconstructs download URLs from those values and does not trust download links stored in the index.

The app ships with a bundled index for offline use. For the official registry, the app uses whichever of the cached index and the bundled index is newer, so installing a new app release can bring a newer catalog without waiting for a refresh. Custom index URLs always prefer their own cache. When an official repository is configured at build time, or a custom index URL is set in Settings, the app can compare a small `index.meta.json` summary with the local copy.

## Checking and refreshing

- Opening Discover or Installed checks `index.meta.json` at most once per configured interval (daily, weekly, or off).
- The full index is downloaded only when you explicitly refresh.
- Checks use ETag where supported and are stored per source URL; ETags are never reused across different hosts.
- Cached index and metadata are tied to their canonical source URL and validated against the stored index hash; a mismatch falls back to the bundled index.
- Official GitHub index requests try `raw.githubusercontent.com` and the jsDelivr mirror concurrently, using whichever responds first, so a slow or unavailable primary source does not block refreshes. Custom index URLs are not rewritten automatically.
- Metadata checks use a 6-second total timeout per source; full index refreshes allow up to 120 seconds, a 15-second connect timeout, and a 30-second idle read timeout, with a 32 MB response cap.
- The app does not require a network connection at startup.

## Installing and updating

- Remote installs download the pinned commit and verify file manifests and skill hashes before writing to agent folders.
- Installed compares locked commits and hashes with the current index and marks packages as updateable.
- Updating requires user confirmation, re-checks content, replaces all installed targets together, and restores the previous files if a target fails. The lock file is updated only after success.
- Upstream skills that disappear are reported rather than silently deleted. New upstream skills are not installed automatically.
- Installed skills are never upgraded silently, and an outdated index never falls back to the latest branch automatically.
- Old unreferenced source cache folders are cleaned after updates and removals.

## App updates

- On startup (after a short delay) and from **Settings → About → Check for updates**, the app checks the latest GitHub release manifest (`latest.json`) for a newer skillpack version.
- Updates are never installed silently. You see the version and confirm before the download starts.
- The installer is downloaded from GitHub Releases and verified against the public key bundled in the app, including the signed version, before it runs. If checking, downloading, or verification fails, the current version stays in place.
- On Windows the signed NSIS installer runs in passive mode and restarts the app when finished.
- Versions before v0.5.0 do not include the updater and must be replaced once by installing v0.5.0 manually. From v0.5.0 onward, newer releases update from inside the app.

## Official index builds

Build-time official repository detection uses `SKILLPACK_OFFICIAL_REPO`, then `GITHUB_REPOSITORY`, then the git `origin` remote. `SKILLPACK_OFFICIAL_BRANCH` overrides the detected branch.

The `Registry build` workflow runs on a schedule, builds the index, and opens a pull request. The published GitHub index changes only after that PR is reviewed and merged. Maintainer steps are documented in [registry/README.md](../registry/README.md).
