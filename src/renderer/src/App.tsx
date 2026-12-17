import type { AppLanguage, SkillpackConfig } from '@shared/ipc';
import { useCallback, useEffect, useState } from 'react';
import {
  HashRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { Toaster } from 'sonner';
import { api } from './api';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { AppShell } from './components/AppShell';
import { CommandPalette } from './components/CommandPalette';
import { Skeleton } from './components/Skeleton';
import { useHotkeys } from './hooks/useHotkeys';
import { useTheme } from './hooks/useTheme';
import { onOpenSettingsRequest } from './settings-events';
import { I18nProvider } from './i18n';
import { AddSkill } from './pages/AddSkill';
import { Agents } from './pages/Agents';
import { Audit } from './pages/Audit';
import { Dashboard } from './pages/Dashboard';
import { Discover } from './pages/Discover';
import { Favorites } from './pages/Favorites';
import { PackagePage } from './pages/PackagePage';
import { SettingsDialog } from './pages/Settings';
import { Skills } from './pages/Skills';

function SettingsRedirect({ onOpen }: { onOpen: () => void }) {
  const navigate = useNavigate();
  useEffect(() => {
    onOpen();
    navigate('/', { replace: true });
  }, [navigate, onOpen]);
  return null;
}

function AppRoutes() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  useHotkeys({
    onSearch: () => setPaletteOpen(true),
    onAdd: () => navigate('/skills/add'),
    onSettings: openSettings,
  });
  useTheme();

  useEffect(() => {
    if (typeof api.onOpenSettings !== 'function') return;
    return api.onOpenSettings(openSettings);
  }, [openSettings]);

  useEffect(() => onOpenSettingsRequest(openSettings), [openSettings]);

  useEffect(() => {
    void api
      .logRenderer({
        level: 'info',
        event: 'route.change',
        data: { path: location.pathname },
      })
      .catch(() => undefined);
  }, [location.pathname]);

  return (
    <>
      <Toaster position="bottom-right" />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onOpenSettings={openSettings}
      />
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
      <Routes>
        <Route element={<AppShell onOpenSettings={openSettings} />}>
          <Route index element={<Dashboard />} />
          <Route path="discover" element={<Discover />} />
          <Route path="packages/:id" element={<PackagePage />} />
          <Route path="skills" element={<Skills />} />
          <Route path="skills/add" element={<AddSkill />} />
          <Route path="favorites" element={<Favorites />} />
          <Route path="agents" element={<Agents />} />
          <Route path="audit" element={<Audit />} />
          <Route
            path="settings"
            element={<SettingsRedirect onOpen={openSettings} />}
          />
        </Route>
      </Routes>
    </>
  );
}

export function App() {
  const [locale, setLocale] = useState<AppLanguage | null>(null);
  useEffect(() => {
    void api
      .getConfig()
      .then((config) => {
        setLocale((config as SkillpackConfig).language ?? 'en');
      })
      .catch(() => setLocale('en'));
  }, []);
  if (!locale) {
    return (
      <div className="p-6">
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  return (
    <I18nProvider initialLocale={locale}>
      <AppErrorBoundary>
        <HashRouter>
          <AppRoutes />
        </HashRouter>
      </AppErrorBoundary>
    </I18nProvider>
  );
}
