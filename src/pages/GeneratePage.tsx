import { useEffect, useMemo, useState } from 'react';
import type { BrSchema, BratuhaTool, Job, PlusVibeModel, Provider } from '../types';
import { jg } from '../api';
import { MediaPreview } from '../components/MediaPreview';
import { SchemaForm, buildSchemaInput, initSchemaValues } from '../components/SchemaForm';

type Props = {
  kind: 'image' | 'video' | 'music' | 'audio';
  providers: Provider[];
  prefill?: Job | null;
  onOpenSettings: () => void;
  onOpenShelf: () => void;
};

const KIND_META: Record<string, { title: string; subtitle: string; promptLabel: string; placeholder: string }> = {
  image: {
    title: 'Картинка',
    subtitle: 'Генерация изображений: модели PlusVibe и инструменты Bratuha.',
    promptLabel: 'Что нарисовать',
    placeholder: 'Опишите изображение: сюжет, стиль, свет, детали…',
  },
  video: {
    title: 'Видео',
    subtitle: 'Видео по тексту: модели PlusVibe и инструменты Bratuha.',
    promptLabel: 'Что показать в видео',
    placeholder: 'Опишите сцену, движение камеры, стиль…',
  },
  music: {
    title: 'Музыка',
    subtitle: 'Треки и песни: Suno, Lyria и другие музыкальные модели.',
    promptLabel: 'Стиль и настроение трека',
    placeholder: 'Например: тёплый инди-поп, женский вокал, 95 bpm, летний вайб…',
  },
  audio: {
    title: 'Речь и звук',
    subtitle: 'Озвучка текста, звуковые дорожки и распознавание речи.',
    promptLabel: 'Текст для озвучки',
    placeholder: 'Введите текст, который нужно озвучить…',
  },
};

function pvDefaultOpts(model: PlusVibeModel | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!model) return out;
  for (const p of model.params) {
    if (p.default !== undefined && p.default !== '') out[p.key] = p.default;
  }
  return out;
}

function pvCheapestVariant(model: PlusVibeModel): string {
  const sorted = [...model.variants].sort((a, b) => a.priceRub - b.priceRub);
  return sorted[0]?.addressAs || model.model;
}

function buildPvOpts(model: PlusVibeModel | null, opts: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!model) return out;
  const byKey = Object.fromEntries(model.params.map((p) => [p.key, p]));
  for (const [k, v] of Object.entries(opts)) {
    if (v === undefined || v === null || v === '') continue;
    const p = byKey[k];
    if (!p) continue;
    if (p.type === 'number') {
      const n = Number(v);
      if (!Number.isNaN(n)) out[k] = n;
    } else if (p.type === 'bool') {
      out[k] = v === true || v === 'true' ? 'true' : 'false';
    } else {
      out[k] = String(v);
    }
  }
  return out;
}

