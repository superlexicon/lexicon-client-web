/**
 * Universal HFS App Host Bootloader (`src/app-host-boot.js`)
 *
 * Boots ANY SuperLexicon HFS app inside the single universal `/app/<slug>` container shell with
 * zero per-app HTML files:
 *  1. Canonicalizes any legacy `/<slug>.html` URL to `/app/<slug>` in the address bar.
 *  2. If the app is already installed in `SlxPersonalAppContainer`, boots instantaneously (`< 5 ms`)
 *     from the user's local browser `IndexedDB` cache at their pinned `uiHash` and checks the live
 *     validator node (`AppStore` HFS) in the background for opt-in updates.
 *  3. If the app is NOT yet installed, presents the On-Chain Node Package Installer so the user
 *     retrieves the `.html.gz` UI archive directly from a validator node (`0x0101` `slx_getUiBundle`),
 *     verifies its `keccak256` digest, and pins it into local browser `IndexedDB` cache before running.
 */

import {
  APP_CATEGORIES,
  APP_EXEC_MODE,
  AppStoreClient,
  SlxPersonalAppContainer,
  SlxUiBundleCache,
  ZERO_ADDR,
  ZERO_BYTES32,
  getDefaultNodeWsUrl,
  normalizeDynamicAppRoute,
  shortHex,
} from '@superlexicon/sdk';
import {
  resolveEffectiveAppMeta,
  revalidateMountedAppInBackground,
  mountVerifiedHostAppBundle,
} from './app-host-runtime.js';
import { mountLegalConsent } from '@superlexicon/sdk/ui/legal-consent';

const RESERVED_SHELL_SLUGS = new Set(['index', 'apps', 'explorer', 'app']);

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function resolveRequestedAppSlug() {
  const fromAttr = document.body?.getAttribute('data-slx-app-slug') || '';
  if (fromAttr.trim()) return fromAttr.trim().toLowerCase();

  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get('app') || params.get('slug') || '';
  if (fromQuery.trim()) return fromQuery.trim().toLowerCase();

  const fromId = params.get('id') || params.get('appId') || '';
  if (fromId.trim() && /^\d+$/.test(fromId.trim())) {
    return `app-${fromId.trim()}`;
  }

  const pathname = window.location.pathname || '';
  const appPrefixMatch = pathname.match(/^\/app\/([a-z0-9_-]+)\/?$/i);
  if (appPrefixMatch) {
    return appPrefixMatch[1].toLowerCase();
  }

  const htmlSlugMatch = pathname.match(/^\/([a-z0-9_-]+)\.html$/i);
  if (htmlSlugMatch) {
    const candidate = htmlSlugMatch[1].toLowerCase();
    if (!RESERVED_SHELL_SLUGS.has(candidate)) {
      return candidate;
    }
  }

  return '';
}

function canonicalizeBrowserAppUrl(slug) {
  try {
    const targetPath = `/app/${slug}`;
    if (window.location.pathname !== targetPath) {
      const params = new URLSearchParams(window.location.search);
      params.delete('app');
      params.delete('slug');
      const qs = params.toString();
      const nextUrl = `${targetPath}${qs ? `?${qs}` : ''}${window.location.hash || ''}`;
      window.history.replaceState(null, '', nextUrl);
    }
  } catch (_) {}
}

