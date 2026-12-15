/**
 * Локальное хранилище ИИ-хаба: SQLite в профиле приложения.
 *
 * Здесь только данные и ничего больше: провайдеры, чаты, задачи генерации и
 * файлы результатов. Ключи провайдеров лежат зашифрованными (`key_enc`) и
 * расшифровываются лишь в главном процессе на время запроса.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { encryptSecret, decryptSecret } from './crypto.js';

let db = null;

const SCHEMA = `
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  kind TEXT NOT NULL,           -- plusvibe | bratuha | openai
  base_url TEXT DEFAULT '',
  key_enc TEXT DEFAULT '',
  enabled INTEGER DEFAULT 1,
  meta TEXT DEFAULT '{}',
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  provider TEXT DEFAULT '',
  model TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  role TEXT NOT NULL,           -- user | assistant
  content TEXT NOT NULL DEFAULT '',
  provider TEXT DEFAULT '',
  model TEXT DEFAULT '',
  error TEXT DEFAULT '',
  meta TEXT DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,           -- image | video | music | audio
  provider TEXT NOT NULL,       -- plusvibe | bratuha
  model TEXT NOT NULL,          -- адрес модели или slug инструмента
  title TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL DEFAULT '',
  params TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued', -- queued | running | success | fail
  error TEXT NOT NULL DEFAULT '',
  price_rub REAL NOT NULL DEFAULT 0,
  provider_job_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  started_at TEXT DEFAULT '',
  finished_at TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at DESC);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  file TEXT NOT NULL,           -- путь относительно папки files
  mime TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_job ON assets(job_id);
`;

const SEED_PROVIDERS = [
  {
    id: 'plusvibe',
    label: 'PlusVibe',
    kind: 'plusvibe',
    base_url: 'https://plusvibeapi.ru',
  },
  {
    id: 'bratuha',
    label: 'Bratuha',
    kind: 'bratuha',
    base_url: 'https://bratuha.ru/api/v1',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    kind: 'openai',
    base_url: 'https://api.deepseek.com/v1',
  },
  {
    id: 'openai',
    label: 'OpenAI-совместимый',
    kind: 'openai',
    base_url: '',
  },
];

export function initDb(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(path.join(dataDir, 'files'), { recursive: true });
  db = new DatabaseSync(path.join(dataDir, 'justgenius.db'));
  db.exec(SCHEMA);
  const now = new Date().toISOString();
  for (const p of SEED_PROVIDERS) {
    db.prepare(
      'INSERT OR IGNORE INTO providers (id, label, kind, base_url, key_enc, enabled, meta, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
    ).run(p.id, p.label, p.kind, p.base_url, '', '{}', now);
  }
  return db;
}

export function getDb() {
  if (!db) throw new Error('База ещё не открыта');
  return db;
}

const now = () => new Date().toISOString();

// ---------------------------------------------------------------- settings

export function getSetting(key, fallback = null) {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

export function setSetting(key, value) {
  getDb()
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, typeof value === 'string' ? value : JSON.stringify(value));
}

// --------------------------------------------------------------- providers

function publicProvider(row) {
  let meta = {};
  try {
    meta = JSON.parse(row.meta || '{}');
  } catch {
    meta = {};
  }
  return {
    id: row.id,
    label: row.label,
    kind: row.kind,
    baseUrl: row.base_url || '',
    hasKey: Boolean(row.key_enc),
    enabled: Boolean(row.enabled),
    meta,
    updatedAt: row.updated_at,
  };
}

export function listProviders() {
  const rows = getDb().prepare('SELECT * FROM providers ORDER BY rowid').all();
  return rows.map(publicProvider);
}

export function getProvider(id) {
  const row = getDb().prepare('SELECT * FROM providers WHERE id = ?').get(id);
  return row ? publicProvider(row) : null;
}

/** Конфигурация провайдера с расшифрованным ключом. Только для главного процесса. */
export function providerConfig(id) {
  const row = getDb().prepare('SELECT * FROM providers WHERE id = ?').get(id);
  if (!row) throw new Error(`Провайдер ${id} не найден`);
  let meta = {};
  try {
    meta = JSON.parse(row.meta || '{}');
  } catch {
    meta = {};
  }
  return {
    id: row.id,
    label: row.label,
    kind: row.kind,
    baseUrl: row.base_url || '',
    apiKey: decryptSecret(row.key_enc),
    meta,
  };
}

export function saveProvider(id, patch = {}) {
  const row = getDb().prepare('SELECT * FROM providers WHERE id = ?').get(id);
  if (!row) throw new Error(`Провайдер ${id} не найден`);
  const label = patch.label !== undefined ? String(patch.label).trim() || row.label : row.label;
  const baseUrl = patch.baseUrl !== undefined ? String(patch.baseUrl).trim() : row.base_url;
  let keyEnc = row.key_enc;
  if (patch.apiKey !== undefined && patch.apiKey !== null && patch.apiKey !== '') {
    keyEnc = encryptSecret(String(patch.apiKey).trim());
  }
  if (patch.removeKey) keyEnc = '';
  const meta = patch.meta !== undefined ? JSON.stringify(patch.meta) : row.meta;
  getDb()
    .prepare('UPDATE providers SET label = ?, base_url = ?, key_enc = ?, meta = ?, updated_at = ? WHERE id = ?')
    .run(label, baseUrl, keyEnc, meta, now(), id);
  return getProvider(id);
}

// ------------------------------------------------------------------- chats