export function GeneratePage({ kind, providers, prefill, onOpenSettings, onOpenShelf }: Props) {
  const meta = KIND_META[kind];
  const pvProvider = providers.find((p) => p.id === 'plusvibe');
  const brProvider = providers.find((p) => p.id === 'bratuha');
  const pvHasKey = Boolean(pvProvider?.hasKey);
  const brHasKey = Boolean(brProvider?.hasKey);

  const [provider, setProvider] = useState<'plusvibe' | 'bratuha'>(prefill?.provider === 'bratuha' ? 'bratuha' : 'plusvibe');

  // PlusVibe
  const [catalog, setCatalog] = useState<PlusVibeModel[] | null>(null);
  const [catError, setCatError] = useState('');
  const [pvModelId, setPvModelId] = useState('');
  const [pvVariant, setPvVariant] = useState('');
  const [prompt, setPrompt] = useState(prefill && prefill.provider === 'plusvibe' ? prefill.prompt || '' : '');
  const [opts, setOpts] = useState<Record<string, unknown>>({});
  const [pendingVariant, setPendingVariant] = useState<string | null>(
    prefill && prefill.provider === 'plusvibe' ? prefill.model : null,
  );
  const [pendingOpts, setPendingOpts] = useState<Record<string, unknown> | null>(
    prefill && prefill.provider === 'plusvibe' ? ((prefill.params?.opts as Record<string, unknown>) || null) : null,
  );

  // Bratuha
  const [tools, setTools] = useState<BratuhaTool[] | null>(null);
  const [toolsError, setToolsError] = useState('');
  const [toolQuery, setToolQuery] = useState('');
  const [toolSlug, setToolSlug] = useState(prefill && prefill.provider === 'bratuha' ? prefill.model : '');
  const [schema, setSchema] = useState<BrSchema | null>(null);
  const [schemaError, setSchemaError] = useState('');
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [input, setInput] = useState<Record<string, unknown>>({});
  const [pendingInput, setPendingInput] = useState<Record<string, unknown> | null>(
    prefill && prefill.provider === 'bratuha' ? ((prefill.params?.input as Record<string, unknown>) || null) : null,
  );

  // Общее
  const [maxPrice, setMaxPrice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [recent, setRecent] = useState<Job[]>([]);

  const models = useMemo(() => (catalog || []).filter((m) => m.kind === kind), [catalog, kind]);
  const currentModel = useMemo(() => models.find((m) => m.model === pvModelId) || null, [models, pvModelId]);

  const toolsOfKind = useMemo(() => (tools || []).filter((t) => t.kind === kind), [tools, kind]);
  const filteredTools = useMemo(() => {
    const q = toolQuery.trim().toLowerCase();
    if (!q) return toolsOfKind;
    return toolsOfKind.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.provider.toLowerCase().includes(q),
    );
  }, [toolsOfKind, toolQuery]);
  const currentTool = useMemo(() => toolsOfKind.find((t) => t.slug === toolSlug) || null, [toolsOfKind, toolSlug]);

  // 1. Каталоги
  useEffect(() => {
    let alive = true;
    jg.plusvibeCatalog()
      .then((r) => alive && setCatalog(r.models))
      .catch((e) => alive && setCatError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!brHasKey) return;
    let alive = true;
    jg.bratuhaTools()
      .then((r) => alive && setTools(r.tools))
      .catch((e) => alive && setToolsError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [brHasKey]);

  // 2. Последние задачи этого типа
  useEffect(() => {
    let alive = true;
    jg.jobs({ kind })
      .then((r) => alive && setRecent(r))
      .catch(() => {});
    const off = jg.onJobUpdate((job) => {
      if (job.kind !== kind) return;
      setRecent((prev) => {
        const exists = prev.some((j) => j.id === job.id);
        const next = exists ? prev.map((j) => (j.id === job.id ? job : j)) : [job, ...prev];
        return next.slice(0, 24);
      });
    });
    return () => {
      alive = false;
      off();
    };
  }, [kind]);

  // 3. PlusVibe: выбор модели по умолчанию / по prefill
  useEffect(() => {
    if (!models.length) return;
    if (pendingVariant) {
      const hit = models.find((m) => m.variants.some((v) => v.addressAs === pendingVariant) || m.model === pendingVariant);
      if (hit) {
        setPvModelId(hit.model);
        const v = hit.variants.some((x) => x.addressAs === pendingVariant) ? pendingVariant : pvCheapestVariant(hit);
        setPvVariant(v);
        setOpts({ ...pvDefaultOpts(hit), ...(pendingOpts || {}) });
        setPendingVariant(null);
        setPendingOpts(null);
        return;
      }
      setPendingVariant(null);
      setPendingOpts(null);
    }
    if (!pvModelId || !models.some((m) => m.model === pvModelId)) {
      const first = models[0];
      setPvModelId(first.model);
      setPvVariant(pvCheapestVariant(first));
      setOpts(pvDefaultOpts(first));
    }
  }, [models, pendingVariant, pendingOpts, pvModelId]);

  // 4. Bratuha: схема выбранного инструмента
  useEffect(() => {
    if (!toolSlug || !brHasKey) {
      setSchema(null);
      return;
    }
    let alive = true;
    setSchemaLoading(true);
    setSchemaError('');
    jg.bratuhaSchema(toolSlug)
      .then((s) => {
        if (!alive) return;
        setSchema(s);
        const base = initSchemaValues(s.schema);
        const merged = pendingInput ? { ...base, ...pendingInput } : base;
        setInput(merged);
        setPendingInput(null);
      })
      .catch((e) => alive && setSchemaError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setSchemaLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toolSlug, brHasKey]);

  const selectModel = (modelId: string) => {
    const m = models.find((x) => x.model === modelId);
    if (!m) return;
    setPvModelId(m.model);
    setPvVariant(pvCheapestVariant(m));
    setOpts(pvDefaultOpts(m));
  };

  const submit = async () => {
    setFormError('');
    setSubmitting(true);
    try {
      const maxP = maxPrice.trim() ? Number(maxPrice) : undefined;
      if (maxP !== undefined && (Number.isNaN(maxP) || maxP <= 0)) throw new Error('Потолок цены должен быть положительным числом');
      if (provider === 'plusvibe') {
        if (!pvModelId) throw new Error('Выберите модель');
        if (!prompt.trim()) throw new Error('Впишите, что нужно сгенерировать');
        const job = await jg.generatePlusvibe({
          kind,
          model: pvVariant || pvModelId,
          prompt: prompt.trim(),
          opts: buildPvOpts(currentModel, opts),
          maxPrice: maxP,
        });
        setRecent((prev) => [job, ...prev.filter((j) => j.id !== job.id)].slice(0, 24));
      } else {
        if (!toolSlug) throw new Error('Выберите инструмент');
        if (!schema) throw new Error('Схема инструмента ещё не загружена');
        const payload = buildSchemaInput(schema.schema, input);
        if (!Object.keys(payload).length) throw new Error('Заполните параметры инструмента');
        const job = await jg.generateBratuha({
          kind,
          tool: toolSlug,
          toolName: currentTool?.name || toolSlug,
          input: payload,
          maxPrice: maxP,
        });
        setRecent((prev) => [job, ...prev.filter((j) => j.id !== job.id)].slice(0, 24));
      }
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  const providerChip = (id: 'plusvibe' | 'bratuha', label: string, hasKey: boolean) => (
    <button
      type="button"
      className={`chip ${provider === id ? 'active' : ''}`}
      onClick={() => setProvider(id)}
      title={hasKey ? 'Ключ задан' : 'Ключ не задан'}
    >
      <span className={`dot ${hasKey ? 'ok' : 'warn'}`} />
      {label}
    </button>
  );

  const priceHint = (() => {
    if (provider === 'plusvibe' && currentModel) {
      const v = currentModel.variants.find((x) => x.addressAs === pvVariant);
      if (v) return `≈ ${v.priceRub} ₽ · ${v.addressAs}`;
      return `от ${currentModel.fromRub} ₽`;
    }
    if (provider === 'bratuha' && currentTool && currentTool.fromRub != null) {
      return `от ${currentTool.fromRub} ₽${currentTool.priceType === 'variable' ? ' (зависит от параметров)' : ''}`;
    }
    return '';
  })();

  return (
    <div className="page">
      <header className="page-head">
        <h1>{meta.title}</h1>
        <p>{meta.subtitle}</p>
      </header>

      <div className="gen-layout">
        <section className="card form-card">
          <div className="row-between">
            <div className="chips">
              {providerChip('plusvibe', 'PlusVibe', pvHasKey)}
              {providerChip('bratuha', 'Bratuha', brHasKey)}
            </div>
            <span className="price-hint">{priceHint}</span>
          </div>

          {provider === 'plusvibe' ? (
            <>
              {!pvHasKey && (
                <div className="notice warn">
                  Ключ PlusVibe не задан. Каталог моделей виден, но для генерации нужен ключ.{' '}
                  <button type="button" className="link-btn" onClick={onOpenSettings}>
                    Открыть настройки
                  </button>
                </div>
              )}
              {catError && <div className="notice err">Не удалось загрузить каталог PlusVibe: {catError}</div>}
              {!catalog && !catError && <div className="hint">Загружаю каталог моделей…</div>}

              {models.length > 0 && (
                <div className="form-grid">
                  <div className="field wide">
                    <label className="caption" htmlFor="pv-model">
                      Модель
                    </label>
                    <select id="pv-model" className="select" value={pvModelId} onChange={(e) => selectModel(e.target.value)}>
                      {models.map((m) => (
                        <option key={m.model} value={m.model}>
                          {m.label} - от {m.fromRub} ₽ {m.unit}
                        </option>
                      ))}
                    </select>
                    {currentModel?.note ? <div className="field-desc">{currentModel.note}</div> : null}
                  </div>

                  {currentModel && currentModel.variants.length > 1 && (
                    <div className="field wide">
                      <label className="caption" htmlFor="pv-variant">
                        Канал и цена
                      </label>
                      <select id="pv-variant" className="select" value={pvVariant} onChange={(e) => setPvVariant(e.target.value)}>
                        {[...currentModel.variants]
                          .sort((a, b) => a.priceRub - b.priceRub)
                          .map((v) => (
                            <option key={v.addressAs} value={v.addressAs}>
                              {v.addressAs} - {v.priceRub} ₽ ({v.priceStatus === 'exact' ? 'точно' : 'оценка'})
                            </option>
                          ))}
                      </select>
                    </div>
                  )}

                  <div className="field wide">
                    <label className="caption" htmlFor="pv-prompt">
                      {meta.promptLabel}
                    </label>
                    <textarea
                      id="pv-prompt"
                      className="textarea"
                      rows={4}
                      placeholder={meta.placeholder}
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                    />
                  </div>

                  {currentModel?.params.map((p) => {
                    const v = opts[p.key];
                    const id = `pv-p-${p.key}`;
                    return (
                      <div key={p.key} className={p.type === 'select' && (p.options?.length || 0) > 6 ? 'field wide' : 'field'}>
                        <label className="caption" htmlFor={id}>
                          {p.label}
                          {p.required ? <span className="req"> *</span> : null}
                        </label>
                        {p.type === 'select' && p.options ? (
                          <select
                            id={id}
                            className="select"
                            value={v === undefined || v === null ? '' : String(v)}
                            onChange={(e) => setOpts({ ...opts, [p.key]: e.target.value })}
                          >
                            {p.options.map((o, i) => (
                              <option key={o} value={o}>
                                {p.optionLabels?.[i] || o}
                              </option>
                            ))}
                          </select>
                        ) : p.type === 'bool' ? (
                          <label className="check-row">
                            <input
                              id={id}
                              type="checkbox"
                              checked={v === true || v === 'true'}
                              onChange={(e) => setOpts({ ...opts, [p.key]: e.target.checked ? 'true' : 'false' })}
                            />
                            <span>Да</span>
                          </label>
                        ) : p.type === 'number' ? (
                          <input
                            id={id}
                            className="input"
                            type="number"
                            value={v === undefined || v === null ? '' : String(v)}
                            onChange={(e) => setOpts({ ...opts, [p.key]: e.target.value })}
                          />
                        ) : (
                          <input
                            id={id}
                            className="input"
                            type="text"
                            placeholder={p.key.includes('url') ? 'https://… публичная ссылка' : ''}
                            value={v === undefined || v === null ? '' : String(v)}
                            onChange={(e) => setOpts({ ...opts, [p.key]: e.target.value })}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <>
              {!brHasKey && (
                <div className="notice warn">
                  Ключ Bratuha не задан.{' '}
                  <button type="button" className="link-btn" onClick={onOpenSettings}>
                    Открыть настройки
                  </button>
                </div>
              )}
              {toolsError && <div className="notice err">Не удалось загрузить инструменты Bratuha: {toolsError}</div>}
              {brHasKey && !tools && !toolsError && <div className="hint">Загружаю список инструментов…</div>}

              {brHasKey && tools && (
                <div className="form-grid">
                  <div className="field wide">
                    <label className="caption" htmlFor="br-search">
                      Поиск инструмента
                    </label>
                    <input
                      id="br-search"
                      className="input"
                      placeholder="Например: kling, suno, image, voice…"
                      value={toolQuery}
                      onChange={(e) => setToolQuery(e.target.value)}
                    />
                  </div>
                  <div className="field wide">
                    <label className="caption" htmlFor="br-tool">
                      Инструмент ({filteredTools.length})
                    </label>
                    <select id="br-tool" className="select" value={toolSlug} onChange={(e) => setToolSlug(e.target.value)}>
                      <option value="">- выберите инструмент -</option>
                      {filteredTools.map((t) => (
                        <option key={t.slug} value={t.slug}>
                          {t.name} ({t.slug}){t.fromRub != null ? ` - от ${t.fromRub} ₽` : ''}
                        </option>
                      ))}
                    </select>
                    {currentTool?.description ? <div className="field-desc">{currentTool.description}</div> : null}
                  </div>

                  {!toolSlug && <div className="hint wide">Выберите инструмент, чтобы увидеть его параметры.</div>}
                  {schemaLoading && <div className="hint">Загружаю параметры инструмента…</div>}
                  {schemaError && <div className="notice err">Не удалось загрузить схему: {schemaError}</div>}
                  {schema && !schemaLoading && (
                    <div className="wide">
                      <SchemaForm schema={schema.schema} values={input} onChange={setInput} />
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          <div className="submit-row">
            <div className="field max-price">
              <label className="caption" htmlFor="max-price">
                Потолок цены, ₽
              </label>
              <input
                id="max-price"
                className="input"
                type="number"
                min="1"
                step="0.5"
                placeholder="не задан"
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn primary"
              disabled={submitting || (provider === 'plusvibe' ? !pvModelId || !pvHasKey : !toolSlug || !brHasKey || !schema)}
              onClick={submit}
            >
              {submitting ? 'Отправляю…' : 'Сгенерировать'}
            </button>
          </div>
          {formError && <div className="notice err">{formError}</div>}
        </section>

        <aside className="card recent-card">
          <div className="row-between">
            <div className="section-title">Последние</div>
            <button type="button" className="link-btn" onClick={onOpenShelf}>
              Вся полка
            </button>
          </div>
          {recent.length === 0 && <div className="hint">Здесь появятся ваши результаты.</div>}
          <div className="recent-list">
            {recent.slice(0, 6).map((job) => (
              <div key={job.id} className="recent-item">
                <div className="recent-top">
                  <span className={`badge ${job.status}`}>{statusText(job.status)}</span>
                  <span className="recent-model" title={job.model}>
                    {job.model}
                  </span>
                </div>
                <div className="recent-title" title={job.title}>
                  {job.title || job.kind}
                </div>
                {job.status === 'success' && <MediaPreview job={job} />}
                {job.status === 'fail' && <div className="recent-error">{job.error}</div>}
                <div className="recent-meta">
                  {job.priceRub ? `${job.priceRub} ₽ · ` : ''}
                  {new Date(job.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
                </div>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}

export function statusText(status: Job['status']): string {
  if (status === 'queued') return 'в очереди';
  if (status === 'running') return 'в работе';
  if (status === 'success') return 'готово';
  return 'ошибка';
}
