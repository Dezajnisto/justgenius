/**
 * PlusVibe media API (plusvibeapi.ru): картинки, видео, музыка, речь, 3D.
 *
 * Каталог моделей публичный (без ключа): GET /api/media-catalog.
 * Генерация: POST /api/media/generate -> jobId, затем опрос
 * GET /api/media/jobs/{id} до status success|fail. Цена - POST /api/media/price.
 * Ключ - Authorization: Bearer.
 */
export const PLUSVIBE_BASE = 'https://plusvibeapi.ru';

const KINDS = new Set(['image', 'video', 'music', 'audio', '3d']);

async function jsonRequest(url, { method = 'GET', apiKey, body, timeout = 60000 } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, text, json };
}

/** Полный каталог провайдера (публичный, без ключа). */
export async function fetchCatalog(baseUrl = PLUSVIBE_BASE) {
  const base = String(baseUrl || PLUSVIBE_BASE).replace(/\/+$/, '');
  const r = await jsonRequest(`${base}/api/media-catalog`, { timeout: 60000 });
  if (!r.ok || !r.json?.models) throw new Error(`Каталог PlusVibe недоступен: ${r.status} ${r.text.slice(0, 200)}`);
  return r.json;
}

/** Каталог -> компактный список для интерфейса. */
export function simplifyCatalog(catalog) {
  const models = [];
  for (const m of catalog.models || []) {
    if (!KINDS.has(m.kind)) continue;
    const variants = (m.variants || [])
      .filter((v) => !v.priceUnavailable && typeof v.priceRub === 'number')
      .map((v) => ({
        addressAs: v.addressAs,
        label: v.label || v.provider || '',
        priceRub: v.priceRub,
        priceStatus: v.priceStatus || '',
      }));
    if (!variants.length) continue;
    const params = (m.params || []).map((p) => ({
      key: p.key,
      label: p.label || p.key,
      type: p.type || 'text',
      default: p.default ?? '',
      required: Boolean(p.required),
      options: p.options || null,
      optionLabels: p.optionLabels || null,
    }));
    models.push({
      model: m.model,
      kind: m.kind,
      label: m.label || m.model,
      note: m.note || '',
      unit: m.unit || '',
      fromRub: typeof m.fromRub === 'number' ? m.fromRub : Math.min(...variants.map((v) => v.priceRub)),
      variants,
      params,
    });
  }
  models.sort((a, b) => a.fromRub - b.fromRub || a.model.localeCompare(b.model));
  return models;
}

/** Оставляем только чат-модели из ответа /v1/models (там же эмбеддинги и реранкеры). */
export function filterChatModels(data) {
  const list = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  return list
    .filter((m) => m && m.id && (m.type === 'chat' || (Array.isArray(m.endpoints) && m.endpoints.includes('/v1/chat/completions'))))
    .map((m) => m.id);
}

