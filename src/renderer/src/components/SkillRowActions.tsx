import type { InstalledSkill } from '@shared/ipc';
import { Info, Star } from 'lucide-react';
import { useI18n } from '../i18n';
import { Button } from './Button';
import { SkillInvocationControl } from './SkillInvocationControl';

export function SkillRowActions({
  skill,
  favorite,
  copied,
  targetName,
  onCopy,
  onToggleFavorite,
  onOpenDetail,
}: {
  skill: InstalledSkill;
  favorite: boolean;
  copied: string | null;
  targetName: (targetId: string) => string;
  onCopy: (command: string) => void | Promise<void>;
  onToggleFavorite: (skill: InstalledSkill) => void | Promise<void>;
  onOpenDetail: (skill: InstalledSkill) => void | Promise<void>;
}) {
  const { t } = useI18n();
  return (
    <div className="flex shrink-0 items-center gap-1">
      <SkillInvocationControl
        skillName={skill.name}
        targetIds={skill.targets}
        targetName={targetName}
        copied={copied}
        onCopy={onCopy}
      />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={
          favorite
            ? t('favorites.remove', { name: skill.name })
            : t('favorites.add', { name: skill.name })
        }
        aria-pressed={favorite}
        title={favorite ? t('favorites.removeSkill') : t('favorites.addSkill')}
        onClick={(event) => {
          event.stopPropagation();
          void onToggleFavorite(skill);
        }}
      >
        <Star
          size={15}
          aria-hidden="true"
          className={
            favorite ? 'fill-current text-[var(--color-accent)]' : undefined
          }
        />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t('skills.viewSkillDetails', { name: skill.name })}
        title={t('skills.viewSkillDetails', { name: skill.name })}
        onClick={(event) => {
          event.stopPropagation();
          void onOpenDetail(skill);
        }}
      >
        <Info size={15} aria-hidden="true" />
      </Button>
    </div>
  );
}
