const { app, BrowserWindow, dialog, ipcMain, session, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const APP_NAME = "TractionSpec";
const SERVER_START_TIMEOUT_MS = 45_000;
const SERVER_STOP_TIMEOUT_MS = 8_000;

let mainWindow;
let nextProcess;
let serverUrl;
let dataDirectory;
let runtimeStatePath;
let isQuitting = false;
let shutdownComplete = false;
let shutdownPromise;
let gmailSyncTimer;
let gmailDispatchTimer;

app.setName(APP_NAME);

// Package validation can isolate every write in a temporary directory. Normal
// releases always use ~/Library/Application Support/TractionSpec.
if (process.env.TRACTIONSPEC_USER_DATA_DIR) {
  app.setPath("userData", path.resolve(process.env.TRACTIONSPEC_USER_DATA_DIR));
}

function ensureRuntimeDirectories() {
  const userDataDirectory = app.getPath("userData");
  dataDirectory = path.resolve(process.env.TRACTIONSPEC_DATA_DIR || path.join(userDataDirectory, "data"));
  runtimeStatePath = path.resolve(
    process.env.TRACTIONSPEC_RUNTIME_STATE || path.join(userDataDirectory, "runtime-state.json"),
  );
  fs.mkdirSync(userDataDirectory, { recursive: true, mode: 0o700 });
  fs.mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
}

function writeRuntimeState(state) {
  if (!runtimeStatePath) return;
  const temporaryPath = `${runtimeStatePath}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(runtimeStatePath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporaryPath, runtimeStatePath);
}

function removeRuntimeState() {
  if (!runtimeStatePath) return;
  try {
    fs.rmSync(runtimeStatePath, { force: true });
  } catch (error) {
    console.warn(`Unable to remove runtime state: ${error.message}`);
  }
}

function getAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port: 0 }, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : undefined;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function getServerDirectory() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "next")
    : path.join(__dirname, "..", ".next", "standalone");
}

function getRuntimeModulePath(serverDirectory) {
  const paths = [];
  if (app.isPackaged) {
    paths.push(path.join(process.resourcesPath, "app.asar", "node_modules"));
    paths.push(path.join(process.resourcesPath, "app.asar.unpacked", "node_modules"));
  }
  paths.push(path.join(serverDirectory, "runtime_modules"));
  return paths.join(path.delimiter);
}

function startNextServer(port) {
  const serverDirectory = getServerDirectory();
  const serverEntry = path.join(serverDirectory, "server.js");
  if (!fs.existsSync(serverEntry)) {
    throw new Error(`Packaged server entry is missing: ${serverEntry}`);
  }

  const environment = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    HOSTNAME: "127.0.0.1",
    PORT: String(port),
    TRACTIONSPEC_DESKTOP: "1",
    TRACTIONSPEC_DATA_DIR: dataDirectory,
    TRACTIONSPEC_PDF_WORKER: path.join(serverDirectory, "public", "pdf.worker.mjs"),
    TRACTIONSPEC_NPX_CACHE: path.join(app.getPath("userData"), "npm-cache"),
    NODE_PATH: getRuntimeModulePath(serverDirectory),
    // Finder-launched apps do not inherit the interactive shell PATH.
    PATH: [
      "/opt/homebrew/bin",
      "/usr/local/bin",
      path.join(os.homedir(), ".local", "bin"),
      path.join(os.homedir(), ".npm-global", "bin"),
      process.env.PATH,
    ].filter(Boolean).join(path.delimiter),
  };

  nextProcess = spawn(process.execPath, [serverEntry], {
    cwd: serverDirectory,
    env: environment,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  nextProcess.stdout.on("data", (chunk) => console.log(`[Next] ${chunk.toString().trimEnd()}`));
  nextProcess.stderr.on("data", (chunk) => console.error(`[Next] ${chunk.toString().trimEnd()}`));
  nextProcess.once("error", (error) => {
    console.error("Unable to launch the TractionSpec server process.", error);
  });
  nextProcess.once("exit", (code, signal) => {
    nextProcess = undefined;
    if (!isQuitting) {
      console.error(`TractionSpec server stopped unexpectedly (code ${code}, signal ${signal}).`);
      void showFatalErrorAndQuit(
        "TractionSpec stopped",
        "The local TractionSpec service stopped unexpectedly. Your workspace remains safely stored on this Mac.",
      );
    }
  });
}

async function waitForServer(url) {
  const timeoutAt = Date.now() + SERVER_START_TIMEOUT_MS;
  let lastError;
  while (Date.now() < timeoutAt) {
    if (!nextProcess) throw new Error("The local server exited during startup.");
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (response.ok || response.status < 500) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    `TractionSpec did not start within ${SERVER_START_TIMEOUT_MS / 1000} seconds.${lastError ? ` ${lastError.message}` : ""}`,
  );
}

function isLocalAppUrl(url) {
  try {
    return Boolean(serverUrl) && new URL(url).origin === serverUrl;
  } catch {
    return false;
  }
}

function isAllowedExternalUrl(url) {
  return /^(?:https?|mailto|tel|sms):/i.test(url);
}

function focusMainWindow() {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return true;
  } catch (error) {
    console.warn(`Unable to focus the existing window: ${error.message}`);
    mainWindow = undefined;
    return false;
  }
}

async function createWindow() {
  if (focusMainWindow()) return;

  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: "#f4f1e8",
    title: APP_NAME,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  mainWindow = window;

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url) && !isLocalAppUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  window.webContents.on("will-navigate", (event, url) => {
    if (!isLocalAppUrl(url)) {
      event.preventDefault();
      if (isAllowedExternalUrl(url)) void shell.openExternal(url);
    }
  });

  window.once("ready-to-show", () => {
    if (!window.isDestroyed()) window.show();
  });
  window.once("closed", () => {
    if (mainWindow === window) mainWindow = undefined;
  });

  await window.loadURL(serverUrl);
}

function waitForChildExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve();
    };
    const timeout = setTimeout(() => {
      try {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      } catch (error) {
        console.warn(`Unable to force-stop the local server: ${error.message}`);
      }
      finish();
    }, timeoutMs);
    child.once("exit", finish);
    try {
      child.kill("SIGTERM");
    } catch (error) {
      console.warn(`Unable to stop the local server: ${error.message}`);
      finish();
    }
  });
}

function stopNextServer() {
  if (shutdownPromise) return shutdownPromise;
  const child = nextProcess;
  nextProcess = undefined;
  shutdownPromise = waitForChildExit(child, SERVER_STOP_TIMEOUT_MS).finally(removeRuntimeState);
  return shutdownPromise;
}

function startMailboxSync() {
  const sync = async () => {
    if (isQuitting || !serverUrl) return;
    try {
      const response = await fetch(`${serverUrl}/api/gmail/sync`, {
        method: "POST",
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) console.warn(`Gmail history sync returned ${response.status}.`);
    } catch (error) {
      console.warn(`Gmail history sync skipped: ${error.message}`);
    }
  };
  void sync();
  gmailSyncTimer = setInterval(sync, 5 * 60_000);
  gmailSyncTimer.unref?.();
}

function startMailboxDispatcher() {
  const dispatch = async () => {
    if (isQuitting || !serverUrl) return;
    try {
      const response = await fetch(`${serverUrl}/api/gmail/dispatch`, {
        method: "POST",
        signal: AbortSignal.timeout(30_000),
      });
      // A disconnected mailbox or an inactive queue is a recoverable product
      // state. Keep the desktop shell alive and let Outreach show the detail.
      if (!response.ok && response.status >= 500) {
        console.warn(`Gmail dispatcher returned ${response.status}.`);
      }
    } catch (error) {
      console.warn(`Gmail dispatcher skipped: ${error.message}`);
    }
  };
  void dispatch();
  gmailDispatchTimer = setInterval(dispatch, 60_000);
  gmailDispatchTimer.unref?.();
}

async function showFatalErrorAndQuit(title, message) {
  if (isQuitting) return;
  isQuitting = true;
  try {
    await dialog.showMessageBox({ type: "error", title, message, buttons: ["Quit TractionSpec"] });
  } catch {
    // Startup can fail before the dialog subsystem is ready. Console output
    // still carries the underlying error for diagnostics.
  }
  await stopNextServer();
  shutdownComplete = true;
  app.exit(1);
}

function beginAppShutdown() {
  if (shutdownComplete) return;
  isQuitting = true;
  if (gmailSyncTimer) {
    clearInterval(gmailSyncTimer);
    gmailSyncTimer = undefined;
  }
  if (gmailDispatchTimer) {
    clearInterval(gmailDispatchTimer);
    gmailDispatchTimer = undefined;
  }
  void stopNextServer().finally(() => {
    shutdownComplete = true;
    app.exit(0);
  });
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  // A second Finder/open invocation can happen before Electron reaches its
  // ready phase. app.quit() waits for lifecycle work that never starts in
  // that path, leaving the duplicate process alive and the app bundle "in
  // use". Exit immediately; the primary instance receives second-instance
  // and focuses its existing window.
  app.exit(0);
} else {
  app.on("second-instance", () => {
    if (!focusMainWindow() && app.isReady() && serverUrl && !isQuitting) void createWindow();
  });

  app.whenReady().then(async () => {
    ensureRuntimeDirectories();
    ipcMain.handle("desktop:get-app-version", () => app.getVersion());

    // The web app only needs standard browser capabilities. Deny unexpected
    // device/location permission prompts in the desktop shell.
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));

    const port = await getAvailablePort();
    serverUrl = `http://127.0.0.1:${port}`;
    startNextServer(port);
    await waitForServer(serverUrl);
    writeRuntimeState({
      app: APP_NAME,
      version: app.getVersion(),
      pid: process.pid,
      serverPid: nextProcess?.pid,
      serverUrl,
      dataDirectory,
      startedAt: new Date().toISOString(),
    });
    await createWindow();
    startMailboxSync();
    startMailboxDispatcher();

    app.on("activate", () => {
      if (!isQuitting && BrowserWindow.getAllWindows().length === 0) void createWindow();
    });
  }).catch((error) => {
    console.error("Unable to start TractionSpec desktop app.", error);
    void showFatalErrorAndQuit(
      "TractionSpec could not start",
      `${error.message}\n\nYour workspace was not deleted or changed.`,
    );
  });

  app.on("before-quit", (event) => {
    if (shutdownComplete) return;
    event.preventDefault();
    beginAppShutdown();
  });

  // Closing the last TractionSpec window fully releases the local server and
  // application bundle, so replacing the app from a new DMG is reliable.
  app.on("window-all-closed", () => app.quit());

  // Package validation and normal process managers terminate with signals.
  // Enter the same owned shutdown path directly so the child server and
  // runtime-state file are gone before Electron exits.
  process.once("SIGTERM", beginAppShutdown);
  process.once("SIGINT", beginAppShutdown);
}
