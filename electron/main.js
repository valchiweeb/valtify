const { app, BrowserWindow, Menu, shell, session } = require('electron');
const path = require('node:path');
const net = require('node:net');

const SERVER_PORT = Number(process.env.PORT) || 3456;
const SERVER_URL = `http://localhost:${SERVER_PORT}`;
const ICON_PATH = path.join(__dirname, '..', 'src-rust', 'icon.png');

// Single instance lock (prevents duplicate windows & port conflicts)
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// Use official Electron software rendering so ValMusic never triggers RTX 2060 Chromium/ANGLE TDR crashes
app.disableHardwareAcceleration();

// ---- Strip unused Chromium/Electron subsystems to save RAM & CPU ----
const DISABLE_FEATURES = [
  'Translate',
  'OptimizationHints',
  'MediaRouter',
  'AutofillServerCommunication',
  'BackForwardCache',
  'SpareRendererForSitePerProcess',
  'PictureInPicture',
  'CalculateNativeWinOcclusion',
].join(',');

app.commandLine.appendSwitch('disable-features', DISABLE_FEATURES);
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-default-apps');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('disable-extensions');
app.commandLine.appendSwitch('disable-sync');
app.commandLine.appendSwitch('no-pings');
app.commandLine.appendSwitch('no-proxy-server');
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=256');
app.commandLine.appendSwitch('disk-cache-size', '16777216');
app.commandLine.appendSwitch('media-cache-size', '16777216');
// Leave autoplay enabled so queued/crossfaded tracks play seamlessly
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Strip default application menu completely
Menu.setApplicationMenu(null);

let mainWindow = null;

function isServerUp() {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: '127.0.0.1', port: SERVER_PORT });
    const done = (ok) => {
      try { sock.destroy(); } catch {}
      resolve(ok);
    };
    sock.setTimeout(250);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
  });
}

async function ensureBackendRunning() {
  if (await isServerUp()) return;
  // Run server.js directly inside Electron's Node runtime (saves an extra node.exe process!)
  require(path.join(__dirname, '..', 'server.js'));
  const start = Date.now();
  while (Date.now() - start < 6000) {
    if (await isServerUp()) return;
    await new Promise((r) => setTimeout(r, 120));
  }
}

function createWindow() {
  // Disable unused permissions (geolocation, notifications, camera, mic, midi, etc.)
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, _perm, callback) => callback(false));
  ses.setSpellCheckerEnabled(false);

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 820,
    minHeight: 580,
    title: 'ValMusic — Ad-Free HQ Streaming',
    icon: ICON_PATH,
    backgroundColor: '#030303',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      devTools: false,
      spellcheck: false,
      webgl: false,
      enableWebSQL: false,
      plugins: false,
      backgroundThrottling: false,
      v8CacheOptions: 'none',
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Open external links (OBS overlay button, YT Music links) in the default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWindow.loadURL(SERVER_URL);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  await ensureBackendRunning();
  createWindow();
});

app.on('window-all-closed', () => {
  app.quit();
  process.exit(0);
});
