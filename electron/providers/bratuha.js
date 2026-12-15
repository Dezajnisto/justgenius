/**
 * Bratuha.ru API (bratuha.ru/api/v1): 370+ инструментов и чат-модели.
 *
 * Всё асинхронное: POST /operations {tool, input, max_price} -> {id, status, cost},
 * затем GET /operations/{id} -> status: queued|processing|completed|failed.
 * Опции инструмента кладутся плоско в input, их схема - GET /tools/{slug}/schema.
 * Опрос - не чаще 1 раза в секунду.
 */
export const BRATUHA_BASE = 'https://bratuha.ru/api/v1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const HINTS = {
  unauthorized: 'ключ не передан',
  invalid_api_key: 'ключ не распознан или выключен',
  tool_not_found: 'такого инструмента нет или у него выключен публичный API',
  operation_not_found: 'операция не найдена или принадлежит другому ключу',
  insufficient_funds: 'не хватает баланса в Bratuha',
  key_spend_limit_exceeded: 'исчерпан лимит ключа в кабинете Bratuha',
  validation_error: 'некорректные параметры - проверьте поля формы',
  rate_limit_exceeded: 'слишком частые запросы, подождите пару секунд',
};

export class BratuhaError extends Error {
  constructor(message, { status, code, requestId } = {}) {
    super(message);
    this.name = 'BratuhaError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

async function api(cfg, path, { method = 'GET', body, headers = {}, retry = true } = {}) {
  const base = String(cfg.baseUrl || BRATUHA_BASE).replace(/\/+$/, '');
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }

  if ((res.status === 429 || res.status === 503) && retry) {
    const wait = Math.min(Number(res.headers.get('retry-after') || 3), 15);
    await sleep(wait * 1000);
    return api(cfg, path, { method, body, headers, retry: false });
  }
  if (res.ok) return json;

  const code = json?.error?.code || '';
  const msg = json?.error?.message || text.slice(0, 300) || res.statusText;
  const rid = json?.error?.request_id || res.headers.get('x-request-id') || '';
  const hint = HINTS[code];
  throw new BratuhaError(`${res.status}${code ? ' ' + code : ''}: ${msg}${hint ? ` (${hint})` : ''}${rid ? ` [${rid}]` : ''}`, {
    status: res.status,
    code,
    requestId: rid,
  });
}

export async function balance(cfg) {
  const d = await api(cfg, '/balance');
  return { balance: d.balance, currency: d.currency || 'RUB', limits: d.limits || {} };
}

export async function chatModels(cfg) {
  const d = await api(cfg, '/models');
  return (d?.data || []).map((m) => m.id).filter(Boolean);
}

/** Все инструменты (без ключа не отдаются). Возвращаем как есть - упрощение в simplifyTools. */
export async function listTools(cfg) {
  const d = await api(cfg, '/tools');
  return d?.data || [];
}

/** Тип медиа, которую делает инструмент: image | video | music | audio. */
export function toolKind(tool) {
  const out = Array.isArray(tool.output_types) ? tool.output_types[0] : '';
  const cats = Array.isArray(tool.categories) ? tool.categories : [];
  if (out === 'image') return 'image';
  if (out === 'video') return 'video';
  if (out === 'audio') {
    const isMusic = cats.some((c) => /music|suno|ace-studio|treblo/i.test(c));
    return isMusic ? 'music' : 'audio';
  }
  return '';
}

export function simplifyTools(tools) {
  const out = [];
  for (const t of tools) {
    const kind = toolKind(t);
    if (!kind) continue;
    const p = t.pricing || {};
    out.push({
      slug: t.slug,
      name: t.name || t.slug,
      description: t.description || '',
      kind,
      provider: t.provider || '',
      priceType: p.type || '',
      fromRub: typeof p.from === 'number' ? p.from : null,
      currency: p.currency || 'RUB',
    });
  }
  out.sort((a, b) => (a.fromRub ?? 1e9) - (b.fromRub ?? 1e9) || a.name.localeCompare(b.name));
  return out;
}

export async function getSchema(cfg, slug) {
  const d = await api(cfg, `/tools/${encodeURIComponent(slug)}/schema`);
  return {
    slug: d.slug,
    name: d.name,
    schema: d.input_schema || { type: 'object', properties: {} },
    example: d.example_input || null,
    pricing: d.pricing || null,
  };
}

export async function estimate(cfg, { tool, input }) {
  const d = await api(cfg, '/operations/estimate', { method: 'POST', body: { tool, input } });
  return { cost: d.cost, currency: d.currency || 'RUB', effectiveTool: d.effective_tool || tool };
}

export async function submit(cfg, { tool, input, maxPrice, idempotencyKey }) {
  const body = { tool, input };
  if (typeof maxPrice === 'number' && maxPrice > 0) body.max_price = maxPrice;
  const headers = idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {};
  const d = await api(cfg, '/operations', { method: 'POST', body, headers });
  if (!d?.id) throw new Error('Bratuha не вернула id операции');
  return { providerJobId: d.id, priceRub: typeof d.cost === 'number' ? d.cost : 0 };
}

/** Достаём все http(s)-ссылки из result любой формы. */
export function collectUrls(result) {
  const out = [];
  const walk = (v) => {
    if (typeof v === 'string') {
      if (/^https?:\/\//.test(v)) out.push(v);
    } else if (Array.isArray(v)) {
      v.forEach(walk);
    } else if (v && typeof v === 'object') {
      Object.values(v).forEach(walk);
    }
  };
  walk(result);
  return [...new Set(out)];
}

export async function poll(cfg, opId) {
  const d = await api(cfg, `/operations/${encodeURIComponent(opId)}`);
  if (d.status === 'completed') return { status: 'success', urls: collectUrls(d.result), priceRub: d.cost };
  if (d.status === 'failed') return { status: 'fail', error: d.error_message || 'операция завершилась ошибкой' };
  return { status: 'running' };
}
