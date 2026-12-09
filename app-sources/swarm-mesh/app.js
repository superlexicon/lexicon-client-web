/**
 * SWARMMESH v3.0 (`app-sources/swarm-mesh/app.js`)
 *
 * High-Resolution Widescreen (`1000 x 640`) Autonomous 1–16 Drone Subnet Coordination,
 * Multi-Drone Split Error-Radius Search (1–8 Priority Targets), 3-Stage Battle Progress Panel
 * (`Plan` -> `Recon` -> `Attack` [Graphical Recon BDA + On-Chain HFS Logs]),
 * powered on-chain by `swarm_mesh.wasm` v3.0.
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

const COORD_X_MAX = 1000;
const COORD_Y_MAX = 640;
const SENSOR_RADIUS = 46;
const RECON_SENSOR_RADIUS = 62;
const MAX_TARGETS = 8;
const MAX_DRONES = 16;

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

const TARGET_STATES = {
  0: 'Unused',
  1: 'Intel Pending',
  2: 'Searching Area',
  3: 'Identified & Locked',
  4: '100% Swept — Absent',
  5: 'Action Complete — BDA Queued',
  6: 'Recon BDA Verified',
};

const BDA_GRADES = {
  0: { label: 'BDA Pending', badgeCls: 'sm-pill-cyan', cardCls: '', color: '#38bdf8' },
  1: { label: 'Light Disruption', badgeCls: 'sm-pill-cyan', cardCls: '', color: '#38bdf8' },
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
  4: 'READY (Target Locked)',
  5: 'READY (100% Swept)',
  6: 'Synchronized Action',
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

// Exact 16 polar sector points matching `SECTOR_OFFSETS_16` in `examples/swarm-mesh/src/main.rs`:
// 0..11 = 12 outer clock bearings (0 deg East counter-clockwise every 30 deg); 12..15 = 4 inner quadrants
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

// High-Resolution Widescreen (1000 x 640) Multi-Target Presets
const PRESETS = {
  exact: {
    ao: { xMin: 24, yMin: 24, xMax: 976, yMax: 616 },
    formation: 0,
    separation: 42,
    targets: [
      { type: 1, x: 180, y: 410, radius: 32, reconQuota: 1, engageQuota: 2, hint: 1 },
      { type: 2, x: 400, y: 185, radius: 32, reconQuota: 1, engageQuota: 1, hint: 1 },
      { type: 5, x: 640, y: 200, radius: 32, reconQuota: 1, engageQuota: 1, hint: 1 },
      { type: 8, x: 835, y: 400, radius: 34, reconQuota: 1, engageQuota: 2, hint: 1 },
    ],
    drones: [
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 2 },
      { classCode: 2, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
    ],
  },
  search: {
    ao: { xMin: 24, yMin: 24, xMax: 976, yMax: 616 },
    formation: 2,
    separation: 44,
    targets: [
      { type: 1, x: 195, y: 295, radius: 122, reconQuota: 2, engageQuota: 2, hint: 2 },
      { type: 3, x: 500, y: 185, radius: 118, reconQuota: 2, engageQuota: 2, hint: 2 },
      { type: 6, x: 805, y: 270, radius: 122, reconQuota: 2, engageQuota: 2, hint: 2 },
      { type: 2, x: 325, y: 485, radius: 34, reconQuota: 1, engageQuota: 1, hint: 1 },
      { type: 5, x: 710, y: 475, radius: 34, reconQuota: 1, engageQuota: 1, hint: 1 },
    ],
    drones: [
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 3 },
      { classCode: 2, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
    ],
  },
  missing: {
    ao: { xMin: 24, yMin: 24, xMax: 976, yMax: 616 },
    formation: 1,
    separation: 44,
    targets: [
      { type: 7, x: 165, y: 445, radius: 34, reconQuota: 1, engageQuota: 2, hint: 1 },
      { type: 6, x: 355, y: 225, radius: 115, reconQuota: 2, engageQuota: 2, hint: 2 },
      { type: 4, x: 635, y: 195, radius: 112, reconQuota: 2, engageQuota: 1, hint: 3 }, // Vacated / Absent!
      { type: 1, x: 845, y: 310, radius: 110, reconQuota: 2, engageQuota: 2, hint: 2 },
      { type: 8, x: 525, y: 445, radius: 34, reconQuota: 1, engageQuota: 1, hint: 1 },
      { type: 5, x: 790, y: 495, radius: 32, reconQuota: 1, engageQuota: 1, hint: 1 },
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
      { classCode: 2, capability: 0 },
      { classCode: 3, capability: 0 },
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

// Editable Pre-Launch Configuration State
let cfgState = JSON.parse(JSON.stringify(PRESETS.search));
let selectedCfgTargetIdx = 0;

// 3-Stage Battle Progress State (`'plan' | 'recon' | 'attack'`)
let activeStageView = 'plan';

// Live On-Chain State & Event Bus
let missionView = null;
let eventFeed = [];
let txBusy = false;
let autoRunning = false;
let autoLoopToken = 0;
let hasRecordedAssoc = false;
let animStartMs = 0;
let pulseCommandMs = 0;
const ANIM_DUR_MS = 480;

// Search Pattern Visualization Layers & Per-Rank Tactical Arc Colors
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
  if (errorRadius <= SENSOR_RADIUS) return 'Direct Point Fix';
  if (reconTeamSize >= 3) return `${reconTeamSize}-Drone Split Arcs`;
  if (reconTeamSize === 2) return '2-Drone Split Hemispheres';
  return '1-Drone Inward Spiral';
}

/**
 * Mirrors `configure_and_launch_mission` (`examples/swarm-mesh/src/main.rs` v3.0) in JS
 * so the high-resolution `1000 x 640` canvas previews the exact split search pattern before launch!
 */
