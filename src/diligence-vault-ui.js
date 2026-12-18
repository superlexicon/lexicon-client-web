/**
 * On-Chain Identity E2EE Due Diligence Data Room UI (`src/diligence-vault-ui.js`).
 *
 * Replaces static shared PBKDF2 passwords on `superlexicon-slides` (`B1–B6`, `T1–T5`, `M1–M4`)
 * with per-viewer Post-Quantum (`ML-KEM-1024 + X25519`) + `secp256k1` KEM-DEM grants via
 * `DiligenceVault` (`diligence_vault.wasm`):
 *   1. Viewer signs in with Passkey / Video-Selfie or creates a 1-block Identity, then submits
 *      an E2EE-encrypted access request (`Name`, `Firm`, `Email`, `Note`) to the Vault Inbox.
 *   2. Data Room Admin signs in with their Admin Identity, decrypts pending requests in RAM,
 *      and clicks **Grant & Encrypt** — sealing the 256-bit `CEK` exclusively to that viewer's
 *      on-chain `ML-KEM-1024 + X25519` public key at `$0.00` gas.
 *   3. Viewer's browser detects the grant block automatically, unwraps `CEK` in RAM, and unlocks
 *      all 15 Due Diligence slides (`relockVaultInDom()` scrubs them immediately on revoke/switch).
 */

import {
  DiligenceVaultClient,
  DILIGENCE_STATUS,
  SlxSubnetManager,
  slxOnAnyNewHead,
  shortHex,
  checkNicknameAvailabilityOnChain,
  isSubnet2RpcUrl,
} from '@superlexicon/sdk';
import {
  getWebAuthnEnvironmentSupport,
  detectPlatformBiometricSupport,
} from '@superlexicon/sdk/passkey';
import { slidesWallet, getSlidesRpcUrl, unifiedHdr } from './client-header.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function getMainSlideBase() {
  if (typeof window !== 'undefined' && typeof window.mainSlideCount === 'number') {
    return window.mainSlideCount;
  }
  return 11;
}

function getBundle() {
  if (typeof document === 'undefined') return null;
  const el = document.getElementById('vc-vault-bundle');
  if (!el) return null;
  try {
    return JSON.parse(el.textContent);
  } catch (_) {
    return null;
  }
}

function resolveVaultRpcUrl(bundle) {
  const cur = getSlidesRpcUrl();
  if (bundle?.vaultContracts?.subnet1 && isSubnet2RpcUrl(cur)) {
    const s1 = SlxSubnetManager?.listSubnets?.()?.find((s) => s.key === 'subnet1')?.rpcUrl;
    return s1 || 'wss://node1.superlexicon.com/rpc';
  }
  return cur;
}

function pickVaultAddrForRpc(bundle, rpcUrl) {
  const contracts = bundle?.vaultContracts || {};
  if (isSubnet2RpcUrl(rpcUrl) && !contracts.subnet1) {
    return String(contracts.subnet2 || '').toLowerCase();
  }
  if (isSubnet2RpcUrl(rpcUrl)) {
    return String(contracts.subnet2 || '').toLowerCase();
  }
  return String(contracts.subnet1 || '').toLowerCase();
}

function formatExpiryLabel(expiresAtUnix) {
  const n = Number(expiresAtUnix || 0);
  if (!n) return 'Unlimited';
  const d = new Date(n * 1000);
  if (Number.isNaN(d.getTime())) return 'Unlimited';
  const expired = Date.now() > d.getTime();
  const iso = d.toISOString().slice(0, 10);
  return expired ? `Expired ${iso}` : `Until ${iso}`;
}

function statusBadgeHtml(status, expiresAtUnix = 0) {
  const nowSec = Math.floor(Date.now() / 1000);
  const expired = status === DILIGENCE_STATUS.GRANTED && expiresAtUnix > 0 && nowSec > expiresAtUnix;
  if (expired) {
    return '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 border border-amber-400/50 text-amber-200">EXPIRED</span>';
  }
  switch (status) {
    case DILIGENCE_STATUS.PENDING:
      return '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 border border-amber-400/60 text-amber-200">PENDING</span>';
    case DILIGENCE_STATUS.GRANTED:
      return '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 border border-emerald-400/60 text-emerald-300">GRANTED</span>';
    case DILIGENCE_STATUS.REJECTED:
      return '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-500/20 border border-rose-400/50 text-rose-200">DECLINED</span>';
    case DILIGENCE_STATUS.REVOKED:
      return '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-500/25 border border-rose-400/60 text-rose-200">REVOKED</span>';
    default:
      return '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-800 border border-slate-600 text-slate-300">NOT REQUESTED</span>';
  }
}

