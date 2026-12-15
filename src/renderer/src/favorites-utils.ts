import { invocationOptions } from '@shared/invocation';
import type {
  AppLanguage,
  InstalledOverview,
  InstalledSkill,
  RegistryTranslations,
} from '@shared/ipc';

export interface InstalledSkillEntry {
  skill: InstalledSkill;
  packageId?: string;
  packageName?: string;
}

export function installedSkillEntries(
  overview: InstalledOverview,
): InstalledSkillEntry[] {
  return [
    ...overview.packages.flatMap((pkg) =>
      pkg.skills.map((skill) => ({
        skill,
        packageId: pkg.id,
        packageName: pkg.name,
      })),
    ),
    ...overview.localSkills.map((skill) => ({ skill })),
  ];
}

export function favoriteDescription(
  skill: InstalledSkill,
  translations: RegistryTranslations,
  locale: AppLanguage,
): string | undefined {
  if (locale === 'zh-CN' && skill.registrySkillId) {
    const translated = translations.skills[skill.registrySkillId];
    if (translated) return translated;
  }
  return skill.description;
}

export function favoriteCommand(
  skill: InstalledSkill,
  locale: AppLanguage,
): string {
  return (
    invocationOptions(skill.targets, skill.name, locale)[0]?.command ??
    skill.name
  );
}
