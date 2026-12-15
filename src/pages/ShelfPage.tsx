import { useEffect, useState } from 'react';
import type { ChatSummary, Job } from '../types';
import { jg } from '../api';
import { MediaPreview } from '../components/MediaPreview';
import { IconDownload, IconFolder, IconRetry, IconTrash } from '../icons';
import { statusText } from './GeneratePage';

type Props = {
  onRepeat: (job: Job) => void;
  onOpenChat: (id: string) => void;
};

type Filter = 'all' | 'image' | 'video' | 'music' | 'audio' | 'chat';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Всё' },
  { id: 'image', label: 'Картинки' },
  { id: 'video', label: 'Видео' },
  { id: 'music', label: 'Музыка' },
  { id: 'audio', label: 'Речь' },
  { id: 'chat', label: 'Чаты' },
];

const KIND_LABEL: Record<string, string> = { image: 'Картинка', video: 'Видео', music: 'Музыка', audio: 'Речь' };

function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function ShelfPage({ onRepeat, onOpenChat }: Props) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    jg.jobs().then(setJobs).catch(() => {});
    jg.chats().then(setChats).catch(() => {});
    const off = jg.onJobUpdate((job) => {
      setJobs((prev) => {
        const exists = prev.some((j) => j.id === job.id);
        return exists ? prev.map((j) => (j.id === job.id ? job : j)) : [job, ...prev];
      });
    });
    return off;
  }, []);

  const shownJobs = filter === 'all' || filter === 'chat' ? jobs : jobs.filter((j) => j.kind === filter);
  const showChats = filter === 'all' || filter === 'chat';
  const showJobs = filter !== 'chat';
  const isEmpty = (showJobs ? shownJobs.length : 0) === 0 && (showChats ? chats.length : 0) === 0;

  const remove = async (id: string) => {
    await jg.jobDelete(id);
    setJobs((prev) => prev.filter((j) => j.id !== id));
  };

  const retry = async (id: string) => {
    const fresh = await jg.jobRetry(id);
    setJobs((prev) => [fresh, ...prev.filter((j) => j.id !== fresh.id)]);
  };

  return (
    <div className="page">
      <header className="page-head">
        <h1>Полка</h1>
        <p>Все результаты генерации и чаты, которые вы делали. Файлы хранятся только на этом компьютере.</p>
      </header>

      <div className="chips shelf-tabs">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" className={`chip ${filter === f.id ? 'active' : ''}`} onClick={() => setFilter(f.id)}>
            {f.label}
          </button>
        ))}
      </div>

      <div className="page-scroll">
        {isEmpty && (
          <div className="card shelf-empty">
            <div className="section-title">Пока пусто</div>
            <div className="hint">Сгенерируйте картинку, видео, музыку или озвучку - результат появится здесь и останется в папке приложения.</div>
          </div>
        )}

        {showChats && chats.length > 0 && (
          <div className="shelf-section">
            <div className="section-title">Чаты</div>
            <div className="chat-cards">
              {chats.map((c) => (
                <button key={c.id} type="button" className="chat-card" onClick={() => onOpenChat(c.id)}>
                  <div className="chat-card-title">{c.title || 'Без названия'}</div>
                  <div className="chat-card-meta">
                    {c.model || '-'} · {c.message_count ?? 0} сообщ. · {formatDate(c.updated_at)}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {showJobs && shownJobs.length > 0 && (
          <div className="shelf-section">
            {showChats && chats.length > 0 && <div className="section-title">Генерации</div>}
            <div className="shelf-grid">
              {shownJobs.map((job) => (
                <article key={job.id} className="card job-card">
                  <div className="job-head">
                    <span className="job-kicker">{KIND_LABEL[job.kind] || job.kind}</span>
                    <span className={`badge ${job.status}`}>{statusText(job.status)}</span>
                  </div>
                  {job.status === 'success' && <MediaPreview job={job} />}
                  {job.status === 'fail' && <div className="job-error">{job.error}</div>}
                  {(job.status === 'queued' || job.status === 'running') && (
                    <div className="job-pending">{job.status === 'queued' ? 'Задача в очереди…' : 'Генерация идёт…'}</div>
                  )}
                  {job.prompt ? (
                    <div className="job-prompt" title={job.prompt}>
                      {job.prompt}
                    </div>
                  ) : null}
                  <div className="job-meta">
                    <span title={job.model}>{job.model}</span>
                    <span>
                      {job.provider === 'plusvibe' ? 'PlusVibe' : 'Bratuha'} · {formatDate(job.createdAt)}
                      {job.priceRub ? ` · ${job.priceRub.toFixed(2)} ₽` : ''}
                    </span>
                  </div>
                  <div className="job-actions">
                    {job.assets.map((a, i) => (
                      <button
                        key={a.id}
                        type="button"
                        className="btn small"
                        title={a.name}
                        onClick={() => void jg.assetSave(a.id)}
                      >
                        <IconDownload /> {job.assets.length > 1 ? `Файл ${i + 1}` : 'Скачать'}
                      </button>
                    ))}
                    {job.assets.length > 0 && (
                      <button type="button" className="btn small" title="Показать в папке" onClick={() => void jg.assetReveal(job.assets[0].id)}>
                        <IconFolder />
                      </button>
                    )}
                    <button type="button" className="btn small" title="Повторить с теми же параметрами" onClick={() => onRepeat(job)}>
                      <IconRetry />
                    </button>
                    <button type="button" className="btn small danger" title="Удалить" onClick={() => void remove(job.id)}>
                      <IconTrash />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
