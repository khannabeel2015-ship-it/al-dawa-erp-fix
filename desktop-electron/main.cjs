const { app, BrowserWindow, dialog } = require('electron');
const fs = require('fs');
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

let serverProcess = null;
let mainWindow = null;
const PORT = 31786;
const APP_ROOT = app.getAppPath();
const LOG_DIR = app.getPath('userData');
const LOG_FILE = path.join(LOG_DIR, 'desktop-service.log');

function log(message) {
  try { fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${message}\r\n`); } catch (_) {}
}

function waitForServer(timeoutMs) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const probe = () => {
      const req = http.get(`http://127.0.0.1:${PORT}/healthz`, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) resolve();
        else retry();
      });
      req.on('error', retry);
      req.setTimeout(900, () => req.destroy());
    };
    const retry = () => {
      if (Date.now() - started > timeoutMs) reject(new Error('The local pharmacy service did not start.'));
      else setTimeout(probe, 350);
    };
    probe();
  });
}

function startLocalService() {
  const serverFile = path.join(`${APP_ROOT}.unpacked`, 'win7-dist', 'server.cjs');
  log(`Starting local service: ${serverFile}`);
  log(`App root: ${APP_ROOT}`);
  const dataDir = path.join(app.getPath('userData'), 'data');
  const backupDir = path.join(app.getPath('userData'), 'backups');
  const env = Object.assign({}, process.env, {
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    PORT: String(PORT),
    ALDAWA_APP_ROOT: APP_ROOT,
    ALDAWA_DATA_DIR: dataDir,
    ALDAWA_BACKUP_DIR: backupDir,
    ALDAWA_SQLITE_DRIVER: 'sqljs'
  });
  serverProcess = spawn(process.execPath, [serverFile], {
    cwd: path.dirname(process.execPath),
    env,
    windowsHide: true,
    stdio: ['ignore', fs.openSync(LOG_FILE, 'a'), fs.openSync(LOG_FILE, 'a')]
  });
  serverProcess.on('error', (error) => {
    log(`Server process spawn error: ${error.stack || error.message}`);
  });
  serverProcess.on('exit', (code, signal) => {
    log(`Server process exited. code=${code}, signal=${signal}`);
    if (code && !app.isQuitting) {
      dialog.showErrorBox('Al-Dawa Medicos', 'The local database service stopped unexpectedly. Please restart the application.');
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#f5f7fb',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  mainWindow.loadURL(`http://127.0.0.1:${PORT}`);
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(async () => {
  try {
    log('Desktop application starting.');
    startLocalService();
    await waitForServer(25000);
    log('Local service health check passed. Opening desktop window.');
    createWindow();
  } catch (error) {
    log(`Startup failure: ${error.stack || error.message || error}`);
    dialog.showErrorBox('Al-Dawa Medicos could not start', `${String(error.message || error)}\n\nDiagnostic log: ${LOG_FILE}`);
    app.quit();
  }
});

app.on('before-quit', () => {
  app.isQuitting = true;
  if (serverProcess && !serverProcess.killed) serverProcess.kill();
});
app.on('window-all-closed', () => app.quit());
