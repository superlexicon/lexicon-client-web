/**
 * SWARMMESH v2.1 (`app-sources/swarm-mesh/app.js`)
 *
 * Configurable 1–12 Drone Subnet Coordination, Formation Ingress, Multi-Drone Split Error-Radius
 * Search, Event-Driven Barrier Synchronization & Graphical Post-Action Recon BDA UI
 * powered on-chain by `swarm_mesh.wasm` v2.1.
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

// Expanded 8-Class Wargame Priority Target Catalog (1..=8)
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

// Exact 16 polar sector points matching `SECTOR_OFFSETS_16` in `examples/swarm-mesh/src/main.rs` v2.1:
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

const PRESETS = {
  exact: {
    ao: { xMin: 6, yMin: 6, xMax: 94, yMax: 94 },
    formation: 0,
    separation: 5,
    targets: [
      { type: 1, x: 28, y: 58, radius: 4, reconQuota: 1, engageQuota: 2, hint: 1 },
      { type: 2, x: 54, y: 30, radius: 4, reconQuota: 1, engageQuota: 1, hint: 1 },
      { type: 5, x: 76, y: 50, radius: 4, reconQuota: 1, engageQuota: 1, hint: 1 },
    ],
    drones: [
      { classCode: 1, capability: 1 }, // Validator: Recon-Only
      { classCode: 1, capability: 3 }, // Validator: Recon + Action
      { classCode: 1, capability: 3 }, // Validator: Recon + Action
      { classCode: 1, capability: 2 }, // Validator: Action-Only
      { classCode: 2, capability: 0 }, // Non-Validator: Repeater
      { classCode: 4, capability: 0 }, // Non-Validator: Single-Use Pod
      { classCode: 4, capability: 0 }, // Non-Validator: Single-Use Pod
    ],
  },
  search: {
    ao: { xMin: 6, yMin: 6, xMax: 94, yMax: 94 },
    formation: 2,
    separation: 6,
    targets: [
      { type: 1, x: 28, y: 46, radius: 18, reconQuota: 2, engageQuota: 2, hint: 2 },
      { type: 3, x: 72, y: 38, radius: 16, reconQuota: 2, engageQuota: 2, hint: 2 },
    ],
    drones: [
      { classCode: 1, capability: 1 }, // D1 Recon-Only -> T1 East Arc
      { classCode: 1, capability: 3 }, // D2 Recon+Action -> T1 West Arc
      { classCode: 1, capability: 1 }, // D3 Recon-Only -> T2 East Arc
      { classCode: 1, capability: 3 }, // D4 Recon+Action -> T2 West Arc
      { classCode: 2, capability: 0 }, // D5 Repeater (AO Mesh)
      { classCode: 3, capability: 0 }, // D6 Decoy
      { classCode: 4, capability: 0 }, // D7 Single-Use Pod (Standoff -> Action)
      { classCode: 4, capability: 0 }, // D8 Single-Use Pod (Standoff -> Action)
    ],
  },
  missing: {
    ao: { xMin: 8, yMin: 8, xMax: 92, yMax: 92 },
    formation: 1,
    separation: 6,
    targets: [
      { type: 7, x: 24, y: 54, radius: 5, reconQuota: 1, engageQuota: 2, hint: 1 },
      { type: 6, x: 52, y: 34, radius: 16, reconQuota: 2, engageQuota: 2, hint: 2 },
      { type: 4, x: 77, y: 52, radius: 15, reconQuota: 2, engageQuota: 1, hint: 3 }, // Vacated / Absent!
    ],
    drones: [
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 1 },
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

// Live On-Chain State & Event Bus
let missionView = null;
let eventFeed = [];
let txBusy = false;
let autoRunning = false;
let autoLoopToken = 0;
let hasRecordedAssoc = false;
let animStartMs = 0;
let pulseCommandMs = 0;
const ANIM_DUR_MS = 500;

// Search Pattern Visualization Layers & Per-Rank Tactical Arc Colors
const RECON_ARC_PALETTE = [
  {
    stroke: '#38bdf8',
    fill: 'rgba(56, 189, 248, 0.24)',
    tint: 'rgba(56, 189, 248, 0.06)',
    swath: 'rgba(56, 189, 248, 0.075)',
  }, // Arc A (Sky Cyan)
  {
    stroke: '#34d399',
    fill: 'rgba(52, 211, 153, 0.24)',
    tint: 'rgba(52, 211, 153, 0.06)',
    swath: 'rgba(52, 211, 153, 0.075)',
  }, // Arc B (Emerald Mint)
  {
    stroke: '#e879f9',
    fill: 'rgba(232, 121, 249, 0.24)',
    tint: 'rgba(232, 121, 249, 0.06)',
    swath: 'rgba(232, 121, 249, 0.075)',
  }, // Arc C (Magenta)
  {
    stroke: '#fbbf24',
    fill: 'rgba(251, 191, 36, 0.24)',
    tint: 'rgba(251, 191, 36, 0.06)',
    swath: 'rgba(251, 191, 36, 0.075)',
  }, // Arc D (Amber)
];

const patternOverlay = {
  wedges: true,
  paths: true,
  trails: true,
};

let droneTrails = { missionId: -1, lastStep: -1, byDrone: {} };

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
      if (list.length > 48) list.shift();
    }
  }
}

function describeSearchPatternLabel(errorRadius, reconTeamSize) {
  if (errorRadius <= 6) return 'Direct Point Fix';
  if (reconTeamSize >= 3) return `${reconTeamSize}-Drone Split Arcs`;
  if (reconTeamSize === 2) return '2-Drone Split Hemispheres';
  return '1-Drone Inward Spiral';
}

/**
 * Mirrors `configure_and_launch_mission` (`examples/swarm-mesh/src/main.rs`) in JS
 * so the tactical canvas previews the exact multi-drone split search pattern before launch!
 */
