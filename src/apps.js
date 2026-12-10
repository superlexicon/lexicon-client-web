/**
 * SuperLexicon App Store & Zero-Infrastructure Directory (`src/apps.js`)
 *
 * Showcases and runs all 12 converted SuperLexicon flagship HFS apps + community zero-trust
 * sandboxed apps from `gzip`-compressed, `keccak256`-verified UI bundles (`app_store.wasm`)—with
 * zero backend servers, zero databases, and zero EC2 instances.
 */

import {
  SlxWalletManager,
  SlxClient,
  getDefaultNodeWsUrl,
  shortHex,
  keccak256Hex,
  ZERO_ADDR,
  ZERO_BYTES32,
  APP_CATEGORIES,
  resolveAppCategory,
  APP_EXEC_MODE,
  HFS_ASSOC_STATUS,
  AppStoreClient,
  SlxUiBundleCache,
  SlxPersonalAppContainer,
  normalizeDynamicAppRoute,
  cacheCatalogManifestLocal,
  compressAppUiBundle,
  inspectUploadedUiArchive,
  loadLocalPublishedApps,
  buildSandboxedIframeSrcdoc,
  attachSandboxedAppBridge,
  isConfusableSuperlexiconName,
  isRetiredApp,
} from '@superlexicon/sdk';
import {
  mountSlxUnifiedHeader,
  openSlxUseCaseDescription,
  USECASE_DESCRIPTIONS,
} from '@superlexicon/sdk/ui';
import { loadGenesisAppCatalog, resolveEffectiveAppMeta } from './app-host-runtime.js';

const wallet = new SlxWalletManager();
const rpcUrl = getDefaultNodeWsUrl();
const client = new SlxClient(rpcUrl);
const storeClient = new AppStoreClient({ rpcUrl });

mountSlxUnifiedHeader({
  mountContainer: document.getElementById('slxUnifiedHeaderMount'),
  activeAppId: 'apps',
  wallet,
  client,
  title: 'On-Chain App Directory',
  subtitle: 'Retrieve, Verify & Cache UI Archives Directly from Validator Nodes (0x0101)',
});

// Slide 5 Dotted-Line Category Box Configuration (Exact 1 -> 7 Sequence & Symmetrical Bento Spans)
const S5_CATEGORY_BOXES = [
  {
    id: 1,
    title: 'Personal',
    spanXl: 12,
    colsXl: 4,
    spanMd: 12,
    colsMd: 2,
    dot: '#38bdf8',
    border: 'rgba(56, 189, 248, 0.74)',
    bg: 'rgba(14, 165, 233, 0.055)',
    halo: 'rgba(56, 189, 248, 0.11)',
    pillBg: '#071a2e',
    text: '#e0f2fe',
  },
  {
    id: 2,
    title: 'Corporate',
    spanXl: 6,
    colsXl: 2,
    spanMd: 6,
    colsMd: 1,
    dot: '#34d399',
    border: 'rgba(52, 211, 153, 0.72)',
    bg: 'rgba(16, 185, 129, 0.055)',
    halo: 'rgba(52, 211, 153, 0.11)',
    pillBg: '#05231c',
    text: '#d1fae5',
  },
  {
    id: 3,
    title: 'E-commerce',
    spanXl: 6,
    colsXl: 2,
    spanMd: 6,
    colsMd: 1,
    dot: '#fbbf24',
    border: 'rgba(251, 191, 36, 0.72)',
    bg: 'rgba(245, 158, 11, 0.055)',
    halo: 'rgba(251, 191, 36, 0.11)',
    pillBg: '#231705',
    text: '#fef3c7',
  },
  {
    id: 4,
    title: 'Secondary Markets',
    spanXl: 9,
    colsXl: 3,
    spanMd: 12,
    colsMd: 3,
    dot: '#a78bfa',
    border: 'rgba(167, 139, 250, 0.74)',
    bg: 'rgba(139, 92, 246, 0.055)',
    halo: 'rgba(167, 139, 250, 0.11)',
    pillBg: '#171030',
    text: '#ede9fe',
  },
  {
    id: 5,
    title: 'External Systems',
    spanXl: 3,
    colsXl: 1,
    spanMd: 6,
    colsMd: 1,
    dot: '#60a5fa',
    border: 'rgba(96, 165, 250, 0.74)',
    bg: 'rgba(37, 99, 235, 0.06)',
    halo: 'rgba(96, 165, 250, 0.12)',
    pillBg: '#0a1834',
    text: '#dbeafe',
  },
  {
    id: 6,
    title: 'Software Engineer',
    spanXl: 12,
    colsXl: 2,
    spanMd: 6,
    colsMd: 1,
    dot: '#2dd4bf',
    border: 'rgba(45, 212, 191, 0.72)',
    bg: 'rgba(20, 184, 166, 0.055)',
    halo: 'rgba(45, 212, 191, 0.11)',
    pillBg: '#062325',
    text: '#ccfbf1',
  },
  {
    id: 7,
    title: 'Games',
    spanXl: 12,
    colsXl: 3,
    spanMd: 12,
    colsMd: 2,
    dot: '#fb7185',
    border: 'rgba(251, 113, 133, 0.72)',
    bg: 'rgba(244, 63, 94, 0.055)',
    halo: 'rgba(251, 113, 133, 0.11)',
    pillBg: '#260b17',
    text: '#ffe4e6',
  },
];

// Slide 5 Canonical App Display Metadata & Ordering
const S5_APP_PRESETS = [
  { slug: 'persona',            short: 'Persona',        cat: 1, glow: 'rgba(56,189,248,0.55)',  grad: 'linear-gradient(145deg, #38bdf8 0%, #0ea5e9 50%, #0f766e 100%)', pitch: 'Keypairs & devices, master key recovery, HFS contract whitelisting & live HFS associations.' },
  { slug: 'telephony',          short: 'LexiComm',       cat: 1, glow: 'rgba(56,189,248,0.55)',  grad: 'linear-gradient(145deg, #38bdf8 0%, #2563eb 55%, #4f46e5 100%)', pitch: 'Social network graph, communications groups, direct messages, audio/video calls & live broadcast.' },
  { slug: 'vault',              short: 'Dataroom',       cat: 1, glow: 'rgba(168,85,247,0.55)',  grad: 'linear-gradient(145deg, #a855f7 0%, #6366f1 52%, #1e1b4b 100%)', pitch: 'Post-quantum encrypted files, ZIP archives & charter-gated diligence data rooms.' },
  { slug: 'ballot',             short: 'SecretVote',     cat: 1, glow: 'rgba(45,212,191,0.55)',  grad: 'linear-gradient(145deg, #2dd4bf 0%, #0d9488 58%, #115e59 100%)', pitch: 'Private verifiable elections tallied homomorphically without opening individual votes.' },
  { slug: 'charter',            short: 'Charter',        cat: 2, glow: 'rgba(129,140,248,0.55)', grad: 'linear-gradient(145deg, #818cf8 0%, #4f46e5 58%, #312e81 100%)', pitch: 'Digital company constitution, board quorums, share classes & multi-signature approvals.' },
  { slug: 'accounting',         short: 'IFRS Books',     cat: 2, glow: 'rgba(52,211,153,0.55)',  grad: 'linear-gradient(145deg, #34d399 0%, #059669 55%, #0f766e 100%)', pitch: 'Automated double-entry IAS/IFRS financial statements & zero-knowledge payroll.' },
  { slug: 'commerce',           short: 'Storefront',     cat: 3, glow: 'rgba(251,191,36,0.55)',  grad: 'linear-gradient(145deg, #fbbf24 0%, #d97706 58%, #9a3412 100%)', pitch: 'Retail & B2B product catalog with live stock counts and instant atomic checkout.' },
  { slug: 'crowdfunding',       short: 'Launchpad',      cat: 3, glow: 'rgba(251,113,133,0.55)', grad: 'linear-gradient(145deg, #fb7185 0%, #e11d48 58%, #9f1239 100%)', pitch: 'Milestone-gated hardware & project pre-order vault governed by company charters.' },
  { slug: 'dex',                short: 'dCLOB DEX',      cat: 4, glow: 'rgba(167,139,250,0.55)', grad: 'linear-gradient(145deg, #a78bfa 0%, #7c3aed 56%, #4c1d95 100%)', pitch: 'Zero-MEV Central Limit Order Book with uniform clearing & circuit breakers.' },
  { slug: 'weather-insurance',  short: 'WeatherShield',  cat: 4, glow: 'rgba(14,165,233,0.55)',  grad: 'linear-gradient(145deg, #0ea5e9 0%, #0284c7 48%, #0f766e 100%)', pitch: 'Parametric storm, rain & catastrophe protection with on-device TinyML payouts.' },
  { slug: 'rides',              short: 'TransitDEX',     cat: 4, glow: 'rgba(251,191,36,0.52)',  grad: 'linear-gradient(145deg, #fbbf24 0%, #059669 55%, #064e3b 100%)', pitch: 'Zero-commission peer-to-peer ride matching & zone mobility futures.' },
  { slug: 'super-oracle',       short: 'SuperOracle',    cat: 5, glow: 'rgba(56,189,248,0.55)',  grad: 'linear-gradient(145deg, #38bdf8 0%, #2563eb 50%, #3730a3 100%)', pitch: '21-domain BFT market, weather, aviation, shipping & banking truth explorer.' },
  { slug: 'hfs-ide',            short: 'HFS Studio',     cat: 6, glow: 'rgba(56,189,248,0.55)',  grad: 'linear-gradient(145deg, #38bdf8 0%, #0284c7 52%, #4f46e5 100%)', pitch: 'Browser-based #![no_std] Rust HFS IDE, UI bundler & AI copilot.' },
  { slug: 'code-auditor',       short: 'Code Auditor',   cat: 6, glow: 'rgba(52,211,153,0.55)',  grad: 'linear-gradient(145deg, #10b981 0%, #0d9488 52%, #1e3a8a 100%)', pitch: 'Verify HFS bytecode hashes, custody permissions & game fairness before engaging.' },
  { slug: 'lexi-world-cup',     short: 'World Cup',      cat: 7, glow: 'rgba(16,185,129,0.55)',  grad: 'linear-gradient(145deg, #10b981 0%, #059669 48%, #d97706 100%)', pitch: 'Live 31-match World Cup pitch simulator & P2P tournament prediction pool.' },
  { slug: 'battleship',         short: 'Phantom Fleet',  cat: 7, glow: 'rgba(56,189,248,0.55)',  grad: 'linear-gradient(145deg, #38bdf8 0%, #0369a1 54%, #0f172a 100%)', pitch: 'Real-time 100-player deterministic naval tactics & radar fog-of-war arena.' },
  { slug: 'cipher-noir',        short: 'Cipher Noir',    cat: 7, glow: 'rgba(192,132,252,0.55)', grad: 'linear-gradient(145deg, #c084fc 0%, #7e22ce 55%, #1e1b4b 100%)', pitch: 'Arbiter-free mental poker & zero-knowledge espionage deduction mystery.' },
  { slug: 'hegemony',           short: 'Hegemony',       cat: 7, glow: 'rgba(244,63,94,0.55)',   grad: 'linear-gradient(145deg, #f43f5e 0%, #be123c 55%, #4c0519 100%)', pitch: 'Simultaneous commit-reveal grand strategy & cross-confederation diplomacy.' },
  { slug: 'lottery',            short: 'Quantum 4D',     cat: 7, glow: 'rgba(251,146,60,0.55)',  grad: 'linear-gradient(145deg, #fbbf24 0%, #f97316 58%, #c2410c 100%)', pitch: 'Provably fair 4D jackpot sweeps powered by unriggable Threshold-VRF randomness.' },
  { slug: 'volatile-voles',     short: 'Volatile Voles', cat: 7, glow: 'rgba(251,146,60,0.55)',  grad: 'linear-gradient(145deg, #fb923c 0%, #e11d48 55%, #881337 100%)', pitch: '2–5 player chaotic creature-collection & out-of-turn sabotage card game.' },
  { slug: 'jones',              short: 'Jones Life',     cat: 7, glow: 'rgba(250,204,21,0.52)',  grad: 'linear-gradient(145deg, #fde047 0%, #f59e0b 52%, #0284c7 100%)', pitch: '1–4 player cyberpunk career, university & 12-venue town economy life simulator.' },
  { slug: 'haltfree-ecosystem', short: 'EcoSim',         cat: 7, glow: 'rgba(52,211,153,0.55)',  grad: 'linear-gradient(145deg, #34d399 0%, #10b981 52%, #0369a1 100%)', pitch: 'Turn-based permaculture & nature balance simulator running 100% on-chain.' },
  { slug: 'swarm-mesh',         short: 'SwarmMesh',      cat: 7, glow: 'rgba(56,189,248,0.55)',  grad: 'linear-gradient(145deg, #38bdf8 0%, #0284c7 48%, #7c3aed 100%)', pitch: 'Autonomous drone swarm area search, BFT relay quorum & multi-angle decoy filtering.' },
];