export function createChat({ title = 'Новый чат', provider = '', model = '' } = {}) {
  const id = randomUUID();
  const ts = now();
  getDb()
    .prepare('INSERT INTO chats (id, title, provider, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, title, provider, model, ts, ts);
  return getChat(id);
}

export function getChat(id) {
  return getDb().prepare('SELECT * FROM chats WHERE id = ?').get(id) || null;
}

export function listChats() {
  return getDb()
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS message_count
       FROM chats c ORDER BY c.updated_at DESC`,
    )
    .all();
}

export function updateChat(id, patch = {}) {
  const row = getChat(id);
  if (!row) return null;
  const title = patch.title !== undefined ? String(patch.title) : row.title;
  const provider = patch.provider !== undefined ? String(patch.provider) : row.provider;
  const model = patch.model !== undefined ? String(patch.model) : row.model;
  getDb()
    .prepare('UPDATE chats SET title = ?, provider = ?, model = ?, updated_at = ? WHERE id = ?')
    .run(title, provider, model, now(), id);
  return getChat(id);
}

export function deleteChat(id) {
  getDb().prepare('DELETE FROM messages WHERE chat_id = ?').run(id);
  getDb().prepare('DELETE FROM chats WHERE id = ?').run(id);
}

export function addMessage({ chatId, role, content = '', provider = '', model = '', error = '', meta = {} }) {
  const id = randomUUID();
  getDb()
    .prepare(
      'INSERT INTO messages (id, chat_id, role, content, provider, model, error, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(id, chatId, role, content, provider, model, error, JSON.stringify(meta), now());
  getDb().prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(now(), chatId);
  return getMessage(id);
}

export function getMessage(id) {
  const row = getDb().prepare('SELECT * FROM messages WHERE id = ?').get(id);
  return row ? hydrateMessage(row) : null;
}

export function listMessages(chatId) {
  return getDb()
    .prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at ASC, rowid ASC')
    .all(chatId)
    .map(hydrateMessage);
}

function hydrateMessage(row) {
  let meta = {};
  try {
    meta = JSON.parse(row.meta || '{}');
  } catch {
    meta = {};
  }
  return {
    id: row.id,
    chatId: row.chat_id,
    role: row.role,
    content: row.content,
    provider: row.provider,
    model: row.model,
    error: row.error,
    meta,
    createdAt: row.created_at,
  };
}

export function updateMessage(id, patch = {}) {
  const row = getDb().prepare('SELECT * FROM messages WHERE id = ?').get(id);
  if (!row) return null;
  const content = patch.content !== undefined ? String(patch.content) : row.content;
  const error = patch.error !== undefined ? String(patch.error) : row.error;
  const meta = patch.meta !== undefined ? JSON.stringify(patch.meta) : row.meta;
  getDb().prepare('UPDATE messages SET content = ?, error = ?, meta = ? WHERE id = ?').run(content, error, meta, id);
  return getMessage(id);
}

// -------------------------------------------------------------------- jobs

export function createJob({ kind, provider, model, title = '', prompt = '', params = {} }) {
  const id = randomUUID();
  getDb()
    .prepare(
      `INSERT INTO jobs (id, kind, provider, model, title, prompt, params, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?)`,
    )
    .run(id, kind, provider, model, title, prompt, JSON.stringify(params), now());
  return getJob(id);
}

function hydrateJob(row) {
  if (!row) return null;
  let params = {};
  try {
    params = JSON.parse(row.params || '{}');
  } catch {
    params = {};
  }
  const assets = getDb()
    .prepare('SELECT id, file, mime, name FROM assets WHERE job_id = ? ORDER BY created_at ASC, rowid ASC')
    .all(row.id);
  return {
    id: row.id,
    kind: row.kind,
    provider: row.provider,
    model: row.model,
    title: row.title,
    prompt: row.prompt,
    params,
    status: row.status,
    error: row.error,
    priceRub: row.price_rub,
    providerJobId: row.provider_job_id,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    assets,
  };
}

export function getJob(id) {
  return hydrateJob(getDb().prepare('SELECT * FROM jobs WHERE id = ?').get(id));
}

export function listJobs({ kind = null, limit = 200 } = {}) {
  const rows = kind
    ? getDb().prepare('SELECT * FROM jobs WHERE kind = ? ORDER BY created_at DESC LIMIT ?').all(kind, limit)
    : getDb().prepare('SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?').all(limit);
  return rows.map(hydrateJob);
}

export function updateJob(id, patch = {}) {
  const row = getDb().prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!row) return null;
  const fields = {
    status: patch.status !== undefined ? patch.status : row.status,
    error: patch.error !== undefined ? patch.error : row.error,
    price_rub: patch.priceRub !== undefined ? patch.priceRub : row.price_rub,
    provider_job_id: patch.providerJobId !== undefined ? patch.providerJobId : row.provider_job_id,
    started_at: patch.startedAt !== undefined ? patch.startedAt : row.started_at,
    finished_at: patch.finishedAt !== undefined ? patch.finishedAt : row.finished_at,
  };
  getDb()
    .prepare(
      'UPDATE jobs SET status = ?, error = ?, price_rub = ?, provider_job_id = ?, started_at = ?, finished_at = ? WHERE id = ?',
    )
    .run(fields.status, fields.error, fields.price_rub, fields.provider_job_id, fields.started_at, fields.finished_at, id);
  return getJob(id);
}

export function deleteJob(id) {
  getDb().prepare('DELETE FROM assets WHERE job_id = ?').run(id);
  getDb().prepare('DELETE FROM jobs WHERE id = ?').run(id);
}

export function addAsset({ jobId, file, mime = '', name = '' }) {
  const id = randomUUID();
  getDb()
    .prepare('INSERT INTO assets (id, job_id, file, mime, name, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, jobId, file, mime, name, now());
  return { id, file, mime, name };
}

export function getAsset(id) {
  return getDb().prepare('SELECT id, job_id AS jobId, file, mime, name FROM assets WHERE id = ?').get(id) || null;
}
