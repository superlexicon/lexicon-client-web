/**
 * SWARMMESH v1.0 (`app-sources/swarm-mesh/app.js`)
 *
 * Dual-Mode Autonomous Drone Swarm Area Search, Cryptographic Unit Identity &
 * Multi-Angle Quorum Classification UI powered 100% on-chain by `swarm_mesh.wasm`:
 *  - Mode 0 (`Disaster SAR`): Locate drifting life-rafts & moving survivors while filtering
 *    solar/thermal glare & wreckage false positives before dispatching scarce Aid-Drop payloads.
 *  - Mode 1 (`Sci-Fi Tactical Grid`): Sweep fog-of-war sectors for mobile core beacons while
 *    exposing dummy holo-emitters and screening radar interceptors with commit-reveal Holo-Decoys.
 */

import {
  hexToBytes,
  bytesToHex,
  randomBytes,
  encodeAbi,
  readU16BE,
  readU32BE,
  shortAddr,
  ZERO_ADDR,
  signOrderedLexiconTx,
  slxWaitForReceipt,
  SlxWalletManager,
  SlxHfsCache,
  slxNodeRpc,
  getDefaultNodeWsUrl,
  readOnChainIdentityNickname,
  slxWatchChainApp,
} from '@superlexicon/sdk';
import { mountSlxUnifiedHeader } from '@superlexicon/sdk/ui';
import { mountHfsRegistryDropdown } from '@superlexicon/sdk/hfs-deployers';
import { mountSlxGameGuide } from '@superlexicon/sdk/ui/game-guide';

const GRID_W = 10;
const GRID_H = 10;

const MODE_META = {
  0: {
    key: 'sar',
    title: '🛟 Disaster Search & Rescue',
    eyebrow: 'AUTONOMOUS SAR SUBNET HFS',
    trueLabel: 'Survivor Raft',
    falseLabel: 'Thermal Glare',
    unverifiedLabel: 'Heat Contact (1/2)',
    resolvedLabel: 'Rescued',
    screenBtn: '🛡️ Relay & Charge Pulse',
    specialistName: 'Aid-Drop Rotor',
    hazardLabel: 'Storm Squall',
    unitNames: {
      1: 'BFT Relay Drone',
      2: 'Thermal Scout',
      3: 'Optical Verifier',
      4: 'Heavy Aid-Drop',
    },
  },
  1: {
    key: 'scifi',
    title: '🛸 Sci-Fi Tactical Grid',
    eyebrow: 'COMMIT-REVEAL TACTICAL SUBNET HFS',
    trueLabel: 'Core Beacon',
    falseLabel: 'Dummy Holo-Decoy',
    unverifiedLabel: 'Radar Blip (1/2)',
    resolvedLabel: 'Secured',
    screenBtn: '🛡️ Holo-Decoy Screen',
    specialistName: 'Heavy Effector',
    hazardLabel: 'Radar Interceptor',
    unitNames: {
      1: 'Validator Satellite',
      2: 'Recon Sweep Unit',
      3: 'Holo-Decoy Unit',
      4: 'Heavy Effector',
    },
  },
};

const BADGE_DEFS = [
  { bit: 1 << 0, icon: '🧭', title: '2-Angle Quorum', desc: 'Confirm a moving contact from 2 bearing quadrants' },
  { bit: 1 << 1, icon: '🎭', title: 'False-Signal Ace', desc: 'Expose 3+ false signals / holo-decoys in one run' },
  { bit: 1 << 2, icon: '🎯', title: 'Zero-Waste Sweep', desc: 'Win a mission with 0 wasted Specialist dispatches' },
  { bit: 1 << 3, icon: '🌗', title: 'Dual-Mode Master', desc: 'Win in both Disaster SAR & Sci-Fi Tactical Grid' },
  { bit: 1 << 4, icon: '⛓️', title: 'Attrition Proof', desc: 'Win despite client attrition while BFT Relays hold' },
  { bit: 1 << 5, icon: '⚡', title: 'Rapid Convergence', desc: 'Resolve all 3 moving objectives within 6 ticks' },
];

const EVENT_MESSAGES = {
  0: 'Ready — launch an 8-drone ephemeral subnet mission on Subnet 1.',
  1: 'Mission initialized on Subnet 1: 3 BFT Validator Relays + 5 mobile search & verification drones deployed.',
  2: 'CBBA Frontier Auction executed: Scouts deconflicted high-uncertainty sectors as moving contacts drifted.',
  3: 'Candidate signal detected (1/2 bearing angles)! Flank from an orthogonal quadrant to verify before dispatch.',
  4: '2-Angle Sensor Quorum reached! True moving objective confirmed — Specialist unit vectoring in.',
  5: 'Multi-angle quorum exposed a False Signal / Decoy! Filtered cleanly without wasting scarce payload.',
  6: 'Specialist payload delivered on confirmed moving objective!',
  7: 'Premature dispatch hit a False Signal / Dummy Decoy (-1 scarce Specialist charge)! Wait for 2-angle quorum.',
  8: 'Commit-Reveal Screen / Relay Pulse active: local hazard suppressed & nearby drone batteries boosted.',
  9: 'Client drone lost to hazard attrition — surviving Scouts re-partitioned its sectors while 3/3 BFT Relays held!',
  10: 'VICTORY — All 3 moving objectives verified and resolved with uninterrupted BFT subnet finality!',
};

const SWARM_GUIDE_SPEC = {
  icon: '🛸',
  title: 'SwarmMesh — Autonomous Area Search, Identity & Quorum Guide',
  accent: '#38bdf8',
  tagline:
    'One shared Halt-Free Subroutine powering both Disaster Search & Rescue and Stylized Sci-Fi Tactical Grid missions on Subnet 1.',
  welcomePrimaryLabel: '🚀 Launch Swarm Mission',
  quickSteps: [
    {
      num: '1',
      title: 'Dynamic Moving-Subject Area Search',
      body: 'Swept grid cells diffuse back toward uncertainty (+10/tick) because contacts move. Scouts run an on-chain zero-overlap frontier auction every block.',
    },
    {
      num: '2',
      title: '2-Angle Quorum Defeats False Signals & Decoys',
      body: '4 of the 7 moving contacts are false thermal glare / dummy holo-decoys. Observe from 2 distinct bearing quadrants (NE/NW/SW/SE) before committing your 3 Specialist charges!',
    },
    {
      num: '3',
      title: 'BFT Relay Validators vs. Mobile Client Drones',
      body: '3 perimeter Relays hold BFT validator consensus weight outside hazard zones, while Scouts, Decoys & Specialists run as authenticated client nodes so attrition never halts finality.',
    },
  ],
  tabs: {
    quickstart: `
      <div class="slx-gg-hero">
        <div class="slx-gg-hero-title">🧭 Shared Search + Identity HFS Core</div>
        <p>
          Switch freely between <strong>🛟 Disaster SAR</strong> and <strong>🛸 Sci-Fi Tactical Grid</strong> in the right panel.
          Click <strong>⚡ Auto Swarm Tick</strong> to let the on-chain CBBA planner sweep frontiers, flank 1/2-angle signals, and auto-dispatch once confirmed—or click any grid cell to issue tactical overrides!
        </p>
      </div>`,
  },
};