/** Список текстовых моделей PlusVibe (OpenAI-совместимый GET /v1/models). */
export async function chatModels(cfg) {
  const base = String(cfg.baseUrl || PLUSVIBE_BASE).replace(/\/+$/, '');
  const res = await fetch(`${base}/v1/models`, {
    headers: { Authorization: `Bearer ${cfg.apiKey}` },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error('PlusVibe не принял ключ (401). Проверьте ключ в настройках.');
    throw new Error(`PlusVibe не отдал список чат-моделей: ${res.status}`);
  }
  return filterChatModels(await res.json());
}

export function findEntry(models, address) {
  const base = String(address).split(':')[0];
  return models.find((m) => m.model === base) || models.find((m) => m.variants.some((v) => v.addressAs === address)) || null;
}

/** Типы параметров: каталог описывает enum-значения строками. */
export function coerceOpts(entry, opts) {
  if (!opts || !entry) return opts || {};
  const types = Object.fromEntries((entry.params || []).map((p) => [p.key, p]));
  const out = {};
  for (const [k, v] of Object.entries(opts)) {
    if (v === undefined || v === null || v === '') continue;
    const p = types[k];
    if (p?.type === 'select') out[k] = typeof v === 'number' ? String(v) : v;
    else if (p?.type === 'number' && typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) out[k] = Number(v);
    else if (p?.type === 'bool' && (v === true || v === false)) out[k] = v;
    else out[k] = v;
  }
  return out;
}

/** Ошибка провайдера -> человеческая фраза. */
export function providerError(status, text, req = {}) {
  let code = '';
  let priceRub;
  let limit;
  try {
    const data = JSON.parse(text);
    code = String(data.code ?? '');
    if (typeof data.priceRub === 'number') priceRub = data.priceRub;
    const m = /max_price_rub\s*=\s*([\d.]+)/i.exec(String(data.message ?? ''));
    if (m) limit = Number(m[1]);
  } catch {
    // не JSON
  }
  const res = String(req?.opts?.resolution ?? '');
  if (code === 'media_max_price_exceeded') {
    const price = priceRub !== undefined ? `${priceRub} ₽` : 'больше потолка';
    const cap = limit !== undefined ? `${limit} ₽` : 'наш потолок';
    return `Провайдер просит ${price} за этот прогон${res ? ` (${res})` : ''}, а ${cap} - потолок. Генерация не потрачена: поднимите потолок цены или выберите модель дешевле.`;
  }
  if (status === 402 || status === 403) {
    return `Провайдер отклонил оплату (${status}). Генерация не потрачена. ${text.slice(0, 200)}`;
  }
  if (status === 401) return 'PlusVibe не принял ключ (401). Проверьте ключ в настройках.';
  const msg = (() => {
    try {
      const j = JSON.parse(text);
      return j.message || j.error || text;
    } catch {
      return text;
    }
  })();
  return `PlusVibe ${status}: ${String(msg).slice(0, 400)}`;
}

export function humanFailReason(reason) {
  const text = String(reason ?? '').trim();
  if (!text) return 'Провайдер не объяснил причину - попробуйте ещё раз.';
  if (/правил[а-я]*\s+контент|content[ _-]?polic|safety|nsfw|moderation/i.test(text)) {
    return 'Провайдер отклонил запрос по правилам контента: смягчите формулировки (ракурс, одежда, слова про тело) и попробуйте снова.';
  }
  return text;
}

/** Точная цена до списания или null, если провайдер не ответил. */
export async function price(cfg, { model, prompt = '', opts = {} }) {
  const base = String(cfg.baseUrl || PLUSVIBE_BASE).replace(/\/+$/, '');
  const r = await jsonRequest(`${base}/api/media/price`, {
    method: 'POST',
    apiKey: cfg.apiKey,
    body: { model, prompt: prompt || 'x', opts },
  });
  if (!r.ok) throw new Error(providerError(r.status, r.text, { opts }));
  return {
    priceRub: r.json?.priceRub ?? 0,
    isEstimate: Boolean(r.json?.isEstimate),
    reason: r.json?.estimateReason || '',
  };
}

export async function submit(cfg, { model, prompt = '', opts = {}, maxPrice }) {
  const base = String(cfg.baseUrl || PLUSVIBE_BASE).replace(/\/+$/, '');
  const body = { model, prompt, opts };
  if (typeof maxPrice === 'number' && maxPrice > 0) body.max_price_rub = maxPrice;
  const r = await jsonRequest(`${base}/api/media/generate`, { method: 'POST', apiKey: cfg.apiKey, body });
  if (!r.ok) throw new Error(providerError(r.status, r.text, { opts }));
  if (!r.json?.jobId) throw new Error(`PlusVibe не вернул jobId: ${r.text.slice(0, 200)}`);
  return {
    providerJobId: r.json.jobId,
    priceRub: typeof r.json.priceRub === 'number' ? r.json.priceRub : 0,
  };
}

export async function poll(cfg, providerJobId) {
  const base = String(cfg.baseUrl || PLUSVIBE_BASE).replace(/\/+$/, '');
  const r = await jsonRequest(`${base}/api/media/jobs/${encodeURIComponent(providerJobId)}`, { apiKey: cfg.apiKey });
  if (!r.ok) return { status: 'running' };
  const d = r.json || {};
  if (d.status === 'success') return { status: 'success', urls: d.resultUrls || [], priceRub: d.priceRub };
  if (d.status === 'fail') return { status: 'fail', error: humanFailReason(d.failReason) };
  return { status: 'running' };
}

/** Скачать файл по ссылке с повторами. Возвращает Buffer. */
export async function download(url) {
  let lastError = '';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1200 * attempt));
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(180000) });
      if (!res.ok) {
        lastError = `скачивание ${res.status}`;
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length) {
        lastError = 'пустой файл';
        continue;
      }
      return buf;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`не удалось забрать результат (${lastError})`);
}