const S5_PRESET_BY_SLUG = Object.fromEntries(S5_APP_PRESETS.map((p, idx) => [p.slug, { ...p, order: idx }]));

// Slide 5 Bespoke Animated SVG Artworks (viewBox="0 0 64 64")
const S5_ANIM_ICONS = {
  'code-auditor':
    '<path d="M32 10 L49 17 V31 C49 43, 41 51, 32 55 C23 51, 15 43, 15 31 V17 Z" fill="rgba(255,255,255,0.18)" stroke="#ffffff" stroke-width="2.5" stroke-linejoin="round"/>' +
    '<circle cx="31" cy="30" r="9.5" fill="none" stroke="rgba(110,231,183,0.7)" stroke-width="2" class="s5-a-ring"/>' +
    '<path d="M26 30.5 L30.2 34.8 L38.5 25.5" fill="none" stroke="#fde047" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" class="s5-a-breath"/>' +
    '<line x1="39" y1="38" x2="46" y2="45" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"/>',
  persona:
    '<rect x="11" y="15" width="42" height="34" rx="7" fill="rgba(255,255,255,0.18)" stroke="#ffffff" stroke-width="2.5"/>' +
    '<circle cx="24" cy="28" r="9.5" fill="none" stroke="rgba(125,211,252,0.55)" stroke-width="1.8" class="s5-a-ring"/>' +
    '<circle cx="24" cy="26.5" r="4.8" fill="#ffffff" class="s5-a-breath"/>' +
    '<path d="M16.5 40.5 C 17.5 35, 30.5 35, 31.5 40.5" fill="rgba(255,255,255,0.28)" stroke="#ffffff" stroke-width="2.3" stroke-linecap="round"/>' +
    '<line x1="37" y1="24" x2="47" y2="24" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>' +
    '<line x1="37" y1="31" x2="45" y2="31" stroke="rgba(255,255,255,0.75)" stroke-width="2.4" stroke-linecap="round"/>' +
    '<circle cx="43.5" cy="39.5" r="4.5" fill="#fde047" stroke="#ffffff" stroke-width="1.8" class="s5-a-flash"/>',
  telephony:
    '<circle cx="32" cy="32" r="20" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="2" class="s5-a-ring"/>' +
    '<circle cx="32" cy="32" r="20" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="2" class="s5-a-ring2"/>' +
    '<path d="M18 22 H46 a4 4 0 0 1 4 4 V38 a4 4 0 0 1 -4 4 H28 L20 48 V42 H18 a4 4 0 0 1 -4 -4 V26 a4 4 0 0 1 4 -4 Z" fill="rgba(255,255,255,0.22)" stroke="#ffffff" stroke-width="2.6" stroke-linejoin="round" class="s5-a-bob"/>' +
    '<circle cx="25" cy="32" r="2.2" fill="#ffffff"/><circle cx="32" cy="32" r="2.2" fill="#7dd3fc"/><circle cx="39" cy="32" r="2.2" fill="#ffffff"/>',
  accounting:
    '<rect x="13" y="14" width="38" height="36" rx="6" fill="rgba(255,255,255,0.16)" stroke="#ffffff" stroke-width="2.5"/>' +
    '<line x1="32" y1="15" x2="32" y2="49" stroke="rgba(255,255,255,0.45)" stroke-width="2"/>' +
    '<rect x="19" y="26" width="7" height="17" rx="2" fill="#a7f3d0" class="s5-a-bar1"/>' +
    '<rect x="38" y="22" width="7" height="21" rx="2" fill="#fde68a" class="s5-a-bar2"/>' +
    '<circle cx="32" cy="18" r="5.5" fill="#10b981" stroke="#ffffff" stroke-width="2" class="s5-a-breath"/>',
  charter:
    '<polygon points="32,12 13,23 51,23" fill="rgba(255,255,255,0.24)" stroke="#ffffff" stroke-width="2.5" stroke-linejoin="round"/>' +
    '<line x1="20" y1="24" x2="20" y2="44" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>' +
    '<line x1="32" y1="24" x2="32" y2="44" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>' +
    '<line x1="44" y1="24" x2="44" y2="44" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>' +
    '<line x1="14" y1="47" x2="50" y2="47" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>' +
    '<circle cx="32" cy="18.5" r="3" fill="#fde047" class="s5-a-flash"/>',
  vault:
    '<rect x="13" y="13" width="38" height="38" rx="9" fill="rgba(255,255,255,0.14)" stroke="#ffffff" stroke-width="2.5"/>' +
    '<g class="s5-a-spin">' +
      '<circle cx="32" cy="32" r="11" fill="none" stroke="#e9d5ff" stroke-width="2.6"/>' +
      '<line x1="32" y1="18" x2="32" y2="46" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/>' +
      '<line x1="18" y1="32" x2="46" y2="32" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/>' +
      '<circle cx="32" cy="32" r="4" fill="#0f172a" stroke="#ffffff" stroke-width="2.2"/>' +
    '</g>',
  ballot:
    '<g class="s5-a-drop">' +
      '<rect x="23" y="12" width="18" height="15" rx="2.5" fill="#ffffff" stroke="#ccfbf1" stroke-width="1.5"/>' +
      '<path d="M27.5 19.5 l3 3 l6 -6" fill="none" stroke="#0f766e" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</g>' +
    '<rect x="14" y="29" width="36" height="21" rx="5" fill="rgba(15,23,42,0.45)" stroke="#ffffff" stroke-width="2.5"/>' +
    '<line x1="20" y1="29" x2="44" y2="29" stroke="#99f6e4" stroke-width="3.6" stroke-linecap="round"/>',
  dex:
    '<line x1="12" y1="33" x2="52" y2="33" stroke="rgba(255,255,255,0.35)" stroke-width="1.6" stroke-dasharray="3,3"/>' +
    '<g class="s5-a-bar1">' +
      '<line x1="20" y1="16" x2="20" y2="46" stroke="#6ee7b7" stroke-width="2.2"/>' +
      '<rect x="16" y="22" width="8" height="16" rx="2" fill="#34d399" stroke="#ffffff" stroke-width="1.5"/>' +
    '</g>' +
    '<g class="s5-a-bar2">' +
      '<line x1="32" y1="18" x2="32" y2="48" stroke="#fda4af" stroke-width="2.2"/>' +
      '<rect x="28" y="26" width="8" height="14" rx="2" fill="#fb7185" stroke="#ffffff" stroke-width="1.5"/>' +
    '</g>' +
    '<g class="s5-a-bar1">' +
      '<line x1="44" y1="13" x2="44" y2="43" stroke="#6ee7b7" stroke-width="2.2"/>' +
      '<rect x="40" y="18" width="8" height="18" rx="2" fill="#34d399" stroke="#ffffff" stroke-width="1.5"/>' +
    '</g>',
  rides:
    '<path d="M14 44 C 22 44, 24 20, 34 20 C 44 20, 44 38, 50 38" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="3" stroke-dasharray="4,4" stroke-linecap="round"/>' +
    '<circle cx="14" cy="44" r="4" fill="#fde047" stroke="#ffffff" stroke-width="1.8"/>' +
    '<circle cx="50" cy="38" r="4" fill="#6ee7b7" stroke="#ffffff" stroke-width="1.8"/>' +
    '<g class="s5-a-glide">' +
      '<rect x="23" y="24" width="18" height="11" rx="4" fill="#ffffff"/>' +
      '<circle cx="27.5" cy="36" r="2.6" fill="#0f172a" stroke="#fde047" stroke-width="1.5"/>' +
      '<circle cx="36.5" cy="36" r="2.6" fill="#0f172a" stroke="#fde047" stroke-width="1.5"/>' +
    '</g>',
  'weather-insurance':
    '<path d="M14 31 a18 18 0 0 1 36 0 Z" fill="rgba(255,255,255,0.26)" stroke="#ffffff" stroke-width="2.6" stroke-linejoin="round" class="s5-a-bob"/>' +
    '<path d="M32 31 v13 a4.5 4.5 0 0 1 -9 0" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>' +
    '<polygon points="36,34 30,44 36,44 33,53 42,41 36,41" fill="#fde047" class="s5-a-flash"/>',
  'super-oracle':
    '<circle cx="32" cy="32" r="10" fill="rgba(255,255,255,0.25)" stroke="#ffffff" stroke-width="2.4"/>' +
    '<ellipse cx="32" cy="32" rx="10" ry="4.5" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="1.5"/>' +
    '<circle cx="32" cy="32" r="19" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="1.8" stroke-dasharray="4,4"/>' +
    '<g class="s5-a-spin">' +
      '<circle cx="32" cy="13" r="4" fill="#fde047" stroke="#ffffff" stroke-width="1.8"/>' +
      '<circle cx="32" cy="51" r="3" fill="#7dd3fc" stroke="#ffffff" stroke-width="1.5"/>' +
    '</g>',
  commerce:
    '<g class="s5-a-bob">' +
      '<rect x="16" y="23" width="32" height="26" rx="5" fill="rgba(255,255,255,0.24)" stroke="#ffffff" stroke-width="2.6"/>' +
      '<path d="M24 23 V18 a8 8 0 0 1 16 0 V23" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>' +
      '<path d="M27 35 l3.5 3.5 l7 -7" fill="none" stroke="#fef08a" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</g>',
  crowdfunding:
    '<g class="s5-a-bob">' +
      '<path d="M32 12 C 40 20, 41 32, 38 40 H26 C 23 32, 24 20, 32 12 Z" fill="#ffffff"/>' +
      '<path d="M26 33 L19 40 L26 40 Z M38 33 L45 40 L38 40 Z" fill="#fecdd3"/>' +
      '<circle cx="32" cy="26" r="3.5" fill="#e11d48"/>' +
      '<polygon points="28,41 32,52 36,41" fill="#fde047" class="s5-a-flash"/>' +
    '</g>',
  'lexi-world-cup':
    '<rect x="12" y="16" width="40" height="32" rx="5" fill="rgba(255,255,255,0.15)" stroke="#ffffff" stroke-width="2.4"/>' +
    '<line x1="32" y1="16" x2="32" y2="48" stroke="rgba(255,255,255,0.65)" stroke-width="2"/>' +
    '<circle cx="32" cy="32" r="7" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="2"/>' +
    '<circle cx="32" cy="32" r="4.2" fill="#fde047" stroke="#ffffff" stroke-width="1.8" class="s5-a-glide"/>',
  battleship:
    '<circle cx="32" cy="32" r="19" fill="rgba(4,12,28,0.45)" stroke="#ffffff" stroke-width="2.4"/>' +
    '<line x1="13" y1="32" x2="51" y2="32" stroke="rgba(255,255,255,0.28)" stroke-width="1.4"/>' +
    '<line x1="32" y1="13" x2="32" y2="51" stroke="rgba(255,255,255,0.28)" stroke-width="1.4"/>' +
    '<g class="s5-a-spin">' +
      '<path d="M32 32 L32 14 A18 18 0 0 1 48 24 Z" fill="rgba(125,211,252,0.48)"/>' +
      '<line x1="32" y1="32" x2="32" y2="14" stroke="#7dd3fc" stroke-width="2.4"/>' +
    '</g>' +
    '<circle cx="40" cy="24" r="2.6" fill="#fde047" class="s5-a-flash"/>',
  'cipher-noir':
    '<rect x="16" y="13" width="24" height="34" rx="4" fill="rgba(255,255,255,0.18)" stroke="#ffffff" stroke-width="2.3"/>' +
    '<polygon points="28,23 33,30 28,37 23,30" fill="#fde047" class="s5-a-flash"/>' +
    '<g class="s5-a-glide">' +
      '<circle cx="38" cy="36" r="9.5" fill="rgba(15,23,42,0.65)" stroke="#f3e8ff" stroke-width="2.6"/>' +
      '<line x1="45" y1="43" x2="51" y2="49" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>' +
    '</g>',
  hegemony:
    '<polygon points="32,12 41,17 41,27 32,32 23,27 23,17" fill="rgba(255,255,255,0.28)" stroke="#ffffff" stroke-width="2.2" class="s5-a-breath"/>' +
    '<polygon points="22,29 31,34 31,44 22,49 13,44 13,34" fill="rgba(254,205,211,0.22)" stroke="#ffffff" stroke-width="2.2"/>' +
    '<polygon points="42,29 51,34 51,44 42,49 33,44 33,34" fill="rgba(253,224,71,0.28)" stroke="#fde047" stroke-width="2.2" class="s5-a-flash"/>',
  lottery:
    '<rect x="11" y="20" width="42" height="24" rx="6" fill="rgba(15,23,42,0.38)" stroke="#ffffff" stroke-width="2.4"/>' +
    '<circle cx="20" cy="32" r="4" fill="#fef08a" class="s5-a-flash"/>' +
    '<circle cx="32" cy="32" r="4" fill="#ffffff" class="s5-a-breath"/>' +
    '<circle cx="44" cy="32" r="4" fill="#fef08a" class="s5-a-flash"/>' +
    '<path d="M27 14 L32 10 L37 14" fill="none" stroke="#fef08a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  'volatile-voles':
    '<g class="s5-a-bob">' +
      '<circle cx="21" cy="21" r="6" fill="rgba(255,255,255,0.28)" stroke="#ffffff" stroke-width="2.2"/>' +
      '<circle cx="43" cy="21" r="6" fill="rgba(255,255,255,0.28)" stroke="#ffffff" stroke-width="2.2"/>' +
      '<circle cx="32" cy="34" r="14" fill="rgba(255,255,255,0.24)" stroke="#ffffff" stroke-width="2.5"/>' +
      '<circle cx="27" cy="31" r="2.2" fill="#ffffff"/><circle cx="37" cy="31" r="2.2" fill="#ffffff"/>' +
      '<polygon points="30,36 34,36 32,39" fill="#fde047"/>' +
    '</g>',
  jones:
    '<rect x="14" y="26" width="11" height="24" rx="2" fill="rgba(255,255,255,0.22)" stroke="#ffffff" stroke-width="2"/>' +
    '<rect x="27" y="15" width="12" height="35" rx="2" fill="rgba(15,23,42,0.42)" stroke="#ffffff" stroke-width="2.2"/>' +
    '<rect x="41" y="22" width="10" height="28" rx="2" fill="rgba(255,255,255,0.22)" stroke="#ffffff" stroke-width="2"/>' +
    '<polygon points="34,19 29,29 34,29 31,39 38,27 33,27" fill="#fde047" class="s5-a-flash"/>',
  'haltfree-ecosystem':
    '<circle cx="32" cy="32" r="19" fill="none" stroke="rgba(255,255,255,0.38)" stroke-width="2" stroke-dasharray="6,4" class="s5-a-spin"/>' +
    '<g class="s5-a-swing">' +
      '<path d="M32 45 V24" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>' +
      '<path d="M32 33 C 20 32, 18 20, 29 19 C 33 19, 34 27, 32 33 Z" fill="#bbf7d0" stroke="#ffffff" stroke-width="1.8"/>' +
      '<path d="M32 37 C 44 36, 46 24, 35 23 C 31 23, 30 31, 32 37 Z" fill="#fde68a" stroke="#ffffff" stroke-width="1.8"/>' +
    '</g>',
  'swarm-mesh':
    '<circle cx="32" cy="32" r="20" fill="none" stroke="rgba(255,255,255,0.35)" stroke-width="1.8" stroke-dasharray="4,4" class="s5-a-spin"/>' +
    '<polygon points="32,14 48,42 16,42" fill="none" stroke="rgba(167,243,208,0.65)" stroke-width="1.8"/>' +
    '<circle cx="32" cy="14" r="4.2" fill="#6ee7b7" stroke="#ffffff" stroke-width="1.6"/>' +
    '<circle cx="48" cy="42" r="4.2" fill="#7dd3fc" stroke="#ffffff" stroke-width="1.6"/>' +
    '<circle cx="16" cy="42" r="4.2" fill="#7dd3fc" stroke="#ffffff" stroke-width="1.6"/>' +
    '<circle cx="32" cy="33" r="5" fill="#fde047" stroke="#ffffff" stroke-width="1.8" class="s5-a-flash"/>',
  'hfs-ide':
    '<g class="s5-a-breath">' +
      '<polyline points="23,21 13,32 23,43" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<polyline points="41,21 51,32 41,43" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</g>' +
    '<line x1="35" y1="19" x2="29" y2="45" stroke="#fde047" stroke-width="2.8" stroke-linecap="round" class="s5-a-flash"/>',
  default:
    '<circle cx="32" cy="32" r="17" fill="rgba(255,255,255,0.18)" stroke="#ffffff" stroke-width="2.4" class="s5-a-breath"/>' +
    '<polygon points="32,19 36,28 45,32 36,36 32,45 28,36 19,32 28,28" fill="#fde047" class="s5-a-spin"/>',
};

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getAppDisplayMeta(app) {
  const preset = S5_PRESET_BY_SLUG[app.slug] || null;
  const rawTitle = String(app.title || app.slug || 'App').split(/[—\-]/)[0].trim();
  return {
    shortTitle: preset?.short || rawTitle || app.slug,
    description: preset?.pitch || app.summary || rawTitle,
    grad: preset?.grad || 'linear-gradient(145deg, #38bdf8 0%, #2563eb 55%, #4f46e5 100%)',
    glow: preset?.glow || 'rgba(56, 189, 248, 0.45)',
    iconSvg: S5_ANIM_ICONS[app.slug] || S5_ANIM_ICONS.default,
    order: preset ? preset.order : 1000 + Number(app.appId || 0),
    categoryId: preset?.cat || Number(app.category) || 6,
  };
}

