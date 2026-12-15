/**
 * OpenAI-совместимый провайдер: чат со стримом и список моделей.
 *
 * Подходит для DeepSeek, чата Bratuha, OpenAI, OpenRouter, локальных
 * серверов (Ollama, LM Studio) и любого другого совместимого API - нужно
 * только указать base URL и ключ.
 */

/** Приводим base URL к виду с /v1 на конце. */
export function apiBase(baseUrl) {
  const b = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!b) return '';
  if (/\/v\d+$/i.test(b)) return b;
  return b + '/v1';
}

function errorText(status, text) {
  const raw = String(text || '');
  try {
    const j = JSON.parse(raw);
    const msg = j?.error?.message || j?.message || j?.error;
    if (msg) return `${status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`;
  } catch {
    // не JSON
  }
  return `${status}: ${raw.slice(0, 300)}`;
}

export async function listModels({ baseUrl, apiKey }) {
  const base = apiBase(baseUrl);
  if (!base) throw new Error('Не указан base URL провайдера');
  const res = await fetch(`${base}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(errorText(res.status, await res.text()));
  const data = await res.json();
  const list = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  return list.map((m) => (typeof m === 'string' ? m : m.id)).filter(Boolean);
}

/**
 * Чат со стримом. Возвращает полный текст и usage.
 * onDelta(text) / onReasoning(text) зовутся по мере прихода кусков.
 */
export async function chatStream({ baseUrl, apiKey, model, messages, onDelta, onReasoning, signal }) {
  const base = apiBase(baseUrl);
  if (!base) throw new Error('Не указан base URL провайдера');
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, messages, stream: true }),
    signal,
  });
  if (!res.ok) throw new Error(errorText(res.status, await res.text()));

  const ctype = res.headers.get('content-type') || '';
  let content = '';
  let reasoning = '';
  let usage = null;

  if (!ctype.includes('event-stream')) {
    // Некоторые совместимые API игнорируют stream и отвечают JSON целиком.
    const json = await res.json();
    const msg = json?.choices?.[0]?.message ?? {};
    content = String(msg.content ?? '');
    reasoning = String(msg.reasoning_content ?? msg.reasoning ?? '');
    if (content) onDelta?.(content);
    return { content, reasoning, usage: json?.usage ?? null };
  }

  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      let j;
      try {
        j = JSON.parse(payload);
      } catch {
        continue;
      }
      const delta = j?.choices?.[0]?.delta ?? j?.choices?.[0]?.message ?? {};
      const part = delta.content;
      if (typeof part === 'string' && part) {
        content += part;
        onDelta?.(part);
      }
      const rpart = delta.reasoning_content ?? delta.reasoning;
      if (typeof rpart === 'string' && rpart) {
        reasoning += rpart;
        onReasoning?.(rpart);
      }
      if (j?.usage) usage = j.usage;
    }
  }
  return { content, reasoning, usage };
}
