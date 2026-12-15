import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  expandSources,
  loadMarketplaces,
} from '../../../src/core/registry-source.js';

function tempDir(prefix: string): string {
  mkdirSync(join(process.cwd(), 'tmp'), { recursive: true });
  return mkdtempSync(join(process.cwd(), 'tmp', prefix));
}

describe('source registry', () => {
  it('expands a directory source into GitHub repo sources', async () => {
    const dir = tempDir('registry-source-');
    writeFileSync(
      join(dir, 'sources.yaml'),
      [
        'sources:',
        '  - id: direct',
        '    type: github-repo',
        '    repo: example/direct',
        '    ref: main',
        '    tier: community',
        '    include: ["**/SKILL.md"]',
        '  - id: list',
        '    type: directory',
        '    url: https://github.com/example/list',
        '    links: directories/list.yaml',
        '    tier: community',
      ].join('\n'),
    );
    mkdirSync(join(dir, 'directories'), { recursive: true });
    writeFileSync(
      join(dir, 'directories', 'list.yaml'),
      'links:\n  - repo: example/from-list\n    ref: main\n    tier: community\n  - repo: Example/CamelCase\n    ref: main\n    tier: community\n',
    );
    writeFileSync(
      join(dir, 'marketplaces.yaml'),
      'marketplaces:\n  - id: skills-sh\n    name: skills.sh\n    url: https://skills.sh/\n',
    );
    const { sources, marketplaces } = await expandSources(dir);
    expect(sources.map((source) => source.repo)).toEqual([
      'example/direct',
      'example/from-list',
      'Example/CamelCase',
    ]);
    expect(sources.map((source) => source.id)).toEqual([
      'direct',
      'list-example-from-list',
      'list-example-camelcase',
    ]);
    expect(marketplaces[0]).toMatchObject({
      id: 'skills-sh',
      name: 'skills.sh',
    });
    expect(await loadMarketplaces(dir)).toHaveLength(1);
  });

  it('rejects a directory source without links and a bad repo', async () => {
    const dir = tempDir('registry-source-');
    writeFileSync(
      join(dir, 'sources.yaml'),
      'sources:\n  - id: bad\n    type: directory\n    url: https://github.com/example/list\n',
    );
    await expect(expandSources(dir)).rejects.toThrow();
    writeFileSync(
      join(dir, 'sources.yaml'),
      'sources:\n  - id: bad\n    type: github-repo\n    repo: ../evil\n',
    );
    await expect(expandSources(dir)).rejects.toThrow();
  });
});
