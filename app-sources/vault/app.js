/**
 * CipherVault — Post-Quantum Encrypted Files, Multi-File ZIP Archives & Data Rooms
 * (`app-sources/vault/app.js`, SuperLexicon HFS)
 *
 * Features:
 *  1. Personal (`Identity`) & Corporate (`CorporateCharter`) Vault management via `HfsRegistry`.
 *  2. Zero-on-chain-storage `.slxvault` container publishing: single files or multi-file/folder
 *     drops (auto-packed into standard `DEFLATE .zip` archives), split into `16 KiB` AEAD chunks
 *     with on-chain 32-byte `ciphertextMerkleRoot` commitments (Dual-Radio data-plane ready).
 *  3. Drag-and-drop / URL `.slxvault` inspection, `16 KiB` chunk Merkle verification, `$0`-gas
 *     E2EE access requests (`ML-KEM-1024 + X25519`), live block-watcher auto-unlock, in-RAM
 *     single-file preview/download, and interactive multi-file ZIP archive extraction.
 *  4. Per-item & root-deck E2EE Access Request Inbox with 1-click time-bounded grants (`7d/30d/90d/∞`),
 *     direct `0x…` pre-grants, and instant key revocation.
 */

import {
  bytesToUtf8,
  shortAddr,
  ZERO_ADDR,
  SlxWalletManager,
  SlxHfsCache,
  slxNodeRpc,
  slxResolveSubnetChainInfo,
  getDefaultNodeWsUrl,
  readOnChainIdentityNickname,
  fetchRegisteredHfsByType,
  slxWatchChainApp,
  sealDiligenceEnvelope,
  openDiligenceEnvelope,
  decodeDiligenceVaultMetaHex,
  buildAdminSealAad,
  resolveIdentityEncryptionKeys,
  normalizeSubnetScopeKey,
  SlxSubnetManager,
  concatBytes,
} from '@superlexicon/sdk';
import { SlxMultiSubnetManager } from '@superlexicon/sdk/multi-subnet';
import { mountSlxUnifiedHeader } from '@superlexicon/sdk/ui';
import {
  mountHfsRegistryDropdown,
  deployNewDiligenceVaultHfs,
} from '@superlexicon/sdk/hfs-deployers';

const {
  DILIGENCE_STATUS,
  SLXVAULT_CHUNK_SIZE,
  DiligenceVaultAbi,
  DiligenceVaultClient,
  wrapItemCekForVaultAdmins,
  unwrapItemCekForVaultAdmins,
  isZipBytes,
  packFilesToZipBytes,
  extractZipBytesToFiles,
  encryptSlxVaultContainer,
  parseSlxVaultContainer,
  verifySlxVaultContainerMerkle,
  decryptSlxVaultContainer,
} =
  globalThis.__SLX_BUNDLE_SDK_DILIGENCE_VAULT__ ||
  globalThis.__SLX_HOST_MODULES__?.['@superlexicon/sdk/diligence-vault'] ||
  globalThis.__SLX_HOST_MODULES__?.['@superlexicon/sdk'] ||
  {};

const rpcUrl = getDefaultNodeWsUrl();
const wallet = new SlxWalletManager();
const multiSubnetMgr = new SlxMultiSubnetManager({ wallet });
if (typeof window !== 'undefined') {
  window.__SLX_WALLET__ = wallet;
}

const vaultClient = new DiligenceVaultClient({ rpcUrlFn: () => rpcUrl });
const nickCache = new Map();

let unifiedHdr = null;
let hfsDropdown = null;
let stopWatcher = null;
let activeTab = 'open';
let vaultState = null;
let activeReplicaEntry = null;
let catalogItems = [];
let selectedAdminItemId = 0; // 0 = root vault, >=1 = published item
let stagedUploadFiles = []; // [{ path, bytes, mimeType, mtimeMs }]
let lastPublishedBundle = null; // { itemId, fileName, containerBytes, header, externalUri }