const wallet = new SlxWalletManager();
let rpcUrl = getDefaultNodeWsUrl();
let contractAddr = '';
let stopWatcher = null;
let unifiedHdr = null;
let smGuide = null;

let uiMode = 0; // 0 = SAR, 1 = Sci-Fi
let selectedCmd = 0; // 0 = Auto, 1 = Flank, 2 = Screen/Relay, 3 = Manual Dispatch
let selectedCell = { x: 5, y: 5 };
let selectedUnitIdx = 3;
let selectedContactIdx = 0;
let txBusy = false;
let hasRecordedAssoc = false;

let overview = null;
let animStartMs = 0;
const ANIM_DUR_MS = 620;
const nickCache = new Map();

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sectorCode(x, y) {
  const col = String.fromCharCode(65 + Math.max(0, Math.min(9, Number(x) || 0)));
  return `${col}${Math.max(0, Math.min(9, Number(y) || 0)) + 1}`;
}

function decodeOverviewHex(rawHex) {
  const b = hexToBytes(rawHex);
  if (b.length < 314) return null;

  const globalStats = {
    totalMissions: readU32BE(b, 0),
    totalRescues: readU32BE(b, 4),
    totalFiltered: readU32BE(b, 8),
    totalVictories: readU32BE(b, 12),
  };

  const mission = {
    status: b[16],
    mode: b[17],
    round: b[18],
    maxRounds: b[19],
    validatorsAlive: b[20],
    clientsAlive: b[21],
    specialistCharges: b[22],
    confirmedResolved: b[23],
    falseFiltered: b[24],
    falseDispatches: b[25],
    areaCoveragePct: b[26],
    lastEventCode: b[27],
    score: readU16BE(b, 28),
    bestScore: readU16BE(b, 30),
    missionsPlayed: readU16BE(b, 32),
    victoriesWon: readU16BE(b, 34),
    badgesMask: b[36],
    lastCmdKind: b[37],
    lastTargetX: b[38],
    lastTargetY: b[39],
    seedTagHex: bytesToHex(b.slice(40, 48), true),
  };

  let pos = 48;
  const units = [];
  for (let i = 0; i < 8; i++) {
    units.push({
      idx: i,
      role: b[pos],
      status: b[pos + 1],
      x: b[pos + 2],
      y: b[pos + 3],
      prevX: b[pos + 4],
      prevY: b[pos + 5],
      goalX: b[pos + 6],
      goalY: b[pos + 7],
      battery: b[pos + 8],
      isValidator: b[pos + 9] === 1,
      commitTag: '0x' + readU16BE(b, pos + 10).toString(16).padStart(4, '0'),
    });
    pos += 12;
  }

  const contacts = [];
  for (let c = 0; c < 7; c++) {
    contacts.push({
      idx: c,
      publicClass: b[pos],
      x: b[pos + 1],
      y: b[pos + 2],
      prevX: b[pos + 3],
      prevY: b[pos + 4],
      quadrantMask: b[pos + 5],
      confidencePct: b[pos + 6],
      lastSeenRound: b[pos + 7],
    });
    pos += 8;
  }

  const hazards = [];
  for (let h = 0; h < 2; h++) {
    hazards.push({
      idx: h,
      x: b[pos],
      y: b[pos + 1],
      radius: b[pos + 2],
      suppressedTurns: b[pos + 3],
      kind: b[pos + 4],
    });
    pos += 6;
  }

  const uncertainty = Array.from(b.slice(pos, pos + 100));
  pos += 100;

  const leaderCount = b[pos] || 0;
  const logCount = b[pos + 1] || 0;
  pos += 2;

  const leaders = [];
  for (let i = 0; i < leaderCount && pos + 28 <= b.length; i++) {
    leaders.push({
      identity: bytesToHex(b.slice(pos, pos + 20), true).toLowerCase(),
      mode: b[pos + 20],
      status: b[pos + 21],
      round: b[pos + 22],
      falseFiltered: b[pos + 23],
      bestScore: readU16BE(b, pos + 24),
      victories: readU16BE(b, pos + 26),
    });
    pos += 28;
  }

  const logs = [];
  for (let i = 0; i < logCount && pos + 28 <= b.length; i++) {
    logs.push({
      identity: bytesToHex(b.slice(pos, pos + 20), true).toLowerCase(),
      mode: b[pos + 20],
      status: b[pos + 21],
      eventCode: b[pos + 22],
      round: b[pos + 23],
      resolved: b[pos + 24],
      filtered: b[pos + 25],
      score: readU16BE(b, pos + 26),
    });
    pos += 28;
  }

  return { globalStats, mission, units, contacts, hazards, uncertainty, leaders, logs };
}

async function resolveNick(addr) {
  if (!addr || addr === ZERO_ADDR) return 'Unknown';
  const low = addr.toLowerCase();
  if (nickCache.has(low)) return nickCache.get(low);
  const n = await readOnChainIdentityNickname(rpcUrl, low).catch(() => '');
  const label = n ? `@${n}` : shortAddr(low);
  nickCache.set(low, label);
  return label;
}

async function refreshOnChainState(triggerAnim = false) {
  if (!contractAddr) return;
  try {
    const idRec = await wallet.resolveVerifiedIdentity(rpcUrl).catch(() => null);
    const myId = idRec?.identityAddr || ZERO_ADDR;
    const rawHex = await slxNodeRpc(rpcUrl, 'eth_call', [
      { to: contractAddr, data: encodeAbi('getOverview(address)', [['address', myId]]) },
      'latest',
    ]);
    const parsed = decodeOverviewHex(rawHex);
    if (parsed) {
      const roundChanged = overview?.mission?.round !== parsed.mission.round;
      overview = parsed;
      if (parsed.mission.status === 1) {
        uiMode = parsed.mission.mode === 1 ? 1 : 0;
      }
      if (triggerAnim || roundChanged) {
        animStartMs = performance.now();
      }
      const addrs = [
        ...parsed.leaders.map((l) => l.identity),
        ...parsed.logs.map((l) => l.identity),
      ];
      Promise.all([...new Set(addrs)].map((a) => resolveNick(a))).then(() => renderRanksPane());
      renderAllUI();
    }
  } catch (err) {
    console.warn('[SwarmMesh] refresh warning:', err);
  }
}

