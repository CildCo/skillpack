import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  copyComponentFiles,
  copyPackageRuntime,
  installHooks,
  planComponentFiles,
  readHooksManifest,
  uninstallHooks,
} from '../../../src/core/components.js';
import type { RegistryEntry } from '../../../src/core/types.js';

const entry = { id: 'demo-package' } as RegistryEntry;

async function packageDir(): Promise<string> {
  const root = await mkdtemp(join(process.cwd(), 'tmp', 'components-'));
  await mkdir(join(root, 'commands', 'team'), { recursive: true });
  await writeFile(join(root, 'commands', 'team', 'review.md'), 'review');
  await mkdir(join(root, 'agents'), { recursive: true });
  await writeFile(join(root, 'agents', 'reviewer.md'), 'reviewer');
  return root;
}

describe('planComponentFiles', () => {
  it('namespaces Claude commands and prefixes Claude agents', async () => {
    const home = await mkdtemp(join(process.cwd(), 'tmp', 'comp-home-'));
    const root = await packageDir();
    const { files } = await planComponentFiles({
      home,
      packageId: 'demo-package',
      packageDir: root,
      entry,
      targetId: 'claude',
    });
    const command = files.find((file) => file.kind === 'command');
    const agent = files.find((file) => file.kind === 'agent');
    expect(command?.path).toBe(
      join(home, '.claude', 'commands', 'demo-package', 'team', 'review.md'),
    );
    expect(agent?.path).toBe(
      join(home, '.claude', 'agents', 'demo-package__reviewer.md'),
    );
  });

  it('flattens Codex prompts with a package prefix', async () => {
    const home = await mkdtemp(join(process.cwd(), 'tmp', 'comp-home-'));
    const root = await packageDir();
    const { files } = await planComponentFiles({
      home,
      packageId: 'demo-package',
      packageDir: root,
      entry,
      targetId: 'codex',
    });
    expect(files).toHaveLength(1);
    expect(files[0].path).toBe(
      join(home, '.codex', 'prompts', 'demo-package__team__review.md'),
    );
  });

  it('reports unsupported component kinds', async () => {
    const home = await mkdtemp(join(process.cwd(), 'tmp', 'comp-home-'));
    const root = await packageDir();
    const result = await planComponentFiles({
      home,
      packageId: 'demo-package',
      packageDir: root,
      entry,
      targetId: 'gemini',
    });
    expect(result.files).toHaveLength(0);
    expect(result.unsupported).toEqual(['commands', 'agents']);
  });
});

describe('copyComponentFiles', () => {
  it('copies planned files into the target directory', async () => {
    const home = await mkdtemp(join(process.cwd(), 'tmp', 'comp-home-'));
    const root = await packageDir();
    const { files } = await planComponentFiles({
      home,
      packageId: 'demo-package',
      packageDir: root,
      entry,
      targetId: 'claude',
    });
    await copyComponentFiles({ packageDir: root, targetId: 'claude', files });
    const command = files.find((file) => file.kind === 'command');
    expect(command).toBeDefined();
    if (!command) throw new Error('missing command file');
    expect(await readFile(command.path, 'utf8')).toBe('review');
  });
});

describe('hooks', () => {
  it('rewrites the plugin root and merges into settings, then restores', async () => {
    const pluginRootToken = ['$', '{CLAUDE_PLUGIN_ROOT}'].join('');
    const home = await mkdtemp(join(process.cwd(), 'tmp', 'comp-home-'));
    const root = join(home, 'pkg');
    await mkdir(join(root, 'hooks'), { recursive: true });
    await writeFile(
      join(root, 'hooks', 'hooks.json'),
      JSON.stringify({
        hooks: {
          SessionStart: [
            {
              hooks: [
                {
                  type: 'command',
                  command: `"${pluginRootToken}/hooks/run.cmd" start`,
                },
              ],
            },
          ],
        },
      }),
    );
    await mkdir(join(home, '.claude'), { recursive: true });
    await writeFile(
      join(home, '.claude', 'settings.json'),
      JSON.stringify({
        hooks: {
          SessionStart: [{ hooks: [{ type: 'command', command: 'existing' }] }],
        },
      }),
    );
    const manifest = await readHooksManifest(root);
    expect(manifest).not.toBeNull();
    if (!manifest) throw new Error('manifest expected');
    const runtime = await copyPackageRuntime({
      home,
      packageId: 'demo-package',
      packageDir: root,
    });
    const installed = await installHooks({
      home,
      packageDir: root,
      runtimePath: runtime,
      manifest,
    });
    const settings = JSON.parse(
      await readFile(join(home, '.claude', 'settings.json'), 'utf8'),
    ) as {
      hooks: { SessionStart: Array<{ hooks: Array<{ command: string }> }> };
    };
    expect(settings.hooks.SessionStart).toHaveLength(2);
    const ours = settings.hooks.SessionStart[1].hooks[0].command;
    expect(ours).toContain(runtime.replace(/\\/g, '/'));
    expect(ours).not.toContain(pluginRootToken);

    await uninstallHooks({
      settingsPath: installed.settingsPath,
      added: installed.added,
    });
    const restored = JSON.parse(
      await readFile(join(home, '.claude', 'settings.json'), 'utf8'),
    ) as { hooks: { SessionStart: unknown[] } };
    expect(restored.hooks.SessionStart).toHaveLength(1);
  });
});