function renderSquircleIconHtml(app, { isInstalled = false, pendingUpd = null, delaySec = 0 } = {}) {
  const dm = getAppDisplayMeta(app);
  const badgeHtml = pendingUpd
    ? `<span class="s5-cache-badge is-update" title="Node update available (v${escHtml(pendingUpd.version || 'new')})">&#8593;</span>`
    : isInstalled
    ? `<span class="s5-cache-badge is-cached" title="Installed &amp; cached locally in browser">&#10003;</span>`
    : '';
  return `
    <div class="s5-icon-wrap" style="--d:${delaySec.toFixed(2)}s;">
      <div class="s5-icon-sq" style="background:${dm.grad};">
        <svg class="s5-icon-svg" viewBox="0 0 64 64" aria-hidden="true">${dm.iconSvg}</svg>
      </div>
      ${badgeHtml}
    </div>
  `;
}

const WASM_LABELS_BY_SLUG = {
  persona: 'identity.wasm + identity_registry.wasm',
  accounting: 'accounting_ledger.wasm + confidential_ledger.wasm',
  charter: 'corporate_charter.wasm + share_capital.wasm',
  dex: 'dex_clob.wasm + asset_ledger.wasm',
  commerce: 'product_ledger.wasm + accounting_ledger.wasm',
  crowdfunding: 'crowdfunding.wasm + accounting_ledger.wasm',
  ballot: 'secret_ballot.wasm',
  social: 'social_charter.wasm + messaging.wasm',
  telephony: 'webrtc_signal.wasm + identity.wasm',
  battleship: 'battleship.wasm',
  'cipher-noir': 'cipher_noir.wasm',
  hegemony: 'hegemony.wasm',
  lottery: 'lottery.wasm + vrf_beacon.wasm',
  'volatile-voles': 'volatile_voles.wasm',
  rides: 'ride_exchange.wasm + identity.wasm',
  jones: 'jones_blockchain.wasm',
  'haltfree-ecosystem': 'haltfree_ecosystem.wasm',
  'hfs-ide': 'rustc -> .wasm + BrowserHfsVm',
  'code-auditor': 'WebAssembly Auditor + HfsRegistry + 0x0101',
};

const state = {
  activeView: 'catalog',
  selectedCategory: 0,
  searchQuery: '',
  storeAddr: '',
  busy: false,
  apps: [],
  installingSlugs: new Set(),
  runningApp: null,
  activeBridge: null,
  uploadedUiBundle: null,
  uploadedWasmBytes: null,
  uploadedWasmName: '',
  uploadedManifestName: '',
};

function showToast(msg, tone = 'info') {
  const el = document.getElementById('asToast');
  if (!el) return;
  el.style.display = 'block';
  if (tone === 'err') {
    el.style.borderColor = 'rgba(244,63,94,0.65)';
    el.style.background = 'rgba(225,29,72,0.2)';
    el.style.color = '#fecdd3';
  } else if (tone === 'ok') {
    el.style.borderColor = 'rgba(52,211,153,0.65)';
    el.style.background = 'rgba(16,185,129,0.2)';
    el.style.color = '#d1fae5';
  } else {
    el.style.borderColor = 'rgba(56,189,248,0.5)';
    el.style.background = 'rgba(14,165,233,0.16)';
    el.style.color = '#e0f2fe';
  }
  el.textContent = msg;
}

