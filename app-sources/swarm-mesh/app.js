/**
 * SWARMMESH v3.3 (`app-sources/swarm-mesh/app.js`)
 *
 * Simplified, Target-First Autonomous Drone Swarm Simulation:
 *  - Unified Target Widgets across all 3 stages:
 *      1. Plan: Easy setup with Up/Down arrow steppers for Recon # & Attack #, plus click-map placement
 *      2. Recon: Targets lock in place with a live Search Progress bar beneath each target
 *      3. Attack: Same locked Target widgets add a Battle Damage Assessment (BDA) bar below Search
 *  - Persistent Drone Roster across all 3 stages:
 *      - Shows live telemetry inside Home Base radio range
 *      - Automatically switches to EXPECTED Battery/Range & EXPECTED Ammo once drones fly beyond Home Base range
 *      - Simulates Return-to-Base (RTB) flight after BDA and updates EXPECTED estimates to REAL verified values
 */

import {
  hexToBytes,
  utf8ToBytes,
  concatBytes,
  randomBytes,
  keccak256Hex,
  encodeAbi,
  readU16BE,
  readU32BE,
  readU64BE,
  ZERO_ADDR,
  signOrderedLexiconTx,
  slxWaitForReceipt,
  SlxWalletManager,
  SlxHfsCache,
  slxNodeRpc,
  getDefaultNodeWsUrl,
  slxWatchChainApp,
} from '@superlexicon/sdk';
import { mountSlxUnifiedHeader } from '@superlexicon/sdk/ui';
import { mountHfsRegistryDropdown } from '@superlexicon/sdk/hfs-deployers';

const COORD_X_MAX = 2400;
const COORD_Y_MAX = 1440;
const SENSOR_RADIUS = 44;
const RECON_SENSOR_RADIUS = 56;
const RECON_SEARCH_SPEED = 118;
const TARGET_CELL_SIZE = 36;
const STEP_WALL_SEC = 1.6;
const MAX_TARGETS = 8;
const MAX_DRONES = 16;
const VIEW_BYTES = 860;

// Direct Home Base Radio Range (world units, reduced 40% from 680 -> 408) & Full-Charge Range (km)
const BASE_COMMS_RANGE = 408;
const FULL_BATTERY_RANGE_KM = 12.0;
const RTB_DURATION_MS = 4400;

// Exact HFS event topic0 digests matching `examples/swarm-mesh/src/main.rs`
const TOPIC_LAUNCHED = keccak256Hex(
  utf8ToBytes('SwarmLaunched(address,uint64,uint64,uint64)')
).toLowerCase();
const TOPIC_SEARCH_PROGRESS = keccak256Hex(
  utf8ToBytes('TargetSearchProgress(address,uint64,uint64,uint64,uint64)')
).toLowerCase();
const TOPIC_DRONE_READY = keccak256Hex(
  utf8ToBytes('DroneReadyConfirmed(address,uint64,uint64,uint64)')
).toLowerCase();
const TOPIC_COMMAND_ISSUED = keccak256Hex(
  utf8ToBytes('SwarmCommandIssued(address,uint64,uint64,uint64,uint64)')
).toLowerCase();
const TOPIC_ACTION_EXECUTED = keccak256Hex(
  utf8ToBytes('SwarmActionExecuted(address,uint64,uint64,uint64)')
).toLowerCase();
const TOPIC_TARGET_BDA = keccak256Hex(
  utf8ToBytes('TargetBdaAssessed(address,uint64,uint64,uint64,uint64,uint64)')
).toLowerCase();
const TOPIC_SUBNET_HELP_REQUESTED = keccak256Hex(
  utf8ToBytes('SubnetHelpRequested(address,uint64,uint64,uint64,uint64,uint64)')
).toLowerCase();
const TOPIC_SUBNET_REALLOCATED = keccak256Hex(
  utf8ToBytes('SubnetDroneReallocated(address,uint64,uint64,uint64,uint64,uint64)')
).toLowerCase();

// Friendly Target Catalog (1..=8)
const TARGET_TYPES = {
  1: 'SAM Radar',
  2: 'Command Post',
  3: 'Missile Launcher',
  4: 'Jammer Tower',
  5: 'Fuel Depot',
  6: 'Armor Column',
  7: 'Hardened Bunker',
  8: 'Forward Airpad',
};

const TARGET_SHORT_CODES = {
  1: 'RADAR',
  2: 'CMD',
  3: 'LAUNCHER',
  4: 'JAMMER',
  5: 'DEPOT',
  6: 'ARMOR',
  7: 'BUNKER',
  8: 'AIRPAD',
};

// Up to 6 distinct connected unit squares matching `TARGET_POLYOMINOES` in `examples/swarm-mesh/src/main.rs`
// (each present target randomizes `1..=6` units at launch, hidden until Recon sensor contact!)
const TARGET_POLYOMINOES = {
  1: {
    shapeLabel: 'Radar Battery',
    cells: [
      [0, 0],
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
      [2, 0],
    ],
  },
  2: {
    shapeLabel: 'HQ Complex',
    cells: [
      [0, 0],
      [0, -1],
      [1, 0],
      [2, 0],
      [0, 1],
      [1, -1],
    ],
  },
  3: {
    shapeLabel: 'Launcher Convoy',
    cells: [
      [0, 0],
      [-1, 0],
      [1, 0],
      [2, 0],
      [-2, 0],
      [0, 1],
    ],
  },
  4: {
    shapeLabel: 'Jammer Array',
    cells: [
      [0, 0],
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
      [1, -1],
    ],
  },
  5: {
    shapeLabel: 'Fuel Depot',
    cells: [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
      [-1, 0],
      [-1, 1],
    ],
  },
  6: {
    shapeLabel: 'Armor Column',
    cells: [
      [0, 0],
      [-1, 0],
      [0, 1],
      [1, 1],
      [-1, -1],
      [1, 0],
    ],
  },
  7: {
    shapeLabel: 'Bunker Complex',
    cells: [
      [0, 0],
      [-1, 0],
      [1, 0],
      [-1, 1],
      [1, 1],
      [0, -1],
    ],
  },
  8: {
    shapeLabel: 'Forward Airpad',
    cells: [
      [0, 0],
      [-1, 0],
      [1, 0],
      [-1, -1],
      [1, -1],
      [0, 1],
    ],
  },
};

const SUBCELL_COLORS = ['#fb7185', '#fbbf24', '#38bdf8', '#c084fc', '#34d399', '#fb923c'];

const BDA_GRADES = {
  0: { label: 'Assessing…', badgeCls: 'sm-pill-cyan', cardCls: '', fillCls: '', color: '#38bdf8' },
  1: { label: 'Light Damage', badgeCls: 'sm-pill-cyan', cardCls: '', fillCls: 'bda-warn', color: '#38bdf8' },
  2: { label: 'Heavy Damage', badgeCls: 'sm-pill-amber', cardCls: 'critical', fillCls: 'bda-warn', color: '#f59e0b' },
  3: { label: 'Neutralized', badgeCls: 'sm-pill-emerald', cardCls: 'neutralized', fillCls: 'bda-ok', color: '#10b981' },
  4: { label: 'Empty Zone', badgeCls: 'sm-pill-slate', cardCls: '', fillCls: 'bda-muted', color: '#94a3b8' },
  5: { label: 'Unverified', badgeCls: 'sm-pill-rose', cardCls: '', fillCls: 'bda-warn', color: '#fb7185' },
};

const DRONE_CLASSES = {
  1: 'Validator',
  2: 'Repeater',
  3: 'Decoy',
  4: 'Strike Pod',
};

const VALIDATOR_CAPS = {
  1: 'Recon Only',
  2: 'Attack Only',
  3: 'Recon + Attack',
};

const DRONE_STATUS_PILLS = {
  0: ['At Base', 'sm-pill-slate'],
  1: ['En Route', 'sm-pill-cyan'],
  2: ['Searching', 'sm-pill-amber'],
  3: ['Holding', 'sm-pill-cyan'],
  4: ['Target Locked', 'sm-pill-emerald'],
  5: ['Zone Cleared', 'sm-pill-emerald'],
  6: ['Attacked', 'sm-pill-emerald'],
  7: ['Expended', 'sm-pill-rose'],
  8: ['BDA Check', 'sm-pill-cyan'],
  9: ['BDA Done', 'sm-pill-emerald'],
  10: ['Offline', 'sm-pill-rose'],
  11: ['⇄ Reinforcing', 'sm-pill-amber'],
};

const FORMATIONS = {
  0: 'V-Wedge',
  1: 'Side-by-Side Line',
  2: 'Diamond',
  3: 'Echelon',
};

const SECTOR_OFFSETS_16 = [
  [82, 0],
  [71, -41],
  [41, -71],
  [0, -82],
  [-41, -71],
  [-71, -41],
  [-82, 0],
  [-71, 41],
  [-41, 71],
  [0, 82],
  [41, 71],
  [71, 41],
  [28, -28],
  [-28, -28],
  [-28, 28],
  [28, 28],
];

const PRESETS = {
  default3x4: {
    ao: { xMin: 40, yMin: 40, xMax: 2360, yMax: 1400 },
    formation: 2,
    separation: 88,
    targets: [
      { type: 1, x: 1580, y: 300, radius: 230, reconQuota: 4, engageQuota: 4, hint: 2 },
      { type: 3, x: 2060, y: 720, radius: 230, reconQuota: 4, engageQuota: 4, hint: 0 },
      { type: 6, x: 1580, y: 1140, radius: 230, reconQuota: 4, engageQuota: 4, hint: 1 },
    ],
    drones: [
      { classCode: 1, capability: 3, subnet: 1 },
      { classCode: 1, capability: 3, subnet: 1 },
      { classCode: 1, capability: 3, subnet: 1 },
      { classCode: 1, capability: 3, subnet: 1 },
      { classCode: 1, capability: 3, subnet: 2 },
      { classCode: 1, capability: 3, subnet: 2 },
      { classCode: 1, capability: 3, subnet: 2 },
      { classCode: 1, capability: 3, subnet: 2 },
      { classCode: 1, capability: 3, subnet: 3 },
      { classCode: 1, capability: 3, subnet: 3 },
      { classCode: 1, capability: 3, subnet: 3 },
      { classCode: 1, capability: 3, subnet: 3 },
    ],
  },
  exact: {
    ao: { xMin: 40, yMin: 40, xMax: 2360, yMax: 1400 },
    formation: 0,
    separation: 88,
    targets: [
      { type: 1, x: 1380, y: 340, radius: 150, reconQuota: 1, engageQuota: 3, hint: 1 },
      { type: 2, x: 1920, y: 310, radius: 150, reconQuota: 1, engageQuota: 3, hint: 0 },
      { type: 5, x: 1440, y: 1090, radius: 150, reconQuota: 1, engageQuota: 3, hint: 1 },
      { type: 8, x: 2040, y: 980, radius: 180, reconQuota: 1, engageQuota: 3, hint: 0 },
    ],
    drones: [
      { classCode: 1, capability: 3, subnet: 1 },
      { classCode: 1, capability: 2, subnet: 1 },
      { classCode: 4, capability: 0, subnet: 1 },
      { classCode: 1, capability: 3, subnet: 2 },
      { classCode: 4, capability: 0, subnet: 2 },
      { classCode: 1, capability: 3, subnet: 3 },
      { classCode: 1, capability: 2, subnet: 3 },
      { classCode: 4, capability: 0, subnet: 3 },
      { classCode: 1, capability: 3, subnet: 4 },
      { classCode: 4, capability: 0, subnet: 4 },
      { classCode: 2, capability: 0, subnet: 0 },
    ],
  },
  search: {
    ao: { xMin: 40, yMin: 40, xMax: 2360, yMax: 1400 },
    formation: 2,
    separation: 88,
    targets: [
      { type: 1, x: 1380, y: 330, radius: 240, reconQuota: 2, engageQuota: 3, hint: 2 },
      { type: 3, x: 1990, y: 320, radius: 240, reconQuota: 2, engageQuota: 3, hint: 0 },
      { type: 6, x: 2060, y: 880, radius: 240, reconQuota: 2, engageQuota: 3, hint: 2 },
      { type: 2, x: 1420, y: 820, radius: 150, reconQuota: 1, engageQuota: 2, hint: 1 },
      { type: 5, x: 1740, y: 1180, radius: 150, reconQuota: 1, engageQuota: 2, hint: 1 },
    ],
    drones: [
      { classCode: 1, capability: 1, subnet: 1 },
      { classCode: 1, capability: 3, subnet: 1 },
      { classCode: 4, capability: 0, subnet: 1 },
      { classCode: 1, capability: 1, subnet: 2 },
      { classCode: 1, capability: 3, subnet: 2 },
      { classCode: 4, capability: 0, subnet: 2 },
      { classCode: 1, capability: 3, subnet: 3 },
      { classCode: 1, capability: 3, subnet: 3 },
      { classCode: 4, capability: 0, subnet: 3 },
      { classCode: 1, capability: 3, subnet: 4 },
      { classCode: 4, capability: 0, subnet: 4 },
      { classCode: 1, capability: 3, subnet: 5 },
      { classCode: 2, capability: 0, subnet: 0 },
    ],
  },
  missing: {
    ao: { xMin: 40, yMin: 40, xMax: 2360, yMax: 1400 },
    formation: 1,
    separation: 88,
    targets: [
      { type: 7, x: 1320, y: 310, radius: 180, reconQuota: 1, engageQuota: 3, hint: 1 },
      { type: 6, x: 1770, y: 300, radius: 240, reconQuota: 2, engageQuota: 2, hint: 2 },
      { type: 4, x: 2130, y: 500, radius: 240, reconQuota: 2, engageQuota: 2, hint: 3 }, // Empty / Vacated Zone!
      { type: 1, x: 2080, y: 1080, radius: 210, reconQuota: 2, engageQuota: 2, hint: 0 },
      { type: 8, x: 1360, y: 1060, radius: 150, reconQuota: 1, engageQuota: 2, hint: 1 },
      { type: 5, x: 1730, y: 820, radius: 150, reconQuota: 1, engageQuota: 2, hint: 1 },
    ],
    drones: [
      { classCode: 1, capability: 3, subnet: 1 },
      { classCode: 4, capability: 0, subnet: 1 },
      { classCode: 1, capability: 1, subnet: 2 },
      { classCode: 1, capability: 3, subnet: 2 },
      { classCode: 4, capability: 0, subnet: 2 },
      { classCode: 1, capability: 1, subnet: 3 },
      { classCode: 1, capability: 3, subnet: 3 },
      { classCode: 1, capability: 3, subnet: 4 },
      { classCode: 1, capability: 3, subnet: 4 },
      { classCode: 4, capability: 0, subnet: 4 },
      { classCode: 1, capability: 3, subnet: 5 },
      { classCode: 1, capability: 3, subnet: 6 },
      { classCode: 2, capability: 0, subnet: 0 },
    ],
  },
};

const wallet = new SlxWalletManager();
let rpcUrl = getDefaultNodeWsUrl();
let contractAddr = '';
let stopWatcher = null;
let unifiedHdr = null;

let cfgState = JSON.parse(JSON.stringify(PRESETS.default3x4));
let selectedCfgTargetIdx = 0;
let activeStageView = 'plan';

let missionView = null;
let eventFeed = [];
let txBusy = false;
let launchingMission = false;
let launchMinExpectedMissionId = 0;
let missionTxFailed = false;
let autoRunning = false;
let autoLoopToken = 0;
let hasRecordedAssoc = false;
let dismissedMissionId = 0;
let lastResolvedMyId = ZERO_ADDR;
let animStartMs = 0;
let pulseCommandMs = 0;
const ANIM_DUR_MS = 480;

// Return-to-Base (RTB) Post-BDA Flight & Real Telemetry Sync State
let rtbState = {
  missionId: 0,
  active: false,
  completed: false,
  startMs: 0,
  lastUiTickMs: 0,
  subnetLedgerSynced: false,
  byDrone: {}, // idx -> { fromX, fromY, toX, toY, curX, curY, progress, inBaseRange, landed, frozenExpectedBat, frozenExpectedAmmo }
};

// Per-Target Search Duration State (First Drone Entering Target Area -> All Target Units/Parts Found)
let targetSearchTiming = {
  missionId: 0,
  lastStepNum: 0,
  lastStepTsMs: 0,
  lastUiTickMs: 0,
  byTarget: {}, // tIdx -> { enteredStep, enteredAtMs, enteredWallMs, foundStep, foundElapsedMs, exhaustedElapsedMs, announced }
};

const SUBNET_PALETTE = [
  { stroke: '#38bdf8', fill: 'rgba(56, 189, 248, 0.055)', label: '#7dd3fc' }, // Subnet 1 (T1)
  { stroke: '#c084fc', fill: 'rgba(192, 132, 252, 0.055)', label: '#e9d5ff' }, // Subnet 2 (T2)
  { stroke: '#fbbf24', fill: 'rgba(251, 191, 36, 0.055)', label: '#fde047' }, // Subnet 3 (T3)
  { stroke: '#2dd4bf', fill: 'rgba(45, 212, 191, 0.055)', label: '#99f6e4' }, // Subnet 4 (T4)
  { stroke: '#f472b6', fill: 'rgba(244, 114, 182, 0.055)', label: '#fbcfe8' }, // Subnet 5 (T5)
  { stroke: '#a3e635', fill: 'rgba(163, 230, 53, 0.055)', label: '#d9f99d' }, // Subnet 6 (T6)
  { stroke: '#fb923c', fill: 'rgba(251, 146, 60, 0.055)', label: '#fed7aa' }, // Subnet 7 (T7)
  { stroke: '#818cf8', fill: 'rgba(129, 140, 248, 0.055)', label: '#c7d2fe' }, // Subnet 8 (T8)
];

const RECON_ARC_PALETTE = [
  {
    stroke: '#38bdf8',
    fill: 'rgba(56, 189, 248, 0.24)',
    tint: 'rgba(56, 189, 248, 0.06)',
    swath: 'rgba(56, 189, 248, 0.075)',
  },
  {
    stroke: '#34d399',
    fill: 'rgba(52, 211, 153, 0.24)',
    tint: 'rgba(52, 211, 153, 0.06)',
    swath: 'rgba(52, 211, 153, 0.075)',
  },
  {
    stroke: '#e879f9',
    fill: 'rgba(232, 121, 249, 0.24)',
    tint: 'rgba(232, 121, 249, 0.06)',
    swath: 'rgba(232, 121, 249, 0.075)',
  },
  {
    stroke: '#fbbf24',
    fill: 'rgba(251, 191, 36, 0.24)',
    tint: 'rgba(251, 191, 36, 0.06)',
    swath: 'rgba(251, 191, 36, 0.075)',
  },
];

const patternOverlay = {
  wedges: true,
  paths: true,
  trails: true,
};

let droneTrails = { missionId: -1, lastStep: -1, byDrone: {} };
let canvasDpr = 1;
let lastRosterHighlightIdx = -1;
let lastRosterChangeMs = 0;

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
}

function writeU16BE(buf, offset, val) {
  const v = clamp(val, 0, 0xffff);
  buf[offset] = (v >> 8) & 0xff;
  buf[offset + 1] = v & 0xff;
}

function pctToRangeKm(batPct) {
  return ((clamp(batPct, 0, 100) / 100) * FULL_BATTERY_RANGE_KM).toFixed(1);
}

function getDroneMaxAmmo(classCode, capability) {
  const cls = Number(classCode);
  const cap = Number(capability);
  if (cls === 1) {
    if (cap === 2) return 3; // Attack-Only Validator carries 3 rounds
    if (cap === 3) return 2; // Recon + Attack Validator carries 2 rounds
    return 0; // Recon-Only Validator carries sensors only
  }
  if (cls === 4) return 1; // 1-Way Strike Pod warhead
  return 0; // Repeater / Decoy
}

function getFriendlyDroneRole(classCode, capability) {
  const cls = Number(classCode);
  const cap = Number(capability);
  if (cls === 1) {
    return `⬡ ${VALIDATOR_CAPS[cap] || 'Recon + Attack'}`;
  }
  if (cls === 2) return '📡 Radio Repeater';
  if (cls === 3) return '🎭 Decoy Drone';
  return '💥 Strike Pod (1-Way)';
}

function rotateCellOffsetJs(dx, dy, rotation) {
  switch ((rotation || 0) & 3) {
    case 1:
      return [-dy, dx];
    case 2:
      return [-dx, -dy];
    case 3:
      return [dy, -dx];
    default:
      return [dx, dy];
  }
}

function getDiscoveredTargetSubcells(tg, ao) {
  if (Array.isArray(tg.units) && tg.units.length > 0) {
    const out = [];
    for (let idx = 0; idx < tg.units.length; idx++) {
      const u = tg.units[idx];
      if (u && u.wx <= COORD_X_MAX && u.wy <= COORD_Y_MAX) {
        out.push({
          idx,
          displayNum: out.length + 1,
          wx: clamp(u.wx, ao.xMin, ao.xMax),
          wy: clamp(u.wy, ao.yMin, ao.yMax),
          hit: (tg.engagedCellMask & (1 << idx)) !== 0,
        });
      }
    }
    if (out.length > 0) return out;
  }
  if (tg.identifiedX > COORD_X_MAX || tg.identifiedY > COORD_Y_MAX) {
    return [];
  }
  const poly = TARGET_POLYOMINOES[tg.targetType] || TARGET_POLYOMINOES[1];
  const unitCnt = clamp(tg.cellCount || 1, 1, poly.cells.length);
  return poly.cells.slice(0, unitCnt).map(([dx, dy], idx) => {
    const [rx, ry] = rotateCellOffsetJs(dx, dy, tg.rotation);
    const wx = clamp(tg.identifiedX + rx * TARGET_CELL_SIZE, ao.xMin, ao.xMax);
    const wy = clamp(tg.identifiedY + ry * TARGET_CELL_SIZE, ao.yMin, ao.yMax);
    return {
      idx,
      displayNum: idx + 1,
      wx,
      wy,
      hit: (tg.engagedCellMask & (1 << idx)) !== 0,
    };
  });
}

function outerStartSectorJs(rank, teamSize) {
  const k = Math.max(1, teamSize || 1);
  const base = k === 1 ? 6 : 3;
  return (base + Math.floor(((rank % k) * 12) / k)) % 12;
}

function outerSectorOwnerRankJs(sec, teamSize) {
  const k = Math.max(1, teamSize || 1);
  if (k <= 1) return 0;
  const rel = (((sec - 3) % 12) + 12) % 12;
  return Math.min(k - 1, Math.floor((rel * k) / 12));
}

function getHomeBaseCoords(ao, totalDrones = 8) {
  const n = Math.max(1, Math.min(MAX_DRONES, Number(totalDrones) || 1));
  const cols = n <= 5 ? 1 : 2;
  const baseX =
    ao.xMax > ao.xMin + 460
      ? cols === 1
        ? ao.xMin + 118
        : ao.xMin + 178
      : ao.xMin + Math.floor((ao.xMax - ao.xMin) / 6);
  const baseY = Math.floor((ao.yMin + ao.yMax) / 2);
  return [baseX, baseY];
}

function getHomeBaseLayout(ao, totalDrones) {
  const n = Math.max(1, Math.min(MAX_DRONES, Number(totalDrones) || 1));
  const [baseX, baseY] = getHomeBaseCoords(ao, n);
  const cols = n <= 5 ? 1 : 2;
  const rows = Math.max(1, Math.ceil(n / cols));
  const availSpanY = Math.max(320, ao.yMax - ao.yMin - 160);
  const rowStep = Math.min(rows <= 6 ? 110 : 96, Math.floor(availSpanY / Math.max(1, rows)));
  const colStep = cols === 1 ? 0 : 96;
  const bayW = 86;
  const bayH = Math.min(82, Math.max(66, rowStep - 12));
  const quadGap = cols === 2 && rows === 6 ? 34 : 0;
  const totalSpanY = (rows - 1) * rowStep + (quadGap ? 2 * quadGap : 0);
  const padW = cols === 1 ? bayW + 26 : colStep + bayW + 26;
  const padH = totalSpanY + bayH + 30;
  const yStart = baseY - Math.floor(totalSpanY / 2);

  const bays = [];
  for (let i = 0; i < n; i++) {
    const col = cols === 1 ? 0 : i % 2;
    const row = cols === 1 ? i : Math.floor(i / 2);
    const extraQuadY = quadGap ? Math.floor(row / 2) * quadGap : 0;
    const cx = cols === 1 ? baseX : baseX - Math.floor(colStep / 2) + col * colStep;
    const cy = clamp(yStart + row * rowStep + extraQuadY, ao.yMin + 56, ao.yMax - 56);
    bays.push({
      idx: i,
      col,
      row,
      cx,
      cy,
      droneX: cx,
      droneY: cy,
      bayW,
      bayH,
    });
  }

  return {
    baseX,
    baseY,
    cols,
    rows,
    padW,
    padH,
    bays,
  };
}

