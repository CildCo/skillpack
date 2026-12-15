import type { FavoriteSkillItem } from '@shared/ipc';
import { useSyncExternalStore } from 'react';
import { api } from './api';

const EMPTY: FavoriteSkillItem[] = [];
let items: FavoriteSkillItem[] = EMPTY;
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function hasApi(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as { skillpack?: unknown }).skillpack)
  );
}

function emit(): void {
  for (const listener of listeners) listener();
}

async function load(force = false): Promise<void> {
  if (loaded && !force) return;
  if (loading && !force) return loading;
  const request = (async () => {
    if (hasApi() && typeof api.getFavorites === 'function') {
      try {
        const next = await api.getFavorites();
        items = Array.isArray(next) ? next : EMPTY;
      } catch {
        items = EMPTY;
      }
    }
    loaded = true;
    emit();
  })();
  loading = request;
  try {
    await request;
  } finally {
    if (loading === request) loading = null;
  }
}

function ensureLoaded(): void {
  if (!loaded && !loading) void load();
}

async function ensureReady(): Promise<void> {
  if (!loaded) await load();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  ensureLoaded();
  return () => {
    listeners.delete(listener);
  };
}

export function useFavorites(): FavoriteSkillItem[] {
  return useSyncExternalStore(
    subscribe,
    () => items,
    () => EMPTY,
  );
}

async function persist(
  next: FavoriteSkillItem[],
): Promise<FavoriteSkillItem[]> {
  const previous = items;
  const normalized = next.map((item) => {
    const out: FavoriteSkillItem = {
      skillName: item.skillName,
      addedAt: item.addedAt || new Date().toISOString(),
    };
    const note = item.note?.trim();
    if (note) out.note = note;
    return out;
  });
  items = normalized;
  emit();
  try {
    if (hasApi() && typeof api.setFavorites === 'function') {
      const saved = await api.setFavorites({ items: normalized });
      if (Array.isArray(saved)) {
        items = saved;
        emit();
      }
    }
    return items;
  } catch (error) {
    items = previous;
    emit();
    throw error;
  }
}

export async function addFavorite(skillName: string): Promise<void> {
  await ensureReady();
  if (items.some((item) => item.skillName === skillName)) return;
  await persist([...items, { skillName, addedAt: new Date().toISOString() }]);
}

export async function removeFavorite(skillName: string): Promise<void> {
  await ensureReady();
  await persist(items.filter((item) => item.skillName !== skillName));
}

export async function updateFavoriteNote(
  skillName: string,
  note: string,
): Promise<void> {
  await ensureReady();
  await persist(
    items.map((item) =>
      item.skillName === skillName
        ? { ...item, note: note.trim() || undefined }
        : item,
    ),
  );
}

export async function moveFavorite(
  skillName: string,
  direction: -1 | 1,
): Promise<void> {
  await ensureReady();
  const index = items.findIndex((item) => item.skillName === skillName);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= items.length) return;
  const next = [...items];
  [next[index], next[target]] = [next[target], next[index]];
  await persist(next);
}

export async function reloadFavorites(): Promise<void> {
  loaded = false;
  await load(true);
}
