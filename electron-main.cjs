const { app, BrowserWindow, dialog, shell } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

const OLLAMA_TARGET = 'http://127.0.0.1:11434';
const APP_HOST = '127.0.0.1';
const APP_PORT = 43721;
let mainWindow;
let localServer;
let startupStage = 'starting the local server';

app.setPath('userData', path.join(app.getPath('appData'), 'CorpusBuilder'));
app.setPath('cache', path.join(app.getPath('temp'), 'CorpusBuilder-Electron-Cache'));
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');

function logStartup(message) {
  try {
    const logPath = path.join(app.getPath('userData'), 'startup.log');
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`);
  } catch (error) {
    console.error('Could not write CorpusBuilder startup log:', error);
  }
}

process.on('uncaughtException', (error) => {
  logStartup(`Uncaught exception: ${error.stack || error.message}`);
});
process.on('unhandledRejection', (error) => {
  logStartup(`Unhandled rejection: ${error instanceof Error ? error.stack : String(error)}`);
});

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mjs': 'text/javascript; charset=utf-8',
};

function proxyOllama(request, response) {
  const upstreamPath = request.url.replace(/^\/ollama-api/, '') || '/';
  const upstream = http.request(
    `${OLLAMA_TARGET}${upstreamPath}`,
    {
      method: request.method,
      headers: {
        ...request.headers,
        host: '127.0.0.1:11434',
      },
    },
    (upstreamResponse) => {
      response.writeHead(upstreamResponse.statusCode || 502, {
        ...upstreamResponse.headers,
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
      });
      upstreamResponse.pipe(response);
    }
  );

  upstream.on('error', (error) => {
    response.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ error: `Ollama is unavailable: ${error.message}` }));
  });
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
    });
    response.end();
    upstream.destroy();
    return;
  }
  request.pipe(upstream);
}

function createLocalServer() {
  const distDir = path.join(__dirname, 'dist');
  return http.createServer((request, response) => {
    logStartup(`HTTP ${request.method} ${request.url}`);
    if (request.url?.startsWith('/ollama-api')) {
      proxyOllama(request, response);
      return;
    }

    const urlPath = decodeURIComponent((request.url || '/').split('?')[0]);
    let relativePath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    let filePath = path.resolve(distDir, relativePath);
    if (!filePath.startsWith(path.resolve(distDir))) {
      response.writeHead(403);
      response.end('Forbidden');
      return;
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(distDir, 'index.html');
    }
    fs.readFile(filePath, (error, data) => {
      if (error) {
        logStartup(`Asset read failed: ${filePath} (${error.message})`);
        response.writeHead(404);
        response.end('Not found');
        return;
      }
      const extension = path.extname(filePath).toLowerCase();
      response.writeHead(200, {
        'content-type': mimeTypes[extension] || 'application/octet-stream',
        'cache-control': 'no-cache',
      });
      response.end(data);
    });
  });
}

async function listenOn(server, port) {
  logStartup(`Listening on ${APP_HOST}:${port}`);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, APP_HOST, resolve);
  });
  logStartup(`Listening ready on ${APP_HOST}:${port}`);
}

async function startLocalServer() {
  localServer = createLocalServer();
  await listenOn(localServer, APP_PORT);
}

async function migratePreviousOrigins() {
  logStartup('Legacy project migration started');
  const migrationKey = 'corpusbuilder_desktop_legacy_origins_migrated_v1';
  const hiddenWindow = new BrowserWindow({
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const legacyServers = [];

  try {
    const stableUrl = `http://${APP_HOST}:${APP_PORT}/`;
    await hiddenWindow.loadURL(stableUrl);
    const alreadyMigrated = await hiddenWindow.webContents.executeJavaScript(
      `localStorage.getItem(${JSON.stringify(migrationKey)}) === '1'`
    );
    if (alreadyMigrated) return;

    const indexedDbPath = path.join(app.getPath('userData'), 'IndexedDB');
    let ports = [];
    if (fs.existsSync(indexedDbPath)) {
      ports = fs.readdirSync(indexedDbPath)
        .map((name) => name.match(/^http_127\.0\.0\.1_(\d+)\.indexeddb\.leveldb$/))
        .filter(Boolean)
        .map((match) => Number(match[1]))
        .filter((port) => port !== APP_PORT);
    }
    logStartup(`Legacy IndexedDB ports found: ${ports.join(', ') || 'none'}`);

    const projectsById = new Map();
    const chaptersById = new Map();
    let allOriginsScanned = true;

    for (const port of ports) {
      const legacyServer = createLocalServer();
      try {
        await listenOn(legacyServer, port);
        legacyServers.push(legacyServer);
      } catch {
        legacyServer.close();
        allOriginsScanned = false;
        continue;
      }

      try {
        await hiddenWindow.loadURL(`http://${APP_HOST}:${port}/`);
        const data = await hiddenWindow.webContents.executeJavaScript(`(async () => {
          const names = await indexedDB.databases();
          if (!names.some((database) => database.name === 'corpusbuilder-db')) {
            return { projects: [], chapters: [] };
          }
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open('corpusbuilder-db');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          const available = ['projects', 'chapters'].filter((name) =>
            db.objectStoreNames.contains(name)
          );
          const tx = db.transaction(available, 'readonly');
          const readStore = (name) =>
            db.objectStoreNames.contains(name)
              ? new Promise((resolve, reject) => {
                  const request = tx.objectStore(name).getAll();
                  request.onsuccess = () => resolve(request.result);
                  request.onerror = () => reject(request.error);
                })
              : Promise.resolve([]);
          const [projects, chapters] = await Promise.all([
            readStore('projects'),
            readStore('chapters'),
          ]);
          db.close();
          return { projects, chapters };
        })()`);

        for (const legacy of data.projects) {
          if (typeof legacy.title === 'string') {
            const project = {
              ...legacy,
              sourceMetadata: legacy.sourceMetadata ?? '',
            };
            const existing = projectsById.get(project.id);
            if (!existing || project.updatedAt > existing.updatedAt) {
              projectsById.set(project.id, project);
            }
            continue;
          }

          if (typeof legacy.name !== 'string') continue;
          const project = {
            id: legacy.id,
            title: legacy.name,
            domain: legacy.domain || 'General',
            sourceMetadata: legacy.sourceTitle || '',
            createdAt: legacy.createdAt || Date.now(),
            updatedAt: legacy.updatedAt || Date.now(),
          };
          projectsById.set(project.id, project);
          const chapterId = `${legacy.id}_chapter_1`;
          chaptersById.set(chapterId, {
            id: chapterId,
            projectId: legacy.id,
            order: 0,
            title: legacy.enDoc?.fileName
              ? legacy.enDoc.fileName.replace(/\.[^.]+$/, '')
              : 'Imported Chapter',
            enFileName: legacy.enDoc?.fileName ?? '',
            faFileName: legacy.faDoc?.fileName ?? '',
            status: legacy.segments?.length ? 'aligned' : 'draft',
            segments: legacy.segments ?? [],
            updatedAt: legacy.updatedAt || Date.now(),
            enDoc: legacy.enDoc ?? null,
            faDoc: legacy.faDoc ?? null,
            chunks: legacy.chunks ?? [],
            targetWordsPerChunk: legacy.targetWordsPerChunk ?? 1600,
            overlapRatio: legacy.overlapRatio ?? 0.15,
            activeStep: legacy.activeStep ?? 'upload',
          });
        }

        for (const chapter of data.chapters) {
          if (!chapter || typeof chapter.id !== 'string') continue;
          const existing = chaptersById.get(chapter.id);
          if (!existing || chapter.updatedAt > existing.updatedAt) {
            chaptersById.set(chapter.id, chapter);
          }
        }
      } catch (error) {
        allOriginsScanned = false;
        logStartup(`Could not read legacy origin ${port}: ${error.stack || error.message}`);
        console.error(`Could not read saved CorpusBuilder data at port ${port}:`, error);
      }
    }

    await hiddenWindow.loadURL(stableUrl);
    const payload = JSON.stringify({
      projects: Array.from(projectsById.values()),
      chapters: Array.from(chaptersById.values()),
    });
    await hiddenWindow.webContents.executeJavaScript(`(async () => {
      const payload = JSON.parse(${JSON.stringify(payload)});
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('corpusbuilder-db', 2);
        request.onupgradeneeded = () => {
          const upgradeDb = request.result;
          if (!upgradeDb.objectStoreNames.contains('projects')) {
            const projects = upgradeDb.createObjectStore('projects', { keyPath: 'id' });
            projects.createIndex('by-updated', 'updatedAt');
          }
          if (!upgradeDb.objectStoreNames.contains('chapters')) {
            const chapters = upgradeDb.createObjectStore('chapters', { keyPath: 'id' });
            chapters.createIndex('by-project', 'projectId');
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = db.transaction(['projects', 'chapters'], 'readwrite');
      const txDone = new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      const projectStore = tx.objectStore('projects');
      const chapterStore = tx.objectStore('chapters');
      const existingProjectsRequest = projectStore.getAll();
      existingProjectsRequest.onsuccess = () => {
        const existingById = new Map(
          existingProjectsRequest.result.map((project) => [project.id, project])
        );
        for (const project of payload.projects) {
          const existing = existingById.get(project.id);
          if (!existing || project.updatedAt > existing.updatedAt) {
            projectStore.put(project);
          }
        }
      };
      const existingChaptersRequest = chapterStore.getAll();
      existingChaptersRequest.onsuccess = () => {
        const existingById = new Map(
          existingChaptersRequest.result.map((chapter) => [chapter.id, chapter])
        );
        for (const chapter of payload.chapters) {
          const existing = existingById.get(chapter.id);
          if (!existing || chapter.updatedAt > existing.updatedAt) {
            chapterStore.put(chapter);
          }
        }
      };
      await txDone;
      localStorage.setItem(${JSON.stringify(migrationKey)}, ${JSON.stringify(allOriginsScanned ? '1' : 'pending')});
      db.close();
      return payload.projects.length + payload.chapters.length;
    })()`);
    logStartup(`Legacy project migration completed; records inspected: ${projectsById.size + chaptersById.size}`);
    return projectsById.size + chaptersById.size;
  } catch (error) {
    logStartup(`Legacy project migration failed: ${error.stack || error.message}`);
    throw error;
  } finally {
    hiddenWindow.destroy();
    for (const server of legacyServers) server.close();
  }
}