function initDiligenceVaultUi() {
  const bundle = getBundle();
  if (!bundle || !bundle.payload) return;

  let vaultUnlocked = false;
  let unlockedForIdentity = '';
  let pendingTargetSlide = null;
  let modalOpen = false;
  let adminOpenedExplicitly = false;
  let legacyLinkNotice = '';
  let statusBanner = null; // { tone: 'info'|'ok'|'err', text: string }
  let busyLabel = '';
  let showUpdatePendingForm = false;
  let platformBiometricReady = null; // null = probing, true = TouchID/FaceID/Hello ready, false = no platform biometric
  let preferBrowserIdFallback = false;

  detectPlatformBiometricSupport()
    .then((ready) => {
      platformBiometricReady = Boolean(ready);
      if (modalOpen && !busyLabel) {
        const modalEl = document.getElementById('vaultUnlockModal');
        const focusedTag = modalEl?.contains(document.activeElement)
          ? document.activeElement?.tagName || ''
          : '';
        if (!/^(INPUT|TEXTAREA|SELECT)$/.test(focusedTag)) {
          renderModal();
        }
      }
    })
    .catch(() => {
      platformBiometricReady = false;
    });

  let latestState = null;
  let adminRequests = [];
  let adminTotalCount = 0;
  let syncInFlight = null;
  let lastHeadSyncAt = 0;

  // Draft form state preserved across re-renders
  const draft = {
    newNick: '',
    takeoverCode: '',
    reqName: '',
    reqFirm: '',
    reqEmail: '',
    reqNote: '',
    reqConsent: false,
    directGrantAddr: '',
    directGrantDays: '30',
    charterOfficerAddr: '',
    bootstrapCode: '',
    bootstrapOpen: false,
  };

  let nickAvailability = null;
  let nickCheckTimer = null;
  let nickCheckSeq = 0;

  // Snapshot locked placeholder DOM so revoke / identity switch cleanly re-masks in RAM
  const lockedDomSnapshot = {
    captured: false,
    slides: {},
    tocSubs: {},
  };

  function captureLockedDomSnapshot() {
    if (lockedDomSnapshot.captured) return;
    const mainBase = getMainSlideBase();
    document.querySelectorAll('.slide-section[data-slide]').forEach((sec) => {
      const idx = Number(sec.getAttribute('data-slide'));
      if (Number.isFinite(idx) && idx >= mainBase) {
        lockedDomSnapshot.slides[String(idx)] = sec.innerHTML;
      }
    });
    document.querySelectorAll('#diligenceSidebarContainer button[data-toc]').forEach((btn) => {
      const idx = btn.getAttribute('data-toc');
      const subEl = btn.querySelector('.toc-sub-line');
      if (idx && subEl) {
        lockedDomSnapshot.tocSubs[idx] = subEl.innerHTML;
      }
    });
    lockedDomSnapshot.captured = true;
  }

  function relockVaultInDom() {
    if (!vaultUnlocked) return;
    Object.entries(lockedDomSnapshot.slides).forEach(([idx, html]) => {
      const sec = document.querySelector(`.slide-section[data-slide="${idx}"]`);
      if (sec) sec.innerHTML = html;
    });
    Object.entries(lockedDomSnapshot.tocSubs).forEach(([idx, html]) => {
      const subEl = document.querySelector(`button[data-toc="${idx}"] .toc-sub-line`);
      if (subEl) subEl.innerHTML = html;
    });
    const overlay = document.getElementById('sidebarLockOverlay');
    if (overlay) overlay.classList.remove('hidden');
    document.getElementById('diligenceSidebarContainer')?.classList.add('cursor-pointer');
    vaultUnlocked = false;
    unlockedForIdentity = '';
    if (typeof window.goToSlide === 'function') {
      const sel = document.getElementById('slideSelect');
      const cur = sel ? Number(sel.value) : 0;
      if (cur >= getMainSlideBase()) {
        window.goToSlide(0);
      } else if (typeof window.updateSlideView === 'function') {
        window.updateSlideView();
      }
    }
  }

  async function decryptAndRestoreSlides(cek32Bytes) {
    captureLockedDomSnapshot();
    const keyCopy = new Uint8Array(cek32Bytes).slice(0, 32);
    const cryptoKey = await window.crypto.subtle.importKey(
      'raw',
      keyCopy,
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );
    keyCopy.fill(0);
    const ptBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBytes(bundle.payload.iv) },
      cryptoKey,
      b64ToBytes(bundle.payload.ciphertext)
    );
    const decoded = JSON.parse(new TextDecoder().decode(ptBuf));
    const mainBase = getMainSlideBase();

    if (decoded.slides) {
      const slideNums = Object.keys(decoded.slides)
        .map(Number)
        .filter((n) => Number.isFinite(n));
      const slideShift = slideNums.length ? mainBase - Math.min(...slideNums) : 0;
      Object.keys(decoded.slides).forEach((slideIdx) => {
        const targetIdx = String(Number(slideIdx) + slideShift);
        const sec = document.querySelector('.slide-section[data-slide="' + targetIdx + '"]');
        if (sec) {
          sec.innerHTML = decoded.slides[slideIdx];
          const headerRow = sec.querySelector(':scope > div:first-child');
          if (headerRow) {
            const h2El = headerRow.querySelector('h2');
            if (h2El) {
              while (h2El.previousElementSibling) {
                h2El.previousElementSibling.remove();
              }
              if (headerRow.firstElementChild && headerRow.firstElementChild.contains(h2El)) {
                while (headerRow.children.length > 1) {
                  headerRow.lastElementChild.remove();
                }
              }
              const subP = h2El.nextElementSibling;
              const shortSubHtml = decoded.tocSubtitles ? decoded.tocSubtitles[slideIdx] : '';
              if (subP && subP.tagName === 'P' && shortSubHtml) {
                const moreBtn = subP.querySelector('.vc-more-btn');
                if (moreBtn) moreBtn.classList.add('shrink-0');
                subP.className = 'mt-1 text-sm p-text-body slide-subtitle-row';
                subP.innerHTML = '<span class="slide-subtitle-text">' + shortSubHtml + '</span>';
                if (moreBtn) subP.appendChild(moreBtn);
              }
            }
          }
        }
      });
    }

    if (decoded.tocSubtitles) {
      const tocNums = Object.keys(decoded.tocSubtitles)
        .map(Number)
        .filter((n) => Number.isFinite(n));
      const tocShift = tocNums.length ? mainBase - Math.min(...tocNums) : 0;
      Object.keys(decoded.tocSubtitles).forEach((tocIdx) => {
        const targetTocIdx = String(Number(tocIdx) + tocShift);
        const btn = document.querySelector('button[data-toc="' + targetTocIdx + '"]');
        if (!btn) return;
        const subEl = btn.querySelector('.toc-sub-line');
        if (subEl) subEl.innerHTML = decoded.tocSubtitles[tocIdx];
      });
    }

    const overlay = document.getElementById('sidebarLockOverlay');
    if (overlay) overlay.classList.add('hidden');
    document.getElementById('diligenceSidebarContainer')?.classList.remove('cursor-pointer');
    vaultUnlocked = true;
    if (typeof window.updateSlideView === 'function') {
      window.updateSlideView();
    }
    if (window.lucide) {
      try {
        window.lucide.createIcons();
      } catch (_) {}
    }
  }

  function getVaultRpcUrl() {
    return resolveVaultRpcUrl(bundle);
  }

  function getVaultIdentityRecord() {
    return (
      slidesWallet.getIdentityRecord?.(slidesWallet.keypair?.address, {
        rpcUrl: getVaultRpcUrl(),
      }) || null
    );
  }

  function getClient() {
    const rpcUrl = getVaultRpcUrl();
    const vaultAddr = pickVaultAddrForRpc(bundle, rpcUrl);
    return new DiligenceVaultClient({
      rpcUrlFn: () => getVaultRpcUrl(),
      vaultAddr,
    });
  }

  function renderSidebarStatusPill() {
    const idRec = getVaultIdentityRecord();
    const handleLabel = idRec?.nickname
      ? `@${idRec.nickname}`
      : idRec?.identityAddr
      ? shortHex(idRec.identityAddr)
      : '';
    const pendingCount = adminRequests.filter((r) => r.status === DILIGENCE_STATUS.PENDING).length;

    // 1. Sync Admin / Data Room controls into the unified Hamburger Menu (never inside Contents!)
    if (latestState?.isViewerAdmin) {
      const needsKeySeal = !latestState?.unwrappedSlidesCek32 && !latestState?.bootClaimed;
      unifiedHdr?.setAdminMenuItems?.([
        {
          id: 'diligence-vault-admin',
          isAdmin: true,
          icon: needsKeySeal ? '🔑' : '🛡️',
          label: needsKeySeal ? 'Bind Data Room Admin Keys' : 'E2EE Data Room Approvals',
          sublabel: needsKeySeal
            ? 'One-Time Master Key Seal Required to Unlock Slides'
            : 'Approve, Extend & Revoke Slide Access',
          badgeText: needsKeySeal
            ? 'Seal Keys'
            : pendingCount > 0
              ? `${pendingCount} Pending`
              : `${adminTotalCount} Req`,
          badgeTone: needsKeySeal || pendingCount > 0 ? 'amber' : 'emerald',
          pendingCount: needsKeySeal ? 1 : pendingCount,
          onClick: () => {
            adminOpenedExplicitly = true;
            window.openVaultModal();
          },
        },
      ]);
    } else if (vaultUnlocked) {
      unifiedHdr?.setAdminMenuItems?.([
        {
          id: 'diligence-vault-viewer',
          isAdmin: false,
          icon: '🔓',
          label: `Data Room Unlocked ${handleLabel}`.trim(),
          sublabel: `E2EE Grant • ${formatExpiryLabel(latestState?.viewerExpiresAtUnix)}`,
          badgeText: 'Active',
          badgeTone: 'emerald',
          pendingCount: 0,
          onClick: () => {
            adminOpenedExplicitly = true;
            window.openVaultModal();
          },
        },
      ]);
    } else {
      unifiedHdr?.setAdminMenuItems?.([]);
    }

    // 2. Keep #contentsSidebar strictly for slide Contents (only show a quiet status chip if a visitor's request is pending)
    const existingBar = document.getElementById('diligenceVaultSidebarBar');
    if (!latestState?.isViewerAdmin && !vaultUnlocked && latestState?.viewerStatus === DILIGENCE_STATUS.PENDING) {
      const container = document.getElementById('diligenceSidebarContainer');
      if (!container || !container.parentElement) return;
      let bar = existingBar;
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'diligenceVaultSidebarBar';
        bar.className = 'pt-2';
        container.parentElement.insertBefore(bar, container);
      }
      bar.innerHTML = `
        <button
          type="button"
          id="slxOpenPendingVaultBtn"
          class="w-full px-3 py-2 rounded-xl bg-amber-950/65 hover:bg-amber-900/70 border border-amber-400/65 text-left transition flex items-center justify-between gap-2 cursor-pointer"
        >
          <span class="font-mono text-[10.5px] font-extrabold text-amber-200 truncate">
            &#9203; Request Pending Approval
          </span>
          <span class="shrink-0 font-mono text-[10px] text-amber-300 underline">Status</span>
        </button>
      `;
      bar.querySelector('#slxOpenPendingVaultBtn')?.addEventListener('click', () => {
        window.openVaultModal(getMainSlideBase());
      });
      return;
    }

    if (existingBar) {
      existingBar.remove();
    }
  }

  async function syncVaultState({ forceAdminList = false } = {}) {
    if (syncInFlight) return syncInFlight;
    const prevKey = `${unlockedForIdentity}|${vaultUnlocked}|${latestState?.viewerStatus ?? -1}|${
      latestState?.isViewerAdmin ? 1 : 0
    }|${adminTotalCount}|${adminRequests.filter((r) => r.status === DILIGENCE_STATUS.PENDING).length}`;
    syncInFlight = (async () => {
      try {
        const client = getClient();
        const state = await client.inspectViewerAndAdminState(slidesWallet);
        if (!state) return;
        latestState = state;

        if (state.isViewerAdmin && state.unwrappedInboxKeys) {
          if (forceAdminList || modalOpen || adminRequests.length === 0 || state.totalRequests !== adminTotalCount) {
            const listRes = await client.fetchDecryptedRequests(state.unwrappedInboxKeys, {
              offset: 0,
              limit: 32,
            });
            adminTotalCount = listRes.totalCount;
            adminRequests = (listRes.requests || []).slice().sort((a, b) => {
              const pa = a.status === DILIGENCE_STATUS.PENDING ? 0 : 1;
              const pb = b.status === DILIGENCE_STATUS.PENDING ? 0 : 1;
              if (pa !== pb) return pa - pb;
              return (b.reqBlock || 0) - (a.reqBlock || 0);
            });
          }
        } else {
          adminRequests = [];
          adminTotalCount = state.totalRequests || 0;
        }

        if (state.unwrappedSlidesCek32) {
          if (!vaultUnlocked || unlockedForIdentity !== state.myIdentityAddr) {
            await decryptAndRestoreSlides(state.unwrappedSlidesCek32);
            unlockedForIdentity = state.myIdentityAddr;
          }
          if (modalOpen && !adminOpenedExplicitly && pendingTargetSlide !== null) {
            const jumpIdx = pendingTargetSlide;
            pendingTargetSlide = null;
            window.closeVaultModal();
            if (typeof window.goToSlide === 'function') {
              window.goToSlide(jumpIdx);
            }
          }
        } else if (vaultUnlocked) {
          relockVaultInDom();
        }
      } catch (err) {
        console.warn('[DiligenceVault] sync error:', err?.message || err);
      } finally {
        renderSidebarStatusPill();
        if (modalOpen) {
          const nextKey = `${unlockedForIdentity}|${vaultUnlocked}|${latestState?.viewerStatus ?? -1}|${
            latestState?.isViewerAdmin ? 1 : 0
          }|${adminTotalCount}|${adminRequests.filter((r) => r.status === DILIGENCE_STATUS.PENDING).length}`;
          const modalEl = document.getElementById('vaultUnlockModal');
          const userTypingInModal =
            !busyLabel &&
            modalEl?.contains(document.activeElement) &&
            /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
          if (!userTypingInModal || nextKey !== prevKey) {
            renderModal();
          }
        }
      }
    })().finally(() => {
      syncInFlight = null;
    });
    return syncInFlight;
  }

  function captureDraftInputs(root) {
    if (!root) return;
    const map = [
      ['#dvNewNickInput', 'newNick'],
      ['#dvTakeoverCodeInput', 'takeoverCode'],
      ['#dvReqNameInput', 'reqName'],
      ['#dvReqFirmInput', 'reqFirm'],
      ['#dvReqEmailInput', 'reqEmail'],
      ['#dvReqNoteInput', 'reqNote'],
      ['#dvDirectGrantAddr', 'directGrantAddr'],
      ['#dvDirectGrantDays', 'directGrantDays'],
      ['#dvCharterOfficerAddr', 'charterOfficerAddr'],
      ['#dvBootstrapCodeInput', 'bootstrapCode'],
    ];
    for (const [sel, key] of map) {
      const el = root.querySelector(sel);
      if (el) draft[key] = el.value;
    }
    const bootDet = root.querySelector('#dvBootstrapDetails');
    if (bootDet) draft.bootstrapOpen = bootDet.open;
    const consentChk = root.querySelector('#dvReqConsentChk');
    if (consentChk) draft.reqConsent = Boolean(consentChk.checked);
  }

  function computeNickUiState() {
    const trimmedNick = String(draft.newNick || '').trim();
    const nickMatchesChk = Boolean(
      trimmedNick &&
        nickAvailability &&
        nickAvailability.normalized === trimmedNick.replace(/\s+/g, ' ').toLowerCase()
    );
    const isPendingTakeover = Boolean(nickMatchesChk && nickAvailability.isPendingTakeover);
    const isBlockedNick = Boolean(
      nickMatchesChk && !nickAvailability.available && !nickAvailability.isPendingTakeover
    );

    let statusClass = 'font-mono text-[10.5px] text-slate-400';
    let statusInnerHtml = 'Global unique @handle registered on-chain via IdentityRegistry.';
    if (nickMatchesChk) {
      if (nickAvailability.available) {
        statusClass = 'font-mono text-[10.5px] text-emerald-300';
        statusInnerHtml = `&#10003; "@${esc(
          nickAvailability.normalized
        )}" is available &mdash; click Deploy below`;
      } else if (isPendingTakeover) {
        statusClass = 'font-mono text-[10.5px] text-amber-300';
        statusInnerHtml = `&#128273; "@${esc(
          nickAvailability.normalized
        )}" is pre-deployed (${esc(shortHex(nickAvailability.ownerAddr))}) &mdash; enter takeover key below`;
      } else {
        statusClass = 'font-mono text-[10.5px] text-rose-300';
        statusInnerHtml = `&#10005; ${esc(nickAvailability.reason)}`;
      }
    }
    return {
      trimmedNick,
      nickMatchesChk,
      isPendingTakeover,
      isBlockedNick,
      statusClass,
      statusInnerHtml,
    };
  }

  function applyNickUiInPlace() {
    const modal = document.getElementById('vaultUnlockModal');
    if (!modal || !modalOpen) return false;
    const statusLine = modal.querySelector('#dvNickStatusLine');
    if (!statusLine) return false;
    const hadTakeoverBox = Boolean(modal.querySelector('#dvTakeoverCodeInput'));
    const st = computeNickUiState();
    if (hadTakeoverBox !== st.isPendingTakeover) {
      return false; // Structural toggle needed — let renderModal() rebuild & restore cursor
    }
    statusLine.className = st.statusClass;
    statusLine.innerHTML = st.statusInnerHtml;
    const pkBtn = modal.querySelector('#dvCreatePasskeyIdBtn');
    const brBtn = modal.querySelector('#dvCreateBrowserIdBtn');
    const disableBtns = Boolean(busyLabel || st.isBlockedNick);
    if (pkBtn) pkBtn.disabled = disableBtns;
    if (brBtn) brBtn.disabled = disableBtns;
    return true;
  }

  function scheduleNicknameCheck(rawNick) {
    if (nickCheckTimer) clearTimeout(nickCheckTimer);
    const trimmed = String(rawNick || '').trim();
    if (!trimmed) {
      nickAvailability = null;
      if (modalOpen && !applyNickUiInPlace()) {
        renderModal();
      }
      return;
    }
    const seq = ++nickCheckSeq;
    nickCheckTimer = setTimeout(async () => {
      try {
        const res = await checkNicknameAvailabilityOnChain(getVaultRpcUrl(), trimmed);
        if (seq !== nickCheckSeq || busyLabel) return;
        nickAvailability = res;
        if (modalOpen && !applyNickUiInPlace()) {
          renderModal();
        }
      } catch (_) {}
    }, 220);
  }

  function setBanner(tone, text) {
    statusBanner = text ? { tone, text } : null;
    if (modalOpen) renderModal();
  }

  function renderBannerHtml() {
    if (busyLabel) {
      return `
        <div class="px-3 py-2 rounded-xl bg-sky-950/75 border border-sky-400/50 text-sky-200 font-mono text-xs flex items-center gap-2">
          <span class="inline-block animate-spin">&#9696;</span>
          <span>${esc(busyLabel)}</span>
        </div>
      `;
    }
    if (!statusBanner?.text) return '';
    const cls =
      statusBanner.tone === 'ok'
        ? 'bg-emerald-950/75 border-emerald-400/60 text-emerald-200'
        : statusBanner.tone === 'err'
          ? 'bg-rose-950/80 border-rose-400/60 text-rose-200'
          : 'bg-sky-950/70 border-sky-400/50 text-sky-200';
    return `<div class="px-3 py-2 rounded-xl border font-mono text-xs leading-relaxed ${cls}">${esc(
      statusBanner.text
    )}</div>`;
  }

  function renderBootstrapFooterHtml() {
    if (
      !latestState ||
      latestState.bootClaimed ||
      (latestState.isViewerAdmin && latestState.unwrappedSlidesCek32)
    ) {
      return '';
    }
    const idRec = getVaultIdentityRecord();
    const hasId = Boolean(idRec?.identityAddr);
    const isCharterOfficerAwaitingSeal = Boolean(
      hasId && latestState.isViewerAdmin && !latestState.unwrappedSlidesCek32
    );
    const isOpen = draft.bootstrapOpen || isCharterOfficerAwaitingSeal;
    return `
      <details id="dvBootstrapDetails" ${isOpen ? 'open' : ''} class="pt-3 border-t border-slate-800 text-xs">
        <summary class="cursor-pointer font-mono text-[11px] ${
          isCharterOfficerAwaitingSeal ? 'text-emerald-300 font-extrabold' : 'text-slate-400 hover:text-amber-300'
        } select-none">
          &#128273; ${
            isCharterOfficerAwaitingSeal
              ? 'Superlexicon Pte. Ltd. Officer Verified — Seal Vault Keys & Wipe Bootstrap Slot'
              : hasId
                ? 'Charter Officer? Bind Your Identity to Data Room Keys (One-Time)'
                : 'Founder / Charter Owner? Claim @mano, Ratify Superlexicon Pte. Ltd. & Bind Admin'
          }
        </summary>
        <div class="mt-2.5 p-3 rounded-xl bg-slate-950/85 border border-amber-500/35 space-y-2">
          <p class="text-[11px] text-slate-300 leading-relaxed">
            ${
              hasId
                ? 'Enter your master authorization key once to prove ownership, seal the Data Room keys to your Charter-authorized Identity via ML-KEM-1024 + X25519, and permanently wipe the bootstrap slot on-chain.'
                : 'Enter your Founder Authorization Key once to claim pre-deployed <strong>@mano</strong> (100,000 SLX-COMMON), pass the First Shareholder Resolution ratifying <strong>Superlexicon Pte. Ltd.</strong>, activate <strong>@superlexicon</strong>, and seal the Data Room Admin keys.'
            }
          </p>
          <div class="flex flex-col sm:flex-row gap-2">
            <input
              id="dvBootstrapCodeInput"
              type="password"
              autocomplete="off"
              spellcheck="false"
              value="${esc(draft.bootstrapCode)}"
              placeholder="Founder / master authorization key (one-time)…"
              ${busyLabel ? 'disabled' : ''}
              class="flex-1 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 focus:border-amber-400 focus:outline-none font-mono text-xs text-white placeholder-slate-500 disabled:opacity-50"
            />
            <button
              type="button"
              id="dvClaimBootstrapBtn"
              ${busyLabel ? 'disabled' : ''}
              class="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-mono font-extrabold text-xs transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              ${hasId ? 'Bind Admin &amp; Wipe Slot' : 'Claim @mano, Ratify &amp; Bind'}
            </button>
          </div>
        </div>
      </details>
    `;
  }

  function renderStepProgressHtml(activeStep) {
    const s1Active = activeStep === 1;
    return `
      <div class="grid grid-cols-2 gap-2 p-1.5 rounded-xl bg-slate-950/90 border border-slate-800 font-mono text-[10.5px]">
        <div class="px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 ${
          s1Active
            ? 'bg-sky-500/20 border border-sky-400/70 text-sky-200 font-extrabold shadow-sm'
            : 'bg-emerald-500/15 border border-emerald-400/50 text-emerald-300 font-bold'
        }">
          <span class="shrink-0 w-4 h-4 rounded-full inline-flex items-center justify-center text-[10px] ${
            s1Active ? 'bg-sky-400 text-slate-950 font-extrabold' : 'bg-emerald-400 text-slate-950 font-extrabold'
          }">${s1Active ? '1' : '&#10003;'}</span>
          <span class="truncate">${s1Active ? 'Deploy or Recover Identity' : 'Identity Active'}</span>
        </div>
        <div class="px-2.5 py-1.5 rounded-lg flex items-center gap-1.5 ${
          !s1Active
            ? 'bg-emerald-500/20 border border-emerald-400/70 text-emerald-200 font-extrabold shadow-sm'
            : 'bg-slate-900/70 border border-slate-800 text-slate-500 font-semibold'
        }">
          <span class="shrink-0 w-4 h-4 rounded-full inline-flex items-center justify-center text-[10px] ${
            !s1Active ? 'bg-emerald-400 text-slate-950 font-extrabold' : 'bg-slate-800 text-slate-400'
          }">2</span>
          <span class="truncate">Request Slide Unlock</span>
        </div>
      </div>
    `;
  }

  function renderNoIdentityBodyHtml() {
    const webauthn = getWebAuthnEnvironmentSupport();
    const canPasskey = Boolean(webauthn?.supported);
    const { isPendingTakeover, isBlockedNick, statusClass, statusInnerHtml } = computeNickUiState();
    const nickHintHtml = `<div id="dvNickStatusLine" class="${statusClass}">${statusInnerHtml}</div>`;

    return `
      <div class="space-y-3">
        ${renderStepProgressHtml(1)}

        <p class="text-xs text-slate-300 leading-relaxed">
          Due Diligence slides (<strong class="text-white">B1&ndash;B6, T1&ndash;T6 &amp; M1&ndash;M4</strong>) use per-viewer <strong class="text-emerald-300">ML-KEM-1024 + X25519</strong> encryption governed by <strong class="text-sky-200">Superlexicon Pte. Ltd.</strong> You must first <strong class="text-white">deploy a new Identity</strong> (or recover an existing one) so the Data Room can seal a personal decryption key to you.
        </p>

        <!-- OPTION 1 (PRIMARY): FIRST-TIME VISITOR — DEPLOY A NEW IDENTITY -->
        <div class="p-3.5 rounded-xl bg-sky-950/30 border-2 border-sky-400/65 shadow-lg space-y-2.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="px-2 py-0.5 rounded-md bg-sky-400 text-slate-950 font-mono text-[10px] font-extrabold uppercase tracking-wider">
              New Visitor &bull; Start Here
            </span>
            <span class="font-mono text-[10px] text-sky-200/85">~5 sec &bull; No wallet extension</span>
          </div>
          <div>
            <div class="font-mono text-xs font-extrabold text-white">
              1. Deploy a New On-Chain Identity
            </div>
            <p class="mt-0.5 text-[11px] text-slate-300 leading-snug">
              Pick a unique public handle to mint your Identity &amp; Post-Quantum decryption keys in 1 block.
            </p>
          </div>

          <div class="space-y-1.5">
            <label for="dvNewNickInput" class="block font-mono text-[10.5px] font-bold text-sky-200 uppercase">
              Choose Unique Handle / Nickname (1&ndash;24 chars)
            </label>
            <input
              id="dvNewNickInput"
              type="text"
              maxlength="24"
              value="${esc(draft.newNick)}"
              placeholder="e.g. Alex Partner"
              ${busyLabel ? 'disabled' : ''}
              class="w-full px-3 py-2 rounded-xl bg-slate-950 border border-sky-400/45 focus:border-sky-300 focus:outline-none font-mono text-xs text-white placeholder-slate-500"
            />
            ${nickHintHtml}
          </div>

          ${
            isPendingTakeover
              ? `
                <div class="p-3 rounded-xl bg-amber-950/45 border border-amber-400/55 space-y-2">
                  <div class="font-mono text-[11px] font-extrabold text-amber-200">
                    &#128273; Claim Pre-Deployed "@${esc(nickAvailability.normalized)}" Ownership
                  </div>
                  <p class="text-[11px] text-slate-300 leading-relaxed">
                    Proves ownership via secp256k1 signature (never transmitting your key), binds your ${
                      canPasskey ? 'Hardware Passkey + ' : ''
                    }ML-KEM-1024 keys, ratifies <strong>Superlexicon Pte. Ltd.</strong> if Sole Director, and unlocks Admin Data Room keys.
                  </p>
                  <div class="flex flex-col sm:flex-row gap-2">
                    <input
                      id="dvTakeoverCodeInput"
                      type="password"
                      autocomplete="off"
                      spellcheck="false"
                      value="${esc(draft.takeoverCode)}"
                      placeholder="Takeover authorization key…"
                      ${busyLabel ? 'disabled' : ''}
                      class="flex-1 px-3 py-2 rounded-xl bg-slate-900 border border-amber-400/50 focus:border-amber-300 focus:outline-none font-mono text-xs text-white placeholder-slate-500"
                    />
                    <button
                      type="button"
                      id="dvClaimTakeoverInlineBtn"
                      ${busyLabel ? 'disabled' : ''}
                      class="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-mono font-extrabold text-xs transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      Claim &amp; Ratify &rarr;
                    </button>
                  </div>
                </div>
              `
              : `
                <div class="space-y-2 pt-0.5">
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    ${
                      canPasskey && platformBiometricReady !== false && !preferBrowserIdFallback
                        ? `
                          <button
                            type="button"
                            id="dvCreatePasskeyIdBtn"
                            ${busyLabel || isBlockedNick ? 'disabled' : ''}
                            class="py-2.5 px-3 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-mono font-extrabold text-xs transition cursor-pointer disabled:opacity-50 shadow"
                          >
                            &#128070; Fingerprint / FaceID Passkey
                          </button>
                          <button
                            type="button"
                            id="dvCreateBrowserIdBtn"
                            ${busyLabel || isBlockedNick ? 'disabled' : ''}
                            class="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-sky-400/45 text-sky-100 font-mono font-bold text-xs transition cursor-pointer disabled:opacity-50"
                            title="Instant 1-click setup in this browser — no fingerprint or device passkey setup required"
                          >
                            &#9889; 1-Click Browser Identity
                          </button>
                        `
                        : `
                          <button
                            type="button"
                            id="dvCreateBrowserIdBtn"
                            ${busyLabel || isBlockedNick ? 'disabled' : ''}
                            class="py-2.5 px-3 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-mono font-extrabold text-xs transition cursor-pointer disabled:opacity-50 shadow"
                            title="Recommended when this laptop has no fingerprint/FaceID sensor configured"
                          >
                            &#9889; 1-Click Browser Identity (No Passkey)
                          </button>
                          ${
                            canPasskey
                              ? `<button
                                  type="button"
                                  id="dvCreatePasskeyIdBtn"
                                  ${busyLabel || isBlockedNick ? 'disabled' : ''}
                                  class="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-mono font-bold text-xs transition cursor-pointer disabled:opacity-50"
                                >
                                  &#128241; Phone QR / Hardware Passkey
                                </button>`
                              : ''
                          }
                        `
                    }
                  </div>
                  <div class="px-2.5 py-2 rounded-lg bg-slate-950/75 border border-slate-800/90 text-[11px] text-slate-300 leading-snug space-y-1">
                    <div><strong class="text-sky-200">&#128070; Have TouchID / FaceID / Fingerprint set up?</strong> Use <strong>Passkey</strong> and touch your sensor.</div>
                    <div><strong class="text-emerald-300">&#128187; No biometrics set up on this laptop?</strong> Use <strong>&#9889; 1-Click Browser Identity</strong> &mdash; skips OS passkey setup completely (you can add a Passkey or Video-Selfie anytime later).</div>
                  </div>
                </div>
              `
          }
        </div>

        <!-- OPTION 2 (SECONDARY): RETURNING USER — EXISTING IDENTITY ONLY -->
        <div class="p-3.5 rounded-xl bg-slate-950/85 border border-slate-700/90 space-y-2.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <span class="px-2 py-0.5 rounded-md bg-slate-800 border border-amber-400/45 text-amber-300 font-mono text-[10px] font-bold uppercase tracking-wider">
              Existing Identity Owners Only
            </span>
          </div>
          <div>
            <div class="font-mono text-xs font-extrabold text-slate-100">
              2. Already Deployed a SuperLexicon Identity?
            </div>
            <p class="mt-0.5 text-[11px] text-slate-400 leading-snug">
              Use <strong class="text-slate-200">Passkey Sign-In</strong> only if you previously registered a Passkey on SuperLexicon (stored in your OS / hardware key vault). Use <strong class="text-slate-200">Video-Selfie Recovery</strong> to restore your Identity &amp; decryption keys onto a new device or cleared browser.
            </p>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              id="dvPasskeySignInBtn"
              ${busyLabel || !canPasskey ? 'disabled' : ''}
              class="px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/60 text-emerald-200 font-mono font-bold text-xs transition cursor-pointer disabled:opacity-50"
            >
              &#128272; Sign In with Existing Passkey
            </button>
            <button
              type="button"
              id="dvVideoSelfieRecoverBtn"
              ${busyLabel ? 'disabled' : ''}
              class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-sky-400/50 text-sky-200 font-mono font-bold text-xs transition cursor-pointer disabled:opacity-50"
            >
              &#127909; Recover via Video-Selfie
            </button>
          </div>
        </div>

        ${renderBootstrapFooterHtml()}
      </div>
    `;
  }

  function renderViewerBodyHtml(idRec) {
    const webauthn = getWebAuthnEnvironmentSupport();
    const canPasskey = Boolean(webauthn?.supported);
    const status = latestState?.viewerStatus ?? DILIGENCE_STATUS.NONE;
    const isGrantedActive = Boolean(latestState?.unwrappedSlidesCek32);
    if (!draft.reqName && (idRec.fullName || idRec.nickname)) {
      draft.reqName = idRec.fullName || idRec.nickname;
    }

    const identityStrip = `
      <div class="px-3 py-2 rounded-xl bg-slate-950/90 border border-slate-800 flex items-center justify-between gap-2 flex-wrap">
        <div class="font-mono text-xs text-slate-200 truncate">
          <span class="text-emerald-400 font-bold">&#129703; @${esc(idRec.nickname || 'viewer')}</span>
          <span class="text-slate-500 ml-1.5">${esc(shortHex(idRec.identityAddr))}</span>
        </div>
        <div class="flex items-center gap-2.5 flex-wrap">
          ${statusBadgeHtml(status, latestState?.viewerExpiresAtUnix)}
          ${
            canPasskey
              ? `<button type="button" id="dvSwitchIdentityBtn" class="font-mono text-[10.5px] text-sky-300 hover:text-white underline cursor-pointer">
                  Switch Passkey
                </button>`
              : ''
          }
          <button type="button" id="dvNewIdentitySessionBtn" class="font-mono text-[10.5px] text-slate-400 hover:text-white underline cursor-pointer" title="Switch to a fresh browser session to deploy or recover another Identity">
            New / Other
          </button>
        </div>
      </div>
    `;

    if (isGrantedActive) {
      return `
        <div class="space-y-3.5">
          ${identityStrip}
          <div class="p-4 rounded-xl bg-emerald-950/45 border border-emerald-400/50 space-y-2">
            <div class="font-mono text-xs font-extrabold text-emerald-300">
              &#9989; Per-User E2EE Grant Active (Epoch #${esc(latestState.cekEpoch)})
            </div>
            <p class="text-xs text-slate-300 leading-relaxed">
              Your Identity unwrapped the 256-bit AES-GCM content key locally via <span class="font-mono text-emerald-200">ML-KEM-1024 + X25519</span>. Access validity: <strong>${esc(
                formatExpiryLabel(latestState.viewerExpiresAtUnix)
              )}</strong> (Block #${esc(latestState.viewerGrantBlock)}).
            </p>
            <button
              type="button"
              id="dvJumpToDiligenceBtn"
              class="w-full mt-1 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-mono font-extrabold text-xs transition cursor-pointer"
            >
              Open Due Diligence Slides (B1&ndash;M4) &rarr;
            </button>
          </div>
          ${renderBootstrapFooterHtml()}
        </div>
      `;
    }

    if (latestState?.isViewerAdmin && !latestState?.unwrappedSlidesCek32 && !latestState?.bootClaimed) {
      return `
        <div class="space-y-3.5">
          ${identityStrip}
          <div class="p-4 rounded-xl bg-amber-950/45 border border-amber-400/60 space-y-3">
            <div class="font-mono text-xs font-extrabold text-amber-200">
              &#128273; One-Time Data Room Key Seal Required for @${esc(idRec.nickname || 'mano')}
            </div>
            <p class="text-xs text-slate-300 leading-relaxed">
              Your Identity is verified on-chain as an active Director/Officer of <strong class="text-white">Superlexicon Pte. Ltd.</strong>, and your <span class="font-mono text-emerald-200">ML-KEM-1024 + X25519</span> public keys are live. Enter your Founder Master Key once below to seal the Data Room decryption keys to your Passkey Identity, permanently wipe the bootstrap slot on-chain, and unlock all 16 Due Diligence slides.
            </p>
            <div class="flex flex-col sm:flex-row gap-2">
              <input
                id="dvBootstrapCodeInput"
                type="password"
                autocomplete="off"
                spellcheck="false"
                value="${esc(draft.bootstrapCode)}"
                placeholder="Enter Founder / Master Authorization Key (SLXR-MASTER-…)…"
                ${busyLabel ? 'disabled' : ''}
                class="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 focus:border-amber-400 focus:outline-none font-mono text-xs text-white placeholder-slate-500 disabled:opacity-50"
              />
              <button
                type="button"
                id="dvClaimBootstrapBtn"
                ${busyLabel ? 'disabled' : ''}
                class="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-mono font-extrabold text-xs transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                Seal Keys &amp; Unlock Slides
              </button>
            </div>
          </div>
        </div>
      `;
    }

    if (status === DILIGENCE_STATUS.PENDING && !showUpdatePendingForm) {
      return `
        <div class="space-y-3.5">
          ${identityStrip}
          <div class="p-4 rounded-xl bg-amber-950/40 border border-amber-400/55 space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-xs font-extrabold text-amber-300">
                &#9203; Encrypted Request Submitted (Block #${esc(latestState?.viewerReqBlock || '—')})
              </span>
              <button type="button" id="dvRefreshViewerBtn" class="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 font-mono text-[10.5px] text-sky-300 hover:text-white cursor-pointer">
                &#8635; Check Now
              </button>
            </div>
            <p class="text-xs text-slate-300 leading-relaxed">
              Your details are sealed to the Vault Inbox with <span class="font-mono text-amber-200">ML-KEM-1024 + X25519</span>. As soon as the Admin approves your Identity, this browser will automatically unwrap your E2EE grant and unlock all 16 Due Diligence slides.
            </p>
            <button
              type="button"
              id="dvEditPendingReqBtn"
              class="font-mono text-[11px] text-slate-400 hover:text-white underline cursor-pointer"
            >
              Update submitted request details…
            </button>
          </div>
          ${renderBootstrapFooterHtml()}
        </div>
      `;
    }

    let priorNotice = '';
    if (latestState?.isExpired) {
      priorNotice =
        '<div class="px-3 py-2 rounded-xl bg-amber-950/60 border border-amber-400/50 font-mono text-[11px] text-amber-200">Your previous time-bounded E2EE grant has expired. Submit a renewal request below.</div>';
    } else if (status === DILIGENCE_STATUS.REVOKED) {
      priorNotice =
        '<div class="px-3 py-2 rounded-xl bg-rose-950/60 border border-rose-400/50 font-mono text-[11px] text-rose-200">Your previous grant was revoked on-chain. You may submit a new access request below.</div>';
    } else if (status === DILIGENCE_STATUS.REJECTED) {
      priorNotice =
        '<div class="px-3 py-2 rounded-xl bg-rose-950/60 border border-rose-400/50 font-mono text-[11px] text-rose-200">Your previous request was declined. You may submit updated details below.</div>';
    }

    return `
      <form id="dvRequestAccessForm" class="space-y-3">
        ${renderStepProgressHtml(2)}
        ${identityStrip}
        ${priorNotice}
        <p class="text-xs text-slate-300 leading-relaxed">
          Request per-viewer E2EE access to <strong class="text-white">B1&ndash;B6, T1&ndash;T6 &amp; M1&ndash;M4</strong>. Your contact metadata is E2EE-encrypted to the Admin Inbox &mdash; never readable in plaintext on-chain.
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label class="block font-mono text-[10px] font-bold text-slate-400 uppercase mb-1">Full Name *</label>
            <input
              id="dvReqNameInput"
              type="text"
              required
              maxlength="80"
              value="${esc(draft.reqName)}"
              placeholder="Jane Doe"
              ${busyLabel ? 'disabled' : ''}
              class="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 focus:border-emerald-400 focus:outline-none font-mono text-xs text-white placeholder-slate-500"
            />
          </div>
          <div>
            <label class="block font-mono text-[10px] font-bold text-slate-400 uppercase mb-1">Firm / Organization *</label>
            <input
              id="dvReqFirmInput"
              type="text"
              required
              maxlength="96"
              value="${esc(draft.reqFirm)}"
              placeholder="Horizon Ventures"
              ${busyLabel ? 'disabled' : ''}
              class="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 focus:border-emerald-400 focus:outline-none font-mono text-xs text-white placeholder-slate-500"
            />
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label class="block font-mono text-[10px] font-bold text-slate-400 uppercase mb-1">Work Email</label>
            <input
              id="dvReqEmailInput"
              type="email"
              maxlength="96"
              value="${esc(draft.reqEmail)}"
              placeholder="jane@firm.vc"
              ${busyLabel ? 'disabled' : ''}
              class="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 focus:border-emerald-400 focus:outline-none font-mono text-xs text-white placeholder-slate-500"
            />
          </div>
          <div>
            <label class="block font-mono text-[10px] font-bold text-slate-400 uppercase mb-1">Note / Context</label>
            <input
              id="dvReqNoteInput"
              type="text"
              maxlength="240"
              value="${esc(draft.reqNote)}"
              placeholder="Series Seed / Technical DD"
              ${busyLabel ? 'disabled' : ''}
              class="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 focus:border-emerald-400 focus:outline-none font-mono text-xs text-white placeholder-slate-500"
            />
          </div>
        </div>
        <label class="flex items-start gap-2.5 px-3 py-2 rounded-xl bg-slate-950/75 border border-slate-700/80 text-[11px] text-slate-300 leading-snug cursor-pointer">
          <input
            id="dvReqConsentChk"
            type="checkbox"
            required
            ${draft.reqConsent ? 'checked' : ''}
            ${busyLabel ? 'disabled' : ''}
            class="mt-0.5 rounded border-slate-600 accent-emerald-400 cursor-pointer"
          />
          <span>
            I consent to <strong class="text-white">Superlexicon Pte. Ltd.</strong> processing my submitted contact details solely to verify eligibility and manage Data Room access in accordance with the
            <button type="button" data-dv-legal-tab="privacy" class="underline text-sky-300 hover:text-sky-200 cursor-pointer bg-transparent border-0 p-0 font-semibold">Privacy Policy</button>
            and
            <button type="button" data-dv-legal-tab="terms" class="underline text-sky-300 hover:text-sky-200 cursor-pointer bg-transparent border-0 p-0 font-semibold">Terms &amp; Conditions</button>.
          </span>
        </label>
        <div class="flex items-center gap-2 pt-1">
          <button
            type="submit"
            ${busyLabel ? 'disabled' : ''}
            class="flex-1 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-mono font-extrabold text-xs transition cursor-pointer disabled:opacity-50"
          >
            &#128232; Submit Encrypted Access Request
          </button>
          ${
            showUpdatePendingForm
              ? `<button type="button" id="dvCancelEditPendingBtn" class="px-3 py-2.5 rounded-xl bg-slate-800 text-slate-300 font-mono text-xs cursor-pointer">Cancel</button>`
              : ''
          }
        </div>
        ${renderBootstrapFooterHtml()}
      </form>
    `;
  }

  function renderAdminBodyHtml(idRec) {
    const pendingCount = adminRequests.filter((r) => r.status === DILIGENCE_STATUS.PENDING).length;
    const rowsHtml =
      adminRequests.length === 0
        ? `<div class="p-5 rounded-xl bg-slate-950/70 border border-slate-800 text-center font-mono text-xs text-slate-400">
            No viewer access requests on this subnet yet. Share the deck URL &mdash; viewers will appear here with E2EE-decrypted details.
          </div>`
        : adminRequests
            .map((req) => {
              const d = req.details || {};
              const title = d.name || d.handle || shortHex(req.identityAddr);
              const firm = d.firm ? ` · ${d.firm}` : '';
              const email = d.email ? d.email : '';
              const note = d.note ? d.note : '';
              const handle = d.handle ? `@${d.handle}` : '';
              const isGranted = req.status === DILIGENCE_STATUS.GRANTED;
              const isPending = req.status === DILIGENCE_STATUS.PENDING;
              return `
                <div class="p-3 rounded-xl bg-slate-950/85 border ${
                  isPending ? 'border-amber-400/60' : 'border-slate-800'
                } space-y-2">
                  <div class="flex items-start justify-between gap-2 flex-wrap">
                    <div class="min-w-0">
                      <div class="font-mono text-xs font-extrabold text-white">
                        ${esc(title)}<span class="text-sky-300">${esc(firm)}</span>
                      </div>
                      <div class="font-mono text-[10.5px] text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                        ${handle ? `<span class="text-emerald-300">${esc(handle)}</span>` : ''}
                        ${email ? `<span>${esc(email)}</span>` : ''}
                        <span title="${esc(req.identityAddr)}">${esc(req.identityAddr)}</span>
                        <span>&bull; Blk #${esc(req.reqBlock)}</span>
                        ${
                          isGranted
                            ? `<span class="text-emerald-300">&bull; ${esc(
                                formatExpiryLabel(req.expiresAtUnix)
                              )}</span>`
                            : ''
                        }
                      </div>
                    </div>
                    <div>${statusBadgeHtml(req.status, req.expiresAtUnix)}</div>
                  </div>
                  ${
                    note
                      ? `<div class="px-2.5 py-1.5 rounded-lg bg-slate-900/90 border border-slate-800 text-xs text-slate-300">${esc(
                          note
                        )}</div>`
                      : ''
                  }
                  <div class="flex items-center justify-end gap-2 flex-wrap pt-0.5">
                    <select
                      data-exp-for="${esc(req.identityAddr)}"
                      ${busyLabel ? 'disabled' : ''}
                      class="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 font-mono text-[11px] text-slate-200"
                    >
                      <option value="30">30 Days</option>
                      <option value="7">7 Days</option>
                      <option value="90">90 Days</option>
                      <option value="0">Unlimited</option>
                    </select>
                    <button
                      type="button"
                      data-grant-addr="${esc(req.identityAddr)}"
                      data-grant-secp="${esc(d.secpPub64Hex || '')}"
                      ${busyLabel ? 'disabled' : ''}
                      class="px-3 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-mono font-extrabold text-[11px] transition cursor-pointer disabled:opacity-50"
                    >
                      ${isGranted ? '&#128260; Renew Grant' : '&#9989; Grant &amp; Encrypt'}
                    </button>
                    ${
                      isPending
                        ? `<button
                            type="button"
                            data-reject-addr="${esc(req.identityAddr)}"
                            ${busyLabel ? 'disabled' : ''}
                            class="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-950 border border-slate-700 hover:border-rose-400/60 text-slate-300 hover:text-rose-200 font-mono text-[11px] transition cursor-pointer disabled:opacity-50"
                          >
                            &#10005; Decline
                          </button>`
                        : ''
                    }
                    ${
                      isGranted
                        ? `<button
                            type="button"
                            data-revoke-addr="${esc(req.identityAddr)}"
                            ${busyLabel ? 'disabled' : ''}
                            class="px-2.5 py-1 rounded-lg bg-rose-950/80 hover:bg-rose-900 border border-rose-400/60 text-rose-200 font-mono font-bold text-[11px] transition cursor-pointer disabled:opacity-50"
                          >
                            &#128721; Revoke
                          </button>`
                        : ''
                    }
                  </div>
                </div>
              `;
            })
            .join('');

    return `
      <div class="space-y-3.5">
        <div class="px-3 py-2 rounded-xl bg-emerald-950/45 border border-emerald-400/45 flex items-center justify-between gap-2 flex-wrap">
          <div class="font-mono text-xs text-emerald-200">
            <strong>&#128737;&#65039; Admin @${esc(idRec?.nickname || 'admin')}</strong>
            <span class="text-slate-400 ml-1.5">Epoch #${esc(latestState.cekEpoch)} &bull; ${esc(
              pendingCount
            )} Pending / ${esc(adminTotalCount)} Total</span>
          </div>
          <div class="flex items-center gap-2">
            <button
              type="button"
              id="dvRefreshAdminBtn"
              ${busyLabel ? 'disabled' : ''}
              class="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 font-mono text-[11px] text-sky-300 cursor-pointer"
            >
              &#8635; Refresh
            </button>
            <button
              type="button"
              id="dvJumpToDiligenceBtn"
              class="px-2.5 py-1 rounded-lg bg-emerald-400/20 hover:bg-emerald-400/30 border border-emerald-400/50 font-mono text-[11px] font-bold text-emerald-200 cursor-pointer"
            >
              View Slides &rarr;
            </button>
          </div>
        </div>

        <div class="max-h-[46vh] overflow-y-auto space-y-2 pr-1">
          ${rowsHtml}
        </div>

        <form id="dvDirectGrantForm" class="p-3 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
          <div class="font-mono text-[10.5px] font-bold text-slate-400 uppercase">
            Direct Pre-Grant by Viewer Identity Address (0x…)
          </div>
          <div class="flex flex-col sm:flex-row gap-2">
            <input
              id="dvDirectGrantAddr"
              type="text"
              value="${esc(draft.directGrantAddr)}"
              placeholder="0x… Viewer Identity contract address"
              ${busyLabel ? 'disabled' : ''}
              class="flex-1 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 focus:border-emerald-400 focus:outline-none font-mono text-xs text-white placeholder-slate-500"
            />
            <select
              id="dvDirectGrantDays"
              ${busyLabel ? 'disabled' : ''}
              class="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 font-mono text-xs text-slate-200"
            >
              <option value="30" ${draft.directGrantDays === '30' ? 'selected' : ''}>30 Days</option>
              <option value="7" ${draft.directGrantDays === '7' ? 'selected' : ''}>7 Days</option>
              <option value="90" ${draft.directGrantDays === '90' ? 'selected' : ''}>90 Days</option>
              <option value="0" ${draft.directGrantDays === '0' ? 'selected' : ''}>Unlimited</option>
            </select>
            <button
              type="submit"
              ${busyLabel ? 'disabled' : ''}
              class="px-3.5 py-1.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-mono font-extrabold text-xs transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              Seal &amp; Grant
            </button>
          </div>
        </form>

        ${
          latestState?.sovereignCharterAddr &&
          latestState.sovereignCharterAddr !== '0x0000000000000000000000000000000000000000'
            ? `
              <form id="dvCharterOfficerSealForm" class="p-3 rounded-xl bg-slate-950/80 border border-emerald-500/30 space-y-2">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                  <span class="font-mono text-[10.5px] font-bold text-emerald-300 uppercase">
                    &#127970; Superlexicon Pte. Ltd. Charter Co-Admin Key Seal
                  </span>
                  <span class="font-mono text-[10px] text-slate-400">
                    Charter ${esc(shortHex(latestState.sovereignCharterAddr))}
                  </span>
                </div>
                <div class="flex flex-col sm:flex-row gap-2">
                  <input
                    id="dvCharterOfficerAddr"
                    type="text"
                    value="${esc(draft.charterOfficerAddr)}"
                    placeholder="0x… Appointed Charter Director / CEO / COO / CTO Identity"
                    ${busyLabel ? 'disabled' : ''}
                    class="flex-1 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 focus:border-emerald-400 focus:outline-none font-mono text-xs text-white placeholder-slate-500"
                  />
                  <button
                    type="submit"
                    ${busyLabel ? 'disabled' : ''}
                    class="px-3.5 py-1.5 rounded-xl bg-emerald-400/20 hover:bg-emerald-400/30 border border-emerald-400/50 text-emerald-200 font-mono font-bold text-xs transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    &#128273; Seal Admin Keys
                  </button>
                </div>
              </form>
            `
            : ''
        }
      </div>
    `;
  }

  function computeExpiryUnix(daysStr) {
    const days = Number(daysStr || 0);
    if (!Number.isFinite(days) || days <= 0) return 0;
    return Math.floor(Date.now() / 1000) + Math.round(days * 86400);
  }

  async function runAction(label, fn) {
    if (busyLabel) return;
    const modal = document.getElementById('vaultUnlockModal');
    captureDraftInputs(modal);
    busyLabel = label;
    statusBanner = null;
    renderModal();
    try {
      await fn();
    } catch (err) {
      setBanner('err', err?.message || String(err));
    } finally {
      busyLabel = '';
      if (modalOpen) renderModal();
    }
  }

  function focusPrimaryModalInput() {
    if (typeof window === 'undefined' || !modalOpen || busyLabel) return;
    const isFinePointer = !window.matchMedia || window.matchMedia('(pointer: fine)').matches;
    if (!isFinePointer) return;
    const modal = document.getElementById('vaultUnlockModal');
    if (!modal) return;
    const step1Nick = modal.querySelector('#dvNewNickInput');
    if (step1Nick) {
      step1Nick.focus();
      return;
    }
    const step2Name = modal.querySelector('#dvReqNameInput');
    const step2Firm = modal.querySelector('#dvReqFirmInput');
    if (step2Name && !step2Name.value.trim()) {
      step2Name.focus();
    } else if (step2Firm && !step2Firm.value.trim()) {
      step2Firm.focus();
    }
  }

  function renderModal() {
    const modal = document.getElementById('vaultUnlockModal');
    if (!modal) return;

    // Preserve active input focus & cursor range across full innerHTML re-renders
    let prevFocus = null;
    const activeEl = document.activeElement;
    if (
      activeEl &&
      modal.contains(activeEl) &&
      activeEl.id &&
      /^(INPUT|TEXTAREA)$/.test(activeEl.tagName || '')
    ) {
      let selStart = null;
      let selEnd = null;
      try {
        selStart = activeEl.selectionStart;
        selEnd = activeEl.selectionEnd;
      } catch (_) {}
      prevFocus = { id: activeEl.id, selStart, selEnd };
    }

    captureDraftInputs(modal);

    const vaultRpc = getVaultRpcUrl();
    const idRec = getVaultIdentityRecord();
    const isAdmin = Boolean(latestState?.isViewerAdmin && latestState?.unwrappedSlidesCek32);
    const vaultShort = latestState?.vaultAddr
      ? shortHex(latestState.vaultAddr)
      : shortHex(pickVaultAddrForRpc(bundle, vaultRpc));

    const cardMaxW = isAdmin ? 'max-w-2xl' : 'max-w-lg';
    const heading = isAdmin
      ? 'Due Diligence Data Room — Admin Grants'
      : 'Due Diligence E2EE Data Room';

    let bodyHtml;
    if (!idRec?.identityAddr) {
      bodyHtml = renderNoIdentityBodyHtml();
    } else if (isAdmin) {
      bodyHtml = renderAdminBodyHtml(idRec);
    } else {
      bodyHtml = renderViewerBodyHtml(idRec);
    }

    modal.innerHTML = `
      <div class="w-full ${cardMaxW} rounded-2xl bg-slate-900 border border-slate-700 p-5 shadow-2xl space-y-3.5 max-h-[92vh] overflow-y-auto">
        <div class="flex items-start justify-between gap-3">
          <div>
            <div class="flex items-center gap-2 font-mono text-sm font-extrabold text-white">
              <span>&#128737;&#65039;</span>
              <span>${esc(heading)}</span>
            </div>
            <div class="mt-0.5 font-mono text-[10.5px] text-slate-400">
              ML-KEM-1024 + X25519 &bull; Per-Viewer E2EE &bull; HFS ${esc(vaultShort)}
            </div>
          </div>
          <button
            type="button"
            id="dvCloseModalBtn"
            class="text-slate-400 hover:text-white font-mono text-sm px-1.5 py-0.5 cursor-pointer"
          >&#10005;</button>
        </div>

        ${
          legacyLinkNotice
            ? `<div class="px-3 py-2 rounded-xl bg-amber-950/70 border border-amber-400/55 font-mono text-[11px] text-amber-200">${esc(
                legacyLinkNotice
              )}</div>`
            : ''
        }
        ${renderBannerHtml()}
        ${bodyHtml}
      </div>
    `;

    modal.querySelector('#dvCloseModalBtn')?.addEventListener('click', () => window.closeVaultModal());

    modal.querySelector('#dvPasskeySignInBtn')?.addEventListener('click', () =>
      runAction('Scanning Passkey & verifying Identity on-chain…', async () => {
        try {
          await slidesWallet.signInWithPasskey({
            rpcUrl: getVaultRpcUrl(),
            onStatus: (msg) => {
              busyLabel = msg;
              renderModal();
            },
          });
        } catch (err) {
          const rawMsg = String(err?.message || err || '');
          if (
            err?.name === 'NotAllowedError' ||
            /NotAllowedError|not allowed|timed out|cancelled|canceled|userHandle|no passkey/i.test(rawMsg)
          ) {
            throw new Error(
              'No existing SuperLexicon Passkey was verified on this device. First time here? Enter a handle in Box 1 above and click Deploy instead (or use Video-Selfie Recovery).'
            );
          }
          throw err;
        }
        unifiedHdr?.refresh?.();
        await syncVaultState({ forceAdminList: true });
        setBanner('ok', 'Signed in with Passkey Identity.');
      })
    );

    modal.querySelector('#dvSwitchIdentityBtn')?.addEventListener('click', () =>
      runAction('Scanning Passkey to switch Identity…', async () => {
        try {
          await slidesWallet.signInWithPasskey({
            rpcUrl: getVaultRpcUrl(),
            onStatus: (msg) => {
              busyLabel = msg;
              renderModal();
            },
          });
        } catch (err) {
          const rawMsg = String(err?.message || err || '');
          if (
            err?.name === 'NotAllowedError' ||
            /NotAllowedError|not allowed|timed out|cancelled|canceled|userHandle|no passkey/i.test(rawMsg)
          ) {
            throw new Error(
              'Passkey scan cancelled or no other Passkey stored on this device. To deploy or recover a different Identity without a Passkey, click "New / Other".'
            );
          }
          throw err;
        }
        unifiedHdr?.refresh?.();
        await syncVaultState({ forceAdminList: true });
      })
    );

    modal.querySelector('#dvNewIdentitySessionBtn')?.addEventListener('click', () => {
      const curRec = getVaultIdentityRecord();
      if (
        curRec?.identityAddr &&
        !curRec.passkeyCustody &&
        typeof window.confirm === 'function' &&
        !window.confirm(
          `Switch away from browser Identity "@${curRec.nickname || shortHex(curRec.identityAddr)}" to deploy or sign in to a different Identity?`
        )
      ) {
        return;
      }
      draft.newNick = '';
      draft.reqName = '';
      nickAvailability = null;
      slidesWallet.generateNewKeypair?.();
      unifiedHdr?.refresh?.();
      renderModal();
      setTimeout(() => focusPrimaryModalInput(), 30);
    });

    modal.querySelector('#dvVideoSelfieRecoverBtn')?.addEventListener('click', () => {
      window.closeVaultModal();
      unifiedHdr?.walletUi?.openModal?.('security');
    });

    modal.querySelector('#dvCreatePasskeyIdBtn')?.addEventListener('click', () => {
      const nick = String(modal.querySelector('#dvNewNickInput')?.value || draft.newNick || '').trim();
      if (!nick) {
        setBanner('err', 'Step 1: Enter a unique handle (1–24 chars) in Box 1 first, then click Passkey or 1-Click Browser Identity.');
        setTimeout(() => document.getElementById('dvNewNickInput')?.focus(), 0);
        return;
      }
      runAction('Creating 1-block Passkey Identity…', async () => {
        draft.newNick = nick;
        if (!draft.reqName) draft.reqName = nick;
        try {
          await slidesWallet.deploySeedlessPasskeyIdentity(nick, {
            rpcUrl: getVaultRpcUrl(),
            attachmentMode: platformBiometricReady === false || preferBrowserIdFallback ? 'auto' : 'platform',
            onStatus: (msg) => {
              busyLabel = msg;
              renderModal();
            },
          });
        } catch (err) {
          const rawMsg = String(err?.message || err || '');
          if (
            err?.name === 'NotAllowedError' ||
            /NotAllowedError|not allowed|timed out|cancelled|canceled/i.test(rawMsg)
          ) {
            preferBrowserIdFallback = true;
            throw new Error(
              'No biometrics configured on this laptop (or Passkey prompt was cancelled)? Just click "⚡ 1-Click Browser Identity (No Passkey)" below — it deploys your Identity immediately with zero device passkey setup!'
            );
          }
          throw err;
        }
        unifiedHdr?.refresh?.();
        await syncVaultState();
        setBanner('ok', 'Passkey Identity deployed! Complete Step 2 below to request slide access.');
        setTimeout(() => focusPrimaryModalInput(), 40);
      });
    });

    modal.querySelector('#dvCreateBrowserIdBtn')?.addEventListener('click', () => {
      const nick = String(modal.querySelector('#dvNewNickInput')?.value || draft.newNick || '').trim();
      if (!nick) {
        setBanner('err', 'Step 1: Enter a unique handle (1–24 chars) in Box 1 first, then click "1-Click Browser Identity".');
        setTimeout(() => document.getElementById('dvNewNickInput')?.focus(), 0);
        return;
      }
      runAction('Deploying 1-block Browser Identity…', async () => {
        draft.newNick = nick;
        if (!draft.reqName) draft.reqName = nick;
        await slidesWallet.deployUnifiedIdentityWithNickname(nick, {
          rpcUrl: getVaultRpcUrl(),
          onStatus: (msg) => {
            busyLabel = msg;
            renderModal();
          },
        });
        unifiedHdr?.refresh?.();
        await syncVaultState();
        setBanner('ok', 'Browser Identity deployed! Complete Step 2 below to request slide access.');
        setTimeout(() => focusPrimaryModalInput(), 40);
      });
    });

    modal.querySelectorAll('[data-dv-legal-tab]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const tab = btn.getAttribute('data-dv-legal-tab') || 'privacy';
        window.openSlxLegalModal?.(tab);
      });
    });

    modal.querySelector('#dvRequestAccessForm')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      runAction('Encrypting request with ML-KEM-1024 + X25519 & submitting on-chain…', async () => {
        const name = String(draft.reqName || '').trim();
        const firm = String(draft.reqFirm || '').trim();
        if (!name || !firm) throw new Error('Full Name and Firm / Organization are required.');
        const consentEl = modal.querySelector('#dvReqConsentChk');
        if (consentEl && !consentEl.checked) {
          throw new Error('Please acknowledge the Privacy Policy and Terms & Conditions to submit your request.');
        }
        const submitOnce = () =>
          getClient().submitAccessRequest(slidesWallet, {
            name,
            firm,
            email: draft.reqEmail,
            note: draft.reqNote,
          });
        try {
          await submitOnce();
        } catch (err) {
          const msg = String(err?.message || err || '');
          if (/WebSocket|timeout|closed|unreachable/i.test(msg)) {
            await new Promise((r) => setTimeout(r, 350));
            await submitOnce();
          } else {
            throw err;
          }
        }
        showUpdatePendingForm = false;
        await syncVaultState();
        setBanner('ok', 'Encrypted access request recorded on-chain. Slides will unlock automatically once approved.');
      });
    });

    modal.querySelector('#dvEditPendingReqBtn')?.addEventListener('click', () => {
      showUpdatePendingForm = true;
      renderModal();
    });

    modal.querySelector('#dvCancelEditPendingBtn')?.addEventListener('click', () => {
      showUpdatePendingForm = false;
      renderModal();
    });

    modal.querySelector('#dvRefreshViewerBtn')?.addEventListener('click', () =>
      runAction('Checking on-chain grant status…', async () => {
        await syncVaultState();
      })
    );

    modal.querySelector('#dvRefreshAdminBtn')?.addEventListener('click', () =>
      runAction('Refreshing encrypted requests…', async () => {
        await syncVaultState({ forceAdminList: true });
      })
    );

    modal.querySelector('#dvJumpToDiligenceBtn')?.addEventListener('click', () => {
      const target = pendingTargetSlide ?? getMainSlideBase();
      pendingTargetSlide = null;
      window.closeVaultModal();
      if (typeof window.goToSlide === 'function') {
        window.goToSlide(target);
      }
    });

    const newNickEl = modal.querySelector('#dvNewNickInput');
    if (newNickEl) {
      newNickEl.addEventListener('input', (ev) => {
        draft.newNick = ev.target.value;
        scheduleNicknameCheck(draft.newNick);
      });
      newNickEl.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        if (busyLabel) return;
        const takeoverEl = modal.querySelector('#dvTakeoverCodeInput');
        if (takeoverEl) {
          if (takeoverEl.value.trim()) {
            modal.querySelector('#dvClaimTakeoverInlineBtn')?.click();
          } else {
            takeoverEl.focus();
          }
          return;
        }
        const primaryCreateBtn = modal.querySelector(
          '#dvCreatePasskeyIdBtn:not([disabled]), #dvCreateBrowserIdBtn:not([disabled])'
        );
        primaryCreateBtn?.click();
      });
    }

    modal.querySelector('#dvTakeoverCodeInput')?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        modal.querySelector('#dvClaimTakeoverInlineBtn')?.click();
      }
    });

    modal.querySelector('#dvBootstrapCodeInput')?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        modal.querySelector('#dvClaimBootstrapBtn')?.click();
      }
    });

    const executeFounderTakeoverAndBind = async (targetHandle, rawCode) => {
      const code = String(rawCode || '').trim();
      if (!code) throw new Error('Enter your Takeover / Founder Authorization Key.');
      const webauthn = getWebAuthnEnvironmentSupport();
      const canPasskey = Boolean(webauthn?.supported);

      if (!getVaultIdentityRecord()?.identityAddr) {
        await slidesWallet.claimPreDeployedNaturalIdentity(targetHandle || 'mano', code, {
          rpcUrl: getVaultRpcUrl(),
          usePasskey: canPasskey,
          onStatus: (msg) => {
            busyLabel = msg;
            renderModal();
          },
        });
        unifiedHdr?.refresh?.();
        await syncVaultState();
      }

      if (!latestState?.bootClaimed) {
        busyLabel = 'Sealing Data Room Admin keys via ML-KEM-1024 + X25519 & wiping bootstrap slot…';
        renderModal();
        await getClient().claimBootstrapAdmin(slidesWallet, code);
      }

      draft.bootstrapCode = '';
      draft.takeoverCode = '';
      draft.bootstrapOpen = false;
      adminOpenedExplicitly = true;
      await syncVaultState({ forceAdminList: true });
      setBanner(
        'ok',
        'Claimed @mano, ratified Superlexicon Pte. Ltd. CorporateCharter, bound Data Room Admin keys, and permanently wiped the bootstrap slot on-chain!'
      );
    };

    modal.querySelector('#dvClaimTakeoverInlineBtn')?.addEventListener('click', () =>
      runAction('Claiming pre-deployed Identity & ratifying CorporateCharter…', async () => {
        const nick = String(modal.querySelector('#dvNewNickInput')?.value || draft.newNick || 'mano').trim();
        const code = String(modal.querySelector('#dvTakeoverCodeInput')?.value || draft.takeoverCode || '').trim();
        await executeFounderTakeoverAndBind(nick, code);
      })
    );

    modal.querySelector('#dvClaimBootstrapBtn')?.addEventListener('click', () =>
      runAction('Proving ownership, ratifying Charter & sealing Admin keys…', async () => {
        const code = String(modal.querySelector('#dvBootstrapCodeInput')?.value || draft.bootstrapCode || '').trim();
        await executeFounderTakeoverAndBind('mano', code);
      })
    );

    modal.querySelector('#dvCharterOfficerSealForm')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      runAction('Verifying Charter role & sealing Admin keys for Officer…', async () => {
        const officerAddr = String(draft.charterOfficerAddr || '').trim().toLowerCase();
        await getClient().sealKeysForCharterAdmin(slidesWallet, officerAddr);
        draft.charterOfficerAddr = '';
        await syncVaultState({ forceAdminList: true });
        setBanner('ok', `Sealed Data Room Admin keys for Charter Officer ${shortHex(officerAddr)}.`);
      });
    });

    modal.querySelectorAll('[data-grant-addr]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const viewerAddr = btn.getAttribute('data-grant-addr');
        const reqSecp = btn.getAttribute('data-grant-secp') || '';
        const sel = modal.querySelector(`[data-exp-for="${viewerAddr}"]`);
        const expiresAtUnix = computeExpiryUnix(sel ? sel.value : '30');
        runAction(`Sealing 256-bit CEK for ${shortHex(viewerAddr)} on-chain…`, async () => {
          await getClient().grantViewerAccess(slidesWallet, {
            viewerIdentityAddr: viewerAddr,
            slidesCek32: latestState.unwrappedSlidesCek32,
            expiresAtUnix,
            requesterSecpPub64Hex: reqSecp,
          });
          await syncVaultState({ forceAdminList: true });
          setBanner('ok', `Granted per-user E2EE access to ${shortHex(viewerAddr)}.`);
        });
      });
    });

    modal.querySelectorAll('[data-revoke-addr]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const viewerAddr = btn.getAttribute('data-revoke-addr');
        runAction(`Revoking access & wiping grant seal for ${shortHex(viewerAddr)}…`, async () => {
          await getClient().revokeViewerAccess(slidesWallet, viewerAddr);
          await syncVaultState({ forceAdminList: true });
          setBanner('ok', `Revoked access for ${shortHex(viewerAddr)}.`);
        });
      });
    });

    modal.querySelectorAll('[data-reject-addr]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const viewerAddr = btn.getAttribute('data-reject-addr');
        runAction(`Declining request from ${shortHex(viewerAddr)}…`, async () => {
          await getClient().rejectViewerRequest(slidesWallet, viewerAddr);
          await syncVaultState({ forceAdminList: true });
          setBanner('info', `Declined request from ${shortHex(viewerAddr)}.`);
        });
      });
    });

    modal.querySelector('#dvDirectGrantForm')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      runAction('Fetching viewer public key & sealing E2EE grant on-chain…', async () => {
        const viewerAddr = String(draft.directGrantAddr || '').trim().toLowerCase();
        const expiresAtUnix = computeExpiryUnix(draft.directGrantDays);
        await getClient().grantViewerAccess(slidesWallet, {
          viewerIdentityAddr: viewerAddr,
          slidesCek32: latestState.unwrappedSlidesCek32,
          expiresAtUnix,
        });
        draft.directGrantAddr = '';
        await syncVaultState({ forceAdminList: true });
        setBanner('ok', `Pre-granted E2EE access to ${shortHex(viewerAddr)}.`);
      });
    });

    if (prevFocus && !busyLabel) {
      const nextEl = modal.querySelector(`#${CSS.escape(prevFocus.id)}`);
      if (nextEl && !nextEl.disabled) {
        nextEl.focus();
        if (prevFocus.selStart !== null && prevFocus.selEnd !== null) {
          try {
            nextEl.setSelectionRange(prevFocus.selStart, prevFocus.selEnd);
          } catch (_) {}
        }
      }
    }
  }

  window.isVaultUnlocked = function () {
    return vaultUnlocked;
  };

  window.openVaultModal = function (targetSlideIdx) {
    const mainBase = getMainSlideBase();
    if (typeof targetSlideIdx === 'number' && targetSlideIdx >= mainBase) {
      pendingTargetSlide = targetSlideIdx;
      adminOpenedExplicitly = false;
    } else if (!adminOpenedExplicitly) {
      pendingTargetSlide = mainBase;
    }
    const modal = document.getElementById('vaultUnlockModal');
    if (!modal) return;
    modalOpen = true;
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    renderModal();
    setTimeout(() => focusPrimaryModalInput(), 40);
    syncVaultState({ forceAdminList: Boolean(latestState?.isViewerAdmin) });
  };

  window.closeVaultModal = function () {
    const modal = document.getElementById('vaultUnlockModal');
    if (!modal) return;
    captureDraftInputs(modal);
    modalOpen = false;
    adminOpenedExplicitly = false;
    legacyLinkNotice = '';
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  };

  // Handle legacy `#unlock=` / `?unlock=` links gracefully (scrub URL & open Identity Request modal)
  (function checkUrlParams() {
    let hadLegacyKey = false;
    let targetSlide = null;
    if (window.location.hash && window.location.hash.length > 1) {
      const hp = new URLSearchParams(window.location.hash.slice(1));
      if (hp.get('unlock') || hp.get('key')) hadLegacyKey = true;
      if (hp.get('slide') !== null) targetSlide = parseInt(hp.get('slide'), 10);
    }
    if (window.location.search) {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('unlock') || sp.get('key')) hadLegacyKey = true;
      if (sp.get('slide') !== null && targetSlide === null) {
        targetSlide = parseInt(sp.get('slide'), 10);
      }
    }
    if (hadLegacyKey) {
      try {
        window.history.replaceState(null, '', window.location.pathname);
      } catch (_) {}
      legacyLinkNotice =
        'Static shared unlock links have been retired. Sign in with your Passkey Identity or submit a 1-click E2EE access request below.';
      setTimeout(() => window.openVaultModal(targetSlide ?? getMainSlideBase()), 120);
    }
  })();

  // Ensure clicking anywhere on the locked diligence sidebar (including the amber lock badge or section gaps) opens the Vault modal
  document.getElementById('diligenceSidebarContainer')?.addEventListener('click', (ev) => {
    if (vaultUnlocked) return;
    if (ev.target && typeof ev.target.closest === 'function' && ev.target.closest('button[data-toc]')) {
      return; // Specific slide button already triggers goToSlide(idx) -> openVaultModal(idx)
    }
    window.openVaultModal(getMainSlideBase());
  });

  // Support Escape key to close the Vault modal when not mid-transaction
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && modalOpen && !busyLabel) {
      window.closeVaultModal();
    }
  });

  captureLockedDomSnapshot();
  renderSidebarStatusPill();
  slidesWallet
    .resolveVerifiedIdentity?.(getVaultRpcUrl())
    .catch(() => null)
    .finally(() => {
      syncVaultState();
    });

  // Re-sync whenever active wallet/Identity changes
  slidesWallet.onChange(() => {
    statusBanner = null;
    showUpdatePendingForm = false;
    syncVaultState({ forceAdminList: true });
  });

  // Live block head watcher: auto-unlocks pending viewers & updates Admin badge as blocks arrive
  // (Never poll while a new visitor is still filling out Step 1 or Step 2!)
  slxOnAnyNewHead(() => {
    const now = Date.now();
    const shouldPoll =
      latestState?.viewerStatus === DILIGENCE_STATUS.PENDING ||
      Boolean(latestState?.isViewerAdmin);
    const minIntervalMs =
      modalOpen || latestState?.viewerStatus === DILIGENCE_STATUS.PENDING ? 2500 : 12000;
    if (shouldPoll && now - lastHeadSyncAt >= minIntervalMs) {
      lastHeadSyncAt = now;
      syncVaultState();
    }
  });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDiligenceVaultUi);
  } else {
    initDiligenceVaultUi();
  }
}
