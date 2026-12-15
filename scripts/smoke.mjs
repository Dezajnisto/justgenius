/**
 * Дымовой прогон приложения: запускает Electron со встроенным рендером,
 * подключается по CDP, проверяет интерфейс и (по флагу) провайдеров.
 *
 *   node scripts/smoke.mjs            # интерфейс + скриншот
 *   PLUSVIBE_API_KEY=... BRATUHA_API_KEY=... DEEPSEEK_API_KEY=... \
 *     node scripts/smoke.mjs --live       # ещё и ключи/каталоги/тест провайдеров
 *     node scripts/smoke.mjs --live --gen # плюс генерации (~0.6 ₽)
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import electron from 'electron';

const LIVE = process.argv.includes('--live');
const GEN = process.argv.includes('--gen');
const PORT = 9333;
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'jg-smoke-'));
const shotPath = process.env.JG_SHOT || path.join(os.tmpdir(), 'jg-smoke.png');

const env = { ...process.env, JG_USER_DATA: userData };
delete env.JG_DEV_URL;

const child = spawn(electron, ['.', `--remote-debugging-port=${PORT}`], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = '';
child.stdout.on('data', (d) => (logs += d.toString()));
child.stderr.on('data', (d) => (logs += d.toString()));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function targets() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return res.json();
}

async function waitForTarget() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const list = await targets();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {
      // ещё не поднялся
    }
    await sleep(500);
  }
  throw new Error('CDP target не появился. Логи:\n' + logs.slice(-1000));
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', (e) => reject(new Error('ws error: ' + (e.message || 'unknown'))));
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    const p = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.ws.send(JSON.stringify({ id, method, params }));
    return p;
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error('JS: ' + JSON.stringify(res.exceptionDetails.exception?.description || res.exceptionDetails.text));
    return res.result?.value;
  }
  close() {
    this.ws.close();
  }
}

const readKey = (name) => process.env[name] || '';

let failed = 0;
function check(name, ok, extra = '') {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
  if (!ok) failed += 1;
}

try {
  const target = await waitForTarget();
  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await sleep(1200);

  const title = await cdp.eval('document.querySelector(".brand-name")?.textContent');
  check('бренд в сайдбаре', title === 'JustGenius', String(title));

  const nav = await cdp.eval('Array.from(document.querySelectorAll(".nav-item")).map(b => b.textContent.trim())');
  check('разделы навигации', JSON.stringify(nav) === JSON.stringify(['Чат', 'Картинка', 'Видео', 'Музыка', 'Речь', 'Полка', 'Настройки']), JSON.stringify(nav));

  // Каталог PlusVibe через IPC
  const catalog = await cdp.eval('window.jg.plusvibeCatalog().then(r => ({n: r.models.length, image: r.models.filter(m=>m.kind==="image").length}))');
  check('каталог PlusVibe грузится', catalog && catalog.n > 50, JSON.stringify(catalog));

  // Переход на «Картинка»: форма с моделями
  await cdp.eval('Array.from(document.querySelectorAll(".nav-item")).find(b => b.textContent.includes("Картинка")).click()');
  await sleep(1500);
  const genState = await cdp.eval(`(() => {
    const opts = Array.from(document.querySelectorAll('#pv-model option')).map(o => o.textContent);
    return { options: opts.length, first: opts[0] || '', price: document.querySelector('.price-hint')?.textContent || '', prompt: !!document.querySelector('#pv-prompt') };
  })()`);
  check('страница «Картинка»: есть модели и поле промта', genState.options > 10 && genState.prompt, JSON.stringify(genState));

  // Скриншот
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
  console.log('Скриншот:', shotPath);

  // Настройки
  await cdp.eval('Array.from(document.querySelectorAll(".nav-item")).find(b => b.textContent.includes("Настройки")).click()');
  await sleep(600);
  const providerCards = await cdp.eval('Array.from(document.querySelectorAll(".provider-name")).map(e => e.textContent)');
  check('настройки: 4 провайдера', JSON.stringify(providerCards) === JSON.stringify(['PlusVibe', 'Bratuha', 'DeepSeek', 'OpenAI-совместимый']), JSON.stringify(providerCards));

  if (LIVE) {
    const pvKey = readKey('PLUSVIBE_API_KEY');
    const brKey = readKey('BRATUHA_API_KEY');
    const dsKey = readKey('DEEPSEEK_API_KEY');

    if (pvKey) {
      const r = await cdp.eval(`window.jg.saveProvider('plusvibe', {apiKey: ${JSON.stringify(pvKey)}}).then(() => window.jg.testProvider('plusvibe'))`);
      check('PlusVibe: ключ сохранён и проверен', r.ok, r.message);
      const pvChat = await cdp.eval('window.jg.chatProviders().then(list => { const p = list.find(x => x.id === "plusvibe"); return { models: p ? p.models.length : 0, error: p ? p.error : "нет в списке" }; })');
      check('PlusVibe: чат-модели в списке', pvChat.models > 50, JSON.stringify(pvChat));
    } else console.log('SKIP PlusVibe: ключ не найден в окружении');

    if (brKey) {
      const r = await cdp.eval(`window.jg.saveProvider('bratuha', {apiKey: ${JSON.stringify(brKey)}}).then(() => window.jg.testProvider('bratuha'))`);
      check('Bratuha: ключ сохранён и проверен', r.ok, r.message);
      const tools = await cdp.eval('window.jg.bratuhaTools().then(r => ({n: r.tools.length, first: r.tools[0]?.slug}))');
      check('Bratuha: список инструментов', tools.n > 100, JSON.stringify(tools));
      const schema = await cdp.eval(`window.jg.bratuhaSchema(${JSON.stringify(tools.first)}).then(s => Object.keys(s.schema.properties || {}).length)`);
      check('Bratuha: схема инструмента', schema > 0, String(schema));
    } else console.log('SKIP Bratuha: ключ не найден');

    if (dsKey) {
      const r = await cdp.eval(`window.jg.saveProvider('deepseek', {apiKey: ${JSON.stringify(dsKey)}}).then(() => window.jg.testProvider('deepseek'))`);
      check('DeepSeek: ключ сохранён и проверен', r.ok, r.message);
      const chat = await cdp.eval('window.jg.chatProviders().then(list => list.map(p => p.id + ":" + p.models.length))');
      check('Чат-провайдеры: модели есть', Array.isArray(chat) && chat.some((x) => /:\d+/.test(x) && !x.endsWith(':0')), JSON.stringify(chat));

      // Минимальный настоящий чат (1 запрос, короткий ответ)
      const chatRes = await cdp.eval(`(async () => {
        const providersList = await window.jg.chatProviders();
        const ds = providersList.find(p => p.id === 'deepseek');
        const model = ds.models.includes('deepseek-flash') ? 'deepseek-flash' : ds.models[0];
        const r = await window.jg.chatSend({chatId: null, providerId: 'deepseek', model, content: 'Ответь одним словом: работает'});
        await new Promise(res => {
          const off = window.jg.onChatDone(ev => { if (ev.messageId === r.assistantMessage.id) { off(); res(); } });
          setTimeout(() => { off(); res(); }, 30000);
        });
        const got = await window.jg.chatGet(r.chat.id);
        const last = got.messages[got.messages.length - 1];
        return { model, content: last.content.slice(0, 80), error: last.error };
      })()`);
      check('Чат DeepSeek: ответ получен', Boolean(chatRes.content) && !chatRes.error, JSON.stringify(chatRes));
    } else console.log('SKIP DeepSeek: ключ не найден');

    if (GEN && pvKey) {
      const gen = await cdp.eval(`(async () => {
        const cat = await window.jg.plusvibeCatalog();
        const img = cat.models.filter(m => m.kind === 'image').sort((a,b) => a.fromRub - b.fromRub)[0];
        const variant = img.variants.slice().sort((a,b) => a.priceRub - b.priceRub)[0];
        const job = await window.jg.generatePlusvibe({kind: 'image', model: variant.addressAs, prompt: 'рыжий кот в шляпе, простой рисунок', opts: {aspect_ratio: '1:1'}, maxPrice: 5});
        const done = await new Promise(res => {
          const off = window.jg.onJobUpdate(j => {
            if (j.id === job.id && (j.status === 'success' || j.status === 'fail')) { off(); res(j); }
          });
          setTimeout(() => { off(); res(null); }, 120000);
        });
        return { model: variant.addressAs, status: done?.status, error: done?.error, assets: done?.assets?.length || 0, price: done?.priceRub };
      })()`);
      check('PlusVibe: генерация картинки end-to-end', gen.status === 'success' && gen.assets > 0, JSON.stringify(gen));

      const pvChat = await cdp.eval(`(async () => {
        const job = await window.jg.chatSend({chatId: null, providerId: 'plusvibe', model: 'deepseek-v4.1-flash', content: 'Ответь одним словом: работает'});
        await new Promise(res => { const off = window.jg.onChatDone(ev => { if (ev.messageId === job.assistantMessage.id) { off(); res(); } }); setTimeout(() => { off(); res(); }, 45000); });
        const got = await window.jg.chatGet(job.chat.id);
        const last = got.messages[got.messages.length - 1];
        return { content: (last.content || '').slice(0, 80), error: last.error };
      })()`);
      check('PlusVibe: чат со стримом end-to-end', Boolean(pvChat.content) && !pvChat.error, JSON.stringify(pvChat));
    }

    if (GEN && brKey) {
      const gen = await cdp.eval(`(async () => {
        const job = await window.jg.generateBratuha({kind: 'audio', tool: 'gemini-3-8-flash-lite-tts', toolName: 'Gemini Flash Lite TTS', input: {generation_type: 'single', text: 'Привет, это тест голоса.', voice_gender: 'all', voice: 'Kore'}, maxPrice: 5});
        const done = await new Promise(res => {
          const off = window.jg.onJobUpdate(j => {
            if (j.id === job.id && (j.status === 'success' || j.status === 'fail')) { off(); res(j); }
          });
          setTimeout(() => { off(); res(null); }, 120000);
        });
        return { status: done?.status, error: done?.error, assets: done?.assets?.length || 0, price: done?.priceRub };
      })()`);
      check('Bratuha: генерация речи end-to-end', gen.status === 'success' && gen.assets > 0, JSON.stringify(gen));
    }
  }

  cdp.close();
} catch (e) {
  console.error('SMOKE ERROR:', e);
  failed += 1;
} finally {
  child.kill();
  await sleep(400);
  try {
    fs.rmSync(userData, { recursive: true, force: true });
  } catch {
    // папка может быть занята
  }
}

console.log(failed ? `ПРОВАЛ: ${failed}` : 'ВСЁ ОК');
process.exit(failed ? 1 : 0);
