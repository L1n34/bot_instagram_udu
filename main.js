'use strict';
// Repository GitHub da cui controllare se esiste una versione piu' recente.
// Formato: 'utente/nome-repository'.
const REPO_GITHUB = 'L1n34/bot_instagram_udu';
const https = require('https');
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { Bot } = require('./bot-core');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let bot = null;
let statusTimer = null;
let busy = false; // lettura lista o invio in corso

const dataDir = () => app.getPath('userData');
const settingsFile = () => path.join(dataDir(), 'settings.json');

function loadSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    return {
      fonte: s.fonte === 'dm' ? 'dm' : 'follower',
      browserPath: s.browserPath || '',
      pausa: Number(s.pausa) > 0 ? Number(s.pausa) : 25,
      scrittura: s.scrittura === 'incolla' ? 'incolla' : 'umano',
      messages: Array.isArray(s.messages) && s.messages.length ? s.messages.slice(0, 9) : [''],
      tutorialVisto: !!s.tutorialVisto,
    };
  } catch {
    return { fonte: 'follower', browserPath: '', pausa: 25, scrittura: 'umano', messages: [''], tutorialVisto: false };
  }
}
function saveSettings(s) {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function findBrowsers() {
  if (process.platform === 'darwin') {
    // Su Mac il programma vero sta dentro il pacchetto .app
    const mac = (app, bin) => `/Applications/${app}.app/Contents/MacOS/${bin}`;
    const home = process.env.HOME || '';
    const candidates = [
      ['Google Chrome', mac('Google Chrome', 'Google Chrome')],
      ['Google Chrome', home + mac('Google Chrome', 'Google Chrome')],
      ['Microsoft Edge', mac('Microsoft Edge', 'Microsoft Edge')],
      ['Brave', mac('Brave Browser', 'Brave Browser')],
      ['Vivaldi', mac('Vivaldi', 'Vivaldi')],
      ['Opera', mac('Opera', 'Opera')],
      ['Opera GX', mac('Opera GX', 'Opera')],
      ['Chromium', mac('Chromium', 'Chromium')],
    ];
    const seen = new Set();
    const out = [];
    for (const [name, p] of candidates) {
      if (!seen.has(name) && fs.existsSync(p)) { seen.add(name); out.push({ name, path: p }); }
    }
    return out;
  }
  const L = process.env.LOCALAPPDATA || '';
  const P = process.env['ProgramFiles'] || 'C:\\Program Files';
  const P86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const candidates = [
    ['Google Chrome', path.join(P, 'Google', 'Chrome', 'Application', 'chrome.exe')],
    ['Google Chrome', path.join(P86, 'Google', 'Chrome', 'Application', 'chrome.exe')],
    ['Google Chrome', path.join(L, 'Google', 'Chrome', 'Application', 'chrome.exe')],
    ['Microsoft Edge', path.join(P86, 'Microsoft', 'Edge', 'Application', 'msedge.exe')],
    ['Microsoft Edge', path.join(P, 'Microsoft', 'Edge', 'Application', 'msedge.exe')],
    ['Opera', path.join(L, 'Programs', 'Opera', 'opera.exe')],
    ['Opera GX', path.join(L, 'Programs', 'Opera GX', 'opera.exe')],
    ['Vivaldi', path.join(L, 'Vivaldi', 'Application', 'vivaldi.exe')],
    ['Brave', path.join(P, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')],
  ];
  const seen = new Set();
  const out = [];
  for (const [name, p] of candidates) {
    if (!seen.has(name) && fs.existsSync(p)) { seen.add(name); out.push({ name, path: p }); }
  }
  return out;
}

function ensureBot() {
  if (bot) return bot;
  bot = new Bot({
    dataDir: dataDir(),
    onLog: (l) => send('log', l),
    onStats: (s) => send('stats', s),
    onState: (s) => send('state', s),
  });
  return bot;
}

function startStatusPolling() {
  if (statusTimer) return;
  statusTimer = setInterval(async () => {
    if (!bot || busy) return;
    send('status', await bot.status());
  }, 2000);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1120,
    height: 860,
    minWidth: 960,
    minHeight: 680,
    backgroundColor: '#0d1117',
    title: 'Instagram Bot UDU ' + app.getVersion(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.once('did-finish-load', () => { setTimeout(avvisaSeAggiornato, 2500); });
  win.on('closed', () => { win = null; });
}

// ---------- IPC ----------
// Chiede a GitHub qual e' l'ultima release pubblicata.
function ultimaRelease() {
  return new Promise((resolve) => {
    if (!/^[\w.-]+\/[\w.-]+$/.test(REPO_GITHUB) || REPO_GITHUB.startsWith('UTENTE/')) return resolve(null);
    const req = https.get(
      `https://api.github.com/repos/${REPO_GITHUB}/releases/latest`,
      { headers: { 'User-Agent': 'InstagramBot', Accept: 'application/vnd.github+json' }, timeout: 8000 },
      (res) => {
        if (res.statusCode !== 200) { res.resume(); return resolve(null); }
        let b = '';
        res.on('data', (c) => (b += c));
        res.on('end', () => {
          try {
            const j = JSON.parse(b);
            resolve({ versione: String(j.tag_name || '').replace(/^v/i, ''), url: j.html_url || '', note: String(j.body || '').slice(0, 400) });
          } catch { resolve(null); }
        });
      }
    );
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

// true se a e' piu' recente di b (confronto 1.2.3)
function piuRecente(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

async function avvisaSeAggiornato() {
  const r = await ultimaRelease();
  if (!r || !r.versione || !win) return;
  if (!piuRecente(r.versione, app.getVersion())) return;
  win.webContents.send('aggiornamento', { versione: r.versione, url: r.url, note: r.note, attuale: app.getVersion() });
}

const INTESTAZIONE = [
  '# Instagram Bot - messaggi',
  '# Ogni messaggio comincia con una riga "--- MESSAGGIO n ---".',
  '# Puoi modificare questo file a mano e poi reimportarlo.',
  '',
].join('\r\n');

ipcMain.handle('messaggi:esporta', async (_e, messaggi) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Esporta i messaggi',
    defaultPath: 'messaggi.txt',
    filters: [{ name: 'File di testo', extensions: ['txt'] }],
  });
  if (r.canceled || !r.filePath) return { ok: false, annullato: true };
  try {
    const corpo = messaggi
      .map((m, i) => `--- MESSAGGIO ${i + 1} ---\r\n` + String(m).replace(/\r?\n/g, '\r\n'))
      .join('\r\n\r\n');
    fs.writeFileSync(r.filePath, '\ufeff' + INTESTAZIONE + '\r\n' + corpo + '\r\n', 'utf8');
    return { ok: true, percorso: r.filePath, quanti: messaggi.length };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('messaggi:importa', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Importa i messaggi',
    properties: ['openFile'],
    filters: [{ name: 'File di testo', extensions: ['txt'] }],
  });
  if (r.canceled || !r.filePaths.length) return { ok: false, annullato: true };
  try {
    const testo = fs.readFileSync(r.filePaths[0], 'utf8').replace(/^\ufeff/, '');
    const pezzi = testo
      .split(/^---\s*MESSAGGIO\s*\d+\s*---\s*$/im)
      .slice(1)
      .map((t) => t.replace(/\r/g, '').replace(/^\n+/, '').replace(/\n+$/, ''))
      .filter((t) => t.trim());
    if (!pezzi.length) return { ok: false, error: 'Nel file non ho trovato nessun messaggio.' };
    return { ok: true, messaggi: pezzi.slice(0, 9), quanti: pezzi.length };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('apri-link', (_e, url) => {
  if (/^https:\/\/(github\.com|t\.me)\//.test(String(url || ''))) shell.openExternal(url);
});

ipcMain.handle('init', () => ({
  settings: loadSettings(),
  browsers: findBrowsers(),
  dataDir: dataDir(),
  version: app.getVersion(),
}));

ipcMain.handle('settings:save', (_e, s) => { saveSettings(s); return true; });

ipcMain.handle('browser:pick', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Scegli il browser',
    properties: ['openFile'],
    filters: [{ name: 'Programmi', extensions: ['exe'] }],
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('browser:open', async (_e, { browserPath }) => {
  const b = ensureBot();
  if (!(await b.connect(1500))) {
    let exe = browserPath;
    if (!exe) {
      const found = findBrowsers();
      if (!found.length) return { ok: false, error: 'Nessun browser trovato: usa "Scegli…" per indicare Chrome, Edge, Opera, Vivaldi o Brave.' };
      exe = found[0].path;
    }
    if (!fs.existsSync(exe)) return { ok: false, error: 'Il browser indicato non esiste.' };
    const profile = path.join(dataDir(), 'profilo-browser');
    fs.mkdirSync(profile, { recursive: true });
    try {
      const child = spawn(
        exe,
        ['--remote-debugging-port=9222', `--user-data-dir=${profile}`, 'https://www.instagram.com'],
        { detached: true, stdio: 'ignore' }
      );
      child.on('error', () => {});
      child.unref();
    } catch (e) {
      return { ok: false, error: 'Impossibile avviare il browser: ' + e.message };
    }
    let connected = false;
    for (let i = 0; i < 30 && !connected; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      connected = await b.connect(1500);
    }
    if (!connected) return { ok: false, error: 'Non riesco a collegarmi al browser. Chiudilo e riprova.' };
  }
  b.log('info', 'Browser collegato.');
  startStatusPolling();
  send('status', await b.status());
  return { ok: true };
});

ipcMain.handle('lista:leggi', async (_e, { fonte }) => {
  if (!bot) return { ok: false, error: 'Apri prima il browser.' };
  if (busy) return { ok: false, error: 'Operazione già in corso.' };
  busy = true;
  try {
    const st = await bot.status();
    if (!st.ig) { busy = false; return { ok: false, error: 'Instagram deve essere pronto (accesso effettuato).' }; }
    const todo = await bot.readTargets(fonte);
    busy = false;
    return { ok: true, total: todo.length };
  } catch (e) {
    busy = false;
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('run:start', async (_e, { messages, scrittura, fonte, pausa, test }) => {
  if (!bot) return { ok: false, error: 'Apri prima il browser.' };
  if (busy) return { ok: false, error: 'Operazione già in corso.' };
  const msgs = (messages || []).map((m) => String(m)).filter((m) => m.trim());
  if (!msgs.length) return { ok: false, error: 'Scrivi almeno un messaggio.' };

  busy = true;
  bot.clearStop();
  bot.setPausa(pausa);
  bot.setScrittura(scrittura);
  try {
    const st = await bot.status();
    if (!st.ig) { busy = false; return { ok: false, error: 'Instagram deve essere pronto (accesso effettuato).' }; }
    const todo = await bot.readTargets(fonte);
    if (!todo.length) { busy = false; return { ok: false, error: 'Nessun destinatario trovato per la fonte scelta.' }; }
    // avvio in background: la finestra segue tutto tramite gli eventi
    bot.run(todo, msgs, test ? 1 : Infinity)
      .catch((e) => bot.log('error', 'Errore: ' + e.message))
      .finally(() => { busy = false; });
    return { ok: true, total: todo.length };
  } catch (e) {
    busy = false;
    if (e && e.name === 'StopSignal') return { ok: false, error: 'Interrotto. Premi di nuovo «Avvia invio».' };
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('run:pause', () => { if (bot) bot.pause(); return true; });
ipcMain.handle('run:resume', () => { if (bot) bot.resume(); return true; });
ipcMain.handle('run:stop', () => { if (bot) bot.stop(); return true; });
ipcMain.handle('open-data', () => shell.openPath(dataDir()));

// ---------- ciclo di vita ----------
app.whenReady().then(createWindow);
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', async () => {
  if (statusTimer) clearInterval(statusTimer);
  if (bot) { bot.stop(); await bot.disconnect(); }
  app.quit();
});
