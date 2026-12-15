import { useI18n } from '../i18n';
import { Badge } from './Badge';

export function VerificationBadge({
  installed = 0,
  visible = null,
  status,
}: {
  installed?: number;
  visible?: number | null;
  status?: 'visible' | 'hidden' | 'unverified';
}) {
  const { t } = useI18n();
  if (status) {
    if (status === 'visible') {
      return <Badge tone="low">{t('evidence.visibleShort')}</Badge>;
    }
    if (status === 'hidden') {
      return <Badge tone="medium">{t('evidence.hidden')}</Badge>;
    }
    return <Badge tone="neutral">{t('evidence.unverified')}</Badge>;
  }
  if (visible === null) {
    return <Badge tone="neutral">{t('evidence.unverified')}</Badge>;
  }
  return (
    <span className="inline-flex gap-1">
      <Badge tone="neutral">
        {t('evidence.installed', { count: installed })}
      </Badge>
      <Badge tone={visible < installed ? 'medium' : 'low'}>
        {t('evidence.visible', { count: visible })}
      </Badge>
    </span>
  );
}
