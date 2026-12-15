# Submitting a skill

1. Copy the YAML shape from an existing submission.
2. Point `source.repo/path/ref` at the exact skill folder.
3. Open a PR. CI validates the source, manifest, size, symlinks, license, and audit.
4. A maintainer reviews it. Accepted entries start as `community`; only reviewed entries become `verified`.

```yaml
id: obra-superpowers-skills-brainstorming
source:
  repo: obra/superpowers
  path: skills/brainstorming
  ref: main
license: MIT
categories: [planning]
compatibility:
  claude: native
  codex: unknown
notes: 通过提问把想法收敛成设计。
```
