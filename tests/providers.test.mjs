import test from 'node:test';
import assert from 'node:assert/strict';
import * as openai from '../electron/providers/openai.js';
import * as plusvibe from '../electron/providers/plusvibe.js';
import * as bratuha from '../electron/providers/bratuha.js';

test('openai.apiBase: добавляет /v1, если его нет', () => {
  assert.equal(openai.apiBase('https://api.deepseek.com'), 'https://api.deepseek.com/v1');
  assert.equal(openai.apiBase('https://api.deepseek.com/'), 'https://api.deepseek.com/v1');
  assert.equal(openai.apiBase('https://api.deepseek.com/v1'), 'https://api.deepseek.com/v1');
  assert.equal(openai.apiBase('https://bratuha.ru/api/v1'), 'https://bratuha.ru/api/v1');
  assert.equal(openai.apiBase(''), '');
});

test('plusvibe.simplifyCatalog: убирает недоступные каналы, сортирует по цене', () => {
  const catalog = {
    models: [
      {
        model: 'expensive',
        kind: 'image',
        label: 'Expensive',
        fromRub: 10,
        variants: [{ addressAs: 'expensive', priceRub: 10, priceStatus: 'exact' }],
        params: [],
      },
      {
        model: 'dead',
        kind: 'image',
        fromRub: 1,
        variants: [{ addressAs: 'dead:x', priceRub: null, priceUnavailable: true }],
        params: [],
      },
      {
        model: 'cheap',
        kind: 'image',
        label: 'Cheap',
        fromRub: 0.45,
        variants: [
          { addressAs: 'cheap:network', label: 'Network', priceRub: 0.45, priceStatus: 'exact' },
          { addressAs: 'cheap', label: 'Pixel', priceRub: 4.07, priceStatus: 'exact' },
          { addressAs: 'cheap:nope', priceRub: null, priceUnavailable: true },
        ],
        params: [{ key: 'resolution', label: 'Разрешение', type: 'select', default: '1K', options: ['1K', '2K'] }],
      },
      { model: 'vid', kind: 'video', fromRub: 2, variants: [{ addressAs: 'vid', priceRub: 2 }], params: [] },
    ],
  };
  const out = plusvibe.simplifyCatalog(catalog);
  assert.deepEqual(
    out.map((m) => m.model),
    ['cheap', 'vid', 'expensive'],
  );
  assert.equal(out[0].variants.length, 2);
  assert.equal(out[0].fromRub, 0.45);
  assert.equal(out[0].params[0].key, 'resolution');
});

test('plusvibe.filterChatModels: только чат-модели, без эмбеддингов и реранкеров', () => {
  const ids = plusvibe.filterChatModels({
    data: [
      { id: 'deepseek-v4.1-flash', type: 'chat', endpoints: ['/v1/chat/completions'] },
      { id: 'qwen3-embedding-8b', type: 'embedding', endpoints: ['/v1/embeddings'] },
      { id: 'bge-reranker', type: 'rerank', endpoints: ['/v1/rerank'] },
      { id: 'legacy-chat', endpoints: ['/v1/chat/completions'] },
    ],
  });
  assert.deepEqual(ids, ['deepseek-v4.1-flash', 'legacy-chat']);
});

test('plusvibe.coerceOpts: enum-строка, число, bool', () => {
  const entry = {
    params: [
      { key: 'resolution', type: 'select' },
      { key: 'duration', type: 'number' },
      { key: 'instrumental', type: 'bool' },
    ],
  };
  const out = plusvibe.coerceOpts(entry, { resolution: 1, duration: '5', instrumental: true, empty: '', extra: 'x' });
  assert.deepEqual(out, { resolution: '1', duration: 5, instrumental: true, extra: 'x' });
});

test('plusvibe.humanFailReason: контент-политика переводится по-человечески', () => {
  const msg = plusvibe.humanFailReason('Запрос отклонён по правилам контента');
  assert.match(msg, /контент/i);
  assert.equal(plusvibe.humanFailReason(''), 'Провайдер не объяснил причину - попробуйте ещё раз.');
});

test('plusvibe.providerError: потолок цены объясняется с числами', () => {
  const text = JSON.stringify({ code: 'media_max_price_exceeded', priceRub: 8, message: '8 ₽ больше вашего лимита max_price_rub=5 ₽' });
  const msg = plusvibe.providerError(422, text, { opts: { resolution: '4K' } });
  assert.match(msg, /8 ₽/);
  assert.match(msg, /5 ₽/);
  assert.match(msg, /4K/);
});

test('bratuha.toolKind: распределяет инструменты по модальностям', () => {
  assert.equal(bratuha.toolKind({ output_types: ['image'], categories: ['image-generation'] }), 'image');
  assert.equal(bratuha.toolKind({ output_types: ['video'], categories: ['video'] }), 'video');
  assert.equal(bratuha.toolKind({ output_types: ['audio'], categories: ['audio-music'] }), 'music');
  assert.equal(bratuha.toolKind({ output_types: ['audio'], categories: ['ozvuchka-teksta'] }), 'audio');
  assert.equal(bratuha.toolKind({ output_types: ['text'], categories: [] }), '');
});

test('bratuha.simplifyTools: сортирует по цене, убирает не-медиа', () => {
  const tools = bratuha.simplifyTools([
    { slug: 'text-tool', name: 'T', output_types: ['text'], categories: [], pricing: { type: 'fixed', from: 1 } },
    { slug: 'b', name: 'B', output_types: ['image'], categories: [], pricing: { type: 'fixed', from: 5, currency: 'RUB' } },
    { slug: 'a', name: 'A', output_types: ['image'], categories: [], pricing: { type: 'fixed', from: 2, currency: 'RUB' } },
  ]);
  assert.deepEqual(
    tools.map((t) => t.slug),
    ['a', 'b'],
  );
});

test('bratuha.collectUrls: достаёт ссылки из результата любой формы', () => {
  const urls = bratuha.collectUrls({
    type: 'image',
    images: ['https://cdn/1.png', 'https://cdn/2.png'],
    nested: { url: 'https://cdn/3.png', size: 10 },
    text: 'не ссылка',
  });
  assert.deepEqual(urls, ['https://cdn/1.png', 'https://cdn/2.png', 'https://cdn/3.png']);
});
