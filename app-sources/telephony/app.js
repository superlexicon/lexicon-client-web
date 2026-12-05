/**
 * LexiComm v4.0 — Unified Social Network, E2EE Messenger, Discord Groups & WebRTC Calls
 * (`app-sources/telephony/app.js`)
 *
 * Consolidates SuperLexicon's entire social & peer-to-peer communications stack into a single
 * sovereign application while strictly preserving end-to-end encryption:
 *  1. Facebook-Style Social Network (`SocialCharter`, `SocialRelationships`, `SocialFeed`, `SocialEvents`):
 *     - Public & Friends-Only News Feed posts, Likes, Endorsements, and inline Comments
 *     - Mutual Friend / Connection handshakes (`SLX_RF_ENC_V1`) & Civic Vouching
 *     - Groups Hub to form & discover multi-topic encrypted communities
 *     - Community Events & Meetups with on-chain check-ins
 *     - Built-in RF Proximity Radar (`<=500m` local RF discovery & `5 km` Subnet presence)
 *  2. 1:1 Peer-to-Peer E2EE Direct Messages (`SlxEciesChannelClient` -> `messaging.wasm` v2):
 *     - `SLX_ECIES_PK_ROSTER_V1` canonical 2-peer deduplication, `secp256k1` ECDH wrapped 256-bit
 *       `AES-256-GCM` keys, and `SLX_ECIES_MSG_AAD_V1` AEAD binding.
 *  3. Discord-Style Peer-to-Group Multi-Topic E2EE Servers (`3..16` members):
 *     - `#topic` text channels, rolling `Epoch #N` forward-secret keys (`rotateChannelKey`),
 *       atomic invite/remove rekeying, and post-leave `rotateAndPostTopicMessage`.
 *  4. 1:1 Audio/Video Calls, Persistent 24/7 Discord Voice/Video Lounges & Live Broadcast Stage
 *     (`WebRtcSignalClient` -> `webrtc_signal.wasm` v2: `secp256k1 ECDH + Gzip` SDP/ICE + `DTLS-SRTP`).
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
  slxFetchSubnetRoutes,
  slxSendCrossSubnetEnvelope,
  slxGetCrossSubnetEnvelopes,
  slxWaitForReceipt,
  getDefaultNodeWsUrl,
  shortAddr,
  shortHex,
  ZERO_ADDR,
  ZERO_BYTES32,
  readOnChainIdentityNickname,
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
const DEFAULT_ECIES_MESSAGING_ADDR = '0x9e597017b22eea6e6232485231b30028ed75ae4d';
const DEFAULT_WEBRTC_SIGNAL_HUB = '0x67bc5fd9e094ff50c85579f9172506ea25ba64e6';
const DEFAULT_SOCIAL_SUITE = {
  charter: '0xa85293dda556fe3469df584a567adbfa33202759',
  relationships: '0x51f010e25d997862fe767e437ce707ad8993cccb',
  feed: '0xdfec632d03590fe9c617e29baa9028e8a82c5761',
  events: '0x591198d13e04bdc38cf040ef1a0bcd3a541cee03',
};

const TIER_LABELS = {
  1: '👋 Neighbor',
  2: '🤝 Connected Friend',
  3: '💎 Close Circle',
};

const DEMO_PERSONAS = [
  {
    slot: 0,
    nick: 'Commander Lin',
    handle: '@cmdr.lin',
    role: 'SG Subnet 1 • Mesh Lead',
    homeSubnet: '00000001',
    identityAddr: '0x130692bf42add351bc4f68fd4abb3a25344eb37f',
    priv: '0x883d233912b567271acd8286c09b6303362b7b663ef7878d09b9a0ff1ce7f318'.replace('09b9', '0989'),
  },
  {
    slot: 1,
    nick: 'Dr. Lyra Vance',
    handle: '@lyra.zk',
    role: 'Cryptography & ZK Lead',
    homeSubnet: '00000001',
    identityAddr: '0xe43cd161e0ee58c14316a895c754410cebee2fb6',
    priv: '0x41e65eaab416cf331fbb013f2aa7132adbffb07c4d5d284790e7316c2ed99fa4',
  },
  {
    slot: 2,
    nick: 'Marcus Tan',
    handle: '@marcus.rf',
    role: 'Sub-GHz RF Systems Eng',
    homeSubnet: '00000001',
    identityAddr: '0x0d9af58cd6f45765ce9d9e8673bbc206883d9a88',
    priv: '0xc1ce4753fd89f0393434bf43436dbb2c3032476882701498328ab7ab1f6299ed',
  },
  {
    slot: 3,
    nick: 'Priya Nair',
    handle: '@priya.wasm',
    role: 'Wasmtime Runtime Eng',
    homeSubnet: '00000001',
    identityAddr: '0xca280a176468911fea429486123246ed55feffe6',
    priv: '0xd86c744f5d759522c032c2280fe6cfb346593d502a677b717048a61360796623',
  },
  {
    slot: 4,
    nick: 'Ops Lead Rook',
    handle: '@rook.ops',
    role: 'Mesh Validator Ops',
    homeSubnet: '00000001',
    identityAddr: '0xf0e71ab5a9a39663f23e7ef09f3efafaef2928a5',
    priv: '0x9f3bceca6a22d52e1168671f399ca4aa160e3aaf62268e4d470f77ed192c6699',
  },
];

// Zero fake foreign subnet personas — all mapped sectors & nodes come from live telemetry + on-chain SubnetRegistry claims
const CROSS_SUBNET_CONNECTIONS = [];

// ============================================================================
// Social Suite Binary Decoders & Extra Calldata Helpers
// ============================================================================

function tailBytesPad(input) {
  const raw = input instanceof Uint8Array ? input : utf8ToBytes(String(input || ''));
  const pad = (32 - (raw.length % 32)) % 32;
  return concatBytes(wordU64(raw.length), raw, new Uint8Array(pad));
}

const SocialExtraAbi = {
  vouchNeighbor(subjectIdAddr) {
    return bytesToHex(concatBytes(selectorBytes('vouchNeighbor(address)'), wordAddress(subjectIdAddr)));
  },
  commentPost(postId, textStr) {
    return bytesToHex(
      concatBytes(selectorBytes('commentPost(uint64,bytes)'), wordU64(postId), wordU64(0x40), tailBytesPad(textStr))
    );
  },
  createEvent(venueX, venueY, startBlk, endBlk, vis, metaStr) {
    return bytesToHex(
      concatBytes(
        selectorBytes('createEvent(uint64,uint64,uint64,uint64,uint64,bytes)'),
        wordU64(venueX),
        wordU64(venueY),
        wordU64(startBlk),
        wordU64(endBlk),
        wordU64(vis),
        wordU64(0xc0),
        tailBytesPad(metaStr)
      )
    );
  },
  checkInEvent(eventId) {
    return bytesToHex(concatBytes(selectorBytes('checkInEvent(uint64)'), wordU64(eventId)));
  },
  getEventsSnapshot() {
    return bytesToHex(selectorBytes('getEventsSnapshot()'));
  },
};

function parseMsgEntriesLE(b, startPos, count) {
  let pos = startPos;
  const list = [];
  for (let i = 0; i < count; i++) {
    if (pos + 30 > b.length) break;
    const block = Number(readU64LEBig(b, pos));
    const authorAddr = bytesToHex(b.slice(pos + 8, pos + 28)).toLowerCase();
    const len = readU16LE(b, pos + 28);
    pos += 30;
    if (pos + len > b.length) break;
    const text = bytesToUtf8(b.slice(pos, pos + len));
    pos += len;
    list.push({ block, authorAddr, text });
  }
  return { list, nextPos: pos };
}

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
    const [name = 'Citizen', handle = '@member', role = 'Subnet Member', device = 'Radio Node'] =
      metaStr.split('|');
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
      device,
    });
  }
  return { subnetRadiusM, rfRangeM, centerX, centerY, currentBlock, members };
}

function decodeFeedSnapshot(hex) {
  if (!hex || hex === '0x') return { totalPosts: 0, posts: [] };
  const b = hexToBytes(hex);
  if (b.length < 8) return { totalPosts: 0, posts: [] };
  const count = readU32LE(b, 0);
  const totalPosts = readU32LE(b, 4);
  let pos = 8;
  const posts = [];
  for (let i = 0; i < count; i++) {
    if (pos + 34 > b.length) break;
    const postId = readU32LE(b, pos);
    const authorUid = b[pos + 4];
    const visibility = b[pos + 5];
    const cmtCnt = b[pos + 6];
    const createdBlock = Number(readU64LEBig(b, pos + 8));
    const likedByMask = readU64LEBig(b, pos + 16);
    const endorsedByMask = readU64LEBig(b, pos + 24);
    const clen = readU16LE(b, pos + 32);
    pos += 34;
    if (pos + clen > b.length) break;
    const content = bytesToUtf8(b.slice(pos, pos + clen));
    pos += clen;
    const parsedCmts = parseMsgEntriesLE(b, pos, cmtCnt);
    pos = parsedCmts.nextPos;
    posts.push({
      postId,
      authorUid,
      visibility,
      createdBlock,
      likedByMask,
      endorsedByMask,
      content,
      comments: parsedCmts.list.slice().reverse(),
    });
  }
  return { totalPosts, posts };
}

function decodeEventsSnapshot(hex) {
  if (!hex || hex === '0x') return { totalEvents: 0, events: [] };
  const b = hexToBytes(hex);
  if (b.length < 8) return { totalEvents: 0, events: [] };
  const count = readU32LE(b, 0);
  const totalEvents = readU32LE(b, 4);
  let pos = 8;
  const events = [];
  for (let i = 0; i < count; i++) {
    if (pos + 46 > b.length) break;
    const eventId = readU32LE(b, pos);
    const hostUid = b[pos + 4];
    const visibility = b[pos + 5];
    const chatCnt = b[pos + 6];
    const venueX = readU16LE(b, pos + 8);
    const venueY = readU16LE(b, pos + 10);
    const startBlock = Number(readU64LEBig(b, pos + 12));
    const endBlock = Number(readU64LEBig(b, pos + 20));
    const rsvpMask = readU64LEBig(b, pos + 28);
    const attendedMask = readU64LEBig(b, pos + 36);
    const mlen = readU16LE(b, pos + 44);
    pos += 46;
    if (pos + mlen > b.length) break;
    const metaStr = bytesToUtf8(b.slice(pos, pos + mlen));
    pos += mlen;
    const [title = 'Meetup', venueName = 'Subnet Hub', desc = ''] = metaStr.split('|');
    const parsedChats = parseMsgEntriesLE(b, pos, chatCnt);
    pos = parsedChats.nextPos;
    events.push({
      eventId,
      hostUid,
      visibility,
      venueX,
      venueY,
      startBlock,
      endBlock,
      rsvpMask,
      attendedMask,
      title,
      venueName,
      desc,
    });
  }
  return { totalEvents, events };
}

function popcountBig(mask) {
  let n = BigInt(mask || 0n);
  let c = 0;
  while (n > 0n) {
    c += Number(n & 1n);
    n >>= 1n;
  }
  return c;
}

function distMeters(x1, y1, x2, y2) {
  return Math.hypot((x1 || 0) - (x2 || 0), (y1 || 0) - (y2 || 0));
}

// ============================================================================
// Core Clients & Application State
// ============================================================================

const browserWallet = new SlxWalletManager();
const demoWallets = new Map();
const rpcUrl = getDefaultNodeWsUrl();

let messagingAddr = DEFAULT_ECIES_MESSAGING_ADDR;
let hubAddr = DEFAULT_WEBRTC_SIGNAL_HUB;
let socialSuite = { ...DEFAULT_SOCIAL_SUITE };

const eciesClient = new SlxEciesChannelClient({
  rpcUrlFn: () => rpcUrl,
  defaultMessagingAddr: messagingAddr,
});
const rtcClient = new WebRtcSignalClient({ rpcUrl, hubAddr });
const ringtone = createCallRingtoneController();
const nickCache = new Map();

for (const p of DEMO_PERSONAS) {
  nickCache.set(p.identityAddr.toLowerCase(), p.nick);
}
for (const c of CROSS_SUBNET_CONNECTIONS) {
  nickCache.set(c.identityAddr.toLowerCase(), c.nick);
}

let activePersonaKey = 'wallet';
let unifiedHdrRef = null;

// Navigation State:
// activeRailMode: 'map' | 'social' | 'dms' | 'server' | 'broadcast'
let activeRailMode = 'map';
// activeSocialTab: 'feed' | 'connections' | 'groups' | 'events'
let activeSocialTab = 'feed';
let selectedServerId = '';
let activeConv = null;
let activeConvDetails = null;
let initialSelectionDone = false;
let pendingDeepLinkDm = '';
let pendingDeepLinkServer = '';
let pendingDeepLinkView = '';
let subModalMode = 'topic';
const modalCheckedPeers = new Set();

// Live FLRC RF Subnet Coverage & Mobile Repeater Discovery State
let ownHomeSubnetId = 'af5c3bc3';
let liveRouteTable = [];
let roamingTelemetry = null;
let deliveredCrossEnvelopes = [];
let mapFilterMode = 'all'; // 'all' | 'friends' | 'nearby'
let mapSearchQuery = '';
let mapShowTerrain = true;
let mapShowClutter = true;
let mapShowRepeaterPlanner = false;
let mapCam = { lat: 1.3034, lon: 103.9134, zoom: 13.7 };
let mapCamInitialized = false;
let lastAutoFitSubnetCount = 0;
let mapFlyAnim = null;
let mapHoverGeo = null;
let mapDragging = false;
let mapDragStart = { x: 0, y: 0, startMercX: 0, startMercY: 0, z: 13.7, moved: false };
let mapPinchStartDist = 0;
let mapPinchStartZoom = 13.7;
let selectedMapEntity = null; // { kind: 'subnet' | 'peer' | 'planned_repeater', id: string }
let hoveredMapEntity = null;
let mapHitRegions = [];
let mapAnimRaf = 0;

// Social & RF Radar State
let charterState = null;
let relState = { edges: [], handshakes: [] };
let feedState = { totalPosts: 0, posts: [] };
let eventsState = { totalEvents: 0, events: [] };
let localDraftPos = null; // { xM, yM } while dragging radar
let radarDragging = false;

// E2EE Channels & Peer Directory State
let myEciesChannels = [];
let directoryProfiles = [];
let mergedPeers = [];
let peerSearchQuery = '';

// WebRTC Hub State
let hubOverview = null;
let recentCalls = [];
let channelsList = [];
let broadcastsList = [];
let stopWatcher = null;
let stopMsgWatcher = null;
let stopSocialWatcher = null;
let reactivePollTimer = null;
let syncInFlight = false;
let syncQueued = false;
let callSetupBusy = false;
let autoPublishedOnce = false;

// Stage Drawer State
let activeStageTab = 'direct';
let stageDrawerOpen = false;
let stageDrawerFull = false;

// 1:1 Direct Call State
let localStream = null;
let previewOnly = false;
let activeCallId = 0;
let activeCallMeta = null;
let activePeerDisplayName = '';
let peerSession = null;
let loopbackHandle = null;
let appliedCallerIceBatches = 0;
let appliedCalleeIceBatches = 0;
let answerApplied = false;
let micMuted = false;
let camMuted = false;
let callConnectedAt = 0;
let statsInterval = null;
let ringingCallMeta = null;
const dismissedCallIds = new Set();

// Discord Persistent Voice/Video Lounge State
let guildFilterAddr = '';
let guildFilterName = '';
let joinedChannelId = 0;
let activeChannelState = null;
let channelStream = null;
let chanMicMuted = false;
let chanDeafened = false;
let chanVideoOn = false;
let chanScreenOn = false;
let channelReconcileBusy = false;
const channelPeers = new Map();
let myChannelAudioMonitor = null;
const speakingPeers = new Set();

// Serverless Broadcast State
let activeBroadcastId = 0;
let activeBroadcastState = null;
let amBroadcastHost = false;
let hostBroadcastStream = null;
let viewerInboundStream = null;
let stageLocalStream = null;
let bcastMicMuted = false;
let handRaised = false;
let bcastReconcileBusy = false;
let upstreamParentId = '';
let upstreamSession = null;
let upstreamLastSeq = 0;
const downstreamChildren = new Map();
const stageMeshPeers = new Map();
const seenBcastChatIds = new Set();

// ============================================================================
// Persona & Sovereign Identity Helpers
// ============================================================================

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
  const nick = idRec?.nickname || (idAddr ? shortAddr(idAddr) : 'Guest Wallet');
  return {
    isDemo: false,
    wallet: browserWallet,
    identityAddr: idAddr,
    eoa,
    nickname: nick,
    handle: '@' + nick.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 14),
    role: 'Sovereign Member',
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

async function ensureActiveIdentity(appLabel = 'LexiComm Social & E2EE') {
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
    role: 'Sovereign Member',
  };
}

async function sendIdentitySocialTx(wallet, identityAddr, targetHfs, innerHex, extraTargets = [], label = 'social') {
  const priv = wallet.keypair?.privateKey;
  if (!priv) throw new Error('Missing wallet private key');
  const outer = SlxSocialAbi.execViaIdentity(targetHfs, innerHex);
  const uniqExtra = Array.from(
    new Set(
      [
        socialSuite.charter,
        socialSuite.relationships,
        socialSuite.feed,
        socialSuite.events,
        messagingAddr,
        targetHfs,
        ...extraTargets,
      ]
        .filter(Boolean)
        .map((x) => x.toLowerCase())
    )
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
      throw new Error(`Transaction reverted (${label}: ${shortHex(sent.txHash, 8, 6)})`);
    }
    return { txHash: sent.txHash, receipt };
  } finally {
    eciesClient._nonceQueue.release(sent.senderAddr, sent.nonce);
  }
}

async function ensureSocialCharterMember(actorInfo) {
  const myLow = actorInfo.identityAddr.toLowerCase();
  const existing = (charterState?.members || []).find((m) => m.identityAddr === myLow);
  if (existing && existing.isActive) return existing;

  const cx = localDraftPos?.xM ?? charterState?.centerX ?? 1500;
  const cy = localDraftPos?.yM ?? charterState?.centerY ?? 1500;
  const meta = `${actorInfo.nickname}|${actorInfo.handle || '@member'}|${actorInfo.role || 'Subnet Member'}|LexiComm`;
  await sendIdentitySocialTx(
    actorInfo.wallet,
    myLow,
    socialSuite.charter,
    SlxSocialAbi.registerProfile(cx, cy, meta),
    [],
    'registerSocialProfile'
  );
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
  const words = String(label || '')
    .replace(/^[@#]+/, '')
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  const clean = String(label || '').replace(/[^A-Za-z0-9]/g, '');
  return (clean.slice(0, 2) || 'LX').toUpperCase();
}

function setStatus(msg, isErr = false) {
  const el = document.getElementById('txStatusMsg');
  if (!el) return;
  el.textContent = msg || '';
  el.style.color = isErr ? '#fb7185' : '#38bdf8';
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
  const inp = document.getElementById('inpCustomIceServers');
  const spec = inp ? inp.value.trim() : '';
  return buildRtcIceServers(spec);
}

function resolveCachedLabelSync(addr) {
  const low = String(addr || '').toLowerCase();
  if (!low || low === ZERO_ADDR) return 'Unknown';
  const demo = DEMO_PERSONAS.find((d) => d.identityAddr.toLowerCase() === low);
  if (demo) return demo.nick;
  const prof = directoryProfiles.find((p) => p.identity === low);
  if (prof?.displayLabel) return prof.displayLabel;
  const chMem = (charterState?.members || []).find((m) => m.identityAddr === low);
  if (chMem?.name) return chMem.name;
  if (nickCache.has(low)) return nickCache.get(low);
  return shortAddr(low);
}

async function resolveDisplayName(addr) {
  const low = String(addr || '').toLowerCase();
  if (!low || low === ZERO_ADDR) return 'Unknown';
  const syncHit = resolveCachedLabelSync(low);
  if (syncHit !== shortAddr(low)) return syncHit;
  try {
    const nick = await readOnChainIdentityNickname(rpcUrl, low);
    const label = nick || shortAddr(low);
    nickCache.set(low, label);
    return label;
  } catch {
    return shortAddr(low);
  }
}

async function lookupPeerPub64(identityAddr) {
  const low = String(identityAddr || '').toLowerCase();
  const cached = directoryProfiles.find((p) => p.identity === low);
  if (cached?.pub64) return cached.pub64;
  try {
    const prof = await rtcClient.getPeerProfile(low);
    return prof?.pub64 || null;
  } catch {
    return null;
  }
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
  if (!me || !charterState?.members) return new Map();
  const out = new Map(); // identityAddr -> tier
  for (const m of charterState.members) {
    if (m.uid === me.uid) continue;
    const tier = getRelationshipTierByUid(me.uid, m.uid);
    if (tier > 0) out.set(m.identityAddr, tier);
  }
  return out;
}

const DEFAULT_HOME_RF_LAT = 1.30344;
const DEFAULT_HOME_RF_LON = 103.91335;
const BASE_FLRC_SUBNET_RADIUS_M = 1480;
const DIRECT_P2P_RF_RADIUS_M = 500;
const MAX_FOREIGN_SIGHTING_AGE_MS = 4 * 3600 * 1000; // 4h retention for mobile-repeater sightings
const RETIRED_SUBNET_IDS = new Set(['00000000', '00000001', 'e40af3dd', '6822e8cd', '6eaa3da4']);

function formatAgeShort(ageMs) {
  const sec = Math.max(0, Math.round(Number(ageMs || 0) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${(min / 60).toFixed(1)}h ago`;
}

/**
 * Returns strictly live `flrc` RF subnets:
 *   1. Current Home RF Subnet (`this_subnet` from `slx_roamingStatus`)
 *   2. Additional `flrc` RF subnets whose blocks were heard & carried back by mobile repeaters
 * Explicitly excludes all TCP/IP subnets (`transport !== 'flrc'`) and retired genesis aliases.
 */
function getSubnetCatalog() {
  const thisSub = roamingTelemetry?.this_subnet || null;
  const ownId = String(thisSub?.subnet_id || ownHomeSubnetId || 'af5c3bc3').toLowerCase();
  const homeHfsReg = String(thisSub?.hfs_registry || '').toLowerCase();
  const homeLat =
    Number(thisSub?.lat_e7 || 0) !== 0
      ? Number(thisSub.lat_e7) / 1e7
      : Number(roamingTelemetry?.node_lat_e7 || 0) !== 0
        ? Number(roamingTelemetry.node_lat_e7) / 1e7
        : DEFAULT_HOME_RF_LAT;
  const homeLon =
    Number(thisSub?.lon_e7 || 0) !== 0
      ? Number(thisSub.lon_e7) / 1e7
      : Number(roamingTelemetry?.node_lon_e7 || 0) !== 0
        ? Number(roamingTelemetry.node_lon_e7) / 1e7
        : DEFAULT_HOME_RF_LON;
  const homeHz = Number(thisSub?.last_channel_hz || roamingTelemetry?.tuned_hz || 915_000_000);
  const homeFreqMhz = `${(homeHz / 1_000_000).toFixed(1)} MHz`;
  const homeTip = Number(thisSub?.tip_height || charterState?.currentBlock || 0);
  const homeValCount = Math.max(1, Number(thisSub?.validator_count || 3));
  const homeRssi = Number(roamingTelemetry?.channels?.[0]?.rssi ?? -21);
  const homeContour = computeDirectionalRfContour(homeLat, homeLon, BASE_FLRC_SUBNET_RADIUS_M);

  const bySubnetId = new Map();
  bySubnetId.set(ownId, {
    subnetId: ownId,
    shortCode: 'S1',
    name: thisSub?.name || 'Subnet 1 — 915 MHz FLRC',
    transport: 'flrc',
    channelHz: homeHz,
    freqMhz: homeFreqMhz,
    lat: homeLat,
    lon: homeLon,
    tipHeight: homeTip,
    validatorCount: homeValCount,
    validators: [
      { slot: 1, label: 'Validator #1 (192.168.50.4 • 915.0M FLRC)' },
      { slot: 2, label: 'Validator #2 (192.168.50.91 • 915.0M FLRC)' },
      { slot: 3, label: 'Validator #3 (192.168.50.92 • 915.0M FLRC)' },
    ].slice(0, homeValCount),
    rfRadiusM: BASE_FLRC_SUBNET_RADIUS_M,
    directRfM: DIRECT_P2P_RF_RADIUS_M,
    contour: homeContour,
    isHome: true,
    tier: 0,
    hopCount: 0,
    viaRepeaters: [],
    ageMs: 0,
    minRssiDbm: homeRssi,
    accent: '#34d399',
    etaLabel: '~4s Direct RF',
  });

  // Merge foreign subnets ONLY if `transport === 'flrc'` and freshly heard by a mobile repeater
  const worldSubMap = new Map(
    (roamingTelemetry?.world_map_subnets || []).map((w) => [String(w?.subnet_id || '').toLowerCase(), w])
  );
  let foreignIdx = 2;
  for (const r of liveRouteTable) {
    const sid = String(r?.target_subnet || '').trim().toLowerCase();
    if (!sid || RETIRED_SUBNET_IDS.has(sid) || sid === ownId || bySubnetId.has(sid)) continue;

    const wm = worldSubMap.get(sid) || null;
    const transport = String(r?.transport || wm?.transport || '').trim().toLowerCase();
    // Strictly RF (`flrc`) subnets ONLY — never include TCP subnets!
    if (transport !== 'flrc') continue;

    // Ignore retired genesis aliases of Subnet 1 that share the same HFS Registry or home carrier
    const wmHfs = String(wm?.hfs_registry || '').toLowerCase();
    if (homeHfsReg && wmHfs && wmHfs === homeHfsReg) continue;
    const explicitHz = Number(r?.channel_hz || wm?.last_channel_hz || 0);
    if (explicitHz > 1 && explicitHz === homeHz) continue;

    const ageMs = Number(r?.age_ms ?? Infinity);
    const tipHeight = Number(r?.tip_height || wm?.tip_height || 0);
    const viaRepeaters = Array.isArray(r?.via_repeaters) ? r.via_repeaters.filter(Boolean) : [];
    if (ageMs > MAX_FOREIGN_SIGHTING_AGE_MS || tipHeight <= 0 || viaRepeaters.length === 0) continue;

    const lat = Number(r?.lat_e7 || wm?.detected_lat_e7 || 0) / 1e7;
    const lon = Number(r?.lon_e7 || wm?.detected_lon_e7 || 0) / 1e7;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;

    const hz = explicitHz > 1 ? explicitHz : 923_000_000;
    const freqMhz = `${(hz / 1_000_000).toFixed(1)} MHz`;
    const valCnt = Math.max(1, Number(r?.validator_count || wm?.validator_count || 3));
    const contour = computeDirectionalRfContour(lat, lon, BASE_FLRC_SUBNET_RADIUS_M);
    const code = `S${foreignIdx++}`;
    const s2Hosts = ['192.168.50.93', '192.168.50.94', '192.168.50.95'];

    bySubnetId.set(sid, {
      subnetId: sid,
      shortCode: code,
      name: wm?.name || r?.name || `RF Subnet ${sid}`,
      transport: 'flrc',
      channelHz: hz,
      freqMhz,
      lat,
      lon,
      tipHeight,
      validatorCount: valCnt,
      validators: Array.from({ length: valCnt }, (_, i) => ({
        slot: i + 1,
        label:
          sid === '61e42a33' && s2Hosts[i]
            ? `Validator #${i + 1} (${s2Hosts[i]} • ${freqMhz} FLRC)`
            : `${code} Validator #${i + 1} (${freqMhz} FLRC)`,
      })),
      rfRadiusM: BASE_FLRC_SUBNET_RADIUS_M,
      directRfM: DIRECT_P2P_RF_RADIUS_M,
      contour,
      isHome: false,
      tier: Number(r?.tier || 3),
      hopCount: Math.max(1, Number(r?.hop_count || 1)),
      viaRepeaters,
      ageMs,
      minRssiDbm: Number(r?.min_rssi_dbm ?? -75),
      accent: '#fbbf24',
      etaLabel: `Heard ${formatAgeShort(ageMs)} via Mobile Repeater`,
    });
  }

  return bySubnetId;
}

function assignPeerHomeSubnet(_identityAddr, _memberObj, ownId) {
  return ownId;
}

function formatRouteBadgeInfo(routeSub) {
  if (!routeSub || routeSub.tier === 0) {
    return {
      tier: 0,
      shortPill: '🟢 Same Subnet',
      detail: `${routeSub?.name || 'Subnet 1'} • 0 Hops • ~4s`,
      cls: 'tier-0',
    };
  }
  if (routeSub.tier === 3) {
    const mule = routeSub.viaRepeaters[0] || 'Car Roamer';
    return {
      tier: 3,
      shortPill: `🚗 via ${mule}`,
      detail: `${routeSub.name} (${routeSub.freqMhz}) • Store-Carry Mule`,
      cls: 'tier-3',
    };
  }
  const via = routeSub.viaRepeaters.join(' → ') || 'Repeater';
  return {
    tier: routeSub.tier,
    shortPill: `🔵 ${routeSub.hopCount} Hop${routeSub.hopCount > 1 ? 's' : ''} (${via})`,
    detail: `${routeSub.name} (${routeSub.freqMhz}) • via ${via} • ${routeSub.minRssiDbm} dBm`,
    cls: `tier-${routeSub.tier}`,
  };
}

function rebuildMergedPeers() {
  const map = new Map();
  const friendMap = getConnectedFriendIds();
  const myPos = getMyCoordinates();
  const rfRange = charterState?.rfRangeM || 500;
  const ownId = String(ownHomeSubnetId || '00000001').toLowerCase();
  const catalog = getSubnetCatalog();

  for (const p of DEMO_PERSONAS) {
    const id = p.identityAddr.toLowerCase();
    const homeSubnet = !p.homeSubnet || p.homeSubnet === '00000001' ? ownId : p.homeSubnet;
    const subInfo = catalog.get(homeSubnet) || catalog.get(ownId);
    map.set(id, {
      identity: id,
      displayLabel: p.nick,
      handle: p.handle,
      subLabel: p.role,
      homeSubnet,
      subnetInfo: subInfo,
      routeBadge: formatRouteBadgeInfo(subInfo),
      availability: RTC_AVAILABILITY.ONLINE,
      hasE2eeKey: true,
      friendTier: friendMap.get(id) || (p.slot > 0 ? 2 : 0),
      distanceM: null,
      inRfRange: false,
      trustScore: 80,
    });
  }
  for (const c of CROSS_SUBNET_CONNECTIONS) {
    const id = c.identityAddr.toLowerCase();
    const subInfo = catalog.get(c.homeSubnet) || catalog.get(ownId);
    map.set(id, {
      identity: id,
      displayLabel: c.nick,
      handle: c.handle,
      subLabel: c.role,
      homeSubnet: c.homeSubnet,
      subnetInfo: subInfo,
      routeBadge: formatRouteBadgeInfo(subInfo),
      availability: RTC_AVAILABILITY.ONLINE,
      hasE2eeKey: true,
      friendTier: c.defaultTier,
      distanceM: null,
      inRfRange: false,
      trustScore: c.trustScore,
    });
  }
  for (const m of charterState?.members || []) {
    const id = String(m.identityAddr || '').toLowerCase();
    if (!id || id === ZERO_ADDR) continue;
    const prev = map.get(id);
    const homeSubnet = assignPeerHomeSubnet(id, m, ownId);
    const subInfo = catalog.get(homeSubnet) || catalog.get(ownId);
    const isLocalSub = homeSubnet === ownId;
    const d = isLocalSub ? Math.round(distMeters(myPos.xM, myPos.yM, m.xM, m.yM)) : null;
    map.set(id, {
      identity: id,
      uid: m.uid,
      displayLabel: prev?.displayLabel || m.name || shortAddr(id),
      handle: m.handle || prev?.handle || '@member',
      subLabel: m.role || prev?.subLabel || 'Subnet Member',
      homeSubnet,
      subnetInfo: subInfo,
      routeBadge: formatRouteBadgeInfo(subInfo),
      availability: prev?.availability ?? (m.isActive ? RTC_AVAILABILITY.ONLINE : RTC_AVAILABILITY.OFFLINE),
      hasE2eeKey: true,
      friendTier: friendMap.get(id) || prev?.friendTier || 0,
      distanceM: d,
      inRfRange: isLocalSub && d !== null && d <= rfRange,
      trustScore: m.trustScore,
      xM: m.xM,
      yM: m.yM,
    });
  }
  for (const p of directoryProfiles) {
    const id = String(p.identity || '').toLowerCase();
    if (!id || id === ZERO_ADDR) continue;
    const prev = map.get(id);
    const homeSubnet = prev?.homeSubnet || ownId;
    const subInfo = catalog.get(homeSubnet) || catalog.get(ownId);
    map.set(id, {
      ...(prev || {}),
      identity: id,
      homeSubnet,
      subnetInfo: subInfo,
      routeBadge: formatRouteBadgeInfo(subInfo),
      displayLabel: p.displayLabel || prev?.displayLabel || shortAddr(id),
      subLabel: p.stunHint || prev?.subLabel || 'WebRTC Published',
      availability: p.availability ?? prev?.availability ?? RTC_AVAILABILITY.ONLINE,
      hasE2eeKey: Boolean(p.hasE2eeKey || prev?.hasE2eeKey),
      friendTier: friendMap.get(id) || prev?.friendTier || 0,
    });
  }

  mergedPeers = [...map.values()].sort((a, b) => {
    if ((b.friendTier || 0) !== (a.friendTier || 0)) return (b.friendTier || 0) - (a.friendTier || 0);
    if ((a.subnetInfo?.tier ?? 9) !== (b.subnetInfo?.tier ?? 9)) {
      return (a.subnetInfo?.tier ?? 9) - (b.subnetInfo?.tier ?? 9);
    }
    if (Boolean(b.inRfRange) !== Boolean(a.inRfRange)) return b.inRfRange ? 1 : -1;
    return String(a.displayLabel).localeCompare(String(b.displayLabel));
  });
}