async function sendSwarmTx(dataHex, titleText, subText) {
  if (txBusy || !contractAddr) return;
  txBusy = true;
  const overlay = document.getElementById('canvasTxOverlay');
  document.getElementById('lblTxTitle').textContent = titleText;
  document.getElementById('lblTxSub').textContent = subText;
  if (overlay) overlay.style.display = 'flex';
  renderAllUI();

  try {
    const idRec = await wallet.ensureIdentityWithPrompt({
      rpcUrl,
      appName: 'SwarmMesh Autonomous Subnet',
    });
    const myId = idRec.identityAddr.toLowerCase();
    const myEoa = wallet.keypair.address;
    const myPriv = wallet.keypair.privateKey;
    const chainId = BigInt(await slxNodeRpc(rpcUrl, 'eth_chainId', []));
    const nonce = BigInt(await slxNodeRpc(rpcUrl, 'eth_getTransactionCount', [myEoa, 'latest']));

    const finalData =
      typeof dataHex === 'function' ? dataHex(myId) : dataHex;

    const signed = signOrderedLexiconTx({
      privateKey: myPriv,
      nonce,
      to: contractAddr,
      data: finalData,
      gasLimit: 6_500_000n,
      chainId,
      extraTargets: [contractAddr, myId],
    });
    const txHash = await slxNodeRpc(rpcUrl, 'eth_sendRawTransaction', [signed.raw]);
    wallet.recordExternalRpcTx?.({
      txHash,
      rawTx: signed.raw,
      from: myEoa,
      to: contractAddr,
      contractLabel: 'SwarmMesh',
      fnLabel: titleText,
      dataHex: finalData,
    });
    const rcpt = await slxWaitForReceipt((m, p) => slxNodeRpc(rpcUrl, m, p), txHash, {
      timeoutMs: 40_000,
      fallbackPollMs: 240,
    });
    if (!rcpt || rcpt.status !== '0x1') {
      throw new Error('Transaction reverted on Subnet 1');
    }

    if (!hasRecordedAssoc) {
      hasRecordedAssoc = true;
      wallet
        .setHfsAssociation({
          hfsAddr: contractAddr,
          typeName: 'SWARM_MESH',
          status: 2,
          label: 'SwarmMesh Autonomous Subnet',
          rpcUrl,
        })
        .catch(() => {});
    }

    await refreshOnChainState(true);
  } catch (err) {
    alert(`SwarmMesh transaction note: ${err?.message || err}`);
  } finally {
    txBusy = false;
    if (overlay) overlay.style.display = 'none';
    renderAllUI();
  }
}

async function launchNewMissionOnChain() {
  const saltHex = bytesToHex(randomBytes(32), true);
  const mMeta = MODE_META[uiMode] || MODE_META[0];
  await sendSwarmTx(
    (myId) =>
      encodeAbi('startMission(address,uint64,bytes32)', [
        ['address', myId],
        ['uint64', BigInt(uiMode)],
        ['bytes32', saltHex],
      ]),
    `🚀 Launching ${mMeta.title} Subnet…`,
    'Sealing 3 BFT Relay Validators, 5 mobile drones & commit-reveal blip tags'
  );
}

async function executeMissionStepOnChain(overrideCmd = null, overrideIdx = null, ox = null, oy = null) {
  if (!overview || overview.mission.status !== 1) {
    await launchNewMissionOnChain();
    return;
  }
  const cmd = overrideCmd !== null ? overrideCmd : selectedCmd;
  let tIdx = overrideIdx !== null ? overrideIdx : 0;
  if (overrideIdx === null) {
    tIdx = cmd === 3 ? selectedContactIdx : selectedUnitIdx;
  }
  const tx = ox !== null ? ox : selectedCell.x;
  const ty = oy !== null ? oy : selectedCell.y;

  const labels = {
    0: ['⚡ Executing Autonomous CBBA Swarm Tick…', 'Diffusing uncertainty, auctioning frontiers & fusing 2-angle quorum'],
    1: [`🧭 Vectoring Recon Unit to Sector ${sectorCode(tx, ty)}…`, 'Flanking from orthogonal bearing quadrant'],
    2: [`🛡️ Triggering ${MODE_META[uiMode].screenBtn} at ${sectorCode(tx, ty)}…`, 'Suppressing local hazard & boosting mesh battery'],
    3: [`🎯 Dispatching ${MODE_META[uiMode].specialistName} to Contact #${tIdx + 1}…`, 'Committing scarce Specialist payload charge'],
  };
  const [tTitle, tSub] = labels[cmd] || labels[0];

  await sendSwarmTx(
    (myId) =>
      encodeAbi('stepMission(address,uint64,uint64,uint64,uint64)', [
        ['address', myId],
        ['uint64', BigInt(cmd)],
        ['uint64', BigInt(tIdx)],
        ['uint64', BigInt(tx)],
        ['uint64', BigInt(ty)],
      ]),
    tTitle,
    tSub
  );
}

async function switchMode(newMode) {
  uiMode = newMode === 1 ? 1 : 0;
  document.body.setAttribute('data-sm-mode', String(uiMode));
  renderAllUI();
  if (overview?.mission?.status === 1 && overview.mission.mode !== uiMode && !txBusy) {
    await sendSwarmTx(
      (myId) =>
        encodeAbi('setScenarioMode(address,uint64)', [
          ['address', myId],
          ['uint64', BigInt(uiMode)],
        ]),
      `🌗 Switching Active Subnet to ${MODE_META[uiMode].title}…`,
      'Updating shared SwarmMesh HFS scenario mode on Subnet 1'
    );
  }
}

// ---------------------------------------------------------------------------
// UI Rendering
// ---------------------------------------------------------------------------