function setView(viewName) {
  state.activeView = viewName;
  const tabRunner = document.getElementById('tabRunner');
  if (tabRunner && viewName === 'runner') tabRunner.style.display = 'inline-flex';
  const tabStudio = document.getElementById('tabStudio');
  if (tabStudio && viewName === 'studio') tabStudio.style.display = 'inline-flex';
  document.querySelectorAll('.as-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.getElementById('viewCatalog').style.display = viewName === 'catalog' ? 'flex' : 'none';
  const instEl = document.getElementById('viewInstalled');
  if (instEl) instEl.style.display = viewName === 'installed' ? 'flex' : 'none';
  document.getElementById('viewRunner').style.display = viewName === 'runner' ? 'flex' : 'none';
  document.getElementById('viewStudio').style.display = viewName === 'studio' ? 'block' : 'none';
  if (viewName === 'installed') {
    renderInstalledView();
  }
}

function openCreateNewAppStudio() {
  loadAppIntoStudio('__blank__');
  document.getElementById('viewStudio')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function refreshMergedCatalog() {
  const genesis = await loadGenesisAppCatalog({ forceNetwork: true });
  const bySlug = new Map();
  const bySlugId = new Map();

  for (const g of genesis.apps || []) {
    const copy = { ...g, source: 'genesis-cas' };
    bySlug.set(g.slug, copy);
    if (g.slugId) bySlugId.set(g.slugId.toLowerCase(), copy);
  }

  for (const loc of loadLocalPublishedApps()) {
    const key = String(loc.slug || '').toLowerCase();
    const prev = bySlug.get(key) || {};
    const merged = { ...prev, ...loc };
    if (prev.uiHash && merged.uiHash && prev.uiHash.toLowerCase() !== merged.uiHash.toLowerCase()) {
      merged.bundleUrl = '';
    }
    bySlug.set(key, merged);
    if (merged.slugId) bySlugId.set(merged.slugId.toLowerCase(), merged);
  }

  const storeAddr = await storeClient.resolveStoreAddress();
  state.storeAddr = storeAddr;
  if (storeAddr) {
    const onChainItems = await storeClient.fetchOnChainApps();
    for (const oc of onChainItems) {
      const existing = bySlugId.get(oc.slugId.toLowerCase());
      if (existing) {
        const uiChanged = existing.uiHash?.toLowerCase() !== oc.uiHash.toLowerCase();
        Object.assign(existing, {
          appId: oc.appId,
          title: oc.title || existing.title,
          summary: oc.summary || existing.summary,
          icon: oc.icon || existing.icon,
          version: oc.version || existing.version,
          category: oc.category || existing.category,
          uiHash: oc.uiHash,
          wasmCodeHash: oc.wasmCodeHash !== ZERO_BYTES32 ? oc.wasmCodeHash : existing.wasmCodeHash,
          defaultHfsAddr: oc.defaultHfsAddr !== ZERO_ADDR ? oc.defaultHfsAddr : existing.defaultHfsAddr,
          releaseCount: oc.releaseCount,
          updatedBlock: oc.updatedBlock,
          bundleUrl: uiChanged ? '' : existing.bundleUrl,
          source: 'onchain',
        });
      } else {
        const syntheticSlug = `app-${oc.appId}`;
        bySlug.set(syntheticSlug, {
          ...oc,
          slug: syntheticSlug,
          route:
            oc.execMode === APP_EXEC_MODE.VERIFIED_HOST
              ? `/app/${syntheticSlug}`
              : `/apps.html?run=${syntheticSlug}`,
          source: 'onchain',
        });
      }
    }
  }

  state.apps = Array.from(bySlug.values()).filter((a) => !isRetiredApp(a));
  cacheCatalogManifestLocal({ apps: state.apps });
  SlxPersonalAppContainer.syncCatalogMetadata(state.apps);

  state.devStanding = await storeClient.checkPublisherStanding(wallet).catch(() => ({
    authorized: false,
    inDevelopersGroup: false,
    isDirectRf: false,
  }));
  renderHeaderStatus();
  renderPersonalContainerDock();
  renderCategories();
  renderAppsGrid();
  renderInstalledView();
  populateStudioTemplates();
}

function renderHeaderStatus() {
  const lbl = document.getElementById('lblStoreAddr');
  const btnDep = document.getElementById('btnDeployStoreHfs');
  const btnSync = document.getElementById('btnSyncAllCatalogOnChain');
  const heroBadge = document.getElementById('heroDevGateBadge');
  const studioBanner = document.getElementById('studioDevGateBanner');
  const btnPub = document.getElementById('btnStudioPublish');
  document.getElementById('lblAppCount').textContent = String(state.apps.length);

  const installedCount = SlxPersonalAppContainer.countInstalled();
  const pendingUpdatesCount = SlxPersonalAppContainer.countPendingUpdates();
  const cacheStats = SlxUiBundleCache.getCacheStats();
  const instLbl = document.getElementById('lblInstalledCount');
  if (instLbl) instLbl.textContent = String(installedCount);

  const updPill = document.getElementById('lblPendingUpdatesPill');
  if (updPill) {
    if (pendingUpdatesCount > 0) {
      updPill.style.display = 'inline-block';
      updPill.textContent = `🔄 ${pendingUpdatesCount} Update${pendingUpdatesCount === 1 ? '' : 's'}`;
    } else {
      updPill.style.display = 'none';
    }
  }
  const btnToolbarUpd = document.getElementById('btnToolbarUpdateAll');
  const lblToolbarUpd = document.getElementById('lblToolbarUpdateCount');
  if (btnToolbarUpd) {
    btnToolbarUpd.style.display = pendingUpdatesCount > 0 ? 'inline-flex' : 'none';
    btnToolbarUpd.disabled = state.busy;
    if (lblToolbarUpd) lblToolbarUpd.textContent = String(pendingUpdatesCount);
  }

  const cachedLbl = document.getElementById('lblCachedBadge');
  if (cachedLbl) {
    const kb = (cacheStats.totalCompressedBytes / 1024).toFixed(1);
    cachedLbl.textContent = `${cacheStats.count} HTMLs cached (${kb} KiB)`;
  }

  const st = state.devStanding;
  if (st?.authorized) {
    if (heroBadge) {
      heroBadge.style.borderColor = 'rgba(52,211,153,0.55)';
      heroBadge.innerHTML =
        '✅ <strong>Authorized Developer:</strong> Active in <code>Superlexicon · Developers</code> — Web RPC HFS deploy &amp; App Store publishing unlocked.';
    }
    if (studioBanner) {
      studioBanner.style.borderColor = 'rgba(52,211,153,0.55)';
      studioBanner.style.background =
        'linear-gradient(135deg,rgba(6,78,59,0.42),rgba(15,23,42,0.92))';
      studioBanner.firstElementChild.innerHTML =
        '<span class="mono" style="font-weight:800;color:#6ee7b7;">✅ AUTHORIZED SUPERLEXICON DEVELOPER:</span> Your <code>Identity</code> HFS is verified in the <strong><code>Superlexicon · Developers</code></strong> social subgroup under <strong>Superlexicon Pte. Ltd.</strong> (Singapore). Full on-chain UI bundle upload, HFS deployment &amp; App Store publishing are unlocked!';
    }
    if (btnPub) {
      btnPub.disabled = state.busy;
      btnPub.title = 'Publish verified UI bundle & HFS listing to Subnet 1 AppStore';
    }
  } else {
    if (heroBadge) {
      heroBadge.style.borderColor = 'rgba(251,191,36,0.45)';
      heroBadge.innerHTML =
        '🔒 <strong>Web RPC Publish Gate:</strong> Publishing requires <code>Superlexicon · Developers</code> membership (or direct <code>LR2021</code> RF hardware). Running, installing &amp; Sandbox Preview are open to all.';
    }
    if (btnPub) {
      btnPub.disabled = false;
      btnPub.title =
        'Requires membership in Superlexicon · Developers social subgroup (click to check live standing)';
    }
  }

  if (state.storeAddr) {
    lbl.textContent = `${shortHex(state.storeAddr, 8, 6)} • Live Subnet 1`;
    btnDep.textContent = '✓ AppStore Deployed';
    btnDep.disabled = true;
    btnSync.disabled = state.busy;
  } else {
    lbl.textContent = 'Verified Local CAS (Deployable to Subnet 1)';
    btnDep.textContent = '⛓️ Deploy AppStore HFS';
    btnDep.disabled = state.busy;
    btnSync.disabled = true;
  }
}

function renderPersonalContainerDock() {
  const dock = document.getElementById('personalContainerDock');
  if (!dock) return;
  const installed = SlxPersonalAppContainer.listInstalled();
  if (!installed.length) {
    dock.classList.remove('has-apps');
    dock.innerHTML = '';
    return;
  }

  dock.classList.add('has-apps');
  dock.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
      <div class="mono" style="font-size:0.72rem;font-weight:800;color:#6ee7b7;">
        📦 Pinned in Browser Cache (${installed.length})
      </div>
      <button type="button" id="btnDockManageApps" class="as-btn as-btn-ghost" style="padding:3px 9px;font-size:0.65rem;">
        Manage Cache &amp; Order →
      </button>
    </div>
    <div class="as-dock-strip">
      ${installed
        .map((app) => {
          const dm = getAppDisplayMeta(app);
          const isHostCore = app.execMode === APP_EXEC_MODE.VERIFIED_HOST || app.isSystemCore;
          const cached = SlxUiBundleCache.isCachedSync(app.uiHash);
          const upd = app.availableUpdate || null;
          const route = normalizeDynamicAppRoute(app.route || '', app.slug, isHostCore);
          const miniIcon = `<span style="width:20px;height:20px;border-radius:6px;background:${dm.grad};display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;"><svg viewBox="0 0 64 64" width="15" height="15">${dm.iconSvg}</svg></span>`;
          const statusGlyph = upd
            ? `<span class="mono" style="font-size:0.61rem;color:#fde68a;">🔄 v${escHtml(upd.version)}</span>`
            : `<span class="mono" style="font-size:0.61rem;color:${cached ? '#6ee7b7' : '#94a3b8'};">${cached ? '⚡' : '↗'}</span>`;
          if (isHostCore) {
            return `<a href="${escHtml(route)}" class="as-dock-chip">
              ${miniIcon}
              <span>${escHtml(dm.shortTitle)}</span>
              ${statusGlyph}
            </a>`;
          }
          return `<button type="button" class="as-dock-chip" data-dock-sandbox="${escHtml(app.slug)}" style="cursor:pointer;font-family:inherit;">
            ${miniIcon}
            <span>${escHtml(dm.shortTitle)}</span>
            ${statusGlyph}
          </button>`;
        })
        .join('')}
    </div>
  `;

  document.getElementById('btnDockManageApps')?.addEventListener('click', () => setView('installed'));
  dock.querySelectorAll('[data-dock-sandbox]').forEach((btn) => {
    btn.addEventListener('click', () => launchInSandboxRunner(btn.getAttribute('data-dock-sandbox')));
  });
}

function renderCategories() {
  const bar = document.getElementById('catBar');
  if (!bar) return;
  const counts = {};
  for (const a of state.apps) {
    const cid = getAppDisplayMeta(a).categoryId;
    counts[cid] = (counts[cid] || 0) + 1;
  }
  const pills = [
    { id: 0, label: `All (${state.apps.length})`, dot: '' },
    ...S5_CATEGORY_BOXES.map((b) => ({
      id: b.id,
      label: `${b.title} (${counts[b.id] || 0})`,
      dot: b.dot,
    })),
  ];
  bar.innerHTML = pills
    .map(
      (p) =>
        `<button type="button" class="as-cat-pill ${
          state.selectedCategory === p.id ? 'active' : ''
        }" data-cat="${p.id}">${
          p.dot
            ? `<span style="width:6px;height:6px;border-radius:999px;background:${p.dot};box-shadow:0 0 6px ${p.dot};"></span>`
            : ''
        }<span>${escHtml(p.label)}</span></button>`
    )
    .join('');
}

function formatUpdateScopeTag(upd) {
  if (!upd) return '';
  const parts = [];
  if (upd.hasNewUi) parts.push('UI');
  if (upd.hasNewWasm) parts.push('WASM');
  if (upd.hasNewHfsInstance) parts.push('New HFS');
  return parts.length ? parts.join('+') : 'Update';
}

function renderSingleAppCardHtml(a, animIdx = 0) {
  const dm = getAppDisplayMeta(a);
  const gzKb = a.compressedLen
    ? `${Math.max(1, Math.round(a.compressedLen / 1024))} KB`
    : 'On-Chain';
  const isHostCore = a.execMode === APP_EXEC_MODE.VERIFIED_HOST || a.isSystemCore;
  const hasArchDoc = Boolean(USECASE_DESCRIPTIONS[a.slug]);
  const installedRec = SlxPersonalAppContainer.getInstalled(a.slug);
  const isInstalled = Boolean(installedRec);
  const pendingUpd = installedRec?.availableUpdate || null;
  const isCached = isInstalled && SlxUiBundleCache.isCachedSync(installedRec?.uiHash || a.uiHash);
  const isInstalling = state.installingSlugs.has(a.slug);
  const appRoute = normalizeDynamicAppRoute(a.route || '', a.slug, isHostCore);
  const delaySec = (animIdx % 9) * -0.34;

  const statusBadgeHtml = pendingUpd
    ? `<span class="as-badge as-badge-amber mono">🔄 v${escHtml(pendingUpd.version)}</span>`
    : isInstalled
    ? `<span class="as-badge as-badge-emerald mono">${isCached ? '⚡ Cached' : '✓ Installed'}</span>`
    : `<span class="as-badge as-badge-slate mono">${escHtml(gzKb)}</span>`;

  let actionsHtml;
  if (!isInstalled) {
    actionsHtml = isInstalling
      ? `<button type="button" class="as-btn as-btn-sky-solid" style="flex:1;" disabled>⏳ Caching from Node…</button>`
      : `<button type="button" class="as-btn as-btn-sky-solid" style="flex:1;" data-install-slug="${escHtml(a.slug)}" title="Retrieve compressed UI archive from validator node (0x0101) &amp; store in local browser cache">⬇ Install (${escHtml(gzKb)})</button>`;
  } else if (pendingUpd) {
    const updBtn = isInstalling
      ? `<button type="button" class="as-btn as-btn-amber" style="flex:1;" disabled>⏳ Updating…</button>`
      : `<button type="button" class="as-btn as-btn-amber" style="flex:1;" data-update-slug="${escHtml(a.slug)}" title="Verify &amp; update browser cache from v${escHtml(installedRec.version)} to v${escHtml(pendingUpd.version)} (${formatUpdateScopeTag(pendingUpd)})">🔄 Update → v${escHtml(pendingUpd.version)}</button>`;
    const openBtn = isHostCore
      ? `<a href="${escHtml(appRoute)}" class="as-btn as-btn-emerald">▶ Open</a>`
      : `<button type="button" class="as-btn as-btn-emerald" data-sandbox-slug="${escHtml(a.slug)}">▶ Open</button>`;
    actionsHtml = `${updBtn}${openBtn}<button type="button" class="as-btn as-btn-ghost" style="padding:7px 9px;" data-uninstall-slug="${escHtml(a.slug)}" title="Remove from browser cache &amp; My App Container">✕</button>`;
  } else {
    const openBtn = isHostCore
      ? `<a href="${escHtml(appRoute)}" class="as-btn as-btn-emerald" style="flex:1;">▶ Open${isCached ? ' ⚡' : ''}</a>`
      : `<button type="button" class="as-btn as-btn-emerald" style="flex:1;" data-sandbox-slug="${escHtml(a.slug)}">▶ Open${isCached ? ' ⚡' : ''}</button>`;
    actionsHtml = `${openBtn}<button type="button" class="as-btn as-btn-ghost" style="padding:7px 9px;" data-uninstall-slug="${escHtml(a.slug)}" title="Installed v${escHtml(installedRec.version || '1.0.0')} — click to remove from My App Container">✕</button>`;
  }

  const guideBtnHtml = hasArchDoc
    ? `<button type="button" class="as-btn as-btn-ghost" style="padding:7px 9px;" data-doc-slug="${escHtml(a.slug)}" title="View Use-Case Architecture &amp; Guide">?</button>`
    : '';

  const titleLinkStart = isHostCore
    ? `<a href="${escHtml(appRoute)}" style="text-decoration:none;color:inherit;display:flex;align-items:center;gap:12px;min-width:0;flex:1;">`
    : `<div style="display:flex;align-items:center;gap:12px;min-width:0;flex:1;">`;
  const titleLinkEnd = isHostCore ? '</a>' : '</div>';

  return `
    <article class="as-app-tile ${pendingUpd ? 'has-update' : isInstalled ? 'is-installed' : ''}" style="--s5-glow:${dm.glow};">
      <div style="display:flex;flex-direction:column;gap:9px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
          ${titleLinkStart}
            ${renderSquircleIconHtml(a, { isInstalled, pendingUpd, delaySec })}
            <div style="min-width:0;flex:1;">
              <div style="font-size:0.96rem;font-weight:800;color:#f8fafc;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                ${escHtml(dm.shortTitle)}
              </div>
              <div class="mono" style="font-size:0.64rem;color:#94a3b8;margin-top:3px;">
                v${escHtml(installedRec?.version || a.version || '1.0.0')} • ${escHtml(gzKb)}
              </div>
            </div>
          ${titleLinkEnd}
          ${statusBadgeHtml}
        </div>
        <div class="as-app-desc" title="${escHtml(dm.description)}">
          ${escHtml(dm.description)}
        </div>
      </div>

      <div style="display:flex;gap:6px;align-items:center;">
        ${actionsHtml}
        ${guideBtnHtml}
      </div>
    </article>
  `;
}

function renderAppsGrid() {
  const grid = document.getElementById('appsGrid');
  if (!grid) return;
  const q = state.searchQuery.trim().toLowerCase();
  const isFiltering = Boolean(state.selectedCategory || q.length > 0);
  grid.classList.toggle('is-filtering', isFiltering);

  const sortedApps = state.apps
    .slice()
    .sort((a, b) => getAppDisplayMeta(a).order - getAppDisplayMeta(b).order);

  const filtered = sortedApps.filter((a) => {
    const dm = getAppDisplayMeta(a);
    if (state.selectedCategory && dm.categoryId !== state.selectedCategory) return false;
    if (!q) return true;
    const catLabel = APP_CATEGORIES[dm.categoryId]?.label || '';
    return (
      dm.shortTitle.toLowerCase().includes(q) ||
      dm.description.toLowerCase().includes(q) ||
      String(a.title || '').toLowerCase().includes(q) ||
      String(a.slug || '').toLowerCase().includes(q) ||
      String(a.summary || '').toLowerCase().includes(q) ||
      catLabel.toLowerCase().includes(q) ||
      String(WASM_LABELS_BY_SLUG[a.slug] || '').toLowerCase().includes(q) ||
      String(a.uiHash || '').toLowerCase().includes(q)
    );
  });

  if (!filtered.length) {
    grid.innerHTML = `<div style="grid-column:1/-1;padding:40px 16px;text-align:center;font-size:0.88rem;color:#94a3b8;">No on-chain apps match &ldquo;${escHtml(state.searchQuery)}&rdquo;.</div>`;
    return;
  }

  let animIdx = 0;
  grid.innerHTML = S5_CATEGORY_BOXES.map((box) => {
    const catApps = filtered.filter((a) => getAppDisplayMeta(a).categoryId === box.id);
    if (!catApps.length) return '';

    const boxStyle =
      `--span-xl:${box.spanXl};` +
      `--cols-xl:${box.colsXl};` +
      `--span-md:${box.spanMd};` +
      `--cols-md:${box.colsMd};` +
      `--cat-dot:${box.dot};` +
      `--cat-border:${box.border};` +
      `--cat-bg:${box.bg};` +
      `--cat-halo:${box.halo};` +
      `--cat-pill-bg:${box.pillBg};` +
      `--cat-text:${box.text};`;

    return `
      <div class="as-cat-box" data-cat-section="${box.id}" style="${boxStyle}">
        <div class="as-cat-crown">
          <span class="as-cat-dot"></span>
          <span>${escHtml(box.title)}</span>
        </div>
        <div class="as-box-apps">
          ${catApps.map((app) => renderSingleAppCardHtml(app, animIdx++)).join('')}
        </div>
      </div>
    `;
  })
    .filter(Boolean)
    .join('');
}

function renderInstalledView() {
  const bar = document.getElementById('installedCacheBar');
  const grid = document.getElementById('installedAppsGrid');
  if (!bar || !grid) return;

  const installed = SlxPersonalAppContainer.listInstalled();
  const pendingUpdates = SlxPersonalAppContainer.listPendingUpdates();
  const cacheStats = SlxUiBundleCache.getCacheStats();
  const gzKb = (cacheStats.totalCompressedBytes / 1024).toFixed(1);
  const rawKb = (cacheStats.totalUncompressedBytes / 1024).toFixed(1);

  bar.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:4px;">
      <div style="font-size:0.96rem;font-weight:800;color:#f8fafc;">
        📦 Personal App Container (${installed.length} Installed${
    pendingUpdates.length ? ` • <span style="color:#fde68a;">🔄 ${pendingUpdates.length} Update${pendingUpdates.length === 1 ? '' : 's'} Available</span>` : ''
  }) • ⚡ Local HTML Bundle Cache
      </div>
      <div class="mono" style="font-size:0.72rem;color:#bae6fd;">
        Cached Locally: <strong style="color:#6ee7b7;">${cacheStats.count} verified HTML bundle(s)</strong> (${gzKb} KiB gzip / ${rawKb} KiB decompressed HTML) • Pinned versions never change without your approval
      </div>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      ${
        pendingUpdates.length > 0
          ? `<button type="button" id="btnInstalledUpdateAll" class="as-btn as-btn-amber" ${state.busy ? 'disabled' : ''}>
              🔄 Update All (${pendingUpdates.length})
            </button>`
          : ''
      }
      <button type="button" id="btnCheckUpdatesNow" class="as-btn" ${state.busy ? 'disabled' : ''}>
        🔎 Check for Updates
      </button>
      <button type="button" id="btnPreCacheInstalled" class="as-btn as-btn-emerald" ${!installed.length || state.busy ? 'disabled' : ''}>
        ⚡ Verify &amp; Cache All Installed
      </button>
      <button type="button" id="btnClearUninstalledCache" class="as-btn as-btn-rose" ${!cacheStats.count || state.busy ? 'disabled' : ''}>
        🧹 Clear Uninstalled Cache
      </button>
      <button type="button" id="btnBackToCatalog" class="as-btn">
        🏪 Browse Directory →
      </button>
    </div>
  `;

  document.getElementById('btnBackToCatalog')?.addEventListener('click', () => setView('catalog'));
  document.getElementById('btnCheckUpdatesNow')?.addEventListener('click', async () => {
    state.busy = true;
    renderHeaderStatus();
    renderInstalledView();
    try {
      await refreshMergedCatalog();
      const updCnt = SlxPersonalAppContainer.countPendingUpdates();
      showToast(
        updCnt > 0
          ? `🔄 Found ${updCnt} update(s) available for your installed apps!`
          : '✓ All installed apps are on their latest verified release.',
        updCnt > 0 ? 'info' : 'ok'
      );
    } finally {
      state.busy = false;
      renderHeaderStatus();
      renderInstalledView();
    }
  });
  document.getElementById('btnInstalledUpdateAll')?.addEventListener('click', () =>
    runUpdateAllInstalledApps()
  );
  document.getElementById('btnPreCacheInstalled')?.addEventListener('click', async () => {
    state.busy = true;
    renderInstalledView();
    try {
      const n = await SlxPersonalAppContainer.preCacheAllInstalled({
        storeClient,
        onStatus: (m) => showToast(m, 'info'),
      });
      showToast(`✓ Verified & cached ${n} installed HTML bundle(s) in local storage!`, 'ok');
    } catch (err) {
      showToast(`Cache note: ${err.message || err}`, 'err');
    } finally {
      state.busy = false;
      renderHeaderStatus();
      renderInstalledView();
    }
  });
  document.getElementById('btnClearUninstalledCache')?.addEventListener('click', async () => {
    const keepHashes = installed.map((a) => a.uiHash).filter(Boolean);
    const evicted = await SlxUiBundleCache.clearUnusedCache(keepHashes);
    showToast(
      evicted
        ? `🧹 Evicted ${evicted} uninstalled HTML bundle(s) from local cache (kept ${keepHashes.length} installed).`
        : 'All locally cached HTML bundles belong to your currently installed apps.',
      'info'
    );
    renderHeaderStatus();
    renderAppsGrid();
    renderInstalledView();
  });

  if (!installed.length) {
    grid.innerHTML = `
      <article class="as-app-tile" style="grid-column:1/-1;padding:20px;">
        <div style="display:flex;flex-direction:column;gap:8px;">
          <div style="font-size:1rem;font-weight:800;color:#7dd3fc;">📦 Your Browser App Cache is Currently Empty</div>
          <div style="font-size:0.78rem;color:#cbd5e1;line-height:1.52;max-width:74ch;">
            Click <strong>⬇ Install</strong> on any app in the Directory to retrieve and verify its compressed UI archive from the validator node (<code>0x0101</code>) and store it locally in your browser cache (<code>IndexedDB</code>).
          </div>
        </div>
        <div>
          <button type="button" id="btnEmptyBrowseCatalog" class="as-btn as-btn-emerald">← Browse App Directory</button>
        </div>
      </article>
    `;
    document.getElementById('btnEmptyBrowseCatalog')?.addEventListener('click', () => setView('catalog'));
    return;
  }

  grid.innerHTML = installed
    .map((app, idx) => {
      const dm = getAppDisplayMeta(app);
      const catMeta = APP_CATEGORIES[dm.categoryId] || APP_CATEGORIES[6];
      const isHostCore = app.execMode === APP_EXEC_MODE.VERIFIED_HOST || app.isSystemCore;
      const isCached = SlxUiBundleCache.isCachedSync(app.uiHash);
      const upd = app.availableUpdate || null;
      const isUpdating = state.installingSlugs.has(app.slug);
      const gzKb = app.compressedLen ? `${Math.max(1, Math.round(app.compressedLen / 1024))} KB` : 'CAS';
      const openBtn = isHostCore
        ? `<a href="${escHtml(normalizeDynamicAppRoute(app.route || '', app.slug, true))}" class="as-btn as-btn-emerald" style="flex:1;">▶ Open ⚡</a>`
        : `<button type="button" class="as-btn as-btn-emerald" style="flex:1;" data-inst-sandbox="${escHtml(app.slug)}">▶ Open ⚡</button>`;

      const updBannerHtml = upd
        ? `<div class="mono" style="padding:8px 10px;border-radius:9px;border:1px solid rgba(251,191,36,0.65);background:rgba(245,158,11,0.14);font-size:0.68rem;color:#fef3c7;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span>🔄 <strong>v${escHtml(upd.version)}</strong> on node (${formatUpdateScopeTag(upd)} • <code>${shortHex(upd.uiHash, 6, 4)}</code>)</span>
            <button type="button" class="as-btn as-btn-amber" style="padding:4px 10px;font-size:0.67rem;" data-inst-update="${escHtml(app.slug)}" ${isUpdating ? 'disabled' : ''}>
              ${isUpdating ? '⏳ Updating…' : `Update → v${escHtml(upd.version)}`}
            </button>
          </div>`
        : '';

      return `
        <article class="as-app-tile ${upd ? 'has-update' : 'is-installed'}" style="--s5-glow:${dm.glow};">
          <div style="display:flex;flex-direction:column;gap:10px;">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
              <div style="display:flex;align-items:center;gap:11px;min-width:0;">
                ${renderSquircleIconHtml(app, { isInstalled: true, pendingUpd: upd, delaySec: idx * -0.31 })}
                <div style="min-width:0;">
                  <div style="font-size:0.95rem;font-weight:800;color:#f8fafc;">#${idx + 1} • ${escHtml(dm.shortTitle)}</div>
                  <div class="mono" style="font-size:0.65rem;color:#94a3b8;margin-top:2px;">
                    ${escHtml(catMeta.label)} • v${escHtml(app.version || '1.0.0')} • ${escHtml(gzKb)}
                  </div>
                </div>
              </div>
              <span class="as-badge ${upd ? 'as-badge-amber' : isCached ? 'as-badge-emerald' : 'as-badge-sky'} mono">
                ${upd ? `🔄 v${escHtml(upd.version)}` : isCached ? '⚡ Cached' : 'Uncached'}
              </span>
            </div>
            <div class="as-app-desc">
              ${escHtml(dm.description)}
            </div>
            ${updBannerHtml}
            <div class="mono" style="font-size:0.64rem;color:#94a3b8;">
              uiHash: <code>${shortHex(app.uiHash || '', 10, 6)}</code>
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${openBtn}
            <button type="button" class="as-btn as-btn-ghost" data-inst-move="${escHtml(app.slug)}" data-delta="-1" ${idx === 0 ? 'disabled' : ''} title="Move earlier in My Apps">↑</button>
            <button type="button" class="as-btn as-btn-ghost" data-inst-move="${escHtml(app.slug)}" data-delta="1" ${idx === installed.length - 1 ? 'disabled' : ''} title="Move later in My Apps">↓</button>
            <button type="button" class="as-btn as-btn-ghost" data-inst-recache="${escHtml(app.slug)}" title="Re-verify &amp; refresh HTML cache from node">↻</button>
            <button type="button" class="as-btn as-btn-rose" data-inst-remove="${escHtml(app.slug)}" title="Uninstall from My Apps">✕ Uninstall</button>
          </div>
        </article>
      `;
    })
    .join('');
}