function computePreLaunchSearchPlan() {
  const ao = cfgState.ao;
  const targets = cfgState.targets.slice(0, MAX_TARGETS);
  const drones = cfgState.drones.slice(0, MAX_DRONES);
  const baseX = Math.floor((ao.xMin + ao.xMax) / 2);
  const baseY = ao.yMax > ao.yMin + 28 ? ao.yMax - 24 : ao.yMax;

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
  const reconDroneIdsByTarget = targets.map(() => []);

  let repeaterIdx = 0;
  const plannedDrones = drones.map((cd, i) => {
    const cls = clamp(cd.classCode, 1, 4);
    const isValidator = cls === 1;
    const cap = isValidator ? clamp(cd.capability, 1, 3) : 0;
    const canRec = (isValidator && (cap === 1 || cap === 3)) || cls === 3;
    const canEng = (isValidator && (cap === 2 || cap === 3)) || cls === 4;

    if (cls === 2) {
      const rx = clamp(
        baseX + ((repeaterIdx % 2) * 2 - 1) * (cfgState.separation * 2),
        ao.xMin + 24,
        ao.xMax - 24
      );
      const ry = Math.floor((ao.yMin + ao.yMax) / 2);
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

    const [fx, fy] = formationOffsetJs(cfgState.formation, slot, cfgState.separation);
    const startX = clamp(baseX + fx, ao.xMin + 12, ao.xMax - 12);
    const startY = clamp(baseY - Math.abs(Math.round(fy / 2)), ao.yMin + 12, ao.yMax - 12);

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
        const entrySec = rCnt >= 2 ? Math.floor((pd.reconRank * 12) / rCnt) : 0;
        const [sox, soy] = SECTOR_OFFSETS_16[entrySec];
        pd.goalX = clamp(tg.x + (sox * tg.radius) / 100, ao.xMin, ao.xMax);
        pd.goalY = clamp(tg.y + (soy * tg.radius) / 100, ao.yMin, ao.yMax);
      } else if (tg.radius > SENSOR_RADIUS && !pd.canRec && reconCounts[ti] > 0) {
        pd.goalX = clamp(
          tg.x + ((pd.slotInGroup % 3) - 1) * cfgState.separation,
          ao.xMin,
          ao.xMax
        );
        pd.goalY = clamp(tg.y + tg.radius + 32, ao.yMin, ao.yMax);
        pd.isStandoff = true;
      }
    }
  }

  return { plannedDrones, reconCounts, reconDroneIdsByTarget };
}

// ---------------------------------------------------------------------------
// Wargame Priority Target Tactical Icons (Inline SVG + 2D Canvas Primitives)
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

function drawTargetTacticalIcon(ctx, type, cx, cy, r, strokeColor, bgFill, isLocked = false) {
  ctx.save();
  ctx.translate(cx, cy);

  ctx.fillStyle = bgFill;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = isLocked ? 2 * canvasDpr : 1.5 * canvasDpr;

  ctx.beginPath();
  ctx.moveTo(0, -r * 1.18);
  ctx.lineTo(r * 1.18, 0);
  ctx.lineTo(0, r * 1.18);
  ctx.lineTo(-r * 1.18, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (isLocked) {
    const b = r * 1.25;
    const c = r * 0.48;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4 * canvasDpr;
    ctx.beginPath();
    ctx.moveTo(-b, -b + c);
    ctx.lineTo(-b, -b);
    ctx.lineTo(-b + c, -b);
    ctx.moveTo(b - c, -b);
    ctx.lineTo(b, -b);
    ctx.lineTo(b, -b + c);
    ctx.moveTo(-b, b - c);
    ctx.lineTo(-b, b);
    ctx.lineTo(-b + c, b);
    ctx.moveTo(b - c, b);
    ctx.lineTo(b, b);
    ctx.lineTo(b, b - c);
    ctx.stroke();
  }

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

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Formation & On-Chain Binary Encoding / Decoding (`572` Bytes v3.0)
// ---------------------------------------------------------------------------

function formationOffsetJs(formation, slot, sep) {
  const s = clamp(sep, 16, 120);
  if (slot === 0) return [0, 0];
  const side = slot % 2 === 1 ? -1 : 1;
  const rank = Math.floor((slot + 1) / 2);
  if (formation === 1) return [side * rank * s, 0];
  if (formation === 2) {
    const m = slot % 4;
    if (m === 1) return [-s, s];
    if (m === 2) return [s, s];
    if (m === 3) return [0, 2 * s];
    return [0, -s];
  }
  if (formation === 3) return [rank * s, rank * s];
  return [side * rank * s, rank * s];
}

function packConfigBlob() {
  const xMin = clamp(cfgState.ao.xMin, 0, 800);
  const yMin = clamp(cfgState.ao.yMin, 0, 480);
  const xMax = clamp(cfgState.ao.xMax, xMin + 150, COORD_X_MAX);
  const yMax = clamp(cfgState.ao.yMax, yMin + 120, COORD_Y_MAX);
  const drones = cfgState.drones.slice(0, MAX_DRONES);
  const targets = cfgState.targets.slice(0, MAX_TARGETS);

  const header = new Uint8Array(20);
  writeU16BE(header, 0, xMin);
  writeU16BE(header, 2, yMin);
  writeU16BE(header, 4, xMax);
  writeU16BE(header, 6, yMax);
  header[8] = clamp(cfgState.formation, 0, 3);
  writeU16BE(header, 9, clamp(cfgState.separation, 16, 120));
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
    writeU16BE(tBytes, off + 1, clamp(t.x, xMin + 14, xMax - 14));
    writeU16BE(tBytes, off + 3, clamp(t.y, yMin + 14, yMax - 14));
    writeU16BE(tBytes, off + 5, clamp(t.radius, 0, 220));
    tBytes[off + 7] = clamp(t.reconQuota, 1, MAX_DRONES);
    tBytes[off + 8] = clamp(t.engageQuota, 1, MAX_DRONES);
    tBytes[off + 9] = clamp(t.hint, 0, 3);
  });

  return concatBytes(header, dBytes, tBytes);
}

