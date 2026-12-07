'use strict';
// Dedicated Electron renderer harness, never the installed KTC application.
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
function local(value) {
  const u = new URL(value);
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || !u.port || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('Loopback origin required');
  return u.origin;
}
const web = local(process.env.KTC_49_WEB);
const api = local(process.env.KTC_49_API);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ktc49-electron-'));
app.setPath('userData', profile);
app.on('quit', () => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} });
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    let allowed = false;
    try { const u = new URL(details.url); allowed = [web, api].includes(u.origin) || ['data:', 'blob:', 'about:'].includes(u.protocol); } catch {}
    callback({ cancel: !allowed });
  });
  const win = new BrowserWindow({ width: 1440, height: 900, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (new URL(url).origin !== web) event.preventDefault(); });
  await win.loadURL(web + '/#/login');
}).catch(error => { console.error(error.message); app.exit(1); });
app.on('window-all-closed', () => app.quit());
