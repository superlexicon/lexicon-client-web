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
  deployAndLaunchCrowdfundingCampaign,
  pledgeToCrowdfundingCampaign,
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

const BYOR_DEVICES = [
  {
    key: 'dongle',
    skuCode: 1,
    name: 'Dual-RF USB Dongle',
    unitPrice: 198,
    maxUnits: 2000,
    soldUnits: 412,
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
    soldUnits: 126,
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
    soldUnits: 184,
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
    soldUnits: 64,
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

  const baseCommitted = skus.reduce((acc, s) => acc + s.soldUnits * s.unitPrice, 0); // $538,576
  const baseGoal = 250_000;

  return {
    crowdfundingAddr: FLAGSHIP_ADDR,
    isFlagshipShowcase: true,
    label: 'Superlexicon Pte. Ltd. — BYOR Radio Hardware & Subnets',
    companyName: 'Superlexicon Pte. Ltd.',
    category: 'Radio & Mesh',
    location: 'Singapore',
    heroImage: BYOR_DEVICES[0].img,
    devices: BYOR_DEVICES,
    subtitle:
      'Four single-SKU Semtech LR2021 radio form factors — order individual units or save 10%–20% with a custom multi-device Subnets & Repeater package.',
    headBlock: 34_750,
    blocksLeft: 43_200,
    bankMeta: { bankLedger: pusdAddr, scale: 10_000, symbol: 'PUSD' },
    summary: {
      state: 2, // LIVE
      mode: 3, // MULTI_TIER_GROWTH_BUDGET
      title: 'BYOR — Sovereign Radio Hardware & Turnkey Subnets',
      baseTarget: baseGoal,
      totalCommitted: baseCommitted,
      totalEscrowedOnChain: Math.round(baseCommitted * 0.64),
      totalPreauthOracle: Math.round(baseCommitted * 0.36),
      totalCapturedOracle: 0,
      pledgeCount: 518,
      activatedAtBlock: 12_000,
      deadlineBlock: 77_950,
      durationBlocks: 65_950,
      progressPct: (baseCommitted / baseGoal) * 100,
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
        unlocked: true,
        unlockedAtBlock: 18_420,
        title: 'Wave 1 Dual-RF USB Dongle Mass Tooling & Wio-LR2021 Reels',
        ifrsMeta: { code: '1200-MOQ', ifrsAccount: '1200 Inventory & Tooling (IAS 2)' },
      },
      {
        tierIndex: 1,
        threshold: 500_000,
        budgetAllocation: 210_000,
        unlocked: true,
        unlockedAtBlock: 31_105,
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
    recentPledges: [
      {
        pledgeId: 518,
        backer: ZERO_ADDR,
        whoOverride: '2-Subnet Bridge Bundle (6× Dongle + 1× Station Pro · 15% Off)',
        skuIndex: 3,
        quantity: 1,
        amount: 2445,
        rail: 1,
        status: 1,
      },
      {
        pledgeId: 517,
        backer: ZERO_ADDR,
        whoOverride: '1-Subnet Starter Pack (4× Dual-RF USB Dongle · 10% Off)',
        skuIndex: 0,
        quantity: 4,
        amount: 713,
        rail: 2,
        status: 2,
      },
      {
        pledgeId: 516,
        backer: ZERO_ADDR,
        whoOverride: 'Multi-Radio Slate Pro (Mobile Roamer)',
        skuIndex: 2,
        quantity: 1,
        amount: 1288,
        rail: 1,
        status: 1,
      },
    ],
    boardAuth: { addr: charterAddr, status: 2, accumulatedWeight: 1, requiredWeight: 1 },
  };
}

const state = {
  manifest: null,
  campaigns: [],
  activeAddr: '',
  activeCampaign: null,
  heroDeviceIdx: 0,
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
          <button type="button" class="ks-cta-back" id="btnBackSubnetBundle">
            ⚡ Back ${b.subnets}-Subnet Bundle (${fmtUsd(q.finalUsd)})
          </button>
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
  const title = escHtml(s.title || camp.label);
  const sub = escHtml(
    camp.subtitle ||
      `${camp.companyName} is launching ${s.title} via a Board-ratified pre-order campaign on Subnet 1.`
  );
  const modeMeta = CROWDFUNDING_MODE_META[s.mode] || CROWDFUNDING_MODE_META[2];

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
      Bound to <strong>${co}</strong>'s statutory <code>CorporateCharter</code> (<code>${shortAddr(
        s.corporateCharter
      )}</code>) and double-entry <code>AccountingLedger</code> (<code>${shortAddr(
        s.accountingLedger
      )}</code>), with <strong>50% of earned hardware margin</strong> dedicated to open-source Lexicon &amp; Halt-Free Subroutine R&amp;D.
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
        <span>Fulfillment Hub</span>
        <strong>Singapore Changi FTZ (3 Waves)</strong>
      </div>
    </div>

    <h4>Hardware Lineup &amp; Batch Allocations</h4>
    <ul>${skuBullets}</ul>

    <h4>Production Milestones &amp; Ring-Fenced IFRS Budget</h4>
    <ul>${tierBullets}</ul>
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
    state.heroDeviceIdx = 0;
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
  if (!sel) return;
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
    collapseBtn.textContent = state.discoverOpen ? 'Hide Grid ▲' : 'Browse All Campaigns ▼';
  }
  grid.style.display = state.discoverOpen ? 'grid' : 'none';

  const filtered = getFilteredCampaigns();
  if (!filtered.length) {
    grid.innerHTML = `
      <div style="grid-column:1/-1;padding:22px;background:var(--ks-card);border:1px solid var(--ks-border);border-radius:10px;text-align:center;color:var(--ks-ink-muted);">
        No corporate campaigns match this filter. Click <strong>Discover All</strong> or <strong>+ Start a project</strong> to launch a new corporate campaign!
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
    } else {
      thumbsWrap.hidden = true;
    }
  }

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
          )}.`;
    backBtn.textContent = 'Awaiting Board Enactment';
  } else if (s.state === CROWDFUNDING_STATE.SETTLED_SUCCEEDED) {
    pendBox.hidden = true;
    backBtn.textContent = 'Campaign Funded & Settled';
  } else {
    pendBox.hidden = true;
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
          <div class="ks-reward-top">
            ${sku.img ? `<img class="ks-reward-thumb" src="${escHtml(sku.img)}" alt="${escHtml(sku.name)}" />` : ''}
            <div>
              <div class="ks-reward-price">Pledge ${fmtUsd(sku.unitPrice)}</div>
              <div class="ks-reward-name">${escHtml(sku.name)}</div>
            </div>
          </div>
          <div class="ks-reward-desc">
            ${escHtml(
              sku.shortDesc ||
                `Includes 1× ${sku.name} from ${camp.companyName} with serialized warranty & on-chain pre-order receipt.`
            )}
          </div>

          <div class="ks-reward-meta-grid">
            <div>
              DELIVERY
              <strong>${escHtml(sku.wave || 'Batch Wave 1')}</strong>
            </div>
            <div>
              ROLE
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
              !isSel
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
                      />
                    </div>
                    <div>
                      <label class="ks-field-label">Shipping Hub</label>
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
      state.heroDeviceIdx = state.selectedSkuIdx;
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
  const camp = state.activeCampaign;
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

async function reloadSingleCampaign(addr) {
  if (addr === FLAGSHIP_ADDR) {
    renderAll();
    return;
  }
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
    else state.campaigns.push(fresh);
    if (state.activeAddr === fresh.crowdfundingAddr) {
      state.activeCampaign = fresh;
    }
    renderAll();
  }
}

