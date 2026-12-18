/**
 * LexiComm v5.0 — Simplified Social Network, Communications Groups, Direct Messages & Live Broadcast
 * (`app-sources/telephony/app.js`)
 *
 * Features:
 *  1. Social Network: Interactive network diagram showing You, your connected users, mutual links,
 *     and shared group memberships with 1-click messaging, calling, and connection handshakes.
 *  2. Communications Groups: Slack/Discord-style multi-channel encrypted group text chat.
 *  3. Direct Messaging: 1-on-1 end-to-end encrypted chat.
 *  4. Built-In Audio & Video Calling: Embedded directly inside both Direct Messaging and
 *     Communications Groups right above the conversation.
 *  5. Video Broadcasting: Set up a live stream, add fellow speakers (at setup or while live), and
 *     allow anyone to join to watch or listen.
 *  6. Screen & Application Window Sharing: Built into every 1:1 call, group call (all participants),
 *     and live broadcast (host and all fellow speakers).
 */

import {
  hexToBytes,
  bytesToHex,
  utf8ToBytes,
  bytesToUtf8,
  concatBytes,
  selectorBytes,
  wordU64,
  wordAddress,
  readU16LE,
  readU32LE,
  readU64LEBig,
  SlxWalletManager,
  SlxEciesChannelClient,
  SlxSocialAbi,
  decodeSocialRelSnapshotHex,
  deterministicEncounterNonce,
  computeEncounterCommit,
  fetchRegisteredHfsByType,
  slxNodeRpc,
  slxWaitForReceipt,
  getDefaultNodeWsUrl,
  shortAddr,
  shortHex,
  ZERO_ADDR,
  ZERO_BYTES32,
  slxWatchChainApp,
} from '@superlexicon/sdk';
import {
  RTC_AVAILABILITY,
  RTC_MEDIA_KIND,
  RTC_CALL_STATUS,
  RTC_ROOM_SIGNAL_TYPE,
  RTC_CHANNEL_KIND,
  RTC_CHANNEL_MEDIA_FLAGS,
  RTC_BROADCAST_ROLE,
  WebRtcSignalClient,
  SlxWebRtcPeerSession,
  buildRtcIceServers,
  deriveRtcSignalingKeys,
  decompressSecp256k1Compressed33,
  sealRtcSignalEnvelope,
  openRtcSignalEnvelope,
  acquireCallMediaStream,
  attachStreamToVideoElement,
  stopCallMediaStream,
  createCallRingtoneController,
  createAudioLevelMonitor,
  createLocalLoopbackPair,
} from '@superlexicon/sdk/webrtc';
import { mountSlxUnifiedHeader } from '@superlexicon/sdk/ui';
import { mountHfsRegistryDropdown } from '@superlexicon/sdk/hfs-deployers';

const CUSTOM_ICE_STORAGE_KEY = 'slx_rtc_custom_ice_v1';
const BCAST_PRE_SPEAKERS_STORAGE_KEY = 'slx_bcast_invited_speakers_v1';
const DEFAULT_ECIES_MESSAGING_ADDR = '0x9e597017b22eea6e6232485231b30028ed75ae4d';
const DEFAULT_WEBRTC_SIGNAL_HUB = '0x67bc5fd9e094ff50c85579f9172506ea25ba64e6';
const DEFAULT_SOCIAL_SUITE = {
  charter: '0xa85293dda556fe3469df584a567adbfa33202759',
  relationships: '0x51f010e25d997862fe767e437ce707ad8993cccb',
};

const TIER_LABELS = {
  1: 'Neighbor',
  2: 'Connected',
  3: 'Close Circle',
};

const DEMO_PERSONAS = [
  {
    slot: 0,
    nick: 'Commander Lin',
    handle: '@cmdr.lin',
    role: 'Network Lead',
    identityAddr: '0x130692bf42add351bc4f68fd4abb3a25344eb37f',
    priv: '0x883d233912b567271acd8286c09b6303362b7b663ef7878d09b9a0ff1ce7f318'.replace('09b9', '0989'),
  },
  {
    slot: 1,
    nick: 'Dr. Lyra Vance',
    handle: '@lyra.zk',
    role: 'Cryptography Lead',
    identityAddr: '0xe43cd161e0ee58c14316a895c754410cebee2fb6',
    priv: '0x41e65eaab416cf331fbb013f2aa7132adbffb07c4d5d284790e7316c2ed99fa4',
  },
  {
    slot: 2,
    nick: 'Marcus Tan',
    handle: '@marcus.rf',
    role: 'Systems Engineer',
    identityAddr: '0x0d9af58cd6f45765ce9d9e8673bbc206883d9a88',
    priv: '0xc1ce4753fd89f0393434bf43436dbb2c3032476882701498328ab7ab1f6299ed',
  },
  {
    slot: 3,
    nick: 'Priya Nair',
    handle: '@priya.wasm',
    role: 'Runtime Engineer',
    identityAddr: '0xca280a176468911fea429486123246ed55feffe6',
    priv: '0xd86c744f5d759522c032c2280fe6cfb346593d502a677b717048a61360796623',
  },
  {
    slot: 4,
    nick: 'Ops Lead Rook',
    handle: '@rook.ops',
    role: 'Operations',
    identityAddr: '0xf0e71ab5a9a39663f23e7ef09f3efafaef2928a5',
    priv: '0x9f3bceca6a22d52e1168671f399ca4aa160e3aaf62268e4d470f77ed192c6699',
  },
];

function decodeFullCharterSnapshot(hex) {
  if (!hex || hex === '0x') return null;
  const b = hexToBytes(hex);
  if (b.length < 136 || b[0] !== 1) return null;
  const memberCount = b[1];
  const subnetRadiusM = readU32LE(b, 4) || 5000;
  const rfRangeM = readU32LE(b, 8) || 500;
  const centerX = readU32LE(b, 16) || 1500;
  const centerY = readU32LE(b, 20) || 1500;
  const currentBlock = Number(readU64LEBig(b, 24));
  let pos = 136;
  const members = [];
  for (let i = 0; i < memberCount; i++) {
    if (pos + 72 > b.length) break;
    const identityAddr = bytesToHex(b.slice(pos, pos + 20)).toLowerCase();
    const uid = b[pos + 40];
    const trustScore = b[pos + 41];
    const sanctioned = b[pos + 42] !== 0;
    const isActive = b[pos + 43] !== 0;
    const xM = readU16LE(b, pos + 44);
    const yM = readU16LE(b, pos + 46);
    const lastHeartbeatBlock = Number(readU64LEBig(b, pos + 48));
    const metaLen = b[pos + 71];
    pos += 72;
    if (pos + metaLen > b.length) break;
    const metaStr = bytesToUtf8(b.slice(pos, pos + metaLen));
    pos += metaLen;
    const [name = 'Member', handle = '@member', role = 'Member'] = metaStr.split('|');
    members.push({
      identityAddr,
      uid,
      trustScore,
      sanctioned,
      isActive,
      xM,
      yM,
      lastHeartbeatBlock,
      name,
      handle,
      role,
    });
  }
  return { subnetRadiusM, rfRangeM, centerX, centerY, currentBlock, members };
}

function distMeters(x1, y1, x2, y2) {
  return Math.hypot((x1 || 0) - (x2 || 0), (y1 || 0) - (y2 || 0));
}

// ============================================================================
// Runtime State
// ============================================================================

const rpcUrl = getDefaultNodeWsUrl();
const browserWallet = new SlxWalletManager();
const demoWallets = new Map();
const ringtone = createCallRingtoneController();

let messagingAddr = DEFAULT_ECIES_MESSAGING_ADDR;
let hubAddr = DEFAULT_WEBRTC_SIGNAL_HUB;
const socialSuite = { ...DEFAULT_SOCIAL_SUITE };

const rtcClient = new WebRtcSignalClient({ rpcUrl, hubAddr });
const eciesClient = new SlxEciesChannelClient({ rpcUrl, defaultMessagingAddr: messagingAddr });
let unifiedHdrRef = null;

let activePersonaKey = 'wallet';
let activeNavMode = 'network'; // 'network' | 'groups' | 'dms' | 'broadcast'
let initialSelectionDone = false;
let pendingDeepLinkDm = '';
let pendingDeepLinkGroup = '';
let pendingDeepLinkMode = '';

// Social & Directory Data
let charterState = null;
let relState = { edges: [], handshakes: [] };
let directoryProfiles = [];
let mergedPeers = [];
const nickCache = new Map();
let localDraftPos = null;
let autoPublishedOnce = false;

// Social Network Diagram State
let graphFilter = 'all'; // 'all' | 'connected'
let selectedGraphPeerId = '';
let hoveredGraphNodeId = '';
const graphCam = { panX: 0, panY: 0, zoom: 1.0 };
const customNodeOffsets = new Map(); // id -> { dx, dy }
let graphNodesHit = [];
let graphDrag = null; // { type: 'pan' | 'node', nodeId, startX, startY, origX, origY, moved }

// Messaging (Groups & Direct Messages) State
let myEciesChannels = [];
let selectedGroupId = '';
let activeConv = null; // { kind: 'channel', channelId, topicId, messagingAddr } | { kind: 'pending_dm', peerAddr }
let activeConvDetails = null;
let dmSearchQuery = '';
let networkSearchQuery = '';
let createModalGroupMode = true;
const modalCheckedPeers = new Set();
let subModalMode = 'topic'; // 'topic' | 'invite'

// 1:1 Direct Call State
let localStream = null;
let directScreenStream = null;
let directCameraTrack = null;
let directScreenOn = false;
let micMuted = false;
let camOn = false;
let peerSession = null;
let loopbackHandle = null;
let activeCallId = 0;
let activeCallPeerAddr = '';
let activePeerDisplayName = '';
let ringingCallMeta = null;
const dismissedCallIds = new Set();
let answerApplied = false;
let callSetupBusy = false;
let callExpanded = false;
let callConnectedAt = 0;
let callTimerInterval = null;
let recentCalls = [];

// Group Call Mesh State (bound directly to Communications Groups!)
let channelsList = [];
let joinedChannelId = 0;
let joinedGroupChannelId = ''; // ECIES group channelId currently in a call
let activeChannelState = null;
let channelStream = null;
let groupScreenStream = null;
let groupCameraTrack = null;
let myChannelAudioMonitor = null;
const channelPeers = new Map(); // peerIdentity -> { session, lastHandledSeq, offerSent }
const speakingPeers = new Set();
let chanMicMuted = false;
let chanVideoOn = false;
let chanScreenOn = false;
let channelReconcileBusy = false;

// Live Video Broadcast State (Host + Fellow Speakers + Viewers)
let broadcastsList = [];
let activeBroadcastId = 0;
let activeBroadcastState = null;
let bcastMediaStream = null; // local stream when Host or Fellow Speaker
let bcastScreenStream = null;
let bcastCameraTrack = null;
let bcastMicMuted = false;
let bcastCamOn = false;
let bcastScreenOn = false;
let bcastAudioMonitor = null;
const broadcastPeers = new Map(); // peerIdentity -> { session, roleKey, lastHandledSeq, offerSent, remoteStream, isScreen }
let bcastReconcileBusy = false;
const preSelectedFellowSpeakers = new Set(); // before starting broadcast
const invitedSpeakersByStream = new Map(); // streamId -> Set<identityAddr>

// Watchers
let syncInFlight = false;
let syncQueued = false;
let stopWatcher = null;
let stopMsgWatcher = null;
let stopSocialWatcher = null;
let reactivePollTimer = null;

// ============================================================================
// Identity & Helpers
// ============================================================================

function loadInvitedSpeakersMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(BCAST_PRE_SPEAKERS_STORAGE_KEY) || '{}');
    for (const [k, arr] of Object.entries(raw || {})) {
      if (Array.isArray(arr)) invitedSpeakersByStream.set(Number(k), new Set(arr.map((x) => String(x).toLowerCase())));
    }
  } catch {}
}

function persistInvitedSpeakersMap() {
  try {
    const obj = {};
    for (const [sid, set] of invitedSpeakersByStream.entries()) {
      obj[sid] = [...set];
    }
    localStorage.setItem(BCAST_PRE_SPEAKERS_STORAGE_KEY, JSON.stringify(obj));
  } catch {}
}

function getDemoWallet(slot) {
  const spec = DEMO_PERSONAS.find((d) => d.slot === slot) || DEMO_PERSONAS[0];
  if (!demoWallets.has(spec.slot)) {
    const wm = new SlxWalletManager({ privateKey: spec.priv });
    wm.getIdentityRecord = () => ({
      identityAddr: spec.identityAddr,
      nickname: spec.nick,
      ownerEoa: wm.keypair?.address,
    });
    demoWallets.set(spec.slot, wm);
  }
  return { spec, wallet: demoWallets.get(spec.slot) };
}

function getActiveActor() {
  if (activePersonaKey.startsWith('demo:')) {
    const slot = Number(activePersonaKey.split(':')[1] || 0);
    const { spec, wallet } = getDemoWallet(slot);
    return {
      isDemo: true,
      wallet,
      identityAddr: spec.identityAddr.toLowerCase(),
      eoa: (wallet.keypair?.address || '').toLowerCase(),
      nickname: spec.nick,
      handle: spec.handle,
      role: spec.role,
    };
  }
  const idRec = browserWallet.getIdentityRecord?.();
  const idAddr = (idRec?.identityAddr || '').toLowerCase();
  const eoa = (browserWallet.keypair?.address || '').toLowerCase();
  const nick = idRec?.nickname || (idAddr ? shortAddr(idAddr) : 'My Wallet');
  return {
    isDemo: false,
    wallet: browserWallet,
    identityAddr: idAddr,
    eoa,
    nickname: nick,
    handle: '@' + nick.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 14),
    role: 'Member',
  };
}

function getActiveWallet() {
  return getActiveActor().wallet;
}

function getMyIdentityAddr() {
  return getActiveActor().identityAddr;
}

function getMyIdentityOrEoa() {
  const actor = getActiveActor();
  return actor.identityAddr || actor.eoa || '';
}

async function ensureActiveIdentity(appLabel = 'LexiComm') {
  const actor = getActiveActor();
  if (actor.isDemo && actor.identityAddr) {
    return {
      wallet: actor.wallet,
      identityAddr: actor.identityAddr,
      eoa: (actor.wallet?.keypair?.address || actor.eoa || '').toLowerCase(),
      nickname: actor.nickname,
      handle: actor.handle,
      role: actor.role,
    };
  }
  const idRec = await browserWallet.ensureIdentityWithPrompt({
    rpcUrl,
    appName: appLabel,
  });
  const identityAddr = (idRec?.identityAddr || browserWallet.keypair?.address || '').toLowerCase();
  const nickname = idRec?.nickname || shortAddr(identityAddr);
  return {
    wallet: browserWallet,
    identityAddr,
    eoa: (browserWallet.keypair?.address || '').toLowerCase(),
    nickname,
    handle: '@' + nickname.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 14),
    role: 'Member',
  };
}

async function sendIdentitySocialTx(wallet, identityAddr, targetHfs, innerHex, extraTargets = [], label = 'social') {
  const priv = wallet.keypair?.privateKey;
  if (!priv) throw new Error('Missing wallet private key');
  const outer = SlxSocialAbi.execViaIdentity(targetHfs, innerHex);
  const uniqExtra = Array.from(
    new Set([socialSuite.charter, socialSuite.relationships, messagingAddr, targetHfs, ...extraTargets].filter(Boolean).map((x) => x.toLowerCase()))
  );
  const sent = await eciesClient._nonceQueue.sendSigned({
    privateKey: priv,
    to: identityAddr,
    data: outer,
    gasLimit: 5_500_000n,
    extraTargets: uniqExtra,
    label,
  });
  try {
    const receipt = await slxWaitForReceipt((m, p) => slxNodeRpc(rpcUrl, m, p), sent.txHash, 20_000);
    if (!receipt || receipt.status !== '0x1') {
      throw new Error(`Transaction reverted (${label})`);
    }
    return { txHash: sent.txHash, receipt };
  } finally {
    eciesClient._nonceQueue.release(sent.senderAddr, sent.nonce);
  }
}

async function sendIdentitySocialBatchTx(
  wallet,
  identityAddr,
  calls,
  extraTargets = [],
  label = 'socialBatch'
) {
  const uniqExtra = Array.from(
    new Set(
      [socialSuite.charter, socialSuite.relationships, messagingAddr, ...extraTargets]
        .filter(Boolean)
        .map((x) => x.toLowerCase())
    )
  );
  if (typeof wallet?.executeIdentityBatch === 'function') {
    return wallet.executeIdentityBatch(calls, {
      rpcUrl,
      identityAddr,
      extraTargets: uniqExtra,
      gasLimit: 8_500_000n,
      appId: 'telephony',
      appTitle: 'LexiComm Social Network',
      fnLabel: label,
    });
  }
  let lastRes = null;
  for (const c of calls) {
    lastRes = await sendIdentitySocialTx(
      wallet,
      identityAddr,
      c.target,
      c.data,
      uniqExtra,
      c.fnLabel || label
    );
  }
  return lastRes;
}

function buildSocialCharterMemberSubcalls(actorInfo, targetMem = null) {
  const calls = [];
  const myLow = actorInfo.identityAddr.toLowerCase();
  const existing = (charterState?.members || []).find((m) => m.identityAddr === myLow);
  let curPos = getMyCoordinates();

  if (!existing || !existing.isActive) {
    let cx = localDraftPos?.xM ?? charterState?.centerX ?? 1500;
    let cy = localDraftPos?.yM ?? charterState?.centerY ?? 1500;
    if (targetMem) {
      const rfR = charterState?.rfRangeM || 500;
      if (distMeters(cx, cy, targetMem.xM, targetMem.yM) > rfR - 20) {
        cx = Math.max(100, targetMem.xM - 35);
        cy = Math.max(100, targetMem.yM - 35);
        localDraftPos = { xM: cx, yM: cy };
      }
    }
    const meta = `${actorInfo.nickname}|${actorInfo.handle || '@member'}|${actorInfo.role || 'Member'}|LexiComm`;
    calls.push({
      target: socialSuite.charter,
      data: SlxSocialAbi.registerProfile(cx, cy, meta),
      fnLabel: 'registerSocialProfile()',
    });
    curPos = { xM: cx, yM: cy };
  } else if (targetMem) {
    const rfR = charterState?.rfRangeM || 500;
    if (distMeters(curPos.xM, curPos.yM, targetMem.xM, targetMem.yM) > rfR - 20) {
      const nx = Math.max(100, targetMem.xM - 35);
      const ny = Math.max(100, targetMem.yM - 35);
      localDraftPos = { xM: nx, yM: ny };
      calls.push({
        target: socialSuite.charter,
        data: SlxSocialAbi.pingPresence(nx, ny),
        fnLabel: 'pingPresence()',
      });
    }
  }
  return calls;
}

async function ensureSocialCharterMember(actorInfo) {
  const calls = buildSocialCharterMemberSubcalls(actorInfo);
  if (calls.length > 0) {
    await sendIdentitySocialBatchTx(
      actorInfo.wallet,
      actorInfo.identityAddr.toLowerCase(),
      calls,
      [],
      'registerSocialProfile'
    );
  }
  return null;
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function initialsOf(label) {
  const parts = String(label || '?')
    .replace(/^@/, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function setStatus(msg, isErr = false) {
  const el = document.getElementById('txStatusMsg');
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('is-err', Boolean(isErr));
}

function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'flex';
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'none';
}

function getActiveIceServers() {
  const spec = document.getElementById('inpCustomIceServers')?.value || localStorage.getItem(CUSTOM_ICE_STORAGE_KEY) || '';
  return buildRtcIceServers(spec);
}

function resolveCachedLabelSync(addr) {
  const low = String(addr || '').toLowerCase();
  if (!low) return 'Unknown';
  const demo = DEMO_PERSONAS.find((d) => d.identityAddr.toLowerCase() === low);
  if (demo) return demo.nick;
  if (nickCache.has(low)) return nickCache.get(low);
  const peer = mergedPeers.find((p) => p.identity === low);
  if (peer?.displayLabel) return peer.displayLabel;
  return shortAddr(low);
}

async function resolveDisplayName(addr) {
  const low = String(addr || '').toLowerCase();
  if (!low) return 'Unknown';
  const sync = resolveCachedLabelSync(low);
  if (!sync.startsWith('0x')) return sync;
  try {
    const prof = await rtcClient.getPeerProfile(low);
    if (prof?.displayLabel) {
      nickCache.set(low, prof.displayLabel);
      return prof.displayLabel;
    }
  } catch {}
  return sync;
}

async function lookupPeerPub64(identityAddr) {
  const low = String(identityAddr || '').toLowerCase();
  try {
    const prof = directoryProfiles.find((p) => p.identity === low) || (await rtcClient.getPeerProfile(low));
    if (prof?.compressedPub33) return decompressSecp256k1Compressed33(prof.compressedPub33);
  } catch {}
  try {
    const mProf = await eciesClient.fetchMemberEncryptionProfile(low);
    if (mProf?.secpPub64) return mProf.secpPub64;
  } catch {}
  return null;
}

function getMyCharterMember() {
  const myId = getMyIdentityAddr();
  if (!myId || !charterState?.members) return null;
  return charterState.members.find((m) => m.identityAddr === myId) || null;
}

function getMyCoordinates() {
  if (localDraftPos) return localDraftPos;
  const me = getMyCharterMember();
  if (me) return { xM: me.xM, yM: me.yM };
  return { xM: charterState?.centerX ?? 1500, yM: charterState?.centerY ?? 1500 };
}

function getRelationshipTierByUid(u1, u2) {
  if (u1 === undefined || u2 === undefined || u1 === null || u2 === null) return 0;
  const [lo, hi] = u1 <= u2 ? [u1, u2] : [u2, u1];
  const edge = (relState?.edges || []).find((e) => e.u1 === lo && e.u2 === hi);
  return edge ? edge.tier : 0;
}

function getConnectedFriendIds() {
  const me = getMyCharterMember();
  const myId = getMyIdentityOrEoa();
  const out = new Map();
  if (me && charterState?.members) {
    for (const m of charterState.members) {
      if (m.uid === me.uid) continue;
      const tier = getRelationshipTierByUid(me.uid, m.uid);
      if (tier > 0) out.set(m.identityAddr, tier);
    }
  }
  // Anyone we share an active 1:1 DM or Communications Group with is also connected in our social graph
  for (const ch of myEciesChannels) {
    for (const mem of ch.members || []) {
      const low = String(mem || '').toLowerCase();
      if (low && low !== myId && !out.has(low)) out.set(low, 2);
    }
  }
  return out;
}

function getDmChannels() {
  return myEciesChannels.filter((c) => Number(c.memberCount) === 2);
}

function getGroupServers() {
  return myEciesChannels.filter((c) => Number(c.memberCount) >= 3);
}

function getCounterpartyOfDm(chanSummaryOrDetails, myId) {
  const lowMe = String(myId || '').toLowerCase();
  const members = (chanSummaryOrDetails?.members || []).map((m) => String(m).toLowerCase());
  return members.find((m) => m !== lowMe) || members[0] || '';
}

function groupChannelIdToGuildAddr(eciesChannelId) {
  const clean = String(eciesChannelId || '').replace(/^0x/i, '').toLowerCase();
  if (clean.length < 40) return ZERO_ADDR;
  return '0x' + clean.slice(0, 40);
}

function rebuildMergedPeers() {
  const map = new Map();
  const friendMap = getConnectedFriendIds();
  const myId = getMyIdentityOrEoa();

  for (const p of DEMO_PERSONAS) {
    const id = p.identityAddr.toLowerCase();
    const defaultConnected = id !== myId && activePersonaKey.startsWith('demo:') ? 2 : 0;
    map.set(id, {
      identity: id,
      displayLabel: p.nick,
      handle: p.handle,
      role: p.role,
      availability: RTC_AVAILABILITY.ONLINE,
      friendTier: friendMap.get(id) || defaultConnected,
    });
  }

  for (const m of charterState?.members || []) {
    const id = String(m.identityAddr || '').toLowerCase();
    if (!id || id === ZERO_ADDR) continue;
    const prev = map.get(id);
    map.set(id, {
      identity: id,
      uid: m.uid,
      displayLabel: prev?.displayLabel || m.name || shortAddr(id),
      handle: m.handle || prev?.handle || '@member',
      role: m.role || prev?.role || 'Member',
      availability: prev?.availability ?? (m.isActive ? RTC_AVAILABILITY.ONLINE : 0),
      friendTier: friendMap.get(id) || prev?.friendTier || 0,
      xM: m.xM,
      yM: m.yM,
    });
  }

  for (const p of directoryProfiles) {
    const id = String(p.identity || '').toLowerCase();
    if (!id || id === ZERO_ADDR) continue;
    const prev = map.get(id);
    map.set(id, {
      ...(prev || {}),
      identity: id,
      displayLabel: p.displayLabel || prev?.displayLabel || shortAddr(id),
      handle: prev?.handle || '@' + (p.displayLabel || 'user').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 12),
      role: prev?.role || 'Member',
      availability: p.availability ?? prev?.availability ?? RTC_AVAILABILITY.ONLINE,
      friendTier: friendMap.get(id) || prev?.friendTier || 0,
    });
  }

  mergedPeers = [...map.values()].sort((a, b) => {
    if ((b.friendTier || 0) !== (a.friendTier || 0)) return (b.friendTier || 0) - (a.friendTier || 0);
    return String(a.displayLabel).localeCompare(String(b.displayLabel));
  });
}

// ============================================================================
// Universal Media & Screen / Application Window Sharing Helpers
// ============================================================================

function checkSecureOriginBanner() {
  const banner = document.getElementById('insecureOriginBanner');
  if (!banner) return;
  const insecure = typeof window !== 'undefined' && !window.isSecureContext;
  banner.style.display = insecure ? 'flex' : 'none';
  if (insecure) {
    const txt = document.getElementById('insecureOriginText');
    if (txt) txt.textContent = window.location.origin;
  }
}

function preBlessVideoElement(domId) {
  const v = document.getElementById(domId);
  if (!v) return;
  v.playsInline = true;
  v.play?.().catch(() => {});
}

async function populateMediaDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    const vSel = document.getElementById('selVideoDevice');
    const aSel = document.getElementById('selAudioDevice');
    if (vSel) {
      const cams = list.filter((d) => d.kind === 'videoinput');
      vSel.innerHTML =
        `<option value="">📷 Default Camera</option>` +
        cams.map((c, i) => `<option value="${esc(c.deviceId)}">📷 ${esc(c.label || `Camera ${i + 1}`)}</option>`).join('');
    }
    if (aSel) {
      const mics = list.filter((d) => d.kind === 'audioinput');
      aSel.innerHTML =
        `<option value="">🎙️ Default Microphone</option>` +
        mics.map((m, i) => `<option value="${esc(m.deviceId)}">🎙️ ${esc(m.label || `Microphone ${i + 1}`)}</option>`).join('');
    }
  } catch {}
}

