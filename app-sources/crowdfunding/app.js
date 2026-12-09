/**
 * Pre-Order Launchpad — Dark-Theme Multi-Company Kickstarter & BYOR Subnets UI
 * (`app-sources/crowdfunding/app.js`, SuperLexicon HFS)
 */

import {
  ZERO_ADDR,
  hexToBytes,
  utf8ToBytes,
  keccak256Hex,
  computeAddress,
  signOrderedLexiconTx,
  encodeAbi,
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
  createCrowdfundingDraft,
  saveCrowdfundingStudioDraft,
  lockAndSubmitCrowdfundingDraft,
  signAndEnactPendingCrowdfundingBoard,
  uploadCampaignMediaBlob,
  fetchCampaignMediaUrl,
  checkCharterEditStanding,
  pledgeToCrowdfundingCampaign,
  claimCrowdfundingDemoPusd,
} = cfSdk;

if (typeof document !== 'undefined' && document.body) {
  document.body.classList.add('ks-body');
  document.body.style.background = '#050a14';
  document.body.style.color = '#f8fafc';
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
  'Radio & Mesh': '/assets/crowdfunding/slx_dongle.jpg',
  'Design & Tech': '/assets/crowdfunding/dgx_spark.jpg',
  Robotics: '/assets/crowdfunding/rover_mini.jpg',
  'Clean Energy': '/assets/crowdfunding/solfold_solar.jpg',
  'Audio & Craft': '/assets/crowdfunding/klang_planar.jpg',
};

const SHIPPING_DESTS = [
  { code: 'SG', label: 'Singapore FTZ (Tracked)', addUsd: 0 },
  { code: 'US', label: 'United States (Air Express)', addUsd: 0 },
  { code: 'EU', label: 'European Union & UK', addUsd: 0 },
  { code: 'APAC', label: 'Japan / Korea / Australia', addUsd: 0 },
  { code: 'ROW', label: 'Worldwide Tracked Courier', addUsd: 0 },
];

// ---------------------------------------------------------------------------
// Flagship SuperLexicon BYOR Hardware & Turnkey Subnets Campaign Catalog
// ---------------------------------------------------------------------------
const FLAGSHIP_ADDR = 'flagship:superlexicon-byor';
const BYOR_LAUNCH_AT_ISO = '2027-01-15T00:00:00Z';
const BYOR_LAUNCH_AT_MS = Date.parse(BYOR_LAUNCH_AT_ISO);

const BYOR_DEVICES = [
  {
    key: 'dongle',
    skuCode: 1,
    name: 'Dual-RF USB Dongle',
    unitPrice: 198,
    maxUnits: 2000,
    soldUnits: 0,
    voucherTierBps: 2000,
    wave: 'Wave 1 · T+6m',
    roleTag: 'USB-C Validator',
    img: '/assets/crowdfunding/slx_dongle.jpg',
    shortDesc: 'Buttonless USB-C Dual Wio-LR2021 transceiver turning any laptop, phone, or Pi into a Sub-GHz validator.',
    specs: [
      '2× Seeed Wio-LR2021 (Semtech LR2021, 2.6 Mbps FLRC) on isolated 16 MHz SPI2 & SPI3 buses.',
      'ESP32-S3-WROOM-1U-N16R8 (240 MHz Dual-Core LX7, 8 MB PSRAM, 16 MB Flash) + USB-C Option-C burst.',
      'High-isolation 915 MHz & +33 dBm (2W) 868 MHz SAW bandpass filters (~45 dB cross-band rejection).',
      '68 × 30 × 1.6 mm 4-Layer ENIG FR-4 PCBA with CNC-milled RF isolation slot & zero lithium battery.',
      'Kickstarter 20% SLXR Entitlement: 39,600,000 SLXR (vs. 9,900,000 SLXR regular 5% retail).',
    ],
  },
  {
    key: 'watch',
    skuCode: 2,
    name: 'Lexicon Watch Ultra',
    unitPrice: 888,
    maxUnits: 800,
    soldUnits: 0,
    voucherTierBps: 2000,
    wave: 'Wave 3 · T+12m',
    roleTag: 'Wearable Roamer',
    img: '/assets/crowdfunding/slx_watch_ultra.jpg',
    shortDesc: 'Grade-5 titanium & sapphire wearable hardware wallet, off-grid messenger, and GPS cross-subnet roamer.',
    specs: [
      'Next-gen simultaneous dual-band Semtech LR2021 (Sub-GHz + 2.4 GHz) in a wrist-scale thermal envelope.',
      '2.06″ Sapphire AMOLED (410×502) touchscreen with optical rotary crown & LRA haptics.',
      'u-blox MIA-M10Q 4-constellation GNSS (≥100m Haversine roaming handoff) + ATECC608B hardware key vault.',
      '38 × 36 × 1.2 mm 8-layer any-layer HDI mainboard with LDS ceramic bezel antennas & 580 mAh Li-Po.',
      'Kickstarter 20% SLXR Entitlement: 177,600,000 SLXR (vs. 44,400,000 SLXR regular 5% retail).',
    ],
  },
  {
    key: 'slate',
    skuCode: 3,
    name: 'Multi-Radio Slate Pro',
    unitPrice: 1288,
    maxUnits: 1000,
    soldUnits: 0,
    voucherTierBps: 2000,
    wave: 'Wave 2 · T+9m',
    roleTag: 'Validator + Mobile Repeater',
    img: '/assets/crowdfunding/slx_slate_pro.jpg',
    shortDesc: 'Standalone 5-radio CNC-aluminum validator terminal and autonomous Mobile Cross-Subnet Roamer.',
    specs: [
      '2× Semtech LR2021 parallel mesh transceivers + 4G LTE Cat-4, 3GPP Rel-17 Satellite NTN & Wi-Fi 6 / BLE 5.3.',
      'Operates as stationary subnet validator OR in-motion pocket/vehicle Mobile Repeater (--roaming ferry).',
      'Dual-Core 64-bit RISC-V SoC (1.6 GHz), 1 GB LPDDR4, 32 GB eMMC, Micro-SDXC (up to 2 TB) & 4.1″ AMOLED.',
      '112 × 62 mm 10-layer HDI mainboard, Dual Knowles MEMS mics, PTT audio & 10,000 mAh (37 Wh) battery.',
      'Kickstarter 20% SLXR Entitlement: 257,600,000 SLXR (vs. 64,400,000 SLXR regular 5% retail).',
    ],
  },
  {
    key: 'station',
    skuCode: 4,
    name: 'Quad-RF Solar Station Pro',
    unitPrice: 1688,
    maxUnits: 500,
    soldUnits: 0,
    voucherTierBps: 2000,
    wave: 'Wave 2 · T+9m',
    roleTag: 'Solar Stationary Repeater',
    img: '/assets/crowdfunding/slx_station_pro.jpg',
    shortDesc: 'IP67 mast-top 4× LR2021 stationary validator & repeater with 60W solar + 320 Wh LiFePO4 & 4× 8 dBi antennas.',
    specs: [
      '4× parallel SPI-isolated Semtech LR2021 chains (+30 dBm 1W PA / <1.1 dB LNA) bridging 2+ subnets simultaneously.',
      '4× 8.0 dBi UV-stabilized fiberglass collinear mast radomes (15–40+ km LOS) with 90V lightning surge arrestors.',
      'Lower-mast 60W monocrystalline solar (54×60 cm) + 320 Wh industrial LiFePO4 (~4 days zero-sun reserve @ 3.5W).',
      'Die-cast & CNC IP67 heatsink enclosure, Quad-Core 64-bit Linux SBC (4 GB RAM, 64 GB eMMC) & u-blox M10 GNSS.',
      'Kickstarter 20% SLXR Entitlement: 337,600,000 SLXR (vs. 84,400,000 SLXR regular 5% retail).',
    ],
  },
];

const SUBNET_PRESETS = [
  {
    id: '1sub',
    label: '1 Subnet Starter (10% Off)',
    subnets: 1,
    dongle: 3,
    watch: 0,
    slate: 0,
    repType: 'station',
    repQty: 0,
  },
  {
    id: '2sub-solar',
    label: '2 Subnets + Solar Repeater (15% Off)',
    subnets: 2,
    dongle: 6,
    watch: 0,
    slate: 0,
    repType: 'station',
    repQty: 1,
  },
  {
    id: '2sub-mobile',
    label: '2 Subnets + Mobile Roamer (15% Off)',
    subnets: 2,
    dongle: 4,
    watch: 2,
    slate: 0,
    repType: 'mobile',
    repQty: 1,
  },
  {
    id: '3sub-campus',
    label: '3+ Subnets Campus Fleet (20% Off)',
    subnets: 3,
    dongle: 6,
    watch: 2,
    slate: 1,
    repType: 'station',
    repQty: 1,
  },
];

function createFlagshipShowcaseCampaign(manifest) {
  const charterAddr =
    manifest?.sovereignSuperlexicon?.corporateCharter ||
    '0xff202873864364a104a14e5d2a93a625c2c2ffae';
  const corpId =
    manifest?.sovereignSuperlexicon?.corporateIdentity ||
    '0xf07dc44a69d60c3f055e6f484421793158a5b8f9';
  const pusdAddr =
    manifest?.canonicalPusdLedger || '0x3ce9bda3ca620e7c580301ff87197425d4624b7c';

  const skus = BYOR_DEVICES.map((d, idx) => ({
    skuIndex: idx,
    skuCode: d.skuCode,
    name: d.name,
    unitPrice: d.unitPrice,
    maxUnits: d.maxUnits,
    soldUnits: d.soldUnits,
    voucherTierBps: d.voucherTierBps,
    wave: d.wave,
    roleTag: d.roleTag,
    img: d.img,
    shortDesc: d.shortDesc,
    specs: d.specs,
  }));

  const baseCommitted = 0;
  const baseGoal = 250_000;

  return {
    crowdfundingAddr: FLAGSHIP_ADDR,
    isFlagshipShowcase: true,
    scheduledLaunchAtIso: BYOR_LAUNCH_AT_ISO,
    scheduledLaunchAtMs: BYOR_LAUNCH_AT_MS,
    label: 'Superlexicon Pte. Ltd. — BYOR Radio Hardware & Subnets',
    companyName: 'Superlexicon Pte. Ltd.',
    category: 'Radio & Mesh',
    location: 'Singapore',
    heroImage: BYOR_DEVICES[0].img,
    devices: BYOR_DEVICES,
    subtitle:
      'Four single-SKU Semtech LR2021 radio form factors — order individual units or save 10%–20% with a custom multi-device Subnets & Repeater package.',
    headBlock: 36_050,
    blocksLeft: 65_950,
    bankMeta: { bankLedger: pusdAddr, scale: 10_000, symbol: 'PUSD' },
    summary: {
      state: 2, // LIVE (gated by scheduledLaunchAtMs pre-launch countdown until Jan 15, 2027)
      mode: 3, // MULTI_TIER_GROWTH_BUDGET
      title: 'BYOR — Sovereign Radio Hardware & Turnkey Subnets',
      baseTarget: baseGoal,
      totalCommitted: baseCommitted,
      totalEscrowedOnChain: 0,
      totalPreauthOracle: 0,
      totalCapturedOracle: 0,
      pledgeCount: 0,
      activatedAtBlock: 0,
      deadlineBlock: 102_000,
      durationBlocks: 65_950,
      progressPct: 0,
      corporateCharter: charterAddr,
      accountingLedger: corpId,
      escrowIdentity: corpId,
      boardResolutionAuth: charterAddr,
      specHash: '0x94b7c8d3997216408d1cb626a93100e04f4419194513d9b822c9352b6941f02d',
    },
    skus,
    tiers: [
      {
        tierIndex: 0,
        threshold: 250_000,
        budgetAllocation: 195_000,
        unlocked: false,
        unlockedAtBlock: 0,
        title: 'Wave 1 Dual-RF USB Dongle Mass Tooling & Wio-LR2021 Reels',
        ifrsMeta: { code: '1200-MOQ', ifrsAccount: '1200 Inventory & Tooling (IAS 2)' },
      },
      {
        tierIndex: 1,
        threshold: 500_000,
        budgetAllocation: 210_000,
        unlocked: false,
        unlockedAtBlock: 0,
        title: 'Wave 2 Slate Pro & Quad-RF Solar Station Pro SMT + FCC/CE Certs',
        ifrsMeta: { code: '1500-CAPEX', ifrsAccount: '1500 Production Fixtures & Certs (IAS 16)' },
      },
      {
        tierIndex: 2,
        threshold: 850_000,
        budgetAllocation: 260_000,
        unlocked: false,
        unlockedAtBlock: 0,
        title: 'Wave 3 Grade-5 Titanium Watch Ultra Any-Layer HDI Line',
        ifrsMeta: { code: '6400-RND', ifrsAccount: '6400 Miniaturization R&D (IAS 38)' },
      },
    ],
    recentPledges: [],
    boardAuth: { addr: charterAddr, status: 2, accumulatedWeight: 1, requiredWeight: 1 },
  };
}

const state = {
  manifest: null,
  campaigns: [],
  activeAddr: '',
  activeCampaign: null,
  heroDeviceIdx: 0,
  heroGalleryIdx: -1,
  categoryFilter: 'ALL',
  searchQuery: '',
  discoverOpen: false,
  activeTab: 'campaign',
  selectedSkuIdx: 0,
  pledgeQty: 1,
  pledgeRail: 'escrow',
  pledgeShipCode: 'SG',
  walletPusdUsd: 0,
  launchableCompanies: [],
  busy: false,
  // Stage 2 Campaign Studio State
  studioOpen: false,
  studioPreviewMode: false,
  studioCampaignAddr: '',
  studioForm: null,
  // Interactive "Subnets" Bundle Builder State
  bundle: {
    presetId: '2sub-solar',
    subnets: 2,
    dongle: 6,
    watch: 0,
    slate: 0,
    repType: 'station', // 'station' ($1,688) | 'mobile' ($1,288)
    repQty: 1,
    rail: 'escrow',
  },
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

function isCountdownActive(camp, nowMs = Date.now()) {
  const ts = Number(camp?.scheduledLaunchAtMs || 0);
  return Number.isFinite(ts) && ts > nowMs;
}

function computeCountdownParts(targetMs, nowMs = Date.now()) {
  const diff = Math.max(0, Math.floor((Number(targetMs || 0) - nowMs) / 1000));
  const days = Math.floor(diff / 86400);
  const hours = Math.floor((diff % 86400) / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  const secs = diff % 60;
  const pad2 = (v) => String(v).padStart(2, '0');
  return {
    active: diff > 0,
    totalSecs: diff,
    days,
    hours,
    mins,
    secs,
    padDays: pad2(days),
    padHours: pad2(hours),
    padMins: pad2(mins),
    padSecs: pad2(secs),
    compactStr: `${days}d ${pad2(hours)}h ${pad2(mins)}m ${pad2(secs)}s`,
  };
}

function formatLaunchTargetHuman(camp) {
  const ts = Number(camp?.scheduledLaunchAtMs || 0);
  if (!ts) return '';
  if (camp?.isFlagshipShowcase && ts === BYOR_LAUNCH_AT_MS) {
    return 'January 15, 2027 · 00:00 UTC (08:00 SGT)';
  }
  const dt = new Date(ts);
  const utcStr = dt.toLocaleString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  });
  return `${utcStr} UTC`;
}

function formatLaunchShortTag(camp) {
  const ts = Number(camp?.scheduledLaunchAtMs || 0);
  if (!ts) return 'Soon';
  const dt = new Date(ts);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function toLocalDatetimeInputValue(ms) {
  const ts = Number(ms || 0);
  if (!ts || !Number.isFinite(ts)) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getEffectiveDisplayedCampaign() {
  if (state.studioOpen && state.studioForm && state.studioPreviewMode) {
    return buildPreviewCampaignFromStudioForm(state.studioForm);
  }
  return state.activeCampaign;
}

let _lastTickCountdownState = null;
function tickCountdownDom() {
  if (state.studioOpen && !state.studioPreviewMode) return;
  const camp = getEffectiveDisplayedCampaign();
  if (!camp) return;

  const inCd = isCountdownActive(camp);
  if (_lastTickCountdownState !== null && _lastTickCountdownState !== inCd) {
    _lastTickCountdownState = inCd;
    renderAll();
    return;
  }
  _lastTickCountdownState = inCd;
  if (!inCd) return;

  const cd = computeCountdownParts(camp.scheduledLaunchAtMs);
  const setTxt = (id, v) => {
    const el = document.getElementById(id);
    if (el && el.textContent !== v) el.textContent = v;
  };
  setTxt('cdDays', cd.padDays);
  setTxt('cdHours', cd.padHours);
  setTxt('cdMins', cd.padMins);
  setTxt('cdSecs', cd.padSecs);
  setTxt('railCdCompact', cd.compactStr);

  const heroBtn = document.getElementById('btnHeroBackProject');
  if (heroBtn && heroBtn.disabled) {
    heroBtn.textContent = `🔒 Pre-Orders Open in ${cd.compactStr}`;
  }
  const bundleBtn = document.getElementById('btnBackSubnetBundle');
  if (bundleBtn && bundleBtn.disabled) {
    const q = computeSubnetBundleQuote(state.bundle);
    bundleBtn.textContent = `🔒 Pre-Orders Locked (${fmtUsd(q.finalUsd)} · Opens in ${cd.compactStr})`;
  }
  const pledgeBtn = document.getElementById('btnConfirmPledge');
  if (pledgeBtn && pledgeBtn.disabled && camp.summary?.state === CROWDFUNDING_STATE.LIVE) {
    pledgeBtn.textContent = `🔒 Pre-Orders Open in ${cd.compactStr}`;
  }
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
  }, 5400);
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
  if (camp?.isFlagshipShowcase && camp.devices?.[state.heroDeviceIdx]) {
    return camp.devices[state.heroDeviceIdx].img;
  }
  if (state.heroGalleryIdx >= 0 && Array.isArray(camp?.gallery) && camp.gallery[state.heroGalleryIdx]?.url) {
    return camp.gallery[state.heroGalleryIdx].url;
  }
  if (camp?.heroImage) return camp.heroImage;
  return CATEGORY_HERO_FALLBACK[camp?.category] || '/assets/crowdfunding/dgx_spark.jpg';
}

