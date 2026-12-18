import {
  Compass,
  LayoutDashboard,
  ListChecks,
  PanelLeft,
  Plug,
  Settings,
  ShieldAlert,
  Star,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useFavorites } from '../favorites-store';
import { useI18n } from '../i18n';
import { AppUpdateBanner } from './AppUpdateBanner';

const COLLAPSE_KEY = 'skillpack.sidebarCollapsed';

const nav = [
  { to: '/', key: 'nav.dashboard', icon: LayoutDashboard },
  { to: '/discover', key: 'nav.discover', icon: Compass },
  { to: '/skills', key: 'nav.skills', icon: ListChecks },
  { to: '/favorites', key: 'nav.favorites', icon: Star },
  { to: '/agents', key: 'nav.agents', icon: Plug },
  { to: '/audit', key: 'nav.audit', icon: ShieldAlert },
] as const;

export function AppShell({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { t } = useI18n();
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem(COLLAPSE_KEY) === '1',
  );
  const favorites = useFavorites();

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the content scroll whenever the route changes
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [location.pathname]);

  const toggle = () => {
    setCollapsed((current) => {
      const next = !current;
      localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
      return next;
    });
  };

  return (
    <div className="flex h-screen overflow-hidden bg-[var(--color-surface)] text-[var(--color-ink)]">
      <aside
        className={`flex h-full shrink-0 flex-col border-r border-[var(--color-border)] transition-[width] ${
          collapsed ? 'w-16 p-2' : 'w-56 p-4'
        }`}
      >
        <div
          className={`mb-4 flex items-center ${
            collapsed ? 'justify-center' : 'justify-between px-2'
          }`}
        >
          <span
            className={
              collapsed ? 'sr-only' : 'text-lg font-semibold tracking-tight'
            }
          >
            skillpack
          </span>
          <button
            type="button"
            aria-label={collapsed ? t('sidebar.expand') : t('sidebar.collapse')}
            aria-pressed={collapsed}
            title={collapsed ? t('sidebar.expand') : t('sidebar.collapse')}
            onClick={toggle}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--color-muted)] hover:bg-[var(--color-overlay)] hover:text-[var(--color-ink)]"
          >
            <PanelLeft size={16} aria-hidden="true" />
          </button>
        </div>
        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              title={collapsed ? t(item.key) : undefined}
              aria-label={t(item.key)}
              className={({ isActive }) =>
                `flex items-center gap-2 rounded-lg px-2 py-2 text-sm transition ${
                  collapsed ? 'justify-center' : ''
                } ${
                  isActive
                    ? 'bg-[var(--color-accent-soft)] font-medium text-[var(--color-accent-soft-ink)]'
                    : 'text-[var(--color-muted)] hover:bg-[var(--color-overlay)] hover:text-[var(--color-ink)]'
                }`
              }
            >
              <item.icon size={16} aria-hidden="true" />
              {!collapsed && <span>{t(item.key)}</span>}
              {!collapsed &&
                item.key === 'nav.favorites' &&
                favorites.length > 0 && (
                  <span className="ml-auto rounded-full bg-[var(--color-overlay)] px-1.5 text-[11px] font-medium text-[var(--color-muted)]">
                    {favorites.length}
                  </span>
                )}
            </NavLink>
          ))}
        </nav>
        <div className="mt-2 border-t border-[var(--color-border)] pt-2">
          <button
            type="button"
            aria-label={t('nav.settings')}
            title={collapsed ? t('nav.settings') : undefined}
            onClick={onOpenSettings}
            className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm text-[var(--color-muted)] transition hover:bg-[var(--color-overlay)] hover:text-[var(--color-ink)] ${
              collapsed ? 'justify-center' : ''
            }`}
          >
            <Settings size={16} aria-hidden="true" />
            {!collapsed && <span>{t('nav.settings')}</span>}
          </button>
        </div>
      </aside>
      <main
        ref={mainRef}
        className="h-full min-w-0 flex-1 overflow-y-auto p-6 [scrollbar-gutter:stable]"
      >
        <AppUpdateBanner />
        <Outlet />
      </main>
    </div>
  );
}
