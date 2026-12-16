// =========================================================================
// JUKEBOX SHARED LOGIC: NAVIGATION, LIVE JBT THEMES & GITHUB RELEASES API
// =========================================================================

(function () {
  'use strict';

  const GITHUB_REPO_URL = 'https://github.com/Ergitnoso/Jukebox';
  const GITHUB_ISSUES_URL = 'https://github.com/Ergitnoso/Jukebox/issues';
  const GITHUB_RELEASES_API = 'https://api.github.com/repos/Ergitnoso/Jukebox/releases';
  const CACHE_KEY = 'jukebox_github_releases_cache_v1';
  const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
  const THEME_STORAGE_KEY = 'jukebox_promo_theme';

  // -----------------------------------------------------------------------
  // 1. LIVE JBT THEME PRESETS
  // -----------------------------------------------------------------------
  const THEME_PRESETS = {
    default: {
      neonPink: '#ff2a85',
      neonCyan: '#00f3ff',
      neonAmber: '#ffb703',
      neonPurple: '#b5179e',
      chassisDark: '#0b0c14',
      chassisPanel: '#141625',
      bgBase: '#07080d',
      textPrimary: '#f1f5f9'
    },
    sunset: {
      neonPink: '#ff5e5b',
      neonCyan: '#ffbe0b',
      neonAmber: '#fb5607',
      neonPurple: '#8338ec',
      chassisDark: '#120b18',
      chassisPanel: '#1d1226',
      bgBase: '#09050d',
      textPrimary: '#fff8f0'
    },
    emerald: {
      neonPink: '#00f5d4',
      neonCyan: '#00bbf9',
      neonAmber: '#fee440',
      neonPurple: '#007f5f',
      chassisDark: '#071412',
      chassisPanel: '#0e211e',
      bgBase: '#040a09',
      textPrimary: '#ecfdf5'
    },
    gold: {
      neonPink: '#f59e0b',
      neonCyan: '#fde68a',
      neonAmber: '#fbbf24',
      neonPurple: '#b45309',
      chassisDark: '#14110b',
      chassisPanel: '#1f1a12',
      bgBase: '#0a0805',
      textPrimary: '#fef3c7'
    }
  };

  function hexToRgbTriplet(hex) {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `${r} ${g} ${b}`;
  }

  window.currentVisualizerColors = {
    cyan: THEME_PRESETS.default.neonCyan,
    purple: THEME_PRESETS.default.neonPurple,
    pink: THEME_PRESETS.default.neonPink
  };

  function applyPromoTheme(presetKey) {
    const key = THEME_PRESETS[presetKey] ? presetKey : 'default';
    const colors = THEME_PRESETS[key];
    Object.entries(colors).forEach(([token, val]) => {
      document.documentElement.style.setProperty(`--theme-${token}`, val);
      document.documentElement.style.setProperty(`--theme-${token}-rgb`, hexToRgbTriplet(val));
    });

    window.currentVisualizerColors = {
      cyan: colors.neonCyan,
      purple: colors.neonPurple,
      pink: colors.neonPink
    };

    try {
      localStorage.setItem(THEME_STORAGE_KEY, key);
    } catch (_) {
      // Ignore storage errors in restricted contexts
    }

    document.querySelectorAll('.theme-preset-btn').forEach((btn) => {
      const active = btn.dataset.preset === key;
      btn.className = active
        ? 'theme-preset-btn px-2.5 py-1 rounded-lg bg-neonPink/20 border border-neonPink text-white font-mono text-[11px] font-bold transition'
        : 'theme-preset-btn px-2.5 py-1 rounded-lg bg-white/5 border border-white/15 text-slate-300 hover:text-white font-mono text-[11px] transition';
    });
  }

  function initThemes() {
    let saved = 'default';
    try {
      saved = localStorage.getItem(THEME_STORAGE_KEY) || 'default';
    } catch (_) {
      saved = 'default';
    }
    applyPromoTheme(saved);

    document.querySelectorAll('.theme-preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => applyPromoTheme(btn.dataset.preset));
    });
  }

  // -----------------------------------------------------------------------
  // 2. MOBILE NAVIGATION & SLOGAN ROTATOR
  // -----------------------------------------------------------------------
  function initMobileNav() {
    const toggleBtn = document.getElementById('mobile-menu-btn');
    const mobileMenu = document.getElementById('mobile-menu');
    const toggleIcon = document.getElementById('mobile-menu-icon');

    if (!toggleBtn || !mobileMenu) return;

    toggleBtn.addEventListener('click', () => {
      const isHidden = mobileMenu.classList.contains('hidden');
      mobileMenu.classList.toggle('hidden', !isHidden);
      toggleBtn.setAttribute('aria-expanded', String(isHidden));
      if (toggleIcon) {
        toggleIcon.className = isHidden ? 'ph-bold ph-x text-xl' : 'ph-bold ph-list text-xl';
      }
    });
  }

  function initSloganRotator() {
    const sloganEl = document.getElementById('promo-slogan');
    if (!sloganEl) return;
    const PROMO_SLOGANS = [
      'FREE PLAY',
      'UP TO 2,600 DISCS',
      'HIGH FIDELITY',
      'DIGITAL SOUND',
      'ALWAYS PLAYING',
      '100% OPEN SOURCE'
    ];
    let sloganIdx = 0;
    setInterval(() => {
      sloganIdx = (sloganIdx + 1) % PROMO_SLOGANS.length;
      sloganEl.textContent = PROMO_SLOGANS[sloganIdx];
    }, 3200);
  }

  // -----------------------------------------------------------------------
  // 3. VERSION PARSING & STRICT COMPARATOR
  // -----------------------------------------------------------------------
  function parseVersion(tag) {
    const raw = String(tag || '').trim();
    const cleaned = raw.replace(/^v/i, '');
    const match = cleaned.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-(rc|build)\.?(\d+))?/i);

    if (!match) {
      return {
        raw,
        cleaned,
        major: 0,
        minor: 0,
        patch: 0,
        channelType: 'other',
        channelRank: 0,
        preNum: 0,
        isLabs: true
      };
    }

    const major = parseInt(match[1], 10) || 0;
    const minor = parseInt(match[2], 10) || 0;
    const patch = parseInt(match[3], 10) || 0;
    const preTag = match[4] ? match[4].toLowerCase() : null;
    const preNum = match[5] ? parseInt(match[5], 10) || 0 : 0;

    let channelType = 'stable';
    let channelRank = 3;
    if (preTag === 'rc') {
      channelType = 'rc';
      channelRank = 2;
    } else if (preTag === 'build') {
      channelType = 'build';
      channelRank = 1;
    } else if (cleaned.includes('-')) {
      channelType = 'other';
      channelRank = 0;
    }

    return {
      raw,
      cleaned,
      major,
      minor,
      patch,
      channelType,
      channelRank,
      preNum,
      isLabs: channelRank < 3
    };
  }

  /**
   * Descending comparator (newest / highest version first):
   * 1. Base numbers (Major.Minor.Patch) descending.
   * 2. Stable > rc > build for the same base numbers.
   * 3. Higher rc/build number first.
   */
  function compareVersionTagsDesc(tagA, tagB) {
    const a = parseVersion(tagA);
    const b = parseVersion(tagB);

    if (b.major !== a.major) return b.major - a.major;
    if (b.minor !== a.minor) return b.minor - a.minor;
    if (b.patch !== a.patch) return b.patch - a.patch;
    if (b.channelRank !== a.channelRank) return b.channelRank - a.channelRank;
    if (b.preNum !== a.preNum) return b.preNum - a.preNum;
    return 0;
  }

  function isLabsRelease(release) {
    const parsed = parseVersion(release.tag_name || release.name);
    if (parsed.isLabs) return true;
    return Boolean(release.prerelease);
  }

  // -----------------------------------------------------------------------
  // 4. GITHUB RELEASES FETCH
  // -----------------------------------------------------------------------

  async function fetchGitHubReleases() {
    // Check sessionStorage cache first
    try {
      const cachedRaw = sessionStorage.getItem(CACHE_KEY);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (cached && Array.isArray(cached.data) && Date.now() - cached.timestamp < CACHE_TTL_MS) {
          return { releases: cached.data, fromFallback: false };
        }
      }
    } catch (_) {
      // Ignore cache read error
    }

    try {
      const response = await fetch(`${GITHUB_RELEASES_API}?per_page=50`, {
        headers: {
          Accept: 'application/vnd.github+json'
        }
      });

      if (!response.ok) {
        throw new Error(`GitHub API responded with status ${response.status}`);
      }

      const data = await response.json();
      if (!Array.isArray(data) || data.length === 0) {
        throw new Error('Empty releases list returned from GitHub API');
      }

      const filtered = data.filter((r) => !r.draft);
      try {
        sessionStorage.setItem(
          CACHE_KEY,
          JSON.stringify({ timestamp: Date.now(), data: filtered })
        );
      } catch (_) {
        // Ignore cache write error
      }

      return { releases: filtered, fromFallback: false };
    } catch (err) {
      console.warn('[Jukebox] GitHub Releases API fallback active:', err.message);
      return { releases: FALLBACK_RELEASES, fromFallback: true, error: err.message };
    }
  }

  function getDownloadAsset(release) {
    if (!release) return null;
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const exeAsset = assets.find((a) => /\.exe$/i.test(a.name || ''));
    if (exeAsset) return exeAsset;
    const zipOrInstaller = assets.find((a) => /\.(msi|zip|msix|appx)$/i.test(a.name || ''));
    if (zipOrInstaller) return zipOrInstaller;
    if (assets.length > 0) return assets[0];
    return {
      name: `${release.tag_name || 'Release'} on GitHub`,
      browser_download_url: release.html_url || `${GITHUB_REPO_URL}/releases`
    };
  }

  function formatReleaseDate(isoString) {
    if (!isoString) return 'Unknown date';
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return 'Unknown date';
    return d.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  }

  function formatBytes(bytes) {
    if (!bytes || typeof bytes !== 'number') return '';
    const mb = bytes / (1024 * 1024);
    return `${mb.toFixed(1)} MB`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderInlineMarkdown(escapedLine) {
    return escapedLine
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer" class="text-neonCyan hover:underline">$1</a>')
      .replace(/`([^`]+)`/g, '<code class="px-1.5 py-0.5 rounded bg-white/10 text-neonAmber font-mono text-[11px]">$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong class="text-white font-semibold">$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em class="text-slate-200 italic">$1</em>');
  }

  function renderMarkdownBasic(markdown) {
    const text = String(markdown || '').trim();
    if (!text) {
      return '<p class="text-xs text-slate-400 italic">No release notes provided.</p>';
    }

    const lines = text.split(/\r?\n/);
    let html = '';
    let inUl = false;
    let inOl = false;

    const closeLists = () => {
      if (inUl) {
        html += '</ul>';
        inUl = false;
      }
      if (inOl) {
        html += '</ol>';
        inOl = false;
      }
    };

    lines.forEach((rawLine) => {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        closeLists();
        return;
      }

      const escaped = escapeHtml(trimmed);

      if (/^###\s+/.test(trimmed)) {
        closeLists();
        html += `<h4 class="font-display text-xs font-bold uppercase tracking-wider text-neonCyan mt-3 mb-1.5">${renderInlineMarkdown(escaped.replace(/^###\s+/, ''))}</h4>`;
      } else if (/^##\s+/.test(trimmed)) {
        closeLists();
        html += `<h3 class="font-display text-sm font-bold text-neonPink mt-3 mb-1.5">${renderInlineMarkdown(escaped.replace(/^##\s+/, ''))}</h3>`;
      } else if (/^#\s+/.test(trimmed)) {
        closeLists();
        html += `<h3 class="font-display text-sm font-bold text-white mt-3 mb-1.5">${renderInlineMarkdown(escaped.replace(/^#\s+/, ''))}</h3>`;
      } else if (/^[-*+]\s+/.test(trimmed)) {
        if (inOl) {
          html += '</ol>';
          inOl = false;
        }
        if (!inUl) {
          html += '<ul class="list-disc list-inside space-y-1 text-xs text-slate-300 my-1.5">';
          inUl = true;
        }
        html += `<li>${renderInlineMarkdown(escaped.replace(/^[-*+]\s+/, ''))}</li>`;
      } else if (/^\d+\.\s+/.test(trimmed)) {
        if (inUl) {
          html += '</ul>';
          inUl = false;
        }
        if (!inOl) {
          html += '<ol class="list-decimal list-inside space-y-1 text-xs text-slate-300 my-1.5">';
          inOl = true;
        }
        html += `<li>${renderInlineMarkdown(escaped.replace(/^\d+\.\s+/, ''))}</li>`;
      } else {
        closeLists();
        html += `<p class="text-xs text-slate-300 leading-relaxed my-1.5">${renderInlineMarkdown(escaped)}</p>`;
      }
    });

    closeLists();
    return html;
  }

  // Expose shared API globally
  window.JukeboxApp = {
    GITHUB_REPO_URL,
    GITHUB_ISSUES_URL,
    GITHUB_RELEASES_API,
    applyPromoTheme,
    parseVersion,
    compareVersionTagsDesc,
    isLabsRelease,
    fetchGitHubReleases,
    getDownloadAsset,
    formatReleaseDate,
    formatBytes,
    escapeHtml,
    renderMarkdownBasic
  };


  function initServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/Jukebox/service-worker-default.js', { scope: '/Jukebox/' }).catch(() => {});
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    initThemes();
    initMobileNav();
    initSloganRotator();
    initServiceWorker();
  });
})();