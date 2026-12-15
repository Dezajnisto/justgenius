import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatProvider, ChatSummary, Message } from '../types';
import { jg } from '../api';
import { IconSend, IconTrash } from '../icons';

type Props = {
  openChatId?: string | null;
  onChatOpened?: () => void;
  onOpenSettings: () => void;
};

const SEP = '|||';

export function ChatPage({ openChatId, onChatOpened, onOpenSettings }: Props) {
  const [chatProviders, setChatProviders] = useState<ChatProvider[] | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [providerId, setProviderId] = useState('');
  const [model, setModel] = useState('');
  const [input, setInput] = useState('');
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);
  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = activeId;

  const options = useMemo(() => {
    const list: { providerId: string; providerLabel: string; model: string }[] = [];
    for (const p of chatProviders || []) {
      for (const m of p.models) list.push({ providerId: p.id, providerLabel: p.label, model: m });
    }
    return list;
  }, [chatProviders]);

  const refreshChats = () => jg.chats().then(setChats).catch(() => {});

  useEffect(() => {
    jg.chatProviders().then(setChatProviders).catch(() => setChatProviders([]));
    refreshChats();
    const offDelta = jg.onChatDelta((ev) => {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== ev.messageId) return m;
          const content = ev.delta ? m.content + ev.delta : m.content;
          const meta = ev.reasoning ? { ...m.meta, reasoning: (m.meta.reasoning || '') + ev.reasoning } : m.meta;
          return { ...m, content, meta };
        }),
      );
    });
    const offDone = jg.onChatDone((ev) => {
      setMessages((prev) => prev.map((m) => (m.id === ev.messageId ? ev.message : m)));
      setStreamingId((cur) => (cur === ev.messageId ? null : cur));
      setSending(false);
      refreshChats();
    });
    return () => {
      offDelta();
      offDone();
    };
  }, []);

  // Модель по умолчанию, когда список чат-провайдеров загрузился
  useEffect(() => {
    if (!options.length) return;
    const exists = options.some((o) => o.providerId === providerId && o.model === model);
    if (!exists) {
      setProviderId(options[0].providerId);
      setModel(options[0].model);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options]);

  // Открыть чат по ссылке с полки
  useEffect(() => {
    if (openChatId) {
      void openChat(openChatId);
      onChatOpened?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openChatId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, messages[messages.length - 1]?.content, streamingId]);

  const openChat = async (id: string) => {
    try {
      const res = await jg.chatGet(id);
      setActiveId(id);
      setMessages(res.messages);
      if (res.chat.provider && res.chat.model) {
        setProviderId(res.chat.provider);
        setModel(res.chat.model);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const newChat = () => {
    setActiveId(null);
    setMessages([]);
    setError('');
    if (options.length) {
      setProviderId(options[0].providerId);
      setModel(options[0].model);
    }
  };

  const deleteChat = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await jg.chatDelete(id);
    if (activeId === id) newChat();
    refreshChats();
  };

  const send = async () => {
    const text = input.trim();
    if (!text || sending || streamingId) return;
    if (!providerId || !model) {
      setError('Выберите модель (нужен ключ провайдера в настройках)');
      return;
    }
    setError('');
    setInput('');
    setSending(true);
    try {
      const res = await jg.chatSend({ chatId: activeId, providerId, model, content: text });
      setActiveId(res.chat.id);
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
      setStreamingId(res.assistantMessage.id);
      refreshChats();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSending(false);
      setInput(text);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  const selectValue = `${providerId}${SEP}${model}`;
  const hasOption = options.some((o) => o.providerId === providerId && o.model === model);

  const providerErrors = (chatProviders || []).filter((p) => p.hasKey && p.error && !p.models.length);

  return (
    <div className="page">
      <header className="page-head">
        <h1>Чат</h1>
        <p>Текстовые модели: PlusVibe, DeepSeek, Bratuha и любой OpenAI-совместимый провайдер.</p>
      </header>

      <div className="chat-layout">
        <aside className="card chat-list">
          <div className="row-between chat-list-head">
            <div className="section-title">Чаты</div>
            <button type="button" className="btn small" onClick={newChat}>
              Новый
            </button>
          </div>
          <div className="chat-list-scroll">
            {chats.length === 0 && <div className="hint">Пока ни одного чата.</div>}
            {chats.map((c) => (
              <div
                key={c.id}
                className={`chat-item ${activeId === c.id ? 'active' : ''}`}
                onClick={() => void openChat(c.id)}
              >
                <div className="chat-item-title" title={c.title}>
                  {c.title || 'Без названия'}
                </div>
                <div className="chat-item-meta">
                  <span>{c.model || '-'}</span>
                  <button type="button" className="icon-btn" title="Удалить чат" onClick={(e) => deleteChat(c.id, e)}>
                    <IconTrash size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </aside>

        <section className="card chat-panel">
          <div className="chat-top">
            <div className="field chat-model-select">
              <label className="caption" htmlFor="chat-model">
                Модель
              </label>
              <select
                id="chat-model"
                className="select"
                value={selectValue}
                onChange={(e) => {
                  const [p, m] = e.target.value.split(SEP);
                  setProviderId(p);
                  setModel(m);
                }}
              >
                {!hasOption && <option value={selectValue}>{providerId ? `${providerId} · ${model}` : '- выберите модель -'}</option>}
                {(chatProviders || []).map((p) =>
                  p.models.length ? (
                    <optgroup key={p.id} label={p.label}>
                      {p.models.map((m) => (
                        <option key={`${p.id}-${m}`} value={`${p.id}${SEP}${m}`}>
                          {m}
                        </option>
                      ))}
                    </optgroup>
                  ) : null,
                )}
              </select>
            </div>
            {!options.length && chatProviders && (
              <div className="notice warn chat-need-key">
                Нет ни одной чат-модели: укажите ключ PlusVibe, DeepSeek, Bratuha или OpenAI-совместимого провайдера.{' '}
                <button type="button" className="link-btn" onClick={onOpenSettings}>
                  Открыть настройки
                </button>
              </div>
            )}
            {providerErrors.map((p) => (
              <div key={p.id} className="notice warn chat-need-key">
                {p.label}: {p.error}
              </div>
            ))}
          </div>

          <div className="chat-messages">
            {messages.length === 0 && (
              <div className="chat-empty">
                <div className="chat-empty-title">Спросите что угодно</div>
                <div className="hint">
                  Выберите модель сверху, напишите сообщение - Enter отправить, Shift+Enter перенос строки.
                </div>
              </div>
            )}
            {messages.map((m) => (
              <div key={m.id} className={`msg ${m.role}`}>
                <div className="msg-role">{m.role === 'user' ? 'Вы' : m.model || 'Модель'}</div>
                {m.role === 'assistant' && m.meta?.reasoning ? (
                  <details className="reasoning">
                    <summary>Размышления модели</summary>
                    <pre>{m.meta.reasoning}</pre>
                  </details>
                ) : null}
                <div className="msg-body">
                  {m.content}
                  {m.role === 'assistant' && streamingId === m.id && !m.content && !m.error ? '…' : ''}
                </div>
                {m.error && <div className="msg-error">{m.error}</div>}
              </div>
            ))}
            <div ref={endRef} />
          </div>

          <div className="chat-composer">
            <textarea
              className="textarea chat-input"
              rows={2}
              placeholder="Ваше сообщение…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
            />
            {streamingId ? (
              <button type="button" className="btn" onClick={() => void jg.chatAbort(streamingId)}>
                Остановить
              </button>
            ) : (
              <button type="button" className="btn primary" onClick={() => void send()} disabled={sending || !input.trim()}>
                <IconSend /> Отправить
              </button>
            )}
          </div>
          {error && <div className="notice err">{error}</div>}
        </section>
      </div>
    </div>
  );
}