function mountInAppUpdateBanner({ slug, installedRec, pendingUpd, storeClient }) {
  if (!pendingUpd || typeof document === 'undefined') return;
  document.getElementById('slxNodeUpdateBanner')?.remove();

  const scopes = [
    pendingUpd.hasNewUi ? 'UI Archive' : '',
    pendingUpd.hasNewWasm ? 'HFS WASM' : '',
    pendingUpd.hasNewHfsInstance ? 'HFS Contract' : '',
  ]
    .filter(Boolean)
    .join(' + ') || 'Release';

  const bar = document.createElement('div');
  bar.id = 'slxNodeUpdateBanner';
  bar.style.cssText =
    'position:fixed;bottom:16px;right:16px;z-index:9930;max-width:440px;width:calc(100vw - 32px);padding:12px 14px;border-radius:14px;border:1.5px solid rgba(251,191,36,0.75);background:linear-gradient(145deg,rgba(15,23,42,0.97),rgba(30,20,8,0.97));box-shadow:0 16px 40px rgba(0,0,0,0.68);color:#fef3c7;font-family:"JetBrains Mono",monospace;font-size:11.5px;';

  bar.innerHTML = `
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;">
      <div style="line-height:1.45;">
        <div style="font-weight:800;color:#fde68a;">🔄 Node Update Available: v${esc(installedRec?.version || '1.0.0')} &rarr; v${esc(pendingUpd.version || 'latest')}</div>
        <div style="font-size:10.5px;color:#cbd5e1;margin-top:3px;">
          New verified ${esc(scopes)} published on Subnet 1 (<code>${esc(shortHex(pendingUpd.uiHash || '', 8, 6))}</code>). Your browser is running your locally cached copy until you update.
        </div>
      </div>
      <button type="button" data-upd-dismiss="1" style="background:none;border:none;color:#94a3b8;cursor:pointer;font-size:13px;padding:0 2px;" title="Keep current cached version">✕</button>
    </div>
    <div style="margin-top:10px;display:flex;align-items:center;gap:8px;">
      <button type="button" data-upd-apply="1" style="flex:1;padding:7px 12px;border-radius:9px;border:none;background:#fbbf24;color:#0f172a;font-family:inherit;font-size:11.5px;font-weight:800;cursor:pointer;">
        ⬇ Retrieve Update from Node &amp; Reload
      </button>
      <button type="button" data-upd-dismiss="1" style="padding:7px 10px;border-radius:9px;border:1px solid rgba(148,163,184,0.35);background:transparent;color:#cbd5e1;font-family:inherit;font-size:11px;cursor:pointer;">
        Later
      </button>
    </div>
  `;

  document.body.appendChild(bar);
  bar.querySelectorAll('[data-upd-dismiss]').forEach((btn) =>
    btn.addEventListener('click', () => bar.remove())
  );
  const applyBtn = bar.querySelector('[data-upd-apply]');
  applyBtn?.addEventListener('click', async () => {
    applyBtn.disabled = true;
    applyBtn.textContent = '⏳ Retrieving & verifying from node 0x0101…';
    try {
      await SlxPersonalAppContainer.updateApp(slug, {
        storeClient,
        latestMeta: pendingUpd,
        onStatus: (msg) => {
          applyBtn.textContent = msg;
        },
      });
      window.location.reload();
    } catch (err) {
      applyBtn.disabled = false;
      applyBtn.textContent = `⚠ Retry Update (${String(err?.message || err).slice(0, 38)})`;
    }
  });
}