function getPreviewUnits() {
  return [
    { idx: 0, role: 1, status: 1, x: 0, y: 4, prevX: 0, prevY: 4, goalX: 0, goalY: 5, battery: 100, isValidator: true, commitTag: '0xa4f1' },
    { idx: 1, role: 1, status: 1, x: 4, y: 0, prevX: 4, prevY: 0, goalX: 5, goalY: 0, battery: 100, isValidator: true, commitTag: '0x7c2e' },
    { idx: 2, role: 1, status: 1, x: 9, y: 4, prevX: 9, prevY: 4, goalX: 9, goalY: 5, battery: 100, isValidator: true, commitTag: '0x39b8' },
    { idx: 3, role: 2, status: 1, x: 2, y: 2, prevX: 1, prevY: 2, goalX: 3, goalY: 3, battery: 96, isValidator: false, commitTag: '0xd104' },
    { idx: 4, role: 2, status: 1, x: 7, y: 2, prevX: 8, prevY: 2, goalX: 6, goalY: 4, battery: 96, isValidator: false, commitTag: '0x88e3' },
    { idx: 5, role: 3, status: 1, x: 2, y: 7, prevX: 2, prevY: 7, goalX: 3, goalY: 5, battery: 98, isValidator: false, commitTag: '0x5f90' },
    { idx: 6, role: 3, status: 1, x: 7, y: 7, prevX: 7, prevY: 7, goalX: 6, goalY: 6, battery: 98, isValidator: false, commitTag: '0xc217' },
    { idx: 7, role: 4, status: 1, x: 4, y: 9, prevX: 4, prevY: 9, goalX: 4, goalY: 6, battery: 100, isValidator: false, commitTag: '0x91ab' },
  ];
}

function renderAllUI() {
  const mMeta = MODE_META[uiMode] || MODE_META[0];
  document.body.setAttribute('data-sm-mode', String(uiMode));

  document.getElementById('lblModeEyebrow').textContent = mMeta.eyebrow;
  document.getElementById('lblModeTitle').textContent = mMeta.title;
  document.getElementById('btnModeSar').classList.toggle('active', uiMode === 0);
  document.getElementById('btnModeScifi').classList.toggle('active', uiMode === 1);
  document.getElementById('btnCmdScreenTab').textContent = mMeta.screenBtn;

  // Canvas legend chips
  document.getElementById('canvasLegendHud').innerHTML =
    `<span class="sm-legend-chip">⬡ 3 BFT Relays</span>` +
    `<span class="sm-legend-chip">🛸 2 Scouts + 2 ${uiMode === 1 ? 'Holo-Decoys' : 'Verifiers'}</span>` +
    `<span class="sm-legend-chip">⚠️ 1/2 Unverified &rarr; ✅ 2/2 Quorum</span>` +
    `<span class="sm-legend-chip">🎭 ${esc(mMeta.falseLabel)}</span>`;

  const mis = overview?.mission;
  const active = mis?.status === 1;
  const round = mis?.round || 0;
  const maxR = mis?.maxRounds || 12;

  // Timeline pips
  let pipsHtml = '';
  for (let r = 1; r <= maxR; r++) {
    const cls = r <= round ? 'done' : r === round + 1 && active ? 'cur' : '';
    pipsHtml += `<span class="sm-pip ${cls}">${r}</span>`;
  }
  document.getElementById('roundPipsMount').innerHTML = pipsHtml;

  const uncVal = overview?.uncertainty?.[selectedCell.y * GRID_W + selectedCell.x] ?? 90;
  document.getElementById('selectedSectorPill').textContent =
    `📍 Sector ${sectorCode(selectedCell.x, selectedCell.y)} (Uncertainty ${uncVal}%) · Click grid to target`;

  // Command tabs & primary button
  document.querySelectorAll('.sm-cmd-tab').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.getAttribute('data-cmd')) === selectedCmd);
  });

  const btnExec = document.getElementById('btnExecuteStep');
  btnExec.disabled = txBusy;
  if (!active) {
    btnExec.textContent =
      mis?.status === 3
        ? '🏆 Victory! Launch Next Mission'
        : mis?.status === 2
        ? '🔄 Launch New Mission'
        : '🚀 Launch Swarm Mission';
  } else {
    const cmdBtnLabels = {
      0: `⚡ Auto Swarm Tick (T${round + 1})`,
      1: `🧭 Flank ${sectorCode(selectedCell.x, selectedCell.y)} (T${round + 1})`,
      2: `${mMeta.screenBtn} @ ${sectorCode(selectedCell.x, selectedCell.y)}`,
      3: `🎯 Dispatch to Contact #${selectedContactIdx + 1}`,
    };
    btnExec.textContent = cmdBtnLabels[selectedCmd] || cmdBtnLabels[0];
  }

  const cmdDescriptions = {
    0: `On-chain CBBA planner diffuses cell uncertainty (+10%), auctions non-overlapping frontiers across Scouts, flanks 1/2-angle contacts for 2-quadrant quorum, and dispatches ${mMeta.specialistName} once confirmed.`,
    1: `Override-vector Unit #${selectedUnitIdx + 1} to Sector ${sectorCode(selectedCell.x, selectedCell.y)} to sweep uncertainty or complete an orthogonal 2nd bearing quadrant.`,
    2:
      uiMode === 1
        ? `Reveal a commit-reveal Holo-Decoy at Sector ${sectorCode(selectedCell.x, selectedCell.y)} to lock nearby Radar Interceptors on cooldown for 3 ticks and boost nearby batteries (+18%).`
        : `Trigger an Emergency Mesh Relay & Recharge Pulse at Sector ${sectorCode(selectedCell.x, selectedCell.y)} to calm local storm squall interference for 3 ticks and recharge nearby drones (+18%).`,
    3: `Force-dispatch ${mMeta.specialistName} (${mis?.specialistCharges ?? 3} charges left) to Contact #${selectedContactIdx + 1}. Warning: dispatching before 2/2 quorum risks wasting a charge on a ${mMeta.falseLabel}!`,
  };
  document.getElementById('cmdDescMount').textContent = cmdDescriptions[selectedCmd];

  // KPI Grid
  const valAlive = mis ? mis.validatorsAlive : 3;
  const cliAlive = mis ? mis.clientsAlive : 5;
  const cov = mis ? mis.areaCoveragePct : 14;
  const chg = mis ? mis.specialistCharges : 3;
  const res = mis ? mis.confirmedResolved : 0;
  const flt = mis ? mis.falseFiltered : 0;
  document.getElementById('kpiGridMount').innerHTML = `
    <div class="sm-kpi"><div class="sm-kpi-lbl">BFT Relays</div><div class="sm-kpi-val" style="color:#34d399;">⬡ ${valAlive}/3</div></div>
    <div class="sm-kpi"><div class="sm-kpi-lbl">Client Units</div><div class="sm-kpi-val" style="color:#38bdf8;">🛸 ${cliAlive}/5</div></div>
    <div class="sm-kpi"><div class="sm-kpi-lbl">Area Swept</div><div class="sm-kpi-val">${cov}%</div></div>
    <div class="sm-kpi"><div class="sm-kpi-lbl">Objectives</div><div class="sm-kpi-val" style="color:#34d399;">🎯 ${res}/3</div></div>
    <div class="sm-kpi"><div class="sm-kpi-lbl">Filtered</div><div class="sm-kpi-val" style="color:#fbbf24;">🎭 ${flt}/4</div></div>
    <div class="sm-kpi"><div class="sm-kpi-lbl">Payloads / Score</div><div class="sm-kpi-val">📦 ${chg} · ${mis?.score ?? 0}p</div></div>
  `;

  // Event diagnostic box
  const evCode = mis?.lastEventCode || 0;
  document.getElementById('eventDiagBox').innerHTML =
    `<strong>Tick ${round}/${maxR}:</strong> ${esc(EVENT_MESSAGES[evCode] || EVENT_MESSAGES[0])}`;

  renderContactsAndFleet(mMeta);
  renderIdentityAndQuorum(mMeta);
  renderRanksPane();
}