function getBaseLandingCoords(ao, droneIdx, totalDrones) {
  const layout = getHomeBaseLayout(ao, totalDrones);
  const bay = layout.bays[clamp(droneIdx, 0, layout.bays.length - 1)] || layout.bays[0];
  return [bay.droneX, bay.droneY];
}

function estimateSubareaAcquisitionTime(radius, reconCount) {
  const r = clamp(radius, 36, 420);
  const k = Math.max(1, Math.min(12, reconCount || 1));
  if (r <= RECON_SENSOR_RADIUS) {
    return {
      avgSteps: 1,
      maxSteps: 1,
      avgSec: STEP_WALL_SEC.toFixed(1),
      maxSec: STEP_WALL_SEC.toFixed(1),
    };
  }
  const outerStart = outerStartSectorJs(0, k);
  const outerCount = Math.ceil(12 / k);
  const innerCount = Math.ceil(4 / k);
  const seq = [];
  for (let s = 0; s < outerCount; s++) seq.push(SECTOR_OFFSETS_16[(outerStart + s) % 12]);
  for (let q = 0; q < innerCount; q++) seq.push(SECTOR_OFFSETS_16[12 + q]);

  let arcLen = 0;
  for (let j = 0; j < seq.length - 1; j++) {
    const dx = ((seq[j + 1][0] - seq[j][0]) * r) / 100;
    const dy = ((seq[j + 1][1] - seq[j][1]) * r) / 100;
    arcLen += Math.hypot(dx, dy);
  }
  const effTravel = Math.max(85, arcLen - RECON_SENSOR_RADIUS * 0.45);
  const sectorSteps = Math.ceil(16 / k);
  const maxSteps = Math.max(sectorSteps, Math.ceil(effTravel / RECON_SEARCH_SPEED));
  const avgSteps = Math.max(sectorSteps, Math.round(maxSteps * 0.92));
  return {
    avgSteps,
    maxSteps,
    avgSec: (avgSteps * STEP_WALL_SEC).toFixed(1),
    maxSec: (maxSteps * STEP_WALL_SEC).toFixed(1),
  };
}

function resetRtbState() {
  rtbState = {
    missionId: 0,
    active: false,
    completed: false,
    startMs: 0,
    lastUiTickMs: 0,
    subnetLedgerSynced: false,
    byDrone: {},
  };
}

function resetTargetSearchTiming() {
  targetSearchTiming = {
    missionId: 0,
    lastStepNum: 0,
    lastStepTsMs: 0,
    lastUiTickMs: 0,
    byTarget: {},
  };
}

function getSearchTimingStorageKey(missionId) {
  return `slx_sm_search_t_${(contractAddr || '').toLowerCase()}_${Number(missionId) || 0}`;
}

function saveTargetSearchTiming() {
  if (!targetSearchTiming.missionId) return;
  try {
    const serialized = {};
    for (const [k, v] of Object.entries(targetSearchTiming.byTarget)) {
      serialized[k] = {
        enteredStep: v.enteredStep || 0,
        enteredWallMs: v.enteredWallMs || 0,
        foundStep: v.foundStep || 0,
        foundElapsedMs: v.foundElapsedMs ?? null,
        exhaustedElapsedMs: v.exhaustedElapsedMs ?? null,
        announced: Boolean(v.announced),
      };
    }
    sessionStorage.setItem(
      getSearchTimingStorageKey(targetSearchTiming.missionId),
      JSON.stringify({ missionId: targetSearchTiming.missionId, byTarget: serialized })
    );
  } catch (_) {}
}