/**
 * Creates a muted 1-fps dark canvas track so Audio-Only calls negotiate a `sendrecv` video RTP
 * transceiver up front — allowing instant upgrade to Camera or Screen/Window Share mid-call
 * via `replaceVideoTrack()` with zero SDP renegotiation wait!
 */
function createStandbyBlankVideoTrack() {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#050a14';
  ctx.fillRect(0, 0, 320, 180);
  const stream = canvas.captureStream(1);
  const track = stream.getVideoTracks()[0];
  if (track) {
    track.enabled = false;
    track._slxIsStandbyBlank = true;
  }
  return track;
}

/**
 * Fallback simulated application-window share stream for plain-HTTP LAN or headless testing
 * where the browser blocks `navigator.mediaDevices.getDisplayMedia`.
 */
function createSyntheticScreenShareStream(title = 'Shared Application Window') {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext('2d');
  let tick = 0;
  const timer = setInterval(() => {
    tick += 1;
    ctx.fillStyle = '#071122';
    ctx.fillRect(0, 0, 960, 540);
    // Simulated window chrome
    ctx.fillStyle = '#13233f';
    ctx.fillRect(28, 24, 904, 36);
    ctx.fillStyle = '#f43f5e';
    ctx.beginPath();
    ctx.arc(48, 42, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(68, 42, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.arc(88, 42, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 15px monospace';
    ctx.fillText(`🖥️ ${title} — Live Screen Share`, 112, 47);

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.strokeRect(28, 24, 904, 492);

    ctx.fillStyle = '#0b172d';
    ctx.fillRect(48, 80, 864, 416);

    ctx.fillStyle = '#38bdf8';
    ctx.font = '14px monospace';
    const lines = [
      `> LexiComm P2P Screen & Window Stream (Frame #${tick})`,
      `> Resolution: 960x540 • Transport: DTLS-SRTP Direct P2P`,
      `> Participants can view shared desktop, IDE, or browser window in real time.`,
    ];
    lines.forEach((ln, idx) => ctx.fillText(ln, 70, 122 + idx * 28));

    // Animated live telemetry chart inside shared window
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = 70; x <= 880; x += 12) {
      const y = 340 + Math.sin(x * 0.015 + tick * 0.14) * 54 + Math.cos(x * 0.04 - tick * 0.09) * 20;
      if (x === 70) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }, 50);

  const stream = canvas.captureStream(20);
  const origStop = stream.getVideoTracks()[0]?.stop?.bind(stream.getVideoTracks()[0]);
  if (stream.getVideoTracks()[0]) {
    stream.getVideoTracks()[0].stop = () => {
      clearInterval(timer);
      origStop?.();
    };
  }
  stream._slxSyntheticCleanup = () => clearInterval(timer);
  return stream;
}

/**
 * Prompts the OS/Browser Screen, Application Window, or Tab chooser (`getDisplayMedia`)
 * directly on the user's click gesture. Falls back to synthetic window share only when
 * `getDisplayMedia` is unavailable (e.g. plain-HTTP non-localhost origin) or simulated mode is checked.
 */
async function promptScreenOrWindowShare(label = 'LexiComm Window') {
  const forceSim = Boolean(document.getElementById('chkForceSynthetic')?.checked);
  if (!forceSim && navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function') {
    const dispStream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 24, max: 30 } },
      audio: true,
    });
    return { stream: dispStream, isSynthetic: false };
  }
  if (!navigator.mediaDevices?.getDisplayMedia && !forceSim && window.isSecureContext) {
    throw new Error('Screen sharing is not supported by this browser.');
  }
  return { stream: createSyntheticScreenShareStream(label), isSynthetic: true };
}

async function acquireConfiguredMediaWithSender(mediaKind = RTC_MEDIA_KIND.VIDEO) {
  const forceSynthetic = Boolean(document.getElementById('chkForceSynthetic')?.checked);
  const videoDeviceId = document.getElementById('selVideoDevice')?.value || '';
  const audioDeviceId = document.getElementById('selAudioDevice')?.value || '';
  const actor = getActiveActor();

  if (mediaKind === RTC_MEDIA_KIND.SCREEN) {
    const scr = await promptScreenOrWindowShare(actor.nickname);
    const audioRes = await acquireCallMediaStream({
      mediaKind: RTC_MEDIA_KIND.VOICE,
      audioDeviceId,
      forceSynthetic,
      allowSyntheticFallback: true,
      syntheticLabel: actor.nickname,
    });
    const combined = new MediaStream([
      ...audioRes.stream.getAudioTracks(),
      ...scr.stream.getVideoTracks(),
    ]);
    return { stream: combined, hasRealVideo: true, isScreen: true, screenRawStream: scr.stream };
  }

  const res = await acquireCallMediaStream({
    mediaKind,
    audioDeviceId,
    videoDeviceId,
    forceSynthetic,
    allowSyntheticFallback: true,
    syntheticLabel: actor.nickname,
  });

  let hasRealVideo = mediaKind !== RTC_MEDIA_KIND.VOICE && res.stream.getVideoTracks().length > 0;
  if (res.stream.getVideoTracks().length === 0) {
    const blank = createStandbyBlankVideoTrack();
    if (blank) res.stream.addTrack(blank);
    hasRealVideo = false;
  }
  return { stream: res.stream, hasRealVideo, isScreen: false, screenRawStream: null };
}

function hasLiveVisibleVideo(stream) {
  if (!stream) return false;
  return stream.getVideoTracks().some((t) => !t._slxIsStandbyBlank && t.enabled && t.readyState === 'live');
}

// ============================================================================
// Top Navigation Mode Switching (4 Clear Sections)
// ============================================================================

function setNavMode(mode) {
  activeNavMode = mode;
  document.querySelectorAll('[data-nav-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-nav-mode') === mode);
  });

  document.getElementById('viewNetwork').style.display = mode === 'network' ? 'flex' : 'none';
  document.getElementById('viewMessaging').style.display = mode === 'groups' || mode === 'dms' ? 'flex' : 'none';
  document.getElementById('viewBroadcast').style.display = mode === 'broadcast' ? 'flex' : 'none';

  if (mode === 'groups' || mode === 'dms') {
    document.getElementById('groupsSidebarPane').style.display = mode === 'groups' ? 'flex' : 'none';
    document.getElementById('dmsSidebarPane').style.display = mode === 'dms' ? 'flex' : 'none';

    if (mode === 'groups') {
      const groups = getGroupServers();
      if ((!activeConv || (activeConvDetails && activeConvDetails.memberCount < 3)) && groups.length > 0) {
        const target = groups.find((g) => g.channelId === selectedGroupId) || groups[0];
        selectGroupServer(target.channelId, target.topics?.[0]?.topicId ?? 0);
        return;
      }
    } else if (mode === 'dms') {
      const dms = getDmChannels();
      if ((!activeConv || (activeConvDetails && activeConvDetails.memberCount >= 3)) && dms.length > 0) {
        activeConv = {
          kind: 'channel',
          channelId: dms[0].channelId,
          topicId: dms[0].topics?.[0]?.topicId ?? 0,
          messagingAddr: dms[0].messagingAddr || messagingAddr,
        };
      }
    }
    renderGroupsSidebar();
    renderDmsSidebar();
    syncInlineCallStageVisibility();
    loadAndRenderActiveConversation();
  } else if (mode === 'network') {
    renderNetworkSidebar();
    requestAnimationFrame(() => drawSocialNetworkDiagram());
  } else if (mode === 'broadcast') {
    renderBroadcastView();
  }

  syncActiveSessionMiniBar();
}

function syncActiveSessionMiniBar() {
  const bar = document.getElementById('activeSessionMiniBar');
  const lbl = document.getElementById('lblActiveSessionMini');
  if (!bar || !lbl) return;

  const inDirectCall = Boolean(activeCallId || loopbackHandle);
  const inGroupCall = joinedChannelId > 0;
  const inBroadcast = activeBroadcastId > 0;

  if (inDirectCall && activeNavMode !== 'dms') {
    bar.style.display = 'inline-flex';
    lbl.textContent = `1:1 Call with ${activePeerDisplayName || 'Peer'}`;
  } else if (inGroupCall && activeNavMode !== 'groups') {
    bar.style.display = 'inline-flex';
    lbl.textContent = `Group Call: ${activeChannelState?.name || 'Active'}`;
  } else if (inBroadcast && activeNavMode !== 'broadcast') {
    bar.style.display = 'inline-flex';
    lbl.textContent = `Broadcast #${activeBroadcastId} Live`;
  } else {
    bar.style.display = 'none';
  }
}

// ============================================================================
// VIEW 1: SOCIAL NETWORK DIAGRAM & CONNECTIONS DIRECTORY
// ============================================================================

function getSharedGroupsWithPeer(peerAddr) {
  const low = String(peerAddr || '').toLowerCase();
  return getGroupServers().filter((g) => (g.members || []).some((m) => String(m).toLowerCase() === low));
}