function renderContactsAndFleet(mMeta) {
  const contacts = overview?.contacts || [];
  const visible = contacts.filter((c) => c.publicClass > 0);
  document.getElementById('lblContactsCount').textContent = `${visible.length}/7 detected`;

  const cMount = document.getElementById('contactsListMount');
  if (!visible.length) {
    cMount.innerHTML = `<div class="sm-row-card" style="color:#94a3b8;">7 moving contacts hidden in fog-of-war (3 ${esc(mMeta.trueLabel)}s + 4 ${esc(mMeta.falseLabel)}s). Step the swarm to sweep sectors!</div>`;
  } else {
    cMount.innerHTML = visible
      .map((c) => {
        const qNames = [
          ['NE', 1 << 0],
          ['NW', 1 << 1],
          ['SW', 1 << 2],
          ['SE', 1 << 3],
          ['🔍', 1 << 4],
        ];
        const pips = qNames
          .map(
            ([lbl, bit]) =>
              `<span class="sm-qpip ${(c.quadrantMask & bit) !== 0 ? 'on' : ''}">${lbl}</span>`
          )
          .join('');

        let badge = '';
        let rowCls = '';
        let actions = '';
        if (c.publicClass === 1) {
          rowCls = 'unverified';
          badge = `⚠️ ${esc(mMeta.unverifiedLabel)}`;
          actions =
            `<button type="button" class="sm-btn sm-btn-xs sm-btn-cyan" data-flank-c="${c.idx}">🧭 Flank</button>` +
            `<button type="button" class="sm-btn sm-btn-xs sm-btn-ghost" data-disp-c="${c.idx}" title="Risky manual dispatch before 2/2 quorum">🎯</button>`;
        } else if (c.publicClass === 2) {
          rowCls = 'confirmed';
          badge = `✅ Confirmed ${esc(mMeta.trueLabel)}`;
          actions = `<button type="button" class="sm-btn sm-btn-xs sm-btn-primary" data-disp-c="${c.idx}">🎯 Dispatch</button>`;
        } else if (c.publicClass === 3) {
          rowCls = 'false-sig';
          badge = `🎭 Filtered ${esc(mMeta.falseLabel)}`;
        } else if (c.publicClass === 4) {
          rowCls = 'confirmed';
          badge = `🏆 ${esc(mMeta.resolvedLabel)}`;
        }

        return `
          <div class="sm-contact-row ${rowCls}">
            <div>
              <div><strong>#${c.idx + 1} · ${sectorCode(c.x, c.y)}</strong> — ${badge}</div>
              <div class="sm-quad-pips mono">${pips} <span style="color:#94a3b8;margin-left:4px;">conf ${c.confidencePct}%</span></div>
            </div>
            <div style="display:flex;gap:4px;">${actions}</div>
          </div>`;
      })
      .join('');
  }

  const units = overview?.units || getPreviewUnits();
  const aliveCnt = units.filter((u) => u.status !== 3).length;
  document.getElementById('lblFleetAlive').textContent = `${aliveCnt}/8 online`;

  document.getElementById('fleetGridMount').innerHTML = units
    .map((u) => {
      const rName = mMeta.unitNames[u.role] || 'Drone';
      const off = u.status === 3;
      const sel = u.idx === selectedUnitIdx;
      const batColor = u.battery > 50 ? '#10b981' : u.battery > 22 ? '#f59e0b' : '#fb7185';
      return `
        <div class="sm-unit-chip ${off ? 'offline' : ''} ${sel ? 'selected' : ''}" data-unit-idx="${u.idx}">
          <div style="display:flex;justify-content:space-between;gap:4px;">
            <strong>#${u.idx + 1} ${esc(rName)}</strong>
            <span class="mono" style="color:#94a3b8;">${off ? 'OFF' : sectorCode(u.x, u.y)}</span>
          </div>
          <div class="mono" style="font-size:0.59rem;color:#94a3b8;margin-top:2px;">
            ${u.isValidator ? '⬡ BFT Validator' : `Blip ${u.commitTag}`} · ${u.battery}%
          </div>
          <div class="sm-bat-bar"><div class="sm-bat-fill" style="width:${u.battery}%;background:${batColor};"></div></div>
        </div>`;
    })
    .join('');
}