// Currently loaded `.slxvault` container in the Open & Decrypt workbench
let activeContainer = null; // { fileName, bytes, header, merkleCheck, targetVaultAddr, onChainItem, decrypted, archiveEntries, previewEntryIdx }
let activePreviewObjectUrl = '';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtBytes(n) {
  const num = Number(n || 0);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KiB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MiB`;
}

function slugifyFileName(raw) {
  return (
    String(raw || 'encrypted-item')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'encrypted-item'
  );
}

function guessMimeFromPath(filePath) {
  const low = String(filePath || '').toLowerCase();
  if (low.endsWith('.pdf')) return 'application/pdf';
  if (low.endsWith('.png')) return 'image/png';
  if (low.endsWith('.jpg') || low.endsWith('.jpeg')) return 'image/jpeg';
  if (low.endsWith('.webp')) return 'image/webp';
  if (low.endsWith('.svg')) return 'image/svg+xml';
  if (low.endsWith('.gif')) return 'image/gif';
  if (low.endsWith('.json')) return 'application/json';
  if (low.endsWith('.md')) return 'text/markdown';
  if (low.endsWith('.csv')) return 'text/csv';
  if (low.endsWith('.txt') || low.endsWith('.log') || low.endsWith('.rs') || low.endsWith('.js') || low.endsWith('.py')) {
    return 'text/plain';
  }
  if (low.endsWith('.zip')) return 'application/zip';
  return 'application/octet-stream';
}

function isTextPreviewable(mime, pathStr) {
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('text/') || m === 'application/json' || m.includes('xml') || m.includes('javascript')) {
    return true;
  }
  return /\.(txt|md|json|csv|yaml|yml|toml|rs|js|ts|py|html|css|sql|sh|log)$/i.test(String(pathStr || ''));
}

function triggerBrowserDownload(bytes, fileName, mimeType = 'application/octet-stream') {
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 12_000);
}

function setStatus(msg, isErr = false) {
  const el = document.getElementById('cvGlobalStatus');
  if (!el) return;
  if (!msg) {
    el.style.display = 'none';
    el.textContent = '';
    return;
  }
  el.style.display = 'block';
  el.classList.toggle('err', Boolean(isErr));
  el.textContent = msg;
}

async function resolveNicknameLabel(addr) {
  const low = String(addr || '').toLowerCase();
  if (!low || low === ZERO_ADDR) return '—';
  if (nickCache.has(low)) return nickCache.get(low);
  const nick = await readOnChainIdentityNickname(rpcUrl, low).catch(() => '');
  const label = nick
    ? `${nick.startsWith('@') ? nick : '@' + nick} (${shortAddr(low)})`
    : shortAddr(low);
  nickCache.set(low, label);
  return label;
}

function switchTab(tabKey) {
  activeTab = tabKey;
  document.querySelectorAll('[data-cv-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-cv-tab') === tabKey);
  });
  document.getElementById('cvPaneOpen').style.display = tabKey === 'open' ? 'flex' : 'none';
  document.getElementById('cvPanePublish').style.display = tabKey === 'publish' ? 'flex' : 'none';
  document.getElementById('cvPaneRequests').style.display = tabKey === 'requests' ? 'flex' : 'none';
  if (tabKey === 'requests') {
    refreshRequestsPanel().catch(() => {});
  }
}

function statusPillHtml(status, isAdmin, isExpired) {
  if (isAdmin) {
    return '<span class="cv-chip cv-chip-violet">🛡️ ADMIN UNLOCKED</span>';
  }
  if (status === DILIGENCE_STATUS.GRANTED && !isExpired) {
    return '<span class="cv-chip cv-chip-emerald">✅ GRANTED</span>';
  }
  if (status === DILIGENCE_STATUS.GRANTED && isExpired) {
    return '<span class="cv-chip cv-chip-amber">⌛ EXPIRED</span>';
  }
  if (status === DILIGENCE_STATUS.PENDING) {
    return '<span class="cv-chip cv-chip-amber">⏳ PENDING GRANT</span>';
  }
  if (status === DILIGENCE_STATUS.REVOKED) {
    return '<span class="cv-chip cv-chip-rose">🚫 REVOKED</span>';
  }
  if (status === DILIGENCE_STATUS.REJECTED) {
    return '<span class="cv-chip cv-chip-rose">✕ DECLINED</span>';
  }
  return '<span class="cv-chip cv-chip-cyan">🔒 REQUEST KEY</span>';
}

// ============================================================================
// 1. Vault State, Catalog & Admin Inbox Rendering
// ============================================================================

async function renderHeroAndCatalog() {
  const idRec = wallet.getIdentityRecord?.();
  const myIdLabel = idRec?.identityAddr
    ? `${idRec.handle || idRec.nickname || '@user'} (${shortAddr(idRec.identityAddr)})`
    : 'No Identity yet (created automatically on request/deploy)';
  document.getElementById('cvMyIdentityLabel').textContent = myIdLabel;

  if (!vaultState) {
    document.getElementById('cvVaultModePill').textContent = 'NO VAULT SELECTED';
    document.getElementById('cvVaultTitle').textContent = 'CipherVault — Encrypted Files & Archives';
    document.getElementById('cvMyRoleLabel').textContent = 'VISITOR';
    document.getElementById('cvItemCountVal').textContent = '0';
    document.getElementById('cvOwnerOrCharterSub').textContent = 'Deploy or select a Vault above';
    document.getElementById('cvCatalogList').innerHTML =
      '<div class="cv-empty">No Vault selected on this subnet yet. Click <strong>+ New Vault</strong> above to deploy one in 2 blocks!</div>';
    return;
  }

  const isCorp =
    vaultState.sovereignCharterAddr && vaultState.sovereignCharterAddr !== ZERO_ADDR;
  const isReadOnlyReplica = Boolean(activeReplicaEntry && activeReplicaEntry.isWritable === false);
  const replicaPillSuffix = isReadOnlyReplica
    ? ` • ${activeReplicaEntry?.badge?.icon || '🪞'} ${activeReplicaEntry?.badge?.shortText || 'READ-ONLY COPY'}`
    : '';
  document.getElementById('cvVaultModePill').textContent =
    (isCorp
      ? `🏛️ CORPORATE CHARTER VAULT • ${shortAddr(vaultState.vaultAddr)}`
      : `👤 PERSONAL IDENTITY VAULT • ${shortAddr(vaultState.vaultAddr)}`) + replicaPillSuffix;

  const displayTitle =
    vaultState.vaultTitle ||
    (isCorp ? 'Corporate Encrypted Data Room' : 'Personal Encrypted CipherVault');
  document.getElementById('cvVaultTitle').textContent = displayTitle;

  if (isCorp) {
    document.getElementById('cvOwnerOrCharterSub').textContent =
      `Charter ${shortAddr(vaultState.sovereignCharterAddr)}`;
  } else if (vaultState.ownerIdentityAddr && vaultState.ownerIdentityAddr !== ZERO_ADDR) {
    const ownerLbl = await resolveNicknameLabel(vaultState.ownerIdentityAddr);
    document.getElementById('cvOwnerOrCharterSub').textContent = `Owner ${ownerLbl}`;
  } else {
    document.getElementById('cvOwnerOrCharterSub').textContent =
      `${vaultState.adminCount} Admin(s)`;
  }

  let roleText = '🔒 VISITOR';
  if (vaultState.isViewerAdmin) {
    roleText = isReadOnlyReplica
      ? '🪞 OWNER (READ-ONLY COPY)'
      : vaultState.unwrappedSlidesCek32
        ? '🛡️ OWNER / ADMIN'
        : '🛡️ ADMIN (UNSEALED)';
  } else if (vaultState.viewerStatus === DILIGENCE_STATUS.GRANTED && !vaultState.isExpired) {
    roleText = '✅ GRANTED VIEWER';
  } else if (vaultState.viewerStatus === DILIGENCE_STATUS.PENDING) {
    roleText = '⏳ REQUEST PENDING';
  }
  document.getElementById('cvMyRoleLabel').textContent = roleText;
  document.getElementById('cvItemCountVal').textContent = String(catalogItems.length);

  // Admin / Bootstrap tools bar (locked when viewing a MIRROR_COPY or MIGRATED_OUT deployment)
  const adminBar = document.getElementById('cvAdminToolsBar');
  const bootBtn = document.getElementById('btnBootstrapToggle');
  const addAdminBtn = document.getElementById('btnAddOrSealAdmin');
  const coInput = document.getElementById('cvCoAdminInput');

  const showBoot =
    !isReadOnlyReplica && !vaultState.bootClaimed && vaultState.bootCiphertextBytes?.length > 0;
  if (!isReadOnlyReplica && (vaultState.isViewerAdmin || showBoot)) {
    adminBar.style.display = 'flex';
    bootBtn.style.display = showBoot ? 'inline-flex' : 'none';
    coInput.style.display = vaultState.isViewerAdmin && vaultState.unwrappedSlidesCek32 ? 'block' : 'none';
    addAdminBtn.style.display =
      vaultState.isViewerAdmin && vaultState.unwrappedSlidesCek32 ? 'inline-flex' : 'none';
    addAdminBtn.textContent = isCorp ? '🤝 Seal Keys for Charter Officer' : '➕ Add Co-Admin';
    coInput.placeholder = isCorp
      ? '0x… Active Charter Director / Officer Identity'
      : '0x… Co-Admin Identity Address';
  } else {
    adminBar.style.display = 'none';
    document.getElementById('cvBootstrapBox').style.display = 'none';
  }

  // Publish non-admin / read-only copy notice
  const nonAdminNotice = document.getElementById('cvPublishNonAdminNotice');
  const pubSubmitBtn = document.getElementById('btnPublishSubmit');
  const canPublish = Boolean(
    !isReadOnlyReplica && vaultState.isViewerAdmin && vaultState.unwrappedSlidesCek32
  );
  nonAdminNotice.style.display = canPublish ? 'none' : 'flex';
  pubSubmitBtn.disabled = !canPublish;

  // Populate Admin Item Selector
  const adminSel = document.getElementById('cvAdminItemSelect');
  const prevVal = Number(selectedAdminItemId || 0);
  const opts = [];
  const sortedItems = [...catalogItems].sort((a, b) => b.itemId - a.itemId);
  for (const it of sortedItems) {
    opts.push(
      `<option value="${it.itemId}">Item #${it.itemId} — ${esc(it.title)} (${it.totalRequests} req)</option>`
    );
  }
  opts.push(
    `<option value="0">Root Vault / Deck #0 (${vaultState.totalRequests || 0} req)</option>`
  );
  adminSel.innerHTML = opts.join('');
  if (sortedItems.some((x) => x.itemId === prevVal) || (prevVal === 0 && !sortedItems.length)) {
    adminSel.value = String(prevVal);
  } else if (sortedItems.length > 0) {
    selectedAdminItemId = sortedItems[0].itemId;
    adminSel.value = String(selectedAdminItemId);
  } else {
    selectedAdminItemId = 0;
    adminSel.value = '0';
  }

  // Pending request count badge across items
  const totalReqs =
    catalogItems.reduce((acc, it) => acc + Number(it.totalRequests || 0), 0) +
    Number(vaultState.totalRequests || 0);
  const badgeEl = document.getElementById('cvPendingCountBadge');
  if (vaultState.isViewerAdmin && totalReqs > 0) {
    badgeEl.style.display = 'inline-block';
    badgeEl.textContent = String(totalReqs);
  } else {
    badgeEl.style.display = 'none';
  }

  // Render Catalog Cards
  const listEl = document.getElementById('cvCatalogList');
  if (!sortedItems.length) {
    listEl.innerHTML = `
      <div class="cv-empty">
        No encrypted files or archives published in this Vault yet.<br/>
        ${
          canPublish
            ? 'Switch to <strong>📦 Publish File / Archive</strong> to encrypt your first file or multi-file ZIP!'
            : 'Drop any <code>.slxvault</code> file you received into <strong>🔓 Open &amp; Decrypt</strong>.'
        }
      </div>
    `;
    return;
  }

  const nowUnix = Math.floor(Date.now() / 1000);
  listEl.innerHTML = sortedItems
    .map((it) => {
      const isExp =
        it.viewerStatus === DILIGENCE_STATUS.GRANTED &&
        it.viewerExpiresAtUnix > 0 &&
        nowUnix > it.viewerExpiresAtUnix;
      const canReadNow =
        canPublish || (it.viewerStatus === DILIGENCE_STATUS.GRANTED && !isExp);
      const kindBadge = it.isArchive
        ? '<span class="cv-chip cv-chip-violet">📦 ZIP ARCHIVE</span>'
        : `<span class="cv-chip cv-chip-cyan">📄 ${esc(it.kind.split('/').pop()?.toUpperCase().slice(0, 12) || 'FILE')}</span>`;

      return `
        <div class="cv-item-card ${
          activeContainer?.header?.itemId === it.itemId ? 'selected' : ''
        }" data-cat-item="${it.itemId}">
          <div class="cv-item-top">
            <div class="cv-item-title">#${it.itemId} · ${esc(it.title)}</div>
            ${statusPillHtml(it.viewerStatus, canPublish, isExp)}
          </div>
          <div class="cv-item-meta mono">
            ${kindBadge}
            <span>${fmtBytes(it.totalPlainBytes)}</span>
            <span>• ${it.chunkCount} × ${Math.round((it.chunkSize || 16384) / 1024)} KiB</span>
            <span title="${esc(it.ciphertextMerkleRoot)}">• Merkle ${esc(
        it.ciphertextMerkleRoot.slice(0, 10)
      )}…</span>
          </div>
          <div class="cv-item-actions">
            ${
              it.externalUri
                ? `<button type="button" class="cv-btn cv-btn-sm cv-btn-primary" data-fetch-uri="${esc(
                    it.externalUri
                  )}" data-fetch-item="${it.itemId}">🔓 Fetch &amp; ${
                    canReadNow ? 'Decrypt' : 'Inspect'
                  }</button>`
                : `<button type="button" class="cv-btn cv-btn-sm cv-btn-subtle" data-prompt-local="${it.itemId}">📂 Open Local .slxvault</button>`
            }
            ${
              !canReadNow && it.viewerStatus !== DILIGENCE_STATUS.PENDING
                ? `<button type="button" class="cv-btn cv-btn-sm cv-btn-indigo" data-quick-req="${it.itemId}">📨 Request Access</button>`
                : ''
            }
            ${
              canPublish
                ? `<button type="button" class="cv-btn cv-btn-sm cv-btn-emerald" data-manage-item="${it.itemId}">👥 Grants (${it.totalRequests})</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-fetch-uri]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const uri = btn.getAttribute('data-fetch-uri');
      if (uri) {
        document.getElementById('cvOpenUrlInput').value = uri;
        switchTab('open');
        fetchSlxVaultFromUrl(uri);
      }
    });
  });

  listEl.querySelectorAll('[data-prompt-local]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab('open');
      document.getElementById('cvOpenFileInput').click();
    });
  });

  listEl.querySelectorAll('[data-quick-req]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const itemId = Number(btn.getAttribute('data-quick-req') || 0);
      openCatalogRequestDrawer(itemId);
    });
  });

  listEl.querySelectorAll('[data-manage-item]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedAdminItemId = Number(btn.getAttribute('data-manage-item') || 0);
      document.getElementById('cvAdminItemSelect').value = String(selectedAdminItemId);
      switchTab('requests');
    });
  });
}

