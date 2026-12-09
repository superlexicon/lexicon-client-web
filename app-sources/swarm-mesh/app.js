/**
 * SWARMMESH v3.1 (`app-sources/swarm-mesh/app.js`)
 *
 * High-Resolution Widescreen (`1000 x 640`) Autonomous 1–16 Drone Subnet Coordination,
 * True Fog-of-War Multi-Square Compound Targets (1–8 Priority Targets), Non-Overlapping
 * Sub-Component Deconfliction, Subarea Recon Acquisition Time Estimator, and 3-Stage Battle
 * Progress Panel (`Plan` -> `Recon` -> `Attack` [Graphical Recon BDA + On-Chain HFS Logs]).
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
const SENSOR_RADIUS = 88;
const RECON_SENSOR_RADIUS = 120;
const RECON_SEARCH_SPEED = 260;
const TARGET_CELL_SIZE = 36;
const STEP_WALL_SEC = 1.6;
const MAX_TARGETS = 8;
const MAX_DRONES = 16;
const VIEW_BYTES = 604;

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

// 8-Class Wargame Priority Target Catalog (1..=8)
const TARGET_TYPES = {
  1: 'SAM Radar Array',
  2: 'Mobile C2 Command',
  3: 'TEL Mobile Launcher',
  4: 'EW Jammer System',
  5: 'Fuel & Supply Depot',
  6: 'Armored Column',
  7: 'Hardened Bunker',
  8: 'Forward Airpad',
};

const TARGET_SHORT_CODES = {
  1: 'SAM-RDR',
  2: 'C2-HQ',
  3: 'TEL-LCH',
  4: 'EW-JAM',
  5: 'DEPOT',
  6: 'ARMOR',
  7: 'BUNKER',
  8: 'AIRPAD',
};

// Multi-square polyomino shapes matching `TARGET_POLYOMINOES` in `examples/swarm-mesh/src/main.rs`
const TARGET_POLYOMINOES = {
  1: {
    shapeLabel: '4-Sq T-Array',
    cells: [
      [0, 0],
      [-1, 0],
      [1, 0],
      [0, -1],
    ],
  },
  2: {
    shapeLabel: '4-Sq L-Complex',
    cells: [
      [0, 0],
      [0, -1],
      [1, 0],
      [2, 0],
    ],
  },
  3: {
    shapeLabel: '4-Sq 1×4 Convoy',
    cells: [
      [-1, 0],
      [0, 0],
      [1, 0],
      [2, 0],
    ],
  },
  4: {
    shapeLabel: '5-Sq + Cross',
    cells: [
      [0, 0],
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ],
  },
  5: {
    shapeLabel: '4-Sq 2×2 Depot',
    cells: [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ],
  },
  6: {
    shapeLabel: '4-Sq Z-Echelon',
    cells: [
      [-1, 0],
      [0, 0],
      [0, 1],
      [1, 1],
    ],
  },
  7: {
    shapeLabel: '5-Sq U-Fortress',
    cells: [
      [0, 0],
      [-1, 0],
      [1, 0],
      [-1, 1],
      [1, 1],
    ],
  },
  8: {
    shapeLabel: '5-Sq H-Apron',
    cells: [
      [0, 0],
      [-1, 0],
      [1, 0],
      [-1, -1],
      [1, -1],
    ],
  },
};

const SUBCELL_COLORS = ['#fb7185', '#fbbf24', '#38bdf8', '#c084fc', '#34d399'];

const TARGET_STATES = {
  0: 'Unused',
  1: 'Intel Pending (Hidden)',
  2: 'Searching Subarea',
  3: 'Discovered & Partitioned',
  4: '100% Swept — Absent',
  5: 'Action Complete — BDA Queued',
  6: 'Recon BDA Verified',
};

const BDA_GRADES = {
  0: { label: 'BDA Pending', badgeCls: 'sm-pill-cyan', cardCls: '', color: '#38bdf8' },
  1: { label: 'Partial Disruption', badgeCls: 'sm-pill-cyan', cardCls: '', color: '#38bdf8' },
  2: { label: 'Critical Damage', badgeCls: 'sm-pill-amber', cardCls: 'critical', color: '#f59e0b' },
  3: { label: 'Neutralized', badgeCls: 'sm-pill-emerald', cardCls: 'destroyed', color: '#10b981' },
  4: { label: '100% Swept — Vacated', badgeCls: 'sm-pill-amber', cardCls: '', color: '#94a3b8' },
  5: { label: 'Unverified (No Recon)', badgeCls: 'sm-pill-rose', cardCls: '', color: '#fb7185' },
};

const DRONE_CLASSES = {
  1: 'Validator',
  2: 'Repeater',
  3: 'Decoy',
  4: 'Single-Use Pod',
};

const VALIDATOR_CAPS = {
  1: 'Recon-Only',
  2: 'Action-Only',
  3: 'Recon + Action',
};

const DRONE_STATUS_LABELS = {
  0: 'Unused',
  1: 'Formation Ingress',
  2: 'Split Sector Search',
  3: 'Standoff Perimeter Hold',
  4: 'READY (Sub-Part Locked)',
  5: 'READY (100% Swept)',
  6: 'Deconflicted Action',
  7: 'Expended (Single-Use)',
  8: 'Recon BDA Overflight',
  9: 'BDA Sweep Complete',
  10: 'Offline',
};

const DRONE_STATUS_PILLS = {
  0: ['IDLE', 'sm-pill-cyan'],
  1: ['INGRESS', 'sm-pill-cyan'],
  2: ['SWEEPING', 'sm-pill-amber'],
  3: ['STANDOFF', 'sm-pill-cyan'],
  4: ['LOCKED', 'sm-pill-emerald'],
  5: ['100% SWEPT', 'sm-pill-emerald'],
  6: ['EXECUTED', 'sm-pill-emerald'],
  7: ['EXPENDED', 'sm-pill-rose'],
  8: ['BDA PASS', 'sm-pill-cyan'],
  9: ['BDA DONE', 'sm-pill-emerald'],
  10: ['OFFLINE', 'sm-pill-rose'],
};

const FORMATIONS = {
  0: 'V-Wedge',
  1: 'Line Abreast',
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

// Ultra-High-Resolution Left-to-Right Widescreen (2400 x 1440) Fog-of-War Multi-Target Presets
// Home Base sits on the LEFT (`x ≈ 112, y ≈ 720`); Targets occupy the RIGHT theater (`x ≈ 1300..2140`)!
const PRESETS = {
  exact: {
    ao: { xMin: 40, yMin: 40, xMax: 2360, yMax: 1400 },
    formation: 0,
    separation: 88,
    targets: [
      { type: 1, x: 1380, y: 340, radius: 150, reconQuota: 1, engageQuota: 3, hint: 1 },
      { type: 2, x: 1920, y: 310, radius: 160, reconQuota: 1, engageQuota: 3, hint: 0 },
      { type: 5, x: 1440, y: 1090, radius: 150, reconQuota: 1, engageQuota: 3, hint: 1 },
      { type: 8, x: 2040, y: 980, radius: 165, reconQuota: 1, engageQuota: 3, hint: 0 },
    ],
    drones: [
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 2 },
      { classCode: 1, capability: 2 },
      { classCode: 2, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
    ],
  },
  search: {
    ao: { xMin: 40, yMin: 40, xMax: 2360, yMax: 1400 },
    formation: 2,
    separation: 88,
    targets: [
      { type: 1, x: 1380, y: 330, radius: 255, reconQuota: 2, engageQuota: 3, hint: 2 },
      { type: 3, x: 1990, y: 320, radius: 245, reconQuota: 2, engageQuota: 3, hint: 0 },
      { type: 6, x: 2060, y: 880, radius: 255, reconQuota: 2, engageQuota: 3, hint: 2 },
      { type: 2, x: 1420, y: 820, radius: 155, reconQuota: 1, engageQuota: 2, hint: 1 },
      { type: 5, x: 1740, y: 1180, radius: 155, reconQuota: 1, engageQuota: 2, hint: 1 },
    ],
    drones: [
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 2 },
      { classCode: 2, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
    ],
  },
  missing: {
    ao: { xMin: 40, yMin: 40, xMax: 2360, yMax: 1400 },
    formation: 1,
    separation: 88,
    targets: [
      { type: 7, x: 1320, y: 310, radius: 165, reconQuota: 1, engageQuota: 3, hint: 1 },
      { type: 6, x: 1770, y: 300, radius: 245, reconQuota: 2, engageQuota: 2, hint: 2 },
      { type: 4, x: 2130, y: 500, radius: 235, reconQuota: 2, engageQuota: 1, hint: 3 }, // Vacated / Absent!
      { type: 1, x: 2080, y: 1080, radius: 230, reconQuota: 2, engageQuota: 2, hint: 0 },
      { type: 8, x: 1360, y: 1060, radius: 155, reconQuota: 1, engageQuota: 2, hint: 1 },
      { type: 5, x: 1730, y: 820, radius: 150, reconQuota: 1, engageQuota: 2, hint: 1 },
    ],
    drones: [
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 2 },
      { classCode: 2, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
    ],
  },
};

const wallet = new SlxWalletManager();
let rpcUrl = getDefaultNodeWsUrl();
let contractAddr = '';
let stopWatcher = null;
let unifiedHdr = null;

let cfgState = JSON.parse(JSON.stringify(PRESETS.search));
let selectedCfgTargetIdx = 0;
let activeStageView = 'plan';

let missionView = null;
let eventFeed = [];
let txBusy = false;
let autoRunning = false;
let autoLoopToken = 0;
let hasRecordedAssoc = false;
let dismissedMissionId = 0;
let lastResolvedMyId = ZERO_ADDR;
let animStartMs = 0;
let pulseCommandMs = 0;
const ANIM_DUR_MS = 480;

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

/**
 * Returns the world `(x, y)` center of each grid square `0..cellCount-1` for a discovered target.
 */
function getDiscoveredTargetSubcells(tg, ao) {
  const poly = TARGET_POLYOMINOES[tg.targetType] || TARGET_POLYOMINOES[1];
  return poly.cells.map(([dx, dy], idx) => {
    const [rx, ry] = rotateCellOffsetJs(dx, dy, tg.rotation);
    const wx = clamp(tg.identifiedX + rx * TARGET_CELL_SIZE, ao.xMin, ao.xMax);
    const wy = clamp(tg.identifiedY + ry * TARGET_CELL_SIZE, ao.yMin, ao.yMax);
    return {
      idx,
      wx,
      wy,
      hit: (tg.engagedCellMask & (1 << idx)) !== 0,
    };
  });
}

function outerStartSectorJs(rank, teamSize) {
  const k = Math.max(1, teamSize || 1);
  // 1 drone: West rim (180 deg, facing Left Home Base); 2+ drones: North/South pincer (90 deg / 270 deg)
  const base = k === 1 ? 6 : 3;
  return (base + Math.floor(((rank % k) * 12) / k)) % 12;
}

function outerSectorOwnerRankJs(sec, teamSize) {
  const k = Math.max(1, teamSize || 1);
  if (k <= 1) return 0;
  const rel = (((sec - 3) % 12) + 12) % 12;
  return Math.min(k - 1, Math.floor((rel * k) / 12));
}

function getHomeBaseCoords(ao) {
  const baseX =
    ao.xMax > ao.xMin + 160
      ? ao.xMin + 72
      : ao.xMin + Math.floor((ao.xMax - ao.xMin) / 6);
  const baseY = Math.floor((ao.yMin + ao.yMax) / 2);
  return [baseX, baseY];
}

