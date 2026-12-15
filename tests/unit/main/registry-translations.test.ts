import { createHash } from 'node:crypto';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  clearRegistryIndexCache,
  loadRegistryTranslations,
} from '../../../src/main/registry.js';
import { makeTempHome } from '../../helpers/temp-home.js';

const hash = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

async function appPathWithIndex(): Promise<{
  appPath: string;
  entryId: string;
  entryText: string;
  skillId: string;
  skillText: string;
}> {
  const appPath = await mkdtemp(
    join(process.cwd(), 'tmp', 'translations-app-'),
  );
  await mkdir(join(appPath, 'registry', 'i18n'), { recursive: true });
  await copyFile(
    'registry/index.json',
    join(appPath, 'registry', 'index.json'),
  );
  const index = JSON.parse(
    await readFile(join(appPath, 'registry', 'index.json'), 'utf8'),
  ) as {
    entries: Array<{
      id: string;
      description: string;
      skills: Array<{ id: string; description: string }>;
    }>;
  };
  const entry =
    index.entries.find((item) => item.skills.length > 0) ?? index.entries[0];
  const skill = entry.skills[0];
  return {
    appPath,
    entryId: entry.id,
    entryText: entry.description,
    skillId: skill.id,
    skillText: skill.description,
  };
}

async function writeTranslations(
  appPath: string,
  entries: Record<string, string>,
  skills: Record<string, string>,
  texts: Record<string, string>,
): Promise<void> {
  await writeFile(
    join(appPath, 'registry', 'i18n', 'zh.json'),
    `${JSON.stringify({ version: 1, texts, entries, skills }, null, 2)}\n`,
  );
}

describe('loadRegistryTranslations', () => {
  it('uses translations only when the description hash matches', async () => {
    const { appPath, entryId, entryText, skillId, skillText } =
      await appPathWithIndex();
    const home = makeTempHome();
    await writeTranslations(
      appPath,
      { [entryId]: hash(entryText) },
      { [skillId]: hash(skillText) },
      {
        [hash(entryText)]: '中文包描述',
        [hash(skillText)]: '中文技能描述',
      },
    );
    clearRegistryIndexCache();

    const result = await loadRegistryTranslations(home, appPath);
    expect(result.entries[entryId]).toBe('中文包描述');
    expect(result.skills[skillId]).toBe('中文技能描述');
  });

  it('falls back to English when the stored hash is stale', async () => {
    const { appPath, entryId, skillId, skillText } = await appPathWithIndex();
    const home = makeTempHome();
    await writeTranslations(
      appPath,
      { [entryId]: hash('different description') },
      { [skillId]: hash(skillText) },
      {
        [hash('different description')]: '旧译文',
        [hash(skillText)]: '旧译文',
      },
    );
    clearRegistryIndexCache();

    const result = await loadRegistryTranslations(home, appPath);
    expect(result.entries[entryId]).toBeUndefined();
    expect(result.skills[skillId]).toBe('旧译文');
  });

  it('returns empty maps when the translation file is missing', async () => {
    const { appPath } = await appPathWithIndex();
    const home = makeTempHome();
    clearRegistryIndexCache();
    await expect(loadRegistryTranslations(home, appPath)).resolves.toEqual({
      entries: {},
      skills: {},
    });
  });
});