async function createWindow() {
  startupStage = 'starting the local server';
  logStartup('Application startup');
  await startLocalServer();
  startupStage = 'creating the application window';
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: 'CorpusBuilder',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  startupStage = 'showing the startup screen';
  await mainWindow.loadURL(
    'data:text/html;charset=utf-8,' +
      encodeURIComponent(
        '<!doctype html><html><head><meta charset="utf-8"><title>CorpusBuilder</title>' +
          '<style>body{margin:0;background:#0f172a;color:#e2e8f0;font:16px Segoe UI, sans-serif;display:grid;place-items:center;height:100vh}' +
          'main{text-align:center}p{color:#94a3b8;font-size:13px}</style></head>' +
          '<body><main><strong>CorpusBuilder</strong><p>Preparing your saved projects…</p></main></body></html>'
      )
  );
  mainWindow.show();
  mainWindow.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    logStartup(`Window load failed: ${code} ${description}; url=${url}; mainFrame=${isMainFrame}`);
  });

  let migrationError;
  startupStage = 'checking saved project data';
  try {
    await migratePreviousOrigins();
  } catch (error) {
    migrationError = error;
    console.error('Could not migrate earlier CorpusBuilder project data:', error);
  }

  startupStage = 'loading the workspace';
  logStartup(`Loading workspace at http://${APP_HOST}:${APP_PORT}/`);
  await mainWindow.loadURL(`http://${APP_HOST}:${APP_PORT}/`);
  logStartup('Workspace loaded successfully');
  if (migrationError && mainWindow && !mainWindow.isDestroyed()) {
    void dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'Project migration incomplete',
      message: 'CorpusBuilder started, but it could not import some data from an earlier version.',
      detail: 'Your original saved data has not been deleted. The app will save new projects between launches. Restart the app to retry importing older data.',
      buttons: ['OK'],
    });
  }
}

if (hasSingleInstanceLock) {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.on('ready', () => {
    void createWindow().catch((error) => {
      dialog.showErrorBox(
        'CorpusBuilder could not start',
        `Could not start the local app at ${APP_HOST}:${APP_PORT} while ${startupStage}.\n\n${error.stack || error.message}`
      );
      app.quit();
    });
  });
}

app.on('activate', () => {
  if (hasSingleInstanceLock && BrowserWindow.getAllWindows().length === 0) {
    void createWindow().catch((error) => {
      dialog.showErrorBox('CorpusBuilder could not start', error.message);
      app.quit();
    });
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (localServer) localServer.close();
});