/**
 * UI-Side Mathematical Estimator for Target Acquisition Time **from the moment the Recon drone(s)
 * enter the target subarea** (`radius = R`, `reconCount = K`).
 *
 * Uses the exact waypoint arc geometry `SECTOR_OFFSETS_16` partitioned across `K` Recon drones
 * flying at `RECON_SEARCH_SPEED` (260 u/step) with `RECON_SENSOR_RADIUS` (120 u) sensor footprint.
 */
function estimateSubareaAcquisitionTime(radius, reconCount) {
  const r = clamp(radius, 36, 420);
  const k = Math.max(1, Math.min(12, reconCount || 1));
  const areaSqUnits = Math.round(Math.PI * r * r);

  // If error radius fits inside a single Recon sensor footprint (`<= 120` units),
  // entering the subarea acquires or clears the entire error disk in 1 step!
  if (r <= RECON_SENSOR_RADIUS) {
    return {
      avgSteps: 1,
      maxSteps: 1,
      avgSec: STEP_WALL_SEC.toFixed(1),
      maxSec: STEP_WALL_SEC.toFixed(1),
      arcUnits: r,
      areaK: (areaSqUnits / 1000).toFixed(1),
      speedup: 1,
    };
  }

  // Build rank-0's assigned subarea search waypoint sequence starting at subarea entry (`w_0`)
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

  const effTravel = Math.max(85, arcLen - RECON_SENSOR_RADIUS * 0.65);
  const maxSteps = Math.max(1, Math.ceil(effTravel / RECON_SEARCH_SPEED));
  const avgSteps = Math.max(1, Math.round(maxSteps * 0.55));

  const singleSeq = [];
  for (let s = 0; s < 12; s++) singleSeq.push(SECTOR_OFFSETS_16[(6 + s) % 12]);
  for (let q = 0; q < 4; q++) singleSeq.push(SECTOR_OFFSETS_16[12 + q]);
  let singleArc = 0;
  for (let j = 0; j < singleSeq.length - 1; j++) {
    const dx = ((singleSeq[j + 1][0] - singleSeq[j][0]) * r) / 100;
    const dy = ((singleSeq[j + 1][1] - singleSeq[j][1]) * r) / 100;
    singleArc += Math.hypot(dx, dy);
  }
  const singleMax = Math.max(
    1,
    Math.ceil(Math.max(85, singleArc - RECON_SENSOR_RADIUS * 0.65) / RECON_SEARCH_SPEED)
  );
  const speedup = Math.max(1, singleMax / maxSteps);

  return {
    avgSteps,
    maxSteps,
    avgSec: (avgSteps * STEP_WALL_SEC).toFixed(1),
    maxSec: (maxSteps * STEP_WALL_SEC).toFixed(1),
    arcUnits: Math.round(effTravel),
    areaK: (areaSqUnits / 1000).toFixed(1),
    speedup: Number(speedup.toFixed(1)),
  };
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
  droneTrails.lastStep = h.stepNum;
  for (const d of parsed.drones) {
    let list = droneTrails.byDrone[d.idx];
    if (!list) {
      list = [{ x: d.prevX, y: d.prevY }];
      droneTrails.byDrone[d.idx] = list;
    }
    const last = list[list.length - 1];
    if (!last || last.x !== d.x || last.y !== d.y) {
      list.push({ x: d.x, y: d.y });
      if (list.length > 56) list.shift();
    }
  }
}

function describeSearchPatternLabel(errorRadius, reconTeamSize) {
  if (errorRadius <= SENSOR_RADIUS) return 'Direct Sensor Sweep';
  if (reconTeamSize >= 3) return `${reconTeamSize}-Drone Split Arcs`;
  if (reconTeamSize === 2) return '2-Drone Split Hemispheres';
  return '1-Drone Inward Spiral';
}

function computePreLaunchSearchPlan() {
  const ao = cfgState.ao;
  const targets = cfgState.targets.slice(0, MAX_TARGETS);
  const drones = cfgState.drones.slice(0, MAX_DRONES);
  const [baseX, baseY] = getHomeBaseCoords(ao);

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

  let repeaterIdx = 0;
  const plannedDrones = drones.map((cd, i) => {
    const cls = clamp(cd.classCode, 1, 4);
    const isValidator = cls === 1;
    const cap = isValidator ? clamp(cd.capability, 1, 3) : 0;
    const canRec = (isValidator && (cap === 1 || cap === 3)) || cls === 3;
    const canEng = (isValidator && (cap === 2 || cap === 3)) || cls === 4;

    if (cls === 2) {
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
        startX: baseX,
        startY: baseY,
        goalX: rx,
        goalY: ry,
        isStandoff: false,
      };
    }

    let chosenT = orderedTargets[0] ?? 0;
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
    const startX = clamp(baseX + Math.trunc(fx / 2), ao.xMin + 16, ao.xMax - 16);
    const startY = clamp(baseY + fy, ao.yMin + 16, ao.yMax - 16);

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
      startX,
      startY,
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
        // Western Standoff (`-X`, facing Left Home Base) outside the unsearched error disk!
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
// Wargame Priority Target Tactical Icons & Multi-Square Footprint Renderers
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

  // Small `?` fog-of-war badge on unconfirmed Last Known Intel markers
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

/**
 * Draws the discovered Multi-Square Polyomino Target Footprint (`4` or `5` connected `24x24` squares)
 * on the 2D canvas, highlighting assigned deconflicted drone locks (`S1..S5`) and struck sub-squares!
 */
function drawDiscoveredMultiSquareTarget(ctx, tg, ao, tf, assignedActionDrones) {
  const dpr = canvasDpr;
  const subcells = getDiscoveredTargetSubcells(tg, ao);
  const cellW = Math.max(9.5 * dpr, (TARGET_CELL_SIZE - 3) * tf.scaleX);
  const cellH = Math.max(9.5 * dpr, (TARGET_CELL_SIZE - 3) * tf.scaleY);
  const postStrike = tg.state === 5 || tg.state === 6;

  // Map subcell index -> list of drone labels assigned to that sub-square
  const dronesBySubcell = new Map();
  for (const ad of assignedActionDrones) {
    if (ad.assignedSubcell < subcells.length) {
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
      ctx.fillStyle = 'rgba(127, 29, 29, 0.56)';
      ctx.strokeStyle = subColor;
    } else {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.65)';
    }

    ctx.lineWidth = (sc.hit || assignedHere.length > 0 ? 1.9 : 1.3) * dpr;
    ctx.beginPath();
    ctx.roundRect(x0, y0, cellW, cellH, 3 * dpr);
    ctx.fill();
    ctx.stroke();

    // Cross-hatch impact mark on struck sub-squares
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

    // Sub-part index label (`S1..S5`)
    ctx.fillStyle = postStrike && sc.hit ? '#ecfdf5' : '#e2e8f0';
    ctx.font = `700 ${Math.round(7.5 * dpr)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(`S${sc.idx + 1}`, px, py + 2.6 * dpr);
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// Formation & On-Chain Binary Encoding / Decoding (`604` Bytes v3.1)
// ---------------------------------------------------------------------------

// Left-to-Right (`+X` Eastward Forward) Moving Formation Offsets matching `formation_offset` in `main.rs`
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
    dBytes[i * 2] = cls;
    dBytes[i * 2 + 1] = cls === 1 ? clamp(d.capability, 1, 3) : 0;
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
    });
    pos += 23;
  }

  const targets = [];
  for (let t = 0; t < MAX_TARGETS; t++) {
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
    });
    pos += 25;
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
        `[Blk #${blk}] SwarmLaunched(#${mid}) — ${dc} drones launched toward ${tc} fog-of-war target subareas`,
        'normal'
      );
    } else if (t0 === TOPIC_SEARCH_PROGRESS && d.length >= 32) {
      const ti = Number(readU64BE(d, 8));
      const pct = Number(readU64BE(d, 16));
      const st = Number(readU64BE(d, 24));
      pushEventItem(
        `[Blk #${blk}] TargetSearchProgress(T${ti + 1}) — ${pct}% subarea swept (${TARGET_STATES[st] || st})`,
        'normal'
      );
    } else if (t0 === TOPIC_DRONE_READY && d.length >= 24) {
      const di = Number(readU64BE(d, 8));
      const ti = Number(readU64BE(d, 16));
      pushEventItem(
        `[Blk #${blk}] DroneReadyConfirmed(D${di + 1} -> T${ti + 1}) — Sub-part deconflicted; holding at barrier`,
        'normal'
      );
    } else if (t0 === TOPIC_COMMAND_ISSUED && d.length >= 32) {
      sawCommandIssued = true;
      pulseCommandMs = performance.now();
      const mid = Number(readU64BE(d, 0));
      const rdy = Number(readU64BE(d, 8));
      const acq = Number(readU64BE(d, 16));
      const miss = Number(readU64BE(d, 24));
      pushEventItem(
        `⚡ [Blk #${blk}] SwarmCommandIssued(#${mid}) — All ${rdy} live drones synchronized! (Acquired=0b${acq.toString(2)}, Absent=0b${miss.toString(2)})`,
        'command-issued'
      );
      showCanvasBanner('📡 SwarmCommandIssued — Executing Non-Overlapping Multi-Square Action!');
    } else if (t0 === TOPIC_ACTION_EXECUTED && d.length >= 24) {
      const mid = Number(readU64BE(d, 0));
      const eng = Number(readU64BE(d, 8));
      pushEventItem(
        `✅ [Blk #${blk}] SwarmActionExecuted(#${mid}) — Deconflicted sub-square strikes across ${eng} target(s); starting Recon BDA!`,
        'executed'
      );
      showCanvasBanner(
        `✅ Deconflicted Multi-Square Action Complete (${eng} target${eng === 1 ? '' : 's'}) — Recon BDA pass underway!`
      );
    } else if (t0 === TOPIC_TARGET_BDA && d.length >= 40) {
      const ti = Number(readU64BE(d, 8));
      const di = Number(readU64BE(d, 16));
      const grade = Number(readU64BE(d, 24));
      const dmg = Number(readU64BE(d, 32));
      const gradeText = BDA_GRADES[grade]?.label || `Grade ${grade}`;
      const assessorStr = di < MAX_DRONES ? `Recon D${di + 1}` : 'No Survivor';
      pushEventItem(
        `🔬 [Blk #${blk}] TargetBdaAssessed(T${ti + 1} by ${assessorStr}) — ${gradeText} (${dmg}% disruption)`,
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
  } catch (_) {
    // Ignore sessionStorage restrictions
  }
}

function dismissActiveMissionView() {
  if (missionView?.header?.missionId > 0) {
    setDismissedMissionId(missionView.header.missionId, lastResolvedMyId);
  }
  missionView = null;
}

function resetMissionToPlan() {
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
  renderConfiguratorInputs();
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
      const dismissedId = getDismissedMissionId(myId);
      if (parsed.header.missionId > 0 && parsed.header.missionId === dismissedId) {
        if (missionView !== null) {
          missionView = null;
          resetDroneTrails();
          renderAllUI();
        }
        return;
      }
      if (dismissedId > 0 && parsed.header.missionId > 0 && parsed.header.missionId !== dismissedId) {
        setDismissedMissionId(0, myId);
      }

      const prevPhase = missionView?.header?.phase ?? 0;
      const nextPhase = parsed.header.phase;
      const stepChanged =
        missionView?.header?.stepNum !== parsed.header.stepNum || prevPhase !== nextPhase;
      missionView = parsed;
      recordMissionDroneTrail(parsed);

      if (prevPhase !== nextPhase) {
        if (nextPhase === 1) {
          activeStageView = 'recon';
        } else if (nextPhase >= 2 && nextPhase <= 4) {
          activeStageView = 'attack';
        }
      }

      if (triggerAnim || stepChanged) {
        animStartMs = performance.now();
      }
      renderAllUI();
    }
  } catch (err) {
    console.warn('[SwarmMesh v3.1] refresh warning:', err);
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
        label: 'SwarmMesh Coordination Subnet v3.1',
        rpcUrl,
      });
    } catch (_) {
      // Non-critical metadata association
    } finally {
      txBusy = false;
      renderAllUI();
    }
  });
  return txSerialChain;
}

