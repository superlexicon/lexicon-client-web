/**
 * Persona — Sovereign On-Chain Identity, Passkeys & Wallet (`app-sources/persona/app.js`)
 *
 * Dedicated full-page application mounting the unified 5-tab SuperLexicon Identity HFS & Wallet
 * Management Workspace (`mountSlxPersonaWorkspace` over `identity.wasm` + `identity_registry.wasm`):
 *   1. Identity & Encrypted Order Profile (`@handle`, nickname, `enc1` name/billing/shipping)
 *   2. Holdings & Contracts (Fiat/PaperUSD ledgers, Corporate Equity, SLXR, DEX & Protocol positions)
 *   3. Passkeys & Recovery (NIST P-256 WebAuthn Passkeys, Post-Quantum custody, Video Selfie & Guardians)
 *   4. HFS Whitelist & Spam Firewall (`State 1 Pending`, `State 2 Whitelisted`, `State 3 Blocked`)
 *   5. Decoded Fiat & HFS Transaction History with 1-click receipt verification
 */

import {
  SlxWalletManager,
  SlxHfsCache,
  getDefaultNodeWsUrl,
  shortHex,
} from '@superlexicon/sdk';
import {
  mountSlxUnifiedHeader,
  mountSlxPersonaWorkspace,
} from '@superlexicon/sdk/ui';

const VALID_TABS = new Set(['wallet', 'holdings', 'security', 'whitelist', 'txs']);

function readTabFromUrl() {
  try {
    const q = new URLSearchParams(window.location.search);
    const t = (q.get('tab') || '').trim().toLowerCase();
    if (VALID_TABS.has(t)) return t;
  } catch (_) {}
  return 'wallet';
}

function writeTabToUrl(tab) {
  try {
    const url = new URL(window.location.href);
    if (!tab || tab === 'wallet') {
      url.searchParams.delete('tab');
    } else {
      url.searchParams.set('tab', tab);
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
const elHeroAvatar = document.getElementById('psHeroAvatar');
const elHeroDot = document.getElementById('psHeroDot');
const elHeroStanding = document.getElementById('psHeroStanding');
const elHeroName = document.getElementById('psHeroName');
const elHeroSub = document.getElementById('psHeroSub');

function syncHeaderTabButtons(activeTab) {
  document.querySelectorAll('[data-ps-jump]').forEach((btn) => {
    if (btn.classList.contains('ps-hdr-tab')) {
      btn.classList.toggle('active', btn.getAttribute('data-ps-jump') === activeTab);
    }
  });
}

function syncHeroBanner(acct) {
  const rec = wallet.getIdentityRecord();
  const deployed = Boolean(acct?.deployed || rec?.nickname);
  if (elHeroAvatar) {
    elHeroAvatar.textContent = deployed ? '🪪' : '👁️';
    elHeroAvatar.classList.toggle('spectator', !deployed);
  }
  if (elHeroDot) {
    elHeroDot.classList.toggle('spectator', !deployed);
  }
  if (elHeroStanding) {
    elHeroStanding.textContent = deployed
      ? `VERIFIED ON-CHAIN IDENTITY • ${shortHex(rec?.identityAddr || acct?.identityAddr || '', 8, 6)}`
      : `SPECTATOR SESSION • EOA ${shortHex(wallet.keypair.address, 8, 6)}`;
    elHeroStanding.style.color = deployed ? '#6ee7b7' : '#fcd34d';
  }
  if (elHeroName) {
    elHeroName.textContent = deployed
      ? `${rec.nickname} (@${rec.handle || rec.nickname.toLowerCase()})`
      : 'Deploy or Sign In to Your Sovereign Persona';
  }
  if (elHeroSub) {
    elHeroSub.textContent = deployed
      ? 'Manage your encrypted delivery profile, multi-ledger Fiat/Equity/SLXR holdings, hardware Passkeys, video-selfie recovery, and on-chain HFS subroutine firewall.'
      : 'You are currently browsing with a disposable local session key. Deploy an on-chain Identity HFS in 1 block or sign in with your Hardware Passkey below.';
  }
}

const initialTab = readTabFromUrl();
syncHeaderTabButtons(initialTab);

const header = mountSlxUnifiedHeader({
  mountContainer: document.getElementById('slxUnifiedHeaderMount'),
  activeAppId: 'persona',
  wallet,
  title: 'Persona — Sovereign Identity & Wallet',
  subtitle: 'On-Chain Identity HFS (identity.wasm) • Passkeys & Video Selfie Recovery • Multi-Ledger Portfolio',
  rpcUrlFn: () => SlxHfsCache.load().rpcUrl || getDefaultNodeWsUrl(),
  getContractAddr: () => wallet.getIdentityRecord()?.identityAddr || registryAddr,
  getContractLabel: () =>
    wallet.getIdentityRecord()?.nickname ? 'Identity HFS' : 'IdentityRegistry HFS',
  contextElements: [elHeaderTabs],
  onWalletSwitch: () => {
    personaUi?.refresh?.();
    syncHeroBanner(personaUi?.getAccountState?.());
  },
});

const personaUi = mountSlxPersonaWorkspace({
  wallet,
  mountContainer: document.getElementById('personaWorkspaceMount'),
  initialTab,
  appTitle: 'Persona — Sovereign Identity & Wallet',
  onTabChange: (nextTab) => {
    syncHeaderTabButtons(nextTab);
    writeTabToUrl(nextTab);
  },
  onWalletSwitch: () => {
    header?.refresh?.();
    syncHeroBanner(personaUi?.getAccountState?.());
  },
  onStateUpdate: (acct) => {
    syncHeroBanner(acct);
  },
});

syncHeroBanner(personaUi?.getAccountState?.());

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
  const targetTab = ev?.detail?.tab || 'wallet';
  personaUi?.setTab?.(targetTab);
  document
    .getElementById('personaWorkspaceMount')
    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
