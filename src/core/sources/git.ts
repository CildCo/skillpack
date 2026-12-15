import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { verifyFileManifest } from '../registry-manifest.js';
import type { Transport } from './types.js';

const run = promisify(execFile);

type Runner = (
  file: string,
  args: string[],
  options: { cwd: string; timeout: number },
) => Promise<unknown>;

export function createGitTransport(
  options: { timeoutMs?: number; runCommand?: Runner } = {},
): Transport {
  const timeout = options.timeoutMs ?? 120_000;
  const exec: Runner = options.runCommand ?? (run as unknown as Runner);
  return {
    id: 'git',
    async available(ctx) {
      return ctx.entry.files.length > 0 && ctx.entry.source.repo.length > 0;
    },
    async fetch(ctx) {
      const { entry } = ctx;
      await mkdir(dirname(ctx.cacheDir), { recursive: true });
      const temp = await mkdtemp(join(ctx.cacheDir, '..', 'git-'));
      const repo = join(temp, 'repo');
      const stage = join(temp, 'stage');
      try {
        await mkdir(repo, { recursive: true });
        const url = `https://github.com/${entry.source.repo}.git`;
        await exec('git', ['init', '--quiet'], { cwd: repo, timeout });
        await exec('git', ['remote', 'add', 'origin', url], {
          cwd: repo,
          timeout,
        });
        await exec(
          'git',
          ['fetch', '--quiet', '--depth', '1', 'origin', entry.source.commit],
          { cwd: repo, timeout },
        );
        const packagePath = entry.source.path;
        await exec(
          'git',
          [
            'checkout',
            '--quiet',
            'FETCH_HEAD',
            '--',
            packagePath ? `${packagePath}/` : '.',
          ],
          { cwd: repo, timeout },
        );
        const sourceRoot = packagePath ? join(repo, packagePath) : repo;
        for (const file of entry.files) {
          const from = join(sourceRoot, file.path);
          const to = join(stage, file.path);
          await mkdir(dirname(to), { recursive: true });
          await copyFile(from, to);
        }
        await verifyFileManifest(stage, entry.files);
        await rm(ctx.cacheDir, { recursive: true, force: true });
        await mkdir(dirname(ctx.cacheDir), { recursive: true });
        await rename(stage, ctx.cacheDir);
        return {
          dir: ctx.cacheDir,
          bytes: entry.files.reduce((sum, file) => sum + file.size, 0),
        };
      } finally {
        await rm(temp, { recursive: true, force: true });
      }
    },
  };
}