function drawSocialNetworkDiagram() {
  const canvas = document.getElementById('socialNetworkCanvas');
  if (!canvas || activeNavMode !== 'network') return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(rect.width);
  const h = Math.round(rect.height);
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }

  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(dpr, dpr);

  // Subtle dark radial background grid
  ctx.fillStyle = '#060c19';
  ctx.fillRect(0, 0, w, h);

  const cx = w / 2 + graphCam.panX;
  const cy = h / 2 + graphCam.panY;
  const z = graphCam.zoom;

  const actor = getActiveActor();
  const myId = actor.identityAddr || actor.eoa;
  const peers = mergedPeers.filter((p) => p.identity !== myId);
  const connected = peers.filter((p) => (p.friendTier || 0) > 0);
  const discover = graphFilter === 'connected' ? [] : peers.filter((p) => !(p.friendTier > 0));

  const baseR = Math.min(w, h) * 0.28 * z;
  const outerR = Math.min(w, h) * 0.43 * z;

  // Draw subtle orbit guide rings
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.14)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 6]);
  ctx.beginPath();
  ctx.arc(cx, cy, baseR, 0, Math.PI * 2);
  ctx.stroke();

  if (discover.length > 0) {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Compute node screen coordinates
  const nodeMap = new Map();
  const youOff = customNodeOffsets.get('__you__') || { dx: 0, dy: 0 };
  const youNode = {
    id: myId || '__you__',
    isYou: true,
    x: cx + youOff.dx * z,
    y: cy + youOff.dy * z,
    r: 28 * Math.max(0.8, Math.min(1.25, z)),
    label: actor.nickname || 'You',
    sub: 'YOU',
    connected: true,
  };
  nodeMap.set(youNode.id, youNode);

  connected.forEach((p, idx) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / Math.max(1, connected.length);
    const off = customNodeOffsets.get(p.identity) || { dx: 0, dy: 0 };
    const x = cx + Math.cos(angle) * baseR + off.dx * z;
    const y = cy + Math.sin(angle) * baseR + off.dy * z;
    nodeMap.set(p.identity, {
      id: p.identity,
      peer: p,
      x,
      y,
      r: 22 * Math.max(0.8, Math.min(1.25, z)),
      label: p.displayLabel,
      sub: TIER_LABELS[p.friendTier] || 'Connected',
      connected: true,
    });
  });

  discover.forEach((p, idx) => {
    const angle = -Math.PI / 3 + (idx * 2 * Math.PI) / Math.max(1, discover.length);
    const off = customNodeOffsets.get(p.identity) || { dx: 0, dy: 0 };
    const x = cx + Math.cos(angle) * outerR + off.dx * z;
    const y = cy + Math.sin(angle) * outerR + off.dy * z;
    nodeMap.set(p.identity, {
      id: p.identity,
      peer: p,
      x,
      y,
      r: 18 * Math.max(0.8, Math.min(1.25, z)),
      label: p.displayLabel,
      sub: 'Discover',
      connected: false,
    });
  });

  // 1. Draw Shared Communications Group Links between members
  const groups = getGroupServers();
  for (const grp of groups) {
    const mems = (grp.members || []).map((m) => String(m).toLowerCase()).filter((m) => nodeMap.has(m));
    for (let i = 0; i < mems.length; i++) {
      for (let j = i + 1; j < mems.length; j++) {
        if (mems[i] === youNode.id || mems[j] === youNode.id) continue;
        const a = nodeMap.get(mems[i]);
        const b = nodeMap.get(mems[j]);
        const highlight = selectedGraphPeerId === a.id || selectedGraphPeerId === b.id;
        ctx.strokeStyle = highlight ? 'rgba(167, 139, 250, 0.72)' : 'rgba(167, 139, 250, 0.28)';
        ctx.lineWidth = highlight ? 2.2 : 1.3;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
  }

  // 2. Draw Peer-to-Peer Mutual Relationship Chords from SocialRelationships HFS
  const uidToAddr = new Map((charterState?.members || []).map((m) => [m.uid, m.identityAddr]));
  for (const edge of relState?.edges || []) {
    const aId = uidToAddr.get(edge.u1);
    const bId = uidToAddr.get(edge.u2);
    if (!aId || !bId || aId === youNode.id || bId === youNode.id) continue;
    const a = nodeMap.get(aId);
    const b = nodeMap.get(bId);
    if (!a || !b) continue;
    const highlight = selectedGraphPeerId === aId || selectedGraphPeerId === bId;
    ctx.strokeStyle = highlight ? 'rgba(52, 211, 153, 0.65)' : 'rgba(52, 211, 153, 0.22)';
    ctx.lineWidth = highlight ? 2 : 1.2;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  // 3. Draw Primary Direct Connection Edges: YOU <-> Every Connected User
  for (const n of nodeMap.values()) {
    if (n.isYou) continue;
    const isSel = n.id === selectedGraphPeerId || n.id === hoveredGraphNodeId;
    if (n.connected) {
      const grad = ctx.createLinearGradient(youNode.x, youNode.y, n.x, n.y);
      grad.addColorStop(0, isSel ? 'rgba(56, 189, 248, 0.95)' : 'rgba(56, 189, 248, 0.52)');
      grad.addColorStop(1, isSel ? 'rgba(52, 211, 153, 0.95)' : 'rgba(52, 211, 153, 0.52)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = isSel ? 3 : 1.9;
      ctx.beginPath();
      ctx.moveTo(youNode.x, youNode.y);
      ctx.lineTo(n.x, n.y);
      ctx.stroke();

      // Shared group pill midpoint indicator if in a group together
      const shared = getSharedGroupsWithPeer(n.id);
      if (shared.length > 0 && isSel) {
        const mx = (youNode.x + n.x) / 2;
        const my = (youNode.y + n.y) / 2;
        const txt = `# ${shared[0].label || 'Group'}${shared.length > 1 ? ` +${shared.length - 1}` : ''}`;
        ctx.font = 'bold 10px Inter, sans-serif';
        const tw = ctx.measureText(txt).width + 12;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.strokeStyle = 'rgba(167, 139, 250, 0.7)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(mx - tw / 2, my - 9, tw, 18, 9);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ddd6fe';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(txt, mx, my);
      }
    } else if (isSel) {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(youNode.x, youNode.y);
      ctx.lineTo(n.x, n.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // 4. Draw Person Nodes
  graphNodesHit = [];
  for (const n of nodeMap.values()) {
    const isSel = n.id === selectedGraphPeerId;
    const isHov = n.id === hoveredGraphNodeId;

    if (n.isYou || isSel || isHov) {
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r + (isSel ? 8 : 5), 0, Math.PI * 2);
      ctx.fillStyle = n.isYou
        ? 'rgba(56, 189, 248, 0.2)'
        : n.connected
          ? 'rgba(52, 211, 153, 0.22)'
          : 'rgba(148, 163, 184, 0.18)';
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
    if (n.isYou) {
      const g = ctx.createLinearGradient(n.x - n.r, n.y - n.r, n.x + n.r, n.y + n.r);
      g.addColorStop(0, '#0284c7');
      g.addColorStop(1, '#10b981');
      ctx.fillStyle = g;
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 2.6;
    } else if (n.connected) {
      const g = ctx.createLinearGradient(n.x - n.r, n.y - n.r, n.x + n.r, n.y + n.r);
      g.addColorStop(0, '#0f766e');
      g.addColorStop(1, '#1d4ed8');
      ctx.fillStyle = g;
      ctx.strokeStyle = isSel ? '#ffffff' : '#34d399';
      ctx.lineWidth = isSel ? 2.8 : 2;
    } else {
      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = isSel ? '#38bdf8' : 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = isSel ? 2.4 : 1.5;
    }
    ctx.fill();
    ctx.stroke();

    // Initials inside node
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 ${Math.round(n.r * 0.56)}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(n.isYou ? 'YOU' : initialsOf(n.label), n.x, n.y);

    // Online presence dot
    if (!n.isYou) {
      const online = (n.peer?.availability ?? 1) === RTC_AVAILABILITY.ONLINE;
      ctx.beginPath();
      ctx.arc(n.x + n.r * 0.7, n.y - n.r * 0.7, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = online ? '#34d399' : '#94a3b8';
      ctx.strokeStyle = '#060c19';
      ctx.lineWidth = 1.6;
      ctx.fill();
      ctx.stroke();
    }

    // Name pill below node
    ctx.font = `${isSel || n.isYou ? '800' : '600'} 11.5px Inter, sans-serif`;
    const nameTxt = n.label.length > 18 ? n.label.slice(0, 17) + '…' : n.label;
    const tw = ctx.measureText(nameTxt).width + 12;
    const ly = n.y + n.r + 13;
    ctx.fillStyle = isSel ? 'rgba(14, 165, 233, 0.28)' : 'rgba(11, 19, 36, 0.85)';
    ctx.beginPath();
    ctx.roundRect(n.x - tw / 2, ly - 9, tw, 18, 6);
    ctx.fill();
    ctx.fillStyle = n.isYou ? '#7dd3fc' : n.connected ? '#ecfdf5' : '#cbd5e1';
    ctx.fillText(nameTxt, n.x, ly);

    graphNodesHit.push({ id: n.id, isYou: Boolean(n.isYou), x: n.x, y: n.y, r: n.r + 6 });
  }

  ctx.restore();
}

function bindSocialGraphInteractions() {
  const canvas = document.getElementById('socialNetworkCanvas');
  if (!canvas) return;

  const hitTest = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    for (let i = graphNodesHit.length - 1; i >= 0; i--) {
      const n = graphNodesHit[i];
      if (Math.hypot(x - n.x, y - n.y) <= n.r) return { node: n, x, y };
    }
    return { node: null, x, y };
  };

  canvas.addEventListener('pointerdown', (ev) => {
    const { node, x, y } = hitTest(ev.clientX, ev.clientY);
    if (node) {
      const key = node.isYou ? '__you__' : node.id;
      const cur = customNodeOffsets.get(key) || { dx: 0, dy: 0 };
      graphDrag = { type: 'node', key, nodeId: node.id, isYou: node.isYou, startX: x, startY: y, origX: cur.dx, origY: cur.dy, moved: false };
    } else {
      graphDrag = { type: 'pan', startX: x, startY: y, origX: graphCam.panX, origY: graphCam.panY, moved: false };
    }
    canvas.setPointerCapture?.(ev.pointerId);
  });

  canvas.addEventListener('pointermove', (ev) => {
    const { node, x, y } = hitTest(ev.clientX, ev.clientY);
    if (!graphDrag) {
      const nextHov = node && !node.isYou ? node.id : '';
      if (nextHov !== hoveredGraphNodeId) {
        hoveredGraphNodeId = nextHov;
        canvas.style.cursor = node ? 'pointer' : 'grab';
        drawSocialNetworkDiagram();
      }
      return;
    }
    const dx = x - graphDrag.startX;
    const dy = y - graphDrag.startY;
    if (Math.hypot(dx, dy) > 4) graphDrag.moved = true;
    if (graphDrag.type === 'pan') {
      graphCam.panX = graphDrag.origX + dx;
      graphCam.panY = graphDrag.origY + dy;
    } else {
      customNodeOffsets.set(graphDrag.key, {
        dx: graphDrag.origX + dx / graphCam.zoom,
        dy: graphDrag.origY + dy / graphCam.zoom,
      });
    }
    drawSocialNetworkDiagram();
  });

  const finishPointer = (ev) => {
    if (!graphDrag) return;
    if (!graphDrag.moved && graphDrag.type === 'node' && !graphDrag.isYou) {
      selectedGraphPeerId = graphDrag.nodeId;
      renderNetworkSidebar();
      drawSocialNetworkDiagram();
    }
    graphDrag = null;
    try {
      canvas.releasePointerCapture?.(ev.pointerId);
    } catch {}
  };

  canvas.addEventListener('pointerup', finishPointer);
  canvas.addEventListener('pointercancel', finishPointer);

  canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      const factor = ev.deltaY < 0 ? 1.12 : 0.89;
      graphCam.zoom = Math.max(0.55, Math.min(2.2, graphCam.zoom * factor));
      drawSocialNetworkDiagram();
    },
    { passive: false }
  );

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => drawSocialNetworkDiagram()).observe(canvas);
  } else {
    window.addEventListener('resize', () => drawSocialNetworkDiagram());
  }
}

function renderSelectedPersonCard() {
  const box = document.getElementById('selectedPersonCard');
  if (!box) return;
  const myId = getMyIdentityOrEoa();
  const peers = mergedPeers.filter((p) => p.identity !== myId);

  if (!selectedGraphPeerId || !peers.some((p) => p.identity === selectedGraphPeerId)) {
    const firstConnected = peers.find((p) => p.friendTier > 0) || peers[0];
    selectedGraphPeerId = firstConnected ? firstConnected.identity : '';
  }

  const peer = peers.find((p) => p.identity === selectedGraphPeerId);
  if (!peer) {
    box.innerHTML = `<div class="lc-empty-hint">Click any person on the Social Network diagram to message, call, or connect.</div>`;
    return;
  }

  const isConnected = (peer.friendTier || 0) > 0;
  const sharedGroups = getSharedGroupsWithPeer(peer.identity);
  const me = getMyCharterMember();
  const incomingReq =
    me && peer.uid !== undefined
      ? (relState?.handshakes || []).find((h) => h.targetUid === me.uid && h.initiatorUid === peer.uid)
      : null;

  box.innerHTML = `
    <div class="lc-person-top">
      <div class="lc-avatar ${isConnected ? 'is-friend' : ''}">${esc(initialsOf(peer.displayLabel))}</div>
      <div style="min-width:0;flex:1;">
        <div class="lc-person-title">${esc(peer.displayLabel)}</div>
        <div class="lc-person-sub mono">${esc(peer.handle || shortAddr(peer.identity))} • ${esc(shortAddr(peer.identity))}</div>
      </div>
      <span class="lc-sub-pill ${isConnected ? 'is-live' : ''}">${isConnected ? '🤝 Connected' : 'Discover'}</span>
    </div>

    ${
      sharedGroups.length
        ? `<div class="lc-person-tags">
             ${sharedGroups.map((g) => `<span class="lc-badge"># ${esc(g.label || 'Group')}</span>`).join('')}
           </div>`
        : ''
    }

    <div class="lc-person-actions">
      <button type="button" class="lc-btn lc-btn-emerald lc-btn-sm" data-open-peer-dm="${esc(peer.identity)}">💬 Message</button>
      <button type="button" class="lc-btn lc-btn-cyan lc-btn-sm" data-dial-voice="${esc(peer.identity)}">🎙️ Audio</button>
      <button type="button" class="lc-btn lc-btn-sm" data-dial-video="${esc(peer.identity)}">📹 Video</button>
    </div>

    ${
      incomingReq
        ? `<button type="button" class="lc-btn lc-btn-emerald lc-btn-sm lc-w-full" data-accept-handshake="${esc(peer.identity)}">✅ Accept Connection Request</button>`
        : !isConnected
          ? `<button type="button" class="lc-btn lc-btn-cyan lc-btn-sm lc-w-full" data-connect-peer="${esc(peer.identity)}">🤝 Connect in Social Network</button>`
          : ''
    }
  `;
}

function renderNetworkSidebar() {
  const actor = getActiveActor();
  const myId = actor.identityAddr || actor.eoa;

  document.getElementById('netMyAvatar').textContent = initialsOf(actor.nickname);
  document.getElementById('netMyName').textContent = actor.isDemo ? `${actor.nickname} (Demo)` : actor.nickname;
  document.getElementById('netMyAddr').textContent = myId ? shortAddr(myId) : 'Not connected';

  const peers = mergedPeers.filter((p) => p.identity !== myId);
  const connectedCount = peers.filter((p) => (p.friendTier || 0) > 0).length;
  document.getElementById('badgeConnectionsCount').textContent = String(connectedCount);
  document.getElementById('badgeGroupsCount').textContent = String(getGroupServers().length);
  document.getElementById('badgeDmsCount').textContent = String(getDmChannels().length);

  renderSelectedPersonCard();

  // Pending connection requests
  const me = getMyCharterMember();
  const memberByUid = new Map((charterState?.members || []).map((m) => [m.uid, m]));
  const incoming = me ? (relState?.handshakes || []).filter((h) => h.targetUid === me.uid) : [];
  const reqCard = document.getElementById('pendingRequestsCard');
  const reqList = document.getElementById('pendingRequestsList');
  if (reqCard && reqList) {
    reqCard.style.display = incoming.length > 0 ? 'flex' : 'none';
    document.getElementById('cntPendingRequests').textContent = String(incoming.length);
    reqList.innerHTML = incoming
      .map((h) => {
        const initMem = memberByUid.get(h.initiatorUid);
        const addr = initMem?.identityAddr || '';
        const name = initMem ? resolveCachedLabelSync(addr) : `Member #${h.initiatorUid}`;
        return `
          <div class="lc-list-row" data-select-graph-peer="${esc(addr)}">
            <div class="lc-row-left">
              <div class="lc-avatar">${esc(initialsOf(name))}</div>
              <div style="min-width:0;">
                <div class="lc-row-title">${esc(name)}</div>
                <div class="lc-row-sub">Sent a connection request</div>
              </div>
            </div>
            <button type="button" class="lc-btn lc-btn-emerald lc-btn-xs" data-accept-handshake="${esc(addr)}">Accept</button>
          </div>
        `;
      })
      .join('');
  }

  // People Directory
  const q = networkSearchQuery.trim().toLowerCase();
  const filtered = peers.filter(
    (p) =>
      !q ||
      p.displayLabel.toLowerCase().includes(q) ||
      p.identity.includes(q) ||
      (p.handle || '').toLowerCase().includes(q)
  );
  document.getElementById('cntNetworkPeople').textContent = String(filtered.length);
  const listEl = document.getElementById('networkPeopleList');
  if (listEl) {
    listEl.innerHTML = filtered.length
      ? filtered
          .map((p) => {
            const isConn = (p.friendTier || 0) > 0;
            const isSel = p.identity === selectedGraphPeerId;
            return `
              <div class="lc-list-row${isSel ? ' active' : ''}" data-select-graph-peer="${esc(p.identity)}">
                <div class="lc-row-left">
                  <div class="lc-avatar ${isConn ? 'is-friend' : ''}">${esc(initialsOf(p.displayLabel))}</div>
                  <div style="min-width:0;">
                    <div class="lc-row-title">${esc(p.displayLabel)}</div>
                    <div class="lc-row-sub">${isConn ? '🤝 Connected' : 'Discover'} • ${esc(shortAddr(p.identity))}</div>
                  </div>
                </div>
                <div class="lc-row-acts">
                  ${!isConn ? `<button type="button" class="lc-qbtn" data-connect-peer="${esc(p.identity)}" title="Connect">🤝</button>` : ''}
                  <button type="button" class="lc-qbtn" data-open-peer-dm="${esc(p.identity)}" title="Direct Message">💬</button>
                  <button type="button" class="lc-qbtn" data-dial-video="${esc(p.identity)}" title="Video Call">📹</button>
                </div>
              </div>
            `;
          })
          .join('')
      : `<div class="lc-empty-hint">No matching users found.</div>`;
  }
}

async function connectWithPeerTx(targetAddrRaw) {
  const targetAddr = String(targetAddrRaw || '').toLowerCase();
  if (!targetAddr) return;
  try {
    const actor = await ensureActiveIdentity('LexiComm Social Network');
    const targetMem = (charterState?.members || []).find((m) => m.identityAddr === targetAddr);
    const onboardingCalls = buildSocialCharterMemberSubcalls(actor, targetMem);

    setStatus(`Sending connection request to ${resolveCachedLabelSync(targetAddr)}…`);
    const nonce = deterministicEncounterNonce(socialSuite.charter, actor.identityAddr, targetAddr);
    const commit = computeEncounterCommit(socialSuite.charter, actor.identityAddr, targetAddr, nonce);
    await sendIdentitySocialBatchTx(
      actor.wallet,
      actor.identityAddr,
      [
        ...onboardingCalls,
        {
          target: socialSuite.relationships,
          data: SlxSocialAbi.openEncounterHandshake(targetAddr, 2, commit),
          fnLabel: 'openEncounterHandshake()',
        },
      ],
      [targetAddr],
      'openEncounterHandshake'
    );
    setStatus(`Sent connection request to ${resolveCachedLabelSync(targetAddr)}.`);
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function acceptPeerHandshakeTx(initiatorAddrRaw) {
  const initiatorAddr = String(initiatorAddrRaw || '').toLowerCase();
  if (!initiatorAddr) return;
  try {
    setStatus(`Accepting connection with ${resolveCachedLabelSync(initiatorAddr)}…`);
    const actor = await ensureActiveIdentity('LexiComm Social Network');
    const onboardingCalls = buildSocialCharterMemberSubcalls(actor);
    const nonce = deterministicEncounterNonce(socialSuite.charter, initiatorAddr, actor.identityAddr);
    await sendIdentitySocialBatchTx(
      actor.wallet,
      actor.identityAddr,
      [
        ...onboardingCalls,
        {
          target: socialSuite.relationships,
          data: SlxSocialAbi.acceptEncounterHandshake(initiatorAddr, nonce),
          fnLabel: 'acceptEncounterHandshake()',
        },
      ],
      [initiatorAddr],
      'acceptEncounterHandshake'
    );
    setStatus(`Connected with ${resolveCachedLabelSync(initiatorAddr)}!`);
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

// ============================================================================
// VIEW 2 & 3: COMMUNICATIONS GROUPS & DIRECT MESSAGES
// ============================================================================

function findGroupRtcChannel(eciesGroupChannelId) {
  const guildAddr = groupChannelIdToGuildAddr(eciesGroupChannelId);
  if (!guildAddr || guildAddr === ZERO_ADDR) return null;
  return channelsList.find((c) => String(c.guildAddr || '').toLowerCase() === guildAddr) || null;
}

function renderGroupsSidebar() {
  const groups = getGroupServers();
  document.getElementById('badgeGroupsCount').textContent = String(groups.length);

  if (!selectedGroupId && groups.length > 0) {
    selectedGroupId = groups[0].channelId;
  }

  const groupsMount = document.getElementById('groupsListMount');
  if (groupsMount) {
    if (!groups.length) {
      groupsMount.innerHTML = `<div class="lc-empty-hint">No groups yet — click <strong>＋ New Group</strong> above.</div>`;
    } else {
      groupsMount.innerHTML = groups
        .map((g) => {
          const isAct = g.channelId === selectedGroupId;
          const rtcCh = findGroupRtcChannel(g.channelId);
          const inCallCnt = rtcCh?.peerCount || 0;
          return `
            <div class="lc-list-row${isAct ? ' active' : ''}" data-select-group="${esc(g.channelId)}">
              <div class="lc-row-left">
                <div class="lc-avatar">${esc(initialsOf(g.label || 'Group'))}</div>
                <div style="min-width:0;">
                  <div class="lc-row-title">${esc(g.label || 'Communications Group')}</div>
                  <div class="lc-row-sub">${g.memberCount} members • ${(g.topics || []).length || 1} channels</div>
                </div>
              </div>
              ${inCallCnt > 0 ? `<span class="lc-sub-pill is-live">🟢 ${inCallCnt} in call</span>` : ''}
            </div>
          `;
        })
        .join('');
    }
  }

  const activeGroup = groups.find((g) => g.channelId === selectedGroupId) || null;
  const topicsSec = document.getElementById('groupChannelsSection');
  const membersSec = document.getElementById('groupMembersSection');
  if (!activeGroup) {
    if (topicsSec) topicsSec.style.display = 'none';
    if (membersSec) membersSec.style.display = 'none';
    return;
  }
  if (topicsSec) topicsSec.style.display = 'flex';
  if (membersSec) membersSec.style.display = 'flex';

  const topics =
    activeConv?.kind === 'channel' && activeConv.channelId === activeGroup.channelId && activeConvDetails?.topics?.length
      ? activeConvDetails.topics
      : activeGroup.topics || [];

  const topicsMount = document.getElementById('groupTopicsMount');
  if (topicsMount) {
    topicsMount.innerHTML = topics
      .map((t) => {
        const cleanTitle = String(t.title || 'general').replace(/^#+/, '');
        const isSel =
          activeConv?.kind === 'channel' &&
          activeConv.channelId === activeGroup.channelId &&
          Number(activeConv.topicId) === Number(t.topicId);
        return `
          <div class="lc-list-row${isSel ? ' active' : ''}" data-select-topic="${t.topicId}" data-group-id="${esc(activeGroup.channelId)}">
            <div class="lc-row-left">
              <span class="mono" style="color:#7dd3fc;font-weight:800;">#</span>
              <span class="lc-row-title">${esc(cleanTitle)}</span>
            </div>
            <span class="lc-badge mono">${t.msgCount || 0}</span>
          </div>
        `;
      })
      .join('');
  }

  const members =
    activeConv?.kind === 'channel' && activeConv.channelId === activeGroup.channelId && activeConvDetails?.members?.length
      ? activeConvDetails.members
      : activeGroup.members || [];
  const myId = getMyIdentityOrEoa();
  const isMember = members.some((m) => String(m).toLowerCase() === myId);
  document.getElementById('lblGroupMembersHdr').textContent = `MEMBERS (${members.length})`;
  document.getElementById('btnLeaveGroup').style.display = isMember && members.length > 2 ? 'inline-flex' : 'none';

  const memMount = document.getElementById('groupMembersMount');
  if (memMount) {
    memMount.innerHTML = members
      .map((addr) => {
        const low = String(addr).toLowerCase();
        const isMe = low === myId;
        const name = resolveCachedLabelSync(low);
        return `
          <div class="lc-list-row" ${!isMe ? `data-open-peer-dm="${esc(low)}"` : ''}>
            <div class="lc-row-left">
              <span class="lc-dot ${isMe ? 'you' : 'friend'}"></span>
              <span class="lc-row-title">${esc(name)}${isMe ? ' (You)' : ''}</span>
            </div>
            ${
              !isMe
                ? `<div class="lc-row-acts">
                     <button type="button" class="lc-qbtn" data-open-peer-dm="${esc(low)}" title="Direct Message">💬</button>
                     ${isMember && members.length > 2 ? `<button type="button" class="lc-qbtn" data-remove-member="${esc(low)}" title="Remove from group">✕</button>` : ''}
                   </div>`
                : ''
            }
          </div>
        `;
      })
      .join('');
  }
}

function renderDmsSidebar() {
  const myId = getMyIdentityOrEoa();
  const dms = getDmChannels();
  document.getElementById('badgeDmsCount').textContent = String(dms.length);
  const q = dmSearchQuery.trim().toLowerCase();

  const filteredDms = dms.filter((dm) => {
    if (!q) return true;
    const peer = getCounterpartyOfDm(dm, myId);
    return resolveCachedLabelSync(peer).toLowerCase().includes(q) || peer.includes(q);
  });

  const threadsMount = document.getElementById('dmThreadsMount');
  if (threadsMount) {
    if (!filteredDms.length) {
      threadsMount.innerHTML = `<div class="lc-empty-hint">No active chats yet — pick anyone below to message or call.</div>`;
    } else {
      threadsMount.innerHTML = filteredDms
        .map((dm) => {
          const peerAddr = getCounterpartyOfDm(dm, myId);
          const peerName = resolveCachedLabelSync(peerAddr);
          const isSel = activeConv?.kind === 'channel' && activeConv.channelId === dm.channelId;
          const msgCnt = (dm.topics || []).reduce((acc, t) => acc + (t.msgCount || 0), 0);
          return `
            <div class="lc-list-row${isSel ? ' active' : ''}" data-open-dm-channel="${esc(dm.channelId)}">
              <div class="lc-row-left">
                <div class="lc-avatar is-friend">${esc(initialsOf(peerName))}</div>
                <div style="min-width:0;">
                  <div class="lc-row-title">${esc(peerName)}</div>
                  <div class="lc-row-sub">${msgCnt} message${msgCnt === 1 ? '' : 's'}</div>
                </div>
              </div>
              <div class="lc-row-acts">
                <button type="button" class="lc-qbtn" data-dial-voice="${esc(peerAddr)}" title="Audio Call">🎙️</button>
                <button type="button" class="lc-qbtn" data-dial-video="${esc(peerAddr)}" title="Video Call">📹</button>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  const dmPeerSet = new Set(dms.map((dm) => getCounterpartyOfDm(dm, myId)));
  const contacts = mergedPeers
    .filter((p) => p.identity !== myId && !dmPeerSet.has(p.identity))
    .filter((p) => !q || p.displayLabel.toLowerCase().includes(q) || p.identity.includes(q));

  const contactsMount = document.getElementById('dmContactsMount');
  if (contactsMount) {
    contactsMount.innerHTML = contacts.length
      ? contacts
          .map((p) => {
            const isSel = activeConv?.kind === 'pending_dm' && activeConv.peerAddr === p.identity;
            return `
              <div class="lc-list-row${isSel ? ' active' : ''}" data-open-peer-dm="${esc(p.identity)}">
                <div class="lc-row-left">
                  <div class="lc-avatar">${esc(initialsOf(p.displayLabel))}</div>
                  <div style="min-width:0;">
                    <div class="lc-row-title">${esc(p.displayLabel)}</div>
                    <div class="lc-row-sub">${(p.friendTier || 0) > 0 ? '🤝 Connected' : 'Start chat'}</div>
                  </div>
                </div>
                <div class="lc-row-acts">
                  <button type="button" class="lc-qbtn" data-dial-voice="${esc(p.identity)}" title="Audio Call">🎙️</button>
                  <button type="button" class="lc-qbtn" data-dial-video="${esc(p.identity)}" title="Video Call">📹</button>
                </div>
              </div>
            `;
          })
          .join('')
      : `<div class="lc-empty-hint">All contacts already have an active chat above.</div>`;
  }
}

function getActiveDmPeerAddress() {
  const myId = getMyIdentityOrEoa();
  if (activeConv?.kind === 'pending_dm') return activeConv.peerAddr;
  if (activeConv?.kind === 'channel' && activeConvDetails && activeConvDetails.memberCount <= 2) {
    return getCounterpartyOfDm(activeConvDetails, myId);
  }
  return '';
}

function updateConversationHeader({ isDm = false, isGroup = false, glyph = '#', title = 'Select a Conversation', sub = '', groupChannelId = '', rekeyRequired = false } = {}) {
  document.getElementById('chatHdrGlyph').textContent = glyph;
  document.getElementById('chatHdrTitle').textContent = title;
  document.getElementById('chatHdrSub').textContent = sub;
  document.getElementById('chatHdrBadge').style.display = isDm || isGroup ? 'inline-flex' : 'none';

  document.getElementById('btnDmAudioCall').style.display = isDm ? 'inline-flex' : 'none';
  document.getElementById('btnDmVideoCall').style.display = isDm ? 'inline-flex' : 'none';

  const btnGrpAudio = document.getElementById('btnGroupAudioCall');
  const btnGrpVideo = document.getElementById('btnGroupVideoCall');
  btnGrpAudio.style.display = isGroup ? 'inline-flex' : 'none';
  btnGrpVideo.style.display = isGroup ? 'inline-flex' : 'none';

  if (isGroup && groupChannelId) {
    const rtcCh = findGroupRtcChannel(groupChannelId);
    const livePeers = rtcCh?.peerCount || 0;
    const amInThisCall = rtcCh && joinedChannelId === rtcCh.channelId;
    if (amInThisCall) {
      btnGrpAudio.textContent = '🟢 In Group Call';
      btnGrpVideo.textContent = '🖥️ Call Controls Below';
    } else if (livePeers > 0) {
      btnGrpAudio.textContent = `🎙️ Join Audio (${livePeers})`;
      btnGrpVideo.textContent = `📹 Join Video (${livePeers})`;
    } else {
      btnGrpAudio.textContent = '🎙️ Audio Call';
      btnGrpVideo.textContent = '📹 Video Call';
    }
  }

  document.getElementById('btnHdrAddChannel').style.display = isGroup ? 'inline-flex' : 'none';
  document.getElementById('btnHdrInviteMember').style.display = isGroup ? 'inline-flex' : 'none';
  document.getElementById('rekeyRequiredBanner').style.display = rekeyRequired ? 'block' : 'none';
}

async function loadAndRenderActiveConversation() {
  if (activeNavMode !== 'groups' && activeNavMode !== 'dms') return;
  const feed = document.getElementById('messagesFeed');
  if (!feed) return;
  const actor = getActiveActor();
  const myId = actor.identityAddr;

  if (!activeConv) {
    updateConversationHeader({
      glyph: activeNavMode === 'groups' ? '#' : '💬',
      title: activeNavMode === 'groups' ? 'Select or Create a Group' : 'Select or Start a Direct Message',
      sub: 'Text chat with built-in audio, video & screen sharing',
    });
    feed.innerHTML = `
      <div class="lc-empty-state">
        <h3>${activeNavMode === 'groups' ? 'Communications Groups' : 'Direct Messaging'}</h3>
        <p>${
          activeNavMode === 'groups'
            ? 'Create a group or pick a #channel on the left to message everyone and launch group audio/video calls.'
            : 'Pick any person on the left to chat 1-on-1 or start an audio/video call with screen sharing.'
        }</p>
      </div>
    `;
    return;
  }

  if (activeConv.kind === 'pending_dm') {
    const peerAddr = activeConv.peerAddr.toLowerCase();
    const peerName = await resolveDisplayName(peerAddr);
    updateConversationHeader({
      isDm: true,
      glyph: '@',
      title: peerName,
      sub: `Direct Message with ${peerName} (${shortAddr(peerAddr)})`,
    });
    document.getElementById('inpChatMessage').placeholder = `Message ${peerName}…`;
    feed.innerHTML = `
      <div class="lc-empty-state">
        <h3>Chat with ${esc(peerName)}</h3>
        <p>Send a message below to start your encrypted 1-on-1 conversation, or click <strong>🎙️ Audio Call</strong> / <strong>📹 Video Call</strong> above.</p>
      </div>
    `;
    return;
  }

  try {
    const res = await eciesClient.readDecryptedTopicMessages(actor.wallet, myId, {
      channelId: activeConv.channelId,
      topicId: activeConv.topicId ?? 0,
      maxMessages: 60,
      messagingAddr: activeConv.messagingAddr || messagingAddr,
    });
    const details = res.details;
    activeConvDetails = details;
    if (!details) return;

    const isGroup = details.memberCount >= 3;
    const topicObj =
      details.topics.find((t) => Number(t.topicId) === Number(activeConv.topicId)) ||
      details.topics[0] || { topicId: 0, title: isGroup ? 'general' : 'dm' };
    const cleanTopic = String(topicObj.title || 'general').replace(/^#+/, '');

    if (isGroup) {
      selectedGroupId = activeConv.channelId;
      updateConversationHeader({
        isGroup: true,
        glyph: '#',
        title: `${details.label || 'Group'}  ›  #${cleanTopic}`,
        sub: `${details.memberCount} members • End-to-End Encrypted`,
        groupChannelId: activeConv.channelId,
        rekeyRequired: Boolean(details.rekeyRequired),
      });
      document.getElementById('inpChatMessage').placeholder = `Message #${cleanTopic}…`;
      renderGroupsSidebar();
    } else {
      const peerAddr = getCounterpartyOfDm(details, myId);
      const peerName = await resolveDisplayName(peerAddr);
      updateConversationHeader({
        isDm: true,
        glyph: '@',
        title: peerName,
        sub: `Direct Message • End-to-End Encrypted`,
        rekeyRequired: Boolean(details.rekeyRequired),
      });
      document.getElementById('inpChatMessage').placeholder = `Message ${peerName}…`;
      renderDmsSidebar();
    }

    document.getElementById('insKeyEpoch').textContent = `Epoch #${details.currentKeyEpoch}`;

    await Promise.all(res.messages.map((m) => resolveDisplayName(m.author)));

    if (!res.messages.length) {
      feed.innerHTML = `
        <div class="lc-empty-state">
          <h3>${isGroup ? `#${esc(cleanTopic)}` : 'Conversation Ready'}</h3>
          <p>No messages yet — say hello below or start a live audio/video call from the header.</p>
        </div>
      `;
      return;
    }

    feed.innerHTML = res.messages
      .map((m) => {
        const mine = m.author.toLowerCase() === myId;
        const authorName = resolveCachedLabelSync(m.author);
        const timeTxt = m.ts ? new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        return `
          <div class="lc-msg-row">
            <div class="lc-msg-avatar${mine ? ' mine' : ''}">${esc(initialsOf(authorName))}</div>
            <div class="lc-msg-body">
              <div class="lc-msg-hdr">
                <span class="lc-msg-author${mine ? ' mine' : ''}">${esc(authorName)}${mine ? ' (You)' : ''}</span>
                <span class="lc-msg-meta">${timeTxt ? esc(timeTxt) : `Block #${m.blockNumber}`}</span>
              </div>
              <div class="lc-msg-text">${esc(m.text)}</div>
            </div>
          </div>
        `;
      })
      .join('');
    feed.scrollTop = feed.scrollHeight;
  } catch (err) {
    console.warn('[LexiComm loadAndRenderActiveConversation]', err);
  }
}

async function openPeerDirectMessage(peerAddrRaw) {
  const peerAddr = String(peerAddrRaw || '').trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(peerAddr)) return;
  const myId = getMyIdentityOrEoa();

  const existing = getDmChannels().find((dm) => getCounterpartyOfDm(dm, myId) === peerAddr);
  if (existing) {
    activeConv = {
      kind: 'channel',
      channelId: existing.channelId,
      topicId: existing.topics?.[0]?.topicId ?? 0,
      messagingAddr: existing.messagingAddr || messagingAddr,
    };
  } else {
    activeConv = { kind: 'pending_dm', peerAddr };
  }
  setNavMode('dms');
}

async function selectGroupServer(channelId, preferredTopicId = null) {
  const cid = String(channelId || '').toLowerCase();
  const srv = getGroupServers().find((s) => s.channelId === cid);
  if (!srv) return;
  selectedGroupId = cid;
  const topicId = preferredTopicId !== null ? Number(preferredTopicId) : srv.topics?.[0]?.topicId ?? 0;
  activeConv = {
    kind: 'channel',
    channelId: cid,
    topicId,
    messagingAddr: srv.messagingAddr || messagingAddr,
  };
  if (activeNavMode !== 'groups') {
    setNavMode('groups');
  } else {
    renderGroupsSidebar();
    syncInlineCallStageVisibility();
    await loadAndRenderActiveConversation();
  }
}

async function handleMessageSend(ev) {
  ev.preventDefault();
  const inp = document.getElementById('inpChatMessage');
  const btn = document.getElementById('btnSendMessage');
  const text = (inp?.value || '').trim();
  if (!text || !activeConv) return;

  try {
    if (btn) btn.disabled = true;
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm Messaging');

    if (activeConv.kind === 'pending_dm') {
      const peerAddr = activeConv.peerAddr.toLowerCase();
      setStatus(`Opening encrypted chat & sending message to ${resolveCachedLabelSync(peerAddr)}…`);
      const opened = await eciesClient.openOrReuseChannelAndSendFirstMessage(wallet, myId, {
        members: [peerAddr],
        channelLabel: 'Direct Message',
        topicTitle: 'dm',
        text,
        messagingAddr,
      });
      activeConv = {
        kind: 'channel',
        channelId: opened.channelId,
        topicId: opened.topicId,
        messagingAddr: opened.messagingAddr,
      };
    } else {
      setStatus('Sending encrypted message…');
      await eciesClient.sendTopicMessage(wallet, myId, {
        channelId: activeConv.channelId,
        topicId: activeConv.topicId,
        text,
        messagingAddr: activeConv.messagingAddr || messagingAddr,
      });
    }
    if (inp) inp.value = '';
    setStatus('Message sent.');
    await syncState();
    await loadAndRenderActiveConversation();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// Create Group / New DM Modal
function renderCreateModalChecklist() {
  const box = document.getElementById('modalPeersChecklist');
  const cntEl = document.getElementById('lblSelectedPeersCnt');
  const filterQ = (document.getElementById('inpModalPeerFilter')?.value || '').trim().toLowerCase();
  const myId = getMyIdentityOrEoa();
  if (cntEl) cntEl.textContent = String(modalCheckedPeers.size);
  if (!box) return;

  const candidates = mergedPeers
    .filter((p) => p.identity !== myId)
    .filter((p) => !filterQ || p.displayLabel.toLowerCase().includes(filterQ) || p.identity.includes(filterQ));

  box.innerHTML = candidates
    .map((p) => {
      const checked = modalCheckedPeers.has(p.identity) ? 'checked' : '';
      return `
        <label class="lc-peer-chk-row">
          <div>
            <strong>${esc(p.displayLabel)}</strong>
            <span class="mono" style="font-size:10.5px;color:var(--lc-muted);margin-left:6px;">${esc(shortAddr(p.identity))}</span>
          </div>
          <input type="${createModalGroupMode ? 'checkbox' : 'radio'}" name="peerPick" data-chk-peer="${esc(p.identity)}" ${checked} />
        </label>
      `;
    })
    .join('');
}

function openCreateGroupOrDmModal({ groupMode = true } = {}) {
  createModalGroupMode = groupMode;
  modalCheckedPeers.clear();
  document.getElementById('lblCreateModalTitle').textContent = groupMode
    ? 'Create Communications Group'
    : 'Start Direct Message';
  document.getElementById('lblCreateModalHint').textContent = groupMode
    ? 'Select 2 or more people to form a group with text #channels and built-in group audio/video calls.'
    : 'Select a person to open a 1-on-1 direct message.';
  document.getElementById('groupNameFieldsRow').style.display = groupMode ? 'grid' : 'none';
  document.getElementById('inpNewGroupLabel').value = '';
  document.getElementById('inpNewGroupTopic').value = groupMode ? 'general' : 'dm';
  document.getElementById('inpManualPeerAddr').value = '';
  document.getElementById('btnSubmitCreateEcies').textContent = groupMode ? 'Create Group' : 'Open Chat';
  renderCreateModalChecklist();
  openModal('modalCreateChannel');
}

async function handleCreateGroupOrDmSubmit(ev) {
  ev.preventDefault();
  const btn = document.getElementById('btnSubmitCreateEcies');
  const manualAddr = (document.getElementById('inpManualPeerAddr')?.value || '').trim().toLowerCase();
  const peers = [...modalCheckedPeers];
  if (manualAddr) {
    if (!/^0x[0-9a-f]{40}$/.test(manualAddr)) {
      setStatus('Identity address must be a valid 0x… address.', true);
      return;
    }
    if (!peers.includes(manualAddr)) peers.push(manualAddr);
  }
  if (!peers.length) {
    setStatus('Select at least 1 person.', true);
    return;
  }
  if (createModalGroupMode && peers.length < 2) {
    setStatus('Select at least 2 people to create a Communications Group (or use Direct Messages for 1-on-1 chat).', true);
    return;
  }

  if (!createModalGroupMode && peers.length === 1) {
    closeModal('modalCreateChannel');
    await openPeerDirectMessage(peers[0]);
    return;
  }

  try {
    if (btn) btn.disabled = true;
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm Groups');
    const isGroup = peers.length >= 2;
    const rawLabel = (document.getElementById('inpNewGroupLabel')?.value || '').trim();
    const channelLabel = isGroup ? rawLabel || 'Team Group' : 'Direct Message';
    const topicTitle =
      (document.getElementById('inpNewGroupTopic')?.value || '').trim().replace(/^#+/, '') ||
      (isGroup ? 'general' : 'dm');

    setStatus(`Creating ${isGroup ? `group "${channelLabel}"` : 'direct chat'}…`);
    const res = await eciesClient.openOrReuseChannelWithTopic(wallet, myId, {
      members: peers,
      channelLabel,
      topicTitle,
      messagingAddr,
    });
    closeModal('modalCreateChannel');
    setStatus(`Created ${isGroup ? channelLabel : 'chat'}.`);
    await syncState();
    if (isGroup) {
      await selectGroupServer(res.channelId, res.topicId);
    } else {
      await openPeerDirectMessage(peers[0]);
    }
  } catch (err) {
    setStatus(err?.message || String(err), true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function openSubModal(mode) {
  if (activeConv?.kind !== 'channel') return;
  subModalMode = mode;
  document.getElementById('boxSubModalTopic').style.display = mode === 'topic' ? 'block' : 'none';
  document.getElementById('boxSubModalInvite').style.display = mode === 'invite' ? 'block' : 'none';
  document.getElementById('lblSubModalTitle').textContent = mode === 'topic' ? 'Add #Channel' : 'Invite Member to Group';

  if (mode === 'topic') {
    document.getElementById('inpModalTopicName').value = '';
  } else {
    const existingSet = new Set((activeConvDetails?.members || []).map((m) => m.toLowerCase()));
    const sel = document.getElementById('selInvitePeer');
    const candidates = mergedPeers.filter((p) => !existingSet.has(p.identity));
    sel.innerHTML = candidates
      .map((p) => `<option value="${esc(p.identity)}">${esc(p.displayLabel)} (${esc(shortAddr(p.identity))})</option>`)
      .join('');
  }
  openModal('modalTopicOrInvite');
}

async function handleSubModalSubmit(ev) {
  ev.preventDefault();
  if (activeConv?.kind !== 'channel') return;
  const btn = document.getElementById('btnSubmitSubModal');
  try {
    if (btn) btn.disabled = true;
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm Groups');
    if (subModalMode === 'topic') {
      const name = (document.getElementById('inpModalTopicName')?.value || '').trim().replace(/^#+/, '');
      if (!name) return;
      setStatus(`Adding #${name}…`);
      const res = await eciesClient.createTopic(wallet, myId, activeConv.channelId, name, activeConv.messagingAddr || messagingAddr);
      activeConv.topicId = res.topicId;
      closeModal('modalTopicOrInvite');
      setStatus(`Added #${name}.`);
    } else {
      const target = document.getElementById('selInvitePeer')?.value;
      if (!target) return;
      setStatus(`Inviting ${resolveCachedLabelSync(target)}…`);
      await eciesClient.addChannelMember(wallet, myId, activeConv.channelId, target, activeConv.messagingAddr || messagingAddr);
      closeModal('modalTopicOrInvite');
      setStatus(`Invited ${resolveCachedLabelSync(target)}.`);
    }
    await syncState();
    await loadAndRenderActiveConversation();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function removeMemberFromActiveChannelTx(targetAddr) {
  if (activeConv?.kind !== 'channel') return;
  try {
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm Groups');
    setStatus(`Removing ${resolveCachedLabelSync(targetAddr)}…`);
    await eciesClient.removeChannelMember(wallet, myId, activeConv.channelId, targetAddr, activeConv.messagingAddr || messagingAddr);
    setStatus('Updated group members.');
    await syncState();
    await loadAndRenderActiveConversation();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function leaveActiveGroupTx() {
  if (activeConv?.kind !== 'channel') return;
  try {
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm Groups');
    setStatus('Leaving group…');
    await eciesClient.leaveChannel(wallet, myId, activeConv.channelId, activeConv.messagingAddr || messagingAddr);
    activeConv = null;
    activeConvDetails = null;
    selectedGroupId = '';
    setStatus('Left group.');
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

// ============================================================================
// BUILT-IN AUDIO / VIDEO CALLING & SCREEN SHARING (DMs + Communications Groups)
// ============================================================================

function getActiveInlineCallMode() {
  if (activeNavMode === 'dms' && (activeCallId || loopbackHandle || callSetupBusy)) return 'direct';
  if (activeNavMode === 'groups' && joinedChannelId > 0) return 'group';
  return 'none';
}

function syncInlineCallStageVisibility() {
  const stage = document.getElementById('inlineCallStage');
  const directSurf = document.getElementById('directCallSurface');
  const groupSurf = document.getElementById('groupCallSurface');
  const mode = getActiveInlineCallMode();

  if (!stage) return;
  if (mode === 'none') {
    stage.style.display = 'none';
    syncActiveSessionMiniBar();
    return;
  }

  stage.style.display = 'flex';
  stage.classList.toggle('is-expanded', callExpanded);
  document.getElementById('btnToggleCallExpand').textContent = callExpanded ? '⚡ Split with Chat' : '⛶ Expand';

  directSurf.style.display = mode === 'direct' ? 'flex' : 'none';
  groupSurf.style.display = mode === 'group' ? 'grid' : 'none';
  document.getElementById('btnCallSelfTest').style.display = mode === 'direct' ? 'inline-flex' : 'none';

  syncInlineCallControls();
  syncActiveSessionMiniBar();
}

function syncInlineCallControls() {
  const mode = getActiveInlineCallMode();
  const btnMic = document.getElementById('btnCallMic');
  const btnCam = document.getElementById('btnCallCam');
  const btnScr = document.getElementById('btnCallScreen');
  const btnEnd = document.getElementById('btnCallEnd');

  if (mode === 'direct') {
    btnMic.textContent = micMuted ? '🔇 Unmute Mic' : '🎙️ Mute Mic';
    btnMic.classList.toggle('is-muted', micMuted);

    btnCam.textContent = camOn ? '📹 Camera On' : '📷 Turn Camera On';
    btnCam.classList.toggle('is-muted', !camOn && !directScreenOn);

    btnScr.textContent = directScreenOn ? '⏹️ Stop Sharing Screen' : '🖥️ Share Screen / Window';
    btnScr.classList.toggle('is-active', directScreenOn);

    btnEnd.textContent = '📴 End Call';
  } else if (mode === 'group') {
    btnMic.textContent = chanMicMuted ? '🔇 Unmute Mic' : '🎙️ Mute Mic';
    btnMic.classList.toggle('is-muted', chanMicMuted);

    btnCam.textContent = chanVideoOn ? '📹 Camera On' : '📷 Turn Camera On';
    btnCam.classList.toggle('is-muted', !chanVideoOn && !chanScreenOn);

    btnScr.textContent = chanScreenOn ? '⏹️ Stop Sharing Screen' : '🖥️ Share Screen / Window';
    btnScr.classList.toggle('is-active', chanScreenOn);

    btnEnd.textContent = '📴 Leave Group Call';
  }
}

function startCallTimer() {
  stopCallTimer();
  callConnectedAt = Date.now();
  const el = document.getElementById('lblInlineCallTimer');
  if (el) el.style.display = 'inline-flex';
  callTimerInterval = setInterval(() => {
    const sec = Math.max(0, Math.floor((Date.now() - callConnectedAt) / 1000));
    if (el) el.textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
    maybeRevealDirectRemoteVideo();
  }, 1000);
}

function stopCallTimer() {
  if (callTimerInterval) clearInterval(callTimerInterval);
  callTimerInterval = null;
  const el = document.getElementById('lblInlineCallTimer');
  if (el) el.style.display = 'none';
}

function maybeRevealDirectRemoteVideo() {
  const rv = document.getElementById('remoteVideo');
  const overlay = document.getElementById('directCallOverlay');
  if (!rv || !overlay) return;
  const activeSess = peerSession || loopbackHandle?.callerSession;
  const hasVid = Boolean(
    rv.videoWidth > 400 ||
      activeSess?.remoteStream?.getVideoTracks?.().some((t) => !t._slxIsStandbyBlank && t.readyState === 'live' && !t.muted)
  );
  if (hasVid && rv.videoWidth > 0) {
    // Only hide placeholder if the remote video isn't our tiny 320x180 blank standby canvas, OR if camera/screen is active
    if (rv.videoWidth > 320 || camOn || directScreenOn || loopbackHandle) {
      overlay.classList.add('hidden');
    }
  }
}

function bindDirectRemoteStream(remStream) {
  const rv = document.getElementById('remoteVideo');
  const unmuteBtn = document.getElementById('btnUnmuteInlineCall');
  if (!rv || !remStream) return;
  rv.onresize = () => maybeRevealDirectRemoteVideo();
  rv.onloadeddata = () => maybeRevealDirectRemoteVideo();
  attachStreamToVideoElement(rv, remStream, {
    muted: false,
    onAutoplayMuted: () => {
      if (unmuteBtn) unmuteBtn.style.display = 'inline-flex';
    },
  }).then(() => maybeRevealDirectRemoteVideo());
}

async function attachDirectLocalPreview() {
  const lv = document.getElementById('localVideo');
  const tag = document.getElementById('localPipTag');
  const pipWrap = lv?.closest('.lc-self-pip');
  if (!lv || !localStream) return;
  await attachStreamToVideoElement(lv, localStream, { muted: true });
  if (pipWrap) pipWrap.classList.toggle('is-screen', directScreenOn);
  if (tag) tag.textContent = directScreenOn ? 'You (Screen)' : camOn ? 'You' : 'You (Audio)';
}

function cleanupDirectCall() {
  stopCallTimer();
  ringtone.stop();
  if (peerSession) peerSession.close();
  peerSession = null;
  if (loopbackHandle) loopbackHandle.cleanup();
  loopbackHandle = null;
  if (directScreenStream) stopCallMediaStream(directScreenStream);
  directScreenStream = null;
  if (localStream) stopCallMediaStream(localStream);
  localStream = null;
  directCameraTrack = null;
  directScreenOn = false;
  micMuted = false;
  camOn = false;
  activeCallId = 0;
  activeCallPeerAddr = '';
  activePeerDisplayName = '';
  answerApplied = false;

  const rv = document.getElementById('remoteVideo');
  if (rv) rv.srcObject = null;
  const lv = document.getElementById('localVideo');
  if (lv) lv.srcObject = null;
  document.getElementById('directCallOverlay')?.classList.remove('hidden');
  document.getElementById('btnUnmuteInlineCall').style.display = 'none';
  syncInlineCallStageVisibility();
}

async function sendTrickleBatchOnChain(callId, myId, candidates, recipientPub64) {
  if (!callId || !candidates.length) return;
  try {
    const sealed = await sealRtcSignalEnvelope({ v: 1, type: 'ice', candidates, ts: Date.now() }, { recipientPub64 });
    await rtcClient.appendIceBatch({
      wallet: getActiveWallet(),
      callId,
      actorIdentity: myId,
      iceEnvelopeBytes: sealed.bytes,
    });
  } catch {}
}

async function startDirectCallTx(rawPeerAddr, mediaKind = RTC_MEDIA_KIND.VIDEO) {
  if (callSetupBusy) return;
  const callee = String(rawPeerAddr || '').trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(callee)) return;

  // Automatically open the 1:1 Direct Message with this user so chat + call live together!
  await openPeerDirectMessage(callee);
  const prevJoinedChanId = joinedChannelId;
  if (joinedChannelId) cleanupGroupCall();

  preBlessVideoElement('remoteVideo');
  callSetupBusy = true;
  syncInlineCallStageVisibility();

  try {
    cleanupDirectCall();
    callSetupBusy = true;
    syncInlineCallStageVisibility();

    const { wallet, identityAddr: myId, nickname } = await ensureActiveIdentity('LexiComm Call');
    if (myId === callee) {
      if (prevJoinedChanId) {
        await rtcClient.leaveChannel({ wallet, channelId: prevJoinedChanId, peerIdentity: myId }).catch(() => {});
      }
      callSetupBusy = false;
      await runLoopbackSelfTest();
      return;
    }

    const peerName = await resolveDisplayName(callee);
    activeCallPeerAddr = callee;
    activePeerDisplayName = peerName;
    document.getElementById('lblInlineCallTitle').textContent = `Call with ${peerName}`;
    document.getElementById('lblInlineCallStatus').textContent = 'Dialing…';
    document.getElementById('directCallAvatar').textContent = initialsOf(peerName);
    document.getElementById('directCallHeadline').textContent = `Calling ${peerName}…`;
    document.getElementById('directCallSubline').textContent =
      mediaKind === RTC_MEDIA_KIND.VOICE ? 'Audio Call (you can enable video or share screen anytime)' : 'Video Call';

    const media = await acquireConfiguredMediaWithSender(mediaKind);
    localStream = media.stream;
    camOn = media.hasRealVideo;
    directCameraTrack = camOn ? localStream.getVideoTracks()[0] : null;
    await attachDirectLocalPreview();
    syncInlineCallControls();

    const myKeys = deriveRtcSignalingKeys(wallet.keypair.privateKey, myId);
    const peerPub64 = await lookupPeerPub64(callee);

    peerSession = new SlxWebRtcPeerSession({
      iceServers: getActiveIceServers(),
      localStream,
      isInitiator: true,
      onRemoteStream: (rem) => bindDirectRemoteStream(rem),
      onTrickleCandidates: (batch) => {
        if (activeCallId) sendTrickleBatchOnChain(activeCallId, myId, batch, peerPub64);
      },
      onConnectionState: ({ connectionState, iceConnectionState }) => {
        const live =
          connectionState === 'connected' || iceConnectionState === 'connected' || iceConnectionState === 'completed';
        if (live) {
          document.getElementById('lblInlineCallStatus').textContent = '🟢 Connected';
          document.getElementById('directCallHeadline').textContent = peerName;
          document.getElementById('directCallSubline').textContent = 'Live Encrypted Audio • Share video or screen anytime';
          maybeRevealDirectRemoteVideo();
        }
      },
    });

    const offerBundle = await peerSession.createBundledOffer({ iceWaitMs: 2000 });
    const sealedOffer = await sealRtcSignalEnvelope(
      {
        v: 1,
        type: 'offer',
        sdp: offerBundle.sdp,
        candidates: offerBundle.candidates,
        senderPub33: myKeys.compressedPubKey,
        senderLabel: nickname || shortAddr(myId),
        ts: Date.now(),
      },
      { recipientPub64: peerPub64 }
    );

    let callId = 0;
    if (prevJoinedChanId && typeof rtcClient.executeHubBatch === 'function') {
      const { receipt } = await rtcClient.executeHubBatch({
        wallet,
        identityAddr: myId,
        calls: [
          {
            data: WebRtcSignalAbi.leaveChannel(prevJoinedChanId, myId),
            fnLabel: `leaveChannel(#${prevJoinedChanId})`,
          },
          {
            data: WebRtcSignalAbi.placeCall(
              myId,
              callee,
              mediaKind,
              offerBundle.dtlsFp,
              sealedOffer.bytes
            ),
            fnLabel: 'placeCall()',
          },
        ],
        extraTargets: [callee],
        fnLabel: 'leaveChannelAndPlaceCall()',
      });
      for (const log of receipt?.logs || []) {
        const t0 = String(log.topics?.[0] || '').toLowerCase();
        if (t0 === WEBRTC_EVENT_TOPICS.CallRinging && log.topics?.[1]) {
          callId = Number(decodeUintWord(log.topics[1]));
          break;
        }
      }
      if (!callId) {
        const recent = await rtcClient.getRecentCalls(myId);
        callId = recent[0]?.callId || 0;
      }
    } else {
      const placed = await rtcClient.placeCall({
        wallet,
        callerIdentity: myId,
        calleeIdentity: callee,
        mediaKind,
        callerDtlsFp: offerBundle.dtlsFp,
        offerEnvelopeBytes: sealedOffer.bytes,
      });
      callId = placed.callId;
    }

    activeCallId = callId;
    answerApplied = false;
    peerSession.enableTrickleDispatch();
    document.getElementById('lblInlineCallStatus').textContent = '🔔 Ringing…';
    setStatus(`Ringing ${peerName}…`);
    startCallTimer();
    syncInlineCallStageVisibility();
    await syncState();
  } catch (err) {
    cleanupDirectCall();
    setStatus(err?.message || String(err), true);
  } finally {
    callSetupBusy = false;
    syncInlineCallStageVisibility();
  }
}

async function acceptIncomingCallTx(acceptMediaKind) {
  if (!ringingCallMeta || callSetupBusy) return;
  const incoming = ringingCallMeta;
  ringtone.stop();
  document.getElementById('incomingCallBanner').style.display = 'none';

  await openPeerDirectMessage(incoming.caller);
  if (joinedChannelId) await leaveGroupCallTx({ silent: true });

  preBlessVideoElement('remoteVideo');
  callSetupBusy = true;
  syncInlineCallStageVisibility();

  try {
    cleanupDirectCall();
    callSetupBusy = true;
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm Call');
    const myKeys = deriveRtcSignalingKeys(wallet.keypair.privateKey, myId);
    const session = await rtcClient.getCallSession(incoming.callId);
    if (!session || session.status !== RTC_CALL_STATUS.RINGING) {
      ringingCallMeta = null;
      return;
    }

    const openedOffer = await openRtcSignalEnvelope(session.offerEnvelope, { signalPrivHex: myKeys.signalPrivHex });
    if (!openedOffer?.payload?.sdp) throw new Error('Could not open call offer.');

    const callerPub64 = openedOffer.payload.senderPub33
      ? decompressSecp256k1Compressed33(openedOffer.payload.senderPub33)
      : await lookupPeerPub64(session.caller);

    const callerName = await resolveDisplayName(session.caller);
    activeCallPeerAddr = session.caller;
    activePeerDisplayName = callerName;

    const media = await acquireConfiguredMediaWithSender(acceptMediaKind);
    localStream = media.stream;
    camOn = media.hasRealVideo;
    directCameraTrack = camOn ? localStream.getVideoTracks()[0] : null;
    await attachDirectLocalPreview();

    peerSession = new SlxWebRtcPeerSession({
      iceServers: getActiveIceServers(),
      localStream,
      isInitiator: false,
      onRemoteStream: (rem) => bindDirectRemoteStream(rem),
      onTrickleCandidates: (batch) => {
        if (activeCallId) sendTrickleBatchOnChain(activeCallId, myId, batch, callerPub64);
      },
      onConnectionState: ({ connectionState, iceConnectionState }) => {
        const live =
          connectionState === 'connected' || iceConnectionState === 'connected' || iceConnectionState === 'completed';
        if (live) {
          document.getElementById('lblInlineCallStatus').textContent = '🟢 Connected';
          maybeRevealDirectRemoteVideo();
        }
      },
    });

    const answerBundle = await peerSession.acceptOfferAndCreateBundledAnswer(openedOffer.payload, session.callerDtlsFp, {
      iceWaitMs: 2000,
    });

    for (const batchBytes of session.callerIceBatches || []) {
      const iceEnv = await openRtcSignalEnvelope(batchBytes, { signalPrivHex: myKeys.signalPrivHex });
      if (iceEnv?.payload?.candidates) await peerSession.applyRemoteCandidates(iceEnv.payload.candidates);
    }

    const sealedAnswer = await sealRtcSignalEnvelope(
      {
        v: 1,
        type: 'answer',
        sdp: answerBundle.sdp,
        candidates: answerBundle.candidates,
        senderPub33: myKeys.compressedPubKey,
        ts: Date.now(),
      },
      { recipientPub64: callerPub64 }
    );

    await rtcClient.answerCall({
      wallet,
      callId: incoming.callId,
      calleeIdentity: myId,
      calleeDtlsFp: answerBundle.dtlsFp,
      answerEnvelopeBytes: sealedAnswer.bytes,
    });

    activeCallId = incoming.callId;
    answerApplied = true;
    ringingCallMeta = null;
    peerSession.enableTrickleDispatch();

    document.getElementById('lblInlineCallTitle').textContent = `Call with ${callerName}`;
    document.getElementById('lblInlineCallStatus').textContent = '🟢 Connected';
    document.getElementById('directCallAvatar').textContent = initialsOf(callerName);
    document.getElementById('directCallHeadline').textContent = callerName;
    startCallTimer();
    syncInlineCallStageVisibility();
  } catch (err) {
    cleanupDirectCall();
    setStatus(err?.message || String(err), true);
  } finally {
    callSetupBusy = false;
    syncInlineCallStageVisibility();
  }
}

async function declineIncomingCallTx() {
  if (!ringingCallMeta) return;
  const callId = ringingCallMeta.callId;
  dismissedCallIds.add(callId);
  ringtone.stop();
  document.getElementById('incomingCallBanner').style.display = 'none';
  try {
    await rtcClient.endCall({ wallet: getActiveWallet(), callId, actorIdentity: getMyIdentityOrEoa(), reasonCode: 2 });
    ringingCallMeta = null;
    await syncState();
  } catch {}
}

async function hangupDirectCallTx() {
  if (loopbackHandle) {
    cleanupDirectCall();
    setStatus('Ended test call.');
    return;
  }
  const cid = activeCallId;
  cleanupDirectCall();
  if (!cid) return;
  try {
    await rtcClient.endCall({ wallet: getActiveWallet(), callId: cid, actorIdentity: getMyIdentityOrEoa(), reasonCode: 1 });
    await syncState();
  } catch {}
}

async function reconcileActiveDirectCall() {
  if (!activeCallId || !peerSession) return;
  const myId = getMyIdentityOrEoa();
  const w = getActiveWallet();
  const myKeys = deriveRtcSignalingKeys(w.keypair.privateKey, myId);
  const sess = await rtcClient.getCallSession(activeCallId);
  if (!sess) return;

  if (
    sess.status === RTC_CALL_STATUS.DECLINED ||
    sess.status === RTC_CALL_STATUS.CANCELED ||
    sess.status === RTC_CALL_STATUS.ENDED
  ) {
    cleanupDirectCall();
    setStatus(`Call ended (${sess.statusLabel}).`);
    return;
  }

  if (sess.caller === myId && sess.status === RTC_CALL_STATUS.ACTIVE && !answerApplied && sess.answerEnvelope.length > 0) {
    const openedAns = await openRtcSignalEnvelope(sess.answerEnvelope, { signalPrivHex: myKeys.signalPrivHex });
    if (!openedAns?.payload?.sdp) return;
    answerApplied = true;
    await peerSession.applyBundledAnswer(openedAns.payload, sess.calleeDtlsFp);
    document.getElementById('lblInlineCallStatus').textContent = '🟢 Connected';
    maybeRevealDirectRemoteVideo();
  }
}

async function detectIncomingRingingCalls() {
  if (activeCallId || loopbackHandle || callSetupBusy) return;
  const myId = getMyIdentityOrEoa();
  if (!myId) return;
  const incoming = recentCalls.find(
    (c) => c.callee === myId && c.status === RTC_CALL_STATUS.RINGING && !dismissedCallIds.has(c.callId)
  );
  const banner = document.getElementById('incomingCallBanner');
  if (!incoming) {
    if (ringingCallMeta) {
      ringingCallMeta = null;
      ringtone.stop();
      if (banner) banner.style.display = 'none';
    }
    return;
  }
  ringingCallMeta = incoming;
  const callerName = await resolveDisplayName(incoming.caller);
  document.getElementById('incomingCallerTitle').textContent = `Incoming ${incoming.mediaLabel} from ${callerName}`;
  document.getElementById('incomingCallerMeta').textContent = `${shortAddr(incoming.caller)} • End-to-End Encrypted`;
  if (banner) banner.style.display = 'flex';
  ringtone.start();
}

async function runLoopbackSelfTest() {
  closeModal('modalMediaSettings');
  setNavMode('dms');
  preBlessVideoElement('remoteVideo');
  try {
    cleanupDirectCall();
    const media = await acquireConfiguredMediaWithSender(RTC_MEDIA_KIND.VIDEO);
    localStream = media.stream;
    camOn = media.hasRealVideo;
    directCameraTrack = camOn ? localStream.getVideoTracks()[0] : null;
    await attachDirectLocalPreview();

    const myId = getMyIdentityOrEoa() || '0x00000000000000000000000000000000000a11ce';
    const w = getActiveWallet();
    loopbackHandle = await createLocalLoopbackPair({
      localStream,
      callerWalletPrivHex: w.keypair.privateKey,
      callerIdentity: myId,
      onRemoteStream: (rem) => bindDirectRemoteStream(rem),
      onStep: (txt) => setStatus(txt),
    });
    activePeerDisplayName = 'Self-Test Loopback';
    document.getElementById('lblInlineCallTitle').textContent = 'Local Audio/Video & Screen-Share Test';
    document.getElementById('lblInlineCallStatus').textContent = '🟢 Live Loopback';
    startCallTimer();
    syncInlineCallStageVisibility();
  } catch (err) {
    cleanupDirectCall();
    setStatus(err?.message || String(err), true);
  }
}

// 1:1 Direct Call Screen / Window Share & Camera Upgrade
async function toggleDirectScreenShare() {
  const activeSess = peerSession || loopbackHandle?.callerSession;
  if (!activeSess || !localStream) return;

  if (directScreenOn) {
    if (directScreenStream) stopCallMediaStream(directScreenStream);
    directScreenStream = null;
    directScreenOn = false;
    const restoreTrack = camOn && directCameraTrack && directCameraTrack.readyState === 'live'
      ? directCameraTrack
      : createStandbyBlankVideoTrack();
    for (const old of localStream.getVideoTracks()) localStream.removeTrack(old);
    if (restoreTrack) localStream.addTrack(restoreTrack);
    await activeSess.replaceVideoTrack(restoreTrack);
    await attachDirectLocalPreview();
    syncInlineCallControls();
    setStatus('Stopped screen sharing.');
    return;
  }

  try {
    const scr = await promptScreenOrWindowShare(getActiveActor().nickname);
    const scrTrack = scr.stream.getVideoTracks()[0];
    if (!scrTrack) return;

    directScreenStream = scr.stream;
    directScreenOn = true;
    scrTrack.onended = () => {
      if (directScreenOn) toggleDirectScreenShare();
    };

    for (const old of localStream.getVideoTracks()) {
      if (old !== directCameraTrack) old.stop();
      localStream.removeTrack(old);
    }
    localStream.addTrack(scrTrack);
    await activeSess.replaceVideoTrack(scrTrack);
    await attachDirectLocalPreview();
    syncInlineCallControls();
    setStatus(scr.isSynthetic ? 'Sharing simulated application window.' : 'Sharing screen / application window.');
  } catch (err) {
    if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') {
      setStatus(err?.message || String(err), true);
    }
  }
}

async function toggleDirectCamera() {
  const activeSess = peerSession || loopbackHandle?.callerSession;
  if (!activeSess || !localStream) return;

  if (directScreenOn) {
    await toggleDirectScreenShare();
  }

  if (camOn && directCameraTrack) {
    camOn = false;
    directCameraTrack.stop();
    directCameraTrack = null;
    const blank = createStandbyBlankVideoTrack();
    for (const old of localStream.getVideoTracks()) localStream.removeTrack(old);
    if (blank) localStream.addTrack(blank);
    await activeSess.replaceVideoTrack(blank);
    await attachDirectLocalPreview();
    syncInlineCallControls();
    return;
  }

  try {
    const media = await acquireConfiguredMediaWithSender(RTC_MEDIA_KIND.VIDEO);
    const newVid = media.stream.getVideoTracks().find((t) => !t._slxIsStandbyBlank);
    for (const a of media.stream.getAudioTracks()) a.stop();
    if (!newVid) return;
    directCameraTrack = newVid;
    camOn = true;
    for (const old of localStream.getVideoTracks()) {
      old.stop();
      localStream.removeTrack(old);
    }
    localStream.addTrack(newVid);
    await activeSess.replaceVideoTrack(newVid);
    await attachDirectLocalPreview();
    syncInlineCallControls();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

// ── Communications Group Built-In Audio / Video / Screen-Share Calls ─────────

function computeGroupMediaFlags() {
  let flags = 0;
  if (chanMicMuted) flags |= RTC_CHANNEL_MEDIA_FLAGS.MIC_MUTED;
  if (chanVideoOn) flags |= RTC_CHANNEL_MEDIA_FLAGS.VIDEO_ON;
  if (chanScreenOn) flags |= RTC_CHANNEL_MEDIA_FLAGS.SCREEN_ON;
  return flags;
}

function updateSpeakingHighlight(identityAddr, isSpeaking) {
  const low = String(identityAddr || '').toLowerCase();
  if (isSpeaking) speakingPeers.add(low);
  else speakingPeers.delete(low);
  const cleanId = low.replace(/[^a-z0-9]/gi, '');
  document.getElementById(`grpTile_${cleanId}`)?.classList.toggle('speaking', isSpeaking);
  document.getElementById(`bcastTile_${cleanId}`)?.classList.toggle('speaking', isSpeaking);
}

function upsertMediaGridTile(gridId, prefix, peerId, labelText, streamObj, { isSelf = false, showVideo = true, isScreen = false } = {}) {
  const grid = document.getElementById(gridId);
  if (!grid) return;
  const cleanId = peerId.toLowerCase().replace(/[^a-z0-9]/gi, '');
  const domId = `${prefix}_${cleanId}`;
  let tile = document.getElementById(domId);
  if (!tile) {
    tile = document.createElement('div');
    tile.id = domId;
    tile.className = 'lc-media-tile';
    tile.innerHTML = `
      <video autoplay playsinline ${isSelf ? 'muted' : ''}></video>
      <div class="lc-tile-avatar-fallback">
        <div class="lc-avatar is-friend" style="width:52px;height:52px;font-size:18px;"></div>
      </div>
      <span class="lc-tile-badge"></span>
    `;
    grid.appendChild(tile);
  }

  tile.classList.toggle('speaking', speakingPeers.has(peerId.toLowerCase()));
  tile.classList.toggle('is-screen-tile', Boolean(isScreen));

  const fallback = tile.querySelector('.lc-tile-avatar-fallback');
  const av = fallback.querySelector('.lc-avatar');
  if (av) av.textContent = initialsOf(labelText);

  const videoEl = tile.querySelector('video');
  if (streamObj) {
    attachStreamToVideoElement(videoEl, streamObj, { muted: isSelf });
  }
  const hasVisibleVid = Boolean(isScreen || (showVideo && streamObj && hasLiveVisibleVideo(streamObj)));
  fallback.classList.toggle('hidden', hasVisibleVid);
  tile.querySelector('.lc-tile-badge').textContent = `${isScreen ? '🖥️ ' : ''}${labelText}`;

  const anyScreen = Boolean(grid.querySelector('.is-screen-tile'));
  grid.classList.toggle('has-screen-share', anyScreen);
}

function cleanupGroupCall() {
  stopCallTimer();
  if (myChannelAudioMonitor) myChannelAudioMonitor.stop();
  myChannelAudioMonitor = null;
  for (const [, entry] of channelPeers) {
    entry.session?.close();
  }
  channelPeers.clear();
  speakingPeers.clear();
  if (groupScreenStream) stopCallMediaStream(groupScreenStream);
  groupScreenStream = null;
  if (channelStream) stopCallMediaStream(channelStream);
  channelStream = null;
  groupCameraTrack = null;
  chanMicMuted = false;
  chanVideoOn = false;
  chanScreenOn = false;
  joinedChannelId = 0;
  joinedGroupChannelId = '';
  activeChannelState = null;

  const grid = document.getElementById('groupCallSurface');
  if (grid) {
    grid.innerHTML = '';
    grid.classList.remove('has-screen-share');
  }
  syncInlineCallStageVisibility();
}

async function startOrJoinGroupCallTx(mediaKind = RTC_MEDIA_KIND.VIDEO) {
  const groupCid = selectedGroupId || (activeConv?.kind === 'channel' ? activeConv.channelId : '');
  const groupObj = getGroupServers().find((g) => g.channelId === groupCid);
  if (!groupObj) {
    setStatus('Select a Communications Group first.', true);
    return;
  }

  const prevDirectCallId = activeCallId;
  if (activeCallId || loopbackHandle) {
    cleanupDirectCall();
  }

  const guildAddr = groupChannelIdToGuildAddr(groupCid);
  let targetRtcChan = findGroupRtcChannel(groupCid);

  if (targetRtcChan && joinedChannelId === targetRtcChan.channelId) {
    syncInlineCallStageVisibility();
    return;
  }

  const prevJoinedChanId = joinedChannelId || 0;
  if (joinedChannelId) cleanupGroupCall();

  try {
    const { wallet, identityAddr: myId, nickname } = await ensureActiveIdentity('LexiComm Group Call');

    // Acquire local audio/video media FIRST so cancelling browser permissions never leaves an orphaned on-chain channel!
    setStatus(`Preparing audio/video & joining "${groupObj.label || 'Group'}" call…`);
    const media = await acquireConfiguredMediaWithSender(mediaKind);
    channelStream = media.stream;
    chanVideoOn = media.hasRealVideo;
    chanScreenOn = false;
    groupCameraTrack = chanVideoOn ? channelStream.getVideoTracks()[0] : null;

    myChannelAudioMonitor = createAudioLevelMonitor(channelStream, {
      onSpeakingChange: (spk) => updateSpeakingHighlight(myId, spk),
    });

    if (prevDirectCallId) {
      await rtcClient.endCall({ wallet, callId: prevDirectCallId, actorIdentity: myId, reasonCode: 1 }).catch(() => {});
    }

    const joinedRes = await rtcClient.createOrJoinGuildChannel({
      wallet,
      actorIdentity: myId,
      guildAddr,
      channelKind: RTC_CHANNEL_KIND.VIDEO,
      name: (groupObj.label || 'group-call').slice(0, 44),
      topic: `Group Call for ${groupObj.label || 'Group'}`,
      dtlsFp: ZERO_BYTES32,
      mediaFlags: computeGroupMediaFlags(),
      leaveChannelId: prevJoinedChanId,
      existingChannelId: targetRtcChan?.channelId || 0,
    });

    const finalChanId = joinedRes.channelId || targetRtcChan?.channelId || 0;
    targetRtcChan =
      (finalChanId ? await rtcClient.getChannelState(finalChanId) : null) || targetRtcChan;
    if (!targetRtcChan) throw new Error('Could not initialize group call room.');

    joinedChannelId = targetRtcChan.channelId;
    joinedGroupChannelId = groupCid;
    activeChannelState = targetRtcChan;

    document.getElementById('lblInlineCallTitle').textContent = `${groupObj.label || 'Group'} Call`;
    document.getElementById('lblInlineCallStatus').textContent = '🟢 Live';
    upsertMediaGridTile('groupCallSurface', 'grpTile', myId, `${nickname || shortAddr(myId)} (You)`, channelStream, {
      isSelf: true,
      showVideo: chanVideoOn,
      isScreen: chanScreenOn,
    });

    startCallTimer();
    syncInlineCallStageVisibility();
    await syncState();
    await loadAndRenderActiveConversation();
  } catch (err) {
    cleanupGroupCall();
    setStatus(err?.message || String(err), true);
  }
}

async function leaveGroupCallTx({ silent = false } = {}) {
  const cid = joinedChannelId;
  cleanupGroupCall();
  if (!cid) return;
  try {
    await rtcClient.leaveChannel({ wallet: getActiveWallet(), channelId: cid, peerIdentity: getMyIdentityOrEoa() });
    if (!silent) {
      setStatus('Left group call.');
      await syncState();
      await loadAndRenderActiveConversation();
    }
  } catch {}
}

async function toggleGroupScreenShare() {
  if (!joinedChannelId || !channelStream) return;
  const actor = getActiveActor();
  const myId = actor.identityAddr || actor.eoa;

  if (chanScreenOn) {
    if (groupScreenStream) stopCallMediaStream(groupScreenStream);
    groupScreenStream = null;
    chanScreenOn = false;
    const restoreTrack =
      chanVideoOn && groupCameraTrack && groupCameraTrack.readyState === 'live'
        ? groupCameraTrack
        : createStandbyBlankVideoTrack();
    for (const old of channelStream.getVideoTracks()) channelStream.removeTrack(old);
    if (restoreTrack) channelStream.addTrack(restoreTrack);
    for (const [, entry] of channelPeers) await entry.session?.replaceVideoTrack(restoreTrack);
    upsertMediaGridTile('groupCallSurface', 'grpTile', myId, `${actor.nickname} (You)`, channelStream, {
      isSelf: true,
      showVideo: chanVideoOn,
      isScreen: false,
    });
    syncInlineCallControls();
    rtcClient
      .updateChannelMedia({ wallet: actor.wallet, channelId: joinedChannelId, peerIdentity: myId, mediaFlags: computeGroupMediaFlags() })
      .catch(() => {});
    setStatus('Stopped screen sharing.');
    return;
  }

  try {
    const scr = await promptScreenOrWindowShare(actor.nickname);
    const scrTrack = scr.stream.getVideoTracks()[0];
    if (!scrTrack) return;

    groupScreenStream = scr.stream;
    chanScreenOn = true;
    scrTrack.onended = () => {
      if (chanScreenOn) toggleGroupScreenShare();
    };

    for (const old of channelStream.getVideoTracks()) {
      if (old !== groupCameraTrack) old.stop();
      channelStream.removeTrack(old);
    }
    channelStream.addTrack(scrTrack);
    for (const [, entry] of channelPeers) await entry.session?.replaceVideoTrack(scrTrack);

    upsertMediaGridTile('groupCallSurface', 'grpTile', myId, `${actor.nickname} (You)`, channelStream, {
      isSelf: true,
      showVideo: true,
      isScreen: true,
    });
    syncInlineCallControls();
    rtcClient
      .updateChannelMedia({ wallet: actor.wallet, channelId: joinedChannelId, peerIdentity: myId, mediaFlags: computeGroupMediaFlags() })
      .catch(() => {});
    setStatus('Sharing screen / application window with group.');
  } catch (err) {
    if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') {
      setStatus(err?.message || String(err), true);
    }
  }
}

async function toggleGroupCamera() {
  if (!joinedChannelId || !channelStream) return;
  const actor = getActiveActor();
  const myId = actor.identityAddr || actor.eoa;

  if (chanScreenOn) await toggleGroupScreenShare();

  if (chanVideoOn && groupCameraTrack) {
    chanVideoOn = false;
    groupCameraTrack.stop();
    groupCameraTrack = null;
    const blank = createStandbyBlankVideoTrack();
    for (const old of channelStream.getVideoTracks()) channelStream.removeTrack(old);
    if (blank) channelStream.addTrack(blank);
    for (const [, entry] of channelPeers) await entry.session?.replaceVideoTrack(blank);
  } else {
    const media = await acquireConfiguredMediaWithSender(RTC_MEDIA_KIND.VIDEO);
    const newVid = media.stream.getVideoTracks().find((t) => !t._slxIsStandbyBlank);
    for (const a of media.stream.getAudioTracks()) a.stop();
    if (!newVid) return;
    groupCameraTrack = newVid;
    chanVideoOn = true;
    for (const old of channelStream.getVideoTracks()) {
      old.stop();
      channelStream.removeTrack(old);
    }
    channelStream.addTrack(newVid);
    for (const [, entry] of channelPeers) await entry.session?.replaceVideoTrack(newVid);
  }

  upsertMediaGridTile('groupCallSurface', 'grpTile', myId, `${actor.nickname} (You)`, channelStream, {
    isSelf: true,
    showVideo: chanVideoOn,
    isScreen: false,
  });
  syncInlineCallControls();
  rtcClient
    .updateChannelMedia({ wallet: actor.wallet, channelId: joinedChannelId, peerIdentity: myId, mediaFlags: computeGroupMediaFlags() })
    .catch(() => {});
}

async function reconcileActiveGroupCall() {
  if (!joinedChannelId || !channelStream || channelReconcileBusy) return;
  channelReconcileBusy = true;
  try {
    const actor = getActiveActor();
    const myId = actor.identityAddr || actor.eoa;
    const w = actor.wallet;
    const myKeys = deriveRtcSignalingKeys(w.keypair.privateKey, myId);
    const ch = await rtcClient.getChannelState(joinedChannelId);
    if (!ch) return;
    activeChannelState = ch;

    document.getElementById('lblInlineCallStatus').textContent = `🟢 ${ch.peerCount} in Call`;
    upsertMediaGridTile('groupCallSurface', 'grpTile', myId, `${actor.nickname} (You)`, channelStream, {
      isSelf: true,
      showVideo: chanVideoOn || chanScreenOn,
      isScreen: chanScreenOn,
    });

    const activeSet = new Set(ch.peers.map((p) => p.identity.toLowerCase()));
    for (const [pid, entry] of channelPeers.entries()) {
      if (!activeSet.has(pid)) {
        entry.session?.close();
        channelPeers.delete(pid);
        const cleanId = pid.replace(/[^a-z0-9]/gi, '');
        document.getElementById(`grpTile_${cleanId}`)?.remove();
      }
    }

    for (const peer of ch.peers) {
      const peerId = peer.identity.toLowerCase();
      if (peerId === myId) continue;
      const peerLabel = await resolveDisplayName(peerId);
      const amInitiator = myId < peerId;
      const peerPub64 = await lookupPeerPub64(peerId);
      let entry = channelPeers.get(peerId);

      if (!entry) {
        const sess = new SlxWebRtcPeerSession({
          iceServers: getActiveIceServers(),
          localStream: channelStream,
          isInitiator: amInitiator,
          onRemoteStream: (remStream) => {
            upsertMediaGridTile('groupCallSurface', 'grpTile', peerId, peerLabel, remStream, {
              isSelf: false,
              showVideo: Boolean(peer.videoOn || peer.screenOn),
              isScreen: Boolean(peer.screenOn),
            });
          },
        });
        entry = { session: sess, lastHandledSeq: 0, offerSent: false, remoteStream: sess.remoteStream };
        channelPeers.set(peerId, entry);
      } else {
        upsertMediaGridTile('groupCallSurface', 'grpTile', peerId, peerLabel, entry.remoteStream, {
          isSelf: false,
          showVideo: Boolean(peer.videoOn || peer.screenOn),
          isScreen: Boolean(peer.screenOn),
        });
      }

      if (amInitiator && !entry.offerSent) {
        entry.offerSent = true;
        const offer = await entry.session.createBundledOffer({ iceWaitMs: 1600 });
        const env = await sealRtcSignalEnvelope(
          { v: 2, type: 'offer', sdp: offer.sdp, candidates: offer.candidates, senderPub33: myKeys.compressedPubKey },
          { recipientPub64: peerPub64 }
        );
        await rtcClient.postChannelSignal({
          wallet: w,
          channelId: joinedChannelId,
          fromIdentity: myId,
          toIdentity: peerId,
          signalType: RTC_ROOM_SIGNAL_TYPE.OFFER_WITH_ICE,
          senderDtlsFp: offer.dtlsFp,
          envelopeBytes: env.bytes,
        });
      }

      const inbound = await rtcClient.getChannelPairSignal(joinedChannelId, peerId, myId);
      if (inbound && inbound.seq > entry.lastHandledSeq) {
        entry.lastHandledSeq = inbound.seq;
        const opened = await openRtcSignalEnvelope(inbound.envelope, { signalPrivHex: myKeys.signalPrivHex });
        const pay = opened?.payload;
        if (pay?.type === 'offer' && !amInitiator) {
          const ans = await entry.session.acceptOfferAndCreateBundledAnswer(pay, inbound.senderDtlsFp, { iceWaitMs: 1600 });
          const replyPub64 = pay.senderPub33 ? decompressSecp256k1Compressed33(pay.senderPub33) : peerPub64;
          const sealedAns = await sealRtcSignalEnvelope(
            { v: 2, type: 'answer', sdp: ans.sdp, candidates: ans.candidates, senderPub33: myKeys.compressedPubKey },
            { recipientPub64: replyPub64 }
          );
          await rtcClient.postChannelSignal({
            wallet: w,
            channelId: joinedChannelId,
            fromIdentity: myId,
            toIdentity: peerId,
            signalType: RTC_ROOM_SIGNAL_TYPE.ANSWER_WITH_ICE,
            senderDtlsFp: ans.dtlsFp,
            envelopeBytes: sealedAns.bytes,
          });
        } else if (pay?.type === 'answer' && amInitiator) {
          await entry.session.applyBundledAnswer(pay, inbound.senderDtlsFp);
        }
      }
    }
  } finally {
    channelReconcileBusy = false;
  }
}

// ============================================================================
// VIEW 4: VIDEO BROADCASTING (Host + Fellow Speakers + Open Watch/Listen + Screen Share)
// ============================================================================

function getMyBroadcastRole() {
  if (!activeBroadcastId || !activeBroadcastState) return -1;
  const myId = getMyIdentityOrEoa();
  if (activeBroadcastState.host === myId) return RTC_BROADCAST_ROLE.HOST;
  const node = (activeBroadcastState.nodes || []).find((n) => n.active && n.identity === myId);
  return node ? node.role : RTC_BROADCAST_ROLE.VIEWER;
}

function amIBroadcastSpeaker() {
  const r = getMyBroadcastRole();
  return r === RTC_BROADCAST_ROLE.HOST || r === RTC_BROADCAST_ROLE.SPEAKER;
}

function renderBroadcastPreSpeakerChips() {
  const box = document.getElementById('bcastPreSpeakersList');
  if (!box) return;
  const myId = getMyIdentityOrEoa();
  const candidates = mergedPeers.filter((p) => p.identity !== myId);
  if (!candidates.length) {
    box.innerHTML = `<span class="lc-empty-hint">No contacts available yet.</span>`;
    return;
  }
  box.innerHTML = candidates
    .map((p) => {
      const sel = preSelectedFellowSpeakers.has(p.identity);
      return `
        <span class="lc-spk-chip${sel ? ' selected' : ''}" data-toggle-prespeaker="${esc(p.identity)}">
          <span>${sel ? '✓' : '＋'}</span>
          <span>${esc(p.displayLabel)}</span>
        </span>
      `;
    })
    .join('');
}

function syncBroadcastControls() {
  const inStream = activeBroadcastId > 0;
  const role = getMyBroadcastRole();
  const isHost = role === RTC_BROADCAST_ROLE.HOST;
  const isSpeaker = isHost || role === RTC_BROADCAST_ROLE.SPEAKER;

  const btnMic = document.getElementById('btnBcastMic');
  const btnCam = document.getElementById('btnBcastCam');
  const btnScr = document.getElementById('btnBcastScreen');
  const btnHand = document.getElementById('btnBcastRaiseHand');
  const btnEnd = document.getElementById('btnBcastLeaveOrEnd');

  btnMic.disabled = !inStream || !isSpeaker;
  btnCam.disabled = !inStream || !isSpeaker;
  btnScr.disabled = !inStream || !isSpeaker;
  btnEnd.disabled = !inStream;

  btnMic.textContent = bcastMicMuted ? '🔇 Unmute Mic' : '🎙️ Mute Mic';
  btnMic.classList.toggle('is-muted', isSpeaker && bcastMicMuted);

  btnCam.textContent = bcastCamOn ? '📹 Camera On' : '📷 Turn Camera On';
  btnCam.classList.toggle('is-muted', isSpeaker && !bcastCamOn && !bcastScreenOn);

  btnScr.textContent = bcastScreenOn ? '⏹️ Stop Sharing Screen' : '🖥️ Share Screen / Window';
  btnScr.classList.toggle('is-active', isSpeaker && bcastScreenOn);

  if (inStream && !isSpeaker) {
    btnHand.style.display = 'inline-flex';
    const raised = role === RTC_BROADCAST_ROLE.HAND_RAISED;
    btnHand.textContent = raised ? '✋ Lower Hand' : '✋ Request to Speak';
  } else {
    btnHand.style.display = 'none';
  }

  btnEnd.textContent = isHost ? '⏹️ End Broadcast' : '📴 Leave Broadcast';

  const overlay = document.getElementById('broadcastIdleOverlay');
  if (overlay) overlay.classList.toggle('hidden', inStream);
}

function renderBroadcastView() {
  renderBroadcastPreSpeakerChips();

  const liveStreams = broadcastsList.filter((b) => b.isLive);
  document.getElementById('statBroadcasts').textContent = String(liveStreams.length);
  const liveBadge = document.getElementById('badgeBroadcastLive');
  if (liveBadge) {
    liveBadge.style.display = liveStreams.length > 0 ? 'inline-flex' : 'none';
    liveBadge.textContent = `LIVE ${liveStreams.length}`;
  }

  const listBox = document.getElementById('broadcastsList');
  if (listBox) {
    if (!liveStreams.length) {
      listBox.innerHTML = `<div class="lc-empty-hint">No live streams right now — set up a broadcast above to go live.</div>`;
    } else {
      listBox.innerHTML = liveStreams
        .map((b) => {
          const isJoined = b.streamId === activeBroadcastId;
          const hostName = resolveCachedLabelSync(b.host);
          return `
            <div class="lc-list-row${isJoined ? ' active' : ''}">
              <div class="lc-row-left">
                <span style="font-size:14px;">🔴</span>
                <div style="min-width:0;">
                  <div class="lc-row-title">${esc(b.title)}</div>
                  <div class="lc-row-sub">Host: ${esc(hostName)} • 👁️ ${b.viewerCount} joined</div>
                </div>
              </div>
              <button
                type="button"
                class="lc-btn ${isJoined ? 'lc-btn-emerald' : 'lc-btn-cyan'} lc-btn-xs"
                data-watch-stream="${b.streamId}"
              >
                ${isJoined ? '🟢 On Stream' : '▶️ Watch / Listen'}
              </button>
            </div>
          `;
        })
        .join('');
    }
  }

  // Active Broadcast HUD & Roster Card
  const rosterCard = document.getElementById('bcastRosterCard');
  const pill = document.getElementById('hudBcastLivePill');
  if (!activeBroadcastId || !activeBroadcastState) {
    if (rosterCard) rosterCard.style.display = 'none';
    pill.textContent = '⚪ Standby';
    pill.classList.remove('is-live');
    document.getElementById('hudBcastTitle').textContent = 'Live Broadcast Stage';
    document.getElementById('hudBcastSpeakersCnt').textContent = '🎤 0 Speakers';
    document.getElementById('hudBcastViewersCnt').textContent = '👁️ 0 Watching';
    syncBroadcastControls();
    return;
  }

  const st = activeBroadcastState;
  const role = getMyBroadcastRole();
  const isHost = role === RTC_BROADCAST_ROLE.HOST;
  const activeNodes = (st.nodes || []).filter((n) => n.active);
  const speakerNodes = activeNodes.filter(
    (n) => n.role === RTC_BROADCAST_ROLE.HOST || n.role === RTC_BROADCAST_ROLE.SPEAKER
  );
  const viewerNodes = activeNodes.filter(
    (n) => n.role !== RTC_BROADCAST_ROLE.HOST && n.role !== RTC_BROADCAST_ROLE.SPEAKER
  );

  pill.textContent = '🔴 LIVE';
  pill.classList.add('is-live');
  document.getElementById('hudBcastTitle').textContent = st.title || `Broadcast #${st.streamId}`;
  document.getElementById('hudBcastSpeakersCnt').textContent = `🎤 ${Math.max(1, speakerNodes.length)} Speaker${speakerNodes.length === 1 ? '' : 's'}`;
  document.getElementById('hudBcastViewersCnt').textContent = `👁️ ${viewerNodes.length} Watching`;

  if (rosterCard) {
    rosterCard.style.display = 'flex';
    document.getElementById('lblBcastRoleTag').textContent =
      isHost ? 'Host' : role === RTC_BROADCAST_ROLE.SPEAKER ? 'Fellow Speaker' : 'Viewer / Listener';

    const hostAddBox = document.getElementById('hostAddSpeakerBox');
    hostAddBox.style.display = isHost ? 'flex' : 'none';
    if (isHost) {
      const myId = getMyIdentityOrEoa();
      const currentSpeakerIds = new Set(speakerNodes.map((n) => n.identity));
      const invitedSet = invitedSpeakersByStream.get(st.streamId) || new Set();
      // Viewers already in broadcast come first (instant promotion!), followed by other network peers (pre-invite!)
      const options = [];
      for (const v of viewerNodes) {
        if (!currentSpeakerIds.has(v.identity)) {
          options.push(
            `<option value="${esc(v.identity)}">👀 ${esc(resolveCachedLabelSync(v.identity))} (Watching — Promote Now)</option>`
          );
        }
      }
      for (const p of mergedPeers) {
        if (p.identity === myId || currentSpeakerIds.has(p.identity) || viewerNodes.some((v) => v.identity === p.identity)) {
          continue;
        }
        const tag = invitedSet.has(p.identity) ? 'Invited' : 'Auto-promote on join';
        options.push(`<option value="${esc(p.identity)}">${esc(p.displayLabel)} (${tag})</option>`);
      }
      document.getElementById('selAddFellowSpeaker').innerHTML =
        options.join('') || `<option value="">All peers are already speakers</option>`;
    }

    const invitedSet = invitedSpeakersByStream.get(st.streamId) || new Set();
    const myId = getMyIdentityOrEoa();
    const rowsHtml = activeNodes
      .map((n) => {
        const name = resolveCachedLabelSync(n.identity);
        const isMe = n.identity === myId;
        const isNodeHost = n.role === RTC_BROADCAST_ROLE.HOST;
        const isNodeSpk = n.role === RTC_BROADCAST_ROLE.SPEAKER;
        const isHand = n.role === RTC_BROADCAST_ROLE.HAND_RAISED;
        const badge = isNodeHost ? '📡 Host' : isNodeSpk ? '🎤 Speaker' : isHand ? '✋ Hand Raised' : '👀 Watching';
        return `
          <div class="lc-list-row">
            <div class="lc-row-left">
              <div class="lc-avatar ${isNodeHost || isNodeSpk ? 'is-friend' : ''}">${esc(initialsOf(name))}</div>
              <div style="min-width:0;">
                <div class="lc-row-title">${esc(name)}${isMe ? ' (You)' : ''}</div>
                <div class="lc-row-sub">${badge}</div>
              </div>
            </div>
            <div class="lc-row-acts">
              ${
                isHost && !isNodeHost
                  ? isNodeSpk
                    ? `<button type="button" class="lc-btn lc-btn-xs" data-demote-speaker="${esc(n.identity)}">To Viewer</button>`
                    : `<button type="button" class="lc-btn lc-btn-emerald lc-btn-xs" data-promote-speaker="${esc(n.identity)}">＋ Add Speaker</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    // Also show pre-invited fellow speakers waiting to join
    const pendingInvitedHtml = [...invitedSet]
      .filter((addr) => !activeNodes.some((n) => n.identity === addr))
      .map(
        (addr) => `
          <div class="lc-list-row">
            <div class="lc-row-left">
              <div class="lc-avatar">${esc(initialsOf(resolveCachedLabelSync(addr)))}</div>
              <div style="min-width:0;">
                <div class="lc-row-title">${esc(resolveCachedLabelSync(addr))}</div>
                <div class="lc-row-sub">🎤 Pre-approved Fellow Speaker (waiting to join)</div>
              </div>
            </div>
          </div>
        `
      )
      .join('');

    document.getElementById('bcastSpeakersAndViewersList').innerHTML =
      rowsHtml + pendingInvitedHtml || `<div class="lc-empty-hint">Stream active.</div>`;
  }

  syncBroadcastControls();
}

function cleanupBroadcastConnections() {
  if (bcastAudioMonitor) bcastAudioMonitor.stop();
  bcastAudioMonitor = null;
  for (const [, entry] of broadcastPeers) {
    entry.session?.close();
  }
  broadcastPeers.clear();
  if (bcastScreenStream) stopCallMediaStream(bcastScreenStream);
  bcastScreenStream = null;
  if (bcastMediaStream) stopCallMediaStream(bcastMediaStream);
  bcastMediaStream = null;
  bcastCameraTrack = null;
  bcastMicMuted = false;
  bcastCamOn = false;
  bcastScreenOn = false;
  activeBroadcastId = 0;
  activeBroadcastState = null;

  const grid = document.getElementById('broadcastStageGrid');
  if (grid) {
    grid.querySelectorAll('.lc-media-tile').forEach((el) => el.remove());
    grid.classList.remove('has-screen-share');
  }
  document.getElementById('broadcastIdleOverlay')?.classList.remove('hidden');
  document.getElementById('btnUnmuteBroadcast').style.display = 'none';
  renderBroadcastView();
  syncActiveSessionMiniBar();
}

async function ensureBroadcastSpeakerMedia(preferredKind = RTC_MEDIA_KIND.VIDEO) {
  if (bcastMediaStream) return bcastMediaStream;
  const actor = getActiveActor();
  const myId = actor.identityAddr || actor.eoa;
  const media = await acquireConfiguredMediaWithSender(preferredKind);
  bcastMediaStream = media.stream;
  bcastScreenOn = Boolean(media.isScreen);
  bcastCamOn = !bcastScreenOn && media.hasRealVideo;
  if (bcastScreenOn && media.screenRawStream) {
    bcastScreenStream = media.screenRawStream;
    const st = bcastMediaStream.getVideoTracks()[0];
    if (st) {
      st.onended = () => {
        if (bcastScreenOn) toggleBroadcastScreenShare();
      };
    }
  } else if (bcastCamOn) {
    bcastCameraTrack = bcastMediaStream.getVideoTracks()[0];
  }
  bcastAudioMonitor = createAudioLevelMonitor(bcastMediaStream, {
    onSpeakingChange: (spk) => updateSpeakingHighlight(myId, spk),
  });
  return bcastMediaStream;
}

async function startLiveBroadcastTx() {
  const titleInp = document.getElementById('inpBroadcastTitle');
  const title = (titleInp?.value || '').trim() || 'Live Broadcast';
  const mediaKind = Number(document.getElementById('selBroadcastMedia')?.value || RTC_MEDIA_KIND.VIDEO);

  try {
    const prevSid = activeBroadcastId;
    const prevWasHost = prevSid ? getMyBroadcastRole() === RTC_BROADCAST_ROLE.HOST : false;
    if (prevSid) cleanupBroadcastConnections();

    const { wallet, identityAddr: myId, nickname } = await ensureActiveIdentity('LexiComm Live Broadcast');
    await ensureBroadcastSpeakerMedia(mediaKind);

    setStatus(`Starting live broadcast "${title}"…`);
    let streamId = 0;
    if (prevSid && typeof rtcClient.executeHubBatch === 'function') {
      const { receipt } = await rtcClient.executeHubBatch({
        wallet,
        identityAddr: myId,
        calls: [
          {
            data: prevWasHost
              ? WebRtcSignalAbi.endBroadcast(prevSid, myId)
              : WebRtcSignalAbi.leaveBroadcast(prevSid, myId),
            fnLabel: prevWasHost ? `endBroadcast(#${prevSid})` : `leaveBroadcast(#${prevSid})`,
          },
          {
            data: WebRtcSignalAbi.createBroadcast(
              myId,
              ZERO_ADDR,
              mediaKind,
              4,
              ZERO_BYTES32,
              title
            ),
            fnLabel: 'createBroadcast()',
          },
        ],
        fnLabel: 'switchAndCreateBroadcast()',
      });
      for (const log of receipt?.logs || []) {
        const t0 = String(log.topics?.[0] || '').toLowerCase();
        if (t0 === WEBRTC_EVENT_TOPICS.BroadcastStarted && log.topics?.[1]) {
          streamId = Number(decodeUintWord(log.topics[1]));
          break;
        }
      }
    } else {
      const created = await rtcClient.createBroadcast({
        wallet,
        hostIdentity: myId,
        guildAddr: ZERO_ADDR,
        mediaKind,
        fanoutK: 4,
        hostDtlsFp: ZERO_BYTES32,
        title,
      });
      streamId = created.streamId;
    }

    activeBroadcastId = streamId;
    if (preSelectedFellowSpeakers.size > 0) {
      invitedSpeakersByStream.set(streamId, new Set(preSelectedFellowSpeakers));
      persistInvitedSpeakersMap();
      preSelectedFellowSpeakers.clear();
    }
    if (titleInp) titleInp.value = '';

    upsertMediaGridTile('broadcastStageGrid', 'bcastTile', myId, `📡 ${nickname} (Host • You)`, bcastMediaStream, {
      isSelf: true,
      showVideo: bcastCamOn || bcastScreenOn,
      isScreen: bcastScreenOn,
    });
    document.getElementById('broadcastIdleOverlay')?.classList.add('hidden');
    setStatus(`Live Broadcast "${title}" is on the air!`);
    await syncState();
    await reconcileActiveBroadcast();
  } catch (err) {
    cleanupBroadcastConnections();
    setStatus(err?.message || String(err), true);
  }
}

async function joinLiveBroadcastTx(streamId) {
  const sid = Number(streamId);
  if (!sid || sid === activeBroadcastId) return;

  try {
    const prevSid = activeBroadcastId;
    const prevWasHost = prevSid ? getMyBroadcastRole() === RTC_BROADCAST_ROLE.HOST : false;
    if (prevSid) cleanupBroadcastConnections();

    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm Watch Broadcast');
    const st = await rtcClient.getBroadcastState(sid);
    if (!st || !st.isLive) throw new Error('This broadcast has ended.');

    if (st.host !== myId) {
      setStatus(`Joining "${st.title}"…`);
      if (prevSid && typeof rtcClient.executeHubBatch === 'function') {
        await rtcClient.executeHubBatch({
          wallet,
          identityAddr: myId,
          calls: [
            {
              data: prevWasHost
                ? WebRtcSignalAbi.endBroadcast(prevSid, myId)
                : WebRtcSignalAbi.leaveBroadcast(prevSid, myId),
              fnLabel: prevWasHost ? `endBroadcast(#${prevSid})` : `leaveBroadcast(#${prevSid})`,
            },
            {
              data: WebRtcSignalAbi.joinBroadcast(sid, myId, ZERO_BYTES32),
              fnLabel: `joinBroadcast(#${sid})`,
            },
          ],
          fnLabel: 'switchAndJoinBroadcast()',
        });
      } else {
        await rtcClient.joinBroadcast({
          wallet,
          streamId: sid,
          viewerIdentity: myId,
          viewerDtlsFp: ZERO_BYTES32,
        });
      }
    } else {
      if (prevSid) {
        await (prevWasHost
          ? rtcClient.endBroadcast({ wallet, streamId: prevSid, hostIdentity: myId })
          : rtcClient.leaveBroadcast({ wallet, streamId: prevSid, peerIdentity: myId })
        ).catch(() => {});
      }
      await ensureBroadcastSpeakerMedia(st.mediaKind || RTC_MEDIA_KIND.VIDEO);
    }

    activeBroadcastId = sid;
    activeBroadcastState = await rtcClient.getBroadcastState(sid);
    document.getElementById('broadcastIdleOverlay')?.classList.add('hidden');
    setStatus(`Joined "${st.title}"!`);
    renderBroadcastView();
    await syncState();
    await reconcileActiveBroadcast();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function leaveOrEndBroadcastTx({ silent = false } = {}) {
  const sid = activeBroadcastId;
  const wasHost = getMyBroadcastRole() === RTC_BROADCAST_ROLE.HOST;
  cleanupBroadcastConnections();
  if (!sid) return;
  try {
    if (wasHost) {
      await rtcClient.endBroadcast({ wallet: getActiveWallet(), streamId: sid, hostIdentity: getMyIdentityOrEoa() });
      if (!silent) setStatus('Broadcast ended.');
    } else {
      await rtcClient.leaveBroadcast({ wallet: getActiveWallet(), streamId: sid, peerIdentity: getMyIdentityOrEoa() });
      if (!silent) setStatus('Left broadcast.');
    }
    if (!silent) await syncState();
  } catch {}
}

async function setBroadcastFellowSpeakerRoleTx(targetAddrRaw, makeSpeaker = true) {
  if (!activeBroadcastId || !activeBroadcastState) return;
  const target = String(targetAddrRaw || '').trim().toLowerCase();
  if (!target) return;
  const sid = activeBroadcastId;

  const inBroadcast = (activeBroadcastState.nodes || []).some((n) => n.active && n.identity === target && n.slotIdx >= 1);
  if (!inBroadcast && makeSpeaker) {
    const set = invitedSpeakersByStream.get(sid) || new Set();
    set.add(target);
    invitedSpeakersByStream.set(sid, set);
    persistInvitedSpeakersMap();
    renderBroadcastView();
    setStatus(`Pre-approved ${resolveCachedLabelSync(target)} as Fellow Speaker — they will auto-join the stage when they enter.`);
    return;
  }

  try {
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm Broadcast Stage');
    setStatus(
      makeSpeaker
        ? `Adding ${resolveCachedLabelSync(target)} as Fellow Speaker…`
        : `Moving ${resolveCachedLabelSync(target)} to audience…`
    );
    await rtcClient.setStageRole({
      wallet,
      streamId: sid,
      hostIdentity: myId,
      targetIdentity: target,
      role: makeSpeaker ? RTC_BROADCAST_ROLE.SPEAKER : RTC_BROADCAST_ROLE.VIEWER,
    });
    if (!makeSpeaker) {
      invitedSpeakersByStream.get(sid)?.delete(target);
      persistInvitedSpeakersMap();
    }
    setStatus(makeSpeaker ? `${resolveCachedLabelSync(target)} is now a Fellow Speaker!` : 'Updated stage speakers.');
    await syncState();
    await reconcileActiveBroadcast();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function toggleRaiseHandTx() {
  if (!activeBroadcastId) return;
  try {
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm Broadcast');
    const currentlyRaised = getMyBroadcastRole() === RTC_BROADCAST_ROLE.HAND_RAISED;
    await rtcClient.setHandRaised({
      wallet,
      streamId: activeBroadcastId,
      viewerIdentity: myId,
      raised: !currentlyRaised,
    });
    setStatus(!currentlyRaised ? 'Requested to speak — host notified.' : 'Lowered hand.');
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function toggleBroadcastScreenShare() {
  if (!activeBroadcastId || !amIBroadcastSpeaker()) return;
  const actor = getActiveActor();
  const myId = actor.identityAddr || actor.eoa;
  const isHost = getMyBroadcastRole() === RTC_BROADCAST_ROLE.HOST;

  if (bcastScreenOn) {
    if (bcastScreenStream) stopCallMediaStream(bcastScreenStream);
    bcastScreenStream = null;
    bcastScreenOn = false;
    const restoreTrack =
      bcastCamOn && bcastCameraTrack && bcastCameraTrack.readyState === 'live'
        ? bcastCameraTrack
        : createStandbyBlankVideoTrack();
    if (bcastMediaStream) {
      for (const old of bcastMediaStream.getVideoTracks()) bcastMediaStream.removeTrack(old);
      if (restoreTrack) bcastMediaStream.addTrack(restoreTrack);
    }
    for (const [, entry] of broadcastPeers) {
      await entry.session?.replaceVideoTrack(restoreTrack);
      entry.session?.sendChatMessage(JSON.stringify({ kind: 'bcast-media', screenOn: false, camOn: bcastCamOn }), myId);
    }
    upsertMediaGridTile(
      'broadcastStageGrid',
      'bcastTile',
      myId,
      `${isHost ? '📡' : '🎤'} ${actor.nickname} (You)`,
      bcastMediaStream,
      { isSelf: true, showVideo: bcastCamOn, isScreen: false }
    );
    syncBroadcastControls();
    setStatus('Stopped screen sharing.');
    return;
  }

  try {
    const scr = await promptScreenOrWindowShare(actor.nickname);
    const scrTrack = scr.stream.getVideoTracks()[0];
    if (!scrTrack) return;

    await ensureBroadcastSpeakerMedia(RTC_MEDIA_KIND.VOICE);
    bcastScreenStream = scr.stream;
    bcastScreenOn = true;
    scrTrack.onended = () => {
      if (bcastScreenOn) toggleBroadcastScreenShare();
    };

    for (const old of bcastMediaStream.getVideoTracks()) {
      if (old !== bcastCameraTrack) old.stop();
      bcastMediaStream.removeTrack(old);
    }
    bcastMediaStream.addTrack(scrTrack);

    for (const [, entry] of broadcastPeers) {
      await entry.session?.replaceVideoTrack(scrTrack);
      entry.session?.sendChatMessage(JSON.stringify({ kind: 'bcast-media', screenOn: true, camOn: bcastCamOn }), myId);
    }

    upsertMediaGridTile(
      'broadcastStageGrid',
      'bcastTile',
      myId,
      `${isHost ? '📡' : '🎤'} ${actor.nickname} (You)`,
      bcastMediaStream,
      { isSelf: true, showVideo: true, isScreen: true }
    );
    syncBroadcastControls();
    setStatus('Sharing screen / application window on live broadcast!');
  } catch (err) {
    if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') {
      setStatus(err?.message || String(err), true);
    }
  }
}

async function toggleBroadcastCamera() {
  if (!activeBroadcastId || !amIBroadcastSpeaker()) return;
  const actor = getActiveActor();
  const myId = actor.identityAddr || actor.eoa;
  const isHost = getMyBroadcastRole() === RTC_BROADCAST_ROLE.HOST;

  if (bcastScreenOn) await toggleBroadcastScreenShare();
  await ensureBroadcastSpeakerMedia(RTC_MEDIA_KIND.VOICE);

  if (bcastCamOn && bcastCameraTrack) {
    bcastCamOn = false;
    bcastCameraTrack.stop();
    bcastCameraTrack = null;
    const blank = createStandbyBlankVideoTrack();
    for (const old of bcastMediaStream.getVideoTracks()) bcastMediaStream.removeTrack(old);
    if (blank) bcastMediaStream.addTrack(blank);
    for (const [, entry] of broadcastPeers) {
      await entry.session?.replaceVideoTrack(blank);
      entry.session?.sendChatMessage(JSON.stringify({ kind: 'bcast-media', screenOn: false, camOn: false }), myId);
    }
  } else {
    const media = await acquireConfiguredMediaWithSender(RTC_MEDIA_KIND.VIDEO);
    const newVid = media.stream.getVideoTracks().find((t) => !t._slxIsStandbyBlank);
    for (const a of media.stream.getAudioTracks()) a.stop();
    if (!newVid) return;
    bcastCameraTrack = newVid;
    bcastCamOn = true;
    for (const old of bcastMediaStream.getVideoTracks()) {
      old.stop();
      bcastMediaStream.removeTrack(old);
    }
    bcastMediaStream.addTrack(newVid);
    for (const [, entry] of broadcastPeers) {
      await entry.session?.replaceVideoTrack(newVid);
      entry.session?.sendChatMessage(JSON.stringify({ kind: 'bcast-media', screenOn: false, camOn: true }), myId);
    }
  }

  upsertMediaGridTile(
    'broadcastStageGrid',
    'bcastTile',
    myId,
    `${isHost ? '📡' : '🎤'} ${actor.nickname} (You)`,
    bcastMediaStream,
    { isSelf: true, showVideo: bcastCamOn, isScreen: false }
  );
  syncBroadcastControls();
}

async function reconcileActiveBroadcast() {
  if (!activeBroadcastId || bcastReconcileBusy) return;
  bcastReconcileBusy = true;
  try {
    const actor = getActiveActor();
    const myId = actor.identityAddr || actor.eoa;
    const w = actor.wallet;
    if (!myId || !w?.keypair?.privateKey) return;
    const myKeys = deriveRtcSignalingKeys(w.keypair.privateKey, myId);

    const st = await rtcClient.getBroadcastState(activeBroadcastId);
    if (!st || !st.isLive) {
      cleanupBroadcastConnections();
      setStatus('Live broadcast has ended.');
      return;
    }
    activeBroadcastState = st;

    const myRole = getMyBroadcastRole();
    const iAmHost = myRole === RTC_BROADCAST_ROLE.HOST;
    const iAmSpeaker = iAmHost || myRole === RTC_BROADCAST_ROLE.SPEAKER;

    // Host auto-promotes any pre-selected / pre-invited Fellow Speakers as soon as they join!
    if (iAmHost) {
      const invited = invitedSpeakersByStream.get(activeBroadcastId);
      if (invited && invited.size > 0) {
        for (const n of st.nodes || []) {
          if (n.active && n.slotIdx >= 1 && n.role !== RTC_BROADCAST_ROLE.SPEAKER && invited.has(n.identity)) {
            await rtcClient
              .setStageRole({
                wallet: w,
                streamId: activeBroadcastId,
                hostIdentity: myId,
                targetIdentity: n.identity,
                role: RTC_BROADCAST_ROLE.SPEAKER,
              })
              .catch(() => {});
          }
        }
      }
    }

    // If we were just promoted to Fellow Speaker, acquire our speaker stream automatically!
    if (iAmSpeaker && !bcastMediaStream) {
      await ensureBroadcastSpeakerMedia(RTC_MEDIA_KIND.VIDEO);
      // Close old viewer-only sessions so they rebuild with our outbound speaker stream
      for (const [, entry] of broadcastPeers) entry.session?.close();
      broadcastPeers.clear();
    }

    if (iAmSpeaker && bcastMediaStream) {
      upsertMediaGridTile(
        'broadcastStageGrid',
        'bcastTile',
        myId,
        `${iAmHost ? '📡' : '🎤'} ${actor.nickname} (You)`,
        bcastMediaStream,
        { isSelf: true, showVideo: bcastCamOn || bcastScreenOn, isScreen: bcastScreenOn }
      );
    } else {
      const cleanMe = myId.replace(/[^a-z0-9]/gi, '');
      document.getElementById(`bcastTile_${cleanMe}`)?.remove();
    }

    const activeNodes = (st.nodes || []).filter((n) => n.active);
    const speakerSet = new Set(
      activeNodes
        .filter((n) => n.role === RTC_BROADCAST_ROLE.HOST || n.role === RTC_BROADCAST_ROLE.SPEAKER)
        .map((n) => n.identity)
    );
    speakerSet.add(st.host.toLowerCase());

    // Remove tiles for peers no longer speaking
    for (const [pid, entry] of broadcastPeers.entries()) {
      const stillActive = activeNodes.some((n) => n.identity === pid);
      const peerIsSpeaker = speakerSet.has(pid);
      const desiredKey = `${iAmSpeaker ? 'S' : 'V'}-${peerIsSpeaker ? 'S' : 'V'}`;
      if (!stillActive || (!iAmSpeaker && !peerIsSpeaker) || entry.roleKey !== desiredKey) {
        entry.session?.close();
        broadcastPeers.delete(pid);
        const cleanId = pid.replace(/[^a-z0-9]/gi, '');
        document.getElementById(`bcastTile_${cleanId}`)?.remove();
      }
    }

    // Connect WebRTC pairs:
    //  - Speakers connect with all other Speakers (sendrecv) and push media to all Viewers (Speaker initiates!)
    //  - Viewers connect with all active Speakers (recvonly, answering Speaker offers!)
    for (const node of activeNodes) {
      const peerId = node.identity.toLowerCase();
      if (peerId === myId) continue;
      const peerIsSpeaker = speakerSet.has(peerId);
      if (!iAmSpeaker && !peerIsSpeaker) continue; // Viewers don't need viewer<->viewer mesh for stage speakers

      const amInitiator = iAmSpeaker && !peerIsSpeaker ? true : !iAmSpeaker && peerIsSpeaker ? false : myId < peerId;
      const roleKey = `${iAmSpeaker ? 'S' : 'V'}-${peerIsSpeaker ? 'S' : 'V'}`;
      const peerLabel = await resolveDisplayName(peerId);
      const peerRoleIcon = peerId === st.host.toLowerCase() ? '📡' : '🎤';
      const peerPub64 = await lookupPeerPub64(peerId);

      let entry = broadcastPeers.get(peerId);
      if (!entry) {
        const sess = new SlxWebRtcPeerSession({
          iceServers: getActiveIceServers(),
          localStream: iAmSpeaker ? bcastMediaStream : null,
          isInitiator: amInitiator,
          onRemoteStream: (remStream) => {
            if (!peerIsSpeaker) return;
            upsertMediaGridTile('broadcastStageGrid', 'bcastTile', peerId, `${peerRoleIcon} ${peerLabel}`, remStream, {
              isSelf: false,
              showVideo: true,
              isScreen: Boolean(entry?.isScreen),
            });
          },
          onDataMessage: (msg) => {
            try {
              const parsed = typeof msg.text === 'string' && msg.text.startsWith('{') ? JSON.parse(msg.text) : msg;
              if (parsed?.kind === 'bcast-media' && entry) {
                entry.isScreen = Boolean(parsed.screenOn);
                upsertMediaGridTile('broadcastStageGrid', 'bcastTile', peerId, `${peerRoleIcon} ${peerLabel}`, entry.remoteStream, {
                  isSelf: false,
                  showVideo: Boolean(parsed.screenOn || parsed.camOn),
                  isScreen: entry.isScreen,
                });
              }
            } catch {}
          },
          onDataChannelOpen: () => {
            if (iAmSpeaker) {
              sess.sendChatMessage(JSON.stringify({ kind: 'bcast-media', screenOn: bcastScreenOn, camOn: bcastCamOn }), myId);
            }
          },
        });
        entry = { session: sess, roleKey, lastHandledSeq: 0, offerSent: false, remoteStream: sess.remoteStream, isScreen: false };
        broadcastPeers.set(peerId, entry);
      }

      if (amInitiator && !entry.offerSent) {
        entry.offerSent = true;
        const offer = await entry.session.createBundledOffer({ iceWaitMs: 1600 });
        const env = await sealRtcSignalEnvelope(
          { v: 2, type: 'offer', sdp: offer.sdp, candidates: offer.candidates, senderPub33: myKeys.compressedPubKey },
          { recipientPub64: peerPub64, allowPlaintextBroadcast: !peerPub64 }
        );
        await rtcClient.postBroadcastSignal({
          wallet: w,
          streamId: activeBroadcastId,
          fromIdentity: myId,
          toIdentity: peerId,
          signalType: RTC_ROOM_SIGNAL_TYPE.OFFER_WITH_ICE,
          senderDtlsFp: offer.dtlsFp,
          envelopeBytes: env.bytes,
        });
      }

      const inbound = await rtcClient.getBroadcastPairSignal(activeBroadcastId, peerId, myId);
      if (inbound && inbound.seq > entry.lastHandledSeq) {
        entry.lastHandledSeq = inbound.seq;
        const opened = await openRtcSignalEnvelope(inbound.envelope, {
          signalPrivHex: myKeys.signalPrivHex,
          allowPlaintextBroadcast: true,
        });
        const pay = opened?.payload;
        if (pay?.type === 'offer' && !amInitiator) {
          const ans = await entry.session.acceptOfferAndCreateBundledAnswer(pay, inbound.senderDtlsFp, { iceWaitMs: 1600 });
          const replyPub64 = pay.senderPub33 ? decompressSecp256k1Compressed33(pay.senderPub33) : peerPub64;
          const sealedAns = await sealRtcSignalEnvelope(
            { v: 2, type: 'answer', sdp: ans.sdp, candidates: ans.candidates, senderPub33: myKeys.compressedPubKey },
            { recipientPub64: replyPub64, allowPlaintextBroadcast: !replyPub64 }
          );
          await rtcClient.postBroadcastSignal({
            wallet: w,
            streamId: activeBroadcastId,
            fromIdentity: myId,
            toIdentity: peerId,
            signalType: RTC_ROOM_SIGNAL_TYPE.ANSWER_WITH_ICE,
            senderDtlsFp: ans.dtlsFp,
            envelopeBytes: sealedAns.bytes,
          });
        } else if (pay?.type === 'answer' && amInitiator) {
          await entry.session.applyBundledAnswer(pay, inbound.senderDtlsFp);
        }
      }
    }

    renderBroadcastView();
  } finally {
    bcastReconcileBusy = false;
  }
}

// ============================================================================
// Synchronization & Boot
// ============================================================================

async function ensureMyProfilePublishedSilently() {
  if (autoPublishedOnce) return;
  const actor = getActiveActor();
  if (!actor.identityAddr || !actor.wallet?.keypair?.privateKey) return;
  const myId = actor.identityAddr;
  const sigKeys = deriveRtcSignalingKeys(actor.wallet.keypair.privateKey, myId);
  const existing = directoryProfiles.find((p) => p.identity === myId);
  if (existing?.compressedPub33?.toLowerCase() === sigKeys.compressedPubKey.toLowerCase()) {
    autoPublishedOnce = true;
    return;
  }
  autoPublishedOnce = true;
  try {
    await rtcClient.registerProfile({
      wallet: actor.wallet,
      identityAddr: myId,
      availability: RTC_AVAILABILITY.ONLINE,
      displayLabel: actor.nickname || shortAddr(myId),
      stunHint: 'P2P',
    });
  } catch {}
}

async function publishPresenceTx() {
  const btn = document.getElementById('btnPublishPresence');
  try {
    if (btn) btn.disabled = true;
    const { wallet, identityAddr: myId, nickname } = await ensureActiveIdentity('LexiComm Profile');
    const displayLabel = document.getElementById('inpDisplayLabel')?.value.trim() || nickname || shortAddr(myId);
    const availability = Number(document.getElementById('selAvailability')?.value ?? RTC_AVAILABILITY.ONLINE);
    setStatus('Saving profile…');
    await rtcClient.registerProfile({
      wallet,
      identityAddr: myId,
      availability,
      displayLabel,
      stunHint: 'P2P',
    });
    nickCache.set(myId, displayLabel);
    setStatus(`Saved display name "${displayLabel}".`);
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function syncState() {
  if (syncInFlight) {
    syncQueued = true;
    return;
  }
  syncInFlight = true;
  try {
    const myId = getMyIdentityAddr();
    const myIdOrEoa = getMyIdentityOrEoa();

    const [dirRes, charterHex, relHex, chSlice, bcSlice, eciesList] = await Promise.all([
      rtcClient.getDirectory(0, 48).catch(() => ({ profiles: [] })),
      slxNodeRpc(rpcUrl, 'eth_call', [{ to: socialSuite.charter, data: SlxSocialAbi.getCharterSnapshot() }, 'latest']).catch(() => '0x'),
      slxNodeRpc(rpcUrl, 'eth_call', [{ to: socialSuite.relationships, data: SlxSocialAbi.getRelationshipsSnapshot() }, 'latest']).catch(() => '0x'),
      rtcClient.getChannels(0, 32).catch(() => ({ channels: [] })),
      rtcClient.getBroadcasts(0, 24).catch(() => ({ broadcasts: [] })),
      myId ? eciesClient.listIdentityChannels(myId).catch(() => []) : Promise.resolve([]),
    ]);

    directoryProfiles = dirRes.profiles || [];
    const parsedCharter = decodeFullCharterSnapshot(charterHex);
    if (parsedCharter) {
      charterState = parsedCharter;
      for (const m of charterState.members) {
        if (m.identityAddr && m.name) nickCache.set(m.identityAddr, m.name);
      }
    }
    relState = decodeSocialRelSnapshotHex(relHex);
    myEciesChannels = eciesList || [];
    channelsList = chSlice.channels || [];
    broadcastsList = bcSlice.broadcasts || [];

    rebuildMergedPeers();
    ensureMyProfilePublishedSilently();

    document.getElementById('insMsgHfsAddr').textContent = shortAddr(messagingAddr);
    document.getElementById('insCharterAddr').textContent = shortAddr(socialSuite.charter);
    document.getElementById('insHubAddr').textContent = shortAddr(hubAddr);

    if (myIdOrEoa) {
      recentCalls = await rtcClient.getRecentCalls(myIdOrEoa).catch(() => []);
    }

    if (!initialSelectionDone) {
      initialSelectionDone = true;
      if (pendingDeepLinkDm) {
        const t = pendingDeepLinkDm;
        pendingDeepLinkDm = '';
        await openPeerDirectMessage(t);
      } else if (pendingDeepLinkGroup) {
        const g = pendingDeepLinkGroup;
        pendingDeepLinkGroup = '';
        await selectGroupServer(g, 0);
      } else if (pendingDeepLinkMode) {
        const m = pendingDeepLinkMode;
        pendingDeepLinkMode = '';
        setNavMode(m);
      } else {
        setNavMode('network');
      }
    }

    renderNetworkSidebar();
    if (activeNavMode === 'network') drawSocialNetworkDiagram();
    if (activeNavMode === 'groups') renderGroupsSidebar();
    if (activeNavMode === 'dms') renderDmsSidebar();
    renderBroadcastView();

    if (activeNavMode === 'groups' || activeNavMode === 'dms') {
      await loadAndRenderActiveConversation();
    }

    await detectIncomingRingingCalls();
    await reconcileActiveDirectCall();
    await reconcileActiveGroupCall();
    await reconcileActiveBroadcast();
  } catch (err) {
    console.warn('[LexiComm v5 syncState]', err);
  } finally {
    syncInFlight = false;
    if (syncQueued) {
      syncQueued = false;
      syncState();
    }
  }
}

async function selectHub(nextAddr) {
  if (!nextAddr) return;
  hubAddr = nextAddr.toLowerCase();
  rtcClient.setHubAddress(hubAddr);
  for (const w of [stopWatcher, stopMsgWatcher, stopSocialWatcher]) {
    if (typeof w === 'function') w();
    else w?.unsubscribe?.();
  }
  if (reactivePollTimer) clearInterval(reactivePollTimer);

  await syncState();

  stopWatcher = slxWatchChainApp({
    rpcUrl: () => rpcUrl,
    filter: () => (hubAddr ? { address: hubAddr } : null),
    onHead: () => syncState(),
    onLog: () => syncState(),
    offlineFallbackMs: 4000,
    sortBackfill: false,
  });
  stopMsgWatcher = slxWatchChainApp({
    rpcUrl: () => rpcUrl,
    filter: () => (messagingAddr ? { address: messagingAddr } : null),
    onLog: () => syncState(),
    offlineFallbackMs: 5000,
    sortBackfill: false,
  });
  stopSocialWatcher = slxWatchChainApp({
    rpcUrl: () => rpcUrl,
    filter: () => (socialSuite.charter ? { address: socialSuite.charter } : null),
    onLog: () => syncState(),
    offlineFallbackMs: 5000,
    sortBackfill: false,
  });

  reactivePollTimer = setInterval(() => {
    if (typeof document === 'undefined' || !document.hidden) syncState();
  }, 2500);
}

async function switchPersona(nextKey) {
  activePersonaKey = nextKey;
  autoPublishedOnce = false;
  activeConv = null;
  activeConvDetails = null;
  selectedGroupId = '';
  selectedGraphPeerId = '';
  localDraftPos = null;
  const sel = document.getElementById('selActivePersona');
  if (sel && sel.value !== nextKey) sel.value = nextKey;
  await syncState();
}

async function boot() {
  loadInvitedSpeakersMap();

  const personaSel = document.getElementById('selActivePersona');
  if (personaSel) {
    personaSel.innerHTML =
      `<option value="wallet">My Wallet Identity</option>` +
      DEMO_PERSONAS.map((p) => `<option value="demo:${p.slot}">Demo: ${esc(p.nick)}</option>`).join('');
  }

  const qp = new URLSearchParams(window.location.search);
  const qpPersona = qp.get('persona');
  if (qpPersona === 'wallet') activePersonaKey = 'wallet';
  else if (qpPersona !== null && /^[0-4]$/.test(qpPersona)) activePersonaKey = `demo:${qpPersona}`;
  else if (browserWallet.getIdentityRecord?.()?.identityAddr) activePersonaKey = 'wallet';
  else activePersonaKey = 'demo:0';
  if (personaSel) personaSel.value = activePersonaKey;

  try {
    const mResp = await fetch('/contracts/subnet1-deployments.json', { cache: 'no-cache' });
    if (mResp.ok) {
      const mJson = await mResp.json();
      if (mJson?.fleetSocial?.messaging) {
        messagingAddr = mJson.fleetSocial.messaging.toLowerCase();
        eciesClient.defaultMessagingAddr = messagingAddr;
      }
      if (mJson?.fleetSocial?.charter) socialSuite.charter = mJson.fleetSocial.charter.toLowerCase();
      if (mJson?.fleetSocial?.relationships) socialSuite.relationships = mJson.fleetSocial.relationships.toLowerCase();
    }
  } catch {}

  try {
    const regMsg = await fetchRegisteredHfsByType('MESSAGING_ECIES', { rpcUrl });
    if (regMsg?.[0]?.primaryAddr) {
      messagingAddr = regMsg[0].primaryAddr.toLowerCase();
      eciesClient.defaultMessagingAddr = messagingAddr;
    }
  } catch {}

  unifiedHdrRef = mountSlxUnifiedHeader({
    mountContainer: document.getElementById('slxUnifiedHeaderMount'),
    wallet: browserWallet,
    activeAppId: 'telephony',
    title: 'LexiComm',
    subtitle: 'Social Network • Communications Groups • Direct Messages • Live Broadcast',
    rpcUrlFn: () => rpcUrl,
    getContractAddr: () => messagingAddr || socialSuite.charter || hubAddr || '',
    getContractLabel: () => 'LexiComm Social, Messaging & WebRTC',
    onWalletSwitch: () => switchPersona('wallet'),
    extraElements: [document.getElementById('lcHeaderExtras')],
  });

  checkSecureOriginBanner();
  bindSocialGraphInteractions();

  // Deep links
  const reqDm = qp.get('dm');
  const reqSrv = qp.get('server');
  const reqView = qp.get('view') || qp.get('tab');
  if (reqDm && /^0x[0-9a-fA-F]{40}$/.test(reqDm)) pendingDeepLinkDm = reqDm.toLowerCase();
  if (reqSrv) pendingDeepLinkGroup = reqSrv.toLowerCase();
  if (reqView === 'dms' || reqView === 'direct') pendingDeepLinkMode = 'dms';
  else if (reqView === 'server' || reqView === 'groups' || reqView === 'channels') pendingDeepLinkMode = 'groups';
  else if (reqView === 'broadcast') pendingDeepLinkMode = 'broadcast';
  else if (reqView === 'network' || reqView === 'social' || reqView === 'map') pendingDeepLinkMode = 'network';

  // Top 4-mode navigation
  document.querySelectorAll('[data-nav-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setNavMode(btn.getAttribute('data-nav-mode')));
  });

  document.getElementById('btnReturnActiveSession')?.addEventListener('click', () => {
    if (activeCallId || loopbackHandle) setNavMode('dms');
    else if (joinedChannelId > 0) setNavMode('groups');
    else if (activeBroadcastId > 0) setNavMode('broadcast');
  });
  document.getElementById('btnEndActiveSessionQuick')?.addEventListener('click', () => {
    if (activeCallId || loopbackHandle) hangupDirectCallTx();
    else if (joinedChannelId > 0) leaveGroupCallTx();
    else if (activeBroadcastId > 0) leaveOrEndBroadcastTx();
  });

  // Modals
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
  });
  document.querySelectorAll('.lc-modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', (ev) => {
      if (ev.target === bd) bd.style.display = 'none';
    });
  });

  personaSel?.addEventListener('change', (ev) => switchPersona(ev.target.value));
  document.getElementById('btnOpenSettingsModal')?.addEventListener('click', () => openModal('modalMediaSettings'));
  document.getElementById('btnOpenCryptoModal')?.addEventListener('click', () => openModal('modalCryptoInspector'));

  // Social Network Graph Controls
  document.getElementById('graphFilterGroup')?.addEventListener('click', (ev) => {
    const opt = ev.target.closest('[data-graph-filter]');
    if (!opt) return;
    graphFilter = opt.getAttribute('data-graph-filter') || 'all';
    document.querySelectorAll('[data-graph-filter]').forEach((b) =>
      b.classList.toggle('active', b.getAttribute('data-graph-filter') === graphFilter)
    );
    drawSocialNetworkDiagram();
  });
  document.getElementById('btnGraphZoomIn')?.addEventListener('click', () => {
    graphCam.zoom = Math.min(2.2, graphCam.zoom * 1.18);
    drawSocialNetworkDiagram();
  });
  document.getElementById('btnGraphZoomOut')?.addEventListener('click', () => {
    graphCam.zoom = Math.max(0.55, graphCam.zoom / 1.18);
    drawSocialNetworkDiagram();
  });
  document.getElementById('btnGraphReset')?.addEventListener('click', () => {
    graphCam.panX = 0;
    graphCam.panY = 0;
    graphCam.zoom = 1.0;
    customNodeOffsets.clear();
    drawSocialNetworkDiagram();
  });
  document.getElementById('inpNetworkSearch')?.addEventListener('input', (ev) => {
    networkSearchQuery = ev.target.value || '';
    renderNetworkSidebar();
  });
  document.getElementById('selAvailability')?.addEventListener('change', () => publishPresenceTx());

  // Delegated click handlers across lists & cards
  document.addEventListener('click', (ev) => {
    const selGraphPeer = ev.target.closest('[data-select-graph-peer]');
    if (selGraphPeer && !ev.target.closest('button')) {
      selectedGraphPeerId = selGraphPeer.getAttribute('data-select-graph-peer');
      renderNetworkSidebar();
      drawSocialNetworkDiagram();
      return;
    }

    const openDm = ev.target.closest('[data-open-peer-dm]');
    if (openDm) {
      ev.stopPropagation();
      openPeerDirectMessage(openDm.getAttribute('data-open-peer-dm'));
      return;
    }

    const openDmChan = ev.target.closest('[data-open-dm-channel]');
    if (openDmChan && !ev.target.closest('button')) {
      const cid = openDmChan.getAttribute('data-open-dm-channel');
      const dm = getDmChannels().find((d) => d.channelId === cid);
      if (dm) {
        activeConv = {
          kind: 'channel',
          channelId: dm.channelId,
          topicId: dm.topics?.[0]?.topicId ?? 0,
          messagingAddr: dm.messagingAddr || messagingAddr,
        };
        renderDmsSidebar();
        loadAndRenderActiveConversation();
      }
      return;
    }

    const selGrp = ev.target.closest('[data-select-group]');
    if (selGrp) {
      selectGroupServer(selGrp.getAttribute('data-select-group'));
      return;
    }

    const selTopic = ev.target.closest('[data-select-topic]');
    if (selTopic) {
      selectGroupServer(selTopic.getAttribute('data-group-id'), Number(selTopic.getAttribute('data-select-topic') || 0));
      return;
    }

    const dialVoice = ev.target.closest('[data-dial-voice]');
    if (dialVoice) {
      ev.stopPropagation();
      startDirectCallTx(dialVoice.getAttribute('data-dial-voice'), RTC_MEDIA_KIND.VOICE);
      return;
    }

    const dialVideo = ev.target.closest('[data-dial-video]');
    if (dialVideo) {
      ev.stopPropagation();
      startDirectCallTx(dialVideo.getAttribute('data-dial-video'), RTC_MEDIA_KIND.VIDEO);
      return;
    }

    const connBtn = ev.target.closest('[data-connect-peer]');
    if (connBtn) {
      ev.stopPropagation();
      connectWithPeerTx(connBtn.getAttribute('data-connect-peer'));
      return;
    }

    const accBtn = ev.target.closest('[data-accept-handshake]');
    if (accBtn) {
      ev.stopPropagation();
      acceptPeerHandshakeTx(accBtn.getAttribute('data-accept-handshake'));
      return;
    }

    const remMem = ev.target.closest('[data-remove-member]');
    if (remMem) {
      ev.stopPropagation();
      removeMemberFromActiveChannelTx(remMem.getAttribute('data-remove-member'));
      return;
    }

    const preChip = ev.target.closest('[data-toggle-prespeaker]');
    if (preChip) {
      const pid = preChip.getAttribute('data-toggle-prespeaker');
      if (preSelectedFellowSpeakers.has(pid)) preSelectedFellowSpeakers.delete(pid);
      else preSelectedFellowSpeakers.add(pid);
      renderBroadcastPreSpeakerChips();
      return;
    }

    const watchBtn = ev.target.closest('[data-watch-stream]');
    if (watchBtn) {
      joinLiveBroadcastTx(Number(watchBtn.getAttribute('data-watch-stream')));
      return;
    }

    const promBtn = ev.target.closest('[data-promote-speaker]');
    if (promBtn) {
      setBroadcastFellowSpeakerRoleTx(promBtn.getAttribute('data-promote-speaker'), true);
      return;
    }

    const demBtn = ev.target.closest('[data-demote-speaker]');
    if (demBtn) {
      setBroadcastFellowSpeakerRoleTx(demBtn.getAttribute('data-demote-speaker'), false);
    }
  });

  // Group & DM Buttons
  document.getElementById('btnNetworkNewGroup')?.addEventListener('click', () => openCreateGroupOrDmModal({ groupMode: true }));
  document.getElementById('btnCreateGroupOpen')?.addEventListener('click', () => openCreateGroupOrDmModal({ groupMode: true }));
  document.getElementById('btnNewDmOpen')?.addEventListener('click', () => openCreateGroupOrDmModal({ groupMode: false }));
  document.getElementById('inpDmSearch')?.addEventListener('input', (ev) => {
    dmSearchQuery = ev.target.value || '';
    renderDmsSidebar();
  });

  document.getElementById('btnAddGroupChannel')?.addEventListener('click', () => openSubModal('topic'));
  document.getElementById('btnHdrAddChannel')?.addEventListener('click', () => openSubModal('topic'));
  document.getElementById('btnInviteGroupMember')?.addEventListener('click', () => openSubModal('invite'));
  document.getElementById('btnHdrInviteMember')?.addEventListener('click', () => openSubModal('invite'));
  document.getElementById('btnLeaveGroup')?.addEventListener('click', leaveActiveGroupTx);

  document.getElementById('messageComposerForm')?.addEventListener('submit', handleMessageSend);

  // Built-In Header Call Triggers (1:1 DM & Communications Group)
  document.getElementById('btnDmAudioCall')?.addEventListener('click', () => {
    const peer = getActiveDmPeerAddress();
    if (peer) startDirectCallTx(peer, RTC_MEDIA_KIND.VOICE);
  });
  document.getElementById('btnDmVideoCall')?.addEventListener('click', () => {
    const peer = getActiveDmPeerAddress();
    if (peer) startDirectCallTx(peer, RTC_MEDIA_KIND.VIDEO);
  });
  document.getElementById('btnGroupAudioCall')?.addEventListener('click', () => startOrJoinGroupCallTx(RTC_MEDIA_KIND.VOICE));
  document.getElementById('btnGroupVideoCall')?.addEventListener('click', () => startOrJoinGroupCallTx(RTC_MEDIA_KIND.VIDEO));

  // Unified Inline Call Controls (Mic, Camera, Screen/Window Share, Expand, End)
  document.getElementById('btnToggleCallExpand')?.addEventListener('click', () => {
    callExpanded = !callExpanded;
    syncInlineCallStageVisibility();
  });
  document.getElementById('btnUnmuteInlineCall')?.addEventListener('click', () => {
    const rv = document.getElementById('remoteVideo');
    if (rv) {
      rv._slxAutoplayMuted = false;
      rv.muted = false;
      rv.play().catch(() => {});
    }
    document.getElementById('btnUnmuteInlineCall').style.display = 'none';
  });
  document.getElementById('btnCallMic')?.addEventListener('click', () => {
    const mode = getActiveInlineCallMode();
    if (mode === 'direct' && localStream) {
      micMuted = !micMuted;
      for (const tr of localStream.getAudioTracks()) tr.enabled = !micMuted;
      syncInlineCallControls();
    } else if (mode === 'group' && channelStream) {
      chanMicMuted = !chanMicMuted;
      for (const tr of channelStream.getAudioTracks()) tr.enabled = !chanMicMuted;
      syncInlineCallControls();
      const actor = getActiveActor();
      rtcClient
        .updateChannelMedia({
          wallet: actor.wallet,
          channelId: joinedChannelId,
          peerIdentity: actor.identityAddr || actor.eoa,
          mediaFlags: computeGroupMediaFlags(),
        })
        .catch(() => {});
    }
  });
  document.getElementById('btnCallCam')?.addEventListener('click', () => {
    const mode = getActiveInlineCallMode();
    if (mode === 'direct') toggleDirectCamera();
    else if (mode === 'group') toggleGroupCamera();
  });
  document.getElementById('btnCallScreen')?.addEventListener('click', () => {
    const mode = getActiveInlineCallMode();
    if (mode === 'direct') toggleDirectScreenShare();
    else if (mode === 'group') toggleGroupScreenShare();
  });
  document.getElementById('btnCallSelfTest')?.addEventListener('click', runLoopbackSelfTest);
  document.getElementById('btnRunLoopbackTest')?.addEventListener('click', runLoopbackSelfTest);
  document.getElementById('btnCallEnd')?.addEventListener('click', () => {
    const mode = getActiveInlineCallMode();
    if (mode === 'direct') hangupDirectCallTx();
    else if (mode === 'group') leaveGroupCallTx();
  });

  // Incoming Call Banner
  document.getElementById('btnAcceptVideo')?.addEventListener('click', () => acceptIncomingCallTx(RTC_MEDIA_KIND.VIDEO));
  document.getElementById('btnAcceptVoice')?.addEventListener('click', () => acceptIncomingCallTx(RTC_MEDIA_KIND.VOICE));
  document.getElementById('btnDeclineCall')?.addEventListener('click', declineIncomingCallTx);

  // Live Broadcast Controls
  document.getElementById('btnStartBroadcast')?.addEventListener('click', startLiveBroadcastTx);
  document.getElementById('btnRefreshBroadcasts')?.addEventListener('click', syncState);
  document.getElementById('btnHostAddSpeaker')?.addEventListener('click', () => {
    const target = document.getElementById('selAddFellowSpeaker')?.value;
    if (target) setBroadcastFellowSpeakerRoleTx(target, true);
  });
  document.getElementById('btnBcastMic')?.addEventListener('click', () => {
    if (!bcastMediaStream || !amIBroadcastSpeaker()) return;
    bcastMicMuted = !bcastMicMuted;
    for (const tr of bcastMediaStream.getAudioTracks()) tr.enabled = !bcastMicMuted;
    syncBroadcastControls();
  });
  document.getElementById('btnBcastCam')?.addEventListener('click', toggleBroadcastCamera);
  document.getElementById('btnBcastScreen')?.addEventListener('click', toggleBroadcastScreenShare);
  document.getElementById('btnBcastRaiseHand')?.addEventListener('click', toggleRaiseHandTx);
  document.getElementById('btnBcastLeaveOrEnd')?.addEventListener('click', () => leaveOrEndBroadcastTx());
  document.getElementById('btnUnmuteBroadcast')?.addEventListener('click', () => {
    document.querySelectorAll('#broadcastStageGrid video').forEach((v) => {
      v._slxAutoplayMuted = false;
      v.muted = false;
      v.play().catch(() => {});
    });
    document.getElementById('btnUnmuteBroadcast').style.display = 'none';
  });

  // Modals & Device Forms
  document.getElementById('inpModalPeerFilter')?.addEventListener('input', renderCreateModalChecklist);
  document.getElementById('modalPeersChecklist')?.addEventListener('change', (ev) => {
    const chk = ev.target.closest('[data-chk-peer]');
    if (!chk) return;
    const id = chk.getAttribute('data-chk-peer');
    if (!createModalGroupMode) modalCheckedPeers.clear();
    if (chk.checked) modalCheckedPeers.add(id);
    else modalCheckedPeers.delete(id);
    document.getElementById('lblSelectedPeersCnt').textContent = String(modalCheckedPeers.size);
  });
  document.getElementById('formCreateEciesChannel')?.addEventListener('submit', handleCreateGroupOrDmSubmit);
  document.getElementById('formTopicOrInvite')?.addEventListener('submit', handleSubModalSubmit);

  document.getElementById('btnPublishPresence')?.addEventListener('click', publishPresenceTx);
  document.getElementById('btnEnableSimFromBanner')?.addEventListener('click', () => {
    const chk = document.getElementById('chkForceSynthetic');
    if (chk) chk.checked = true;
    document.getElementById('insecureOriginBanner').style.display = 'none';
    setStatus('Simulated camera & window sharing enabled.');
  });

  const savedIce = localStorage.getItem(CUSTOM_ICE_STORAGE_KEY) || '';
  const iceInp = document.getElementById('inpCustomIceServers');
  if (iceInp) {
    iceInp.value = savedIce;
    iceInp.addEventListener('change', () => localStorage.setItem(CUSTOM_ICE_STORAGE_KEY, iceInp.value.trim()));
  }

  await populateMediaDevices();
  const resolvedHub = await rtcClient.resolveHubAddress().catch(() => hubAddr);
  await selectHub(resolvedHub || hubAddr);
  unifiedHdrRef?.refresh?.();

  mountHfsRegistryDropdown({
    mountContainer: unifiedHdrRef?.contextSlot,
    wallet: browserWallet,
    typeName: 'WEBRTC_SIGNAL',
    rpcUrlFn: () => rpcUrl,
    getCurrentPrimaryAddr: () => hubAddr || '',
    onSelectInstance: async (inst) => {
      await selectHub(inst.primaryAddr);
      unifiedHdrRef?.refresh?.();
    },
  });
}

boot();
