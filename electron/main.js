/**
 * JustGenius - локальный ИИ-хаб. Главный процесс Electron.
 */
import { app, BrowserWindow, protocol, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { initDb } from './db.js';
import { initJobs } from './jobs.js';
import { registerIpc } from './ipc.js';

app.setName('JustGenius');
app.setAppUserModelId('ru.justgenius.app');

const dataDir = process.env.JG_USER_DATA || app.getPath('userData');
// Изолированный профиль для тестов/отладки: свой userData значит и свой
// single-instance lock (иначе второй экземпляр молча выходит, пока открыт app).
if (process.env.JG_USER_DATA) app.setPath('userData', process.env.JG_USER_DATA);
const filesDir = path.join(dataDir, 'files');
const APP_ROOT = path.join(import.meta.dirname, '..');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'jg',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true },
  },
]);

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

function emit(channel, payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: '#111318',
    autoHideMenuBar: true,
    show: false,
    title: 'JustGenius',
    icon: path.join(APP_ROOT, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.once('ready-to-show', () => win.show());

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.JG_DEV_URL || '';
    if (devUrl && url.startsWith(devUrl)) return;
    if (url.startsWith('file://')) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  const devUrl = process.env.JG_DEV_URL;
  if (devUrl) {
    win.loadURL(devUrl);
  } else {
    win.loadFile(path.join(APP_ROOT, 'dist', 'renderer', 'index.html'));
  }
  return win;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    initDb(dataDir);
    registerIpc({ dir: filesDir, emit });
    initJobs({ filesDir, emit });

    protocol.handle('jg', async (request) => {
      try {
        const url = new URL(request.url);
        const rel = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
        const full = path.resolve(filesDir, rel);
        if (!full.startsWith(path.resolve(filesDir) + path.sep)) return new Response('forbidden', { status: 403 });
        if (!fs.existsSync(full)) return new Response('not found', { status: 404 });
        const ext = path.extname(full).toLowerCase();
        const buf = fs.readFileSync(full);
        return new Response(buf, {
          status: 200,
          headers: {
            'Content-Type': MIME[ext] || 'application/octet-stream',
            'Cache-Control': 'no-cache',
          },
        });
      } catch {
        return new Response('bad request', { status: 400 });
      }
    });

    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