function loadTargetSearchTiming(missionId, nowPerfMs) {
  try {
    const raw = sessionStorage.getItem(getSearchTimingStorageKey(missionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.missionId !== missionId || typeof parsed.byTarget !== 'object') {
      return null;
    }
    const wallNow = Date.now();
    const byTarget = {};
    for (const [k, v] of Object.entries(parsed.byTarget)) {
      const enteredWallMs = Number(v.enteredWallMs) || 0;
      const enteredAtMs =
        enteredWallMs > 0 ? Math.max(1, nowPerfMs - Math.max(0, wallNow - enteredWallMs)) : 0;
      byTarget[k] = {
        enteredStep: Number(v.enteredStep) || 0,
        enteredAtMs,
        enteredWallMs,
        foundStep: Number(v.foundStep) || 0,
        foundElapsedMs: v.foundElapsedMs != null ? Number(v.foundElapsedMs) : null,
        exhaustedElapsedMs: v.exhaustedElapsedMs != null ? Number(v.exhaustedElapsedMs) : null,
        announced: Boolean(v.announced),
      };
    }
    return byTarget;
  } catch (_) {
    return null;
  }
}

function computeSegmentCircleEntry(px0, py0, px1, py1, cx, cy, radius) {
  const dx0 = px0 - cx;
  const dy0 = py0 - cy;
  const d0 = Math.hypot(dx0, dy0);
  const d1 = Math.hypot(px1 - cx, py1 - cy);
  if (d0 <= radius) {
    return { entered: true, frac: 0 };
  }
  const vx = px1 - px0;
  const vy = py1 - py0;
  const a = vx * vx + vy * vy;
  if (a < 1e-6) {
    return { entered: d1 <= radius, frac: 0 };
  }
  const b = 2 * (dx0 * vx + dy0 * vy);
  const c = dx0 * dx0 + dy0 * dy0 - radius * radius;
  const disc = b * b - 4 * a * c;
  if (disc >= 0) {
    const sqrtDisc = Math.sqrt(disc);
    const f1 = (-b - sqrtDisc) / (2 * a);
    if (f1 >= 0 && f1 <= 1) {
      return { entered: true, frac: clamp(Math.round(f1 * 100), 6, 88) / 100 };
    }
  }
  if (d1 <= radius) {
    const fLin = (d0 - radius) / Math.max(1, d0 - d1);
    return { entered: true, frac: clamp(Math.round(fLin * 100), 6, 88) / 100 };
  }
  return { entered: false, frac: 1 };
}

function formatSearchDurationSec(ms) {
  const sec = Math.max(0.1, Number(ms || 0) / 1000);
  return `${sec.toFixed(1)}s`;
}

function updateTargetSearchTiming(parsed, hadPrevMission) {
  const h = parsed?.header;
  if (!h || h.phase === 0 || !h.missionId) {
    resetTargetSearchTiming();
    return;
  }
  const nowMs = performance.now();
  const wallNow = Date.now();

  if (targetSearchTiming.missionId !== h.missionId) {
    const restored = loadTargetSearchTiming(h.missionId, nowMs);
    targetSearchTiming = {
      missionId: h.missionId,
      lastStepNum: h.stepNum,
      lastStepTsMs: nowMs,
      lastUiTickMs: nowMs,
      byTarget: restored || {},
    };
  }

  let perStepDurMs = Math.round(STEP_WALL_SEC * 1000);
  if (h.stepNum > targetSearchTiming.lastStepNum && targetSearchTiming.lastStepTsMs > 0) {
    const rawDt = nowMs - targetSearchTiming.lastStepTsMs;
    const stepDelta = Math.max(1, h.stepNum - targetSearchTiming.lastStepNum);
    perStepDurMs = clamp(Math.round(rawDt / stepDelta), 900, 4200);
  }
  if (h.stepNum !== targetSearchTiming.lastStepNum) {
    targetSearchTiming.lastStepNum = h.stepNum;
    targetSearchTiming.lastStepTsMs = nowMs;
  }

  const ao = { xMin: h.aoXMin, yMin: h.aoYMin, xMax: h.aoXMax, yMax: h.aoYMax };
  let dirty = false;

  for (const t of parsed.targets) {
    let rec = targetSearchTiming.byTarget[t.idx];
    if (!rec) {
      rec = {
        enteredStep: 0,
        enteredAtMs: 0,
        enteredWallMs: 0,
        foundStep: 0,
        foundElapsedMs: null,
        exhaustedElapsedMs: null,
        announced: false,
      };
      targetSearchTiming.byTarget[t.idx] = rec;
    }

    const isFound = t.state === 3 || t.state === 5 || t.state === 6;
    const isEmpty = t.state === 4 || t.bdaGrade === 4;
    const assignedDrones = parsed.drones.filter((d) => d.assignedTarget === t.idx && d.connected);

    let anyEntered = false;
    let minEntryFrac = 1;
    let minCurDist = Infinity;

    for (const d of assignedDrones) {
      const [bayX, bayY] = getBaseLandingCoords(ao, d.idx, h.droneCount || parsed.drones.length);
      const px0 = h.phase === 1 && h.stepNum <= 1 ? bayX : d.prevX;
      const py0 = h.phase === 1 && h.stepNum <= 1 ? bayY : d.prevY;
      const px1 = h.phase === 1 && h.stepNum === 0 ? bayX : d.x;
      const py1 = h.phase === 1 && h.stepNum === 0 ? bayY : d.y;
      const curD = Math.hypot(px1 - t.lkX, py1 - t.lkY);
      if (curD < minCurDist) minCurDist = curD;

      if (h.stepNum >= 1) {
        const hit = computeSegmentCircleEntry(px0, py0, px1, py1, t.lkX, t.lkY, t.errorRadius);
        if (hit.entered) {
          anyEntered = true;
          if (hit.frac < minEntryFrac) minEntryFrac = hit.frac;
        }
      }
    }

    // If sensor contact occurred just outside the perimeter (120m sensor catching an outer-rim subcell), treat effective entry radius as `minCurDist + 28`
    if (!anyEntered && h.stepNum >= 1 && (isFound || isEmpty) && Number.isFinite(minCurDist)) {
      const effR = Math.max(t.errorRadius, Math.round(minCurDist + 28));
      for (const d of assignedDrones) {
        const [bayX, bayY] = getBaseLandingCoords(ao, d.idx, h.droneCount || parsed.drones.length);
        const px0 = h.phase === 1 && h.stepNum <= 1 ? bayX : d.prevX;
        const py0 = h.phase === 1 && h.stepNum <= 1 ? bayY : d.prevY;
        const px1 = d.x;
        const py1 = d.y;
        const hit = computeSegmentCircleEntry(px0, py0, px1, py1, t.lkX, t.lkY, effR);
        if (hit.entered) {
          anyEntered = true;
          if (hit.frac < minEntryFrac) minEntryFrac = hit.frac;
        }
      }
      if (!anyEntered) {
        anyEntered = true;
        minEntryFrac = 0.45;
      }
    }

    const coldHistoricalLoad = !hadPrevMission && !autoRunning && !rec.enteredAtMs;
    if (coldHistoricalLoad) {
      const est = estimateSubareaAcquisitionTime(t.errorRadius, Math.max(1, t.reconQuota));
      if (isFound && rec.foundElapsedMs == null) {
        const frac = clamp(Math.max(24, t.searchedPct || 35), 22, 100) / 100;
        rec.foundElapsedMs = Math.max(800, Math.round(est.maxSteps * frac * STEP_WALL_SEC * 1000));
        rec.announced = true;
        dirty = true;
      } else if (isEmpty && rec.exhaustedElapsedMs == null) {
        rec.exhaustedElapsedMs = Math.max(1600, Math.round(est.maxSteps * STEP_WALL_SEC * 1000));
        rec.announced = true;
        dirty = true;
      } else if (anyEntered && !rec.enteredAtMs) {
        const frac = clamp(Math.max(12, t.searchedPct || 18), 10, 90) / 100;
        const backMs = Math.max(500, Math.round(est.maxSteps * frac * STEP_WALL_SEC * 1000));
        rec.enteredStep = Math.max(1, h.stepNum);
        rec.enteredAtMs = nowMs - backMs;
        rec.enteredWallMs = wallNow - backMs;
        dirty = true;
      }
      continue;
    }

    if (anyEntered && !rec.enteredAtMs) {
      const effFrac = minEntryFrac <= 1 ? minEntryFrac : 0.45;
      const insideStepMs = Math.max(450, Math.round((1 - effFrac) * perStepDurMs));
      rec.enteredStep = Math.max(1, h.stepNum);
      rec.enteredAtMs = nowMs - insideStepMs;
      rec.enteredWallMs = wallNow - insideStepMs;
      dirty = true;
    }

    if (isFound && rec.foundElapsedMs == null) {
      const baseEnter = rec.enteredAtMs > 0 ? rec.enteredAtMs : nowMs - Math.round(perStepDurMs * 0.55);
      rec.foundStep = h.stepNum;
      rec.foundElapsedMs = Math.max(400, Math.round(nowMs - baseEnter));
      if (!rec.announced) {
        const unitsCnt = clamp(t.cellCount || 1, 1, 6);
        pushEventItem(
          `🎯 Target T${t.idx + 1} identified — ${unitsCnt} enemy unit${unitsCnt === 1 ? '' : 's'} found in ${formatSearchDurationSec(rec.foundElapsedMs)}`,
          'normal'
        );
        rec.announced = true;
      }
      dirty = true;
    } else if (isEmpty && rec.exhaustedElapsedMs == null) {
      const baseEnter = rec.enteredAtMs > 0 ? rec.enteredAtMs : nowMs - perStepDurMs;
      rec.foundStep = h.stepNum;
      rec.exhaustedElapsedMs = Math.max(800, Math.round(nowMs - baseEnter));
      rec.announced = true;
      dirty = true;
    }
  }

  if (dirty) {
    saveTargetSearchTiming();
  }
}

function getTargetSearchRightHtml(t, poly, nowMs = performance.now()) {
  const isFound = t.state === 3 || t.state === 5 || t.state === 6;
  const isEmpty = t.state === 4 || t.bdaGrade === 4;
  const rec =
    missionView && targetSearchTiming.missionId === missionView.header.missionId
      ? targetSearchTiming.byTarget[t.idx]
      : null;

  if (isFound) {
    const unitsCnt = clamp(t.cellCount || 1, 1, 6);
    const durHtml =
      rec && rec.foundElapsedMs != null
        ? ` <span style="color:#7dd3fc;">· ⏱ ${esc(formatSearchDurationSec(rec.foundElapsedMs))}</span>`
        : '';
    return `✓ ${unitsCnt} unit${unitsCnt === 1 ? '' : 's'}${durHtml}`;
  }

  if (isEmpty) {
    const durHtml =
      rec && rec.exhaustedElapsedMs != null
        ? ` <span style="color:#cbd5e1;">· ⏱ ${esc(formatSearchDurationSec(rec.exhaustedElapsedMs))}</span>`
        : '';
    return `∅ Empty${durHtml}`;
  }

  const spottedSoFar = countBitsU8(t.discoveredUnitMask || 0) || Number(t.cellCount || 0);
  const spottedTag =
    spottedSoFar > 0 ? ` <span style="color:#fda4af;">· ${spottedSoFar}u</span>` : '';

  if (rec && rec.enteredAtMs > 0) {
    const liveMs = Math.max(100, nowMs - rec.enteredAtMs);
    return `${t.searchedPct}%${spottedTag} <span style="color:#fde047;">· ⏱ ${esc(formatSearchDurationSec(liveMs))}</span>`;
  }

  return `${t.searchedPct}%${spottedTag}`;
}

function tickLiveTargetSearchTimers(nowMs) {
  if (!missionView || missionView.header.phase !== 1 || launchingMission) return;
  if (targetSearchTiming.missionId !== missionView.header.missionId) return;
  if (nowMs - targetSearchTiming.lastUiTickMs < 180) return;
  targetSearchTiming.lastUiTickMs = nowMs;

  for (const t of missionView.targets) {
    const isFound = t.state === 3 || t.state === 5 || t.state === 6;
    const isEmpty = t.state === 4 || t.bdaGrade === 4;
    if (isFound || isEmpty) continue;
    const rec = targetSearchTiming.byTarget[t.idx];
    if (!rec || !rec.enteredAtMs) continue;
    const el = document.querySelector(`[data-t-search-right="${t.idx}"]`);
    if (el) {
      const poly = TARGET_POLYOMINOES[t.targetType] || TARGET_POLYOMINOES[1];
      el.innerHTML = getTargetSearchRightHtml(t, poly, nowMs);
    }
  }
}

function resetDroneTrails() {
  droneTrails = { missionId: -1, lastStep: -1, byDrone: {} };
}

function recordMissionDroneTrail(parsed) {
  const h = parsed?.header;
  if (!h || h.phase === 0) {
    resetDroneTrails();
    return;
  }
  if (h.missionId !== droneTrails.missionId || h.stepNum < droneTrails.lastStep) {
    droneTrails = { missionId: h.missionId, lastStep: h.stepNum, byDrone: {} };
  }
  const ao = { xMin: h.aoXMin, yMin: h.aoYMin, xMax: h.aoXMax, yMax: h.aoYMax };
  droneTrails.lastStep = h.stepNum;
  for (const d of parsed.drones) {
    const [bayX, bayY] = getBaseLandingCoords(ao, d.idx, h.droneCount || parsed.drones.length);
    const effPrevX = h.phase === 1 && h.stepNum <= 1 ? bayX : d.prevX;
    const effPrevY = h.phase === 1 && h.stepNum <= 1 ? bayY : d.prevY;
    const effX = h.phase === 1 && h.stepNum === 0 ? bayX : d.x;
    const effY = h.phase === 1 && h.stepNum === 0 ? bayY : d.y;
    let list = droneTrails.byDrone[d.idx];
    if (!list) {
      list = [{ x: effPrevX, y: effPrevY }];
      droneTrails.byDrone[d.idx] = list;
    }
    const last = list[list.length - 1];
    if (!last || last.x !== effX || last.y !== effY) {
      list.push({ x: effX, y: effY });
      if (list.length > 64) list.shift();
    }
  }
}

/**
 * Computes EXPECTED (blind Home Base dead-reckoning while drone is beyond `BASE_COMMS_RANGE`)
 * vs REAL (actual on-chain + return-leg telemetry revealed inside `BASE_COMMS_RANGE` / at Home Base).
 */
function computeDroneTelemetryModel(d, parsed = missionView, overrideX = null, overrideY = null) {
  const maxAmmo = getDroneMaxAmmo(d.classCode, d.capability);
  if (!parsed || parsed.header.phase === 0) {
    return {
      inBaseRange: true,
      isReal: true,
      isLandedAtBase: true,
      signalBars: 3,
      linkMode: 'at-base',
      batPct: 100,
      rangeKm: pctToRangeKm(100),
      expectedBatPct: 100,
      ammoLeft: maxAmmo,
      maxAmmo,
      expectedAmmoLeft: maxAmmo,
      ammoNote: maxAmmo > 0 ? `${maxAmmo}/${maxAmmo} Ready` : 'No Ammo (Sensor/Relay)',
    };
  }

  const h = parsed.header;
  const ao = { xMin: h.aoXMin, yMin: h.aoYMin, xMax: h.aoXMax, yMax: h.aoYMax };
  const [baseX, baseY] = getHomeBaseCoords(ao, h.droneCount || parsed.drones.length);
  const rtbD = rtbState.missionId === h.missionId ? rtbState.byDrone[d.idx] : null;
  const curX = overrideX !== null ? overrideX : rtbD ? rtbD.curX : d.x;
  const curY = overrideY !== null ? overrideY : rtbD ? rtbD.curY : d.y;
  const distToBase = Math.hypot(curX - baseX, curY - baseY);
  const tg = d.assignedTarget < parsed.targets.length ? parsed.targets[d.assignedTarget] : null;
  const origIdx =
    typeof d.originTarget === 'number' && d.originTarget < parsed.targets.length
      ? d.originTarget
      : d.assignedTarget;
  const expectedTg = origIdx < parsed.targets.length ? parsed.targets[origIdx] : tg;

  // 1. EXPECTED Battery & Ammo (computed purely from Home Base's pre-launch estimate on original subnet without direct link)
  const plannedTargetDist = expectedTg
    ? Math.hypot(expectedTg.lkX - baseX, expectedTg.lkY - baseY)
    : (ao.xMax - ao.xMin) * 0.38;
  const nominalOutBurn = Math.round(plannedTargetDist / 115) + h.stepNum * 3;
  const rtbProg = rtbD ? rtbD.progress : 0;
  const nominalReturnBurn = Math.round((plannedTargetDist / 125) * rtbProg);
  const rawExpectedBat =
    d.classCode === 4 && h.phase >= 2
      ? 0
      : clamp(100 - nominalOutBurn - nominalReturnBurn, 14, 98);
  const expectedBatPct = rtbD?.frozenExpectedBat ?? rawExpectedBat;

  let expectedAmmoLeft = maxAmmo;
  if (maxAmmo > 0 && h.phase >= 2) {
    if (d.classCode === 4) {
      expectedAmmoLeft = 0; // Base assumes 1-way Strike Pod detonated on Attack command
    } else {
      expectedAmmoLeft = Math.max(0, maxAmmo - 1); // Base assumes 1 round expended on primary strike
    }
  }
  if (rtbD && typeof rtbD.frozenExpectedAmmo === 'number') {
    expectedAmmoLeft = rtbD.frozenExpectedAmmo;
  }

  // 2. REAL Battery & Ammo (derived from actual on-chain state + actual flown path & target presence!)
  let trailDist = 0;
  const hist = droneTrails.byDrone[d.idx] || [];
  for (let k = 1; k < hist.length; k++) {
    trailDist += Math.hypot(hist[k].x - hist[k - 1].x, hist[k].y - hist[k - 1].y);
  }
  const returnLegDist = rtbD
    ? Math.hypot(rtbD.toX - rtbD.fromX, rtbD.toY - rtbD.fromY) * rtbD.progress
    : 0;
  // Deterministic maneuvers / headwind delta based on actual fog-of-war sweep vs straight line
  const actualSweepPenalty =
    d.searchPct >= 95 ? 7 : d.searchPct >= 50 ? 3 : tg && tg.errorRadius <= 160 ? -5 : -3;
  const returnBurnReal = Math.round(returnLegDist / 118);
  const realBatPct =
    d.status === 7 || !d.connected
      ? 0
      : clamp((d.battery || 82) - returnBurnReal - actualSweepPenalty, 9, 97);

  let realAmmoLeft = maxAmmo;
  let realAmmoReason = '';
  if (maxAmmo > 0) {
    if (d.status === 7) {
      realAmmoLeft = 0;
      realAmmoReason = 'Expended';
    } else if (typeof d.ammo === 'number') {
      realAmmoLeft = clamp(d.ammo, 0, maxAmmo);
      if (h.phase >= 2 && tg && tg.state === 4 && realAmmoLeft === maxAmmo) {
        realAmmoReason = 'Unfired (Empty)';
      } else if (
        typeof d.originTarget === 'number' &&
        d.originTarget < MAX_TARGETS &&
        d.originTarget !== d.assignedTarget
      ) {
        realAmmoReason = `Realloc S${d.originTarget + 1}→S${d.assignedTarget + 1}`;
      }
    } else if (h.phase < 2) {
      realAmmoLeft = maxAmmo;
    } else if (tg && tg.state === 4) {
      realAmmoLeft = maxAmmo;
      realAmmoReason = 'Unfired (Empty)';
    } else if (tg && tg.hitsApplied > 0) {
      realAmmoLeft = Math.max(0, maxAmmo - 1);
    }
  }

  // 3. Determine whether Home Base currently has Direct Radio Link (or synced Subnet Ledger) for REAL values!
  const physicallyInRange = d.connected && d.status !== 7 && distToBase <= BASE_COMMS_RANGE;
  const rtbSynced = Boolean(rtbD?.inBaseRange || rtbD?.landed);
  const expendedConfirmedByReturningPeers =
    (d.status === 7 || !d.connected) && Boolean(rtbState.subnetLedgerSynced);

  const isReal = physicallyInRange || rtbSynced || expendedConfirmedByReturningPeers;
  const isLandedAtBase = Boolean(rtbD?.landed);

  let linkMode = 'out-of-range';
  if (d.status === 7 || !d.connected) {
    linkMode = expendedConfirmedByReturningPeers ? 'expended-confirmed' : 'out-of-range';
  } else if (isLandedAtBase) {
    linkMode = 'landed-real';
  } else if (rtbSynced) {
    linkMode = 'returning-real';
  } else if (rtbD && rtbState.active) {
    linkMode = 'returning-expected';
  } else if (physicallyInRange) {
    linkMode = 'direct-live';
  }

  const shownBat = isReal ? realBatPct : expectedBatPct;
  const batDelta = realBatPct - expectedBatPct;

  let ammoNote = 'No Ammo';
  if (maxAmmo > 0) {
    if (isReal) {
      ammoNote = realAmmoReason
        ? `${realAmmoLeft}/${maxAmmo} · ${realAmmoReason}`
        : `${realAmmoLeft}/${maxAmmo} Rounds`;
    } else {
      ammoNote =
        d.classCode === 4 && h.phase >= 2
          ? `~0/${maxAmmo} (Est. Used)`
          : `~${expectedAmmoLeft}/${maxAmmo} Rounds`;
    }
  }

  const insideRadioLimit =
    d.status !== 7 && d.connected && (isLandedAtBase || distToBase <= BASE_COMMS_RANGE);
  let signalBars = 0;
  if (insideRadioLimit) {
    if (isLandedAtBase || distToBase <= BASE_COMMS_RANGE * 0.5) {
      signalBars = 3;
    } else if (distToBase <= BASE_COMMS_RANGE * 0.78) {
      signalBars = 2;
    } else {
      signalBars = 1;
    }
  }

  return {
    inBaseRange: physicallyInRange || rtbSynced,
    isReal,
    isLandedAtBase,
    signalBars,
    linkMode,
    curX,
    curY,
    batPct: shownBat,
    rangeKm: pctToRangeKm(shownBat),
    realBatPct,
    expectedBatPct,
    batDelta,
    ammoLeft: isReal ? realAmmoLeft : expectedAmmoLeft,
    realAmmoLeft,
    expectedAmmoLeft,
    maxAmmo,
    ammoNote,
  };
}

function startReturnToBaseSimulation({ instantComplete = false } = {}) {
  if (!missionView || missionView.header.phase < 4) return;
  const h = missionView.header;
  if (rtbState.missionId === h.missionId && (rtbState.active || rtbState.completed)) {
    return;
  }

  const ao = { xMin: h.aoXMin, yMin: h.aoYMin, xMax: h.aoXMax, yMax: h.aoYMax };
  const [baseX, baseY] = getHomeBaseCoords(ao, h.droneCount || missionView.drones.length);
  const byDrone = {};

  for (const d of missionView.drones) {
    const [toX, toY] = getBaseLandingCoords(ao, d.idx, missionView.drones.length);
    const snapPre = computeDroneTelemetryModel(d, missionView);
    const surviving = d.connected && d.status !== 7;
    const dist = Math.hypot(d.x - toX, d.y - toY);
    // Closer drones (like mid-map Repeaters) arrive slightly sooner than far-eastern drones
    const speedFactor = clamp(Math.round((dist / 2150) * 100), 48, 100) / 100;

    byDrone[d.idx] = {
      surviving,
      fromX: d.x,
      fromY: d.y,
      toX: surviving ? toX : d.x,
      toY: surviving ? toY : d.y,
      curX: instantComplete && surviving ? toX : d.x,
      curY: instantComplete && surviving ? toY : d.y,
      durationMs: Math.round(RTB_DURATION_MS * speedFactor),
      progress: instantComplete ? 1 : 0,
      inBaseRange:
        instantComplete || (surviving && Math.hypot(d.x - baseX, d.y - baseY) <= BASE_COMMS_RANGE),
      landed: instantComplete && surviving,
      frozenExpectedBat: snapPre.expectedBatPct,
      frozenExpectedAmmo: snapPre.expectedAmmoLeft,
    };
  }

  rtbState = {
    missionId: h.missionId,
    active: !instantComplete,
    completed: instantComplete,
    startMs: performance.now(),
    lastUiTickMs: performance.now(),
    subnetLedgerSynced: instantComplete,
    byDrone,
  };

  if (!instantComplete) {
    showCanvasBanner('↩ BDA Complete — Surviving Drones Returning to Home Base…');
  }
  renderAllUI();
}

function advanceRtbSimulationFrame(nowMs) {
  if (!rtbState.active || !missionView || rtbState.missionId !== missionView.header.missionId) {
    return;
  }
  const h = missionView.header;
  const ao = { xMin: h.aoXMin, yMin: h.aoYMin, xMax: h.aoXMax, yMax: h.aoYMax };
  const [baseX, baseY] = getHomeBaseCoords(ao, h.droneCount || missionView.drones.length);

  let allLanded = true;
  let stateMilestoneChanged = false;

  for (const d of missionView.drones) {
    const rd = rtbState.byDrone[d.idx];
    if (!rd || !rd.surviving) continue;

    const rawT = Math.min(1, Math.max(0, (nowMs - rtbState.startMs) / Math.max(900, rd.durationMs)));
    // Smooth ease-in-out flight curve
    const ease = rawT < 0.5 ? 2 * rawT * rawT : 1 - Math.pow(-2 * rawT + 2, 2) / 2;
    rd.progress = rawT;
    rd.curX = Math.round(rd.fromX + (rd.toX - rd.fromX) * ease);
    rd.curY = Math.round(rd.fromY + (rd.toY - rd.fromY) * ease);

    // Append sparse return breadcrumbs so flight trail reaches Home Base
    const trail = droneTrails.byDrone[d.idx];
    if (trail && trail.length > 0) {
      const lastPt = trail[trail.length - 1];
      if (Math.hypot(rd.curX - lastPt.x, rd.curY - lastPt.y) >= 65) {
        trail.push({ x: rd.curX, y: rd.curY });
        if (trail.length > 72) trail.shift();
      }
    }

    const nowInRange = Math.hypot(rd.curX - baseX, rd.curY - baseY) <= BASE_COMMS_RANGE;
    if (nowInRange && !rd.inBaseRange) {
      rd.inBaseRange = true;
      stateMilestoneChanged = true;
      if (d.isValidator && !rtbState.subnetLedgerSynced) {
        rtbState.subnetLedgerSynced = true;
      }
    }

    if (rawT >= 1) {
      if (!rd.landed) {
        rd.landed = true;
        rd.inBaseRange = true;
        stateMilestoneChanged = true;
      }
    } else {
      allLanded = false;
    }
  }

  if (allLanded) {
    rtbState.active = false;
    rtbState.completed = true;
    rtbState.subnetLedgerSynced = true;
    pushEventItem(
      '🏠 Swarm Returned to Home Base — Expected battery, range & ammo updated to REAL verified values!',
      'bda'
    );
    showCanvasBanner('🏠 Swarm Landed at Home Base — Real Battery, Range & Ammo Synced!');
    renderAllUI();
    return;
  }

  if (stateMilestoneChanged || nowMs - rtbState.lastUiTickMs >= 240) {
    rtbState.lastUiTickMs = nowMs;
    renderDronesSection();
    renderStatusBarsOnly();
  }
}

function computePreLaunchSearchPlan() {
  const ao = cfgState.ao;
  const targets = cfgState.targets.slice(0, MAX_TARGETS);
  const drones = cfgState.drones.slice(0, MAX_DRONES);
  const [baseX, baseY] = getHomeBaseCoords(ao, drones.length);

  const orderedTargets = targets.map((_, idx) => idx);
  orderedTargets.sort((a, b) => {
    const da = (targets[a].x - baseX) ** 2 + (targets[a].y - baseY) ** 2;
    const db = (targets[b].x - baseX) ** 2 + (targets[b].y - baseY) ** 2;
    return da - db;
  });

  const remRecon = targets.map((t) => clamp(t.reconQuota, 1, MAX_DRONES));
  const remEngage = targets.map((t) => clamp(t.engageQuota, 1, MAX_DRONES));
  const groupCounts = targets.map(() => 0);
  const reconCounts = targets.map(() => 0);
  const engageCounts = targets.map(() => 0);
  const reconDroneIdsByTarget = targets.map(() => []);
  const engageDroneIdsByTarget = targets.map(() => []);

  // Pass 1: Reserve quotas for drones with an explicit Subnet assignment (`1..=targets.length`)
  for (const cd of drones) {
    const cls = clamp(cd.classCode, 1, 4);
    const isVal = cls === 1;
    const cap = isVal ? clamp(cd.capability, 1, 3) : 0;
    const subPref = clamp(cd.subnet || 0, 0, targets.length);
    if (subPref >= 1 && subPref <= targets.length && cls !== 2) {
      const ti = subPref - 1;
      const canRec = (isVal && (cap === 1 || cap === 3)) || cls === 3;
      const canEng = (isVal && (cap === 2 || cap === 3)) || cls === 4;
      if (canRec && remRecon[ti] > 0) remRecon[ti]--;
      if (canEng && remEngage[ti] > 0) remEngage[ti]--;
    }
  }

  let repeaterIdx = 0;
  const plannedDrones = drones.map((cd, i) => {
    const cls = clamp(cd.classCode, 1, 4);
    const isValidator = cls === 1;
    const cap = isValidator ? clamp(cd.capability, 1, 3) : 0;
    const canRec = (isValidator && (cap === 1 || cap === 3)) || cls === 3;
    const canEng = (isValidator && (cap === 2 || cap === 3)) || cls === 4;
    const subPref = clamp(cd.subnet || 0, 0, targets.length);
    const hasExplicitSubnet = subPref >= 1 && subPref <= targets.length;
    const [bayStartX, bayStartY] = getBaseLandingCoords(ao, i, drones.length);

    if (cls === 2 && !hasExplicitSubnet) {
      const spanX = ao.xMax - ao.xMin;
      const rx = clamp(ao.xMin + Math.floor((spanX * 38) / 100), ao.xMin + 60, ao.xMax - 60);
      const ryOff =
        repeaterIdx === 0
          ? 0
          : ((repeaterIdx & 1) === 1 ? -1 : 1) *
            Math.floor((repeaterIdx + 1) / 2) *
            (cfgState.separation * 3);
      const ry = clamp(baseY + ryOff, ao.yMin + 60, ao.yMax - 60);
      repeaterIdx++;
      return {
        idx: i,
        classCode: cls,
        isValidator: false,
        capability: 0,
        canRec: false,
        canEng: false,
        assignedTarget: 0xff,
        slotInGroup: 0,
        reconRank: 0,
        reconTeamSize: 1,
        startX: bayStartX,
        startY: bayStartY,
        goalX: rx,
        goalY: ry,
        isStandoff: false,
      };
    }

    if (cls === 2 && hasExplicitSubnet) {
      const chosenT = subPref - 1;
      const slot = groupCounts[chosenT]++;
      const rx = clamp(targets[chosenT].x - targets[chosenT].radius - 84, ao.xMin + 60, ao.xMax - 60);
      const ry = clamp(targets[chosenT].y, ao.yMin + 60, ao.yMax - 60);
      return {
        idx: i,
        classCode: cls,
        isValidator: false,
        capability: 0,
        canRec: false,
        canEng: false,
        assignedTarget: chosenT,
        slotInGroup: slot,
        reconRank: 0,
        reconTeamSize: 1,
        startX: bayStartX,
        startY: bayStartY,
        goalX: rx,
        goalY: ry,
        isStandoff: false,
      };
    }

    let chosenT = orderedTargets[0] ?? 0;
    if (hasExplicitSubnet) {
      chosenT = subPref - 1;
    } else {
      let matched = false;
      if (canRec) {
        for (const ti of orderedTargets) {
          if (remRecon[ti] > 0) {
            chosenT = ti;
            matched = true;
            break;
          }
        }
      }
      if (!matched && canEng) {
        for (const ti of orderedTargets) {
          if (remEngage[ti] > 0) {
            chosenT = ti;
            matched = true;
            break;
          }
        }
      }
      if (!matched && orderedTargets.length > 0) {
        chosenT = orderedTargets[i % orderedTargets.length];
      }

      if (canRec && remRecon[chosenT] > 0) remRecon[chosenT]--;
      if (canEng && remEngage[chosenT] > 0) remEngage[chosenT]--;
    }

    const slot = groupCounts[chosenT]++;
    let reconRank = 0;
    if (canRec) {
      reconRank = reconCounts[chosenT]++;
      reconDroneIdsByTarget[chosenT].push(i);
    }
    if (canEng) {
      engageCounts[chosenT]++;
      engageDroneIdsByTarget[chosenT].push(i);
    }

    const [fx, fy] = formationOffsetJs(cfgState.formation, slot, cfgState.separation);

    return {
      idx: i,
      classCode: cls,
      isValidator,
      capability: cap,
      canRec,
      canEng,
      assignedTarget: chosenT,
      slotInGroup: slot,
      reconRank,
      reconTeamSize: 1,
      startX: bayStartX,
      startY: bayStartY,
      goalX: clamp(targets[chosenT].x + fx, ao.xMin, ao.xMax),
      goalY: clamp(targets[chosenT].y + fy, ao.yMin, ao.yMax),
      isStandoff: false,
    };
  });

  for (const pd of plannedDrones) {
    const ti = pd.assignedTarget;
    if (ti < targets.length) {
      const tg = targets[ti];
      const rCnt = Math.max(1, reconCounts[ti]);
      pd.reconTeamSize = rCnt;
      if (tg.radius > SENSOR_RADIUS && pd.canRec) {
        const entrySec = outerStartSectorJs(pd.reconRank, rCnt);
        const [sox, soy] = SECTOR_OFFSETS_16[entrySec];
        pd.goalX = clamp(tg.x + (sox * tg.radius) / 100, ao.xMin, ao.xMax);
        pd.goalY = clamp(tg.y + (soy * tg.radius) / 100, ao.yMin, ao.yMax);
      } else if (tg.radius > SENSOR_RADIUS && !pd.canRec && reconCounts[ti] > 0) {
        pd.goalX = clamp(tg.x - tg.radius - 68, ao.xMin + 40, ao.xMax - 40);
        pd.goalY = clamp(
          tg.y + ((pd.slotInGroup % 3) - 1) * cfgState.separation,
          ao.yMin + 40,
          ao.yMax - 40
        );
        pd.isStandoff = true;
      }
    }
  }

  return {
    plannedDrones,
    reconCounts,
    engageCounts,
    reconDroneIdsByTarget,
    engageDroneIdsByTarget,
  };
}

// ---------------------------------------------------------------------------
// Target Tactical Icons & Multi-Square Footprint Renderers
// ---------------------------------------------------------------------------

function getTargetSvgPaths(type, stroke = '#fcd34d') {
  const s = esc(stroke);
  switch (Number(type)) {
    case 1:
      return `
        <path d="M5 19h14M12 19v-6" stroke="${s}" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M6.5 9.5a7.5 7.5 0 0 0 11 0L12 13.5Z" fill="rgba(245,158,11,0.18)" stroke="${s}" stroke-width="1.7" stroke-linejoin="round"/>
        <path d="M12 9.5l3.5-4.5M9.5 4.8a6.5 6.5 0 0 1 7.2 1.8" fill="none" stroke="${s}" stroke-width="1.5" stroke-linecap="round"/>`;
    case 2:
      return `
        <rect x="4.5" y="9" width="15" height="9.5" rx="1.5" fill="rgba(56,189,248,0.16)" stroke="${s}" stroke-width="1.7"/>
        <path d="M7 9V4.5l6 2.2-6 2.1M17 9V5.2" fill="none" stroke="${s}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M4.5 13.8h15M12 9v9.5" stroke="${s}" stroke-width="1.2" opacity="0.8"/>`;
    case 3:
      return `
        <path d="M3.5 17.5h17" stroke="${s}" stroke-width="1.8" stroke-linecap="round"/>
        <circle cx="7" cy="19" r="1.7" fill="${s}"/><circle cx="12" cy="19" r="1.7" fill="${s}"/><circle cx="17" cy="19" r="1.7" fill="${s}"/>
        <path d="M6 15.5l9.5-9.5 3 3-9.5 9.5Z" fill="rgba(245,158,11,0.2)" stroke="${s}" stroke-width="1.6" stroke-linejoin="round"/>`;
    case 4:
      return `
        <path d="M8.5 19.5L12 8l3.5 11.5M9.5 16h5" fill="none" stroke="${s}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="12" cy="6.5" r="1.6" fill="${s}"/>
        <path d="M6.8 4.5a5.5 5.5 0 0 0 0 7M17.2 4.5a5.5 5.5 0 0 1 0 7M4.2 3a8.5 8.5 0 0 0 0 10M19.8 3a8.5 8.5 0 0 1 0 10" fill="none" stroke="${s}" stroke-width="1.4" stroke-linecap="round"/>`;
    case 5:
      return `
        <rect x="4" y="8" width="6.8" height="11" rx="2" fill="rgba(245,158,11,0.18)" stroke="${s}" stroke-width="1.6"/>
        <rect x="13.2" y="8" width="6.8" height="11" rx="2" fill="rgba(245,158,11,0.18)" stroke="${s}" stroke-width="1.6"/>
        <path d="M10.8 11.5h2.4M4 13.5h6.8M13.2 13.5H20" stroke="${s}" stroke-width="1.4"/>`;
    case 6:
      return `
        <rect x="3.5" y="10.5" width="17" height="7.5" rx="3.75" fill="rgba(245,158,11,0.18)" stroke="${s}" stroke-width="1.8"/>
        <path d="M8.5 10.5l1.5-3.5h4.5l1.2 3.5M14.5 8.5h6" fill="none" stroke="${s}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`;
    case 7:
      return `
        <path d="M3 19h18M4.5 19l2.2-8.5c1-2.5 9.6-2.5 10.6 0L19.5 19" fill="rgba(148,163,184,0.22)" stroke="${s}" stroke-width="1.8" stroke-linejoin="round"/>
        <rect x="8.5" y="12.5" width="7" height="2.4" rx="0.8" fill="${s}"/>`;
    case 8:
    default:
      return `
        <circle cx="12" cy="12" r="8" fill="rgba(56,189,248,0.14)" stroke="${s}" stroke-width="1.7" stroke-dasharray="3 2"/>
        <path d="M9 8.2v7.6M15 8.2v7.6M9 12h6" stroke="${s}" stroke-width="1.9" stroke-linecap="round"/>`;
  }
}

function renderTargetSvgIcon(type, stroke = '#fcd34d', size = 17) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${getTargetSvgPaths(
    type,
    stroke
  )}</svg>`;
}

function drawTargetTacticalIcon(ctx, type, cx, cy, r, strokeColor, bgFill, isUnknownIntel = false) {
  ctx.save();
  ctx.translate(cx, cy);

  ctx.fillStyle = bgFill;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 1.5 * canvasDpr;
  if (isUnknownIntel) {
    ctx.setLineDash([3 * canvasDpr, 2.5 * canvasDpr]);
  }

  ctx.beginPath();
  ctx.moveTo(0, -r * 1.18);
  ctx.lineTo(r * 1.18, 0);
  ctx.lineTo(0, r * 1.18);
  ctx.lineTo(-r * 1.18, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.setLineDash([]);

  const u = r * 0.62;
  ctx.strokeStyle = strokeColor;
  ctx.fillStyle = strokeColor;
  ctx.lineWidth = 1.45 * canvasDpr;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (Number(type)) {
    case 1: {
      ctx.beginPath();
      ctx.moveTo(-u * 0.7, u * 0.85);
      ctx.lineTo(u * 0.7, u * 0.85);
      ctx.moveTo(0, u * 0.85);
      ctx.lineTo(0, u * 0.15);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -u * 0.15, u * 0.75, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -u * 0.05);
      ctx.lineTo(u * 0.55, -u * 0.75);
      ctx.stroke();
      break;
    }
    case 2: {
      ctx.strokeRect(-u * 0.75, -u * 0.2, u * 1.5, u * 0.95);
      ctx.beginPath();
      ctx.moveTo(-u * 0.45, -u * 0.2);
      ctx.lineTo(-u * 0.45, -u * 0.9);
      ctx.lineTo(u * 0.25, -u * 0.62);
      ctx.lineTo(-u * 0.45, -u * 0.36);
      ctx.stroke();
      break;
    }
    case 3: {
      ctx.beginPath();
      ctx.moveTo(-u * 0.85, u * 0.65);
      ctx.lineTo(u * 0.85, u * 0.65);
      ctx.moveTo(-u * 0.55, u * 0.45);
      ctx.lineTo(u * 0.6, -u * 0.7);
      ctx.moveTo(-u * 0.2, u * 0.55);
      ctx.lineTo(u * 0.8, -u * 0.45);
      ctx.stroke();
      break;
    }
    case 4: {
      ctx.beginPath();
      ctx.moveTo(-u * 0.4, u * 0.8);
      ctx.lineTo(0, -u * 0.55);
      ctx.lineTo(u * 0.4, u * 0.8);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-u * 0.35, -u * 0.25, u * 0.48, 0.65 * Math.PI, 1.35 * Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(u * 0.35, -u * 0.25, u * 0.48, -0.35 * Math.PI, 0.35 * Math.PI);
      ctx.stroke();
      break;
    }
    case 5: {
      ctx.strokeRect(-u * 0.82, -u * 0.45, u * 0.66, u * 1.15);
      ctx.strokeRect(u * 0.16, -u * 0.45, u * 0.66, u * 1.15);
      ctx.beginPath();
      ctx.moveTo(-u * 0.16, 0);
      ctx.lineTo(u * 0.16, 0);
      ctx.stroke();
      break;
    }
    case 6: {
      ctx.beginPath();
      ctx.roundRect(-u * 0.85, -u * 0.1, u * 1.7, u * 0.78, u * 0.38);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-u * 0.35, -u * 0.1);
      ctx.lineTo(-u * 0.15, -u * 0.55);
      ctx.lineTo(u * 0.3, -u * 0.55);
      ctx.lineTo(u * 0.45, -u * 0.1);
      ctx.moveTo(u * 0.35, -u * 0.35);
      ctx.lineTo(u * 0.92, -u * 0.35);
      ctx.stroke();
      break;
    }
    case 7: {
      ctx.beginPath();
      ctx.moveTo(-u * 0.9, u * 0.72);
      ctx.lineTo(-u * 0.6, -u * 0.35);
      ctx.lineTo(u * 0.6, -u * 0.35);
      ctx.lineTo(u * 0.9, u * 0.72);
      ctx.closePath();
      ctx.stroke();
      ctx.fillRect(-u * 0.38, u * 0.02, u * 0.76, u * 0.24);
      break;
    }
    case 8:
    default: {
      ctx.beginPath();
      ctx.moveTo(-u * 0.42, -u * 0.55);
      ctx.lineTo(-u * 0.42, u * 0.55);
      ctx.moveTo(u * 0.42, -u * 0.55);
      ctx.lineTo(u * 0.42, u * 0.55);
      ctx.moveTo(-u * 0.42, 0);
      ctx.lineTo(u * 0.42, 0);
      ctx.stroke();
      break;
    }
  }

  if (isUnknownIntel) {
    ctx.fillStyle = '#04101d';
    ctx.beginPath();
    ctx.arc(r * 0.95, -r * 0.95, 5.5 * canvasDpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.1 * canvasDpr;
    ctx.stroke();
    ctx.fillStyle = strokeColor;
    ctx.font = `800 ${Math.round(7.5 * canvasDpr)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.fillText('?', r * 0.95, -r * 0.95 + 2.6 * canvasDpr);
  }

  ctx.restore();
}

