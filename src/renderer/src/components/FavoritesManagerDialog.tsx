import * as Dialog from '@radix-ui/react-dialog';
import type { InstalledOverview, RegistryTranslations } from '@shared/ipc';
import {
  ChevronDown,
  ChevronUp,
  Pencil,
  SearchX,
  Star,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../api';
import {
  addFavorite,
  moveFavorite,
  removeFavorite,
  updateFavoriteNote,
  useFavorites,
} from '../favorites-store';
import { favoriteDescription, installedSkillEntries } from '../favorites-utils';
import { useI18n } from '../i18n';
import { loadRegistryTranslations } from '../translation-store';
import { Button } from './Button';
import { EmptyState } from './EmptyState';
import { SearchField } from './SearchField';
import { Skeleton } from './Skeleton';

const EMPTY_TRANSLATIONS: RegistryTranslations = { entries: {}, skills: {} };

export function FavoritesManagerDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { locale, t } = useI18n();
  const favorites = useFavorites();
  const [overview, setOverview] = useState<InstalledOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [translations, setTranslations] =
    useState<RegistryTranslations>(EMPTY_TRANSLATIONS);
  const [editing, setEditing] = useState<{
    skillName: string;
    note: string;
  } | null>(null);
  const [savingNote, setSavingNote] = useState(false);

  const load = useCallback(async () => {
    if (
      typeof window === 'undefined' ||
      !window.skillpack ||
      typeof api.listPackages !== 'function'
    ) {
      setOverview({ packages: [], localSkills: [] });
      return;
    }
    setLoading(true);
    try {
      setOverview((await api.listPackages()) as InstalledOverview);
    } catch (error) {
      toast.error((error as Error).message);
      setOverview({ packages: [], localSkills: [] });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setEditing(null);
    void load();
    if (
      locale === 'zh-CN' &&
      typeof window !== 'undefined' &&
      window.skillpack
    ) {
      void loadRegistryTranslations().then(setTranslations);
    }
  }, [open, locale, load]);

  const entries = useMemo(
    () => (overview ? installedSkillEntries(overview) : []),
    [overview],
  );
  const installedNames = useMemo(
    () => new Set(entries.map((entry) => entry.skill.name)),
    [entries],
  );
  const favoriteIndex = useMemo(
    () => new Map(favorites.map((item, index) => [item.skillName, index])),
    [favorites],
  );
  const missing = overview
    ? favorites.filter((item) => !installedNames.has(item.skillName))
    : [];

  const needle = query.trim().toLowerCase();
  const rows = entries
    .map((entry) => {
      const favorite = favorites.find(
        (item) => item.skillName === entry.skill.name,
      );
      const description = favoriteDescription(
        entry.skill,
        translations,
        locale,
      );
      const packageLabel = entry.packageName ?? t('favorites.localSkill');
      const matches =
        !needle ||
        [
          entry.skill.name,
          description ?? '',
          packageLabel,
          favorite?.note ?? '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(needle);
      return { entry, favorite, description, packageLabel, matches };
    })
    .filter((row) => row.matches)
    .sort((left, right) => {
      const leftIndex = favoriteIndex.get(left.entry.skill.name);
      const rightIndex = favoriteIndex.get(right.entry.skill.name);
      if (leftIndex !== undefined && rightIndex !== undefined) {
        return leftIndex - rightIndex;
      }
      if (leftIndex !== undefined) return -1;
      if (rightIndex !== undefined) return 1;
      return left.entry.skill.name.localeCompare(right.entry.skill.name);
    });

  const reportError = (error: unknown) => {
    toast.error(
      t('favorites.saveFailed', { message: (error as Error).message }),
    );
  };

  const toggle = async (skillName: string, isFavorite: boolean) => {
    try {
      if (isFavorite) {
        await removeFavorite(skillName);
        toast.success(t('favorites.removed', { name: skillName }));
      } else {
        await addFavorite(skillName);
        toast.success(t('favorites.added', { name: skillName }));
      }
    } catch (error) {
      reportError(error);
    }
  };

  const move = async (skillName: string, direction: -1 | 1) => {
    try {
      await moveFavorite(skillName, direction);
    } catch (error) {
      reportError(error);
    }
  };

  const saveNote = async (skillName: string) => {
    if (!editing || editing.skillName !== skillName) return;
    setSavingNote(true);
    try {
      await updateFavoriteNote(skillName, editing.note);
      toast.success(
        editing.note.trim()
          ? t('favorites.noteSaved')
          : t('favorites.noteCleared'),
      );
      setEditing(null);
    } catch (error) {
      reportError(error);
    } finally {
      setSavingNote(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--color-scrim)]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] w-[min(700px,94vw)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[var(--radius-card)] bg-[var(--color-panel)] shadow-[var(--shadow-card)]">
          <div className="flex items-start justify-between gap-4 border-b border-[var(--color-border)] px-5 py-4">
            <div>
              <Dialog.Title className="text-lg font-semibold">
                {t('favorites.managerTitle')}
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-[var(--color-muted)]">
                {t('favorites.managerDescription')}
              </Dialog.Description>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('common.close')}
              title={t('common.close')}
              onClick={() => onOpenChange(false)}
            >
              <X size={16} aria-hidden="true" />
            </Button>
          </div>
          <div className="border-b border-[var(--color-border)] px-5 py-3">
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder={t('favorites.search')}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
            {loading || !overview ? (
              <Skeleton className="h-24 w-full" />
            ) : entries.length === 0 ? (
              <EmptyState
                icon={Star}
                title={t('favorites.noFavorites')}
                description={t('favorites.managerDescription')}
              />
            ) : rows.length === 0 ? (
              <EmptyState
                icon={SearchX}
                title={t('favorites.noSkills')}
                description={t('favorites.managerDescription')}
              />
            ) : (
              <ul className="space-y-2">
                {rows.map(({ entry, favorite, description, packageLabel }) => {
                  const { skill } = entry;
                  const isFavorite = Boolean(favorite);
                  const index = favoriteIndex.get(skill.name);
                  const isEditing = editing?.skillName === skill.name;
                  return (
                    <li
                      key={skill.name}
                      className="rounded-[var(--radius-control)] border border-[var(--color-border)] p-3"
                    >
                      <div className="flex items-start gap-2">
                        <Button
                          variant={isFavorite ? 'soft' : 'secondary'}
                          size="icon"
                          className="shrink-0"
                          aria-label={
                            isFavorite
                              ? t('favorites.remove', { name: skill.name })
                              : t('favorites.add', { name: skill.name })
                          }
                          aria-pressed={isFavorite}
                          title={
                            isFavorite
                              ? t('favorites.removeSkill')
                              : t('favorites.addSkill')
                          }
                          onClick={() => void toggle(skill.name, isFavorite)}
                        >
                          <Star
                            size={15}
                            aria-hidden="true"
                            className={isFavorite ? 'fill-current' : undefined}
                          />
                        </Button>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium">
                              {skill.name}
                            </span>
                            <span className="text-xs text-[var(--color-muted)]">
                              {packageLabel}
                            </span>
                          </div>
                          {description && (
                            <p className="mt-1 line-clamp-2 text-xs text-[var(--color-muted)]">
                              {description}
                            </p>
                          )}
                          {isFavorite && favorite?.note && !isEditing && (
                            <p className="mt-1.5 flex items-start gap-1.5 rounded-md bg-[var(--color-accent-soft)] px-2 py-1 text-xs text-[var(--color-accent-soft-ink)]">
                              <StickyNote
                                size={12}
                                aria-hidden="true"
                                className="mt-0.5 shrink-0"
                              />
                              <span>{favorite.note}</span>
                            </p>
                          )}
                          {isFavorite && isEditing && editing && (
                            <div className="mt-2 space-y-2">
                              <textarea
                                aria-label={t('favorites.noteTitle', {
                                  name: skill.name,
                                })}
                                value={editing.note}
                                maxLength={300}
                                rows={2}
                                onChange={(event) =>
                                  setEditing({
                                    skillName: skill.name,
                                    note: event.target.value,
                                  })
                                }
                                placeholder={t('favorites.notePlaceholder')}
                                className="w-full resize-y rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-2 py-1.5 text-xs"
                              />
                              <div className="flex justify-end gap-2">
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  disabled={savingNote}
                                  onClick={() => setEditing(null)}
                                >
                                  {t('common.cancel')}
                                </Button>
                                <Button
                                  variant="primary"
                                  size="xs"
                                  disabled={savingNote}
                                  onClick={() => void saveNote(skill.name)}
                                >
                                  {t('favorites.noteSave')}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                        {isFavorite && (
                          <div className="flex shrink-0 items-center gap-0.5">
                            {!needle && (
                              <>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={t('favorites.moveUp', {
                                    name: skill.name,
                                  })}
                                  disabled={index === 0}
                                  onClick={() => void move(skill.name, -1)}
                                >
                                  <ChevronUp size={14} aria-hidden="true" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={t('favorites.moveDown', {
                                    name: skill.name,
                                  })}
                                  disabled={
                                    index === undefined ||
                                    index === favorites.length - 1
                                  }
                                  onClick={() => void move(skill.name, 1)}
                                >
                                  <ChevronDown size={14} aria-hidden="true" />
                                </Button>
                              </>
                            )}
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t('favorites.editNote', {
                                name: skill.name,
                              })}
                              title={t('favorites.editNote', {
                                name: skill.name,
                              })}
                              onClick={() =>
                                setEditing({
                                  skillName: skill.name,
                                  note: favorite?.note ?? '',
                                })
                              }
                            >
                              <Pencil size={14} aria-hidden="true" />
                            </Button>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {missing.length > 0 && (
              <section className="mt-4 border-t border-[var(--color-border)] pt-3">
                <h3 className="text-sm font-medium">
                  {t('favorites.missingSection')}
                </h3>
                <p className="mt-1 text-xs text-[var(--color-muted)]">
                  {t('favorites.missingHint')}
                </p>
                <ul className="mt-2 space-y-2">
                  {missing.map((item) => (
                    <li
                      key={item.skillName}
                      className="flex items-start justify-between gap-2 rounded-[var(--radius-control)] border border-dashed border-[var(--color-border-strong)] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{item.skillName}</p>
                        {item.note && (
                          <p className="mt-1 text-xs text-[var(--color-muted)]">
                            {item.note}
                          </p>
                        )}
                      </div>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0"
                        aria-label={t('favorites.remove', {
                          name: item.skillName,
                        })}
                        title={t('favorites.removeSkill')}
                        onClick={() => void toggle(item.skillName, true)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
          <div className="flex justify-end border-t border-[var(--color-border)] px-5 py-3">
            <Button variant="primary" onClick={() => onOpenChange(false)}>
              {t('favorites.done')}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
