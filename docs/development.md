# Development and build

## Requirements

- Node.js 20+
- Rust stable with MSVC build tools on Windows
- WebView2 runtime (included with Windows 11)

## Commands

```bash
npm install
npm test
npm run dev
```

Useful checks and builds:

```bash
npm run typecheck
npm run lint
cd src-tauri && cargo test
npm run package
npm run package:no-bundle
```

`npm run package` builds the Rust backend and renderer and produces an NSIS installer under `src-tauri/target/release/bundle/nsis/`. `npm run package:no-bundle` builds only the executable.

## Signed app releases

Pushing a `v*` tag runs the `App release` workflow, which builds the signed NSIS installer on Windows, prepares assets with `scripts/update-release-assets.mjs`, and creates or updates the GitHub Release with the installer, its `.sha256`, its `.sig`, and `latest.json`.

The repository needs two Actions secrets:

- `TAURI_SIGNING_PRIVATE_KEY` — the Tauri updater private key content (keep the key file out of version control).
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — the password for that key.

The matching public key is stored in `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`. To sign a local build, set those environment variables before running `npm run package`. Keep a private backup of the key and password: losing them prevents existing installations from accepting future updates, and anyone with the key can publish a trusted update.

Release checklist:

1. Update `version` in `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`.
2. Run the tests and checks.
3. Commit and push `main`.
4. Create and push tag `v<version>` (or run the `App release` workflow on that tag).
5. Verify the release contains the installer, `.sha256`, `.sig`, and `latest.json`, and that the checksum matches the downloaded installer.

## Official repository configuration

At build time the backend detects the official repository from `SKILLPACK_OFFICIAL_REPO`, `GITHUB_REPOSITORY`, or the git `origin` remote. `SKILLPACK_OFFICIAL_BRANCH` overrides the branch used in the official raw index URL.

Make sure the detected repository and default branch match the index URL before release. Without one, the app runs offline from the bundled index until a custom index URL is configured.

## Registry tooling

The Node CLI and registry scripts are used for repository maintenance:

```bash
npm run cli
npm run registry:build
npm run registry:check
npm run registry:verify
npm run registry:gate
```

See [registry/README.md](../registry/README.md) for source configuration and publishing.

## Hidden window for automated UI tests

The main window is created hidden and shown during startup. For automated UI tests on Windows, set `SKILLPACK_E2E_HIDDEN=1` (or pass `--hidden`) to skip `show()`, so the test window never appears, takes focus, or flashes in the taskbar. WebView2 still initializes and remains controllable through remote debugging (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port> --remote-allow-origins=*`); production runs are unaffected because the flag defaults off.
