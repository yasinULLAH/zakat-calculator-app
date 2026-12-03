#!/usr/bin/env node
/*
 * android-setup.js
 * ---------------------------------------------------------------------------
 * Run after `npx cap add android` (and before `npx cap sync android`).
 *
 * It makes the generated Capacitor project feel like a native offline app:
 *   - full-screen immersive UI (status + navigation bars hidden)
 *   - app name / version / build number
 *   - high quality launcher icons generated from the app icon
 *   - branded green splash screen
 * ---------------------------------------------------------------------------
 */
'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

const MOBILE_DIR = process.cwd();
const ANDROID_DIR = path.join(MOBILE_DIR, 'android');
const RES_DIR = path.join(ANDROID_DIR, 'app', 'src', 'main', 'res');
const CONFIG = JSON.parse(fs.readFileSync(path.join(MOBILE_DIR, 'capacitor.config.json'), 'utf8'));

const APP_VERSION = process.env.APP_VERSION || '1.0.0';
const VERSION_CODE = parseInt(process.env.ANDROID_VERSION_CODE || '1', 10);

const ICON_SOURCE_CANDIDATES = [
    path.join(MOBILE_DIR, 'www', 'icons', 'icon-512x512.png'),
    path.join(MOBILE_DIR, 'www', 'icon-512.png'),
    path.join(MOBILE_DIR, '..', 'icon-512.png')
];

const DENSITIES = {
    mdpi: 48,
    hdpi: 72,
    xhdpi: 96,
    xxhdpi: 144,
    xxxhdpi: 192
};

function log(message) {
    console.log('[android-setup] ' + message);
}

async function pathExists(target) {
    try {
        await fsp.access(target);
        return true;
    } catch (error) {
        return false;
    }
}

async function findIconSource() {
    for (const candidate of ICON_SOURCE_CANDIDATES) {
        if (await pathExists(candidate)) {
            return candidate;
        }
    }
    throw new Error('Could not find a launcher icon (icon-512.png).');
}

async function patchBuildGradle() {
    const buildGradle = path.join(ANDROID_DIR, 'app', 'build.gradle');
    let contents = await fsp.readFile(buildGradle, 'utf8');

    if (!/versionCode\s+\d+/.test(contents)) {
        throw new Error('versionCode not found in android/app/build.gradle');
    }
    contents = contents.replace(/versionCode\s+\d+/, 'versionCode ' + VERSION_CODE);
    contents = contents.replace(/versionName\s+["'][^"']*["']/, 'versionName "' + APP_VERSION + '"');

    await fsp.writeFile(buildGradle, contents);
    log('Set versionName=' + APP_VERSION + ', versionCode=' + VERSION_CODE + '.');
}

function mainActivitySource(packageName) {
    return `package ${packageName};

import android.os.Bundle;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

/**
 * Full-screen, offline Zakat Manager activity.
 * System bars are hidden in immersive-sticky mode so the web app owns the
 * entire screen on phones, tablets and foldables.
 */
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        hideSystemBars();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideSystemBars();
        }
    }

    private void hideSystemBars() {
        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller == null) {
            return;
        }
        controller.hide(WindowInsetsCompat.Type.systemBars());
        controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }
}
`;
}

async function writeMainActivity() {
    const javaRoot = path.join(ANDROID_DIR, 'app', 'src', 'main', 'java');
    let target = null;

    async function walk(dir) {
        for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                await walk(full);
            } else if (/^MainActivity\.java$/.test(entry.name)) {
                target = full;
            }
        }
    }
    await walk(javaRoot);

    if (!target) {
        const packagePath = CONFIG.appId.split('.').join(path.sep);
        target = path.join(javaRoot, packagePath, 'MainActivity.java');
    }

    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, mainActivitySource(CONFIG.appId));
    log('Installed immersive full-screen MainActivity: ' + path.relative(ANDROID_DIR, target));
}

