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
let recoveryInProgress = false;
let recoveryTimes = [];
const PORT = 31786;
const APP_ROOT = app.getAppPath();
const LOG_DIR = app.getPath('userData');
const LOG_FILE = path.join(LOG_DIR, 'desktop-service.log');

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

function log(message) {
  try { fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${message}\r\n`); } catch (_) {}
}

function waitForServer(timeoutMs) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let settled = false;
    const retry = () => {
      if (settled) return;
      if (Date.now() - started > timeoutMs) {
        settled = true;
        reject(new Error('The local pharmacy service did not start.'));
      } else {
        setTimeout(probe, 350);
      }
    };
    const probe = () => {
      if (settled) return;
      const req = http.get(`http://127.0.0.1:${PORT}/healthz`, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          try {
            const health = JSON.parse(body);
            if (res.statusCode === 200 && health.ok === true) {
              settled = true;
              resolve();
            } else retry();
          } catch (_) { retry(); }
        });
      });
      req.on('error', retry);
      req.setTimeout(900, () => req.destroy());
    };
    probe();
  });
}

function startLocalService() {
  const runtimeDir = path.join(`${APP_ROOT}.unpacked`, 'win7-dist');
  const serverFile = path.join(runtimeDir, 'server.cjs');
  // Reuse the Node.js runtime embedded in this Electron build. Electron 21 is
  // the final Electron major that supports Windows 7; its embedded Node/libuv
  // is newer than the separately bundled Node 12 runtime that triggered the
  // observed Windows timer assertion on some machines.
  const nodeExe = process.execPath;
  log(`Starting local service with Electron's embedded Node runtime: ${nodeExe}`);
  log(`Embedded runtime versions: node=${process.versions.node}, uv=${process.versions.uv}, electron=${process.versions.electron}`);
  log(`Server file: ${serverFile}`);
  if (!fs.existsSync(nodeExe) || !fs.existsSync(serverFile)) {
    throw new Error('The desktop runtime or local server is missing. Please reinstall the complete application package.');
  }
  log(`App root: ${APP_ROOT}`);
  log('Launching the local service through Electron Run-as-Node mode (no separate Node 12 executable).');
  const dataDir = path.join(app.getPath('userData'), 'data');
  const backupDir = path.join(app.getPath('userData'), 'backups');
  const env = Object.assign({}, process.env, {
    NODE_ENV: 'production',
    PORT: String(PORT),
    ALDAWA_APP_ROOT: `${APP_ROOT}.unpacked`,
    ALDAWA_DATA_DIR: dataDir,
    ALDAWA_BACKUP_DIR: backupDir,
    ALDAWA_SQLITE_DRIVER: 'sqljs',
    ELECTRON_RUN_AS_NODE: '1'
  });

  // Node 12.22.12 is the final official Node release line with Windows 7 support.
  // This runtime choice does not guarantee that every PC's timer-counter issue is fixed.
  // Direct spawning avoids START/CMD quoting and child-process supervision races.
  const logFd = fs.openSync(LOG_FILE, 'a');
  let child;
  try {
    child = spawn(nodeExe, [serverFile], {
      cwd: runtimeDir,
      env,
      windowsHide: true,
      stdio: ['ignore', logFd, logFd]
    });
  } finally {
    fs.closeSync(logFd);
  }
  serverProcess = child;
  child.on('error', (error) => {
    log(`Server process spawn error: ${error.stack || error.message}`);
  });
  child.on('exit', (code, signal) => {
    log(`Server process exited. code=${code}, signal=${signal}`);
    if (serverProcess === child) serverProcess = null;
    if (code !== 0 && !isQuitting && startupComplete) {
      void recoverLocalService(code, signal);
    }
  });
}

async function recoverLocalService(code, signal) {
  if (recoveryInProgress || isQuitting) return;
  const now = Date.now();
  recoveryTimes = recoveryTimes.filter((time) => now - time < 120000);
  if (recoveryTimes.length >= 3) {
    log('Automatic service recovery paused after three failures within two minutes.');
    dialog.showErrorBox(
      'Al-Dawa Medicos service stopped',
      'The local database service has stopped repeatedly. Your last saved transactions are preserved. Please close and reopen Al-Dawa Medicos and keep the diagnostic log for support.'
    );
    return;
  }
  recoveryTimes.push(now);
  recoveryInProgress = true;
  log(`Unexpected local service exit detected (code=${code}, signal=${signal}); attempting recovery.`);
  try {
    // Another already-running service may have won a simultaneous startup race.
    try {
      await waitForServer(2500);
      usingExistingService = true;
      log('A healthy local service is already available; reconnecting to it.');
    } catch (_) {
      usingExistingService = false;
      startLocalService();
      await waitForServer(25000);
    }
    log('Local service recovery succeeded; refreshing the desktop window.');
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
  } catch (error) {
    log(`Automatic local service recovery failed: ${error.stack || error.message || error}`);
    dialog.showErrorBox(
      'Al-Dawa Medicos database service',
      'The local database service could not restart. Do not delete or reset your database. Please keep the diagnostic log for support.'
    );
  } finally {
    recoveryInProgress = false;
  }
}

function stopLocalService() {
  if (!serverProcess || serverProcess.killed) return;
  try {
    // Stop the standalone Node service and its descendants together.
    spawn('taskkill.exe', ['/PID', String(serverProcess.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore'
    });
  } catch (error) {
    log(`Could not stop local service: ${error.message}`);
  }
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
      // Probe briefly first. The server's data-directory lock prevents a
      // second process from opening the same database if an older service is
      // still completing startup, avoiding a fixed 12-second delay on every
      // normal cold launch.
      try {
        await waitForServer(2500);
        usingExistingService = true;
        log('An existing local service is healthy; reusing it.');
      } catch (_) {
        usingExistingService = false;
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
  stopLocalService();
});
app.on('window-all-closed', () => app.quit());
