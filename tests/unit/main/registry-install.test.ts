import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as tar from 'tar';
import { describe, expect, it } from 'vitest';
import { hashSkillDir } from '../../../src/core/fs-utils.js';
import { registrySourceCacheDir } from '../../../src/core/registry.js';
import { buildFileManifest } from '../../../src/core/registry-manifest.js';
import type { RegistryEntry } from '../../../src/core/types.js';
import { installFromRegistry } from '../../../src/main/registry-install.js';
import { makeTempHome } from '../../helpers/temp-home.js';

function archiveFixture(name = 'demo-skill'): {
  dir: string;
  skillDir: string;
} {
  const dir = mkdtempSync(join(process.cwd(), 'tmp', 'registry-install-'));
  const root = join(dir, 'repo-abc');
  const skillDir = join(root, 'skills', name);
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: demo\n---\n`,
  );
  return { dir, skillDir };
}

async function entryFor(
  name = 'demo-skill',
): Promise<{ entry: RegistryEntry; archivePath: string; skillDir: string }> {
  const { dir, skillDir } = archiveFixture(name);
  const archivePath = join(dir, 'repo.tar.gz');
  await tar.c({ gzip: true, file: archivePath, cwd: dir }, ['repo-abc']);
  return {
    archivePath,
    skillDir,
    entry: {
      id: `example-skills-${name}`,
      name,
      description: 'demo',
      source: {
        repo: 'example/skills',
        path: `skills/${name}`,
        ref: 'main',
        commit: 'a'.repeat(40),
        url: 'https://github.com/example/skills',
        archiveUrl: `https://codeload.github.com/example/skills/tar.gz/${'a'.repeat(40)}`,
      },
      license: 'MIT',
      stars: 1,
      lastCommit: '2026-12-10T00:00:00Z',
      categories: [],
      compatibility: { claude: { support: 'native', tested: true } },
      audit: { high: 0, medium: 0, low: 0, top: [], scannedAt: 'x' },
      hash: await hashSkillDir(skillDir),
      kind: 'skill',
      hosts: ['claude'],
      files: await buildFileManifest(skillDir),
      readmeExcerpt: '',
      tier: 'verified',
    },
  };
}

describe('installFromRegistry', () => {
  it('installs a verified entry into two targets and writes the GitHub source', async () => {
    const home = makeTempHome();
    const { entry, archivePath } = await entryFor();
    const result = await installFromRegistry({
      home,
      entry,
      targetIds: ['claude', 'codex'],
      archivePath,
    });
    expect(result.results.every((item) => item.ok)).toBe(true);
    expect(result.content?.summary.review).toBe(0);
  });

  it('uses the local archive directory when no archive is passed', async () => {
    const home = makeTempHome();
    const { entry, archivePath } = await entryFor();
    const dir = mkdtempSync(join(process.cwd(), 'tmp', 'registry-archives-'));
    await copyFile(
      archivePath,
      join(dir, `example-skills-${entry.source.commit}.tar.gz`),
    );
    const previous = process.env.SKILLPACK_REGISTRY_ARCHIVE_DIR;
    process.env.SKILLPACK_REGISTRY_ARCHIVE_DIR = dir;
    try {
      const result = await installFromRegistry({
        home,
        entry,
        targetIds: ['claude'],
      });
      expect(result.results.every((item) => item.ok)).toBe(true);
    } finally {
      if (previous === undefined) {
        delete process.env.SKILLPACK_REGISTRY_ARCHIVE_DIR;
      } else {
        process.env.SKILLPACK_REGISTRY_ARCHIVE_DIR = previous;
      }
    }
  });

  it('installs a normalized single-skill entry whose root is the skill', async () => {
    const home = makeTempHome();
    const { entry, archivePath } = await entryFor();
    const normalized: RegistryEntry = {
      ...entry,
      skills: [
        {
          id: entry.id,
          name: entry.name,
          description: entry.description,
          path: entry.source.path,
          hash: entry.hash,
          files: entry.files,
        },
      ],
    };
    const result = await installFromRegistry({
      home,
      entry: normalized,
      targetIds: ['claude'],
      archivePath,
    });
    expect(result.results.every((item) => item.ok)).toBe(true);
  });

  it('refuses community without confirmation', async () => {
    const home = makeTempHome();
    const { entry, archivePath } = await entryFor();
    await expect(
      installFromRegistry({
        home,
        entry: { ...entry, tier: 'community' },
        targetIds: ['claude'],
        archivePath,
      }),
    ).rejects.toThrow(/confirm/i);
  });

  it('refuses a hash mismatch', async () => {
    const home = makeTempHome();
    const { entry, archivePath } = await entryFor();
    await expect(
      installFromRegistry({
        home,
        entry: { ...entry, hash: 'b'.repeat(64) },
        targetIds: ['claude'],
        archivePath,
      }),
    ).rejects.toThrow(/hash/i);
  });

  it('requires confirmation for executable content', async () => {
    const home = makeTempHome();
    const { entry, archivePath } = await entryFor();
    const withContent: RegistryEntry = {
      ...entry,
      content: {
        level: 'scripts',
        capabilities: {
          scripts: 1,
          hooks: 0,
          network: false,
          subprocess: false,
          env: false,
          writes: false,
          credentialPaths: true,
        },
        findings: [],
        summary: { review: 0, notice: 0, info: 0 },
        scannedAt: 'x',
        scannerVersion: 1,
      },
    };
    await expect(
      installFromRegistry({
        home,
        entry: withContent,
        targetIds: ['claude'],
        archivePath,
      }),
    ).rejects.toThrow(/content confirmation/i);
    const result = await installFromRegistry({
      home,
      entry: withContent,
      targetIds: ['claude'],
      archivePath,
      confirmContent: true,
    });
    expect(result.results.every((item) => item.ok)).toBe(true);
  });

  it('re-extracts a tampered cached source instead of trusting the directory name', async () => {
    const home = makeTempHome();
    const { entry, archivePath } = await entryFor();
    const cacheDir = registrySourceCacheDir(home, entry.hash);
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(
      join(cacheDir, 'SKILL.md'),
      '---\nname: demo-skill\ndescription: tampered\n---\n',
    );
    await installFromRegistry({
      home,
      entry,
      targetIds: ['claude'],
      archivePath,
    });
    expect(
      readFileSync(
        join(home, '.claude', 'skills', 'demo-skill', 'SKILL.md'),
        'utf8',
      ),
    ).toContain('description: demo');
  });

  it('cleans the downloaded archive temp directory', async () => {
    const home = makeTempHome();
    const { entry, archivePath } = await entryFor();
    await installFromRegistry({
      home,
      entry,
      targetIds: ['claude'],
      download: async (_url, destination) => {
        await copyFile(archivePath, destination);
      },
    });
    const cacheRoot = join(home, '.skillpack', 'cache');
    const leftovers = readdirSync(cacheRoot).filter((name) =>
      name.startsWith('archives-'),
    );
    expect(leftovers).toEqual([]);
  });
});