// ---------------------------------------------------------------------------
// Subnets Bundle Pricing & Quorum Enforcement Math
// ---------------------------------------------------------------------------
function enforceSubnetBundleMinimums(b) {
  b.subnets = Math.max(1, Math.min(10, Math.round(Number(b.subnets) || 1)));
  b.dongle = Math.max(0, Math.min(60, Math.round(Number(b.dongle) || 0)));
  b.watch = Math.max(0, Math.min(40, Math.round(Number(b.watch) || 0)));
  b.slate = Math.max(0, Math.min(40, Math.round(Number(b.slate) || 0)));

  const minValidators = b.subnets * 3;
  const curValidators = b.dongle + b.watch + b.slate;
  if (curValidators < minValidators) {
    b.dongle += minValidators - curValidators;
  }

  if (b.subnets >= 2) {
    b.repQty = Math.max(1, Math.min(10, Math.round(Number(b.repQty) || 1)));
  } else {
    b.repQty = 0;
  }
  if (b.repType !== 'mobile') b.repType = 'station';
}

function computeSubnetBundleQuote(b) {
  enforceSubnetBundleMinimums(b);
  const discountPct = b.subnets >= 3 ? 20 : b.subnets === 2 ? 15 : 10;
  const repUnit = b.repType === 'mobile' ? 1288 : 1688;
  const repName =
    b.repType === 'mobile'
      ? 'Slate Pro Mobile Repeater'
      : 'Station Pro Solar Repeater';

  const validatorsCount = b.dongle + b.watch + b.slate;
  const retailUsd =
    b.dongle * 198 + b.watch * 888 + b.slate * 1288 + (b.subnets >= 2 ? b.repQty * repUnit : 0);
  const finalUsd = Math.round(retailUsd * (1 - discountPct / 100));
  const savedUsd = retailUsd - finalUsd;
  const slxrKs = finalUsd * 200_000; // 20% * finalUsd * 1,000,000 SLXR/$

  return {
    discountPct,
    validatorsCount,
    totalRadios: validatorsCount + (b.subnets >= 2 ? b.repQty : 0),
    repUnit,
    repName,
    retailUsd,
    savedUsd,
    finalUsd,
    slxrKs,
  };
}

function renderSubnetsBuilder(camp) {
  const sec = document.getElementById('ksSubnetsBundleSection');
  const mount = document.getElementById('ksSubnetsBuilderMount');
  if (!sec || !mount) return;

  if (!camp?.isFlagshipShowcase) {
    sec.hidden = true;
    return;
  }
  sec.hidden = false;

  const b = state.bundle;
  const q = computeSubnetBundleQuote(b);

  const presetsHtml = SUBNET_PRESETS.map(
    (p) =>
      `<button type="button" class="ks-preset-btn ${
        b.presetId === p.id ? 'active' : ''
      }" data-b-preset="${p.id}">${escHtml(p.label)}</button>`
  ).join('');

  const parts = [];
  if (b.dongle > 0) parts.push(`${b.dongle}× Dongle`);
  if (b.watch > 0) parts.push(`${b.watch}× Watch Ultra`);
  if (b.slate > 0) parts.push(`${b.slate}× Slate Pro`);
  if (b.subnets >= 2 && b.repQty > 0) parts.push(`${b.repQty}× ${q.repName}`);

  mount.innerHTML = `
    <div class="ks-subnets-head">
      <div>
        <span class="ks-eyebrow">★ TURNKEY MULTI-DEVICE SUBNET PACKAGES · SAVE 10% TO 20%</span>
        <h3 style="margin:0;font-size:19px;font-weight:800;">
          Deploy Your Own Sovereign Subnets (3+ Devices · Repeater Included for 2+ Subnets)
        </h3>
      </div>
      <div class="ks-preset-row">${presetsHtml}</div>
    </div>

    <div class="ks-subnets-grid">
      <div>
        <div class="ks-tier-pills">
          <button type="button" class="ks-tier-btn ${b.subnets === 1 ? 'active' : ''}" data-b-subnets="1">
            <div style="font-family:var(--ks-font-mono);font-size:11px;color:var(--ks-green-bright);font-weight:800;">10% BUNDLE OFF</div>
            <div style="font-size:14px;font-weight:800;margin-top:2px;">1 Subnet</div>
            <div style="font-size:11.5px;color:var(--ks-ink-muted);">3+ Validator Devices</div>
          </button>
          <button type="button" class="ks-tier-btn ${b.subnets === 2 ? 'active' : ''}" data-b-subnets="2">
            <div style="font-family:var(--ks-font-mono);font-size:11px;color:var(--ks-green-bright);font-weight:800;">15% BUNDLE OFF</div>
            <div style="font-size:14px;font-weight:800;margin-top:2px;">2 Subnets + Bridge</div>
            <div style="font-size:11.5px;color:var(--ks-ink-muted);">6+ Devices + 1 Repeater</div>
          </button>
          <button type="button" class="ks-tier-btn ${b.subnets >= 3 ? 'active' : ''}" data-b-subnets="3">
            <div style="font-family:var(--ks-font-mono);font-size:11px;color:var(--ks-amber);font-weight:800;">20% BUNDLE OFF</div>
            <div style="font-size:14px;font-weight:800;margin-top:2px;">${b.subnets >= 3 ? b.subnets : '3+'} Subnets Fleet</div>
            <div style="font-size:11.5px;color:var(--ks-ink-muted);">9+ Devices + Repeater(s)</div>
          </button>
        </div>

        <div class="ks-mix-grid">
          <div class="ks-mix-card">
            <div>
              <div style="font-size:13px;font-weight:800;">USB Dongle</div>
              <div style="font-family:var(--ks-font-mono);font-size:11.5px;color:var(--ks-sky);">$198 · Wave 1</div>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <span style="font-size:11px;color:var(--ks-ink-muted);">Qty</span>
              <div class="ks-stepper">
                <button type="button" class="ks-step-btn" data-b-step="dongle:-1">−</button>
                <strong style="font-family:var(--ks-font-mono);min-width:20px;text-align:center;">${b.dongle}</strong>
                <button type="button" class="ks-step-btn" data-b-step="dongle:1">+</button>
              </div>
            </div>
          </div>

          <div class="ks-mix-card">
            <div>
              <div style="font-size:13px;font-weight:800;">Watch Ultra</div>
              <div style="font-family:var(--ks-font-mono);font-size:11.5px;color:var(--ks-amber);">$888 · Wave 3</div>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <span style="font-size:11px;color:var(--ks-ink-muted);">Qty</span>
              <div class="ks-stepper">
                <button type="button" class="ks-step-btn" data-b-step="watch:-1">−</button>
                <strong style="font-family:var(--ks-font-mono);min-width:20px;text-align:center;">${b.watch}</strong>
                <button type="button" class="ks-step-btn" data-b-step="watch:1">+</button>
              </div>
            </div>
          </div>

          <div class="ks-mix-card">
            <div>
              <div style="font-size:13px;font-weight:800;">Slate Pro</div>
              <div style="font-family:var(--ks-font-mono);font-size:11.5px;color:var(--ks-green-bright);">$1,288 · Wave 2</div>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <span style="font-size:11px;color:var(--ks-ink-muted);">Qty</span>
              <div class="ks-stepper">
                <button type="button" class="ks-step-btn" data-b-step="slate:-1">−</button>
                <strong style="font-family:var(--ks-font-mono);min-width:20px;text-align:center;">${b.slate}</strong>
                <button type="button" class="ks-step-btn" data-b-step="slate:1">+</button>
              </div>
            </div>
          </div>
        </div>

        ${
          b.subnets >= 2
            ? `
            <div class="ks-repeater-box">
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
                <span style="font-family:var(--ks-font-mono);font-size:11px;font-weight:800;color:#7dd3fc;">
                  📡 CROSS-SUBNET BRIDGE REPEATER INCLUDED IN ${b.subnets}-SUBNET BUNDLE (${q.discountPct}% OFF)
                </span>
                <div style="display:flex;align-items:center;gap:8px;font-family:var(--ks-font-mono);font-size:11px;">
                  <span>Subnets:</span>
                  <div class="ks-stepper">
                    <button type="button" class="ks-step-btn" data-b-step="subnets:-1">−</button>
                    <strong style="min-width:18px;text-align:center;">${b.subnets}</strong>
                    <button type="button" class="ks-step-btn" data-b-step="subnets:1">+</button>
                  </div>
                  <span>Repeaters:</span>
                  <div class="ks-stepper">
                    <button type="button" class="ks-step-btn" data-b-step="repQty:-1">−</button>
                    <strong style="min-width:18px;text-align:center;">${b.repQty}</strong>
                    <button type="button" class="ks-step-btn" data-b-step="repQty:1">+</button>
                  </div>
                </div>
              </div>
              <div class="ks-rep-choices">
                <button type="button" class="ks-rep-opt ${b.repType === 'station' ? 'active' : ''}" data-b-rep="station">
                  <div style="font-weight:800;font-size:13px;">Stationary Solar Repeater (Station Pro)</div>
                  <div style="font-size:11.5px;color:var(--ks-ink-muted);margin-top:2px;">60W Solar + 4× 8 dBi Mast Array · 15–40+ km 24/7 Fixed Bridge ($1,688 retail)</div>
                </button>
                <button type="button" class="ks-rep-opt ${b.repType === 'mobile' ? 'active' : ''}" data-b-rep="mobile">
                  <div style="font-weight:800;font-size:13px;">Mobile Roamer Repeater (Slate Pro)</div>
                  <div style="font-size:11.5px;color:var(--ks-ink-muted);margin-top:2px;">5-Radio Handheld/Vehicle GNSS Ferry + LTE/Satellite Backhaul ($1,288 retail)</div>
                </button>
              </div>
            </div>
          `
            : `
            <div class="ks-repeater-box" style="border-style:dotted;opacity:0.9;">
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--ks-ink-body);">
                <span>✓ Minimum 3 validators enforced for 1-subnet BFT quorum. Deploying <strong>2+ Subnets</strong> unlocks <strong>15%–20% off</strong> + a <strong>Stationary Solar or Mobile Repeater</strong>.</span>
                <button type="button" class="ks-ghost-btn" data-b-subnets="2">+ Upgrade to 2 Subnets &amp; Repeater</button>
              </div>
            </div>
          `
        }
      </div>

      <div class="ks-bundle-summary">
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span style="font-family:var(--ks-font-mono);font-size:11px;font-weight:800;color:var(--ks-green-bright);">
              ${b.subnets} SUBNET${b.subnets > 1 ? 'S' : ''} · ${q.totalRadios} RADIOS
            </span>
            <span class="ks-pct-pill">SAVE ${q.discountPct}% (${fmtUsd(q.savedUsd)})</span>
          </div>

          <div style="margin-top:10px;display:flex;align-items:baseline;gap:10px;">
            <span style="font-family:var(--ks-font-mono);font-size:30px;font-weight:900;color:#ffffff;">${fmtUsd(q.finalUsd)}</span>
            <span style="font-family:var(--ks-font-mono);font-size:14px;color:var(--ks-ink-light);text-decoration:line-through;">${fmtUsd(q.retailUsd)}</span>
          </div>

          <div style="margin-top:6px;font-size:12px;color:var(--ks-ink-body);">
            ${escHtml(parts.join(' + '))}
          </div>

          <div style="margin-top:10px;padding:8px 10px;border-radius:8px;background:var(--ks-amber-soft);border:1px solid rgba(251,191,36,0.4);font-family:var(--ks-font-mono);font-size:11.5px;color:#fde68a;">
            ★ Kickstarter 20% Reward: <strong>${fmtInt(q.slxrKs)} SLXR</strong>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          <div class="ks-rail-toggle">
            <button type="button" class="ks-rail-opt ${b.rail === 'escrow' ? 'active' : ''}" data-b-rail="escrow">💎 PUSD Escrow</button>
            <button type="button" class="ks-rail-opt ${b.rail === 'preauth' ? 'active' : ''}" data-b-rail="preauth">💳 $0-Upfront Hold</button>
          </div>
          ${
            isCountdownActive(camp)
              ? `<button type="button" class="ks-cta-back ks-btn-locked" id="btnBackSubnetBundle" disabled>
                  🔒 Pre-Orders Locked (${fmtUsd(q.finalUsd)} · Opens in ${computeCountdownParts(camp.scheduledLaunchAtMs).compactStr})
                </button>`
              : `<button type="button" class="ks-cta-back" id="btnBackSubnetBundle">
                  ⚡ Back ${b.subnets}-Subnet Bundle (${fmtUsd(q.finalUsd)})
                </button>`
          }
        </div>
      </div>
    </div>
  `;

  mount.querySelectorAll('[data-b-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = SUBNET_PRESETS.find((x) => x.id === btn.getAttribute('data-b-preset'));
      if (!p) return;
      Object.assign(state.bundle, {
        presetId: p.id,
        subnets: p.subnets,
        dongle: p.dongle,
        watch: p.watch,
        slate: p.slate,
        repType: p.repType,
        repQty: p.repQty,
      });
      renderSubnetsBuilder(camp);
    });
  });

  mount.querySelectorAll('[data-b-subnets]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetSub = Number(btn.getAttribute('data-b-subnets')) || 1;
      state.bundle.presetId = '';
      state.bundle.subnets = targetSub;
      if (targetSub >= 2 && state.bundle.repQty < 1) state.bundle.repQty = 1;
      enforceSubnetBundleMinimums(state.bundle);
      renderSubnetsBuilder(camp);
    });
  });

  mount.querySelectorAll('[data-b-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [field, deltaStr] = btn.getAttribute('data-b-step').split(':');
      const delta = Number(deltaStr) || 0;
      state.bundle.presetId = '';
      state.bundle[field] = Number(state.bundle[field] || 0) + delta;
      enforceSubnetBundleMinimums(state.bundle);
      renderSubnetsBuilder(camp);
    });
  });

  mount.querySelectorAll('[data-b-rep]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.bundle.presetId = '';
      state.bundle.repType = btn.getAttribute('data-b-rep');
      renderSubnetsBuilder(camp);
    });
  });

  mount.querySelectorAll('[data-b-rail]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.bundle.rail = btn.getAttribute('data-b-rail');
      renderSubnetsBuilder(camp);
    });
  });

  document.getElementById('btnBackSubnetBundle')?.addEventListener('click', () => {
    if (isCountdownActive(camp)) {
      showToast(`Pre-orders open ${formatLaunchTargetHuman(camp)}!`, 'err');
      return;
    }
    const quote = computeSubnetBundleQuote(state.bundle);
    recordFlagshipReservation(
      camp,
      `${state.bundle.subnets}-Subnet Bundle (${parts.join(' + ')} · ${quote.discountPct}% Off)`,
      quote.finalUsd,
      state.bundle.rail
    );
  });
}

function recordFlagshipReservation(camp, label, amountUsd, rail) {
  const s = camp.summary;
  s.totalCommitted += amountUsd;
  if (rail === 'preauth') s.totalPreauthOracle += amountUsd;
  else s.totalEscrowedOnChain += amountUsd;
  s.pledgeCount += 1;
  s.progressPct = (s.totalCommitted / s.baseTarget) * 100;
  for (const t of camp.tiers) {
    if (!t.unlocked && s.totalCommitted >= t.threshold) {
      t.unlocked = true;
      t.unlockedAtBlock = camp.headBlock;
    }
  }
  camp.recentPledges.unshift({
    pledgeId: s.pledgeCount,
    backer: wallet.getIdentityRecord()?.identityAddr || ZERO_ADDR,
    whoOverride: label,
    skuIndex: state.selectedSkuIdx,
    quantity: 1,
    amount: amountUsd,
    rail: rail === 'preauth' ? 2 : 1,
    status: rail === 'preauth' ? 2 : 1,
  });
  renderAll();
  showToast(
    rail === 'preauth'
      ? `✓ Reserved ${label} via $0-Upfront Hold (${fmtUsd(amountUsd)})!`
      : `🎉 Backed ${label} (${fmtUsd(amountUsd)} PUSD Escrow)!`,
    'ok'
  );
}

function openDeviceSpecsModal(sku) {
  const modal = document.getElementById('ksDeviceSpecsModal');
  if (!modal || !sku) return;
  document.getElementById('ksSpecsModalWave').textContent = `${sku.wave || 'BATCH WAVE 1'} · ${sku.roleTag || 'HARDWARE REWARD'}`;
  document.getElementById('ksSpecsModalTitle').textContent = `${sku.name} — ${fmtUsd(sku.unitPrice)}`;
  const bullets = (sku.specs || [sku.shortDesc || 'Serialized hardware pre-order reward.'])
    .map((line) => `<li style="margin-bottom:8px;">${escHtml(line)}</li>`)
    .join('');

  document.getElementById('ksSpecsModalBody').innerHTML = `
    ${
      sku.img
        ? `<img src="${escHtml(sku.img)}" alt="${escHtml(sku.name)}" style="width:100%;max-height:290px;object-fit:cover;border-radius:12px;border:1px solid var(--ks-border);margin-bottom:14px;" />`
        : ''
    }
    <p style="margin:0 0 12px;color:var(--ks-ink-body);font-size:14px;">${escHtml(sku.shortDesc || '')}</p>
    <ul style="margin:0 0 16px;padding-left:18px;color:var(--ks-ink-body);font-size:13px;line-height:1.6;">
      ${bullets}
    </ul>
    <div style="font-family:var(--ks-font-mono);font-size:11px;color:var(--ks-ink-muted);padding-top:10px;border-top:1px solid var(--ks-border);">
      Excludes shipping &amp; local import duties · 50% of earned hardware margin funds open-source Lexicon &amp; HFS R&amp;D.
    </div>
  `;
  modal.hidden = false;
}