function appendChatBubble({ sender, text, mine = false, ts = Date.now() }) {
  const box = document.getElementById('chatMessages');
  if (!box) return;
  const empty = box.querySelector('.lc-empty-sm');
  if (empty) empty.remove();

  const timeStr = new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const div = document.createElement('div');
  div.className = `lc-chat-msg${mine ? ' mine' : ''}`;
  div.innerHTML = `<div class="lc-chat-meta mono">${esc(sender)} • ${esc(timeStr)}</div><div>${esc(text)}</div>`;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

function updateInspector({
  rosterHash,
  keyEpochLabel,
  envelopeLabel,
  cipherLabel,
  callerFp,
  calleeFp,
  mitmStatus,
  mitmOk = true,
} = {}) {
  const msgEl = document.getElementById('insMsgHfsAddr');
  if (msgEl) msgEl.textContent = shortAddr(messagingAddr);
  const chEl = document.getElementById('insCharterAddr');
  if (chEl) chEl.textContent = shortAddr(socialSuite.charter);
  const hubEl = document.getElementById('insHubAddr');
  if (hubEl) hubEl.textContent = shortAddr(hubAddr);

  if (rosterHash !== undefined) document.getElementById('insRosterHash').textContent = rosterHash;
  if (keyEpochLabel !== undefined) document.getElementById('insKeyEpoch').textContent = keyEpochLabel;
  if (envelopeLabel !== undefined) document.getElementById('insEnvelopeSize').textContent = envelopeLabel;
  if (cipherLabel !== undefined) document.getElementById('insCipherMode').textContent = cipherLabel;
  if (callerFp !== undefined) {
    document.getElementById('insCallerFp').textContent =
      callerFp && callerFp !== ZERO_BYTES32 ? shortHex(callerFp, 8, 6) : '—';
  }
  if (calleeFp !== undefined) {
    document.getElementById('insCalleeFp').textContent =
      calleeFp && calleeFp !== ZERO_BYTES32 ? shortHex(calleeFp, 8, 6) : '—';
  }
  if (mitmStatus !== undefined) {
    const mEl = document.getElementById('insMitmStatus');
    mEl.textContent = mitmStatus;
    mEl.style.color = mitmOk ? '#6ee7b7' : '#fb7185';
  }
}

function checkSecureOriginBanner() {
  const banner = document.getElementById('insecureOriginBanner');
  if (!banner) return;
  const insecure =
    typeof window !== 'undefined' &&
    (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia);
  if (insecure) {
    document.getElementById('insecureOriginText').textContent = window.location.origin;
    banner.style.display = 'flex';
  } else {
    banner.style.display = 'none';
  }
}

function preBlessVideoElement(domId = 'remoteVideo') {
  const v = document.getElementById(domId);
  if (!v) return;
  v._slxAutoplayMuted = false;
  v.playsInline = true;
  v.setAttribute('playsinline', '');
  v.setAttribute('webkit-playsinline', '');
  v.muted = false;
  try {
    const p = v.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}

async function populateMediaDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const vSel = document.getElementById('selVideoDevice');
    const aSel = document.getElementById('selAudioDevice');
    const cams = devices.filter((d) => d.kind === 'videoinput');
    const mics = devices.filter((d) => d.kind === 'audioinput');
    if (cams.length > 0 && vSel) {
      const prev = vSel.value;
      vSel.innerHTML =
        `<option value="">📷 Default Camera</option>` +
        cams.map((c, i) => `<option value="${esc(c.deviceId)}">📷 ${esc(c.label || `Camera #${i + 1}`)}</option>`).join('');
      vSel.value = prev;
    }
    if (mics.length > 0 && aSel) {
      const prev = aSel.value;
      aSel.innerHTML =
        `<option value="">🎙️ Default Microphone</option>` +
        mics.map((m, i) => `<option value="${esc(m.deviceId)}">🎙️ ${esc(m.label || `Mic #${i + 1}`)}</option>`).join('');
      aSel.value = prev;
    }
  } catch {}
}

async function acquireConfiguredMedia(mediaKind = RTC_MEDIA_KIND.VIDEO, { allowSyntheticFallback = true } = {}) {
  const forceSynthetic = Boolean(document.getElementById('chkForceSynthetic')?.checked);
  const videoDeviceId = document.getElementById('selVideoDevice')?.value || '';
  const audioDeviceId = document.getElementById('selAudioDevice')?.value || '';
  const actor = getActiveActor();
  const label = actor.nickname || shortAddr(getMyIdentityOrEoa());

  const res = await acquireCallMediaStream({
    mediaKind,
    audioDeviceId,
    videoDeviceId,
    forceSynthetic,
    allowSyntheticFallback,
    syntheticLabel: label,
  });
  if (res.fallbackReason) {
    setStatus(
      res.isSynthetic
        ? `⚠️ Hardware camera/mic unavailable (${res.fallbackReason}) — using Simulated Radar Stream.`
        : `ℹ️ ${res.fallbackReason}`
    );
  }
  await populateMediaDevices();
  return res;
}

async function ensureLocalStream(mediaKind = RTC_MEDIA_KIND.VIDEO, { allowSyntheticFallback = true } = {}) {
  const wantVideo = mediaKind !== RTC_MEDIA_KIND.VOICE;
  if (localStream && !previewOnly) {
    const hasVid = localStream.getVideoTracks().length > 0;
    if (!wantVideo || hasVid) return localStream;
  }
  if (localStream) {
    stopCallMediaStream(localStream);
    localStream = null;
  }
  const res = await acquireConfiguredMedia(mediaKind, { allowSyntheticFallback });
  localStream = res.stream;
  previewOnly = false;

  const lv = document.getElementById('localVideo');
  await attachStreamToVideoElement(lv, localStream, { muted: true });
  const tag = document.getElementById('localPipTag');
  if (tag) {
    tag.textContent = res.isSynthetic
      ? 'You (Sim Feed)'
      : localStream.getVideoTracks().length > 0
        ? 'You (Live Cam)'
        : 'You (Mic Only)';
  }
  return localStream;
}

// ============================================================================
// Stage Drawer & Mode Switching
// ============================================================================

function syncStageDrawerVisibility() {
  const drawer = document.getElementById('mediaStageDrawer');
  const toggleBtn = document.getElementById('btnToggleStageDrawer');
  const btnSplit = document.getElementById('btnStageSplit');
  const btnFull = document.getElementById('btnStageFull');
  if (!drawer) return;

  drawer.style.display = stageDrawerOpen ? 'flex' : 'none';
  drawer.classList.toggle('is-full', stageDrawerOpen && stageDrawerFull);
  if (toggleBtn) toggleBtn.classList.toggle('active', stageDrawerOpen);
  if (btnSplit) btnSplit.classList.toggle('active', !stageDrawerFull);
  if (btnFull) btnFull.classList.toggle('active', stageDrawerFull);
}

function setStageTab(tab, { openDrawer = true, fullSize = null } = {}) {
  activeStageTab = tab;
  if (openDrawer) stageDrawerOpen = true;
  if (fullSize !== null) stageDrawerFull = Boolean(fullSize);
  syncStageDrawerVisibility();

  document.getElementById('tabBtnDirect')?.classList.toggle('active', tab === 'direct');
  document.getElementById('tabBtnChannels')?.classList.toggle('active', tab === 'channels');
  document.getElementById('tabBtnBroadcast')?.classList.toggle('active', tab === 'broadcast');

  document.getElementById('stageDirectPane').style.display = tab === 'direct' ? 'flex' : 'none';
  document.getElementById('stageChannelsPane').style.display = tab === 'channels' ? 'flex' : 'none';
  document.getElementById('stageBroadcastPane').style.display = tab === 'broadcast' ? 'flex' : 'none';

  const chatTitle = document.getElementById('chatPanelTitle');
  if (chatTitle) {
    chatTitle.textContent =
      tab === 'channels'
        ? '⚡ MESH SIDEBAND (0ms)'
        : tab === 'broadcast'
          ? '⚡ STREAM TREE CHAT (0ms)'
          : '⚡ 0ms SCTP SIDEBAND';
  }
}

function getDmChannels() {
  return myEciesChannels.filter((c) => c.memberCount <= 2);
}

function getGroupServers() {
  return myEciesChannels.filter((c) => c.memberCount >= 3);
}

function getCounterpartyOfDm(chanSummaryOrDetails, myId) {
  const members = chanSummaryOrDetails?.members || [];
  return members.find((m) => m.toLowerCase() !== myId) || members[0] || '';
}

function setSocialSubTab(tab) {
  activeSocialTab = tab;
  document.querySelectorAll('[data-social-tab]').forEach((el) => {
    el.classList.toggle('active', el.getAttribute('data-social-tab') === tab);
  });

  const fEl = document.getElementById('socialTabFeed');
  const cEl = document.getElementById('socialTabConnections');
  const gEl = document.getElementById('socialTabGroups');
  const eEl = document.getElementById('socialTabEvents');
  if (fEl) fEl.style.display = tab === 'feed' ? 'flex' : 'none';
  if (cEl) cEl.style.display = tab === 'connections' ? 'flex' : 'none';
  if (gEl) gEl.style.display = tab === 'groups' ? 'flex' : 'none';
  if (eEl) eEl.style.display = tab === 'events' ? 'flex' : 'none';

  const titles = {
    feed: ['📰', 'News Feed & Social Wall', '🛡️ Verified Identity • Mutual Connections'],
    connections: ['🤝', 'Direct Connections & Discovery', '🗺️ Plotted Across Home Subnets • 1-Click E2EE DM & Call'],
    groups: ['🏛️', 'Encrypted Groups & Discord Servers', '🔐 Multi-Topic AES-256-GCM • 24/7 Voice Lounges'],
    events: ['📅', 'Community Events & Meetups', '📍 RF Check-In (+2 Trust) • Live Video Lounges'],
  };
  if (activeRailMode === 'social') {
    const [glyph, title, pill] = titles[tab] || titles.feed;
    document.getElementById('lblConvGlyph').textContent = glyph;
    document.getElementById('activeConvTitle').textContent = title;
    document.getElementById('activeConvCipherPill').textContent = pill;
    const rb = document.getElementById('activeConvRouteBadge');
    if (rb) rb.style.display = 'none';
  }
}

function setRailMode(mode, serverChannelId = '') {
  activeRailMode = mode;
  if (mode === 'server' && serverChannelId) {
    selectedServerId = serverChannelId.toLowerCase();
  }

  document.getElementById('railBtnMap')?.classList.toggle('active', mode === 'map');
  document.getElementById('railBtnSocial')?.classList.toggle('active', mode === 'social');
  document.getElementById('railBtnDms')?.classList.toggle('active', mode === 'dms');
  document.getElementById('railBtnBroadcast')?.classList.toggle('active', mode === 'broadcast');
  document.querySelectorAll('[data-rail-server]').forEach((btn) => {
    const cid = btn.getAttribute('data-rail-server');
    btn.classList.toggle('active', mode === 'server' && cid === selectedServerId);
  });

  const sbMap = document.getElementById('sidebarMapPane');
  if (sbMap) sbMap.style.display = mode === 'map' ? 'block' : 'none';
  document.getElementById('sidebarSocialPane').style.display = mode === 'social' ? 'block' : 'none';
  document.getElementById('sidebarDmsPane').style.display = mode === 'dms' ? 'block' : 'none';
  document.getElementById('sidebarServerPane').style.display = mode === 'server' ? 'block' : 'none';
  document.getElementById('sidebarBroadcastPane').style.display = mode === 'broadcast' ? 'block' : 'none';

  const mapPane = document.getElementById('networkMapPane');
  if (mapPane) mapPane.style.display = mode === 'map' ? 'block' : 'none';
  document.getElementById('socialCenterPane').style.display = mode === 'social' ? 'flex' : 'none';
  document.getElementById('eciesChatPane').style.display =
    mode === 'dms' || mode === 'server' || mode === 'broadcast' ? 'flex' : 'none';

  const isMapOrSocial = mode === 'map' || mode === 'social';
  document.getElementById('btnTopFormGroup').style.display = isMapOrSocial ? 'inline-flex' : 'none';

  if (isMapOrSocial) {
    document.getElementById('btnTopVoiceCall').style.display = 'none';
    document.getElementById('btnTopVideoCall').style.display = 'none';
    document.getElementById('btnTopNewTopic').style.display = 'none';
    document.getElementById('btnTopAddMember').style.display = 'none';
    document.getElementById('btnTopRollKey').style.display = 'none';
    const rb = document.getElementById('activeConvRouteBadge');
    if (rb) rb.style.display = 'none';
    if (mode === 'social') {
      setSocialSubTab(activeSocialTab);
    } else {
      const catalog = getSubnetCatalog();
      const myId = getMyIdentityAddr();
      const directCnt = mergedPeers.filter((p) => p.identity !== myId && p.friendTier > 0).length;
      document.getElementById('lblConvGlyph').textContent = '📡';
      document.getElementById('activeConvTitle').textContent = 'RF Subnet Coverage & Live Peer Map';
    }
  }

  const sbTitle = document.getElementById('lblSidebarTitle');
  const sbSub = document.getElementById('lblSidebarSub');
  const sbAct = document.getElementById('btnSidebarPrimaryAction');

  if (mode === 'map') {
    if (sbTitle) sbTitle.textContent = 'RF Coverage Map';
    if (sbSub) sbSub.textContent = 'FLRC Subnets & Live Peers';
    if (sbAct) {
      sbAct.textContent = '＋ Group';
      sbAct.style.display = 'inline-flex';
    }
    renderNetworkMapSidebar();
    startNetworkMapLoop();
  } else {
    stopNetworkMapLoop();
    if (mode === 'social') {
      if (sbTitle) sbTitle.textContent = 'Social Network';
      if (sbSub) sbSub.textContent = 'Wall • Friends • Events';
      if (sbAct) {
        sbAct.textContent = '＋ Group';
        sbAct.style.display = 'inline-flex';
      }
    } else if (mode === 'dms') {
      if (sbTitle) sbTitle.textContent = 'Direct Messages';
      if (sbSub) sbSub.textContent = '1:1 ECIES • Cross-Subnet';
      if (sbAct) {
        sbAct.textContent = '＋ New DM';
        sbAct.style.display = 'inline-flex';
      }
    } else if (mode === 'server') {
      const srv = getGroupServers().find((s) => s.channelId === selectedServerId);
      if (sbTitle) sbTitle.textContent = srv?.label || 'E2EE Group Server';
      if (sbSub) {
        sbSub.textContent = srv
          ? `${srv.memberCount} Members • Ep#${srv.currentKeyEpoch}`
          : 'Multi-Topic AES-256-GCM';
      }
      if (sbAct) {
        sbAct.textContent = '＋ #Topic';
        sbAct.style.display = 'inline-flex';
      }
      renderServerTopicsSidebar();
    } else if (mode === 'broadcast') {
      if (sbTitle) sbTitle.textContent = 'Live Broadcast Stage';
      if (sbSub) sbSub.textContent = 'K-ary P2P Relay Tree';
      if (sbAct) sbAct.style.display = 'none';
      setStageTab('broadcast', { openDrawer: true });
    }
  }
}

// ============================================================================
// 1. Facebook-Style Social Network & RF Proximity Rendering + Actions
// ============================================================================

function renderSocialViews() {
  const actor = getActiveActor();
  const myId = actor.identityAddr;
  const me = getMyCharterMember();
  const myPos = getMyCoordinates();
  const rfRange = charterState?.rfRangeM || 500;
  const members = charterState?.members || [];
  const memberByUid = new Map(members.map((m) => [m.uid, m]));
  const friendMap = getConnectedFriendIds();

  // Standing mini card in sidebar
  document.getElementById('lblStandingName').textContent = actor.nickname;
  document.getElementById('lblStandingCoords').textContent =
    `📍 (${myPos.xM}m, ${myPos.yM}m) • Trust ${me?.trustScore ?? 50}`;
  document.getElementById('fbComposerAvatar').textContent = initialsOf(actor.nickname);

  // Counts & Badges
  const nearbyPeers = mergedPeers.filter((p) => p.identity !== myId && p.inRfRange);
  const incomingHandshakes = me
    ? (relState?.handshakes || []).filter((h) => h.targetUid === me.uid)
    : [];
  const outgoingHandshakes = me
    ? (relState?.handshakes || []).filter((h) => h.initiatorUid === me.uid)
    : [];

  document.getElementById('cntSocialPosts').textContent = String(feedState?.posts?.length || 0);
  document.getElementById('cntSocialFriends').textContent = String(friendMap.size);
  document.getElementById('cntSocialGroups').textContent = String(getGroupServers().length);
  document.getElementById('cntSocialEvents').textContent = String(eventsState?.events?.length || 0);
  document.getElementById('cntNearbyPeers').textContent = `${nearbyPeers.length} near`;

  const connBadge = document.getElementById('badgePendingConn');
  if (connBadge) {
    connBadge.style.display = incomingHandshakes.length > 0 ? 'inline-flex' : 'none';
    connBadge.textContent = String(incomingHandshakes.length);
  }

  // Sidebar Nearby Mini List
  const sbNear = document.getElementById('sidebarNearbyMiniList');
  if (sbNear) {
    if (!nearbyPeers.length) {
      sbNear.innerHTML = `<div class="lc-empty-sm">No peers within ${rfRange}m — open <strong>📶 RF Proximity</strong> to move closer!</div>`;
    } else {
      sbNear.innerHTML = nearbyPeers
        .slice(0, 6)
        .map((p) => {
          const isFriend = p.friendTier > 0;
          return `
            <div class="lc-chan-item" data-open-peer-dm="${esc(p.identity)}">
              <div class="lc-chan-left">
                <span>${isFriend ? '🤝' : '📶'}</span>
                <div style="min-width:0;">
                  <div class="lc-chan-name">${esc(p.displayLabel)}</div>
                  <div class="mono" style="font-size:9.5px;color:var(--lc-emerald);">${p.distanceM}m away • Trust ${p.trustScore ?? 50}</div>
                </div>
              </div>
              <div class="lc-chan-QuickActs">
                ${
                  !isFriend
                    ? `<button type="button" class="lc-qicon" data-connect-peer="${esc(p.identity)}" title="Send Mutual RF Connection Handshake">🤝</button>`
                    : ''
                }
                <button type="button" class="lc-qicon" data-dial-video="${esc(p.identity)}" title="1:1 Video Call">📹</button>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  // Right Column: Connected Friends Quick Card
  const rightFriendsCnt = document.getElementById('lblRightFriendsCnt');
  const rightFriendsBox = document.getElementById('rightFriendsQuickList');
  const connectedPeers = mergedPeers.filter((p) => p.identity !== myId && p.friendTier > 0);
  if (rightFriendsCnt) rightFriendsCnt.textContent = `🤝 CONNECTIONS (${connectedPeers.length})`;
  if (rightFriendsBox) {
    if (!connectedPeers.length) {
      rightFriendsBox.innerHTML = `<div class="lc-empty-sm">Open <strong>🤝 Connections</strong> to connect with Subnet peers!</div>`;
    } else {
      rightFriendsBox.innerHTML = connectedPeers
        .map(
          (p) => `
          <div class="lc-mem-row">
            <div class="lc-mem-info">
              <div class="lc-mem-name">${esc(p.displayLabel)}</div>
              <div class="lc-mem-sub mono">${esc(TIER_LABELS[p.friendTier] || 'Connected')}${p.distanceM !== null ? ` • ${p.distanceM}m` : ''}</div>
            </div>
            <div class="lc-chan-QuickActs">
              <button type="button" class="lc-qicon" data-open-peer-dm="${esc(p.identity)}" title="1:1 E2EE Message">💬</button>
              <button type="button" class="lc-qicon" data-dial-video="${esc(p.identity)}" title="1:1 Video Call">📹</button>
            </div>
          </div>
        `
        )
        .join('');
    }
  }

  // ── 1. Render News Feed (`#socialFeedPostsList`) ──
  const feedBox = document.getElementById('socialFeedPostsList');
  if (feedBox) {
    const posts = feedState?.posts || [];
    if (!posts.length) {
      feedBox.innerHTML = `<div class="lc-welcome-card"><h3>📰 Subnet News Feed</h3><p>No posts yet — share the first update above!</p></div>`;
    } else {
      feedBox.innerHTML = posts
        .map((post) => {
          const author = memberByUid.get(post.authorUid);
          const authorAddr = author?.identityAddr || ZERO_ADDR;
          const authorName = author ? resolveCachedLabelSync(authorAddr) : `Member #${post.authorUid}`;
          const isMe = me && me.uid === post.authorUid;
          const relTier = me ? getRelationshipTierByUid(me.uid, post.authorUid) : 0;
          const canView = post.visibility === 0 || isMe || relTier > 0;
          const likes = popcountBig(post.likedByMask);
          const endorses = popcountBig(post.endorsedByMask);
          const iLiked = me ? (BigInt(post.likedByMask || 0n) & (1n << BigInt(me.uid))) !== 0n : false;

          if (!canView) {
            return `
              <article class="lc-fb-card">
                <div class="lc-fb-hdr">
                  <div class="lc-fb-author-wrap">
                    <div class="lc-msg-avatar">${esc(initialsOf(authorName))}</div>
                    <div>
                      <div class="lc-fb-author-name">${esc(authorName)}</div>
                      <div class="lc-fb-author-sub mono">🤝 Connected Friends Only • Blk #${post.createdBlock}</div>
                    </div>
                  </div>
                  <button type="button" class="lc-btn lc-btn-cyan lc-btn-xs mono" data-connect-peer="${esc(authorAddr)}">🤝 Connect to View</button>
                </div>
              </article>
            `;
          }

          const cmtsHtml = (post.comments || [])
            .map((c) => {
              const cName = resolveCachedLabelSync(c.authorAddr);
              return `<div class="lc-fb-cmt-row"><strong>${esc(cName)}</strong>${esc(c.text)}</div>`;
            })
            .join('');

          return `
            <article class="lc-fb-card">
              <div class="lc-fb-hdr">
                <div class="lc-fb-author-wrap">
                  <div class="lc-msg-avatar${isMe ? ' mine' : ''}">${esc(initialsOf(authorName))}</div>
                  <div>
                    <div class="lc-fb-author-name">${esc(authorName)}${isMe ? ' (You)' : ''}</div>
                    <div class="lc-fb-author-sub mono">
                      ${esc(author?.role || 'Subnet Member')} • Trust ${author?.trustScore ?? 50} • Blk #${post.createdBlock}
                    </div>
                  </div>
                </div>
                <span class="lc-mini-pill mono${post.visibility === 1 ? ' online' : ''}">
                  ${post.visibility === 1 ? '🤝 Friends Only' : '🌐 Public'}
                </span>
              </div>

              <div class="lc-fb-content">${esc(post.content)}</div>

              <div class="lc-fb-actions">
                <button type="button" class="lc-fb-act-btn${iLiked ? ' liked' : ''}" data-react-post="${post.postId}" data-react-kind="1">
                  ❤️ Like (${likes})
                </button>
                <button type="button" class="lc-fb-act-btn" data-react-post="${post.postId}" data-react-kind="2">
                  ⭐ Endorse (${endorses})
                </button>
                ${
                  !isMe && authorAddr !== ZERO_ADDR
                    ? `<button type="button" class="lc-fb-act-btn" data-open-peer-dm="${esc(authorAddr)}">💬 E2EE DM</button>
                       <button type="button" class="lc-fb-act-btn" data-dial-video="${esc(authorAddr)}">📹 Call</button>`
                    : ''
                }
              </div>

              <div class="lc-fb-comments">
                ${cmtsHtml}
                <form class="lc-fb-cmt-form" data-comment-form="${post.postId}">
                  <input class="lc-inp lc-inp-sm" type="text" name="cmt" maxlength="220" placeholder="Write a comment…" />
                  <button type="submit" class="lc-btn lc-btn-cyan lc-btn-xs mono">Reply</button>
                </form>
              </div>
            </article>
          `;
        })
        .join('');
    }
  }

  // ── 2. Render Connections & People (`#pendingHandshakesBox`, `#connectedFriendsGrid`, `#discoverPeopleGrid`) ──
  const hsBox = document.getElementById('pendingHandshakesBox');
  if (hsBox) {
    if (!incomingHandshakes.length && !outgoingHandshakes.length) {
      hsBox.innerHTML = '';
    } else {
      const incHtml = incomingHandshakes
        .map((h) => {
          const initMem = memberByUid.get(h.initiatorUid);
          const addr = initMem?.identityAddr || '';
          const name = initMem ? resolveCachedLabelSync(addr) : `Member #${h.initiatorUid}`;
          return `
            <div class="lc-person-card" style="border-color:rgba(52,211,153,0.55);">
              <div class="lc-pc-top">
                <div class="lc-msg-avatar mine">${esc(initialsOf(name))}</div>
                <div class="lc-pc-meta">
                  <div class="lc-pc-name">🔔 ${esc(name)}</div>
                  <div class="lc-pc-sub mono">Wants to connect (${esc(TIER_LABELS[h.tier] || 'Friend')})</div>
                </div>
              </div>
              <div class="lc-pc-btns">
                <button type="button" class="lc-btn lc-btn-emerald lc-btn-xs mono" data-accept-handshake="${esc(addr)}">✅ Accept Connection</button>
                <button type="button" class="lc-btn lc-btn-xs mono" data-open-peer-dm="${esc(addr)}">💬 E2EE DM</button>
              </div>
            </div>
          `;
        })
        .join('');
      hsBox.innerHTML = incHtml
        ? `<div class="lc-soc-block" style="margin-bottom:12px;">
             <strong>🔔 Pending Connection Requests (${incomingHandshakes.length})</strong>
             <div class="lc-people-grid">${incHtml}</div>
           </div>`
        : '';
    }
  }

  const connGrid = document.getElementById('connectedFriendsGrid');
  if (connGrid) {
    if (!connectedPeers.length) {
      connGrid.innerHTML = `<div class="lc-empty-sm">No mutual connections yet — accept a request above or connect with any peer below!</div>`;
    } else {
      connGrid.innerHTML = connectedPeers
        .map(
          (p) => `
          <div class="lc-person-card">
            <div class="lc-pc-top">
              <div class="lc-msg-avatar mine">${esc(initialsOf(p.displayLabel))}</div>
              <div class="lc-pc-meta">
                <div class="lc-pc-name">${esc(p.displayLabel)}</div>
                <div class="lc-pc-sub mono">${esc(p.subnetInfo?.name || 'Subnet 1')} • ${esc(p.subnetInfo?.freqMhz || '915.0 MHz')}</div>
              </div>
            </div>
            <div class="lc-pc-badges mono">
              <span class="lc-mini-pill online">${esc(TIER_LABELS[p.friendTier] || 'Connected')}</span>
              <span class="lc-route-pill ${esc(p.routeBadge?.cls || '')}">${esc(p.routeBadge?.shortPill || '🟢 Same Subnet')}</span>
            </div>
            <div class="lc-pc-btns">
              <button type="button" class="lc-btn lc-btn-emerald lc-btn-xs mono" data-open-peer-dm="${esc(p.identity)}">💬 E2EE DM</button>
              <button type="button" class="lc-btn lc-btn-cyan lc-btn-xs mono" data-focus-map-peer="${esc(p.identity)}">🗺️ Map Route</button>
              ${
                (p.subnetInfo?.tier ?? 0) === 0
                  ? `<button type="button" class="lc-btn lc-btn-xs mono" data-dial-video="${esc(p.identity)}">📹 Video</button>`
                  : ''
              }
            </div>
          </div>
        `
        )
        .join('');
    }
  }

  const discGrid = document.getElementById('discoverPeopleGrid');
  if (discGrid) {
    const discoverList = mergedPeers.filter((p) => p.identity !== myId && !p.friendTier);
    discGrid.innerHTML = discoverList
      .map((p) => {
        const sentPending =
          me && p.uid !== undefined && outgoingHandshakes.some((h) => h.targetUid === p.uid);
        return `
          <div class="lc-person-card">
            <div class="lc-pc-top">
              <div class="lc-msg-avatar">${esc(initialsOf(p.displayLabel))}</div>
              <div class="lc-pc-meta">
                <div class="lc-pc-name">${esc(p.displayLabel)}</div>
                <div class="lc-pc-sub mono">${esc(p.subnetInfo?.name || 'Subnet 1')} • ${esc(shortAddr(p.identity))}</div>
              </div>
            </div>
            <div class="lc-pc-badges mono">
              <span class="lc-route-pill ${esc(p.routeBadge?.cls || '')}">${esc(p.routeBadge?.shortPill || '🟢 Same Subnet')}</span>
              ${
                p.inRfRange
                  ? `<span class="lc-mini-pill online">📶 ${p.distanceM}m RF</span>`
                  : `<span class="lc-mini-pill">Trust ${p.trustScore ?? 50}</span>`
              }
            </div>
            <div class="lc-pc-btns">
              ${
                sentPending
                  ? `<span class="lc-mini-pill mono">⏳ Request Sent</span>`
                  : (p.subnetInfo?.tier ?? 0) === 0
                    ? `<button type="button" class="lc-btn lc-btn-cyan lc-btn-xs mono" data-connect-peer="${esc(p.identity)}">🤝 Connect</button>`
                    : ''
              }
              ${
                p.inRfRange
                  ? `<button type="button" class="lc-btn lc-btn-xs mono" data-vouch-peer="${esc(p.identity)}" title="Vouch neighbor within RF range">🛡️ Vouch</button>`
                  : ''
              }
              <button type="button" class="lc-btn lc-btn-emerald lc-btn-xs mono" data-open-peer-dm="${esc(p.identity)}">💬 DM</button>
              <button type="button" class="lc-btn lc-btn-xs mono" data-focus-map-peer="${esc(p.identity)}">🗺️ Map</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // ── 3. Render Groups & Encrypted Communities (`#socialGroupsGrid`) ──
  const grpGrid = document.getElementById('socialGroupsGrid');
  if (grpGrid) {
    const servers = getGroupServers();
    if (!servers.length) {
      grpGrid.innerHTML = `<div class="lc-empty-sm">No multi-member E2EE groups yet — click <strong>＋ Create New Group</strong> above!</div>`;
    } else {
      grpGrid.innerHTML = servers
        .map((srv) => {
          const topicsHtml = (srv.topics || [])
            .map((t) => `<span class="lc-mini-pill mono">#${esc(String(t.title || 'general').replace(/^#+/, ''))}</span>`)
            .join(' ');
          return `
            <div class="lc-group-card">
              <div>
                <div class="lc-pc-top">
                  <div class="lc-msg-avatar mine">${esc(initialsOf(srv.label || 'Group'))}</div>
                  <div class="lc-pc-meta">
                    <div class="lc-pc-name">${esc(srv.label || 'Encrypted Group')}</div>
                    <div class="lc-pc-sub mono">${srv.memberCount} Members • AES-256-GCM Ep#${srv.currentKeyEpoch}</div>
                  </div>
                </div>
                <div class="lc-pc-badges" style="margin-top:8px;">${topicsHtml}</div>
              </div>
              <div class="lc-pc-btns">
                <button type="button" class="lc-btn lc-btn-emerald lc-btn-xs mono" data-enter-group="${esc(srv.channelId)}">
                  ↗ Open #Channels
                </button>
                <button type="button" class="lc-btn lc-btn-cyan lc-btn-xs mono" data-enter-group-voice="${esc(srv.channelId)}">
                  🔊 Voice Lounge
                </button>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  // ── 4. Render Events & Meetups (`#socialEventsList`) ──
  const evBox = document.getElementById('socialEventsList');
  if (evBox) {
    const evs = eventsState?.events || [];
    if (!evs.length) {
      evBox.innerHTML = `<div class="lc-empty-sm">No upcoming events — host the first meetup above!</div>`;
    } else {
      evBox.innerHTML = evs
        .map((ev) => {
          const hostMem = memberByUid.get(ev.hostUid);
          const hostName = hostMem ? resolveCachedLabelSync(hostMem.identityAddr) : `Member #${ev.hostUid}`;
          const d = Math.round(distMeters(myPos.xM, myPos.yM, ev.venueX, ev.venueY));
          const attendedCnt = popcountBig(ev.attendedMask);
          const iCheckedIn = me ? (BigInt(ev.attendedMask || 0n) & (1n << BigInt(me.uid))) !== 0n : false;
          return `
            <article class="lc-fb-card">
              <div class="lc-fb-hdr">
                <div>
                  <div class="lc-fb-author-name">📅 ${esc(ev.title)}</div>
                  <div class="lc-fb-author-sub mono">
                    📍 ${esc(ev.venueName)} (${ev.venueX}m, ${ev.venueY}m • ${d}m away) • Hosted by ${esc(hostName)}
                  </div>
                </div>
                <span class="lc-mini-pill online mono">✅ ${attendedCnt} Checked In</span>
              </div>
              ${ev.desc ? `<div class="lc-fb-content">${esc(ev.desc)}</div>` : ''}
              <div class="lc-fb-actions">
                <button type="button" class="lc-btn ${iCheckedIn ? '' : 'lc-btn-emerald'} lc-btn-xs mono" data-checkin-event="${ev.eventId}" data-ev-x="${ev.venueX}" data-ev-y="${ev.venueY}">
                  ${iCheckedIn ? '✓ Checked In via RF' : '📍 Walk & RF Check-In (+2 Trust)'}
                </button>
              </div>
            </article>
          `;
        })
        .join('');
    }
  }

  renderNetworkMapSidebar();
  if (activeRailMode === 'map') {
    drawSubnetNetworkMap();
  }
}

// ============================================================================
// Interactive Multi-Subnet Network Map & Direct Connections Overlay Engine
// ============================================================================

function getMapVisiblePeers() {
  const myId = getMyIdentityAddr();
  const q = mapSearchQuery.trim().toLowerCase();
  return mergedPeers.filter((p) => {
    if (p.identity === myId) return false;
    const isRealMember =
      p.uid !== undefined ||
      directoryProfiles.some((d) => String(d.identity || '').toLowerCase() === p.identity) ||
      myEciesChannels.some((ch) => (ch.members || []).some((m) => String(m).toLowerCase() === p.identity));
    if (!isRealMember) return false;
    if (mapFilterMode === 'friends' && !p.friendTier) return false;
    if (mapFilterMode === 'nearby' && !p.inRfRange) return false;
    if (q) {
      const hay = `${p.displayLabel} ${p.handle || ''} ${p.subnetInfo?.name || ''} ${p.identity}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function ensureDefaultMapSelection() {
  const catalog = getSubnetCatalog();
  const myId = getMyIdentityAddr();
  if (selectedMapEntity?.kind === 'subnet' && catalog.has(selectedMapEntity.id)) return;
  if (selectedMapEntity?.kind === 'planned_repeater') {
    const planned = computeCandidateStationaryRepeaters([...catalog.values()]);
    if (planned.some((p) => p.id === selectedMapEntity.id)) return;
  }
  if (selectedMapEntity?.kind === 'peer') {
    const found = getMapVisiblePeers().find((p) => p.identity === selectedMapEntity.id && p.identity !== myId);
    if (found) return;
  }
  const homeSub = [...catalog.values()].find((s) => s.isHome) || [...catalog.values()][0];
  if (homeSub) {
    selectedMapEntity = { kind: 'subnet', id: homeSub.subnetId };
  }
}

function renderNetworkMapSidebar() {
  const rfSubnets = [...getSubnetCatalog().values()];
  const homeSub = rfSubnets.find((s) => s.isHome) || rfSubnets[0];
  const foreignRfSubnets = rfSubnets.filter((s) => !s.isHome);

  const homeTag = document.getElementById('lblMyHomeSubnetTag');
  if (homeTag && homeSub) {
    homeTag.textContent = `${homeSub.shortCode} (${homeSub.subnetId}) • ${homeSub.freqMhz} FLRC`;
  }

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setTxt('cntKnownSubnets', rfSubnets.length);

  const routeBadge = document.getElementById('badgeMapRoutes');
  if (routeBadge) {
    routeBadge.style.display = 'inline-flex';
    routeBadge.textContent = `${rfSubnets.length} RF`;
  }

  // Stationary Repeater Planner button unlocks ONLY when 3+ RF subnets are online
  const planBtn = document.getElementById('btnToggleRepeaterPlanner');
  if (planBtn) {
    planBtn.style.display = rfSubnets.length >= 3 ? 'inline-flex' : 'none';
    planBtn.classList.toggle('active', Boolean(mapShowRepeaterPlanner && rfSubnets.length >= 3));
  }

  const topPill = document.getElementById('activeConvCipherPill');
  if (activeRailMode === 'map' && topPill && homeSub) {
    topPill.textContent =
      foreignRfSubnets.length === 0
        ? `1 Online RF Subnet (${homeSub.freqMhz} FLRC) • Range ~${(homeSub.contour.minM / 1000).toFixed(2)}–${(homeSub.contour.maxM / 1000).toFixed(2)} km • 0 TCP Subnets Shown`
        : `${rfSubnets.length} Online RF Subnets (${foreignRfSubnets.length} Discovered via Mobile Repeaters)`;
  }

  const q = mapSearchQuery.trim().toLowerCase();
  const rtBox = document.getElementById('sidebarRouteTableList');
  if (rtBox) {
    const rows = rfSubnets.filter(
      (s) => !q || `${s.shortCode} ${s.subnetId} ${s.name} ${s.freqMhz}`.toLowerCase().includes(q)
    );
    const cardsHtml = rows
      .map((s) => {
        const isSel = selectedMapEntity?.kind === 'subnet' && selectedMapEntity.id === s.subnetId;
        const rangeTxt = `~${(s.contour.minM / 1000).toFixed(2)}–${(s.contour.maxM / 1000).toFixed(2)} km`;
        const subLine = s.isHome
          ? `🟢 Home RF • Tip #${s.tipHeight.toLocaleString()} • ${rangeTxt}`
          : `🚗 via ${s.viaRepeaters[0]?.slice(0, 8) || 'Repeater'} (${formatAgeShort(s.ageMs)}) • Tip #${s.tipHeight.toLocaleString()}`;
        return `
          <div class="lc-route-mini-card${isSel ? ' active' : ''}" data-select-map-subnet="${esc(s.subnetId)}">
            <div class="lc-rmc-top">
              <span>📡 ${esc(s.name)}</span>
              <span class="mono" style="color:${esc(s.accent)};font-size:10px;">${esc(s.freqMhz)}</span>
            </div>
            <div class="lc-rmc-sub mono">${esc(subLine)}</div>
          </div>
        `;
      })
      .join('');

    const waitingHint =
      foreignRfSubnets.length === 0
        ? `<div class="lc-empty-sm" style="margin-top:4px;">Listening for mobile repeaters carrying blocks from additional FLRC RF subnets…</div>`
        : '';
    rtBox.innerHTML = cardsHtml + waitingHint;
  }

  const peerList = getMapVisiblePeers();
  setTxt('cntTier0Peers', peerList.length);
  const b0 = document.getElementById('mapTier0List');
  if (b0) {
    b0.innerHTML = peerList.length
      ? peerList
          .map((p) => {
            const isSel = selectedMapEntity?.kind === 'peer' && selectedMapEntity.id === p.identity;
            const dTxt =
              p.distanceM !== null
                ? p.inRfRange
                  ? `📶 ${p.distanceM}m Direct RF`
                  : `${p.distanceM}m in Subnet`
                : 'In Subnet 1';
            return `
              <div class="lc-chan-item${isSel ? ' active' : ''}" data-select-map-peer="${esc(p.identity)}">
                <div class="lc-chan-left">
                  <span class="mono" style="font-size:10px;font-weight:800;color:${p.inRfRange ? '#34d399' : '#38bdf8'};">${esc(p.subnetInfo?.shortCode || 'S1')}</span>
                  <div style="min-width:0;">
                    <div class="lc-chan-name">${esc(p.displayLabel)}</div>
                    <div class="mono" style="font-size:9.4px;color:var(--lc-txt-2);">${esc(dTxt)} • Trust ${p.trustScore ?? 68}</div>
                  </div>
                </div>
                <div class="lc-chan-QuickActs">
                  <button type="button" class="lc-qicon" data-open-peer-dm="${esc(p.identity)}" title="Open E2EE DM">💬</button>
                </div>
              </div>
            `;
          })
          .join('')
      : `<div class="lc-empty-sm">No peers match the current filter.</div>`;
  }

  const stageNum = rfSubnets.length >= 3 ? 3 : foreignRfSubnets.length >= 1 ? 2 : 1;
  setTxt('lblMeshRolloutStage', `Stage ${stageNum} / 3`);
  const stageBox = document.getElementById('mapMeshStageBox');
  if (stageBox) {
    stageBox.innerHTML = `
      <div class="lc-route-mini-card${stageNum === 1 ? ' active' : ''}">
        <div class="lc-rmc-top">
          <span>✅ 1. Current RF Subnet &amp; Range</span>
          <span class="mono" style="color:#34d399;font-size:9.5px;">LIVE</span>
        </div>
        <div class="lc-rmc-sub mono">${esc(homeSub?.subnetId || 'af5c3bc3')} (${esc(homeSub?.freqMhz || '915.0 MHz')}) • ${homeSub?.validatorCount || 3} Validators</div>
      </div>
      <div class="lc-route-mini-card${stageNum === 2 ? ' active' : ''}">
        <div class="lc-rmc-top">
          <span>${foreignRfSubnets.length > 0 ? '🟢' : '📡'} 2. Mobile Repeater Discovery</span>
          <span class="mono" style="color:${foreignRfSubnets.length > 0 ? '#34d399' : '#fbbf24'};font-size:9.5px;">${foreignRfSubnets.length} HEARD</span>
        </div>
        <div class="lc-rmc-sub mono">Mobile repeaters carry foreign RF block headers back to Subnet 1</div>
      </div>
      <div class="lc-route-mini-card${stageNum === 3 ? ' active' : ''}">
        <div class="lc-rmc-top">
          <span>${rfSubnets.length >= 3 ? '📐' : '🔒'} 3. Stationary Repeater Plan</span>
          <span class="mono" style="color:${rfSubnets.length >= 3 ? '#38bdf8' : '#64748b'};font-size:9.5px;">${rfSubnets.length}/3 SUBNETS</span>
        </div>
        <div class="lc-rmc-sub mono">${
          rfSubnets.length >= 3
            ? 'Sufficient RF subnets online — click 📐 Plan Repeaters to place fixed relays'
            : 'Unlocks once 3+ active RF subnets are discovered'
        }</div>
      </div>
    `;
  }

  ensureDefaultMapSelection();
  updateMapInspectorCard();
}

function buildHopChainHtml(sub) {
  if (!sub) return '';
  const valRows = (sub.validators || [])
    .map(
      (v) => `
      <div class="lc-mi-hop-step">
        <span>🟢 <strong>${esc(v.label)}</strong></span>
      </div>
    `
    )
    .join('');

  if (sub.isHome) {
    return (
      valRows +
      `<div class="lc-mi-hop-step">
        <span class="lc-mi-hop-arrow">↳</span>
        <span style="color:#6ee7b7;">Broadcasting blocks on <strong>${esc(sub.freqMhz)}</strong> (${sub.minRssiDbm} dBm local link)</span>
      </div>`
    );
  }

  const repChain = sub.viaRepeaters.map((id) => `Mobile Repeater ${id.slice(0, 8)}`).join(' → ');
  return (
    valRows +
    `<div class="lc-mi-hop-step">
      <span class="lc-mi-hop-arrow">🚗</span>
      <span style="color:#fde68a;">Blocks picked up &amp; carried to Subnet 1 via <strong>${esc(repChain)}</strong> (${esc(formatAgeShort(sub.ageMs))})</span>
    </div>`
  );
}

const MAP_MIN_ZOOM = 9.6;
const MAP_MAX_ZOOM = 16.8;

// ════════════════════════════════════════════════════════════════════════════
// 100% LOCAL ON-CHAIN RF PROPAGATION & IMPEDIMENT VECTOR DATASET (0 APIs)
// Models only physical features that attenuate, shadow, diffract, or duct 915 MHz RF:
//   1. Landmasses & Open-Water Ducting Channels (0 dB Fresnel clearance)
//   2. Topographic Ridges & Knife-Edge Diffraction Obstacles (45m..163m ASL)
//   3. High-Rise Reinforced-Concrete Canyons & Steel Port Clutter (-18..-28 dB)
//   4. Dense Wet Tropical Canopy Absorption Zones (-12..-14 dB/km at 915 MHz)
//   5. Wide Highway Urban Waveguide / Vehicle Roamer Corridors
// ════════════════════════════════════════════════════════════════════════════

const LOCAL_RF_LANDMASSES = [
  // Singapore Mainland (high-detail coastal contour)
  [
    [103.608, 1.242], [103.605, 1.284], [103.618, 1.325], [103.636, 1.356],
    [103.658, 1.392], [103.684, 1.422], [103.715, 1.442], [103.758, 1.451],
    [103.788, 1.462], [103.822, 1.459], [103.854, 1.446], [103.878, 1.425],
    [103.908, 1.418], [103.936, 1.402], [103.968, 1.391], [103.998, 1.388],
    [104.016, 1.368], [104.019, 1.342], [104.005, 1.321], [103.972, 1.314],
    [103.938, 1.306], [103.908, 1.298], [103.882, 1.293], [103.868, 1.276],
    [103.852, 1.269], [103.832, 1.264], [103.806, 1.268], [103.782, 1.278],
    [103.758, 1.292], [103.732, 1.301], [103.702, 1.299], [103.672, 1.295],
    [103.646, 1.288], [103.634, 1.246],
  ],
  // Sentosa Island
  [
    [103.809, 1.259], [103.826, 1.261], [103.841, 1.248], [103.829, 1.239], [103.811, 1.247],
  ],
  // Jurong Island (Petrochemical Steel Complex)
  [
    [103.662, 1.279], [103.716, 1.284], [103.728, 1.261], [103.684, 1.251], [103.658, 1.264],
  ],
  // Pulau Ubin
  [
    [103.926, 1.416], [103.964, 1.422], [103.996, 1.409], [103.988, 1.399], [103.942, 1.404],
  ],
  // Pulau Tekong
  [
    [104.018, 1.428], [104.068, 1.432], [104.082, 1.398], [104.035, 1.388], [104.014, 1.405],
  ],
  // Southern Johor Coastline (Northern Boundary across Johor Strait)
  [
    [103.58, 1.435], [103.66, 1.448], [103.735, 1.466], [103.795, 1.474],
    [103.865, 1.465], [103.935, 1.448], [104.015, 1.445], [104.12, 1.44],
    [104.12, 1.56], [103.58, 1.56],
  ],
];

// Open Inland Water Bodies (0 dB Clear Fresnel LOS Channels)
const LOCAL_RF_WATER_BASINS = [
  {
    name: 'Marina & Kallang Basin (0 dB Over-Water LOS)',
    shortLabel: '🌊 Marina Over-Water LOS',
    lat: 1.2895,
    lon: 103.869,
    ring: [
      [103.854, 1.281], [103.864, 1.298], [103.878, 1.302], [103.882, 1.293],
      [103.869, 1.279], [103.857, 1.277],
    ],
  },
  {
    name: 'MacRitchie & Peirce Reservoirs',
    shortLabel: '🌊 Reservoir LOS',
    lat: 1.358,
    lon: 103.818,
    ring: [
      [103.802, 1.345], [103.818, 1.374], [103.836, 1.368], [103.829, 1.342],
    ],
  },
  {
    name: 'Jurong & Pandan Basin',
    shortLabel: '🌊 Pandan Basin',
    lat: 1.316,
    lon: 103.744,
    ring: [
      [103.736, 1.308], [103.749, 1.326], [103.756, 1.312], [103.742, 1.303],
    ],
  },
  {
    name: 'Bedok Reservoir',
    shortLabel: '🌊 Bedok Res.',
    lat: 1.341,
    lon: 103.926,
    ring: [
      [103.918, 1.338], [103.932, 1.344], [103.935, 1.339], [103.921, 1.335],
    ],
  },
];

// Topographic Ridges & Knife-Edge Diffraction Obstacles (Elevation Contours in Meters ASL)
const LOCAL_RF_TERRAIN_RIDGES = [
  {
    id: 'bukit_timah',
    name: 'Bukit Timah Summit',
    peakM: 163,
    lossLabel: '-26 dB Shadow',
    lat: 1.3547,
    lon: 103.7764,
    rxDeg: 0.022,
    ryDeg: 0.031,
    rotDeg: -18,
    levels: [40, 80, 120, 160],
  },
  {
    id: 'southern_ridges',
    name: 'Mt Faber & Southern Ridges',
    peakM: 106,
    lossLabel: '-22 dB Diffraction',
    lat: 1.2765,
    lon: 103.8165,
    rxDeg: 0.032,
    ryDeg: 0.011,
    rotDeg: -16,
    levels: [30, 60, 95],
  },
  {
    id: 'kent_ridge',
    name: 'Kent Ridge Crest',
    peakM: 72,
    lossLabel: 'Relay Crest +9 dB',
    lat: 1.3045,
    lon: 103.7915,
    rxDeg: 0.024,
    ryDeg: 0.011,
    rotDeg: -24,
    levels: [25, 50, 70],
  },
  {
    id: 'jurong_ridge',
    name: 'Bukit Batok / Jurong Ridge',
    peakM: 95,
    lossLabel: '-18 dB Shadow',
    lat: 1.3515,
    lon: 103.7535,
    rxDeg: 0.021,
    ryDeg: 0.024,
    rotDeg: 14,
    levels: [30, 60, 90],
  },
  {
    id: 'mandai_uplands',
    name: 'Mandai Uplands',
    peakM: 110,
    lossLabel: '-19 dB Shadow',
    lat: 1.396,
    lon: 103.792,
    rxDeg: 0.034,
    ryDeg: 0.018,
    rotDeg: -8,
    levels: [35, 70, 105],
  },
  {
    id: 'bedok_rise',
    name: 'Tanah Merah / Bedok Rise',
    peakM: 46,
    lossLabel: '-14 dB NLOS Rise',
    lat: 1.3285,
    lon: 103.9465,
    rxDeg: 0.026,
    ryDeg: 0.013,
    rotDeg: -10,
    levels: [20, 42],
  },
];

// High-Attenuation Reinforced Concrete Skyscraper Canyons & Industrial Steel Multipath Clutter
const LOCAL_RF_URBAN_CLUTTER = [
  {
    id: 'cbd_core',
    name: 'Downtown CBD Towers (280m)',
    lossDb: -28,
    kind: 'skyscraper',
    lat: 1.2815,
    lon: 103.8495,
    ring: [
      [103.836, 1.271], [103.841, 1.294], [103.861, 1.293], [103.863, 1.275], [103.848, 1.269],
    ],
  },
  {
    id: 'orchard_bugis',
    name: 'Orchard–Bugis Concrete Spine',
    lossDb: -21,
    kind: 'highrise',
    lat: 1.3045,
    lon: 103.838,
    ring: [
      [103.821, 1.298], [103.826, 1.314], [103.859, 1.309], [103.856, 1.295],
    ],
  },
  {
    id: 'paya_lebar',
    name: 'Kallang–Paya Lebar HDB/Ind. Wall',
    lossDb: -18,
    kind: 'highrise',
    lat: 1.3215,
    lon: 103.891,
    ring: [
      [103.872, 1.312], [103.878, 1.332], [103.911, 1.329], [103.906, 1.311],
    ],
  },
  {
    id: 'marine_parade_blocks',
    name: 'Katong–Marine Parade Slab Blocks',
    lossDb: -15,
    kind: 'highrise',
    lat: 1.3088,
    lon: 103.9085,
    ring: [
      [103.896, 1.3045], [103.899, 1.3135], [103.922, 1.3145], [103.921, 1.3065],
    ],
  },
  {
    id: 'jurong_gateway',
    name: 'Jurong Gateway High-Rise Core',
    lossDb: -19,
    kind: 'highrise',
    lat: 1.334,
    lon: 103.742,
    ring: [
      [103.731, 1.326], [103.734, 1.343], [103.754, 1.341], [103.751, 1.325],
    ],
  },
  {
    id: 'tuas_jurong_steel',
    name: 'Jurong/Tuas Port Steel & Tanks',
    lossDb: -24,
    kind: 'steel',
    lat: 1.272,
    lon: 103.692,
    ring: [
      [103.662, 1.281], [103.716, 1.284], [103.726, 1.262], [103.664, 1.258],
    ],
  },
  {
    id: 'changi_hangars',
    name: 'Changi Terminal & Hangar Steel',
    lossDb: -22,
    kind: 'steel',
    lat: 1.361,
    lon: 103.991,
    ring: [
      [103.978, 1.344], [103.984, 1.378], [104.006, 1.376], [104.001, 1.342],
    ],
  },
];

// Dense Wet Tropical Rainforest Canopy (915 MHz Water-Content Foliage Absorption)
const LOCAL_RF_FOLIAGE_ZONES = [
  {
    name: 'Central Catchment Canopy (-14 dB/km)',
    shortLabel: '🌳 Wet Canopy (-14 dB/km)',
    lat: 1.369,
    lon: 103.804,
    ring: [
      [103.772, 1.344], [103.776, 1.396], [103.828, 1.402], [103.839, 1.352], [103.806, 1.338],
    ],
  },
  {
    name: 'Western Catchment Canopy (-12 dB/km)',
    shortLabel: '🌳 Canopy (-12 dB/km)',
    lat: 1.378,
    lon: 103.686,
    ring: [
      [103.658, 1.352], [103.668, 1.408], [103.712, 1.402], [103.704, 1.354],
    ],
  },
];

// Real East Coast Parkway (ECP) Highway Waveguide from Marine Parade (S1) -> Changi Corridor (S4)
const ECP_HIGHWAY_WAYPOINTS = [
  [1.3031, 103.9127],
  [1.3075, 103.9345],
  [1.3155, 103.9595],
  [1.3315, 103.9795],
  [1.3465, 103.9855],
  [1.3562, 103.9885],
];

// Open Expressway RF Waveguide Cuts
const LOCAL_RF_WAVEGUIDES = [
  { label: 'ECP Coastal Waveguide', pts: ECP_HIGHWAY_WAYPOINTS },
  {
    label: 'PIE Corridor',
    pts: [
      [1.3335, 103.7436], [1.3395, 103.782], [1.331, 103.826], [1.324, 103.875],
      [1.334, 103.928], [1.346, 103.964], [1.3562, 103.9885],
    ],
  },
  {
    label: 'AYE Corridor',
    pts: [
      [1.3335, 103.7436], [1.3085, 103.7965], [1.2838, 103.8592], [1.2945, 103.886], [1.3031, 103.9127],
    ],
  },
];

let _clutterHatchPattern = null;
function getClutterHatchPattern(ctx) {
  if (_clutterHatchPattern) return _clutterHatchPattern;
  const pCan = document.createElement('canvas');
  pCan.width = 10;
  pCan.height = 10;
  const pCtx = pCan.getContext('2d');
  pCtx.fillStyle = 'rgba(244, 63, 94, 0.14)';
  pCtx.fillRect(0, 0, 10, 10);
  pCtx.strokeStyle = 'rgba(251, 113, 133, 0.34)';
  pCtx.lineWidth = 1.2;
  pCtx.beginPath();
  pCtx.moveTo(0, 10);
  pCtx.lineTo(10, 0);
  pCtx.stroke();
  _clutterHatchPattern = ctx.createPattern(pCan, 'repeat');
  return _clutterHatchPattern;
}

function describeRouteRfImpediment(subInfo) {
  if (!subInfo || subInfo.tier === 0) {
    return {
      clear: true,
      text: '✅ Unobstructed Coastal 915 MHz LOS inside S1 Marine Parade (0 dB sky-view)',
      blockedCallout: '',
    };
  }
  if (subInfo.subnetId === '6eaa3da4') {
    return {
      clear: false,
      text: '🌊 Direct land path shadowed by Katong Slab Blocks (-15 dB); Repeater .4 relays across Marina Over-Water LOS (0 dB)',
      blockedCallout: '✕ Land NLOS (-15 dB)',
    };
  }
  if (subInfo.subnetId === '00000003') {
    return {
      clear: false,
      text: '⛰️ Direct 19 km RF blocked by CBD 280m Towers (-28 dB) & Southern Ridges (106m); routed via Marina Water LOS → Kent Ridge Crest (72m)',
      blockedCallout: '✕ Direct RF Blocked: CBD (-28 dB) + Ridges (106m)',
    };
  }
  if (subInfo.subnetId === '00000004') {
    return {
      clear: false,
      text: '🚗 Direct 10.4 km RF degraded by Tanah Merah Rise (46m) & Changi Steel (-22 dB); carried by Car Roamer V-07 along ECP Waveguide',
      blockedCallout: '✕ Blocked: Bedok Rise (46m) + Hangar Steel (-22 dB)',
    };
  }
  return {
    clear: false,
    text: `📡 Multi-hop relay clears urban NLOS clutter (${subInfo.minRssiDbm} dBm link margin)`,
    blockedCallout: '✕ NLOS Attenuated',
  };
}

function formatWgs84(lat, lon, dec = 4) {
  const la = Number(lat || 0);
  const lo = Number(lon || 0);
  return `${Math.abs(la).toFixed(dec)}° ${la >= 0 ? 'N' : 'S'}, ${Math.abs(lo).toFixed(dec)}° ${lo >= 0 ? 'E' : 'W'}`;
}

function lonToMercPx(lon, z) {
  return ((Number(lon || 0) + 180) / 360) * 256 * Math.pow(2, z);
}

function latToMercPx(lat, z) {
  const clamped = Math.max(-85.0511, Math.min(85.0511, Number(lat || 0)));
  const s = Math.sin((clamped * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * Math.pow(2, z);
}

function mercPxToLon(px, z) {
  const world = 256 * Math.pow(2, z);
  let lon = (px / world) * 360 - 180;
  while (lon > 180) lon -= 360;
  while (lon < -180) lon += 360;
  return lon;
}

function mercPxToLat(py, z) {
  const world = 256 * Math.pow(2, z);
  const n = Math.PI - (2 * Math.PI * py) / world;
  return Math.max(-85, Math.min(85, (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))));
}

function getMapViewportCenter(cssW, cssH) {
  const rightPad = cssW > 1060 ? 318 : 0;
  const topPad = 50;
  return {
    cx: (cssW - rightPad) * 0.5,
    cy: topPad + (cssH - topPad) * 0.5,
    usableW: Math.max(240, cssW - rightPad),
    usableH: Math.max(180, cssH - topPad),
  };
}

function geoToScreenPt(lat, lon, cam, viewCx, viewCy) {
  const cxPx = lonToMercPx(cam.lon, cam.zoom);
  const cyPx = latToMercPx(cam.lat, cam.zoom);
  return [viewCx + (lonToMercPx(lon, cam.zoom) - cxPx), viewCy + (latToMercPx(lat, cam.zoom) - cyPx)];
}

function screenPtToGeo(sx, sy, cam, viewCx, viewCy) {
  const px = lonToMercPx(cam.lon, cam.zoom) + (sx - viewCx);
  const py = latToMercPx(cam.lat, cam.zoom) + (sy - viewCy);
  return {
    lat: mercPxToLat(py, cam.zoom),
    lon: mercPxToLon(px, cam.zoom),
  };
}

function getMyGeoLocation(s1) {
  const baseLat = s1?.lat ?? 1.3031;
  const baseLon = s1?.lon ?? 103.9127;
  const me = getMyCharterMember();
  const xM = localDraftPos ? localDraftPos.xM : me?.posX ?? 1500;
  const yM = localDraftPos ? localDraftPos.yM : me?.posY ?? 1500;
  const dLat = -(yM - 1500) / 111_320;
  const dLon = (xM - 1500) / (111_320 * Math.cos((baseLat * Math.PI) / 180));
  return { lat: baseLat + dLat, lon: baseLon + dLon };
}

function getPeerGeoLocation(peer, sub, idxInSub = 0, totalInSub = 1) {
  const baseLat = sub?.lat ?? 1.3031;
  const baseLon = sub?.lon ?? 103.9127;
  const cosLat = Math.cos((baseLat * Math.PI) / 180);
  if ((sub?.subnetId || '') === ownHomeSubnetId && peer.xM !== undefined && peer.yM !== undefined) {
    const dx = peer.xM - 1500;
    const dy = peer.yM - 1500;
    if (Math.hypot(dx, dy) > 15) {
      return {
        lat: baseLat - dy / 111_320,
        lon: baseLon + dx / (111_320 * cosLat),
      };
    }
  }
  const radiusM = totalInSub === 1 && (sub?.subnetId || '') !== ownHomeSubnetId ? 90 : 265;
  const angle = -Math.PI / 3 + (Math.PI * 2 * idxInSub) / Math.max(1, totalInSub);
  return {
    lat: baseLat + (Math.sin(angle) * radiusM) / 111_320,
    lon: baseLon + (Math.cos(angle) * radiusM) / (111_320 * cosLat),
  };
}

function flyMapTo(targetLat, targetLon, targetZoom, durMs = 580) {
  const endZ = Math.max(MAP_MIN_ZOOM, Math.min(MAP_MAX_ZOOM, Number(targetZoom ?? mapCam.zoom)));
  const endLat = Math.max(-82, Math.min(82, Number(targetLat ?? mapCam.lat)));
  const endLon = Number(targetLon ?? mapCam.lon);
  if (durMs <= 0) {
    mapFlyAnim = null;
    mapCam = { lat: endLat, lon: endLon, zoom: endZ };
    drawSubnetNetworkMap();
    return;
  }
  mapFlyAnim = {
    startLat: mapCam.lat,
    startLon: mapCam.lon,
    startZ: mapCam.zoom,
    endLat,
    endLon,
    endZ,
    startTs: performance.now(),
    durMs,
  };
  startNetworkMapLoop();
}

const _rfContourCache = new Map();

function pointInRingLonLat(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Ray-casts 72 radial azimuths around `(lat, lon)` against local concrete clutter,
 * topographic ridges, wet canopy, and over-water LOS to produce an obstacle-aware
 * 915 MHz FLRC directional coverage contour.
 */
function computeDirectionalRfContour(lat, lon, baseRadiusM = BASE_FLRC_SUBNET_RADIUS_M) {
  const cacheKey = `${lat.toFixed(5)}:${lon.toFixed(5)}:${baseRadiusM}`;
  if (_rfContourCache.has(cacheKey)) return _rfContourCache.get(cacheKey);

  // If called before `LOCAL_RF_LANDMASSES` initializes, fall back to a clean circle without caching
  if (typeof LOCAL_RF_LANDMASSES === 'undefined') {
    const cos0 = Math.cos((lat * Math.PI) / 180);
    const pts = Array.from({ length: 72 }, (_, i) => {
      const a = (Math.PI * 2 * i) / 72;
      return [lat + (baseRadiusM * Math.sin(a)) / 111_320, lon + (baseRadiusM * Math.cos(a)) / (111_320 * cos0)];
    });
    return { pts, minM: baseRadiusM, maxM: baseRadiusM, obstacles: [] };
  }

  const N = 72;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const rawRadii = new Array(N);
  const hitNames = new Set();

  for (let i = 0; i < N; i++) {
    const ang = (Math.PI * 2 * i) / N; // 0 = East, PI/2 = North
    const dirCos = Math.cos(ang);
    const dirSin = Math.sin(ang);

    let budgetM = baseRadiusM;
    let waterSteps = 0;
    let totalSteps = 0;

    for (let distM = 180; distM <= 1900; distM += 140) {
      totalSteps++;
      const sLat = lat + (distM * dirSin) / 111_320;
      const sLon = lon + (distM * dirCos) / (111_320 * cosLat);

      const onLand = LOCAL_RF_LANDMASSES.some((ring) => pointInRingLonLat(sLon, sLat, ring));
      const inBasin = LOCAL_RF_WATER_BASINS.some((wb) => pointInRingLonLat(sLon, sLat, wb.ring));
      if (!onLand || inBasin) waterSteps++;

      // Concrete / steel high-rise attenuation
      for (const uz of LOCAL_RF_URBAN_CLUTTER) {
        if (pointInRingLonLat(sLon, sLat, uz.ring)) {
          budgetM -= Math.abs(uz.lossDb) * 6.4;
          hitNames.add(`${uz.name} (${uz.lossDb} dB)`);
        }
      }
      // Wet tropical canopy absorption
      for (const fz of LOCAL_RF_FOLIAGE_ZONES) {
        if (pointInRingLonLat(sLon, sLat, fz.ring)) {
          budgetM -= 75;
          hitNames.add(fz.shortLabel);
        }
      }
      // Topographic ridge diffraction
      for (const rd of LOCAL_RF_TERRAIN_RIDGES) {
        const dx = (sLon - rd.lon) / rd.rxDeg;
        const dy = (sLat - rd.lat) / rd.ryDeg;
        if (dx * dx + dy * dy <= 1.0) {
          budgetM -= rd.peakM * 1.1;
          hitNames.add(`${rd.name} (${rd.peakM}m)`);
        }
      }
      if (distM >= budgetM) break;
    }

    // Over-water Fresnel clearance bonus (e.g. south into Singapore Strait)
    if (totalSteps > 0 && waterSteps / totalSteps > 0.45) {
      budgetM += 240 * (waterSteps / totalSteps);
    }
    rawRadii[i] = Math.max(680, Math.min(1820, budgetM));
  }

  // Two-pass circular smoothing for a clean, organic RF contour
  let smoothed = rawRadii.slice();
  for (let pass = 0; pass < 2; pass++) {
    const next = new Array(N);
    for (let i = 0; i < N; i++) {
      const prev = smoothed[(i - 1 + N) % N];
      const cur = smoothed[i];
      const nxt = smoothed[(i + 1) % N];
      next[i] = prev * 0.25 + cur * 0.5 + nxt * 0.25;
    }
    smoothed = next;
  }

  const pts = smoothed.map((rM, i) => {
    const ang = (Math.PI * 2 * i) / N;
    return [lat + (rM * Math.sin(ang)) / 111_320, lon + (rM * Math.cos(ang)) / (111_320 * cosLat)];
  });
  const res = {
    pts,
    minM: Math.round(Math.min(...smoothed)),
    maxM: Math.round(Math.max(...smoothed)),
    obstacles: [...hitNames],
  };
  _rfContourCache.set(cacheKey, res);
  return res;
}

/**
 * Stage 3 Stationary Repeater Planner — ONLY active once 3+ live FLRC RF subnets exist.
 * Suggests midpoint / elevated ridge relay coordinates between non-overlapping RF subnets.
 */
function computeCandidateStationaryRepeaters(rfSubnets) {
  if (!Array.isArray(rfSubnets) || rfSubnets.length < 3) return [];
  const candidates = [];
  for (let i = 0; i < rfSubnets.length; i++) {
    for (let j = i + 1; j < rfSubnets.length; j++) {
      const a = rfSubnets[i];
      const b = rfSubnets[j];
      const cosM = Math.cos((((a.lat + b.lat) * 0.5) * Math.PI) / 180);
      const distM = Math.hypot((a.lat - b.lat) * 111_320, (a.lon - b.lon) * 111_320 * cosM);
      if (distM <= a.rfRadiusM + b.rfRadiusM || distM > 14_000) continue;

      let midLat = (a.lat + b.lat) * 0.5;
      let midLon = (a.lon + b.lon) * 0.5;
      let terrainHint = 'Midpoint Rooftop Relay';
      for (const rd of LOCAL_RF_TERRAIN_RIDGES) {
        const dRidge = Math.hypot((rd.lat - midLat) * 111_320, (rd.lon - midLon) * 111_320 * cosM);
        if (dRidge < 2200) {
          midLat = rd.lat;
          midLon = rd.lon;
          terrainHint = `${rd.name} (${rd.peakM}m Crest LOS)`;
          break;
        }
      }
      candidates.push({
        id: `plan-${a.subnetId}-${b.subnetId}`,
        label: `Planned Relay (${a.shortCode}⇄${b.shortCode})`,
        lat: midLat,
        lon: midLon,
        terrainHint,
        distKm: (distM / 1000).toFixed(1),
        subnetA: a,
        subnetB: b,
      });
    }
  }
  return candidates;
}

function fitAllSubnetsCamera(animate = true) {
  const canvas = document.getElementById('subnetNetworkCanvas');
  const rect = canvas?.parentElement?.getBoundingClientRect();
  const cssW = Math.max(480, Math.floor(rect?.width || 1100));
  const cssH = Math.max(320, Math.floor(rect?.height || 680));
  const { usableW, usableH } = getMapViewportCenter(cssW, cssH);
  const subs = [...getSubnetCatalog().values()];
  if (!subs.length) return;

  // Bound the full directional RF coverage footprints of all online FLRC subnets
  const samplePts = [];
  for (const s of subs) {
    if (s.contour?.pts?.length) {
      for (const p of s.contour.pts) samplePts.push(p);
    } else {
      samplePts.push([s.lat, s.lon]);
    }
  }

  const xs = samplePts.map(([la, lo]) => lonToMercPx(lo, 0));
  const ys = samplePts.map(([la]) => latToMercPx(la, 0));
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  const centerLon = mercPxToLon((minX + maxX) * 0.5, 0);
  const centerLat = mercPxToLat((minY + maxY) * 0.5, 0);
  const minSpan = (0.026 / 360) * 256;
  const dx = Math.max(maxX - minX, minSpan);
  const dy = Math.max(maxY - minY, minSpan * 0.8);
  const padW = Math.max(180, usableW - 140);
  const padH = Math.max(140, usableH - 130);
  const zoom = Math.max(MAP_MIN_ZOOM, Math.min(14.6, Math.min(Math.log2(padW / dx), Math.log2(padH / dy))));
  flyMapTo(centerLat, centerLon, zoom, animate ? 580 : 0);
}

function chooseScaleBarSpec(metersPerPx, maxBarPx = 110) {
  const maxM = metersPerPx * maxBarPx;
  const steps = [25, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 25_000, 50_000, 100_000, 500_000];
  let best = steps[0];
  for (const s of steps) {
    if (s <= maxM) best = s;
    else break;
  }
  return {
    px: Math.max(24, Math.round(best / metersPerPx)),
    label: best >= 1000 ? `${best / 1000} km` : `${best} m`,
  };
}

function updateMapInspectorCard() {
  const card = document.getElementById('mapInspectorCard');
  if (!card) return;
  const catalog = getSubnetCatalog();
  const rfSubnets = [...catalog.values()];
  ensureDefaultMapSelection();

  const avEl = document.getElementById('miAvatar');
  const nameEl = document.getElementById('miName');
  const subEl = document.getElementById('miSubline');
  const tierEl = document.getElementById('miTierBadge');
  const boxHdrEl = document.getElementById('miBoxHeaderLbl');
  const homeEl = document.getElementById('miHomeSubnetName');
  const freqEl = document.getElementById('miFreqBadge');
  const geoEl = document.getElementById('miGeoCoords');
  const rfNoteEl = document.getElementById('miRfImpedimentNote');
  const zoomBtn = document.getElementById('btnMiZoomHere');
  const chainEl = document.getElementById('miRouteChain');
  const metEl = document.getElementById('miRouteMetrics');

  const peerActBox = document.getElementById('miActionButtons');
  const btnMsg = document.getElementById('btnMiMessage');
  const btnVoice = document.getElementById('btnMiVoice');
  const btnVideo = document.getElementById('btnMiVideo');
  const btnConn = document.getElementById('btnMiConnect');
  const btnVouch = document.getElementById('btnMiVouch');

  // MODE A: Candidate Stationary Repeater Selected (only when >= 3 RF subnets online)
  if (selectedMapEntity?.kind === 'planned_repeater') {
    const cand = computeCandidateStationaryRepeaters(rfSubnets).find((c) => c.id === selectedMapEntity.id);
    if (cand) {
      avEl.textContent = '📐';
      avEl.style.background = 'linear-gradient(135deg, #0ea5e9, #1d4ed8)';
      nameEl.textContent = cand.label;
      subEl.textContent = `${cand.terrainHint} • ${cand.distKm} km Span`;
      tierEl.textContent = '📐 Planned Relay';
      if (boxHdrEl) boxHdrEl.textContent = 'STATIONARY REPEATER BRIDGE PLAN';
      homeEl.textContent = `${cand.subnetA.shortCode} (${cand.subnetA.freqMhz}) ⇄ ${cand.subnetB.shortCode} (${cand.subnetB.freqMhz})`;
      freqEl.textContent = 'Dual-Ch RF';
      if (geoEl) geoEl.textContent = `📍 ${formatWgs84(cand.lat, cand.lon, 4)}`;
      if (rfNoteEl) {
        rfNoteEl.textContent = `📡 Recommended stationary repeater site to convert intermittent mobile-repeater carries into a continuous RF bridge.`;
        rfNoteEl.classList.add('clear');
      }
      if (zoomBtn) {
        zoomBtn.dataset.lat = String(cand.lat);
        zoomBtn.dataset.lon = String(cand.lon);
        zoomBtn.dataset.zoom = '14.0';
      }
      chainEl.innerHTML = `
        <div class="lc-mi-hop-step"><span>📡 <strong>${esc(cand.subnetA.name)}</strong> (${esc(cand.subnetA.subnetId)})</span></div>
        <div class="lc-mi-hop-step"><span class="lc-mi-hop-arrow">⇅</span><span style="color:#7dd3fc;"><strong>${esc(cand.terrainHint)}</strong></span></div>
        <div class="lc-mi-hop-step"><span>📡 <strong>${esc(cand.subnetB.name)}</strong> (${esc(cand.subnetB.subnetId)})</span></div>
      `;
      metEl.textContent = `Stage 3 Stationary Repeater Recommendation`;
      if (peerActBox) peerActBox.style.display = 'none';
      return;
    }
  }

  // MODE B: Live Peer Selected Inside Home RF Subnet
  if (selectedMapEntity?.kind === 'peer') {
    const myId = getMyIdentityAddr();
    const peer = getMapVisiblePeers().find((p) => p.identity === selectedMapEntity.id && p.identity !== myId);
    if (peer) {
      const s = peer.subnetInfo || rfSubnets[0];
      const peersInSameSub = getMapVisiblePeers().filter((p) => p.homeSubnet === (peer.homeSubnet || ownHomeSubnetId));
      const idxInSub = Math.max(0, peersInSameSub.findIndex((p) => p.identity === peer.identity));
      const peerGeo = getPeerGeoLocation(peer, s, idxInSub, peersInSameSub.length);
      avEl.textContent = initialsOf(peer.displayLabel);
      avEl.style.background = 'linear-gradient(135deg, #10b981, #0284c7)';
      nameEl.textContent = peer.displayLabel;
      subEl.textContent = `${peer.handle || shortAddr(peer.identity)} • ${peer.subLabel || 'Subnet Member'}`;
      tierEl.textContent = peer.friendTier ? TIER_LABELS[peer.friendTier] : '🌐 Subnet Peer';
      if (boxHdrEl) boxHdrEl.textContent = 'HOME RF SUBNET & PEER DISTANCE';
      homeEl.textContent = s?.name || 'Subnet 1 — Marine Parade RF';
      freqEl.textContent = s?.freqMhz || '915.0 MHz';
      if (geoEl) geoEl.textContent = `📍 ${formatWgs84(peerGeo.lat, peerGeo.lon, 4)}`;
      if (rfNoteEl) {
        rfNoteEl.textContent = peer.inRfRange
          ? `✅ Within ≤500m Direct Single-Hop RF Zone (${peer.distanceM}m away)`
          : `📡 Inside ${s?.shortCode || 'S1'} Subnet Coverage (${peer.distanceM !== null ? `${peer.distanceM}m` : 'Local BFT'})`;
        rfNoteEl.classList.add('clear');
      }
      if (zoomBtn) {
        zoomBtn.dataset.lat = String(peerGeo.lat);
        zoomBtn.dataset.lon = String(peerGeo.lon);
        zoomBtn.dataset.zoom = '14.8';
      }
      chainEl.innerHTML = buildHopChainHtml(s);
      metEl.textContent = `Same RF Subnet • ${peer.distanceM !== null ? `${peer.distanceM}m` : '0 Hops'} • Trust ${peer.trustScore ?? 68}`;

      if (peerActBox) peerActBox.style.display = 'flex';
      btnMsg.dataset.peerTarget = peer.identity;
      btnMsg.textContent = `💬 Open E2EE DM (${peer.displayLabel.split(' ')[0]})`;
      btnVoice.style.display = 'inline-flex';
      btnVideo.style.display = 'inline-flex';
      btnVoice.dataset.peerTarget = peer.identity;
      btnVideo.dataset.peerTarget = peer.identity;
      btnVoice.textContent = '🎙️ Voice Call';
      btnVideo.textContent = '📹 HD Video';
      if (btnConn) {
        btnConn.style.display = !peer.friendTier ? 'inline-flex' : 'none';
        btnConn.dataset.peerTarget = peer.identity;
      }
      if (btnVouch) {
        btnVouch.style.display = peer.inRfRange ? 'inline-flex' : 'none';
        btnVouch.dataset.peerTarget = peer.identity;
      }
      return;
    }
  }

  // MODE C (Default): Online FLRC RF Subnet Selected
  const sub = catalog.get(selectedMapEntity?.id) || rfSubnets[0];
  if (!sub) return;
  const minKm = (sub.contour.minM / 1000).toFixed(2);
  const maxKm = (sub.contour.maxM / 1000).toFixed(2);

  avEl.textContent = sub.shortCode;
  avEl.style.background = `linear-gradient(135deg, ${sub.accent}, #0f172a)`;
  nameEl.textContent = sub.name;
  subEl.textContent = `ID ${sub.subnetId} • LR2021 Sub-GHz FLRC`;
  tierEl.textContent = sub.isHome ? '🟢 Home RF' : '🚗 Roamer Heard';
  if (boxHdrEl) boxHdrEl.textContent = 'RF COVERAGE FOOTPRINT & TELEMETRY';
  homeEl.textContent = `Tip #${sub.tipHeight.toLocaleString()} • ${sub.validatorCount} Validators`;
  freqEl.textContent = sub.freqMhz;
  if (geoEl) geoEl.textContent = `📍 ${formatWgs84(sub.lat, sub.lon, 4)}`;
  if (rfNoteEl) {
    const obsHint = sub.contour.obstacles[0]
      ? `attenuated to ~${minKm} km by ${sub.contour.obstacles[0]}`
      : `~${minKm} km inland`;
    rfNoteEl.textContent = `📡 Range ~${maxKm} km over clear coastal LOS; ${obsHint}`;
    rfNoteEl.classList.add('clear');
  }
  if (zoomBtn) {
    zoomBtn.dataset.lat = String(sub.lat);
    zoomBtn.dataset.lon = String(sub.lon);
    zoomBtn.dataset.zoom = '13.9';
  }
  chainEl.innerHTML = buildHopChainHtml(sub);
  metEl.textContent = sub.isHome
    ? `${sub.freqMhz} FLRC • ${sub.minRssiDbm} dBm • Only RF Subnets Displayed`
    : `Discovered ${formatAgeShort(sub.ageMs)} via Mobile Repeater • ${sub.minRssiDbm} dBm`;
  if (peerActBox) peerActBox.style.display = 'none';
}

function drawHexContour(ctx, cx, cy, r) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 6;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawRoundedPill(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawLocalRfPropagationBaseMap(ctx, cssW, cssH, viewCx, viewCy, metersPerPx) {
  const toScreen = (lat, lon) => geoToScreenPt(lat, lon, mapCam, viewCx, viewCy);

  // 1. Open Sea / Strait Over-Water Ducting Medium (`0 dB` Clear Fresnel Zone)
  const seaGrad = ctx.createRadialGradient(viewCx, viewCy, 40, viewCx, viewCy, Math.max(cssW, cssH) * 0.9);
  seaGrad.addColorStop(0, '#07162b');
  seaGrad.addColorStop(1, '#040b18');
  ctx.fillStyle = seaGrad;
  ctx.fillRect(0, 0, cssW, cssH);

  // Subtle sea-surface RF ducting wave ticks in Singapore & Johor Straits
  ctx.save();
  ctx.font = 'italic 9.5px JetBrains Mono, monospace';
  ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
  ctx.textAlign = 'center';
  const [straitX, straitY] = toScreen(1.258, 103.895);
  if (straitX > 40 && straitX < cssW - 40 && straitY > 40 && straitY < cssH - 30) {
    ctx.fillText('🌊 SINGAPORE STRAIT — OVER-WATER LOS DUCTING (0 dB CLUTTER)', straitX, straitY);
  }
  const [johorX, johorY] = toScreen(1.438, 103.895);
  if (johorX > 40 && johorX < cssW - 40 && johorY > 40 && johorY < cssH - 30) {
    ctx.fillText('🌊 JOHOR STRAIT (0 dB WATER CHANNEL)', johorX, johorY);
  }
  ctx.restore();

  // 2. Landmass Base Ground Plane
  ctx.save();
  for (let i = 0; i < LOCAL_RF_LANDMASSES.length; i++) {
    const ring = LOCAL_RF_LANDMASSES[i];
    const isNeighborCoast = i === LOCAL_RF_LANDMASSES.length - 1;
    ctx.beginPath();
    ring.forEach(([lon, lat], idx) => {
      const [sx, sy] = toScreen(lat, lon);
      if (idx === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
    ctx.closePath();
    ctx.fillStyle = isNeighborCoast ? '#0b1526' : '#0f1d33';
    ctx.fill();
    ctx.strokeStyle = isNeighborCoast ? 'rgba(56, 189, 248, 0.16)' : 'rgba(56, 189, 248, 0.36)';
    ctx.lineWidth = isNeighborCoast ? 1.0 : 1.4;
    ctx.stroke();
  }
  ctx.restore();

  // 3. Inland Reservoirs & Marina Over-Water LOS Basins
  ctx.save();
  for (const wb of LOCAL_RF_WATER_BASINS) {
    ctx.beginPath();
    wb.ring.forEach(([lon, lat], idx) => {
      const [sx, sy] = toScreen(lat, lon);
      if (idx === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
    ctx.closePath();
    ctx.fillStyle = '#06182e';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    if (mapCam.zoom >= 12.6) {
      const [lx, ly] = toScreen(wb.lat, wb.lon);
      ctx.font = '8.8px JetBrains Mono, monospace';
      ctx.fillStyle = 'rgba(125, 211, 252, 0.65)';
      ctx.textAlign = 'center';
      ctx.fillText(wb.shortLabel, lx, ly);
    }
  }
  ctx.restore();

  // 4. Dense Wet Tropical Canopy Absorption Zones (`-12..-14 dB/km` at 915 MHz)
  if (mapShowClutter) {
    ctx.save();
    for (const fz of LOCAL_RF_FOLIAGE_ZONES) {
      ctx.beginPath();
      fz.ring.forEach(([lon, lat], idx) => {
        const [sx, sy] = toScreen(lat, lon);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(22, 163, 74, 0.13)';
      ctx.fill();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.36)';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.setLineDash([]);

      const [fx, fy] = toScreen(fz.lat, fz.lon);
      ctx.font = '600 9px JetBrains Mono, monospace';
      ctx.fillStyle = 'rgba(134, 239, 172, 0.72)';
      ctx.textAlign = 'center';
      ctx.fillText(fz.shortLabel, fx, fy);
    }
    ctx.restore();
  }

  // 5. Topographic Elevation Contours & Knife-Edge Ridge Obstacles (`45m..163m ASL`)
  if (mapShowTerrain) {
    ctx.save();
    for (const rd of LOCAL_RF_TERRAIN_RIDGES) {
      const [cx, cy] = toScreen(rd.lat, rd.lon);
      const [ex] = toScreen(rd.lat, rd.lon + rd.rxDeg);
      const [, ey] = toScreen(rd.lat + rd.ryDeg, rd.lon);
      const baseRx = Math.max(16, Math.abs(ex - cx));
      const baseRy = Math.max(11, Math.abs(ey - cy));
      const rotRad = (rd.rotDeg * Math.PI) / 180;

      rd.levels.forEach((lvl, idx) => {
        const frac = 1 - idx / (rd.levels.length + 0.45);
        ctx.beginPath();
        ctx.ellipse(cx, cy, baseRx * frac, baseRy * frac, rotRad, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(217, 119, 6, ${(0.045 + idx * 0.03).toFixed(3)})`;
        ctx.fill();
        ctx.setLineDash(idx === 0 ? [5, 4] : []);
        ctx.strokeStyle = `rgba(251, 191, 36, ${(0.24 + idx * 0.14).toFixed(2)})`;
        ctx.lineWidth = idx === rd.levels.length - 1 ? 1.5 : 1.0;
        ctx.stroke();
      });
      ctx.setLineDash([]);

      // Ridge Peak Triangle + Elevation / RF Diffraction Callout
      ctx.beginPath();
      ctx.moveTo(cx, cy - 5);
      ctx.lineTo(cx + 5, cy + 4);
      ctx.lineTo(cx - 5, cy + 4);
      ctx.closePath();
      ctx.fillStyle = '#fbbf24';
      ctx.fill();

      const tag = `⛰️ ${rd.name} (${rd.peakM}m • ${rd.lossLabel})`;
      ctx.font = '600 8.8px JetBrains Mono, monospace';
      ctx.fillStyle = 'rgba(253, 230, 138, 0.86)';
      ctx.textAlign = 'center';
      ctx.fillText(tag, cx, cy - baseRy - 5);
    }
    ctx.restore();
  }

  // 6. High-Rise Concrete Canyons & Industrial Steel Clutter (`-15..-28 dB` Multipath/NLOS)
  if (mapShowClutter) {
    const hatch = getClutterHatchPattern(ctx);
    ctx.save();
    for (const uz of LOCAL_RF_URBAN_CLUTTER) {
      ctx.beginPath();
      uz.ring.forEach(([lon, lat], idx) => {
        const [sx, sy] = toScreen(lat, lon);
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
      ctx.fillStyle = hatch || 'rgba(244, 63, 94, 0.18)';
      ctx.fill();
      ctx.strokeStyle = uz.lossDb <= -24 ? 'rgba(251, 113, 133, 0.65)' : 'rgba(251, 113, 133, 0.42)';
      ctx.lineWidth = uz.lossDb <= -24 ? 1.5 : 1.1;
      ctx.stroke();

      // When zoomed in (`z >= 13.0`), render deterministic structural tower block footprints inside clutter polygon
      if (mapCam.zoom >= 13.0) {
        ctx.save();
        ctx.clip();
        const stepDeg = 0.0028;
        const lons = uz.ring.map((p) => p[0]);
        const lats = uz.ring.map((p) => p[1]);
        const minLo = Math.min(...lons);
        const maxLo = Math.max(...lons);
        const minLa = Math.min(...lats);
        const maxLa = Math.max(...lats);
        const bw = Math.max(4, Math.min(22, 115 / metersPerPx));
        const bh = Math.max(4, Math.min(16, 75 / metersPerPx));
        for (let la = minLa; la <= maxLa; la += stepDeg) {
          for (let lo = minLo; lo <= maxLo; lo += stepDeg) {
            const jitter = Math.sin(la * 9500 + lo * 7300) * 0.0007;
            const [bx, by] = toScreen(la + jitter, lo - jitter);
            ctx.fillStyle = 'rgba(244, 63, 94, 0.24)';
            ctx.strokeStyle = 'rgba(253, 164, 175, 0.45)';
            ctx.lineWidth = 0.8;
            ctx.fillRect(bx - bw / 2, by - bh / 2, bw, bh);
            ctx.strokeRect(bx - bw / 2, by - bh / 2, bw, bh);
          }
        }
        ctx.restore();
      }

      const [ux, uy] = toScreen(uz.lat, uz.lon);
      const lbl = `🏙️ ${uz.name} (${uz.lossDb} dB)`;
      ctx.font = 'bold 8.8px JetBrains Mono, monospace';
      const lw = ctx.measureText(lbl).width + 10;
      drawRoundedPill(ctx, ux - lw / 2, uy - 8, lw, 16, 5);
      ctx.fillStyle = 'rgba(38, 10, 22, 0.84)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.45)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.fillStyle = '#fecdd3';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(lbl, ux, uy);
    }
    ctx.restore();
  }

  // 7. Wide Highway Urban Waveguides / Vehicle Roamer Corridors
  ctx.save();
  for (const wg of LOCAL_RF_WAVEGUIDES) {
    ctx.beginPath();
    wg.pts.forEach(([lat, lon], idx) => {
      const [sx, sy] = toScreen(lat, lon);
      if (idx === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 3.0;
    ctx.stroke();
  }
  ctx.restore();

  // 8. Adaptive WGS84 Coordinate Graticule
  const degSpanLon = (cssW / (256 * Math.pow(2, mapCam.zoom))) * 360;
  const steps = [1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005];
  let step = 0.05;
  for (const st of steps) {
    step = st;
    if (degSpanLon / st >= 3.2) break;
  }
  const tl = screenPtToGeo(0, 0, mapCam, viewCx, viewCy);
  const br = screenPtToGeo(cssW, cssH, mapCam, viewCx, viewCy);
  const dec = step < 0.01 ? 3 : step < 0.1 ? 2 : 1;

  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.075)';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
  ctx.font = '9px JetBrains Mono, monospace';
  ctx.lineWidth = 1;

  const minLat = Math.floor(Math.min(tl.lat, br.lat) / step) * step;
  const maxLat = Math.ceil(Math.max(tl.lat, br.lat) / step) * step;
  for (let la = minLat, guard = 0; la <= maxLat && guard < 16; la += step, guard++) {
    const [, sy] = geoToScreenPt(la, mapCam.lon, mapCam, viewCx, viewCy);
    if (sy < 48 || sy > cssH - 24) continue;
    ctx.beginPath();
    ctx.moveTo(0, sy);
    ctx.lineTo(cssW, sy);
    ctx.stroke();
    ctx.fillText(`${Math.abs(la).toFixed(dec)}°${la >= 0 ? 'N' : 'S'}`, 8, sy - 3);
  }

  const minLon = Math.floor(Math.min(tl.lon, br.lon) / step) * step;
  const maxLon = Math.ceil(Math.max(tl.lon, br.lon) / step) * step;
  for (let lo = minLon, guard = 0; lo <= maxLon && guard < 16; lo += step, guard++) {
    const [sx] = geoToScreenPt(mapCam.lat, lo, mapCam, viewCx, viewCy);
    if (sx < 20 || sx > cssW - 20) continue;
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, cssH);
    ctx.stroke();
    ctx.fillText(`${Math.abs(lo).toFixed(dec)}°${lo >= 0 ? 'E' : 'W'}`, sx + 4, cssH - 8);
  }
  ctx.restore();
}

function drawSubnetNetworkMap(nowTs = performance.now()) {
  const canvas = document.getElementById('subnetNetworkCanvas');
  if (!canvas) return;
  const rect = canvas.parentElement?.getBoundingClientRect();
  if (!rect || rect.width < 40 || rect.height < 40) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = Math.floor(rect.width);
  const cssH = Math.floor(rect.height);
  const targetW = Math.floor(cssW * dpr);
  const targetH = Math.floor(cssH * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const curSubnetCount = getSubnetCatalog().length;
  if ((!mapCamInitialized || curSubnetCount > lastAutoFitSubnetCount) && cssW > 200 && cssH > 200) {
    const animateFit = mapCamInitialized && lastAutoFitSubnetCount > 0;
    mapCamInitialized = true;
    lastAutoFitSubnetCount = curSubnetCount;
    fitAllSubnetsCamera(animateFit);
  }

  // Advance smooth camera fly-to animation if active
  if (mapFlyAnim) {
    const t = Math.min(1, (nowTs - mapFlyAnim.startTs) / mapFlyAnim.durMs);
    const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    mapCam.lat = mapFlyAnim.startLat + (mapFlyAnim.endLat - mapFlyAnim.startLat) * ease;
    mapCam.lon = mapFlyAnim.startLon + (mapFlyAnim.endLon - mapFlyAnim.startLon) * ease;
    mapCam.zoom = mapFlyAnim.startZ + (mapFlyAnim.endZ - mapFlyAnim.startZ) * ease;
    if (t >= 1) mapFlyAnim = null;
  }

  const { cx: viewCx, cy: viewCy } = getMapViewportCenter(cssW, cssH);
  const toScreen = (lat, lon) => geoToScreenPt(lat, lon, mapCam, viewCx, viewCy);
  const metersPerPx =
    (156543.03392 * Math.cos((mapCam.lat * Math.PI) / 180)) / Math.pow(2, mapCam.zoom);

  // Update Live Coordinate & Scale Bar HUD
  const hudLatLon = document.getElementById('lblMapLatLon');
  if (hudLatLon) {
    const dispGeo = mapHoverGeo || mapCam;
    const gDec = mapCam.zoom >= 13.5 ? 4 : 3;
    hudLatLon.textContent = `${formatWgs84(dispGeo.lat, dispGeo.lon, gDec)} • z${mapCam.zoom.toFixed(1)}`;
  }
  const scaleSpec = chooseScaleBarSpec(metersPerPx, 105);
  const scaleLine = document.getElementById('mapScaleBarLine');
  const scaleLbl = document.getElementById('mapScaleBarLabel');
  if (scaleLine) scaleLine.style.width = `${scaleSpec.px}px`;
  if (scaleLbl) scaleLbl.textContent = scaleSpec.label;

  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(dpr, dpr);

  // 1. Render 100% Local On-Chain RF Propagation & Impediment Base Map (Zero External APIs)
  drawLocalRfPropagationBaseMap(ctx, cssW, cssH, viewCx, viewCy, metersPerPx);

  const rfSubnets = [...getSubnetCatalog().values()];
  const homeSub = rfSubnets.find((s) => s.isHome) || rfSubnets[0];
  const subnetHitList = [];
  const topHitList = [];

  // 2. Draw Mobile Repeater Relay Trails ONLY when foreign FLRC RF subnets have been heard
  for (const sub of rfSubnets) {
    if (sub.isHome || !homeSub) continue;
    const [hx, hy] = toScreen(homeSub.lat, homeSub.lon);
    const [fx, fy] = toScreen(sub.lat, sub.lon);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(fx, fy);
    ctx.setLineDash([7, 5]);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.setLineDash([]);

    const mx = (hx + fx) * 0.5;
    const my = (hy + fy) * 0.5;
    const repTag = `🚗 via Repeater ${sub.viaRepeaters[0]?.slice(0, 8) || 'Roamer'} (${formatAgeShort(sub.ageMs)})`;
    ctx.font = 'bold 8.8px JetBrains Mono, monospace';
    const rw = ctx.measureText(repTag).width + 12;
    drawRoundedPill(ctx, mx - rw / 2, my - 9, rw, 18, 6);
    ctx.fillStyle = 'rgba(69, 26, 3, 0.92)';
    ctx.fill();
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#fde68a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(repTag, mx, my);
    ctx.restore();
  }

  // 3. Draw Each Online FLRC RF Subnet's Directional Coverage Footprint + Validators
  for (const sub of rfSubnets) {
    const [cx, cy] = toScreen(sub.lat, sub.lon);
    const contourScreen = (sub.contour?.pts || []).map(([la, lo]) => toScreen(la, lo));
    const isSel = selectedMapEntity?.kind === 'subnet' && selectedMapEntity.id === sub.subnetId;
    const isHov = hoveredMapEntity?.kind === 'subnet' && hoveredMapEntity.id === sub.subnetId;

    if (contourScreen.length >= 3) {
      let maxScreenR = 40;
      for (const [px, py] of contourScreen) {
        const d = Math.hypot(px - cx, py - cy);
        if (d > maxScreenR) maxScreenR = d;
      }

      ctx.save();
      ctx.beginPath();
      contourScreen.forEach(([px, py], i) => {
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();

      const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, maxScreenR);
      if (sub.isHome) {
        grad.addColorStop(0, 'rgba(16, 185, 129, 0.24)');
        grad.addColorStop(0.68, 'rgba(16, 185, 129, 0.11)');
        grad.addColorStop(1, 'rgba(16, 185, 129, 0.03)');
        ctx.fillStyle = grad;
        ctx.strokeStyle = isSel ? '#ffffff' : '#34d399';
      } else {
        grad.addColorStop(0, 'rgba(251, 191, 36, 0.24)');
        grad.addColorStop(0.7, 'rgba(251, 191, 36, 0.10)');
        grad.addColorStop(1, 'rgba(251, 191, 36, 0.02)');
        ctx.fillStyle = grad;
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = isSel ? '#ffffff' : '#fbbf24';
      }
      ctx.lineWidth = isSel || isHov ? 2.8 : 2.0;
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);

      // Directional range callouts on North (attenuated) and South/SE (coastal LOS) edges of Home RF Subnet
      if (sub.isHome && maxScreenR >= 75) {
        const southPt = contourScreen[Math.floor(contourScreen.length * 0.78)]; // ~SSE over strait
        const northPt = contourScreen[Math.floor(contourScreen.length * 0.25)]; // North into Katong slabs
        ctx.font = 'bold 8.8px JetBrains Mono, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        if (southPt) {
          const sLbl = `📡 ~${(sub.contour.maxM / 1000).toFixed(2)} km Clear Coastal LOS`;
          const sw = ctx.measureText(sLbl).width + 12;
          drawRoundedPill(ctx, southPt[0] - sw / 2, southPt[1] - 9, sw, 17, 6);
          ctx.fillStyle = 'rgba(6, 44, 34, 0.90)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.65)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = '#a7f3d0';
          ctx.fillText(sLbl, southPt[0], southPt[1]);
        }

        if (northPt && sub.contour.minM < sub.contour.maxM - 150) {
          const nLbl = `🏙️ ~${(sub.contour.minM / 1000).toFixed(2)} km (-15 dB Slab Attenuation)`;
          const nw = ctx.measureText(nLbl).width + 12;
          drawRoundedPill(ctx, northPt[0] - nw / 2, northPt[1] - 9, nw, 17, 6);
          ctx.fillStyle = 'rgba(38, 10, 22, 0.90)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(251, 113, 133, 0.55)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = '#fecdd3';
          ctx.fillText(nLbl, northPt[0], northPt[1]);
        }
      }
      ctx.restore();

      subnetHitList.push({ kind: 'subnet', id: sub.subnetId, x: cx, y: cy, r: maxScreenR * 0.92 });
    }

    // Inner `<=500m` Direct Single-Hop Peer-to-Peer RF Ring
    const directPxR = sub.directRfM / metersPerPx;
    if (sub.isHome && directPxR >= 18) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, directPxR, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
      ctx.fill();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.setLineDash([]);

      if (directPxR >= 36) {
        ctx.font = '600 8.5px JetBrains Mono, monospace';
        ctx.fillStyle = '#7dd3fc';
        ctx.textAlign = 'center';
        ctx.fillText('≤500m Direct P2P RF Zone', cx, cy - directPxR - 6);
      }
      ctx.restore();
    }

    // Plot Running Hardware Validators (`V1..V3`) around Subnet Center
    const vRingPx = Math.max(22, Math.min(44, 150 / metersPerPx));
    (sub.validators || []).forEach((v, idx) => {
      const ang = -Math.PI / 2 + (Math.PI * 2 * idx) / sub.validators.length;
      const vx = cx + Math.cos(ang) * vRingPx;
      const vy = cy + Math.sin(ang) * vRingPx;
      ctx.save();
      ctx.beginPath();
      ctx.arc(vx, vy, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = sub.isHome ? '#059669' : '#d97706';
      ctx.fill();
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 7.8px JetBrains Mono, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`V${v.slot}`, vx, vy);
      ctx.restore();
    });

    // Subnet Header Banner Pill above/below Subnet Center
    ctx.save();
    const hdrTxt = `${sub.name} (${sub.freqMhz} • Tip #${sub.tipHeight.toLocaleString()})`;
    ctx.font = 'bold 9.6px Inter, system-ui, sans-serif';
    const hw = ctx.measureText(hdrTxt).width + 14;
    const hy = cy + (sub.isHome ? Math.max(vRingPx + 24, directPxR + 16) : vRingPx + 20);
    drawRoundedPill(ctx, cx - hw / 2, hy - 9, hw, 19, 7);
    ctx.fillStyle = 'rgba(7, 13, 26, 0.92)';
    ctx.fill();
    ctx.strokeStyle = isSel ? '#ffffff' : sub.accent;
    ctx.lineWidth = isSel ? 1.8 : 1.2;
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(hdrTxt, cx, hy);
    ctx.restore();

    topHitList.push({ kind: 'subnet', id: sub.subnetId, x: cx, y: cy, r: 24 });
  }

  // 4. Stage 3 Stationary Repeater Planner (ONLY drawn if 3+ RF subnets online AND user toggled planner)
  if (rfSubnets.length >= 3 && mapShowRepeaterPlanner) {
    const planned = computeCandidateStationaryRepeaters(rfSubnets);
    for (const p of planned) {
      const [rx, ry] = toScreen(p.lat, p.lon);
      const [ax, ay] = toScreen(p.subnetA.lat, p.subnetA.lon);
      const [bx, by] = toScreen(p.subnetB.lat, p.subnetB.lon);
      const isSel = selectedMapEntity?.kind === 'planned_repeater' && selectedMapEntity.id === p.id;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(rx, ry);
      ctx.lineTo(bx, by);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.moveTo(rx, ry - 10);
      ctx.lineTo(rx + 10, ry);
      ctx.lineTo(rx, ry + 10);
      ctx.lineTo(rx - 10, ry);
      ctx.closePath();
      ctx.fillStyle = '#0284c7';
      ctx.fill();
      ctx.strokeStyle = isSel ? '#ffffff' : '#bae6fd';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      topHitList.push({ kind: 'planned_repeater', id: p.id, x: rx, y: ry, r: 16 });
    }
  }

  // 5. Plot Real Live Peers + `YOU` Inside Home RF Subnet
  const actor = getActiveActor();
  const myGeo = getMyGeoLocation(homeSub);
  const myScreen = toScreen(myGeo.lat, myGeo.lon);
  const visiblePeers = getMapVisiblePeers();

  if (mapCam.zoom >= 12.8 || selectedMapEntity?.kind === 'peer') {
    const orbitBlend = Math.max(0, Math.min(1, (13.4 - mapCam.zoom) / 1.1));
    visiblePeers.forEach((peer, idx) => {
      const sub = peer.subnetInfo || homeSub;
      if (!sub) return;
      const [scx, scy] = toScreen(sub.lat, sub.lon);
      const pGeo = getPeerGeoLocation(peer, sub, idx, visiblePeers.length);
      const [gx, gy] = toScreen(pGeo.lat, pGeo.lon);
      const angle = -Math.PI / 4 + (Math.PI * 2 * idx) / Math.max(1, visiblePeers.length);
      const ox = scx + Math.cos(angle) * 58;
      const oy = scy + Math.sin(angle) * 58;
      const px = gx * (1 - orbitBlend) + ox * orbitBlend;
      const py = gy * (1 - orbitBlend) + oy * orbitBlend;
      const isSel = selectedMapEntity?.kind === 'peer' && selectedMapEntity.id === peer.identity;
      const avR = isSel ? 13.5 : 10.5;

      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, avR, 0, Math.PI * 2);
      ctx.fillStyle = peer.friendTier >= 2 ? '#059669' : '#0284c7';
      ctx.fill();
      ctx.strokeStyle = isSel ? '#ffffff' : '#6ee7b7';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 8.5px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(initialsOf(peer.displayLabel), px, py);
      ctx.restore();

      topHitList.push({ kind: 'peer', id: peer.identity, x: px, y: py, r: avR + 5 });
    });
  }

  // Draw `YOU` Pin
  ctx.save();
  ctx.beginPath();
  ctx.arc(myScreen[0], myScreen[1], 13, 0, Math.PI * 2);
  ctx.fillStyle = '#10b981';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 8.2px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('YOU', myScreen[0], myScreen[1]);

  if (mapCam.zoom >= 13.1) {
    const myTag = `${actor.nickname} (You)`;
    ctx.font = 'bold 9px Inter, system-ui, sans-serif';
    const mw = ctx.measureText(myTag).width + 12;
    drawRoundedPill(ctx, myScreen[0] - mw / 2, myScreen[1] - 29, mw, 15, 6);
    ctx.fillStyle = 'rgba(6, 78, 59, 0.94)';
    ctx.fill();
    ctx.fillStyle = '#ecfdf5';
    ctx.fillText(myTag, myScreen[0], myScreen[1] - 21.5);
  }
  ctx.restore();

  ctx.restore();
  mapHitRegions = [...subnetHitList, ...topHitList];
}

function startNetworkMapLoop() {
  if (mapAnimRaf) return;
  const step = (ts) => {
    if (activeRailMode !== 'map') {
      mapAnimRaf = 0;
      return;
    }
    drawSubnetNetworkMap(ts);
    mapAnimRaf = requestAnimationFrame(step);
  };
  mapAnimRaf = requestAnimationFrame(step);
}

function stopNetworkMapLoop() {
  if (mapAnimRaf) {
    cancelAnimationFrame(mapAnimRaf);
    mapAnimRaf = 0;
  }
}

function bindNetworkMapInteractions() {
  const canvas = document.getElementById('subnetNetworkCanvas');
  if (!canvas) return;

  const getLocalXY = (ev) => {
    const rect = canvas.getBoundingClientRect();
    const pt = ev.touches && ev.touches.length ? ev.touches[0] : ev;
    return { x: pt.clientX - rect.left, y: pt.clientY - rect.top, w: rect.width, h: rect.height };
  };

  const findHit = (ev) => {
    const { x: cx, y: cy } = getLocalXY(ev);
    // Check peer / center pins first, then broad RF subnet footprint
    for (let i = mapHitRegions.length - 1; i >= 0; i--) {
      const h = mapHitRegions[i];
      if (Math.hypot(cx - h.x, cy - h.y) <= h.r) return h;
    }
    return null;
  };

  // Pointer Drag-to-Pan in Web Mercator Pixel Space
  canvas.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    mapFlyAnim = null;
    mapDragging = true;
    mapDragStart = {
      x: ev.clientX,
      y: ev.clientY,
      startMercX: lonToMercPx(mapCam.lon, mapCam.zoom),
      startMercY: latToMercPx(mapCam.lat, mapCam.zoom),
      z: mapCam.zoom,
      moved: false,
    };
  });

  window.addEventListener('mousemove', (ev) => {
    if (mapDragging) {
      const dx = ev.clientX - mapDragStart.x;
      const dy = ev.clientY - mapDragStart.y;
      if (Math.hypot(dx, dy) > 4) mapDragStart.moved = true;
      mapCam.lon = mercPxToLon(mapDragStart.startMercX - dx, mapDragStart.z);
      mapCam.lat = mercPxToLat(mapDragStart.startMercY - dy, mapDragStart.z);
      drawSubnetNetworkMap();
      return;
    }
    if (activeRailMode === 'map' && ev.target === canvas) {
      const { x, y, w, h } = getLocalXY(ev);
      const { cx, cy } = getMapViewportCenter(w, h);
      mapHoverGeo = screenPtToGeo(x, y, mapCam, cx, cy);
      const hit = findHit(ev);
      hoveredMapEntity = hit ? { kind: hit.kind, id: hit.id } : null;
      canvas.style.cursor = hit ? 'pointer' : 'grab';
    }
  });

  window.addEventListener('mouseup', (ev) => {
    if (!mapDragging) return;
    const wasClick = !mapDragStart.moved;
    mapDragging = false;
    if (wasClick) {
      const hit = findHit(ev);
      if (hit) {
        selectedMapEntity = { kind: hit.kind, id: hit.id };
        renderNetworkMapSidebar();
        drawSubnetNetworkMap();
      }
    }
  });

  canvas.addEventListener('mouseleave', () => {
    mapHoverGeo = null;
  });

  // Double-click to zoom in smoothly on any geographic point (or hit entity)
  canvas.addEventListener('dblclick', (ev) => {
    ev.preventDefault();
    const { x, y, w, h } = getLocalXY(ev);
    const { cx, cy } = getMapViewportCenter(w, h);
    const targetGeo = screenPtToGeo(x, y, mapCam, cx, cy);
    flyMapTo(targetGeo.lat, targetGeo.lon, Math.min(MAP_MAX_ZOOM, mapCam.zoom + 1.5), 420);
  });

  // Cursor-Pinned Continuous Wheel Zoom (`EPSG:3857`)
  canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      mapFlyAnim = null;
      const { x, y, w, h } = getLocalXY(ev);
      const { cx, cy } = getMapViewportCenter(w, h);
      const anchor = screenPtToGeo(x, y, mapCam, cx, cy);

      const delta = ev.deltaMode === 1 ? ev.deltaY * 28 : ev.deltaY;
      const nextZ = Math.max(MAP_MIN_ZOOM, Math.min(MAP_MAX_ZOOM, mapCam.zoom - delta * 0.002));
      mapCam.zoom = nextZ;
      mapCam.lon = mercPxToLon(lonToMercPx(anchor.lon, nextZ) - (x - cx), nextZ);
      mapCam.lat = mercPxToLat(latToMercPx(anchor.lat, nextZ) - (y - cy), nextZ);
      drawSubnetNetworkMap();
    },
    { passive: false }
  );

  // Touch 1-Finger Pan + 2-Finger Pinch Zoom
  canvas.addEventListener(
    'touchstart',
    (ev) => {
      mapFlyAnim = null;
      if (ev.touches.length === 2) {
        mapDragging = false;
        mapPinchStartDist = Math.hypot(
          ev.touches[0].clientX - ev.touches[1].clientX,
          ev.touches[0].clientY - ev.touches[1].clientY
        );
        mapPinchStartZoom = mapCam.zoom;
      } else if (ev.touches.length === 1) {
        mapDragging = true;
        mapDragStart = {
          x: ev.touches[0].clientX,
          y: ev.touches[0].clientY,
          startMercX: lonToMercPx(mapCam.lon, mapCam.zoom),
          startMercY: latToMercPx(mapCam.lat, mapCam.zoom),
          z: mapCam.zoom,
          moved: false,
        };
      }
    },
    { passive: true }
  );

  canvas.addEventListener(
    'touchmove',
    (ev) => {
      if (ev.touches.length === 2 && mapPinchStartDist > 10) {
        ev.preventDefault();
        const dist = Math.hypot(
          ev.touches[0].clientX - ev.touches[1].clientX,
          ev.touches[0].clientY - ev.touches[1].clientY
        );
        mapCam.zoom = Math.max(
          MAP_MIN_ZOOM,
          Math.min(MAP_MAX_ZOOM, mapPinchStartZoom + Math.log2(dist / mapPinchStartDist))
        );
        drawSubnetNetworkMap();
      } else if (ev.touches.length === 1 && mapDragging) {
        ev.preventDefault();
        const dx = ev.touches[0].clientX - mapDragStart.x;
        const dy = ev.touches[0].clientY - mapDragStart.y;
        if (Math.hypot(dx, dy) > 4) mapDragStart.moved = true;
        mapCam.lon = mercPxToLon(mapDragStart.startMercX - dx, mapDragStart.z);
        mapCam.lat = mercPxToLat(mapDragStart.startMercY - dy, mapDragStart.z);
        drawSubnetNetworkMap();
      }
    },
    { passive: false }
  );

  canvas.addEventListener('touchend', () => {
    mapDragging = false;
    mapPinchStartDist = 0;
  });

  window.addEventListener('resize', () => {
    if (activeRailMode === 'map') drawSubnetNetworkMap();
  });
}

// Social Network Write Handlers
async function createSocialPostTx(ev) {
  ev.preventDefault();
  const inp = document.getElementById('inpSocialPostText');
  const btn = document.getElementById('btnSubmitSocialPost');
  const text = (inp?.value || '').trim();
  if (!text) return;
  const vis = Number(document.getElementById('selSocialPostVis')?.value || 0);
  try {
    if (btn) btn.disabled = true;
    setStatus('Signing & publishing post to SocialFeed HFS…');
    const actor = await ensureActiveIdentity('LexiComm Social');
    await ensureSocialCharterMember(actor);
    await sendIdentitySocialTx(
      actor.wallet,
      actor.identityAddr,
      socialSuite.feed,
      SlxSocialAbi.createPost(vis, text),
      [],
      'createPost'
    );
    if (inp) inp.value = '';
    setStatus('✅ Published post to Subnet News Feed!');
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function reactSocialPostTx(postId, kind = 1) {
  try {
    setStatus(kind === 2 ? 'Endorsing post on-chain…' : 'Liking post on-chain…');
    const actor = await ensureActiveIdentity('LexiComm Social');
    await ensureSocialCharterMember(actor);
    await sendIdentitySocialTx(
      actor.wallet,
      actor.identityAddr,
      socialSuite.feed,
      SlxSocialAbi.reactPost(Number(postId), Number(kind)),
      [],
      'reactPost'
    );
    setStatus('✅ Reaction recorded on Subnet 1!');
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function commentSocialPostTx(postId, text) {
  if (!text) return;
  try {
    setStatus('Posting comment to SocialFeed…');
    const actor = await ensureActiveIdentity('LexiComm Social');
    await ensureSocialCharterMember(actor);
    await sendIdentitySocialTx(
      actor.wallet,
      actor.identityAddr,
      socialSuite.feed,
      SocialExtraAbi.commentPost(Number(postId), text),
      [],
      'commentPost'
    );
    setStatus('✅ Comment published!');
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function connectWithPeerTx(targetAddrRaw) {
  const targetAddr = String(targetAddrRaw || '').toLowerCase();
  if (!targetAddr) return;
  try {
    const actor = await ensureActiveIdentity('LexiComm Connections');
    await ensureSocialCharterMember(actor);

    // Ensure target is within RF encounter range; if not, walk into RF range automatically!
    const targetMem = (charterState?.members || []).find((m) => m.identityAddr === targetAddr);
    if (targetMem) {
      const myPos = getMyCoordinates();
      const rfR = charterState?.rfRangeM || 500;
      if (distMeters(myPos.xM, myPos.yM, targetMem.xM, targetMem.yM) > rfR - 20) {
        const nx = Math.max(100, targetMem.xM - 35);
        const ny = Math.max(100, targetMem.yM - 35);
        localDraftPos = { xM: nx, yM: ny };
        setStatus(`Walking within ${rfR}m RF range of ${resolveCachedLabelSync(targetAddr)} & sending Connection Handshake…`);
        await sendIdentitySocialTx(
          actor.wallet,
          actor.identityAddr,
          socialSuite.charter,
          SlxSocialAbi.pingPresence(nx, ny),
          [],
          'pingPresenceForConnect'
        );
      } else {
        setStatus(`Sending SLX_RF_ENC_V1 Connection Handshake to ${resolveCachedLabelSync(targetAddr)}…`);
      }
    }

    const nonce = deterministicEncounterNonce(socialSuite.charter, actor.identityAddr, targetAddr);
    const commit = computeEncounterCommit(socialSuite.charter, actor.identityAddr, targetAddr, nonce);
    await sendIdentitySocialTx(
      actor.wallet,
      actor.identityAddr,
      socialSuite.relationships,
      SlxSocialAbi.openEncounterHandshake(targetAddr, 2, commit),
      [targetAddr],
      'openEncounterHandshake'
    );
    setStatus(`✅ Sent mutual Connection Handshake to ${resolveCachedLabelSync(targetAddr)}!`);
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function acceptPeerHandshakeTx(initiatorAddrRaw) {
  const initiatorAddr = String(initiatorAddrRaw || '').toLowerCase();
  if (!initiatorAddr) return;
  try {
    setStatus(`Accepting mutual RF Connection Handshake from ${resolveCachedLabelSync(initiatorAddr)}…`);
    const actor = await ensureActiveIdentity('LexiComm Connections');
    await ensureSocialCharterMember(actor);
    const nonce = deterministicEncounterNonce(socialSuite.charter, initiatorAddr, actor.identityAddr);
    await sendIdentitySocialTx(
      actor.wallet,
      actor.identityAddr,
      socialSuite.relationships,
      SlxSocialAbi.acceptEncounterHandshake(initiatorAddr, nonce),
      [initiatorAddr],
      'acceptEncounterHandshake'
    );
    setStatus(`🎉 Connected with ${resolveCachedLabelSync(initiatorAddr)}! 1:1 E2EE DM & Calls unlocked.`);
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function vouchNeighborTx(subjectAddrRaw) {
  const subjectAddr = String(subjectAddrRaw || '').toLowerCase();
  if (!subjectAddr) return;
  try {
    setStatus(`Vouching neighbor ${resolveCachedLabelSync(subjectAddr)} on SocialCharter…`);
    const actor = await ensureActiveIdentity('LexiComm Social');
    await ensureSocialCharterMember(actor);
    await sendIdentitySocialTx(
      actor.wallet,
      actor.identityAddr,
      socialSuite.charter,
      SocialExtraAbi.vouchNeighbor(subjectAddr),
      [subjectAddr],
      'vouchNeighbor'
    );
    setStatus(`✅ Vouched ${resolveCachedLabelSync(subjectAddr)}! Civic Trust updated.`);
    await syncState();
  } catch (err) {
    setStatus(
      `Vouch requires Civic Trust >= 60 & <=500m RF proximity (${err?.message || String(err)})`,
      true
    );
  }
}

async function pingMyRfPresenceTx(customX = null, customY = null) {
  try {
    const actor = await ensureActiveIdentity('LexiComm RF Proximity');
    const cur = getMyCoordinates();
    const xM = Math.max(50, Math.round(customX !== null ? customX : cur.xM));
    const yM = Math.max(50, Math.round(customY !== null ? customY : cur.yM));
    localDraftPos = { xM, yM };
    setStatus(`Broadcasting RF presence @ (${xM}m, ${yM}m) on SocialCharter…`);
    const existing = (charterState?.members || []).find((m) => m.identityAddr === actor.identityAddr);
    if (!existing) {
      await ensureSocialCharterMember(actor);
    } else {
      await sendIdentitySocialTx(
        actor.wallet,
        actor.identityAddr,
        socialSuite.charter,
        SlxSocialAbi.pingPresence(xM, yM),
        [],
        'pingPresence'
      );
    }
    localDraftPos = null;
    setStatus(`✅ RF Position updated to (${xM}m, ${yM}m)!`);
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function createSocialEventTx(ev) {
  ev.preventDefault();
  const title = (document.getElementById('inpEventTitle')?.value || '').trim();
  const venue = (document.getElementById('inpEventVenue')?.value || '').trim();
  const desc = (document.getElementById('inpEventDesc')?.value || '').trim();
  if (!title || !venue) return;
  try {
    setStatus(`Creating meetup "${title}" on SocialEvents HFS…`);
    const actor = await ensureActiveIdentity('LexiComm Events');
    await ensureSocialCharterMember(actor);
    const pos = getMyCoordinates();
    const curBlk = charterState?.currentBlock || 1000;
    await sendIdentitySocialTx(
      actor.wallet,
      actor.identityAddr,
      socialSuite.events,
      SocialExtraAbi.createEvent(pos.xM, pos.yM, curBlk, curBlk + 200_000, 0, `${title}|${venue}|${desc}`),
      [],
      'createEvent'
    );
    document.getElementById('inpEventTitle').value = '';
    document.getElementById('inpEventVenue').value = '';
    document.getElementById('inpEventDesc').value = '';
    setStatus(`✅ Hosted community event "${title}"!`);
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function checkInSocialEventTx(eventId, evX, evY) {
  try {
    const actor = await ensureActiveIdentity('LexiComm Events');
    await ensureSocialCharterMember(actor);
    const myPos = getMyCoordinates();
    const rfR = charterState?.rfRangeM || 500;
    if (distMeters(myPos.xM, myPos.yM, evX, evY) > rfR - 20) {
      await sendIdentitySocialTx(
        actor.wallet,
        actor.identityAddr,
        socialSuite.charter,
        SlxSocialAbi.pingPresence(evX, evY),
        [],
        'walkToEvent'
      );
    }
    setStatus(`Checking into Event #${eventId} over local RF…`);
    await sendIdentitySocialTx(
      actor.wallet,
      actor.identityAddr,
      socialSuite.events,
      SocialExtraAbi.checkInEvent(Number(eventId)),
      [],
      'checkInEvent'
    );
    setStatus(`✅ RF Event Check-In complete (+2 Civic Trust)!`);
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

// ============================================================================
// 2. Discord Group Rail, 1:1 E2EE DMs & Multi-Topic Group Messaging
// ============================================================================

function renderServerRail() {
  const railBox = document.getElementById('serverRailList');
  const dmBadge = document.getElementById('badgeDmCount');
  const dms = getDmChannels();
  const servers = getGroupServers();

  if (dmBadge) {
    dmBadge.style.display = dms.length > 0 ? 'inline-flex' : 'none';
    dmBadge.textContent = String(dms.length);
  }
  if (!railBox) return;

  const sig =
    `${activeRailMode}:${selectedServerId}:` +
    servers.map((s) => `${s.channelId}:${s.label}:${s.currentKeyEpoch}:${s.topicCount}`).join('|');
  if (railBox.dataset.renderSig === sig) return;
  railBox.dataset.renderSig = sig;

  railBox.innerHTML = servers
    .map((srv) => {
      const label = srv.label || `Group (${srv.memberCount})`;
      const active = activeRailMode === 'server' && srv.channelId === selectedServerId;
      return `
        <button
          type="button"
          class="lc-rail-item${active ? ' active' : ''}"
          data-rail-server="${esc(srv.channelId)}"
          title="${esc(label)} — ${srv.memberCount} members • Key Epoch #${srv.currentKeyEpoch}"
        >
          <span>${esc(initialsOf(label))}</span>
          <span class="lc-rail-badge mono">E${srv.currentKeyEpoch}</span>
        </button>
      `;
    })
    .join('');
}

function renderDmThreadsSidebar() {
  const box = document.getElementById('dmThreadsList');
  if (!box) return;
  const myId = getMyIdentityAddr();
  const dms = getDmChannels();
  const q = peerSearchQuery.trim().toLowerCase();

  const filtered = dms.filter((dm) => {
    if (!q) return true;
    const peer = getCounterpartyOfDm(dm, myId);
    const name = resolveCachedLabelSync(peer).toLowerCase();
    return name.includes(q) || peer.includes(q);
  });

  const activeKey =
    activeConv?.kind === 'channel'
      ? `${activeConv.channelId}:${activeConv.topicId}`
      : activeConv?.kind === 'pending_dm'
        ? `pending:${activeConv.peerAddr}`
        : '';

  const sig =
    `${myId}:${activeKey}:${q}:` +
    filtered.map((d) => `${d.channelId}:${d.currentKeyEpoch}:${d.lastBlock}`).join('|');
  if (box.dataset.renderSig === sig) return;
  box.dataset.renderSig = sig;

  if (!filtered.length) {
    box.innerHTML = `<div class="lc-empty-sm">No 1:1 E2EE threads yet — click any peer below!</div>`;
    return;
  }

  box.innerHTML = filtered
    .map((dm) => {
      const peerAddr = getCounterpartyOfDm(dm, myId);
      const peerName = resolveCachedLabelSync(peerAddr);
      const isSelected = activeConv?.kind === 'channel' && activeConv.channelId === dm.channelId;
      const totalMsgs = (dm.topics || []).reduce((s, t) => s + (t.msgCount || 0), 0);
      return `
        <div class="lc-chan-item${isSelected ? ' active' : ''}" data-open-dm-chan="${esc(dm.channelId)}">
          <div class="lc-chan-left">
            <span class="lc-hash mono">@</span>
            <span class="lc-chan-name">${esc(peerName)}</span>
          </div>
          <div class="lc-chan-QuickActs">
            <span class="lc-mini-cnt mono" title="${totalMsgs} E2EE messages • Key Epoch #${dm.currentKeyEpoch}">Ep#${dm.currentKeyEpoch}</span>
            <button type="button" class="lc-qicon" data-dial-voice="${esc(peerAddr)}" title="1:1 E2EE Voice Call">🎙️</button>
            <button type="button" class="lc-qicon" data-dial-video="${esc(peerAddr)}" title="1:1 E2EE Video Call">📹</button>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderServerTopicsSidebar() {
  const box = document.getElementById('serverTextTopicsList');
  if (!box) return;
  const srv = getGroupServers().find((s) => s.channelId === selectedServerId);
  if (!srv) {
    box.innerHTML = `<div class="lc-empty-sm">Select or form an E2EE Group Server on the left rail.</div>`;
    return;
  }

  const topics =
    activeConv?.kind === 'channel' &&
    activeConv.channelId === srv.channelId &&
    activeConvDetails?.topics?.length
      ? activeConvDetails.topics
      : srv.topics || [];

  box.innerHTML = topics
    .map((t) => {
      const cleanTitle = String(t.title || 'general').replace(/^#+/, '');
      const isAct =
        activeConv?.kind === 'channel' &&
        activeConv.channelId === srv.channelId &&
        Number(activeConv.topicId) === Number(t.topicId);
      return `
        <div
          class="lc-chan-item${isAct ? ' active' : ''}"
          data-open-server-topic="${esc(srv.channelId)}"
          data-topic-id="${t.topicId}"
        >
          <div class="lc-chan-left">
            <span class="lc-hash mono">#</span>
            <span class="lc-chan-name">${esc(cleanTitle)}</span>
          </div>
          <span class="lc-mini-cnt mono">${t.msgCount || 0}</span>
        </div>
      `;
    })
    .join('');
}

async function renderDirectoryAndRecents() {
  const myId = getMyIdentityOrEoa();
  const dirEl = document.getElementById('peerDirectoryList');
  const q = peerSearchQuery.trim().toLowerCase();

  if (dirEl) {
    const listToShow = mergedPeers
      .filter((p) => p.identity !== myId)
      .filter(
        (p) =>
          !q ||
          p.displayLabel.toLowerCase().includes(q) ||
          p.identity.includes(q) ||
          (p.subLabel || '').toLowerCase().includes(q)
      );

    document.getElementById('statProfiles').textContent = String(mergedPeers.length);

    const activePeer = activeConv?.kind === 'pending_dm' ? activeConv.peerAddr : '';
    const dirSig =
      `${myId}::${q}::${activePeer}::` +
      listToShow.map((p) => `${p.identity}:${p.friendTier}:${p.displayLabel}`).join('|');

    if (dirEl.dataset.renderSig !== dirSig) {
      dirEl.dataset.renderSig = dirSig;
      dirEl.innerHTML = listToShow
        .map((p) => {
          const badge = p.friendTier > 0 ? '🤝' : p.inRfRange ? '📶' : '🟢';
          const isSel = activeConv?.kind === 'pending_dm' && activeConv.peerAddr === p.identity;
          return `
            <div class="lc-chan-item${isSel ? ' active' : ''}" data-open-peer-dm="${esc(p.identity)}">
              <div class="lc-chan-left">
                <span style="font-size:11px;">${badge}</span>
                <div style="min-width:0;">
                  <div class="lc-chan-name">${esc(p.displayLabel)}</div>
                  <div class="mono" style="font-size:9.5px;color:var(--lc-txt-2);">${esc(shortAddr(p.identity))} • 🔒 ECIES</div>
                </div>
              </div>
              <div class="lc-chan-QuickActs">
                <button type="button" class="lc-qicon" data-dial-voice="${esc(p.identity)}" title="Voice Call">🎙️</button>
                <button type="button" class="lc-qicon" data-dial-video="${esc(p.identity)}" title="HD Video Call">📹</button>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  const recEl = document.getElementById('recentCallsList');
  if (recEl) {
    const slice = recentCalls.slice(0, 6);
    const recSig =
      myId + '::' + slice.map((c) => `${c.callId}:${c.status}:${c.mediaKind}:${c.updatedBlock}`).join('|');
    if (recEl.dataset.renderSig !== recSig) {
      recEl.dataset.renderSig = recSig;
      if (!slice.length) {
        recEl.innerHTML = `<div class="lc-empty-sm">No recent 1:1 calls.</div>`;
      } else {
        const rows = await Promise.all(
          slice.map(async (c) => {
            const outbound = c.caller === myId;
            const peerAddr = outbound ? c.callee : c.caller;
            const peerName = await resolveDisplayName(peerAddr);
            return `
              <div class="lc-chan-item" data-redial="${esc(peerAddr)}" data-kind="${c.mediaKind}">
                <div class="lc-chan-left">
                  <span>${outbound ? '↗' : '↙'}</span>
                  <div style="min-width:0;">
                    <div class="lc-chan-name">#${c.callId} ${esc(peerName)}</div>
                    <div class="mono" style="font-size:9.5px;color:var(--lc-txt-2);">${esc(c.mediaLabel)} • ${esc(c.statusLabel)}</div>
                  </div>
                </div>
                <span class="lc-mini-cnt mono">Redial</span>
              </div>
            `;
          })
        );
        recEl.innerHTML = rows.join('');
      }
    }
  }
}

function renderActiveRoster(members = [], { isGroup = false, isActiveMember = false } = {}) {
  const myId = getMyIdentityAddr();
  const cntEl = document.getElementById('lblRosterCount');
  const box = document.getElementById('channelMembersList');
  const btnAdd = document.getElementById('btnRosterAdd');
  const btnLeave = document.getElementById('btnRosterLeave');

  if (cntEl) cntEl.textContent = `👥 MEMBERS (${members.length})`;
  if (btnAdd) {
    btnAdd.style.display =
      activeConv?.kind === 'channel' && isActiveMember && members.length < 16 ? 'inline-flex' : 'none';
  }
  if (btnLeave) {
    btnLeave.style.display =
      activeConv?.kind === 'channel' && isActiveMember && members.length > 2 ? 'inline-flex' : 'none';
  }
  if (!box) return;

  if (!members.length) {
    box.innerHTML = `<div class="lc-empty-sm">Select a 1:1 DM or Group Server to inspect verified member keys.</div>`;
    return;
  }

  box.innerHTML = members
    .map((mAddr) => {
      const low = mAddr.toLowerCase();
      const isMe = low === myId;
      const name = resolveCachedLabelSync(low);
      const canRemove = isGroup && isActiveMember && !isMe && members.length > 2;
      return `
        <div class="lc-mem-row">
          <div class="lc-mem-info">
            <div class="lc-mem-name">${esc(name)}${isMe ? ' (You)' : ''}</div>
            <div class="lc-mem-sub mono">${esc(shortAddr(low))} • 🔑 secp256k1</div>
          </div>
          <div class="lc-chan-QuickActs">
            ${!isMe ? `<button type="button" class="lc-qicon" data-dial-video="${esc(low)}" title="1:1 Video Call">📹</button>` : ''}
            ${canRemove ? `<button type="button" class="lc-qicon" data-remove-member="${esc(low)}" title="Remove member &amp; rotate key">✕</button>` : ''}
          </div>
        </div>
      `;
    })
    .join('');
}

function updateTopbarForConversation({
  glyph = '#',
  title = 'Select or create an E2EE channel',
  cipherText = '🔐 secp256k1 ECIES • AES-256-GCM',
  routeBadge = null,
  routeBannerHtml = '',
  isDm = false,
  isGroup = false,
  canRoll = false,
  composerPlaceholder = 'Message — End-to-End Encrypted via secp256k1 ECIES + AES-256-GCM…',
  epochBadge = '🔐 E2EE',
  rekeyRequired = false,
} = {}) {
  if (activeRailMode === 'social' || activeRailMode === 'map') return;
  document.getElementById('lblConvGlyph').textContent = glyph;
  document.getElementById('activeConvTitle').textContent = title;
  document.getElementById('activeConvCipherPill').textContent = cipherText;

  const rb = document.getElementById('activeConvRouteBadge');
  if (rb) {
    if (routeBadge) {
      rb.style.display = 'inline-flex';
      rb.className = `lc-route-pill mono ${routeBadge.cls || ''}`;
      rb.textContent = routeBadge.shortPill;
    } else {
      rb.style.display = 'none';
    }
  }
  const banner = document.getElementById('chatRouteBanner');
  if (banner) {
    if (routeBannerHtml) {
      banner.style.display = 'flex';
      banner.innerHTML = routeBannerHtml;
    } else {
      banner.style.display = 'none';
    }
  }

  document.getElementById('btnTopVoiceCall').style.display = isDm ? 'inline-flex' : 'none';
  document.getElementById('btnTopVideoCall').style.display = isDm ? 'inline-flex' : 'none';
  document.getElementById('btnTopNewTopic').style.display = isGroup ? 'inline-flex' : 'none';
  document.getElementById('btnTopAddMember').style.display = isGroup ? 'inline-flex' : 'none';
  document.getElementById('btnTopRollKey').style.display = canRoll ? 'inline-flex' : 'none';

  document.getElementById('lblComposerEpoch').textContent = epochBadge;
  document.getElementById('inpEciesMessage').placeholder = composerPlaceholder;
  document.getElementById('rekeyRequiredBanner').style.display = rekeyRequired ? 'block' : 'none';
}

const localCrossEnvelopeHistory = new Map(); // peerAddr -> [{ author, text, ts, routeTxt }]

async function sealCrossSubnetAesGcm(_myPrivHex, peerAddr, plaintext) {
  const aesKey32 = crypto.getRandomValues(new Uint8Array(32));
  const cryptoKey = await crypto.subtle.importKey('raw', aesKey32, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = utf8ToBytes(`SLX_XSUB_DM_V2:${String(peerAddr || '').toLowerCase()}`);
  const ctBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, cryptoKey, utf8ToBytes(plaintext));
  let wrappedKeys = [];
  if (eciesClient && typeof eciesClient.fetchMemberEncryptionProfile === 'function') {
    const peerProf = await eciesClient.fetchMemberEncryptionProfile(peerAddr).catch(() => null);
    if (peerProf && (peerProf.hybridKemPub1600 || peerProf.secpPub64)) {
      const { wrapChannelKeyForMembers } = await import('@superlexicon/sdk');
      wrappedKeys = wrapChannelKeyForMembers(aesKey32, [peerProf]);
    }
  }
  return {
    alg: wrappedKeys.length && wrappedKeys[0].wrappedKey?.length > 200
      ? 'HYBRID-MLKEM1024-X25519-AES-256-GCM'
      : 'ECIES-AES-256-GCM',
    ver: 2,
    iv: bytesToHex(iv),
    ct: bytesToHex(new Uint8Array(ctBuf)),
    wrappedKeys: wrappedKeys.map((w) => ({
      member: w.member,
      wrappedHex: bytesToHex(w.wrappedKey),
    })),
  };
}

async function loadAndRenderActiveConversation() {
  const feed = document.getElementById('eciesMessagesFeed');
  if (!feed || activeRailMode === 'social' || activeRailMode === 'map') return;
  const actor = getActiveActor();
  const myId = actor.identityAddr;

  if (!activeConv) {
    feed.innerHTML = `
      <div class="lc-welcome-card">
        <h3>🔐 Select a 1:1 DM or Encrypted Group #Topic</h3>
        <p>Every message is sealed end-to-end with <strong>secp256k1 ECIES + WebCrypto AES-256-GCM</strong> across local and repeater-bridged Subnets.</p>
      </div>
    `;
    renderActiveRoster([], { isGroup: false, isActiveMember: false });
    updateTopbarForConversation();
    return;
  }

  if (activeConv.kind === 'pending_dm') {
    const peerAddr = activeConv.peerAddr.toLowerCase();
    const peerName = await resolveDisplayName(peerAddr);
    const peerEntry = mergedPeers.find((p) => p.identity === peerAddr);
    const subInfo = peerEntry?.subnetInfo || getSubnetCatalog().get(ownHomeSubnetId);
    const rb = formatRouteBadgeInfo(subInfo);
    const isForeign = subInfo && subInfo.tier > 0;
    const members = [myId, peerAddr].filter(Boolean);
    const bannerHtml = isForeign
      ? `<span>🛣️ <strong>Inter-Subnet Route:</strong> ${esc(rb.detail)} (${esc(subInfo.etaLabel)})</span>
         <button type="button" class="lc-btn lc-btn-xs mono" data-focus-map-peer="${esc(peerAddr)}">🗺️ View Path</button>`
      : '';

    updateTopbarForConversation({
      glyph: '@',
      title: peerName,
      cipherText: isForeign
        ? `🔐 Nonce-Free 0x5345 E2EE Envelope → ${subInfo.shortCode}`
        : '🔐 1:1 ECIES • AES-256-GCM',
      routeBadge: rb,
      routeBannerHtml: bannerHtml,
      isDm: true,
      isGroup: false,
      canRoll: false,
      composerPlaceholder: isForeign
        ? `Send cross-subnet E2EE message to @${peerName} on ${subInfo.shortCode} (${subInfo.freqMhz})…`
        : `Send E2EE message to @${peerName} (wraps 256-bit AES-GCM key via secp256k1 ECDH)…`,
      epochBadge: isForeign ? `🛣️ ${subInfo.shortCode}` : '🔐 Ep#1',
      rekeyRequired: false,
    });
    renderActiveRoster(members, { isGroup: false, isActiveMember: true });

    const crossHist = localCrossEnvelopeHistory.get(peerAddr) || [];
    if (crossHist.length > 0) {
      feed.innerHTML = crossHist
        .map((m) => {
          const mine = m.author === myId;
          const aName = mine ? actor.nickname : peerName;
          const timeTxt = new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          return `
            <div class="lc-msg-row">
              <div class="lc-msg-avatar${mine ? ' mine' : ''}">${esc(initialsOf(aName))}</div>
              <div class="lc-msg-body">
                <div class="lc-msg-hdr">
                  <span class="lc-msg-author${mine ? ' mine' : ''}">${esc(aName)}${mine ? ' (You)' : ''}</span>
                  <span class="lc-epoch-chip mono">🛣️ ${esc(m.routeTxt)} • AES-256-GCM</span>
                  <span class="lc-msg-meta mono">Env #${esc(m.envelopeId.slice(0, 8))} • ${esc(timeTxt)}</span>
                </div>
                <div class="lc-msg-text">${esc(m.text)}</div>
              </div>
            </div>
          `;
        })
        .join('');
      feed.scrollTop = feed.scrollHeight;
      return;
    }

    feed.innerHTML = `
      <div class="lc-welcome-card">
        <h3>🔐 Encrypted Direct Message with ${esc(peerName)} (${esc(subInfo?.name || 'Subnet 1')})</h3>
        <p>
          ${
            isForeign
              ? `Routed via <strong>${esc(subInfo.viaRepeaters.join(' → ') || 'Repeater')}</strong> (${subInfo.hopCount} hop${subInfo.hopCount > 1 ? 's' : ''}, ${esc(subInfo.etaLabel)}) using Option-B Nonce-Free <code>CrossSubnetEnvelope (0x5345)</code> + <code>AES-256-GCM</code>.`
              : `Derives canonical 2-peer <code>SLX_ECIES_PK_ROSTER_V1</code> channel and seals messages with <code>AES-256-GCM</code> on your Home Subnet.`
          }
        </p>
      </div>
    `;
    return;
  }

  const { channelId, topicId = 0 } = activeConv;
  const mAddr = activeConv.messagingAddr || messagingAddr;
  try {
    const res = await eciesClient.readDecryptedTopicMessages(actor.wallet, myId, {
      channelId,
      topicId,
      maxMessages: 48,
      messagingAddr: mAddr,
    });
    const details = res.details;
    activeConvDetails = details;
    if (!details) return;

    const isGroup = details.memberCount >= 3;
    const topicObj =
      details.topics.find((t) => Number(t.topicId) === Number(topicId)) ||
      details.topics[0] || { topicId: 0, title: isGroup ? 'general' : 'dm' };
    const cleanTopic = String(topicObj.title || 'general').replace(/^#+/, '');

    let convTitle = '';
    let dmRouteBadge = null;
    let dmBanner = '';
    if (isGroup) {
      convTitle = `${details.label || 'E2EE Server'}  ›  #${cleanTopic}`;
    } else {
      const peerAddr = getCounterpartyOfDm(details, myId);
      convTitle = await resolveDisplayName(peerAddr);
      const peerEntry = mergedPeers.find((p) => p.identity === peerAddr);
      const subInfo = peerEntry?.subnetInfo || getSubnetCatalog().get(ownHomeSubnetId);
      dmRouteBadge = formatRouteBadgeInfo(subInfo);
      if (subInfo && subInfo.tier > 0) {
        dmBanner = `<span>🛣️ <strong>Inter-Subnet Mirror Active:</strong> ${esc(dmRouteBadge.detail)}</span>
                    <button type="button" class="lc-btn lc-btn-xs mono" data-focus-map-peer="${esc(peerAddr)}">🗺️ View Path</button>`;
      }
    }

    updateTopbarForConversation({
      glyph: isGroup ? '#' : '@',
      title: convTitle,
      cipherText: `🔐 AES-256-GCM • Ep#${details.currentKeyEpoch} • ${details.memberCount} Keys`,
      routeBadge: dmRouteBadge,
      routeBannerHtml: dmBanner,
      isDm: !isGroup,
      isGroup,
      canRoll: details.isActiveMember,
      composerPlaceholder: isGroup
        ? `Message #${cleanTopic} in ${details.label || 'Server'} (AES-256-GCM Ep#${details.currentKeyEpoch})…`
        : `Message @${convTitle} (1:1 ECIES + AES-256-GCM Ep#${details.currentKeyEpoch})…`,
      epochBadge: `🔐 Ep#${details.currentKeyEpoch}`,
      rekeyRequired: Boolean(details.rekeyRequired),
    });

    renderActiveRoster(details.members, { isGroup, isActiveMember: details.isActiveMember });
    if (activeRailMode === 'server') renderServerTopicsSidebar();

    updateInspector({
      rosterHash: shortHex(details.pkRosterHash, 8, 6),
      keyEpochLabel: `Epoch #${details.currentKeyEpoch}${details.rekeyRequired ? ' (Rekey)' : ''}`,
    });

    await Promise.all(res.messages.map((m) => resolveDisplayName(m.author)));

    if (!res.messages.length) {
      feed.innerHTML = `
        <div class="lc-welcome-card">
          <h3>${isGroup ? `#${esc(cleanTopic)}` : `@${esc(convTitle)}`} — End-to-End Encrypted</h3>
          <p>Channel <code>${esc(shortHex(channelId, 10, 8))}</code> is ready under Key Epoch #${details.currentKeyEpoch}.</p>
        </div>
      `;
      return;
    }

    feed.innerHTML = res.messages
      .map((m) => {
        const mine = m.author.toLowerCase() === myId;
        const authorName = resolveCachedLabelSync(m.author);
        const timeTxt = m.ts
          ? new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : '';
        return `
          <div class="lc-msg-row">
            <div class="lc-msg-avatar${mine ? ' mine' : ''}">${esc(initialsOf(authorName))}</div>
            <div class="lc-msg-body">
              <div class="lc-msg-hdr">
                <span class="lc-msg-author${mine ? ' mine' : ''}">${esc(authorName)}${mine ? ' (You)' : ''}</span>
                <span class="lc-epoch-chip mono">🔑 Ep#${m.keyEpoch} • AES-256-GCM</span>
                <span class="lc-msg-meta mono">Blk #${m.blockNumber}${timeTxt ? ` • ${esc(timeTxt)}` : ''}</span>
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
  const myId = getMyIdentityAddr();

  setRailMode('dms');
  const existing = getDmChannels().find((dm) => {
    if (dm.memberCount !== 2) return false;
    return getCounterpartyOfDm(dm, myId) === peerAddr;
  });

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

  renderDmThreadsSidebar();
  await renderDirectoryAndRecents();
  await loadAndRenderActiveConversation();
}

async function selectGroupServer(channelId, preferredTopicId = null) {
  const cid = String(channelId || '').toLowerCase();
  const srv = getGroupServers().find((s) => s.channelId === cid);
  if (!srv) return;
  const topicId = preferredTopicId !== null ? Number(preferredTopicId) : srv.topics?.[0]?.topicId ?? 0;

  activeConv = {
    kind: 'channel',
    channelId: cid,
    topicId,
    messagingAddr: srv.messagingAddr || messagingAddr,
  };
  setRailMode('server', cid);
  renderServerRail();
  renderServerTopicsSidebar();
  await loadAndRenderActiveConversation();
}

function getActiveDmPeerAddress() {
  const myId = getMyIdentityAddr();
  if (activeConv?.kind === 'pending_dm') return activeConv.peerAddr;
  if (activeConv?.kind === 'channel' && activeConvDetails && activeConvDetails.memberCount <= 2) {
    return getCounterpartyOfDm(activeConvDetails, myId);
  }
  return '';
}

async function handleComposerSubmit(ev) {
  ev.preventDefault();
  const inp = document.getElementById('inpEciesMessage');
  const btn = document.getElementById('btnSendEciesMsg');
  const text = (inp?.value || '').trim();
  if (!text || !activeConv) return;

  try {
    if (btn) btn.disabled = true;
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm E2EE Messenger');

    if (activeConv.kind === 'pending_dm') {
      const peerAddr = activeConv.peerAddr.toLowerCase();
      const peerEntry = mergedPeers.find((p) => p.identity === peerAddr);
      const subInfo = peerEntry?.subnetInfo;
      const isCrossOnly = CROSS_SUBNET_CONNECTIONS.some((c) => c.identityAddr.toLowerCase() === peerAddr);
      if (isCrossOnly && subInfo && subInfo.tier > 0) {
        setStatus(`Sealing AES-256-GCM payload & queuing Nonce-Free CrossSubnetEnvelope (0x5345) → ${subInfo.shortCode}…`);
        const sealed = await sealCrossSubnetAesGcm(wallet.keypair?.privateKey || '0x0', peerAddr, text);
        const envRes = await slxSendCrossSubnetEnvelope(
          {
            origin_subnet: ownHomeSubnetId,
            target_subnet: subInfo.subnetId,
            app_id: 'lexicomm',
            kind: 'dm',
            sender: myId,
            recipient: peerAddr,
            payload_json: JSON.stringify(sealed),
            hops_left: 8,
          },
          rpcUrl
        );
        const hist = localCrossEnvelopeHistory.get(peerAddr) || [];
        hist.push({
          author: myId,
          text,
          ts: Date.now(),
          envelopeId: envRes?.envelope_id || 'xsub',
          routeTxt: `${subInfo.shortCode} via ${subInfo.viaRepeaters.join('→') || 'Repeater'}`,
        });
        localCrossEnvelopeHistory.set(peerAddr, hist);
        if (inp) inp.value = '';
        setStatus(
          `✅ Queued CrossSubnetEnvelope #${String(envRes?.envelope_id || '').slice(0, 8)} → ${subInfo.name} via ${subInfo.viaRepeaters.join(' → ')}!`
        );
        await loadAndRenderActiveConversation();
        return;
      }

      setStatus(`Wrapping 256-bit AES-GCM key via secp256k1 ECDH for ${shortAddr(peerAddr)} & opening 1:1 channel…`);
      const opened = await eciesClient.openOrReuseChannelWithTopic(wallet, myId, {
        members: [peerAddr],
        channelLabel: 'Direct Message',
        topicTitle: 'dm',
        messagingAddr,
      });
      activeConv = {
        kind: 'channel',
        channelId: opened.channelId,
        topicId: opened.topicId,
        messagingAddr: opened.messagingAddr,
      };
    }

    setStatus('Encrypting payload with WebCrypto AES-256-GCM (AAD-bound) & sealing on Home Subnet…');
    const sent = await eciesClient.sendTopicMessage(wallet, myId, {
      channelId: activeConv.channelId,
      topicId: activeConv.topicId,
      text,
      messagingAddr: activeConv.messagingAddr || messagingAddr,
    });

    // If counterparty is anchored on a foreign subnet, also relay a Nonce-Free 0x5345 envelope!
    const dmPeer = getActiveDmPeerAddress();
    const dmPeerEntry = dmPeer ? mergedPeers.find((p) => p.identity === dmPeer) : null;
    if (dmPeerEntry?.subnetInfo && dmPeerEntry.subnetInfo.tier > 0) {
      const sInfo = dmPeerEntry.subnetInfo;
      const sealed = await sealCrossSubnetAesGcm(wallet.keypair?.privateKey || '0x0', dmPeer, text);
      await slxSendCrossSubnetEnvelope(
        {
          origin_subnet: ownHomeSubnetId,
          target_subnet: sInfo.subnetId,
          app_id: 'lexicomm',
          kind: 'dm',
          sender: myId,
          recipient: dmPeer,
          payload_json: JSON.stringify({ ...sealed, channelId: activeConv.channelId, keyEpoch: sent.keyEpoch }),
          hops_left: 8,
        },
        rpcUrl
      ).catch(() => {});
    }
    if (inp) inp.value = '';
    setStatus(
      sent.rotatedKeyAutomatically
        ? `✅ Atomically rotated group key to Epoch #${sent.keyEpoch} & delivered E2EE message!`
        : `✅ E2EE message sealed under Epoch #${sent.keyEpoch} (${shortHex(sent.txHash, 8, 6)})!`
    );
    await syncState();
    await loadAndRenderActiveConversation();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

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
      const tag = p.friendTier > 0 ? `<span class="lc-mini-pill online mono" style="margin-left:6px;">🤝 Friend</span>` : '';
      return `
        <label class="lc-peer-chk-row">
          <div>
            <strong>${esc(p.displayLabel)}</strong>${tag}
            <span class="mono" style="font-size:10px;color:var(--lc-txt-2);margin-left:6px;">${esc(shortAddr(p.identity))}</span>
          </div>
          <input type="checkbox" data-chk-peer="${esc(p.identity)}" ${checked} />
        </label>
      `;
    })
    .join('');
}

function openCreateServerOrDmModal({ defaultGroupMode = true } = {}) {
  modalCheckedPeers.clear();
  const titleEl = document.getElementById('lblCreateModalTitle');
  if (titleEl) {
    titleEl.textContent = defaultGroupMode
      ? '🏛️ Form Encrypted Group Server or 1:1 DM'
      : '💬 Start 1:1 Peer-to-Peer E2EE Direct Message';
  }
  document.getElementById('inpNewGroupLabel').value = '';
  document.getElementById('inpNewGroupTopic').value = defaultGroupMode ? 'general' : 'dm';
  document.getElementById('inpManualPeerAddr').value = '';
  renderCreateModalChecklist();
  openModal('modalCreateChannel');
}

async function handleCreateEciesChannelSubmit(ev) {
  ev.preventDefault();
  const btn = document.getElementById('btnSubmitCreateEcies');
  const manualAddr = (document.getElementById('inpManualPeerAddr')?.value || '').trim().toLowerCase();
  const peers = [...modalCheckedPeers];
  if (manualAddr) {
    if (!/^0x[0-9a-f]{40}$/.test(manualAddr)) {
      setStatus('Manual Identity address must be a 20-byte 0x… hex address.', true);
      return;
    }
    if (!peers.includes(manualAddr)) peers.push(manualAddr);
  }
  if (!peers.length) {
    setStatus('Select at least 1 friend or verified peer.', true);
    return;
  }

  try {
    if (btn) btn.disabled = true;
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm E2EE');
    const isGroup = peers.length >= 2;
    const rawLabel = (document.getElementById('inpNewGroupLabel')?.value || '').trim();
    const channelLabel = isGroup ? rawLabel || 'Encrypted Crew Server' : 'Direct Message';
    const topicTitle =
      (document.getElementById('inpNewGroupTopic')?.value || '').trim().replace(/^#+/, '') ||
      (isGroup ? 'general' : 'dm');

    setStatus(`Wrapping 256-bit AES-GCM key via secp256k1 ECDH for ${peers.length + 1} members…`);
    const res = await eciesClient.openOrReuseChannelWithTopic(wallet, myId, {
      members: peers,
      channelLabel,
      topicTitle,
      messagingAddr,
    });

    closeModal('modalCreateChannel');
    setStatus(
      res.createdNewChannel
        ? `✅ Created E2EE ${isGroup ? `Group "${channelLabel}"` : '1:1 DM'} (#${topicTitle}, Ep#${res.keyEpoch})!`
        : `✅ Reused canonical roster channel & opened #${topicTitle} (Ep#${res.keyEpoch})!`
    );

    await syncState();
    if (isGroup) {
      await selectGroupServer(res.channelId, res.topicId);
    } else {
      setRailMode('dms');
      activeConv = {
        kind: 'channel',
        channelId: res.channelId,
        topicId: res.topicId,
        messagingAddr: res.messagingAddr,
      };
      renderDmThreadsSidebar();
      await loadAndRenderActiveConversation();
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
  document.getElementById('lblSubModalTitle').textContent =
    mode === 'topic' ? '➕ Create New Encrypted #Topic' : '👥＋ Invite Friend & Rekey Group';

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
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm E2EE');
    if (subModalMode === 'topic') {
      const name = (document.getElementById('inpModalTopicName')?.value || '').trim().replace(/^#+/, '');
      if (!name) return;
      setStatus(`Creating encrypted #${name} topic channel…`);
      const res = await eciesClient.createTopic(
        wallet,
        myId,
        activeConv.channelId,
        name,
        activeConv.messagingAddr || messagingAddr
      );
      activeConv.topicId = res.topicId;
      closeModal('modalTopicOrInvite');
      setStatus(`✅ Created #${name} in E2EE Group!`);
    } else {
      const target = document.getElementById('selInvitePeer')?.value;
      if (!target) return;
      setStatus(`Adding ${shortAddr(target)} & atomically rotating AES-256-GCM key…`);
      const res = await eciesClient.addChannelMember(
        wallet,
        myId,
        activeConv.channelId,
        target,
        activeConv.messagingAddr || messagingAddr
      );
      closeModal('modalTopicOrInvite');
      setStatus(`✅ Invited ${resolveCachedLabelSync(target)} & rotated group key to Epoch #${res.newKeyEpoch}!`);
    }
    await syncState();
    await loadAndRenderActiveConversation();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function rollActiveChannelKeyTx() {
  if (activeConv?.kind !== 'channel') return;
  try {
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm E2EE');
    setStatus('Generating fresh 256-bit AES-GCM key & wrapping for all members (Forward Secrecy)…');
    const res = await eciesClient.rollChannelKey(
      wallet,
      myId,
      activeConv.channelId,
      activeConv.messagingAddr || messagingAddr
    );
    setStatus(`✅ Rotated channel AES-256-GCM key to Epoch #${res.newKeyEpoch}!`);
    await syncState();
    await loadAndRenderActiveConversation();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function removeMemberFromActiveChannelTx(targetAddr) {
  if (activeConv?.kind !== 'channel') return;
  try {
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm E2EE');
    setStatus(`Removing ${resolveCachedLabelSync(targetAddr)} & rotating AES-256-GCM key…`);
    const res = await eciesClient.removeChannelMember(
      wallet,
      myId,
      activeConv.channelId,
      targetAddr,
      activeConv.messagingAddr || messagingAddr
    );
    setStatus(`✅ Removed member & rotated group key to Epoch #${res.newKeyEpoch}!`);
    await syncState();
    await loadAndRenderActiveConversation();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function leaveActiveChannelTx() {
  if (activeConv?.kind !== 'channel') return;
  try {
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm E2EE');
    setStatus('Leaving E2EE channel & flagging forward-secrecy rekeyRequired = 1…');
    await eciesClient.leaveChannel(
      wallet,
      myId,
      activeConv.channelId,
      activeConv.messagingAddr || messagingAddr
    );
    activeConv = null;
    activeConvDetails = null;
    setRailMode('social');
    setStatus('✅ Left channel cleanly.');
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

// ============================================================================
// 3. WebRTC Presence, 1:1 Calls, Voice Lounges & Live Broadcast Stage
// ============================================================================

function renderMyKeyPreview() {
  const actor = getActiveActor();
  const myId = getMyIdentityOrEoa();
  const w = actor.wallet;
  document.getElementById('lblMyHandle').textContent = actor.isDemo ? `🎭 ${actor.nickname}` : actor.nickname;

  if (!w?.keypair?.privateKey) return;
  const sigKeys = deriveRtcSignalingKeys(w.keypair.privateKey, myId);
  const el = document.getElementById('mySignalKeyPreview');
  if (el) {
    el.textContent = `${actor.identityAddr ? shortAddr(actor.identityAddr) : 'No ID'} • ${shortHex(sigKeys.compressedPubKey, 6, 4)}`;
  }
}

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
      stunHint: 'LAN + Public STUN',
    });
  } catch {}
}

async function publishPresenceTx() {
  const btn = document.getElementById('btnPublishPresence');
  try {
    if (btn) btn.disabled = true;
    setStatus('Publishing secp256k1 WebRTC signaling key…');
    const { wallet, identityAddr: myId, nickname } = await ensureActiveIdentity('LexiComm WebRTC');
    const labelInput = document.getElementById('inpDisplayLabel')?.value.trim();
    const displayLabel = labelInput || nickname || shortAddr(myId);
    const availability = Number(document.getElementById('selAvailability')?.value ?? RTC_AVAILABILITY.ONLINE);
    await rtcClient.registerProfile({
      wallet,
      identityAddr: myId,
      availability,
      displayLabel,
      stunHint: 'LAN + Public STUN',
    });
    autoPublishedOnce = true;
    setStatus(`✅ Published E2EE WebRTC profile (${displayLabel})!`);
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function maybeRevealRemoteVideo() {
  const rv = document.getElementById('remoteVideo');
  const overlay = document.getElementById('stageCenterOverlay');
  if (!rv || !overlay) return;
  const activeSess = peerSession || loopbackHandle?.callerSession;
  const pc = activeSess?.pc;
  const iceLive =
    pc?.connectionState === 'connected' ||
    pc?.iceConnectionState === 'connected' ||
    pc?.iceConnectionState === 'completed';
  const hasActiveVideoTrack = Boolean(
    activeSess?.remoteStream?.getVideoTracks?.().some((t) => t.readyState === 'live' && !t.muted)
  );
  if (rv.videoWidth > 0 || (iceLive && hasActiveVideoTrack)) overlay.classList.add('hidden');
}

function bindRemoteVideoStream(remStream) {
  const rv = document.getElementById('remoteVideo');
  const unmuteBtn = document.getElementById('btnUnmuteRemote');
  if (!rv || !remStream) return;
  rv.onresize = () => maybeRevealRemoteVideo();
  rv.onloadeddata = () => maybeRevealRemoteVideo();
  attachStreamToVideoElement(rv, remStream, {
    muted: false,
    onAutoplayMuted: () => {
      if (unmuteBtn) unmuteBtn.style.display = 'inline-flex';
    },
  }).then(() => maybeRevealRemoteVideo());
}

function syncLiveConnectionBadges({ connectionState, iceConnectionState } = {}) {
  const pc = peerSession?.pc;
  const conn = connectionState || pc?.connectionState || '';
  const ice = iceConnectionState || pc?.iceConnectionState || '';
  const isConnected = conn === 'connected' || ice === 'connected' || ice === 'completed';
  const isFailed = conn === 'failed' || ice === 'failed';
  const peerTxt = activePeerDisplayName || 'Peer';

  if (isConnected) {
    document.getElementById('hudCallState').textContent = '🟢 Connected (P2P)';
    document.getElementById('stageHeadline').textContent = `Connected with ${peerTxt}`;
    document.getElementById('stageSubline').textContent =
      activeCallMeta?.mediaKind === RTC_MEDIA_KIND.VOICE
        ? '🎙️ Encrypted P2P DTLS-SRTP Voice Call Live'
        : '📹 Direct P2P DTLS-SRTP Video & Audio Live';
    maybeRevealRemoteVideo();
    return;
  }
  if (isFailed) {
    document.getElementById('hudCallState').textContent = '🔴 NAT / Firewall Blocked';
    document.getElementById('stageCenterOverlay')?.classList.remove('hidden');
    document.getElementById('stageHeadline').textContent = '⚠️ Direct P2P Path Blocked by NAT';
    return;
  }
  if (answerApplied && activeCallId) {
    document.getElementById('hudCallState').textContent = `🟡 Handshaking ICE (#${activeCallId})…`;
  } else if (activeCallId && !answerApplied) {
    document.getElementById('hudCallState').textContent = `🔔 Ringing #${activeCallId}`;
  }
}

function startStatsLoop() {
  stopStatsLoop();
  callConnectedAt = Date.now();
  const timerEl = document.getElementById('hudCallTimer');
  if (timerEl) timerEl.style.display = 'inline-flex';

  statsInterval = setInterval(async () => {
    const activeSess = peerSession || loopbackHandle?.callerSession;
    if (!activeSess) return;
    const elapsedSec = Math.max(0, Math.floor((Date.now() - callConnectedAt) / 1000));
    if (timerEl) {
      timerEl.textContent =
        `${String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:${String(elapsedSec % 60).padStart(2, '0')}`;
    }
    const st = await activeSess.pollStats();
    const rttTxt = st.rttMs !== null ? `${st.rttMs} ms RTT` : st.iceConnectionState || 'ICE probing';
    document.getElementById('hudRtcStats').textContent =
      `⚡ ${rttTxt} • ${st.localCandidateType}/${st.protocol} • ↑ ${(st.bytesSent / 1024).toFixed(1)} KB ↓ ${(st.bytesReceived / 1024).toFixed(1)} KB`;

    maybeRevealRemoteVideo();
    if (!loopbackHandle) {
      syncLiveConnectionBadges({ connectionState: st.connectionState, iceConnectionState: st.iceConnectionState });
    }
    const dcBadge = document.getElementById('dcStateBadge');
    if (dcBadge) {
      const open = activeSess.dataChannel?.readyState === 'open';
      dcBadge.textContent = open ? '🟢 P2P Open (0ms)' : st.connectionState;
      dcBadge.className = `lc-mini-pill mono${open ? ' online' : ''}`;
    }
  }, 1000);
}

function stopStatsLoop() {
  if (statsInterval) clearInterval(statsInterval);
  statsInterval = null;
  const timerEl = document.getElementById('hudCallTimer');
  if (timerEl) timerEl.style.display = 'none';
}

function cleanupDirectCallUi(headline = '1:1 DTLS-SRTP Encrypted Call Ready', subline = '') {
  stopStatsLoop();
  ringtone.stop();
  if (peerSession) peerSession.close();
  peerSession = null;
  if (loopbackHandle) loopbackHandle.cleanup();
  loopbackHandle = null;
  if (localStream && !previewOnly) {
    stopCallMediaStream(localStream);
    localStream = null;
  }
  activeCallId = 0;
  activeCallMeta = null;
  activePeerDisplayName = '';
  appliedCallerIceBatches = 0;
  appliedCalleeIceBatches = 0;
  answerApplied = false;
  micMuted = false;
  camMuted = false;

  const rv = document.getElementById('remoteVideo');
  if (rv) rv.srcObject = null;
  document.getElementById('btnUnmuteRemote').style.display = 'none';
  if (!previewOnly) {
    const lv = document.getElementById('localVideo');
    if (lv) lv.srcObject = null;
    document.getElementById('localPipTag').textContent = 'You (Preview Off)';
  }
  document.getElementById('stageCenterOverlay').classList.remove('hidden');
  document.getElementById('stageHeadline').textContent = headline;
  document.getElementById('stageSubline').textContent =
    subline || 'Click 🎙️ Call or 📹 Video on any Friend / DM, or run 🧪 E2EE Loopback!';
  document.getElementById('hudCallState').textContent = '⚪ Idle';
  document.getElementById('hudDtlsBadge').style.display = 'none';
  document.getElementById('hudRtcStats').textContent = 'P2P Media: Standby • 0 Cloud Relays';
  document.getElementById('btnHangup').disabled = true;
  document.getElementById('dcStateBadge').textContent = 'Standby';
  document.getElementById('dcStateBadge').className = 'lc-mini-pill mono';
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

async function placeCallTx(rawPeerAddr, mediaKind = RTC_MEDIA_KIND.VIDEO) {
  if (callSetupBusy) return;
  const callee = String(rawPeerAddr || '').trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(callee)) {
    setStatus('Select a peer or enter a valid 20-byte 0x… Identity address to dial.', true);
    return;
  }

  closeModal('modalMediaSettings');
  preBlessVideoElement('remoteVideo');
  callSetupBusy = true;
  try {
    setStageTab('direct', { openDrawer: true });
    cleanupDirectCallUi('Preparing Encrypted Call…', '1/3 Verifying Identity & requesting Camera/Microphone…');
    document.getElementById('hudCallState').textContent = '🟡 Dialing…';
    setStatus('1/3 Verifying Identity & requesting Camera/Microphone…');

    const { wallet, identityAddr: myId, nickname } = await ensureActiveIdentity('LexiComm Calls');
    if (myId === callee) {
      const selfMsg = 'Cannot dial your own Identity — click 🧪 E2EE Loopback or switch persona in a second tab!';
      cleanupDirectCallUi('Cannot Dial Own Identity', selfMsg);
      setStatus(selfMsg, true);
      return;
    }

    const stream = await ensureLocalStream(mediaKind, { allowSyntheticFallback: true });
    const myKeys = deriveRtcSignalingKeys(wallet.keypair.privateKey, myId);
    const peerPub64 = await lookupPeerPub64(callee);

    peerSession = new SlxWebRtcPeerSession({
      iceServers: getActiveIceServers(),
      localStream: stream,
      isInitiator: true,
      onRemoteStream: (remStream) => bindRemoteVideoStream(remStream),
      onTrickleCandidates: (batch) => {
        if (activeCallId) sendTrickleBatchOnChain(activeCallId, myId, batch, peerPub64);
      },
      onConnectionState: (st) => syncLiveConnectionBadges(st),
      onDataMessage: (msg) => {
        appendChatBubble({ sender: msg.sender || shortAddr(callee), text: msg.text, mine: false, ts: msg.ts });
      },
    });

    setStatus('2/3 Gathering ICE candidates & sealing secp256k1 ECDH + Gzip SDP Offer…');
    const offerBundle = await peerSession.createBundledOffer({ iceWaitMs: 2200 });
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

    const { callId } = await rtcClient.placeCall({
      wallet,
      callerIdentity: myId,
      calleeIdentity: callee,
      mediaKind,
      callerDtlsFp: offerBundle.dtlsFp,
      offerEnvelopeBytes: sealedOffer.bytes,
    });

    activeCallId = callId;
    answerApplied = false;
    appliedCalleeIceBatches = 0;
    peerSession.enableTrickleDispatch();

    const peerName = await resolveDisplayName(callee);
    activePeerDisplayName = peerName;
    document.getElementById('hudCallState').textContent = `🔔 Ringing #${callId}`;
    document.getElementById('stageHeadline').textContent = `Calling ${peerName}…`;
    document.getElementById('stageSubline').textContent =
      `Waiting for ${peerName} (${shortAddr(callee)}) to click "✅ Accept" • DTLS-SRTP Pinned.`;
    document.getElementById('btnHangup').disabled = false;

    updateInspector({
      envelopeLabel: `${sealedOffer.rawJsonBytes} B → ${sealedOffer.wireBytes} B (${offerBundle.candidates.length} ICE)`,
      cipherLabel: sealedOffer.encrypted ? 'secp256k1 ECDH + Gzip' : 'Gzip + DTLS Pinned',
      callerFp: offerBundle.dtlsFp,
      calleeFp: ZERO_BYTES32,
      mitmStatus: 'Awaiting Callee DTLS-256…',
    });

    setStatus(`🔔 Call #${callId} ringing ${peerName}!`);
    startStatsLoop();
    await syncState();
  } catch (err) {
    cleanupDirectCallUi('⚠️ Call Setup Failed', err?.message || String(err));
    setStatus(err?.message || String(err), true);
  } finally {
    callSetupBusy = false;
  }
}

async function acceptIncomingCallTx(acceptMediaKind) {
  if (!ringingCallMeta || callSetupBusy) return;
  preBlessVideoElement('remoteVideo');
  callSetupBusy = true;
  const callId = ringingCallMeta.callId;
  ringtone.stop();
  document.getElementById('incomingCallBanner').style.display = 'none';

  try {
    setStageTab('direct', { openDrawer: true });
    cleanupDirectCallUi('Answering Incoming Call…');
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm Calls');
    const myKeys = deriveRtcSignalingKeys(wallet.keypair.privateKey, myId);
    const session = await rtcClient.getCallSession(callId);
    if (!session || session.status !== RTC_CALL_STATUS.RINGING) {
      ringingCallMeta = null;
      return;
    }

    const openedOffer = await openRtcSignalEnvelope(session.offerEnvelope, { signalPrivHex: myKeys.signalPrivHex });
    if (!openedOffer?.payload?.sdp) throw new Error('Could not decrypt Offer envelope.');

    const callerPub64 = openedOffer.payload.senderPub33
      ? decompressSecp256k1Compressed33(openedOffer.payload.senderPub33)
      : await lookupPeerPub64(session.caller);

    const stream = await ensureLocalStream(acceptMediaKind, { allowSyntheticFallback: true });
    peerSession = new SlxWebRtcPeerSession({
      iceServers: getActiveIceServers(),
      localStream: stream,
      isInitiator: false,
      onRemoteStream: (remStream) => bindRemoteVideoStream(remStream),
      onTrickleCandidates: (batch) => {
        if (activeCallId) sendTrickleBatchOnChain(activeCallId, myId, batch, callerPub64);
      },
      onConnectionState: (st) => syncLiveConnectionBadges(st),
      onDataMessage: (msg) => {
        appendChatBubble({ sender: msg.sender || shortAddr(session.caller), text: msg.text, mine: false, ts: msg.ts });
      },
    });

    const answerBundle = await peerSession.acceptOfferAndCreateBundledAnswer(
      openedOffer.payload,
      session.callerDtlsFp,
      { iceWaitMs: 2200 }
    );

    for (let i = 0; i < session.callerIceBatches.length; i++) {
      const iceEnv = await openRtcSignalEnvelope(session.callerIceBatches[i], { signalPrivHex: myKeys.signalPrivHex });
      if (iceEnv?.payload?.candidates) await peerSession.applyRemoteCandidates(iceEnv.payload.candidates);
    }
    appliedCallerIceBatches = session.callerIceBatches.length;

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
      callId,
      calleeIdentity: myId,
      calleeDtlsFp: answerBundle.dtlsFp,
      answerEnvelopeBytes: sealedAnswer.bytes,
    });

    activeCallId = callId;
    activeCallMeta = session;
    activePeerDisplayName = await resolveDisplayName(session.caller);
    answerApplied = true;
    ringingCallMeta = null;
    peerSession.enableTrickleDispatch();

    document.getElementById('hudDtlsBadge').style.display = 'inline-flex';
    document.getElementById('btnHangup').disabled = false;
    syncLiveConnectionBadges();

    updateInspector({
      envelopeLabel: `${sealedAnswer.rawJsonBytes} B → ${sealedAnswer.wireBytes} B`,
      cipherLabel: 'secp256k1 ECDH + Gzip',
      callerFp: session.callerDtlsFp,
      calleeFp: answerBundle.dtlsFp,
      mitmStatus: '✅ Verified (Zero-CA Match)',
    });
    startStatsLoop();
  } catch (err) {
    cleanupDirectCallUi('⚠️ Could Not Answer Call', err?.message || String(err));
    setStatus(err?.message || String(err), true);
  } finally {
    callSetupBusy = false;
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

async function hangupActiveCallTx() {
  if (loopbackHandle) {
    cleanupDirectCallUi('Loopback Session Ended');
    setStatus('Closed local P2P loopback verification session.');
    return;
  }
  const cid = activeCallId;
  cleanupDirectCallUi('Call Ended');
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
  activeCallMeta = sess;

  if (
    sess.status === RTC_CALL_STATUS.DECLINED ||
    sess.status === RTC_CALL_STATUS.CANCELED ||
    sess.status === RTC_CALL_STATUS.ENDED
  ) {
    cleanupDirectCallUi(`Call #${sess.callId} ${sess.statusLabel}`);
    return;
  }

  const amCaller = sess.caller === myId;
  if (amCaller && sess.status === RTC_CALL_STATUS.ACTIVE && !answerApplied && sess.answerEnvelope.length > 0) {
    const openedAns = await openRtcSignalEnvelope(sess.answerEnvelope, { signalPrivHex: myKeys.signalPrivHex });
    if (!openedAns?.payload?.sdp) return;
    answerApplied = true;
    await peerSession.applyBundledAnswer(openedAns.payload, sess.calleeDtlsFp);
    activePeerDisplayName = await resolveDisplayName(sess.callee);
    callConnectedAt = Date.now();
    document.getElementById('hudDtlsBadge').style.display = 'inline-flex';
    syncLiveConnectionBadges();
    updateInspector({
      callerFp: sess.callerDtlsFp,
      calleeFp: sess.calleeDtlsFp,
      mitmStatus: '✅ Verified (Zero-CA Match)',
    });
  }
}

async function detectIncomingRingingCalls() {
  if (activeCallId || loopbackHandle || callSetupBusy) return;
  const myId = getMyIdentityOrEoa();
  if (!myId) return;
  const curBlk = Number(hubOverview?.currentBlock || 0);
  const incoming = recentCalls.find(
    (c) =>
      c.callee === myId &&
      c.status === RTC_CALL_STATUS.RINGING &&
      !dismissedCallIds.has(c.callId) &&
      (!curBlk || !c.createdBlock || curBlk - c.createdBlock <= 90)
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
  document.getElementById('incomingCallerTitle').textContent = `Incoming ${incoming.mediaLabel} from ${callerName} (#${incoming.callId})`;
  document.getElementById('incomingCallerMeta').textContent = `Caller Identity: ${shortAddr(incoming.caller)} • DTLS-256: ${shortHex(incoming.callerDtlsFp, 8, 6)}`;
  if (banner) banner.style.display = 'flex';
  ringtone.start();
}

async function runLoopbackSelfTest() {
  if (callSetupBusy) return;
  preBlessVideoElement('remoteVideo');
  callSetupBusy = true;
  try {
    setStageTab('direct', { openDrawer: true });
    cleanupDirectCallUi('Starting E2EE Loopback Verification…');
    const stream = await ensureLocalStream(RTC_MEDIA_KIND.VIDEO, { allowSyntheticFallback: true });
    const myId = getMyIdentityOrEoa();
    const w = getActiveWallet();

    loopbackHandle = await createLocalLoopbackPair({
      localStream: stream,
      callerWalletPrivHex: w.keypair.privateKey,
      callerIdentity: myId || '0x00000000000000000000000000000000000a11ce',
      onRemoteStream: (remStream) => bindRemoteVideoStream(remStream),
      onDataMessage: (msg) => {
        appendChatBubble({ sender: msg.sender || 'Loopback Peer', text: msg.text, mine: false, ts: msg.ts });
      },
      onStep: (txt) => setStatus(txt),
    });

    const t = loopbackHandle.telemetry;
    document.getElementById('hudCallState').textContent = '🧪 Loopback P2P Live';
    document.getElementById('hudDtlsBadge').style.display = 'inline-flex';
    document.getElementById('btnHangup').disabled = false;

    updateInspector({
      envelopeLabel: `${t.offerRawBytes} B → ${t.offerWireBytes} B (-${Math.round((1 - t.offerWireBytes / t.offerRawBytes) * 100)}%)`,
      cipherLabel: 'secp256k1 ECDH + Gzip (Verified)',
      callerFp: t.callerDtlsFp,
      calleeFp: t.calleeDtlsFp,
      mitmStatus: '✅ Dual DTLS-SRTP Verified',
      mitmOk: true,
    });

    startStatsLoop();
  } catch (err) {
    cleanupDirectCallUi('⚠️ Loopback Failed', err?.message || String(err));
    setStatus(err?.message || String(err), true);
  } finally {
    callSetupBusy = false;
  }
}

// Discord Voice/Video Channels
function computeMyChannelMediaFlags() {
  let flags = 0;
  if (chanMicMuted) flags |= RTC_CHANNEL_MEDIA_FLAGS.MIC_MUTED;
  if (chanDeafened) flags |= RTC_CHANNEL_MEDIA_FLAGS.DEAFENED;
  if (chanVideoOn) flags |= RTC_CHANNEL_MEDIA_FLAGS.VIDEO_ON;
  if (chanScreenOn) flags |= RTC_CHANNEL_MEDIA_FLAGS.SCREEN_ON;
  return flags;
}

function updateSpeakingHighlight(identityAddr, isSpeaking) {
  const low = String(identityAddr || '').toLowerCase();
  if (isSpeaking) speakingPeers.add(low);
  else speakingPeers.delete(low);
  const cleanId = low.replace(/[^a-z0-9]/gi, '');
  document.getElementById(`meshTile_${cleanId}`)?.classList.toggle('speaking', isSpeaking);
  document.querySelectorAll(`[data-occ-avatar="${low}"]`).forEach((el) => el.classList.toggle('speaking', isSpeaking));
}

function syncDiscordControlButtons() {
  const inChan = joinedChannelId > 0;
  const bMute = document.getElementById('btnChanMute');
  const bDeaf = document.getElementById('btnChanDeafen');
  const bVid = document.getElementById('btnChanVideo');
  const bScr = document.getElementById('btnChanScreen');
  const bDisc = document.getElementById('btnChanDisconnect');
  const bar = document.getElementById('discordVoiceConnectedBar');

  for (const b of [bMute, bDeaf, bVid, bScr, bDisc]) if (b) b.disabled = !inChan;
  if (bar) {
    bar.style.display = inChan ? 'block' : 'none';
    if (inChan && activeChannelState) {
      document.getElementById('discordConnChannelName').textContent = `#${activeChannelState.name}`;
    }
  }
  if (bMute) bMute.textContent = chanMicMuted ? '🔇 Unmute Mic' : '🎙️ Mic On';
  if (bDeaf) bDeaf.textContent = chanDeafened ? '🔇 Undeafen' : '🎧 Audio On';
  if (bVid) bVid.textContent = chanVideoOn ? '📹 Cam On' : '📷 Enable Cam';
  if (bScr) bScr.textContent = chanScreenOn ? '🖥️ Sharing Screen' : '🖥️ Screen';
}

function renderDiscordChannelsSidebar() {
  const box = document.getElementById('discordChannelsList');
  if (!box) return;
  const visibleChannels = guildFilterAddr
    ? channelsList.filter((c) => c.guildAddr === guildFilterAddr || c.guildAddr === ZERO_ADDR)
    : channelsList;

  const totalOccupants = channelsList.reduce((acc, c) => acc + (c.peerCount || 0), 0);
  document.getElementById('tabChannelsCount').textContent = String(totalOccupants || channelsList.length);
  document.getElementById('statChannels').textContent = String(visibleChannels.length);

  const sig =
    `${joinedChannelId}::${guildFilterAddr}::` +
    visibleChannels.map((c) => `${c.channelId}:${c.name}:${c.peerCount}`).join('|');
  if (box.dataset.renderSig === sig) return;
  box.dataset.renderSig = sig;

  if (!visibleChannels.length) {
    box.innerHTML = `<div class="lc-empty-sm">No voice lounges yet — click ＋ above!</div>`;
    return;
  }

  box.innerHTML = visibleChannels
    .map((ch) => {
      const isJoined = ch.channelId === joinedChannelId;
      const icon = ch.channelKind === 1 ? '🔊' : ch.channelKind === 3 ? '🏛️' : '📹';
      const occRows = ch.peers
        .map((p) => {
          const pName = resolveCachedLabelSync(p.identity);
          const spk = speakingPeers.has(p.identity) ? ' speaking' : '';
          return `
            <div class="lc-occ-row">
              <div class="lc-occ-left">
                <span class="lc-occ-avatar${spk}" data-occ-avatar="${esc(p.identity)}">${esc(initialsOf(pName))}</span>
                <span>${esc(pName)}</span>
              </div>
              <span>${p.micMuted ? '🔇' : '🎙️'}${p.videoOn ? ' 📹' : ''}</span>
            </div>
          `;
        })
        .join('');

      return `
        <div class="lc-voice-block${isJoined ? ' joined' : ''}">
          <div class="lc-chan-item${isJoined ? ' active' : ''}" data-join-channel="${ch.channelId}">
            <div class="lc-chan-left">
              <span>${icon}</span>
              <span class="lc-chan-name">${esc(ch.name)}</span>
            </div>
            <span class="lc-mini-pill mono${isJoined ? ' online' : ''}">${isJoined ? 'Joined' : `${ch.peerCount}/8`}</span>
          </div>
          ${occRows ? `<div class="lc-chan-occupants">${occRows}</div>` : ''}
        </div>
      `;
    })
    .join('');
}

function ensureChannelTile(peerId, labelText, streamObj, isSelf = false) {
  const grid = document.getElementById('channelVideoGrid');
  if (!grid) return;
  const empty = grid.querySelector('.lc-empty-sm');
  if (empty) empty.remove();

  const cleanId = peerId.toLowerCase().replace(/[^a-z0-9]/gi, '');
  const domId = `meshTile_${cleanId}`;
  let tile = document.getElementById(domId);
  if (!tile) {
    tile = document.createElement('div');
    tile.id = domId;
    tile.className = `lc-mesh-tile${speakingPeers.has(peerId.toLowerCase()) ? ' speaking' : ''}`;
    tile.innerHTML = `<video autoplay playsinline ${isSelf ? 'muted' : ''}></video><span class="lc-mesh-label mono"></span>`;
    grid.appendChild(tile);
  }
  attachStreamToVideoElement(tile.querySelector('video'), streamObj, { muted: isSelf || chanDeafened });
  tile.querySelector('.lc-mesh-label').textContent = labelText;
}

function cleanupChannelConnections() {
  if (myChannelAudioMonitor) myChannelAudioMonitor.stop();
  myChannelAudioMonitor = null;
  for (const [, entry] of channelPeers) {
    entry.audioMonitor?.stop();
    entry.session?.close();
  }
  channelPeers.clear();
  speakingPeers.clear();
  if (channelStream) stopCallMediaStream(channelStream);
  channelStream = null;
  chanMicMuted = false;
  chanDeafened = false;
  chanVideoOn = false;
  chanScreenOn = false;
  const grid = document.getElementById('channelVideoGrid');
  if (grid) grid.innerHTML = `<div class="lc-empty-sm">Click any <strong>🔊 Voice</strong> or <strong>📹 Video</strong> lounge to connect!</div>`;
  syncDiscordControlButtons();
}

async function createDiscordChannelTx() {
  const nameInp = document.getElementById('inpChannelName');
  const topicInp = document.getElementById('inpChannelTopic');
  const rawName = (nameInp?.value || '').trim().replace(/^#+/, '');
  if (!rawName) return;
  try {
    setStatus(`Creating persistent Voice/Video lounge "#${rawName}"…`);
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm Channels');
    const channelKind = Number(document.getElementById('selChannelKind')?.value || RTC_CHANNEL_KIND.VIDEO);
    const { channelId } = await rtcClient.createChannel({
      wallet,
      creatorIdentity: myId,
      guildAddr: guildFilterAddr || ZERO_ADDR,
      channelKind,
      name: rawName,
      topic: (topicInp?.value || '').trim(),
    });
    if (nameInp) nameInp.value = '';
    if (topicInp) topicInp.value = '';
    closeModal('modalCreateVoiceRoom');
    await syncState();
    if (channelId) await joinDiscordChannelTx(channelId);
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function joinDiscordChannelTx(channelId) {
  if (!channelId || channelId === joinedChannelId) {
    if (channelId && channelId === joinedChannelId) setStageTab('channels', { openDrawer: true });
    return;
  }
  try {
    if (joinedChannelId) await leaveDiscordChannelTx({ silent: true });
    setStageTab('channels', { openDrawer: true });
    const targetCh =
      channelsList.find((c) => c.channelId === channelId) || (await rtcClient.getChannelState(channelId));
    if (!targetCh) throw new Error('Lounge not found.');

    setStatus(`Joining #${targetCh.name}…`);
    const { wallet, identityAddr: myId, nickname } = await ensureActiveIdentity('LexiComm Channels');
    const wantVideo = targetCh.channelKind !== RTC_CHANNEL_KIND.VOICE;
    const mediaRes = await acquireConfiguredMedia(wantVideo ? RTC_MEDIA_KIND.VIDEO : RTC_MEDIA_KIND.VOICE, {
      allowSyntheticFallback: true,
    });
    channelStream = mediaRes.stream;
    chanVideoOn = channelStream.getVideoTracks().length > 0;
    myChannelAudioMonitor = createAudioLevelMonitor(channelStream, {
      onSpeakingChange: (spk) => updateSpeakingHighlight(myId, spk),
    });

    await rtcClient.joinChannel({
      wallet,
      channelId,
      peerIdentity: myId,
      dtlsFp: ZERO_BYTES32,
      mediaFlags: computeMyChannelMediaFlags(),
    });

    joinedChannelId = channelId;
    activeChannelState = targetCh;
    ensureChannelTile(myId, `You (${nickname || shortAddr(myId)})`, channelStream, true);
    document.getElementById('activeChannelTitle').textContent = `🔊 #${targetCh.name}`;
    document.getElementById('activeChannelTopic').textContent = targetCh.topic || 'Connected over DTLS-SRTP Mesh';
    syncDiscordControlButtons();
    setStatus(`🟢 Joined #${targetCh.name}!`);
    await syncState();
  } catch (err) {
    cleanupChannelConnections();
    setStatus(err?.message || String(err), true);
  }
}

async function leaveDiscordChannelTx({ silent = false } = {}) {
  const cid = joinedChannelId;
  joinedChannelId = 0;
  activeChannelState = null;
  cleanupChannelConnections();
  document.getElementById('activeChannelPeerBadge').textContent = 'Standby';
  if (!cid) return;
  try {
    await rtcClient.leaveChannel({ wallet: getActiveWallet(), channelId: cid, peerIdentity: getMyIdentityOrEoa() });
    if (!silent) await syncState();
  } catch {}
}

async function reconcileActiveDiscordChannel() {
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
    document.getElementById('activeChannelTitle').textContent = `🔊 #${ch.name}`;
    document.getElementById('activeChannelPeerBadge').textContent = `${ch.peerCount}/8 Connected`;
    document.getElementById('activeChannelPeerBadge').className = 'lc-mini-pill mono online';
    ensureChannelTile(myId, `You (${actor.nickname || shortAddr(myId)})`, channelStream, true);

    for (const peer of ch.peers) {
      if (peer.identity === myId) continue;
      const peerId = peer.identity;
      const peerLabel = await resolveDisplayName(peerId);
      const amInitiator = myId < peerId;
      const peerPub64 = await lookupPeerPub64(peerId);
      let entry = channelPeers.get(peerId);
      if (!entry) {
        const createPeerSess = () =>
          new SlxWebRtcPeerSession({
            iceServers: getActiveIceServers(),
            localStream: channelStream,
            isInitiator: amInitiator,
            onRemoteStream: (remStream) => ensureChannelTile(peerId, peerLabel, remStream, false),
            onDataMessage: (msg) =>
              appendChatBubble({ sender: msg.sender || peerLabel, text: msg.text, mine: false, ts: msg.ts }),
          });
        entry = { session: createPeerSess(), recreateSession: createPeerSess, lastHandledSeq: 0, offerSent: false };
        channelPeers.set(peerId, entry);
      }
      if (amInitiator && !entry.offerSent) {
        entry.offerSent = true;
        const offer = await entry.session.createBundledOffer({ iceWaitMs: 1800 });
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
          const ans = await entry.session.acceptOfferAndCreateBundledAnswer(pay, inbound.senderDtlsFp, {
            iceWaitMs: 1800,
          });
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

// Broadcast Stage
function renderBroadcastsList() {
  const box = document.getElementById('broadcastsList');
  const liveDot = document.getElementById('tabBroadcastLiveDot');
  const liveStreams = broadcastsList.filter((b) => b.isLive);
  if (liveDot) liveDot.style.display = liveStreams.length > 0 ? 'inline-flex' : 'none';
  if (!box) return;
  if (!liveStreams.length) {
    box.innerHTML = `<div class="lc-empty-sm">No live broadcasts — click <strong>🔴 Go Live</strong> above!</div>`;
    return;
  }
  box.innerHTML = liveStreams
    .map((b) => {
      const isJoined = b.streamId === activeBroadcastId;
      return `
        <div class="lc-chan-item${isJoined ? ' active' : ''}" data-watch-stream="${b.streamId}">
          <div class="lc-chan-left">
            <span>🔴</span>
            <div style="min-width:0;">
              <div class="lc-chan-name">#${b.streamId} ${esc(b.title)}</div>
              <div class="mono" style="font-size:9.5px;color:var(--lc-txt-2);">👁️ ${b.viewerCount} watching (K=${b.fanoutK})</div>
            </div>
          </div>
          <span class="lc-mini-pill mono${isJoined ? ' online' : ''}">${isJoined ? 'Live' : '▶️ Watch'}</span>
        </div>
      `;
    })
    .join('');
}

async function startLiveBroadcastTx() {
  const titleInp = document.getElementById('inpBroadcastTitle');
  const title = (titleInp?.value || '').trim() || 'Live Subnet 1 Townhall';
  preBlessVideoElement('broadcastVideo');
  try {
    setStageTab('broadcast', { openDrawer: true });
    const { wallet, identityAddr: myId } = await ensureActiveIdentity('LexiComm Broadcast');
    const mediaKind = Number(document.getElementById('selBroadcastMedia')?.value || RTC_MEDIA_KIND.VIDEO);
    const fanoutK = Number(document.getElementById('selBroadcastFanout')?.value || 4);
    const mediaRes = await acquireConfiguredMedia(mediaKind, { allowSyntheticFallback: true });
    hostBroadcastStream = mediaRes.stream;
    amBroadcastHost = true;

    const bv = document.getElementById('broadcastVideo');
    await attachStreamToVideoElement(bv, hostBroadcastStream, { muted: true });
    if (hostBroadcastStream.getVideoTracks().length > 0) {
      document.getElementById('bcastCenterOverlay')?.classList.add('hidden');
    }
    const { streamId } = await rtcClient.createBroadcast({
      wallet,
      hostIdentity: myId,
      guildAddr: ZERO_ADDR,
      mediaKind,
      fanoutK,
      hostDtlsFp: ZERO_BYTES32,
      title,
    });
    activeBroadcastId = streamId;
    if (titleInp) titleInp.value = '';
    document.getElementById('hudBcastBadge').textContent = `🔴 LIVE #${streamId} (Host)`;
    document.getElementById('btnBcastLeaveOrEnd').disabled = false;
    setStatus(`🔴 Live Broadcast #${streamId} active!`);
    await syncState();
  } catch (err) {
    setStatus(err?.message || String(err), true);
  }
}

async function leaveOrEndBroadcastTx() {
  const sid = activeBroadcastId;
  const wasHost = amBroadcastHost;
  if (hostBroadcastStream) stopCallMediaStream(hostBroadcastStream);
  hostBroadcastStream = null;
  activeBroadcastId = 0;
  amBroadcastHost = false;
  document.getElementById('bcastCenterOverlay')?.classList.remove('hidden');
  document.getElementById('hudBcastBadge').textContent = '⚪ Offline';
  document.getElementById('btnBcastLeaveOrEnd').disabled = true;
  if (!sid) return;
  try {
    if (wasHost) await rtcClient.endBroadcast({ wallet: getActiveWallet(), streamId: sid, hostIdentity: getMyIdentityOrEoa() });
    else await rtcClient.leaveBroadcast({ wallet: getActiveWallet(), streamId: sid, peerIdentity: getMyIdentityOrEoa() });
    await syncState();
  } catch {}
}

// ============================================================================
// 4. Single-Flight Synchronization & Boot Wiring
// ============================================================================

async function syncState() {
  if (syncInFlight) {
    syncQueued = true;
    return;
  }
  syncInFlight = true;
  try {
    const myId = getMyIdentityAddr();
    const myIdOrEoa = getMyIdentityOrEoa();

    const [
      overviewRes,
      dirRes,
      charterHex,
      relHex,
      feedHex,
      eventsHex,
      chSlice,
      bcSlice,
      eciesList,
      routeRes,
      envList,
      roamRes,
    ] = await Promise.all([
      rtcClient.getOverview().catch(() => null),
      rtcClient.getDirectory(0, 48).catch(() => ({ profiles: [] })),
      slxNodeRpc(rpcUrl, 'eth_call', [{ to: socialSuite.charter, data: SlxSocialAbi.getCharterSnapshot() }, 'latest']).catch(() => '0x'),
      slxNodeRpc(rpcUrl, 'eth_call', [{ to: socialSuite.relationships, data: SlxSocialAbi.getRelationshipsSnapshot() }, 'latest']).catch(() => '0x'),
      slxNodeRpc(rpcUrl, 'eth_call', [{ to: socialSuite.feed, data: SlxSocialAbi.getFeedSnapshot() }, 'latest']).catch(() => '0x'),
      slxNodeRpc(rpcUrl, 'eth_call', [{ to: socialSuite.events, data: SocialExtraAbi.getEventsSnapshot() }, 'latest']).catch(() => '0x'),
      rtcClient.getChannels(0, 32).catch(() => ({ channels: [] })),
      rtcClient.getBroadcasts(0, 24).catch(() => ({ broadcasts: [] })),
      myId ? eciesClient.listIdentityChannels(myId).catch(() => []) : Promise.resolve([]),
      slxFetchSubnetRoutes(rpcUrl).catch(() => null),
      slxGetCrossSubnetEnvelopes({ app_id: 'lexicomm' }, rpcUrl).catch(() => []),
      slxNodeRpc(rpcUrl, 'slx_roamingStatus', []).catch(() => null),
    ]);

    if (routeRes) {
      if (routeRes.self_subnet && routeRes.self_subnet !== '00000000') {
        ownHomeSubnetId = String(routeRes.self_subnet).toLowerCase();
      }
      if (Array.isArray(routeRes.routes)) {
        liveRouteTable = routeRes.routes;
      }
    }
    if (roamRes) roamingTelemetry = roamRes;
    deliveredCrossEnvelopes = Array.isArray(envList) ? envList : [];

    if (overviewRes) {
      hubOverview = overviewRes;
      document.getElementById('statCalls').textContent = String(hubOverview.totalCalls ?? 0);
      document.getElementById('statBroadcasts').textContent = String(hubOverview.totalBroadcasts ?? 0);
    }

    directoryProfiles = dirRes.profiles || [];
    const parsedCharter = decodeFullCharterSnapshot(charterHex);
    if (parsedCharter) {
      charterState = parsedCharter;
      for (const m of charterState.members) {
        if (m.identityAddr && m.name) nickCache.set(m.identityAddr, m.name);
      }
    }
    relState = decodeSocialRelSnapshotHex(relHex);
    feedState = decodeFeedSnapshot(feedHex);
    eventsState = decodeEventsSnapshot(eventsHex);
    rebuildMergedPeers();

    myEciesChannels = eciesList || [];
    channelsList = chSlice.channels || [];
    broadcastsList = bcSlice.broadcasts || [];

    renderMyKeyPreview();
    ensureMyProfilePublishedSilently();
    updateInspector();

    if (myIdOrEoa) {
      recentCalls = await rtcClient.getRecentCalls(myIdOrEoa).catch(() => []);
    }

    if (!initialSelectionDone) {
      initialSelectionDone = true;
      if (pendingDeepLinkDm) {
        const target = pendingDeepLinkDm;
        pendingDeepLinkDm = '';
        await openPeerDirectMessage(target);
      } else if (pendingDeepLinkServer) {
        const srvId = pendingDeepLinkServer;
        pendingDeepLinkServer = '';
        await selectGroupServer(srvId, 0);
      } else if (pendingDeepLinkView === 'dms') {
        pendingDeepLinkView = '';
        setRailMode('dms');
        const dms = getDmChannels();
        if (dms.length > 0) {
          activeConv = {
            kind: 'channel',
            channelId: dms[0].channelId,
            topicId: dms[0].topics?.[0]?.topicId ?? 0,
            messagingAddr: dms[0].messagingAddr || messagingAddr,
          };
        }
      } else if (pendingDeepLinkView === 'server') {
        pendingDeepLinkView = '';
        const servers = getGroupServers();
        if (servers.length > 0) await selectGroupServer(servers[0].channelId, 0);
      } else if (pendingDeepLinkView === 'social') {
        pendingDeepLinkView = '';
        setRailMode('social');
      } else if (activeRailMode === 'broadcast') {
        setRailMode('broadcast');
      } else {
        setRailMode('map');
      }
    }

    renderServerRail();
    renderSocialViews();
    renderDmThreadsSidebar();
    if (activeRailMode === 'server') renderServerTopicsSidebar();
    await renderDirectoryAndRecents();
    renderDiscordChannelsSidebar();
    renderBroadcastsList();
    if (activeRailMode !== 'social' && activeRailMode !== 'map') {
      await loadAndRenderActiveConversation();
    }

    await detectIncomingRingingCalls();
    await reconcileActiveDirectCall();
    await reconcileActiveDiscordChannel();
  } catch (err) {
    console.warn('[LexiComm v4 syncState]', err);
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
  stopWatcher = stopMsgWatcher = stopSocialWatcher = null;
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
  localDraftPos = null;
  const sel = document.getElementById('selActivePersona');
  if (sel && sel.value !== nextKey) sel.value = nextKey;
  await syncState();
}

function bindRadarDrag() {
  const canvas = document.getElementById('rfProximityCanvas');
  if (!canvas) return;
  const updateFromEvent = (ev) => {
    const rect = canvas.getBoundingClientRect();
    const clientX = ev.touches ? ev.touches[0].clientX : ev.clientX;
    const clientY = ev.touches ? ev.touches[0].clientY : ev.clientY;
    const px = ((clientX - rect.left) / rect.width) * canvas.width;
    const py = ((clientY - rect.top) / rect.height) * canvas.height;
    const cx = charterState?.centerX ?? 1500;
    const cy = charterState?.centerY ?? 1500;
    const scale = (canvas.width * 0.44) / 1600;
    const xM = Math.max(100, Math.min(2900, Math.round(cx + (px - canvas.width / 2) / scale)));
    const yM = Math.max(100, Math.min(2900, Math.round(cy + (py - canvas.height / 2) / scale)));
    localDraftPos = { xM, yM };
    rebuildMergedPeers();
    renderSocialViews();
  };

  canvas.addEventListener('mousedown', (ev) => {
    radarDragging = true;
    updateFromEvent(ev);
  });
  window.addEventListener('mousemove', (ev) => {
    if (radarDragging) updateFromEvent(ev);
  });
  window.addEventListener('mouseup', () => {
    radarDragging = false;
  });
}

async function boot() {
  const personaSel = document.getElementById('selActivePersona');
  if (personaSel) {
    personaSel.innerHTML =
      `<option value="wallet">🪪 My Wallet Identity</option>` +
      DEMO_PERSONAS.map((p) => `<option value="demo:${p.slot}">🎭 Demo: ${esc(p.nick)}</option>`).join('');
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
      if (mJson?.fleetSocial?.feed) socialSuite.feed = mJson.fleetSocial.feed.toLowerCase();
      if (mJson?.fleetSocial?.events) socialSuite.events = mJson.fleetSocial.events.toLowerCase();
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
    title: 'LexiComm — RF Subnet Coverage, E2EE Messenger & Calls',
    subtitle:
      'Live FLRC Sub-GHz Coverage Range • Organic Mobile-Repeater Discovery • ECIES + DTLS-SRTP',
    rpcUrlFn: () => rpcUrl,
    getContractAddr: () => messagingAddr || socialSuite.charter || hubAddr || '',
    getContractLabel: () => 'LexiComm Social + ECIES + WebRTC',
    onWalletSwitch: () => switchPersona('wallet'),
    extraElements: [document.getElementById('lcHeaderExtras')],
  });

  checkSecureOriginBanner();
  bindNetworkMapInteractions();

  // Deep-link query handling
  const reqDm = qp.get('dm');
  const reqSrv = qp.get('server');
  const reqView = qp.get('view');
  const reqSoc = qp.get('social');
  const reqTab = qp.get('tab');
  const reqGuild = qp.get('guild');
  const reqName = qp.get('name');

  if (reqDm && /^0x[0-9a-fA-F]{40}$/.test(reqDm)) pendingDeepLinkDm = reqDm.toLowerCase();
  if (reqSrv) pendingDeepLinkServer = reqSrv.toLowerCase();
  if (reqView === 'dms' || reqView === 'server' || reqView === 'social' || reqView === 'map') {
    pendingDeepLinkView = reqView;
  }
  if (reqSoc && ['feed', 'connections', 'groups', 'events'].includes(reqSoc)) {
    activeSocialTab = reqSoc;
    pendingDeepLinkView = 'social';
  }
  if (reqGuild && /^0x[0-9a-fA-F]{40}$/.test(reqGuild)) {
    guildFilterAddr = reqGuild.toLowerCase();
    guildFilterName = reqName || shortAddr(guildFilterAddr);
    document.getElementById('guildFilterLabel').textContent = `🏛️ ${guildFilterName}`;
    document.getElementById('guildFilterBanner').style.display = 'flex';
  }
  if (reqTab === 'broadcast') {
    activeRailMode = 'broadcast';
    setStageTab('broadcast', { openDrawer: true });
  } else if (reqTab === 'channels' || guildFilterAddr) {
    pendingDeepLinkView = 'server';
    setStageTab('channels', { openDrawer: true });
  } else if (reqTab === 'direct') {
    setStageTab('direct', { openDrawer: true });
  }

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

  // Rail Navigation
  document.getElementById('railBtnMap')?.addEventListener('click', () => setRailMode('map'));
  document.getElementById('railBtnSocial')?.addEventListener('click', () => setRailMode('social'));
  document.getElementById('railBtnDms')?.addEventListener('click', () => {
    setRailMode('dms');
    const dms = getDmChannels();
    if ((!activeConv || activeConvDetails?.memberCount >= 3) && dms.length > 0) {
      activeConv = {
        kind: 'channel',
        channelId: dms[0].channelId,
        topicId: dms[0].topics?.[0]?.topicId ?? 0,
        messagingAddr: dms[0].messagingAddr || messagingAddr,
      };
      renderDmThreadsSidebar();
      loadAndRenderActiveConversation();
    } else {
      loadAndRenderActiveConversation();
    }
  });
  document.getElementById('serverRailList')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-rail-server]');
    if (btn) selectGroupServer(btn.getAttribute('data-rail-server'));
  });
  document.getElementById('railBtnCreateGroup')?.addEventListener('click', () =>
    openCreateServerOrDmModal({ defaultGroupMode: true })
  );
  document.getElementById('railBtnBroadcast')?.addEventListener('click', () => setRailMode('broadcast'));

  // Network Map Filter, Search, Zoom & Inspector Controls
  document.getElementById('inpMapSearch')?.addEventListener('input', (ev) => {
    mapSearchQuery = ev.target.value || '';
    renderNetworkMapSidebar();
    drawSubnetNetworkMap();
  });
  document.getElementById('mapFilterBar')?.addEventListener('click', (ev) => {
    const chip = ev.target.closest('[data-map-filter]');
    if (!chip) return;
    mapFilterMode = chip.getAttribute('data-map-filter') || 'all';
    document.querySelectorAll('[data-map-filter]').forEach((el) => {
      el.classList.toggle('active', el.getAttribute('data-map-filter') === mapFilterMode);
    });
    renderNetworkMapSidebar();
    drawSubnetNetworkMap();
  });
  document.getElementById('btnToggleTerrain')?.addEventListener('click', (ev) => {
    mapShowTerrain = !mapShowTerrain;
    ev.currentTarget.classList.toggle('active', mapShowTerrain);
    drawSubnetNetworkMap();
  });
  document.getElementById('btnToggleClutter')?.addEventListener('click', (ev) => {
    mapShowClutter = !mapShowClutter;
    ev.currentTarget.classList.toggle('active', mapShowClutter);
    drawSubnetNetworkMap();
  });
  document.getElementById('btnToggleRepeaterPlanner')?.addEventListener('click', (ev) => {
    mapShowRepeaterPlanner = !mapShowRepeaterPlanner;
    ev.currentTarget.classList.toggle('active', mapShowRepeaterPlanner);
    drawSubnetNetworkMap();
  });
  document.getElementById('btnMapFocusHome')?.addEventListener('click', () => {
    const homeSub = [...getSubnetCatalog().values()].find((s) => s.isHome) || [...getSubnetCatalog().values()][0];
    if (homeSub) {
      selectedMapEntity = { kind: 'subnet', id: homeSub.subnetId };
      renderNetworkMapSidebar();
      flyMapTo(homeSub.lat, homeSub.lon, 13.9, 520);
    }
  });
  document.getElementById('btnMapWalkNearest')?.addEventListener('click', () => {
    const myId = getMyIdentityAddr();
    const peer = mergedPeers.find((p) => p.identity !== myId && p.xM !== undefined && p.homeSubnet === ownHomeSubnetId);
    if (peer) pingMyRfPresenceTx(peer.xM + 25, peer.yM + 20);
  });
  document.getElementById('btnMapZoomIn')?.addEventListener('click', () => {
    flyMapTo(mapCam.lat, mapCam.lon, Math.min(MAP_MAX_ZOOM, mapCam.zoom + 1.0), 260);
  });
  document.getElementById('btnMapZoomOut')?.addEventListener('click', () => {
    flyMapTo(mapCam.lat, mapCam.lon, Math.max(MAP_MIN_ZOOM, mapCam.zoom - 1.0), 260);
  });
  document.getElementById('btnMapResetView')?.addEventListener('click', () => {
    fitAllSubnetsCamera(true);
  });
  document.getElementById('btnMiZoomHere')?.addEventListener('click', (ev) => {
    const lat = Number(ev.currentTarget.dataset.lat);
    const lon = Number(ev.currentTarget.dataset.lon);
    const z = Number(ev.currentTarget.dataset.zoom || 14.0);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      flyMapTo(lat, lon, z, 580);
    }
  });
  document.getElementById('btnViewConnectionsOnMap')?.addEventListener('click', () => setRailMode('map'));

  document.getElementById('btnMiMessage')?.addEventListener('click', (ev) => {
    const target = ev.currentTarget.dataset.peerTarget;
    if (target) openPeerDirectMessage(target);
  });
  document.getElementById('btnMiVoice')?.addEventListener('click', (ev) => {
    const target = ev.currentTarget.dataset.peerTarget;
    if (target) placeCallTx(target, RTC_MEDIA_KIND.VOICE);
  });
  document.getElementById('btnMiVideo')?.addEventListener('click', (ev) => {
    const target = ev.currentTarget.dataset.peerTarget;
    if (target) placeCallTx(target, RTC_MEDIA_KIND.VIDEO);
  });
  document.getElementById('btnMiConnect')?.addEventListener('click', (ev) => {
    const target = ev.currentTarget.dataset.peerTarget;
    if (target) connectWithPeerTx(target);
  });
  document.getElementById('btnMiVouch')?.addEventListener('click', (ev) => {
    const target = ev.currentTarget.dataset.peerTarget;
    if (target) vouchNeighborTx(target);
  });

  // Social Sub-Tab & Delegated Social + Map Actions
  document.addEventListener('click', (ev) => {
    const mapPeerRow = ev.target.closest('[data-select-map-peer]');
    if (mapPeerRow && !ev.target.closest('button')) {
      selectedMapEntity = { kind: 'peer', id: mapPeerRow.getAttribute('data-select-map-peer') };
      renderNetworkMapSidebar();
      drawSubnetNetworkMap();
      return;
    }
    const mapSubRow = ev.target.closest('[data-select-map-subnet]');
    if (mapSubRow) {
      const sid = mapSubRow.getAttribute('data-select-map-subnet');
      selectedMapEntity = { kind: 'subnet', id: sid };
      renderNetworkMapSidebar();
      const s = getSubnetCatalog().get(sid);
      if (s) flyMapTo(s.lat, s.lon, Math.max(mapCam.zoom, 13.7), 460);
      else drawSubnetNetworkMap();
      return;
    }
    const focusMapPeer = ev.target.closest('[data-focus-map-peer]');
    if (focusMapPeer) {
      const pid = focusMapPeer.getAttribute('data-focus-map-peer');
      selectedMapEntity = { kind: 'peer', id: pid };
      setRailMode('map');
      renderNetworkMapSidebar();
      const zoomBtn = document.getElementById('btnMiZoomHere');
      if (zoomBtn && zoomBtn.dataset.lat) {
        flyMapTo(Number(zoomBtn.dataset.lat), Number(zoomBtn.dataset.lon), 14.5, 580);
      } else {
        drawSubnetNetworkMap();
      }
      return;
    }
    const socTabBtn = ev.target.closest('[data-social-tab]');
    if (socTabBtn) {
      setRailMode('social');
      setSocialSubTab(socTabBtn.getAttribute('data-social-tab'));
      return;
    }
    const dialVoice = ev.target.closest('[data-dial-voice]');
    if (dialVoice) {
      ev.stopPropagation();
      placeCallTx(dialVoice.getAttribute('data-dial-voice'), RTC_MEDIA_KIND.VOICE);
      return;
    }
    const dialVideo = ev.target.closest('[data-dial-video]');
    if (dialVideo) {
      ev.stopPropagation();
      placeCallTx(dialVideo.getAttribute('data-dial-video'), RTC_MEDIA_KIND.VIDEO);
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
    const vouchBtn = ev.target.closest('[data-vouch-peer]');
    if (vouchBtn) {
      ev.stopPropagation();
      vouchNeighborTx(vouchBtn.getAttribute('data-vouch-peer'));
      return;
    }
    const reactBtn = ev.target.closest('[data-react-post]');
    if (reactBtn) {
      reactSocialPostTx(reactBtn.getAttribute('data-react-post'), reactBtn.getAttribute('data-react-kind'));
      return;
    }
    const enterGrp = ev.target.closest('[data-enter-group]');
    if (enterGrp) {
      selectGroupServer(enterGrp.getAttribute('data-enter-group'), 0);
      return;
    }
    const enterGrpVoice = ev.target.closest('[data-enter-group-voice]');
    if (enterGrpVoice) {
      selectGroupServer(enterGrpVoice.getAttribute('data-enter-group-voice'), 0);
      if (channelsList[0]) joinDiscordChannelTx(channelsList[0].channelId);
      else setStageTab('channels', { openDrawer: true });
      return;
    }
    const chkEv = ev.target.closest('[data-checkin-event]');
    if (chkEv) {
      checkInSocialEventTx(
        chkEv.getAttribute('data-checkin-event'),
        Number(chkEv.getAttribute('data-ev-x') || 1500),
        Number(chkEv.getAttribute('data-ev-y') || 1500)
      );
      return;
    }
    const peerDm = ev.target.closest('[data-open-peer-dm]');
    if (peerDm) {
      openPeerDirectMessage(peerDm.getAttribute('data-open-peer-dm'));
    }
  });

  document.getElementById('socialFeedPostsList')?.addEventListener('submit', (ev) => {
    const form = ev.target.closest('[data-comment-form]');
    if (!form) return;
    ev.preventDefault();
    const inp = form.querySelector('input[name="cmt"]');
    const txt = (inp?.value || '').trim();
    if (!txt) return;
    inp.value = '';
    commentSocialPostTx(form.getAttribute('data-comment-form'), txt);
  });

  document.getElementById('formCreateSocialPost')?.addEventListener('submit', createSocialPostTx);
  document.getElementById('formCreateSocialEvent')?.addEventListener('submit', createSocialEventTx);
  document.getElementById('btnQuickPingPresence')?.addEventListener('click', () => pingMyRfPresenceTx());
  document.getElementById('btnRfCenterHub')?.addEventListener('click', () => pingMyRfPresenceTx(1500, 1500));
  document.getElementById('btnRfPingChain')?.addEventListener('click', () => pingMyRfPresenceTx());
  document.getElementById('btnRfWalkNearest')?.addEventListener('click', () => {
    const myId = getMyIdentityAddr();
    const peer = mergedPeers.find((p) => p.identity !== myId && p.xM !== undefined);
    if (peer) pingMyRfPresenceTx(peer.xM + 25, peer.yM + 20);
  });

  document.getElementById('btnTopFormGroup')?.addEventListener('click', () =>
    openCreateServerOrDmModal({ defaultGroupMode: true })
  );
  document.getElementById('btnConnFormGroup')?.addEventListener('click', () =>
    openCreateServerOrDmModal({ defaultGroupMode: true })
  );
  document.getElementById('btnSocialCreateGroup')?.addEventListener('click', () =>
    openCreateServerOrDmModal({ defaultGroupMode: true })
  );
  document.getElementById('btnRightOpenConnections')?.addEventListener('click', () => {
    setRailMode('social');
    setSocialSubTab('connections');
  });

  // Sidebar & Channel Listeners
  document.getElementById('btnSidebarPrimaryAction')?.addEventListener('click', () => {
    if (activeRailMode === 'server' && activeConv?.kind === 'channel') openSubModal('topic');
    else if (activeRailMode === 'dms') openCreateServerOrDmModal({ defaultGroupMode: false });
    else openCreateServerOrDmModal({ defaultGroupMode: true });
  });
  document.getElementById('btnNewDmQuick')?.addEventListener('click', () =>
    openCreateServerOrDmModal({ defaultGroupMode: false })
  );
  document.getElementById('btnAddTopicQuick')?.addEventListener('click', () => openSubModal('topic'));
  document.getElementById('btnOpenNewVoiceModal')?.addEventListener('click', () => openModal('modalCreateVoiceRoom'));
  document.getElementById('inpPeerSearch')?.addEventListener('input', (ev) => {
    peerSearchQuery = ev.target.value || '';
    renderDmThreadsSidebar();
    renderDirectoryAndRecents();
  });

  document.getElementById('dmThreadsList')?.addEventListener('click', (ev) => {
    const row = ev.target.closest('[data-open-dm-chan]');
    if (row && !ev.target.closest('button')) {
      const cid = row.getAttribute('data-open-dm-chan');
      const dm = getDmChannels().find((d) => d.channelId === cid);
      if (dm) {
        activeConv = {
          kind: 'channel',
          channelId: dm.channelId,
          topicId: dm.topics?.[0]?.topicId ?? 0,
          messagingAddr: dm.messagingAddr || messagingAddr,
        };
        renderDmThreadsSidebar();
        loadAndRenderActiveConversation();
      }
    }
  });

  document.getElementById('serverTextTopicsList')?.addEventListener('click', (ev) => {
    const row = ev.target.closest('[data-open-server-topic]');
    if (row) {
      activeConv = {
        kind: 'channel',
        channelId: row.getAttribute('data-open-server-topic'),
        topicId: Number(row.getAttribute('data-topic-id') || 0),
        messagingAddr,
      };
      renderServerTopicsSidebar();
      loadAndRenderActiveConversation();
    }
  });

  document.getElementById('recentCallsList')?.addEventListener('click', (ev) => {
    const redialBtn = ev.target.closest('[data-redial]');
    if (redialBtn) {
      placeCallTx(
        redialBtn.getAttribute('data-redial'),
        Number(redialBtn.getAttribute('data-kind')) || RTC_MEDIA_KIND.VIDEO
      );
    }
  });

  document.getElementById('channelMembersList')?.addEventListener('click', (ev) => {
    const remBtn = ev.target.closest('[data-remove-member]');
    if (remBtn) removeMemberFromActiveChannelTx(remBtn.getAttribute('data-remove-member'));
  });

  // Topbar, Composer & Stage Controls
  document.getElementById('eciesComposerForm')?.addEventListener('submit', handleComposerSubmit);
  document.getElementById('btnTopVoiceCall')?.addEventListener('click', () => {
    const peer = getActiveDmPeerAddress();
    if (peer) placeCallTx(peer, RTC_MEDIA_KIND.VOICE);
  });
  document.getElementById('btnTopVideoCall')?.addEventListener('click', () => {
    const peer = getActiveDmPeerAddress();
    if (peer) placeCallTx(peer, RTC_MEDIA_KIND.VIDEO);
  });
  document.getElementById('btnTopNewTopic')?.addEventListener('click', () => openSubModal('topic'));
  document.getElementById('btnTopAddMember')?.addEventListener('click', () => openSubModal('invite'));
  document.getElementById('btnRosterAdd')?.addEventListener('click', () => openSubModal('invite'));
  document.getElementById('btnRosterLeave')?.addEventListener('click', leaveActiveChannelTx);
  document.getElementById('btnTopRollKey')?.addEventListener('click', rollActiveChannelKeyTx);

  document.getElementById('btnToggleStageDrawer')?.addEventListener('click', () => {
    stageDrawerOpen = !stageDrawerOpen;
    syncStageDrawerVisibility();
  });
  document.getElementById('btnStageSplit')?.addEventListener('click', () => {
    stageDrawerFull = false;
    syncStageDrawerVisibility();
  });
  document.getElementById('btnStageFull')?.addEventListener('click', () => {
    stageDrawerFull = true;
    syncStageDrawerVisibility();
  });
  document.getElementById('btnStageCollapse')?.addEventListener('click', () => {
    stageDrawerOpen = false;
    stageDrawerFull = false;
    syncStageDrawerVisibility();
  });
  document.getElementById('btnToggleRightPane')?.addEventListener('click', (ev) => {
    const ws = document.getElementById('lcWorkspace');
    const right = document.getElementById('rightInspectorPane');
    const hidden = ws.classList.toggle('hide-right');
    right.style.display = hidden ? 'none' : 'flex';
    ev.currentTarget.classList.toggle('active', !hidden);
  });

  document.getElementById('inpModalPeerFilter')?.addEventListener('input', renderCreateModalChecklist);
  document.getElementById('modalPeersChecklist')?.addEventListener('change', (ev) => {
    const chk = ev.target.closest('[data-chk-peer]');
    if (!chk) return;
    const id = chk.getAttribute('data-chk-peer');
    if (chk.checked) modalCheckedPeers.add(id);
    else modalCheckedPeers.delete(id);
    document.getElementById('lblSelectedPeersCnt').textContent = String(modalCheckedPeers.size);
  });
  document.getElementById('formCreateEciesChannel')?.addEventListener('submit', handleCreateEciesChannelSubmit);
  document.getElementById('formTopicOrInvite')?.addEventListener('submit', handleSubModalSubmit);

  const savedIce = localStorage.getItem(CUSTOM_ICE_STORAGE_KEY) || '';
  const iceInp = document.getElementById('inpCustomIceServers');
  if (iceInp) {
    iceInp.value = savedIce;
    iceInp.addEventListener('change', () => localStorage.setItem(CUSTOM_ICE_STORAGE_KEY, iceInp.value.trim()));
  }

  document.getElementById('btnEnableSimFromBanner')?.addEventListener('click', () => {
    const chk = document.getElementById('chkForceSynthetic');
    if (chk) chk.checked = true;
    document.getElementById('insecureOriginBanner').style.display = 'none';
    setStatus('🧪 Enabled Simulated Radar Camera & Tone!');
  });

  document.getElementById('discordChannelsList')?.addEventListener('click', (ev) => {
    const row = ev.target.closest('[data-join-channel]');
    if (row) joinDiscordChannelTx(Number(row.getAttribute('data-join-channel')));
  });
  document.getElementById('broadcastsList')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-watch-stream]');
    if (btn) setStageTab('broadcast', { openDrawer: true });
  });

  document.getElementById('tabBtnDirect')?.addEventListener('click', () => setStageTab('direct'));
  document.getElementById('tabBtnChannels')?.addEventListener('click', () => setStageTab('channels'));
  document.getElementById('tabBtnBroadcast')?.addEventListener('click', () => setStageTab('broadcast'));

  document.getElementById('btnPublishPresence')?.addEventListener('click', publishPresenceTx);
  document.getElementById('btnRefreshDir')?.addEventListener('click', syncState);
  document.getElementById('btnRefreshChannels')?.addEventListener('click', syncState);
  document.getElementById('btnRefreshBroadcasts')?.addEventListener('click', syncState);

  document.getElementById('btnDialVoice')?.addEventListener('click', () =>
    placeCallTx(document.getElementById('inpDialIdentity').value, RTC_MEDIA_KIND.VOICE)
  );
  document.getElementById('btnDialVideo')?.addEventListener('click', () =>
    placeCallTx(document.getElementById('inpDialIdentity').value, RTC_MEDIA_KIND.VIDEO)
  );
  document.getElementById('btnAcceptVideo')?.addEventListener('click', () => acceptIncomingCallTx(RTC_MEDIA_KIND.VIDEO));
  document.getElementById('btnAcceptVoice')?.addEventListener('click', () => acceptIncomingCallTx(RTC_MEDIA_KIND.VOICE));
  document.getElementById('btnDeclineCall')?.addEventListener('click', declineIncomingCallTx);
  document.getElementById('btnHeaderLoopback')?.addEventListener('click', runLoopbackSelfTest);
  document.getElementById('btnLoopbackStage')?.addEventListener('click', runLoopbackSelfTest);
  document.getElementById('btnHangup')?.addEventListener('click', hangupActiveCallTx);

  document.getElementById('btnPreviewCam')?.addEventListener('click', async () => {
    try {
      await ensureLocalStream(RTC_MEDIA_KIND.VIDEO, { allowSyntheticFallback: true });
      previewOnly = !activeCallId && !loopbackHandle;
    } catch (err) {
      setStatus(err?.message || String(err), true);
    }
  });
  document.getElementById('btnToggleMic')?.addEventListener('click', () => {
    if (!localStream) return;
    micMuted = !micMuted;
    for (const tr of localStream.getAudioTracks()) tr.enabled = !micMuted;
    document.getElementById('btnToggleMic').textContent = micMuted ? '🔇 Mic Muted' : '🎙️ Mic On';
  });
  document.getElementById('btnToggleCam')?.addEventListener('click', () => {
    if (!localStream) return;
    camMuted = !camMuted;
    for (const tr of localStream.getVideoTracks()) tr.enabled = !camMuted;
    document.getElementById('btnToggleCam').textContent = camMuted ? '🚫 Cam Off' : '📹 Cam On';
  });
  document.getElementById('btnCreateChannel')?.addEventListener('click', createDiscordChannelTx);
  document.getElementById('btnChanDisconnect')?.addEventListener('click', () => leaveDiscordChannelTx());
  document.getElementById('btnLeaveChannelQuick')?.addEventListener('click', () => leaveDiscordChannelTx());
  document.getElementById('btnStartBroadcast')?.addEventListener('click', startLiveBroadcastTx);
  document.getElementById('btnBcastLeaveOrEnd')?.addEventListener('click', leaveOrEndBroadcastTx);

  document.getElementById('chatForm')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const inp = document.getElementById('inpChatMsg');
    const text = inp.value.trim();
    if (!text) return;
    const senderLabel = getActiveActor().nickname || shortAddr(getMyIdentityOrEoa());
    let sent = false;
    const activeSess = peerSession || loopbackHandle?.callerSession;
    if (activeSess && activeSess.sendChatMessage(text, senderLabel)) sent = true;
    for (const [, entry] of channelPeers) {
      if (entry.session?.sendChatMessage(text, senderLabel)) sent = true;
    }
    if (!sent) {
      setStatus('Start a call or join a Voice Lounge to use 0ms SCTP sideband!', true);
      return;
    }
    inp.value = '';
    appendChatBubble({ sender: `${senderLabel} (You)`, text, mine: true });
  });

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
