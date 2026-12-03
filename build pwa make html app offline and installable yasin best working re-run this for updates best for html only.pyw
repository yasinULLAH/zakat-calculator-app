import os
import json
import re
import hashlib
from PIL import Image
from bs4 import BeautifulSoup

SOURCE_LOGO_PATH = r"logo.png"
PROJECT_DIR = os.path.dirname(os.path.abspath(__file__))
APP_NAME = "My Web App"
SHORT_NAME = "WebApp"
APP_DESCRIPTION = "A description of the web application."
BACKGROUND_COLOR = "#ffffff"
THEME_COLOR = "#007bff"
VERSION = "1.0.9"

def get_file_hash(path):
    hasher = hashlib.md5()
    try:
        with open(path, 'rb') as f:
            buf = f.read()
            hasher.update(buf)
        return hasher.hexdigest()
    except Exception as e:
        print(f"   ❌ Could not hash file {os.path.basename(path)}: {e}")
        return None

def generate_favicon(source_path, output_dir):
    print("--- 1A. Generating favicon.ico ---")
    favicon_path = os.path.join(output_dir, "favicon.ico")
    try:
        with Image.open(source_path) as logo:
            logo = logo.convert("RGBA")
            logo.thumbnail((64, 64))  # Standard favicon size
            logo.save(favicon_path, format="ICO", sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
        print(f"✅ Created: favicon.ico")
        file_hash = get_file_hash(favicon_path)
        return {"url": "favicon.ico", "revision": file_hash} if file_hash else None
    except Exception as e:
        print(f"❌ Error generating favicon.ico: {e}")
        return None

def generate_pwa_icons(source_path, output_dir):
    print("--- 1. Generating PWA Icons ---")
    if not os.path.exists(source_path):
        print(f"❌ Error: Source logo not found at '{source_path}'.")
        return [], []
    icon_sizes = [72, 96, 128, 144, 152, 192, 384, 512]
    generated_icons = []
    icon_metadata = []
    try:
        with Image.open(source_path) as logo:
            logo = logo.convert("RGBA")
            for size in icon_sizes:
                filename = f"icon-{size}.png"
                output_path = os.path.join(output_dir, filename)
                canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
                logo_copy = logo.copy()
                logo_copy.thumbnail((size, size))
                left = (size - logo_copy.width) // 2
                top = (size - logo_copy.height) // 2
                canvas.paste(logo_copy, (left, top))
                canvas.save(output_path, "PNG")
                print(f"✅ Created: {filename}")
                file_hash = get_file_hash(output_path)
                if file_hash:
                    generated_icons.append({"url": filename, "revision": file_hash})
                icon_metadata.append({"src": filename, "sizes": f"{size}x{size}", "type": "image/png"})
        return generated_icons, icon_metadata
    except Exception as e:
        print(f"❌ Error generating icons: {e}")
        return [], []

# Folders that must never be scanned or rewritten when the builder runs.
# The service worker has its own explicit precache list, so hashing every file
# (and walking node_modules / legacy databases / build output) is unnecessary.
SKIP_DIRS = {
    ".git", ".github", ".freebuff",
    "node_modules", "dist", "web-dist", "release-assets",
    "build", "mobile", "desktop", "public", "scripts", "tools",
    "data", "legacy", "zakat-calculator-app", "assets"
}

def discover_assets(project_dir, generated_icons):
    print("\n--- 2. Discovering HTML entry points ---")
    html_files = []
    for root, dirs, files in os.walk(project_dir):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith('.')]
        for file in files:
            if file.endswith(".html"):
                html_files.append(os.path.join(root, file))
    if not html_files:
        print("❌ Error: No HTML files found.")
        return [], []
    print(f"✅ Found {len(html_files)} HTML file(s).")
    return [], html_files

def create_manifest(output_dir, icon_metadata, html_files):
    print("\n--- 3. Creating manifest.json ---")
    start_url, app_title_from_html = "index.html", None
    potential_mains = [f for f in html_files if "index.html" in f.lower()] or html_files
    if not potential_mains:
        print("❌ Error: No suitable start file (like index.html) found.")
        return
    start_file_path = potential_mains[0]
    start_url = os.path.relpath(start_file_path, output_dir).replace("\\", "/")
    try:
        with open(start_file_path, 'r', encoding='utf-8', errors='ignore') as f:
            soup = BeautifulSoup(f.read(), 'html.parser')
            if soup.title and soup.title.string:
                app_title_from_html = soup.title.string.strip()
                print(f"✅ Detected App Title: '{app_title_from_html}'")
    except Exception as e:
        print(f"⚠️ Could not read title from HTML: {e}")
    manifest = {
        "name": app_title_from_html or APP_NAME,
        "short_name": app_title_from_html or SHORT_NAME,
        "description": APP_DESCRIPTION,
        "start_url": start_url,
        "display": "standalone",
        "background_color": BACKGROUND_COLOR,
        "theme_color": THEME_COLOR,
        "orientation": "portrait-primary",
        "icons": icon_metadata
    }
    with open(os.path.join(output_dir, "manifest.json"), 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=2)
    print(f"✅ Created: manifest.json")

