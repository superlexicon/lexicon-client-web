/**
 * SWARMMESH v2.0 (`app-sources/swarm-mesh/app.js`)
 *
 * Configurable 1–12 Drone Subnet Coordination, Formation Ingress, Error-Radius Area Search,
 * & Event-Driven Barrier Synchronization UI powered on-chain by `swarm_mesh.wasm` v2.0.
 */

import {
  hexToBytes,
  bytesToHex,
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
const TOPIC_LAUNCHED = keccak256Hex(utf8ToBytes('SwarmLaunched(address,uint64,uint64,uint64)')).toLowerCase();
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

const TARGET_TYPES = {
  1: 'Command Rig',
  2: 'Radar Array',
  3: 'Shield Core',
  4: 'Mobile Crawler',
};

const TARGET_STATES = {
  0: 'Unused',
  1: 'Intel Pending',
  2: 'Searching Area',
  3: 'Identified & Locked',
  4: '100% Searched — Absent',
  5: 'Synchronized Action Complete',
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
  2: 'Searching Radius',
  3: 'READY (Holding Lock)',
  4: 'READY (100% Swept)',
  5: 'Commenced on Event',
  6: 'Expended (Complete)',
  7: 'Disconnected / Offline',
};

const FORMATIONS = {
  0: 'V-Wedge',
  1: 'Line Abreast',
  2: 'Diamond',
  3: 'Echelon',
};

// Same 16 polar sector points as `SECTOR_OFFSETS_16` in `src/main.rs`
const SECTOR_OFFSETS_16 = [
  [27, -27],
  [-27, -27],
  [-27, 27],
  [27, 27],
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
];

const PRESETS = {
  exact: {
    ao: { xMin: 6, yMin: 6, xMax: 94, yMax: 94 },
    formation: 0,
    separation: 5,
    targets: [
      { type: 1, x: 30, y: 58, radius: 4, reconQuota: 1, engageQuota: 1, hint: 1 },
      { type: 2, x: 70, y: 30, radius: 4, reconQuota: 1, engageQuota: 1, hint: 1 },
    ],
    drones: [
      { classCode: 1, capability: 1 }, // Validator: Recon-Only
      { classCode: 1, capability: 3 }, // Validator: Recon + Action
      { classCode: 1, capability: 2 }, // Validator: Action-Only
      { classCode: 1, capability: 3 }, // Validator: Recon + Action
      { classCode: 2, capability: 0 }, // Non-Validator: Repeater
      { classCode: 4, capability: 0 }, // Non-Validator: Single-Use Pod
    ],
  },
  search: {
    ao: { xMin: 6, yMin: 6, xMax: 94, yMax: 94 },
    formation: 2,
    separation: 6,
    targets: [
      { type: 2, x: 28, y: 46, radius: 18, reconQuota: 2, engageQuota: 2, hint: 2 },
      { type: 3, x: 72, y: 38, radius: 16, reconQuota: 2, engageQuota: 2, hint: 2 },
    ],
    drones: [
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 3 },
      { classCode: 2, capability: 0 },
      { classCode: 3, capability: 0 },
      { classCode: 4, capability: 0 },
      { classCode: 4, capability: 0 },
    ],
  },
  missing: {
    ao: { xMin: 8, yMin: 8, xMax: 92, yMax: 92 },
    formation: 1,
    separation: 6,
    targets: [
      { type: 1, x: 26, y: 52, radius: 4, reconQuota: 1, engageQuota: 1, hint: 1 },
      { type: 4, x: 52, y: 34, radius: 16, reconQuota: 2, engageQuota: 1, hint: 2 },
      { type: 2, x: 76, y: 52, radius: 15, reconQuota: 2, engageQuota: 1, hint: 3 }, // Vacated / Absent!
    ],
    drones: [
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 3 },
      { classCode: 1, capability: 1 },
      { classCode: 1, capability: 2 },
      { classCode: 2, capability: 0 },
      { classCode: 3, capability: 0 },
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
let hasRecordedAssoc = false;
let animStartMs = 0;
let pulseCommandMs = 0;
const ANIM_DUR_MS = 560;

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
    tBytes[off] = clamp(t.type, 1, 4);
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
  if (b.length < 256) return null;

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
      slotInGroup: b[pos + 5],
      x: b[pos + 6],
      y: b[pos + 7],
      prevX: b[pos + 8],
      prevY: b[pos + 9],
      goalX: b[pos + 10],
      goalY: b[pos + 11],
      battery: b[pos + 12],
      searchPct: b[pos + 13],
      connected: b[pos + 14] === 1,
    });
    pos += 15;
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
    });
    pos += 12;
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
        `[Blk #${blk}] SwarmLaunched(#${mid}) — ${dc} drones launched toward ${tc} target zones`,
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
        `⚡ [Blk #${blk}] SwarmCommandIssued(#${mid}) — All ${rdy} live assigned drones ready! (Acquired mask=0b${acq.toString(2)}, Absent mask=0b${miss.toString(2)})`,
        'command-issued'
      );
      showCanvasBanner('📡 HFS EVENT: SwarmCommandIssued — Listening drones synchronized!');
    } else if (t0 === TOPIC_ACTION_EXECUTED && d.length >= 24) {
      const mid = Number(readU64BE(d, 0));
      const eng = Number(readU64BE(d, 8));
      pushEventItem(
        `✅ [Blk #${blk}] SwarmActionExecuted(#${mid}) — Listening drones executed simultaneously on ${eng} identified target(s)!`,
        'executed'
      );
      showCanvasBanner(`✅ Synchronized Execution Complete (${eng} target${eng === 1 ? '' : 's'})!`);
    }
  }
  return sawCommandIssued;
}