function drawDiscoveredMultiSquareTarget(ctx, tg, ao, tf, assignedActionDrones) {
  const dpr = canvasDpr;
  const subcells = getDiscoveredTargetSubcells(tg, ao);
  if (!subcells.length) return;
  const cellW = Math.max(9.5 * dpr, (TARGET_CELL_SIZE - 3) * tf.scaleX);
  const cellH = Math.max(9.5 * dpr, (TARGET_CELL_SIZE - 3) * tf.scaleY);
  const isLockedOrLater = tg.state === 3 || tg.state === 5 || tg.state === 6;
  const postStrike = tg.state === 5 || tg.state === 6;

  const dronesBySubcell = new Map();
  for (const ad of assignedActionDrones) {
    if (ad.assignedSubcell < 8) {
      const arr = dronesBySubcell.get(ad.assignedSubcell) || [];
      arr.push(ad);
      dronesBySubcell.set(ad.assignedSubcell, arr);
    }
  }

  for (const sc of subcells) {
    const [px, py] = tf.toPx(sc.wx, sc.wy);
    const x0 = px - cellW * 0.5;
    const y0 = py - cellH * 0.5;
    const assignedHere = dronesBySubcell.get(sc.idx) || [];
    const subColor = SUBCELL_COLORS[sc.idx % SUBCELL_COLORS.length];

    ctx.save();
    if (postStrike) {
      if (sc.hit) {
        ctx.fillStyle = 'rgba(16, 185, 129, 0.34)';
        ctx.strokeStyle = '#34d399';
      } else {
        ctx.fillStyle = 'rgba(30, 41, 59, 0.76)';
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.62)';
      }
    } else if (assignedHere.length > 0) {
      ctx.fillStyle = 'rgba(127, 29, 29, 0.58)';
      ctx.strokeStyle = subColor;
    } else {
      ctx.fillStyle = 'rgba(127, 29, 29, 0.52)';
      ctx.strokeStyle = '#fb7185';
    }

    ctx.lineWidth = (sc.hit || assignedHere.length > 0 ? 1.9 : 1.6) * dpr;
    ctx.beginPath();
    ctx.roundRect(x0, y0, cellW, cellH, 3 * dpr);
    ctx.fill();
    ctx.stroke();

    if (postStrike && sc.hit) {
      ctx.strokeStyle = 'rgba(110, 231, 183, 0.85)';
      ctx.lineWidth = 1.4 * dpr;
      ctx.beginPath();
      ctx.moveTo(x0 + 3 * dpr, y0 + 3 * dpr);
      ctx.lineTo(x0 + cellW - 3 * dpr, y0 + cellH - 3 * dpr);
      ctx.moveTo(x0 + cellW - 3 * dpr, y0 + 3 * dpr);
      ctx.lineTo(x0 + 3 * dpr, y0 + cellH - 3 * dpr);
      ctx.stroke();
    }

    const lblNum = isLockedOrLater ? sc.idx + 1 : sc.displayNum || sc.idx + 1;
    ctx.font = `800 ${Math.round(9.8 * dpr)}px "Inter", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.strokeStyle = '#020617';
    ctx.lineWidth = 2.6 * dpr;
    ctx.strokeText(`${lblNum}`, px, py + 3.4 * dpr);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${lblNum}`, px, py + 3.4 * dpr);
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// Formation & On-Chain Binary Encoding / Decoding (`604` Bytes)
// ---------------------------------------------------------------------------

function formationOffsetJs(formation, slot, sep) {
  const s = clamp(sep, 32, 240);
  if (slot === 0) return [0, 0];
  const side = slot % 2 === 1 ? -1 : 1;
  const rank = Math.floor((slot + 1) / 2);
  if (formation === 1) return [0, side * rank * s];
  if (formation === 2) {
    const m = slot % 4;
    if (m === 1) return [-s, -s];
    if (m === 2) return [-s, s];
    if (m === 3) return [-2 * s, 0];
    return [s, 0];
  }
  if (formation === 3) return [-rank * s, rank * s];
  return [-rank * s, side * rank * s];
}

function packConfigBlob() {
  const xMin = clamp(cfgState.ao.xMin, 0, 1800);
  const yMin = clamp(cfgState.ao.yMin, 0, 1080);
  const xMax = clamp(cfgState.ao.xMax, xMin + 360, COORD_X_MAX);
  const yMax = clamp(cfgState.ao.yMax, yMin + 260, COORD_Y_MAX);
  const drones = cfgState.drones.slice(0, MAX_DRONES);
  const targets = cfgState.targets.slice(0, MAX_TARGETS);

  const header = new Uint8Array(20);
  writeU16BE(header, 0, xMin);
  writeU16BE(header, 2, yMin);
  writeU16BE(header, 4, xMax);
  writeU16BE(header, 6, yMax);
  header[8] = clamp(cfgState.formation, 0, 3);
  writeU16BE(header, 9, clamp(cfgState.separation, 32, 240));
  header[11] = drones.length;
  header[12] = targets.length;
  header.set(randomBytes(7), 13);

  const dBytes = new Uint8Array(drones.length * 2);
  drones.forEach((d, i) => {
    const cls = clamp(d.classCode, 1, 4);
    const cap = cls === 1 ? clamp(d.capability, 1, 3) : 0;
    const sub = clamp(d.subnet || 0, 0, targets.length);
    dBytes[i * 2] = cls;
    dBytes[i * 2 + 1] = ((sub & 0x0f) << 4) | (cap & 0x0f);
  });

  const tBytes = new Uint8Array(targets.length * 10);
  targets.forEach((t, i) => {
    const off = i * 10;
    tBytes[off] = clamp(t.type, 1, 8);
    writeU16BE(tBytes, off + 1, clamp(t.x, xMin + 64, xMax - 64));
    writeU16BE(tBytes, off + 3, clamp(t.y, yMin + 64, yMax - 64));
    writeU16BE(tBytes, off + 5, clamp(t.radius, 36, 420));
    tBytes[off + 7] = clamp(t.reconQuota, 1, MAX_DRONES);
    tBytes[off + 8] = clamp(t.engageQuota, 1, MAX_DRONES);
    tBytes[off + 9] = clamp(t.hint, 0, 3);
  });

  return concatBytes(header, dBytes, tBytes);
}

function decodeMissionViewHex(rawHex) {
  const b = hexToBytes(rawHex);
  if (b.length < VIEW_BYTES) return null;

  const header = {
    phase: b[0],
    stepNum: b[1],
    aoXMin: readU16BE(b, 2),
    aoYMin: readU16BE(b, 4),
    aoXMax: readU16BE(b, 6),
    aoYMax: readU16BE(b, 8),
    formation: b[10],
    separation: readU16BE(b, 11),
    droneCount: b[13],
    targetCount: b[14],
    validatorsTotal: b[15],
    validatorsLive: b[16],
    nonValidatorsTotal: b[17],
    nonValidatorsLive: b[18],
    assignedLiveCount: b[19],
    assignedReadyCount: b[20],
    acquiredMask: b[21],
    exhaustedMask: b[22],
    missionId: readU32BE(b, 24),
    commandIssuedStep: readU16BE(b, 28),
    coordXMax: readU16BE(b, 30) || COORD_X_MAX,
    coordYMax: readU16BE(b, 32) || COORD_Y_MAX,
    globalMissions: readU16BE(b, 34),
  };

  let pos = 36;
  const drones = [];
  for (let i = 0; i < MAX_DRONES; i++) {
    drones.push({
      idx: i,
      classCode: b[pos],
      isValidator: b[pos + 1] === 1,
      capability: b[pos + 2],
      status: b[pos + 3],
      assignedTarget: b[pos + 4],
      reconRank: b[pos + 5],
      x: readU16BE(b, pos + 6),
      y: readU16BE(b, pos + 8),
      prevX: readU16BE(b, pos + 10),
      prevY: readU16BE(b, pos + 12),
      goalX: readU16BE(b, pos + 14),
      goalY: readU16BE(b, pos + 16),
      battery: b[pos + 18],
      searchPct: b[pos + 19],
      connected: b[pos + 20] === 1,
      reconTeamSize: b[pos + 21],
      assignedSubcell: b[pos + 22],
      ammo: b[pos + 23],
      originTarget: b[pos + 24],
    });
    pos += 25;
  }

  const targets = [];
  for (let t = 0; t < MAX_TARGETS; t++) {
    const units = [];
    for (let u = 0; u < 6; u++) {
      const uOff = pos + 29 + u * 4;
      units.push({
        wx: readU16BE(b, uOff),
        wy: readU16BE(b, uOff + 2),
      });
    }
    targets.push({
      idx: t,
      targetType: b[pos],
      state: b[pos + 1],
      lkX: readU16BE(b, pos + 2),
      lkY: readU16BE(b, pos + 4),
      errorRadius: readU16BE(b, pos + 6),
      reconQuota: b[pos + 8],
      engageQuota: b[pos + 9],
      searchedPct: b[pos + 10],
      sectorMask: readU16BE(b, pos + 11),
      identifiedX: readU16BE(b, pos + 13),
      identifiedY: readU16BE(b, pos + 15),
      hitsApplied: b[pos + 17],
      bdaGrade: b[pos + 18],
      bdaDamagePct: b[pos + 19],
      bdaConfidencePct: b[pos + 20],
      bdaAssessorDrone: b[pos + 21],
      rotation: b[pos + 22],
      cellCount: b[pos + 23],
      engagedCellMask: b[pos + 24],
      helpRequested: b[pos + 25],
      helpReceived: b[pos + 26],
      donatedCount: b[pos + 27],
      discoveredUnitMask: b[pos + 28],
      units,
    });
    pos += 53;
  }

  return {
    header,
    drones: drones.slice(0, header.droneCount),
    targets: targets.slice(0, header.targetCount),
  };
}

function countBitsU8(mask) {
  let m = mask & 0xff;
  let c = 0;
  while (m) {
    c += m & 1;
    m >>= 1;
  }
  return c;
}

function decodeReceiptLogs(rcpt) {
  let sawCommandIssued = false;
  const blk = rcpt?.blockNumber ? Number(BigInt(rcpt.blockNumber)) : 0;
  for (const lg of rcpt?.logs || []) {
    const t0 = String(lg?.topics?.[0] || '').toLowerCase();
    const d = hexToBytes(lg?.data || '0x');
    if (t0 === TOPIC_LAUNCHED && d.length >= 24) {
      const mid = Number(readU64BE(d, 0));
      const dc = Number(readU64BE(d, 8));
      const tc = Number(readU64BE(d, 16));
      pushEventItem(
        `[Blk #${blk}] Mission #${mid} launched — ${dc} drones outbound toward ${tc} targets`,
        'normal'
      );
    } else if (t0 === TOPIC_SEARCH_PROGRESS && d.length >= 32) {
      const ti = Number(readU64BE(d, 8));
      const pct = Number(readU64BE(d, 16));
      pushEventItem(`[Blk #${blk}] Target T${ti + 1} search progress: ${pct}%`, 'normal');
    } else if (t0 === TOPIC_SUBNET_HELP_REQUESTED && d.length >= 40) {
      const ti = Number(readU64BE(d, 8));
      const units = Number(readU64BE(d, 16));
      const atkDrones = Number(readU64BE(d, 24));
      const deficit = Number(readU64BE(d, 32));
      pushEventItem(
        `📡 [Blk #${blk}] Subnet S${ti + 1} → Peer Subnets: ${units} units at T${ti + 1} (${atkDrones} attack drones) — requesting +${deficit} reinforcement(s)!`,
        'command-issued'
      );
      showCanvasBanner(
        `📡 Subnet S${ti + 1} detected ${units} units at T${ti + 1} — requesting +${deficit} reinforcement(s) from peer subnets!`
      );
    } else if (t0 === TOPIC_SUBNET_REALLOCATED && d.length >= 40) {
      const di = Number(readU64BE(d, 8));
      const fromT = Number(readU64BE(d, 16));
      const toT = Number(readU64BE(d, 24));
      const ammo = Number(readU64BE(d, 32));
      pushEventItem(
        `🔀 [Blk #${blk}] Auto-Reallocated Drone D${di + 1} (${ammo} ammo) from Subnet S${fromT + 1} → Subnet S${toT + 1} (T${toT + 1})!`,
        'reallocated'
      );
      showCanvasBanner(
        `🔀 Subnet S${fromT + 1} auto-reallocated surplus drone D${di + 1} → Subnet S${toT + 1} (T${toT + 1})!`
      );
    } else if (t0 === TOPIC_DRONE_READY && d.length >= 24) {
      const di = Number(readU64BE(d, 8));
      const ti = Number(readU64BE(d, 16));
      pushEventItem(`[Blk #${blk}] Drone D${di + 1} locked onto Target T${ti + 1}`, 'normal');
    } else if (t0 === TOPIC_COMMAND_ISSUED && d.length >= 32) {
      sawCommandIssued = true;
      pulseCommandMs = performance.now();
      const rdy = Number(readU64BE(d, 8));
      pushEventItem(
        `⚡ [Blk #${blk}] All ${rdy} drones ready — subnet Attack command issued!`,
        'command-issued'
      );
      showCanvasBanner('⚡ All Targets Acquired — Commencing Coordinated Attack!');
    } else if (t0 === TOPIC_ACTION_EXECUTED && d.length >= 24) {
      const eng = Number(readU64BE(d, 8));
      pushEventItem(
        `✅ [Blk #${blk}] Strike completed across ${eng} target(s) — starting BDA pass`,
        'executed'
      );
      showCanvasBanner(`✅ Strike Complete (${eng} target${eng === 1 ? '' : 's'}) — Running BDA Check…`);
    } else if (t0 === TOPIC_TARGET_BDA && d.length >= 40) {
      const ti = Number(readU64BE(d, 8));
      const di = Number(readU64BE(d, 16));
      const grade = Number(readU64BE(d, 24));
      const dmg = Number(readU64BE(d, 32));
      const gradeText = BDA_GRADES[grade]?.label || `Grade ${grade}`;
      const assessorStr = di < MAX_DRONES ? `D${di + 1}` : 'None';
      pushEventItem(
        `🔬 [Blk #${blk}] Target T${ti + 1} BDA (${assessorStr}): ${gradeText} (${dmg}%)`,
        'bda'
      );
    }
  }
  return sawCommandIssued;
}

function pushEventItem(text, cls = 'normal') {
  eventFeed.unshift({ text, cls, ts: Date.now() });
  if (eventFeed.length > 60) eventFeed.length = 60;
}

let bannerTimer = null;
function showCanvasBanner(msg) {
  const el = document.getElementById('canvasEventBanner');
  if (!el) return;
  el.textContent = msg;
  el.style.display = 'block';
  if (bannerTimer) clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    el.style.display = 'none';
  }, 5400);
}

function getDismissStorageKey(myId) {
  return `slx_sm_dismissed_${(contractAddr || '').toLowerCase()}_${(myId || ZERO_ADDR).toLowerCase()}`;
}

function getDismissedMissionId(myId) {
  if (dismissedMissionId > 0) return dismissedMissionId;
  try {
    const raw = sessionStorage.getItem(getDismissStorageKey(myId));
    return raw ? Number(raw) || 0 : 0;
  } catch (_) {
    return 0;
  }
}

function setDismissedMissionId(missionId, myId = lastResolvedMyId) {
  const idNum = Number(missionId) || 0;
  dismissedMissionId = idNum;
  try {
    const key = getDismissStorageKey(myId);
    if (idNum > 0) sessionStorage.setItem(key, String(idNum));
    else sessionStorage.removeItem(key);
  } catch (_) {}
}

function dismissActiveMissionView() {
  if (missionView?.header?.missionId > 0) {
    setDismissedMissionId(missionView.header.missionId, lastResolvedMyId);
  }
  missionView = null;
  resetRtbState();
  resetTargetSearchTiming();
}

function isMissionUnderway() {
  const phase = missionView?.header?.phase || 0;
  const isRtbInFlight = phase === 4 && (rtbState.active || !rtbState.completed);
  if (launchingMission || autoRunning || isRtbInFlight) return true;
  if (!missionTxFailed && phase >= 1 && phase <= 3) return true;
  return false;
}

function resetMissionToPlan() {
  if (isMissionUnderway()) return;
  missionTxFailed = false;
  autoRunning = false;
  autoLoopToken++;
  dismissActiveMissionView();
  eventFeed = [];
  resetDroneTrails();
  if (bannerTimer) {
    clearTimeout(bannerTimer);
    bannerTimer = null;
  }
  const bannerEl = document.getElementById('canvasEventBanner');
  if (bannerEl) bannerEl.style.display = 'none';
  activeStageView = 'plan';
  syncFormFieldsFromCfg();
  renderAllUI();
}

async function refreshOnChainState(triggerAnim = false) {
  if (!contractAddr) return;
  try {
    const idRec = await wallet.resolveVerifiedIdentity(rpcUrl).catch(() => null);
    const myId = (idRec?.identityAddr || ZERO_ADDR).toLowerCase();
    lastResolvedMyId = myId;
    const rawHex = await slxNodeRpc(rpcUrl, 'eth_call', [
      { to: contractAddr, data: encodeAbi('getMissionView(address)', [['address', myId]]) },
      'latest',
    ]);
    const parsed = decodeMissionViewHex(rawHex);
    if (parsed) {
      // While a new launch tx is mining, never allow background polls to resurrect an older/completed mission!
      if (
        launchingMission &&
        (parsed.header.phase >= 4 ||
          (launchMinExpectedMissionId > 0 && parsed.header.missionId < launchMinExpectedMissionId))
      ) {
        return;
      }

      const dismissedId = getDismissedMissionId(myId);
      if (parsed.header.missionId > 0 && parsed.header.missionId === dismissedId) {
        if (missionView !== null) {
          missionView = null;
          resetRtbState();
          resetTargetSearchTiming();
          resetDroneTrails();
          renderAllUI();
        }
        return;
      }
      if (dismissedId > 0 && parsed.header.missionId > 0 && parsed.header.missionId !== dismissedId) {
        setDismissedMissionId(0, myId);
      }

      const hadPrevMission = Boolean(missionView && missionView.header.missionId === parsed.header.missionId);
      const prevPhase = hadPrevMission ? missionView.header.phase : 0;
      const nextPhase = parsed.header.phase;
      const stepChanged =
        missionView?.header?.stepNum !== parsed.header.stepNum || prevPhase !== nextPhase;
      missionView = parsed;
      recordMissionDroneTrail(parsed);
      updateTargetSearchTiming(parsed, hadPrevMission);

      if (prevPhase !== nextPhase) {
        if (nextPhase === 1) {
          activeStageView = 'recon';
        } else if (nextPhase >= 2 && nextPhase <= 4) {
          activeStageView = 'attack';
        }
      }

      // If page loads directly onto an already-finished mission (`!hadPrevMission && nextPhase === 4`),
      // mark Return-to-Base already landed; if transitioning live (`hadPrevMission && nextPhase === 4`),
      // animate the Return-to-Base flight back across the map!
      if (nextPhase === 4 && rtbState.missionId !== parsed.header.missionId) {
        startReturnToBaseSimulation({ instantComplete: !hadPrevMission && !autoRunning });
      } else if (
        !hadPrevMission &&
        nextPhase >= 1 &&
        nextPhase <= 3 &&
        !autoRunning &&
        !launchingMission &&
        !missionTxFailed
      ) {
        queueMicrotask(() => runAutonomousLoop());
      }

      if (triggerAnim || stepChanged) {
        animStartMs = performance.now();
      }
      renderAllUI();
    }
  } catch (err) {
    console.warn('[SwarmMesh] refresh warning:', err);
  }
}

let txSerialChain = Promise.resolve();

async function ensureSwarmHfsAssociatedSerial() {
  if (hasRecordedAssoc || !contractAddr) return;
  hasRecordedAssoc = true;
  txSerialChain = txSerialChain.then(async () => {
    if (autoRunning || txBusy) return;
    txBusy = true;
    try {
      const idRec = await wallet.resolveVerifiedIdentity(rpcUrl).catch(() => null);
      const myId = idRec?.identityAddr?.toLowerCase();
      if (!myId || myId === ZERO_ADDR) return;

      const statusHex = await slxNodeRpc(rpcUrl, 'eth_call', [
        {
          to: myId,
          data: encodeAbi('getHfsAssociationStatus(address)', [['address', contractAddr]]),
        },
        'latest',
      ]).catch(() => '0x');
      const statusBytes = hexToBytes(statusHex || '0x');
      if (statusBytes.length >= 32 && statusBytes[31] === 2) {
        return;
      }

      await wallet.setHfsAssociation({
        hfsAddr: contractAddr,
        typeName: 'SWARM_MESH',
        status: 2,
        label: 'SwarmMesh Coordination Subnet',
        rpcUrl,
      });
    } catch (_) {
    } finally {
      txBusy = false;
      renderAllUI();
    }
  });
  return txSerialChain;
}

async function sendMissionTx(
  buildCalldataFn,
  titleText,
  subText,
  showOverlay = true,
  { associateSwarm = false } = {}
) {
  if (txBusy || !contractAddr) return null;
  const run = async () => {
    if (!contractAddr) return null;
    txBusy = true;
    const overlay = document.getElementById('canvasTxOverlay');
    document.getElementById('lblTxTitle').textContent = titleText;
    document.getElementById('lblTxSub').textContent = subText;
    if (overlay && showOverlay) overlay.style.display = 'flex';
    renderStatusBarsOnly();

    try {
      const idRec = await wallet.ensureIdentityWithPrompt({
        rpcUrl,
        appName: 'SwarmMesh',
      });
      const myId = idRec.identityAddr.toLowerCase();

      if (wallet._pendingRegistrySeals?.size) {
        await Promise.allSettled([...wallet._pendingRegistrySeals.values()]);
      }

      const dataHex = buildCalldataFn(myId);
      let rcpt = null;

      if (associateSwarm && !hasRecordedAssoc) {
        // Fold `launchMission` + `setHfsAssociation` into 1 atomic `Identity.executeBatchAndAssociate` call!
        const batchRes = await wallet.executeIdentityBatch(
          [
            {
              target: contractAddr,
              data: dataHex,
              extraTargets: [contractAddr, myId],
              fnLabel: titleText,
            },
          ],
          {
            rpcUrl,
            identityAddr: myId,
            extraTargets: [contractAddr, myId],
            associations: [
              {
                hfsAddr: contractAddr,
                typeName: 'SWARM_MESH',
                status: 2,
                label: 'SwarmMesh Coordination Subnet',
              },
            ],
            gasLimit: 8_800_000n,
            appId: 'swarm-mesh',
            appTitle: 'SwarmMesh',
            fnLabel: titleText,
          }
        );
        rcpt = batchRes.receipt;
        hasRecordedAssoc = true;
      } else {
        const myEoa = wallet.keypair.address;
        const myPriv = wallet.keypair.privateKey;
        let txHash = '';
        let signed = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          const [chainIdHex, nonceHex] = await Promise.all([
            slxNodeRpc(rpcUrl, 'eth_chainId', []),
            slxNodeRpc(rpcUrl, 'eth_getTransactionCount', [myEoa, 'latest']),
          ]);
          signed = signOrderedLexiconTx({
            privateKey: myPriv,
            nonce: BigInt(nonceHex),
            to: contractAddr,
            data: dataHex,
            gasLimit: 8_500_000n,
            chainId: BigInt(chainIdHex),
            extraTargets: [contractAddr, myId],
          });
          try {
            txHash = await slxNodeRpc(rpcUrl, 'eth_sendRawTransaction', [signed.raw]);
            break;
          } catch (sendErr) {
            if (
              attempt === 0 &&
              /nonce|replacement|already/i.test(String(sendErr?.message || sendErr))
            ) {
              await new Promise((r) => setTimeout(r, 260));
              continue;
            }
            throw sendErr;
          }
        }

        wallet.recordExternalRpcTx?.({
          txHash,
          rawTx: signed.raw,
          from: myEoa,
          to: contractAddr,
          contractLabel: 'SwarmMesh',
          fnLabel: titleText,
          dataHex,
        });
        rcpt = await slxWaitForReceipt((m, p) => slxNodeRpc(rpcUrl, m, p), txHash, {
          timeoutMs: 42_000,
          fallbackPollMs: 200,
        });
        if (!rcpt || rcpt.status !== '0x1') {
          throw new Error('SwarmMesh HFS transaction reverted on Subnet 1');
        }
      }

      const sawCommand = decodeReceiptLogs(rcpt);
      await refreshOnChainState(true);
      return { rcpt, sawCommand };
    } catch (err) {
      missionTxFailed = true;
      autoRunning = false;
      alert(`SwarmMesh transaction error: ${err?.message || err}`);
      return null;
    } finally {
      txBusy = false;
      if (overlay) overlay.style.display = 'none';
      renderAllUI();
    }
  };

  const p = txSerialChain.then(run, run);
  txSerialChain = p.catch(() => null);
  return p;
}

async function stepSwarmOnce() {
  return sendMissionTx(
    (myId) => encodeAbi('stepMission(address)', [['address', myId]]),
    '🛸 Advancing Swarm…',
    'Searching target zones & coordinating on the drone subnet',
    false
  );
}

async function commenceOnEventLog() {
  return sendMissionTx(
    (myId) => encodeAbi('commenceOnCommandEvent(address)', [['address', myId]]),
    '⚡ Executing Coordinated Attack…',
    'Each Attack drone engaging its assigned target section',
    false
  );
}

