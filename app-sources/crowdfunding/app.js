/**
 * Pre-Order Launchpad — Generic Multi-Company Kickstarter-Mirrored UI
 * (`app-sources/crowdfunding/app.js`, SuperLexicon HFS)
 *
 * Completely generic corporate pre-order launchpad where ANY `CorporateCharter` / company
 * (`AccountingLedger` -> `CorporateCharter` -> `Authorization` `BOARD_RESOLUTION`) can launch,
 * showcase, and settle its own Kickstarter-style pre-order campaign on Subnet 1:
 *  - Multi-company Discovery Grid & Top-Bar Company/Campaign Selector (`HfsRegistry` `"CROWDFUNDING"`).
 *  - Authentic Kickstarter 2-column Hero (16:9 product showcase + Creator Charter bar on left,
 *    signature `#05ce78` progress bar + `$ Pledged` + `Backers` + `Blocks to go` + `Back this project` on right).
 *  - Kickstarter Sub-Tabs (`Campaign` | `Stretch Goals & Governance` | `Backers & My Pledges` | `FAQ`)
 *    paired with stacked `"Pledge $X or more"` Reward Cards and 1-click inline PUSD Escrow / Card Pre-Auth Hold checkout.
 *  - `"Start a project"` modal allowing any existing `CorporateCharter` — or newly incorporated
 *    company — to deploy, Board-ratify, and publish its own live pre-order campaign.
 */

import {
  ZERO_ADDR,
  ZERO_BYTES32,
  hexToBytes,
  utf8ToBytes,
  keccak256Hex,
  computeAddress,
  signOrderedLexiconTx,
  encodeAbi,
  decodeUintWord,
  shortAddr,
  SlxWalletManager,
  SlxIdentityDirectory,
  SlxHfsCache,
  slxNodeRpc,
  slxWaitForReceipt,
  slxWatchChainApp,
  getDefaultNodeWsUrl,
  getUrlHfsParam,
  setUrlHfsParam,
} from '@superlexicon/sdk';
import { mountSlxUnifiedHeader } from '@superlexicon/sdk/ui';

const cfSdk =
  globalThis.__SLX_BUNDLE_SDK_CROWDFUNDING__ ||
  globalThis.__SLX_HOST_MODULES__?.['@superlexicon/sdk'] ||
  {};

const {
  CROWDFUNDING_MODE,
  CROWDFUNDING_MODE_META,
  CROWDFUNDING_STATE,
  CROWDFUNDING_STATE_META,
  PLEDGE_STATUS,
  GROWTH_BUDGET_CATEGORY_META,
  CrowdfundingAbi,
  AccountingCrowdfundingAbi,
  discoverCrowdfundingCampaigns,
  hydrateCrowdfundingCampaign,
  discoverLaunchableCompanies,
  incorporateCanonicalPusdCompany,
  deployAndLaunchCrowdfundingCampaign,
  pledgeToCrowdfundingCampaign,
} = cfSdk;

// Ensure crisp white Kickstarter body styling even when mounted inside dark Host Stub
if (typeof document !== 'undefined' && document.body) {
  document.body.classList.add('ks-body');
  document.body.style.background = '#ffffff';
  document.body.style.color = '#282828';
}

let rpcUrl = getDefaultNodeWsUrl();
const wallet = new SlxWalletManager();
if (typeof window !== 'undefined') {
  window.__SLX_WALLET__ = wallet;
}

const idDirectory = new SlxIdentityDirectory({
  wallet,
  rpcUrlFn: () => rpcUrl,
  onlineFn: () => true,
  onLabelsUpdated: () => {
    if (state.activeCampaign) renderBackersTab(state.activeCampaign);
  },
});

const CATEGORY_HERO_FALLBACK = {
  'Design & Tech': '/assets/crowdfunding/dgx_spark.jpg',
  Robotics: '/assets/crowdfunding/rover_mini.jpg',
  'Clean Energy': '/assets/crowdfunding/solfold_solar.jpg',
  'Audio & Craft': '/assets/crowdfunding/klang_planar.jpg',
};

const SHIPPING_DESTS = [
  { code: 'SG', label: 'Singapore (Domestic Tracked)', addUsd: 0 },
  { code: 'US', label: 'United States (Air Express)', addUsd: 0 },
  { code: 'EU', label: 'European Union & UK', addUsd: 0 },
  { code: 'APAC', label: 'Japan / Korea / Australia', addUsd: 0 },
  { code: 'ROW', label: 'Worldwide Tracked Courier', addUsd: 0 },
];

const state = {
  manifest: null,
  campaigns: [],
  activeAddr: '',
  activeCampaign: null,
  categoryFilter: 'ALL',
  searchQuery: '',
  discoverOpen: true,
  activeTab: 'campaign',
  selectedSkuIdx: 0,
  pledgeQty: 1,
  pledgeRail: 'escrow',
  pledgeShipCode: 'SG',
  walletPusdUsd: 0,
  launchableCompanies: [],
  busy: false,
};

function fmtUsd(n) {
  return '$' + Math.round(Number(n || 0)).toLocaleString('en-US');
}

function fmtInt(n) {
  return Math.round(Number(n || 0)).toLocaleString('en-US');
}

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

let _toastTimer = null;
function showToast(msg, tone = 'ok') {
  const el = document.getElementById('ksToast');
  if (!el) return;
  el.textContent = msg;
  el.dataset.tone = tone;
  el.hidden = false;
  if (_toastTimer) clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 5200);
}