function computePreLaunchSearchPlan() {
  const ao = cfgState.ao;
  const targets = cfgState.targets.slice(0, 4);
  const drones = cfgState.drones.slice(0, 12);
  const baseX = Math.floor((ao.xMin + ao.xMax) / 2);
  const baseY = Math.max(ao.yMin + 4, ao.yMax - 4);

  const orderedTargets = targets.map((_, idx) => idx);
  orderedTargets.sort((a, b) => {
    const da = (targets[a].x - baseX) ** 2 + (targets[a].y - baseY) ** 2;
    const db = (targets[b].x - baseX) ** 2 + (targets[b].y - baseY) ** 2;
    return da - db;
  });

  const remRecon = targets.map((t) => clamp(t.reconQuota, 1, 12));
  const remEngage = targets.map((t) => clamp(t.engageQuota, 1, 12));
  const groupCounts = targets.map(() => 0);
  const reconCounts = targets.map(() => 0);
  const reconDroneIdsByTarget = targets.map(() => []);

  let repeaterIdx = 0;
  const plannedDrones = drones.map((cd, i) => {
    const cls = clamp(cd.classCode, 1, 4);
    const isValidator = cls === 1;
    const cap = isValidator ? clamp(cd.capability, 1, 3) : 0;
    const canRec = isValidator && (cap === 1 || cap === 3);
    const canEng = (isValidator && (cap === 2 || cap === 3)) || cls === 4;

    if (cls === 2) {
      const rx = clamp(
        baseX + ((repeaterIdx % 2) * 2 - 1) * (cfgState.separation * 2),
        ao.xMin + 3,
        ao.xMax - 3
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
    const startX = clamp(baseX + fx, ao.xMin + 2, ao.xMax - 2);
    const startY = clamp(baseY - Math.abs(Math.round(fy / 2)), ao.yMin + 2, ao.yMax - 2);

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

  // Second pass: stamp `reconTeamSize`, split entry sector goals, and standoff loiter points
  for (const pd of plannedDrones) {
    const ti = pd.assignedTarget;
    if (ti < targets.length) {
      const tg = targets[ti];
      const rCnt = Math.max(1, reconCounts[ti]);
      pd.reconTeamSize = rCnt;
      if (tg.radius > 6 && pd.canRec) {
        const entrySec = rCnt >= 2 ? Math.floor((pd.reconRank * 12) / rCnt) : 0;
        const [sox, soy] = SECTOR_OFFSETS_16[entrySec];
        pd.goalX = clamp(tg.x + (sox * tg.radius) / 100, ao.xMin, ao.xMax);
        pd.goalY = clamp(tg.y + (soy * tg.radius) / 100, ao.yMin, ao.yMax);
      } else if (tg.radius > 6 && !pd.canRec && reconCounts[ti] > 0) {
        pd.goalX = clamp(
          tg.x + ((pd.slotInGroup % 3) - 1) * cfgState.separation,
          ao.xMin,
          ao.xMax
        );
        pd.goalY = clamp(tg.y + tg.radius + 4, ao.yMin, ao.yMax);
        pd.isStandoff = true;
      }
    }
  }

  return { plannedDrones, reconCounts, reconDroneIdsByTarget };
}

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

// ---------------------------------------------------------------------------
// Wargame Priority Target Tactical Icons (Inline SVG + 2D Canvas Primitives)
// ---------------------------------------------------------------------------

/**
 * Returns clean vector SVG inner primitives in a `24x24` coordinate box for each of the 8 target classes.
 */
function getTargetSvgPaths(type, stroke = '#fcd34d') {
  const s = esc(stroke);
  switch (Number(type)) {
    case 1: // SAM Radar Array (parabolic radar dish + mast + scan wave)
      return `
        <path d="M5 19h14M12 19v-6" stroke="${s}" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M6.5 9.5a7.5 7.5 0 0 0 11 0L12 13.5Z" fill="rgba(245,158,11,0.18)" stroke="${s}" stroke-width="1.7" stroke-linejoin="round"/>
        <path d="M12 9.5l3.5-4.5M9.5 4.8a6.5 6.5 0 0 1 7.2 1.8" fill="none" stroke="${s}" stroke-width="1.5" stroke-linecap="round"/>`;
    case 2: // Mobile C2 Command (NATO HQ box + command pennant + dual antennas)
      return `
        <rect x="4.5" y="9" width="15" height="9.5" rx="1.5" fill="rgba(56,189,248,0.16)" stroke="${s}" stroke-width="1.7"/>
        <path d="M7 9V4.5l6 2.2-6 2.1M17 9V5.2" fill="none" stroke="${s}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M4.5 13.8h15M12 9v9.5" stroke="${s}" stroke-width="1.2" opacity="0.8"/>`;
    case 3: // TEL Mobile Launcher (wheeled chassis + elevated canister tubes)
      return `
        <path d="M3.5 17.5h17" stroke="${s}" stroke-width="1.8" stroke-linecap="round"/>
        <circle cx="7" cy="19" r="1.7" fill="${s}"/><circle cx="12" cy="19" r="1.7" fill="${s}"/><circle cx="17" cy="19" r="1.7" fill="${s}"/>
        <path d="M6 15.5l9.5-9.5 3 3-9.5 9.5Z" fill="rgba(245,158,11,0.2)" stroke="${s}" stroke-width="1.6" stroke-linejoin="round"/>`;
    case 4: // EW Jammer System (emitter mast + bilateral RF interference arcs)
      return `
        <path d="M8.5 19.5L12 8l3.5 11.5M9.5 16h5" fill="none" stroke="${s}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="12" cy="6.5" r="1.6" fill="${s}"/>
        <path d="M6.8 4.5a5.5 5.5 0 0 0 0 7M17.2 4.5a5.5 5.5 0 0 1 0 7M4.2 3a8.5 8.5 0 0 0 0 10M19.8 3a8.5 8.5 0 0 1 0 10" fill="none" stroke="${s}" stroke-width="1.4" stroke-linecap="round"/>`;
    case 5: // Fuel & Supply Depot (twin storage silos + transfer pipe)
      return `
        <rect x="4" y="8" width="6.8" height="11" rx="2" fill="rgba(245,158,11,0.18)" stroke="${s}" stroke-width="1.6"/>
        <rect x="13.2" y="8" width="6.8" height="11" rx="2" fill="rgba(245,158,11,0.18)" stroke="${s}" stroke-width="1.6"/>
        <path d="M10.8 11.5h2.4M4 13.5h6.8M13.2 13.5H20" stroke="${s}" stroke-width="1.4"/>`;
    case 6: // Armored Column (NATO armor track lozenge + turret barrel)
      return `
        <rect x="3.5" y="10.5" width="17" height="7.5" rx="3.75" fill="rgba(245,158,11,0.18)" stroke="${s}" stroke-width="1.8"/>
        <path d="M8.5 10.5l1.5-3.5h4.5l1.2 3.5M14.5 8.5h6" fill="none" stroke="${s}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`;
    case 7: // Hardened Bunker (reinforced casemate dome + observation aperture)
      return `
        <path d="M3 19h18M4.5 19l2.2-8.5c1-2.5 9.6-2.5 10.6 0L19.5 19" fill="rgba(148,163,184,0.22)" stroke="${s}" stroke-width="1.8" stroke-linejoin="round"/>
        <rect x="8.5" y="12.5" width="7" height="2.4" rx="0.8" fill="${s}"/>`;
    case 8: // Forward Airpad (tactical VTOL helipad ring + H)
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

/**
 * Draws the tactical wargame icon for target `type (1..8)` onto the 2D `<canvas>`.
 */
function drawTargetTacticalIcon(ctx, type, cx, cy, r, strokeColor, bgFill, isLocked = false) {
  ctx.save();
  ctx.translate(cx, cy);

  // NATO Diamond / Octagon tactical unit frame
  ctx.fillStyle = bgFill;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = isLocked ? 2 : 1.5;

  ctx.beginPath();
  ctx.moveTo(0, -r * 1.18);
  ctx.lineTo(r * 1.18, 0);
  ctx.lineTo(0, r * 1.18);
  ctx.lineTo(-r * 1.18, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Corner target-lock brackets when identified
  if (isLocked) {
    const b = r * 1.25;
    const c = r * 0.48;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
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

  // Inner unit silhouette
  const u = r * 0.62;
  ctx.strokeStyle = strokeColor;
  ctx.fillStyle = strokeColor;
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (Number(type)) {
    case 1: {
      // SAM Radar dish + mast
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
      // Mobile C2 Command box + HQ flag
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
      // TEL Mobile Launcher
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
      // EW Jammer tower + waves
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
      // Fuel & Supply Depot twin cylinders
      ctx.strokeRect(-u * 0.82, -u * 0.45, u * 0.66, u * 1.15);
      ctx.strokeRect(u * 0.16, -u * 0.45, u * 0.66, u * 1.15);
      ctx.beginPath();
      ctx.moveTo(-u * 0.16, 0);
      ctx.lineTo(u * 0.16, 0);
      ctx.stroke();
      break;
    }
    case 6: {
      // Armored Column NATO lozenge + barrel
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
      // Hardened Bunker casemate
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
      // Forward Airpad H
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
// Formation & On-Chain Binary Encoding / Decoding (`288` Bytes v2.1)
// ---------------------------------------------------------------------------

function formationOffsetJs(formation, slot, sep) {
  const s = clamp(sep, 2, 15);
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
  const xMin = clamp(cfgState.ao.xMin, 0, 80);
  const yMin = clamp(cfgState.ao.yMin, 0, 80);
  const xMax = clamp(cfgState.ao.xMax, xMin + 15, 100);
  const yMax = clamp(cfgState.ao.yMax, yMin + 15, 100);
  const drones = cfgState.drones.slice(0, 12);
  const targets = cfgState.targets.slice(0, 4);

  const header = new Uint8Array(16);
  header[0] = xMin;
  header[1] = yMin;
  header[2] = xMax;
  header[3] = yMax;
  header[4] = clamp(cfgState.formation, 0, 3);
  header[5] = clamp(cfgState.separation, 2, 15);
  header[6] = drones.length;
  header[7] = targets.length;
  header.set(randomBytes(8), 8);

  const dBytes = new Uint8Array(drones.length * 2);
  drones.forEach((d, i) => {
    const cls = clamp(d.classCode, 1, 4);
    dBytes[i * 2] = cls;
    dBytes[i * 2 + 1] = cls === 1 ? clamp(d.capability, 1, 3) : 0;
  });

  const tBytes = new Uint8Array(targets.length * 7);
  targets.forEach((t, i) => {
    const off = i * 7;
    tBytes[off] = clamp(t.type, 1, 8);
    tBytes[off + 1] = clamp(t.x, xMin + 2, xMax - 2);
    tBytes[off + 2] = clamp(t.y, yMin + 2, yMax - 2);
    tBytes[off + 3] = clamp(t.radius, 0, 28);
    tBytes[off + 4] = clamp(t.reconQuota, 1, 12);
    tBytes[off + 5] = clamp(t.engageQuota, 1, 12);
    tBytes[off + 6] = clamp(t.hint, 0, 3);
  });

  return concatBytes(header, dBytes, tBytes);
}

function decodeMissionViewHex(rawHex) {
  const b = hexToBytes(rawHex);
  if (b.length < 288) return null;

  const header = {
    phase: b[0],
    stepNum: b[1],
    aoXMin: b[2],
    aoYMin: b[3],
    aoXMax: b[4],
    aoYMax: b[5],
    formation: b[6],
    separation: b[7],
    droneCount: b[8],
    targetCount: b[9],
    validatorsTotal: b[10],
    validatorsLive: b[11],
    nonValidatorsTotal: b[12],
    nonValidatorsLive: b[13],
    assignedLiveCount: b[14],
    assignedReadyCount: b[15],
    acquiredMask: b[16],
    exhaustedMask: b[17],
    missionId: readU32BE(b, 18),
    commandIssuedStep: readU16BE(b, 22),
    globalMissions: readU32BE(b, 24),
  };

  let pos = 28;
  const drones = [];
  for (let i = 0; i < 12; i++) {
    drones.push({
      idx: i,
      classCode: b[pos],
      isValidator: b[pos + 1] === 1,
      capability: b[pos + 2],
      status: b[pos + 3],
      assignedTarget: b[pos + 4],
      reconRank: b[pos + 5],
      x: b[pos + 6],
      y: b[pos + 7],
      prevX: b[pos + 8],
      prevY: b[pos + 9],
      goalX: b[pos + 10],
      goalY: b[pos + 11],
      battery: b[pos + 12],
      searchPct: b[pos + 13],
      connected: b[pos + 14] === 1,
      reconTeamSize: b[pos + 15],
    });
    pos += 16;
  }

  const targets = [];
  for (let t = 0; t < 4; t++) {
    targets.push({
      idx: t,
      targetType: b[pos],
      state: b[pos + 1],
      lkX: b[pos + 2],
      lkY: b[pos + 3],
      errorRadius: b[pos + 4],
      reconQuota: b[pos + 5],
      engageQuota: b[pos + 6],
      searchedPct: b[pos + 7],
      sectorMask: readU16BE(b, pos + 8),
      identifiedX: b[pos + 10],
      identifiedY: b[pos + 11],
      hitsApplied: b[pos + 12],
      bdaGrade: b[pos + 13],
      bdaDamagePct: b[pos + 14],
      bdaConfidencePct: b[pos + 15],
      bdaAssessorDrone: b[pos + 16],
    });
    pos += 17;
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
        `[Blk #${blk}] SwarmLaunched(#${mid}) — ${dc} drones launched toward ${tc} priority target zones`,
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
      showCanvasBanner('📡 HFS EVENT: SwarmCommandIssued — Listening drones synchronized!');
    } else if (t0 === TOPIC_ACTION_EXECUTED && d.length >= 24) {
      const mid = Number(readU64BE(d, 0));
      const eng = Number(readU64BE(d, 8));
      pushEventItem(
        `✅ [Blk #${blk}] SwarmActionExecuted(#${mid}) — Synchronized execution on ${eng} target(s); commencing Recon BDA sweep!`,
        'executed'
      );
      showCanvasBanner(
        `✅ Synchronized Action Complete (${eng} target${eng === 1 ? '' : 's'}) — Surviving Recon drones starting BDA pass!`
      );
    } else if (t0 === TOPIC_TARGET_BDA && d.length >= 40) {
      const ti = Number(readU64BE(d, 8));
      const di = Number(readU64BE(d, 16));
      const grade = Number(readU64BE(d, 24));
      const dmg = Number(readU64BE(d, 32));
      const gradeText = BDA_GRADES[grade]?.label || `Grade ${grade}`;
      const assessorStr = di < 12 ? `Recon D${di + 1}` : 'No Survivor';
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
  if (eventFeed.length > 50) eventFeed.length = 50;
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
      const stepChanged =
        missionView?.header?.stepNum !== parsed.header.stepNum ||
        missionView?.header?.phase !== parsed.header.phase;
      missionView = parsed;
      recordMissionDroneTrail(parsed);
      if (triggerAnim || stepChanged) {
        animStartMs = performance.now();
      }
      renderAllUI();
    }
  } catch (err) {
    console.warn('[SwarmMesh v2.1] refresh warning:', err);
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

      // Skip redundant write tx if already whitelisted (`status === 2`) on Identity HFS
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
        label: 'SwarmMesh Coordination Subnet v2.1',
        rpcUrl,
      });
    } catch (_) {
      // Non-critical metadata association; never disrupt gameplay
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

      // Ensure any background keyless IdentityRegistry seal using `wallet.keypair` has settled first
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
          gasLimit: 7_500_000n,
          chainId: BigInt(chainIdHex),
          extraTargets: [contractAddr, myId],
        });
        try {
          txHash = await slxNodeRpc(rpcUrl, 'eth_sendRawTransaction', [signed.raw]);
          break;
        } catch (sendErr) {
          if (attempt === 0 && /nonce|replacement|already/i.test(String(sendErr?.message || sendErr))) {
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

/**
 * Always auto-runs upon swarm launch through:
 *   Phase 1 (Ingress & Split Search) -> Phase 2 (SwarmCommandIssued Event Execution)
 *   -> Phase 3 (Surviving Recon BDA Overflight) -> Phase 4 (Graphical BDA Report).
 */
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
        // Brief visual beat so the golden SwarmCommandIssued broadcast wave is clearly seen
        await new Promise((r) => setTimeout(r, 360));
        if (!autoRunning || myToken !== autoLoopToken) break;
        const execRes = await commenceOnEventLog();
        if (!execRes) break;
      }
    } else if (ph === 2) {
      const execRes = await commenceOnEventLog();
      if (!execRes) break;
    } else if (ph === 3) {
      // Surviving Recon-capable drones fly BDA overflight passes across all engaged targets
      const res = await stepSwarmOnce();
      if (!res) break;
    } else {
      break;
    }

    if ((missionView?.header?.phase || 0) >= 4) {
      break;
    }
    await new Promise((r) => setTimeout(r, 170));
  }

  if (myToken === autoLoopToken) {
    autoRunning = false;
    if (missionView?.header?.phase === 4) {
      showCanvasBanner('🔬 Recon BDA Overflight Complete — Displaying Graphical Assessment!');
      activateRightTab('tabSmBda');
      ensureSwarmHfsAssociatedSerial();
    }
    renderAllUI();
  }
}

async function launchSwarmMission() {
  // Cancel any prior loop before launching a fresh autonomous sortie
  autoRunning = false;
  autoLoopToken++;
  syncInputsIntoCfg();
  const blob = packConfigBlob();
  eventFeed = [];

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
    activateRightTab('tabSmProgress');
    // Always auto-run immediately upon launch!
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
// Configurator, Live Sweep & Graphical Recon BDA Rendering
// ---------------------------------------------------------------------------

function syncInputsIntoCfg() {
  const xMinEl = document.getElementById('inpAoXMin');
  if (!xMinEl) return;
  cfgState.ao.xMin = clamp(xMinEl.value, 0, 80);
  cfgState.ao.xMax = clamp(
    document.getElementById('inpAoXMax').value,
    cfgState.ao.xMin + 15,
    100
  );
  cfgState.ao.yMin = clamp(document.getElementById('inpAoYMin').value, 0, 80);
  cfgState.ao.yMax = clamp(
    document.getElementById('inpAoYMax').value,
    cfgState.ao.yMin + 15,
    100
  );
  cfgState.formation = clamp(document.getElementById('selFormation').value, 0, 3);
  cfgState.separation = clamp(document.getElementById('inpSeparation').value, 2, 15);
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
          <select data-t-field="hint" data-t-idx="${idx}" style="max-width:108px;" title="Simulated ground reality">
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
              <input type="number" data-t-field="x" data-t-idx="${idx}" min="2" max="98" value="${t.x}" />
              <input type="number" data-t-field="y" data-t-idx="${idx}" min="2" max="98" value="${t.y}" />
            </div>
          </div>
          <div>
            <span class="sm-mini-lbl">Err Radius</span>
            <input type="number" data-t-field="radius" data-t-idx="${idx}" min="0" max="28" value="${t.radius}" />
          </div>
          <div>
            <span class="sm-mini-lbl">Recon #</span>
            <input type="number" data-t-field="reconQuota" data-t-idx="${idx}" min="1" max="12" value="${t.reconQuota}" />
          </div>
          <div>
            <span class="sm-mini-lbl">Action #</span>
            <input type="number" data-t-field="engageQuota" data-t-idx="${idx}" min="1" max="12" value="${t.engageQuota}" />
          </div>
        </div>
        <div class="sm-cfg-row mono" style="font-size:0.59rem;color:#7dd3fc;">
          <span>🌀 Pattern: ${esc(patLabel)}</span>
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
    0: ['Pre-Launch Swarm Briefing', 'STANDBY'],
    1: ['Formation Ingress & Split Area Search', `STEP #${h?.stepNum || 0}`],
    2: ['SwarmCommandIssued — Synchronizing Action!', 'EVENT EMITTED'],
    3: ['Post-Action Recon BDA Overflight', `BDA STEP #${h?.stepNum || 0}`],
    4: ['Sortie & Recon BDA Complete', 'BDA VERIFIED'],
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
    `<span class="sm-legend-chip">📡 Repeater · 🎭 Decoy · ⚡ Pod (Non-Val)</span>` +
    `<span class="sm-legend-chip">◇ Tactical HVT · ◯ Split Sector Sweep</span>`;

  // Streamlined Execution Bar: Launch Swarm (always auto-runs) + optional Pause/Resume while active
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
      `<span class="sm-muted">Configure AO, HVT intel &amp; roster — auto-runs on launch</span>`;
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
        ? 'Split-sector recon sweep & live barrier sync in progress…'
        : phase === 2
        ? 'SwarmCommandIssued emitted — executing synchronized action…'
        : phase === 3
        ? 'Surviving Recon drones conducting post-action BDA overflight…'
        : phase === 4
        ? 'Sortie & Recon BDA complete — inspect BDA Report tab!'
        : 'BFT validator quorum lost';
    barrierEl.innerHTML =
      `<span class="sm-pill sm-pill-emerald">⬡ Validators ${h.validatorsLive}/${h.validatorsTotal}</span>` +
      `<span class="sm-pill ${bCls}">📡 Barrier ${h.assignedReadyCount}/${h.assignedLiveCount}</span>` +
      `<span class="sm-muted">${esc(statusNote)}</span>`;
  }

  renderLiveProgressPane();
  renderBdaReportPane();
  renderEventsPane();
}

function renderLiveProgressPane() {
  const tMount = document.getElementById('liveTargetsMount');
  const dMount = document.getElementById('liveDronesMount');
  if (!missionView || missionView.header.phase === 0) {
    document.getElementById('lblTargetsSummary').textContent = 'Not launched';
    document.getElementById('lblDronesSummary').textContent = 'Standby';
    tMount.innerHTML = `<div class="sm-cfg-card" style="color:#94a3b8;">Click <strong>🚀 Launch Swarm</strong> to auto-run formation ingress, split error-radius search, synchronized execution, and Recon BDA on Subnet 1.</div>`;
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
      const isFound = (t.state === 3 || t.state === 5 || t.state === 6) && t.identifiedX <= 100;
      const locStr = isFound
        ? `Locked (${t.identifiedX}, ${t.identifiedY})`
        : `Last Known (${t.lkX}, ${t.lkY}) ± R${t.errorRadius}`;
      const stColor = isFound ? '#34d399' : t.state === 4 ? '#fcd34d' : '#7dd3fc';
      const assignedRecons = missionView.drones.filter(
        (d) =>
          d.assignedTarget === t.idx &&
          d.isValidator &&
          (d.capability === 1 || d.capability === 3)
      ).length;
      const patLabel = describeSearchPatternLabel(t.errorRadius, Math.max(1, assignedRecons));
      let sectorCells = '';
      for (let s = 0; s < 16; s++) {
        const isSwept = (t.sectorMask & (1 << s)) !== 0;
        sectorCells += `<span class="sm-sector-cell ${isSwept ? 'swept' : ''} ${s >= 12 ? 'inner' : ''}" title="${
          s < 12 ? `Outer Sector ${s * 30}°` : `Inner Core Q${s - 11}`
        }"></span>`;
      }
      return `
        <div class="sm-cfg-card">
          <div class="sm-cfg-row">
            <span style="display:inline-flex;align-items:center;gap:6px;">
              <span class="sm-ticon-badge">${renderTargetSvgIcon(t.targetType, stColor, 16)}</span>
              <strong>T${t.idx + 1}: ${esc(tName)}</strong>
            </span>
            <span class="mono" style="color:${stColor};font-size:0.62rem;">${esc(stName)}</span>
          </div>
          <div class="sm-cfg-row mono" style="font-size:0.60rem;color:#94a3b8;">
            <span>${esc(locStr)}</span>
            <span style="color:#7dd3fc;">🌀 ${esc(patLabel)}</span>
          </div>
          <div class="sm-cfg-row mono" style="font-size:0.60rem;color:#94a3b8;">
            <span>16-Sector Radar Coverage (12 Outer · 4 Inner)</span>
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
      const tgtTag = d.assignedTarget < 4 ? `T${d.assignedTarget + 1}` : 'AO Mesh';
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
          <div class="sm-cfg-row mono" style="font-size:0.61rem;color:#94a3b8;">
            <span>${esc(stText)}</span>
            <span>Pos (${d.x},${d.y}) · Sweep ${d.searchPct}% · Bat ${d.battery}%</span>
          </div>
        </div>`;
    })
    .join('');
}

/**
 * Builds the 126x76 EO/SAR Recon Overflight Scope SVG thumbnail for a single assessed target.
 */
function buildReconScopeSvg(t) {
  const grade = t.bdaGrade || 0;
  const dmg = clamp(t.bdaDamagePct, 0, 100);
  const meta = BDA_GRADES[grade] || BDA_GRADES[0];
  const shortCode = TARGET_SHORT_CODES[t.targetType] || 'TARGET';
  const assessorLabel =
    t.bdaAssessorDrone < 12 ? `RECON D${t.bdaAssessorDrone + 1}` : 'NO RECON';

  let overlayMarkup = '';
  if (grade === 4) {
    // Target absent after 100% area sweep
    overlayMarkup = `
      <circle cx="63" cy="36" r="19" fill="none" stroke="rgba(245,158,11,0.45)" stroke-width="1.2" stroke-dasharray="3 3"/>
      <text x="63" y="38" text-anchor="middle" fill="#fcd34d" font-size="7.5" font-family="JetBrains Mono, monospace" font-weight="700">VACATED ZONE</text>`;
  } else if (grade === 5) {
    overlayMarkup = `
      <text x="63" y="38" text-anchor="middle" fill="#fda4af" font-size="7.5" font-family="JetBrains Mono, monospace" font-weight="700">NO RECON FEED</text>`;
  } else {
    // Draw target silhouette centered in scope + graphical thermal/structural disruption signature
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
      <!-- SAR/EO Grid & Reticle -->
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

function renderBdaReportPane() {
  const mount = document.getElementById('bdaReportMount');
  const subEl = document.getElementById('lblBdaStatusSub');
  if (!mount || !subEl) return;

  if (!missionView || missionView.header.phase === 0) {
    subEl.textContent = 'Awaiting sortie';
    mount.innerHTML = `<div class="sm-cfg-card" style="color:#94a3b8;">Launch a swarm sortie to view graphical EO/SAR Battle Damage Assessments captured by surviving Recon-capable drones after synchronized execution.</div>`;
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
      : 'Pre-BDA phase';

  // Compute effectiveness & fleet survival breakdown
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
      d.isValidator &&
      (d.capability === 1 || d.capability === 3)
  ).length;

  const totD = Math.max(1, drones.length);
  const valPct = Math.round((intactVals / totD) * 100);
  const supPct = Math.round((intactSupport / totD) * 100);
  const expPct = Math.max(0, 100 - valPct - supPct);

  // Circular radial SVG gauge (r = 31 -> circumference = 194.8)
  const circ = 194.8;
  const dashOff = (circ * (100 - clamp(avgDamage, 0, 100))) / 100;
  const gaugeColor = avgDamage >= 80 ? '#10b981' : avgDamage >= 50 ? '#f59e0b' : '#38bdf8';

  const heroHtml = `
    <div class="sm-bda-hero">
      <svg width="82" height="82" viewBox="0 0 82 82" style="flex-shrink:0;">
        <circle cx="41" cy="41" r="31" fill="none" stroke="rgba(148,163,184,0.16)" stroke-width="7"/>
        <circle cx="41" cy="41" r="31" fill="none" stroke="${gaugeColor}" stroke-width="7"
          stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${dashOff.toFixed(1)}"
          transform="rotate(-90 41 41)"/>
        <text x="41" y="40" text-anchor="middle" fill="#f8fafc" font-size="14" font-weight="800" font-family="JetBrains Mono, monospace">${avgDamage}%</text>
        <text x="41" y="52" text-anchor="middle" fill="#94a3b8" font-size="6.8" font-weight="700" font-family="JetBrains Mono, monospace">BDA EFFECT</text>
      </svg>
      <div class="sm-bda-hero-stats">
        <div class="sm-cfg-row">
          <strong style="font-size:0.74rem;color:#f8fafc;">Sortie Assessment Summary</strong>
          <span class="mono" style="font-size:0.61rem;color:#6ee7b7;">${survivingRecon} Recon Assessor${survivingRecon === 1 ? '' : 's'}</span>
        </div>
        <div class="mono" style="font-size:0.62rem;color:#cbd5e1;">
          <span style="color:#6ee7b7;">${neutralizedCnt} Neutralized</span> ·
          <span style="color:#fcd34d;">${criticalCnt} Critical</span> ·
          <span style="color:#94a3b8;">${absentCnt} Absent</span>
        </div>
        <div class="sm-fleet-stackbar" title="Post-Action Subnet Fleet Survival">
          <div style="width:${valPct}%;background:#10b981;"></div>
          <div style="width:${supPct}%;background:#38bdf8;"></div>
          <div style="width:${expPct}%;background:#fb7185;"></div>
        </div>
        <div class="sm-cfg-row mono" style="font-size:0.58rem;color:#94a3b8;">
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
        t.identifiedX <= 100 ? `Fix (${t.identifiedX},${t.identifiedY})` : `Area (${t.lkX},${t.lkY})`;
      const confStr =
        grade === 0 ? 'In flight…' : `Conf ${t.bdaConfidencePct}%`;

      return `
        <div class="sm-bda-card ${meta.cardCls}">
          <div class="sm-bda-scope">${buildReconScopeSvg({ ...t, bdaGrade: grade })}</div>
          <div style="display:flex;flex-direction:column;gap:4px;min-width:0;">
            <div class="sm-cfg-row">
              <strong style="font-size:0.71rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">T${t.idx + 1}: ${esc(tName)}</strong>
              <span class="sm-pill ${meta.badgeCls} mono">${esc(meta.label)}</span>
            </div>
            <div class="sm-cfg-row mono" style="font-size:0.61rem;color:#cbd5e1;">
              <span>Disruption: <strong style="color:${meta.color};">${grade === 4 ? 'N/A (Absent)' : `${t.bdaDamagePct}%`}</strong></span>
              <span>${esc(confStr)}</span>
            </div>
            <div class="sm-prog-track">
              <div class="sm-prog-fill" style="width:${barWidth}%;background:${barBg};"></div>
            </div>
            <div class="sm-cfg-row mono" style="font-size:0.59rem;color:#94a3b8;">
              <span>Action Units: ${t.hitsApplied}</span>
              <span>${esc(fixStr)}</span>
            </div>
          </div>
        </div>`;
    })
    .join('');

  mount.innerHTML = heroHtml + cardsHtml;
}

function renderEventsPane() {
  document.getElementById('lblEventCount').textContent = `${eventFeed.length} logs`;
  const mount = document.getElementById('eventsLogMount');
  if (!eventFeed.length) {
    mount.innerHTML = `<div class="sm-event-item" style="color:#94a3b8;">No HFS events emitted yet — click <strong>🚀 Launch Swarm</strong> to watch real-time <code>TargetSearchProgress</code>, <code>DroneReadyConfirmed</code>, <code>SwarmCommandIssued</code>, and <code>TargetBdaAssessed</code> logs.</div>`;
    return;
  }
  mount.innerHTML = eventFeed
    .map((e) => `<div class="sm-event-item ${e.cls}">${esc(e.text)}</div>`)
    .join('');
}

function activateRightTab(tabBtnId) {
  const tabs = [
    { btn: 'tabSmConfig', pane: 'smConfigPane' },
    { btn: 'tabSmProgress', pane: 'smProgressPane' },
    { btn: 'tabSmBda', pane: 'smBdaPane' },
    { btn: 'tabSmEvents', pane: 'smEventsPane' },
  ];
  tabs.forEach((t) => {
    document.getElementById(t.btn)?.classList.toggle('active', t.btn === tabBtnId);
    const p = document.getElementById(t.pane);
    if (p) p.style.display = t.btn === tabBtnId ? 'flex' : 'none';
  });
}

// ---------------------------------------------------------------------------
// 60-FPS 100x100 Tactical AO, HVT Icons, Split Search & BDA Scan Canvas
// ---------------------------------------------------------------------------

function getArenaTransform(canvas) {
  const pad = 28;
  const size = Math.min(canvas.width - pad * 2, canvas.height - pad * 2);
  const ox = Math.floor((canvas.width - size) / 2);
  const oy = Math.floor((canvas.height - size) / 2);
  const scale = size / 100;
  return {
    ox,
    oy,
    size,
    scale,
    toPx: (x, y) => [ox + x * scale, oy + y * scale],
    toCoord: (px, py) => [
      clamp((px - ox) / scale, 0, 100),
      clamp((py - oy) / scale, 0, 100),
    ],
  };
}

function drawArrowChevron(ctx, x, y, angleRad, size, color, alpha = 0.9) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.65;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-size, -size * 0.72);
  ctx.lineTo(size * 0.55, 0);
  ctx.lineTo(-size, size * 0.72);
  ctx.stroke();
  ctx.restore();
}

/**
 * Builds the per-rank ordered search-pattern waypoint tracks for a target's error circle (`R > 6`),
 * matching `pick_split_search_sector` in `examples/swarm-mesh/src/main.rs`.
 */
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
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const tf = getArenaTransform(canvas);
    const t = Math.min(1, Math.max(0, (nowMs - animStartMs) / ANIM_DUR_MS));
    const ease = 1 - (1 - t) * (1 - t);

    ctx.fillStyle = '#030b15';
    ctx.fillRect(0, 0, w, h);

    // Subtle 10-unit tactical coordinate grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
    ctx.lineWidth = 1;
    for (let g = 0; g <= 100; g += 10) {
      const [gx0, gy0] = tf.toPx(g, 0);
      const [gx1, gy1] = tf.toPx(g, 100);
      ctx.beginPath();
      ctx.moveTo(gx0, gy0);
      ctx.lineTo(gx1, gy1);
      ctx.stroke();

      const [hx0, hy0] = tf.toPx(0, g);
      const [hx1, hy1] = tf.toPx(100, g);
      ctx.beginPath();
      ctx.moveTo(hx0, hy0);
      ctx.lineTo(hx1, hy1);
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

    // 1. Draw Area of Operations (AO) Boundary Box
    const [ax0, ay0] = tf.toPx(ao.xMin, ao.yMin);
    const [ax1, ay1] = tf.toPx(ao.xMax, ao.yMax);
    ctx.save();
    ctx.fillStyle = 'rgba(14, 165, 233, 0.04)';
    ctx.fillRect(ax0, ay0, ax1 - ax0, ay1 - ay0);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.62)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([7, 5]);
    ctx.strokeRect(ax0, ay0, ax1 - ax0, ay1 - ay0);
    ctx.restore();

    ctx.fillStyle = 'rgba(56, 189, 248, 0.8)';
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`AO BOUNDARY [${ao.xMin}..${ao.xMax}, ${ao.yMin}..${ao.yMax}]`, ax0 + 6, ay0 + 13);

    // 2. Draw Targets, 16-Wedge Polar Search Grid, Split-Spiral Search Paths & Tactical HVT Icons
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
          identifiedX: 0xff,
          identifiedY: 0xff,
          bdaGrade: 0,
          bdaDamagePct: 0,
        }));

    for (const tg of drawTargets) {
      const [cx, cy] = tf.toPx(tg.lkX, tg.lkY);
      const rPx = Math.max(8, tg.errorRadius * tf.scale);
      const isIdentified =
        (tg.state === 3 || tg.state === 5 || tg.state === 6) && tg.identifiedX <= 100;

      // Determine Recon drones assigned to this target (live or pre-launch plan)
      let reconDroneIds = [];
      if (liveActive) {
        const liveRecons = missionView.drones
          .filter(
            (d) =>
              d.assignedTarget === tg.idx &&
              d.isValidator &&
              (d.capability === 1 || d.capability === 3)
          )
          .sort((a, b) => a.reconRank - b.reconRank);
        reconDroneIds = liveRecons.map((d) => d.idx);
      } else if (prePlan) {
        reconDroneIds = prePlan.reconDroneIdsByTarget[tg.idx] || [];
      }
      const teamSize = Math.max(1, reconDroneIds.length);

      if (tg.errorRadius > 0) {
        // Layer A: 16-Wedge Polar Radar Search Grid (`patternOverlay.wedges`)
        if (patternOverlay.wedges && tg.errorRadius > 6) {
          const rInner = rPx * 0.5;
          // 12 outer 30-degree annular wedges (`0..11`)
          for (let s = 0; s < 12; s++) {
            const ownerRank = Math.min(teamSize - 1, Math.floor((s * teamSize) / 12));
            const pal = RECON_ARC_PALETTE[ownerRank % RECON_ARC_PALETTE.length];
            const swept = (tg.sectorMask & (1 << s)) !== 0;
            const centerAng = -s * (Math.PI / 6);
            const a0 = centerAng - Math.PI / 12;
            const a1 = centerAng + Math.PI / 12;

            ctx.save();
            ctx.beginPath();
            ctx.arc(cx, cy, rPx, a0, a1, false);
            ctx.arc(cx, cy, rInner, a1, a0, true);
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
            ctx.lineWidth = 0.9;
            ctx.stroke();
            ctx.restore();
          }

          // 4 inner 90-degree core quadrants (`12..15`: NE, NW, SW, SE)
          const innerQuadAngles = [
            [-Math.PI / 2, 0], // 12: NE
            [-Math.PI, -Math.PI / 2], // 13: NW
            [Math.PI / 2, Math.PI], // 14: SW
            [0, Math.PI / 2], // 15: SE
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
            ctx.arc(cx, cy, rInner, qa0, qa1, false);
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
            ctx.lineWidth = 0.9;
            ctx.stroke();
            ctx.restore();
          }

          // Split-hemisphere partition spokes when 2+ Recon drones divide this error disk
          if (teamSize >= 2) {
            ctx.save();
            ctx.strokeStyle = 'rgba(248, 250, 252, 0.34)';
            ctx.lineWidth = 1.25;
            ctx.setLineDash([3, 3]);
            for (let r = 0; r < teamSize; r++) {
              const bSec = Math.floor((r * 12) / teamSize);
              const boundaryAng = -bSec * (Math.PI / 6) + Math.PI / 12;
              ctx.beginPath();
              ctx.moveTo(cx, cy);
              ctx.lineTo(cx + Math.cos(boundaryAng) * rPx, cy + Math.sin(boundaryAng) * rPx);
              ctx.stroke();
            }
            ctx.restore();
          }
        } else {
          // Compact disk fill when R <= 6 or Sector Wedges toggled off
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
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
        ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
        ctx.strokeStyle = isIdentified
          ? 'rgba(16, 185, 129, 0.68)'
          : !liveActive && tg.idx === selectedCfgTargetIdx
          ? '#38bdf8'
          : 'rgba(245, 158, 11, 0.56)';
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.restore();

        // Layer B: Planned Split-Arc / Inward-Spiral Search Pattern Trajectory (`patternOverlay.paths`)
        if (patternOverlay.paths && tg.errorRadius > 6) {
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
                ctx.lineWidth = 1.25;
              } else {
                ctx.globalAlpha = 0.86;
                ctx.lineWidth = 1.75;
                ctx.setLineDash([5, 4]);
                ctx.lineDashOffset = -(nowMs / 40);
              }
              ctx.beginPath();
              ctx.moveTo(p0.px, p0.py);
              ctx.lineTo(p1.px, p1.py);
              ctx.stroke();
              ctx.restore();

              // Directional chevron arrowheads along every other segment + inward-spiral transition
              if (!patternDimmed && !segDone && (j % 2 === 0 || p1.sec >= 12)) {
                const mx = (p0.px + p1.px) * 0.5;
                const my = (p0.py + p1.py) * 0.5;
                const ang = Math.atan2(p1.py - p0.py, p1.px - p0.px);
                drawArrowChevron(ctx, mx, my, ang, 4.2, arc.palette.stroke, 0.92);
              }
            }

            // Entry point callout tag (`D1` / `D2`) at the start of each split search arc
            const entry = wps[0];
            if (entry && !patternDimmed) {
              ctx.save();
              ctx.fillStyle = '#04101d';
              ctx.strokeStyle = arc.palette.stroke;
              ctx.lineWidth = 1.3;
              ctx.beginPath();
              ctx.arc(entry.px, entry.py, 5.2, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();

              if (arc.droneIdx !== null) {
                const lbl = `D${arc.droneIdx + 1}`;
                ctx.fillStyle = arc.palette.stroke;
                ctx.font = '700 8.5px "JetBrains Mono", monospace';
                ctx.textAlign = 'center';
                ctx.fillText(lbl, entry.px, entry.py - 8);
              }
              ctx.restore();
            }
          }
        }

        // 16 polar sector checkpoint nodes
        if (tg.errorRadius > 6 && (patternOverlay.wedges || patternOverlay.paths)) {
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
            ctx.arc(spx, spy, swept ? 3.1 : 2.1, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      if (isIdentified) {
        const [ix, iy] = tf.toPx(tg.identifiedX, tg.identifiedY);
        if (Math.hypot(ix - cx, iy - cy) > 4) {
          ctx.save();
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
          ctx.beginPath();
          ctx.arc(cx, cy, 4, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([3, 3]);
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
        drawTargetTacticalIcon(ctx, tg.targetType, ix, iy, 11.5, iconColor, iconBg, true);

        if (tg.state === 6 && tg.bdaGrade > 0) {
          const bdaLbl =
            tg.bdaGrade === 3
              ? `NEUTRALIZED ${tg.bdaDamagePct}%`
              : tg.bdaGrade === 2
              ? `CRITICAL ${tg.bdaDamagePct}%`
              : `DMG ${tg.bdaDamagePct}%`;
          ctx.fillStyle = iconColor;
          ctx.font = '700 9px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillText(bdaLbl, ix, iy + 22);
        }
      } else {
        const ghostColor = tg.state === 4 ? '#94a3b8' : '#fcd34d';
        const ghostBg =
          !liveActive && tg.idx === selectedCfgTargetIdx
            ? 'rgba(14, 116, 144, 0.65)'
            : 'rgba(30, 27, 18, 0.78)';
        drawTargetTacticalIcon(ctx, tg.targetType, cx, cy, 10.5, ghostColor, ghostBg, false);
      }

      const tTitle = TARGET_SHORT_CODES[tg.targetType] || 'HVT';
      const patShort =
        tg.errorRadius <= 6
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
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        `T${tg.idx + 1} ${tTitle} [${statusSuffix}]`,
        cx,
        cy - Math.max(rPx, 15) - 6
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

    // Pre-launch Ingress & Standoff Preview Lines (`!liveActive && patternOverlay.paths`)
    if (!liveActive && patternOverlay.paths) {
      for (const d of drawDrones) {
        if (Math.hypot(d.gx - d.px, d.gy - d.py) < 8) continue;
        ctx.save();
        if (d.canRec) {
          const pal = RECON_ARC_PALETTE[(d.reconRank || 0) % RECON_ARC_PALETTE.length];
          ctx.strokeStyle = pal.stroke;
          ctx.globalAlpha = 0.34;
          ctx.lineWidth = 1.2;
          ctx.setLineDash([3, 4]);
          ctx.beginPath();
          ctx.moveTo(d.px, d.py);
          ctx.lineTo(d.gx, d.gy);
          ctx.stroke();
        } else if (d.isStandoff) {
          ctx.strokeStyle = 'rgba(251, 113, 133, 0.35)';
          ctx.lineWidth = 1.1;
          ctx.setLineDash([2, 4]);
          ctx.beginPath();
          ctx.moveTo(d.px, d.py);
          ctx.lineTo(d.gx, d.gy);
          ctx.stroke();
          ctx.fillStyle = 'rgba(251, 113, 133, 0.72)';
          ctx.font = '700 7.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillText('HOLD', d.gx, d.gy + 9);
        }
        ctx.restore();
      }
    }

    // Layer C: Live Flown Flight Breadcrumb Trails & Sensor Swath Ribbons (`patternOverlay.trails`)
    if (liveActive && patternOverlay.trails) {
      for (const d of drawDrones) {
        const hist = droneTrails.byDrone[d.idx];
        if (!hist || hist.length === 0) continue;

        const isRecon = d.isValidator && (d.capability === 1 || d.capability === 3);
        const pal = isRecon
          ? RECON_ARC_PALETTE[(d.reconRank || 0) % RECON_ARC_PALETTE.length]
          : null;
        const trailColor = pal
          ? pal.stroke
          : d.classCode === 2
          ? 'rgba(45, 212, 191, 0.45)'
          : 'rgba(245, 158, 11, 0.42)';

        // Build smooth pixel polyline ending at the interpolated live drone position `(d.px, d.py)`
        const ptsPx = [];
        const baseCount = t < 1 && hist.length >= 2 ? hist.length - 1 : hist.length;
        for (let k = 0; k < baseCount; k++) {
          ptsPx.push(tf.toPx(hist[k].x, hist[k].y));
        }
        ptsPx.push([d.px, d.py]);
        if (ptsPx.length < 2) continue;

        // Wide translucent swept sensor corridor ribbon for Recon drones
        if (isRecon && pal) {
          ctx.save();
          ctx.strokeStyle = pal.swath;
          ctx.lineWidth = 14 * tf.scale;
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

        // Crisp center flight-track polyline + step breadcrumb nodes
        ctx.save();
        ctx.strokeStyle = trailColor;
        ctx.globalAlpha = isRecon ? 0.86 : 0.48;
        ctx.lineWidth = isRecon ? 2.0 : 1.25;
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
            ctx.arc(ptsPx[k][0], ptsPx[k][1], 2.1, 0, Math.PI * 2);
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
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 4]);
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
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, pFrac * tf.size * 0.75, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 5. Draw Each Drone (+ Rotating Recon Sensor Sweep Wedge & Post-Action BDA Scan Beam)
    for (const d of drawDrones) {
      if (d.status === 7) {
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.45)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(d.px - 4, d.py - 4);
        ctx.lineTo(d.px + 4, d.py + 4);
        ctx.moveTo(d.px + 4, d.py - 4);
        ctx.lineTo(d.px - 4, d.py + 4);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      if (!d.connected) {
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.6)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(d.px, d.py, 7, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }

      // Active Recon sensor footprint + rotating radar sweep cone (`status === 2`)
      if (liveActive && d.status === 2) {
        const pal = RECON_ARC_PALETTE[(d.reconRank || 0) % RECON_ARC_PALETTE.length];
        const sensorPx = 8 * tf.scale;
        const rot = nowMs * 0.0045 + d.idx * 1.9;
        ctx.save();
        ctx.strokeStyle = pal.stroke;
        ctx.globalAlpha = 0.48;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(d.px, d.py, sensorPx, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = pal.fill;
        ctx.globalAlpha = 0.65;
        ctx.beginPath();
        ctx.moveTo(d.px, d.py);
        ctx.arc(d.px, d.py, sensorPx, rot, rot + 0.68);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Optical / SAR BDA Overflight Scan Cone (`status === 8`)
      if (liveActive && d.status === 8) {
        ctx.save();
        ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.72)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(d.px, d.py);
        ctx.lineTo(d.gx - 10, d.gy);
        ctx.lineTo(d.gx + 10, d.gy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else if (liveActive && Math.hypot(d.gx - d.px, d.gy - d.py) > 6) {
        ctx.save();
        ctx.strokeStyle =
          d.status === 4 ? 'rgba(52, 211, 153, 0.55)' : 'rgba(56, 189, 248, 0.34)';
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(d.px, d.py);
        ctx.lineTo(d.gx, d.gy);
        ctx.stroke();
        ctx.restore();
      }

      // Repeater RF range ring
      if (d.classCode === 2) {
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.28)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(d.px, d.py, 28, 0, Math.PI * 2);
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
          const vx = d.px + Math.cos(ang) * 8.5;
          const vy = d.py + Math.sin(ang) * 8.5;
          if (k === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
      } else if (d.classCode === 4) {
        ctx.moveTo(d.px, d.py - 8.5);
        ctx.lineTo(d.px + 7.5, d.py + 6.5);
        ctx.lineTo(d.px - 7.5, d.py + 6.5);
        ctx.closePath();
      } else {
        ctx.arc(d.px, d.py, 7.5, 0, Math.PI * 2);
      }
      ctx.fill();

      const isReadyOrBda = d.status === 4 || d.status === 5 || d.status === 8 || d.status === 9;
      ctx.strokeStyle = isReadyOrBda ? '#fde047' : '#0f172a';
      ctx.lineWidth = isReadyOrBda ? 2.2 : 1.3;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 8.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`D${d.idx + 1}`, d.px, d.py + 3);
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

  ['tabSmConfig', 'tabSmProgress', 'tabSmBda', 'tabSmEvents'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', () => activateRightTab(id));
  });

  // Preset buttons
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-preset');
      if (PRESETS[key]) {
        autoRunning = false;
        autoLoopToken++;
        cfgState = JSON.parse(JSON.stringify(PRESETS[key]));
        selectedCfgTargetIdx = 0;
        if (missionView) missionView.header.phase = 0;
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

  // Add target (max 4, cycling through all 8 target classes)
  document.getElementById('btnAddTarget')?.addEventListener('click', () => {
    if (cfgState.targets.length >= 4) return;
    const usedTypes = new Set(cfgState.targets.map((t) => t.type));
    let nextType = 1;
    for (let k = 1; k <= 8; k++) {
      if (!usedTypes.has(k)) {
        nextType = k;
        break;
      }
    }
    cfgState.targets.push({
      type: nextType,
      x: 32 + cfgState.targets.length * 14,
      y: 44,
      radius: 14,
      reconQuota: 2,
      engageQuota: 1,
      hint: 0,
    });
    selectedCfgTargetIdx = cfgState.targets.length - 1;
    renderConfiguratorInputs();
    renderAllUI();
  });

  // Add drone (max 12)
  document.getElementById('btnAddDrone')?.addEventListener('click', () => {
    if (cfgState.drones.length >= 12) return;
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

  // Click canvas while configuring (or after sortie completion) to reposition selected Intel Target's Last Known (X, Y)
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
      tgt.x = clamp(cx, cfgState.ao.xMin + 2, cfgState.ao.xMax - 2);
      tgt.y = clamp(cy, cfgState.ao.yMin + 2, cfgState.ao.yMax - 2);
      if (missionView) missionView.header.phase = 0;
      renderConfiguratorInputs();
      renderAllUI();
    }
  });
}

async function selectSwarmInstance(addr) {
  if (stopWatcher) {
    stopWatcher();
    stopWatcher = null;
  }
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
    subtitle: 'Autonomous Swarm Subnet, Split Area Search & Recon BDA HFS',
    rpcUrlFn: () => rpcUrl,
    getContractAddr: () => contractAddr || '',
    getContractLabel: () => 'SwarmMesh',
    onWalletSwitch: () => refreshOnChainState(true),
  });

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
    '0x87e50c952f5645f906a660920d3d376e580f5394';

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
