import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { GitHubFetcher } from '../src/core/github-fetcher.js';
import { buildRegistry } from '../src/core/registry-build.js';

async function main(): Promise<void> {
  const registryDir = resolve('registry');
  const current = JSON.parse(
    await readFile(join(registryDir, 'index.json'), 'utf8').catch(() => '{}'),
  );
  const indexUrl =
    process.env.SKILLPACK_REGISTRY_URL ??
    current.registryUrl ??
    'https://raw.githubusercontent.com/OWNER/REPO/main/registry/index.json';
  const fetcher = new GitHubFetcher();
  try {
    const { index, meta, report } = await buildRegistry({
      registryDir,
      fetcher,
      indexUrl,
    });
    await writeFile(
      join(registryDir, 'index.json'),
      `${JSON.stringify(index, null, 2)}\n`,
    );
    await writeFile(
      join(registryDir, 'index.meta.json'),
      `${JSON.stringify(meta, null, 2)}\n`,
    );
    await writeFile(
      join(registryDir, 'build-report.json'),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    console.log(
      `registry: ${index.entries.length} entries, ${report.failures.length} failures, ${report.skipped.length} skipped`,
    );
  } finally {
    await fetcher.cleanup();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
