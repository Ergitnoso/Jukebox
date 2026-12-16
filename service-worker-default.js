/* =========================================================================
 * JUKEBOX DEFAULT SERVICE WORKER
 * Scope: /Jukebox/
 * - Manages Jukebox Mobile (/Jukebox/mobile) offline shell & player versions
 * - Downloads web/index.html + web/assets/* atomically by GitHub commit SHA
 * - Serves player assets exclusively from local Cache Storage (/Jukebox/mobile-app/)
 * - Isolates player storage (localStorage, sessionStorage, IndexedDB) under jb_default:
 * - Never interferes with existing pages (/, /news, /labs, /download, /demo)
 * ========================================================================= */

'use strict';

const BASE_PATH = '/Jukebox';
const MOBILE_PATH = `${BASE_PATH}/mobile`;
const MOBILE_HTML_PATH = `${BASE_PATH}/mobile.html`;
const PLAYER_VIRTUAL_PREFIX = `${BASE_PATH}/mobile-app/`;
const MANIFEST_PATH = `${BASE_PATH}/manifest-default.json`;
const ICON_PATH = `${BASE_PATH}/assets/favicons/default.svg`;

const SHELL_CACHE = 'jukebox-default-shell-v1';
const META_CACHE = 'jukebox-default-meta-v1';
const META_KEY = `${BASE_PATH}/__jukebox_default_meta__`;
const PLAYER_CACHE_PREFIX = 'jukebox-default-player-';
const STORAGE_PREFIX = 'jb_default:';

const GITHUB_OWNER = 'Ergitnoso';
const GITHUB_REPO = 'Jukebox';
const GITHUB_BRANCH = 'master';
const UPDATE_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes between automatic background checks