function companyInitials(name) {
  const words = String(name || 'CO')
    .replace(/[^A-Za-z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return (words[0] || 'CO').slice(0, 2).toUpperCase();
}

function resolveCampaignHero(camp) {
  if (camp?.heroImage) return camp.heroImage;
  return CATEGORY_HERO_FALLBACK[camp?.category] || '/assets/crowdfunding/dgx_spark.jpg';
}

function buildEditorialStoryHtml(camp) {
  const s = camp.summary;
  const co = escHtml(camp.companyName);
  const title = escHtml(s.title || camp.label);
  const sub = escHtml(
    camp.subtitle ||
      `${camp.companyName} is launching ${s.title} via a Board-ratified pre-order campaign on Subnet 1.`
  );
  const modeMeta = CROWDFUNDING_MODE_META[s.mode] || CROWDFUNDING_MODE_META[2];

  // Rich category-aware editorial copy that adapts cleanly to ANY company's campaign
  const skuBullets = camp.skus
    .map((sku) => {
      const rem = Math.max(0, sku.maxUnits - sku.soldUnits);
      return `<li><strong>${escHtml(sku.name)} (${fmtUsd(sku.unitPrice)})</strong> — ${fmtInt(
        sku.soldUnits
      )} reserved · ${fmtInt(rem)} of ${fmtInt(sku.maxUnits)} batch allocation remaining.</li>`;
    })
    .join('');

  const tierBullets = camp.tiers.length
    ? camp.tiers
        .map((t) => {
          const st = t.unlocked ? '✅ UNLOCKED' : '🔒 Stretch Target';
          return `<li><strong>${fmtUsd(t.threshold)} (${st})</strong> — Unlocks ${fmtUsd(
            t.budgetAllocation
          )} under <code>${escHtml(t.ifrsMeta.code)}</code>: ${escHtml(t.title)}.</li>`;
        })
        .join('')
    : `<li>Single base funding goal of <strong>${fmtUsd(s.baseTarget)}</strong> (${escHtml(
        modeMeta.shortLabel
      )}).</li>`;

  return `
    <span class="ks-eyebrow">ABOUT THIS PROJECT · ${escHtml(camp.category.toUpperCase())}</span>
    <h3>${title} — Engineered by ${co}</h3>
    <p>${sub}</p>
    <p>
      This pre-order campaign was formally proposed by an officer/director of <strong>${co}</strong>,
      bound to its statutory <code>CorporateCharter</code> (<code>${shortAddr(
        s.corporateCharter
      )}</code>) and double-entry <code>AccountingLedger</code> (<code>${shortAddr(
        s.accountingLedger
      )}</code>), and ratified on-chain via Board Resolution <code>${shortAddr(
        s.boardResolutionAuth
      )}</code>.
    </p>

    <div class="ks-spec-grid">
      <div class="ks-spec-box">
        <span>Issuing Company</span>
        <strong>${co}</strong>
      </div>
      <div class="ks-spec-box">
        <span>Campaign Rule</span>
        <strong>${escHtml(modeMeta.shortLabel)}</strong>
      </div>
      <div class="ks-spec-box">
        <span>Segregated Escrow Vault</span>
        <strong><code>${shortAddr(s.escrowIdentity)}</code> (${escHtml(camp.bankMeta.symbol)})</strong>
      </div>
      <div class="ks-spec-box">
        <span>Campaign Window</span>
        <strong>Block #${fmtInt(s.activatedAtBlock)} → #${fmtInt(s.deadlineBlock)}</strong>
      </div>
    </div>

    <h4>Available Pre-Order Editions &amp; Allocations</h4>
    <ul style="margin:0 0 18px;padding-left:20px;line-height:1.7;color:#383b3b;">
      ${skuBullets}
    </ul>

    <h4>Production Milestones &amp; Ring-Fenced IFRS Budget</h4>
    <ul style="margin:0 0 18px;padding-left:20px;line-height:1.7;color:#383b3b;">
      ${tierBullets}
    </ul>

    <h4>Backer Protection &amp; Settlement Guarantee</h4>
    <p>
      ${escHtml(modeMeta.notice)} Upon reaching its funding target and calling
      <code>finalizeCampaign()</code>, escrowed proceeds transfer into ${co}'s corporate treasury
      and post <code>Dr 1010 Cash / Cr 2300 Contract Liabilities (IFRS 15 Pre-Order Unearned Revenue)</code>
      directly on its <code>AccountingLedger</code>.
    </p>
  `;
}

// ---------------------------------------------------------------------------
// Wallet PUSD Balance & 1-Click Demo Faucet
// ---------------------------------------------------------------------------
async function refreshWalletPusdBalance() {
  const lbl = document.getElementById('lblWalletPusd');
  try {
    const idRec = wallet.getIdentityRecord();
    if (!idRec?.identityAddr) {
      state.walletPusdUsd = 0;
      if (lbl) lbl.textContent = '$0 PUSD';
      return;
    }
    const bankMeta = state.activeCampaign?.bankMeta || {
      bankLedger:
        state.manifest?.canonicalPusdLedger || state.manifest?.institutional?.fiatLedger || '',
      scale: 10_000,
      symbol: 'PUSD',
    };
    if (!bankMeta.bankLedger) return;
    const rawHex = await slxNodeRpc(rpcUrl, 'eth_call', [
      {
        to: bankMeta.bankLedger,
        data: encodeAbi('balanceOf(address)', [['address', idRec.identityAddr]]),
      },
      'latest',
    ]);
    const units = Number(BigInt(rawHex && rawHex !== '0x' ? rawHex : '0x0'));
    state.walletPusdUsd = units / (bankMeta.scale || 10_000);
    if (lbl) {
      lbl.textContent = `${fmtUsd(state.walletPusdUsd)} ${bankMeta.symbol}`;
    }
  } catch (_) {}
}

async function handleTopUpDemoPusd() {
  if (state.busy) return;
  state.busy = true;
  try {
    showToast('Provisioning Identity (if needed) & claiming +$2,500 Demo PUSD…', 'ok');
    const idRec = await wallet.ensureIdentityWithPrompt({
      rpcUrl,
      appName: 'Pre-Order Launchpad',
    });
    const myId = idRec.identityAddr.toLowerCase();
    const inst = state.manifest?.institutional;
    if (!inst?.faucetPriv || !inst?.faucetIdentity) {
      throw new Error('Demo PUSD faucet credentials not present in Subnet 1 manifest');
    }

    const bankMeta = state.activeCampaign?.bankMeta || {
      bankLedger: state.manifest?.canonicalPusdLedger || inst.fiatLedger,
      scale: 10_000,
      symbol: 'PUSD',
    };
    const amtUnits = BigInt(2_500) * BigInt(bankMeta.scale || 10_000);
    const fEoa = computeAddress(inst.faucetPriv).toLowerCase();
    const n0 = BigInt(await slxNodeRpc(rpcUrl, 'eth_getTransactionCount', [fEoa, 'latest']));
    const signed = signOrderedLexiconTx({
      privateKey: inst.faucetPriv,
      nonce: n0,
      to: inst.faucetIdentity,
      data: encodeAbi('transferBankBalance(address,address,uint64)', [
        ['address', bankMeta.bankLedger],
        ['address', myId],
        ['uint64', amtUnits],
      ]),
      gasLimit: 5_000_000n,
      extraTargets: [inst.faucetIdentity, bankMeta.bankLedger, myId],
    });
    const txHash = await slxNodeRpc(rpcUrl, 'eth_sendRawTransaction', [signed.raw]);
    await slxWaitForReceipt((m, p) => slxNodeRpc(rpcUrl, m, p), txHash, { timeoutMs: 35_000 });
    await refreshWalletPusdBalance();
    showToast(`✓ Credited +$2,500 ${bankMeta.symbol} to your Identity (${shortAddr(myId)})!`, 'ok');
  } catch (err) {
    showToast(`Top-up note: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
  }
}

// ---------------------------------------------------------------------------
// Campaign Filtering, Selection & Rendering
// ---------------------------------------------------------------------------
function getFilteredCampaigns() {
  const q = state.searchQuery.trim().toLowerCase();
  return state.campaigns.filter((c) => {
    if (state.categoryFilter !== 'ALL' && c.category !== state.categoryFilter) {
      return false;
    }
    if (!q) return true;
    const hay = `${c.companyName} ${c.summary.title} ${c.subtitle} ${c.category} ${c.location}`.toLowerCase();
    return hay.includes(q);
  });
}

function selectCampaign(addr, { updateUrl = true, scrollHero = false } = {}) {
  const low = String(addr || '').toLowerCase();
  const found = state.campaigns.find((c) => c.crowdfundingAddr === low) || state.campaigns[0] || null;
  if (!found) return;

  const changed = state.activeAddr !== found.crowdfundingAddr;
  state.activeAddr = found.crowdfundingAddr;
  state.activeCampaign = found;
  if (changed) {
    state.selectedSkuIdx = 0;
    state.pledgeQty = 1;
  }
  if (updateUrl) {
    setUrlHfsParam(found.crowdfundingAddr, false);
  }
  renderAll();
  refreshWalletPusdBalance();
  if (scrollHero) {
    document.getElementById('ksProjectMain')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function renderTopSelector() {
  const sel = document.getElementById('selActiveCampaign');
  if (!sel) return;
  if (!state.campaigns.length) {
    sel.innerHTML = `<option value="">No campaigns registered yet — click Start a project</option>`;
    return;
  }
  sel.innerHTML = state.campaigns
    .map((c) => {
      const pct = Math.round(c.summary.progressPct || 0);
      const selected = c.crowdfundingAddr === state.activeAddr ? 'selected' : '';
      return `<option value="${escHtml(c.crowdfundingAddr)}" ${selected}>${escHtml(
        c.companyName
      )} — ${escHtml(c.summary.title)} (${pct}% funded)</option>`;
    })
    .join('');
}

function renderDiscoverGrid() {
  const sec = document.getElementById('secDiscover');
  const grid = document.getElementById('ksDiscoverGrid');
  const cntLbl = document.getElementById('lblCampaignCount');
  const collapseBtn = document.getElementById('btnCollapseDiscover');
  if (!sec || !grid) return;

  if (cntLbl) cntLbl.textContent = String(state.campaigns.length);
  if (collapseBtn) {
    collapseBtn.textContent = state.discoverOpen ? 'Hide Grid ▲' : 'Show All Campaigns ▼';
  }
  grid.style.display = state.discoverOpen ? 'grid' : 'none';

  const filtered = getFilteredCampaigns();
  if (!filtered.length) {
    grid.innerHTML = `
      <div style="grid-column:1/-1;padding:22px;background:#fff;border:1px solid var(--ks-border);border-radius:8px;text-align:center;color:var(--ks-ink-muted);">
        No corporate campaigns match this filter. Click <strong>Discover All</strong> or <strong>Start a project</strong> to launch a new corporate campaign!
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered
    .map((c) => {
      const s = c.summary;
      const pct = Math.round(s.progressPct || 0);
      const barW = Math.min(100, Math.max(2, s.progressPct || 0));
      const isActive = c.crowdfundingAddr === state.activeAddr;
      return `
        <button
          type="button"
          class="ks-project-card ${isActive ? 'active' : ''}"
          data-campaign-addr="${escHtml(c.crowdfundingAddr)}"
        >
          <div class="ks-card-media">
            <img src="${escHtml(resolveCampaignHero(c))}" alt="${escHtml(s.title)}" loading="lazy" />
            <span class="ks-card-cat-pill">${escHtml(c.category)}</span>
            ${isActive ? '<span class="ks-card-active-pill">Viewing Now</span>' : ''}
          </div>
          <div class="ks-card-body">
            <div class="ks-card-company">
              <span>🏛️ ${escHtml(c.companyName)}</span>
            </div>
            <h3 class="ks-card-title">${escHtml(s.title)}</h3>
            <p class="ks-card-sub">${escHtml(c.subtitle || c.label)}</p>
            <div class="ks-card-bar">
              <div class="ks-card-bar-fill" style="width:${barW.toFixed(1)}%"></div>
            </div>
            <div class="ks-card-stats">
              <span><strong>${pct}% funded</strong> · ${fmtUsd(s.totalCommitted)}</span>
              <span>${fmtInt(s.pledgeCount)} pledges</span>
            </div>
          </div>
        </button>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-campaign-addr]').forEach((card) => {
    card.addEventListener('click', () => {
      selectCampaign(card.getAttribute('data-campaign-addr'), { scrollHero: true });
    });
  });
}

function renderActiveHero(camp) {
  if (!camp) return;
  const s = camp.summary;
  const stateMeta = CROWDFUNDING_STATE_META[s.state] || CROWDFUNDING_STATE_META[2];
  const modeMeta = CROWDFUNDING_MODE_META[s.mode] || CROWDFUNDING_MODE_META[2];
  const pct = Math.round(s.progressPct || 0);
  const barW = Math.min(100, Math.max(0, s.progressPct || 0));

  document.getElementById('projCategoryLoc').textContent = `${camp.category} · ${camp.location}`;
  document.getElementById('projTitle').textContent = s.title || camp.label;
  document.getElementById('projSubtitle').textContent =
    camp.subtitle ||
    `Board-ratified corporate pre-order campaign issued by ${camp.companyName}.`;

  const heroImg = document.getElementById('projHeroImg');
  const nextSrc = resolveCampaignHero(camp);
  if (heroImg && heroImg.getAttribute('src') !== nextSrc) {
    heroImg.setAttribute('src', nextSrc);
  }
  heroImg.setAttribute('alt', `${camp.companyName} — ${s.title}`);

  const stBadge = document.getElementById('projStateBadge');
  stBadge.textContent = stateMeta.label.toUpperCase();
  stBadge.dataset.tone = stateMeta.tone;
  document.getElementById('projModeBadge').textContent = modeMeta.shortLabel;

  document.getElementById('projCompanyAvatar').textContent = companyInitials(camp.companyName);
  document.getElementById('projCompanyName').textContent = camp.companyName;
  document.getElementById('projCharterLinks').innerHTML = `
    <span class="ks-addr-chip" title="CorporateCharter HFS">Charter ${shortAddr(s.corporateCharter)}</span>
    <span class="ks-addr-chip" title="IFRS AccountingLedger HFS">IFRS ${shortAddr(s.accountingLedger)}</span>
    <span class="ks-addr-chip" title="Segregated Escrow Identity HFS">Escrow ${shortAddr(s.escrowIdentity)}</span>
    <span class="ks-addr-chip" title="Crowdfunding HFS">Campaign ${shortAddr(camp.crowdfundingAddr)}</span>
  `;

  document.getElementById('projProgressFill').style.width = `${barW.toFixed(1)}%`;
  document.getElementById('projPledgedUsd').textContent = fmtUsd(s.totalCommitted);
  document.getElementById('projGoalText').textContent = `pledged of ${fmtUsd(s.baseTarget)} ${camp.bankMeta.symbol} goal`;
  document.getElementById('projBackersCount').textContent = fmtInt(s.pledgeCount);

  const blocksEl = document.getElementById('projBlocksLeft');
  const blocksSub = document.getElementById('projBlocksSublabel');
  if (s.state === CROWDFUNDING_STATE.PENDING_BOARD_RESOLUTION) {
    blocksEl.textContent = fmtInt(s.durationBlocks);
    blocksSub.textContent = 'blocks window (upon Board enactment)';
  } else if (s.state === CROWDFUNDING_STATE.SETTLED_SUCCEEDED) {
    blocksEl.textContent = '✓ Settled';
    blocksSub.textContent = 'swept to IFRS Ledger (2300)';
  } else {
    blocksEl.textContent = fmtInt(camp.blocksLeft);
    blocksSub.textContent = `blocks to go (until #${fmtInt(s.deadlineBlock)})`;
  }

  document.getElementById('projPctPill').textContent = `${pct}% funded`;
  document.getElementById('projRuleNotice').innerHTML = `<strong>${escHtml(
    modeMeta.shortLabel
  )}.</strong> ${escHtml(modeMeta.notice)}`;
  document.getElementById('projEscrowPart').textContent = fmtUsd(s.totalEscrowedOnChain);
  document.getElementById('projHoldPart').textContent = fmtUsd(
    s.totalPreauthOracle + s.totalCapturedOracle
  );
  document.getElementById('lblHeadBlock').textContent = `Subnet 1 Block #${fmtInt(camp.headBlock)}`;

  // Pending Multi-Director Board Resolution Box
  const pendBox = document.getElementById('projPendingBoardBox');
  const backBtn = document.getElementById('btnHeroBackProject');
  if (s.state === CROWDFUNDING_STATE.PENDING_BOARD_RESOLUTION) {
    pendBox.hidden = false;
    const ba = camp.boardAuth;
    document.getElementById('projPendingBoardCopy').textContent =
      ba.status === 2
        ? `Board Quorum Passed (${ba.accumulatedWeight}/${ba.requiredWeight} Directors signed)! Click "Enact Live" to open pre-orders.`
        : `Board Signatures: ${ba.accumulatedWeight} of ${ba.requiredWeight} required on Authorization ${shortAddr(
            ba.addr
          )}. Pre-orders revert with -26 until enacted.`;
    backBtn.textContent = 'Awaiting Board Enactment';
  } else if (s.state === CROWDFUNDING_STATE.SETTLED_SUCCEEDED) {
    pendBox.hidden = true;
    backBtn.textContent = 'Campaign Funded & Settled';
  } else {
    pendBox.hidden = true;
    backBtn.textContent = 'Back this project';
  }

  document.getElementById('tabTierCount').textContent = String(camp.tiers.length);
  document.getElementById('tabBackerCount').textContent = String(s.pledgeCount);
}

function renderRewardsSidebar(camp) {
  const wrap = document.getElementById('ksRewardsList');
  if (!wrap || !camp) return;
  const s = camp.summary;

  wrap.innerHTML = camp.skus
    .map((sku, idx) => {
      const isSel = idx === state.selectedSkuIdx;
      const rem = Math.max(0, sku.maxUnits - sku.soldUnits);
      const soldOut = rem === 0;
      const voucherPct = sku.voucherTierBps ? (sku.voucherTierBps / 100).toFixed(0) : 0;
      const totalAmt = sku.unitPrice * state.pledgeQty;

      const shipOpts = SHIPPING_DESTS.map(
        (d) =>
          `<option value="${d.code}" ${d.code === state.pledgeShipCode ? 'selected' : ''}>${escHtml(
            d.label
          )}</option>`
      ).join('');

      return `
        <div class="ks-reward-card ${isSel ? 'selected' : ''}" data-sku-card="${idx}">
          <div class="ks-reward-price">Pledge ${fmtUsd(sku.unitPrice)} or more</div>
          <div class="ks-reward-name">${escHtml(sku.name)}</div>
          <div class="ks-reward-desc">
            Includes 1× <strong>${escHtml(sku.name)}</strong> directly from <strong>${escHtml(
              camp.companyName
            )}</strong> with serialized warranty &amp; on-chain pre-order receipt.
          </div>

          <div class="ks-reward-meta-grid">
            <div>
              ESTIMATED DELIVERY
              <strong>Batch Wave 1</strong>
            </div>
            <div>
              SHIPS TO
              <strong>Worldwide</strong>
            </div>
          </div>

          <div class="ks-reward-pills">
            <span class="ks-rpill">${fmtInt(sku.soldUnits)} reserved</span>
            <span class="ks-rpill ${rem <= 25 ? 'highlight' : ''}">${fmtInt(rem)} left of ${fmtInt(
              sku.maxUnits
            )}</span>
            ${
              Number(voucherPct) > 0
                ? `<span class="ks-rpill highlight">+${voucherPct}% Loyalty Bonus</span>`
                : ''
            }
          </div>

          ${
            !isSel
              ? `<button type="button" class="ks-select-reward-btn" data-select-sku="${idx}" ${
                  soldOut ? 'disabled' : ''
                }>${soldOut ? 'Sold Out' : 'Select this reward'}</button>`
              : `
                <div class="ks-pledge-drawer">
                  <div class="ks-drawer-row">
                    <div>
                      <label class="ks-field-label">Quantity</label>
                      <input
                        type="number"
                        class="ks-input"
                        id="inPledgeQty"
                        min="1"
                        max="${Math.max(1, rem)}"
                        value="${state.pledgeQty}"
                      />
                    </div>
                    <div>
                      <label class="ks-field-label">Shipping Region</label>
                      <select class="ks-input" id="selPledgeShip">${shipOpts}</select>
                    </div>
                  </div>

                  <div>
                    <label class="ks-field-label">Payment &amp; Escrow Method</label>
                    <div class="ks-rail-toggle">
                      <button
                        type="button"
                        class="ks-rail-opt ${state.pledgeRail === 'escrow' ? 'active' : ''}"
                        data-rail="escrow"
                      >
                        💎 PUSD Escrow
                      </button>
                      <button
                        type="button"
                        class="ks-rail-opt ${state.pledgeRail === 'preauth' ? 'active' : ''}"
                        data-rail="preauth"
                      >
                        💳 $0-Upfront Hold
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    class="ks-pledge-submit-btn"
                    id="btnConfirmPledge"
                    ${state.busy || s.state !== CROWDFUNDING_STATE.LIVE || soldOut ? 'disabled' : ''}
                  >
                    ${
                      s.state !== CROWDFUNDING_STATE.LIVE
                        ? 'Campaign Not Live'
                        : state.pledgeRail === 'preauth'
                          ? `Authorize ${fmtUsd(totalAmt)} Hold ($0 Charged Now)`
                          : `Pledge ${fmtUsd(totalAmt)} ${camp.bankMeta.symbol}`
                    }
                  </button>
                </div>
              `
          }
        </div>
      `;
    })
    .join('');

  wrap.querySelectorAll('[data-select-sku]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.selectedSkuIdx = Number(btn.getAttribute('data-select-sku') || 0);
      state.pledgeQty = 1;
      renderRewardsSidebar(camp);
    });
  });

  const qtyInp = document.getElementById('inPledgeQty');
  if (qtyInp) {
    qtyInp.addEventListener('input', () => {
      state.pledgeQty = Math.max(1, Math.min(50, Math.round(Number(qtyInp.value || 1))));
      renderRewardsSidebar(camp);
    });
  }

  const shipSel = document.getElementById('selPledgeShip');
  if (shipSel) {
    shipSel.addEventListener('change', () => {
      state.pledgeShipCode = shipSel.value;
    });
  }

  wrap.querySelectorAll('[data-rail]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.pledgeRail = btn.getAttribute('data-rail');
      renderRewardsSidebar(camp);
    });
  });

  const confirmBtn = document.getElementById('btnConfirmPledge');
  if (confirmBtn) {
    confirmBtn.addEventListener('click', () => handleConfirmPledge());
  }
}

