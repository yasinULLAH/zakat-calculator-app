#!/usr/bin/env node
/*
 * build-web.js
 * ---------------------------------------------------------------------------
 * Produces a fully self-contained copy of the Zakat Manager web app.
 *
 * Everything the app needs to run (HTML, JS, CSS, icons, Chart.js,
 * Bootstrap Icons and the Urdu/Arabic web fonts) is copied into the output
 * folder. The packaged APK / portable EXE therefore works with zero internet
 * access, including the very first launch.
 *
 * Usage:
 *   node scripts/build-web.js --out dist/www --version 1.2.3
 * ---------------------------------------------------------------------------
 */
'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);

function getArg(name, fallback) {
    const index = args.indexOf('--' + name);
    return index !== -1 && args[index + 1] ? args[index + 1] : fallback;
}

const OUT = path.resolve(ROOT, getArg('out', 'dist/www'));
const APP_VERSION = getArg('version', '0.0.0');
const BUILT_AT = new Date().toISOString();

const CHROME_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const GOOGLE_FONT_CSS = [
    'https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@400;500;600;700;800&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap',
    'https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;700&display=swap'
];

const FILES_TO_COPY = [
    'app.js',
    'app-ux.css',
    'ui-enhancements.js',
    'offline-hijri.js',
    'manifest.json',
    'offline.html',
    'prices-history.json',
    'favicon.ico',
    'assets/js/chart.js',
    'assets/css/bootstrap-icons.css'
];

const DIRS_TO_COPY = [
    'icons',
    'assets/css/fonts'
];

function log(message) {
    console.log('[build-web] ' + message);
}

function warn(message) {
    console.warn('[build-web] WARNING: ' + message);
}

async function copyFile(relativePath) {
    const source = path.join(ROOT, relativePath);
    const destination = path.join(OUT, relativePath);
    await fsp.mkdir(path.dirname(destination), { recursive: true });
    await fsp.copyFile(source, destination);
}

async function copyDir(relativePath) {
    const source = path.join(ROOT, relativePath);
    const items = await fsp.readdir(source, { withFileTypes: true });
    for (const item of items) {
        const child = path.join(relativePath, item.name);
        if (item.isDirectory()) {
            await copyDir(child);
        } else if (item.isFile()) {
            await copyFile(child);
        }
    }
}

async function fetchWithTimeout(url, options, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || 30000);
    try {
        return await fetch(url, Object.assign({}, options, { signal: controller.signal }));
    } finally {
        clearTimeout(timer);
    }
}

async function download(url, destination, headers) {
    const response = await fetchWithTimeout(url, { headers: headers || {} });
    if (!response.ok) {
        throw new Error('HTTP ' + response.status + ' for ' + url);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    await fsp.mkdir(path.dirname(destination), { recursive: true });
    await fsp.writeFile(destination, buffer);
    return buffer.length;
}

/**
 * Downloads Google Fonts stylesheets and every referenced font file so the
 * generated bundle never needs fonts.googleapis.com / fonts.gstatic.com.
 * If the network is unavailable the app still works with system fonts.
 */
async function vendorGoogleFonts() {
    const fontDir = path.join(OUT, 'vendor', 'fonts');
    const fileDir = path.join(fontDir, 'files');
    await fsp.mkdir(fileDir, { recursive: true });

    let combinedCss = '';
    for (const url of GOOGLE_FONT_CSS) {
        try {
            const response = await fetchWithTimeout(url, {
                headers: { 'User-Agent': CHROME_UA }
            });
            if (!response.ok) {
                throw new Error('HTTP ' + response.status);
            }
            combinedCss += '\n/* ' + url + ' */\n' + (await response.text());
        } catch (error) {
            warn('Could not download font stylesheet (' + error.message + '); using system fonts.');
        }
    }

    if (!combinedCss.trim()) {
        await fsp.writeFile(path.join(fontDir, 'fonts.css'), '/* Offline build: system fonts are used. */\n');
        return;
    }

    const remoteUrls = new Set();
    const urlPattern = /url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g;
    let match;
    while ((match = urlPattern.exec(combinedCss)) !== null) {
        remoteUrls.add(match[1]);
    }

    const localNames = new Map();
    for (const remote of remoteUrls) {
        const parsed = new URL(remote);
        const extension = path.extname(parsed.pathname) || '.woff2';
        const base = path.basename(parsed.pathname).replace(/[^a-zA-Z0-9._-]/g, '_');
        const hash = crypto.createHash('sha1').update(remote).digest('hex').slice(0, 8);
        const localName = 'files/' + hash + '-' + base + extension;
        localNames.set(remote, localName);
        try {
            await download(remote, path.join(fontDir, localName), { 'User-Agent': CHROME_UA });
        } catch (error) {
            warn('Could not download font file ' + base + ': ' + error.message);
        }
    }

    const localCss = combinedCss.replace(urlPattern, function (full, remote) {
        const local = localNames.get(remote);
        return local ? 'url(' + local + ')' : full;
    });

    await fsp.writeFile(path.join(fontDir, 'fonts.css'), localCss);
    log('Vendored ' + localNames.size + ' font files.');
}

function rewriteIndexHtml(html) {
    // Remove Google Fonts preconnects, stylesheet links and @import statements.
    html = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/gi, '');
    html = html.replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/gi, '');
    html = html.replace(/@import\s+url\(['"]https:\/\/fonts\.googleapis\.com[^'"]*['"]\)\s*;?/gi, '');

    // Belt-and-braces: make sure any remaining CDN references point to files
    // that are bundled in the output folder.
    html = html.replace(
        /<link[^>]*cdn\.jsdelivr\.net[^>]*bootstrap-icons[^>]*>/gi,
        '<link href="assets/css/bootstrap-icons.css" rel="stylesheet"/>'
    );
    html = html.replace(
        /<script[^>]*cdn\.jsdelivr\.net[^>]*chart\.js[^>]*>\s*<\/script>/gi,
        '<script src="assets/js/chart.js"></script>'
    );

    // Service workers are unnecessary and unreliable inside APK/EXE wrappers.
    html = html.replace(/<script[^>]*pwa-register\.js[^>]*>\s*<\/script>\s*/gi, '');

    // Attach the locally hosted fonts.
    if (!/vendor\/fonts\/fonts\.css/.test(html)) {
        html = html.replace('</head>', '    <link href="vendor/fonts/fonts.css" rel="stylesheet"/>\n</head>');
    }

    return html;
}