function decodeMissionViewHex(rawHex) {
  const b = hexToBytes(rawHex);
  if (b.length < 572) return null;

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
    });
    pos += 22;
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
    });
    pos += 23;
  }

  return {
    header,
    drones: drones.slice(0, header.droneCount),
    targets: targets.slice(0, header.targetCount),
  };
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
        `[Blk #${blk}] SwarmLaunched(#${mid}) — ${dc} drones launched toward ${tc} target zones across 1000×640 AO`,
        'normal'
      );
    } else if (t0 === TOPIC_SEARCH_PROGRESS && d.length >= 32) {
      const ti = Number(readU64BE(d, 8));
      const pct = Number(readU64BE(d, 16));
      const st = Number(readU64BE(d, 24));
      pushEventItem(
        `[Blk #${blk}] TargetSearchProgress(T${ti + 1}) — ${pct}% error area searched (${TARGET_STATES[st] || st})`,
        'normal'
      );
    } else if (t0 === TOPIC_DRONE_READY && d.length >= 24) {
      const di = Number(readU64BE(d, 8));
      const ti = Number(readU64BE(d, 16));
      pushEventItem(
        `[Blk #${blk}] DroneReadyConfirmed(D${di + 1} -> T${ti + 1}) — Holding for live subnet barrier`,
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
        `⚡ [Blk #${blk}] SwarmCommandIssued(#${mid}) — All ${rdy} live assigned drones ready! (Acquired=0b${acq.toString(2)}, Absent=0b${miss.toString(2)})`,
        'command-issued'
      );
      showCanvasBanner('📡 HFS EVENT: SwarmCommandIssued — Advancing to Stage 3 (Attack & BDA)!');
    } else if (t0 === TOPIC_ACTION_EXECUTED && d.length >= 24) {
      const mid = Number(readU64BE(d, 0));
      const eng = Number(readU64BE(d, 8));
      pushEventItem(
        `✅ [Blk #${blk}] SwarmActionExecuted(#${mid}) — Synchronized execution on ${eng} target(s); commencing Recon BDA sweep!`,
        'executed'
      );
      showCanvasBanner(
        `✅ Synchronized Action Complete (${eng} target${eng === 1 ? '' : 's'}) — Surviving Recon drones running BDA overflight!`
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

async function refreshOnChainState(triggerAnim = false) {
  if (!contractAddr) return;
  try {
    const idRec = await wallet.resolveVerifiedIdentity(rpcUrl).catch(() => null);
    const myId = idRec?.identityAddr || ZERO_ADDR;
    const rawHex = await slxNodeRpc(rpcUrl, 'eth_call', [
      { to: contractAddr, data: encodeAbi('getMissionView(address)', [['address', myId]]) },
      'latest',
    ]);
    const parsed = decodeMissionViewHex(rawHex);
    if (parsed) {
      const prevPhase = missionView?.header?.phase ?? 0;
      const nextPhase = parsed.header.phase;
      const stepChanged =
        missionView?.header?.stepNum !== parsed.header.stepNum || prevPhase !== nextPhase;
      missionView = parsed;
      recordMissionDroneTrail(parsed);

      // Auto-sync 3-Stage Battle Progress view on phase transitions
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
    console.warn('[SwarmMesh v3.0] refresh warning:', err);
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
        label: 'SwarmMesh Coordination Subnet v3.0',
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
    'Updating split sector coverage, sync barrier & Recon BDA pass',
    false
  );
}

async function commenceOnEventLog() {
  return sendMissionTx(
    (myId) => encodeAbi('commenceOnCommandEvent(address)', [['address', myId]]),
    '⚡ Executing Synchronized Action on SwarmCommandIssued…',
    'All listening drones with acquired targets executing simultaneously',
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
      showCanvasBanner('🔬 Recon BDA Overflight Complete — All Targets Assessed!');
      setBattleStageView('attack');
      ensureSwarmHfsAssociatedSerial();
    }
    renderAllUI();
  }
}

async function launchSwarmMission() {
  autoRunning = false;
  autoLoopToken++;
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
    `🚀 Launching ${cfgState.drones.length}-Drone Autonomous Sortie…`,
    `AO [${cfgState.ao.xMin}..${cfgState.ao.xMax}, ${cfgState.ao.yMin}..${cfgState.ao.yMax}] · ${FORMATIONS[cfgState.formation]} · ${cfgState.targets.length} Priority Targets`,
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

  // Compute canonical battle progress from live HFS phase:
  //   phase 0 -> Stage 1 (Plan) active (16% fill)
  //   phase 1 -> Stage 1 done, Stage 2 (Recon) active (50% fill)
  //   phase 2..3 -> Stage 1 & 2 done, Stage 3 (Attack) active (84% fill)
  //   phase 4 -> Stage 1, 2 & 3 done / complete (100% fill)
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

  applyNode('stageBtnPlan', 'stageDotPlan', 'stageSubPlan', '1', planState, `${tCnt}T · ${dCnt}D`, 'plan');
  applyNode(
    'stageBtnRecon',
    'stageDotRecon',
    'stageSubRecon',
    '2',
    reconState,
    phase === 0 ? 'Area Sweep' : `${acqCnt}/${tCnt} Locked`,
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
  cfgState.ao.xMin = clamp(xMinEl.value, 0, 800);
  cfgState.ao.xMax = clamp(
    document.getElementById('inpAoXMax').value,
    cfgState.ao.xMin + 150,
    COORD_X_MAX
  );
  cfgState.ao.yMin = clamp(document.getElementById('inpAoYMin').value, 0, 480);
  cfgState.ao.yMax = clamp(
    document.getElementById('inpAoYMax').value,
    cfgState.ao.yMin + 120,
    COORD_Y_MAX
  );
  cfgState.formation = clamp(document.getElementById('selFormation').value, 0, 3);
  cfgState.separation = clamp(document.getElementById('inpSeparation').value, 16, 120);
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

  document.getElementById('cfgTargetsMount').innerHTML = cfgState.targets
    .map((t, idx) => {
      const assignedIds = prePlan.reconDroneIdsByTarget[idx] || [];
      const patLabel = describeSearchPatternLabel(t.radius, Math.max(1, assignedIds.length));
      const droneListStr = assignedIds.length
        ? assignedIds.map((id) => `D${id + 1}`).join(' + ')
        : 'Fallback';
      return `
      <div class="sm-cfg-card ${idx === selectedCfgTargetIdx ? 'selected' : ''}" data-cfg-tcard="${idx}">
        <div class="sm-cfg-row">
          <span style="display:inline-flex;align-items:center;gap:6px;">
            <span class="sm-ticon-badge">${renderTargetSvgIcon(t.type, '#fcd34d', 16)}</span>
            <strong class="mono">T${idx + 1}</strong>
          </span>
          <select data-t-field="type" data-t-idx="${idx}" style="max-width:146px;">
            ${Object.entries(TARGET_TYPES)
              .map(
                ([k, v]) =>
                  `<option value="${k}" ${Number(k) === t.type ? 'selected' : ''}>${esc(v)}</option>`
              )
              .join('')}
          </select>
          <select data-t-field="hint" data-t-idx="${idx}" style="max-width:106px;" title="Simulated ground reality">
            <option value="0" ${t.hint === 0 ? 'selected' : ''}>Auto Drift</option>
            <option value="1" ${t.hint === 1 ? 'selected' : ''}>Stationary</option>
            <option value="2" ${t.hint === 2 ? 'selected' : ''}>Shifted in R</option>
            <option value="3" ${t.hint === 3 ? 'selected' : ''}>Absent / Moved</option>
          </select>
          ${
            cfgState.targets.length > 1
              ? `<button type="button" class="sm-del-btn" data-del-target="${idx}">✕</button>`
              : ''
          }
        </div>
        <div class="sm-cfg-subgrid">
          <div>
            <span class="sm-mini-lbl">Last X,Y</span>
            <div class="sm-pair-inp">
              <input type="number" data-t-field="x" data-t-idx="${idx}" min="15" max="985" step="5" value="${t.x}" />
              <input type="number" data-t-field="y" data-t-idx="${idx}" min="15" max="625" step="5" value="${t.y}" />
            </div>
          </div>
          <div>
            <span class="sm-mini-lbl">Err Radius</span>
            <input type="number" data-t-field="radius" data-t-idx="${idx}" min="0" max="220" step="5" value="${t.radius}" />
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
        <div class="sm-cfg-row mono" style="font-size:0.58rem;color:#7dd3fc;">
          <span>🌀 ${esc(patLabel)}</span>
          <span style="color:#94a3b8;">Sweep Team: ${esc(droneListStr)}</span>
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
    1: ['Stage 2 · Recon Ingress & Split Sweep', `RECON #${h?.stepNum || 0}`],
    2: ['Stage 3 · SwarmCommandIssued Synchronized!', 'ATTACK SYNC'],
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
    `<span class="sm-legend-chip">⬡ Validator (Recon / Action / Dual)</span>` +
    `<span class="sm-legend-chip">📡 Repeater · 🎭 Decoy · ⚡ Pod</span>` +
    `<span class="sm-legend-chip">◇ 1000×640 Theater · Up to 8 HVTs</span>`;

  const btnLaunch = document.getElementById('btnLaunchSwarm');
  const btnStopAuto = document.getElementById('btnStopAuto');

  btnLaunch.disabled = txBusy && !autoRunning;
  btnLaunch.textContent =
    phase === 1 || phase === 2 || phase === 3 ? '🚀 Relaunch Sortie' : '🚀 Launch Swarm';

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
      `<span class="sm-muted">Stage 1 (Plan): Place up to 8 HVTs on 1000×640 grid &amp; click Launch</span>`;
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
        ? 'Stage 2 (Recon): Split-sector search & barrier sync in progress…'
        : phase === 2
        ? 'Stage 3 (Attack): SwarmCommandIssued emitted — executing synchronized action…'
        : phase === 3
        ? 'Stage 3 (Attack): Surviving Recon drones capturing post-action BDA…'
        : phase === 4
        ? 'Stage 3 (Attack): Recon BDA & HFS event logs complete!'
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
    tMount.innerHTML = `<div class="sm-cfg-card" style="color:#94a3b8;">Click <strong>🚀 Launch Swarm</strong> in <strong>Plan</strong> to begin autonomous formation ingress and multi-drone split-sector Recon across the 1000×640 AO.</div>`;
    dMount.innerHTML = '';
    return;
  }

  const acqCnt = missionView.targets.filter(
    (t) => t.state === 3 || t.state === 5 || t.state === 6
  ).length;
  document.getElementById('lblTargetsSummary').textContent =
    `${acqCnt}/${missionView.targets.length} identified`;

  tMount.innerHTML = missionView.targets
    .map((t) => {
      const tName = TARGET_TYPES[t.targetType] || 'Target';
      const stName = TARGET_STATES[t.state] || 'Pending';
      const isFound =
        (t.state === 3 || t.state === 5 || t.state === 6) && t.identifiedX <= COORD_X_MAX;
      const locStr = isFound
        ? `Locked (${t.identifiedX}, ${t.identifiedY})`
        : `Last Known (${t.lkX}, ${t.lkY}) ± R${t.errorRadius}`;
      const stColor = isFound ? '#34d399' : t.state === 4 ? '#fcd34d' : '#7dd3fc';
      const assignedRecons = missionView.drones.filter(
        (d) =>
          d.assignedTarget === t.idx &&
          ((d.isValidator && (d.capability === 1 || d.capability === 3)) || d.classCode === 3)
      ).length;
      const patLabel = describeSearchPatternLabel(t.errorRadius, Math.max(1, assignedRecons));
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
          <div class="sm-cfg-row mono" style="font-size:0.59rem;color:#94a3b8;">
            <span>${esc(locStr)}</span>
            <span style="color:#7dd3fc;">🌀 ${esc(patLabel)}</span>
          </div>
          <div class="sm-cfg-row mono" style="font-size:0.59rem;color:#94a3b8;">
            <span>16-Sector Radar Coverage</span>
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
      const tgtTag = d.assignedTarget < MAX_TARGETS ? `T${d.assignedTarget + 1}` : 'AO Mesh';
      let stText = DRONE_STATUS_LABELS[d.status] || 'Active';
      if (d.status === 2 && d.reconTeamSize >= 2) {
        stText = `Split Sector Arc ${d.reconRank + 1}/${d.reconTeamSize}`;
      }
      const [pillText, pillCls] = DRONE_STATUS_PILLS[d.status] || ['ACTIVE', 'sm-pill-cyan'];
      const dimmed = !d.connected || d.status === 7;
      return `
        <div class="sm-cfg-card" style="${dimmed ? 'opacity:0.62;' : ''}">
          <div class="sm-cfg-row">
            <span><strong class="mono">D${d.idx + 1}</strong> · ${esc(roleTag)} &rarr; <strong>${tgtTag}</strong></span>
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

function buildReconScopeSvg(t) {
  const grade = t.bdaGrade || 0;
  const dmg = clamp(t.bdaDamagePct, 0, 100);
  const meta = BDA_GRADES[grade] || BDA_GRADES[0];
  const shortCode = TARGET_SHORT_CODES[t.targetType] || 'TARGET';
  const assessorLabel =
    t.bdaAssessorDrone < MAX_DRONES ? `RECON D${t.bdaAssessorDrone + 1}` : 'NO RECON';

  let overlayMarkup = '';
  if (grade === 4) {
    overlayMarkup = `
      <circle cx="63" cy="36" r="19" fill="none" stroke="rgba(245,158,11,0.45)" stroke-width="1.2" stroke-dasharray="3 3"/>
      <text x="63" y="38" text-anchor="middle" fill="#fcd34d" font-size="7.5" font-family="JetBrains Mono, monospace" font-weight="700">VACATED ZONE</text>`;
  } else if (grade === 5) {
    overlayMarkup = `
      <text x="63" y="38" text-anchor="middle" fill="#fda4af" font-size="7.5" font-family="JetBrains Mono, monospace" font-weight="700">NO RECON FEED</text>`;
  } else {
    const iconStroke = grade === 3 ? '#6ee7b7' : grade === 2 ? '#fcd34d' : '#7dd3fc';
    const ringR1 = Math.round(9 + (dmg / 100) * 12);
    const ringR2 = Math.round(5 + (dmg / 100) * 7);
    overlayMarkup = `
      <g transform="translate(45, 18) scale(1.5)" opacity="${grade === 3 ? '0.68' : '0.92'}">
        ${getTargetSvgPaths(t.targetType, iconStroke)}
      </g>
      ${
        dmg > 0
          ? `<circle cx="63" cy="36" r="${ringR1}" fill="rgba(16,185,129,0.08)" stroke="${meta.color}" stroke-width="1.3" stroke-dasharray="4 2"/>
             <circle cx="63" cy="36" r="${ringR2}" fill="rgba(251,191,36,0.16)" stroke="${meta.color}" stroke-width="1.1"/>`
          : ''
      }
      ${
        grade === 3
          ? `<path d="M47 22l32 28M79 22L47 50" stroke="#10b981" stroke-width="1.7" stroke-linecap="round" opacity="0.88"/>`
          : grade === 2
          ? `<path d="M51 25l24 22" stroke="#f59e0b" stroke-width="1.6" stroke-linecap="round" opacity="0.85"/>`
          : ''
      }`;
  }

  return `
    <svg width="126" height="76" viewBox="0 0 126 76" xmlns="http://www.w3.org/2000/svg" aria-label="Recon BDA Scope">
      <rect width="126" height="76" fill="#020a13"/>
      <path d="M0 19h126M0 38h126M0 57h126M31 0v76M63 0v76M95 0v76" stroke="rgba(56,189,248,0.11)" stroke-width="0.8"/>
      <path d="M8 15V8h7M118 15V8h-7M8 61v7h7M118 61v7h-7" fill="none" stroke="rgba(56,189,248,0.55)" stroke-width="1.2"/>
      <path d="M57 36h-8M77 36h-8M63 30v-7M63 49v-7" stroke="rgba(148,163,184,0.38)" stroke-width="0.9"/>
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
    mount.innerHTML = `<div class="sm-cfg-card" style="color:#94a3b8;">Once all Recon drones synchronize on <code>SwarmCommandIssued</code>, this section renders graphical EO/SAR Battle Damage Assessments captured by surviving Recon units.</div>`;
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
      </div>
    </div>`;

  const cardsHtml = targets
    .map((t) => {
      const tName = TARGET_TYPES[t.targetType] || 'Target';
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
      const fixStr =
        t.identifiedX <= COORD_X_MAX
          ? `Fix (${t.identifiedX},${t.identifiedY})`
          : `Area (${t.lkX},${t.lkY})`;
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
            <div class="sm-cfg-row mono" style="font-size:0.58rem;color:#94a3b8;">
              <span>Action Units: ${t.hitsApplied}</span>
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
  canvasDpr = Math.min(2, window.devicePixelRatio || 1);
  const nextW = Math.round(rect.width * canvasDpr);
  const nextH = Math.round(rect.height * canvasDpr);
  if (canvas.width !== nextW || canvas.height !== nextH) {
    canvas.width = nextW;
    canvas.height = nextH;
  }
}

/**
 * Edge-to-edge widescreen coordinate mapping (`[0..1000] x [0..640]`) filling the entire left column!
 */
function getArenaTransform(canvas) {
  const padX = Math.round(14 * canvasDpr);
  const padY = Math.round(14 * canvasDpr);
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
    const outerStart = Math.floor((r * 12) / k);
    const outerEnd = r + 1 < k ? Math.floor(((r + 1) * 12) / k) : 12;
    const innerStart = 12 + Math.floor((r * 4) / k);
    const innerEnd = r + 1 < k ? 12 + Math.floor(((r + 1) * 4) / k) : 16;

    const sectorSeq = [];
    for (let s = outerStart; s < outerEnd; s++) sectorSeq.push(s);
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

    // High-Resolution Dual-Density Coordinate Grid (25-unit micro-grid + 100-unit major grid + rulers)
    ctx.lineWidth = 1 * dpr;
    for (let gx = 0; gx <= COORD_X_MAX; gx += 25) {
      const isMajor = gx % 100 === 0;
      const [px0, py0] = tf.toPx(gx, 0);
      const [px1, py1] = tf.toPx(gx, COORD_Y_MAX);
      ctx.strokeStyle = isMajor ? 'rgba(56, 189, 248, 0.11)' : 'rgba(148, 163, 184, 0.035)';
      ctx.beginPath();
      ctx.moveTo(px0, py0);
      ctx.lineTo(px1, py1);
      ctx.stroke();
    }
    for (let gy = 0; gy <= COORD_Y_MAX; gy += 25) {
      const isMajor = gy % 100 === 0;
      const [px0, py0] = tf.toPx(0, gy);
      const [px1, py1] = tf.toPx(COORD_X_MAX, gy);
      ctx.strokeStyle = isMajor ? 'rgba(56, 189, 248, 0.11)' : 'rgba(148, 163, 184, 0.035)';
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

    // 1. Maximised High-Resolution Area of Operations (AO) Boundary Box + Coordinate Ruler Ticks
    const [ax0, ay0] = tf.toPx(ao.xMin, ao.yMin);
    const [ax1, ay1] = tf.toPx(ao.xMax, ao.yMax);
    ctx.save();
    ctx.fillStyle = 'rgba(14, 165, 233, 0.038)';
    ctx.fillRect(ax0, ay0, ax1 - ax0, ay1 - ay0);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.68)';
    ctx.lineWidth = 1.8 * dpr;
    ctx.setLineDash([7 * dpr, 5 * dpr]);
    ctx.strokeRect(ax0, ay0, ax1 - ax0, ay1 - ay0);
    ctx.restore();

    // Subtle 100-unit coordinate ruler numbers inside AO perimeter
    ctx.fillStyle = 'rgba(148, 163, 184, 0.42)';
    ctx.font = `600 ${Math.round(8.5 * dpr)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    for (let rx = 100; rx < COORD_X_MAX; rx += 100) {
      if (rx > ao.xMin + 95 && rx < ao.xMax - 30) {
        const [rpx] = tf.toPx(rx, ao.yMin);
        ctx.fillText(String(rx), rpx, ay0 + 11 * dpr);
      }
    }
    ctx.textAlign = 'left';
    for (let ry = 100; ry < COORD_Y_MAX; ry += 100) {
      if (ry > ao.yMin + 24 && ry < ao.yMax - 24) {
        const [, rpy] = tf.toPx(ao.xMin, ry);
        ctx.fillText(String(ry), ax0 + 5 * dpr, rpy + 3 * dpr);
      }
    }

    ctx.fillStyle = 'rgba(56, 189, 248, 0.88)';
    ctx.font = `700 ${Math.round(10 * dpr)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(
      `AO [${ao.xMin}..${ao.xMax} × ${ao.yMin}..${ao.yMax}]`,
      ax0 + 6 * dpr,
      ay0 + 13 * dpr
    );

    // 2. Draw Up to 8 Targets, 16-Wedge Polar Search Grid, Split-Spiral Search Paths & Tactical HVT Icons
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
          bdaGrade: 0,
          bdaDamagePct: 0,
        }));

    for (const tg of drawTargets) {
      const [cx, cy] = tf.toPx(tg.lkX, tg.lkY);
      const rxPx = Math.max(8 * dpr, tg.errorRadius * tf.scaleX);
      const ryPx = Math.max(8 * dpr, tg.errorRadius * tf.scaleY);
      const isIdentified =
        (tg.state === 3 || tg.state === 5 || tg.state === 6) && tg.identifiedX <= COORD_X_MAX;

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

      if (tg.errorRadius > 0) {
        if (patternOverlay.wedges && tg.errorRadius > SENSOR_RADIUS) {
          const rxInner = rxPx * 0.5;
          const ryInner = ryPx * 0.5;

          // 12 outer 30-degree annular wedges (`0..11`) mapped cleanly onto widescreen ellipse
          for (let s = 0; s < 12; s++) {
            const ownerRank = Math.min(teamSize - 1, Math.floor((s * teamSize) / 12));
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
                ? 'rgba(16, 185, 129, 0.20)'
                : pal.fill
              : pal.tint;
            ctx.fill();
            ctx.strokeStyle = swept
              ? 'rgba(56, 189, 248, 0.34)'
              : 'rgba(245, 158, 11, 0.16)';
            ctx.lineWidth = 0.9 * dpr;
            ctx.stroke();
            ctx.restore();
          }

          // 4 inner 90-degree core quadrants (`12..15`: NE, NW, SW, SE)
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
                ? 'rgba(16, 185, 129, 0.22)'
                : pal.fill
              : pal.tint;
            ctx.fill();
            ctx.strokeStyle = swept
              ? 'rgba(56, 189, 248, 0.34)'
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
              const bSec = Math.floor((r * 12) / teamSize);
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
            ? 'rgba(16, 185, 129, 0.09)'
            : tg.state === 4
            ? 'rgba(148, 163, 184, 0.07)'
            : 'rgba(245, 158, 11, 0.08)';
          ctx.fill();
          ctx.restore();
        }

        // Outer error-radius perimeter ring
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(cx, cy, rxPx, ryPx, 0, 0, Math.PI * 2);
        ctx.strokeStyle = isIdentified
          ? 'rgba(16, 185, 129, 0.68)'
          : !liveActive && tg.idx === selectedCfgTargetIdx
          ? '#38bdf8'
          : 'rgba(245, 158, 11, 0.56)';
        ctx.setLineDash([5 * dpr, 4 * dpr]);
        ctx.lineWidth = 1.6 * dpr;
        ctx.stroke();
        ctx.restore();

        // Planned Split-Arc / Inward-Spiral Search Pattern Trajectory (`patternOverlay.paths`)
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
                ctx.globalAlpha = 0.24;
                ctx.lineWidth = 1.25 * dpr;
              } else {
                ctx.globalAlpha = 0.86;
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

        // 16 polar sector checkpoint nodes
        if (tg.errorRadius > SENSOR_RADIUS && (patternOverlay.wedges || patternOverlay.paths)) {
          for (let s = 0; s < 16; s++) {
            const [sox, soy] = SECTOR_OFFSETS_16[s];
            const sx = clamp(tg.lkX + (sox * tg.errorRadius) / 100, ao.xMin, ao.xMax);
            const sy = clamp(tg.lkY + (soy * tg.errorRadius) / 100, ao.yMin, ao.yMax);
            const [spx, spy] = tf.toPx(sx, sy);
            const swept = (tg.sectorMask & (1 << s)) !== 0;
            const ownerRank =
              s < 12
                ? Math.min(teamSize - 1, Math.floor((s * teamSize) / 12))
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
        const [ix, iy] = tf.toPx(tg.identifiedX, tg.identifiedY);
        if (Math.hypot(ix - cx, iy - cy) > 4 * dpr) {
          ctx.save();
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
          ctx.lineWidth = 1.2 * dpr;
          ctx.beginPath();
          ctx.arc(cx, cy, 4 * dpr, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([3 * dpr, 3 * dpr]);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(ix, iy);
          ctx.stroke();
          ctx.restore();
        }

        const iconColor =
          tg.state === 6
            ? BDA_GRADES[tg.bdaGrade]?.color || '#10b981'
            : tg.state === 5
            ? '#38bdf8'
            : '#fb7185';
        const iconBg =
          tg.state === 6
            ? 'rgba(6, 78, 59, 0.85)'
            : tg.state === 5
            ? 'rgba(14, 32, 54, 0.9)'
            : 'rgba(127, 29, 29, 0.85)';
        drawTargetTacticalIcon(ctx, tg.targetType, ix, iy, 11.5 * dpr, iconColor, iconBg, true);

        if (tg.state === 6 && tg.bdaGrade > 0) {
          const bdaLbl =
            tg.bdaGrade === 3
              ? `NEUTRALIZED ${tg.bdaDamagePct}%`
              : tg.bdaGrade === 2
              ? `CRITICAL ${tg.bdaDamagePct}%`
              : `DMG ${tg.bdaDamagePct}%`;
          ctx.fillStyle = iconColor;
          ctx.font = `700 ${Math.round(9 * dpr)}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          ctx.fillText(bdaLbl, ix, iy + 22 * dpr);
        }
      } else {
        const ghostColor = tg.state === 4 ? '#94a3b8' : '#fcd34d';
        const ghostBg =
          !liveActive && tg.idx === selectedCfgTargetIdx
            ? 'rgba(14, 116, 144, 0.65)'
            : 'rgba(30, 27, 18, 0.78)';
        drawTargetTacticalIcon(ctx, tg.targetType, cx, cy, 10.5 * dpr, ghostColor, ghostBg, false);
      }

      const tTitle = TARGET_SHORT_CODES[tg.targetType] || 'HVT';
      const patShort =
        tg.errorRadius <= SENSOR_RADIUS
          ? 'POINT FIX'
          : teamSize >= 2
          ? `${teamSize}-WAY SPLIT`
          : 'SPIRAL';
      const statusSuffix = !liveActive
        ? `R=${tg.errorRadius} · ${patShort}`
        : tg.state === 3
        ? 'LOCKED'
        : tg.state === 5
        ? 'BDA QUEUED'
        : tg.state === 6
        ? `BDA ${tg.bdaDamagePct}%`
        : tg.state === 4
        ? '100% ABSENT'
        : `${tg.searchedPct}% · ${patShort}`;
      ctx.fillStyle = '#f8fafc';
      ctx.font = `700 ${Math.round(9.5 * dpr)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(
        `T${tg.idx + 1} ${tTitle} [${statusSuffix}]`,
        cx,
        cy - Math.max(ryPx, 15 * dpr) - 6 * dpr
      );
    }

    // 3. Build Drone Coordinates (Live On-Chain OR Pre-Launch Planned Formation & Ingress Preview)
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
          ix: pd.startX,
          iy: pd.startY,
          px,
          py,
          gx,
          gy,
        };
      });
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

    // Live Flown Flight Breadcrumb Trails & Sensor Swath Ribbons (`patternOverlay.trails`)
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

    // Synchronized `SwarmCommandIssued` radial event wave animation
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

    // 5. Draw Each Drone (+ Rotating Recon Sensor Sweep Wedge & Post-Action BDA Scan Beam)
    for (const d of drawDrones) {
      if (d.status === 7) {
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.48)';
        ctx.lineWidth = 1.4 * dpr;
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
      } else if (liveActive && Math.hypot(d.gx - d.px, d.gy - d.py) > 6 * dpr) {
        ctx.save();
        ctx.strokeStyle =
          d.status === 4 ? 'rgba(52, 211, 153, 0.55)' : 'rgba(56, 189, 248, 0.34)';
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
          const vx = d.px + Math.cos(ang) * 8.5 * dpr;
          const vy = d.py + Math.sin(ang) * 8.5 * dpr;
          if (k === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
      } else if (d.classCode === 4) {
        ctx.moveTo(d.px, d.py - 8.5 * dpr);
        ctx.lineTo(d.px + 7.5 * dpr, d.py + 6.5 * dpr);
        ctx.lineTo(d.px - 7.5 * dpr, d.py + 6.5 * dpr);
        ctx.closePath();
      } else {
        ctx.arc(d.px, d.py, 7.5 * dpr, 0, Math.PI * 2);
      }
      ctx.fill();

      const isReadyOrBda = d.status === 4 || d.status === 5 || d.status === 8 || d.status === 9;
      ctx.strokeStyle = isReadyOrBda ? '#fde047' : '#0f172a';
      ctx.lineWidth = (isReadyOrBda ? 2.2 : 1.3) * dpr;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = `700 ${Math.round(8.5 * dpr)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(`D${d.idx + 1}`, d.px, d.py + 3 * dpr);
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

  // 3-Stage Battle Progress Stepper nodes (`Plan`, `Recon`, `Attack`)
  document.querySelectorAll('[data-stage]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const stage = btn.getAttribute('data-stage');
      setBattleStageView(stage);
    });
  });

  // Search Pattern Overlay layer toggles (`wedges`, `paths`, `trails`)
  document.getElementById('patternToggleHud')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-pat-toggle]');
    if (!btn) return;
    const key = btn.getAttribute('data-pat-toggle');
    if (key in patternOverlay) {
      patternOverlay[key] = !patternOverlay[key];
      btn.classList.toggle('active', patternOverlay[key]);
    }
  });

  // Preset buttons
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-preset');
      if (PRESETS[key]) {
        autoRunning = false;
        autoLoopToken++;
        resetDroneTrails();
        cfgState = JSON.parse(JSON.stringify(PRESETS[key]));
        selectedCfgTargetIdx = 0;
        if (missionView) missionView.header.phase = 0;
        activeStageView = 'plan';
        renderConfiguratorInputs();
        renderAllUI();
      }
    });
  });

  // AO & Formation inputs
  ['inpAoXMin', 'inpAoXMax', 'inpAoYMin', 'inpAoYMax', 'selFormation', 'inpSeparation'].forEach(
    (id) => {
      document.getElementById(id)?.addEventListener('change', () => {
        syncInputsIntoCfg();
        renderConfiguratorInputs();
        renderAllUI();
      });
    }
  );

  // Add target (up to 8 targets across the 1000x640 theater!)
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
    const col = n % 4;
    const row = Math.floor(n / 4);
    cfgState.targets.push({
      type: nextType,
      x: clamp(160 + col * 225, cfgState.ao.xMin + 30, cfgState.ao.xMax - 30),
      y: clamp(190 + row * 210, cfgState.ao.yMin + 30, cfgState.ao.yMax - 30),
      radius: 110,
      reconQuota: 2,
      engageQuota: 1,
      hint: 0,
    });
    selectedCfgTargetIdx = cfgState.targets.length - 1;
    if (missionView) missionView.header.phase = 0;
    renderConfiguratorInputs();
    renderAllUI();
  });

  // Add drone (up to 16 drones)
  document.getElementById('btnAddDrone')?.addEventListener('click', () => {
    if (cfgState.drones.length >= MAX_DRONES) return;
    cfgState.drones.push({ classCode: 1, capability: 3 });
    renderConfiguratorInputs();
    renderAllUI();
  });

  // Target list changes & selection
  document.getElementById('cfgTargetsMount')?.addEventListener('click', (ev) => {
    const delBtn = ev.target.closest('[data-del-target]');
    if (delBtn) {
      const idx = Number(delBtn.getAttribute('data-del-target'));
      if (cfgState.targets.length > 1) {
        cfgState.targets.splice(idx, 1);
        selectedCfgTargetIdx = Math.min(selectedCfgTargetIdx, cfgState.targets.length - 1);
        if (missionView) missionView.header.phase = 0;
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
      cfgState.targets[idx][field] = Number(inp.value);
      if (missionView) missionView.header.phase = 0;
      renderConfiguratorInputs();
      renderAllUI();
    }
  });

  // Drone list changes & delete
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

  // Click canvas while in Plan (or after completion) to reposition selected Intel Target's `(X, Y)` on 1000x640 grid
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
      tgt.x = clamp(cx, cfgState.ao.xMin + 16, cfgState.ao.xMax - 16);
      tgt.y = clamp(cy, cfgState.ao.yMin + 16, cfgState.ao.yMax - 16);
      if (missionView) missionView.header.phase = 0;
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
    subtitle: 'High-Res 1000×640 Swarm Subnet, Split Recon & BDA HFS',
    rpcUrlFn: () => rpcUrl,
    getContractAddr: () => contractAddr || '',
    getContractLabel: () => 'SwarmMesh',
    onWalletSwitch: () => refreshOnChainState(true),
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
    '0xdaf3bb37974a791e870189591e1cd684915c9f55';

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