function promptHostTxConfirmation({ appMeta, target, fnSig, summary, dataHex }) {
  return new Promise((resolve) => {
    const modal = document.getElementById('hostTxConfirmModal');
    document.getElementById('txModalAppName').textContent = `${appMeta.icon || '🧩'} ${appMeta.title}`;
    document.getElementById('txModalDetails').innerHTML =
      `Action: <strong style="color:#fde68a;">${(summary || fnSig || 'Call HFS').replace(/</g, '&lt;')}</strong><br/>` +
      `Target HFS: <code>${target}</code><br/>` +
      `Function: <code>${fnSig}</code><br/>` +
      `Calldata: <code>${String(dataHex || '0x').slice(0, 66)}${String(dataHex || '').length > 66 ? '…' : ''}</code>`;
    const trustChk = document.getElementById('chkTrustSessionTarget');
    trustChk.checked = true;
    modal.classList.add('open');

    const cleanup = (decision) => {
      modal.classList.remove('open');
      btnApprove.onclick = null;
      btnReject.onclick = null;
      resolve(decision);
    };
    const btnApprove = document.getElementById('btnApproveSandboxTx');
    const btnReject = document.getElementById('btnRejectSandboxTx');
    btnApprove.onclick = () => cleanup({ approved: true, trustSession: trustChk.checked });
    btnReject.onclick = () => cleanup({ approved: false, trustSession: false });
  });
}

