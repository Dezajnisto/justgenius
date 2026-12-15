/**
 * IPC между главным процессом и интерфейсом.
 * Все ключи провайдеров остаются в главном процессе: наружу уходит только
 * факт «ключ задан» и результат проверки.
 */
import { app, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import * as db from './db.js';
import * as openai from './providers/openai.js';
import * as plusvibe from './providers/plusvibe.js';
import * as bratuha from './providers/bratuha.js';
import { nudge } from './jobs.js';

let filesDir = '';
let emit = () => {};
const modelCache = new Map(); // providerId -> {ts, models}
const MEM = 10 * 60 * 1000;

function cachedModels(providerId) {
  const hit = modelCache.get(providerId);
  if (hit && Date.now() - hit.ts < MEM) return hit.models;
  return null;
}

async function loadChatModels(providerId, force = false) {
  if (!force) {
    const hit = cachedModels(providerId);
    if (hit) return hit;
  }
  const cfg = db.providerConfig(providerId);
  if (!cfg.apiKey) throw new Error('ключ не задан');
  let models = [];
  if (cfg.kind === 'plusvibe') models = await plusvibe.chatModels(cfg);
  else if (cfg.kind === 'bratuha') models = await bratuha.chatModels(cfg);
  else if (cfg.kind === 'openai') {
    if (!cfg.baseUrl) throw new Error('не указан base URL');
    models = await openai.listModels(cfg);
  } else throw new Error('провайдер не поддерживает чат');
  modelCache.set(providerId, { ts: Date.now(), models });
  return models;
}

// ------------------------------------------------------------------ catalog

let catalogCache = null; // {ts, simplified, raw}
let toolsCache = null; // {ts, tools}

async function getPlusvibeCatalog(force = false) {
  if (!force && catalogCache && Date.now() - catalogCache.ts < 30 * 60 * 1000) return catalogCache.simplified;
  const cfg = db.providerConfig('plusvibe');
  const raw = await plusvibe.fetchCatalog(cfg.baseUrl || plusvibe.PLUSVIBE_BASE);
  const simplified = plusvibe.simplifyCatalog(raw);
  catalogCache = { ts: Date.now(), simplified, raw };
  return simplified;
}

async function getBratuhaTools(force = false) {
  if (!force && toolsCache && Date.now() - toolsCache.ts < 60 * 60 * 1000) return toolsCache.tools;
  const cfg = db.providerConfig('bratuha');
  if (!cfg.apiKey) throw new Error('Ключ Bratuha не задан - откройте Настройки');
  const raw = await bratuha.listTools(cfg);
  const tools = bratuha.simplifyTools(raw);
  toolsCache = { ts: Date.now(), tools };
  return tools;
}

const schemaCache = new Map();

export function registerIpc({ dir, emit: emitFn }) {
  filesDir = dir;
  emit = emitFn || (() => {});

  ipcMain.handle('app:info', () => ({ version: app.getVersion(), dataDir: app.getPath('userData') }));

  // -------------------------------------------------------------- providers
  ipcMain.handle('providers:list', () => db.listProviders());

  ipcMain.handle('providers:save', (_e, id, patch) => {
    const saved = db.saveProvider(id, patch || {});
    modelCache.delete(id);
    return saved;
  });

  ipcMain.handle('providers:test', async (_e, id) => {
    try {
      const cfg = db.providerConfig(id);
      if (!cfg.apiKey) return { ok: false, message: 'Ключ не задан' };
      if (cfg.kind === 'plusvibe') {
        const base = String(cfg.baseUrl || plusvibe.PLUSVIBE_BASE).replace(/\/+$/, '');
        const res = await fetch(`${base}/v1/model-capabilities`, {
          headers: { Authorization: `Bearer ${cfg.apiKey}` },
          signal: AbortSignal.timeout(20000),
        });
        if (res.status === 401 || res.status === 403) return { ok: false, message: 'Ключ не принят (401). Проверьте ключ.' };
        if (!res.ok) return { ok: false, message: `Провайдер ответил ${res.status}` };
        const cat = await getPlusvibeCatalog(true).catch(() => null);
        return { ok: true, message: `Ключ работает${cat ? `. Моделей в каталоге: ${cat.length}` : ''}` };
      }
      if (cfg.kind === 'bratuha') {
        const b = await bratuha.balance(cfg);
        return { ok: true, message: `Ключ работает. Баланс: ${b.balance} ${b.currency}`, meta: { balance: b.balance } };
      }
      if (cfg.kind === 'openai') {
        if (!cfg.baseUrl) return { ok: false, message: 'Укажите base URL' };
        const models = await openai.listModels(cfg);
        modelCache.set(id, { ts: Date.now(), models });
        return { ok: true, message: `Ключ работает. Моделей: ${models.length}` };
      }
      return { ok: false, message: 'Неизвестный тип провайдера' };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  });

  // ---------------------------------------------------------------- catalogs
  ipcMain.handle('catalog:plusvibe', async (_e, force = false) => {
    return { models: await getPlusvibeCatalog(Boolean(force)) };
  });

  ipcMain.handle('bratuha:tools', async (_e, force = false) => {
    return { tools: await getBratuhaTools(Boolean(force)) };
  });

  ipcMain.handle('bratuha:schema', async (_e, slug, force = false) => {
    if (!force && schemaCache.has(slug)) return schemaCache.get(slug);
    const cfg = db.providerConfig('bratuha');
    if (!cfg.apiKey) throw new Error('Ключ Bratuha не задан - откройте Настройки');
    const schema = await bratuha.getSchema(cfg, slug);
    schemaCache.set(slug, schema);
    return schema;
  });

  // -------------------------------------------------------------------- chat
  ipcMain.handle('chat:providers', async (_e, force = false) => {
    const list = db.listProviders();
    const out = [];
    for (const p of list) {
      if (p.kind !== 'openai' && p.kind !== 'bratuha' && p.kind !== 'plusvibe') continue;
      const entry = { id: p.id, label: p.label, kind: p.kind, hasKey: p.hasKey, models: [], error: '' };
      try {
        if (p.hasKey) entry.models = await loadChatModels(p.id, Boolean(force));
      } catch (e) {
        entry.error = e instanceof Error ? e.message : String(e);
      }
      out.push(entry);
    }
    return out;
  });

  ipcMain.handle('chat:list', () => db.listChats());
  ipcMain.handle('chat:create', () => db.createChat());
  ipcMain.handle('chat:get', (_e, id) => ({ chat: db.getChat(id), messages: db.listMessages(id) }));
  ipcMain.handle('chat:delete', (_e, id) => {
    db.deleteChat(id);
    return true;
  });
  ipcMain.handle('chat:rename', (_e, id, title) => db.updateChat(id, { title }));

  const controllers = new Map();

  ipcMain.handle('chat:send', async (_e, payload) => {
    const { chatId, providerId, model, content } = payload || {};
    const text = String(content || '').trim();
    if (!text) throw new Error('Пустое сообщение');
    if (!providerId || !model) throw new Error('Не выбрана модель');

    let chat = chatId ? db.getChat(chatId) : null;
    if (!chat) {
      chat = db.createChat({ title: text.slice(0, 60), provider: providerId, model });
    } else {
      const patch = { provider: providerId, model };
      if (!chat.title || chat.title === 'Новый чат') patch.title = text.slice(0, 60);
      chat = db.updateChat(chat.id, patch) || chat;
    }

    const userMessage = db.addMessage({ chatId: chat.id, role: 'user', content: text, provider: providerId, model });
    const history = db
      .listMessages(chat.id)
      .map((m) => ({ role: m.role, content: m.content }))
      .filter((m) => m.content);
    const assistant = db.addMessage({ chatId: chat.id, role: 'assistant', provider: providerId, model, content: '' });

    const cfg = db.providerConfig(providerId);
    const ac = new AbortController();
    controllers.set(assistant.id, ac);

    (async () => {
      let full = '';
      try {
        if (!cfg.apiKey) throw new Error(`Не задан ключ провайдера «${cfg.label}»`);
        const res = await openai.chatStream({
          baseUrl: cfg.baseUrl,
          apiKey: cfg.apiKey,
          model,
          messages: history,
          signal: ac.signal,
          onDelta: (d) => {
            full += d;
            emit('chat:delta', { chatId: chat.id, messageId: assistant.id, delta: d });
          },
          onReasoning: (d) => emit('chat:delta', { chatId: chat.id, messageId: assistant.id, reasoning: d }),
        });
        db.updateMessage(assistant.id, {
          content: res.content || full,
          meta: { reasoning: res.reasoning || '', usage: res.usage || null },
        });
        emit('chat:done', {
          chatId: chat.id,
          messageId: assistant.id,
          message: db.getMessage(assistant.id),
          chat: db.getChat(chat.id),
        });
      } catch (e) {
        const aborted = ac.signal.aborted;
        db.updateMessage(assistant.id, {
          content: full,
          error: aborted ? '' : e instanceof Error ? e.message : String(e),
        });
        emit('chat:done', {
          chatId: chat.id,
          messageId: assistant.id,
          message: db.getMessage(assistant.id),
          chat: db.getChat(chat.id),
        });
      } finally {
        controllers.delete(assistant.id);
      }
    })();

    return { chat: db.getChat(chat.id), userMessage, assistantMessage: assistant };
  });

  ipcMain.handle('chat:abort', (_e, messageId) => {
    const ac = controllers.get(messageId);
    if (ac) ac.abort();
    return true;
  });

  // -------------------------------------------------------------------- jobs
  ipcMain.handle('media:plusvibe', async (_e, payload) => {
    const { kind, model, prompt, opts, maxPrice } = payload || {};
    if (!kind || !model) throw new Error('Не выбрана модель');
    if (!String(prompt || '').trim() && !Object.keys(opts || {}).length) throw new Error('Пустой запрос');
    const job = db.createJob({
      kind,
      provider: 'plusvibe',
      model,
      title: String(prompt || model).slice(0, 80),
      prompt: String(prompt || ''),
      params: { opts: opts || {}, maxPrice: maxPrice ?? null },
    });
    nudge();
    emit('job:update', job);
    return job;
  });

  ipcMain.handle('media:bratuha', async (_e, payload) => {
    const { kind, tool, input, maxPrice, toolName } = payload || {};
    if (!kind || !tool) throw new Error('Не выбран инструмент');
    const prompt = typeof input?.prompt === 'string' ? input.prompt : typeof input?.prompt_simple === 'string' ? input.prompt_simple : '';
    const job = db.createJob({
      kind,
      provider: 'bratuha',
      model: tool,
      title: prompt ? String(prompt).slice(0, 80) : String(toolName || tool),
      prompt,
      params: { input: input || {}, maxPrice: maxPrice ?? null },
    });
    nudge();
    emit('job:update', job);
    return job;
  });

  ipcMain.handle('jobs:list', (_e, opts = {}) => db.listJobs({ kind: opts?.kind || null }));
  ipcMain.handle('jobs:get', (_e, id) => db.getJob(id));
  ipcMain.handle('jobs:delete', (_e, id) => {
    db.deleteJob(id);
    try {
      fs.rmSync(path.join(filesDir, id), { recursive: true, force: true });
    } catch {
      // папки может не быть
    }
    return true;
  });
  ipcMain.handle('jobs:retry', (_e, id) => {
    const job = db.getJob(id);
    if (!job) throw new Error('Задача не найдена');
    const fresh = db.createJob({
      kind: job.kind,
      provider: job.provider,
      model: job.model,
      title: job.title,
      prompt: job.prompt,
      params: { opts: job.params?.opts || {}, input: job.params?.input || {}, maxPrice: job.params?.maxPrice ?? null },
    });
    nudge();
    emit('job:update', fresh);
    return fresh;
  });

  // ------------------------------------------------------------------ assets
  ipcMain.handle('assets:reveal', (_e, assetId) => {
    const a = db.getAsset(assetId);
    if (!a) throw new Error('Файл не найден');
    const full = path.join(filesDir, a.file);
    shell.showItemInFolder(full);
    return true;
  });

  ipcMain.handle('assets:save', async (_e, assetId) => {
    const a = db.getAsset(assetId);
    if (!a) throw new Error('Файл не найден');
    const src = path.join(filesDir, a.file);
    const { canceled, filePath } = await dialog.showSaveDialog({
      defaultPath: path.join(app.getPath('downloads'), a.name || path.basename(a.file)),
    });
    if (canceled || !filePath) return { saved: false };
    fs.copyFileSync(src, filePath);
    return { saved: true, filePath };
  });
}
