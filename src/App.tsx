import { useCallback, useEffect, useState } from 'react';
import type { Job, Provider } from './types';
import { jg } from './api';
import {
  IconChat,
  IconImage,
  IconMic,
  IconMonitor,
  IconMoon,
  IconMusic,
  IconSettings,
  IconShelf,
  IconSpark,
  IconSun,
  IconVideo,
} from './icons';
import { applyTheme, loadThemeMode, onSystemThemeChange, saveThemeMode, type ThemeMode } from './theme';
import { ChatPage } from './pages/ChatPage';
import { GeneratePage } from './pages/GeneratePage';
import { ShelfPage } from './pages/ShelfPage';
import { SettingsPage } from './pages/SettingsPage';

type Page = 'chat' | 'image' | 'video' | 'music' | 'audio' | 'shelf' | 'settings';

const NEW_ITEMS: { id: Page; label: string; icon: React.ReactNode }[] = [
  { id: 'chat', label: 'Чат', icon: <IconChat /> },
  { id: 'image', label: 'Картинка', icon: <IconImage /> },
  { id: 'video', label: 'Видео', icon: <IconVideo /> },
  { id: 'music', label: 'Музыка', icon: <IconMusic /> },
  { id: 'audio', label: 'Речь', icon: <IconMic /> },
];

export function App() {
  const [page, setPage] = useState<Page>('chat');
  const [providers, setProviders] = useState<Provider[]>([]);
  const [info, setInfo] = useState<{ version: string; dataDir: string } | null>(null);
  const [prefill, setPrefill] = useState<{ job: Job; nonce: number } | null>(null);
  const [openChatId, setOpenChatId] = useState<string | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => loadThemeMode());

  const loadProviders = useCallback(() => {
    jg.providers()
      .then(setProviders)
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadProviders();
    jg.info()
      .then(setInfo)
      .catch(() => {});
  }, [loadProviders]);

  useEffect(() => {
    applyTheme(themeMode);
    saveThemeMode(themeMode);
    if (themeMode !== 'system') return;
    return onSystemThemeChange(() => applyTheme('system'));
  }, [themeMode]);

  const THEMES: { id: ThemeMode; label: string; icon: React.ReactNode }[] = [
    { id: 'light', label: 'Светлая', icon: <IconSun /> },
    { id: 'dark', label: 'Тёмная', icon: <IconMoon /> },
    { id: 'system', label: 'Как в системе', icon: <IconMonitor /> },
  ];

  const go = (next: Page) => {
    if (next === page) return;
    if (next === 'chat') setOpenChatId(null);
    setPage(next);
  };

  const openChat = (id: string) => {
    setOpenChatId(id);
    setPage('chat');
  };

  const repeat = (job: Job) => {
    setPrefill({ job, nonce: Date.now() });
    setPage(job.kind);
  };

  const isGenerate = page === 'image' || page === 'video' || page === 'music' || page === 'audio';

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <IconSpark size={17} />
          </div>
          <div>
            <div className="brand-name">JustGenius</div>
            <div className="brand-sub">локальный ИИ-хаб</div>
          </div>
        </div>

        <nav className="nav">
          <div className="nav-title">Новое</div>
          {NEW_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${page === item.id ? 'active' : ''}`}
              onClick={() => go(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}

          <div className="nav-sep" />

          <button type="button" className={`nav-item ${page === 'shelf' ? 'active' : ''}`} onClick={() => go('shelf')}>
            <IconShelf />
            <span>Полка</span>
          </button>
          <button
            type="button"
            className={`nav-item ${page === 'settings' ? 'active' : ''}`}
            onClick={() => go('settings')}
          >
            <IconSettings />
            <span>Настройки</span>
          </button>
        </nav>

        <div className="sidebar-foot">
          <div className="theme-switch" role="group" aria-label="Оформление">
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`theme-btn ${themeMode === t.id ? 'active' : ''}`}
                title={t.label}
                aria-label={t.label}
                onClick={() => setThemeMode(t.id)}
              >
                {t.icon}
              </button>
            ))}
          </div>
          <div>{info ? `v${info.version}` : ''}</div>
          <div>MIT · свои ключи</div>
        </div>
      </aside>

      <main className="content">
        {page === 'chat' && (
          <ChatPage openChatId={openChatId} onChatOpened={() => setOpenChatId(null)} onOpenSettings={() => go('settings')} />
        )}
        {isGenerate && (
          <GeneratePage
            key={`${page}-${prefill?.nonce ?? 0}`}
            kind={page as 'image' | 'video' | 'music' | 'audio'}
            providers={providers}
            prefill={prefill && prefill.job.kind === page ? prefill.job : null}
            onOpenSettings={() => go('settings')}
            onOpenShelf={() => go('shelf')}
          />
        )}
        {page === 'shelf' && <ShelfPage onRepeat={repeat} onOpenChat={openChat} />}
        {page === 'settings' && (
          <SettingsPage
            providers={providers}
            onChanged={loadProviders}
            dataDir={info?.dataDir}
            version={info?.version}
            themeMode={themeMode}
            onThemeChange={setThemeMode}
          />
        )}
      </main>
    </div>
  );
}