describe('installFromRegistry transport ladder', () => {
  it('uses the first transport that succeeds and records attempts', async () => {
    const home = makeTempHome();
    const { entry, skillDir } = await entryFor('ladder-skill');
    const transports = [
      {
        id: 'archive' as const,
        available: async () => true,
        fetch: async () => {
          throw new Error(
            'HTTP 404 for https://codeload.github.com/example/skills',
          );
        },
      },
      {
        id: 'raw' as const,
        available: async () => true,
        fetch: async () => ({ dir: skillDir, bytes: 10 }),
      },
    ];
    const result = await installFromRegistry({
      home,
      entry,
      targetIds: ['claude'],
      transports,
    });
    expect(result.acquiredBy).toBe('raw');
    expect(result.attempts.map((attempt) => attempt.outcome)).toEqual([
      'failed',
      'ok',
    ]);
  });
});

describe('package installs', () => {
  it('installs only the selected skills from a package', async () => {
    const home = makeTempHome();
    const pkg = mkdtempSync(join(process.cwd(), 'tmp', 'pkg-install-'));
    const skills = [];
    for (const name of ['one', 'two']) {
      const dir = join(pkg, 'skills', name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, 'SKILL.md'),
        `---\nname: ${name}\ndescription: demo\n---\n`,
      );
      skills.push({
        id: name,
        name,
        description: 'demo',
        path: `skills/${name}`,
        hash: await hashSkillDir(dir),
        files: [],
        audit: { high: 0, medium: 0, low: 0, top: [], scannedAt: 'x' },
      });
    }
    const entry: RegistryEntry = {
      id: 'example-pkg',
      name: 'example-pkg',
      description: 'demo package',
      source: {
        repo: 'example/pkg',
        path: '',
        ref: 'main',
        commit: 'a'.repeat(40),
        url: '',
        archiveUrl: '',
      },
      license: 'MIT',
      stars: 0,
      lastCommit: '',
      categories: [],
      compatibility: { claude: { support: 'native', tested: true } },
      audit: { high: 0, medium: 0, low: 0, top: [], scannedAt: 'x' },
      hash: 'c'.repeat(64),
      readmeExcerpt: '',
      tier: 'verified',
      kind: 'package',
      hosts: ['claude'],
      files: [{ path: 'README.md', size: 0, sha256: 'd'.repeat(64) }],
      skills,
    };
    const transports = [
      {
        id: 'raw' as const,
        available: async () => true,
        fetch: async () => ({ dir: pkg, bytes: 0 }),
      },
    ];
    const result = await installFromRegistry({
      home,
      entry,
      targetIds: ['claude'],
      skillIds: ['one'],
      transports,
    });
    expect(readdirSync(join(home, '.claude', 'skills'))).toEqual(['one']);
    expect(result.skills.map((item) => item.name)).toEqual(['one']);
  });

  it('refuses a package with no skills instead of fabricating one', async () => {
    const home = makeTempHome();
    const entry: RegistryEntry = {
      ...(await entryFor()).entry,
      kind: 'package',
      skills: [],
      components: { commands: 1, agents: 0, hooks: 0 },
    };
    await expect(
      installFromRegistry({ home, entry, targetIds: ['claude'] }),
    ).rejects.toThrow(/no installable skills/i);
  });
});