async function selectVaultAddress(addr) {
  const clean = String(addr || '').trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(clean) || clean === ZERO_ADDR) return;
  vaultClient.vaultAddr = clean;
  await refreshAll();
  unifiedHdr?.refresh?.();
}

async function refreshAll() {
  const resolved = await vaultClient.resolveAddress();
  if (!resolved) {
    vaultState = null;
    catalogItems = [];
    await renderHeroAndCatalog();
    return;
  }
  const [st, itemsRes] = await Promise.all([
    vaultClient.inspectViewerAndAdminState(wallet).catch(() => null),
    vaultClient.listAllItems(wallet).catch(() => ({ totalCount: 0, items: [] })),
  ]);
  vaultState = st;
  catalogItems = itemsRes.items || [];
  await renderHeroAndCatalog();

  if (activeTab === 'requests') {
    await refreshRequestsPanel();
  }
  // Live auto-unlock if a loaded `.slxvault` container was waiting on an Owner grant!
  if (activeContainer && !activeContainer.decrypted) {
    await inspectAndAttemptDecryptContainer(activeContainer.bytes, activeContainer.fileName, {
      silentIfStillLocked: true,
    });
  }
}

// ============================================================================
// 2. Open, Verify Merkle Chunks, Request Access & Decrypt `.slxvault`
// ============================================================================

function revokePreviewUrl() {
  if (activePreviewObjectUrl) {
    URL.revokeObjectURL(activePreviewObjectUrl);
    activePreviewObjectUrl = '';
  }
}

async function openCatalogRequestDrawer(itemId) {
  const it = catalogItems.find((x) => x.itemId === itemId);
  if (!it || !vaultState) return;
  switchTab('open');
  const box = document.getElementById('cvOpenInspector');
  box.style.display = 'block';
  box.innerHTML = renderRequestAccessFormHtml({
    targetVaultAddr: vaultState.vaultAddr,
    itemId: it.itemId,
    title: it.title,
    merkleRootHex: it.ciphertextMerkleRoot,
    viewerStatus: it.viewerStatus,
    noteBanner:
      'Request decryption access directly from the on-chain catalog entry. Once granted, drop or fetch the .slxvault container anytime to decrypt in RAM.',
  });
  bindRequestFormEvents(box, vaultState.vaultAddr, it.itemId);
}

function renderRequestAccessFormHtml({
  targetVaultAddr,
  itemId,
  title,
  merkleRootHex,
  viewerStatus,
  noteBanner = '',
}) {
  const idRec = wallet.getIdentityRecord?.();
  const defName = idRec?.displayName || idRec?.handle || idRec?.nickname || '';
  const isPending = viewerStatus === DILIGENCE_STATUS.PENDING;

  return `
    <div class="cv-inspector-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <div>
          <strong style="font-size:14.5px;">🔒 ${esc(title)} (Item #${itemId})</strong>
          <div class="cv-muted mono">Vault ${esc(shortAddr(targetVaultAddr))} • On-Chain Merkle ${esc(
    String(merkleRootHex || '').slice(0, 14)
  )}…</div>
        </div>
        ${
          isPending
            ? '<span class="cv-chip cv-chip-amber">⏳ REQUEST PENDING ON-CHAIN — AUTO-UNLOCK ARMED</span>'
            : '<span class="cv-chip cv-chip-cyan">🔐 E2EE KEY REQUIRED</span>'
        }
      </div>
      ${noteBanner ? `<p class="cv-muted" style="margin:0 0 10px;">${esc(noteBanner)}</p>` : ''}
      ${
        isPending
          ? `<div class="cv-callout cv-callout-amber" style="margin-bottom:10px;">
               <span>⏳ Your encrypted request is in the Vault Owner's inbox. As soon as they click <strong>Grant &amp; Encrypt</strong>, this tab will unwrap your post-quantum key and unlock automatically on the next block!</span>
             </div>`
          : ''
      }
      <form class="cv-form" data-req-form="1">
        <div class="cv-field-row">
          <div class="cv-field" style="flex:1;">
            <label>Your Name / Handle *</label>
            <input type="text" name="reqName" class="cv-input" value="${esc(defName)}" placeholder="e.g. Alice Tan" required />
          </div>
          <div class="cv-field" style="flex:1;">
            <label>Organization (Optional)</label>
            <input type="text" name="reqFirm" class="cv-input" placeholder="e.g. Horizon Ventures" />
          </div>
          <div class="cv-field" style="flex:1;">
            <label>Email / Contact (Optional)</label>
            <input type="text" name="reqEmail" class="cv-input" placeholder="alice@example.com" />
          </div>
        </div>
        <div class="cv-field">
          <label>Encrypted Message to Vault Owner (E2EE via ML-KEM-1024 + X25519)</label>
          <input type="text" name="reqNote" class="cv-input" maxlength="220" placeholder="Requesting decryption key for Item #${itemId}…" />
        </div>
        <div class="cv-form-actions">
          <button type="submit" class="cv-btn cv-btn-primary">
            📨 ${isPending ? 'Update Encrypted Access Request' : 'Request Decryption Key from Owner'} ($0 Gas)
          </button>
        </div>
      </form>
    </div>
  `;
}

async function resolveActiveVaultEndpointForContainer(headerVaultAddr, headerChainUuid = '') {
  const cleanAddr = String(headerVaultAddr || '').trim().toLowerCase();
  const curChainInfo = await slxResolveSubnetChainInfo(rpcUrl).catch(() => null);
  const curScope = normalizeSubnetScopeKey({
    chainUuid: curChainInfo?.chainUuid || '',
    rpcUrl,
  });
  const hdrScope = headerChainUuid
    ? normalizeSubnetScopeKey({ chainUuid: headerChainUuid })
    : curScope;

  if (!cleanAddr) {
    return {
      targetVaultAddr: (vaultState?.vaultAddr || '').toLowerCase(),
      targetRpcUrl: rpcUrl,
      targetChainUuid: curScope,
      subnetLabel: '',
      wasMigrated: false,
      isRemoteSubnet: false,
    };
  }

  try {
    const cat = await multiSubnetMgr.fetchMultiSubnetHfsCatalog('DILIGENCE_VAULT');
    const exactEntry =
      cat.bySubnetAddr?.get(`${hdrScope}:${cleanAddr}`) ||
      (cat.entries || []).find((e) => e.primaryAddr === cleanAddr) ||
      null;
    if (exactEntry?.activeTarget?.contractAddr && exactEntry?.activeTarget?.rpcUrl) {
      const act = exactEntry.activeTarget;
      return {
        targetVaultAddr: act.contractAddr.toLowerCase(),
        targetRpcUrl: act.rpcUrl,
        targetChainUuid: act.chainUuid,
        subnetKey: act.subnetKey || '',
        subnetLabel: act.shortLabel || act.subnetName || act.chainUuid.slice(0, 8),
        wasMigrated:
          act.chainUuid !== exactEntry.subnetChainUuid ||
          act.contractAddr.toLowerCase() !== cleanAddr,
        isRemoteSubnet: act.chainUuid !== curScope,
      };
    }
    if (hdrScope && hdrScope !== curScope) {
      const hdrSub = cat.subnetByUuid?.get(hdrScope);
      if (hdrSub?.rpcUrl) {
        return {
          targetVaultAddr: cleanAddr,
          targetRpcUrl: hdrSub.rpcUrl,
          targetChainUuid: hdrScope,
          subnetKey: hdrSub.key || '',
          subnetLabel: hdrSub.shortLabel || hdrSub.name || hdrScope.slice(0, 8),
          wasMigrated: false,
          isRemoteSubnet: true,
        };
      }
    }
  } catch (_) {}

  return {
    targetVaultAddr: cleanAddr,
    targetRpcUrl: rpcUrl,
    targetChainUuid: curScope,
    subnetKey: '',
    subnetLabel: '',
    wasMigrated: false,
    isRemoteSubnet: false,
  };
}

function bindRequestFormEvents(containerEl, targetVaultAddr, itemId, targetRpcUrl = rpcUrl) {
  const form = containerEl.querySelector('[data-req-form]');
  if (!form) return;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    try {
      btn.disabled = true;
      const effRpc = targetRpcUrl || rpcUrl;
      setStatus('Ensuring unified-keypair Identity & encrypting E2EE request to active Vault subnet…');
      await wallet.ensureIdentityWithPrompt({ rpcUrl: effRpc, appName: 'CipherVault' });
      const targetClient =
        effRpc === rpcUrl &&
        targetVaultAddr.toLowerCase() === (vaultState?.vaultAddr || '').toLowerCase()
          ? vaultClient
          : new DiligenceVaultClient({ rpcUrlFn: () => effRpc, vaultAddr: targetVaultAddr });

      const name = form.elements.reqName.value;
      const firm = form.elements.reqFirm.value;
      const email = form.elements.reqEmail.value;
      const note = form.elements.reqNote.value;

      if (Number(itemId) > 0) {
        await targetClient.submitItemAccessRequest(wallet, Number(itemId), {
          name,
          firm,
          email,
          note,
        });
      } else {
        await targetClient.submitAccessRequest(wallet, { name, firm, email, note });
      }
      setStatus(
        `✓ Encrypted access request confirmed on active subnet for Item #${itemId}! Waiting for Owner grant…`
      );
      await refreshAll();
      if (activeContainer) {
        await inspectAndAttemptDecryptContainer(activeContainer.bytes, activeContainer.fileName);
      }
    } catch (err) {
      setStatus(err?.message || String(err), true);
    } finally {
      btn.disabled = false;
    }
  });
}

