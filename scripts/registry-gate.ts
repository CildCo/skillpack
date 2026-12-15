import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { downloadArchive, githubArchiveUrl } from '../src/core/archive.js';
import { hashFileSet } from '../src/core/registry-manifest.js';
import type { RegistryEntry, RegistryIndex } from '../src/core/types.js';

const run = promisify(execFile);

export interface GateFailure {
  id: string;
  code: string;
  message: string;
}

export async function gateSkillDir(
  dir: string,
  entry: RegistryEntry,
): Promise<void> {
  for (const file of entry.files) {
    let content: Buffer;
    try {
      content = await readFile(join(dir, file.path));
    } catch {
      throw new Error(`missing file: ${file.path}`);
    }
    const sha = createHash('sha256').update(content).digest('hex');
    if (sha !== file.sha256 || content.byteLength !== file.size) {
      throw new Error(`file hash mismatch: ${file.path}`);
    }
  }
  const hash = await hashFileSet(dir, entry.files);
  if (hash !== entry.hash) {
    throw new Error(
      `directory hash mismatch: expected ${entry.hash}, got ${hash}`,
    );
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

const rel = (path: string): string =>
  path.slice(process.cwd().length + 1).replace(/\\/g, '/');

export async function gateRegistry(
  entries: RegistryEntry[],
  archivesDir: string,
): Promise<{ passed: number; failed: GateFailure[] }> {
  const workDir = join(process.cwd(), 'tmp', 'gate-work');
  await rm(workDir, { recursive: true, force: true });
  await mkdir(archivesDir, { recursive: true });
  await mkdir(workDir, { recursive: true });

  const groups = new Map<string, RegistryEntry[]>();
  for (const entry of entries) {
    const key = `${entry.source.repo}@${entry.source.commit}`;
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }

  const failed: GateFailure[] = [];
  let passed = 0;
  for (const group of groups.values()) {
    const { repo, commit } = group[0].source;
    const repoName = repo.split('/')[1];
    const archive = join(
      archivesDir,
      `${repo.replace('/', '-')}-${commit}.tar.gz`,
    );
    if (!(await exists(archive))) {
      await downloadArchive(githubArchiveUrl(repo, commit), archive, {
        maxBytes: 500 * 1024 * 1024,
        timeoutMs: 300_000,
      });
    }
    const extractDir = join(workDir, repo.replace('/', '-'));
    await rm(extractDir, { recursive: true, force: true });
    await mkdir(extractDir, { recursive: true });
    await run('tar', ['-xzf', rel(archive), '-C', rel(extractDir)], {
      maxBuffer: 1024 * 1024,
    });
    const root = join(extractDir, `${repoName}-${commit}`);
    for (const entry of group) {
      const dir = join(root, entry.source.path);
      try {
        await gateSkillDir(dir, entry);
        passed += 1;
      } catch (error) {
        failed.push({
          id: entry.id,
          code: (error as Error).message.includes('hash mismatch')
            ? 'hash-mismatch'
            : 'invalid',
          message: (error as Error).message,
        });
      }
    }
    await rm(extractDir, { recursive: true, force: true });
  }
  return { passed, failed };
}

async function main(): Promise<void> {
  const index = JSON.parse(
    await readFile('registry/index.json', 'utf8'),
  ) as RegistryIndex;
  const result = await gateRegistry(
    index.entries,
    process.env.SKILLPACK_GATE_ARCHIVES ??
      join(process.cwd(), 'tmp', 'gate-archives'),
  );
  await writeFile(
    'registry/gate-report.json',
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        entryCount: index.entries.length,
        ...result,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`gate: ${result.passed} passed, ${result.failed.length} failed`);
  if (result.failed.length > 0) {
    for (const failure of result.failed.slice(0, 20)) {
      console.log(`- ${failure.id}: ${failure.message}`);
    }
    process.exitCode = 1;
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('registry-gate.ts')) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