async function refreshAllCampaigns(preferAddr = '') {
  const existingFlagship =
    state.campaigns.find((c) => c.isFlagshipShowcase) ||
    createFlagshipShowcaseCampaign(state.manifest);

  const onChainList = await discoverCrowdfundingCampaigns({
    rpcUrl,
    registryAddr: state.manifest?.hfsRegistry || null,
  }).catch(() => []);

  state.campaigns = [existingFlagship, ...onChainList];
  const urlAddr = preferAddr || getUrlHfsParam() || state.activeAddr;
  const target =
    state.campaigns.find((c) => c.crowdfundingAddr === String(urlAddr).toLowerCase()) ||
    state.campaigns[0];

  state.activeAddr = target.crowdfundingAddr;
  state.activeCampaign = target;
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
    state.discoverOpen = !state.discoverOpen;
    renderDiscoverGrid();
  });

  document.getElementById('btnCollapseDiscover')?.addEventListener('click', () => {
    state.discoverOpen = !state.discoverOpen;
    renderDiscoverGrid();
  });

  document.getElementById('btnRefreshCampaigns')?.addEventListener('click', async () => {
    await refreshAllCampaigns(state.activeAddr);
    showToast(`Refreshed ${state.campaigns.length} campaigns on Subnet 1.`, 'ok');
  });

  document.getElementById('btnTopUpPusd')?.addEventListener('click', () => handleTopUpDemoPusd());

  document.getElementById('btnHeroBackProject')?.addEventListener('click', () => {
    const targetEl = state.activeCampaign?.isFlagshipShowcase
      ? document.getElementById('ksSubnetsBundleSection')
      : document.getElementById('ksRewardsSidebar');
    targetEl?.scrollIntoView({ behavior: 'smooth' });
  });

  document.getElementById('btnSwitchNextCompany')?.addEventListener('click', () => {
    if (state.campaigns.length < 2) {
      openLaunchModal();
      return;
    }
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

  // Device Specs Modal
  document.getElementById('btnCloseSpecsModal')?.addEventListener('click', () => {
    document.getElementById('ksDeviceSpecsModal').hidden = true;
  });
  document.getElementById('ksDeviceSpecsModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'ksDeviceSpecsModal') e.currentTarget.hidden = true;
  });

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
    subtitle: 'Charter-Backed Hardware & Multi-Company Crowdfunding',
    onWalletChanged: () => {
      refreshWalletPusdBalance();
      if (state.activeCampaign) renderBackersTab(state.activeCampaign);
    },
    onSubnetChanged: async (nextProfile) => {
      if (nextProfile?.rpcUrl) rpcUrl = nextProfile.rpcUrl;
      await refreshAllCampaigns();
    },
  });

  applyUrlPreorderParams();
  bindDomEvents();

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
    onRefresh: () => refreshAllCampaigns(),
    offlineFallbackMs: 8000,
  });
}

boot().catch((err) => {
  console.error('[Crowdfunding Launchpad] boot error:', err);
  showToast(`Boot warning: ${err.message || err}`, 'err');
});
