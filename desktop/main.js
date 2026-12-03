/*
 * Zakat Manager — portable Windows shell (Electron).
 *
 * The whole web app is bundled inside the executable. It is served from a
 * private `app://zakat/` origin (a secure, standard scheme) so IndexedDB
 * storage keeps a stable origin between launches. No network connection is
 * required at any point.
 */
'use strict';

const { app, BrowserWindow, Menu, protocol, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = fs.promises;

const SCHEME = 'app';
const HOST = 'zakat';
const WWW_ROOT = path.join(__dirname, 'www');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.mp4': 'video/mp4',
    '.webp': 'image/webp',
    '.txt': 'text/plain; charset=utf-8'
};

// Keep all app data beside the portable executable when possible, so the
// whole thing can be moved to another PC on a USB stick.
if (process.env.PORTABLE_EXECUTABLE_DIR) {
    app.setPath('userData', path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'ZakatManagerData'));
}

protocol.registerSchemesAsPrivileged([
    {
        scheme: SCHEME,
        privileges: {
            standard: true,
            secure: true,
            supportFetchAPI: true,
            corsEnabled: true,
            stream: true
        }
    }
]);

const singleInstance = app.requestSingleInstanceLock();
if (!singleInstance) {
    app.quit();
}

let mainWindow = null;

function resolveRequestPath(requestUrl) {
    const parsed = new URL(requestUrl);
    let pathname = decodeURIComponent(parsed.pathname || '/');
    if (pathname === '/' || pathname === '') {
        pathname = '/index.html';
    }

    const resolved = path.normalize(path.join(WWW_ROOT, pathname));
    const rootWithSeparator = WWW_ROOT.endsWith(path.sep) ? WWW_ROOT : WWW_ROOT + path.sep;
    if (resolved !== WWW_ROOT && !resolved.startsWith(rootWithSeparator)) {
        return null;
    }
    return resolved;
}

function registerAppProtocol() {
    protocol.handle(SCHEME, async (request) => {
        try {
            const filePath = resolveRequestPath(request.url);
            if (!filePath) {
                return new Response('Forbidden', { status: 403 });
            }

            let target = filePath;
            const stat = await fsp.stat(target).catch(() => null);
            if (stat && stat.isDirectory()) {
                target = path.join(target, 'index.html');
            }

            const data = await fsp.readFile(target);
            const type = MIME_TYPES[path.extname(target).toLowerCase()] || 'application/octet-stream';
            return new Response(data, {
                status: 200,
                headers: {
                    'Content-Type': type,
                    'Cache-Control': 'no-cache',
                    'X-Content-Type-Options': 'nosniff'
                }
            });
        } catch (error) {
            return new Response('Not found', { status: 404 });
        }
    });
}

function openExternal(url) {
    if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) {
        shell.openExternal(url);
    }
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1280,
        height: 800,
        minWidth: 360,
        minHeight: 480,
        show: false,
        fullscreen: true,
        autoHideMenuBar: true,
        backgroundColor: '#006400',
        title: 'Zakat Manager',
        icon: path.join(WWW_ROOT, 'icons', 'icon-192x192.png'),
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            spellcheck: false,
            devTools: false
        }
    });

    Menu.setApplicationMenu(null);
    mainWindow.setMenuBarVisibility(false);

    mainWindow.once('ready-to-show', () => {
        mainWindow.show();
        mainWindow.focus();
    });

    mainWindow.on('closed', () => {
        mainWindow = null;
    });

    // F11 (or Esc while full screen) switches between full screen and a window.
    mainWindow.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown') {
            return;
        }
        if (input.key === 'F11' || (input.key === 'Escape' && mainWindow.isFullScreen())) {
            mainWindow.setFullScreen(!mainWindow.isFullScreen());
            event.preventDefault();
        }
    });

    // Charity links and any other external URL open in the default browser.
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        openExternal(url);
        return { action: 'deny' };
    });
    mainWindow.webContents.on('will-navigate', (event, url) => {
        if (!url.startsWith(SCHEME + '://' + HOST + '/')) {
            event.preventDefault();
            openExternal(url);
        }
    });

    mainWindow.loadURL(SCHEME + '://' + HOST + '/index.html');
}

app.on('second-instance', () => {
    if (mainWindow) {
        if (mainWindow.isMinimized()) {
            mainWindow.restore();
        }
        mainWindow.focus();
    }
});

app.whenReady().then(() => {
    app.setAppUserModelId('pk.bannusolutions.zakatmanager');
    registerAppProtocol();
    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on('window-all-closed', () => {
    app.quit();
});
