import type {
  InstalledOverview,
  RegistryTranslations,
  TargetStatus,
} from '@shared/ipc';
import {
  Copy,
  ListChecks,
  Pencil,
  SearchX,
  Star,
  StickyNote,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '../api';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { FavoriteNoteDialog } from '../components/FavoriteNoteDialog';
import { FavoritesManagerDialog } from '../components/FavoritesManagerDialog';
import { PageHeader } from '../components/PageHeader';
import { SearchField } from '../components/SearchField';
import { Skeleton } from '../components/Skeleton';
import {
  removeFavorite,
  updateFavoriteNote,
  useFavorites,
} from '../favorites-store';
import {
  favoriteCommand,
  favoriteDescription,
  installedSkillEntries,
} from '../favorites-utils';
import { countKey, useI18n } from '../i18n';
import { loadRegistryTranslations } from '../translation-store';

const EMPTY_TRANSLATIONS: RegistryTranslations = { entries: {}, skills: {} };

function hasApi(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.skillpack) &&
    typeof api.listPackages === 'function'
  );
}

export function Favorites() {
  const { locale, t } = useI18n();
  const favorites = useFavorites();
  const [overview, setOverview] = useState<InstalledOverview | null>(null);
  const [targets, setTargets] = useState<TargetStatus[]>([]);
  const [translations, setTranslations] =
    useState<RegistryTranslations>(EMPTY_TRANSLATIONS);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [managerOpen, setManagerOpen] = useState(false);
  const [editingFavorite, setEditingFavorite] = useState<{
    skillName: string;
    note: string;
  } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    if (!hasApi()) {
      setOverview({ packages: [], localSkills: [] });
      setTargets([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [nextOverview, nextTargets] = await Promise.all([
        api.listPackages(),
        typeof api.detect === 'function' ? api.detect() : Promise.resolve([]),
      ]);
      setOverview(nextOverview as InstalledOverview);
      setTargets(nextTargets as TargetStatus[]);
    } catch (nextError) {
      setError((nextError as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  useEffect(() => {
    if (
      locale !== 'zh-CN' ||
      typeof window === 'undefined' ||
      !window.skillpack
    ) {
      return;
    }
    void loadRegistryTranslations().then(setTranslations);
  }, [locale]);

  const entryByName = useMemo(() => {
    const map = new Map<
      string,
      ReturnType<typeof installedSkillEntries>[number]
    >();
    for (const entry of overview ? installedSkillEntries(overview) : []) {
      map.set(entry.skill.name, entry);
    }
    return map;
  }, [overview]);

  const missing = overview
    ? favorites.filter((favorite) => !entryByName.has(favorite.skillName))
    : [];

  const targetName = (targetId: string) =>
    targets.find((target) => target.id === targetId)?.name ?? targetId;

  const needle = query.trim().toLowerCase();
  const rows = favorites
    .map((favorite) => ({
      favorite,
      entry: entryByName.get(favorite.skillName),
    }))
    .filter(
      (
        row,
      ): row is {
        favorite: (typeof favorites)[number];
        entry: NonNullable<ReturnType<typeof entryByName.get>>;
      } => Boolean(row.entry),
    )
    .map(({ favorite, entry }) => {
      const { skill } = entry;
      const description = favoriteDescription(skill, translations, locale);
      const command = favoriteCommand(skill, locale);
      const packageLabel = entry.packageName ?? t('favorites.localSkill');
      const targetLabels = skill.targets.map(targetName);
      const matches =
        !needle ||
        [
          skill.name,
          description ?? '',
          command,
          packageLabel,
          favorite.note ?? '',
          ...targetLabels,
        ]
          .join(' ')
          .toLowerCase()
          .includes(needle);
      return {
        favorite,
        entry,
        description,
        command,
        packageLabel,
        targetLabels,
        matches,
      };
    })
    .filter((row) => row.matches);

  const copyInvocation = async (command: string) => {
    try {
      await api.copyText({ text: command });
      toast.success(t('skills.copiedInvocation', { command }));
    } catch (copyError) {
      toast.error((copyError as Error).message);
    }
  };

  const remove = async (skillName: string) => {
    try {
      await removeFavorite(skillName);
      toast.success(t('favorites.removed', { name: skillName }));
    } catch (removeError) {
      toast.error(
        t('favorites.saveFailed', {
          message: (removeError as Error).message,
        }),
      );
    }
  };

  const emptyState =
    favorites.length === 0 ? (
      <EmptyState
        icon={Star}
        title={t('favorites.noFavoritesTitle')}
        description={t('favorites.noFavoritesBody')}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => setManagerOpen(true)}>
              <Star size={16} aria-hidden="true" />
              {t('favorites.manageAction')}
            </Button>
            <Link to="/skills">
              <Button variant="secondary">
                <ListChecks size={16} aria-hidden="true" />
                {t('favorites.goInstalled')}
              </Button>
            </Link>
          </div>
        }
      />
    ) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('favorites.pageTitle')}
        description={t('favorites.pageDescription')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/skills">
              <Button variant="secondary">
                <ListChecks size={16} aria-hidden="true" />
                {t('favorites.goInstalled')}
              </Button>
            </Link>
            <Button variant="primary" onClick={() => setManagerOpen(true)}>
              <Star size={16} aria-hidden="true" />
              {t('favorites.manageAction')}
            </Button>
          </div>
        }
      />

      {missing.length > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning-soft)] px-3 py-2 text-sm text-[var(--color-warning-soft-ink)]"
        >
          <span className="flex min-w-0 items-center gap-2">
            <TriangleAlert size={16} aria-hidden="true" className="shrink-0" />
            <span>
              {t(countKey('favorites.missingNotice', locale, missing.length), {
                count: missing.length,
              })}
            </span>
          </span>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setManagerOpen(true)}
          >
            {t('favorites.manage')}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={t('favorites.searchPlaceholder')}
          />
        </div>
        <span className="shrink-0 text-sm text-[var(--color-muted)]">
          {t(countKey('favorites.count', locale, favorites.length), {
            count: favorites.length,
          })}
        </span>
      </div>

      {error ? (
        <EmptyState
          icon={TriangleAlert}
          title={t('common.loadFailed')}
          description={error}
          action={
            <Button variant="secondary" onClick={() => void load()}>
              {t('common.retry')}
            </Button>
          }
        />
      ) : loading && !overview ? (
        <Skeleton className="h-40 w-full" />
      ) : emptyState ? (
        emptyState
      ) : rows.length === 0 ? (
        needle ? (
          <EmptyState
            icon={SearchX}
            title={t('favorites.noResultsTitle')}
            description={t('favorites.noResultsBody')}
            action={
              <Button variant="secondary" onClick={() => setQuery('')}>
                <X size={16} aria-hidden="true" />
                {t('common.clearSearch')}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={Star}
            title={t('favorites.noInstalledTitle')}
            description={t('favorites.noInstalledBody')}
            action={
              <Button variant="secondary" onClick={() => setManagerOpen(true)}>
                <Star size={16} aria-hidden="true" />
                {t('favorites.manageAction')}
              </Button>
            }
          />
        )
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {rows.map(
            ({
              favorite,
              entry,
              description,
              command,
              packageLabel,
              targetLabels,
            }) => {
              const { skill } = entry;
              const note = favorite.note?.trim();
              return (
                <article
                  key={favorite.skillName}
                  className="flex flex-col rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-panel)] p-4 shadow-[var(--shadow-card)] transition hover:border-[var(--color-accent)]/40"
                >
                  <div className="flex items-start gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--color-accent-soft)] text-[var(--color-accent-soft-ink)]">
                      <Star
                        size={16}
                        aria-hidden="true"
                        className="fill-current"
                      />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-base font-semibold">
                          {skill.name}
                        </h2>
                        <span className="rounded-full bg-[var(--color-overlay)] px-2 py-0.5 text-xs text-[var(--color-muted)]">
                          {packageLabel}
                        </span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t('favorites.editNote', {
                          name: skill.name,
                        })}
                        title={t('favorites.editNote', { name: skill.name })}
                        onClick={() =>
                          setEditingFavorite({
                            skillName: skill.name,
                            note: favorite.note ?? '',
                          })
                        }
                      >
                        <Pencil size={15} aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t('favorites.remove', {
                          name: skill.name,
                        })}
                        title={t('favorites.removeSkill')}
                        onClick={() => void remove(skill.name)}
                      >
                        <X size={15} aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5">
                    <code className="min-w-0 flex-1 truncate font-mono text-xs">
                      {command}
                    </code>
                    <Button
                      variant="soft"
                      size="xs"
                      className="shrink-0"
                      aria-label={t('favorites.copy', {
                        name: skill.name,
                        command,
                      })}
                      title={t('favorites.copyCommand')}
                      onClick={() => void copyInvocation(command)}
                    >
                      <Copy size={13} aria-hidden="true" />
                      {t('favorites.copyCommand')}
                    </Button>
                  </div>

                  {note && (
                    <div className="mt-3 flex items-start gap-2 rounded-lg bg-[var(--color-accent-soft)] px-3 py-2 text-sm text-[var(--color-accent-soft-ink)]">
                      <StickyNote
                        size={14}
                        aria-hidden="true"
                        className="mt-0.5 shrink-0"
                      />
                      <p className="whitespace-pre-wrap break-words">{note}</p>
                    </div>
                  )}

                  <div className="mt-3 flex-1">
                    {description ? (
                      <p
                        className="line-clamp-3 text-sm text-[var(--color-muted)]"
                        title={description}
                      >
                        {description}
                      </p>
                    ) : (
                      <p className="text-sm text-[var(--color-muted)]">
                        {t('favorites.descriptionEmpty')}
                      </p>
                    )}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3">
                    <div className="flex flex-wrap gap-1">
                      {targetLabels.length > 0 ? (
                        targetLabels.map((label) => (
                          <Badge key={label}>{label}</Badge>
                        ))
                      ) : (
                        <span className="text-xs text-[var(--color-muted)]">
                          {t('favorites.noTargets')}
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-[var(--color-muted)]">
                      {t('favorites.copyHint')}
                    </span>
                  </div>
                </article>
              );
            },
          )}
        </div>
      )}

      <FavoritesManagerDialog
        open={managerOpen}
        onOpenChange={(next) => {
          setManagerOpen(next);
          if (!next) void load();
        }}
      />
      <FavoriteNoteDialog
        open={Boolean(editingFavorite)}
        skillName={editingFavorite?.skillName ?? ''}
        initialNote={editingFavorite?.note ?? ''}
        onClose={() => setEditingFavorite(null)}
        onSave={async (note) => {
          if (!editingFavorite) return;
          await updateFavoriteNote(editingFavorite.skillName, note);
          toast.success(
            note.trim() ? t('favorites.noteSaved') : t('favorites.noteCleared'),
          );
        }}
      />
    </div>
  );
}