function renderNodeInstallGate({ slug, appMeta, storeClient }) {
  const cat = APP_CATEGORIES[appMeta.category] || APP_CATEGORIES[6];
  const kbLabel = appMeta.compressedLen
    ? `${(appMeta.compressedLen / 1024).toFixed(1)} KiB .html.gz`
    : 'Compressed .html.gz';
  const rawKbLabel = appMeta.uncompressedLen
    ? `${(appMeta.uncompressedLen / 1024).toFixed(1)} KiB unpacked`
    : '';
  const hasWasm = appMeta.wasmCodeHash && appMeta.wasmCodeHash !== ZERO_BYTES32;
  const hasHfs = appMeta.defaultHfsAddr && appMeta.defaultHfsAddr !== ZERO_ADDR;

  document.title = `⬇ Install ${appMeta.title || slug} — SuperLexicon On-Chain App Container`;
  document.body.innerHTML = `
    <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:radial-gradient(circle at 20% 20%,rgba(14,165,233,0.14),transparent 48%),radial-gradient(circle at 80% 75%,rgba(16,185,129,0.12),transparent 48%),#050a14;color:#f8fafc;font-family:Inter,system-ui,-apple-system,sans-serif;">
      <div style="max-width:540px;width:100%;padding:24px 26px;border-radius:20px;border:1.5px solid rgba(56,189,248,0.45);background:rgba(10,18,34,0.96);box-shadow:0 24px 60px rgba(0,0,0,0.65);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
          <span style="padding:3px 9px;border-radius:999px;background:rgba(245,158,11,0.16);border:1px solid rgba(251,191,36,0.55);color:#fde68a;font-family:'JetBrains Mono',monospace;font-size:10.5px;font-weight:800;letter-spacing:0.04em;">
            NOT INSTALLED IN LOCAL BROWSER CACHE
          </span>
          <span style="font-family:'JetBrains Mono',monospace;font-size:10.5px;color:#7dd3fc;font-weight:700;">
            /app/${esc(slug)} &bull; 0x0101 Node Archive
          </span>
        </div>

        <div style="display:flex;align-items:center;gap:14px;margin-bottom:14px;">
          <div style="width:58px;height:58px;border-radius:16px;background:linear-gradient(145deg,#0ea5e9,#2563eb 55%,#0f766e);display:flex;align-items:center;justify-content:center;font-size:28px;flex-shrink:0;box-shadow:inset 0 1.5px 1px rgba(255,255,255,0.4),0 10px 22px rgba(2,6,23,0.5);">
            ${esc(appMeta.icon || '🧩')}
          </div>
          <div style="min-width:0;">
            <div style="font-size:19px;font-weight:800;letter-spacing:-0.02em;line-height:1.2;color:#ffffff;">
              ${esc(appMeta.title || slug)}
            </div>
            <div style="margin-top:4px;font-family:'JetBrains Mono',monospace;font-size:11.5px;color:#94a3b8;">
              ${esc(cat?.icon || '🧩')} ${esc(cat?.label || 'On-Chain App')} &bull; Release <strong style="color:#6ee7b7;">v${esc(appMeta.version || '1.0.0')}</strong>
            </div>
          </div>
        </div>

        <p style="margin:0 0 14px;font-size:13px;line-height:1.55;color:#cbd5e1;">
          ${esc(appMeta.summary || 'Zero-server decentralized application served directly from validator nodes.')}
        </p>

        <div style="padding:12px 14px;border-radius:13px;background:rgba(4,9,20,0.88);border:1px solid rgba(71,85,105,0.55);font-family:'JetBrains Mono',monospace;font-size:11px;color:#cbd5e1;display:flex;flex-direction:column;gap:6px;margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;gap:8px;">
            <span style="color:#94a3b8;">UI Archive Size:</span>
            <strong style="color:#6ee7b7;">${esc(kbLabel)}${rawKbLabel ? ` (${esc(rawKbLabel)})` : ''}</strong>
          </div>
          <div style="display:flex;justify-content:space-between;gap:8px;">
            <span style="color:#94a3b8;">Node UI Digest (0x0101):</span>
            <code style="color:#7dd3fc;">${esc(shortHex(appMeta.uiHash || '', 10, 8))}</code>
          </div>
          ${
            hasWasm
              ? `<div style="display:flex;justify-content:space-between;gap:8px;">
                  <span style="color:#94a3b8;">HFS WASM Bytecode (0x0100):</span>
                  <code style="color:#c4b5fd;">${esc(shortHex(appMeta.wasmCodeHash, 10, 8))}</code>
                </div>`
              : ''
          }
          ${
            hasHfs
              ? `<div style="display:flex;justify-content:space-between;gap:8px;">
                  <span style="color:#94a3b8;">Default HFS Instance:</span>
                  <code style="color:#fcd34d;">${esc(shortHex(appMeta.defaultHfsAddr, 10, 8))}</code>
                </div>`
              : ''
          }
        </div>

        <div style="padding:10px 12px;border-radius:11px;background:rgba(14,165,233,0.1);border:1px solid rgba(56,189,248,0.3);font-size:11.8px;line-height:1.48;color:#bae6fd;margin-bottom:16px;">
          <strong>Zero Static App HTML:</strong> Installing retrieves the compressed UI archive directly from a live SuperLexicon validator node over WebSocket RPC (<code>slx_getUiBundle</code>), verifies its <code>keccak256</code> hash, and stores it in your browser's <code>IndexedDB</code> cache for instant offline-capable launches and opt-in version updates.
        </div>

        <div id="slxInstallStatusLine" style="display:none;margin-bottom:12px;padding:9px 12px;border-radius:10px;background:rgba(16,185,129,0.14);border:1px solid rgba(52,211,153,0.45);font-family:'JetBrains Mono',monospace;font-size:11px;color:#a7f3d0;"></div>

        <button
          type="button"
          id="slxInstallFromNodeBtn"
          style="width:100%;padding:12px 16px;border-radius:12px;border:none;background:linear-gradient(135deg,#38bdf8,#10b981);color:#04101d;font-family:'JetBrains Mono',monospace;font-size:12.5px;font-weight:800;cursor:pointer;box-shadow:0 8px 24px rgba(16,185,129,0.28);"
        >
          ⬇ Retrieve from Validator Node &amp; Install (${esc(kbLabel)})
        </button>

        <div style="margin-top:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;font-family:'JetBrains Mono',monospace;font-size:11px;">
          <a href="/apps.html" style="color:#7dd3fc;text-decoration:none;font-weight:700;">🏪 Open App Store Directory</a>
          <a href="/#slide-5" style="color:#94a3b8;text-decoration:none;">← Back to Presentation Deck</a>
        </div>
      </div>
    </div>
  `;

  const installBtn = document.getElementById('slxInstallFromNodeBtn');
  mountLegalConsent();
  const statusEl = document.getElementById('slxInstallStatusLine');
  installBtn?.addEventListener('click', async () => {
    installBtn.disabled = true;
    installBtn.style.opacity = '0.7';
    const setStatus = (msg, isErr = false) => {
      if (!statusEl) return;
      statusEl.style.display = 'block';
      statusEl.style.background = isErr ? 'rgba(244,63,94,0.16)' : 'rgba(16,185,129,0.14)';
      statusEl.style.borderColor = isErr ? 'rgba(244,63,94,0.55)' : 'rgba(52,211,153,0.45)';
      statusEl.style.color = isErr ? '#fecdd3' : '#a7f3d0';
      statusEl.textContent = msg;
    };

    try {
      setStatus(`1/3 Requesting UI archive ${shortHex(appMeta.uiHash, 8, 6)} from validator node (0x0101)…`);
      installBtn.textContent = '⏳ Downloading & verifying from validator node…';
      const { app: installedApp, cachedBundle } = await SlxPersonalAppContainer.installApp(
        {
          ...appMeta,
          route: normalizeDynamicAppRoute(appMeta.route, slug, true),
        },
        {
          storeClient,
          cacheHtml: true,
          onStatus: (m) => setStatus(m),
        }
      );

      setStatus('3/3 Verified keccak256 & stored in browser IndexedDB! Mounting app…');
      const verifiedBundle =
        cachedBundle ||
        (await storeClient.fetchVerifiedBundleHtml({
          uiHash: installedApp.uiHash,
          slug: installedApp.slug,
          title: installedApp.title,
        }));
      await mountVerifiedHostAppBundle({
        appMeta: installedApp,
        verifiedBundle,
        storeClient,
      });
    } catch (err) {
      installBtn.disabled = false;
      installBtn.style.opacity = '1';
      installBtn.textContent = `↻ Retry Install from Validator Node (${kbLabel})`;
      setStatus(`⚠ Node retrieval failed: ${err?.message || err}`, true);
    }
  });
}