async function sendMissionTx(buildCalldataFn, titleText, subText, showOverlay = true) {
  if (txBusy || !contractAddr) return null;
  const run = async () => {
    if (!contractAddr) return null;
    txBusy = true;
    const overlay = document.getElementById('canvasTxOverlay');
    document.getElementById('lblTxTitle').textContent = titleText;
    document.getElementById('lblTxSub').textContent = subText;
    if (overlay && showOverlay) overlay.style.display = 'flex';
    renderAllUI();

    try {
      const idRec = await wallet.ensureIdentityWithPrompt({
        rpcUrl,
        appName: 'SwarmMesh Coordination Subnet',
      });
      const myId = idRec.identityAddr.toLowerCase();

      if (wallet._pendingRegistrySeals?.size) {
        await Promise.allSettled([...wallet._pendingRegistrySeals.values()]);
      }

      const myEoa = wallet.keypair.address;
      const myPriv = wallet.keypair.privateKey;
      const dataHex = buildCalldataFn(myId);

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
      const rcpt = await slxWaitForReceipt((m, p) => slxNodeRpc(rpcUrl, m, p), txHash, {
        timeoutMs: 42_000,
        fallbackPollMs: 200,
      });
      if (!rcpt || rcpt.status !== '0x1') {
        throw new Error('SwarmMesh HFS transaction reverted on Subnet 1');
      }

      const sawCommand = decodeReceiptLogs(rcpt);
      await refreshOnChainState(true);
      return { rcpt, sawCommand };
    } catch (err) {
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
    '⏭️ Advancing Autonomous Swarm Subnet…',
    'Updating split sector coverage, multi-square target discovery & BDA pass',
    false
  );
}

async function commenceOnEventLog() {
  return sendMissionTx(
    (myId) => encodeAbi('commenceOnCommandEvent(address)', [['address', myId]]),
    '⚡ Executing Deconflicted Multi-Square Action…',
    'Each Action drone striking its own assigned non-overlapping sub-square simultaneously',
    false
  );
}

async function runAutonomousLoop() {
  if (autoRunning) return;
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
        await new Promise((r) => setTimeout(r, 340));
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
      showCanvasBanner('🔬 Recon BDA Overflight Complete — Multi-Square Damage Verified!');
      setBattleStageView('attack');
      ensureSwarmHfsAssociatedSerial();
    }
    renderAllUI();
  }
}

async function launchSwarmMission() {
  autoRunning = false;
  autoLoopToken++;
  setDismissedMissionId(0, lastResolvedMyId);
  syncInputsIntoCfg();
  const blob = packConfigBlob();
  eventFeed = [];
  resetDroneTrails();

  const res = await sendMissionTx(
    (myId) =>
      encodeAbi('launchMission(address,bytes)', [
        ['address', myId],
        ['bytes', blob],
      ]),
    `🚀 Launching ${cfgState.drones.length}-Drone Fog-of-War Sortie…`,
    `AO [${cfgState.ao.xMin}..${cfgState.ao.xMax} × ${cfgState.ao.yMin}..${cfgState.ao.yMax}] · ${FORMATIONS[cfgState.formation]} · ${cfgState.targets.length} Hidden Targets`,
    true
  );

  if (res) {
    setBattleStageView('recon');
    runAutonomousLoop();
  }
}

function togglePauseResumeAuto() {
  const ph = missionView?.header?.phase || 0;
  if (autoRunning) {
    autoRunning = false;
    autoLoopToken++;
    renderAllUI();
  } else if (ph === 1 || ph === 2 || ph === 3) {
    runAutonomousLoop();
  }
}

// ---------------------------------------------------------------------------
// 3-Stage Battle Progress Panel (`Plan` -> `Recon` -> `Attack`)
// ---------------------------------------------------------------------------

function setBattleStageView(stageKey) {
  if (!['plan', 'recon', 'attack'].includes(stageKey)) return;
  activeStageView = stageKey;
  renderBattleStepperAndPanes();
}

