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
