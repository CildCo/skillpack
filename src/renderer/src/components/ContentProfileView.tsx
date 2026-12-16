import { CONTENT_SCANNER_VERSION } from '@shared/content-policy';
import type { ContentProfile } from '@shared/ipc';
import { type MessageKey, useI18n } from '../i18n';
import { Badge } from './Badge';

export function ContentProfileView({
  content,
  skills,
  findingsLimit,
  showSnippets = true,
  showSummary = true,
}: {
  content: ContentProfile;
  skills?: Array<{ id: string; name: string }>;
  findingsLimit?: number;
  showSnippets?: boolean;
  showSummary?: boolean;
}) {
  const { t } = useI18n();
  const capabilities = content.capabilities;
  const capabilityItems = [
    capabilities.scripts > 0
      ? t('content.capability.scripts', { count: capabilities.scripts })
      : null,
    capabilities.hooks > 0
      ? t('content.capability.hooks', { count: capabilities.hooks })
      : null,
    capabilities.network ? t('content.capability.network') : null,
    capabilities.subprocess ? t('content.capability.subprocess') : null,
    capabilities.env ? t('content.capability.env') : null,
    capabilities.writes ? t('content.capability.writes') : null,
    capabilities.credentialPaths ? t('content.capability.credentials') : null,
  ].filter((item): item is string => Boolean(item));

  const limit = findingsLimit ?? content.findings.length;
  const visible = content.findings.slice(0, limit);
  const totalFindings = content.totalFindings ?? content.findings.length;
  const omitted = totalFindings - visible.length;
  const coverage = content.coverage;
  const oldResult =
    content.scannerVersion > 0 &&
    content.scannerVersion < CONTENT_SCANNER_VERSION;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={content.level === 'docs' ? 'neutral' : 'medium'}>
          {t(`content.level.${content.level}` as MessageKey)}
        </Badge>
        {showSummary && (
          <p className="text-sm text-[var(--color-muted)]">
            {content.level === 'hooks'
              ? t('content.summary.hooks')
              : content.level === 'scripts'
                ? t('content.summary.scripts', {
                    count: capabilities.scripts,
                  })
                : t('content.summary.docs')}
          </p>
        )}
        {oldResult && (
          <span className="text-xs text-[var(--color-warning)]">
            {t('content.oldResult')}
          </span>
        )}
      </div>

      {coverage && coverage.filesTotal > 0 && (
        <p
          className="text-xs text-[var(--color-muted)]"
          title={coverage.skipped
            .map(
              (item) =>
                `${item.file} (${t(
                  `content.skip.${item.reason}` as MessageKey,
                )})`,
            )
            .join('\n')}
        >
          {t('content.coverage', {
            scanned: coverage.filesScanned,
            total: coverage.filesTotal,
          })}
          {coverage.filesSkipped > 0 && (
            <>
              {' · '}
              <span className="text-[var(--color-warning)]">
                {t('content.coverageSkipped', {
                  count: coverage.filesSkipped,
                })}
              </span>
            </>
          )}
        </p>
      )}

      {capabilityItems.length > 0 && (
        <ul className="flex flex-wrap gap-2 text-xs">
          {capabilityItems.map((item) => (
            <li
              key={item}
              className="rounded-full border border-[var(--color-border)] px-2 py-1"
            >
              {item}
            </li>
          ))}
        </ul>
      )}

      {visible.length > 0 ? (
        <ul className="space-y-2">
          {visible.map((finding) => {
            const skillName = skills?.find(
              (skill) => skill.id === finding.skillId,
            )?.name;
            return (
              <li
                key={`${finding.skillId ?? ''}:${finding.ruleId}:${finding.file}`}
                className="rounded-[var(--radius-control)] border border-[var(--color-border)] p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="medium">
                    {t(`content.attention.${finding.attention}` as MessageKey)}
                  </Badge>
                  <span className="text-xs text-[var(--color-muted)]">
                    {t(`content.category.${finding.category}` as MessageKey)}
                  </span>
                  <span className="text-xs text-[var(--color-muted)]">
                    {t(
                      `content.confidence.${finding.confidence}` as MessageKey,
                    )}
                  </span>
                  <span className="font-medium">
                    {t(`content.rule.${finding.ruleId}.title` as MessageKey)}
                  </span>
                  {finding.occurrences && finding.occurrences > 1 && (
                    <span className="text-xs text-[var(--color-muted)]">
                      {t('content.occurrences', {
                        count: finding.occurrences,
                      })}
                    </span>
                  )}
                  {skillName && (
                    <span className="text-xs text-[var(--color-muted)]">
                      {skillName}
                    </span>
                  )}
                </div>
                <p className="mt-1 font-mono text-xs text-[var(--color-muted)]">
                  {finding.file}
                  {finding.line > 0 ? `:${finding.line}` : ''}
                </p>
                <p className="mt-1 text-sm">
                  {t(`content.rule.${finding.ruleId}.message` as MessageKey)}
                </p>
                <p className="mt-1 text-xs text-[var(--color-muted)]">
                  {t(`content.rule.${finding.ruleId}.suggestion` as MessageKey)}
                </p>
                {showSnippets && finding.snippet && (
                  <pre className="mt-2 max-h-24 overflow-auto whitespace-pre-wrap rounded bg-[var(--color-overlay)] p-2 text-xs">
                    {finding.snippet}
                  </pre>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-[var(--color-muted)]">
          {t('content.noFindings')}
        </p>
      )}

      {omitted > 0 && (
        <p className="text-xs text-[var(--color-muted)]">
          {t('content.omitted', { count: omitted })}
        </p>
      )}
      <p className="text-xs text-[var(--color-muted)]">
        {t('content.disclaimer')}
      </p>
    </div>
  );
}
