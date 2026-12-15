import { useEffect, useState } from 'react';
import type { Provider } from '../types';
import { jg } from '../api';
import { IconMonitor, IconMoon, IconSun } from '../icons';
import type { ThemeMode } from '../theme';

type Props = {
  providers: Provider[];
  onChanged: () => void;
  dataDir?: string;
  version?: string;
  themeMode: ThemeMode;
  onThemeChange: (mode: ThemeMode) => void;
};

const THEME_OPTIONS: { id: ThemeMode; label: string; hint: string; icon: React.ReactNode }[] = [
  { id: 'light', label: 'Светлая', hint: 'Как сейчас по умолчанию', icon: <IconSun /> },
  { id: 'dark', label: 'Тёмная', hint: 'Тёмная тема', icon: <IconMoon /> },
  { id: 'system', label: 'Как в системе', hint: 'Следовать настройке ОС', icon: <IconMonitor /> },
];

const DESCRIPTIONS: Record<string, string> = {
  plusvibe:
    'Картинки, видео, музыка, речь, 3D и текстовые модели (OpenAI-совместимый чат). Каталог медиамоделей открыт без ключа; ключ - из личного кабинета plusvibeapi.ru.',
  bratuha:
    '370+ инструментов и чат-модели. Ключ - из кабинета bratuha.ru, раздел API. Баланс и лимиты ключа - там же.',
  deepseek: 'Текстовые модели DeepSeek. Ключ - из кабинета platform.deepseek.com.',
  openai:
    'Любой OpenAI-совместимый API: OpenAI, OpenRouter, Ollama, LM Studio. Укажите base URL вида https://host/v1 и ключ (локальному серверу подойдёт любая строка).',
};

function ProviderCard({ p, onChanged }: { p: Provider; onChanged: () => void }) {
  const [key, setKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(p.baseUrl);
  const [label, setLabel] = useState(p.label);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    setBaseUrl(p.baseUrl);
    setLabel(p.label);
  }, [p.baseUrl, p.label]);

  const editableBase = p.kind === 'openai';

  const save = async () => {
    setBusy(true);
    setResult(null);
    try {
      const patch: { apiKey?: string; baseUrl?: string; label?: string } = { baseUrl: baseUrl.trim() };
      if (key.trim()) patch.apiKey = key.trim();
      if (p.id === 'openai') patch.label = label.trim() || p.label;
      await jg.saveProvider(p.id, patch);
      setKey('');
      onChanged();
      setResult({ ok: true, message: key.trim() ? 'Ключ сохранён' : 'Сохранено' });
    } catch (e) {
      setResult({ ok: false, message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await jg.testProvider(p.id);
      setResult({ ok: r.ok, message: r.message });
      if (r.ok) onChanged();
    } catch (e) {
      setResult({ ok: false, message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const removeKey = async () => {
    setBusy(true);
    setResult(null);
    try {
      await jg.saveProvider(p.id, { removeKey: true });
      setKey('');
      onChanged();
      setResult({ ok: true, message: 'Ключ удалён' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card provider-card">
      <div className="provider-head">
        <div>
          <div className="provider-name">{p.label}</div>
          <div className="provider-desc">{DESCRIPTIONS[p.id] || ''}</div>
        </div>
        <span className={`badge ${p.hasKey ? 'success' : 'idle'}`}>{p.hasKey ? 'ключ задан' : 'ключа нет'}</span>
      </div>

      <div className="form-grid">
        {p.id === 'openai' && (
          <div className="field">
            <label className="caption" htmlFor={`label-${p.id}`}>
              Название
            </label>
            <input id={`label-${p.id}`} className="input" value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
        )}
        <div className={`field ${p.id === 'openai' ? '' : 'wide'}`}>
          <label className="caption" htmlFor={`base-${p.id}`}>
            Base URL
          </label>
          {editableBase ? (
            <input
              id={`base-${p.id}`}
              className="input"
              placeholder="https://api.example.com/v1"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          ) : (
            <div className="static-value">{p.baseUrl || '-'}</div>
          )}
        </div>
        <div className="field wide">
          <label className="caption" htmlFor={`key-${p.id}`}>
            API-ключ
          </label>
          <input
            id={`key-${p.id}`}
            className="input"
            type="password"
            autoComplete="off"
            placeholder={p.hasKey ? 'Ключ сохранён. Введите новый, чтобы заменить' : 'Вставьте ключ'}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
        </div>
      </div>

      <div className="provider-actions">
        <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>
          Сохранить
        </button>
        <button type="button" className="btn" disabled={busy || !p.hasKey} onClick={() => void test()}>
          Проверить
        </button>
        {p.hasKey && (
          <button type="button" className="btn danger ghost" disabled={busy} onClick={() => void removeKey()}>
            Удалить ключ
          </button>
        )}
        {result && <span className={`test-result ${result.ok ? 'ok' : 'err'}`}>{result.message}</span>}
      </div>
    </section>
  );
}

export function SettingsPage({ providers, onChanged, dataDir, version, themeMode, onThemeChange }: Props) {
  return (
    <div className="page">
      <header className="page-head">
        <h1>Настройки</h1>
        <p>Оформление и ключи провайдеров (BYOK). Программа бесплатная и без регистрации - ключи принадлежат вам.</p>
      </header>

      <div className="page-scroll">
        <section className="card theme-card">
          <div className="section-title">Оформление</div>
          <div className="hint theme-hint">Тема интерфейса. Та же переключалка есть внизу боковой панели.</div>
          <div className="chips" role="group" aria-label="Тема интерфейса">
            {THEME_OPTIONS.map((o) => (
              <button
                key={o.id}
                type="button"
                className={`chip ${themeMode === o.id ? 'active' : ''}`}
                title={o.hint}
                onClick={() => onThemeChange(o.id)}
              >
                {o.icon}
                {o.label}
              </button>
            ))}
          </div>
        </section>

        <div className="notice">
          Ключи хранятся только на этом компьютере, в зашифрованном виде (средствами ОС). Приложение никуда их не отправляет - только
          сами запросы к выбранному провайдеру.
        </div>

        <div className="settings-list">
          {providers.map((p) => (
            <ProviderCard key={p.id} p={p} onChanged={onChanged} />
          ))}
        </div>

        <div className="hint settings-foot">
          JustGenius {version ? `v${version}` : ''}
          {dataDir ? ` · данные: ${dataDir}` : ''}
        </div>
      </div>
    </div>
  );
}
