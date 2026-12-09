/**
 * Persona (`app-sources/persona/app.js`)
 *
 * Mounts the unified 4-section Persona workspace (`mountSlxPersonaWorkspace` over `identity.wasm`):
 *   1. Keypair & Devices Management (Persona profile, browser SessionDelegate keypair, P-256 Passkeys & device pairing)
 *   2. Master Key Recovery (Master Recovery Kit, timelocked emergency recovery, 3-oracle video-selfie + gesture OTP)
 *   3. Whitelisting HFS Contracts (`State 1 Pending`, `State 2 Whitelisted`, `State 3 Blocked`)
 *   4. HFS Contract Associations (All HFSes interacted with >= 1 time, enriched inline with live PUSD balance,
 *      corporate charter shareholdings, protocol escrows, and decoded transactions)
 */

import {
  SlxWalletManager,
  SlxHfsCache,
  getDefaultNodeWsUrl,
} from '@superlexicon/sdk';
import {
  mountSlxUnifiedHeader,
  mountSlxPersonaWorkspace,
} from '@superlexicon/sdk/ui';

function normalizeTab(rawTab) {
  const t = String(rawTab || '').trim().toLowerCase();
  if (t === 'devices' || t === 'wallet') return 'devices';
  if (t === 'recovery' || t === 'security') return 'recovery';
  if (t === 'whitelist') return 'whitelist';
  if (t === 'associations' || t === 'holdings' || t === 'txs') return 'associations';
  return 'devices';
}

function readRawTabFromUrl() {
  try {
    const q = new URLSearchParams(window.location.search);
    const t = (q.get('tab') || '').trim().toLowerCase();
    if (t) return t;
  } catch (_) {}
  return 'devices';
}

function writeTabToUrl(tab) {
  try {
    const url = new URL(window.location.href);
    const norm = normalizeTab(tab);
    if (!norm || norm === 'devices') {
      url.searchParams.delete('tab');
    } else {
      url.searchParams.set('tab', norm);
    }
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  } catch (_) {}
}

const wallet = new SlxWalletManager();
let registryAddr = '';

SlxHfsCache.hydrateWithManifest()
  .then(({ manifest }) => {
    registryAddr =
      manifest?.institutional?.identityRegistry ||
      manifest?.commonsRf?.identityRegistry ||
      '';
  })
  .catch(() => {});

const elHeaderTabs = document.getElementById('psHeaderTabs');

function syncHeaderTabButtons(activeTab) {
  const norm = normalizeTab(activeTab);
  document.querySelectorAll('[data-ps-jump]').forEach((btn) => {
    if (btn.classList.contains('ps-hdr-tab')) {
      btn.classList.toggle('active', normalizeTab(btn.getAttribute('data-ps-jump')) === norm);
    }
  });
}

const initialRawTab = readRawTabFromUrl();
syncHeaderTabButtons(initialRawTab);

const header = mountSlxUnifiedHeader({
  mountContainer: document.getElementById('slxUnifiedHeaderMount'),
  activeAppId: 'persona',
  wallet,
  title: 'Persona',
  subtitle: 'Keypair & Devices • Master Key Recovery • HFS Whitelist • HFS Contract Associations',
  rpcUrlFn: () => SlxHfsCache.load().rpcUrl || getDefaultNodeWsUrl(),
  getContractAddr: () => wallet.getIdentityRecord()?.identityAddr || registryAddr,
  getContractLabel: () =>
    wallet.getIdentityRecord()?.nickname ? 'Identity HFS' : 'IdentityRegistry HFS',
  contextElements: [elHeaderTabs],
  onWalletSwitch: () => {
    personaUi?.refresh?.();
  },
});

const personaUi = mountSlxPersonaWorkspace({
  wallet,
  mountContainer: document.getElementById('personaWorkspaceMount'),
  initialTab: initialRawTab,
  appTitle: 'Persona',
  onTabChange: (nextTab) => {
    syncHeaderTabButtons(nextTab);
    writeTabToUrl(nextTab);
  },
  onWalletSwitch: () => {
    header?.refresh?.();
  },
});

document.addEventListener('click', (ev) => {
  const jumpBtn = ev.target.closest('[data-ps-jump]');
  if (!jumpBtn) return;
  const targetTab = jumpBtn.getAttribute('data-ps-jump');
  if (!targetTab) return;
  personaUi?.setTab?.(targetTab);
  document
    .getElementById('personaWorkspaceMount')
    ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

window.addEventListener('slx:focus-persona-tab', (ev) => {
  const targetTab = ev?.detail?.tab || 'devices';
  personaUi?.setTab?.(targetTab);
  document
    .getElementById('personaWorkspaceMount')
    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