async function launchInSandboxRunner(slugOrMeta, { rawHtmlOverride = null } = {}) {
  try {
    const pinnedInstalled =
      typeof slugOrMeta === 'string' && !rawHtmlOverride
        ? SlxPersonalAppContainer.getInstalled(slugOrMeta)
        : null;
    const appMeta =
      typeof slugOrMeta === 'string'
        ? pinnedInstalled ||
          (await resolveEffectiveAppMeta(slugOrMeta, storeClient)) ||
          state.apps.find((x) => x.slug === slugOrMeta)
        : slugOrMeta;
    if (!appMeta) throw new Error('App metadata not found.');

    let html = rawHtmlOverride;
    let verifiedHash = appMeta.uiHash || ZERO_BYTES32;
    if (!html) {
      const verified = await storeClient.fetchVerifiedBundleHtml({
        uiHash: appMeta.uiHash,
        fallbackBundleUrl: appMeta.bundleUrl || '',
      });
      html = verified.html;
      verifiedHash = verified.uiHash;
    }

    if (state.activeBridge) {
      state.activeBridge.destroy();
      state.activeBridge = null;
    }

    state.runningApp = { ...appMeta, uiHash: verifiedHash };
    document.getElementById('runnerTitle').textContent = `${appMeta.icon || '🧩'} ${appMeta.title} (v${
      appMeta.version || '1.0.0'
    })`;
    document.getElementById('runnerVerifyBadge').textContent = rawHtmlOverride
      ? '👁️ Live Studio Preview'
      : `✓ keccak256 ${shortHex(verifiedHash, 8, 6)}`;

    const btnRunnerUpd = document.getElementById('btnRunnerUpdateApp');
    const runnerPendingUpd =
      !rawHtmlOverride && appMeta.slug ? SlxPersonalAppContainer.getPendingUpdate(appMeta.slug) : null;
    if (btnRunnerUpd) {
      if (runnerPendingUpd) {
        btnRunnerUpd.style.display = 'inline-flex';
        btnRunnerUpd.textContent = `🔄 Update → v${runnerPendingUpd.version}`;
        btnRunnerUpd.title = `Update installed app to v${runnerPendingUpd.version} (${formatUpdateScopeTag(
          runnerPendingUpd
        )})`;
      } else {
        btnRunnerUpd.style.display = 'none';
      }
    }

    const lnkFull = document.getElementById('lnkRunnerStandalone');
    if (appMeta.isSystemCore && appMeta.route) {
      lnkFull.href = appMeta.route;
      lnkFull.style.display = 'inline-flex';
    } else {
      lnkFull.style.display = 'none';
    }

    const iframe = document.getElementById('sandboxedAppIframe');
    iframe.srcdoc = buildSandboxedIframeSrcdoc(html);
    state.activeBridge = attachSandboxedAppBridge({
      iframeEl: iframe,
      appMeta: state.runningApp,
      wallet,
      rpcUrl,
      onConfirmTx: promptHostTxConfirmation,
    });

    setView('runner');
    document.getElementById('viewRunner')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    showToast(`Runner error: ${err.message || err}`, 'err');
  }
}

function syncStudioHfsModeUi() {
  const modeSel = document.getElementById('selStudioHfsMode');
  const chkDep = document.getElementById('chkStudioDeployInst');
  const inHfs = document.getElementById('inStudioDefaultHfs');
  if (!modeSel) return;
  const mode = modeSel.value;
  if (chkDep) {
    chkDep.checked = mode === 'deploy_new';
  }
  if (inHfs) {
    if (mode === 'deploy_new') {
      inHfs.disabled = true;
      inHfs.placeholder = 'Auto-deployed on publish from WASM codeHash';
    } else {
      inHfs.disabled = false;
      inHfs.placeholder =
        mode === 'bind_custom'
          ? '0x… (enter deployed HFS contract address)'
          : '0x0000… (existing HFS contract or zero for shared state)';
    }
  }
}

function populateStudioTemplates() {
  const sel = document.getElementById('selStudioTemplate');
  const prev = sel.value;
  const opts = [
    `<option value="__blank__">✨ Submit New App Release (.html.gz + Optional .wasm)</option>`,
    ...state.apps.map(
      (a) =>
        `<option value="${a.slug}">${a.icon || '🧩'} Inspect / Update Existing App: ${a.title} (${a.slug})</option>`
    ),
  ];
  sel.innerHTML = opts.join('');
  if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
}

async function loadAppIntoStudio(slug) {
  if (slug === '__blank__') {
    document.getElementById('selStudioTemplate').value = '__blank__';
    document.getElementById('inStudioSlug').value = '';
    document.getElementById('inStudioTitle').value = '';
    document.getElementById('inStudioIcon').value = '⚡';
    document.getElementById('inStudioVersion').value = '1.0.0';
    document.getElementById('selStudioCategory').value = '6';
    document.getElementById('inStudioSummary').value = '';
    document.getElementById('inStudioWasmHash').value = '';
    document.getElementById('inStudioDefaultHfs').value = '';
    const modeSel = document.getElementById('selStudioHfsMode');
    if (modeSel) modeSel.value = 'keep';
    syncStudioHfsModeUi();
    state.uploadedUiBundle = null;
    state.uploadedWasmBytes = null;
    state.uploadedWasmName = '';
    state.uploadedManifestName = '';
    await updateStudioMeter();
    setView('studio');
    return;
  }

  const appMeta =
    (await resolveEffectiveAppMeta(slug, storeClient)) || state.apps.find((a) => a.slug === slug);
  if (!appMeta) return;

  let inspected = null;
  if (appMeta.bundleUrl) {
    try {
      const r = await fetch(appMeta.bundleUrl, { cache: 'no-store' });
      if (r.ok) {
        const rawBytes = new Uint8Array(await r.arrayBuffer());
        inspected = await inspectUploadedUiArchive(rawBytes);
      }
    } catch (_) {}
  }
  if (!inspected) {
    const verified = await storeClient.fetchVerifiedBundleHtml({
      uiHash: appMeta.uiHash,
      fallbackBundleUrl: appMeta.bundleUrl || '',
    });
    const packed = await compressAppUiBundle(verified.html);
    inspected = await inspectUploadedUiArchive(packed.bytes);
  }

  state.uploadedUiBundle = {
    ...inspected,
    fileName: `${appMeta.slug}.html.gz`,
  };
  state.uploadedWasmBytes = null;
  state.uploadedWasmName = '';
  state.uploadedManifestName = '';

  document.getElementById('selStudioTemplate').value = appMeta.slug;
  document.getElementById('inStudioSlug').value = appMeta.slug;
  document.getElementById('inStudioTitle').value = appMeta.title;
  document.getElementById('inStudioIcon').value = appMeta.icon || '🧩';
  const verParts = String(appMeta.version || '1.0.0').split('.');
  verParts[verParts.length - 1] = String((Number(verParts[verParts.length - 1]) || 0) + 1);
  document.getElementById('inStudioVersion').value = verParts.join('.');
  document.getElementById('selStudioCategory').value = String(appMeta.category || 6);
  document.getElementById('inStudioSummary').value = appMeta.summary || '';
  document.getElementById('inStudioWasmHash').value =
    appMeta.wasmCodeHash && appMeta.wasmCodeHash !== ZERO_BYTES32 ? appMeta.wasmCodeHash : '';
  document.getElementById('inStudioDefaultHfs').value =
    appMeta.defaultHfsAddr && appMeta.defaultHfsAddr !== ZERO_ADDR ? appMeta.defaultHfsAddr : '';
  const modeSel = document.getElementById('selStudioHfsMode');
  if (modeSel) modeSel.value = 'keep';
  syncStudioHfsModeUi();

  await updateStudioMeter();
  setView('studio');
  showToast(
    `Loaded verified release "${appMeta.slug}.html.gz" (${(inspected.compressedLen / 1024).toFixed(1)} KiB gz) — drop a new .html.gz from cargo-hps to ship v${verParts.join('.')}!`,
    'info'
  );
}

async function updateStudioMeter() {
  const pillsEl = document.getElementById('studioArtifactPills');
  const meterEl = document.getElementById('studioBundleMeter');
  const auditEl = document.getElementById('studioSourceAuditDetails');
  const preEl = document.getElementById('preStudioUnpackedHtml');
  const btnPrev = document.getElementById('btnStudioPreview');
  const btnPub = document.getElementById('btnStudioPublish');

  const pills = [];
  if (state.uploadedUiBundle) {
    pills.push(
      `<span class="as-artifact-pill">📦 <strong>${String(state.uploadedUiBundle.fileName || 'bundle.html.gz').replace(/</g, '&lt;')}</strong> (${(
        state.uploadedUiBundle.compressedLen / 1024
      ).toFixed(1)} KiB)</span>`
    );
  }
  if (state.uploadedWasmBytes && state.uploadedWasmBytes.length > 0) {
    pills.push(
      `<span class="as-artifact-pill" style="border-color:rgba(56,189,248,0.55);background:rgba(14,165,233,0.16);color:#e0f2fe;">🦀 <strong>${String(
        state.uploadedWasmName || 'subroutine.wasm'
      ).replace(/</g, '&lt;')}</strong> (${(state.uploadedWasmBytes.length / 1024).toFixed(1)} KiB)</span>`
    );
  }
  if (state.uploadedManifestName) {
    pills.push(
      `<span class="as-artifact-pill" style="border-color:rgba(167,139,250,0.55);background:rgba(139,92,246,0.16);color:#ede9fe;">📋 <strong>${String(
        state.uploadedManifestName
      ).replace(/</g, '&lt;')}</strong></span>`
    );
  }
  if (pillsEl) pillsEl.innerHTML = pills.join('');

  if (!state.uploadedUiBundle) {
    if (btnPrev) btnPrev.disabled = true;
    if (btnPub) btnPub.disabled = true;
    if (auditEl) auditEl.style.display = 'none';
    if (preEl) preEl.textContent = '';
    if (meterEl) {
      meterEl.innerHTML =
        `<span style="color:#94a3b8;">No <code>.html.gz</code> UI archive attached yet. Build your app with <code>cargo hps bundle</code> (or <code>scripts/build-app-bundle.sh</code>) in <code>haltproof-subroutines</code> and upload <code>dist/&lt;slug&gt;.html.gz</code> above.</span>`;
    }
    return;
  }

  const b = state.uploadedUiBundle;
  if (btnPrev) btnPrev.disabled = false;
  if (btnPub) btnPub.disabled = state.busy;
  if (auditEl) auditEl.style.display = 'block';
  if (preEl) preEl.textContent = b.html;

  const airtimeMs = Math.max(8, Math.round((b.compressedLen * 8) / 2_600));
  const fmtBadge = b.isPrebuiltGzip
    ? b.deterministicMtimeZero
      ? '<strong style="color:#6ee7b7;">✓ Deterministic Gzip (.html.gz • mtime=0 • Byte-Exact)</strong>'
      : '<strong style="color:#6ee7b7;">✓ Gzip Archive (.html.gz • Byte-Exact Preserved)</strong>'
    : '<strong style="color:#fcd34d;">⚠ Plain .html Imported (Tip: use cargo hps bundle for reproducible .html.gz)</strong>';

  const rfBadge = b.rfOfflineReady
    ? '<strong style="color:#6ee7b7;">✓ 100% RF-Offline Ready (0 External Runtime URLs)</strong>'
    : `<strong style="color:#fbbf24;">⚠ References ${b.externalUrls.length} External URL(s) — May Fail Offline Over RF</strong>`;

  meterEl.innerHTML =
    `Archive Format: ${fmtBadge}<br/>` +
    `Bundle Size: <strong style="color:#6ee7b7;">${(b.compressedLen / 1024).toFixed(1)} KiB gz</strong> (${b.chunkCount} chunk${b.chunkCount === 1 ? '' : 's'} @ 32 KiB) • Unpacked HTML: <strong style="color:#f8fafc;">${(b.uncompressedLen / 1024).toFixed(1)} KiB</strong><br/>` +
    `RF-Offline Check: ${rfBadge}<br/>` +
    `LR2021 Radio-2 Air Sync: <strong style="color:#7dd3fc;">~${airtimeMs} ms</strong> • Gas &amp; Server Cost: <strong style="color:#6ee7b7;">$0.00</strong><br/>` +
    `uiHash (keccak256): <code>${b.uiHash}</code>`;
}