async function generateLauncherIcons(iconSource) {
    // eslint-disable-next-line global-require
    const sharp = require(path.join(MOBILE_DIR, 'node_modules', 'sharp'));

    for (const [density, size] of Object.entries(DENSITIES)) {
        const dir = path.join(RES_DIR, 'mipmap-' + density);
        await fsp.mkdir(dir, { recursive: true });
        const buffer = await sharp(iconSource).resize(size, size, { fit: 'cover' }).png().toBuffer();
        await fsp.writeFile(path.join(dir, 'ic_launcher.png'), buffer);
        await fsp.writeFile(path.join(dir, 'ic_launcher_round.png'), buffer);
    }

    // Remove adaptive-icon XML so Android uses the crisp PNGs above.
    for (const adaptiveDir of ['mipmap-anydpi-v26', 'mipmap-anydpi']) {
        const dir = path.join(RES_DIR, adaptiveDir);
        if (await pathExists(dir)) {
            for (const entry of await fsp.readdir(dir)) {
                if (/^ic_launcher(_round)?\.xml$/i.test(entry)) {
                    await fsp.rm(path.join(dir, entry), { force: true });
                }
            }
        }
    }
    log('Generated launcher icons for ' + Object.keys(DENSITIES).length + ' densities.');
}

const SPLASH_SIZES = {
    'drawable': [480, 320],
    'drawable-land-mdpi': [480, 320],
    'drawable-land-hdpi': [800, 480],
    'drawable-land-xhdpi': [1280, 720],
    'drawable-land-xxhdpi': [1600, 960],
    'drawable-land-xxxhdpi': [1920, 1280],
    'drawable-port-mdpi': [320, 480],
    'drawable-port-hdpi': [480, 800],
    'drawable-port-xhdpi': [720, 1280],
    'drawable-port-xxhdpi': [960, 1600],
    'drawable-port-xxxhdpi': [1280, 1920]
};

async function generateSplashScreens(iconSource) {
    // eslint-disable-next-line global-require
    const sharp = require(path.join(MOBILE_DIR, 'node_modules', 'sharp'));

    async function buildSplash(width, height) {
        const logoSize = Math.max(96, Math.round(Math.min(width, height) * 0.24));
        const logo = await sharp(iconSource)
            .resize(logoSize, logoSize, {
                fit: 'contain',
                background: { r: 0, g: 0, b: 0, alpha: 0 }
            })
            .png()
            .toBuffer();

        return sharp({
            create: {
                width: width,
                height: height,
                channels: 4,
                background: { r: 0, g: 100, b: 0, alpha: 1 }
            }
        })
            .composite([{ input: logo, gravity: 'center' }])
            .png({ compressionLevel: 9 })
            .toBuffer();
    }

    const resEntries = await fsp.readdir(RES_DIR, { withFileTypes: true });
    let written = 0;
    for (const entry of resEntries) {
        if (!entry.isDirectory() || !/^drawable(-|$)/.test(entry.name)) {
            continue;
        }
        const splashPath = path.join(RES_DIR, entry.name, 'splash.png');
        if (!(await pathExists(splashPath))) {
            continue;
        }
        const size = SPLASH_SIZES[entry.name] || [1280, 1920];
        await fsp.writeFile(splashPath, await buildSplash(size[0], size[1]));
        written++;
    }
    if (written === 0) {
        const dir = path.join(RES_DIR, 'drawable');
        await fsp.mkdir(dir, { recursive: true });
        await fsp.writeFile(
            path.join(dir, 'splash.png'),
            await buildSplash(SPLASH_SIZES.drawable[0], SPLASH_SIZES.drawable[1])
        );
        written = 1;
    }
    log('Generated ' + written + ' splash screen asset(s).');
}

async function main() {
    if (!(await pathExists(ANDROID_DIR))) {
        throw new Error('android/ not found. Run `npx cap add android` first.');
    }
    const iconSource = await findIconSource();
    await patchBuildGradle();
    await writeMainActivity();
    await generateLauncherIcons(iconSource);
    await generateSplashScreens(iconSource);
    log('Android project is ready for a full-screen offline build.');
}

main().catch((error) => {
    console.error('[android-setup] FATAL: ' + error.stack);
    process.exit(1);
});