const SHELL_ASSETS = [
  MOBILE_PATH,
  MANIFEST_PATH,
  ICON_PATH,
  `${BASE_PATH}/assets/favicons/default-192.png`,
  `${BASE_PATH}/assets/favicons/default-512.png`
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

let activeUpdatePromise = null;

function getMimeType(filePath) {
  const idx = filePath.lastIndexOf('.');
  if (idx === -1) return 'application/octet-stream';
  const ext = filePath.slice(idx).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

function playerCacheName(sha) {
  return `${PLAYER_CACHE_PREFIX}${sha}`;
}

async function readMeta() {
  try {
    const cache = await caches.open(META_CACHE);
    const res = await cache.match(META_KEY);
    if (!res) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

async function writeMeta(meta) {
  const cache = await caches.open(META_CACHE);
  const res = new Response(JSON.stringify(meta), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
  await cache.put(META_KEY, res);
}

async function verifyPlayerCache(sha, expectedCount) {
  if (!sha) return false;
  try {
    const cacheName = playerCacheName(sha);
    const hasCache = await caches.has(cacheName);
    if (!hasCache) return false;
    const cache = await caches.open(cacheName);
    const indexMatch = await cache.match(`${PLAYER_VIRTUAL_PREFIX}index.html`);
    if (!indexMatch) return false;
    if (typeof expectedCount === 'number' && expectedCount > 0) {
      const keys = await cache.keys();
      if (keys.length < expectedCount) return false;
    }
    return true;
  } catch (_) {
    return false;
  }
}

async function purgeOldPlayerCaches(keepSha) {
  const names = await caches.keys();
  const keepName = keepSha ? playerCacheName(keepSha) : null;
  await Promise.all(
    names
      .filter((name) => name.startsWith(PLAYER_CACHE_PREFIX) && name !== keepName)
      .map((name) => caches.delete(name))
  );
}

function buildStorageIsolationScript() {
  return `
<script>
(function () {
  var PREFIX = ${JSON.stringify(STORAGE_PREFIX)};
  function wrapStorage(propName) {
    try {
      var real = window[propName];
      if (!real) return;
      function prefixedKeys() {
        var out = [];
        for (var i = 0; i < real.length; i++) {
          var k = real.key(i);
          if (k && k.indexOf(PREFIX) === 0) out.push(k.slice(PREFIX.length));
        }
        return out;
      }
      var api = {
        getItem: function (k) { return real.getItem(PREFIX + String(k)); },
        setItem: function (k, v) { real.setItem(PREFIX + String(k), String(v)); },
        removeItem: function (k) { real.removeItem(PREFIX + String(k)); },
        clear: function () {
          var keys = prefixedKeys();
          for (var i = 0; i < keys.length; i++) real.removeItem(PREFIX + keys[i]);
        },
        key: function (i) {
          var keys = prefixedKeys();
          return i >= 0 && i < keys.length ? keys[i] : null;
        }
      };
      var proxy = new Proxy(api, {
        get: function (target, prop) {
          if (prop === 'length') return prefixedKeys().length;
          if (prop in target) return typeof target[prop] === 'function' ? target[prop].bind(target) : target[prop];
          return real.getItem(PREFIX + String(prop));
        },
        set: function (target, prop, value) {
          if (prop in target) return false;
          real.setItem(PREFIX + String(prop), String(value));
          return true;
        },
        deleteProperty: function (target, prop) {
          real.removeItem(PREFIX + String(prop));
          return true;
        },
        has: function (target, prop) {
          return prop in target || real.getItem(PREFIX + String(prop)) !== null;
        },
        ownKeys: function () {
          return prefixedKeys();
        },
        getOwnPropertyDescriptor: function (target, prop) {
          var val = real.getItem(PREFIX + String(prop));
          if (val === null) return undefined;
          return { enumerable: true, configurable: true, writable: true, value: val };
        }
      });
      Object.defineProperty(window, propName, {
        configurable: true,
        enumerable: true,
        get: function () { return proxy; }
      });
    } catch (_) {}
  }
  wrapStorage('localStorage');
  wrapStorage('sessionStorage');

  try {
    if (window.indexedDB) {
      var idb = window.indexedDB;
      var origOpen = idb.open.bind(idb);
      var origDelete = idb.deleteDatabase.bind(idb);
      idb.open = function (name, version) {
        var scoped = PREFIX + String(name);
        return arguments.length > 1 ? origOpen(scoped, version) : origOpen(scoped);
      };
      idb.deleteDatabase = function (name) {
        return origDelete(PREFIX + String(name));
      };
      if (typeof idb.databases === 'function') {
        var origDatabases = idb.databases.bind(idb);
        idb.databases = function () {
          return origDatabases().then(function (list) {
            return list
              .filter(function (d) { return d && typeof d.name === 'string' && d.name.indexOf(PREFIX) === 0; })
              .map(function (d) { return { name: d.name.slice(PREFIX.length), version: d.version }; });
          });
        };
      }
    }
  } catch (_) {}
})();
</script>`;
}

function preparePlayerHtml(rawHtml, sha) {
  let html = rawHtml;

  // Remove any existing <base> tag to avoid conflicts
  html = html.replace(/<base\b[^>]*>/gi, '');

  const injectedHead = [
    `<base href="${PLAYER_VIRTUAL_PREFIX}">`,
    `<meta name="theme-color" content="#07080d">`,
    `<link rel="manifest" href="${MANIFEST_PATH}">`,
    `<link rel="icon" type="image/svg+xml" href="${ICON_PATH}">`,
    buildStorageIsolationScript()
  ].join('\n  ');

  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1>\n  ${injectedHead}`);
  } else {
    html = `${injectedHead}\n${html}`;
  }

  // Inject lightweight SW registration + non-intrusive update notification
  const bridgeScript = `
<script>
(function () {
  if (!('serviceWorker' in navigator)) return;
  window.__JUKEBOX_MOBILE_SHA__ = ${JSON.stringify(sha)};
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('${BASE_PATH}/service-worker-default.js', { scope: '${BASE_PATH}/' })
      .then(function (reg) {
        var target = reg.active || navigator.serviceWorker.controller;
        if (target) {
          target.postMessage({ type: 'CHECK_UPDATE', background: true });
        }
      })
      .catch(function () {});
  });
  navigator.serviceWorker.addEventListener('message', function (event) {
    var msg = event.data;
    if (!msg || msg.type !== 'SW_STATUS') return;
    if (msg.status === 'updated' && msg.sha && msg.sha !== window.__JUKEBOX_MOBILE_SHA__) {
      if (document.getElementById('jb-pwa-update-toast')) return;
      var toast = document.createElement('div');
      toast.id = 'jb-pwa-update-toast';
      toast.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:99999;background:#0b0c14;border:1px solid #00f3ff;color:#f1f5f9;padding:10px 14px;border-radius:12px;font-family:sans-serif;font-size:12px;display:flex;align-items:center;gap:10px;box-shadow:0 8px 25px rgba(0,0,0,0.6);';
      var text = document.createElement('span');
      text.textContent = 'New version of Jukebox ready';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Update';
      btn.style.cssText = 'background:#00f3ff;color:#07080d;border:none;border-radius:8px;padding:5px 10px;font-weight:700;cursor:pointer;font-size:11px;';
      btn.onclick = function () { window.location.reload(); };
      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.textContent = '×';
      closeBtn.style.cssText = 'background:transparent;color:#94a3b8;border:none;font-size:16px;cursor:pointer;padding:0 4px;';
      closeBtn.onclick = function () { toast.remove(); };
      toast.appendChild(text);
      toast.appendChild(btn);
      toast.appendChild(closeBtn);
      document.body.appendChild(toast);
    }
  });
})();
</script>`;

  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, `${bridgeScript}\n</body>`);
  } else {
    html += bridgeScript;
  }

  return html;
}

async function broadcastStatus(payload) {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage({ type: 'SW_STATUS', ...payload });
  }
}

async function fetchLatestMasterSha() {
  const res = await fetch(
    `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/commits/${GITHUB_BRANCH}`,
    {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github.v3+json' }
    }
  );
  if (!res.ok) {
    throw new Error(`GitHub API commits HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!data || typeof data.sha !== 'string' || !data.sha.trim()) {
    throw new Error('Could not retrieve the latest commit SHA.');
  }
  return data.sha.trim();
}

async function fetchRepoTreeFiles(sha) {
  const res = await fetch(
    `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/git/trees/${sha}?recursive=1`,
    {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github.v3+json' }
    }
  );
  if (!res.ok) {
    throw new Error(`GitHub API tree HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!data || !Array.isArray(data.tree)) {
    throw new Error('Invalid file tree returned by GitHub API.');
  }
  const files = data.tree
    .filter((item) => item.type === 'blob' && (item.path === 'web/index.html' || item.path.startsWith('web/assets/')))
    .map((item) => item.path);

  if (!files.includes('web/index.html') || files.length < 2) {
    throw new Error('Missing required files in web/ of the repository.');
  }
  return files;
}

async function runCheckAndUpdate({ force = false, background = false } = {}) {
  const existingMeta = await readMeta();
  const hasValidExisting = existingMeta && await verifyPlayerCache(existingMeta.activeSha, existingMeta.fileCount);

  if (background && hasValidExisting && existingMeta.checkedAt) {
    if (Date.now() - existingMeta.checkedAt < UPDATE_COOLDOWN_MS) {
      return { status: 'up-to-date', sha: existingMeta.activeSha, fileCount: existingMeta.fileCount };
    }
  }

  await broadcastStatus({
    status: 'checking',
    background,
    activeSha: hasValidExisting ? existingMeta.activeSha : null
  });

  let latestSha;
  try {
    latestSha = await fetchLatestMasterSha();
  } catch (err) {
    await broadcastStatus({
      status: 'error',
      background,
      activeSha: hasValidExisting ? existingMeta.activeSha : null,
      message: err.message
    });
    return { status: 'error', error: err.message, activeSha: hasValidExisting ? existingMeta.activeSha : null };
  }

  if (!force && hasValidExisting && existingMeta.activeSha === latestSha) {
    await writeMeta({ ...existingMeta, checkedAt: Date.now() });
    await broadcastStatus({
      status: 'up-to-date',
      background,
      sha: latestSha,
      fileCount: existingMeta.fileCount
    });
    return { status: 'up-to-date', sha: latestSha, fileCount: existingMeta.fileCount };
  }

  // Start atomic download for latestSha
  const newCacheName = playerCacheName(latestSha);
  try {
    const files = await fetchRepoTreeFiles(latestSha);
    await caches.delete(newCacheName);
    const cache = await caches.open(newCacheName);

    const total = files.length;
    let completed = 0;

    await broadcastStatus({
      status: 'downloading',
      background,
      sha: latestSha,
      completed,
      total
    });

    const CONCURRENCY = 6;
    for (let i = 0; i < files.length; i += CONCURRENCY) {
      const batch = files.slice(i, i + CONCURRENCY);
      await Promise.all(
        batch.map(async (repoPath) => {
          const rawUrl = `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/${latestSha}/${repoPath}`;
          const res = await fetch(rawUrl, { cache: 'no-store' });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} error while downloading ${repoPath}`);
          }

          const relPath = repoPath.slice('web/'.length); // 'index.html' or 'assets/...'
          const cacheUrl = `${PLAYER_VIRTUAL_PREFIX}${relPath}`;
          const mime = getMimeType(relPath);

          if (relPath === 'index.html') {
            const rawHtml = await res.text();
            if (!rawHtml.trim()) {
              throw new Error('web/index.html is empty.');
            }
            const prepared = preparePlayerHtml(rawHtml, latestSha);
            await cache.put(
              cacheUrl,
              new Response(prepared, {
                status: 200,
                headers: { 'Content-Type': mime }
              })
            );
          } else {
            const buf = await res.arrayBuffer();
            if (buf.byteLength === 0 && relPath.endsWith('.js')) {
              throw new Error(`Empty file: ${repoPath}`);
            }
            await cache.put(
              cacheUrl,
              new Response(buf, {
                status: 200,
                headers: { 'Content-Type': mime }
              })
            );
          }

          completed += 1;
          await broadcastStatus({
            status: 'downloading',
            background,
            sha: latestSha,
            completed,
            total
          });
        })
      );
    }

    // Verify integrity of the newly populated cache before activating
    const isComplete = await verifyPlayerCache(latestSha, total);
    if (!isComplete) {
      throw new Error('Download integrity verification failed.');
    }

    // Atomically activate new version
    await writeMeta({
      activeSha: latestSha,
      updatedAt: new Date().toISOString(),
      checkedAt: Date.now(),
      fileCount: total,
      files: files.map((p) => p.slice('web/'.length))
    });

    // Clean up older player caches only AFTER activation succeeded
    await purgeOldPlayerCaches(latestSha);

    const statusEvent = hasValidExisting ? 'updated' : 'ready';
    await broadcastStatus({
      status: statusEvent,
      background,
      sha: latestSha,
      fileCount: total
    });

    return { status: statusEvent, sha: latestSha, fileCount: total };
  } catch (err) {
    // Rollback incomplete cache; preserve previous working version
    await caches.delete(newCacheName).catch(() => {});
    await broadcastStatus({
      status: 'error',
      background,
      activeSha: hasValidExisting ? existingMeta.activeSha : null,
      message: err.message
    });
    return {
      status: 'error',
      error: err.message,
      activeSha: hasValidExisting ? existingMeta.activeSha : null
    };
  }
}

