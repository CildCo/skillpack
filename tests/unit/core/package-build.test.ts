import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyCapabilities } from '../../../src/core/content/scan.js';
import { hashSkillDir } from '../../../src/core/fs-utils.js';
import type { RepoSkillInput } from '../../../src/core/package-build.js';
import { buildPackageEntries } from '../../../src/core/package-build.js';
import { buildFileManifest } from '../../../src/core/registry-manifest.js';

const content = {
  level: 'docs' as const,
  capabilities: emptyCapabilities(),
  findings: [],
  summary: { review: 0, notice: 0, info: 0 },
  scannedAt: 'x',
  scannerVersion: 1,
};

async function skill(
  root: string,
  path: string,
  name: string,
): Promise<RepoSkillInput> {
  const dir = join(root, path);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${name}\n---\n`,
  );
  return {
    id: `demo-${name}`,
    name,
    description: name,
    path,
    hash: await hashSkillDir(dir),
    files: await buildFileManifest(dir),
    content,
    tier: 'community',
    categories: [],
    compatibility: { claude: { support: 'native', tested: false } },
    readmeExcerpt: '',
  };
}

describe('buildPackageEntries', () => {
  it('groups manifest skills into a package and keeps loose skills separate', async () => {
    const root = await mkdtemp(join(process.cwd(), 'tmp', 'pkgbuild-'));
    await mkdir(join(root, 'plugins/team/.claude-plugin'), { recursive: true });
    await writeFile(
      join(root, 'plugins/team/.claude-plugin/plugin.json'),
      JSON.stringify({
        name: 'team-tools',
        description: 'Team tools',
        version: '1.2.3',
        license: 'MIT',
      }),
    );
    await mkdir(join(root, 'plugins/team/commands'), { recursive: true });
    await writeFile(join(root, 'plugins/team/commands/review.md'), 'run');
    await mkdir(join(root, 'plugins/team/hooks'), { recursive: true });
    await writeFile(join(root, 'plugins/team/hooks/check.sh'), 'echo');

    const one = await skill(root, 'plugins/team/skills/one', 'one');
    const two = await skill(root, 'plugins/team/skills/two', 'two');
    const loose = await skill(root, 'extra', 'extra');

    const files = [
      'plugins/team/.claude-plugin/plugin.json',
      'plugins/team/commands/review.md',
      'plugins/team/hooks/check.sh',
      'plugins/team/skills/one/SKILL.md',
      'plugins/team/skills/two/SKILL.md',
      'extra/SKILL.md',
    ];
    const entries = await buildPackageEntries({
      root,
      repo: 'demo/repo',
      commit: 'a'.repeat(40),
      ref: 'main',
      files,
      meta: {
        stars: 5,
        lastCommit: '2026-12-10T00:00:00Z',
        license: 'MIT',
        tier: 'community',
        compatibility: { claude: { support: 'native', tested: false } },
      },
      skills: [one, two, loose],
    });

    expect(entries).toHaveLength(2);
    const pkg = entries.find((entry) => entry.kind === 'package');
    expect(pkg?.name).toBe('team-tools');
    expect(pkg?.version).toBe('1.2.3');
    expect(pkg?.skills?.map((item) => item.name)).toEqual(['one', 'two']);
    expect(pkg?.components).toEqual({ commands: 1, agents: 0, hooks: 1 });
    expect(pkg?.content?.level).toBe('scripts');
    expect(pkg?.skills?.every((skill) => skill.content?.level === 'docs')).toBe(
      true,
    );
    expect(pkg?.source.path).toBe('plugins/team');

    const single = entries.find((entry) => entry.kind === 'skill');
    expect(single?.name).toBe('extra');
    expect(single?.skills).toHaveLength(1);
  });

  it('groups cursor plugin skills using cursor manifest metadata', async () => {
    const root = await mkdtemp(join(process.cwd(), 'tmp', 'cursor-pkg-'));
    await mkdir(join(root, 'plugins/pstack/.cursor-plugin'), {
      recursive: true,
    });
    await writeFile(
      join(root, 'plugins/pstack/.cursor-plugin/plugin.json'),
      JSON.stringify({
        name: 'pstack',
        description: 'pstack workflows',
        version: '0.15.51',
        license: 'MIT',
      }),
    );
    const one = await skill(root, 'plugins/pstack/skills/one', 'one');
    const two = await skill(root, 'plugins/pstack/skills/two', 'two');
    const entries = await buildPackageEntries({
      root,
      repo: 'cursor/plugins',
      commit: 'a'.repeat(40),
      ref: 'main',
      files: [
        'plugins/pstack/.cursor-plugin/plugin.json',
        'plugins/pstack/skills/one/SKILL.md',
        'plugins/pstack/skills/two/SKILL.md',
      ],
      meta: {
        stars: 5,
        lastCommit: '2026-12-10T00:00:00Z',
        license: 'unknown',
        tier: 'official',
        compatibility: {},
      },
      skills: [one, two],
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: 'package',
      name: 'pstack',
      description: 'pstack workflows',
      version: '0.15.51',
      license: 'MIT',
    });
    expect(entries[0].skills?.map((item) => item.name)).toEqual(['one', 'two']);
  });

  it('drops manifest packages that have nothing installable', async () => {
    const root = await mkdtemp(join(process.cwd(), 'tmp', 'pkgdrop-'));
    await mkdir(join(root, 'plugins/empty/.claude-plugin'), {
      recursive: true,
    });
    await writeFile(
      join(root, 'plugins/empty/.claude-plugin/plugin.json'),
      JSON.stringify({ name: 'empty' }),
    );
    await mkdir(join(root, 'plugins/cmds/.claude-plugin'), {
      recursive: true,
    });
    await writeFile(
      join(root, 'plugins/cmds/.claude-plugin/plugin.json'),
      JSON.stringify({ name: 'cmds' }),
    );
    await mkdir(join(root, 'plugins/cmds/commands'), { recursive: true });
    await writeFile(join(root, 'plugins/cmds/commands/run.md'), 'run');

    const dropped: string[] = [];
    const entries = await buildPackageEntries({
      root,
      repo: 'demo/repo',
      commit: 'a'.repeat(40),
      ref: 'main',
      files: [
        'plugins/empty/.claude-plugin/plugin.json',
        'plugins/cmds/.claude-plugin/plugin.json',
        'plugins/cmds/commands/run.md',
      ],
      meta: {
        stars: 5,
        lastCommit: '2026-12-10T00:00:00Z',
        license: 'MIT',
        tier: 'community',
        compatibility: {},
      },
      skills: [],
      onDrop: (item) => dropped.push(item.path),
    });

    expect(dropped).toEqual(['plugins/empty']);
    expect(entries.map((entry) => entry.name)).toEqual(['cmds']);
    expect(entries[0].components).toEqual({
      commands: 1,
      agents: 0,
      hooks: 0,
    });
    expect(entries[0].skills).toEqual([]);
  });
});
