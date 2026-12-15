const { app, BrowserWindow, dialog } = require('electron');
const fs = require('fs');
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

let serverProcess = null;
let mainWindow = null;
let isQuitting = false;
let startupComplete = false;
let usingExistingService = false;
const PORT = 31786;
const APP_ROOT = app.getAppPath();
const LOG_DIR = app.getPath('userData');
const LOG_FILE = path.join(LOG_DIR, 'desktop-service.log');

// Only one desktop instance may manage the local service at a time.
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

function log(message) {
  try { fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${message}\r\n`); } catch (_) {}
}

function waitForServer(timeoutMs) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let settled = false;
    const probe = () => {
      if (settled) return;
      const req = http.get(`http://127.0.0.1:${PORT}/healthz`, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          settled = true;
          resolve();
        } else retry();
      });
      req.on('error', retry);
      req.setTimeout(900, () => req.destroy());
    };
    const retry = () => {
      if (settled) return;
      if (Date.now() - started > timeoutMs) {
        settled = true;
        reject(new Error('The local pharmacy service did not start.'));
      } else {
        setTimeout(probe, 350);
      }
    };
    probe();
  });
}

function startLocalService() {
  const runtimeDir = path.join(`${APP_ROOT}.unpacked`, 'win7-dist');
  const serverFile = path.join(runtimeDir, 'server.cjs');
  const nodeExe = path.join(runtimeDir, 'node.exe');
  log(`Starting local service with standalone Node runtime: ${nodeExe}`);
  log(`Server file: ${serverFile}`);
  if (!fs.existsSync(nodeExe) || !fs.existsSync(serverFile)) {
    throw new Error('The bundled Windows 7 runtime or local server is missing. Please reinstall the complete application package.');
  }
  log(`App root: ${APP_ROOT}`);
  const dataDir = path.join(app.getPath('userData'), 'data');
  const backupDir = path.join(app.getPath('userData'), 'backups');
  const env = Object.assign({}, process.env, {
    NODE_ENV: 'production',
    PORT: String(PORT),
    ALDAWA_APP_ROOT: `${APP_ROOT}.unpacked`,
    ALDAWA_DATA_DIR: dataDir,
    ALDAWA_BACKUP_DIR: backupDir,
    ALDAWA_SQLITE_DRIVER: 'sqljs'
  });
  serverProcess = spawn(nodeExe, [serverFile], {
    cwd: runtimeDir,
    env,
    windowsHide: true,
    stdio: ['ignore', fs.openSync(LOG_FILE, 'a'), fs.openSync(LOG_FILE, 'a')]
  });
  serverProcess.on('error', (error) => {
    log(`Server process spawn error: ${error.stack || error.message}`);
  });
  serverProcess.on('exit', (code, signal) => {
    log(`Server process exited. code=${code}, signal=${signal}`);
    if (code && !isQuitting && startupComplete) {
      dialog.showErrorBox('Al-Dawa Medicos', 'The local database service stopped unexpectedly. Please restart the application.');
    }
  });
}

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
    return;
  }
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

if (hasSingleInstanceLock) {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      log('Desktop application starting.');
      // A previous app crash can leave its child server running. Reuse it
      // instead of launching a second process on the same port.
      try {
        await waitForServer(5000);
        usingExistingService = true;
        log('An existing local service is healthy; reusing it.');
      } catch (_) {
        startLocalService();
        await waitForServer(25000);
      }
      log('Local service health check passed. Opening desktop window.');
      startupComplete = true;
      createWindow();
    } catch (error) {
      log(`Startup failure: ${error.stack || error.message || error}`);
      dialog.showErrorBox('Al-Dawa Medicos could not start', `${String(error.message || error)}\n\nDiagnostic log: ${LOG_FILE}`);
      app.quit();
    }
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  if (serverProcess && !serverProcess.killed) {
    try { serverProcess.kill(); } catch (error) { log(`Could not stop local service: ${error.message}`); }
  }
});
app.on('window-all-closed', () => app.quit());