function renderIdentityAndQuorum(mMeta) {
  const units = overview?.units || getPreviewUnits();
  const vals = units.filter((u) => u.isValidator);
  const clients = units.filter((u) => !u.isValidator);
  const valAlive = vals.filter((u) => u.status !== 3).length;

  document.getElementById('lblQuorumHealth').textContent = `${valAlive}/3 BFT Finality`;
  document.getElementById('quorumArchMount').innerHTML = `
    <div class="sm-tier-card" style="border-color:rgba(16,185,129,0.38);">
      <div style="font-weight:800;color:#6ee7b7;margin-bottom:3px;">⬡ Tier 1: Persistent BFT Validator Quorum (${valAlive}/3 Relays)</div>
      <div>Units #1–#3 patrol the safe outer perimeter so <code>3f + 1</code> subnet block consensus never halts even when interior units take attrition.</div>
    </div>
    <div class="sm-tier-card" style="border-color:rgba(56,189,248,0.34);">
      <div style="font-weight:800;color:#7dd3fc;margin-bottom:3px;">🔐 Tier 2: Authenticated Non-Validator Client Units (${clients.filter((u) => u.status !== 3).length}/5)</div>
      <div>Mobile Scouts, ${uiMode === 1 ? 'Commit-Reveal Holo-Decoys' : 'Optical Verifiers'} &amp; ${esc(mMeta.specialistName)} authenticate via subnet Identity keys and publish masked <code>keccak256</code> blip tags:</div>
      <div class="mono" style="margin-top:4px;font-size:0.62rem;color:#94a3b8;">
        ${clients.map((u) => `U${u.idx + 1}:${u.commitTag}${u.status === 2 ? '(REVEALED)' : ''}`).join(' · ')}
      </div>
    </div>
  `;

  const mask = overview?.mission?.badgesMask || 0;
  document.getElementById('lblBestScore').textContent = `Best ${overview?.mission?.bestScore ?? 0} pts`;
  document.getElementById('badgesMount').innerHTML = BADGE_DEFS.map((b) => {
    const on = (mask & b.bit) !== 0;
    return `
      <div class="sm-badge-item ${on ? 'unlocked' : ''}">
        <div style="font-weight:800;">${b.icon} ${esc(b.title)}</div>
        <div style="color:#94a3b8;margin-top:2px;">${esc(b.desc)}</div>
      </div>`;
  }).join('');
}

function renderRanksPane() {
  const gs = overview?.globalStats;
  document.getElementById('lblGlobalMissions').textContent =
    `${gs?.totalMissions ?? 0} runs · ${gs?.totalVictories ?? 0} wins`;

  const leaders = overview?.leaders || [];
  const lMount = document.getElementById('leadersMount');
  if (!leaders.length) {
    lMount.innerHTML = `<div class="sm-row-card" style="color:#94a3b8;">Complete a SwarmMesh tick on Subnet 1 to claim #1 on the Commander board!</div>`;
  } else {
    lMount.innerHTML = leaders
      .map((l, idx) => {
        const who = nickCache.get(l.identity) || shortAddr(l.identity);
        const modeIcon = l.mode === 1 ? '🛸' : '🛟';
        return `
          <div class="sm-row-card">
            <span><strong>#${idx + 1}</strong> ${esc(who)} ${modeIcon}</span>
            <span class="mono" style="color:#34d399;"><strong>${l.bestScore} pts</strong> · ${l.victories}W · 🎭${l.falseFiltered}</span>
          </div>`;
      })
      .join('');
  }

  const logs = (overview?.logs || []).slice().reverse();
  const gMount = document.getElementById('logsMount');
  if (!logs.length) {
    gMount.innerHTML = `<div class="sm-row-card" style="color:#94a3b8;">Waiting for first SwarmMesh telemetry event…</div>`;
  } else {
    gMount.innerHTML = logs
      .slice(0, 6)
      .map((g) => {
        const who = nickCache.get(g.identity) || shortAddr(g.identity);
        return `
          <div class="sm-row-card">
            <span>${g.mode === 1 ? '🛸' : '🛟'} ${esc(who)} · T${g.round}</span>
            <span class="mono">🎯${g.resolved}/3 · 🎭${g.filtered} · ${g.score}p</span>
          </div>`;
      })
      .join('');
  }
}

// ---------------------------------------------------------------------------
// 60-FPS Interactive Tactical Arena Canvas
// ---------------------------------------------------------------------------

function getGridGeometry(canvas) {
  const w = canvas.width;
  const h = canvas.height;
  const padL = 42;
  const padT = 26;
  const padR = 22;
  const padB = 34;
  const availW = w - padL - padR;
  const availH = h - padT - padB;
  const cell = Math.floor(Math.min(availW / GRID_W, availH / GRID_H));
  const gridPxW = cell * GRID_W;
  const gridPxH = cell * GRID_H;
  const ox = Math.floor(padL + (availW - gridPxW) / 2);
  const oy = Math.floor(padT + (availH - gridPxH) / 2);
  return { ox, oy, cell, gridPxW, gridPxH };
}