function buildEditorialStoryHtml(camp) {
  const s = camp.summary;
  const co = escHtml(camp.companyName);
  const title = escHtml(camp.fullTitle || s.title || camp.label);
  const sub = escHtml(
    camp.subtitle ||
      `${camp.companyName} is launching ${s.title} via a Board-ratified pre-order campaign on Subnet 1.`
  );
  const modeMeta = CROWDFUNDING_MODE_META[s.mode] || CROWDFUNDING_MODE_META[2];

  const customStoryParagraphs = String(camp.story || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escHtml(p).replace(/\n/g, '<br />')}</p>`)
    .join('');

  const specsRows = Array.isArray(camp.specs)
    ? camp.specs.filter((r) => r && (r.label || r.value))
    : [];
  const specsTableHtml = specsRows.length
    ? `
      <h4>Technical Specifications</h4>
      <table class="ks-tech-table">
        <tbody>
          ${specsRows
            .map(
              (r) => `
              <tr>
                <th>${escHtml(r.label || 'Spec')}</th>
                <td>${escHtml(r.value || '')}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
    `
    : '';

  const timelineRows = Array.isArray(camp.shippingTimeline)
    ? camp.shippingTimeline.filter((r) => r && (r.phase || r.window || r.detail))
    : [];
  const timelineHtml = timelineRows.length
    ? `
      <h4>Production &amp; Shipping Timeline</h4>
      <div class="ks-timeline-list">
        ${timelineRows
          .map(
            (r) => `
            <div class="ks-timeline-row">
              <div class="ks-timeline-phase">${escHtml(r.phase || r.window || 'Milestone')}</div>
              <div>${escHtml(r.detail || '')}</div>
            </div>`
          )
          .join('')}
      </div>
    `
    : '';

  const skuBullets = camp.skus
    .map((sku) => {
      const rem = Math.max(0, sku.maxUnits - sku.soldUnits);
      const deliv = sku.delivery || sku.wave ? ` · Est. ${escHtml(sku.delivery || sku.wave)}` : '';
      return `<li><strong>${escHtml(sku.name)} (${fmtUsd(sku.unitPrice)})</strong> — ${fmtInt(
        sku.soldUnits
      )} reserved · ${fmtInt(rem)} of ${fmtInt(sku.maxUnits)} batch allocation remaining${deliv}.</li>`;
    })
    .join('');

  const tierBullets = camp.tiers.length
    ? camp.tiers
        .map((t) => {
          const st = t.unlocked ? '✅ UNLOCKED' : '🔒 Stretch Target';
          const code = t.ifrsMeta?.code || '1200-MOQ';
          return `<li><strong>${fmtUsd(t.threshold)} (${st})</strong> — Unlocks ${fmtUsd(
            t.budgetAllocation
          )} under <code>${escHtml(code)}</code>: ${escHtml(t.title)}.</li>`;
        })
        .join('')
    : `<li>Single base funding goal of <strong>${fmtUsd(s.baseTarget)}</strong> (${escHtml(
        modeMeta.shortLabel
      )}).</li>`;

  const risksHtml = camp.risks
    ? `
      <h4>Risks, Challenges &amp; Mitigation Disclosures</h4>
      <div class="ks-risks-box">
        ${escHtml(camp.risks).replace(/\n/g, '<br />')}
      </div>
    `
    : '';

  return `
    <span class="ks-eyebrow">ABOUT THIS PROJECT · ${escHtml(camp.category.toUpperCase())}</span>
    <h3>${title} — Engineered by ${co}</h3>
    <p>${sub}</p>
    ${
      customStoryParagraphs ||
      `<p>
        Bound to <strong>${co}</strong>'s statutory <code>CorporateCharter</code> (<code>${shortAddr(
        s.corporateCharter
      )}</code>) and double-entry <code>AccountingLedger</code> (<code>${shortAddr(
        s.accountingLedger
      )}</code>)${
        camp.isFlagshipShowcase
          ? ', with <strong>50% of earned hardware margin</strong> dedicated to open-source Lexicon &amp; Halt-Free Subroutine R&amp;D.'
          : ', with backer proceeds held in segregated on-chain escrow until the funding target is achieved.'
      }
      </p>`
    }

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
        <span>Fulfillment / Origin</span>
        <strong>${escHtml(camp.isFlagshipShowcase ? 'Singapore Changi FTZ (3 Waves)' : camp.location || 'Global Tracked Dispatch')}</strong>
      </div>
    </div>

    ${specsTableHtml}

    <h4>Reward Tiers &amp; Batch Allocations</h4>
    <ul>${skuBullets}</ul>

    ${timelineHtml}

    <h4>Production Milestones &amp; Ring-Fenced IFRS Budget</h4>
    <ul>${tierBullets}</ul>

    ${risksHtml}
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
    const candidateLedgers = [];
    if (state.activeCampaign && !state.activeCampaign.isFlagshipShowcase && state.activeCampaign.bankMeta?.bankLedger) {
      candidateLedgers.push(state.activeCampaign.bankMeta);
    }
    if (state.lastTopUpBankMeta?.bankLedger) {
      candidateLedgers.push(state.lastTopUpBankMeta);
    }
    for (const c of state.campaigns) {
      if (!c.isFlagshipShowcase && c.bankMeta?.bankLedger) {
        candidateLedgers.push(c.bankMeta);
        break;
      }
    }
    const canon = state.manifest?.canonicalPusdLedger || state.manifest?.institutional?.fiatLedger || '';
    if (canon) {
      candidateLedgers.push({ bankLedger: canon, scale: 10_000, symbol: 'PUSD' });
    }
    if (!candidateLedgers.length) return;

    let bestUsd = 0;
    let chosenSym = candidateLedgers[0].symbol || 'PUSD';
    const seen = new Set();
    for (const bm of candidateLedgers) {
      const addr = String(bm.bankLedger || '').toLowerCase();
      if (!addr || seen.has(addr)) continue;
      seen.add(addr);
      const rawHex = await slxNodeRpc(rpcUrl, 'eth_call', [
        {
          to: addr,
          data: encodeAbi('balanceOf(address)', [['address', idRec.identityAddr]]),
        },
        'latest',
      ]).catch(() => '0x0');
      const units = Number(BigInt(rawHex && rawHex !== '0x' ? rawHex : '0x0'));
      const usd = units / (bm.scale || 10_000);
      if (seen.size === 1 || usd > bestUsd) {
        bestUsd = usd;
        chosenSym = bm.symbol || 'PUSD';
      }
      if (state.activeCampaign && !state.activeCampaign.isFlagshipShowcase) {
        break;
      }
    }
    state.walletPusdUsd = bestUsd;
    if (lbl) {
      lbl.textContent = `${fmtUsd(state.walletPusdUsd)} ${chosenSym}`;
    }
  } catch (_) {}
}

async function handleTopUpDemoPusd() {
  if (state.busy) return;
  state.busy = true;
  try {
    showToast('Provisioning Identity (if needed) & claiming +$2,500 Demo PUSD…', 'ok');
    const activeBankLedger =
      state.activeCampaign && !state.activeCampaign.isFlagshipShowcase
        ? state.activeCampaign.bankMeta?.bankLedger || ''
        : '';
    if (typeof claimCrowdfundingDemoPusd === 'function') {
      const res = await claimCrowdfundingDemoPusd({
        wallet,
        rpcUrl,
        manifest: state.manifest,
        bankLedger: activeBankLedger,
        onStatus: (msg) => showToast(msg, 'ok'),
      });
      if (res?.bankLedger) {
        state.lastTopUpBankMeta = {
          bankLedger: res.bankLedger,
          scale: 10_000,
          symbol: res.symbol || 'PUSD',
        };
      }
      const idRec = wallet.getIdentityRecord();
      await refreshWalletPusdBalance();
      showToast(
        `✓ Credited +$${(res?.grantedUsd || 2500).toLocaleString('en-US')} ${res?.symbol || 'PUSD'} to your Identity (${shortAddr(idRec?.identityAddr || '')})!`,
        'ok'
      );
      return;
    }

    const idRec = await wallet.ensureIdentityWithPrompt({
      rpcUrl,
      appName: 'Pre-Order Launchpad',
    });
    const myId = idRec.identityAddr.toLowerCase();
    const inst = state.manifest?.institutional;
    const bankMeta = state.activeCampaign?.bankMeta || {
      bankLedger: state.manifest?.canonicalPusdLedger || inst?.fiatLedger,
      scale: 10_000,
      symbol: 'PUSD',
    };
    const amtUnits = BigInt(2_500) * BigInt(bankMeta.scale || 10_000);

    if (!inst?.faucetPriv && typeof wallet.claimSandboxPusd === 'function') {
      await wallet.claimSandboxPusd({
        identityAddr: myId,
        amountUnits: amtUnits,
        rpcUrl,
        manifest: state.manifest,
      });
      await refreshWalletPusdBalance();
      showToast(`✓ Credited +$2,500 ${bankMeta.symbol} to your Identity (${shortAddr(myId)})!`, 'ok');
      return;
    }

    if (!inst?.faucetPriv || !inst?.faucetIdentity) {
      throw new Error('Demo PUSD faucet credentials not present in Subnet 1 manifest');
    }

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
function getPublicCampaigns() {
  return state.campaigns.filter((c) => {
    if (c.isFlagshipShowcase) return true;
    const st = c.summary?.state;
    return st !== CROWDFUNDING_STATE.DRAFT && st !== CROWDFUNDING_STATE.UNINITIALIZED;
  });
}

function getStudioDraftCampaigns() {
  return state.campaigns.filter((c) => {
    if (c.isFlagshipShowcase) return false;
    const st = c.summary?.state;
    return (
      st === CROWDFUNDING_STATE.DRAFT ||
      st === CROWDFUNDING_STATE.PENDING_BOARD_RESOLUTION
    );
  });
}

function getFilteredCampaigns() {
  const q = state.searchQuery.trim().toLowerCase();
  return getPublicCampaigns().filter((c) => {
    if (state.categoryFilter !== 'ALL' && c.category !== state.categoryFilter) {
      return false;
    }
    if (!q) return true;
    const hay = `${c.companyName} ${c.summary.title} ${c.subtitle} ${c.category} ${c.location}`.toLowerCase();
    return hay.includes(q);
  });
}

function selectCampaign(addr, { updateUrl = true, scrollHero = false, exitStudio = true } = {}) {
  const low = String(addr || '').toLowerCase();
  const found =
    state.campaigns.find((c) => c.crowdfundingAddr === low) ||
    getPublicCampaigns()[0] ||
    state.campaigns[0] ||
    null;
  if (!found) return;

  if (exitStudio) {
    state.studioOpen = false;
    state.studioPreviewMode = false;
  }

  const changed = state.activeAddr !== found.crowdfundingAddr;
  state.activeAddr = found.crowdfundingAddr;
  state.activeCampaign = found;
  if (changed) {
    state.selectedSkuIdx = 0;
    state.pledgeQty = 1;
    state.heroDeviceIdx = 0;
    state.heroGalleryIdx = -1;
  }
  if (updateUrl && !found.isFlagshipShowcase) {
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
  const draftCntEl = document.getElementById('lblDraftCount');
  const studioBtn = document.getElementById('btnOpenStudioNav');

  const drafts = getStudioDraftCampaigns();
  if (draftCntEl) draftCntEl.textContent = String(drafts.length);
  if (studioBtn) studioBtn.classList.toggle('active', Boolean(state.studioOpen));

  if (!sel) return;
  const pubList = getPublicCampaigns();
  sel.innerHTML = pubList
    .map((c) => {
      const pct = Math.round(c.summary.progressPct || 0);
      const selected = c.crowdfundingAddr === state.activeAddr ? 'selected' : '';
      const statusSuffix = isCountdownActive(c)
        ? `⏳ Launching ${formatLaunchShortTag(c)} · $0`
        : `${pct}% funded`;
      return `<option value="${escHtml(c.crowdfundingAddr)}" ${selected}>${escHtml(
        c.companyName
      )} — ${escHtml(c.summary.title)} (${escHtml(statusSuffix)})</option>`;
    })
    .join('');
}

function renderDiscoverGrid() {
  const sec = document.getElementById('secDiscover');
  const grid = document.getElementById('ksDiscoverGrid');
  const cntLbl = document.getElementById('lblCampaignCount');
  const collapseBtn = document.getElementById('btnCollapseDiscover');
  if (!sec || !grid) return;

  if (state.studioOpen) {
    sec.hidden = true;
    return;
  }
  sec.hidden = false;

  const pubList = getPublicCampaigns();
  if (cntLbl) cntLbl.textContent = String(pubList.length);
  if (collapseBtn) {
    collapseBtn.textContent = state.discoverOpen ? 'Hide Grid ▲' : 'Browse All Campaigns ▼';
  }
  grid.style.display = state.discoverOpen ? 'grid' : 'none';

  const filtered = getFilteredCampaigns();
  if (!filtered.length) {
    grid.innerHTML = `
      <div style="grid-column:1/-1;padding:22px;background:var(--ks-card);border:1px solid var(--ks-border);border-radius:10px;text-align:center;color:var(--ks-ink-muted);">
        No live corporate campaigns match this filter. Click <strong>Discover All</strong> or <strong>+ Start a project</strong> to create a Campaign Draft in Studio!
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered
    .map((c) => {
      const s = c.summary;
      const inCd = isCountdownActive(c);
      const pct = Math.round(s.progressPct || 0);
      const barW = inCd ? 0 : Math.min(100, Math.max(s.totalCommitted > 0 ? 2 : 0, s.progressPct || 0));
      const isActive = c.crowdfundingAddr === state.activeAddr;
      const cardImg =
        c.heroImage ||
        (c.isFlagshipShowcase && c.devices?.[0]?.img) ||
        CATEGORY_HERO_FALLBACK[c.category] ||
        '/assets/crowdfunding/dgx_spark.jpg';
      return `
        <button
          type="button"
          class="ks-project-card ${isActive ? 'active' : ''}"
          data-campaign-addr="${escHtml(c.crowdfundingAddr)}"
        >
          <div class="ks-card-media">
            <img src="${escHtml(cardImg)}" alt="${escHtml(s.title)}" loading="lazy" />
            <span class="ks-card-cat-pill">${escHtml(c.category)}</span>
            ${inCd ? `<span class="ks-card-countdown-pill">⏳ Opens ${escHtml(formatLaunchShortTag(c))}</span>` : ''}
            ${isActive ? '<span class="ks-card-active-pill">Viewing</span>' : ''}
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
              <span><strong>${inCd ? 'Launching Soon' : `${pct}% funded`}</strong> · ${fmtUsd(s.totalCommitted)}</span>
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
  document.getElementById('projTitle').textContent = camp.fullTitle || s.title || camp.label;
  document.getElementById('projSubtitle').textContent =
    camp.subtitle ||
    `Board-ratified corporate pre-order campaign issued by ${camp.companyName}.`;

  const heroImg = document.getElementById('projHeroImg');
  const nextSrc = resolveCampaignHero(camp);
  if (heroImg && heroImg.getAttribute('src') !== nextSrc) {
    heroImg.setAttribute('src', nextSrc);
  }
  heroImg.setAttribute('alt', `${camp.companyName} — ${s.title}`);

  const thumbsWrap = document.getElementById('projHeroThumbs');
  if (thumbsWrap) {
    if (camp.isFlagshipShowcase && Array.isArray(camp.devices)) {
      thumbsWrap.hidden = false;
      thumbsWrap.innerHTML = camp.devices
        .map(
          (d, idx) => `
          <button type="button" class="ks-hero-thumb ${
            idx === state.heroDeviceIdx ? 'active' : ''
          }" data-hero-dev="${idx}">
            <img src="${escHtml(d.img)}" alt="${escHtml(d.name)}" />
            <div class="ks-hero-thumb-meta">
              <div class="ks-hero-thumb-name">${escHtml(d.name)}</div>
              <div class="ks-hero-thumb-price">${fmtUsd(d.unitPrice)} · ${escHtml(d.wave.split('·')[0].trim())}</div>
            </div>
          </button>
        `
        )
        .join('');
      thumbsWrap.querySelectorAll('[data-hero-dev]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.heroDeviceIdx = Number(btn.getAttribute('data-hero-dev')) || 0;
          state.selectedSkuIdx = state.heroDeviceIdx;
          renderActiveHero(camp);
          renderRewardsSidebar(camp);
        });
      });
    } else if (Array.isArray(camp.gallery) && camp.gallery.length > 0) {
      thumbsWrap.hidden = false;
      const coverSrc =
        camp.heroImage || CATEGORY_HERO_FALLBACK[camp.category] || '/assets/crowdfunding/dgx_spark.jpg';
      const items = [
        { idx: -1, url: coverSrc, caption: 'Main Cover', sub: 'Hero Showcase' },
        ...camp.gallery.map((g, idx) => ({
          idx,
          url: g.url,
          caption: g.caption || `Gallery Photo ${idx + 1}`,
          sub: g.hash ? '✓ On-Chain Verified' : 'Product View',
        })),
      ];
      thumbsWrap.innerHTML = items
        .map(
          (it) => `
          <button type="button" class="ks-hero-thumb ${
            it.idx === state.heroGalleryIdx ? 'active' : ''
          }" data-hero-gal="${it.idx}">
            <img src="${escHtml(it.url)}" alt="${escHtml(it.caption)}" />
            <div class="ks-hero-thumb-meta">
              <div class="ks-hero-thumb-name">${escHtml(it.caption)}</div>
              <div class="ks-hero-thumb-price">${escHtml(it.sub)}</div>
            </div>
          </button>
        `
        )
        .join('');
      thumbsWrap.querySelectorAll('[data-hero-gal]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.heroGalleryIdx = Number(btn.getAttribute('data-hero-gal'));
          renderActiveHero(camp);
        });
      });
    } else {
      thumbsWrap.hidden = true;
    }
  }

  const inCd = isCountdownActive(camp);
  const cdParts = inCd ? computeCountdownParts(camp.scheduledLaunchAtMs) : null;
  const launchHuman = inCd ? formatLaunchTargetHuman(camp) : '';

  const cdBanner = document.getElementById('ksCountdownHeroBanner');
  if (cdBanner) {
    cdBanner.hidden = !inCd;
    if (inCd && cdParts) {
      const eyebrowEl = document.getElementById('lblCountdownEyebrow');
      const headEl = document.getElementById('lblCountdownHeadline');
      const subEl = document.getElementById('lblCountdownSub');
      if (eyebrowEl) {
        eyebrowEl.textContent = camp.isFlagshipShowcase
          ? 'OFFICIAL HARDWARE DROP · 20% EARLY-BACKER SLXR ENTITLEMENT (4× RETAIL)'
          : `SCHEDULED PRE-ORDER LAUNCH · ${camp.companyName.toUpperCase()}`;
      }
      if (headEl) {
        headEl.textContent = `Pre-Orders Open ${launchHuman}`;
      }
      if (subEl) {
        subEl.innerHTML = camp.isFlagshipShowcase
          ? 'Live totals reflect real <strong>$0 pledged · 0 backers</strong> until official launch. All order buttons remain locked until countdown zero — inspect full hardware specs &amp; price your 10%–20% off Subnets Bundle below.'
          : `All pre-order buttons for <strong>${escHtml(camp.fullTitle || s.title)}</strong> unlock automatically when the countdown reaches zero.`;
      }
      document.getElementById('cdDays').textContent = cdParts.padDays;
      document.getElementById('cdHours').textContent = cdParts.padHours;
      document.getElementById('cdMins').textContent = cdParts.padMins;
      document.getElementById('cdSecs').textContent = cdParts.padSecs;
    }
  }

  const railCdBox = document.getElementById('projRailCountdownBox');
  if (railCdBox) {
    railCdBox.hidden = !inCd;
    if (inCd && cdParts) {
      document.getElementById('railCdCompact').textContent = cdParts.compactStr;
      document.getElementById('railCdTargetText').textContent = `Orders unlock ${launchHuman}.`;
    }
  }

  const stBadge = document.getElementById('projStateBadge');
  if (inCd) {
    stBadge.textContent = `⏳ LAUNCHING ${formatLaunchShortTag(camp).toUpperCase()}`;
    stBadge.dataset.tone = 'countdown';
  } else {
    stBadge.textContent = stateMeta.label.toUpperCase();
    stBadge.dataset.tone = stateMeta.tone;
  }
  document.getElementById('projModeBadge').textContent = modeMeta.shortLabel;

  document.getElementById('projCompanyAvatar').textContent = companyInitials(camp.companyName);
  document.getElementById('projCompanyName').textContent = camp.companyName;
  document.getElementById('projCharterLinks').innerHTML = `
    <span class="ks-addr-chip" title="CorporateCharter HFS">Charter ${shortAddr(s.corporateCharter)}</span>
    <span class="ks-addr-chip" title="IFRS AccountingLedger HFS">IFRS ${shortAddr(s.accountingLedger)}</span>
    <span class="ks-addr-chip" title="Segregated Escrow Identity HFS">Escrow ${shortAddr(s.escrowIdentity)}</span>
  `;

  document.getElementById('projProgressFill').style.width = `${barW.toFixed(1)}%`;
  document.getElementById('projPledgedUsd').textContent = fmtUsd(s.totalCommitted);
  document.getElementById('projGoalText').textContent = `pledged of ${fmtUsd(s.baseTarget)} ${camp.bankMeta.symbol} goal`;
  document.getElementById('projBackersCount').textContent = fmtInt(s.pledgeCount);

  const blocksEl = document.getElementById('projBlocksLeft');
  const blocksSub = document.getElementById('projBlocksSublabel');
  if (inCd) {
    blocksEl.textContent = `${cdParts.days}d ${cdParts.padHours}h`;
    blocksSub.textContent = `until ${formatLaunchShortTag(camp)} launch`;
  } else if (s.state === CROWDFUNDING_STATE.DRAFT) {
    blocksEl.textContent = fmtInt(s.durationBlocks);
    blocksSub.textContent = 'blocks window (unpublished Studio Draft)';
  } else if (s.state === CROWDFUNDING_STATE.PENDING_BOARD_RESOLUTION) {
    blocksEl.textContent = fmtInt(s.durationBlocks);
    blocksSub.textContent = 'blocks window (upon Board enactment)';
  } else if (s.state === CROWDFUNDING_STATE.SETTLED_SUCCEEDED) {
    blocksEl.textContent = '✓ Settled';
    blocksSub.textContent = 'swept to IFRS Ledger (2300)';
  } else {
    blocksEl.textContent = fmtInt(camp.blocksLeft);
    blocksSub.textContent = `blocks to go (until #${fmtInt(s.deadlineBlock)})`;
  }

  document.getElementById('projPctPill').textContent = inCd ? 'Pre-Launch · 0% funded' : `${pct}% funded`;
  document.getElementById('projRuleNotice').innerHTML = `<strong>${escHtml(
    modeMeta.shortLabel
  )}.</strong> ${escHtml(modeMeta.notice)}`;
  document.getElementById('projEscrowPart').textContent = fmtUsd(s.totalEscrowedOnChain);
  document.getElementById('projHoldPart').textContent = fmtUsd(
    s.totalPreauthOracle + s.totalCapturedOracle
  );
  document.getElementById('lblHeadBlock').textContent = `Subnet 1 Block #${fmtInt(camp.headBlock)}`;

  const pendBox = document.getElementById('projPendingBoardBox');
  const backBtn = document.getElementById('btnHeroBackProject');
  if (s.state === CROWDFUNDING_STATE.DRAFT && !inCd) {
    pendBox.hidden = true;
    backBtn.disabled = false;
    backBtn.classList.remove('ks-btn-locked');
    backBtn.textContent = state.studioPreviewMode
      ? '✏️ Return to Studio Editor to Publish'
      : '✏️ Open in Campaign Studio';
  } else if (s.state === CROWDFUNDING_STATE.PENDING_BOARD_RESOLUTION) {
    pendBox.hidden = false;
    const ba = camp.boardAuth;
    document.getElementById('projPendingBoardCopy').textContent =
      ba.status === 2
        ? `Board Quorum Passed (${ba.accumulatedWeight}/${ba.requiredWeight} Directors signed)! Click "Enact Live" to open pre-orders.`
        : `Board Signatures: ${ba.accumulatedWeight} of ${ba.requiredWeight} required on Authorization ${shortAddr(
            ba.addr
          )}.`;
    backBtn.disabled = true;
    backBtn.classList.add('ks-btn-locked');
    backBtn.textContent = 'Awaiting Board Enactment';
  } else if (inCd) {
    pendBox.hidden = true;
    backBtn.disabled = true;
    backBtn.classList.add('ks-btn-locked');
    backBtn.textContent = `🔒 Pre-Orders Open in ${cdParts.compactStr}`;
  } else if (s.state === CROWDFUNDING_STATE.SETTLED_SUCCEEDED) {
    pendBox.hidden = true;
    backBtn.disabled = true;
    backBtn.classList.add('ks-btn-locked');
    backBtn.textContent = 'Campaign Funded & Settled';
  } else {
    pendBox.hidden = true;
    backBtn.disabled = false;
    backBtn.classList.remove('ks-btn-locked');
    backBtn.textContent = camp.isFlagshipShowcase
      ? 'Build a Subnet Bundle or Select Device ↓'
      : 'Back this project';
  }

  document.getElementById('tabTierCount').textContent = String(camp.tiers.length);
  document.getElementById('tabBackerCount').textContent = String(s.pledgeCount);
}

