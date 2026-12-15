/**
 * Очередь задач генерации.
 *
 * Задача живёт в БД (jobs), файлы результатов - в папке files/<jobId>/.
 * Здесь: отправка в провайдер (PlusVibe/Bratuha), опрос статуса, скачивание
 * результатов. После перезапуска приложения незавершённые задачи
 * продолжают опрашиваться по сохранённому provider_job_id (повторная
 * отправка не делается: у Bratuha операция не идемпотентна).
 */
import fs from 'node:fs';
import path from 'node:path';
import * as db from './db.js';
import * as plusvibe from './providers/plusvibe.js';
import * as bratuha from './providers/bratuha.js';

let filesDir = '';
let emit = () => {};
const running = new Map();
const MAX_ACTIVE = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function initJobs({ filesDir: dir, emit: emitFn }) {
  filesDir = dir;
  emit = emitFn || (() => {});
  fs.mkdirSync(filesDir, { recursive: true });
  // После рестарта: задачи, которые были в работе, возвращаем в очередь -
  // у них уже есть provider_job_id, поэтому они просто продолжают опрос.
  db.getDb().prepare("UPDATE jobs SET status = 'queued' WHERE status = 'running'").run();
  setTimeout(kick, 400);
}

function kick() {
  let list;
  try {
    list = db.getDb().prepare("SELECT id FROM jobs WHERE status IN ('queued','running') ORDER BY created_at ASC").all();
  } catch {
    return;
  }
  for (const row of list) {
    if (running.size >= MAX_ACTIVE) break;
    if (running.has(row.id)) continue;
    runJob(row.id);
  }
}

export function nudge() {
  setTimeout(kick, 30);
}

function guessExt(url, buf, kind) {
  const fromUrl = (() => {
    try {
      const m = /\.([a-z0-9]{2,5})$/i.exec(new URL(url).pathname);
      return m ? '.' + m[1].toLowerCase() : '';
    } catch {
      return '';
    }
  })();
  const known = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.webm', '.mov', '.mp3', '.wav', '.ogg', '.flac', '.m4a', '.mid', '.zip', '.glb', '.safetensors', '.bin'];
  if (known.includes(fromUrl)) return fromUrl;
  if (buf && buf.length >= 12) {
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png';
    if (buf[0] === 0xff && buf[1] === 0xd8) return '.jpg';
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return '.webp';
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') return '.wav';
    if (buf.toString('ascii', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return '.mp3';
    if (buf.toString('ascii', 4, 8) === 'ftyp') return kind === 'audio' || kind === 'music' ? '.m4a' : '.mp4';
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return '.webm';
    if (buf.toString('ascii', 0, 4) === 'OggS') return '.ogg';
    if (buf.toString('ascii', 0, 4) === 'fLaC') return '.flac';
  }
  if (kind === 'image') return '.png';
  if (kind === 'video') return '.mp4';
  if (kind === 'audio' || kind === 'music') return '.mp3';
  return '.bin';
}

const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.mid': 'audio/midi',
  '.zip': 'application/zip',
  '.glb': 'model/gltf-binary',
};

function slugify(text, max = 40) {
  const s = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return (s || 'result').slice(0, max);
}

async function saveAssets(job, urls) {
  const dir = path.join(filesDir, job.id);
  fs.mkdirSync(dir, { recursive: true });
  const baseName = slugify(job.title || job.model || job.kind, 40);
  let i = 0;
  for (const url of urls) {
    i += 1;
    const buf = await plusvibe.download(url);
    const ext = guessExt(url, buf, job.kind);
    const file = `${i}${ext}`;
    fs.writeFileSync(path.join(dir, file), buf);
    db.addAsset({
      jobId: job.id,
      file: `${job.id}/${file}`,
      mime: MIME[ext] || 'application/octet-stream',
      name: `${baseName}-${i}${ext}`,
    });
  }
  if (i === 0) throw new Error('провайдер вернул результат без файлов');
}

function errorText(e) {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.slice(0, 800);
}

async function runJob(jobId) {
  running.set(jobId, true);
  try {
    let job = db.getJob(jobId);
    if (!job) return;
    const cfg = db.providerConfig(job.provider);
    if (!cfg.apiKey) throw new Error(`Не задан ключ провайдера «${cfg.label}». Откройте Настройки.`);

    if (!job.providerJobId) {
      db.updateJob(jobId, { status: 'running', startedAt: new Date().toISOString() });
      let res;
      if (job.provider === 'plusvibe') {
        res = await plusvibe.submit(cfg, {
          model: job.model,
          prompt: job.prompt,
          opts: job.params.opts || {},
          maxPrice: job.params.maxPrice,
        });
      } else if (job.provider === 'bratuha') {
        res = await bratuha.submit(cfg, {
          tool: job.model,
          input: job.params.input || {},
          maxPrice: job.params.maxPrice,
          idempotencyKey: job.id,
        });
      } else {
        throw new Error(`Неизвестный провайдер задачи: ${job.provider}`);
      }
      db.updateJob(jobId, { providerJobId: res.providerJobId, priceRub: res.priceRub || 0 });
      emit('job:update', db.getJob(jobId));
      job = db.getJob(jobId);
    }

    let failures = 0;
    while (true) {
      await sleep(job.provider === 'bratuha' ? 2500 : 2000);
      const cur = db.getJob(jobId);
      if (!cur) return;
      if (cur.status !== 'running' && cur.status !== 'queued') return;
      let st;
      try {
        st =
          cur.provider === 'plusvibe'
            ? await plusvibe.poll(cfg, cur.providerJobId)
            : await bratuha.poll(cfg, cur.providerJobId);
        failures = 0;
      } catch (e) {
        failures += 1;
        if (failures >= 5) throw new Error(`не удалось узнать статус задачи: ${errorText(e)}`);
        continue;
      }
      if (st.status === 'success') {
        await saveAssets(cur, st.urls || []);
        db.updateJob(jobId, {
          status: 'success',
          finishedAt: new Date().toISOString(),
          priceRub: typeof st.priceRub === 'number' ? st.priceRub : cur.priceRub,
        });
        emit('job:update', db.getJob(jobId));
        return;
      }
      if (st.status === 'fail') {
        db.updateJob(jobId, { status: 'fail', error: st.error || 'провайдер вернул ошибку', finishedAt: new Date().toISOString() });
        emit('job:update', db.getJob(jobId));
        return;
      }
    }
  } catch (e) {
    const cur = db.getJob(jobId);
    if (cur) {
      db.updateJob(jobId, { status: 'fail', error: errorText(e), finishedAt: new Date().toISOString() });
      emit('job:update', db.getJob(jobId));
    }
  } finally {
    running.delete(jobId);
    nudge();
  }
}