function renderMilestonesAndGovernance(camp) {
  const stretchEl = document.getElementById('ksStretchList');
  const govEl = document.getElementById('ksGovernanceProofCard');
  const settleBtn = document.getElementById('btnFinalizeCampaign');
  if (!stretchEl || !govEl || !camp) return;

  const s = camp.summary;
  if (settleBtn) {
    const canSettle = s.state === CROWDFUNDING_STATE.LIVE && s.totalCommitted >= s.baseTarget;
    settleBtn.disabled = !canSettle || state.busy;
    settleBtn.textContent =
      s.state === CROWDFUNDING_STATE.SETTLED_SUCCEEDED
        ? '✓ Settled to IFRS 2300 Contract Liabilities'
        : canSettle
          ? '✓ Goal Reached — Settle Escrow to IFRS Ledger'
          : `Settle Unlocks at ${fmtUsd(s.baseTarget)} Goal`;
  }

  if (!camp.tiers.length) {
    stretchEl.innerHTML = `<div class="ks-muted-p">This campaign uses a single All-or-Nothing target (${fmtUsd(
      s.baseTarget
    )}) with no multi-tier stretch budget lines.</div>`;
  } else {
    stretchEl.innerHTML = camp.tiers
      .map((t) => {
        const meta = t.ifrsMeta || GROWTH_BUDGET_CATEGORY_META[1];
        return `
          <div class="ks-stretch-item ${t.unlocked ? 'unlocked' : ''}">
            <div>
              <div style="font-weight:700;font-size:15px;">
                Milestone ${t.tierIndex + 1}: ${fmtUsd(t.threshold)} — ${escHtml(t.title)}
              </div>
              <div style="font-size:12.5px;color:var(--ks-ink-muted);margin-top:2px;">
                IFRS Account: <code>${escHtml(meta.ifrsAccount)}</code> · Ring-Fenced Budget Cap:
                <strong>${fmtUsd(t.budgetAllocation)}</strong>
              </div>
            </div>
            <span class="ks-stretch-badge ${t.unlocked ? 'unlocked' : 'locked'}">
              ${t.unlocked ? `✓ UNLOCKED (Block #${fmtInt(t.unlockedAtBlock)})` : 'LOCKED'}
            </span>
          </div>
        `;
      })
      .join('');
  }

  govEl.innerHTML = `
    <span class="ks-eyebrow">ON-CHAIN CONSTITUTIONAL GRAPH</span>
    <h3 style="margin:0 0 12px;font-size:19px;">CorporateCharter &amp; IFRS Audit Trail</h3>
    <div class="ks-spec-grid">
      <div class="ks-spec-box">
        <span>CorporateCharter HFS</span>
        <strong><code>${escHtml(s.corporateCharter)}</code></strong>
      </div>
      <div class="ks-spec-box">
        <span>IFRS AccountingLedger HFS</span>
        <strong><code>${escHtml(s.accountingLedger)}</code></strong>
      </div>
      <div class="ks-spec-box">
        <span>Board Resolution Authorization</span>
        <strong><code>${escHtml(s.boardResolutionAuth)}</code></strong>
      </div>
      <div class="ks-spec-box">
        <span>Segregated Escrow Identity</span>
        <strong><code>${escHtml(s.escrowIdentity)}</code></strong>
      </div>
    </div>
    <div style="font-size:12px;color:var(--ks-ink-muted);font-family:var(--ks-font-mono);word-break:break-all;">
      SpecHash: ${escHtml(s.specHash)}
    </div>
  `;
}

function renderBackersTab(camp) {
  const listEl = document.getElementById('ksBackersList');
  if (!listEl || !camp) return;

  const myId = (wallet.getIdentityRecord()?.identityAddr || '').toLowerCase();
  if (!camp.recentPledges.length) {
    listEl.innerHTML = `<div class="ks-muted-p">No pledges recorded yet — be the first backer of <strong>${escHtml(
      camp.summary.title
    )}</strong>!</div>`;
    return;
  }

  listEl.innerHTML = camp.recentPledges
    .map((p) => {
      const sku = camp.skus[p.skuIndex];
      const skuName = sku ? sku.name : `Reward Tier #${p.skuIndex + 1}`;
      const isMine = myId && p.backer === myId;
      const whoLabel =
        p.backer && p.backer !== ZERO_ADDR
          ? idDirectory.labelFor(p.backer)
          : 'Card Pre-Auth Backer';
      const railLabel =
        p.rail === 2 ? '💳 $0-Upfront Pre-Auth Hold' : `💎 ${camp.bankMeta.symbol} Escrow`;
      const statusText =
        p.status === PLEDGE_STATUS.REFUNDED_OR_VOIDED
          ? 'Voided / Refunded'
          : p.status === PLEDGE_STATUS.FINALIZED_CAPTURED
            ? 'Captured'
            : p.status === PLEDGE_STATUS.PREAUTH_HOLD_ORACLE
              ? 'Authorized ($0 Charged)'
              : 'Escrowed On-Chain';

      const canCancelHold =
        isMine && p.status === PLEDGE_STATUS.PREAUTH_HOLD_ORACLE;

      return `
        <div class="ks-backer-row">
          <div>
            <div class="ks-backer-who">
              Pledge #${p.pledgeId} · ${escHtml(whoLabel)}
              ${isMine ? '<span class="ks-verified-tag">You</span>' : ''}
            </div>
            <div class="ks-backer-sub">
              ${p.quantity}× ${escHtml(skuName)} · ${escHtml(railLabel)} · <strong>${escHtml(
                statusText
              )}</strong>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:10px;">
            <span class="ks-backer-amt">${fmtUsd(p.amount)}</span>
            ${
              canCancelHold
                ? `<button type="button" class="ks-ghost-btn" data-cancel-hold="${p.pledgeId}">Cancel Hold</button>`
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-cancel-hold]').forEach((btn) => {
    btn.addEventListener('click', () =>
      handleCancelPreauthHold(Number(btn.getAttribute('data-cancel-hold')))
    );
  });
}

function renderTabs() {
  document.querySelectorAll('.ks-tab[data-tab]').forEach((btn) => {
    const t = btn.getAttribute('data-tab');
    btn.classList.toggle('active', t === state.activeTab);
  });
  ['campaign', 'milestones', 'backers', 'faq'].forEach((t) => {
    const panel = document.getElementById(`panel-${t}`);
    if (panel) panel.hidden = t !== state.activeTab;
  });
}

function renderAll() {
  renderTopSelector();
  renderDiscoverGrid();
  renderTabs();
  const camp = state.activeCampaign;
  if (!camp) return;
  renderActiveHero(camp);
  document.getElementById('projStoryContainer').innerHTML = buildEditorialStoryHtml(camp);
  renderRewardsSidebar(camp);
  renderMilestonesAndGovernance(camp);
  renderBackersTab(camp);
}

// ---------------------------------------------------------------------------
// Live Actions: Pledge, Cancel Pre-Auth Hold, Board Sign/Enact & Finalize
// ---------------------------------------------------------------------------
async function handleConfirmPledge() {
  const camp = state.activeCampaign;
  if (!camp || state.busy) return;
  state.busy = true;
  renderRewardsSidebar(camp);

  try {
    const commitment = keccak256Hex(
      utf8ToBytes(`SLX_VOUCHER:${camp.crowdfundingAddr}:${Date.now()}:${Math.random()}`)
    );
    const res = await pledgeToCrowdfundingCampaign({
      wallet,
      rpcUrl,
      manifest: state.manifest,
      crowdfundingAddr: camp.crowdfundingAddr,
      skuIndex: state.selectedSkuIdx,
      quantity: state.pledgeQty,
      rail: state.pledgeRail,
      voucherCommitment: commitment,
      onStatus: (m) => showToast(m, 'ok'),
    });

    await reloadSingleCampaign(camp.crowdfundingAddr);
    await refreshWalletPusdBalance();
    showToast(
      res.rail === 'preauth'
        ? `✓ Authorized ${fmtUsd(res.totalUsd)} Pre-Auth Hold ($0 charged upfront) for ${camp.companyName}!`
        : `🎉 Pledged ${fmtUsd(res.totalUsd)} ${camp.bankMeta.symbol} to ${camp.companyName} — ${camp.summary.title}!`,
      'ok'
    );
  } catch (err) {
    showToast(`${err.message || err}`, 'err');
  } finally {
    state.busy = false;
    if (state.activeCampaign) renderRewardsSidebar(state.activeCampaign);
  }
}

async function handleCancelPreauthHold(pledgeId) {
  const camp = state.activeCampaign;
  if (!camp || state.busy) return;
  state.busy = true;
  try {
    const idRec = await wallet.ensureIdentityWithPrompt({ rpcUrl, appName: 'Pre-Order Launchpad' });
    const myId = idRec.identityAddr.toLowerCase();
    const myEoa = wallet.keypair.address.toLowerCase();
    const n0 = BigInt(await slxNodeRpc(rpcUrl, 'eth_getTransactionCount', [myEoa, 'latest']));
    const inner = CrowdfundingAbi.cancelPreorderAuthorization(pledgeId);
    const signed = signOrderedLexiconTx({
      privateKey: wallet.keypair.privateKey,
      nonce: n0,
      to: myId,
      data: encodeAbi('execute(address,bytes)', [
        ['address', camp.crowdfundingAddr],
        ['bytes', hexToBytes(inner)],
      ]),
      gasLimit: 5_500_000n,
      extraTargets: [myId, camp.crowdfundingAddr],
    });
    const txHash = await slxNodeRpc(rpcUrl, 'eth_sendRawTransaction', [signed.raw]);
    await slxWaitForReceipt((m, p) => slxNodeRpc(rpcUrl, m, p), txHash, { timeoutMs: 35_000 });
    await reloadSingleCampaign(camp.crowdfundingAddr);
    showToast(`✓ Voided Pre-Auth Hold #${pledgeId} ($0 charged)!`, 'ok');
  } catch (err) {
    showToast(`Cancel hold failed: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
  }
}

async function handleSignBoardResolution() {
  const camp = state.activeCampaign;
  if (!camp || state.busy) return;
  state.busy = true;
  try {
    const idRec = await wallet.ensureIdentityWithPrompt({ rpcUrl, appName: 'Charter Board Vote' });
    const myId = idRec.identityAddr.toLowerCase();
    const myEoa = wallet.keypair.address.toLowerCase();
    const n0 = BigInt(await slxNodeRpc(rpcUrl, 'eth_getTransactionCount', [myEoa, 'latest']));
    const signed = signOrderedLexiconTx({
      privateKey: wallet.keypair.privateKey,
      nonce: n0,
      to: myId,
      data: encodeAbi('approveAndFinalizeAuth(address)', [
        ['address', camp.summary.boardResolutionAuth],
      ]),
      gasLimit: 5_500_000n,
      extraTargets: [myId, camp.summary.boardResolutionAuth, camp.summary.corporateCharter],
    });
    const txHash = await slxNodeRpc(rpcUrl, 'eth_sendRawTransaction', [signed.raw]);
    await slxWaitForReceipt((m, p) => slxNodeRpc(rpcUrl, m, p), txHash, { timeoutMs: 35_000 });
    await reloadSingleCampaign(camp.crowdfundingAddr);
    showToast('✓ Director signature recorded on Board Resolution!', 'ok');
  } catch (err) {
    showToast(`Director sign error: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
  }
}

async function handleEnactBoardResolution() {
  const camp = state.activeCampaign;
  if (!camp || state.busy) return;
  state.busy = true;
  try {
    const idRec = await wallet.ensureIdentityWithPrompt({ rpcUrl, appName: 'Charter Enactment' });
    const myId = idRec.identityAddr.toLowerCase();
    const myEoa = wallet.keypair.address.toLowerCase();
    const n0 = BigInt(await slxNodeRpc(rpcUrl, 'eth_getTransactionCount', [myEoa, 'latest']));
    const inner = camp.viaAccountingActivate
      ? AccountingCrowdfundingAbi.activateCrowdfundingCampaign(
          camp.crowdfundingAddr,
          camp.summary.boardResolutionAuth
        )
      : CrowdfundingAbi.activateCampaign(camp.summary.boardResolutionAuth);
    const target = camp.viaAccountingActivate
      ? camp.summary.accountingLedger
      : camp.crowdfundingAddr;

    const signed = signOrderedLexiconTx({
      privateKey: wallet.keypair.privateKey,
      nonce: n0,
      to: myId,
      data: encodeAbi('execute(address,bytes)', [
        ['address', target],
        ['bytes', hexToBytes(inner)],
      ]),
      gasLimit: 6_800_000n,
      extraTargets: [
        myId,
        target,
        camp.crowdfundingAddr,
        camp.summary.boardResolutionAuth,
        camp.summary.corporateCharter,
      ],
    });
    const txHash = await slxNodeRpc(rpcUrl, 'eth_sendRawTransaction', [signed.raw]);
    await slxWaitForReceipt((m, p) => slxNodeRpc(rpcUrl, m, p), txHash, { timeoutMs: 35_000 });
    await reloadSingleCampaign(camp.crowdfundingAddr);
    showToast('🟢 Board Resolution enacted! Campaign is now LIVE for pre-orders.', 'ok');
  } catch (err) {
    showToast(`Enactment error: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
  }
}

async function handleFinalizeCampaign() {
  const camp = state.activeCampaign;
  if (!camp || state.busy) return;
  state.busy = true;
  try {
    const idRec = await wallet.ensureIdentityWithPrompt({ rpcUrl, appName: 'IFRS Settlement' });
    const myId = idRec.identityAddr.toLowerCase();
    const myEoa = wallet.keypair.address.toLowerCase();
    const n0 = BigInt(await slxNodeRpc(rpcUrl, 'eth_getTransactionCount', [myEoa, 'latest']));
    const inner = CrowdfundingAbi.finalizeCampaign();
    const signed = signOrderedLexiconTx({
      privateKey: wallet.keypair.privateKey,
      nonce: n0,
      to: myId,
      data: encodeAbi('execute(address,bytes)', [
        ['address', camp.crowdfundingAddr],
        ['bytes', hexToBytes(inner)],
      ]),
      gasLimit: 7_500_000n,
      extraTargets: [
        myId,
        camp.crowdfundingAddr,
        camp.summary.escrowIdentity,
        camp.summary.accountingLedger,
        camp.bankMeta.bankLedger,
      ],
    });
    const txHash = await slxNodeRpc(rpcUrl, 'eth_sendRawTransaction', [signed.raw]);
    await slxWaitForReceipt((m, p) => slxNodeRpc(rpcUrl, m, p), txHash, { timeoutMs: 35_000 });
    await reloadSingleCampaign(camp.crowdfundingAddr);
    showToast(
      `✓ Campaign finalized! Escrowed PUSD swept into ${camp.companyName}'s IFRS AccountingLedger (Account 2300).`,
      'ok'
    );
  } catch (err) {
    showToast(`Settlement error: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
  }
}

// ---------------------------------------------------------------------------
// "Start a Project" Multi-Company Creator Modal
// ---------------------------------------------------------------------------
async function openLaunchModal() {
  const modal = document.getElementById('ksLaunchModal');
  if (!modal) return;
  modal.hidden = false;

  const sel = document.getElementById('selExistingCharter');
  if (sel) {
    sel.innerHTML = `<option value="">Scanning CorporateCharters on Subnet 1…</option>`;
    const myId = wallet.getIdentityRecord()?.identityAddr || '';
    const companies = await discoverLaunchableCompanies({ rpcUrl, myIdentityAddr: myId }).catch(
      () => []
    );
    state.launchableCompanies = companies;
    if (!companies.length) {
      sel.innerHTML = `<option value="">No existing Charters found — use Incorporate New Company</option>`;
    } else {
      sel.innerHTML = companies
        .map((c, idx) => {
          const badge = c.isMyDirector ? '✓ You are Director' : 'Board Director Required';
          return `<option value="${idx}">${escHtml(c.companyName)} (${shortAddr(
            c.corporateCharter
          )} · ${badge})</option>`;
        })
        .join('');
    }
  }
}

function closeLaunchModal() {
  const modal = document.getElementById('ksLaunchModal');
  if (modal) modal.hidden = true;
}

async function handleLaunchSubmit(ev) {
  ev.preventDefault();
  if (state.busy) return;
  state.busy = true;

  const statusBox = document.getElementById('ksModalStatus');
  const submitBtn = document.getElementById('btnSubmitLaunch');
  if (submitBtn) submitBtn.disabled = true;
  const setModalStatus = (msg) => {
    if (statusBox) {
      statusBox.hidden = false;
      statusBox.textContent = msg;
    }
  };

  try {
    const entitySource =
      document.querySelector('input[name="entitySource"]:checked')?.value || 'new';
    const title = String(document.getElementById('inLaunchTitle')?.value || '').trim();
    const category = String(document.getElementById('selLaunchCategory')?.value || 'Design & Tech');
    const subtitle = String(document.getElementById('inLaunchSubtitle')?.value || '').trim();
    const mode = Number(document.getElementById('selLaunchMode')?.value || 3);
    const goal = Math.max(1000, Math.round(Number(document.getElementById('inLaunchGoal')?.value || 50000)));
    const heroImage = String(
      document.getElementById('selLaunchHero')?.value || '/assets/crowdfunding/solfold_solar.jpg'
    );

    const skuRows = Array.from(document.querySelectorAll('.ks-sku-row'));
    const rewardSkus = skuRows
      .map((row, idx) => ({
        skuCode: 501 + idx,
        name: String(row.querySelector('.sku-name')?.value || `Reward Tier ${idx + 1}`).trim(),
        unitPrice: Math.max(1, Math.round(Number(row.querySelector('.sku-price')?.value || 199))),
        maxUnits: Math.max(1, Math.round(Number(row.querySelector('.sku-cap')?.value || 100))),
        voucherTierBps: 1500,
      }))
      .filter((s) => s.name);

    const budgetTiers =
      mode === CROWDFUNDING_MODE.MULTI_TIER_GROWTH_BUDGET
        ? [
            {
              threshold: goal,
              budgetAllocation: Math.round(goal * 0.75),
              ifrsCategory: 1,
              title: 'Base Tooling & First Batch MOQ',
            },
            {
              threshold: Math.round(goal * 1.5),
              budgetAllocation: Math.round(goal * 0.35),
              ifrsCategory: 4,
              title: 'Global Safety & EMC Certifications',
            },
          ]
        : [
            {
              threshold: goal,
              budgetAllocation: Math.round(goal * 0.8),
              ifrsCategory: 1,
              title: 'Base Manufacturing & Fulfillment MOQ',
            },
          ];

    let accountingLedger = '';
    let corporateCharter = '';
    let companyName = '';
    let location = 'Singapore';

    if (entitySource === 'new') {
      companyName = String(document.getElementById('inNewCompanyName')?.value || '').trim();
      location = String(document.getElementById('inNewCompanyLoc')?.value || 'Singapore').trim();
      const inc = await incorporateCanonicalPusdCompany({
        wallet,
        companyName,
        jurisdiction: location,
        rpcUrl,
        manifest: state.manifest,
        onStatus: setModalStatus,
      });
      accountingLedger = inc.accountingLedger;
      corporateCharter = inc.corporateCharter;
      companyName = inc.companyName;
    } else {
      const idx = Number(document.getElementById('selExistingCharter')?.value || 0);
      const chosen = state.launchableCompanies[idx];
      if (!chosen) throw new Error('Please select a CorporateCharter or incorporate a new company.');
      accountingLedger = chosen.accountingLedger;
      corporateCharter = chosen.corporateCharter;
      companyName = chosen.companyName;
    }

    const deployed = await deployAndLaunchCrowdfundingCampaign({
      wallet,
      rpcUrl,
      manifest: state.manifest,
      accountingLedger,
      corporateCharter,
      companyName,
      category,
      location,
      heroImage,
      subtitle,
      title,
      campaignMode: mode,
      baseTarget: goal,
      durationBlocks: 48_000,
      rewardSkus,
      budgetTiers,
      onStatus: setModalStatus,
    });

    await refreshAllCampaigns(deployed.crowdfundingAddr);
    closeLaunchModal();
    showToast(
      deployed.enactedLive
        ? `🚀 Launched "${title}" by ${companyName} LIVE on Subnet 1!`
        : `📜 Proposed "${title}" for ${companyName} — awaiting co-director Board signature.`,
      'ok'
    );
  } catch (err) {
    setModalStatus(`⚠ ${err.message || err}`);
    showToast(`${err.message || err}`, 'err');
  } finally {
    state.busy = false;
    if (submitBtn) submitBtn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Data Loading & Live Block Subscription
// ---------------------------------------------------------------------------
async function reloadSingleCampaign(addr) {
  const idx = state.campaigns.findIndex((c) => c.crowdfundingAddr === addr.toLowerCase());
  const prevEntry = idx >= 0 ? state.campaigns[idx] : null;
  const fresh = await hydrateCrowdfundingCampaign(rpcUrl, addr, {
    regEntry: prevEntry
      ? {
          label: prevEntry.label,
          createdBlock: prevEntry.createdBlock,
          meta: {
            co: prevEntry.companyName,
            cat: prevEntry.category,
            loc: prevEntry.location,
            img: prevEntry.heroImage,
            sub: prevEntry.subtitle,
            viaAcc: prevEntry.viaAccountingActivate ? 1 : 0,
          },
        }
      : null,
  });
  if (fresh) {
    if (idx >= 0) state.campaigns[idx] = fresh;
    else state.campaigns.unshift(fresh);
    if (state.activeAddr === fresh.crowdfundingAddr) {
      state.activeCampaign = fresh;
    }
    renderAll();
  }
}

async function refreshAllCampaigns(preferAddr = '') {
  const list = await discoverCrowdfundingCampaigns({
    rpcUrl,
    registryAddr: state.manifest?.hfsRegistry || null,
  });
  // Show newest / featured corporate campaigns cleanly
  state.campaigns = list;
  const urlAddr = preferAddr || getUrlHfsParam() || state.activeAddr;
  const target =
    list.find((c) => c.crowdfundingAddr === String(urlAddr).toLowerCase()) || list[0] || null;
  if (target) {
    state.activeAddr = target.crowdfundingAddr;
    state.activeCampaign = target;
  }
  renderAll();
  await refreshWalletPusdBalance();
}

function bindDomEvents() {
  document.getElementById('selActiveCampaign')?.addEventListener('change', (e) => {
    if (e.target.value) selectCampaign(e.target.value, { scrollHero: false });
  });

  document.querySelectorAll('#ksCategoryNav .ks-cat-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document
        .querySelectorAll('#ksCategoryNav .ks-cat-btn')
        .forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.categoryFilter = btn.getAttribute('data-cat') || 'ALL';
      state.discoverOpen = true;
      renderDiscoverGrid();
      const filtered = getFilteredCampaigns();
      if (filtered.length && !filtered.some((c) => c.crowdfundingAddr === state.activeAddr)) {
        selectCampaign(filtered[0].crowdfundingAddr);
      }
    });
  });

  document.getElementById('inSearchCampaigns')?.addEventListener('input', (e) => {
    state.searchQuery = e.target.value || '';
    state.discoverOpen = true;
    renderDiscoverGrid();
  });

  document.getElementById('btnToggleDiscover')?.addEventListener('click', () => {
    state.discoverOpen = true;
    renderDiscoverGrid();
    document.getElementById('secDiscover')?.scrollIntoView({ behavior: 'smooth' });
  });

  document.getElementById('btnCollapseDiscover')?.addEventListener('click', () => {
    state.discoverOpen = !state.discoverOpen;
    renderDiscoverGrid();
  });

  document.getElementById('btnRefreshCampaigns')?.addEventListener('click', async () => {
    await refreshAllCampaigns(state.activeAddr);
    showToast(`Refreshed ${state.campaigns.length} corporate campaigns from Subnet 1.`, 'ok');
  });

  document.getElementById('btnTopUpPusd')?.addEventListener('click', () => handleTopUpDemoPusd());

  document.getElementById('btnHeroBackProject')?.addEventListener('click', () => {
    document.getElementById('ksRewardsSidebar')?.scrollIntoView({ behavior: 'smooth' });
  });

  document.getElementById('btnSwitchNextCompany')?.addEventListener('click', () => {
    if (state.campaigns.length < 2) return;
    const idx = state.campaigns.findIndex((c) => c.crowdfundingAddr === state.activeAddr);
    const next = state.campaigns[(idx + 1) % state.campaigns.length];
    if (next) selectCampaign(next.crowdfundingAddr);
  });

  document.querySelectorAll('.ks-tab[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.getAttribute('data-tab') || 'campaign';
      renderTabs();
    });
  });

  document.getElementById('btnSignBoardRes')?.addEventListener('click', () =>
    handleSignBoardResolution()
  );
  document.getElementById('btnEnactBoardRes')?.addEventListener('click', () =>
    handleEnactBoardResolution()
  );
  document.getElementById('btnFinalizeCampaign')?.addEventListener('click', () =>
    handleFinalizeCampaign()
  );

  // Start a Project Modal
  document.getElementById('btnOpenLaunchModal')?.addEventListener('click', () => openLaunchModal());
  document.getElementById('btnCloseLaunchModal')?.addEventListener('click', () =>
    closeLaunchModal()
  );
  document.getElementById('btnCancelLaunchModal')?.addEventListener('click', () =>
    closeLaunchModal()
  );

  document.querySelectorAll('input[name="entitySource"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      const val = document.querySelector('input[name="entitySource"]:checked')?.value;
      document.getElementById('boxNewCompanyFields').hidden = val !== 'new';
      document.getElementById('boxExistingCompanyFields').hidden = val !== 'existing';
      document.getElementById('tabEntityNew')?.classList.toggle('active', val === 'new');
      document.getElementById('tabEntityExisting')?.classList.toggle('active', val === 'existing');
    });
  });

  document
    .getElementById('formLaunchCampaign')
    ?.addEventListener('submit', (ev) => handleLaunchSubmit(ev));
}

async function boot() {
  mountSlxUnifiedHeader({
    mountEl: document.getElementById('slxUnifiedHeaderMount'),
    wallet,
    activePage: 'crowdfunding',
    title: 'Pre-Order Launchpad',
    subtitle: 'Multi-Company Charter Crowdfunding',
    onWalletChanged: () => {
      refreshWalletPusdBalance();
      if (state.activeCampaign) renderBackersTab(state.activeCampaign);
    },
    onSubnetChanged: async (nextProfile) => {
      if (nextProfile?.rpcUrl) rpcUrl = nextProfile.rpcUrl;
      await refreshAllCampaigns();
    },
  });

  bindDomEvents();

  const { manifest } = await SlxHfsCache.hydrateWithManifest();
  state.manifest = manifest;

  await refreshAllCampaigns();

  slxWatchChainApp({
    rpcUrl: () => rpcUrl,
    onHead: ({ blockNumberNum }) => {
      if (blockNumberNum && state.activeCampaign) {
        state.activeCampaign.headBlock = blockNumberNum;
        if (state.activeCampaign.summary.deadlineBlock > blockNumberNum) {
          state.activeCampaign.blocksLeft =
            state.activeCampaign.summary.deadlineBlock - blockNumberNum;
        }
        const hb = document.getElementById('lblHeadBlock');
        if (hb) hb.textContent = `Subnet 1 Block #${fmtInt(blockNumberNum)}`;
      }
    },
    onRefresh: () => refreshAllCampaigns(),
    offlineFallbackMs: 8000,
  });
}

boot().catch((err) => {
  console.error('[Crowdfunding Launchpad] boot error:', err);
  showToast(`Boot warning: ${err.message || err}`, 'err');
});
