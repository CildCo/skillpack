import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { downloadArchive, githubArchiveUrl } from './archive.js';
import { SkillpackError } from './errors.js';
import type { RegistryFetcher, RepoMeta } from './registry-fetcher.js';

const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const execFileAsync = promisify(execFile);

export class GitHubFetcher implements RegistryFetcher {
  private readonly fetchImpl: typeof fetch;
  private readonly token?: string;
  private readonly archiveDirs = new Set<string>();

  constructor(options: { fetchImpl?: typeof fetch; token?: string } = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.token = options.token ?? process.env.GITHUB_TOKEN;
  }

  private headers(): HeadersInit {
    return {
      accept: 'application/vnd.github+json',
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
    };
  }

  async resolveCommit(repo: string, ref: string): Promise<string> {
    if (!REPO_RE.test(repo)) {
      throw new SkillpackError(`invalid repo: ${repo}`, 'CONFIG');
    }
    const response = await this.fetchImpl(
      `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref)}`,
      { headers: this.headers(), signal: AbortSignal.timeout(20_000) },
    );
    if (!response.ok) {
      throw new SkillpackError(
        `GitHub commit lookup failed for ${repo}@${ref}: ${response.status}`,
        'ENVIRONMENT',
      );
    }
    const body = (await response.json()) as { sha?: string };
    if (!body.sha || !/^[0-9a-f]{40}$/.test(body.sha)) {
      throw new SkillpackError(
        `invalid commit for ${repo}@${ref}`,
        'ENVIRONMENT',
      );
    }
    return body.sha;
  }

  async repoMeta(repo: string): Promise<RepoMeta> {
    if (!REPO_RE.test(repo)) {
      throw new SkillpackError(`invalid repo: ${repo}`, 'CONFIG');
    }
    const response = await this.fetchImpl(
      `https://api.github.com/repos/${repo}`,
      {
        headers: this.headers(),
        signal: AbortSignal.timeout(20_000),
      },
    );
    if (!response.ok) {
      throw new SkillpackError(
        `GitHub metadata failed for ${repo}: ${response.status}`,
        'ENVIRONMENT',
      );
    }
    const body = (await response.json()) as {
      stargazers_count?: number;
      pushed_at?: string;
      license?: { spdx_id?: string | null } | null;
    };
    return {
      stars: body.stargazers_count ?? 0,
      license: body.license?.spdx_id || 'unknown',
      pushedAt: body.pushed_at ?? '',
    };
  }

  async fetchArchive(repo: string, commit: string): Promise<string> {
    const dir = await this.createArchiveDir();
    const path = join(dir, 'source.tar.gz');
    await downloadArchive(githubArchiveUrl(repo, commit), path, {
      maxBytes: 500 * 1024 * 1024,
      timeoutMs: 600_000,
    });
    return path;
  }

  async fetchSparseArchive(
    repo: string,
    ref: string,
    commit?: string,
    options: { repoUrl?: string } = {},
  ): Promise<string> {
    if (!REPO_RE.test(repo)) {
      throw new SkillpackError(`invalid repo: ${repo}`, 'CONFIG');
    }
    const root = join(process.cwd(), 'tmp');
    await mkdir(root, { recursive: true });
    const workDir = await mkdtemp(join(root, 'github-sparse-'));
    const archiveDir = await this.createArchiveDir();
    const archivePath = join(archiveDir, 'source.tar.gz');
    const repoUrl = options.repoUrl ?? `https://github.com/${repo}.git`;
    const config = [
      '-c',
      'core.autocrlf=false',
      '-c',
      'core.eol=lf',
      '-c',
      'core.safecrlf=false',
    ];
    const git = (args: string[]) =>
      execFileAsync('git', [...config, ...args], {
        cwd: workDir,
        maxBuffer: 64 * 1024 * 1024,
      });
    try {
      await execFileAsync(
        'git',
        [
          ...config,
          'clone',
          '--filter=blob:none',
          '--no-checkout',
          '--depth',
          '1',
          '--branch',
          ref,
          repoUrl,
          workDir,
        ],
        { cwd: root, maxBuffer: 64 * 1024 * 1024 },
      );
      let target = 'HEAD';
      if (commit) {
        await git(['fetch', '--quiet', '--depth', '1', 'origin', commit]);
        target = commit;
      }
      const tree = String(
        (await git(['ls-tree', '-r', '--name-only', target])).stdout,
      );
      const skillDirs = [
        ...new Set(
          tree
            .split(/\r?\n/)
            .filter((file) => file === 'SKILL.md' || file.endsWith('/SKILL.md'))
            .map((file) =>
              file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '.',
            ),
        ),
      ];
      if (skillDirs.length === 0) {
        throw new SkillpackError(
          `no SKILL.md found in ${repo}`,
          'INVALID_SKILL',
        );
      }
      await git(['sparse-checkout', 'init', '--no-cone']);
      await git(['sparse-checkout', 'set', '--no-cone', ...skillDirs]);
      await git(['checkout', '--detach', target]);
      const prefix = repo.split('/')[1] ?? 'repo';
      await git([
        'archive',
        '--format=tar.gz',
        `--prefix=${prefix}/`,
        '-o',
        archivePath,
        target,
        '--',
        ...skillDirs,
      ]);
      return archivePath;
    } catch (error) {
      this.archiveDirs.delete(archiveDir);
      await rm(archiveDir, { recursive: true, force: true });
      if (error instanceof SkillpackError) throw error;
      throw new SkillpackError(
        `sparse fetch failed for ${repo}: ${(error as Error).message}`,
        'ENVIRONMENT',
      );
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }

  private async createArchiveDir(): Promise<string> {
    const root = join(process.cwd(), 'tmp');
    await mkdir(root, { recursive: true });
    const dir = await mkdtemp(join(root, 'github-archive-'));
    this.archiveDirs.add(dir);
    return dir;
  }

  async cleanup(): Promise<void> {
    const dirs = [...this.archiveDirs];
    this.archiveDirs.clear();
    await Promise.all(
      dirs.map((dir) => rm(dir, { recursive: true, force: true })),
    );
  }
}