async function inspectAndAttemptDecryptContainer(
  rawBytes,
  sourceName = 'bundle.slxvault',
  { silentIfStillLocked = false } = {}
) {
  const box = document.getElementById('cvOpenInspector');
  try {
    const parsed = parseSlxVaultContainer(rawBytes);
    const { header } = parsed;
    const rawVaultAddr = String(header.vaultAddr || vaultState?.vaultAddr || '').toLowerCase();
    const itemId = Number(header.itemId || 0);

    const route = await resolveActiveVaultEndpointForContainer(
      rawVaultAddr,
      header.chainUuid || ''
    );
    const targetVaultAddr = route.targetVaultAddr || rawVaultAddr;
    const targetRpcUrl = route.targetRpcUrl || rpcUrl;

    const targetClient =
      targetRpcUrl === rpcUrl &&
      targetVaultAddr &&
      targetVaultAddr === (vaultClient.vaultAddr || '').toLowerCase()
        ? vaultClient
        : new DiligenceVaultClient({ rpcUrlFn: () => targetRpcUrl, vaultAddr: targetVaultAddr });

    await wallet.resolveVerifiedIdentity(targetRpcUrl).catch(() => null);
    const idRec = wallet.getIdentityRecord?.(wallet.keypair?.address, { rpcUrl: targetRpcUrl });
    const myId = idRec?.identityAddr ? idRec.identityAddr.toLowerCase() : ZERO_ADDR;
    const [targetVaultState, onChainItem] = await Promise.all([
      targetVaultAddr ? targetClient.inspectViewerAndAdminState(wallet).catch(() => null) : null,
      targetVaultAddr && itemId > 0
        ? targetClient.getItem(itemId, myId).catch(() => null)
        : null,
    ]);

    const merkleCheck = verifySlxVaultContainerMerkle(
      rawBytes,
      onChainItem?.ciphertextMerkleRoot || header.ciphertextMerkleRoot
    );

    if (!merkleCheck.valid) {
      activeContainer = {
        fileName: sourceName,
        bytes: rawBytes,
        header,
        merkleCheck,
        targetVaultAddr,
        onChainItem,
        decrypted: null,
      };
      box.style.display = 'block';
      box.innerHTML = `
        <div class="cv-callout" style="border-color:rgba(244,63,94,0.6);background:rgba(244,63,94,0.14);">
          <div>
            <strong>🚨 Ciphertext Merkle Verification Failed!</strong>
            <div class="mono" style="font-size:11.5px;margin-top:4px;">
              Computed Root: ${esc(merkleCheck.computedRootHex)}<br/>
              Expected On-Chain Root: ${esc(merkleCheck.expectedOnChainRootHex)}
            </div>
          </div>
        </div>
      `;
      return;
    }

    // Attempt to unwrap `itemCek32` on the resolved active subnet if authorized
    let unwrapped = { itemCek32: null, role: 'none', isExpired: false };
    if (targetVaultAddr && itemId > 0) {
      unwrapped = await targetClient.unwrapAuthorizedItemCek(wallet, itemId, {
        vaultState: targetVaultState,
        itemRecord: onChainItem,
      });
    }

    const crossSubnetBannerHtml =
      route.isRemoteSubnet || route.wasMigrated
        ? `
        <div class="cv-callout cv-callout-amber" style="margin-bottom:10px;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div class="mono" style="font-size:11.4px;">
            🌐 <strong>${
              route.wasMigrated
                ? `Vault Lineage Migrated → Active on ${esc(route.subnetLabel)}`
                : `Container Anchored on ${esc(route.subnetLabel)}`
            }:</strong> Routing ACL &amp; post-quantum key lookups directly to <code>${esc(
            shortAddr(targetVaultAddr)
          )}</code> using your unified keypair.
          </div>
          ${
            route.subnetKey
              ? `<button type="button" class="cv-btn cv-btn-sm cv-btn-subtle" data-switch-container-subnet="${esc(
                  route.subnetKey
                )}" data-switch-container-vault="${esc(targetVaultAddr)}">⚡ Switch UI to ${esc(
                  route.subnetLabel
                )}</button>`
              : ''
          }
        </div>
      `
        : '';

    if (!unwrapped.itemCek32) {
      activeContainer = {
        fileName: sourceName,
        bytes: rawBytes,
        header,
        merkleCheck,
        targetVaultAddr,
        onChainItem,
        decrypted: null,
      };
      if (silentIfStillLocked) return;
      box.style.display = 'block';
      box.innerHTML =
        crossSubnetBannerHtml +
        `
        <div class="cv-callout cv-callout-emerald" style="margin-bottom:10px;">
          <div class="mono" style="font-size:11.5px;">
            ✅ <strong>Merkle Chunks Verified:</strong> ${header.chunkCount} × ${Math.round(
          (header.chunkPlainSize || SLXVAULT_CHUNK_SIZE) / 1024
        )} KiB chunks match ${onChainItem ? 'on-chain commitment' : 'header root'} <code>${esc(
          merkleCheck.computedRootHex.slice(0, 18)
        )}…</code>
          </div>
        </div>
      ` +
        renderRequestAccessFormHtml({
          targetVaultAddr: targetVaultAddr || '(Unbound Vault)',
          itemId,
          title: onChainItem?.title || header.title || sourceName,
          merkleRootHex: merkleCheck.computedRootHex,
          viewerStatus: onChainItem?.viewerStatus || DILIGENCE_STATUS.NONE,
        });
      box.querySelector('[data-switch-container-subnet]')?.addEventListener('click', (ev) => {
        const sk = ev.currentTarget.getAttribute('data-switch-container-subnet');
        if (sk) SlxSubnetManager.setActiveSubnetKey(sk, { reload: true });
      });
      if (targetVaultAddr && itemId > 0) {
        bindRequestFormEvents(box, targetVaultAddr, itemId, targetRpcUrl);
      }
      return;
    }

    // Authorized! Decrypt all 16 KiB chunks in RAM
    const decrypted = await decryptSlxVaultContainer(rawBytes, unwrapped.itemCek32, {
      expectedMerkleRootHex: merkleCheck.computedRootHex,
    });
    unwrapped.itemCek32.fill(0);

    let archiveEntries = null;
    if (decrypted.manifest?.isArchive || header.isArchive || isZipBytes(decrypted.plainBytes)) {
      try {
        archiveEntries = await extractZipBytesToFiles(decrypted.plainBytes);
      } catch (_) {
        archiveEntries = null;
      }
    }

    activeContainer = {
      fileName: sourceName,
      bytes: rawBytes,
      header,
      merkleCheck,
      targetVaultAddr,
      onChainItem,
      decrypted,
      archiveEntries,
      role: unwrapped.role,
      previewEntryIdx: archiveEntries?.length ? 0 : -1,
    };

    renderDecryptedContainerWorkbench();
    setStatus(
      `✓ Unlocked & verified "${decrypted.manifest?.fileName || header.title}" (${fmtBytes(
        decrypted.plainBytes.length
      )}) in RAM via ${unwrapped.role === 'admin' ? 'Admin Vault Seal' : 'Per-Viewer PQ Grant'}!`
    );
  } catch (err) {
    box.style.display = 'block';
    box.innerHTML = `<div class="cv-callout" style="border-color:#f43f5e;"><strong>Error:</strong> ${esc(
      err?.message || String(err)
    )}</div>`;
  }
}

function renderSinglePreviewHtml(bytes, fileName, mimeType) {
  revokePreviewUrl();
  const effMime =
    mimeType && mimeType !== 'application/octet-stream' ? mimeType : guessMimeFromPath(fileName);

  if (effMime.startsWith('image/')) {
    activePreviewObjectUrl = URL.createObjectURL(new Blob([bytes], { type: effMime }));
    return `<div class="cv-preview-box"><img src="${activePreviewObjectUrl}" alt="${esc(fileName)}" /></div>`;
  }
  if (effMime === 'application/pdf') {
    activePreviewObjectUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    return `<div class="cv-preview-box" style="height:340px;padding:0;"><iframe src="${activePreviewObjectUrl}" style="width:100%;height:100%;border:0;border-radius:10px;" title="${esc(
      fileName
    )}"></iframe></div>`;
  }
  if (isTextPreviewable(effMime, fileName) && bytes.length <= 262_144) {
    const txt = bytesToUtf8(bytes);
    return `<div class="cv-preview-box"><pre class="mono">${esc(txt)}</pre></div>`;
  }
  return `<div class="cv-muted mono" style="margin-top:10px;font-size:11.5px;">Binary payload (${esc(
    effMime
  )}, ${fmtBytes(bytes.length)}) decrypted in RAM and ready for download.</div>`;
}