function renderCanvasFrame(nowMs) {
  const canvas = document.getElementById('swarmCanvas');
  if (canvas) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const { ox, oy, cell, gridPxW, gridPxH } = getGridGeometry(canvas);
    const t = Math.min(1, Math.max(0, (nowMs - animStartMs) / ANIM_DUR_MS));
    const ease = 1 - (1 - t) * (1 - t);
    const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.004);

    // Background
    ctx.fillStyle = uiMode === 1 ? '#060816' : '#04101d';
    ctx.fillRect(0, 0, w, h);

    // 1. Draw 10x10 Bayesian Probability-Diffusion Heatmap
    const uncArr = overview?.uncertainty;
    for (let gy = 0; gy < GRID_H; gy++) {
      for (let gx = 0; gx < GRID_W; gx++) {
        const unc = uncArr ? uncArr[gy * GRID_W + gx] : (gx === 0 || gx === 9 || gy === 0 ? 25 : 88);
        const px = ox + gx * cell;
        const py = oy + gy * cell;
        const alpha = (unc / 100) * 0.34;

        if (uiMode === 1) {
          ctx.fillStyle = unc < 20
            ? 'rgba(56, 189, 248, 0.08)'
            : `rgba(168, 85, 247, ${alpha.toFixed(3)})`;
        } else {
          ctx.fillStyle = unc < 20
            ? 'rgba(16, 185, 129, 0.09)'
            : `rgba(245, 158, 11, ${alpha.toFixed(3)})`;
        }
        ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);

        ctx.strokeStyle = 'rgba(148, 163, 184, 0.13)';
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, py + 0.5, cell, cell);
      }
    }

    // Axis labels A..J and 1..10
    ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    for (let gx = 0; gx < GRID_W; gx++) {
      ctx.fillText(String.fromCharCode(65 + gx), ox + gx * cell + cell / 2, oy - 8);
    }
    ctx.textAlign = 'right';
    for (let gy = 0; gy < GRID_H; gy++) {
      ctx.fillText(String(gy + 1), ox - 8, oy + gy * cell + cell / 2 + 3);
    }

    // Selected cell highlight reticle
    const selPx = ox + selectedCell.x * cell;
    const selPy = oy + selectedCell.y * cell;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.lineWidth = 2;
    ctx.strokeRect(selPx + 2, selPy + 2, cell - 4, cell - 4);

    // 2. Draw Hazard / Automated Radar Interceptor Zones
    const hazards = overview?.hazards || [
      { x: 3, y: 4, radius: 1, suppressedTurns: 0 },
      { x: 6, y: 5, radius: 1, suppressedTurns: 0 },
    ];
    for (const hz of hazards) {
      const hcx = ox + (hz.x + 0.5) * cell;
      const hcy = oy + (hz.y + 0.5) * cell;
      const hRad = (hz.radius + 0.45) * cell;
      ctx.save();
      ctx.beginPath();
      ctx.arc(hcx, hcy, hRad, 0, Math.PI * 2);
      if (hz.suppressedTurns > 0) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.10)';
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      } else {
        ctx.fillStyle = uiMode === 1 ? 'rgba(244, 63, 94, 0.11)' : 'rgba(251, 146, 60, 0.11)';
        ctx.strokeStyle = uiMode === 1 ? 'rgba(244, 63, 94, 0.55)' : 'rgba(251, 146, 60, 0.55)';
      }
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.6;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    const units = overview?.units || getPreviewUnits();
    const unitCoords = units.map((u) => {
      const ix = u.prevX + (u.x - u.prevX) * ease;
      const iy = u.prevY + (u.y - u.prevY) * ease;
      return {
        ...u,
        cx: ox + (ix + 0.5) * cell,
        cy: oy + (iy + 0.5) * cell,
        gx: ox + (u.goalX + 0.5) * cell,
        gy: oy + (u.goalY + 0.5) * cell,
      };
    });

    // 3. Draw BFT Validator Relay Ring + Client Mesh Links
    const relays = unitCoords.filter((u) => u.isValidator && u.status !== 3);
    if (relays.length >= 2) {
      ctx.save();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.28)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      relays.forEach((r, idx) => {
        if (idx === 0) ctx.moveTo(r.cx, r.cy);
        else ctx.lineTo(r.cx, r.cy);
      });
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }

    // Uplink lines from each active client drone to nearest Relay Validator + frontier goal vector
    for (const u of unitCoords) {
      if (u.status === 3) continue;
      if (!u.isValidator && relays.length) {
        let bestR = relays[0];
        let bestD = Infinity;
        for (const r of relays) {
          const d = Math.hypot(u.cx - r.cx, u.cy - r.cy);
          if (d < bestD) {
            bestD = d;
            bestR = r;
          }
        }
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(u.cx, u.cy);
        ctx.lineTo(bestR.cx, bestR.cy);
        ctx.stroke();
      }
      if (Math.hypot(u.gx - u.cx, u.gy - u.cy) > 6) {
        ctx.save();
        ctx.strokeStyle = 'rgba(125, 211, 252, 0.28)';
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(u.cx, u.cy);
        ctx.lineTo(u.gx, u.gy);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 4. Draw Detected Moving Contacts + 4-Quadrant Bearing Compass Rings
    const contacts = overview?.contacts || [];
    for (const c of contacts) {
      if (c.publicClass === 0 || c.x >= GRID_W || c.y >= GRID_H) continue;
      const sx = c.prevX < GRID_W ? c.prevX : c.x;
      const sy = c.prevY < GRID_H ? c.prevY : c.y;
      const ccx = ox + (sx + (c.x - sx) * ease + 0.5) * cell;
      const ccy = oy + (sy + (c.y - sy) * ease + 0.5) * cell;

      // 4-Quadrant bearing arcs around contact
      const arcR = cell * 0.42;
      const quadAngles = [
        [-Math.PI / 2, 0, 1 << 0], // NE
        [-Math.PI, -Math.PI / 2, 1 << 1], // NW
        [Math.PI / 2, Math.PI, 1 << 2], // SW
        [0, Math.PI / 2, 1 << 3], // SE
      ];
      for (const [a0, a1, bit] of quadAngles) {
        const seen = (c.quadrantMask & bit) !== 0;
        ctx.beginPath();
        ctx.arc(ccx, ccy, arcR, a0 + 0.08, a1 - 0.08);
        ctx.strokeStyle = seen ? '#38bdf8' : 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = seen ? 2.6 : 1.2;
        ctx.stroke();
      }

      if (c.publicClass === 1) {
        // 1/2 Unverified Contact
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(ccx, ccy, 7 + pulse * 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (c.publicClass === 2) {
        // 2/2 Quorum Confirmed Objective
        ctx.fillStyle = '#10b981';
        ctx.beginPath();
        ctx.arc(ccx, ccy, 9 + pulse * 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (c.publicClass === 3) {
        // Exposed False Signal / Decoy
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(ccx - 6, ccy - 6);
        ctx.lineTo(ccx + 6, ccy + 6);
        ctx.moveTo(ccx + 6, ccy - 6);
        ctx.lineTo(ccx - 6, ccy + 6);
        ctx.stroke();
      } else if (c.publicClass === 4) {
        // Rescued / Secured
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(ccx, ccy, 8, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`C${c.idx + 1}`, ccx, ccy - arcR - 3);
    }

    // 5. Draw 8 Swarm Units
    const sweepAngle = (nowMs * 0.0024) % (Math.PI * 2);
    for (const u of unitCoords) {
      if (u.status === 3) {
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(u.cx, u.cy, 7, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }

      // Rotating Scout sensor cone
      if (u.role === 2 || u.role === 3) {
        const coneR = u.role === 2 ? cell * 1.45 : cell * 0.95;
        ctx.save();
        ctx.fillStyle = u.role === 2 ? 'rgba(56, 189, 248, 0.09)' : 'rgba(168, 85, 247, 0.09)';
        ctx.beginPath();
        ctx.moveTo(u.cx, u.cy);
        ctx.arc(u.cx, u.cy, coneR, sweepAngle + u.idx, sweepAngle + u.idx + 0.75);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      const colorByRole = {
        1: '#34d399', // BFT Relay Validator
        2: '#38bdf8', // Scout
        3: uiMode === 1 ? '#c084fc' : '#2dd4bf', // Holo-Decoy / Optical Verifier
        4: '#fbbf24', // Heavy Specialist
      };
      const col = colorByRole[u.role] || '#38bdf8';

      ctx.fillStyle = col;
      ctx.beginPath();
      if (u.isValidator) {
        // Hexagon for BFT Relay Validator
        for (let k = 0; k < 6; k++) {
          const ang = (Math.PI / 3) * k - Math.PI / 6;
          const vx = u.cx + Math.cos(ang) * 9;
          const vy = u.cy + Math.sin(ang) * 9;
          if (k === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
      } else {
        ctx.arc(u.cx, u.cy, u.role === 4 ? 9.5 : 7.5, 0, Math.PI * 2);
      }
      ctx.fill();

      ctx.lineWidth = u.idx === selectedUnitIdx ? 2.4 : 1.2;
      ctx.strokeStyle = u.idx === selectedUnitIdx ? '#ffffff' : 'rgba(15, 23, 42, 0.85)';
      ctx.stroke();

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      const tagText = u.isValidator ? `R${u.idx + 1}` : u.role === 4 ? 'SP' : `U${u.idx + 1}`;
      ctx.fillText(tagText, u.cx, u.cy + 3);
    }

    // Outer frame border
    ctx.strokeStyle = uiMode === 1 ? 'rgba(168, 85, 247, 0.35)' : 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(ox, oy, gridPxW, gridPxH);
  }
  requestAnimationFrame(renderCanvasFrame);
}

// ---------------------------------------------------------------------------
// Events & Boot
// ---------------------------------------------------------------------------

function bindEvents() {
  document.getElementById('btnModeSar')?.addEventListener('click', () => switchMode(0));
  document.getElementById('btnModeScifi')?.addEventListener('click', () => switchMode(1));
  document.getElementById('btnNewMission')?.addEventListener('click', () => launchNewMissionOnChain());
  document.getElementById('btnExecuteStep')?.addEventListener('click', () => executeMissionStepOnChain());

  document.getElementById('cmdTabsMount')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-cmd]');
    if (!btn || txBusy) return;
    selectedCmd = Number(btn.getAttribute('data-cmd'));
    renderAllUI();
  });

  document.getElementById('contactsListMount')?.addEventListener('click', (ev) => {
    const flankBtn = ev.target.closest('[data-flank-c]');
    if (flankBtn && !txBusy) {
      const ci = Number(flankBtn.getAttribute('data-flank-c'));
      const c = overview?.contacts?.[ci];
      if (c && c.x < GRID_W && c.y < GRID_H) {
        // Pick an unseen quadrant offset around contact (c.x, c.y)
        const offsets = [
          [1, -1, 1 << 0],
          [-1, -1, 1 << 1],
          [-1, 1, 1 << 2],
          [1, 1, 1 << 3],
        ];
        let fx = c.x;
        let fy = c.y;
        for (const [dx, dy, bit] of offsets) {
          if ((c.quadrantMask & bit) === 0) {
            fx = Math.max(0, Math.min(9, c.x + dx));
            fy = Math.max(0, Math.min(9, c.y + dy));
            break;
          }
        }
        selectedCell = { x: fx, y: fy };
        selectedCmd = 1;
        executeMissionStepOnChain(1, selectedUnitIdx, fx, fy);
      }
      return;
    }

    const dispBtn = ev.target.closest('[data-disp-c]');
    if (dispBtn && !txBusy) {
      const ci = Number(dispBtn.getAttribute('data-disp-c'));
      selectedContactIdx = ci;
      selectedCmd = 3;
      executeMissionStepOnChain(3, ci, selectedCell.x, selectedCell.y);
    }
  });

  document.getElementById('fleetGridMount')?.addEventListener('click', (ev) => {
    const chip = ev.target.closest('[data-unit-idx]');
    if (!chip) return;
    selectedUnitIdx = Number(chip.getAttribute('data-unit-idx'));
    renderAllUI();
  });

  const canvas = document.getElementById('swarmCanvas');
  canvas?.addEventListener('click', (ev) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const px = (ev.clientX - rect.left) * scaleX;
    const py = (ev.clientY - rect.top) * scaleY;
    const { ox, oy, cell } = getGridGeometry(canvas);
    const gx = Math.floor((px - ox) / cell);
    const gy = Math.floor((py - oy) / cell);
    if (gx >= 0 && gx < GRID_W && gy >= 0 && gy < GRID_H) {
      selectedCell = { x: gx, y: gy };
      const hitC = (overview?.contacts || []).find(
        (c) => c.publicClass > 0 && c.x === gx && c.y === gy
      );
      if (hitC) {
        selectedContactIdx = hitC.idx;
      }
      renderAllUI();
    }
  });

  const tabs = [
    { btn: 'tabSmContacts', pane: 'smContactsPane' },
    { btn: 'tabSmIdentity', pane: 'smIdentityPane' },
    { btn: 'tabSmRanks', pane: 'smRanksPane' },
  ];
  tabs.forEach(({ btn, pane }) => {
    document.getElementById(btn)?.addEventListener('click', () => {
      tabs.forEach((t) => {
        document.getElementById(t.btn)?.classList.toggle('active', t.btn === btn);
        const el = document.getElementById(t.pane);
        if (el) el.style.display = t.pane === pane ? 'flex' : 'none';
      });
    });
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
    subtitle: 'Autonomous Swarm Area Search, Identity & Multi-Angle Quorum HFS',
    rpcUrlFn: () => rpcUrl,
    getContractAddr: () => contractAddr || '',
    getContractLabel: () => 'SwarmMesh',
    onWalletSwitch: () => refreshOnChainState(true),
    extraElements: [document.getElementById('btnSwarmGuide')],
  });

  bindEvents();

  smGuide = mountSlxGameGuide({
    gameId: 'swarm-mesh',
    manualSpec: SWARM_GUIDE_SPEC,
    headerBtnEl: document.getElementById('btnSwarmGuide'),
    welcomeMountEl: document.getElementById('smWelcomeMount'),
    coachMountEl: document.getElementById('smCoachMount'),
    onWelcomePrimaryAction: () => launchNewMissionOnChain(),
  });

  renderAllUI();
  requestAnimationFrame(renderCanvasFrame);

  const { manifest } = await SlxHfsCache.hydrateWithManifest();
  const mountedDefault =
    typeof globalThis !== 'undefined' && globalThis.__SLX_MOUNTED_APP__?.defaultHfsAddr
      ? globalThis.__SLX_MOUNTED_APP__.defaultHfsAddr
      : '';
  const fallbackAddr =
    (mountedDefault && mountedDefault !== ZERO_ADDR ? mountedDefault : '') ||
    manifest?.swarmMesh?.contractAddr ||
    '0xb069c7261d98d2be690801eb302c4e82e7aaeb08';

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
