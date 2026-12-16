import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { extractSkillFromArchive } from '../src/core/archive.js';
import { checkContent } from '../src/core/content/scan.js';
import { GitHubFetcher } from '../src/core/github-fetcher.js';
import { readManifest } from '../src/core/manifest.js';

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: registry-validate <submission.yaml>');
    process.exitCode = 2;
    return;
  }
  const submission = parseYaml(await readFile(file, 'utf8')) as {
    source?: { repo?: string; path?: string; ref?: string };
  };
  const source = submission.source;
  if (!source?.repo || !source.path || !source.ref) {
    throw new Error('submission.source requires repo, path, ref');
  }
  const fetcher = new GitHubFetcher();
  const commit = await fetcher.resolveCommit(source.repo, source.ref);
  const archive = await fetcher.fetchArchive(source.repo, commit);
  const root = join(process.cwd(), 'tmp');
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(join(root, 'validate-'));
  try {
    const skillDir = await extractSkillFromArchive(archive, dir, source.path);
    const manifest = await readManifest(skillDir);
    const content = await checkContent(skillDir);
    console.log(
      JSON.stringify(
        { name: manifest.name, description: manifest.description, content },
        null,
        2,
      ),
    );
    if (content.summary.review > 0) process.exitCode = 1;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