function checkAndUpdate(options) {
  if (!activeUpdatePromise) {
    activeUpdatePromise = runCheckAndUpdate(options).finally(() => {
      activeUpdatePromise = null;
    });
  }
  return activeUpdatePromise;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      Promise.all(
        SHELL_ASSETS.map((assetUrl) =>
          fetch(assetUrl, { cache: 'no-store' })
            .then((res) => {
              if (res.ok) return cache.put(assetUrl, res);
            })
            .catch(() => {})
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'CHECK_UPDATE') {
    event.waitUntil(checkAndUpdate({ force: Boolean(msg.force), background: Boolean(msg.background) }));
  } else if (msg.type === 'GET_STATUS') {
    event.waitUntil(
      (async () => {
        const meta = await readMeta();
        const valid = meta && await verifyPlayerCache(meta.activeSha, meta.fileCount);
        const target = event.source;
        if (target && typeof target.postMessage === 'function') {
          target.postMessage({
            type: 'SW_STATUS',
            status: 'info',
            activeSha: valid ? meta.activeSha : null,
            updatedAt: valid ? meta.updatedAt : null,
            fileCount: valid ? meta.fileCount : 0
          });
        }
      })()
    );
  }
});

async function handleShellRequest(request, url) {
  const shellCache = await caches.open(SHELL_CACHE);
  const canonicalKey = url.pathname === MOBILE_HTML_PATH ? MOBILE_PATH : url.pathname;
  try {
    const netRes = await fetch(request);
    if (netRes && netRes.ok) {
      await shellCache.put(canonicalKey, netRes.clone());
    }
    return netRes;
  } catch (_) {
    const cached = await shellCache.match(canonicalKey);
    if (cached) return cached;
    return new Response('Jukebox Mobile is offline and has not been cached yet.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

async function handleMobileRoute(request, url) {
  const wantsManager = url.searchParams.get('manage') === '1' || url.searchParams.get('shell') === '1';
  if (!wantsManager) {
    const meta = await readMeta();
    if (meta && meta.activeSha) {
      const valid = await verifyPlayerCache(meta.activeSha, meta.fileCount);
      if (valid) {
        const playerCache = await caches.open(playerCacheName(meta.activeSha));
        const cachedIndex = await playerCache.match(`${PLAYER_VIRTUAL_PREFIX}index.html`);
        if (cachedIndex) {
          return cachedIndex;
        }
      }
    }
  }
  return handleShellRequest(request, url);
}

async function handleVirtualPlayerAsset(url) {
  const meta = await readMeta();
  if (!meta || !meta.activeSha) {
    return new Response('No version of Jukebox Mobile has been downloaded.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }

  const cache = await caches.open(playerCacheName(meta.activeSha));
  const cleanUrl = `${url.origin}${url.pathname}`;
  const match = await cache.match(cleanUrl);
  if (match) {
    return match;
  }

  return new Response('Resource not found in the local Jukebox Mobile cache.', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 1. Virtual player assets (/Jukebox/mobile-app/*) -> strictly local Cache Storage
  if (url.pathname.startsWith(PLAYER_VIRTUAL_PREFIX)) {
    event.respondWith(handleVirtualPlayerAsset(url));
    return;
  }

  // 2. Jukebox Mobile entry (/Jukebox/mobile or /Jukebox/mobile.html)
  if (url.pathname === MOBILE_PATH || url.pathname === MOBILE_HTML_PATH) {
    event.respondWith(handleMobileRoute(req, url));
    return;
  }

  // 3. Shared PWA manifest & icon -> network-first with SHELL_CACHE fallback
  if (url.pathname === MANIFEST_PATH || url.pathname === ICON_PATH) {
    event.respondWith(handleShellRequest(req, url));
    return;
  }

  // 4. All other routes (/, /news, /labs, /download, /demo, /assets/*, /main.js)
  // Do NOT intercept: preserve exact normal site behavior.
});