function renderDecryptedContainerWorkbench() {
  const box = document.getElementById('cvOpenInspector');
  if (!activeContainer?.decrypted) return;
  const { header, merkleCheck, decrypted, archiveEntries, role } = activeContainer;
  const innerName = decrypted.manifest?.fileName || header.title || 'decrypted-file';
  const innerMime = decrypted.manifest?.mimeType || guessMimeFromPath(innerName);

  box.style.display = 'block';

  if (archiveEntries && archiveEntries.length > 0) {
    const selIdx = Math.max(0, Math.min(archiveEntries.length - 1, activeContainer.previewEntryIdx || 0));
    const selEntry = archiveEntries[selIdx];

    box.innerHTML = `
      <div class="cv-inspector-card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:15px;">🔓 ${esc(header.title)}</strong>
              <span class="cv-chip cv-chip-emerald">✅ MERKLE &amp; AEAD VERIFIED</span>
              <span class="cv-chip cv-chip-violet">📦 ${archiveEntries.length} FILES IN ARCHIVE</span>
            </div>
            <div class="cv-muted mono" style="margin-top:4px;">
              Item #${header.itemId} • ${header.chunkCount} × 16 KiB Chunks • Root ${esc(
      merkleCheck.computedRootHex.slice(0, 16)
    )}… • Unwrapped as ${role.toUpperCase()}
            </div>
          </div>
          <button type="button" id="btnDownloadFullZip" class="cv-btn cv-btn-primary">
            📦 Download Full <code>.zip</code> (${fmtBytes(decrypted.plainBytes.length)})
          </button>
        </div>

        <table class="cv-table">
          <thead>
            <tr>
              <th>Archive Entry Path</th>
              <th>Size</th>
              <th>Compressed</th>
              <th style="text-align:right;">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${archiveEntries
              .map(
                (entry, idx) => `
              <tr>
                <td class="mono">${esc(entry.path)}</td>
                <td class="mono">${fmtBytes(entry.size)}</td>
                <td class="mono">${fmtBytes(entry.compressedSize)}</td>
                <td style="text-align:right;">
                  <button type="button" class="cv-btn cv-btn-sm cv-btn-subtle" data-prev-idx="${idx}">👁️ Preview</button>
                  <button type="button" class="cv-btn cv-btn-sm cv-btn-emerald" data-dl-idx="${idx}">⬇️ Extract</button>
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>

        <div id="cvArchiveEntryPreview">
          <div class="cv-muted mono" style="margin-top:10px;font-weight:700;">Previewing: ${esc(
            selEntry.path
          )}</div>
          ${renderSinglePreviewHtml(selEntry.bytes, selEntry.name, guessMimeFromPath(selEntry.path))}
        </div>
      </div>
    `;

    document.getElementById('btnDownloadFullZip').addEventListener('click', () => {
      const zipName = innerName.toLowerCase().endsWith('.zip') ? innerName : `${slugifyFileName(innerName)}.zip`;
      triggerBrowserDownload(decrypted.plainBytes, zipName, 'application/zip');
    });

    box.querySelectorAll('[data-dl-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const e = archiveEntries[Number(btn.getAttribute('data-dl-idx'))];
        if (e) triggerBrowserDownload(e.bytes, e.name, guessMimeFromPath(e.path));
      });
    });

    box.querySelectorAll('[data-prev-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeContainer.previewEntryIdx = Number(btn.getAttribute('data-prev-idx'));
        renderDecryptedContainerWorkbench();
      });
    });
    return;
  }

  // Single decrypted file
  box.innerHTML = `
    <div class="cv-inspector-card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:15px;">🔓 ${esc(innerName)}</strong>
            <span class="cv-chip cv-chip-emerald">✅ MERKLE &amp; AEAD VERIFIED</span>
          </div>
          <div class="cv-muted mono" style="margin-top:4px;">
            Item #${header.itemId} • ${fmtBytes(decrypted.plainBytes.length)} • ${
    header.chunkCount
  } × 16 KiB Chunks • Root ${esc(merkleCheck.computedRootHex.slice(0, 16))}…
          </div>
        </div>
        <button type="button" id="btnDownloadSingleDecrypted" class="cv-btn cv-btn-primary">
          ⬇️ Download ${esc(innerName)}
        </button>
      </div>
      ${renderSinglePreviewHtml(decrypted.plainBytes, innerName, innerMime)}
    </div>
  `;
  document.getElementById('btnDownloadSingleDecrypted').addEventListener('click', () => {
    triggerBrowserDownload(decrypted.plainBytes, innerName, innerMime);
  });
}

async function fetchSlxVaultFromUrl(rawUrl) {
  const u = String(rawUrl || '').trim();
  if (!u) return;
  try {
    setStatus(`Fetching encrypted .slxvault container from ${u}…`);
    const resp = await fetch(u);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching .slxvault container`);
    const buf = new Uint8Array(await resp.arrayBuffer());
    const fname = u.split('?')[0].split('/').pop() || 'remote.slxvault';
    await inspectAndAttemptDecryptContainer(buf, fname);
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

// ============================================================================
// 3. Publish Single File or Multi-File/Folder ZIP Archive -> `.slxvault`
// ============================================================================

async function readDroppedEntriesRecursive(dataTransfer) {
  const items = Array.from(dataTransfer?.items || []);
  const out = [];

  async function walkEntry(entry, prefix = '') {
    if (!entry) return;
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      const bytes = new Uint8Array(await file.arrayBuffer());
      out.push({
        path: prefix ? `${prefix}/${file.name}` : file.name,
        bytes,
        mimeType: file.type || guessMimeFromPath(file.name),
        mtimeMs: file.lastModified || Date.now(),
      });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      while (true) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch || !batch.length) break;
        for (const child of batch) {
          await walkEntry(child, nextPrefix);
        }
      }
    }
  }

  if (items.length && typeof items[0].webkitGetAsEntry === 'function') {
    for (const it of items) {
      const ent = it.webkitGetAsEntry();
      if (ent) await walkEntry(ent, '');
    }
  }
  if (!out.length) {
    for (const f of Array.from(dataTransfer?.files || [])) {
      out.push({
        path: f.webkitRelativePath || f.name,
        bytes: new Uint8Array(await f.arrayBuffer()),
        mimeType: f.type || guessMimeFromPath(f.name),
        mtimeMs: f.lastModified || Date.now(),
      });
    }
  }
  return out;
}

async function stageInputFiles(fileList) {
  const arr = [];
  for (const f of Array.from(fileList || [])) {
    arr.push({
      path: f.webkitRelativePath || f.name,
      bytes: new Uint8Array(await f.arrayBuffer()),
      mimeType: f.type || guessMimeFromPath(f.name),
      mtimeMs: f.lastModified || Date.now(),
    });
  }
  if (arr.length) {
    stagedUploadFiles = arr;
    renderStagedFilesSummary();
  }
}

function renderStagedFilesSummary() {
  const box = document.getElementById('cvStagedFilesSummary');
  const clearBtn = document.getElementById('btnClearStagedFiles');
  const zipToggle = document.getElementById('cvForceZipToggle');
  const titleInput = document.getElementById('cvPubTitle');

  if (!stagedUploadFiles.length) {
    box.style.display = 'none';
    clearBtn.style.display = 'none';
    zipToggle.disabled = false;
    return;
  }

  clearBtn.style.display = 'inline-flex';
  const totalBytes = stagedUploadFiles.reduce((s, f) => s + f.bytes.length, 0);
  const estChunks = Math.max(1, Math.ceil(totalBytes / SLXVAULT_CHUNK_SIZE));
  if (stagedUploadFiles.length > 1) {
    zipToggle.checked = true;
    zipToggle.disabled = true;
  } else {
    zipToggle.disabled = false;
  }
  if (!titleInput.value.trim()) {
    titleInput.value =
      stagedUploadFiles.length === 1
        ? stagedUploadFiles[0].path.split('/').pop()
        : `${stagedUploadFiles[0].path.split('/')[0]} (${stagedUploadFiles.length} files)`;
  }

  box.style.display = 'block';
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
      <div>
        <strong>${stagedUploadFiles.length} File${stagedUploadFiles.length > 1 ? 's' : ''} Staged</strong>
        <span class="cv-muted mono"> • ${fmtBytes(totalBytes)} raw • ~${estChunks} × 16 KiB Merkle chunks • 0 B stored on-chain</span>
      </div>
      <span class="cv-chip ${stagedUploadFiles.length > 1 ? 'cv-chip-violet' : 'cv-chip-cyan'}">
        ${stagedUploadFiles.length > 1 ? '📦 AUTO-ZIP ARCHIVE' : '📄 SINGLE FILE'}
      </span>
    </div>
    <div class="cv-muted mono" style="margin-top:6px;font-size:11.2px;">
      ${stagedUploadFiles
        .slice(0, 6)
        .map((f) => `${esc(f.path)} (${fmtBytes(f.bytes.length)})`)
        .join(' · ')}${stagedUploadFiles.length > 6 ? ` · +${stagedUploadFiles.length - 6} more` : ''}
    </div>
  `;
}

async function handlePublishSubmit(ev) {
  ev.preventDefault();
  if (activeReplicaEntry && activeReplicaEntry.isWritable === false) {
    setStatus(
      `This deployment is read-only (${activeReplicaEntry.badge?.shortText || 'COPY'}). Switch to the Active Subnet in the top banner to publish new items.`,
      true
    );
    return;
  }
  if (!stagedUploadFiles.length) {
    setStatus('Select or drop at least 1 file (or folder) to encrypt first.', true);
    return;
  }
  const btn = document.getElementById('btnPublishSubmit');
  try {
    btn.disabled = true;
    await wallet.ensureIdentityWithPrompt({ rpcUrl, appName: 'CipherVault' });

    const title = document.getElementById('cvPubTitle').value.trim();
    const externalUri = document.getElementById('cvPubExternalUri').value.trim();
    const packAsZip =
      stagedUploadFiles.length > 1 || document.getElementById('cvForceZipToggle').checked;

    let plainBytes;
    let fileName;
    let mimeType;
    let archiveManifest = null;

    if (packAsZip) {
      setStatus(`Packing ${stagedUploadFiles.length} file(s) into DEFLATE .zip archive in RAM…`);
      plainBytes = await packFilesToZipBytes(stagedUploadFiles);
      fileName = `${slugifyFileName(title)}.zip`;
      mimeType = 'application/zip';
      archiveManifest = stagedUploadFiles.map((f) => ({
        path: f.path,
        size: f.bytes.length,
        mtimeMs: f.mtimeMs,
      }));
    } else {
      const f = stagedUploadFiles[0];
      plainBytes = f.bytes;
      fileName = f.path.split('/').pop() || 'secret.bin';
      mimeType = f.mimeType || guessMimeFromPath(fileName);
    }

    setStatus(
      `Encrypting ${fmtBytes(plainBytes.length)} into 16 KiB AES-256-GCM Merkle chunks…`
    );
    const chainInfo = await slxResolveSubnetChainInfo(rpcUrl).catch(() => null);
    const chainIdStr = chainInfo?.u53ChainId ? '0x' + chainInfo.u53ChainId.toString(16) : '';
    const enc = await encryptSlxVaultContainer({
      plainBytes,
      title,
      fileName,
      mimeType,
      isArchive: packAsZip,
      archiveFileManifest: archiveManifest,
      externalUri,
      chainId: chainIdStr,
      chainUuid: chainInfo?.chainUuid || '',
    });

    setStatus(
      `Publishing 32-byte Merkle root (${enc.ciphertextMerkleRoot.slice(0, 12)}…) & wrapped key policy on-chain ($0 gas)…`
    );
    const pubRes = await vaultClient.publishEncryptedContainer(wallet, {
      containerBytes: enc.containerBytes,
      itemCek32: enc.itemCek32,
      title,
      externalUri,
      chainId: chainIdStr,
      chainUuid: chainInfo?.chainUuid || '',
    });
    enc.itemCek32.fill(0);

    const outName = `${slugifyFileName(title)}-item-${pubRes.itemId}.slxvault`;
    lastPublishedBundle = {
      itemId: pubRes.itemId,
      fileName: outName,
      containerBytes: pubRes.containerBytes,
      header: pubRes.header,
      externalUri,
    };

    triggerBrowserDownload(pubRes.containerBytes, outName, 'application/octet-stream');

    const resBox = document.getElementById('cvPublishedResultBox');
    resBox.style.display = 'block';
    resBox.innerHTML = `
      <div class="cv-callout cv-callout-emerald">
        <div>
          <strong>✅ Published Item #${pubRes.itemId}: ${esc(title)}</strong>
          <div class="mono" style="font-size:11.4px;margin-top:4px;">
            Container: ${esc(outName)} (${fmtBytes(pubRes.containerBytes.length)}) • ${
      pubRes.header.chunkCount
    } × 16 KiB Chunks<br/>
            On-Chain Merkle Root: ${esc(pubRes.header.ciphertextMerkleRoot)}
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" id="btnRedownloadPublished" class="cv-btn cv-btn-emerald">
            ⬇️ Download <code>.slxvault</code>
          </button>
          <button type="button" id="btnTestOpenPublished" class="cv-btn cv-btn-primary">
            🔓 Open in Decrypt Tab
          </button>
        </div>
      </div>
    `;
    document.getElementById('btnRedownloadPublished').addEventListener('click', () => {
      triggerBrowserDownload(
        lastPublishedBundle.containerBytes,
        lastPublishedBundle.fileName,
        'application/octet-stream'
      );
    });
    document.getElementById('btnTestOpenPublished').addEventListener('click', async () => {
      switchTab('open');
      await inspectAndAttemptDecryptContainer(
        lastPublishedBundle.containerBytes,
        lastPublishedBundle.fileName
      );
    });

    stagedUploadFiles = [];
    renderStagedFilesSummary();
    setStatus(
      `✓ Item #${pubRes.itemId} anchored on-chain and "${outName}" downloaded! Share the .slxvault file anywhere.`
    );
    await refreshAll();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  } finally {
    btn.disabled = false;
  }
}