async function runAutonomousLoop() {
  if (autoRunning) return;
  missionTxFailed = false;
  const myToken = ++autoLoopToken;
  autoRunning = true;
  renderAllUI();

  while (autoRunning && myToken === autoLoopToken) {
    const ph = missionView?.header?.phase || 0;
    if (ph === 1) {
      const res = await stepSwarmOnce();
      if (!res || !autoRunning || myToken !== autoLoopToken) break;
      if (res.sawCommand || missionView?.header?.phase === 2) {
        setBattleStageView('attack');
        await new Promise((r) => setTimeout(r, 320));
        if (!autoRunning || myToken !== autoLoopToken) break;
        const execRes = await commenceOnEventLog();
        if (!execRes) break;
      }
    } else if (ph === 2) {
      setBattleStageView('attack');
      const execRes = await commenceOnEventLog();
      if (!execRes) break;
    } else if (ph === 3) {
      setBattleStageView('attack');
      const res = await stepSwarmOnce();
      if (!res) break;
    } else {
      break;
    }

    if ((missionView?.header?.phase || 0) >= 4) {
      break;
    }
    await new Promise((r) => setTimeout(r, 165));
  }

  if (myToken === autoLoopToken) {
    autoRunning = false;
    if (missionView?.header?.phase === 4) {
      setBattleStageView('attack');
      startReturnToBaseSimulation({ instantComplete: false });
      ensureSwarmHfsAssociatedSerial();
    }
    renderAllUI();
  }
}

async function launchSwarmMission() {
  if (isMissionUnderway() || txBusy) return;
  const prevId = Math.max(
    missionView?.header?.missionId || 0,
    getDismissedMissionId(lastResolvedMyId)
  );
  launchingMission = true;
  launchMinExpectedMissionId = prevId > 0 ? prevId + 1 : 0;
  missionTxFailed = false;
  autoRunning = false;
  autoLoopToken++;
  syncInputsIntoCfg();
  const blob = packConfigBlob();
  // Keep previous mission dismissed until `parsed.header.missionId` advances on-chain so background watchers never show stale completed state!
  dismissActiveMissionView();
  eventFeed = [];
  resetDroneTrails();
  activeStageView = 'recon';
  renderAllUI();

  try {
    const res = await sendMissionTx(
      (myId) =>
        encodeAbi('launchMission(address,bytes)', [
          ['address', myId],
          ['bytes', blob],
        ]),
      `🚀 Launching ${cfgState.drones.length}-Drone Swarm…`,
      `${cfgState.targets.length} Targets · ${FORMATIONS[cfgState.formation] || 'V-Wedge'} Formation`,
      true,
      { associateSwarm: true }
    );

    if (res) {
      setBattleStageView('recon');
      runAutonomousLoop();
    } else {
      activeStageView = 'plan';
    }
  } finally {
    launchingMission = false;
    launchMinExpectedMissionId = 0;
    renderAllUI();
  }
}

// ---------------------------------------------------------------------------
// Unified Right-Column UI Rendering (Targets + Persistent Drone Roster)
// ---------------------------------------------------------------------------

function setBattleStageView(stageKey) {
  if (!['plan', 'recon', 'attack'].includes(stageKey)) return;
  activeStageView = stageKey;
  renderAllUI();
}

function syncInputsIntoCfg() {
  const xMinEl = document.getElementById('inpAoXMin');
  if (!xMinEl) return;
  cfgState.ao.xMin = clamp(xMinEl.value, 0, 1800);
  cfgState.ao.xMax = clamp(
    document.getElementById('inpAoXMax').value,
    cfgState.ao.xMin + 360,
    COORD_X_MAX
  );
  cfgState.ao.yMin = clamp(document.getElementById('inpAoYMin').value, 0, 1080);
  cfgState.ao.yMax = clamp(
    document.getElementById('inpAoYMax').value,
    cfgState.ao.yMin + 260,
    COORD_Y_MAX
  );
  cfgState.formation = clamp(document.getElementById('selFormation').value, 0, 3);
  cfgState.separation = clamp(document.getElementById('inpSeparation').value, 32, 240);
}

function syncFormFieldsFromCfg() {
  const xMinEl = document.getElementById('inpAoXMin');
  if (!xMinEl) return;
  xMinEl.value = cfgState.ao.xMin;
  document.getElementById('inpAoXMax').value = cfgState.ao.xMax;
  document.getElementById('inpAoYMin').value = cfgState.ao.yMin;
  document.getElementById('inpAoYMax').value = cfgState.ao.yMax;
  document.getElementById('selFormation').value = String(cfgState.formation);
  document.getElementById('inpSeparation').value = cfgState.separation;
  const advLbl = document.getElementById('lblAdvSummary');
  if (advLbl) advLbl.textContent = FORMATIONS[cfgState.formation] || 'V-Wedge';
}

function renderStepperHtml({ targetIdx, field, value, min, max, suffix = '' }) {
  const canDown = value > min;
  const canUp = value < max;
  return `
    <div class="sm-num-stepper">
      <div class="sm-num-val mono">${value}${esc(suffix)}</div>
      <div class="sm-num-arrows">
        <button
          type="button"
          class="sm-arr-btn"
          data-step-target="${targetIdx}"
          data-step-field="${field}"
          data-step-dir="up"
          ${canUp ? '' : 'disabled'}
          title="Increase"
          aria-label="Increase"
        >&#9650;</button>
        <button
          type="button"
          class="sm-arr-btn"
          data-step-target="${targetIdx}"
          data-step-field="${field}"
          data-step-dir="down"
          ${canDown ? '' : 'disabled'}
          title="Decrease"
          aria-label="Decrease"
        >&#9660;</button>
      </div>
    </div>
  `;
}

function renderStatusBarsOnly() {
  const h = missionView?.header;
  const phase = h?.phase || 0;
  const isRtb = phase === 4 && rtbState.active;
  const isLanded = phase === 4 && rtbState.completed;

  let headline = '1. Plan Mission';
  if (launchingMission && phase === 0) {
    headline = '1. Launching Drone Swarm…';
  } else if (phase === 1) {
    headline = '2. Recon Search in Progress';
  } else if (phase === 2) {
    headline = '3. Targets Locked — Attacking';
  } else if (phase === 3) {
    headline = '3. Battle Damage Check (BDA)';
  } else if (isRtb) {
    headline = '3. Returning to Home Base…';
  } else if (isLanded || phase === 4) {
    headline = '3. Mission Complete · Landed at Base';
  } else if (phase === 5) {
    headline = 'Validator Quorum Lost';
  }

  const headlineEl = document.getElementById('lblPhaseHeadline');
  if (headlineEl) headlineEl.textContent = headline;

  let fillPct = 16;
  let planState = 'active';
  let reconState = 'pending';
  let attackState = 'pending';

  if (launchingMission && phase === 0) {
    fillPct = 32;
    planState = 'done';
    reconState = 'active';
  } else if (phase === 1) {
    fillPct = 50;
    planState = 'done';
    reconState = 'active';
  } else if (phase === 2 || phase === 3 || isRtb) {
    fillPct = 86;
    planState = 'done';
    reconState = 'done';
    attackState = 'active';
  } else if (phase === 4) {
    fillPct = 100;
    planState = 'done';
    reconState = 'done';
    attackState = 'done';
  }

  const fillEl = document.getElementById('battleStepperFill');
  if (fillEl) fillEl.style.width = `${fillPct}%`;

  const applyNode = (btnId, dotId, subId, numStr, st, subText, stageKey) => {
    const btn = document.getElementById(btnId);
    const dot = document.getElementById(dotId);
    const sub = document.getElementById(subId);
    if (!btn || !dot || !sub) return;
    btn.classList.toggle('done', st === 'done');
    btn.classList.toggle('active', st === 'active' || (phase === 4 && stageKey === 'attack'));
    btn.classList.toggle('viewing', activeStageView === stageKey);
    dot.textContent = st === 'done' ? '✓' : numStr;
    sub.textContent = subText;
  };

  const tCnt = phase > 0 ? missionView.targets.length : cfgState.targets.length;
  const dCnt = phase > 0 ? missionView.drones.length : cfgState.drones.length;
  const acqCnt =
    phase > 0
      ? missionView.targets.filter((t) => t.state === 3 || t.state === 5 || t.state === 6).length
      : 0;
  const bdaCnt =
    phase > 0 ? missionView.targets.filter((t) => t.state === 6 || t.state === 4).length : 0;

  applyNode('stageBtnPlan', 'stageDotPlan', 'stageSubPlan', '1', planState, `${tCnt}T · ${dCnt}D`, 'plan');
  applyNode(
    'stageBtnRecon',
    'stageDotRecon',
    'stageSubRecon',
    '2',
    reconState,
    phase === 0 ? 'Search' : `${acqCnt}/${tCnt} Locked`,
    'recon'
  );
  applyNode(
    'stageBtnAttack',
    'stageDotAttack',
    'stageSubAttack',
    '3',
    attackState,
    isLanded ? 'Landed ✓' : isRtb ? 'Returning…' : phase >= 3 ? `${bdaCnt}/${tCnt} BDA` : 'BDA & RTB',
    'attack'
  );

  // Bottom bar buttons & status summary (non-haltable while a mission is underway)
  const btnLaunch = document.getElementById('btnLaunchSwarm');
  const btnReset = document.getElementById('btnResetMission');
  const underway = isMissionUnderway();
  const showPostLaunchControls = launchingMission || phase >= 1;

  if (btnLaunch) {
    btnLaunch.disabled = underway;
    btnLaunch.textContent = showPostLaunchControls ? '🚀 Relaunch' : '🚀 Launch Swarm';
  }
  if (btnReset) {
    btnReset.style.display = showPostLaunchControls ? '' : 'none';
    btnReset.disabled = underway;
  }

  const barrierEl = document.getElementById('barrierStatusMount');
  if (launchingMission && phase === 0) {
    barrierEl.innerHTML =
      `<span class="sm-pill sm-pill-cyan mono">🚀 Launching ${cfgState.drones.length} Drones…</span>` +
      `<span class="sm-muted">Confirming mission plan &amp; target subnets on-chain…</span>`;
  } else if (phase === 0) {
    barrierEl.innerHTML =
      `<span class="sm-pill sm-pill-emerald mono">🏠 ${cfgState.drones.length} Drones Ready</span>` +
      `<span class="sm-muted">Select any target card &amp; click the map to move it, or click Launch Swarm</span>`;
  } else if (isRtb) {
    const synced = Object.values(rtbState.byDrone).filter((r) => r.surviving && r.inBaseRange).length;
    const surv = Object.values(rtbState.byDrone).filter((r) => r.surviving).length;
    barrierEl.innerHTML =
      `<span class="sm-pill sm-pill-cyan mono">↩ Returning (${synced}/${surv} in Base Range)</span>` +
      `<span class="sm-muted">Re-connecting to Home Base &amp; updating Expected values to Real telemetry…</span>`;
  } else if (isLanded) {
    const surv = Object.values(rtbState.byDrone).filter((r) => r.surviving).length;
    barrierEl.innerHTML =
      `<span class="sm-pill sm-pill-emerald mono">🏠 ${surv} Drones Landed at Base</span>` +
      `<span class="sm-muted">Real battery, range &amp; remaining ammo verified at Home Base</span>`;
  } else {
    const note =
      phase === 1
        ? 'Searching target zones autonomously — waiting for all drones to get in position…'
        : phase === 2
        ? 'All drones synchronized on subnet — striking targets…'
        : 'Recon drones verifying Battle Damage Assessment (BDA)…';
    barrierEl.innerHTML =
      `<span class="sm-pill sm-pill-cyan mono">📡 Ready ${h.assignedReadyCount}/${h.assignedLiveCount}</span>` +
      `<span class="sm-muted">${esc(note)}</span>`;
  }
}

function renderTargetsSection() {
  const phase = missionView?.header?.phase || 0;
  const isPlanEditable = phase === 0 && !launchingMission && activeStageView === 'plan';
  const showAttackBda =
    !launchingMission && (activeStageView === 'attack' || (phase >= 2 && activeStageView !== 'recon'));

  const planWrap = document.getElementById('smPlanControlsWrap');
  if (planWrap) planWrap.style.display = isPlanEditable ? 'flex' : 'none';

  const btnAddTarget = document.getElementById('btnAddTarget');
  if (btnAddTarget) btnAddTarget.style.display = isPlanEditable ? '' : 'none';

  const tList = phase > 0 ? missionView.targets : cfgState.targets;
  document.getElementById('lblTargetCnt').textContent = String(tList.length);

  const subLbl = document.getElementById('lblTargetsStatusSub');
  const outcomeBanner = document.getElementById('attackOutcomeBanner');

  if (isPlanEditable) {
    subLbl.textContent = '📍 Click map';
    if (outcomeBanner) outcomeBanner.style.display = 'none';
    const prePlan = computePreLaunchSearchPlan();

    document.getElementById('unifiedTargetsMount').innerHTML = cfgState.targets
      .map((t, idx) => {
        const assignedRecons = prePlan.reconDroneIdsByTarget[idx] || [];
        const assignedAttacks = prePlan.engageDroneIdsByTarget[idx] || [];
        const est = estimateSubareaAcquisitionTime(t.radius, Math.max(1, assignedRecons.length));
        const isSel = idx === selectedCfgTargetIdx;
        const reconStr = assignedRecons.length
          ? assignedRecons.map((i) => `D${i + 1}`).join(',')
          : 'Auto';
        const atkStr = assignedAttacks.length
          ? assignedAttacks.map((i) => `D${i + 1}`).join(',')
          : 'Auto';

        const subPal = SUBNET_PALETTE[idx % SUBNET_PALETTE.length];

        return `
          <div class="sm-tcard ${isSel ? 'selected' : ''}" data-cfg-tcard="${idx}" style="border-left:3.5px solid ${subPal.stroke};">
            <div class="sm-tcard-head">
              <div class="sm-tcard-id">
                <span class="sm-ticon-badge" style="border-color:${subPal.stroke};">${renderTargetSvgIcon(t.type, subPal.label, 18)}</span>
                <strong class="mono" style="font-size:0.84rem;color:#ffffff;">T${idx + 1}<span style="color:${subPal.label};font-size:0.74rem;margin-left:3px;">·S${idx + 1}</span></strong>
                <select data-t-field="type" data-t-idx="${idx}" style="max-width:158px;">
                  ${Object.entries(TARGET_TYPES)
                    .map(
                      ([k, v]) =>
                        `<option value="${k}" ${Number(k) === t.type ? 'selected' : ''}>${esc(v)}</option>`
                    )
                    .join('')}
                </select>
              </div>
              <select data-t-field="hint" data-t-idx="${idx}" style="max-width:108px;" title="Simulated target movement inside the search zone">
                <option value="0" ${t.hint === 0 ? 'selected' : ''}>🎯 Center</option>
                <option value="1" ${t.hint === 1 ? 'selected' : ''}>↗ Moved</option>
                <option value="2" ${t.hint === 2 ? 'selected' : ''}>⭕ Edge</option>
                <option value="3" ${t.hint === 3 ? 'selected' : ''}>∅ Empty</option>
              </select>
              ${
                cfgState.targets.length > 1
                  ? `<button type="button" class="sm-del-btn" data-del-target="${idx}" title="Remove target">✕</button>`
                  : ''
              }
            </div>

            <div class="sm-tcard-controls">
              <div class="sm-ctrl-box">
                <span class="sm-mini-lbl">🎯 Zone</span>
                ${renderStepperHtml({
                  targetIdx: idx,
                  field: 'radius',
                  value: t.radius,
                  min: 90,
                  max: 360,
                  suffix: 'm',
                })}
              </div>
              <div class="sm-ctrl-box">
                <span class="sm-mini-lbl">👁 Recon</span>
                ${renderStepperHtml({
                  targetIdx: idx,
                  field: 'reconQuota',
                  value: t.reconQuota,
                  min: 1,
                  max: 8,
                })}
              </div>
              <div class="sm-ctrl-box">
                <span class="sm-mini-lbl">🚀 Attack</span>
                ${renderStepperHtml({
                  targetIdx: idx,
                  field: 'engageQuota',
                  value: t.engageQuota,
                  min: 1,
                  max: 8,
                })}
              </div>
            </div>

            <div class="sm-tcard-meta mono">
              <span>⏱ ~${est.avgSec}s · <span style="color:#fbbf24;">🎲 ${t.hint === 3 ? '0' : '1–6'}u</span> · <span style="color:#7dd3fc;">👁 ${esc(reconStr)}</span> · <span style="color:#fda4af;">🚀 ${esc(atkStr)}</span></span>
              ${
                isSel
                  ? `<span style="color:#38bdf8;font-weight:800;">📍 Move on map</span>`
                  : `<span style="color:#cbd5e1;">Select</span>`
              }
            </div>
          </div>
        `;
      })
      .join('');
    return;
  }

  // Locked Target Widget Mode (Stage 2: Recon [Search Progress Bar] & Stage 3: Attack [Search Bar + BDA Bar])
  const targetsToRender =
    phase > 0
      ? missionView.targets
      : cfgState.targets.map((ct, idx) => ({
          idx,
          targetType: ct.type,
          state: 1,
          errorRadius: ct.radius,
          reconQuota: ct.reconQuota,
          engageQuota: ct.engageQuota,
          searchedPct: 0,
          bdaGrade: 0,
          bdaDamagePct: 0,
          cellCount: (TARGET_POLYOMINOES[ct.type] || TARGET_POLYOMINOES[1]).cells.length,
          engagedCellMask: 0,
        }));

  const foundCount = targetsToRender.filter(
    (t) => t.state === 3 || t.state === 5 || t.state === 6
  ).length;
  const neutralizedCnt = targetsToRender.filter((t) => t.bdaGrade === 3).length;
  const damagedCnt = targetsToRender.filter((t) => t.bdaGrade === 1 || t.bdaGrade === 2).length;
  const emptyCnt = targetsToRender.filter((t) => t.state === 4 || t.bdaGrade === 4).length;

  subLbl.textContent = showAttackBda
    ? `💥 ${neutralizedCnt}✓${emptyCnt ? ` · ∅ ${emptyCnt}` : ''}`
    : `🎯 ${foundCount}/${targetsToRender.length}`;

  if (outcomeBanner) {
    if (showAttackBda && phase >= 3) {
      outcomeBanner.style.display = 'flex';
      outcomeBanner.innerHTML = `
        <div>
          <strong style="color:#ffffff;">💥 BDA:</strong>
          <span class="mono" style="color:#6ee7b7;margin-left:4px;">${neutralizedCnt} ✓</span>
          ${damagedCnt > 0 ? `<span class="mono" style="color:#fde047;"> · ⚠️ ${damagedCnt}</span>` : ''}
          ${emptyCnt > 0 ? `<span class="mono" style="color:#cbd5e1;"> · ∅ ${emptyCnt}</span>` : ''}
        </div>
        ${
          phase >= 4
            ? `<span class="mono" style="font-size:0.74rem;color:#6ee7b7;">✓ Verified</span>`
            : `<span class="mono" style="font-size:0.74rem;color:#7dd3fc;">🔬 Scan…</span>`
        }
      `;
    } else {
      outcomeBanner.style.display = 'none';
    }
  }

  document.getElementById('unifiedTargetsMount').innerHTML = targetsToRender
    .map((t) => {
      const tName = TARGET_TYPES[t.targetType] || 'Target';
      const poly = TARGET_POLYOMINOES[t.targetType] || TARGET_POLYOMINOES[1];
      const isFound = t.state === 3 || t.state === 5 || t.state === 6;
      const isEmpty = t.state === 4 || t.bdaGrade === 4;
      const effGrade = isEmpty ? 4 : t.bdaGrade || 0;
      const bdaMeta = BDA_GRADES[effGrade] || BDA_GRADES[0];

      // Compact Icon Status Pill on the Locked Target Card
      let topBadgeText = '🔒 En Route';
      let topBadgeCls = 'sm-pill-slate';
      if (showAttackBda && phase >= 2) {
        if (isEmpty) {
          topBadgeText = '∅ Empty';
          topBadgeCls = 'sm-pill-slate';
        } else if (effGrade === 3) {
          topBadgeText = '💥 100% ✓';
          topBadgeCls = 'sm-pill-solid-emerald';
        } else if (effGrade > 0) {
          topBadgeText = `💥 ${t.bdaDamagePct}%`;
          topBadgeCls = bdaMeta.badgeCls;
        } else if (phase === 2) {
          topBadgeText = '⚡ Strike';
          topBadgeCls = 'sm-pill-solid-amber';
        } else {
          topBadgeText = '🔬 BDA…';
          topBadgeCls = 'sm-pill-cyan';
        }
      } else if (isFound) {
        topBadgeText = '🎯 Locked ✓';
        topBadgeCls = 'sm-pill-solid-emerald';
      } else if (isEmpty) {
        topBadgeText = '∅ Empty';
        topBadgeCls = 'sm-pill-slate';
      } else if (t.searchedPct > 0) {
        topBadgeText = '🔍 Sweep';
        topBadgeCls = 'sm-pill-cyan';
      }

      // Bar 1: Search Progress Bar (includes elapsed search duration from first drone entering target area -> all parts found)
      const searchPctDisplay = isFound ? 100 : clamp(t.searchedPct, 0, 100);
      const searchRightHtml = getTargetSearchRightHtml(t, poly);

      // Bar 2: Battle Damage Assessment (BDA) Bar
      let bdaBarHtml = '';
      if (showAttackBda) {
        const hitParts = countBitsU8(t.engagedCellMask);
        const totParts = clamp(t.cellCount || 1, 1, 6);
        const bdaWidth = isEmpty ? 100 : effGrade === 0 ? (phase >= 3 ? 28 : 10) : clamp(t.bdaDamagePct, 0, 100);
        const bdaRightText = isEmpty
          ? '—'
          : phase < 2
          ? '⏳'
          : effGrade === 0
          ? '🔬…'
          : `${t.bdaDamagePct}% (${hitParts}/${totParts} units)`;

        bdaBarHtml = `
          <div class="sm-tbar-block">
            <div class="sm-tbar-row mono">
              <span>💥 BDA</span>
              <strong style="color:${effGrade === 3 ? '#6ee7b7' : '#ffffff'};">${esc(bdaRightText)}</strong>
            </div>
            <div class="sm-prog-track">
              <div class="sm-prog-fill ${bdaMeta.fillCls}" style="width:${bdaWidth}%;"></div>
            </div>
          </div>
        `;
      }

      // Cross-Subnet Help Request / Surplus Reallocation Strip
      const helpReq = Number(t.helpRequested || 0);
      const helpRec = Number(t.helpReceived || 0);
      const donated = Number(t.donatedCount || 0);
      let xSubnetHtml = '';
      if (helpReq > 0) {
        if (helpRec >= helpReq) {
          xSubnetHtml = `<div class="sm-xsubnet-strip fulfilled mono"><span>📡 Mesh Help Req (+${helpReq})</span><span>✓ +${helpRec} Reallocated</span></div>`;
        } else if (helpRec > 0) {
          xSubnetHtml = `<div class="sm-xsubnet-strip pending mono"><span>📡 Mesh Help Req (+${helpReq})</span><span>+${helpRec} Reallocated</span></div>`;
        } else if (phase >= 2) {
          xSubnetHtml = `<div class="sm-xsubnet-strip mono"><span>📡 Mesh Help Req (+${helpReq})</span><span>Multi-round salvo</span></div>`;
        } else {
          xSubnetHtml = `<div class="sm-xsubnet-strip pending mono"><span>📡 Requesting +${helpReq} drone${helpReq > 1 ? 's' : ''}</span><span>Awaiting peer surplus…</span></div>`;
        }
      } else if (donated > 0) {
        xSubnetHtml = `<div class="sm-xsubnet-strip donor mono"><span>🤝 Surplus Shared</span><span>⇄ ${donated} Drone${donated > 1 ? 's' : ''} Reallocated</span></div>`;
      }

      const liveSubDrones =
        phase > 0 && missionView
          ? missionView.drones.filter((dr) => dr.connected && dr.assignedTarget === t.idx)
          : [];
      const liveRecCnt =
        phase > 0
          ? liveSubDrones.filter(
              (dr) => (dr.isValidator && (dr.capability === 1 || dr.capability === 3)) || dr.classCode === 3
            ).length
          : t.reconQuota;
      const liveAtkCnt =
        phase > 0
          ? liveSubDrones.filter(
              (dr) => (dr.isValidator && (dr.capability === 2 || dr.capability === 3)) || dr.classCode === 4
            ).length
          : t.engageQuota;

      const cardStateCls =
        showAttackBda && effGrade > 0
          ? bdaMeta.cardCls
          : isFound
          ? 'found'
          : '';
      const iconStroke =
        showAttackBda && effGrade === 3
          ? '#34d399'
          : isFound
          ? '#38bdf8'
          : isEmpty
          ? '#cbd5e1'
          : '#fde047';

      const subPal = SUBNET_PALETTE[t.idx % SUBNET_PALETTE.length];

      return `
        <div class="sm-tcard locked ${cardStateCls}" style="border-left:3.5px solid ${subPal.stroke};">
          <div class="sm-tcard-head">
            <div class="sm-tcard-id">
              <span class="sm-ticon-badge" style="border-color:${subPal.stroke};">${renderTargetSvgIcon(t.targetType, iconStroke, 18)}</span>
              <span class="sm-tcard-title">T${t.idx + 1}<span style="color:${subPal.label};">·S${t.idx + 1}</span> · ${esc(tName)}</span>
            </div>
            <span class="sm-pill ${topBadgeCls}">${esc(topBadgeText)}</span>
          </div>

          <div class="sm-tcard-meta mono">
            <span>🎯 ±${t.errorRadius}m</span>
            <span><span style="color:#7dd3fc;">👁 ${liveRecCnt}</span> · <span style="color:#fda4af;">🚀 ${liveAtkCnt}</span></span>
          </div>

          ${xSubnetHtml}

          <div class="sm-tbar-block">
            <div class="sm-tbar-row mono">
              <span>🔍 Search</span>
              <strong data-t-search-right="${t.idx}" style="color:${isFound ? '#6ee7b7' : '#ffffff'};">${searchRightHtml}</strong>
            </div>
            <div class="sm-prog-track">
              <div class="sm-prog-fill ${isFound ? 'found' : ''}" style="width:${searchPctDisplay}%;"></div>
            </div>
          </div>

          ${bdaBarHtml}
        </div>
      `;
    })
    .join('');
}

