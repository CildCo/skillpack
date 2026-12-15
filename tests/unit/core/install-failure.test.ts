import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/core/fs-utils.js', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../../src/core/fs-utils.js')>();
  return {
    ...original,
    copyDirAtomic: vi.fn().mockRejectedValue(new Error('copy failed')),
  };
});

import { addSkill } from '../../../src/core/install.js';
import { makeTempHome } from '../../helpers/temp-home.js';

describe('forced install failure', () => {
  it('keeps the existing target copy when the copy fails', async () => {
    const home = makeTempHome();
    const source = join(home, 'source', 'demo-skill');
    mkdirSync(source, { recursive: true });
    writeFileSync(
      join(source, 'SKILL.md'),
      '---\nname: demo-skill\ndescription: new\n---\n',
    );
    const dest = join(home, '.claude', 'skills', 'demo-skill');
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, 'SKILL.md'), 'old');

    const results = await addSkill({
      home,
      sourcePath: source,
      targetIds: ['claude'],
      force: true,
    });

    expect(results[0].ok).toBe(false);
    expect(readFileSync(join(dest, 'SKILL.md'), 'utf8')).toBe('old');
  });
});