// Wire Events
document.querySelectorAll('.as-tab').forEach((btn) => {
  btn.addEventListener('click', () => setView(btn.dataset.view));
});
document.getElementById('btnCacheStatusJump')?.addEventListener('click', () => setView('installed'));
document.getElementById('btnHeroCreateApp')?.addEventListener('click', openCreateNewAppStudio);
document.getElementById('btnToolbarCreateApp')?.addEventListener('click', openCreateNewAppStudio);
document.getElementById('btnGuideStartBuilding')?.addEventListener('click', openCreateNewAppStudio);

SlxPersonalAppContainer.onChange(() => {
  renderHeaderStatus();
  renderPersonalContainerDock();
  renderAppsGrid();
  renderInstalledView();
});

document.getElementById('btnToggleZeroGuide')?.addEventListener('click', () => {
  const drawer = document.getElementById('zeroInfraGuideDrawer');
  if (!drawer) return;
  drawer.classList.toggle('open');
  if (drawer.classList.contains('open')) {
    drawer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
});
document.getElementById('btnCloseZeroGuide')?.addEventListener('click', () => {
  document.getElementById('zeroInfraGuideDrawer')?.classList.remove('open');
});
document.getElementById('btnOpenArchSpec')?.addEventListener('click', () => {
  openSlxUseCaseDescription('apps', 'codification', { currentPageAppId: 'apps' });
});

document.getElementById('btnRunnerBack')?.addEventListener('click', () => setView('catalog'));

document.getElementById('catBar').addEventListener('click', (ev) => {
  const pill = ev.target.closest('[data-cat]');
  if (!pill) return;
  state.selectedCategory = Number(pill.dataset.cat);
  try {
    const url = new URL(window.location.href);
    if (state.selectedCategory && APP_CATEGORIES[state.selectedCategory]) {
      url.searchParams.set('cat', APP_CATEGORIES[state.selectedCategory].key);
    } else {
      url.searchParams.delete('cat');
    }
    window.history.replaceState(null, '', url.pathname + url.search);
  } catch (_) {}
  renderCategories();
  renderAppsGrid();
});

document.getElementById('inSearchApps').addEventListener('input', (ev) => {
  state.searchQuery = ev.currentTarget.value;
  renderAppsGrid();
});

async function runSingleAppUpdate(slug) {
  if (!slug || state.installingSlugs.has(slug)) return;
  state.installingSlugs.add(slug);
  renderHeaderStatus();
  renderAppsGrid();
  renderInstalledView();
  try {
    const latestMeta = state.apps.find((a) => a.slug === slug) || null;
    const res = await SlxPersonalAppContainer.updateApp(slug, {
      storeClient,
      latestMeta,
      onStatus: (m) => showToast(m, 'info'),
    });
    showToast(
      `✓ Updated "${res.app.title}" (${res.previousVersion || 'prev'} → v${
        res.app.version
      }) & verified new HTML bundle locally!`,
      'ok'
    );
    if (state.activeView === 'runner' && state.runningApp?.slug === slug) {
      await launchInSandboxRunner(slug);
    }
  } catch (err) {
    showToast(`Update error: ${err.message || err}`, 'err');
  } finally {
    state.installingSlugs.delete(slug);
    renderHeaderStatus();
    renderAppsGrid();
    renderInstalledView();
  }
}

async function runUpdateAllInstalledApps() {
  const pending = SlxPersonalAppContainer.listPendingUpdates();
  if (!pending.length || state.busy) return;
  state.busy = true;
  renderHeaderStatus();
  renderInstalledView();
  try {
    const updated = await SlxPersonalAppContainer.updateAllApps({
      storeClient,
      onStatus: (m) => showToast(m, 'info'),
    });
    showToast(
      `🎉 Updated ${updated.length} installed app(s) to their latest verified releases!`,
      'ok'
    );
  } catch (err) {
    showToast(`Batch update error: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
    renderHeaderStatus();
    renderAppsGrid();
    renderInstalledView();
  }
}

document.getElementById('btnToolbarUpdateAll')?.addEventListener('click', () =>
  runUpdateAllInstalledApps()
);
document.getElementById('btnRunnerUpdateApp')?.addEventListener('click', async () => {
  if (state.runningApp?.slug) {
    await runSingleAppUpdate(state.runningApp.slug);
  }
});

document.getElementById('appsGrid').addEventListener('click', async (ev) => {
  const updBtn = ev.target.closest('[data-update-slug]');
  if (updBtn) {
    await runSingleAppUpdate(updBtn.dataset.updateSlug);
    return;
  }
  const instBtn = ev.target.closest('[data-install-slug]');
  if (instBtn) {
    const slug = instBtn.dataset.installSlug;
    const appMeta = state.apps.find((a) => a.slug === slug);
    if (!appMeta || state.installingSlugs.has(slug)) return;
    state.installingSlugs.add(slug);
    renderAppsGrid();
    try {
      await SlxPersonalAppContainer.installApp(appMeta, {
        storeClient,
        onStatus: (m) => showToast(m, 'info'),
      });
      showToast(
        `✓ Installed "${appMeta.title}" into your Personal App Container & cached verified HTML locally!`,
        'ok'
      );
    } catch (err) {
      showToast(`Install error: ${err.message || err}`, 'err');
    } finally {
      state.installingSlugs.delete(slug);
      renderAppsGrid();
    }
    return;
  }
  const uninstBtn = ev.target.closest('[data-uninstall-slug]');
  if (uninstBtn) {
    const slug = uninstBtn.dataset.uninstallSlug;
    const appMeta = state.apps.find((a) => a.slug === slug);
    await SlxPersonalAppContainer.uninstallApp(slug);
    showToast(`Removed "${appMeta?.title || slug}" from your Personal App Container.`, 'info');
    return;
  }
  const docBtn = ev.target.closest('[data-doc-slug]');
  if (docBtn) {
    openSlxUseCaseDescription(docBtn.dataset.docSlug, 'codification', { currentPageAppId: 'apps' });
    return;
  }
  const sbBtn = ev.target.closest('[data-sandbox-slug]');
  if (sbBtn) {
    await launchInSandboxRunner(sbBtn.dataset.sandboxSlug);
  }
});

document.getElementById('installedAppsGrid')?.addEventListener('click', async (ev) => {
  const updBtn = ev.target.closest('[data-inst-update]');
  if (updBtn) {
    await runSingleAppUpdate(updBtn.getAttribute('data-inst-update'));
    return;
  }
  const sbBtn = ev.target.closest('[data-inst-sandbox]');
  if (sbBtn) {
    await launchInSandboxRunner(sbBtn.getAttribute('data-inst-sandbox'));
    return;
  }
  const moveBtn = ev.target.closest('[data-inst-move]');
  if (moveBtn) {
    SlxPersonalAppContainer.moveInstalledApp(
      moveBtn.getAttribute('data-inst-move'),
      Number(moveBtn.getAttribute('data-delta') || 0)
    );
    return;
  }
  const rcBtn = ev.target.closest('[data-inst-recache]');
  if (rcBtn) {
    const slug = rcBtn.getAttribute('data-inst-recache');
    const app =
      state.apps.find((a) => a.slug === slug) || SlxPersonalAppContainer.getInstalled(slug);
    if (!app) return;
    try {
      showToast(`Re-verifying & caching "${app.title}" HTML locally…`, 'info');
      await storeClient.fetchVerifiedBundleHtml({
        uiHash: app.uiHash,
        fallbackBundleUrl: app.bundleUrl || '',
        slug: app.slug,
        title: app.title,
        forceRevalidate: true,
      });
      showToast(`✓ Refreshed local HTML cache for "${app.title}"!`, 'ok');
      renderInstalledView();
      renderHeaderStatus();
    } catch (err) {
      showToast(`Cache refresh error: ${err.message || err}`, 'err');
    }
    return;
  }
  const rmBtn = ev.target.closest('[data-inst-remove]');
  if (rmBtn) {
    const slug = rmBtn.getAttribute('data-inst-remove');
    await SlxPersonalAppContainer.uninstallApp(slug);
    showToast(`Uninstalled "${slug}" from your Personal App Container.`, 'info');
  }
});

document.getElementById('btnResolveHfsAddr').addEventListener('click', async () => {
  const addr = document.getElementById('inResolveHfsAddr').value.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(addr)) {
    showToast('Enter a valid 20-byte 0x… HFS contract address.', 'err');
    return;
  }
  const byDefault = state.apps.find((a) => (a.defaultHfsAddr || '').toLowerCase() === addr);
  if (byDefault) {
    if (byDefault.isSystemCore && byDefault.route) {
      window.location.href = `${byDefault.route}?hfs=${encodeURIComponent(addr)}`;
    } else {
      await launchInSandboxRunner({ ...byDefault, activeInstanceAddr: addr });
    }
    return;
  }
  const resolved = await storeClient.resolveInstanceApp(addr);
  if (resolved) {
    const hit = state.apps.find((a) => a.appId === resolved.appId);
    if (hit) {
      await launchInSandboxRunner({ ...hit, uiHash: resolved.uiHash, activeInstanceAddr: addr });
      return;
    }
  }
  showToast(`No UI bundle bound yet in AppStore for HFS ${shortHex(addr)}.`, 'err');
});

document.getElementById('btnRunnerFork').addEventListener('click', async () => {
  if (state.runningApp?.slug) {
    await loadAppIntoStudio(state.runningApp.slug);
  }
});

document.getElementById('btnRunnerWhitelist').addEventListener('click', async () => {
  const target = state.runningApp?.activeInstanceAddr || state.runningApp?.defaultHfsAddr;
  if (!target || target === ZERO_ADDR) {
    showToast('This app runs pure UI/sandbox state without a fixed HFS contract target.', 'info');
    return;
  }
  try {
    await wallet.setHfsAssociation({
      hfsAddr: target,
      typeName: 'APP_STORE',
      status: HFS_ASSOC_STATUS.WHITELISTED,
      label: state.runningApp.title,
      rpcUrl,
    });
    showToast(`✓ Whitelisted ${shortHex(target)} (State = 2) on your Identity HFS!`, 'ok');
  } catch (err) {
    showToast(`Whitelist note: ${err.message || err}`, 'err');
  }
});

document.getElementById('btnDeployStoreHfs').addEventListener('click', async () => {
  if (state.busy) return;
  state.busy = true;
  renderHeaderStatus();
  try {
    const addr = await storeClient.deployAppStoreOnChain({
      wallet,
      onStatus: (m) => showToast(m, 'info'),
    });
    state.storeAddr = addr;
    showToast(`✅ Deployed & initialized AppStore HFS on Subnet 1 at ${addr}!`, 'ok');
    await refreshMergedCatalog();
  } catch (err) {
    showToast(`Deploy AppStore note: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
    renderHeaderStatus();
  }
});

document.getElementById('btnSyncAllCatalogOnChain').addEventListener('click', async () => {
  if (state.busy || !state.storeAddr) return;
  state.busy = true;
  renderHeaderStatus();
  try {
    let count = 0;
    for (const app of state.apps) {
      showToast(`Syncing [${count + 1}/${state.apps.length}] "${app.title}" to Subnet 1 AppStore…`, 'info');
      const verified = await storeClient.fetchVerifiedBundleHtml({
        uiHash: app.uiHash,
        fallbackBundleUrl: app.bundleUrl || '',
      });
      await storeClient.publishApp({
        wallet,
        slug: app.slug,
        title: app.title,
        summary: app.summary,
        icon: app.icon,
        version: app.version,
        category: app.category,
        execMode: app.isSystemCore ? APP_EXEC_MODE.VERIFIED_HOST : APP_EXEC_MODE.SANDBOX_IFRAME,
        htmlSource: verified.html,
        wasmCodeHash: app.wasmCodeHash || ZERO_BYTES32,
        defaultHfsAddr: app.defaultHfsAddr || ZERO_ADDR,
      });
      count += 1;
    }
    showToast(`🎉 Synced all ${count} verified UI bundles & HFS listings onto Subnet 1 AppStore!`, 'ok');
    await refreshMergedCatalog();
  } catch (err) {
    showToast(`Catalog sync error: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
    renderHeaderStatus();
  }
});

async function handleUploadedUiFile(file) {
  if (!file) return;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const inspected = await inspectUploadedUiArchive(bytes);
    state.uploadedUiBundle = {
      ...inspected,
      fileName: file.name,
    };
    const slugIn = document.getElementById('inStudioSlug');
    if (slugIn && !slugIn.value.trim()) {
      const base = file.name
        .replace(/\.bundle\.html$/i, '')
        .replace(/\.html\.gz$/i, '')
        .replace(/\.gz$/i, '')
        .replace(/\.html$/i, '');
      slugIn.value = base.toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
    }
    const titleIn = document.getElementById('inStudioTitle');
    if (titleIn && !titleIn.value.trim() && slugIn?.value) {
      titleIn.value = slugIn.value
        .split(/[-_]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
    }
    await updateStudioMeter();
    showToast(
      `✓ Verified "${file.name}" (${(inspected.compressedLen / 1024).toFixed(1)} KiB gz → ${(
        inspected.uncompressedLen / 1024
      ).toFixed(1)} KiB HTML • uiHash ${shortHex(inspected.uiHash)})`,
      'ok'
    );
  } catch (err) {
    showToast(`UI archive error: ${err.message || err}`, 'err');
  }
}

async function handleUploadedWasmFile(file) {
  if (!file) return;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length < 4 || bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
      throw new Error(`"${file.name}" does not have valid WebAssembly (\\0asm) magic bytes.`);
    }
    state.uploadedWasmBytes = bytes;
    state.uploadedWasmName = file.name;
    const hash = keccak256Hex(bytes);
    const prevHash = (document.getElementById('inStudioWasmHash').value || '').trim().toLowerCase();
    document.getElementById('inStudioWasmHash').value = hash;

    const modeSel = document.getElementById('selStudioHfsMode');
    if (modeSel && (!prevHash || prevHash !== hash.toLowerCase())) {
      modeSel.value = 'deploy_new';
      syncStudioHfsModeUi();
    }
    await updateStudioMeter();
    showToast(
      `✓ Verified WASM "${file.name}" (${(bytes.length / 1024).toFixed(1)} KiB • codeHash ${shortHex(
        hash
      )}) — set to deploy fresh HFS instance on publish!`,
      'ok'
    );
  } catch (err) {
    showToast(`WASM error: ${err.message || err}`, 'err');
  }
}

async function handleUploadedManifestFile(file) {
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    state.uploadedManifestName = file.name;
    if (parsed.slug) document.getElementById('inStudioSlug').value = String(parsed.slug);
    if (parsed.title) document.getElementById('inStudioTitle').value = String(parsed.title);
    if (parsed.version) document.getElementById('inStudioVersion').value = String(parsed.version);
    if (parsed.icon) document.getElementById('inStudioIcon').value = String(parsed.icon);
    if (parsed.category) document.getElementById('selStudioCategory').value = String(parsed.category);
    if (parsed.summary) document.getElementById('inStudioSummary').value = String(parsed.summary);
    if (parsed.wasmCodeHash && parsed.wasmCodeHash !== ZERO_BYTES32) {
      const prevHash = (document.getElementById('inStudioWasmHash').value || '').trim().toLowerCase();
      const nextHash = String(parsed.wasmCodeHash);
      document.getElementById('inStudioWasmHash').value = nextHash;
      const modeSel = document.getElementById('selStudioHfsMode');
      if (modeSel && prevHash && prevHash !== nextHash.toLowerCase()) {
        modeSel.value = 'deploy_new';
        syncStudioHfsModeUi();
      }
    }
    await updateStudioMeter();
    showToast(`✓ Auto-filled release metadata from "${file.name}"!`, 'ok');
  } catch (err) {
    showToast(`Manifest JSON error: ${err.message || err}`, 'err');
  }
}

async function handleDroppedArtifactFiles(fileList) {
  const files = Array.from(fileList || []);
  for (const f of files) {
    const lower = f.name.toLowerCase();
    if (lower.endsWith('.manifest.json') || (lower.endsWith('.json') && !lower.endsWith('.meta.json'))) {
      await handleUploadedManifestFile(f);
    } else if (lower.endsWith('.wasm')) {
      await handleUploadedWasmFile(f);
    } else if (lower.endsWith('.gz') || lower.endsWith('.html')) {
      await handleUploadedUiFile(f);
    }
  }
}

document.getElementById('selStudioTemplate').addEventListener('change', (ev) => {
  loadAppIntoStudio(ev.currentTarget.value);
});
document.getElementById('selStudioHfsMode')?.addEventListener('change', () => {
  syncStudioHfsModeUi();
});
document.getElementById('inStudioGzFile').addEventListener('change', async (ev) => {
  await handleUploadedUiFile(ev.currentTarget.files?.[0]);
  ev.currentTarget.value = '';
});
document.getElementById('inStudioWasmFile').addEventListener('change', async (ev) => {
  await handleUploadedWasmFile(ev.currentTarget.files?.[0]);
  ev.currentTarget.value = '';
});
document.getElementById('inStudioManifestFile').addEventListener('change', async (ev) => {
  await handleUploadedManifestFile(ev.currentTarget.files?.[0]);
  ev.currentTarget.value = '';
});

const dropzoneEl = document.getElementById('studioDropzone');
if (dropzoneEl) {
  ['dragenter', 'dragover'].forEach((evName) => {
    dropzoneEl.addEventListener(evName, (ev) => {
      ev.preventDefault();
      dropzoneEl.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evName) => {
    dropzoneEl.addEventListener(evName, (ev) => {
      ev.preventDefault();
      dropzoneEl.classList.remove('dragover');
    });
  });
  dropzoneEl.addEventListener('drop', async (ev) => {
    await handleDroppedArtifactFiles(ev.dataTransfer?.files);
  });
}

document.getElementById('btnCopyCliCmd')?.addEventListener('click', async () => {
  const cmd = `cargo hps new my-app --with-ui\n./scripts/build-app-bundle.sh ./my-app`;
  try {
    await navigator.clipboard.writeText(cmd);
    showToast('✓ Copied cargo-hps build commands to clipboard!', 'ok');
  } catch (_) {
    showToast(cmd, 'info');
  }
});

document.getElementById('btnExportLoadedGz')?.addEventListener('click', (ev) => {
  ev.preventDefault();
  ev.stopPropagation();
  if (!state.uploadedUiBundle?.bytes) return;
  const slug = document.getElementById('inStudioSlug').value.trim() || 'app';
  const blob = new Blob([state.uploadedUiBundle.bytes], { type: 'application/gzip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug}.html.gz`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

document.getElementById('btnStudioPreview').addEventListener('click', async () => {
  if (!state.uploadedUiBundle?.html) {
    showToast('Upload a built .html.gz archive first to preview in the zero-trust sandbox.', 'err');
    return;
  }
  const slug = document.getElementById('inStudioSlug').value.trim() || 'preview-app';
  const title = document.getElementById('inStudioTitle').value.trim() || 'Release Preview';
  const icon = document.getElementById('inStudioIcon').value.trim() || '⚡';
  const version = document.getElementById('inStudioVersion').value.trim() || '1.0.0';
  await launchInSandboxRunner(
    { slug, title, icon, version, execMode: APP_EXEC_MODE.SANDBOX_IFRAME },
    { rawHtmlOverride: state.uploadedUiBundle.html }
  );
});

document.getElementById('btnStudioPublish').addEventListener('click', async () => {
  if (state.busy) return;
  const slug = document.getElementById('inStudioSlug').value.trim();
  const title = document.getElementById('inStudioTitle').value.trim();
  const icon = document.getElementById('inStudioIcon').value.trim() || '🧩';
  const version = document.getElementById('inStudioVersion').value.trim() || '1.0.0';
  const category = Number(document.getElementById('selStudioCategory').value || 6);
  const summary = document.getElementById('inStudioSummary').value.trim();
  const hfsMode = document.getElementById('selStudioHfsMode')?.value || 'keep';
  const wasmCodeHash = document.getElementById('inStudioWasmHash').value.trim() || ZERO_BYTES32;
  const rawDefaultHfs = document.getElementById('inStudioDefaultHfs').value.trim() || ZERO_ADDR;
  const deployInstance = hfsMode === 'deploy_new' || document.getElementById('chkStudioDeployInst').checked;
  const defaultHfsAddr = deployInstance ? ZERO_ADDR : rawDefaultHfs;

  if (!slug || !title || !state.uploadedUiBundle?.bytes?.length) {
    showToast('App Slug, App Title, and a built .html.gz UI archive are required.', 'err');
    return;
  }
  if (deployInstance && wasmCodeHash === ZERO_BYTES32 && !state.uploadedWasmBytes?.length) {
    showToast('Upload a compiled .wasm HFS file (or enter a valid wasmCodeHash) to deploy a fresh HFS instance.', 'err');
    return;
  }
  if (hfsMode === 'bind_custom' && !/^0x[0-9a-f]{40}$/i.test(rawDefaultHfs)) {
    showToast('Enter a valid 20-byte 0x… HFS contract address for Bind Custom HFS mode.', 'err');
    return;
  }

  state.busy = true;
  renderHeaderStatus();
  await updateStudioMeter();
  try {
    const existing = state.apps.find((a) => a.slug === slug);
    const wasAlreadyInstalled = SlxPersonalAppContainer.isInstalled(slug);
    const published = await storeClient.publishApp({
      wallet,
      slug,
      title,
      summary,
      icon,
      version,
      category,
      execMode: existing?.isSystemCore ? APP_EXEC_MODE.VERIFIED_HOST : APP_EXEC_MODE.SANDBOX_IFRAME,
      gzBytes: state.uploadedUiBundle.bytes,
      htmlSource: state.uploadedUiBundle.html,
      wasmBytes: state.uploadedWasmBytes,
      wasmCodeHash,
      defaultHfsAddr,
      deployInstance,
      onStatus: (m) => showToast(m, 'info'),
    });
    if (!wasAlreadyInstalled) {
      await SlxPersonalAppContainer.installApp(published, { storeClient, cacheHtml: false });
    }
    await refreshMergedCatalog();
    showToast(
      wasAlreadyInstalled
        ? `🎉 Published "${published.title}" v${published.version} (uiHash ${shortHex(
            published.uiHash
          )})! Installed users now see an opt-in "🔄 Update → v${published.version}" button.`
        : `🎉 Published "${published.title}" v${published.version} (uiHash ${shortHex(
            published.uiHash
          )}) & pinned in your Personal App Container!`,
      'ok'
    );
    setView(wasAlreadyInstalled ? 'installed' : 'catalog');
  } catch (err) {
    showToast(`Publish error: ${err.message || err}`, 'err');
  } finally {
    state.busy = false;
    renderHeaderStatus();
    await updateStudioMeter();
  }
});

// Boot
const params = new URLSearchParams(window.location.search);
if (params.get('cat')) {
  const resolvedCat = resolveAppCategory(params.get('cat'));
  if (resolvedCat) {
    state.selectedCategory = resolvedCat.id;
  }
}

await updateStudioMeter();
if (params.get('create') === '1') {
  setView('studio');
}
await refreshMergedCatalog();

if (params.get('create') === '1') {
  openCreateNewAppStudio();
} else if (params.get('view') === 'installed') {
  setView('installed');
} else if (params.get('edit')) {
  await loadAppIntoStudio(params.get('edit'));
} else if (params.get('run')) {
  const runSlug = String(params.get('run') || '').trim().toLowerCase();
  const RETIRED_RUN_REDIRECTS = {
    social: '/app/telephony',
    'mesh-repeater-wall': '/app/telephony',
    rewards: '/app/crowdfunding',
    'rf-micro-poll': '/app/ballot',
    'hfs-bounty-splits': '/app/charter',
    betting: '/app/super-oracle',
  };
  if (RETIRED_RUN_REDIRECTS[runSlug]) {
    window.location.replace(RETIRED_RUN_REDIRECTS[runSlug]);
  } else {
    await launchInSandboxRunner(params.get('run'));
  }
} else if (params.get('guide') === '1') {
  document.getElementById('zeroInfraGuideDrawer')?.classList.add('open');
}