function formatAmmoPipsText(ammoLeft, maxAmmo, classCode) {
  if (maxAmmo <= 0) {
    if (Number(classCode) === 2) return '📡 Relay';
    if (Number(classCode) === 3) return '🎭 Decoy';
    return '👁 Sensor';
  }
  if (Number(classCode) === 4) {
    return ammoLeft > 0 ? '▲ 1/1' : '△ 0/1';
  }
  let pips = '';
  for (let i = 0; i < maxAmmo; i++) {
    pips += i < ammoLeft ? '●' : '○';
  }
  return `${pips} ${ammoLeft}/${maxAmmo}`;
}

function renderDronesSection() {
  const phase = missionView?.header?.phase || 0;
  const isPlanEditable = phase === 0 && !launchingMission && activeStageView === 'plan';
  const btnAddDrone = document.getElementById('btnAddDrone');
  if (btnAddDrone) btnAddDrone.style.display = isPlanEditable ? '' : 'none';

  const dronesList = phase > 0 ? missionView.drones : cfgState.drones;
  document.getElementById('lblDroneCnt').textContent = String(dronesList.length);

  const subEl = document.getElementById('lblDronesStatusSub');
  const noticeEl = document.getElementById('commsRangeNotice');

  if (isPlanEditable) {
    subEl.textContent = '🏠 Base';
    if (noticeEl) noticeEl.style.display = 'none';
    const prePlan = computePreLaunchSearchPlan();

    document.getElementById('unifiedDronesMount').innerHTML = cfgState.drones
      .map((d, idx) => {
        const isVal = Number(d.classCode) === 1;
        const isRep = Number(d.classCode) === 2;
        const maxAmmo = getDroneMaxAmmo(d.classCode, d.capability);
        const pd = prePlan.plannedDrones[idx];
        const curSubPref = clamp(d.subnet || 0, 0, cfgState.targets.length);
        const resolvedT = pd && pd.assignedTarget < cfgState.targets.length ? pd.assignedTarget : -1;
        const subPal = resolvedT >= 0 ? SUBNET_PALETTE[resolvedT % SUBNET_PALETTE.length] : null;
        const accentCol = subPal ? subPal.stroke : '#2dd4bf';
        const assignLbl =
          resolvedT >= 0
            ? `S${resolvedT + 1} → T${resolvedT + 1}`
            : '📡 Relay';

        const subnetOptionsHtml = isRep
          ? `<option value="0" ${curSubPref === 0 ? 'selected' : ''}>📡 Bridge Relay (All Subnets)</option>` +
            cfgState.targets
              .map(
                (t, tIdx) =>
                  `<option value="${tIdx + 1}" ${curSubPref === tIdx + 1 ? 'selected' : ''}>Subnet ${tIdx + 1} → T${tIdx + 1} (${esc(TARGET_SHORT_CODES[t.type] || 'TGT')})</option>`
              )
              .join('')
          : `<option value="0" ${curSubPref === 0 ? 'selected' : ''}>⚡ Auto${resolvedT >= 0 ? ` (Subnet ${resolvedT + 1} → T${resolvedT + 1})` : ''}</option>` +
            cfgState.targets
              .map(
                (t, tIdx) =>
                  `<option value="${tIdx + 1}" ${curSubPref === tIdx + 1 ? 'selected' : ''}>Subnet ${tIdx + 1} → T${tIdx + 1} (${esc(TARGET_SHORT_CODES[t.type] || 'TGT')})</option>`
              )
              .join('');

        return `
          <div class="sm-dcard" style="border-left:3.5px solid ${accentCol};">
            <div class="sm-dcard-row">
              <strong class="mono" style="min-width:28px;font-size:0.84rem;color:#ffffff;">D${idx + 1}</strong>
              <select data-d-field="classCode" data-d-idx="${idx}" style="max-width:132px;">
                <option value="1" ${d.classCode === 1 ? 'selected' : ''}>⬡ Validator</option>
                <option value="2" ${d.classCode === 2 ? 'selected' : ''}>📡 Repeater</option>
                <option value="3" ${d.classCode === 3 ? 'selected' : ''}>🎭 Decoy</option>
                <option value="4" ${d.classCode === 4 ? 'selected' : ''}>💥 Strike Pod</option>
              </select>
              ${
                isVal
                  ? `<select data-d-field="capability" data-d-idx="${idx}" style="max-width:134px;">
                      <option value="3" ${d.capability === 3 ? 'selected' : ''}>👁+🚀 Both</option>
                      <option value="1" ${d.capability === 1 ? 'selected' : ''}>👁 Recon</option>
                      <option value="2" ${d.capability === 2 ? 'selected' : ''}>🚀 Attack</option>
                     </select>`
                  : `<span class="sm-pill sm-pill-slate" style="white-space:nowrap;">Support</span>`
              }
              ${
                cfgState.drones.length > 1
                  ? `<button type="button" class="sm-del-btn" data-del-drone="${idx}" title="Remove drone">✕</button>`
                  : ''
              }
            </div>
            <div class="sm-dcard-subnet-row">
              <span class="sm-subnet-dot" style="background:${accentCol};color:${accentCol};"></span>
              <span class="sm-mini-lbl" style="white-space:nowrap;">Subnet</span>
              <select data-d-field="subnet" data-d-idx="${idx}" title="Assign drone to a specific Target Subnet">
                ${subnetOptionsHtml}
              </select>
            </div>
            <div class="sm-dmetrics mono">
              <div class="sm-dmetric-box">
                <div class="sm-dmetric-top">
                  <span>🔋 Range</span>
                  <span style="color:${subPal ? subPal.label : '#6ee7b7'};">${esc(assignLbl)}</span>
                </div>
                <div class="sm-dmetric-val">100% · ${FULL_BATTERY_RANGE_KM.toFixed(1)}km</div>
              </div>
              <div class="sm-dmetric-box">
                <div class="sm-dmetric-top">
                  <span>🚀 Payload</span>
                  <span style="color:#6ee7b7;">Ready</span>
                </div>
                <div class="sm-dmetric-val">${esc(formatAmmoPipsText(maxAmmo, maxAmmo, d.classCode))}</div>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
    return;
  }

  // Live / Preview Roster Mode: Carries forward every drone from Plan -> Recon -> Attack -> Return to Base!
  const liveDrones =
    phase > 0
      ? missionView.drones
      : computePreLaunchSearchPlan().plannedDrones.map((pd) => ({
          ...pd,
          status: 0,
          x: pd.startX,
          y: pd.startY,
          battery: 100,
          searchPct: 0,
          connected: true,
        }));

  const models = liveDrones.map((d) => ({ d, m: computeDroneTelemetryModel(d, missionView) }));
  const outOfRangeCnt = models.filter((x) => !x.m.isReal).length;
  const landedCnt = models.filter((x) => x.m.isLandedAtBase).length;
  const survivingCnt = liveDrones.filter((d) => d.connected && d.status !== 7).length;

  if (phase === 0) {
    subEl.textContent = '🏠 Base';
    if (noticeEl) noticeEl.style.display = 'none';
  } else if (rtbState.completed) {
    subEl.textContent = `🏠 ${landedCnt}/${survivingCnt} · REAL ✓`;
    if (noticeEl) {
      noticeEl.style.display = 'block';
      noticeEl.className = 'sm-comms-notice synced';
      noticeEl.innerHTML =
        '🏠 <strong>At Base (Real ✓):</strong> Direct radio link restored — battery, range &amp; remaining ammo verified.';
    }
  } else if (rtbState.active) {
    const inRangeSurv = models.filter((x) => x.d.connected && x.d.status !== 7 && x.m.isReal).length;
    subEl.textContent = `↩ ${inRangeSurv}/${survivingCnt} REAL ✓`;
    if (noticeEl) {
      noticeEl.style.display = 'block';
      noticeEl.className = 'sm-comms-notice';
      noticeEl.innerHTML =
        '↩ <strong>Returning to Base:</strong> Crossing inside Base Radio switches <strong>EST</strong> → <strong>REAL ✓</strong>.';
    }
  } else if (outOfRangeCnt > 0) {
    subEl.textContent = `${outOfRangeCnt} Out of Range · EST`;
    if (noticeEl) {
      noticeEl.style.display = 'block';
      noticeEl.className = 'sm-comms-notice';
      noticeEl.innerHTML =
        '<strong>Beyond Base Radio:</strong> Coordinating on forward subnet — showing <strong>Expected (~)</strong> battery &amp; ammo.';
    }
  } else {
    subEl.textContent = 'Direct Link';
    if (noticeEl) noticeEl.style.display = 'none';
  }

  document.getElementById('unifiedDronesMount').innerHTML = models
    .map(({ d, m }) => {
      const roleIcon =
        Number(d.classCode) === 1
          ? d.capability === 1
            ? '⬡👁'
            : d.capability === 2
            ? '⬡🚀'
            : '⬡👁🚀'
          : Number(d.classCode) === 2
          ? '📡'
          : Number(d.classCode) === 3
          ? '🎭'
          : '💥';
      const hasTgtSubnet = d.assignedTarget < MAX_TARGETS;
      const wasReallocated =
        hasTgtSubnet &&
        typeof d.originTarget === 'number' &&
        d.originTarget < MAX_TARGETS &&
        d.originTarget !== d.assignedTarget;
      const subPal = hasTgtSubnet
        ? SUBNET_PALETTE[d.assignedTarget % SUBNET_PALETTE.length]
        : null;
      const tgtStr = hasTgtSubnet
        ? wasReallocated && (m.isReal || phase >= 1)
          ? `S${d.originTarget + 1}⇢S${d.assignedTarget + 1} → T${d.assignedTarget + 1}`
          : `S${d.assignedTarget + 1} → T${d.assignedTarget + 1}`
        : '📡 Relay';

      let [stLabel, stPillCls] = DRONE_STATUS_PILLS[d.status] || ['Active', 'sm-pill-cyan'];
      if (m.linkMode === 'returning-expected' || m.linkMode === 'returning-real') {
        stLabel = '↩ RTB';
        stPillCls = 'sm-pill-cyan';
      } else if (m.linkMode === 'landed-real') {
        stLabel = '🏠 ✓';
        stPillCls = 'sm-pill-emerald';
      }

      const linkBadgeHtml = !m.isReal
        ? '<span class="sm-pill sm-pill-solid-amber" title="Out of Base Radio Range — Expected Estimate">~EST</span>'
        : '<span class="sm-pill sm-pill-solid-emerald" title="Direct Base Radio Link — Real Verified Telemetry">REAL ✓</span>';

      const cardCls =
        d.status === 7 || !d.connected
          ? 'expended'
          : !m.isReal
          ? 'out-of-range'
          : m.linkMode === 'returning-real' || m.linkMode === 'landed-real'
          ? 'real-synced'
          : '';

      const boxModeCls = !m.isReal
        ? 'expected'
        : m.linkMode === 'returning-real' || m.linkMode === 'landed-real'
        ? 'real'
        : '';

      const batColor =
        m.batPct === 0 ? '#fb7185' : !m.isReal ? '#fbbf24' : m.batPct >= 45 ? '#34d399' : '#38bdf8';

      const batDeltaHint =
        m.isReal && (m.linkMode === 'returning-real' || m.linkMode === 'landed-real') && m.batDelta !== 0
          ? ` (${m.batDelta > 0 ? '+' : ''}${m.batDelta}%)`
          : '';

      const batValText =
        d.status === 7
          ? m.isReal
            ? '0% · Used'
            : '~0% · Used'
          : !m.isReal
          ? `~${m.batPct}% · ~${m.rangeKm}km`
          : `${m.batPct}% · ${m.rangeKm}km${batDeltaHint}`;

      const ammoPipsStr = formatAmmoPipsText(m.ammoLeft, m.maxAmmo, d.classCode);
      const pfx = !m.isReal && m.maxAmmo > 0 ? '~' : '';

      return `
        <div class="sm-dcard ${cardCls}" style="border-left:3.5px solid ${subPal ? subPal.stroke : '#2dd4bf'};">
          <div class="sm-dcard-row">
            <span style="display:inline-flex;align-items:center;gap:6px;min-width:0;">
              <strong class="mono" style="font-size:0.86rem;color:#ffffff;">D${d.idx + 1}</strong>
              <span>${roleIcon}</span>
              <strong class="mono" style="color:${subPal ? subPal.label : '#7dd3fc'};">${esc(tgtStr)}</strong>
            </span>
            <span style="display:inline-flex;align-items:center;gap:5px;flex-shrink:0;">
              <span class="sm-pill ${stPillCls}">${esc(stLabel)}</span>
              ${linkBadgeHtml}
            </span>
          </div>

          <div class="sm-dmetrics mono">
            <div class="sm-dmetric-box ${boxModeCls}">
              <div class="sm-dmetric-top">
                <span>🔋 Bat · Range</span>
                <span style="color:${!m.isReal ? '#fde047' : '#6ee7b7'};">${!m.isReal ? '~EST' : '✓REAL'}</span>
              </div>
              <div class="sm-dmetric-val" style="color:${!m.isReal ? '#fef9c3' : '#ffffff'};">${esc(batValText)}</div>
              <div class="sm-mini-bat-track">
                <div class="sm-mini-bat-fill" style="width:${clamp(m.batPct, 0, 100)}%;background:${batColor};"></div>
              </div>
            </div>

            <div class="sm-dmetric-box ${boxModeCls}">
              <div class="sm-dmetric-top">
                <span>🚀 Payload</span>
                <span style="color:${!m.isReal ? '#fde047' : '#6ee7b7'};">${m.maxAmmo > 0 ? (!m.isReal ? '~EST' : '✓REAL') : 'ROLE'}</span>
              </div>
              <div class="sm-dmetric-val" style="color:${!m.isReal ? '#fef9c3' : '#ffffff'};">${esc(pfx + ammoPipsStr)}</div>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderEventsSection() {
  const phase = missionView?.header?.phase || 0;
  const drawer = document.getElementById('smLogsDrawer');
  if (drawer) {
    drawer.style.display = phase > 0 || eventFeed.length > 0 ? 'block' : 'none';
  }
  document.getElementById('lblEventCount').textContent = `${eventFeed.length} logs`;
  const mount = document.getElementById('eventsLogMount');
  if (!mount) return;
  if (!eventFeed.length) {
    mount.innerHTML = `<div class="sm-event-item" style="color:#cbd5e1;">Launch a mission to record live subnet coordination logs.</div>`;
    return;
  }
  mount.innerHTML = eventFeed
    .map((e) => `<div class="sm-event-item ${e.cls}">${esc(e.text)}</div>`)
    .join('');
}

function renderAllUI() {
  renderStatusBarsOnly();
  renderTargetsSection();
  renderDronesSection();
  renderEventsSection();
  const hud = document.getElementById('canvasLegendHud');
  if (hud) {
    hud.innerHTML =
      `<span class="sm-legend-chip">◌ Dotted = Target Subnet</span>` +
      `<span class="sm-legend-chip emerald">⬡ Border = Battery</span>`;
  }
}

// ---------------------------------------------------------------------------
// High-DPI Tactical Arena Canvas (Including Home Base Radio Range & RTB Flight)
// ---------------------------------------------------------------------------

function syncCanvasBitmapSize() {
  const wrap = document.getElementById('swarmCanvasWrap');
  const canvas = document.getElementById('swarmCanvas');
  if (!wrap || !canvas) return;
  const rect = wrap.getBoundingClientRect();
  if (rect.width < 100 || rect.height < 100) return;
  canvasDpr = Math.min(2.5, window.devicePixelRatio || 1);
  const nextW = Math.round(rect.width * canvasDpr);
  const nextH = Math.round(rect.height * canvasDpr);
  if (canvas.width !== nextW || canvas.height !== nextH) {
    canvas.width = nextW;
    canvas.height = nextH;
  }
}

function getArenaTransform(canvas) {
  const padX = Math.round(9 * canvasDpr);
  const padY = Math.round(9 * canvasDpr);
  const availW = Math.max(100, canvas.width - padX * 2);
  const availH = Math.max(100, canvas.height - padY * 2);
  const scaleX = availW / COORD_X_MAX;
  const scaleY = availH / COORD_Y_MAX;
  const scaleAvg = Math.sqrt(scaleX * scaleY);
  return {
    ox: padX,
    oy: padY,
    availW,
    availH,
    scaleX,
    scaleY,
    scaleAvg,
    toPx: (x, y) => [padX + x * scaleX, padY + y * scaleY],
    toCoord: (px, py) => [
      clamp((px - padX) / scaleX, 0, COORD_X_MAX),
      clamp((py - padY) / scaleY, 0, COORD_Y_MAX),
    ],
  };
}

function drawArrowChevron(ctx, x, y, angleRad, size, color, alpha = 0.9) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.65 * canvasDpr;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-size, -size * 0.72);
  ctx.lineTo(size * 0.55, 0);
  ctx.lineTo(-size, size * 0.72);
  ctx.stroke();
  ctx.restore();
}

function buildTargetSearchArcs(tg, ao, tf, teamSize, reconDroneIds = []) {
  const k = Math.max(1, Math.min(12, teamSize || 1));
  const arcs = [];
  for (let r = 0; r < k; r++) {
    const oIdx0 = Math.floor((r * 12) / k);
    const oIdx1 = r + 1 < k ? Math.floor(((r + 1) * 12) / k) : 12;
    const outerCount = Math.max(1, oIdx1 - oIdx0);
    const outerStart = outerStartSectorJs(r, k);
    const innerStart = 12 + Math.floor((r * 4) / k);
    const innerEnd = r + 1 < k ? 12 + Math.floor(((r + 1) * 4) / k) : 16;

    const sectorSeq = [];
    for (let step = 0; step < outerCount; step++) sectorSeq.push((outerStart + step) % 12);
    for (let s = innerStart; s < innerEnd; s++) sectorSeq.push(s);

    const waypoints = sectorSeq.map((sec) => {
      const [sox, soy] = SECTOR_OFFSETS_16[sec];
      const wx = clamp(tg.lkX + (sox * tg.errorRadius) / 100, ao.xMin, ao.xMax);
      const wy = clamp(tg.lkY + (soy * tg.errorRadius) / 100, ao.yMin, ao.yMax);
      const [px, py] = tf.toPx(wx, wy);
      return {
        sec,
        px,
        py,
        swept: (tg.sectorMask & (1 << sec)) !== 0,
      };
    });

    arcs.push({
      rank: r,
      droneIdx: reconDroneIds[r] ?? null,
      palette: RECON_ARC_PALETTE[r % RECON_ARC_PALETTE.length],
      outerStart,
      waypoints,
    });
  }
  return arcs;
}

// High-Contrast Pill Helper (for compact Home Base & Target Name Headers)
function drawCanvasHudPlate(ctx, x, y, w, h, radius, borderColor, dashed = false, lineW = 1.6) {
  const dpr = canvasDpr;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.82)';
  ctx.shadowBlur = 8 * dpr;
  ctx.shadowOffsetY = 2 * dpr;
  ctx.fillStyle = 'rgba(2, 8, 19, 0.94)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = lineW * dpr;
  if (dashed) ctx.setLineDash([4.5 * dpr, 3 * dpr]);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.stroke();
  ctx.restore();
}

function drawLeftHomeBaseAndCommsRange(ctx, ao, tf, nowMs, drawDrones, liveActive) {
  const dpr = canvasDpr;
  const layout = getHomeBaseLayout(ao, drawDrones.length);
  const [bx, by] = tf.toPx(layout.baseX, layout.baseY);
  const padW = Math.max(52 * dpr, layout.padW * tf.scaleX);
  const padH = Math.max(76 * dpr, layout.padH * tf.scaleY);
  const x0 = bx - padW * 0.5;
  const y0 = by - padH * 0.5;

  // 1. Direct Home Base Radio Range Arc (`BASE_COMMS_RANGE`)
  const rangeRx = BASE_COMMS_RANGE * tf.scaleX;
  const rangeRy = BASE_COMMS_RANGE * tf.scaleY;
  const [, ay0] = tf.toPx(ao.xMin, ao.yMin);

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(bx, by, rangeRx, rangeRy, 0, -Math.PI * 0.47, Math.PI * 0.47);
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.48)';
  ctx.lineWidth = 1.8 * dpr;
  ctx.setLineDash([7 * dpr, 5 * dpr]);
  ctx.stroke();
  ctx.setLineDash([]);

  const limX = bx + rangeRx;
  const limY = by - 12 * dpr;
  ctx.font = `800 ${Math.round(10.0 * dpr)}px "Inter", system-ui, sans-serif`;
  const limText = 'RADIO LIMIT';
  const limW = ctx.measureText(limText).width + 14 * dpr;
  drawCanvasHudPlate(ctx, limX - limW * 0.5, limY - 9.5 * dpr, limW, 19 * dpr, 6 * dpr, '#34d399', false, 1.4);
  ctx.fillStyle = '#a7f3d0';
  ctx.textAlign = 'center';
  ctx.fillText(limText, limX, limY + 3.4 * dpr);
  ctx.restore();

  // 2. Compact Multi-Bay Home Base Launch Pads (reflects add/remove drones cleanly without metric boxes)
  ctx.save();
  const pulse = (nowMs % 2600) / 2600;
  ctx.strokeStyle = `rgba(52, 211, 153, ${(1 - pulse) * 0.28})`;
  ctx.lineWidth = 1.3 * dpr;
  ctx.beginPath();
  ctx.arc(bx, by, (24 + pulse * 48) * dpr, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = 'rgba(3, 12, 23, 0.85)';
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.72)';
  ctx.lineWidth = 1.8 * dpr;
  ctx.beginPath();
  ctx.roundRect(x0, y0, padW, padH, 9 * dpr);
  ctx.fill();
  ctx.stroke();

  for (let i = 0; i < layout.bays.length; i++) {
    const bay = layout.bays[i];
    const d = drawDrones[i];
    const [bcx, bcy] = tf.toPx(bay.cx, bay.cy);
    const bw = Math.max(34 * dpr, bay.bayW * tf.scaleX);
    const bh = Math.max(30 * dpr, bay.bayH * tf.scaleY);
    const bx0 = bcx - bw * 0.5;
    const by0 = bcy - bh * 0.5;

    const isAtInitialLaunchStep =
      liveActive && missionView.header.phase === 1 && missionView.header.stepNum === 0;
    const isParkedHere = !liveActive || isAtInitialLaunchStep || Boolean(d?.rtb?.landed);
    const isExpendedPod = liveActive && (d?.status === 7 || !d?.connected);
    const isRecentEdit =
      !liveActive && i === lastRosterHighlightIdx && nowMs - lastRosterChangeMs < 1500;

    ctx.fillStyle = isParkedHere
      ? 'rgba(16, 185, 129, 0.1)'
      : isExpendedPod && rtbState.subnetLedgerSynced
      ? 'rgba(42, 10, 22, 0.65)'
      : 'rgba(5, 14, 27, 0.65)';
    ctx.strokeStyle = isRecentEdit
      ? '#38bdf8'
      : isParkedHere
      ? 'rgba(52, 211, 153, 0.45)'
      : isExpendedPod && rtbState.subnetLedgerSynced
      ? 'rgba(251, 113, 133, 0.5)'
      : 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = (isRecentEdit ? 2.4 : 1.2) * dpr;
    if (!isParkedHere) ctx.setLineDash([3.5 * dpr, 3 * dpr]);
    ctx.beginPath();
    ctx.roundRect(bx0, by0, bw, bh, 6 * dpr);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);

    if (isRecentEdit) {
      const hFrac = (nowMs - lastRosterChangeMs) / 1500;
      ctx.strokeStyle = `rgba(56, 189, 248, ${(1 - hFrac) * 0.95})`;
      ctx.lineWidth = 2.4 * dpr;
      ctx.beginPath();
      ctx.roundRect(
        bx0 - hFrac * 6 * dpr,
        by0 - hFrac * 6 * dpr,
        bw + hFrac * 12 * dpr,
        bh + hFrac * 12 * dpr,
        7 * dpr
      );
      ctx.stroke();
    }

    if (d && !isParkedHere) {
      ctx.fillStyle =
        isExpendedPod && rtbState.subnetLedgerSynced
          ? 'rgba(253, 164, 175, 0.8)'
          : 'rgba(148, 163, 184, 0.45)';
      ctx.font = `800 ${Math.round(9.6 * dpr)}px "Inter", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(
        isExpendedPod && rtbState.subnetLedgerSynced ? `✕` : `D${i + 1}`,
        bcx,
        bcy + 3.4 * dpr
      );
    }
  }

  const rtbReturning = rtbState.active;
  for (let c = 0; c < 3; c++) {
    const cx = x0 + padW + (8 + c * 9) * dpr;
    const alpha = 0.3 + 0.36 * Math.sin(nowMs * 0.005 - c * 0.9);
    drawArrowChevron(
      ctx,
      cx,
      by,
      rtbReturning ? Math.PI : 0,
      5.0 * dpr,
      rtbReturning ? '#38bdf8' : '#34d399',
      Math.max(0.22, alpha)
    );
  }

  const landedCnt = liveActive ? drawDrones.filter((d) => d.rtb?.landed).length : drawDrones.length;
  const baseBadge = !liveActive
    ? `🏠 BASE · ${drawDrones.length}`
    : rtbState.completed
    ? `🏠 ${landedCnt} ✓`
    : rtbState.active
    ? `🏠 ${landedCnt}/${drawDrones.length} ↩`
    : `🏠 BASE`;

  ctx.font = `800 ${Math.round(11.0 * dpr)}px "Inter", system-ui, sans-serif`;
  const hdrW = ctx.measureText(baseBadge).width + 16 * dpr;
  const hdrH = 21 * dpr;
  const hdrY = Math.max(ay0 + 10 * dpr, y0 - hdrH - 6 * dpr);
  drawCanvasHudPlate(ctx, bx - hdrW * 0.5, hdrY, hdrW, hdrH, 6 * dpr, '#34d399', false, 1.5);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.fillText(baseBadge, bx, hdrY + 14.4 * dpr);
  ctx.restore();
}

/**
 * Exact Minimum Enclosing Circle (`O(n^3)` for `n <= 16` drones) so each Target Subnet's dotted
 * circle snugly and symmetrically wraps every drone assigned to that target.
 */
function computeMinimumEnclosingCircle(pts) {
  const n = pts.length;
  if (n === 0) return { cx: 0, cy: 0, r: 0 };
  if (n === 1) return { cx: pts[0].x, cy: pts[0].y, r: 0 };

  const containsAll = (cx, cy, r) => {
    const tol = r + 0.75;
    for (let m = 0; m < n; m++) {
      if (Math.hypot(pts[m].x - cx, pts[m].y - cy) > tol) return false;
    }
    return true;
  };

  let best = null;

  // 1. All 2-point diameter candidate circles
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const cx = (pts[i].x + pts[j].x) * 0.5;
      const cy = (pts[i].y + pts[j].y) * 0.5;
      const r = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) * 0.5;
      if ((!best || r < best.r) && containsAll(cx, cy, r)) {
        best = { cx, cy, r };
      }
    }
  }

  // 2. All 3-point circumcircle candidates
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      for (let k = j + 1; k < n; k++) {
        const ax = pts[i].x;
        const ay = pts[i].y;
        const bx = pts[j].x;
        const by = pts[j].y;
        const cx0 = pts[k].x;
        const cy0 = pts[k].y;
        const d = 2 * (ax * (by - cy0) + bx * (cy0 - ay) + cx0 * (ay - by));
        if (Math.abs(d) < 1e-4) continue;
        const a2 = ax * ax + ay * ay;
        const b2 = bx * bx + by * by;
        const c2 = cx0 * cx0 + cy0 * cy0;
        const ux = (a2 * (by - cy0) + b2 * (cy0 - ay) + c2 * (ay - by)) / d;
        const uy = (a2 * (cx0 - bx) + b2 * (ax - cx0) + c2 * (bx - ax)) / d;
        const r = Math.hypot(ax - ux, ay - uy);
        if ((!best || r < best.r) && containsAll(ux, uy, r)) {
          best = { cx: ux, cy: uy, r };
        }
      }
    }
  }

  if (best) return best;

  // Fallback centroid circle
  let sx = 0;
  let sy = 0;
  for (const p of pts) {
    sx += p.x;
    sy += p.y;
  }
  const cx = sx / n;
  const cy = sy / n;
  let r = 0;
  for (const p of pts) r = Math.max(r, Math.hypot(p.x - cx, p.y - cy));
  return { cx, cy, r };
}

/**
 * Draws a distinct Subnet Dotted Circle around each set of drones assigned to a specific target (`T1..TK`).
 * At Home Base (Plan / Landed), if a user assigned non-adjacent bays far apart (`> 130px` with other subnets
 * parked in between), clusters them cleanly so circles don't swallow unrelated Home Base bays, while in flight
 * one unified dotted circle wraps the entire drone subnet for each target!
 */
function drawTargetSubnetCircles(ctx, drawDrones, targetCount, liveActive, nowMs) {
  const dpr = canvasDpr;
  const groups = new Map();
  for (const d of drawDrones) {
    if (!d.connected || d.status === 7) continue;
    if (d.assignedTarget >= targetCount) continue;
    const arr = groups.get(d.assignedTarget) || [];
    arr.push(d);
    groups.set(d.assignedTarget, arr);
  }

  const allAtBase =
    !liveActive ||
    (missionView.header.phase === 1 && missionView.header.stepNum === 0) ||
    rtbState.completed;
  const maxHomeClusterLinkPx = 105 * dpr;

  for (const [tIdx, members] of groups.entries()) {
    const pal = SUBNET_PALETTE[tIdx % SUBNET_PALETTE.length];

    // In live flight, wrap the entire target drone set in one unified Subnet Dotted Circle;
    // when parked at Home Base, split only if non-adjacent bays are >105px apart so unrelated bays aren't covered.
    let subClusters = [members];
    if (allAtBase && members.length > 1) {
      const visited = new Array(members.length).fill(false);
      subClusters = [];
      for (let i = 0; i < members.length; i++) {
        if (visited[i]) continue;
        const comp = [];
        const queue = [i];
        visited[i] = true;
        while (queue.length) {
          const cur = queue.shift();
          comp.push(members[cur]);
          for (let j = 0; j < members.length; j++) {
            if (visited[j]) continue;
            if (
              Math.hypot(members[cur].px - members[j].px, members[cur].py - members[j].py) <=
              maxHomeClusterLinkPx
            ) {
              visited[j] = true;
              queue.push(j);
            }
          }
        }
        subClusters.push(comp);
      }
    }

    for (let cIdx = 0; cIdx < subClusters.length; cIdx++) {
      const cluster = subClusters[cIdx];
      const pts = cluster.map((d) => ({ x: d.px, y: d.py }));
      const mec = computeMinimumEnclosingCircle(pts);
      const padR = (allAtBase ? 19.5 : cluster.length === 1 ? 23.5 : 23.0) * dpr;
      const radius = mec.r + padR;

      ctx.save();
      ctx.fillStyle = pal.fill;
      ctx.beginPath();
      ctx.arc(mec.cx, mec.cy, radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = pal.stroke;
      ctx.globalAlpha = 0.88;
      ctx.lineWidth = 2.1 * dpr;
      ctx.lineCap = 'round';
      ctx.setLineDash([2.2 * dpr, 5.8 * dpr]);
      if (liveActive && !rtbState.completed) {
        ctx.lineDashOffset = -((nowMs * 0.018) % 16) * dpr;
      }
      ctx.beginPath();
      ctx.arc(mec.cx, mec.cy, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Compact Subnet ID Pill (`S1`, `S2`, ...) perched cleanly on the top rim of the dotted circle
      const badgeTxt = `S${tIdx + 1}`;
      ctx.globalAlpha = 1;
      ctx.font = `800 ${Math.round(9.4 * dpr)}px "Inter", system-ui, sans-serif`;
      const bw = ctx.measureText(badgeTxt).width + 10 * dpr;
      const bh = 15 * dpr;
      const bx = mec.cx - bw * 0.5;
      const by = mec.cy - radius - bh * 0.5;
      ctx.fillStyle = 'rgba(2, 8, 19, 0.94)';
      ctx.strokeStyle = pal.stroke;
      ctx.lineWidth = 1.4 * dpr;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 999);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = pal.label;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeTxt, mec.cx, by + bh * 0.52);
      ctx.restore();
    }
  }
}

/**
 * Renders each drone as a clean, unobstructed pointy-top hexagon containing ONLY:
 *   1. A perimeter border that decreases clockwise along the 6 sides as battery drains (`100% -> 0%`)
 *   2. The centered Drone ID (`D1..D16`)
 */
function drawDroneHexagon(ctx, d) {
  const dpr = canvasDpr;
  const cx = d.px;
  const cy = d.py;
  const R = 15.6 * dpr;
  const m = d.telemetry;
  const batPct = clamp(m?.batPct ?? 100, 0, 100);

  // Compute 6 pointy-top hexagon vertices starting at 12 o'clock (-PI/2) going clockwise
  const verts = [];
  for (let k = 0; k < 6; k++) {
    const ang = -Math.PI / 2 + (k * Math.PI) / 3;
    verts.push({
      x: cx + Math.cos(ang) * R,
      y: cy + Math.sin(ang) * R,
    });
  }

  // 1. Dark high-contrast hexagon interior
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
  ctx.shadowBlur = 6 * dpr;
  ctx.shadowOffsetY = 1.5 * dpr;
  ctx.fillStyle = 'rgba(3, 10, 20, 0.94)';
  ctx.beginPath();
  for (let k = 0; k < 6; k++) {
    if (k === 0) ctx.moveTo(verts[k].x, verts[k].y);
    else ctx.lineTo(verts[k].x, verts[k].y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 2. Dim full-hexagon background border track (shows full shape as battery border decreases)
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.lineWidth = 3.1 * dpr;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let k = 0; k < 6; k++) {
    if (k === 0) ctx.moveTo(verts[k].x, verts[k].y);
    else ctx.lineTo(verts[k].x, verts[k].y);
  }
  ctx.closePath();
  ctx.stroke();

  // 3. Decreasing Battery Perimeter Border (`batPct` of the 6 equal hexagon edges)
  if (batPct > 0) {
    const batCol = batPct >= 55 ? '#34d399' : batPct >= 28 ? '#fbbf24' : '#fb7185';
    let remEdges = (batPct / 100) * 6;
    ctx.strokeStyle = batCol;
    ctx.lineWidth = 3.4 * dpr;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(verts[0].x, verts[0].y);
    for (let e = 0; e < 6 && remEdges > 0; e++) {
      const v0 = verts[e];
      const v1 = verts[(e + 1) % 6];
      const seg = Math.min(1, remEdges);
      ctx.lineTo(v0.x + (v1.x - v0.x) * seg, v0.y + (v1.y - v0.y) * seg);
      remEdges -= seg;
    }
    ctx.stroke();
  }

  // 4. Centered Drone ID (`D1..D16`)
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${Math.round(10.4 * dpr)}px "Inter", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`D${d.idx + 1}`, cx, cy + 0.4 * dpr);
  ctx.restore();
}

function renderCanvasLoop(nowMs) {
  advanceRtbSimulationFrame(nowMs);
  tickLiveTargetSearchTimers(nowMs);

  const canvas = document.getElementById('swarmCanvas');
  if (canvas) {
    syncCanvasBitmapSize();
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const dpr = canvasDpr;
    const tf = getArenaTransform(canvas);
    const t = Math.min(1, Math.max(0, (nowMs - animStartMs) / ANIM_DUR_MS));
    const ease = 1 - (1 - t) * (1 - t);

    ctx.fillStyle = '#030b15';
    ctx.fillRect(0, 0, w, h);

    ctx.lineWidth = 1 * dpr;
    for (let gx = 0; gx <= COORD_X_MAX; gx += 40) {
      const isMajor = gx % 200 === 0;
      const [px0, py0] = tf.toPx(gx, 0);
      const [px1, py1] = tf.toPx(gx, COORD_Y_MAX);
      ctx.strokeStyle = isMajor ? 'rgba(56, 189, 248, 0.11)' : 'rgba(148, 163, 184, 0.03)';
      ctx.beginPath();
      ctx.moveTo(px0, py0);
      ctx.lineTo(px1, py1);
      ctx.stroke();
    }
    for (let gy = 0; gy <= COORD_Y_MAX; gy += 40) {
      const isMajor = gy % 200 === 0;
      const [px0, py0] = tf.toPx(0, gy);
      const [px1, py1] = tf.toPx(COORD_X_MAX, gy);
      ctx.strokeStyle = isMajor ? 'rgba(56, 189, 248, 0.11)' : 'rgba(148, 163, 184, 0.03)';
      ctx.beginPath();
      ctx.moveTo(px0, py0);
      ctx.lineTo(px1, py1);
      ctx.stroke();
    }

    const liveActive = missionView && missionView.header.phase > 0;
    const prePlan = !liveActive ? computePreLaunchSearchPlan() : null;
    const ao = liveActive
      ? {
          xMin: missionView.header.aoXMin,
          yMin: missionView.header.aoYMin,
          xMax: missionView.header.aoXMax,
          yMax: missionView.header.aoYMax,
        }
      : cfgState.ao;

    const [ax0, ay0] = tf.toPx(ao.xMin, ao.yMin);
    const [ax1, ay1] = tf.toPx(ao.xMax, ao.yMax);
    ctx.save();
    ctx.fillStyle = 'rgba(14, 165, 233, 0.03)';
    ctx.fillRect(ax0, ay0, ax1 - ax0, ay1 - ay0);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.58)';
    ctx.lineWidth = 1.6 * dpr;
    ctx.setLineDash([7 * dpr, 5 * dpr]);
    ctx.strokeRect(ax0, ay0, ax1 - ax0, ay1 - ay0);
    ctx.restore();

    const isRtbPhase =
      liveActive &&
      rtbState.missionId === missionView.header.missionId &&
      (rtbState.active || rtbState.completed);

    // Build Drone Coordinates + Telemetry Models first so Home Base bays, SITREP & Drone HUD plates share exact state
    let drawDrones = [];
    if (liveActive) {
      const h = missionView.header;
      drawDrones = missionView.drones.map((d) => {
        const rd = isRtbPhase ? rtbState.byDrone[d.idx] : null;
        const [bayX, bayY] = getBaseLandingCoords(ao, d.idx, h.droneCount || missionView.drones.length);
        const startPrevX = h.phase === 1 && h.stepNum <= 1 ? bayX : d.prevX;
        const startPrevY = h.phase === 1 && h.stepNum <= 1 ? bayY : d.prevY;
        const targetCurX = h.phase === 1 && h.stepNum === 0 ? bayX : d.x;
        const targetCurY = h.phase === 1 && h.stepNum === 0 ? bayY : d.y;
        const ix = rd && rd.surviving ? rd.curX : startPrevX + (targetCurX - startPrevX) * ease;
        const iy = rd && rd.surviving ? rd.curY : startPrevY + (targetCurY - startPrevY) * ease;
        const goalX = rd && rd.surviving ? rd.toX : d.goalX;
        const goalY = rd && rd.surviving ? rd.toY : d.goalY;
        const [px, py] = tf.toPx(ix, iy);
        const [gx, gy] = tf.toPx(goalX, goalY);
        const telemetry = computeDroneTelemetryModel(d, missionView, ix, iy);
        return { ...d, ix, iy, px, py, gx, gy, rtb: rd, telemetry };
      });
    } else if (prePlan) {
      drawDrones = prePlan.plannedDrones.map((pd) => {
        const [px, py] = tf.toPx(pd.startX, pd.startY);
        const [gx, gy] = tf.toPx(pd.goalX, pd.goalY);
        const telemetry = computeDroneTelemetryModel(pd, null);
        return {
          ...pd,
          status: 1,
          connected: true,
          assignedSubcell: 0xff,
          ix: pd.startX,
          iy: pd.startY,
          px,
          py,
          gx,
          gy,
          rtb: null,
          telemetry,
        };
      });
    }

    drawLeftHomeBaseAndCommsRange(ctx, ao, tf, nowMs, drawDrones, liveActive);

    // Draw Targets
    const drawTargets = liveActive
      ? missionView.targets
      : cfgState.targets.map((ct, idx) => ({
          idx,
          targetType: ct.type,
          state: 1,
          lkX: ct.x,
          lkY: ct.y,
          errorRadius: ct.radius,
          reconQuota: ct.reconQuota,
          engageQuota: ct.engageQuota,
          searchedPct: 0,
          sectorMask: 0,
          identifiedX: 0xffff,
          identifiedY: 0xffff,
          rotation: 0xff,
          cellCount: 0,
          engagedCellMask: 0,
          bdaGrade: 0,
          bdaDamagePct: 0,
        }));

    for (const tg of drawTargets) {
      const [cx, cy] = tf.toPx(tg.lkX, tg.lkY);
      const rxPx = Math.max(8 * dpr, tg.errorRadius * tf.scaleX);
      const ryPx = Math.max(8 * dpr, tg.errorRadius * tf.scaleY);
      const isIdentified =
        liveActive &&
        (tg.state === 3 || tg.state === 5 || tg.state === 6) &&
        tg.identifiedX <= COORD_X_MAX &&
        tg.rotation <= 3;

      let reconDroneIds = [];
      if (liveActive) {
        const liveRecons = missionView.drones
          .filter(
            (d) =>
              d.assignedTarget === tg.idx &&
              ((d.isValidator && (d.capability === 1 || d.capability === 3)) || d.classCode === 3)
          )
          .sort((a, b) => a.reconRank - b.reconRank);
        reconDroneIds = liveRecons.map((d) => d.idx);
      } else if (prePlan) {
        reconDroneIds = prePlan.reconDroneIdsByTarget[tg.idx] || [];
      }
      const teamSize = Math.max(1, reconDroneIds.length);
      const est = estimateSubareaAcquisitionTime(tg.errorRadius, teamSize);

      if (tg.errorRadius > 0) {
        if (patternOverlay.wedges && tg.errorRadius > SENSOR_RADIUS) {
          const rxInner = rxPx * 0.5;
          const ryInner = ryPx * 0.5;

          for (let s = 0; s < 12; s++) {
            const ownerRank = outerSectorOwnerRankJs(s, teamSize);
            const pal = RECON_ARC_PALETTE[ownerRank % RECON_ARC_PALETTE.length];
            const swept = (tg.sectorMask & (1 << s)) !== 0;
            const centerAng = -s * (Math.PI / 6);
            const a0 = centerAng - Math.PI / 12;
            const a1 = centerAng + Math.PI / 12;

            ctx.save();
            ctx.beginPath();
            ctx.ellipse(cx, cy, rxPx, ryPx, 0, a0, a1, false);
            ctx.ellipse(cx, cy, rxInner, ryInner, 0, a1, a0, true);
            ctx.closePath();
            ctx.fillStyle = swept
              ? isIdentified
                ? 'rgba(16, 185, 129, 0.16)'
                : pal.fill
              : pal.tint;
            ctx.fill();
            ctx.strokeStyle = swept
              ? 'rgba(56, 189, 248, 0.3)'
              : 'rgba(245, 158, 11, 0.14)';
            ctx.lineWidth = 0.9 * dpr;
            ctx.stroke();
            ctx.restore();
          }

          const innerQuadAngles = [
            [-Math.PI / 2, 0],
            [-Math.PI, -Math.PI / 2],
            [Math.PI / 2, Math.PI],
            [0, Math.PI / 2],
          ];
          for (let q = 0; q < 4; q++) {
            const sec = 12 + q;
            const ownerRank = Math.min(teamSize - 1, Math.floor((q * teamSize) / 4));
            const pal = RECON_ARC_PALETTE[ownerRank % RECON_ARC_PALETTE.length];
            const swept = (tg.sectorMask & (1 << sec)) !== 0;
            const [qa0, qa1] = innerQuadAngles[q];

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.ellipse(cx, cy, rxInner, ryInner, 0, qa0, qa1, false);
            ctx.closePath();
            ctx.fillStyle = swept
              ? isIdentified
                ? 'rgba(16, 185, 129, 0.18)'
                : pal.fill
              : pal.tint;
            ctx.fill();
            ctx.strokeStyle = swept
              ? 'rgba(56, 189, 248, 0.3)'
              : 'rgba(245, 158, 11, 0.14)';
            ctx.lineWidth = 0.9 * dpr;
            ctx.stroke();
            ctx.restore();
          }
        } else {
          ctx.save();
          ctx.beginPath();
          ctx.ellipse(cx, cy, rxPx, ryPx, 0, 0, Math.PI * 2);
          ctx.fillStyle = isIdentified
            ? 'rgba(16, 185, 129, 0.08)'
            : tg.state === 4
            ? 'rgba(148, 163, 184, 0.07)'
            : 'rgba(245, 158, 11, 0.08)';
          ctx.fill();
          ctx.restore();
        }

        ctx.save();
        ctx.beginPath();
        ctx.ellipse(cx, cy, rxPx, ryPx, 0, 0, Math.PI * 2);
        ctx.strokeStyle = isIdentified
          ? 'rgba(16, 185, 129, 0.66)'
          : !liveActive && tg.idx === selectedCfgTargetIdx
          ? '#38bdf8'
          : 'rgba(245, 158, 11, 0.56)';
        ctx.setLineDash([5 * dpr, 4 * dpr]);
        ctx.lineWidth = 1.6 * dpr;
        ctx.stroke();
        ctx.restore();

        if (patternOverlay.paths && tg.errorRadius > SENSOR_RADIUS && !isRtbPhase) {
          const arcs = buildTargetSearchArcs(tg, ao, tf, teamSize, reconDroneIds);
          const patternDimmed = isIdentified || tg.state === 4;

          for (const arc of arcs) {
            const wps = arc.waypoints;
            if (wps.length < 2) continue;

            for (let j = 0; j < wps.length - 1; j++) {
              const p0 = wps[j];
              const p1 = wps[j + 1];
              const segDone = p0.swept && p1.swept;

              ctx.save();
              ctx.strokeStyle = arc.palette.stroke;
              if (segDone || patternDimmed) {
                ctx.globalAlpha = 0.2;
                ctx.lineWidth = 1.2 * dpr;
              } else {
                ctx.globalAlpha = 0.82;
                ctx.lineWidth = 1.7 * dpr;
                ctx.setLineDash([5 * dpr, 4 * dpr]);
                ctx.lineDashOffset = -(nowMs / 40) * dpr;
              }
              ctx.beginPath();
              ctx.moveTo(p0.px, p0.py);
              ctx.lineTo(p1.px, p1.py);
              ctx.stroke();
              ctx.restore();
            }
          }
        }
      }

      const revealedUnits = liveActive ? getDiscoveredTargetSubcells(tg, ao) : [];
      if (revealedUnits.length > 0) {
        const assignedActionDrones = isIdentified
          ? drawDrones.filter(
              (d) => d.assignedTarget === tg.idx && d.connected && d.assignedSubcell < 8
            )
          : [];
        drawDiscoveredMultiSquareTarget(ctx, tg, ao, tf, assignedActionDrones);

        if (isIdentified && tg.state === 3 && !isRtbPhase) {
          for (const ad of assignedActionDrones) {
            const sc = revealedUnits.find((s) => s.idx === ad.assignedSubcell);
            if (!sc) continue;
            const [spx, spy] = tf.toPx(sc.wx, sc.wy);
            const subColor = SUBCELL_COLORS[sc.idx % SUBCELL_COLORS.length];
            ctx.save();
            ctx.strokeStyle = subColor;
            ctx.globalAlpha = 0.72;
            ctx.lineWidth = 1.35 * dpr;
            ctx.setLineDash([3 * dpr, 3 * dpr]);
            ctx.beginPath();
            ctx.moveTo(ad.px, ad.py);
            ctx.lineTo(spx, spy);
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      if (!isIdentified) {
        const ghostColor = tg.state === 4 ? '#cbd5e1' : '#fde047';
        const ghostBg =
          !liveActive && tg.idx === selectedCfgTargetIdx
            ? 'rgba(14, 116, 144, 0.85)'
            : 'rgba(2, 8, 19, 0.92)';
        drawTargetTacticalIcon(
          ctx,
          tg.targetType,
          cx,
          cy,
          12.0 * dpr,
          ghostColor,
          ghostBg,
          tg.state !== 4
        );
      }

      // High-Contrast Opaque Target Title Pill above Target Zone
      const tTitle = `T${tg.idx + 1} · ${TARGET_SHORT_CODES[tg.targetType] || 'TARGET'}`;
      ctx.save();
      ctx.font = `800 ${Math.round(11.4 * dpr)}px "Inter", system-ui, sans-serif`;
      const tPillW = ctx.measureText(tTitle).width + 18 * dpr;
      const tPillH = 21 * dpr;
      const tPillY = cy - Math.max(ryPx, 20 * dpr) - tPillH - 5 * dpr;
      const tBorder =
        tg.bdaGrade === 3
          ? '#34d399'
          : !liveActive && tg.idx === selectedCfgTargetIdx
          ? '#38bdf8'
          : isIdentified
          ? '#38bdf8'
          : '#fbbf24';
      drawCanvasHudPlate(ctx, cx - tPillW * 0.5, tPillY, tPillW, tPillH, 6 * dpr, tBorder, false, 1.6);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.fillText(tTitle, cx, tPillY + 14.6 * dpr);
      ctx.restore();
    }

    // Pre-launch planned lines
    if (!liveActive && patternOverlay.paths) {
      for (const d of drawDrones) {
        if (Math.hypot(d.gx - d.px, d.gy - d.py) < 8 * dpr) continue;
        ctx.save();
        ctx.strokeStyle = d.canRec
          ? RECON_ARC_PALETTE[(d.reconRank || 0) % RECON_ARC_PALETTE.length].stroke
          : 'rgba(251, 113, 133, 0.35)';
        ctx.globalAlpha = 0.32;
        ctx.lineWidth = 1.2 * dpr;
        ctx.setLineDash([3 * dpr, 4 * dpr]);
        ctx.beginPath();
        ctx.moveTo(d.px, d.py);
        ctx.lineTo(d.gx, d.gy);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Live Flight Trails
    if (liveActive && patternOverlay.trails) {
      for (const d of drawDrones) {
        const hist = droneTrails.byDrone[d.idx];
        if (!hist || hist.length === 0) continue;

        const isRecon =
          (d.isValidator && (d.capability === 1 || d.capability === 3)) || d.classCode === 3;
        const pal = isRecon
          ? RECON_ARC_PALETTE[(d.reconRank || 0) % RECON_ARC_PALETTE.length]
          : null;
        const trailColor = pal
          ? pal.stroke
          : d.classCode === 2
          ? 'rgba(45, 212, 191, 0.45)'
          : 'rgba(245, 158, 11, 0.42)';

        const ptsPx = [];
        const baseCount = !isRtbPhase && t < 1 && hist.length >= 2 ? hist.length - 1 : hist.length;
        for (let k = 0; k < baseCount; k++) {
          ptsPx.push(tf.toPx(hist[k].x, hist[k].y));
        }
        ptsPx.push([d.px, d.py]);
        if (ptsPx.length < 2) continue;

        ctx.save();
        ctx.strokeStyle = trailColor;
        ctx.globalAlpha = isRecon ? 0.8 : 0.45;
        ctx.lineWidth = (isRecon ? 1.9 : 1.2) * dpr;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ptsPx.forEach(([tx, ty], idx) => {
          if (idx === 0) ctx.moveTo(tx, ty);
          else ctx.lineTo(tx, ty);
        });
        ctx.stroke();
        ctx.restore();
      }
    }

    // Return-to-Base Flight Vectors during active RTB
    if (rtbState.active) {
      for (const d of drawDrones) {
        if (!d.rtb || !d.rtb.surviving || d.rtb.landed) continue;
        ctx.save();
        ctx.strokeStyle = d.rtb.inBaseRange
          ? 'rgba(52, 211, 153, 0.6)'
          : 'rgba(56, 189, 248, 0.42)';
        ctx.lineWidth = 1.3 * dpr;
        ctx.setLineDash([4 * dpr, 4 * dpr]);
        ctx.beginPath();
        ctx.moveTo(d.px, d.py);
        ctx.lineTo(d.gx, d.gy);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Cross-Subnet Help Request Pulse & Subnet-to-Subnet Reallocation Comms Arcs
    if (liveActive && !isRtbPhase) {
      for (const tg of drawTargets) {
        if ((tg.helpRequested || 0) > (tg.helpReceived || 0) && missionView.header.phase === 1) {
          const [tcx, tcy] = tf.toPx(tg.lkX, tg.lkY);
          const pulse = ((nowMs + tg.idx * 500) % 1800) / 1800;
          const baseR = Math.max(24 * dpr, tg.errorRadius * Math.max(tf.scaleX, tf.scaleY));
          ctx.save();
          ctx.strokeStyle = `rgba(251, 191, 36, ${(1 - pulse) * 0.72})`;
          ctx.lineWidth = 2.1 * dpr;
          ctx.setLineDash([6 * dpr, 4 * dpr]);
          ctx.beginPath();
          ctx.arc(tcx, tcy, baseR + pulse * 44 * dpr, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }

      const pairCounts = new Map();
      for (const d of drawDrones) {
        if (
          !d.connected ||
          typeof d.originTarget !== 'number' ||
          d.originTarget >= MAX_TARGETS ||
          d.assignedTarget >= MAX_TARGETS ||
          d.originTarget === d.assignedTarget
        ) {
          continue;
        }
        const key = `${d.originTarget}->${d.assignedTarget}`;
        pairCounts.set(key, (pairCounts.get(key) || 0) + 1);

        if (d.status === 11) {
          const toPal = SUBNET_PALETTE[d.assignedTarget % SUBNET_PALETTE.length];
          ctx.save();
          ctx.strokeStyle = toPal.stroke;
          ctx.lineWidth = 2.0 * dpr;
          ctx.setLineDash([6 * dpr, 4 * dpr]);
          ctx.lineDashOffset = -((nowMs * 0.04) % (10 * dpr));
          ctx.beginPath();
          ctx.moveTo(d.px, d.py);
          ctx.lineTo(d.gx, d.gy);
          ctx.stroke();
          ctx.restore();
        }
      }

      for (const [key, cnt] of pairCounts.entries()) {
        const [fromIdx, toIdx] = key.split('->').map(Number);
        const fromTg = drawTargets[fromIdx];
        const toTg = drawTargets[toIdx];
        if (!fromTg || !toTg) continue;
        const [x1, y1] = tf.toPx(
          fromTg.identifiedX <= COORD_X_MAX ? fromTg.identifiedX : fromTg.lkX,
          fromTg.identifiedY <= COORD_Y_MAX ? fromTg.identifiedY : fromTg.lkY
        );
        const [x2, y2] = tf.toPx(
          toTg.identifiedX <= COORD_X_MAX ? toTg.identifiedX : toTg.lkX,
          toTg.identifiedY <= COORD_Y_MAX ? toTg.identifiedY : toTg.lkY
        );
        const mx = (x1 + x2) * 0.5;
        const my = (y1 + y2) * 0.5;
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.max(1, Math.hypot(dx, dy));
        const bow = Math.min(54 * dpr, len * 0.2);
        const cpx = mx - (dy / len) * bow;
        const cpy = my + (dx / len) * bow;
        const toPal = SUBNET_PALETTE[toIdx % SUBNET_PALETTE.length];

        ctx.save();
        ctx.strokeStyle = toPal.stroke;
        ctx.globalAlpha = 0.78;
        ctx.lineWidth = 1.9 * dpr;
        ctx.setLineDash([7 * dpr, 5 * dpr]);
        ctx.lineDashOffset = -((nowMs * 0.035) % (12 * dpr));
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(cpx, cpy, x2, y2);
        ctx.stroke();
        ctx.restore();

        const ax = 0.25 * x1 + 0.5 * cpx + 0.25 * x2;
        const ay = 0.25 * y1 + 0.5 * cpy + 0.25 * y2;
        const tag = `📡 S${fromIdx + 1}⇢S${toIdx + 1} (+${cnt})`;
        ctx.save();
        ctx.font = `800 ${Math.round(9.8 * dpr)}px "Inter", system-ui, sans-serif`;
        const tw = ctx.measureText(tag).width + 14 * dpr;
        const th = 18 * dpr;
        drawCanvasHudPlate(ctx, ax - tw * 0.5, ay - th * 0.5, tw, th, 9 * dpr, toPal.stroke, false, 1.5);
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, ax, ay + 0.5 * dpr);
        ctx.restore();
      }
    }

    // Draw Subnet Dotted Circles around each set of drones assigned to a specific target (`S1..SK -> T1..TK`)
    drawTargetSubnetCircles(ctx, drawDrones, drawTargets.length, liveActive, nowMs);

    if (nowMs - pulseCommandMs < 2400) {
      const pFrac = (nowMs - pulseCommandMs) / 2400;
      ctx.save();
      ctx.strokeStyle = `rgba(251, 191, 36, ${(1 - pFrac) * 0.85})`;
      ctx.lineWidth = 3 * dpr;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, pFrac * Math.max(tf.availW, tf.availH) * 0.65, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Draw Each Drone as a Clean Hexagon with Decreasing Battery Border + Drone ID + Signal Strength Icon
    for (const d of drawDrones) {
      if (d.status === 7) {
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.72)';
        ctx.lineWidth = 2.0 * dpr;
        ctx.beginPath();
        ctx.moveTo(d.px - 4.5 * dpr, d.py - 4.5 * dpr);
        ctx.lineTo(d.px + 4.5 * dpr, d.py + 4.5 * dpr);
        ctx.moveTo(d.px + 4.5 * dpr, d.py - 4.5 * dpr);
        ctx.lineTo(d.px - 4.5 * dpr, d.py + 4.5 * dpr);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      if (!d.connected) continue;

      // Subtle RF Relay Coverage Ring on Repeater Drones (`classCode === 2`)
      if (liveActive && d.classCode === 2 && !d.rtb?.landed) {
        const rPulse = ((nowMs + d.idx * 400) % 2200) / 2200;
        ctx.save();
        ctx.strokeStyle = `rgba(45, 212, 191, ${(1 - rPulse) * 0.4})`;
        ctx.lineWidth = 1.3 * dpr;
        ctx.beginPath();
        ctx.arc(d.px, d.py, (19 + rPulse * 36) * dpr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      if (liveActive && d.status === 2 && !isRtbPhase) {
        const pal = RECON_ARC_PALETTE[(d.reconRank || 0) % RECON_ARC_PALETTE.length];
        const sRx = RECON_SENSOR_RADIUS * tf.scaleX;
        const sRy = RECON_SENSOR_RADIUS * tf.scaleY;
        const rot = nowMs * 0.0045 + d.idx * 1.9;
        ctx.save();
        ctx.strokeStyle = pal.stroke;
        ctx.globalAlpha = 0.42;
        ctx.lineWidth = 1.3 * dpr;
        ctx.beginPath();
        ctx.ellipse(d.px, d.py, sRx, sRy, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = pal.fill;
        ctx.globalAlpha = 0.58;
        ctx.beginPath();
        ctx.moveTo(d.px, d.py);
        ctx.ellipse(d.px, d.py, sRx, sRy, 0, rot, rot + 0.68);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      drawDroneHexagon(ctx, d);
    }
  }
  requestAnimationFrame(renderCanvasLoop);
}

// ---------------------------------------------------------------------------
// Event Wiring & Boot
// ---------------------------------------------------------------------------

function bindEvents() {
  document.getElementById('btnLaunchSwarm')?.addEventListener('click', () => launchSwarmMission());
  document.getElementById('btnResetMission')?.addEventListener('click', () => resetMissionToPlan());

  document.querySelectorAll('[data-stage]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const stage = btn.getAttribute('data-stage');
      setBattleStageView(stage);
    });
  });

  document.getElementById('patternToggleHud')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-pat-toggle]');
    if (!btn) return;
    const key = btn.getAttribute('data-pat-toggle');
    if (key in patternOverlay) {
      patternOverlay[key] = !patternOverlay[key];
      btn.classList.toggle('active', patternOverlay[key]);
    }
  });

  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (isMissionUnderway()) return;
      const key = btn.getAttribute('data-preset');
      if (PRESETS[key]) {
        missionTxFailed = false;
        autoRunning = false;
        autoLoopToken++;
        dismissActiveMissionView();
        eventFeed = [];
        resetDroneTrails();
        cfgState = JSON.parse(JSON.stringify(PRESETS[key]));
        selectedCfgTargetIdx = 0;
        activeStageView = 'plan';
        syncFormFieldsFromCfg();
        renderAllUI();
      }
    });
  });

  ['inpAoXMin', 'inpAoXMax', 'inpAoYMin', 'inpAoYMax', 'selFormation', 'inpSeparation'].forEach(
    (id) => {
      document.getElementById(id)?.addEventListener('change', () => {
        if (isMissionUnderway()) return;
        syncInputsIntoCfg();
        syncFormFieldsFromCfg();
        renderAllUI();
      });
    }
  );

  document.getElementById('btnAddTarget')?.addEventListener('click', () => {
    if (isMissionUnderway() || cfgState.targets.length >= MAX_TARGETS) return;
    const usedTypes = new Set(cfgState.targets.map((t) => t.type));
    let nextType = 1;
    for (let k = 1; k <= 8; k++) {
      if (!usedTypes.has(k)) {
        nextType = k;
        break;
      }
    }
    const n = cfgState.targets.length;
    const col = n % 2;
    const row = Math.floor(n / 2);
    const rightHalfStart = Math.floor(
      cfgState.ao.xMin + (cfgState.ao.xMax - cfgState.ao.xMin) * 0.56
    );
    cfgState.targets.push({
      type: nextType,
      x: clamp(rightHalfStart + col * 520, cfgState.ao.xMin + 80, cfgState.ao.xMax - 80),
      y: clamp(240 + row * 310, cfgState.ao.yMin + 80, cfgState.ao.yMax - 80),
      radius: 210,
      reconQuota: 2,
      engageQuota: 2,
      hint: 0,
    });
    selectedCfgTargetIdx = cfgState.targets.length - 1;
    dismissActiveMissionView();
    renderAllUI();
  });

  document.getElementById('btnAddDrone')?.addEventListener('click', () => {
    if (isMissionUnderway() || cfgState.drones.length >= MAX_DRONES) return;
    dismissActiveMissionView();
    activeStageView = 'plan';
    const defaultSubnet = clamp(selectedCfgTargetIdx + 1, 1, cfgState.targets.length);
    cfgState.drones.push({ classCode: 1, capability: 3, subnet: defaultSubnet });
    lastRosterHighlightIdx = cfgState.drones.length - 1;
    lastRosterChangeMs = performance.now();
    renderAllUI();
  });

  document.getElementById('unifiedTargetsMount')?.addEventListener('click', (ev) => {
    if (isMissionUnderway()) return;
    // 1. Up / Down Arrow Stepper buttons (`Recon #`, `Attack #`, `Search Zone`)
    const stepBtn = ev.target.closest('[data-step-target]');
    if (stepBtn) {
      ev.stopPropagation();
      const idx = Number(stepBtn.getAttribute('data-step-target'));
      const field = stepBtn.getAttribute('data-step-field');
      const dir = stepBtn.getAttribute('data-step-dir') === 'up' ? 1 : -1;
      const tgt = cfgState.targets[idx];
      if (!tgt) return;
      if (field === 'radius') {
        tgt.radius = clamp(tgt.radius + dir * 30, 90, 360);
      } else if (field === 'reconQuota' || field === 'engageQuota') {
        const isRecField = field === 'reconQuota';
        tgt[field] = clamp(tgt[field] + dir, 1, 8);
        if (dir === 1) {
          const planSnap = computePreLaunchSearchPlan();
          const curAssigned = isRecField
            ? planSnap.reconDroneIdsByTarget[idx] || []
            : planSnap.engageDroneIdsByTarget[idx] || [];
          if (curAssigned.length < tgt[field]) {
            // Pull one compatible drone from a subnet that currently has >=2 drones so steppers work smoothly even when presets pin subnets
            const countsByT = new Map();
            for (const pd of planSnap.plannedDrones) {
              if (pd.assignedTarget < cfgState.targets.length) {
                countsByT.set(pd.assignedTarget, (countsByT.get(pd.assignedTarget) || 0) + 1);
              }
            }
            for (let di = cfgState.drones.length - 1; di >= 0; di--) {
              const pd = planSnap.plannedDrones[di];
              if (!pd || pd.assignedTarget === idx || pd.classCode === 2) continue;
              if ((countsByT.get(pd.assignedTarget) || 0) <= 1) continue;
              if ((isRecField && pd.canRec) || (!isRecField && pd.canEng)) {
                cfgState.drones[di].subnet = idx + 1;
                break;
              }
            }
          }
        }
      }
      selectedCfgTargetIdx = idx;
      dismissActiveMissionView();
      renderAllUI();
      return;
    }

    // 2. Delete target button
    const delBtn = ev.target.closest('[data-del-target]');
    if (delBtn) {
      ev.stopPropagation();
      const idx = Number(delBtn.getAttribute('data-del-target'));
      if (cfgState.targets.length > 1) {
        const deletedSub = idx + 1;
        cfgState.targets.splice(idx, 1);
        for (const dr of cfgState.drones) {
          if ((dr.subnet || 0) === deletedSub) {
            dr.subnet = 0;
          } else if ((dr.subnet || 0) > deletedSub) {
            dr.subnet -= 1;
          }
        }
        selectedCfgTargetIdx = Math.min(selectedCfgTargetIdx, cfgState.targets.length - 1);
        dismissActiveMissionView();
        renderAllUI();
      }
      return;
    }

    // 3. Select target card for click-map placement
    const card = ev.target.closest('[data-cfg-tcard]');
    if (card && !ev.target.closest('select')) {
      selectedCfgTargetIdx = Number(card.getAttribute('data-cfg-tcard'));
      renderTargetsSection();
    }
  });

  document.getElementById('unifiedTargetsMount')?.addEventListener('change', (ev) => {
    if (isMissionUnderway()) return;
    const inp = ev.target.closest('[data-t-field]');
    if (!inp) return;
    const idx = Number(inp.getAttribute('data-t-idx'));
    const field = inp.getAttribute('data-t-field');
    if (cfgState.targets[idx]) {
      cfgState.targets[idx][field] = Number(inp.value);
      selectedCfgTargetIdx = idx;
      dismissActiveMissionView();
      renderAllUI();
    }
  });

  document.getElementById('unifiedDronesMount')?.addEventListener('click', (ev) => {
    if (isMissionUnderway()) return;
    const delBtn = ev.target.closest('[data-del-drone]');
    if (delBtn && cfgState.drones.length > 1) {
      const idx = Number(delBtn.getAttribute('data-del-drone'));
      dismissActiveMissionView();
      activeStageView = 'plan';
      cfgState.drones.splice(idx, 1);
      lastRosterHighlightIdx = Math.min(idx, cfgState.drones.length - 1);
      lastRosterChangeMs = performance.now();
      renderAllUI();
    }
  });

  document.getElementById('unifiedDronesMount')?.addEventListener('change', (ev) => {
    if (isMissionUnderway()) return;
    const inp = ev.target.closest('[data-d-field]');
    if (!inp) return;
    const idx = Number(inp.getAttribute('data-d-idx'));
    const field = inp.getAttribute('data-d-field');
    const d = cfgState.drones[idx];
    if (!d) return;
    dismissActiveMissionView();
    activeStageView = 'plan';
    d[field] = Number(inp.value);
    if (field === 'classCode') {
      d.capability = d.classCode === 1 ? 3 : 0;
      if (d.classCode === 2) d.subnet = 0;
    }
    lastRosterHighlightIdx = idx;
    lastRosterChangeMs = performance.now();
    renderAllUI();
  });

  const canvas = document.getElementById('swarmCanvas');
  canvas?.addEventListener('click', (ev) => {
    if (isMissionUnderway()) return;
    const rect = canvas.getBoundingClientRect();
    const px = ((ev.clientX - rect.left) * canvas.width) / rect.width;
    const py = ((ev.clientY - rect.top) * canvas.height) / rect.height;
    const tf = getArenaTransform(canvas);
    const [cx, cy] = tf.toCoord(px, py);
    const tgt = cfgState.targets[selectedCfgTargetIdx];
    if (tgt) {
      tgt.x = clamp(cx, cfgState.ao.xMin + 64, cfgState.ao.xMax - 64);
      tgt.y = clamp(cy, cfgState.ao.yMin + 64, cfgState.ao.yMax - 64);
      dismissActiveMissionView();
      activeStageView = 'plan';
      renderAllUI();
    }
  });

  if (typeof ResizeObserver !== 'undefined') {
    const wrap = document.getElementById('swarmCanvasWrap');
    if (wrap) {
      const ro = new ResizeObserver(() => syncCanvasBitmapSize());
      ro.observe(wrap);
    }
  }
}

