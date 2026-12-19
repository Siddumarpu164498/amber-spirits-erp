// Amber ERP for macOS: a native window around the deployed web app. All data, logins and
// permissions stay on the server; website deploys show up here immediately.
const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');
const { appUrl } = require('./package.json');

const APP_URL = process.env.AMBER_APP_URL || appUrl;
const APP_ORIGIN = new URL(APP_URL).origin;

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;

function isInternal(url) {
  try { return new URL(url).origin === APP_ORIGIN; } catch { return false; }
}

function openExternally(url) {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 420,
    minHeight: 600,
    show: false,
    backgroundColor: '#0a0a0a',
    title: 'Amber ERP',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });

  win.once('ready-to-show', () => win.show());

  // Links to other sites (Google Maps directions, etc.) open in the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isInternal(url)) return { action: 'allow' };
    openExternally(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (isInternal(url) || url.startsWith('file:')) return;
    event.preventDefault();
    openExternally(url);
  });

  // No connection: show a small retry page instead of a blank window.
  win.webContents.on('did-fail-load', (_event, code, _desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* aborted */ || url.startsWith('file:')) return;
    win.loadFile(path.join(__dirname, 'offline.html'), { query: { url: APP_URL } });
  });

  win.loadURL(APP_URL);
  win.on('closed', () => { win = null; });
}

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(createWindow);
app.on('activate', () => { if (!win) createWindow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