def create_service_worker(output_dir, precache_list):
    print("\n--- 4. Service Worker ---")
    sw_path = os.path.join(output_dir, "sw.js")
    if os.path.exists(sw_path):
        # sw.js is hand-maintained: it has an explicit precache list, a
        # versioned cache and network-first navigation/asset updates.
        # Regenerating it here caused the old cached-forever behaviour.
        print("✅ Keeping the maintained sw.js.")
        return
    print("⚠️ sw.js is missing; no service worker was generated.")

def create_pwa_register(output_dir):
    """Create the external pwa-register.js file only when it is missing.

    The maintained file registers the versioned service worker, activates
    updates and reloads at most once per minute, so it cannot refresh-loop.
    """
    print("\n--- 5A. Service Worker registration ---")
    register_path = os.path.join(output_dir, "pwa-register.js")
    if os.path.exists(register_path):
        print("✅ Keeping the maintained pwa-register.js.")
        return
    register_content = """\
// Minimal safe registration used only if pwa-register.js is missing.
(function () {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('./sw.js').then(function (registration) {
      if (registration.waiting) {
        registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
    }).catch(function () {});
  });
})();
"""
    with open(os.path.join(output_dir, "pwa-register.js"), 'w', encoding='utf-8') as f:
        f.write(register_content)
    print("✅ Created a minimal pwa-register.js.")

def update_html_files(html_files):
    print("\n--- 5B. Updating HTML Files ---")
    import time
    version_data = {"version": int(time.time())}
    with open(os.path.join(PROJECT_DIR, "version.json"), 'w', encoding='utf-8') as f:
        json.dump(version_data, f)
        
    manifest_link_str = '<link rel="manifest" href="manifest.json">'
    favicon_link_str = '<link rel="icon" type="image/x-icon" href="favicon.ico">'
    sw_script_tag = '<script type="module" src="./pwa-register.js"></script>'
    for html_path in html_files:
        try:
            with open(html_path, 'r+', encoding='utf-8', errors='ignore') as f:
                content = f.read()

                # Re-serialising a 120 KB page on every run produced huge noisy
                # diffs. If everything is already wired up, leave the file
                # byte-for-byte untouched.
                has_manifest = 'rel="manifest"' in content or "rel='manifest'" in content
                has_icon = 'rel="icon"' in content or "rel='icon'" in content
                has_register = 'pwa-register.js' in content
                if has_manifest and has_icon and has_register:
                    print(f"   - {os.path.basename(html_path)} is already up to date.")
                    continue

                soup = BeautifulSoup(content, 'html.parser')

                # Remove any old inline workbox/sw registration scripts
                for s in soup.find_all("script"):
                    if "workbox-window" in s.text or "navigator.serviceWorker" in s.text:
                        s.decompose()
                # Also remove any old pwa-register.js script tags to avoid duplicates
                for s in soup.find_all("script", src=True):
                    if "pwa-register" in (s.get("src") or ""):
                        s.decompose()

                # Add external script reference before </body>
                soup.body.append(BeautifulSoup(sw_script_tag, 'html.parser'))

                if not soup.head.find('link', {'rel': 'manifest'}):
                    soup.head.append(BeautifulSoup(manifest_link_str, 'html.parser'))
                if not soup.head.find('link', {'rel': 'icon'}):
                    soup.head.append(BeautifulSoup(favicon_link_str, 'html.parser'))

                f.seek(0)
                f.write(str(soup))
                f.truncate()
                print(f"   - Injected script references & links into {os.path.basename(html_path)}")
        except Exception as e:
            print(f"   ❌ Could not update {os.path.basename(html_path)}: {e}")
    print("✅ HTML files updated.")

if __name__ == "__main__":
    print(f"🚀 Starting PWA Build Script [v{VERSION}]...")
    offline_page_path = os.path.join(PROJECT_DIR, 'offline.html')
    if not os.path.exists(offline_page_path):
        with open(offline_page_path, 'w', encoding='utf-8') as f:
            f.write("<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"UTF-8\"><title>Offline</title></head><body><h1>You are offline.</h1></body></html>")
        print("✅ Created 'offline.html'.")

    favicon_entry = generate_favicon(SOURCE_LOGO_PATH, PROJECT_DIR)
    generated_icons, icon_metadata = generate_pwa_icons(SOURCE_LOGO_PATH, PROJECT_DIR)

    precache_list, html_files = discover_assets(PROJECT_DIR, generated_icons + ([favicon_entry] if favicon_entry else []))
    
    if html_files:
        create_manifest(PROJECT_DIR, icon_metadata, html_files)
        create_service_worker(PROJECT_DIR, precache_list)
        create_pwa_register(PROJECT_DIR)
        update_html_files(html_files)
        print(f"\n🎉 PWA setup is complete!")
    else:
        print("\n❌ Script stopped: No HTML files were found.")