async function selectSwarmInstance(addr) {
  if (stopWatcher) {
    stopWatcher();
    stopWatcher = null;
  }
  hasRecordedAssoc = false;
  dismissedMissionId = 0;
  resetRtbState();
  contractAddr = (addr || '').toLowerCase();
  await refreshOnChainState(true);
  if (contractAddr) {
    stopWatcher = slxWatchChainApp({
      rpcUrl,
      contractAddresses: [contractAddr],
      onRefresh: () => refreshOnChainState(false),
    });
  }
}

async function boot() {
  unifiedHdr = mountSlxUnifiedHeader({
    mountContainer: document.getElementById('slxUnifiedHeaderMount'),
    wallet,
    activeAppId: 'swarm-mesh',
    title: 'SwarmMesh',
    subtitle: 'Autonomous Drone Swarm · Target Search, BDA & Return-to-Base Sync',
    rpcUrlFn: () => rpcUrl,
    getContractAddr: () => contractAddr || '',
    getContractLabel: () => 'SwarmMesh',
    onWalletSwitch: () => {
      dismissedMissionId = 0;
      resetRtbState();
      refreshOnChainState(true);
    },
  });

  syncCanvasBitmapSize();
  syncFormFieldsFromCfg();
  bindEvents();
  renderAllUI();
  requestAnimationFrame(renderCanvasLoop);

  const { manifest } = await SlxHfsCache.hydrateWithManifest();
  const mountedDefault =
    typeof globalThis !== 'undefined' && globalThis.__SLX_MOUNTED_APP__?.defaultHfsAddr
      ? globalThis.__SLX_MOUNTED_APP__.defaultHfsAddr
      : '';
  const fallbackAddr =
    (mountedDefault && mountedDefault !== ZERO_ADDR ? mountedDefault : '') ||
    manifest?.swarmMesh?.contractAddr ||
    '0x5322471a7e37ac2b8902cfcba84d266b37d811a0';

  if (fallbackAddr) {
    await selectSwarmInstance(fallbackAddr);
    unifiedHdr?.refresh?.();
  }

  mountHfsRegistryDropdown({
    mountContainer: unifiedHdr?.contextSlot,
    wallet,
    typeName: 'SWARM_MESH',
    rpcUrlFn: () => rpcUrl,
    getCurrentPrimaryAddr: () => contractAddr || '',
    onSelectInstance: async (inst) => {
      await selectSwarmInstance(inst.primaryAddr);
      unifiedHdr?.refresh?.();
    },
  });
}

boot();
