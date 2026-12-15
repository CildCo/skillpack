import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GitHubFetcher } from '../src/core/github-fetcher.js';
import type { RegistryIndex } from '../src/core/types.js';
import { installFromRegistry } from '../src/main/registry-install.js';

async function main(): Promise<void> {
  const index = JSON.parse(
    await readFile('registry/index.json', 'utf8'),
  ) as RegistryIndex;
  const candidates = index.entries.filter(
    (entry) =>
      (entry.tier === 'verified' || entry.tier === 'official') &&
      entry.license !== 'unknown',
  );
  if (candidates.length === 0) {
    console.log('no verified or official candidates to check');
    return;
  }
  const fetcher = new GitHubFetcher();
  try {
    const home = await mkdtemp(join(process.cwd(), 'tmp', 'registry-verify-'));
    for (const dir of ['.claude', '.codex']) {
      await mkdir(join(home, dir, 'skills'), { recursive: true });
    }
    const groups = new Map<string, typeof candidates>();
    for (const entry of candidates) {
      const key = `${entry.source.repo}@${entry.source.commit}`;
      const group = groups.get(key) ?? [];
      group.push(entry);
      groups.set(key, group);
    }
    const verified: Array<{ id: string; agents: string[] }> = [];
    for (const group of groups.values()) {
      const source = group[0].source;
      const archivePath = await fetcher.fetchArchive(
        source.repo,
        source.commit,
      );
      for (const entry of group) {
        try {
          const result = await installFromRegistry({
            home,
            entry,
            targetIds: ['claude', 'codex'],
            archivePath,
            force: true,
          });
          if (result.results.every((item) => item.ok)) {
            verified.push({ id: entry.id, agents: ['claude', 'codex'] });
          } else {
            console.log('failed', entry.id, result.results);
          }
        } catch (error) {
          console.log('failed', entry.id, (error as Error).message);
        }
      }
    }
    const lines = [
      'verified:',
      ...verified.map(
        (item) => `  - id: ${item.id}\n    agents: [${item.agents.join(', ')}]`,
      ),
    ];
    await writeFile('registry/verified.yaml', `${lines.join('\n')}\n`);
    console.log(`verified ${verified.length}/${candidates.length}`);
  } finally {
    await fetcher.cleanup();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