// ============================================================================
// 4. Admin Access Requests & Per-Item Grants Console
// ============================================================================

function computeExpiryUnix() {
  const sec = Number(document.getElementById('cvGrantExpirySelect').value || 0);
  return sec > 0 ? Math.floor(Date.now() / 1000) + sec : 0;
}

async function refreshRequestsPanel() {
  const listEl = document.getElementById('cvRequestsList');
  const preBar = document.getElementById('cvPreGrantBar');
  if (activeReplicaEntry && activeReplicaEntry.isWritable === false) {
    preBar.style.display = 'none';
    listEl.innerHTML = `<div class="cv-empty">${esc(
      activeReplicaEntry.badge?.bannerTitle || '🪞 Read-Only Mirror / Retired Copy'
    )} — switch to the sole Active Subnet in the top banner to issue or revoke decryption key grants.</div>`;
    return;
  }
  if (!vaultState?.isViewerAdmin || !vaultState?.unwrappedInboxKeys) {
    preBar.style.display = 'none';
    listEl.innerHTML =
      '<div class="cv-empty">Sign in as the Vault Owner or an active Corporate Charter Admin to decrypt access requests and issue per-user post-quantum key grants.</div>';
    return;
  }
  preBar.style.display = 'flex';
  const targetItemId = Number(document.getElementById('cvAdminItemSelect').value || 0);
  selectedAdminItemId = targetItemId;

  const res =
    targetItemId > 0
      ? await vaultClient.fetchDecryptedItemRequests(vaultState.unwrappedInboxKeys, targetItemId)
      : await vaultClient.fetchDecryptedRequests(vaultState.unwrappedInboxKeys);

  if (!res.requests.length) {
    listEl.innerHTML = `<div class="cv-empty">No access requests yet for ${
      targetItemId > 0 ? `Item #${targetItemId}` : 'Root Vault #0'
    }. You can also pre-grant any <code>0x…</code> Identity address above!</div>`;
    return;
  }

  const rowsHtml = await Promise.all(
    res.requests.map(async (r) => {
      const nickLbl = await resolveNicknameLabel(r.identityAddr);
      const d = r.details || {};
      const stChip =
        r.status === DILIGENCE_STATUS.GRANTED
          ? '<span class="cv-chip cv-chip-emerald">✅ GRANTED</span>'
          : r.status === DILIGENCE_STATUS.PENDING
            ? '<span class="cv-chip cv-chip-amber">⏳ PENDING</span>'
            : r.status === DILIGENCE_STATUS.REVOKED
              ? '<span class="cv-chip cv-chip-rose">🚫 REVOKED</span>'
              : '<span class="cv-chip cv-chip-rose">✕ DECLINED</span>';

      return `
        <div class="cv-req-card">
          <div style="min-width:0;flex:1;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong>${esc(d.name || nickLbl)}</strong>
              ${d.firm ? `<span class="cv-muted">• ${esc(d.firm)}</span>` : ''}
              ${stChip}
            </div>
            <div class="cv-muted mono" style="font-size:11.4px;margin-top:3px;">
              Identity: ${esc(nickLbl)} • ${esc(r.identityAddr)}
              ${d.email ? ` • ${esc(d.email)}` : ''}
            </div>
            ${
              d.note
                ? `<div style="margin-top:6px;font-size:12.3px;">“${esc(d.note)}”</div>`
                : ''
            }
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${
              r.status !== DILIGENCE_STATUS.GRANTED
                ? `<button type="button" class="cv-btn cv-btn-sm cv-btn-emerald" data-grant-addr="${esc(
                    r.identityAddr
                  )}" data-grant-secp="${esc(d.secpPub64Hex || '')}">✅ Grant &amp; Encrypt</button>`
                : ''
            }
            ${
              r.status === DILIGENCE_STATUS.PENDING
                ? `<button type="button" class="cv-btn cv-btn-sm cv-btn-subtle" data-reject-addr="${esc(
                    r.identityAddr
                  )}">✕ Decline</button>`
                : ''
            }
            ${
              r.status === DILIGENCE_STATUS.GRANTED
                ? `<button type="button" class="cv-btn cv-btn-sm cv-btn-rose" data-revoke-addr="${esc(
                    r.identityAddr
                  )}">🚫 Revoke Key</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
  );
  listEl.innerHTML = rowsHtml.join('');

  listEl.querySelectorAll('[data-grant-addr]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const viewer = btn.getAttribute('data-grant-addr');
      const secpHex = btn.getAttribute('data-grant-secp') || '';
      try {
        btn.disabled = true;
        setStatus(`Sealing post-quantum decryption key strictly to ${shortAddr(viewer)}…`);
        if (targetItemId > 0) {
          await vaultClient.grantItemViewerAccess(wallet, {
            itemId: targetItemId,
            viewerIdentityAddr: viewer,
            expiresAtUnix: computeExpiryUnix(),
            requesterSecpPub64Hex: secpHex,
          });
        } else {
          await vaultClient.grantViewerAccess(wallet, {
            viewerIdentityAddr: viewer,
            slidesCek32: vaultState.unwrappedSlidesCek32,
            expiresAtUnix: computeExpiryUnix(),
            requesterSecpPub64Hex: secpHex,
          });
        }
        setStatus(`✓ Granted decryption key to ${shortAddr(viewer)}!`);
        await refreshAll();
      } catch (err) {
        setStatus(err?.message || String(err), true);
      } finally {
        btn.disabled = false;
      }
    });
  });

  listEl.querySelectorAll('[data-revoke-addr]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const viewer = btn.getAttribute('data-revoke-addr');
      try {
        btn.disabled = true;
        setStatus(`Revoking & wiping on-chain key envelope for ${shortAddr(viewer)}…`);
        if (targetItemId > 0) {
          await vaultClient.revokeItemViewerAccess(wallet, targetItemId, viewer);
        } else {
          await vaultClient.revokeViewerAccess(wallet, viewer);
        }
        setStatus(`✓ Revoked access for ${shortAddr(viewer)}.`);
        await refreshAll();
      } catch (err) {
        setStatus(err?.message || String(err), true);
      } finally {
        btn.disabled = false;
      }
    });
  });

  listEl.querySelectorAll('[data-reject-addr]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const viewer = btn.getAttribute('data-reject-addr');
      try {
        btn.disabled = true;
        if (targetItemId > 0) {
          await vaultClient.rejectItemViewerRequest(wallet, targetItemId, viewer);
        } else {
          await vaultClient.rejectViewerRequest(wallet, viewer);
        }
        setStatus(`Declined request from ${shortAddr(viewer)}.`);
        await refreshAll();
      } catch (err) {
        setStatus(err?.message || String(err), true);
      } finally {
        btn.disabled = false;
      }
    });
  });
}

// ============================================================================
// 5. Boot & Event Wiring
// ============================================================================

async function openCorporateVaultModal() {
  const modal = document.getElementById('cvCorpModal');
  const sel = document.getElementById('cvCorpCharterSelect');
  modal.style.display = 'flex';
  sel.innerHTML = '<option value="">Loading CorporateCharters on this subnet…</option>';
  const charters = await fetchRegisteredHfsByType('CORPORATE_CHARTER', { rpcUrl }).catch(() => []);
  if (!charters.length) {
    sel.innerHTML = '<option value="">Paste CorporateCharter 0x… address below</option>';
  } else {
    sel.innerHTML = charters
      .map(
        (c) =>
          `<option value="${esc(c.primaryAddr)}">${esc(c.label || 'CorporateCharter')} (${esc(
            shortAddr(c.primaryAddr)
          )})</option>`
      )
      .join('');
  }
}

async function boot() {
  unifiedHdr = mountSlxUnifiedHeader({
    mountContainer: document.getElementById('slxUnifiedHeaderMount'),
    wallet,
    activeAppId: 'vault',
    title: 'CipherVault',
    subtitle:
      'Post-Quantum .slxvault Files & Multi-File ZIP Archives • 16 KiB Merkle Chunks • Per-Identity Grants',
    rpcUrlFn: () => rpcUrl,
    getContractAddr: () => vaultClient.vaultAddr || '',
    getContractLabel: () => vaultState?.vaultTitle || 'CipherVault HFS',
    onWalletSwitch: () => refreshAll(),
    extraElements: [document.getElementById('btnNewCorpVault')],
  });

  // Tab switching
  document.querySelectorAll('[data-cv-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.getAttribute('data-cv-tab')));
  });

  document.getElementById('btnRefreshVault').addEventListener('click', () => refreshAll());
  document.getElementById('cvAdminItemSelect').addEventListener('change', () => {
    refreshRequestsPanel();
  });

  // Open & Decrypt Dropzone + File Input + URL Fetch
  const openDz = document.getElementById('cvOpenDropzone');
  openDz.addEventListener('dragover', (e) => {
    e.preventDefault();
    openDz.classList.add('dragover');
  });
  openDz.addEventListener('dragleave', () => openDz.classList.remove('dragover'));
  openDz.addEventListener('drop', async (e) => {
    e.preventDefault();
    openDz.classList.remove('dragover');
    const f = e.dataTransfer?.files?.[0];
    if (f) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      await inspectAndAttemptDecryptContainer(bytes, f.name);
    }
  });
  document.getElementById('cvOpenFileInput').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (f) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      await inspectAndAttemptDecryptContainer(bytes, f.name);
    }
    e.target.value = '';
  });
  document.getElementById('btnFetchSlxVaultUrl').addEventListener('click', () => {
    fetchSlxVaultFromUrl(document.getElementById('cvOpenUrlInput').value);
  });

  // Publish Dropzone + Multi-File / Folder Inputs
  const pubDz = document.getElementById('cvPublishDropzone');
  pubDz.addEventListener('dragover', (e) => {
    e.preventDefault();
    pubDz.classList.add('dragover');
  });
  pubDz.addEventListener('dragleave', () => pubDz.classList.remove('dragover'));
  pubDz.addEventListener('drop', async (e) => {
    e.preventDefault();
    pubDz.classList.remove('dragover');
    const files = await readDroppedEntriesRecursive(e.dataTransfer);
    if (files.length) {
      stagedUploadFiles = files;
      renderStagedFilesSummary();
    }
  });
  document.getElementById('cvPublishFilesInput').addEventListener('change', async (e) => {
    await stageInputFiles(e.target.files);
    e.target.value = '';
  });
  document.getElementById('cvPublishFolderInput').addEventListener('change', async (e) => {
    await stageInputFiles(e.target.files);
    e.target.value = '';
  });
  document.getElementById('btnClearStagedFiles').addEventListener('click', () => {
    stagedUploadFiles = [];
    renderStagedFilesSummary();
  });
  document.getElementById('cvPublishForm').addEventListener('submit', handlePublishSubmit);

  // Quick Deploy Personal Vault button (when viewing someone else's vault)
  document.getElementById('btnQuickDeployPersonalVault').addEventListener('click', async () => {
    try {
      setStatus('Deploying your Personal CipherVault HFS…');
      const idRec = await wallet.ensureIdentityWithPrompt({ rpcUrl, appName: 'CipherVault' });
      const dep = await deployNewDiligenceVaultHfs({
        wallet,
        label: `${idRec.handle || '@user'} Personal CipherVault`,
        rpcUrl,
        onStatus: (m) => setStatus(m),
      });
      await selectVaultAddress(dep.primaryAddr);
      hfsDropdown?.refresh?.();
      setStatus(`✓ Deployed your Personal CipherVault at ${shortAddr(dep.primaryAddr)}!`);
    } catch (err) {
      setStatus(err?.message || String(err), true);
    }
  });

  // Corporate Vault Deployment Modal
  document.getElementById('btnNewCorpVault').addEventListener('click', openCorporateVaultModal);
  document.getElementById('btnCloseCorpModal').addEventListener('click', () => {
    document.getElementById('cvCorpModal').style.display = 'none';
  });
  document.getElementById('cvCorpDeployForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = document.getElementById('btnDeployCorpSubmit');
    try {
      btn.disabled = true;
      const charterAddr =
        document.getElementById('cvCorpCharterCustom').value.trim() ||
        document.getElementById('cvCorpCharterSelect').value;
      const label = document.getElementById('cvCorpVaultLabel').value.trim();
      if (!/^0x[0-9a-fA-F]{40}$/.test(charterAddr)) {
        throw new Error('Select or paste a valid 0x… CorporateCharter address.');
      }
      document.getElementById('cvCorpModal').style.display = 'none';
      const dep = await deployNewDiligenceVaultHfs({
        wallet,
        label,
        sovereignCharterAddr: charterAddr,
        rpcUrl,
        onStatus: (m) => setStatus(m),
      });
      await selectVaultAddress(dep.primaryAddr);
      hfsDropdown?.refresh?.();
      setStatus(`✓ Deployed Corporate Charter Vault "${label}" at ${shortAddr(dep.primaryAddr)}!`);
    } catch (err) {
      setStatus(err?.message || String(err), true);
    } finally {
      btn.disabled = false;
    }
  });

  // Direct Pre-Grant button
  document.getElementById('btnDirectGrant').addEventListener('click', async () => {
    const viewer = document.getElementById('cvDirectGrantAddr').value.trim();
    if (!viewer) return;
    const btn = document.getElementById('btnDirectGrant');
    try {
      btn.disabled = true;
      setStatus(`Pre-granting & sealing PQ decryption key for ${shortAddr(viewer)}…`);
      if (selectedAdminItemId > 0) {
        await vaultClient.grantItemViewerAccess(wallet, {
          itemId: selectedAdminItemId,
          viewerIdentityAddr: viewer,
          expiresAtUnix: computeExpiryUnix(),
        });
      } else {
        await vaultClient.grantViewerAccess(wallet, {
          viewerIdentityAddr: viewer,
          slidesCek32: vaultState.unwrappedSlidesCek32,
          expiresAtUnix: computeExpiryUnix(),
        });
      }
      document.getElementById('cvDirectGrantAddr').value = '';
      setStatus(`✓ Pre-granted access to ${shortAddr(viewer)}!`);
      await refreshAll();
    } catch (err) {
      setStatus(err?.message || String(err), true);
    } finally {
      btn.disabled = false;
    }
  });

  // Co-Admin (`addAdmin`) / Charter Officer (`sealKeysForCharterAdmin`) + Bootstrap Claim
  document.getElementById('btnAddOrSealAdmin').addEventListener('click', async () => {
    const targetAddr = document.getElementById('cvCoAdminInput').value.trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(targetAddr)) {
      setStatus('Enter a valid 0x… Identity address.', true);
      return;
    }
    const btn = document.getElementById('btnAddOrSealAdmin');
    try {
      btn.disabled = true;
      const isCorp =
        vaultState?.sovereignCharterAddr && vaultState.sovereignCharterAddr !== ZERO_ADDR;
      if (isCorp) {
        setStatus(`Sealing master & inbox keys for Charter Officer ${shortAddr(targetAddr)}…`);
        await vaultClient.sealKeysForCharterAdmin(wallet, targetAddr);
      } else {
        setStatus(`Adding Co-Admin ${shortAddr(targetAddr)}…`);
        const myId = wallet.getIdentityRecord().identityAddr.toLowerCase();
        const myKeys = await resolveIdentityEncryptionKeys(
          rpcUrl,
          wallet.keypair.privateKey,
          myId
        );
        const targetPubs = await vaultClient.fetchIdentityOnChainPubKeys(targetAddr);
        const rawHex = await slxNodeRpc(rpcUrl, 'eth_call', [
          { to: vaultClient.vaultAddr, data: DiligenceVaultAbi.getVaultMeta(myId) },
          'latest',
        ]);
        const { openDiligenceEnvelope, decodeDiligenceVaultMetaHex } =
          globalThis.__SLX_BUNDLE_SDK_DILIGENCE_VAULT__ ||
          globalThis.__SLX_HOST_MODULES__?.['@superlexicon/sdk'];
        const meta = decodeDiligenceVaultMetaHex(rawHex);
        const plain64 = await openDiligenceEnvelope(
          meta.adminSealBytes,
          myKeys,
          buildAdminSealAad(vaultClient.vaultAddr, myId)
        );
        const newSeal = await sealDiligenceEnvelope(
          concatBytes(plain64.slice(0, 64)),
          targetPubs,
          buildAdminSealAad(vaultClient.vaultAddr, targetAddr)
        );
        plain64.fill(0);
        await vaultClient.executeViaIdentity(
          wallet,
          DiligenceVaultAbi.addAdmin(targetAddr, newSeal),
          `addVaultAdmin(${targetAddr.slice(0, 8)})`
        );
      }
      document.getElementById('cvCoAdminInput').value = '';
      setStatus(`✓ Sealed Vault Admin keys for ${shortAddr(targetAddr)}!`);
      await refreshAll();
    } catch (err) {
      setStatus(err?.message || String(err), true);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('btnBootstrapToggle').addEventListener('click', () => {
    const b = document.getElementById('cvBootstrapBox');
    b.style.display = b.style.display === 'none' ? 'flex' : 'none';
  });
  document.getElementById('btnClaimBootstrap').addEventListener('click', async () => {
    const code = document.getElementById('cvBootstrapInput').value.trim();
    if (!code) return;
    const btn = document.getElementById('btnClaimBootstrap');
    try {
      btn.disabled = true;
      setStatus('Proving one-time bootstrap secret & wiping bootstrap slot on-chain…');
      await wallet.ensureIdentityWithPrompt({ rpcUrl, appName: 'CipherVault' });
      await vaultClient.claimBootstrapAdmin(wallet, code);
      document.getElementById('cvBootstrapInput').value = '';
      document.getElementById('cvBootstrapBox').style.display = 'none';
      setStatus('✓ Bootstrap Admin claimed and permanently wiped on-chain!');
      await refreshAll();
    } catch (err) {
      setStatus(err?.message || String(err), true);
    } finally {
      btn.disabled = false;
    }
  });

  // Resolve initial Vault from `?vault=0x...` or manifest `cipherVault` or `HfsRegistry`
  const params = new URLSearchParams(window.location.search || '');
  const urlVault = (params.get('vault') || params.get('hfs') || '').trim().toLowerCase();
  const urlSrc = (params.get('src') || '').trim();

  const { manifest } = await SlxHfsCache.hydrateWithManifest({ rpcUrl }).catch(() => ({
    manifest: null,
  }));
  const defaultAddr =
    (/^0x[0-9a-f]{40}$/.test(urlVault) ? urlVault : '') ||
    manifest?.cipherVault?.contractAddr ||
    '';
  if (defaultAddr) {
    vaultClient.vaultAddr = defaultAddr.toLowerCase();
  }
  await refreshAll();

  async function unwrapVaultMasterAndInboxSeed64(targetRpc, targetAddr) {
    const idRec = wallet.getIdentityRecord?.(wallet.keypair?.address, { rpcUrl: targetRpc });
    const myId = idRec?.identityAddr?.toLowerCase();
    if (!myId || !wallet.keypair?.privateKey) return null;
    const [rawHex, myKeys] = await Promise.all([
      slxNodeRpc(targetRpc, 'eth_call', [
        { to: targetAddr, data: DiligenceVaultAbi.getVaultMeta(myId) },
        'latest',
      ]).catch(() => '0x'),
      resolveIdentityEncryptionKeys(targetRpc, wallet.keypair.privateKey, myId).catch(() => null),
    ]);
    if (!myKeys || !rawHex || rawHex === '0x') return null;
    const meta = decodeDiligenceVaultMetaHex(rawHex);
    if (!meta?.isViewerAdmin || !meta.adminSealBytes?.length) return null;
    const plain64 = await openDiligenceEnvelope(
      meta.adminSealBytes,
      myKeys,
      buildAdminSealAad(targetAddr, myId)
    );
    if (!plain64 || plain64.length < 64) return null;
    return {
      vaultMasterKey32: plain64.slice(0, 32),
      inboxSeed32: plain64.slice(32, 64),
    };
  }

  async function syncCatalogItemsAcrossVaults({
    sourceRpcUrl,
    targetRpcUrl,
    sourceAddr,
    targetAddr,
  }) {
    if (
      typeof wrapItemCekForVaultAdmins !== 'function' ||
      typeof unwrapItemCekForVaultAdmins !== 'function'
    ) {
      return;
    }
    const srcSecrets = await unwrapVaultMasterAndInboxSeed64(sourceRpcUrl, sourceAddr);
    const tgtSecrets = await unwrapVaultMasterAndInboxSeed64(targetRpcUrl, targetAddr);
    if (!srcSecrets || !tgtSecrets) return;

    const srcClient = new DiligenceVaultClient({
      rpcUrlFn: () => sourceRpcUrl,
      vaultAddr: sourceAddr,
    });
    const tgtClient = new DiligenceVaultClient({
      rpcUrlFn: () => targetRpcUrl,
      vaultAddr: targetAddr,
    });
    const [srcList, tgtList] = await Promise.all([
      srcClient.listAllItems(wallet),
      tgtClient.listAllItems(wallet),
    ]);
    const existingCount = Number(tgtList.items?.length || 0);
    const orderedSrc = [...(srcList.items || [])].sort((a, b) => a.itemId - b.itemId);

    for (const it of orderedSrc) {
      if (it.itemId <= existingCount) continue;
      const cek = await unwrapItemCekForVaultAdmins(
        srcSecrets.vaultMasterKey32,
        sourceAddr,
        it.ciphertextMerkleRoot,
        it.adminWrappedItemCekBytes
      );
      if (!cek) continue;
      const tgtWrapped = await wrapItemCekForVaultAdmins(
        tgtSecrets.vaultMasterKey32,
        targetAddr,
        it.ciphertextMerkleRoot,
        cek
      );
      cek.fill(0);
      await tgtClient.executeViaIdentity(
        wallet,
        DiligenceVaultAbi.publishItem({
          title: it.title,
          kind: it.kind,
          totalPlainBytes: it.totalPlainBytes,
          chunkSize: it.chunkSize || SLXVAULT_CHUNK_SIZE,
          chunkCount: it.chunkCount,
          ciphertextMerkleRoot: it.ciphertextMerkleRoot,
          externalUri: it.externalUri || '',
          adminWrappedItemCek: tgtWrapped,
        }),
        `mirrorVaultItem(#${it.itemId})`
      );
    }
    srcSecrets.vaultMasterKey32.fill(0);
    srcSecrets.inboxSeed32.fill(0);
    tgtSecrets.vaultMasterKey32.fill(0);
    tgtSecrets.inboxSeed32.fill(0);
  }

  hfsDropdown = mountHfsRegistryDropdown({
    mountContainer: unifiedHdr?.contextSlot,
    wallet,
    typeName: 'DILIGENCE_VAULT',
    rpcUrlFn: () => rpcUrl,
    getCurrentPrimaryAddr: () => vaultClient.vaultAddr || '',
    onReplicaStatusChange: (repEntry) => {
      activeReplicaEntry = repEntry;
      renderHeroAndCatalog().catch(() => {});
    },
    customReplicaDeployFn: async (ctx) => {
      const srcAddr = String(ctx.sourceInstance?.primaryAddr || '').toLowerCase();
      const srcRpc = ctx.sourceRpcUrl || rpcUrl;
      const preserveKeys = ctx.mode === 'MIRROR_COPY' || ctx.mode === 'MIGRATE';
      const secrets =
        preserveKeys && srcAddr ? await unwrapVaultMasterAndInboxSeed64(srcRpc, srcAddr) : null;
      const dep = await deployNewDiligenceVaultHfs({
        wallet: ctx.wallet,
        label: ctx.label,
        rpcUrl: ctx.rpcUrl,
        metaExtra: ctx.metaExtra,
        vaultMasterKey32Override: secrets?.vaultMasterKey32 || null,
        inboxSeed32Override: secrets?.inboxSeed32 || null,
        onStatus: ctx.onStatus,
      });
      if (secrets) {
        secrets.vaultMasterKey32.fill(0);
        secrets.inboxSeed32.fill(0);
      }
      if (preserveKeys && srcAddr) {
        await syncCatalogItemsAcrossVaults({
          sourceRpcUrl: srcRpc,
          targetRpcUrl: ctx.rpcUrl,
          sourceAddr: srcAddr,
          targetAddr: dep.primaryAddr,
        }).catch(() => {});
      }
      return dep;
    },
    customReplicaSyncFn: async (syncCtx) => {
      await syncCatalogItemsAcrossVaults(syncCtx);
    },
    onSelectInstance: async (inst) => {
      await selectVaultAddress(inst.primaryAddr);
    },
  });

  if (urlSrc) {
    document.getElementById('cvOpenUrlInput').value = urlSrc;
    fetchSlxVaultFromUrl(urlSrc);
  }

  stopWatcher = slxWatchChainApp({
    rpcUrlFn: () => rpcUrl,
    getWatchedAddresses: () => (vaultClient.vaultAddr ? [vaultClient.vaultAddr] : []),
    onRefresh: () => refreshAll(),
  });
}

boot();