function renderBattleStepperAndPanes() {
  const phase = missionView?.header?.phase || 0;

  let fillPct = 16;
  let planState = 'active';
  let reconState = 'pending';
  let attackState = 'pending';

  if (phase === 1) {
    fillPct = 50;
    planState = 'done';
    reconState = 'active';
  } else if (phase === 2 || phase === 3) {
    fillPct = 84;
    planState = 'done';
    reconState = 'done';
    attackState = 'active';
  } else if (phase === 4) {
    fillPct = 100;
    planState = 'done';
    reconState = 'done';
    attackState = 'done';
  } else if (phase === 5) {
    fillPct = 50;
    planState = 'done';
    reconState = 'active';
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

  applyNode(
    'stageBtnPlan',
    'stageDotPlan',
    'stageSubPlan',
    '1',
    planState,
    `${tCnt}T · ${dCnt}D`,
    'plan'
  );
  applyNode(
    'stageBtnRecon',
    'stageDotRecon',
    'stageSubRecon',
    '2',
    reconState,
    phase === 0 ? 'Area Sweep' : `${acqCnt}/${tCnt} Found`,
    'recon'
  );
  applyNode(
    'stageBtnAttack',
    'stageDotAttack',
    'stageSubAttack',
    '3',
    attackState,
    phase >= 3 ? `${bdaCnt}/${tCnt} BDA` : 'BDA & Logs',
    'attack'
  );

  const panes = [
    ['plan', 'smPlanPane'],
    ['recon', 'smReconPane'],
    ['attack', 'smAttackPane'],
  ];
  for (const [key, paneId] of panes) {
    const el = document.getElementById(paneId);
    if (el) el.style.display = activeStageView === key ? 'flex' : 'none';
  }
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

function renderConfiguratorInputs() {
  document.getElementById('inpAoXMin').value = cfgState.ao.xMin;
  document.getElementById('inpAoXMax').value = cfgState.ao.xMax;
  document.getElementById('inpAoYMin').value = cfgState.ao.yMin;
  document.getElementById('inpAoYMax').value = cfgState.ao.yMax;
  document.getElementById('selFormation').value = String(cfgState.formation);
  document.getElementById('inpSeparation').value = cfgState.separation;

  document.getElementById('lblTargetCnt').textContent = String(cfgState.targets.length);
  document.getElementById('lblDroneCnt').textContent = String(cfgState.drones.length);
  const prePlan = computePreLaunchSearchPlan();

  // Compute per-target Subarea Acquisition Time Estimates & Bottleneck Mission Summary
  let maxAvgSteps = 1;
  let maxFullSteps = 1;
  let bottleneckIdx = 0;

  const targetEsts = cfgState.targets.map((t, idx) => {
    const assignedRecons = prePlan.reconDroneIdsByTarget[idx] || [];
    const effReconCnt = Math.max(1, assignedRecons.length);
    const est = estimateSubareaAcquisitionTime(t.radius, effReconCnt);
    if (est.maxSteps > maxFullSteps || (est.maxSteps === maxFullSteps && est.avgSteps > maxAvgSteps)) {
      maxFullSteps = est.maxSteps;
      maxAvgSteps = est.avgSteps;
      bottleneckIdx = idx;
    }
    return { est, assignedRecons, effReconCnt };
  });

  const etaBanner = document.getElementById('planReconEtaBanner');
  if (etaBanner) {
    etaBanner.innerHTML =
      `<div class="sm-cfg-row"><span>⏱️ <strong>Subarea Recon Forecast</strong> (from subarea entry)</span>` +
      `<span style="color:#6ee7b7;">Bottleneck: T${bottleneckIdx + 1}</span></div>` +
      `<div class="sm-cfg-row" style="color:#94a3b8;">` +
      `<span>Expected Lock: <strong style="color:#f8fafc;">~${maxAvgSteps} step${maxAvgSteps === 1 ? '' : 's'} (~${(maxAvgSteps * STEP_WALL_SEC).toFixed(1)}s)</strong></span>` +
      `<span>100% Sweep Max: <strong style="color:#7dd3fc;">${maxFullSteps} step${maxFullSteps === 1 ? '' : 's'} (~${(maxFullSteps * STEP_WALL_SEC).toFixed(1)}s)</strong></span>` +
      `</div>`;
  }

  document.getElementById('cfgTargetsMount').innerHTML = cfgState.targets
    .map((t, idx) => {
      const { est, assignedRecons } = targetEsts[idx];
      const assignedEng = prePlan.engageDroneIdsByTarget[idx] || [];
      const poly = TARGET_POLYOMINOES[t.type] || TARGET_POLYOMINOES[1];
      const patLabel = describeSearchPatternLabel(t.radius, Math.max(1, assignedRecons.length));
      const droneListStr = assignedRecons.length
        ? assignedRecons.map((id) => `D${id + 1}`).join('+')
        : 'Fallback';
      const coveredParts = Math.min(poly.cells.length, assignedEng.length);
      return `
      <div class="sm-cfg-card ${idx === selectedCfgTargetIdx ? 'selected' : ''}" data-cfg-tcard="${idx}">
        <div class="sm-cfg-row">
          <span style="display:inline-flex;align-items:center;gap:6px;">
            <span class="sm-ticon-badge">${renderTargetSvgIcon(t.type, '#fcd34d', 16)}</span>
            <strong class="mono">T${idx + 1}</strong>
          </span>
          <select data-t-field="type" data-t-idx="${idx}" style="max-width:142px;">
            ${Object.entries(TARGET_TYPES)
              .map(
                ([k, v]) =>
                  `<option value="${k}" ${Number(k) === t.type ? 'selected' : ''}>${esc(v)}</option>`
              )
              .join('')}
          </select>
          <select data-t-field="hint" data-t-idx="${idx}" style="max-width:112px;" title="Fog-of-war presence profile inside Error Radius">
            <option value="0" ${t.hint === 0 ? 'selected' : ''}>Hidden in R</option>
            <option value="1" ${t.hint === 1 ? 'selected' : ''}>Inner Drift</option>
            <option value="2" ${t.hint === 2 ? 'selected' : ''}>Outer Drift</option>
            <option value="3" ${t.hint === 3 ? 'selected' : ''}>Vacated / Absent</option>
          </select>
          ${
            cfgState.targets.length > 1
              ? `<button type="button" class="sm-del-btn" data-del-target="${idx}">✕</button>`
              : ''
          }
        </div>
        <div class="sm-cfg-subgrid">
          <div>
            <span class="sm-mini-lbl">Intel X,Y</span>
            <div class="sm-pair-inp">
              <input type="number" data-t-field="x" data-t-idx="${idx}" min="64" max="2336" step="20" value="${t.x}" />
              <input type="number" data-t-field="y" data-t-idx="${idx}" min="64" max="1376" step="20" value="${t.y}" />
            </div>
          </div>
          <div>
            <span class="sm-mini-lbl">Err Radius</span>
            <input type="number" data-t-field="radius" data-t-idx="${idx}" min="36" max="420" step="10" value="${t.radius}" />
          </div>
          <div>
            <span class="sm-mini-lbl">Recon #</span>
            <input type="number" data-t-field="reconQuota" data-t-idx="${idx}" min="1" max="16" value="${t.reconQuota}" />
          </div>
          <div>
            <span class="sm-mini-lbl">Action #</span>
            <input type="number" data-t-field="engageQuota" data-t-idx="${idx}" min="1" max="16" value="${t.engageQuota}" />
          </div>
        </div>
        <div class="sm-eta-strip mono">
          <span>⏱️ Acq ETA: <strong style="color:#6ee7b7;">~${est.avgSteps}st (~${est.avgSec}s)</strong> · Max ${est.maxSteps}st</span>
          <span style="color:#7dd3fc;">${est.areaK}k u²${est.speedup > 1 ? ` · ${est.speedup}×` : ''}</span>
        </div>
        <div class="sm-cfg-row mono" style="font-size:0.57rem;color:#94a3b8;">
          <span>🌀 ${esc(patLabel)} (${esc(droneListStr)})</span>
          <span style="color:#fcd34d;">🧩 ${esc(poly.shapeLabel)} (${coveredParts}/${poly.cells.length} parts)</span>
        </div>
      </div>`;
    })
    .join('');

  document.getElementById('cfgDronesMount').innerHTML = cfgState.drones
    .map((d, idx) => {
      const isVal = Number(d.classCode) === 1;
      return `
      <div class="sm-cfg-card">
        <div class="sm-cfg-row">
          <strong class="mono">D${idx + 1}</strong>
          <select data-d-field="classCode" data-d-idx="${idx}" style="max-width:132px;">
            <option value="1" ${d.classCode === 1 ? 'selected' : ''}>⬡ Validator</option>
            <option value="2" ${d.classCode === 2 ? 'selected' : ''}>📡 Repeater</option>
            <option value="3" ${d.classCode === 3 ? 'selected' : ''}>🎭 Decoy</option>
            <option value="4" ${d.classCode === 4 ? 'selected' : ''}>⚡ Single-Use Pod</option>
          </select>
          ${
            isVal
              ? `<select data-d-field="capability" data-d-idx="${idx}" style="max-width:128px;">
                  <option value="1" ${d.capability === 1 ? 'selected' : ''}>Recon-Only</option>
                  <option value="2" ${d.capability === 2 ? 'selected' : ''}>Action-Only</option>
                  <option value="3" ${d.capability === 3 ? 'selected' : ''}>Recon + Action</option>
                 </select>`
              : `<span class="sm-pill sm-pill-amber mono" title="Repeaters, Decoys & Single-Use Pods are strictly Non-Validators">Non-Validator</span>`
          }
          ${
            cfgState.drones.length > 1
              ? `<button type="button" class="sm-del-btn" data-del-drone="${idx}">✕</button>`
              : ''
          }
        </div>
      </div>`;
    })
    .join('');
}

function renderAllUI() {
  const h = missionView?.header;
  const phase = h?.phase || 0;

  const phaseMeta = {
    0: ['Stage 1 · Plan Theater & Swarm Roster', 'PLAN'],
    1: ['Stage 2 · Recon Sweep & Shape Discovery', `RECON #${h?.stepNum || 0}`],
    2: ['Stage 3 · Sub-Parts Partitioned & Synced!', 'ATTACK SYNC'],
    3: ['Stage 3 · Attack & Recon BDA Overflight', `BDA #${h?.stepNum || 0}`],
    4: ['Stage 3 · Attack & Recon BDA Complete', 'COMPLETE ✓'],
    5: ['BFT Validator Quorum Lost (>1/3 Offline)', 'QUORUM HALT'],
  };
  const [headline, badge] = phaseMeta[phase] || phaseMeta[0];
  document.getElementById('lblPhaseHeadline').textContent = headline;
  document.getElementById('lblPhaseBadge').textContent = badge;

  const cfgValCnt = cfgState.drones.filter((d) => d.classCode === 1).length;
  const cfgNonValCnt = cfgState.drones.length - cfgValCnt;
  const vText =
    h && phase > 0 ? `${h.validatorsLive}/${h.validatorsTotal}` : `${cfgValCnt}/${cfgValCnt}`;
  const nvText =
    h && phase > 0
      ? `${h.nonValidatorsLive}/${h.nonValidatorsTotal}`
      : `${cfgNonValCnt}/${cfgNonValCnt}`;
  const barText = h && phase > 0 ? `${h.assignedReadyCount}/${h.assignedLiveCount}` : '0/0';
  const formName = FORMATIONS[h && phase > 0 ? h.formation : cfgState.formation] || 'V-Wedge';

  document.getElementById('kpiRowMount').innerHTML = `
    <div class="sm-kpi"><div class="sm-kpi-lbl">Validators</div><div class="sm-kpi-val" style="color:#6ee7b7;">⬡ ${vText}</div></div>
    <div class="sm-kpi"><div class="sm-kpi-lbl">Non-Val</div><div class="sm-kpi-val" style="color:#fcd34d;">🛸 ${nvText}</div></div>
    <div class="sm-kpi"><div class="sm-kpi-lbl">Sync Barrier</div><div class="sm-kpi-val" style="color:#7dd3fc;">📡 ${barText}</div></div>
    <div class="sm-kpi"><div class="sm-kpi-lbl">Formation</div><div class="sm-kpi-val">${esc(formName)}</div></div>
  `;

  document.getElementById('canvasLegendHud').innerHTML =
    `<span class="sm-legend-chip">🛫 Left Home Base &rarr; Right Target AO (2400×1440)</span>` +
    `<span class="sm-legend-chip">◇? Fog-of-War Intel</span>` +
    `<span class="sm-legend-chip">🧩 Multi-Square S1..S5 Deconfliction</span>`;

  const btnLaunch = document.getElementById('btnLaunchSwarm');
  const btnStopAuto = document.getElementById('btnStopAuto');
  const btnReset = document.getElementById('btnResetMission');
  const btnHeaderReset = document.getElementById('btnHeaderReset');

  btnLaunch.disabled = txBusy && !autoRunning;
  btnLaunch.textContent =
    phase >= 1 ? '🚀 Relaunch Sortie' : '🚀 Launch Swarm';

  if (btnReset) {
    if (phase >= 1) {
      btnReset.style.display = '';
      btnReset.disabled = txBusy && !autoRunning;
      btnReset.className =
        phase >= 4 ? 'sm-btn sm-btn-reset' : 'sm-btn sm-btn-ghost';
      btnReset.textContent = phase >= 4 ? '↺ Reset Mission' : '↺ Reset';
    } else {
      btnReset.style.display = 'none';
    }
  }

  if (btnHeaderReset) {
    btnHeaderReset.style.display = phase >= 1 ? '' : 'none';
  }

  if (phase === 1 || phase === 2 || phase === 3) {
    btnStopAuto.style.display = '';
    btnStopAuto.disabled = false;
    btnStopAuto.textContent = autoRunning ? '⏹️ Pause Auto' : '▶️ Resume Auto';
  } else {
    btnStopAuto.style.display = 'none';
  }

  const barrierEl = document.getElementById('barrierStatusMount');
  if (!h || phase === 0) {
    barrierEl.innerHTML =
      `<span class="sm-pill sm-pill-emerald">⬡ ${cfgValCnt} Validators</span>` +
      `<span class="sm-pill sm-pill-amber">🛸 ${cfgNonValCnt} Non-Validators</span>` +
      `<span class="sm-muted">Stage 1 (Plan): Targets drift secretly inside R — discovered only on Recon sensor contact</span>`;
  } else {
    const bCls =
      phase === 5
        ? 'sm-pill-rose'
        : phase === 4
        ? 'sm-pill-emerald'
        : phase === 2 || phase === 3
        ? 'sm-pill-amber'
        : 'sm-pill-cyan';
    const statusNote =
      phase === 1
        ? 'Stage 2 (Recon): Searching fog-of-war subareas & partitioning discovered multi-square shapes…'
        : phase === 2
        ? 'Stage 3 (Attack): SwarmCommandIssued — executing non-overlapping sub-square actions…'
        : phase === 3
        ? 'Stage 3 (Attack): Surviving Recon drones capturing multi-square BDA…'
        : phase === 4
        ? 'Stage 3 (Attack): Multi-square BDA & HFS event logs complete!'
        : 'BFT validator quorum lost';
    barrierEl.innerHTML =
      `<span class="sm-pill sm-pill-emerald">⬡ Validators ${h.validatorsLive}/${h.validatorsTotal}</span>` +
      `<span class="sm-pill ${bCls}">📡 Barrier ${h.assignedReadyCount}/${h.assignedLiveCount}</span>` +
      `<span class="sm-muted">${esc(statusNote)}</span>`;
  }

  renderBattleStepperAndPanes();
  renderLiveReconPane();
  renderBdaReportSection();
  renderEventsSection();
}

function renderLiveReconPane() {
  const tMount = document.getElementById('liveTargetsMount');
  const dMount = document.getElementById('liveDronesMount');
  if (!missionView || missionView.header.phase === 0) {
    document.getElementById('lblTargetsSummary').textContent = 'Not launched';
    document.getElementById('lblDronesSummary').textContent = 'Standby';
    tMount.innerHTML = `<div class="sm-cfg-card" style="color:#94a3b8;">Click <strong>🚀 Launch Swarm</strong> in <strong>Plan</strong> to search fog-of-war error radii, uncover multi-square target shapes, and deconflict sub-square targeting.</div>`;
    dMount.innerHTML = '';
    return;
  }

  const acqCnt = missionView.targets.filter(
    (t) => t.state === 3 || t.state === 5 || t.state === 6
  ).length;
  document.getElementById('lblTargetsSummary').textContent =
    `${acqCnt}/${missionView.targets.length} discovered`;

  tMount.innerHTML = missionView.targets
    .map((t) => {
      const tName = TARGET_TYPES[t.targetType] || 'Target';
      const poly = TARGET_POLYOMINOES[t.targetType] || TARGET_POLYOMINOES[1];
      const stName = TARGET_STATES[t.state] || 'Pending';
      const isFound =
        (t.state === 3 || t.state === 5 || t.state === 6) &&
        t.identifiedX <= COORD_X_MAX &&
        t.rotation <= 3;
      const locStr = isFound
        ? `Found (${t.identifiedX},${t.identifiedY}) · Rot ${t.rotation * 90}° · ${poly.shapeLabel}`
        : `Intel (${t.lkX},${t.lkY}) ± R${t.errorRadius} · Shape Hidden`;
      const stColor = isFound ? '#34d399' : t.state === 4 ? '#fcd34d' : '#7dd3fc';
      const assignedRecons = missionView.drones.filter(
        (d) =>
          d.assignedTarget === t.idx &&
          d.connected &&
          ((d.isValidator && (d.capability === 1 || d.capability === 3)) || d.classCode === 3)
      ).length;
      const est = estimateSubareaAcquisitionTime(t.errorRadius, Math.max(1, assignedRecons));
      const remFrac = Math.max(0, (100 - t.searchedPct) / 100);
      const remMaxSteps = Math.max(1, Math.ceil(est.maxSteps * remFrac));
      const etaLiveStr = isFound
        ? `🧩 ${t.cellCount} Sub-Squares Mapped`
        : t.state === 4
        ? '100% Swept (Vacated)'
        : t.state === 2
        ? `⏱️ Rem Max: ~${remMaxSteps}st (~${(remMaxSteps * STEP_WALL_SEC).toFixed(1)}s)`
        : `⏱️ Subarea ETA: ~${est.avgSteps}st (~${est.avgSec}s)`;

      let sectorCells = '';
      for (let s = 0; s < 16; s++) {
        const isSwept = (t.sectorMask & (1 << s)) !== 0;
        sectorCells += `<span class="sm-sector-cell ${isSwept ? 'swept' : ''} ${
          s >= 12 ? 'inner' : ''
        }" title="${s < 12 ? `Outer Sector ${s * 30}°` : `Inner Core Q${s - 11}`}"></span>`;
      }
      return `
        <div class="sm-cfg-card">
          <div class="sm-cfg-row">
            <span style="display:inline-flex;align-items:center;gap:6px;">
              <span class="sm-ticon-badge">${renderTargetSvgIcon(t.targetType, stColor, 16)}</span>
              <strong>T${t.idx + 1}: ${esc(tName)}</strong>
            </span>
            <span class="mono" style="color:${stColor};font-size:0.61rem;">${esc(stName)}</span>
          </div>
          <div class="sm-cfg-row mono" style="font-size:0.58rem;color:#94a3b8;">
            <span>${esc(locStr)}</span>
          </div>
          <div class="sm-cfg-row mono" style="font-size:0.59rem;color:#94a3b8;">
            <span style="color:#7dd3fc;">${esc(etaLiveStr)}</span>
            <span>Swept: <strong style="color:#f8fafc;">${t.searchedPct}%</strong></span>
          </div>
          <div class="sm-sector-strip">${sectorCells}</div>
        </div>`;
    })
    .join('');

  const intactCnt = missionView.drones.filter((d) => d.connected && d.status !== 7).length;
  document.getElementById('lblDronesSummary').textContent =
    `${intactCnt}/${missionView.drones.length} intact`;

  dMount.innerHTML = missionView.drones
    .map((d) => {
      const clsName = DRONE_CLASSES[d.classCode] || 'Drone';
      const roleTag = d.isValidator
        ? `⬡ Val (${VALIDATOR_CAPS[d.capability] || 'Dual'})`
        : `Non-Val (${clsName})`;
      const subTag =
        d.assignedSubcell < 8 ? ` [Sub-Part S${d.assignedSubcell + 1}]` : '';
      const tgtTag =
        d.assignedTarget < MAX_TARGETS ? `T${d.assignedTarget + 1}${subTag}` : 'AO Mesh';
      let stText = DRONE_STATUS_LABELS[d.status] || 'Active';
      if (d.status === 2 && d.reconTeamSize >= 2) {
        stText = `Split Sector Arc ${d.reconRank + 1}/${d.reconTeamSize}`;
      }
      const [pillText, pillCls] = DRONE_STATUS_PILLS[d.status] || ['ACTIVE', 'sm-pill-cyan'];
      const dimmed = !d.connected || d.status === 7;
      return `
        <div class="sm-cfg-card" style="${dimmed ? 'opacity:0.62;' : ''}">
          <div class="sm-cfg-row">
            <span><strong class="mono">D${d.idx + 1}</strong> · ${esc(roleTag)} &rarr; <strong>${esc(tgtTag)}</strong></span>
            <span class="sm-pill ${pillCls} mono">${esc(pillText)}</span>
          </div>
          <div class="sm-cfg-row mono" style="font-size:0.6rem;color:#94a3b8;">
            <span>${esc(stText)}</span>
            <span>Pos (${d.x},${d.y}) · Sweep ${d.searchPct}% · Bat ${d.battery}%</span>
          </div>
        </div>`;
    })
    .join('');
}

/**
 * Builds the 126x76 EO/SAR Recon Scope SVG showing the discovered Multi-Square Footprint
 * and highlighting which individual sub-squares (`S1..S5`) were struck!
 */
function buildReconScopeSvg(t) {
  const grade = t.bdaGrade || 0;
  const dmg = clamp(t.bdaDamagePct, 0, 100);
  const meta = BDA_GRADES[grade] || BDA_GRADES[0];
  const shortCode = TARGET_SHORT_CODES[t.targetType] || 'TARGET';
  const assessorLabel =
    t.bdaAssessorDrone < MAX_DRONES ? `RECON D${t.bdaAssessorDrone + 1}` : 'NO RECON';
  const poly = TARGET_POLYOMINOES[t.targetType] || TARGET_POLYOMINOES[1];

  let overlayMarkup = '';
  if (grade === 4) {
    overlayMarkup = `
      <circle cx="63" cy="35" r="18" fill="none" stroke="rgba(245,158,11,0.45)" stroke-width="1.2" stroke-dasharray="3 3"/>
      <text x="63" y="38" text-anchor="middle" fill="#fcd34d" font-size="7.5" font-family="JetBrains Mono, monospace" font-weight="700">VACATED ZONE</text>`;
  } else if (grade === 5) {
    overlayMarkup = `
      <text x="63" y="38" text-anchor="middle" fill="#fda4af" font-size="7.5" font-family="JetBrains Mono, monospace" font-weight="700">NO RECON FEED</text>`;
  } else if (t.rotation <= 3 && t.cellCount > 0) {
    // Render the exact discovered rotated multi-square compound footprint centered in the EO/SAR scope!
    const rotated = poly.cells.map(([dx, dy], idx) => {
      const [rx, ry] = rotateCellOffsetJs(dx, dy, t.rotation);
      return { idx, rx, ry, hit: (t.engagedCellMask & (1 << idx)) !== 0 };
    });
    const minX = Math.min(...rotated.map((c) => c.rx));
    const maxX = Math.max(...rotated.map((c) => c.rx));
    const minY = Math.min(...rotated.map((c) => c.ry));
    const maxY = Math.max(...rotated.map((c) => c.ry));
    const midRx = (minX + maxX) * 0.5;
    const midRy = (minY + maxY) * 0.5;
    const stepPx = 13;

    overlayMarkup = rotated
      .map((c) => {
        const cx = 63 + (c.rx - midRx) * stepPx;
        const cy = 36 + (c.ry - midRy) * stepPx;
        const x0 = (cx - 5.6).toFixed(1);
        const y0 = (cy - 5.6).toFixed(1);
        const fill = c.hit ? 'rgba(16,185,129,0.34)' : 'rgba(30,41,59,0.82)';
        const stroke = c.hit ? '#34d399' : '#f59e0b';
        return `
          <rect x="${x0}" y="${y0}" width="11.2" height="11.2" rx="1.8" fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>
          ${
            c.hit
              ? `<path d="M${(cx - 3.4).toFixed(1)} ${(cy - 3.4).toFixed(1)}L${(cx + 3.4).toFixed(1)} ${(cy + 3.4).toFixed(1)}M${(cx + 3.4).toFixed(1)} ${(cy - 3.4).toFixed(1)}L${(cx - 3.4).toFixed(1)} ${(cy + 3.4).toFixed(1)}" stroke="#6ee7b7" stroke-width="1.2" stroke-linecap="round"/>`
              : `<text x="${cx.toFixed(1)}" y="${(cy + 2.2).toFixed(1)}" text-anchor="middle" fill="#cbd5e1" font-size="5.6" font-family="JetBrains Mono, monospace">S${c.idx + 1}</text>`
          }`;
      })
      .join('');
  } else {
    overlayMarkup = `
      <text x="63" y="38" text-anchor="middle" fill="#7dd3fc" font-size="7" font-family="JetBrains Mono, monospace">AWAITING LOCK</text>`;
  }

  return `
    <svg width="126" height="76" viewBox="0 0 126 76" xmlns="http://www.w3.org/2000/svg" aria-label="Recon BDA Scope">
      <rect width="126" height="76" fill="#020a13"/>
      <path d="M0 19h126M0 38h126M0 57h126M31 0v76M63 0v76M95 0v76" stroke="rgba(56,189,248,0.11)" stroke-width="0.8"/>
      <path d="M8 15V8h7M118 15V8h-7M8 61v7h7M118 61v7h-7" fill="none" stroke="rgba(56,189,248,0.55)" stroke-width="1.2"/>
      <text x="10" y="13" fill="#7dd3fc" font-size="6.3" font-family="JetBrains Mono, monospace" font-weight="700">EO/SAR · ${esc(shortCode)}</text>
      ${overlayMarkup}
      <rect x="0" y="63" width="126" height="13" fill="rgba(3,12,24,0.86)"/>
      <text x="6" y="72" fill="#cbd5e1" font-size="6.3" font-family="JetBrains Mono, monospace">${esc(assessorLabel)}</text>
      <text x="120" y="72" text-anchor="end" fill="${meta.color}" font-size="6.4" font-family="JetBrains Mono, monospace" font-weight="700">${
        grade === 4 ? 'ABSENT' : grade === 0 ? 'SCANNING' : `DMG ${dmg}%`
      }</text>
    </svg>`;
}

function renderBdaReportSection() {
  const mount = document.getElementById('bdaReportMount');
  const subEl = document.getElementById('lblBdaStatusSub');
  if (!mount || !subEl) return;

  if (!missionView || missionView.header.phase === 0) {
    subEl.textContent = 'Awaiting sortie';
    mount.innerHTML = `<div class="sm-cfg-card" style="color:#94a3b8;">Once Recon sensors uncover the multi-square targets and synchronize on <code>SwarmCommandIssued</code>, this section renders graphical EO/SAR sub-square Battle Damage Assessments.</div>`;
    return;
  }

  const ph = missionView.header.phase;
  const targets = missionView.targets;
  const drones = missionView.drones;

  const assessedCnt = targets.filter((t) => t.state === 6 || t.state === 4).length;
  subEl.textContent =
    ph === 4
      ? `${assessedCnt}/${targets.length} verified`
      : ph === 3
      ? `Overflight ${assessedCnt}/${targets.length}…`
      : 'Awaiting sync barrier';

  const presentTargets = targets.filter((t) => t.bdaGrade !== 4 && t.state !== 4);
  const avgDamage =
    presentTargets.length > 0
      ? Math.round(
          presentTargets.reduce((acc, t) => acc + (t.bdaDamagePct || 0), 0) /
            presentTargets.length
        )
      : 100;
  const neutralizedCnt = targets.filter((t) => t.bdaGrade === 3).length;
  const criticalCnt = targets.filter((t) => t.bdaGrade === 2).length;
  const absentCnt = targets.filter((t) => t.bdaGrade === 4 || t.state === 4).length;

  const intactVals = drones.filter((d) => d.isValidator && d.connected && d.status !== 7).length;
  const intactSupport = drones.filter(
    (d) => !d.isValidator && d.connected && d.status !== 7
  ).length;
  const expendedPods = drones.filter((d) => d.status === 7 || !d.connected).length;
  const survivingRecon = drones.filter(
    (d) =>
      d.connected &&
      d.status !== 7 &&
      ((d.isValidator && (d.capability === 1 || d.capability === 3)) || d.classCode === 3)
  ).length;

  const totD = Math.max(1, drones.length);
  const valPct = Math.round((intactVals / totD) * 100);
  const supPct = Math.round((intactSupport / totD) * 100);
  const expPct = Math.max(0, 100 - valPct - supPct);

  const circ = 194.8;
  const dashOff = (circ * (100 - clamp(avgDamage, 0, 100))) / 100;
  const gaugeColor = avgDamage >= 80 ? '#10b981' : avgDamage >= 50 ? '#f59e0b' : '#38bdf8';

  const heroHtml = `
    <div class="sm-bda-hero">
      <svg width="80" height="80" viewBox="0 0 82 82" style="flex-shrink:0;">
        <circle cx="41" cy="41" r="31" fill="none" stroke="rgba(148,163,184,0.16)" stroke-width="7"/>
        <circle cx="41" cy="41" r="31" fill="none" stroke="${gaugeColor}" stroke-width="7"
          stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${dashOff.toFixed(1)}"
          transform="rotate(-90 41 41)"/>
        <text x="41" y="40" text-anchor="middle" fill="#f8fafc" font-size="14" font-weight="800" font-family="JetBrains Mono, monospace">${avgDamage}%</text>
        <text x="41" y="52" text-anchor="middle" fill="#94a3b8" font-size="6.8" font-weight="700" font-family="JetBrains Mono, monospace">BDA EFFECT</text>
      </svg>
      <div class="sm-bda-hero-stats">
        <div class="sm-cfg-row">
          <strong style="font-size:0.73rem;color:#f8fafc;">Sortie Assessment Summary</strong>
          <span class="mono" style="font-size:0.6rem;color:#6ee7b7;">${survivingRecon} Recon Assessor${survivingRecon === 1 ? '' : 's'}</span>
        </div>
        <div class="mono" style="font-size:0.61rem;color:#cbd5e1;">
          <span style="color:#6ee7b7;">${neutralizedCnt} Neutralized</span> ·
          <span style="color:#fcd34d;">${criticalCnt} Critical</span> ·
          <span style="color:#94a3b8;">${absentCnt} Absent</span>
        </div>
        <div class="sm-fleet-stackbar" title="Post-Action Subnet Fleet Survival">
          <div style="width:${valPct}%;background:#10b981;"></div>
          <div style="width:${supPct}%;background:#38bdf8;"></div>
          <div style="width:${expPct}%;background:#fb7185;"></div>
        </div>
        <div class="sm-cfg-row mono" style="font-size:0.57rem;color:#94a3b8;">
          <span>⬡ ${intactVals} Val Intact</span>
          <span>📡 ${intactSupport} Support</span>
          <span>⚡ ${expendedPods} Pods Expended</span>
        </div>
        ${
          ph === 4 || ph === 5
            ? `<button type="button" class="sm-btn sm-btn-reset" data-reset-mission="1" style="width:100%;margin-top:3px;padding:0.32rem 0.7rem;font-size:0.68rem;">
                 ↺ Reset &amp; Configure New Mission
               </button>`
            : ''
        }
      </div>
    </div>`;

  const cardsHtml = targets
    .map((t) => {
      const tName = TARGET_TYPES[t.targetType] || 'Target';
      const poly = TARGET_POLYOMINOES[t.targetType] || TARGET_POLYOMINOES[1];
      const grade = t.state === 4 && t.bdaGrade === 0 ? 4 : t.bdaGrade;
      const meta = BDA_GRADES[grade] || BDA_GRADES[0];
      const barWidth = grade === 4 ? 100 : clamp(t.bdaDamagePct, 0, 100);
      const barBg =
        grade === 3
          ? 'linear-gradient(90deg, #059669, #34d399)'
          : grade === 2
          ? 'linear-gradient(90deg, #d97706, #fbbf24)'
          : grade === 4
          ? 'rgba(148,163,184,0.35)'
          : 'linear-gradient(90deg, #0284c7, #38bdf8)';
      const cellsHit = countBitsU8(t.engagedCellMask);
      const totCells = t.cellCount || poly.cells.length;
      const partsStr =
        grade === 4
          ? '0/0 Parts (Vacated)'
          : `${cellsHit}/${totCells} Squares Hit (${t.hitsApplied}u)`;
      const fixStr =
        t.identifiedX <= COORD_X_MAX
          ? `Fix (${t.identifiedX},${t.identifiedY})`
          : `Subarea (${t.lkX},${t.lkY})`;
      const confStr = grade === 0 ? 'In flight…' : `Conf ${t.bdaConfidencePct}%`;

      return `
        <div class="sm-bda-card ${meta.cardCls}">
          <div class="sm-bda-scope">${buildReconScopeSvg({ ...t, bdaGrade: grade })}</div>
          <div style="display:flex;flex-direction:column;gap:4px;min-width:0;">
            <div class="sm-cfg-row">
              <strong style="font-size:0.7rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">T${t.idx + 1}: ${esc(tName)}</strong>
              <span class="sm-pill ${meta.badgeCls} mono">${esc(meta.label)}</span>
            </div>
            <div class="sm-cfg-row mono" style="font-size:0.6rem;color:#cbd5e1;">
              <span>Disruption: <strong style="color:${meta.color};">${grade === 4 ? 'N/A (Absent)' : `${t.bdaDamagePct}%`}</strong></span>
              <span>${esc(confStr)}</span>
            </div>
            <div class="sm-prog-track">
              <div class="sm-prog-fill" style="width:${barWidth}%;background:${barBg};"></div>
            </div>
            <div class="sm-cfg-row mono" style="font-size:0.57rem;color:#94a3b8;">
              <span style="color:#6ee7b7;">🧩 ${esc(partsStr)}</span>
              <span>${esc(fixStr)}</span>
            </div>
          </div>
        </div>`;
    })
    .join('');

  mount.innerHTML = heroHtml + cardsHtml;
}

function renderEventsSection() {
  document.getElementById('lblEventCount').textContent = `${eventFeed.length} logs`;
  const mount = document.getElementById('eventsLogMount');
  if (!eventFeed.length) {
    mount.innerHTML = `<div class="sm-event-item" style="color:#94a3b8;">No HFS events emitted yet — launch a sortie to stream live <code>TargetSearchProgress</code>, <code>DroneReadyConfirmed</code>, <code>SwarmCommandIssued</code>, and <code>TargetBdaAssessed</code> logs.</div>`;
    return;
  }
  mount.innerHTML = eventFeed
    .map((e) => `<div class="sm-event-item ${e.cls}">${esc(e.text)}</div>`)
    .join('');
}

// ---------------------------------------------------------------------------
// Maximised High-DPI 1000x640 Widescreen Tactical Arena Canvas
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

function drawLeftHomeBasePad(ctx, ao, tf, nowMs) {
  const dpr = canvasDpr;
  const [baseX, baseY] = getHomeBaseCoords(ao);
  const [bx, by] = tf.toPx(baseX, baseY);
  const padW = Math.max(22 * dpr, 92 * tf.scaleX);
  const padH = Math.max(76 * dpr, 280 * tf.scaleY);
  const x0 = bx - padW * 0.52;
  const y0 = by - padH * 0.5;

  ctx.save();
  // Pulsing radar beacon rings around Left Home Base
  const pulse = ((nowMs % 2600) / 2600);
  ctx.strokeStyle = `rgba(16, 185, 129, ${(1 - pulse) * 0.34})`;
  ctx.lineWidth = 1.2 * dpr;
  ctx.beginPath();
  ctx.arc(bx, by, (18 + pulse * 44) * dpr, 0, Math.PI * 2);
  ctx.stroke();

  // Airfield launch apron box
  ctx.fillStyle = 'rgba(16, 185, 129, 0.09)';
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.62)';
  ctx.lineWidth = 1.5 * dpr;
  ctx.beginPath();
  ctx.roundRect(x0, y0, padW, padH, 6 * dpr);
  ctx.fill();
  ctx.stroke();

  // Vertical launch rail centerline
  ctx.strokeStyle = 'rgba(110, 231, 183, 0.35)';
  ctx.lineWidth = 1 * dpr;
  ctx.setLineDash([4 * dpr, 4 * dpr]);
  ctx.beginPath();
  ctx.moveTo(bx, y0 + 8 * dpr);
  ctx.lineTo(bx, y0 + padH - 8 * dpr);
  ctx.stroke();
  ctx.setLineDash([]);

  // Eastward launch departure chevrons (`»`) pointing right (`+X`) toward the target zone
  for (let c = 0; c < 3; c++) {
    const cx = x0 + padW + (8 + c * 9) * dpr;
    const alpha = 0.25 + 0.35 * Math.sin(nowMs * 0.005 - c * 0.9);
    drawArrowChevron(ctx, cx, by, 0, 4.4 * dpr, '#34d399', Math.max(0.18, alpha));
  }

  // HOME BASE badge label
  ctx.fillStyle = '#6ee7b7';
  ctx.font = `800 ${Math.round(8.2 * dpr)}px "JetBrains Mono", monospace`;
  ctx.textAlign = 'center';
  ctx.fillText('HOME BASE', bx + 4 * dpr, y0 - 6 * dpr);
  ctx.restore();
}

function renderCanvasLoop(nowMs) {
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

    // Ultra-High-Resolution 3-Tier Coordinate Grid (`40`-unit micro-grid + `200`-unit major tactical grid on 2400x1440)
    ctx.lineWidth = 1 * dpr;
    for (let gx = 0; gx <= COORD_X_MAX; gx += 40) {
      const isMajor = gx % 200 === 0;
      const [px0, py0] = tf.toPx(gx, 0);
      const [px1, py1] = tf.toPx(gx, COORD_Y_MAX);
      ctx.strokeStyle = isMajor ? 'rgba(56, 189, 248, 0.115)' : 'rgba(148, 163, 184, 0.032)';
      ctx.beginPath();
      ctx.moveTo(px0, py0);
      ctx.lineTo(px1, py1);
      ctx.stroke();
    }
    for (let gy = 0; gy <= COORD_Y_MAX; gy += 40) {
      const isMajor = gy % 200 === 0;
      const [px0, py0] = tf.toPx(0, gy);
      const [px1, py1] = tf.toPx(COORD_X_MAX, gy);
      ctx.strokeStyle = isMajor ? 'rgba(56, 189, 248, 0.115)' : 'rgba(148, 163, 184, 0.032)';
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

    // 1. Maximised Ultra-High-Resolution Area of Operations (AO) Boundary Box + Coordinate Ruler Ticks
    const [ax0, ay0] = tf.toPx(ao.xMin, ao.yMin);
    const [ax1, ay1] = tf.toPx(ao.xMax, ao.yMax);
    ctx.save();
    ctx.fillStyle = 'rgba(14, 165, 233, 0.035)';
    ctx.fillRect(ax0, ay0, ax1 - ax0, ay1 - ay0);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.68)';
    ctx.lineWidth = 1.7 * dpr;
    ctx.setLineDash([7 * dpr, 5 * dpr]);
    ctx.strokeRect(ax0, ay0, ax1 - ax0, ay1 - ay0);
    ctx.restore();

    // Mid-Theater Relay Corridor Line separating Left Launch/Relay Zone from Right Target Theater
    const relayWorldX = ao.xMin + Math.floor(((ao.xMax - ao.xMin) * 38) / 100);
    const [relayPx] = tf.toPx(relayWorldX, ao.yMin);
    ctx.save();
    ctx.strokeStyle = 'rgba(45, 212, 191, 0.16)';
    ctx.lineWidth = 1.1 * dpr;
    ctx.setLineDash([4 * dpr, 6 * dpr]);
    ctx.beginPath();
    ctx.moveTo(relayPx, ay0 + 18 * dpr);
    ctx.lineTo(relayPx, ay1 - 8 * dpr);
    ctx.stroke();
    ctx.fillStyle = 'rgba(45, 212, 191, 0.44)';
    ctx.font = `700 ${Math.round(7.4 * dpr)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.fillText('RF RELAY LINE', relayPx, ay1 - 8 * dpr);
    ctx.restore();

    // Draw Left-Side Home Base Launch Pad
    drawLeftHomeBasePad(ctx, ao, tf, nowMs);

    ctx.fillStyle = 'rgba(148, 163, 184, 0.42)';
    ctx.font = `600 ${Math.round(8.2 * dpr)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    for (let rx = 200; rx < COORD_X_MAX; rx += 200) {
      if (rx > ao.xMin + 220 && rx < ao.xMax - 60) {
        const [rpx] = tf.toPx(rx, ao.yMin);
        ctx.fillText(String(rx), rpx, ay0 + 11 * dpr);
      }
    }
    ctx.textAlign = 'left';
    for (let ry = 200; ry < COORD_Y_MAX; ry += 200) {
      if (ry > ao.yMin + 40 && ry < ao.yMax - 40) {
        const [, rpy] = tf.toPx(ao.xMin, ry);
        ctx.fillText(String(ry), ax0 + 5 * dpr, rpy + 3 * dpr);
      }
    }

    ctx.fillStyle = 'rgba(56, 189, 248, 0.88)';
    ctx.font = `700 ${Math.round(9.5 * dpr)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(
      `AO [${ao.xMin}..${ao.xMax} × ${ao.yMin}..${ao.yMax}]`,
      ax0 + 6 * dpr,
      ay0 + 13 * dpr
    );

    // Build Drone Coordinates early so discovered targets can show deconflicted drone -> sub-square locks!
    let drawDrones = [];
    if (liveActive) {
      drawDrones = missionView.drones.map((d) => {
        const ix = d.prevX + (d.x - d.prevX) * ease;
        const iy = d.prevY + (d.y - d.prevY) * ease;
        const [px, py] = tf.toPx(ix, iy);
        const [gx, gy] = tf.toPx(d.goalX, d.goalY);
        return { ...d, ix, iy, px, py, gx, gy };
      });
    } else if (prePlan) {
      drawDrones = prePlan.plannedDrones.map((pd) => {
        const [px, py] = tf.toPx(pd.startX, pd.startY);
        const [gx, gy] = tf.toPx(pd.goalX, pd.goalY);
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
        };
      });
    }

    // 2. Draw Targets: Error Subareas, Polar Search Patterns, Fog-of-War Intel vs. Discovered Multi-Square Shapes
    const drawTargets = liveActive
      ? missionView.targets
      : cfgState.targets.map((ct, idx) => ({
          idx,
          targetType: ct.type,
          state: 1,
          lkX: ct.x,
          lkY: ct.y,
          errorRadius: ct.radius,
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
              ? 'rgba(56, 189, 248, 0.32)'
              : 'rgba(245, 158, 11, 0.16)';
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
              ? 'rgba(56, 189, 248, 0.32)'
              : 'rgba(245, 158, 11, 0.16)';
            ctx.lineWidth = 0.9 * dpr;
            ctx.stroke();
            ctx.restore();
          }

          if (teamSize >= 2) {
            ctx.save();
            ctx.strokeStyle = 'rgba(248, 250, 252, 0.34)';
            ctx.lineWidth = 1.25 * dpr;
            ctx.setLineDash([3 * dpr, 3 * dpr]);
            for (let r = 0; r < teamSize; r++) {
              const bSec = outerStartSectorJs(r, teamSize);
              const boundaryAng = -bSec * (Math.PI / 6) + Math.PI / 12;
              ctx.beginPath();
              ctx.moveTo(cx, cy);
              ctx.lineTo(
                cx + Math.cos(boundaryAng) * rxPx,
                cy + Math.sin(boundaryAng) * ryPx
              );
              ctx.stroke();
            }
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

        if (patternOverlay.paths && tg.errorRadius > SENSOR_RADIUS) {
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
                ctx.globalAlpha = 0.22;
                ctx.lineWidth = 1.2 * dpr;
              } else {
                ctx.globalAlpha = 0.85;
                ctx.lineWidth = 1.75 * dpr;
                ctx.setLineDash([5 * dpr, 4 * dpr]);
                ctx.lineDashOffset = -(nowMs / 40) * dpr;
              }
              ctx.beginPath();
              ctx.moveTo(p0.px, p0.py);
              ctx.lineTo(p1.px, p1.py);
              ctx.stroke();
              ctx.restore();

              if (!patternDimmed && !segDone && (j % 2 === 0 || p1.sec >= 12)) {
                const mx = (p0.px + p1.px) * 0.5;
                const my = (p0.py + p1.py) * 0.5;
                const ang = Math.atan2(p1.py - p0.py, p1.px - p0.px);
                drawArrowChevron(ctx, mx, my, ang, 4.2 * dpr, arc.palette.stroke, 0.92);
              }
            }

            const entry = wps[0];
            if (entry && !patternDimmed) {
              ctx.save();
              ctx.fillStyle = '#04101d';
              ctx.strokeStyle = arc.palette.stroke;
              ctx.lineWidth = 1.3 * dpr;
              ctx.beginPath();
              ctx.arc(entry.px, entry.py, 5.2 * dpr, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();

              if (arc.droneIdx !== null) {
                const lbl = `D${arc.droneIdx + 1}`;
                ctx.fillStyle = arc.palette.stroke;
                ctx.font = `700 ${Math.round(8.5 * dpr)}px "JetBrains Mono", monospace`;
                ctx.textAlign = 'center';
                ctx.fillText(lbl, entry.px, entry.py - 8 * dpr);
              }
              ctx.restore();
            }
          }
        }

        if (tg.errorRadius > SENSOR_RADIUS && (patternOverlay.wedges || patternOverlay.paths)) {
          for (let s = 0; s < 16; s++) {
            const [sox, soy] = SECTOR_OFFSETS_16[s];
            const sx = clamp(tg.lkX + (sox * tg.errorRadius) / 100, ao.xMin, ao.xMax);
            const sy = clamp(tg.lkY + (soy * tg.errorRadius) / 100, ao.yMin, ao.yMax);
            const [spx, spy] = tf.toPx(sx, sy);
            const swept = (tg.sectorMask & (1 << s)) !== 0;
            const ownerRank =
              s < 12
                ? outerSectorOwnerRankJs(s, teamSize)
                : Math.min(teamSize - 1, Math.floor(((s - 12) * teamSize) / 4));
            const pal = RECON_ARC_PALETTE[ownerRank % RECON_ARC_PALETTE.length];
            ctx.fillStyle = swept ? pal.stroke : 'rgba(245, 158, 11, 0.34)';
            ctx.beginPath();
            ctx.arc(spx, spy, (swept ? 3.1 : 2.1) * dpr, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      if (isIdentified) {
        // Sensor Lock Achieved! Draw drift line from Last Known Intel `(lkX, lkY)` -> discovered `(identifiedX, identifiedY)`
        // and materialize the target's rotated Multi-Square Polyomino Footprint (`S1..S5`)!
        const [ix, iy] = tf.toPx(tg.identifiedX, tg.identifiedY);
        if (Math.hypot(ix - cx, iy - cy) > 4 * dpr) {
          ctx.save();
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.42)';
          ctx.lineWidth = 1.2 * dpr;
          ctx.beginPath();
          ctx.arc(cx, cy, 3.8 * dpr, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([3 * dpr, 3 * dpr]);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(ix, iy);
          ctx.stroke();
          ctx.restore();
        }

        const assignedActionDrones = drawDrones.filter(
          (d) => d.assignedTarget === tg.idx && d.connected && d.assignedSubcell < 8
        );
        drawDiscoveredMultiSquareTarget(ctx, tg, ao, tf, assignedActionDrones);

        // Draw deconflicted targeting vectors from each Action drone onto its assigned sub-square `S1..S5`!
        if (tg.state === 3) {
          const subcells = getDiscoveredTargetSubcells(tg, ao);
          for (const ad of assignedActionDrones) {
            const sc = subcells[ad.assignedSubcell];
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

        if (tg.state === 6 && tg.bdaGrade > 0) {
          const hitCnt = countBitsU8(tg.engagedCellMask);
          const totCnt = tg.cellCount || 4;
          const bdaColor = BDA_GRADES[tg.bdaGrade]?.color || '#10b981';
          const bdaLbl = `${hitCnt}/${totCnt} PARTS · ${tg.bdaDamagePct}%`;
          ctx.fillStyle = bdaColor;
          ctx.font = `700 ${Math.round(8.8 * dpr)}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.fillText(bdaLbl, ix, iy + 36 * dpr);
        }
      } else {
        // Fog-of-War Active: exact position & multi-square shape are UNKNOWN — render `?` Intel Estimate marker!
        const ghostColor = tg.state === 4 ? '#94a3b8' : '#fcd34d';
        const ghostBg =
          !liveActive && tg.idx === selectedCfgTargetIdx
            ? 'rgba(14, 116, 144, 0.65)'
            : 'rgba(30, 27, 18, 0.8)';
        drawTargetTacticalIcon(
          ctx,
          tg.targetType,
          cx,
          cy,
          10.5 * dpr,
          ghostColor,
          ghostBg,
          tg.state !== 4
        );
      }

      const tTitle = TARGET_SHORT_CODES[tg.targetType] || 'HVT';
      const statusSuffix = !liveActive
        ? `R=${tg.errorRadius} · ~${est.avgSteps}st ETA`
        : tg.state === 3
        ? `${tg.cellCount}-SQ LOCKED`
        : tg.state === 5
        ? 'BDA QUEUED'
        : tg.state === 6
        ? `BDA ${tg.bdaDamagePct}%`
        : tg.state === 4
        ? '100% ABSENT'
        : `${tg.searchedPct}% SWEPT`;
      ctx.fillStyle = '#f8fafc';
      ctx.font = `700 ${Math.round(9.5 * dpr)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(
        `T${tg.idx + 1} ${tTitle} [${statusSuffix}]`,
        cx,
        cy - Math.max(ryPx, 16 * dpr) - 6 * dpr
      );
    }

    // Pre-launch Ingress & Standoff Preview Lines
    if (!liveActive && patternOverlay.paths) {
      for (const d of drawDrones) {
        if (Math.hypot(d.gx - d.px, d.gy - d.py) < 8 * dpr) continue;
        ctx.save();
        if (d.canRec) {
          const pal = RECON_ARC_PALETTE[(d.reconRank || 0) % RECON_ARC_PALETTE.length];
          ctx.strokeStyle = pal.stroke;
          ctx.globalAlpha = 0.32;
          ctx.lineWidth = 1.2 * dpr;
          ctx.setLineDash([3 * dpr, 4 * dpr]);
          ctx.beginPath();
          ctx.moveTo(d.px, d.py);
          ctx.lineTo(d.gx, d.gy);
          ctx.stroke();
        } else if (d.isStandoff) {
          ctx.strokeStyle = 'rgba(251, 113, 133, 0.35)';
          ctx.lineWidth = 1.1 * dpr;
          ctx.setLineDash([2 * dpr, 4 * dpr]);
          ctx.beginPath();
          ctx.moveTo(d.px, d.py);
          ctx.lineTo(d.gx, d.gy);
          ctx.stroke();
          ctx.fillStyle = 'rgba(251, 113, 133, 0.75)';
          ctx.font = `700 ${Math.round(7.5 * dpr)}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.fillText('HOLD', d.gx, d.gy + 9 * dpr);
        }
        ctx.restore();
      }
    }

    // Live Flown Flight Breadcrumb Trails & Sensor Swath Ribbons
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
        const baseCount = t < 1 && hist.length >= 2 ? hist.length - 1 : hist.length;
        for (let k = 0; k < baseCount; k++) {
          ptsPx.push(tf.toPx(hist[k].x, hist[k].y));
        }
        ptsPx.push([d.px, d.py]);
        if (ptsPx.length < 2) continue;

        if (isRecon && pal) {
          ctx.save();
          ctx.strokeStyle = pal.swath;
          ctx.lineWidth = RECON_SENSOR_RADIUS * 1.75 * tf.scaleAvg;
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

        ctx.save();
        ctx.strokeStyle = trailColor;
        ctx.globalAlpha = isRecon ? 0.86 : 0.48;
        ctx.lineWidth = (isRecon ? 2.0 : 1.25) * dpr;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ptsPx.forEach(([tx, ty], idx) => {
          if (idx === 0) ctx.moveTo(tx, ty);
          else ctx.lineTo(tx, ty);
        });
        ctx.stroke();

        if (isRecon) {
          ctx.fillStyle = trailColor;
          for (let k = 0; k < ptsPx.length - 1; k++) {
            ctx.beginPath();
            ctx.arc(ptsPx[k][0], ptsPx[k][1], 2.1 * dpr, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }
    }

    // 4. Draw BFT Validator Consensus Mesh among surviving connected Validators
    const liveVals = drawDrones.filter((d) => d.isValidator && d.connected && d.status !== 7);
    if (liveVals.length >= 2) {
      ctx.save();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.28)';
      ctx.lineWidth = 1.4 * dpr;
      ctx.setLineDash([4 * dpr, 4 * dpr]);
      ctx.beginPath();
      liveVals.forEach((v, idx) => {
        if (idx === 0) ctx.moveTo(v.px, v.py);
        else ctx.lineTo(v.px, v.py);
      });
      if (liveVals.length >= 3) ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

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

    // 5. Draw Each Drone
    for (const d of drawDrones) {
      if (d.status === 7) {
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.55)';
        ctx.lineWidth = 1.5 * dpr;
        ctx.beginPath();
        ctx.moveTo(d.px - 4 * dpr, d.py - 4 * dpr);
        ctx.lineTo(d.px + 4 * dpr, d.py + 4 * dpr);
        ctx.moveTo(d.px + 4 * dpr, d.py - 4 * dpr);
        ctx.lineTo(d.px - 4 * dpr, d.py + 4 * dpr);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      if (!d.connected) {
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.6)';
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath();
        ctx.arc(d.px, d.py, 7 * dpr, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }

      if (liveActive && d.status === 2) {
        const pal = RECON_ARC_PALETTE[(d.reconRank || 0) % RECON_ARC_PALETTE.length];
        const sRx = RECON_SENSOR_RADIUS * tf.scaleX;
        const sRy = RECON_SENSOR_RADIUS * tf.scaleY;
        const rot = nowMs * 0.0045 + d.idx * 1.9;
        ctx.save();
        ctx.strokeStyle = pal.stroke;
        ctx.globalAlpha = 0.48;
        ctx.lineWidth = 1.2 * dpr;
        ctx.beginPath();
        ctx.ellipse(d.px, d.py, sRx, sRy, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = pal.fill;
        ctx.globalAlpha = 0.65;
        ctx.beginPath();
        ctx.moveTo(d.px, d.py);
        ctx.ellipse(d.px, d.py, sRx, sRy, 0, rot, rot + 0.68);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      if (liveActive && d.status === 8) {
        ctx.save();
        ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.72)';
        ctx.lineWidth = 1.3 * dpr;
        ctx.beginPath();
        ctx.moveTo(d.px, d.py);
        ctx.lineTo(d.gx - 10 * dpr, d.gy);
        ctx.lineTo(d.gx + 10 * dpr, d.gy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else if (
        liveActive &&
        d.assignedSubcell >= 8 &&
        Math.hypot(d.gx - d.px, d.gy - d.py) > 6 * dpr
      ) {
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.34)';
        ctx.lineWidth = 1.1 * dpr;
        ctx.setLineDash([2 * dpr, 3 * dpr]);
        ctx.beginPath();
        ctx.moveTo(d.px, d.py);
        ctx.lineTo(d.gx, d.gy);
        ctx.stroke();
        ctx.restore();
      }

      if (d.classCode === 2) {
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.28)';
        ctx.lineWidth = 1.2 * dpr;
        ctx.beginPath();
        ctx.arc(d.px, d.py, 30 * dpr, 0, Math.PI * 2);
        ctx.stroke();
      }

      let fill = '#38bdf8';
      if (d.isValidator) {
        fill = d.capability === 1 ? '#38bdf8' : d.capability === 2 ? '#f59e0b' : '#10b981';
      } else if (d.classCode === 2) {
        fill = '#2dd4bf';
      } else if (d.classCode === 3) {
        fill = '#c084fc';
      } else if (d.classCode === 4) {
        fill = '#fb7185';
      }

      ctx.fillStyle = fill;
      ctx.beginPath();
      if (d.isValidator) {
        for (let k = 0; k < 6; k++) {
          const ang = (Math.PI / 3) * k - Math.PI / 6;
          const vx = d.px + Math.cos(ang) * 7.2 * dpr;
          const vy = d.py + Math.sin(ang) * 7.2 * dpr;
          if (k === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
      } else if (d.classCode === 4) {
        // Eastward-pointing (`+X` forward) Single-Use Pod delta airframe!
        ctx.moveTo(d.px + 7.6 * dpr, d.py);
        ctx.lineTo(d.px - 6.2 * dpr, d.py - 5.8 * dpr);
        ctx.lineTo(d.px - 6.2 * dpr, d.py + 5.8 * dpr);
        ctx.closePath();
      } else {
        ctx.arc(d.px, d.py, 6.6 * dpr, 0, Math.PI * 2);
      }
      ctx.fill();

      const isReadyOrBda = d.status === 4 || d.status === 5 || d.status === 8 || d.status === 9;
      ctx.strokeStyle =
        d.assignedSubcell < 8
          ? SUBCELL_COLORS[d.assignedSubcell % SUBCELL_COLORS.length]
          : isReadyOrBda
          ? '#fde047'
          : '#0f172a';
      ctx.lineWidth = (isReadyOrBda || d.assignedSubcell < 8 ? 2.0 : 1.2) * dpr;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = `700 ${Math.round(7.4 * dpr)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(`D${d.idx + 1}`, d.px, d.py + 2.6 * dpr);

      // Sub-part lock tag (`S1..S5`) next to Action drone once target shape is discovered!
      if (liveActive && d.assignedSubcell < 8 && d.status !== 8 && d.status !== 9) {
        ctx.fillStyle = SUBCELL_COLORS[d.assignedSubcell % SUBCELL_COLORS.length];
        ctx.font = `800 ${Math.round(7.4 * dpr)}px "JetBrains Mono", monospace`;
        ctx.fillText(`S${d.assignedSubcell + 1}`, d.px, d.py - 10.5 * dpr);
      }
    }
  }
  requestAnimationFrame(renderCanvasLoop);
}

// ---------------------------------------------------------------------------
// Event Wiring & Boot
// ---------------------------------------------------------------------------

function bindEvents() {
  document.getElementById('btnLaunchSwarm')?.addEventListener('click', () => launchSwarmMission());
  document.getElementById('btnStopAuto')?.addEventListener('click', () => togglePauseResumeAuto());
  document.getElementById('btnResetMission')?.addEventListener('click', () => resetMissionToPlan());
  document.getElementById('btnHeaderReset')?.addEventListener('click', () => resetMissionToPlan());
  document.getElementById('bdaReportMount')?.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-reset-mission]')) {
      resetMissionToPlan();
    }
  });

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
      const key = btn.getAttribute('data-preset');
      if (PRESETS[key]) {
        autoRunning = false;
        autoLoopToken++;
        dismissActiveMissionView();
        eventFeed = [];
        resetDroneTrails();
        cfgState = JSON.parse(JSON.stringify(PRESETS[key]));
        selectedCfgTargetIdx = 0;
        activeStageView = 'plan';
        renderConfiguratorInputs();
        renderAllUI();
      }
    });
  });

  ['inpAoXMin', 'inpAoXMax', 'inpAoYMin', 'inpAoYMax', 'selFormation', 'inpSeparation'].forEach(
    (id) => {
      document.getElementById(id)?.addEventListener('change', () => {
        syncInputsIntoCfg();
        renderConfiguratorInputs();
        renderAllUI();
      });
    }
  );

  document.getElementById('btnAddTarget')?.addEventListener('click', () => {
    if (cfgState.targets.length >= MAX_TARGETS) return;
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
    const rightHalfStart = Math.floor(cfgState.ao.xMin + (cfgState.ao.xMax - cfgState.ao.xMin) * 0.56);
    cfgState.targets.push({
      type: nextType,
      x: clamp(rightHalfStart + col * 520, cfgState.ao.xMin + 80, cfgState.ao.xMax - 80),
      y: clamp(240 + row * 310, cfgState.ao.yMin + 80, cfgState.ao.yMax - 80),
      radius: 230,
      reconQuota: 2,
      engageQuota: 3,
      hint: 0,
    });
    selectedCfgTargetIdx = cfgState.targets.length - 1;
    dismissActiveMissionView();
    renderConfiguratorInputs();
    renderAllUI();
  });

  document.getElementById('btnAddDrone')?.addEventListener('click', () => {
    if (cfgState.drones.length >= MAX_DRONES) return;
    cfgState.drones.push({ classCode: 1, capability: 3 });
    renderConfiguratorInputs();
    renderAllUI();
  });

  document.getElementById('cfgTargetsMount')?.addEventListener('click', (ev) => {
    const delBtn = ev.target.closest('[data-del-target]');
    if (delBtn) {
      const idx = Number(delBtn.getAttribute('data-del-target'));
      if (cfgState.targets.length > 1) {
        cfgState.targets.splice(idx, 1);
        selectedCfgTargetIdx = Math.min(selectedCfgTargetIdx, cfgState.targets.length - 1);
        dismissActiveMissionView();
        renderConfiguratorInputs();
        renderAllUI();
      }
      return;
    }
    const card = ev.target.closest('[data-cfg-tcard]');
    if (card) {
      selectedCfgTargetIdx = Number(card.getAttribute('data-cfg-tcard'));
      document.querySelectorAll('[data-cfg-tcard]').forEach((el) => {
        el.classList.toggle(
          'selected',
          Number(el.getAttribute('data-cfg-tcard')) === selectedCfgTargetIdx
        );
      });
    }
  });

  document.getElementById('cfgTargetsMount')?.addEventListener('change', (ev) => {
    const inp = ev.target.closest('[data-t-field]');
    if (!inp) return;
    const idx = Number(inp.getAttribute('data-t-idx'));
    const field = inp.getAttribute('data-t-field');
    if (cfgState.targets[idx]) {
      const raw = Number(inp.value);
      cfgState.targets[idx][field] =
        field === 'radius' ? clamp(raw, 36, 420) : raw;
      dismissActiveMissionView();
      renderConfiguratorInputs();
      renderAllUI();
    }
  });

  document.getElementById('cfgDronesMount')?.addEventListener('click', (ev) => {
    const delBtn = ev.target.closest('[data-del-drone]');
    if (delBtn && cfgState.drones.length > 1) {
      const idx = Number(delBtn.getAttribute('data-del-drone'));
      cfgState.drones.splice(idx, 1);
      renderConfiguratorInputs();
      renderAllUI();
    }
  });

  document.getElementById('cfgDronesMount')?.addEventListener('change', (ev) => {
    const inp = ev.target.closest('[data-d-field]');
    if (!inp) return;
    const idx = Number(inp.getAttribute('data-d-idx'));
    const field = inp.getAttribute('data-d-field');
    const d = cfgState.drones[idx];
    if (!d) return;
    d[field] = Number(inp.value);
    if (field === 'classCode') {
      d.capability = d.classCode === 1 ? 3 : 0;
    }
    renderConfiguratorInputs();
    renderAllUI();
  });

  const canvas = document.getElementById('swarmCanvas');
  canvas?.addEventListener('click', (ev) => {
    const liveInFlight =
      missionView && missionView.header.phase >= 1 && missionView.header.phase <= 3;
    if (liveInFlight) return;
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
      renderConfiguratorInputs();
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
    subtitle: 'Ultra-Res 2400×1440 Left-to-Right Fog-of-War Swarm Subnet & BDA HFS',
    rpcUrlFn: () => rpcUrl,
    getContractAddr: () => contractAddr || '',
    getContractLabel: () => 'SwarmMesh',
    onWalletSwitch: () => {
      dismissedMissionId = 0;
      refreshOnChainState(true);
    },
  });

  syncCanvasBitmapSize();
  renderConfiguratorInputs();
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
    '0x6bde15303a0bb92638d86d248b5bb331f6138638';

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