function renderRewardsSidebar(camp) {
  const wrap = document.getElementById('ksRewardsList');
  if (!wrap || !camp) return;
  const s = camp.summary;
  const inCd = isCountdownActive(camp);
  const cdParts = inCd ? computeCountdownParts(camp.scheduledLaunchAtMs) : null;

  wrap.innerHTML = camp.skus
    .map((sku, idx) => {
      const isSel = idx === state.selectedSkuIdx;
      const rem = Math.max(0, sku.maxUnits - sku.soldUnits);
      const soldOut = rem === 0;
      const voucherPct = sku.voucherTierBps ? (sku.voucherTierBps / 100).toFixed(0) : 0;
      const totalAmt = sku.unitPrice * state.pledgeQty;
      const thumbSrc = sku.thumbUrl || sku.img || '';
      const descText =
        sku.description ||
        sku.shortDesc ||
        `Includes 1× ${sku.name} from ${camp.companyName} with serialized warranty & on-chain pre-order receipt.`;
      const delivText = sku.delivery || sku.wave || 'Batch Wave 1';

      const shipOpts = SHIPPING_DESTS.map(
        (d) =>
          `<option value="${d.code}" ${d.code === state.pledgeShipCode ? 'selected' : ''}>${escHtml(
            d.label
          )}</option>`
      ).join('');

      return `
        <div class="ks-reward-card ${isSel ? 'selected' : ''}" data-sku-card="${idx}">
          <div class="ks-reward-top">
            ${thumbSrc ? `<img class="ks-reward-thumb" src="${escHtml(thumbSrc)}" alt="${escHtml(sku.name)}" />` : ''}
            <div>
              <div class="ks-reward-price">Pledge ${fmtUsd(sku.unitPrice)}</div>
              <div class="ks-reward-name">${escHtml(sku.name)}</div>
            </div>
          </div>
          <div class="ks-reward-desc">${escHtml(descText)}</div>

          <div class="ks-reward-meta-grid">
            <div>
              DELIVERY
              <strong>${escHtml(delivText)}</strong>
            </div>
            <div>
              SHIPPING
              <strong>${escHtml(sku.roleTag || 'Worldwide')}</strong>
            </div>
          </div>

          <div class="ks-reward-pills">
            <span class="ks-rpill">${fmtInt(sku.soldUnits)} reserved</span>
            <span class="ks-rpill">${fmtInt(rem)} left</span>
            ${
              Number(voucherPct) > 0
                ? `<span class="ks-rpill highlight">+${voucherPct}% KS SLXR</span>`
                : ''
            }
          </div>

          <div class="ks-reward-actions">
            ${
              inCd
                ? `<button type="button" class="ks-select-reward-btn ks-btn-locked" disabled>🔒 Opens ${escHtml(formatLaunchShortTag(camp))}</button>`
                : !isSel
                ? `<button type="button" class="ks-select-reward-btn" data-select-sku="${idx}" ${
                    soldOut ? 'disabled' : ''
                  }>${soldOut ? 'Sold Out' : 'Select Reward'}</button>`
                : ''
            }
            ${
              sku.specs
                ? `<button type="button" class="ks-specs-btn" data-open-specs="${idx}">🔍 Full Specs</button>`
                : ''
            }
          </div>

          ${
            isSel
              ? `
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
                        ${inCd ? 'disabled' : ''}
                      />
                    </div>
                    <div>
                      <label class="ks-field-label">Shipping Hub</label>
                      <select class="ks-input" id="selPledgeShip" ${inCd ? 'disabled' : ''}>${shipOpts}</select>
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
                    class="ks-pledge-submit-btn ${inCd ? 'ks-btn-locked' : ''}"
                    id="btnConfirmPledge"
                    ${state.busy || inCd || s.state !== CROWDFUNDING_STATE.LIVE || soldOut ? 'disabled' : ''}
                  >
                    ${
                      inCd
                        ? `🔒 Pre-Orders Open in ${cdParts.compactStr}`
                        : s.state === CROWDFUNDING_STATE.DRAFT
                        ? 'Preview Mode — Publish Campaign to Open Pledges'
                        : s.state !== CROWDFUNDING_STATE.LIVE
                        ? 'Campaign Not Live'
                        : state.pledgeRail === 'preauth'
                          ? `Authorize ${fmtUsd(totalAmt)} Hold ($0 Now)`
                          : `Pledge ${fmtUsd(totalAmt)} ${camp.bankMeta.symbol}`
                    }
                  </button>
                </div>
              `
              : ''
          }
        </div>
      `;
    })
    .join('');

  wrap.querySelectorAll('[data-select-sku]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.selectedSkuIdx = Number(btn.getAttribute('data-select-sku') || 0);
      if (camp.isFlagshipShowcase) state.heroDeviceIdx = state.selectedSkuIdx;
      state.pledgeQty = 1;
      renderActiveHero(camp);
      renderRewardsSidebar(camp);
    });
  });

  wrap.querySelectorAll('[data-open-specs]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(btn.getAttribute('data-open-specs') || 0);
      openDeviceSpecsModal(camp.skus[idx]);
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
    if (camp.isFlagshipShowcase) {
      settleBtn.disabled = true;
      settleBtn.textContent = '✓ IFRS 2300 Auto-Sweep Configured';
    } else {
      const canSettle = s.state === CROWDFUNDING_STATE.LIVE && s.totalCommitted >= s.baseTarget;
      settleBtn.disabled = !canSettle || state.busy;
      settleBtn.textContent =
        s.state === CROWDFUNDING_STATE.SETTLED_SUCCEEDED
          ? '✓ Settled to IFRS 2300 Contract Liabilities'
          : canSettle
            ? '✓ Goal Reached — Settle Escrow to IFRS Ledger'
            : `Settle Unlocks at ${fmtUsd(s.baseTarget)} Goal`;
    }
  }

  if (!camp.tiers.length) {
    stretchEl.innerHTML = `<div class="ks-muted-p">Single All-or-Nothing target (${fmtUsd(
      s.baseTarget
    )}).</div>`;
  } else {
    stretchEl.innerHTML = camp.tiers
      .map((t) => {
        const meta = t.ifrsMeta || GROWTH_BUDGET_CATEGORY_META[1];
        return `
          <div class="ks-stretch-item ${t.unlocked ? 'unlocked' : ''}">
            <div>
              <div style="font-weight:800;font-size:14.5px;">
                Milestone ${t.tierIndex + 1}: ${fmtUsd(t.threshold)} — ${escHtml(t.title)}
              </div>
              <div style="font-size:12px;color:var(--ks-ink-muted);margin-top:3px;">
                IFRS Account: <code>${escHtml(meta.ifrsAccount)}</code> · Ring-Fenced Budget:
                <strong>${fmtUsd(t.budgetAllocation)}</strong>
              </div>
            </div>
            <span class="ks-stretch-badge ${t.unlocked ? 'unlocked' : 'locked'}">
              ${t.unlocked ? `✓ UNLOCKED (Blk #${fmtInt(t.unlockedAtBlock)})` : 'LOCKED'}
            </span>
          </div>
        `;
      })
      .join('');
  }

  govEl.innerHTML = `
    <span class="ks-eyebrow">ON-CHAIN CONSTITUTIONAL GRAPH</span>
    <h3 style="margin:0 0 12px;font-size:18px;">CorporateCharter &amp; IFRS Audit Trail</h3>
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
    <div style="font-size:11.5px;color:var(--ks-ink-muted);font-family:var(--ks-font-mono);word-break:break-all;">
      SpecHash: ${escHtml(s.specHash)}
      ${camp.dossierHash && !/^0x0+$/.test(camp.dossierHash) ? `<br />DossierHash: ${escHtml(camp.dossierHash)}` : ''}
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
      const skuName = p.whoOverride || (sku ? `${p.quantity}× ${sku.name}` : `Reward Tier #${p.skuIndex + 1}`);
      const isMine = myId && p.backer === myId;
      const whoLabel =
        p.backer && p.backer !== ZERO_ADDR
          ? idDirectory.labelFor(p.backer)
          : 'Verified Launchpad Backer';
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
        !camp.isFlagshipShowcase && isMine && p.status === PLEDGE_STATUS.PREAUTH_HOLD_ORACLE;

      return `
        <div class="ks-backer-row">
          <div>
            <div class="ks-backer-who">
              Pledge #${p.pledgeId} · ${escHtml(whoLabel)}
              ${isMine ? '<span class="ks-verified-tag">You</span>' : ''}
            </div>
            <div class="ks-backer-sub">
              ${escHtml(skuName)} · ${escHtml(railLabel)} · <strong>${escHtml(statusText)}</strong>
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

  const studioSec = document.getElementById('ksStudioWorkspace');
  const previewBar = document.getElementById('ksStudioPreviewBar');
  const projMain = document.getElementById('ksProjectMain');

  if (state.studioOpen && state.studioForm && !state.studioPreviewMode) {
    if (studioSec) studioSec.hidden = false;
    if (previewBar) previewBar.hidden = true;
    if (projMain) projMain.hidden = true;
    renderStudioWorkspace();
    return;
  }

  if (studioSec) studioSec.hidden = true;
  if (projMain) projMain.hidden = false;

  let camp = state.activeCampaign;
  if (state.studioOpen && state.studioForm && state.studioPreviewMode) {
    if (previewBar) previewBar.hidden = false;
    camp = buildPreviewCampaignFromStudioForm(state.studioForm);
    renderStudioReadinessOnly();
  } else if (previewBar) {
    previewBar.hidden = true;
  }

  if (!camp) return;
  renderActiveHero(camp);
  renderSubnetsBuilder(camp);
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
  if (isCountdownActive(camp)) {
    showToast(`Pre-orders are locked until ${formatLaunchTargetHuman(camp)}.`, 'err');
    return;
  }

  if (camp.isFlagshipShowcase) {
    const sku = camp.skus[state.selectedSkuIdx];
    if (!sku) return;
    sku.soldUnits += state.pledgeQty;
    recordFlagshipReservation(
      camp,
      `${state.pledgeQty}× ${sku.name}`,
      sku.unitPrice * state.pledgeQty,
      state.pledgeRail
    );
    return;
  }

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
        : `🎉 Pledged ${fmtUsd(res.totalUsd)} ${camp.bankMeta.symbol} to ${camp.companyName}!`,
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
  if (!camp || camp.isFlagshipShowcase || state.busy) return;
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
    showToast(`✓ Voided Pre-Auth Hold #${pledgeId}!`, 'ok');
  } catch (err) {
    showToast(`Cancel hold failed: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
  }
}

async function handleSignBoardResolution() {
  const camp = state.activeCampaign;
  if (!camp || camp.isFlagshipShowcase || state.busy) return;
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
  if (!camp || camp.isFlagshipShowcase || state.busy) return;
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
    showToast('🟢 Board Resolution enacted! Campaign is now LIVE.', 'ok');
  } catch (err) {
    showToast(`Enactment error: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
  }
}

async function handleFinalizeCampaign() {
  const camp = state.activeCampaign;
  if (!camp || camp.isFlagshipShowcase || state.busy) return;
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
    showToast(`✓ Campaign finalized & swept into ${camp.companyName}'s IFRS Ledger!`, 'ok');
  } catch (err) {
    showToast(`Settlement error: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
  }
}

// ---------------------------------------------------------------------------
// Client-Side <canvas> Image Compression -> Verified 16 KiB On-Chain Chunks
// ---------------------------------------------------------------------------
function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(objUrl);
      reject(err || new Error('Unable to decode image file'));
    };
    img.src = objUrl;
  });
}

function canvasToJpegBytes(canvas, quality = 0.82) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Canvas JPEG compression failed'));
          return;
        }
        const buf = await blob.arrayBuffer();
        resolve(new Uint8Array(buf));
      },
      'image/jpeg',
      quality
    );
  });
}

async function compressImageFileToJpegBytes(file, { maxW = 1120, maxH = 630, maxBytes = 102_000 } = {}) {
  const img = await loadImageFromFile(file);
  const srcW = Math.max(1, img.naturalWidth || img.width || maxW);
  const srcH = Math.max(1, img.naturalHeight || img.height || maxH);
  const scale = Math.min(1, maxW / srcW, maxH / srcH);
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#050a14';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(img, 0, 0, outW, outH);

  let quality = 0.82;
  let bytes = await canvasToJpegBytes(canvas, quality);
  while (bytes.length > maxBytes && quality > 0.46) {
    quality -= 0.1;
    bytes = await canvasToJpegBytes(canvas, quality);
  }
  const previewUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
  return {
    bytes,
    mime: 'image/jpeg',
    width: outW,
    height: outH,
    previewUrl,
  };
}

// ---------------------------------------------------------------------------
// Stage 2: Campaign Studio State, Readiness Checklist & Backer Preview
// ---------------------------------------------------------------------------
function buildStudioFormFromCampaign(camp) {
  const s = camp.summary;
  const d = camp.dossier || {};
  const skus = (camp.skus || []).map((sku, idx) => {
    const det = Array.isArray(d.skuDetails) ? d.skuDetails[idx] || {} : {};
    return {
      skuCode: sku.skuCode || idx + 1,
      name: sku.name || `Reward Tier ${idx + 1}`,
      unitPrice: sku.unitPrice || 199,
      maxUnits: sku.maxUnits || 200,
      soldUnits: sku.soldUnits || 0,
      voucherTierBps: sku.voucherTierBps ?? 1500,
      delivery: det.delivery || sku.delivery || 'Wave 1 · T+6 Months',
      description:
        det.description ||
        sku.description ||
        `Includes 1× ${sku.name} by ${camp.companyName} with serialized warranty & segregated on-chain PUSD escrow protection.`,
      thumbHash: det.thumbHash || sku.thumbHash || '',
      thumbMime: det.thumbMime || sku.thumbMime || 'image/jpeg',
      thumbPreset: det.thumbPreset || '',
      thumbUrl: sku.thumbUrl || det.thumbPreset || '',
    };
  });

  const tiers =
    Array.isArray(camp.tiers) && camp.tiers.length > 0
      ? camp.tiers.map((t) => ({
          threshold: t.threshold,
          budgetAllocation: t.budgetAllocation,
          ifrsCategory: t.ifrsCategory || 1,
          title: t.title || 'Manufacturing Tooling & MOQ',
        }))
      : [
          {
            threshold: s.baseTarget || 50_000,
            budgetAllocation: Math.round((s.baseTarget || 50_000) * 0.65),
            ifrsCategory: 1,
            title: 'Base Production Tooling & Batch 1 MOQ',
          },
        ];

  const coverObj = d.cover || camp.coverMeta || null;
  const coverUrl =
    camp.heroImage || coverObj?.preset || '';

  return {
    crowdfundingAddr: camp.crowdfundingAddr,
    companyName: camp.companyName,
    corporateCharter: s.corporateCharter,
    accountingLedger: s.accountingLedger,
    escrowIdentity: s.escrowIdentity,
    proposer: camp.proposer || ZERO_ADDR,
    canEditStudio: Boolean(camp.canEditStudio),
    onChainState: s.state,
    boardAuth: camp.boardAuth,
    bankMeta: camp.bankMeta,
    headBlock: camp.headBlock,
    dossierHash: camp.dossierHash || '',
    title: d.fullTitle || s.title || '',
    category: camp.category || 'Clean Energy',
    location: camp.location || 'Singapore',
    subtitle: camp.subtitle || '',
    mode: s.mode || CROWDFUNDING_MODE.MULTI_TIER_GROWTH_BUDGET,
    baseTarget: s.baseTarget || 50_000,
    durationBlocks: s.durationBlocks || 48_000,
    scheduledLaunchAtMs: Number(camp.scheduledLaunchAtMs || d.scheduledLaunchAtMs || 0),
    cover: {
      hash: coverObj?.hash || '',
      mime: coverObj?.mime || 'image/jpeg',
      preset: coverObj?.preset || (!coverObj?.hash && camp.heroImage ? camp.heroImage : ''),
      url: coverUrl,
      byteLength: coverObj?.byteLength || 0,
    },
    gallery: Array.isArray(camp.gallery)
      ? camp.gallery.map((g) => ({
          hash: g.hash || '',
          mime: g.mime || 'image/jpeg',
          preset: g.preset || '',
          url: g.url || '',
          caption: g.caption || '',
          byteLength: g.byteLength || 0,
        }))
      : [],
    story: camp.story || '',
    specs:
      Array.isArray(camp.specs) && camp.specs.length > 0
        ? camp.specs.map((r) => ({ label: r.label || '', value: r.value || '' }))
        : [
            { label: '', value: '' },
            { label: '', value: '' },
          ],
    shippingTimeline:
      Array.isArray(camp.shippingTimeline) && camp.shippingTimeline.length > 0
        ? camp.shippingTimeline.map((r) => ({
            phase: r.phase || r.window || '',
            detail: r.detail || '',
          }))
        : [
            { phase: '', detail: '' },
            { phase: '', detail: '' },
          ],
    risks: camp.risks || '',
    skus,
    tiers,
    dirty: false,
  };
}

function buildPreviewCampaignFromStudioForm(f) {
  const mode = Number(f.mode) || CROWDFUNDING_MODE.MULTI_TIER_GROWTH_BUDGET;
  const baseTarget = Math.max(100, Math.round(Number(f.baseTarget) || 50_000));
  const tiers =
    mode === CROWDFUNDING_MODE.MULTI_TIER_GROWTH_BUDGET
      ? (f.tiers || []).map((t, idx) => ({
          tierIndex: idx,
          threshold: Math.round(Number(t.threshold) || baseTarget),
          budgetAllocation: Math.round(Number(t.budgetAllocation) || 0),
          ifrsCategory: Number(t.ifrsCategory) || 1,
          ifrsMeta:
            GROWTH_BUDGET_CATEGORY_META[Number(t.ifrsCategory) || 1] ||
            GROWTH_BUDGET_CATEGORY_META[1],
          unlocked: false,
          unlockedAtBlock: 0,
          title: t.title || `Stretch Milestone ${idx + 1}`,
        }))
      : [];

  const skus = (f.skus || []).map((sku, idx) => ({
    skuIndex: idx,
    skuCode: sku.skuCode || idx + 1,
    name: sku.name || `Reward Tier ${idx + 1}`,
    unitPrice: Math.max(1, Math.round(Number(sku.unitPrice) || 199)),
    maxUnits: Math.max(1, Math.round(Number(sku.maxUnits) || 100)),
    soldUnits: sku.soldUnits || 0,
    voucherTierBps: Math.max(0, Math.round(Number(sku.voucherTierBps) || 0)),
    description: sku.description || '',
    delivery: sku.delivery || 'Batch Wave 1',
    thumbUrl: sku.thumbUrl || '',
  }));

  return {
    crowdfundingAddr: f.crowdfundingAddr,
    companyName: f.companyName,
    scheduledLaunchAtMs: Number(f.scheduledLaunchAtMs || 0),
    scheduledLaunchAtIso:
      Number(f.scheduledLaunchAtMs || 0) > 0 ? new Date(Number(f.scheduledLaunchAtMs)).toISOString() : '',
    fullTitle: f.title || 'Untitled Campaign Draft',
    label: `${f.companyName} — ${f.title || 'Draft'}`,
    category: f.category || 'Design & Tech',
    location: f.location || 'Singapore',
    heroImage:
      f.cover?.url ||
      f.cover?.preset ||
      CATEGORY_HERO_FALLBACK[f.category] ||
      '/assets/crowdfunding/solfold_solar.jpg',
    gallery: (f.gallery || []).filter((g) => g.url),
    subtitle: f.subtitle || '',
    story: f.story || '',
    specs: (f.specs || []).filter((r) => r.label.trim() && r.value.trim()),
    shippingTimeline: (f.shippingTimeline || []).filter((r) => r.phase.trim() && r.detail.trim()),
    risks: f.risks || '',
    dossierHash: f.dossierHash || '',
    headBlock: f.headBlock || 0,
    blocksLeft: f.durationBlocks || 48_000,
    bankMeta: f.bankMeta || { symbol: 'PUSD', scale: 10_000 },
    boardAuth: f.boardAuth || { addr: ZERO_ADDR, status: 1, accumulatedWeight: 0, requiredWeight: 1 },
    summary: {
      state: f.onChainState || CROWDFUNDING_STATE.DRAFT,
      mode,
      title: String(f.title || 'Untitled Draft').slice(0, 32),
      baseTarget,
      durationBlocks: Number(f.durationBlocks) || 48_000,
      activatedAtBlock: 0,
      deadlineBlock: 0,
      totalCommitted: 0,
      totalEscrowedOnChain: 0,
      totalPreauthOracle: 0,
      totalCapturedOracle: 0,
      pledgeCount: 0,
      progressPct: 0,
      corporateCharter: f.corporateCharter,
      accountingLedger: f.accountingLedger,
      escrowIdentity: f.escrowIdentity,
      boardResolutionAuth: f.boardAuth?.addr || ZERO_ADDR,
      specHash: f.dossierHash || '0x0000000000000000000000000000000000000000000000000000000000000000',
    },
    skus,
    tiers,
    recentPledges: [],
  };
}

function validateStudioStretchTiers(f) {
  if (Number(f.mode) !== CROWDFUNDING_MODE.MULTI_TIER_GROWTH_BUDGET) {
    return { ok: true, msg: 'Single-target mode selected' };
  }
  const tiers = f.tiers || [];
  if (!tiers.length) return { ok: false, msg: 'Add at least 1 IFRS stretch milestone' };
  const goal = Math.round(Number(f.baseTarget) || 0);
  let prev = 0;
  let cumAlloc = 0;
  for (let i = 0; i < tiers.length; i++) {
    const th = Math.round(Number(tiers[i].threshold) || 0);
    const al = Math.round(Number(tiers[i].budgetAllocation) || 0);
    if (th <= 0 || al <= 0 || !String(tiers[i].title || '').trim()) {
      return { ok: false, msg: `Complete Milestone ${i + 1} threshold, budget & title` };
    }
    if (i === 0 && th !== goal) {
      return { ok: false, msg: `Milestone 1 threshold (${fmtUsd(th)}) must equal Base Goal (${fmtUsd(goal)})` };
    }
    if (th <= prev) {
      return { ok: false, msg: `Milestone ${i + 1} threshold must exceed ${fmtUsd(prev)}` };
    }
    cumAlloc += al;
    if (cumAlloc > th) {
      return { ok: false, msg: `Cumulative IFRS budget (${fmtUsd(cumAlloc)}) cannot exceed ${fmtUsd(th)}` };
    }
    prev = th;
  }
  return { ok: true, msg: `${tiers.length} IFRS stretch milestone${tiers.length > 1 ? 's' : ''} verified` };
}

function evaluateStudioReadiness(f) {
  if (!f) return { items: [], readyCount: 0, total: 5, allReady: false };

  const hasCover = Boolean(f.cover?.hash || f.cover?.preset || f.cover?.url);
  const coverSub = f.cover?.hash
    ? `Verified on-chain (${Math.max(1, Math.round((f.cover.byteLength || 48000) / 1024))} KB · ${f.cover.hash.slice(0, 10)}…)`
    : f.cover?.preset
    ? `Studio preset cover selected (${f.gallery.length} gallery photo${f.gallery.length === 1 ? '' : 's'})`
    : 'Upload a campaign cover image (or select a preset)';

  const storyLen = String(f.story || '').trim().length;
  const validSpecs = (f.specs || []).filter((r) => String(r.label || '').trim() && String(r.value || '').trim());
  const storySpecsOk = storyLen >= 50 && validSpecs.length >= 2 && String(f.subtitle || '').trim().length >= 15;
  const storySub = storySpecsOk
    ? `Story (${storyLen} chars), pitch & ${validSpecs.length} technical specs complete`
    : `Need pitch (15+ chars), story (50+ chars, have ${storyLen}) & ≥2 tech specs (have ${validSpecs.length})`;

  const validTl = (f.shippingTimeline || []).filter(
    (r) => String(r.phase || '').trim() && String(r.detail || '').trim()
  );
  const risksLen = String(f.risks || '').trim().length;
  const risksTlOk = validTl.length >= 2 && risksLen >= 35;
  const risksSub = risksTlOk
    ? `${validTl.length} production waves & risk disclosures documented`
    : `Need ≥2 timeline milestones (have ${validTl.length}) & risk disclosure (35+ chars, have ${risksLen})`;

  const validSkus = (f.skus || []).filter(
    (s) => String(s.name || '').trim() && Number(s.unitPrice) >= 1 && Number(s.maxUnits) >= 1
  );
  const tierCheck = validateStudioStretchTiers(f);
  const goalOk = Number(f.baseTarget) >= 1000 && String(f.title || '').trim().length >= 3;
  const rewardsOk = goalOk && validSkus.length >= 1 && tierCheck.ok;
  const rewardsSub = !goalOk
    ? 'Enter campaign title (3+ chars) & funding goal (≥ $1,000)'
    : validSkus.length < 1
    ? 'Configure at least 1 valid reward tier'
    : !tierCheck.ok
    ? tierCheck.msg
    : `${validSkus.length} reward tier${validSkus.length > 1 ? 's' : ''} · ${fmtUsd(f.baseTarget)} goal · ${tierCheck.msg}`;

  const myId = wallet.getIdentityRecord()?.identityAddr || '';
  const hasCharter = Boolean(f.corporateCharter && f.corporateCharter !== ZERO_ADDR);
  const charterOk = hasCharter && (f.canEditStudio || !myId);
  const charterSub = !hasCharter
    ? 'Missing linked CorporateCharter'
    : f.canEditStudio
    ? `Verified Director / Proposer on ${f.companyName} (${shortAddr(f.corporateCharter)})`
    : !myId
    ? `Charter ${shortAddr(f.corporateCharter)} bound (Identity signs on save/publish)`
    : `Active wallet (${shortAddr(myId)}) is not a Director/Officer on ${shortAddr(f.corporateCharter)}`;

  const items = [
    { key: 'cover', title: '1. Cover & Product Media', sub: coverSub, ok: hasCover },
    { key: 'story', title: '2. Story, Pitch & Technical Specs', sub: storySub, ok: storySpecsOk },
    { key: 'risks', title: '3. Timeline & Risk Disclosures', sub: risksSub, ok: risksTlOk },
    { key: 'rewards', title: '4. Reward Tiers & IFRS Budget', sub: rewardsSub, ok: rewardsOk },
    { key: 'charter', title: '5. Charter & Director Standing', sub: charterSub, ok: charterOk },
  ];
  const readyCount = items.filter((i) => i.ok).length;
  return {
    items,
    readyCount,
    total: items.length,
    allReady: readyCount === items.length,
  };
}

function renderStudioReadinessOnly() {
  const f = state.studioForm;
  if (!f) return;
  const r = evaluateStudioReadiness(f);

  const scoreEl = document.getElementById('lblReadinessScore');
  if (scoreEl) scoreEl.textContent = `${r.readyCount} / ${r.total} Ready`;

  const barEl = document.getElementById('barReadinessFill');
  if (barEl) barEl.style.width = `${Math.round((r.readyCount / r.total) * 100)}%`;

  const listEl = document.getElementById('ulStudioChecklist');
  if (listEl) {
    listEl.innerHTML = r.items
      .map(
        (it) => `
        <li class="ks-check-item ${it.ok ? 'done' : ''}">
          <span class="ks-check-icon">${it.ok ? '✓' : '○'}</span>
          <div>
            <div class="ks-check-title">${escHtml(it.title)}</div>
            <div class="ks-check-sub">${escHtml(it.sub)}</div>
          </div>
        </li>`
      )
      .join('');
  }

  const standingEl = document.getElementById('boxStudioCharterStanding');
  if (standingEl) {
    standingEl.innerHTML = `
      <div style="font-weight:800;color:var(--ks-sky);margin-bottom:3px;">🏛️ ${escHtml(f.companyName)}</div>
      <div style="font-family:var(--ks-font-mono);font-size:11px;color:var(--ks-ink-muted);">
        Draft HFS: <code>${shortAddr(f.crowdfundingAddr)}</code> · Charter: <code>${shortAddr(f.corporateCharter)}</code>
      </div>
      ${
        f.dirty
          ? '<div style="margin-top:5px;color:var(--ks-amber);font-size:11.5px;font-weight:700;">● Unsaved Studio edits (auto-saved on Publish)</div>'
          : f.dossierHash && !/^0x0+$/.test(f.dossierHash)
          ? `<div style="margin-top:5px;color:var(--ks-green-bright);font-size:11.5px;font-weight:700;">✓ Dossier synced on-chain (${f.dossierHash.slice(0, 10)}…)</div>`
          : ''
      }
    `;
  }

  const isLockedPending = f.onChainState === CROWDFUNDING_STATE.PENDING_BOARD_RESOLUTION;
  const pubText = isLockedPending
    ? '✍️ Sign / Enact Board Resolution Live'
    : r.allReady
    ? '🚀 Lock Proposal & Publish Live'
    : `Complete Checklist (${r.readyCount}/${r.total}) to Publish`;

  for (const id of ['btnPublishStudioDraft', 'btnRailPublishLive', 'btnPublishFromPreview']) {
    const btn = document.getElementById(id);
    if (btn) {
      btn.textContent = pubText;
      btn.disabled = state.busy || (!isLockedPending && !r.allReady);
    }
  }
  for (const id of ['btnSaveStudioDraft', 'btnRailSaveDraft']) {
    const btn = document.getElementById(id);
    if (btn) {
      btn.disabled = state.busy || isLockedPending;
      btn.textContent = isLockedPending ? '🔒 Locked for Board Vote' : '💾 Save Draft On-Chain';
    }
  }
}

function renderStudioGalleryGrid() {
  const f = state.studioForm;
  const grid = document.getElementById('ksStudioGalleryGrid');
  if (!grid || !f) return;

  if (!f.gallery.length) {
    grid.innerHTML = `
      <div class="ks-gallery-empty">
        No gallery photos uploaded yet. Click <strong>+ Add Gallery Photos</strong> to upload prototype angles, PCBA/CAD views, or UI screenshots directly to <code>crowdfunding.wasm</code>.
      </div>
    `;
    return;
  }

  grid.innerHTML = f.gallery
    .map(
      (g, idx) => `
      <div class="ks-gallery-item">
        <div class="ks-gallery-thumb-wrap">
          <img src="${escHtml(g.url)}" alt="${escHtml(g.caption || `Photo ${idx + 1}`)}" />
          <button type="button" class="ks-gallery-del" data-del-gal="${idx}" title="Remove photo">✕</button>
        </div>
        <div class="ks-gallery-meta">
          <input
            type="text"
            class="ks-input"
            style="padding:5px 8px;font-size:12px;"
            maxlength="64"
            placeholder="Photo caption (e.g. Rear CNC I/O)…"
            value="${escHtml(g.caption || '')}"
            data-gal-caption="${idx}"
          />
          <div style="font-family:var(--ks-font-mono);font-size:10px;color:var(--ks-green-bright);">
            ${g.hash ? `✓ On-Chain · ${g.hash.slice(0, 10)}…` : 'Preset asset'}
          </div>
        </div>
      </div>`
    )
    .join('');

  grid.querySelectorAll('[data-del-gal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-del-gal'));
      f.gallery.splice(idx, 1);
      f.dirty = true;
      renderStudioGalleryGrid();
      renderStudioReadinessOnly();
    });
  });

  grid.querySelectorAll('[data-gal-caption]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.getAttribute('data-gal-caption'));
      if (f.gallery[idx]) {
        f.gallery[idx].caption = inp.value;
        f.dirty = true;
      }
    });
  });
}

function renderStudioSpecsRows() {
  const f = state.studioForm;
  const wrap = document.getElementById('ksStudioSpecsRows');
  if (!wrap || !f) return;

  wrap.innerHTML = f.specs
    .map(
      (row, idx) => `
      <div class="ks-kv-row">
        <input
          type="text"
          class="ks-input"
          placeholder="Spec Label (e.g. Peak Output)"
          maxlength="42"
          value="${escHtml(row.label)}"
          data-spec-lbl="${idx}"
        />
        <input
          type="text"
          class="ks-input"
          placeholder="Specification Value (e.g. 600W Continuous @ 11 m/s)"
          maxlength="120"
          value="${escHtml(row.value)}"
          data-spec-val="${idx}"
        />
        <button type="button" class="ks-row-del-btn" data-del-spec="${idx}" title="Remove row">✕</button>
      </div>`
    )
    .join('');

  wrap.querySelectorAll('[data-spec-lbl]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.getAttribute('data-spec-lbl'));
      f.specs[idx].label = inp.value;
      f.dirty = true;
      renderStudioReadinessOnly();
    });
  });
  wrap.querySelectorAll('[data-spec-val]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.getAttribute('data-spec-val'));
      f.specs[idx].value = inp.value;
      f.dirty = true;
      renderStudioReadinessOnly();
    });
  });
  wrap.querySelectorAll('[data-del-spec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-del-spec'));
      f.specs.splice(idx, 1);
      if (!f.specs.length) f.specs.push({ label: '', value: '' });
      f.dirty = true;
      renderStudioSpecsRows();
      renderStudioReadinessOnly();
    });
  });
}

function renderStudioTimelineRows() {
  const f = state.studioForm;
  const wrap = document.getElementById('ksStudioTimelineRows');
  if (!wrap || !f) return;

  wrap.innerHTML = f.shippingTimeline
    .map(
      (row, idx) => `
      <div class="ks-kv-row">
        <input
          type="text"
          class="ks-input"
          placeholder="Window (e.g. T+3 Months)"
          maxlength="36"
          value="${escHtml(row.phase)}"
          data-tl-phase="${idx}"
        />
        <input
          type="text"
          class="ks-input"
          placeholder="Milestone Deliverable (e.g. DVT Tooling & Safety Certs)"
          maxlength="140"
          value="${escHtml(row.detail)}"
          data-tl-detail="${idx}"
        />
        <button type="button" class="ks-row-del-btn" data-del-tl="${idx}" title="Remove milestone">✕</button>
      </div>`
    )
    .join('');

  wrap.querySelectorAll('[data-tl-phase]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.getAttribute('data-tl-phase'));
      f.shippingTimeline[idx].phase = inp.value;
      f.dirty = true;
      renderStudioReadinessOnly();
    });
  });
  wrap.querySelectorAll('[data-tl-detail]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.getAttribute('data-tl-detail'));
      f.shippingTimeline[idx].detail = inp.value;
      f.dirty = true;
      renderStudioReadinessOnly();
    });
  });
  wrap.querySelectorAll('[data-del-tl]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-del-tl'));
      f.shippingTimeline.splice(idx, 1);
      if (!f.shippingTimeline.length) f.shippingTimeline.push({ phase: '', detail: '' });
      f.dirty = true;
      renderStudioTimelineRows();
      renderStudioReadinessOnly();
    });
  });
}

function renderStudioSkuCards() {
  const f = state.studioForm;
  const wrap = document.getElementById('ksStudioSkuCards');
  if (!wrap || !f) return;

  wrap.innerHTML = f.skus
    .map(
      (sku, idx) => `
      <div class="ks-studio-sku-card">
        <div class="ks-studio-sku-top">
          <label class="ks-sku-thumb-box" title="Upload optional reward tier thumbnail">
            <input type="file" accept="image/*" data-sku-thumb-file="${idx}" hidden />
            ${
              sku.thumbUrl
                ? `<img src="${escHtml(sku.thumbUrl)}" alt="${escHtml(sku.name)}" />`
                : `<span>📷 Tier<br />Photo</span>`
            }
          </label>
          <div>
            <div class="ks-grid-3">
              <div>
                <label class="ks-field-label">Tier Name (max 32c)</label>
                <input type="text" class="ks-input" maxlength="32" value="${escHtml(sku.name)}" data-sku-field="${idx}:name" />
              </div>
              <div>
                <label class="ks-field-label">Pledge Price ($)</label>
                <input type="number" class="ks-input" min="1" value="${sku.unitPrice}" data-sku-field="${idx}:unitPrice" />
              </div>
              <div>
                <label class="ks-field-label">Max Batch Units</label>
                <input type="number" class="ks-input" min="1" value="${sku.maxUnits}" data-sku-field="${idx}:maxUnits" />
              </div>
            </div>
            <div class="ks-grid-2" style="margin-top:8px;">
              <div>
                <label class="ks-field-label">Estimated Delivery</label>
                <input type="text" class="ks-input" maxlength="40" value="${escHtml(sku.delivery || '')}" placeholder="e.g. Wave 1 · Q3 2027" data-sku-field="${idx}:delivery" />
              </div>
              <div style="display:flex;gap:8px;align-items:flex-end;">
                <div style="flex:1;">
                  <label class="ks-field-label">SLXR Bonus (%)</label>
                  <input type="number" class="ks-input" min="0" max="50" value="${Math.round((sku.voucherTierBps || 0) / 100)}" data-sku-bps="${idx}" />
                </div>
                ${
                  f.skus.length > 1
                    ? `<button type="button" class="ks-row-del-btn" data-del-sku="${idx}" title="Remove reward tier">✕</button>`
                    : ''
                }
              </div>
            </div>
            <div style="margin-top:8px;">
              <label class="ks-field-label">What's Included / Reward Description</label>
              <input type="text" class="ks-input" maxlength="200" value="${escHtml(sku.description || '')}" placeholder="Describe included hardware, accessories, warranty…" data-sku-field="${idx}:description" />
            </div>
          </div>
        </div>
      </div>`
    )
    .join('');

  wrap.querySelectorAll('[data-sku-field]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const [idxStr, field] = inp.getAttribute('data-sku-field').split(':');
      const idx = Number(idxStr);
      if (!f.skus[idx]) return;
      if (field === 'unitPrice' || field === 'maxUnits') {
        f.skus[idx][field] = Math.max(1, Math.round(Number(inp.value) || 1));
      } else {
        f.skus[idx][field] = inp.value;
      }
      f.dirty = true;
      renderStudioReadinessOnly();
    });
  });

  wrap.querySelectorAll('[data-sku-bps]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.getAttribute('data-sku-bps'));
      const pct = Math.max(0, Math.min(50, Math.round(Number(inp.value) || 0)));
      f.skus[idx].voucherTierBps = pct * 100;
      f.dirty = true;
    });
  });

  wrap.querySelectorAll('[data-del-sku]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-del-sku'));
      if (f.skus.length <= 1) return;
      f.skus.splice(idx, 1);
      f.dirty = true;
      renderStudioSkuCards();
      renderStudioReadinessOnly();
    });
  });

  wrap.querySelectorAll('[data-sku-thumb-file]').forEach((fileInp) => {
    fileInp.addEventListener('change', async () => {
      const idx = Number(fileInp.getAttribute('data-sku-thumb-file'));
      const file = fileInp.files?.[0];
      if (!file || !f.skus[idx]) return;
      await handleUploadSkuThumbnail(idx, file);
      fileInp.value = '';
    });
  });
}

function renderStudioTierRows() {
  const f = state.studioForm;
  const box = document.getElementById('boxStudioStretchTiers');
  const wrap = document.getElementById('ksStudioTierRows');
  if (!box || !wrap || !f) return;

  const isMulti = Number(f.mode) === CROWDFUNDING_MODE.MULTI_TIER_GROWTH_BUDGET;
  box.hidden = !isMulti;
  if (!isMulti) return;

  if (!f.tiers.length) {
    f.tiers.push({
      threshold: f.baseTarget,
      budgetAllocation: Math.round(f.baseTarget * 0.65),
      ifrsCategory: 1,
      title: 'Base Production Tooling & MOQ',
    });
  } else {
    f.tiers[0].threshold = f.baseTarget;
  }

  const catOptions = (selCat) =>
    Object.entries(GROWTH_BUDGET_CATEGORY_META)
      .map(
        ([k, meta]) =>
          `<option value="${k}" ${Number(k) === Number(selCat) ? 'selected' : ''}>${escHtml(
            meta.code
          )} · ${escHtml(meta.label)}</option>`
      )
      .join('');

  wrap.innerHTML = f.tiers
    .map(
      (t, idx) => `
      <div class="ks-tier-edit-row">
        <input
          type="number"
          class="ks-input"
          min="1000"
          step="500"
          value="${t.threshold}"
          ${idx === 0 ? 'disabled title="Milestone 1 anchors to Base Funding Goal"' : ''}
          data-tier-field="${idx}:threshold"
          placeholder="Unlock ($)"
        />
        <input
          type="number"
          class="ks-input"
          min="500"
          step="500"
          value="${t.budgetAllocation}"
          data-tier-field="${idx}:budgetAllocation"
          placeholder="IFRS Cap ($)"
        />
        <select class="ks-input" data-tier-field="${idx}:ifrsCategory">
          ${catOptions(t.ifrsCategory)}
        </select>
        <input
          type="text"
          class="ks-input"
          maxlength="32"
          value="${escHtml(t.title)}"
          data-tier-field="${idx}:title"
          placeholder="Milestone Line Item (max 32c)"
        />
        ${
          idx > 0
            ? `<button type="button" class="ks-row-del-btn" data-del-tier="${idx}" title="Remove milestone">✕</button>`
            : `<span style="font-family:var(--ks-font-mono);font-size:10px;color:var(--ks-green-bright);text-align:center;">BASE</span>`
        }
      </div>`
    )
    .join('');

  wrap.querySelectorAll('[data-tier-field]').forEach((el) => {
    el.addEventListener('input', () => {
      const [idxStr, field] = el.getAttribute('data-tier-field').split(':');
      const idx = Number(idxStr);
      if (!f.tiers[idx]) return;
      if (field === 'title') {
        f.tiers[idx].title = el.value;
      } else {
        f.tiers[idx][field] = Math.max(1, Math.round(Number(el.value) || 1));
      }
      f.dirty = true;
      renderStudioReadinessOnly();
    });
  });

  wrap.querySelectorAll('[data-del-tier]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-del-tier'));
      if (idx <= 0) return;
      f.tiers.splice(idx, 1);
      f.dirty = true;
      renderStudioTierRows();
      renderStudioReadinessOnly();
    });
  });
}

function renderStudioWorkspace() {
  const f = state.studioForm;
  if (!f) return;

  const selDraft = document.getElementById('selStudioDraft');
  if (selDraft) {
    const drafts = getStudioDraftCampaigns();
    selDraft.innerHTML = drafts
      .map((c) => {
        const stTag = c.summary.state === CROWDFUNDING_STATE.DRAFT ? 'DRAFT' : 'BOARD VOTE';
        const sel = c.crowdfundingAddr === f.crowdfundingAddr ? 'selected' : '';
        return `<option value="${escHtml(c.crowdfundingAddr)}" ${sel}>[${stTag}] ${escHtml(
          c.companyName
        )} — ${escHtml(c.summary.title)}</option>`;
      })
      .join('');
  }

  const stChip = document.getElementById('lblStudioStateChip');
  if (stChip) {
    stChip.textContent =
      f.onChainState === CROWDFUNDING_STATE.PENDING_BOARD_RESOLUTION
        ? `LOCKED · AWAITING BOARD (${shortAddr(f.crowdfundingAddr)})`
        : `ON-CHAIN DRAFT · ${shortAddr(f.crowdfundingAddr)}`;
  }

  const coverImg = document.getElementById('imgStudioCoverPreview');
  const coverSrc =
    f.cover?.url ||
    f.cover?.preset ||
    CATEGORY_HERO_FALLBACK[f.category] ||
    '/assets/crowdfunding/solfold_solar.jpg';
  if (coverImg) coverImg.src = coverSrc;

  const coverStatus = document.getElementById('lblStudioCoverStatus');
  if (coverStatus) {
    coverStatus.textContent = f.cover?.hash
      ? `✓ Verified On-Chain (${Math.max(1, Math.round((f.cover.byteLength || 48000) / 1024))} KB)`
      : f.cover?.preset
      ? 'Studio Preset Cover Selected'
      : 'Default Category Visual';
  }
  const coverHashEl = document.getElementById('lblStudioCoverHash');
  if (coverHashEl) {
    coverHashEl.textContent = f.cover?.hash
      ? `On-Chain Media Hash: ${f.cover.hash}`
      : f.cover?.preset
      ? `Preset Asset: ${f.cover.preset} (or upload custom photo above)`
      : 'Upload a custom cover image or select a preset';
  }

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el && document.activeElement !== el) el.value = val ?? '';
  };
  setVal('inStudioTitle', f.title);
  setVal('selStudioCategory', f.category);
  setVal('inStudioLocation', f.location);
  setVal('inStudioSubtitle', f.subtitle);
  setVal('txStudioStory', f.story);
  setVal('txStudioRisks', f.risks);
  setVal('selStudioMode', String(f.mode));
  setVal('inStudioGoal', String(f.baseTarget));
  setVal('selStudioDuration', String(f.durationBlocks));
  setVal('inStudioLaunchAt', toLocalDatetimeInputValue(f.scheduledLaunchAtMs));
  setVal('selStudioCoverPreset', f.cover?.preset || '');

  const launchPreviewEl = document.getElementById('lblStudioLaunchPreview');
  if (launchPreviewEl) {
    if (f.scheduledLaunchAtMs && f.scheduledLaunchAtMs > Date.now()) {
      const cd = computeCountdownParts(f.scheduledLaunchAtMs);
      launchPreviewEl.textContent = `⏳ Pre-Launch Countdown active: opens ${new Date(
        f.scheduledLaunchAtMs
      ).toUTCString()} (${cd.days}d ${cd.padHours}h from now)`;
    } else {
      launchPreviewEl.textContent = 'Orders open immediately upon Board Resolution enactment.';
    }
  }

  renderStudioGalleryGrid();
  renderStudioSpecsRows();
  renderStudioTimelineRows();
  renderStudioSkuCards();
  renderStudioTierRows();
  renderStudioReadinessOnly();
}

async function openCampaignStudio(addr) {
  const low = String(addr || '').toLowerCase();
  let camp = state.campaigns.find((c) => c.crowdfundingAddr === low);
  if (!camp || camp.isFlagshipShowcase) {
    const drafts = getStudioDraftCampaigns();
    camp = drafts[0] || null;
  }
  if (!camp) {
    openLaunchModal();
    return;
  }
  const myId = wallet.getIdentityRecord()?.identityAddr || '';
  if (myId && typeof checkCharterEditStanding === 'function') {
    camp.canEditStudio = await checkCharterEditStanding(
      rpcUrl,
      camp.summary.corporateCharter,
      camp.proposer,
      myId
    ).catch(() => camp.canEditStudio);
  }

  state.studioCampaignAddr = camp.crowdfundingAddr;
  state.studioForm = buildStudioFormFromCampaign(camp);
  state.studioOpen = true;
  state.studioPreviewMode = false;
  setUrlHfsParam(camp.crowdfundingAddr, false);
  renderAll();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function handleUploadCoverFile(file) {
  const f = state.studioForm;
  if (!f || !file || state.busy) return;
  if (f.onChainState !== CROWDFUNDING_STATE.DRAFT) {
    showToast('This proposal is locked for Board Resolution — media is now immutable.', 'err');
    return;
  }
  state.busy = true;
  renderStudioReadinessOnly();
  try {
    showToast(`Compressing "${file.name}" in browser for on-chain HFS storage…`, 'ok');
    const comp = await compressImageFileToJpegBytes(file, {
      maxW: 1120,
      maxH: 630,
      maxBytes: 102_000,
    });
    const up = await uploadCampaignMediaBlob({
      wallet,
      rpcUrl,
      crowdfundingAddr: f.crowdfundingAddr,
      bytes: comp.bytes,
      mime: comp.mime,
      label: 'cover photo',
      onStatus: (m) => showToast(m, 'ok'),
    });
    f.cover = {
      hash: up.blobHash,
      mime: comp.mime,
      preset: '',
      url: comp.previewUrl,
      byteLength: up.byteLength,
    };
    f.dirty = true;
    showToast(
      `✓ Cover photo verified on-chain (${Math.max(1, Math.round(up.byteLength / 1024))} KB · ${up.blobHash.slice(0, 10)}…)!`,
      'ok'
    );
  } catch (err) {
    showToast(`Cover upload failed: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
    renderStudioWorkspace();
  }
}

async function handleUploadGalleryFiles(fileList) {
  const f = state.studioForm;
  if (!f || !fileList?.length || state.busy) return;
  if (f.onChainState !== CROWDFUNDING_STATE.DRAFT) {
    showToast('This proposal is locked for Board Resolution — media is now immutable.', 'err');
    return;
  }
  const files = Array.from(fileList).slice(0, Math.max(0, 6 - f.gallery.length));
  if (!files.length) {
    showToast('Maximum 6 gallery photos reached — remove one to upload another.', 'err');
    return;
  }

  state.busy = true;
  renderStudioReadinessOnly();
  try {
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      showToast(`Compressing gallery photo ${i + 1}/${files.length} ("${file.name}")…`, 'ok');
      const comp = await compressImageFileToJpegBytes(file, {
        maxW: 1024,
        maxH: 640,
        maxBytes: 92_000,
      });
      const up = await uploadCampaignMediaBlob({
        wallet,
        rpcUrl,
        crowdfundingAddr: f.crowdfundingAddr,
        bytes: comp.bytes,
        mime: comp.mime,
        label: `gallery photo ${i + 1}`,
        onStatus: (m) => showToast(m, 'ok'),
      });
      const defaultCaption = file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').slice(0, 48);
      f.gallery.push({
        hash: up.blobHash,
        mime: comp.mime,
        preset: '',
        url: comp.previewUrl,
        caption: defaultCaption || `Product View ${f.gallery.length + 1}`,
        byteLength: up.byteLength,
      });
      f.dirty = true;
    }
    showToast(`✓ Uploaded ${files.length} gallery photo${files.length > 1 ? 's' : ''} on-chain!`, 'ok');
  } catch (err) {
    showToast(`Gallery upload error: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
    renderStudioWorkspace();
  }
}

async function handleUploadSkuThumbnail(skuIdx, file) {
  const f = state.studioForm;
  if (!f || !f.skus[skuIdx] || !file || state.busy) return;
  if (f.onChainState !== CROWDFUNDING_STATE.DRAFT) {
    showToast('This proposal is locked for Board Resolution — media is now immutable.', 'err');
    return;
  }
  state.busy = true;
  renderStudioReadinessOnly();
  try {
    const comp = await compressImageFileToJpegBytes(file, {
      maxW: 560,
      maxH: 420,
      maxBytes: 52_000,
    });
    const up = await uploadCampaignMediaBlob({
      wallet,
      rpcUrl,
      crowdfundingAddr: f.crowdfundingAddr,
      bytes: comp.bytes,
      mime: comp.mime,
      label: `Tier ${skuIdx + 1} thumbnail`,
      onStatus: (m) => showToast(m, 'ok'),
    });
    f.skus[skuIdx].thumbHash = up.blobHash;
    f.skus[skuIdx].thumbMime = comp.mime;
    f.skus[skuIdx].thumbPreset = '';
    f.skus[skuIdx].thumbUrl = comp.previewUrl;
    f.dirty = true;
    showToast(`✓ Reward Tier ${skuIdx + 1} thumbnail stored on-chain!`, 'ok');
  } catch (err) {
    showToast(`Tier thumbnail error: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
    renderStudioSkuCards();
    renderStudioReadinessOnly();
  }
}

function buildDossierPayloadFromForm(f) {
  const launchMs = Number(f.scheduledLaunchAtMs || 0);
  const validLaunchMs = Number.isFinite(launchMs) && launchMs > 0 ? Math.round(launchMs) : 0;
  return {
    fullTitle: String(f.title || '').trim(),
    category: f.category || 'Design & Tech',
    location: String(f.location || 'Singapore').trim(),
    subtitle: String(f.subtitle || '').trim(),
    scheduledLaunchAtMs: validLaunchMs,
    scheduledLaunchAtIso: validLaunchMs > 0 ? new Date(validLaunchMs).toISOString() : '',
    cover: f.cover?.hash
      ? { hash: f.cover.hash, mime: f.cover.mime || 'image/jpeg', byteLength: f.cover.byteLength || 0 }
      : f.cover?.preset
      ? { preset: f.cover.preset }
      : null,
    gallery: (f.gallery || []).map((g) => ({
      hash: g.hash || '',
      mime: g.mime || 'image/jpeg',
      preset: g.preset || '',
      caption: String(g.caption || '').trim(),
      byteLength: g.byteLength || 0,
    })),
    story: String(f.story || '').trim(),
    specs: (f.specs || [])
      .map((r) => ({ label: String(r.label || '').trim(), value: String(r.value || '').trim() }))
      .filter((r) => r.label && r.value),
    shippingTimeline: (f.shippingTimeline || [])
      .map((r) => ({ phase: String(r.phase || '').trim(), detail: String(r.detail || '').trim() }))
      .filter((r) => r.phase && r.detail),
    risks: String(f.risks || '').trim(),
    skuDetails: (f.skus || []).map((s) => ({
      delivery: String(s.delivery || '').trim(),
      description: String(s.description || '').trim(),
      thumbHash: s.thumbHash || '',
      thumbMime: s.thumbMime || 'image/jpeg',
      thumbPreset: s.thumbPreset || '',
    })),
  };
}

async function persistStudioDraftOnChain(f) {
  const mode = Number(f.mode) || CROWDFUNDING_MODE.MULTI_TIER_GROWTH_BUDGET;
  const baseTarget = Math.max(1000, Math.round(Number(f.baseTarget) || 50_000));
  const durationBlocks = Number(f.durationBlocks) || 48_000;
  const rewardSkus = (f.skus || []).map((s, idx) => ({
    skuCode: s.skuCode || idx + 1,
    name: String(s.name || `Reward Tier ${idx + 1}`).trim(),
    unitPrice: Math.max(1, Math.round(Number(s.unitPrice) || 199)),
    maxUnits: Math.max(1, Math.round(Number(s.maxUnits) || 100)),
    voucherTierBps: Math.max(0, Math.round(Number(s.voucherTierBps) || 0)),
  }));
  const budgetTiers =
    mode === CROWDFUNDING_MODE.MULTI_TIER_GROWTH_BUDGET
      ? (f.tiers || []).map((t, idx) => ({
          threshold: idx === 0 ? baseTarget : Math.round(Number(t.threshold) || baseTarget),
          budgetAllocation: Math.max(1, Math.round(Number(t.budgetAllocation) || 1000)),
          ifrsCategory: Number(t.ifrsCategory) || 1,
          title: String(t.title || `Milestone ${idx + 1}`).trim(),
        }))
      : [];

  const dossier = buildDossierPayloadFromForm(f);
  const res = await saveCrowdfundingStudioDraft({
    wallet,
    rpcUrl,
    crowdfundingAddr: f.crowdfundingAddr,
    campaignMode: mode,
    baseTarget,
    durationBlocks,
    title: f.title,
    rewardSkus,
    budgetTiers,
    dossier,
    onStatus: (m) => showToast(m, 'ok'),
  });
  f.dossierHash = res.dossierHash;
  f.canEditStudio = true;
  f.dirty = false;
  return res;
}

async function handleSaveStudioDraft() {
  const f = state.studioForm;
  if (!f || state.busy) return;
  state.busy = true;
  renderStudioReadinessOnly();
  try {
    const res = await persistStudioDraftOnChain(f);
    await reloadSingleCampaign(f.crowdfundingAddr, { preserveStudioForm: true });
    showToast(`✓ Studio Draft saved on-chain (Dossier ${res.dossierHash.slice(0, 10)}…)!`, 'ok');
  } catch (err) {
    showToast(`Save draft error: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
    renderStudioReadinessOnly();
  }
}

async function handlePublishStudioDraft() {
  const f = state.studioForm;
  if (!f || state.busy) return;

  if (f.onChainState === CROWDFUNDING_STATE.PENDING_BOARD_RESOLUTION) {
    state.busy = true;
    renderStudioReadinessOnly();
    try {
      const res = await signAndEnactPendingCrowdfundingBoard({
        wallet,
        rpcUrl,
        manifest: state.manifest,
        crowdfundingAddr: f.crowdfundingAddr,
        onStatus: (m) => showToast(m, 'ok'),
      });
      await refreshAllCampaigns(f.crowdfundingAddr);
      if (res.enactedLive) {
        selectCampaign(f.crowdfundingAddr, { scrollHero: true, exitStudio: true });
        showToast(`🚀 "${f.title}" is now LIVE on Subnet 1!`, 'ok');
      } else {
        await openCampaignStudio(f.crowdfundingAddr);
        showToast('✓ Signature recorded — awaiting remaining co-director signature for Board quorum.', 'ok');
      }
    } catch (err) {
      showToast(`Board ratification error: ${err.message || err}`, 'err');
    } finally {
      state.busy = false;
      renderStudioReadinessOnly();
    }
    return;
  }

  const r = evaluateStudioReadiness(f);
  if (!r.allReady) {
    const missing = r.items.find((i) => !i.ok);
    showToast(`Please complete checklist before publishing: ${missing?.title} — ${missing?.sub}`, 'err');
    return;
  }

  state.busy = true;
  renderStudioReadinessOnly();
  try {
    await persistStudioDraftOnChain(f);
    const pub = await lockAndSubmitCrowdfundingDraft({
      wallet,
      rpcUrl,
      manifest: state.manifest,
      crowdfundingAddr: f.crowdfundingAddr,
      onStatus: (m) => showToast(m, 'ok'),
    });
    await refreshAllCampaigns(f.crowdfundingAddr);
    if (pub.enactedLive) {
      selectCampaign(f.crowdfundingAddr, { scrollHero: true, exitStudio: true });
      showToast(`🚀 Published "${f.title}" by ${f.companyName} LIVE on Subnet 1!`, 'ok');
    } else {
      await openCampaignStudio(f.crowdfundingAddr);
      showToast(
        `📜 Proposal locked & signed! Awaiting co-director quorum on ${shortAddr(pub.boardAuthAddr)}.`,
        'ok'
      );
    }
  } catch (err) {
    showToast(`Publish error: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
    renderStudioReadinessOnly();
  }
}

function handleAutofillHardwareTemplate() {
  const f = state.studioForm;
  if (!f) return;
  if (!f.cover?.hash && !f.cover?.preset) {
    f.cover.preset = CATEGORY_HERO_FALLBACK[f.category] || '/assets/crowdfunding/solfold_solar.jpg';
    f.cover.url = f.cover.preset;
  }
  if (!f.subtitle.trim()) {
    f.subtitle = `${f.title || 'Next-Gen Hardware'} engineered by ${f.companyName} with modular field-serviceable architecture & verified on-chain PUSD escrow.`;
  }
  if (!f.story.trim()) {
    f.story = `${f.companyName} spent 14 months developing and field-testing ${f.title} to deliver industrial reliability in a compact, silent package.\n\nEvery pre-order is protected inside a segregated Halt-Free Subroutine Escrow Identity on Subnet 1: proceeds release to our double-entry IFRS AccountingLedger (Account 2300 Contract Liabilities) only when our ${fmtUsd(f.baseTarget)} batch tooling goal is reached.`;
  }
  const hasSpecs = (f.specs || []).filter((r) => r.label.trim() && r.value.trim()).length >= 2;
  if (!hasSpecs) {
    f.specs = [
      { label: 'Primary Architecture', value: 'CNC 6061-T6 Anodized Chassis + Conformal-Coated 6-Layer PCBA' },
      { label: 'Power & Efficiency', value: '600W Continuous Output · Integrated LiFePO4 Smart BMS Buffer' },
      { label: 'Connectivity & Telemetry', value: 'Sub-GHz Mesh + USB-C PD 3.1 Diagnostics & Signed Firmware OTA' },
      { label: 'Ingress & Warranty', value: 'IP66 Weatherproof Rating · 2-Year Serialized Hardware Warranty' },
    ];
  }
  const hasTl = (f.shippingTimeline || []).filter((r) => r.phase.trim() && r.detail.trim()).length >= 2;
  if (!hasTl) {
    f.shippingTimeline = [
      { phase: 'T+1 Month', detail: 'Final DVT Sign-Off, Die-Cast Mold Release & Long-Lead Silicon Reels' },
      { phase: 'T+3 Months', detail: 'FCC / CE / RoHS Lab Certification & Pilot Line Run (50 Units)' },
      { phase: 'T+6 Months', detail: 'Wave 1 Mass Assembly, Automated Burn-In & Tracked Backer Dispatch' },
    ];
  }
  if (!f.risks.trim()) {
    f.risks =
      'Precision CNC tooling and EMC laboratory certification slots can experience 3–5 week seasonal queues. We have pre-qualified two ISO-9001 contract manufacturers, locked second-source BOM alternates for all power semiconductors, and ring-fenced milestone disbursements on our CorporateCharter.';
  }
  f.dirty = true;
  renderStudioWorkspace();
  showToast('✨ Populated Studio template — customize any field or upload custom photos!', 'ok');
}

// ---------------------------------------------------------------------------
// Stage 1: "Start a Project" Lightweight Draft Creation Modal
// ---------------------------------------------------------------------------
async function openLaunchModal() {
  const modal = document.getElementById('ksLaunchModal');
  if (!modal) return;
  const statusBox = document.getElementById('ksModalStatus');
  if (statusBox) statusBox.hidden = true;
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

function addModalSkuRow() {
  const wrap = document.getElementById('modalSkuBuilder');
  if (!wrap) return;
  const count = wrap.querySelectorAll('.ks-sku-row').length;
  if (count >= 6) return;
  const row = document.createElement('div');
  row.className = 'ks-sku-row';
  row.innerHTML = `
    <input type="text" class="ks-input sku-name" value="" maxlength="32" placeholder="Tier ${count + 1} Name" />
    <input type="number" class="ks-input sku-price" value="${299 + count * 200}" min="1" placeholder="Price ($)" />
    <input type="number" class="ks-input sku-cap" value="100" min="1" placeholder="Max Units" />
  `;
  wrap.appendChild(row);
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
    const category = String(document.getElementById('selLaunchCategory')?.value || 'Clean Energy');
    const mode = Number(document.getElementById('selLaunchMode')?.value || 3);
    const goal = Math.max(1000, Math.round(Number(document.getElementById('inLaunchGoal')?.value || 50000)));
    const durationBlocks = Number(document.getElementById('selLaunchDuration')?.value || 48000);

    const skuRows = Array.from(document.querySelectorAll('#modalSkuBuilder .ks-sku-row'));
    const rewardSkus = skuRows
      .map((row, idx) => ({
        skuCode: 501 + idx,
        name: String(row.querySelector('.sku-name')?.value || '').trim(),
        unitPrice: Math.max(1, Math.round(Number(row.querySelector('.sku-price')?.value || 199))),
        maxUnits: Math.max(1, Math.round(Number(row.querySelector('.sku-cap')?.value || 100))),
        voucherTierBps: 1500,
      }))
      .filter((s) => s.name);
    if (!rewardSkus.length) {
      throw new Error('Please provide at least 1 initial reward tier.');
    }

    const budgetTiers =
      mode === CROWDFUNDING_MODE.MULTI_TIER_GROWTH_BUDGET
        ? [
            {
              threshold: goal,
              budgetAllocation: Math.round(goal * 0.7),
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
        : [];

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

    const deployed = await createCrowdfundingDraft({
      wallet,
      rpcUrl,
      manifest: state.manifest,
      accountingLedger,
      corporateCharter,
      companyName,
      category,
      location,
      title,
      campaignMode: mode,
      baseTarget: goal,
      durationBlocks,
      rewardSkus,
      budgetTiers,
      onStatus: setModalStatus,
    });

    await refreshAllCampaigns();
    closeLaunchModal();
    await openCampaignStudio(deployed.crowdfundingAddr);
    showToast(
      `📝 Draft "${title}" deployed on-chain! Upload photos, complete story/specs/risks & publish when ready.`,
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
// Data Loading, Query Deep-Links & Live Block Subscription
// ---------------------------------------------------------------------------
function applyUrlPreorderParams() {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search || '');
  const skuParam = Number(params.get('sku') || 0);
  if (skuParam >= 1 && skuParam <= 4) {
    state.selectedSkuIdx = skuParam - 1;
    state.heroDeviceIdx = skuParam - 1;
    const qty = Number(params.get('qty') || 0);
    if (qty >= 1) state.pledgeQty = Math.min(50, qty);
  }
  if (params.has('subnets')) {
    state.bundle.presetId = '';
    state.bundle.subnets = Number(params.get('subnets')) || 1;
    if (params.has('dongle')) state.bundle.dongle = Number(params.get('dongle')) || 0;
    if (params.has('watch')) state.bundle.watch = Number(params.get('watch')) || 0;
    if (params.has('slate')) state.bundle.slate = Number(params.get('slate')) || 0;
    if (params.has('rep')) state.bundle.repType = params.get('rep') === 'mobile' ? 'mobile' : 'station';
    if (params.has('repQty')) state.bundle.repQty = Number(params.get('repQty')) || 1;
    enforceSubnetBundleMinimums(state.bundle);
  }
}

async function reloadSingleCampaign(addr, { preserveStudioForm = false } = {}) {
  if (addr === FLAGSHIP_ADDR) {
    renderAll();
    return;
  }
  const idx = state.campaigns.findIndex((c) => c.crowdfundingAddr === addr.toLowerCase());
  const prevEntry = idx >= 0 ? state.campaigns[idx] : null;
  const myId = wallet.getIdentityRecord()?.identityAddr || '';
  const fresh = await hydrateCrowdfundingCampaign(rpcUrl, addr, {
    viewerIdentity: myId,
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
    else state.campaigns.push(fresh);
    if (state.activeAddr === fresh.crowdfundingAddr) {
      state.activeCampaign = fresh;
    }
    if (
      !preserveStudioForm &&
      state.studioOpen &&
      state.studioCampaignAddr === fresh.crowdfundingAddr &&
      !state.studioForm?.dirty
    ) {
      state.studioForm = buildStudioFormFromCampaign(fresh);
    }
    renderAll();
  }
}

async function refreshAllCampaigns(preferAddr = '') {
  const existingFlagship =
    state.campaigns.find((c) => c.isFlagshipShowcase) ||
    createFlagshipShowcaseCampaign(state.manifest);

  const myId = wallet.getIdentityRecord()?.identityAddr || '';
  const onChainList = await discoverCrowdfundingCampaigns({
    rpcUrl,
    registryAddr: state.manifest?.hfsRegistry || null,
    viewerIdentity: myId,
  }).catch(() => []);

  state.campaigns = [existingFlagship, ...onChainList];
  const pubList = getPublicCampaigns();
  const urlAddr = preferAddr || getUrlHfsParam() || state.activeAddr;
  const explicitMatch = state.campaigns.find(
    (c) => c.crowdfundingAddr === String(urlAddr).toLowerCase()
  );

  const target =
    (explicitMatch && explicitMatch.summary.state !== CROWDFUNDING_STATE.DRAFT
      ? explicitMatch
      : null) ||
    pubList[0] ||
    state.campaigns[0];

  state.activeAddr = target.crowdfundingAddr;
  state.activeCampaign = target;

  if (
    !state.studioOpen &&
    explicitMatch &&
    explicitMatch.summary.state === CROWDFUNDING_STATE.DRAFT
  ) {
    await openCampaignStudio(explicitMatch.crowdfundingAddr);
  } else {
    renderAll();
  }
  await refreshWalletPusdBalance();
}

function bindStudioDomEvents() {
  document.getElementById('btnOpenStudioNav')?.addEventListener('click', () => {
    if (state.studioOpen) {
      state.studioOpen = false;
      state.studioPreviewMode = false;
      renderAll();
      return;
    }
    const drafts = getStudioDraftCampaigns();
    if (drafts.length > 0) {
      openCampaignStudio(state.studioCampaignAddr || drafts[0].crowdfundingAddr);
    } else {
      showToast('Create an on-chain Campaign Draft first to open Campaign Studio.', 'ok');
      openLaunchModal();
    }
  });

  document.getElementById('btnExitStudio')?.addEventListener('click', () => {
    state.studioOpen = false;
    state.studioPreviewMode = false;
    renderAll();
  });

  document.getElementById('selStudioDraft')?.addEventListener('change', (e) => {
    if (e.target.value) openCampaignStudio(e.target.value);
  });

  const setPreviewMode = (isPreview) => {
    state.studioPreviewMode = Boolean(isPreview);
    state.heroGalleryIdx = -1;
    document.getElementById('btnStudioModeEdit')?.classList.toggle('active', !isPreview);
    document.getElementById('btnStudioModePreview')?.classList.toggle('active', isPreview);
    renderAll();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  document.getElementById('btnStudioModeEdit')?.addEventListener('click', () => setPreviewMode(false));
  document.getElementById('btnStudioModePreview')?.addEventListener('click', () => setPreviewMode(true));
  document.getElementById('btnRailPreview')?.addEventListener('click', () => setPreviewMode(true));
  document.getElementById('btnBackToStudioEditor')?.addEventListener('click', () => setPreviewMode(false));

  document.querySelectorAll('[data-studio-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-studio-jump]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const secId = btn.getAttribute('data-studio-jump');
      document.getElementById(secId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  // Cover & Gallery uploads
  document.getElementById('inStudioCoverFile')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) await handleUploadCoverFile(file);
    e.target.value = '';
  });

  const dropBox = document.getElementById('boxCoverDropzone');
  if (dropBox) {
    dropBox.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    dropBox.addEventListener('drop', async (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith('image/')) {
        await handleUploadCoverFile(file);
      }
    });
  }

  document.getElementById('selStudioCoverPreset')?.addEventListener('change', (e) => {
    const f = state.studioForm;
    if (!f || !e.target.value) return;
    f.cover = {
      hash: '',
      mime: 'image/jpeg',
      preset: e.target.value,
      url: e.target.value,
      byteLength: 0,
    };
    f.dirty = true;
    renderStudioWorkspace();
  });

  document.getElementById('inStudioGalleryFiles')?.addEventListener('change', async (e) => {
    if (e.target.files?.length) await handleUploadGalleryFiles(e.target.files);
    e.target.value = '';
  });

  // Story, Specs, Timeline & Risks inputs
  const bindTextField = (id, key, transform = (v) => v) => {
    document.getElementById(id)?.addEventListener('input', (e) => {
      const f = state.studioForm;
      if (!f) return;
      f[key] = transform(e.target.value);
      f.dirty = true;
      renderStudioReadinessOnly();
    });
  };
  bindTextField('inStudioTitle', 'title');
  bindTextField('selStudioCategory', 'category');
  bindTextField('inStudioLocation', 'location');
  bindTextField('inStudioSubtitle', 'subtitle');
  bindTextField('txStudioStory', 'story');
  bindTextField('txStudioRisks', 'risks');

  document.getElementById('selStudioMode')?.addEventListener('change', (e) => {
    const f = state.studioForm;
    if (!f) return;
    f.mode = Number(e.target.value) || 3;
    f.dirty = true;
    renderStudioTierRows();
    renderStudioReadinessOnly();
  });

  document.getElementById('inStudioGoal')?.addEventListener('input', (e) => {
    const f = state.studioForm;
    if (!f) return;
    f.baseTarget = Math.max(1000, Math.round(Number(e.target.value) || 1000));
    if (f.tiers?.length) f.tiers[0].threshold = f.baseTarget;
    f.dirty = true;
    renderStudioTierRows();
    renderStudioReadinessOnly();
  });

  document.getElementById('selStudioDuration')?.addEventListener('change', (e) => {
    const f = state.studioForm;
    if (!f) return;
    f.durationBlocks = Number(e.target.value) || 48_000;
    f.dirty = true;
  });

  document.getElementById('inStudioLaunchAt')?.addEventListener('input', (e) => {
    const f = state.studioForm;
    if (!f) return;
    const raw = String(e.target.value || '').trim();
    const parsed = raw ? Date.parse(raw) : 0;
    f.scheduledLaunchAtMs = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    f.dirty = true;
    renderStudioWorkspace();
  });

  document.getElementById('btnClearStudioLaunchAt')?.addEventListener('click', () => {
    const f = state.studioForm;
    if (!f) return;
    f.scheduledLaunchAtMs = 0;
    const inp = document.getElementById('inStudioLaunchAt');
    if (inp) inp.value = '';
    f.dirty = true;
    renderStudioWorkspace();
  });

  document.getElementById('btnAutofillTemplate')?.addEventListener('click', () =>
    handleAutofillHardwareTemplate()
  );

  document.getElementById('btnAddSpecRow')?.addEventListener('click', () => {
    const f = state.studioForm;
    if (!f || f.specs.length >= 12) return;
    f.specs.push({ label: '', value: '' });
    f.dirty = true;
    renderStudioSpecsRows();
  });

  document.getElementById('btnAddTimelineRow')?.addEventListener('click', () => {
    const f = state.studioForm;
    if (!f || f.shippingTimeline.length >= 10) return;
    f.shippingTimeline.push({ phase: '', detail: '' });
    f.dirty = true;
    renderStudioTimelineRows();
  });

  document.getElementById('btnAddStudioSku')?.addEventListener('click', () => {
    const f = state.studioForm;
    if (!f || f.skus.length >= 8) return;
    const nextNum = f.skus.length + 1;
    f.skus.push({
      skuCode: 500 + nextNum,
      name: `Reward Tier ${nextNum}`,
      unitPrice: 299 + nextNum * 150,
      maxUnits: 120,
      soldUnits: 0,
      voucherTierBps: 1500,
      delivery: 'Wave 1 · T+6 Months',
      description: '',
      thumbHash: '',
      thumbMime: 'image/jpeg',
      thumbPreset: '',
      thumbUrl: '',
    });
    f.dirty = true;
    renderStudioSkuCards();
    renderStudioReadinessOnly();
  });

  document.getElementById('btnAddStudioTier')?.addEventListener('click', () => {
    const f = state.studioForm;
    if (!f || f.tiers.length >= 8) return;
    const lastTh = f.tiers.length ? Number(f.tiers[f.tiers.length - 1].threshold) : f.baseTarget;
    const nextTh = Math.round(lastTh * 1.5);
    f.tiers.push({
      threshold: nextTh,
      budgetAllocation: Math.round((nextTh - lastTh) * 0.6),
      ifrsCategory: Math.min(5, f.tiers.length + 1),
      title: `Stretch Milestone ${f.tiers.length + 1}`,
    });
    f.dirty = true;
    renderStudioTierRows();
    renderStudioReadinessOnly();
  });

  document.getElementById('btnSaveStudioDraft')?.addEventListener('click', () => handleSaveStudioDraft());
  document.getElementById('btnRailSaveDraft')?.addEventListener('click', () => handleSaveStudioDraft());
  document.getElementById('btnPublishStudioDraft')?.addEventListener('click', () =>
    handlePublishStudioDraft()
  );
  document.getElementById('btnRailPublishLive')?.addEventListener('click', () =>
    handlePublishStudioDraft()
  );
  document.getElementById('btnPublishFromPreview')?.addEventListener('click', () =>
    handlePublishStudioDraft()
  );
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
      state.studioOpen = false;
      state.studioPreviewMode = false;
      state.discoverOpen = true;
      renderAll();
      const filtered = getFilteredCampaigns();
      if (filtered.length && !filtered.some((c) => c.crowdfundingAddr === state.activeAddr)) {
        selectCampaign(filtered[0].crowdfundingAddr);
      }
    });
  });

  document.getElementById('inSearchCampaigns')?.addEventListener('input', (e) => {
    state.searchQuery = e.target.value || '';
    state.studioOpen = false;
    state.studioPreviewMode = false;
    state.discoverOpen = true;
    renderAll();
  });

  document.getElementById('btnToggleDiscover')?.addEventListener('click', () => {
    if (state.studioOpen) {
      state.studioOpen = false;
      state.studioPreviewMode = false;
      state.discoverOpen = true;
      renderAll();
      return;
    }
    state.discoverOpen = !state.discoverOpen;
    renderDiscoverGrid();
  });

  document.getElementById('btnCollapseDiscover')?.addEventListener('click', () => {
    state.discoverOpen = !state.discoverOpen;
    renderDiscoverGrid();
  });

  document.getElementById('btnRefreshCampaigns')?.addEventListener('click', async () => {
    await refreshAllCampaigns(state.activeAddr);
    showToast(`Refreshed ${getPublicCampaigns().length} public campaigns on Subnet 1.`, 'ok');
  });

  document.getElementById('btnTopUpPusd')?.addEventListener('click', () => handleTopUpDemoPusd());

  document.getElementById('btnHeroBackProject')?.addEventListener('click', () => {
    if (state.studioOpen && state.studioPreviewMode) {
      state.studioPreviewMode = false;
      renderAll();
      return;
    }
    if (state.activeCampaign?.summary?.state === CROWDFUNDING_STATE.DRAFT) {
      openCampaignStudio(state.activeCampaign.crowdfundingAddr);
      return;
    }
    const targetEl = state.activeCampaign?.isFlagshipShowcase
      ? document.getElementById('ksSubnetsBundleSection')
      : document.getElementById('ksRewardsSidebar');
    targetEl?.scrollIntoView({ behavior: 'smooth' });
  });

  document.getElementById('btnSwitchNextCompany')?.addEventListener('click', () => {
    const pubList = getPublicCampaigns();
    if (pubList.length < 2) {
      openLaunchModal();
      return;
    }
    const idx = pubList.findIndex((c) => c.crowdfundingAddr === state.activeAddr);
    const next = pubList[(idx + 1) % pubList.length];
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

  // Device Specs Modal
  document.getElementById('btnCloseSpecsModal')?.addEventListener('click', () => {
    document.getElementById('ksDeviceSpecsModal').hidden = true;
  });
  document.getElementById('ksDeviceSpecsModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'ksDeviceSpecsModal') e.currentTarget.hidden = true;
  });

  // Stage 1 Draft Modal
  document.getElementById('btnOpenLaunchModal')?.addEventListener('click', () => openLaunchModal());
  document.getElementById('btnCloseLaunchModal')?.addEventListener('click', () =>
    closeLaunchModal()
  );
  document.getElementById('btnCancelLaunchModal')?.addEventListener('click', () =>
    closeLaunchModal()
  );
  document.getElementById('btnAddModalSkuRow')?.addEventListener('click', () => addModalSkuRow());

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

  bindStudioDomEvents();
}

async function boot() {
  mountSlxUnifiedHeader({
    mountEl: document.getElementById('slxUnifiedHeaderMount'),
    wallet,
    activePage: 'crowdfunding',
    title: 'Pre-Order Launchpad',
    subtitle: 'Charter-Backed Hardware & Multi-Company Crowdfunding',
    onWalletChanged: async () => {
      refreshWalletPusdBalance();
      if (state.studioOpen && state.studioForm) {
        const myId = wallet.getIdentityRecord()?.identityAddr || '';
        if (myId && typeof checkCharterEditStanding === 'function') {
          state.studioForm.canEditStudio = await checkCharterEditStanding(
            rpcUrl,
            state.studioForm.corporateCharter,
            state.studioForm.proposer,
            myId
          ).catch(() => state.studioForm.canEditStudio);
        }
        renderStudioReadinessOnly();
      } else if (state.activeCampaign) {
        renderBackersTab(state.activeCampaign);
      }
    },
    onSubnetChanged: async (nextProfile) => {
      if (nextProfile?.rpcUrl) rpcUrl = nextProfile.rpcUrl;
      await refreshAllCampaigns();
    },
  });

  applyUrlPreorderParams();
  bindDomEvents();
  setInterval(tickCountdownDom, 1000);

  const { manifest } = await SlxHfsCache.hydrateWithManifest();
  state.manifest = manifest;

  await refreshAllCampaigns();

  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search || '');
    if (params.has('subnets')) {
      document.getElementById('ksSubnetsBundleSection')?.scrollIntoView({ behavior: 'smooth' });
    } else if (window.location.hash === '#preorder-checkout' || params.has('sku')) {
      document.getElementById('ksRewardsSidebar')?.scrollIntoView({ behavior: 'smooth' });
    }
  }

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
    onRefresh: () => {
      if (!state.studioOpen && !state.busy) refreshAllCampaigns();
    },
    offlineFallbackMs: 8000,
  });
}

boot().catch((err) => {
  console.error('[Crowdfunding Launchpad] boot error:', err);
  showToast(`Boot warning: ${err.message || err}`, 'err');
});