function pushEventItem(text, cls = 'normal') {
  eventFeed.unshift({ text, cls, ts: Date.now() });
  if (eventFeed.length > 40) eventFeed.length = 40;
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
  }, 5200);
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
      if (triggerAnim || stepChanged) {
        animStartMs = performance.now();
      }
      renderAllUI();
    }
  } catch (err) {
    console.warn('[SwarmMesh v2] refresh warning:', err);
  }
}

async function sendMissionTx(buildCalldataFn, titleText, subText) {
  if (txBusy || !contractAddr) return null;
  txBusy = true;
  const overlay = document.getElementById('canvasTxOverlay');
  document.getElementById('lblTxTitle').textContent = titleText;
  document.getElementById('lblTxSub').textContent = subText;
  if (overlay && !autoRunning) overlay.style.display = 'flex';
  renderAllUI();

  try {
    const idRec = await wallet.ensureIdentityWithPrompt({
      rpcUrl,
      appName: 'SwarmMesh Coordination Subnet',
    });
    const myId = idRec.identityAddr.toLowerCase();
    const myEoa = wallet.keypair.address;
    const myPriv = wallet.keypair.privateKey;
    const [chainIdHex, nonceHex] = await Promise.all([
      slxNodeRpc(rpcUrl, 'eth_chainId', []),
      slxNodeRpc(rpcUrl, 'eth_getTransactionCount', [myEoa, 'latest']),
    ]);
    const dataHex = buildCalldataFn(myId);
    const signed = signOrderedLexiconTx({
      privateKey: myPriv,
      nonce: BigInt(nonceHex),
      to: contractAddr,
      data: dataHex,
      gasLimit: 7_500_000n,
      chainId: BigInt(chainIdHex),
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
      dataHex,
    });
    const rcpt = await slxWaitForReceipt((m, p) => slxNodeRpc(rpcUrl, m, p), txHash, {
      timeoutMs: 42_000,
      fallbackPollMs: 220,
    });
    if (!rcpt || rcpt.status !== '0x1') {
      throw new Error('SwarmMesh HFS transaction reverted on Subnet 1');
    }

    if (!hasRecordedAssoc) {
      hasRecordedAssoc = true;
      wallet
        .setHfsAssociation({
          hfsAddr: contractAddr,
          typeName: 'SWARM_MESH',
          status: 2,
          label: 'SwarmMesh Coordination Subnet v2',
          rpcUrl,
        })
        .catch(() => {});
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
}

async function launchSwarmMission() {
  autoRunning = false;
  syncInputsIntoCfg();
  const blob = packConfigBlob();
  eventFeed = [];
  const res = await sendMissionTx(
    (myId) =>
      encodeAbi('launchMission(address,bytes)', [
        ['address', myId],
        ['bytes', blob],
      ]),
    `🚀 Launching ${cfgState.drones.length}-Drone Subnet Mission…`,
    `AO [${cfgState.ao.xMin}..${cfgState.ao.xMax}, ${cfgState.ao.yMin}..${cfgState.ao.yMax}] · ${FORMATIONS[cfgState.formation]} · ${cfgState.targets.length} Intel Targets`
  );
  if (res) {
    activateRightTab('tabSmProgress');
  }
}

async function stepSwarmOnce() {
  return sendMissionTx(
    (myId) => encodeAbi('stepMission(address)', [['address', myId]]),
    '⏭️ Stepping Formation Ingress & Error-Radius Search…',
    'Updating % target search coverage & checking live drone barrier'
  );
}

async function commenceOnEventLog() {
  return sendMissionTx(
    (myId) => encodeAbi('commenceOnCommandEvent(address)', [['address', myId]]),
    '⚡ Executing Synchronized Action on SwarmCommandIssued Event…',
    'All listening drones with acquired targets executing simultaneously'
  );
}

async function toggleAutoRun() {
  if (autoRunning) {
    autoRunning = false;
    renderAllUI();
    return;
  }
  if (!missionView || (missionView.header.phase !== 1 && missionView.header.phase !== 2)) {
    return;
  }
  autoRunning = true;
  renderAllUI();

  while (autoRunning) {
    const ph = missionView?.header?.phase || 0;
    if (ph === 1) {
      const res = await stepSwarmOnce();
      if (!res) break;
      // Drone event listener: the instant `SwarmCommandIssued` appears in receipt logs, trigger synchronized action!
      if (res.sawCommand || missionView?.header?.phase === 2) {
        await new Promise((r) => setTimeout(r, 380));
        if (!autoRunning) break;
        await commenceOnEventLog();
        break;
      }
    } else if (ph === 2) {
      await commenceOnEventLog();
      break;
    } else {
      break;
    }
    await new Promise((r) => setTimeout(r, 180));
  }
  autoRunning = false;
  renderAllUI();
}

async function toggleDroneConnectionOnChain(droneIdx, nextConnected) {
  autoRunning = false;
  await sendMissionTx(
    (myId) =>
      encodeAbi('setDroneConnection(address,uint64,uint64)', [
        ['address', myId],
        ['uint64', BigInt(droneIdx)],
        ['uint64', nextConnected ? 1n : 0n],
      ]),
    `${nextConnected ? '🔌 Reconnecting' : '✂️ Dropping'} Drone #${droneIdx + 1} Subnet Link…`,
    'Re-evaluating BFT validator quorum & live synchronization barrier'
  );
}

// ---------------------------------------------------------------------------
// Configurator & Right-Column Rendering
// ---------------------------------------------------------------------------

function syncInputsIntoCfg() {
  const xMinEl = document.getElementById('inpAoXMin');
  if (!xMinEl) return;
  cfgState.ao.xMin = clamp(xMinEl.value, 0, 80);
  cfgState.ao.xMax = clamp(document.getElementById('inpAoXMax').value, cfgState.ao.xMin + 15, 100);
  cfgState.ao.yMin = clamp(document.getElementById('inpAoYMin').value, 0, 80);
  cfgState.ao.yMax = clamp(document.getElementById('inpAoYMax').value, cfgState.ao.yMin + 15, 100);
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

  document.getElementById('cfgTargetsMount').innerHTML = cfgState.targets
    .map(
      (t, idx) => `
      <div class="sm-cfg-card ${idx === selectedCfgTargetIdx ? 'selected' : ''}" data-cfg-tcard="${idx}">
        <div class="sm-cfg-row">
          <strong>T${idx + 1} Intel</strong>
          <select data-t-field="type" data-t-idx="${idx}" style="max-width:130px;">
            ${Object.entries(TARGET_TYPES)
              .map(([k, v]) => `<option value="${k}" ${Number(k) === t.type ? 'selected' : ''}>${esc(v)}</option>`)
              .join('')}
          </select>
          <select data-t-field="hint" data-t-idx="${idx}" style="max-width:118px;" title="Simulated ground reality">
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
      </div>`
    )
    .join('');

  document.getElementById('cfgDronesMount').innerHTML = cfgState.drones
    .map((d, idx) => {
      const isVal = Number(d.classCode) === 1;
      return `
      <div class="sm-cfg-card">
        <div class="sm-cfg-row">
          <strong class="mono">D${idx + 1}</strong>
          <select data-d-field="classCode" data-d-idx="${idx}" style="max-width:128px;">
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
    1: ['Formation Ingress & Error-Radius Search', `STEP #${h?.stepNum || 0}`],
    2: ['SwarmCommandIssued — Ready to Execute!', 'EVENT EMITTED'],
    3: ['Synchronized Swarm Action Complete', 'COMPLETE'],
    4: ['BFT Validator Quorum Lost (>1/3 Offline)', 'QUORUM HALT'],
  };
  const [headline, badge] = phaseMeta[phase] || phaseMeta[0];
  document.getElementById('lblPhaseHeadline').textContent = headline;
  document.getElementById('lblPhaseBadge').textContent = badge;

  // Compute validator / non-validator summary from live mission OR current draft config
  const cfgValCnt = cfgState.drones.filter((d) => d.classCode === 1).length;
  const cfgNonValCnt = cfgState.drones.length - cfgValCnt;
  const vText = h && phase > 0 ? `${h.validatorsLive}/${h.validatorsTotal}` : `${cfgValCnt}/${cfgValCnt}`;
  const nvText =
    h && phase > 0 ? `${h.nonValidatorsLive}/${h.nonValidatorsTotal}` : `${cfgNonValCnt}/${cfgNonValCnt}`;
  const barText = h && phase > 0 ? `${h.assignedReadyCount}/${h.assignedLiveCount}` : '0/0';
  const formName = FORMATIONS[h && phase > 0 ? h.formation : cfgState.formation] || 'V-Wedge';

  document.getElementById('kpiRowMount').innerHTML = `
    <div class="sm-kpi"><div class="sm-kpi-lbl">Validators</div><div class="sm-kpi-val" style="color:#6ee7b7;">⬡ ${vText}</div></div>
    <div class="sm-kpi"><div class="sm-kpi-lbl">Non-Val</div><div class="sm-kpi-val" style="color:#fcd34d;">🛸 ${nvText}</div></div>
    <div class="sm-kpi"><div class="sm-kpi-lbl">Live Barrier</div><div class="sm-kpi-val" style="color:#7dd3fc;">📡 ${barText}</div></div>
    <div class="sm-kpi"><div class="sm-kpi-lbl">Formation</div><div class="sm-kpi-val">${esc(formName)}</div></div>
  `;

  document.getElementById('canvasLegendHud').innerHTML =
    `<span class="sm-legend-chip">⬡ Validator (Recon / Action / Dual)</span>` +
    `<span class="sm-legend-chip">📡 Repeater · 🎭 Decoy · ⚡ Pod (Non-Val)</span>` +
    `<span class="sm-legend-chip">◯ Error Radius (16-Sector % Sweep)</span>`;

  // Execution bar buttons
  const btnLaunch = document.getElementById('btnLaunchSwarm');
  const btnStep = document.getElementById('btnStepSwarm');
  const btnAuto = document.getElementById('btnAutoRun');
  const btnCommence = document.getElementById('btnCommenceEvent');

  btnLaunch.disabled = txBusy;
  btnStep.disabled = txBusy || autoRunning || phase !== 1;
  btnAuto.disabled = txBusy || (phase !== 1 && phase !== 2 && !autoRunning);
  btnAuto.textContent = autoRunning ? '⏹️ Stop Auto' : '▶️ Auto-Run Subnet';
  btnCommence.style.display = phase === 2 ? '' : 'none';
  btnCommence.disabled = txBusy || autoRunning;

  const barrierEl = document.getElementById('barrierStatusMount');
  if (!h || phase === 0) {
    barrierEl.innerHTML =
      `<span class="sm-pill sm-pill-emerald">⬡ ${cfgValCnt} Validators</span>` +
      `<span class="sm-pill sm-pill-amber">🛸 ${cfgNonValCnt} Non-Validators</span>` +
      `<span class="sm-muted">Configure AO, targets &amp; roster then click Launch</span>`;
  } else {
    const bCls = phase === 4 ? 'sm-pill-rose' : phase === 2 || phase === 3 ? 'sm-pill-amber' : 'sm-pill-cyan';
    barrierEl.innerHTML =
      `<span class="sm-pill sm-pill-emerald">⬡ Validators ${h.validatorsLive}/${h.validatorsTotal}</span>` +
      `<span class="sm-pill ${bCls}">📡 Live Barrier ${h.assignedReadyCount}/${h.assignedLiveCount} Ready</span>` +
      `<span class="sm-muted">${
        phase === 2
          ? 'SwarmCommandIssued emitted — execute synchronized action!'
          : phase === 3
          ? 'Synchronized mission complete!'
          : 'Waiting for all live drones to acquire or finish 100% area search'
      }</span>`;
  }

  renderLiveProgressPane();
  renderEventsPane();
}

function renderLiveProgressPane() {
  const tMount = document.getElementById('liveTargetsMount');
  const dMount = document.getElementById('liveDronesMount');
  if (!missionView || missionView.header.phase === 0) {
    document.getElementById('lblTargetsSummary').textContent = 'Not launched';
    document.getElementById('lblDronesSummary').textContent = 'Standby';
    tMount.innerHTML = `<div class="sm-cfg-card" style="color:#94a3b8;">Launch the configured swarm to track live % error-radius search progress on Subnet 1.</div>`;
    dMount.innerHTML = '';
    return;
  }

  const acqCnt = missionView.targets.filter((t) => t.state === 3 || t.state === 5).length;
  document.getElementById('lblTargetsSummary').textContent =
    `${acqCnt}/${missionView.targets.length} identified`;

  tMount.innerHTML = missionView.targets
    .map((t) => {
      const tName = TARGET_TYPES[t.targetType] || 'Target';
      const stName = TARGET_STATES[t.state] || 'Pending';
      const locStr =
        t.identifiedX < 101 && (t.state === 3 || t.state === 5)
          ? `Actual (${t.identifiedX}, ${t.identifiedY})`
          : `Last Known (${t.lkX}, ${t.lkY}) ± R${t.errorRadius}`;
      return `
        <div class="sm-cfg-card">
          <div class="sm-cfg-row">
            <strong>T${t.idx + 1}: ${esc(tName)}</strong>
            <span class="mono" style="color:${
              t.state === 3 || t.state === 5 ? '#34d399' : t.state === 4 ? '#fcd34d' : '#7dd3fc'
            };">${esc(stName)}</span>
          </div>
          <div class="sm-cfg-row mono" style="font-size:0.62rem;color:#94a3b8;">
            <span>${esc(locStr)}</span>
            <span>Area Searched: <strong style="color:#f8fafc;">${t.searchedPct}%</strong></span>
          </div>
          <div class="sm-prog-track"><div class="sm-prog-fill" style="width:${t.searchedPct}%;"></div></div>
        </div>`;
    })
    .join('');

  const liveCnt = missionView.drones.filter((d) => d.connected).length;
  document.getElementById('lblDronesSummary').textContent =
    `${liveCnt}/${missionView.drones.length} connected`;

  dMount.innerHTML = missionView.drones
    .map((d) => {
      const clsName = DRONE_CLASSES[d.classCode] || 'Drone';
      const roleTag = d.isValidator
        ? `⬡ Val (${VALIDATOR_CAPS[d.capability] || 'Dual'})`
        : `Non-Val (${clsName})`;
      const tgtTag = d.assignedTarget < 4 ? `T${d.assignedTarget + 1}` : 'AO Mesh';
      const stText = DRONE_STATUS_LABELS[d.status] || 'Active';
      return `
        <div class="sm-cfg-card" style="${d.connected ? '' : 'opacity:0.55;'}">
          <div class="sm-cfg-row">
            <span><strong class="mono">D${d.idx + 1}</strong> · ${esc(roleTag)} &rarr; <strong>${tgtTag}</strong></span>
            <button type="button" class="sm-chip-btn" data-toggle-conn="${d.idx}" data-cur-conn="${d.connected ? '1' : '0'}">
              ${d.connected ? '✂️ Drop Link' : '🔌 Reconnect'}
            </button>
          </div>
          <div class="sm-cfg-row mono" style="font-size:0.61rem;color:#94a3b8;">
            <span>${esc(stText)}</span>
            <span>Pos (${d.x},${d.y}) · Sweep ${d.searchPct}% · Bat ${d.battery}%</span>
          </div>
        </div>`;
    })
    .join('');
}

function renderEventsPane() {
  document.getElementById('lblEventCount').textContent = `${eventFeed.length} logs`;
  const mount = document.getElementById('eventsLogMount');
  if (!eventFeed.length) {
    mount.innerHTML = `<div class="sm-event-item" style="color:#94a3b8;">No HFS events emitted in this session yet — launch &amp; step your swarm to watch real-time <code>TargetSearchProgress</code>, <code>DroneReadyConfirmed</code>, and <code>SwarmCommandIssued</code> logs.</div>`;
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
    { btn: 'tabSmEvents', pane: 'smEventsPane' },
  ];
  tabs.forEach((t) => {
    document.getElementById(t.btn)?.classList.toggle('active', t.btn === tabBtnId);
    const p = document.getElementById(t.pane);
    if (p) p.style.display = t.btn === tabBtnId ? 'flex' : 'none';
  });
}

// ---------------------------------------------------------------------------
// 60-FPS 100x100 Tactical AO, Formation & 16-Sector Error-Radius Canvas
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

    // 2. Draw Targets, Error-Radius Circles & 16-Sector Sweep Progress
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
        }));

    for (const tg of drawTargets) {
      const [cx, cy] = tf.toPx(tg.lkX, tg.lkY);
      const rPx = Math.max(6, tg.errorRadius * tf.scale);

      // Draw 16 polar sub-sector dots/wedges inside error radius when R > 0
      if (tg.errorRadius > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
        ctx.fillStyle =
          tg.state === 3 || tg.state === 5
            ? 'rgba(16, 185, 129, 0.10)'
            : tg.state === 4
            ? 'rgba(148, 163, 184, 0.08)'
            : 'rgba(245, 158, 11, 0.09)';
        ctx.fill();
        ctx.strokeStyle =
          tg.state === 3 || tg.state === 5
            ? 'rgba(16, 185, 129, 0.65)'
            : !liveActive && tg.idx === selectedCfgTargetIdx
            ? '#38bdf8'
            : 'rgba(245, 158, 11, 0.55)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();

        // 16 polar sector checkpoints inside the error disk
        for (let s = 0; s < 16; s++) {
          const [sox, soy] = SECTOR_OFFSETS_16[s];
          const sx = clamp(tg.lkX + (sox * tg.errorRadius) / 100, ao.xMin, ao.xMax);
          const sy = clamp(tg.lkY + (soy * tg.errorRadius) / 100, ao.yMin, ao.yMax);
          const [spx, spy] = tf.toPx(sx, sy);
          const swept = (tg.sectorMask & (1 << s)) !== 0;
          ctx.fillStyle = swept ? 'rgba(56, 189, 248, 0.72)' : 'rgba(245, 158, 11, 0.25)';
          ctx.beginPath();
          ctx.arc(spx, spy, swept ? 3 : 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Last-known intel crosshair
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy);
      ctx.lineTo(cx + 6, cy);
      ctx.moveTo(cx, cy - 6);
      ctx.lineTo(cx, cy + 6);
      ctx.stroke();

      // Actual identified target position once locked!
      if ((tg.state === 3 || tg.state === 5) && tg.identifiedX <= 100) {
        const [ix, iy] = tf.toPx(tg.identifiedX, tg.identifiedY);
        ctx.fillStyle = tg.state === 5 ? '#10b981' : '#ef4444';
        ctx.beginPath();
        ctx.arc(ix, iy, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }

      const tTitle = TARGET_TYPES[tg.targetType] || 'Target';
      const statusSuffix = !liveActive
        ? `R=${tg.errorRadius}`
        : tg.state === 3
        ? 'LOCKED'
        : tg.state === 5
        ? 'EXECUTED ✓'
        : tg.state === 4
        ? '100% (ABSENT)'
        : `${tg.searchedPct}%`;
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`T${tg.idx + 1} ${tTitle} [${statusSuffix}]`, cx, cy - rPx - 6);
    }

    // 3. Build Drone Coordinates (Live On-Chain OR Pre-Launch Formation Preview at Staging Base!)
    let drawDrones = [];
    if (liveActive) {
      drawDrones = missionView.drones.map((d) => {
        const ix = d.prevX + (d.x - d.prevX) * ease;
        const iy = d.prevY + (d.y - d.prevY) * ease;
        const [px, py] = tf.toPx(ix, iy);
        const [gx, gy] = tf.toPx(d.goalX, d.goalY);
        return { ...d, px, py, gx, gy };
      });
    } else {
      const baseX = Math.round((ao.xMin + ao.xMax) / 2);
      const baseY = Math.max(ao.yMin + 4, ao.yMax - 4);
      drawDrones = cfgState.drones.map((cd, idx) => {
        const [fx, fy] = formationOffsetJs(cfgState.formation, idx, cfgState.separation);
        const x = clamp(baseX + fx, ao.xMin + 2, ao.xMax - 2);
        const y = clamp(baseY - Math.abs(Math.round(fy / 2)), ao.yMin + 2, ao.yMax - 2);
        const [px, py] = tf.toPx(x, y);
        return {
          idx,
          classCode: cd.classCode,
          isValidator: cd.classCode === 1,
          capability: cd.capability,
          status: 1,
          connected: true,
          px,
          py,
          gx: px,
          gy: py,
        };
      });
    }

    // 4. Draw BFT Validator Consensus Mesh + Repeater RF Bridge Aura
    const liveVals = drawDrones.filter((d) => d.isValidator && d.connected);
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

    // 5. Draw Each Drone
    for (const d of drawDrones) {
      if (!d.connected) {
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.6)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(d.px, d.py, 7, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }

      // Goal vector line
      if (Math.hypot(d.gx - d.px, d.gy - d.py) > 6) {
        ctx.save();
        ctx.strokeStyle =
          d.status === 3 ? 'rgba(52, 211, 153, 0.55)' : 'rgba(56, 189, 248, 0.25)';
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
        // Delta triangle for Single-Use Pod
        ctx.moveTo(d.px, d.py - 8.5);
        ctx.lineTo(d.px + 7.5, d.py + 6.5);
        ctx.lineTo(d.px - 7.5, d.py + 6.5);
        ctx.closePath();
      } else {
        ctx.arc(d.px, d.py, 7.5, 0, Math.PI * 2);
      }
      ctx.fill();

      ctx.strokeStyle = d.status === 3 || d.status === 4 ? '#fde047' : '#0f172a';
      ctx.lineWidth = d.status === 3 || d.status === 4 ? 2.2 : 1.3;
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
  document.getElementById('btnStepSwarm')?.addEventListener('click', () => stepSwarmOnce());
  document.getElementById('btnAutoRun')?.addEventListener('click', () => toggleAutoRun());
  document.getElementById('btnCommenceEvent')?.addEventListener('click', () => commenceOnEventLog());

  ['tabSmConfig', 'tabSmProgress', 'tabSmEvents'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', () => activateRightTab(id));
  });

  // Preset buttons
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-preset');
      if (PRESETS[key]) {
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

  // Add target (max 4)
  document.getElementById('btnAddTarget')?.addEventListener('click', () => {
    if (cfgState.targets.length >= 4) return;
    cfgState.targets.push({
      type: (cfgState.targets.length % 4) + 1,
      x: 35 + cfgState.targets.length * 12,
      y: 42,
      radius: 12,
      reconQuota: 1,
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
        el.classList.toggle('selected', Number(el.getAttribute('data-cfg-tcard')) === selectedCfgTargetIdx);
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

  // Live drone drop / reconnect toggle
  document.getElementById('liveDronesMount')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-toggle-conn]');
    if (!btn || txBusy) return;
    const idx = Number(btn.getAttribute('data-toggle-conn'));
    const cur = btn.getAttribute('data-cur-conn') === '1';
    toggleDroneConnectionOnChain(idx, !cur);
  });

  // Click canvas while configuring to reposition selected Intel Target's Last Known (X, Y)!
  const canvas = document.getElementById('swarmCanvas');
  canvas?.addEventListener('click', (ev) => {
    const liveActive = missionView && missionView.header.phase > 0 && missionView.header.phase < 3;
    if (liveActive) return;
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
    subtitle: '1–12 Drone Subnet Formation, Error-Radius Search & Event Sync HFS',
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
    '0xce682ccbced6b8788059cc634f9c84ed2641d292';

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