async function writeVersionFile() {
    const payload = {
        version: Math.floor(Date.now() / 1000),
        appVersion: APP_VERSION,
        builtAt: BUILT_AT,
        offline: true
    };
    await fsp.writeFile(path.join(OUT, 'version.json'), JSON.stringify(payload, null, 2) + '\n');
    await fsp.writeFile(
        path.join(OUT, 'BUILD-INFO.txt'),
        'Zakat Manager offline bundle\n' +
        'Version: ' + APP_VERSION + '\n' +
        'Built: ' + BUILT_AT + '\n' +
        'Contains: app shell, Chart.js, Bootstrap Icons fonts, web fonts, price history\n'
    );
    await fsp.writeFile(
        path.join(OUT, 'index.html'),
        rewriteIndexHtml(await fsp.readFile(path.join(ROOT, 'index.html'), 'utf8'))
    );
}

async function main() {
    log('Output: ' + OUT);
    log('Version: ' + APP_VERSION);

    await fsp.rm(OUT, { recursive: true, force: true });
    await fsp.mkdir(OUT, { recursive: true });

    for (const file of FILES_TO_COPY) {
        await copyFile(file);
    }
    for (const dir of DIRS_TO_COPY) {
        await copyDir(dir);
    }

    // Root launcher icons referenced by manifest.json.
    for (const entry of await fsp.readdir(ROOT, { withFileTypes: true })) {
        if (entry.isFile() && /^icon-\d+\.png$/i.test(entry.name)) {
            await copyFile(entry.name);
        }
    }

    // Version metadata + rewritten index.html.
    await writeVersionFile();

    // Fully offline fonts.
    try {
        await vendorGoogleFonts();
    } catch (error) {
        warn('Font vendoring failed: ' + error.message);
    }

    // Safety net: report any external URLs that remain in the bundle.
    const indexHtml = await fsp.readFile(path.join(OUT, 'index.html'), 'utf8');
    const external = indexHtml.match(/https?:\/\/[^"' )<>]+/g) || [];
    const externalReferences = external.filter((url) => {
        return !/w3\.org|schema\.org|aladhan\.com|akhuwat|edhi|saylaniwelfare|shaukatkhanum/i.test(url);
    });

    let fileCount = 0;
    let totalBytes = 0;
    async function measure(dir) {
        for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                await measure(full);
            } else {
                fileCount++;
                totalBytes += (await fsp.stat(full)).size;
            }
        }
    }
    await measure(OUT);

    log('Created ' + fileCount + ' files (' + (totalBytes / 1024 / 1024).toFixed(2) + ' MB).');
    if (externalReferences.length) {
        log('Remaining external references (links only, not required): ' +
            Array.from(new Set(externalReferences)).join(', '));
    }
    log('Offline bundle ready.');
}

main().catch((error) => {
    console.error('[build-web] FATAL: ' + error.stack);
    process.exit(1);
});