async function bootHostStub() {
  const slug = resolveRequestedAppSlug();
  if (!slug) {
    window.location.replace('/apps.html');
    return;
  }

  // Redirect retired / consolidated standalone UIs cleanly to their canonical /app/<slug> routes
  const RETIRED_REDIRECTS = {
    social: '/app/telephony',
    'mesh-repeater-wall': '/app/telephony',
    rewards: '/app/crowdfunding',
    'rf-micro-poll': '/app/ballot',
    'hfs-bounty-splits': '/app/charter',
    betting: '/app/super-oracle',
    lottery: '/apps.html',
    'quantum-lottery': '/apps.html',
    identity: '/app/persona',
    dataroom: '/app/vault',
    secretvote: '/app/ballot',
    'dclob-dex': '/app/dex',
  };
  if (RETIRED_REDIRECTS[slug]) {
    window.location.replace(
      `${RETIRED_REDIRECTS[slug]}${window.location.search || ''}${window.location.hash || ''}`
    );
    return;
  }

  canonicalizeBrowserAppUrl(slug);

  const storeClient = new AppStoreClient({ rpcUrl: getDefaultNodeWsUrl() });
  const pinnedInstalled = SlxPersonalAppContainer.getInstalled(slug);

  // 1. INSTALLED PATH: Boot immediately (< 5 ms) from local browser IndexedDB cache at pinned uiHash,
  //    then check the live validator node in the background for opt-in updates!
  if (pinnedInstalled) {
    if (pinnedInstalled.execMode === APP_EXEC_MODE.SANDBOX_IFRAME && !pinnedInstalled.isSystemCore) {
      window.location.replace(`/apps.html?run=${encodeURIComponent(slug)}`);
      return;
    }

    try {
      if (pinnedInstalled.uiHash && pinnedInstalled.uiHash !== ZERO_BYTES32) {
        const fastHtml = await SlxUiBundleCache.getVerifiedHtml(pinnedInstalled.uiHash);
        if (fastHtml?.html) {
          await mountVerifiedHostAppBundle({
            appMeta: pinnedInstalled,
            verifiedBundle: { ...fastHtml, cacheHit: true, loadedFrom: 'local-cache' },
            storeClient,
          });
          revalidateMountedAppInBackground(slug, pinnedInstalled.uiHash, storeClient, (pendingUpd) => {
            mountInAppUpdateBanner({
              slug,
              installedRec: SlxPersonalAppContainer.getInstalled(slug) || pinnedInstalled,
              pendingUpd,
              storeClient,
            });
          });
          return;
        }
      }

      // Installed record exists in localStorage, but IndexedDB cache was evicted: re-pull pinned uiHash from node
      document.body.innerHTML = `
        <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#050a14;color:#e2e8f0;font-family:'JetBrains Mono',monospace;">
          <div style="max-width:480px;width:100%;padding:20px 22px;border-radius:14px;border:1px solid rgba(56,189,248,0.4);background:rgba(8,17,34,0.95);text-align:center;">
            <div style="font-size:13px;font-weight:800;color:#7dd3fc;">🧩 Restoring Pinned Local Cache ("${esc(slug)}")…</div>
            <div style="font-size:11px;color:#94a3b8;margin-top:6px;">Retrieving pinned UI archive <code>${esc(shortHex(pinnedInstalled.uiHash, 8, 6))}</code> from validator node <code>0x0101</code></div>
          </div>
        </div>
      `;
      const verifiedBundle = await storeClient.fetchVerifiedBundleHtml({
        uiHash: pinnedInstalled.uiHash,
        slug: pinnedInstalled.slug,
        title: pinnedInstalled.title,
      });
      await mountVerifiedHostAppBundle({
        appMeta: pinnedInstalled,
        verifiedBundle,
        storeClient,
      });
      revalidateMountedAppInBackground(slug, pinnedInstalled.uiHash, storeClient, (pendingUpd) => {
        mountInAppUpdateBanner({
          slug,
          installedRec: SlxPersonalAppContainer.getInstalled(slug) || pinnedInstalled,
          pendingUpd,
          storeClient,
        });
      });
      return;
    } catch (err) {
      document.body.innerHTML = `
        <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#050a14;color:#fecdd3;font-family:'JetBrains Mono',monospace;">
          <div style="max-width:540px;width:100%;padding:22px;border-radius:14px;border:1px solid rgba(244,63,94,0.55);background:rgba(28,8,18,0.94);">
            <div style="font-size:14px;font-weight:800;color:#fda4af;">⚠ Local Cache / Node Archive Sync Error</div>
            <div style="font-size:12px;margin-top:8px;line-height:1.5;color:#ffe4e6;">${esc(err?.message || err)}</div>
            <div style="margin-top:14px;display:flex;gap:10px;">
              <a href="/apps.html" style="padding:7px 12px;border-radius:8px;border:1px solid rgba(56,189,248,0.6);background:rgba(14,165,233,0.2);color:#e0f2fe;text-decoration:none;font-size:12px;font-weight:700;">🏪 Open HFS App Store →</a>
              <button onclick="location.reload()" style="padding:7px 12px;border-radius:8px;border:1px solid rgba(148,163,184,0.4);background:transparent;color:#cbd5e1;cursor:pointer;font-family:inherit;font-size:12px;">↻ Retry</button>
            </div>
          </div>
        </div>
      `;
      return;
    }
  }

  // 2. UNINSTALLED PATH: Query live validator node AppStore HFS and present the Install-to-Browser-Cache screen!
  document.body.innerHTML = `
    <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#050a14;color:#e2e8f0;font-family:'JetBrains Mono',monospace;">
      <div style="max-width:480px;width:100%;padding:20px 22px;border-radius:14px;border:1px solid rgba(56,189,248,0.4);background:rgba(8,17,34,0.95);text-align:center;">
        <div style="font-size:13px;font-weight:800;color:#7dd3fc;">📡 Querying Validator Node AppStore ("${esc(slug)}")…</div>
        <div style="font-size:11px;color:#94a3b8;margin-top:6px;">Resolving live on-chain <code>uiHash</code>, <code>wasmCodeHash</code> &amp; archive metadata</div>
      </div>
    </div>
  `;

  try {
    const appMeta = await resolveEffectiveAppMeta(slug, storeClient);
    if (!appMeta) {
      throw new Error(`App "${slug}" was not found in the on-chain AppStore HFS.`);
    }
    if (appMeta.execMode === APP_EXEC_MODE.SANDBOX_IFRAME && !appMeta.isSystemCore) {
      window.location.replace(`/apps.html?run=${encodeURIComponent(slug)}`);
      return;
    }
    renderNodeInstallGate({ slug, appMeta, storeClient });
  } catch (err) {
    document.body.innerHTML = `
      <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:#050a14;color:#fecdd3;font-family:'JetBrains Mono',monospace;">
        <div style="max-width:540px;width:100%;padding:22px;border-radius:14px;border:1px solid rgba(244,63,94,0.55);background:rgba(28,8,18,0.94);">
          <div style="font-size:14px;font-weight:800;color:#fda4af;">⚠ On-Chain App Resolution Error</div>
          <div style="font-size:12px;margin-top:8px;line-height:1.5;color:#ffe4e6;">${esc(err?.message || err)}</div>
          <div style="margin-top:14px;display:flex;gap:10px;">
            <a href="/apps.html" style="padding:7px 12px;border-radius:8px;border:1px solid rgba(56,189,248,0.6);background:rgba(14,165,233,0.2);color:#e0f2fe;text-decoration:none;font-size:12px;font-weight:700;">🏪 Open HFS App Store →</a>
            <button onclick="location.reload()" style="padding:7px 12px;border-radius:8px;border:1px solid rgba(148,163,184,0.4);background:transparent;color:#cbd5e1;cursor:pointer;font-family:inherit;font-size:12px;">↻ Retry (${esc(shortHex(slug))})</button>
          </div>
        </div>
      </div>
    `;
  }
}

bootHostStub();
