import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expandSources } from '../src/core/registry-source.js';

const run = promisify(execFile);

interface Row {
  source: string;
  repo: string;
  stars: number;
  skills: number;
  license: string;
  pushedAt: string;
  problems: string[];
}

const HOST_COPIES =
  /(\.openclaw|\.claude|\.codex|\.agents|\.cursor|\.devin|\.kimi|\.qoder|\.muse|\.codebuddy|\.windsurf)\/skills\//;
const FIXTURES = /(^|\/)(tests|benchmarks|examples|node_modules)\//;

async function gh(args: string[]): Promise<string> {
  const { stdout } = await run('gh', args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout.toString();
}

function canonicalSkills(paths: string[]): number {
  const skills = paths.filter((path) => path.endsWith('SKILL.md'));
  const hasCanonical = skills.some((path) => path.startsWith('skills/'));
  return skills.filter((path) => {
    if (FIXTURES.test(path)) return false;
    if (hasCanonical && HOST_COPIES.test(path)) return false;
    return true;
  }).length;
}

async function main(): Promise<void> {
  const { sources } = await expandSources('registry');
  const rows: Row[] = [];
  for (const source of sources) {
    if (source.type === 'directory' || !source.repo) continue;
    const problems: string[] = [];
    try {
      const meta = JSON.parse(
        await gh([
          'api',
          `repos/${source.repo}`,
          '--jq',
          '{stars: .stargazers_count, license: (.license.spdx_id // "none"), archived, pushed_at, branch: .default_branch}',
        ]),
      ) as {
        stars: number;
        license: string;
        archived: boolean;
        pushed_at: string;
        branch: string;
      };
      const tree = (
        await gh([
          'api',
          `repos/${source.repo}/git/trees/${meta.branch}?recursive=1`,
          '--jq',
          '.tree[].path',
        ])
      ).split('\n');
      const skills = canonicalSkills(tree);
      if (meta.stars < source.minStars) {
        problems.push(`stars ${meta.stars} < ${source.minStars}`);
      }
      if (meta.archived) problems.push('archived');
      if (meta.license === 'none') problems.push('unknown license');
      if (skills === 0) problems.push('no skills');
      const ageDays = (Date.now() - Date.parse(meta.pushed_at)) / 86_400_000;
      if (ageDays > 365) problems.push('inactive for a year');
      rows.push({
        source: source.id,
        repo: source.repo,
        stars: meta.stars,
        skills,
        license: meta.license,
        pushedAt: meta.pushed_at.slice(0, 10),
        problems,
      });
    } catch (error) {
      rows.push({
        source: source.id,
        repo: source.repo,
        stars: -1,
        skills: -1,
        license: 'error',
        pushedAt: '',
        problems: [(error as Error).message],
      });
    }
  }
  for (const row of rows) {
    const status = row.problems.length === 0 ? 'PASS' : 'WARN';
    console.log(
      `${status}\t${row.repo}\tstars=${row.stars}\tskills=${row.skills}\tlicense=${row.license}\tlast=${row.pushedAt}${
        row.problems.length ? `\t${row.problems.join('; ')}` : ''
      }`,
    );
  }
  const failing = rows.filter((row) => row.skills === 0 || row.stars < 500);
  console.log(
    `\n${rows.length} sources, ${rows.filter((row) => row.problems.length === 0).length} clean, ${failing.length} below floor`,
  );
  if (failing.length > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
