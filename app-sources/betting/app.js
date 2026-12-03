/**
 * SuperOracle Event Exchange v4.0 — 21-Domain Peer-to-Peer PaperUSD (PUSD) Outcomes Desk
 * (`app-sources/betting/app.js`)
 *
 * Redesigned high-density 2-column Event Exchange inline with Lexi World Cup & TransitDEX:
 *  - Left Pane: 6 Pillar Filter Tabs + Live Search + Categorized 6-Column (`3 Support YES × 3 Counter NO`)
 *    Event Ladder linked live to all 21 `SuperOracle` BFT telemetry domains, plus Open Orders,
 *    Positions & `$0`-extra-cash Early Cash-Out, and Cross-Event Lifecycle Blotter tabs.
 *  - Right Sticky Pane: Compact PaperUSD (`PUSD`) Balance & `+500 PUSD` Faucet card, Inline 2-Sided
 *    Support YES / Counter NO Order Slip (`Multiplier x`, `+Return / 1 PUSD`, `Prob %`, Shock-Guard
 *    `keepInPlay`), and Live `SuperOracle` Benchmark + 32-Step `EventOracle` Trajectory X-Ray.
 */

import * as SlxSdkNamespace from '@superlexicon/sdk';
const {
  ZERO_ADDR,
  shortAddr,
  keccak256Hex,
  utf8ToBytes,
  SlxWalletManager,
  getDefaultNodeWsUrl,
  slxNodeRpc,
  readOnChainIdentityNickname,
  slxWatchChainApp,
  fetchEventExchangeLifecycleHistory,
  renderDomainLifecycleBlotterHtml,
} = SlxSdkNamespace;

const _bxSdk = globalThis.__SLX_BUNDLE_SDK_BETTING_EXCHANGE__ || SlxSdkNamespace;
const {
  LOT_PAYOUT_UNITS,
  BET_SIDE,
  BET_ORDER_STATUS,
  BET_MARKET_STATUS,
  ORACLE_EVENT_STATUS,
  OUTCOME_LABELS,
  BETTING_EXCHANGE_TOPICS,
  EventOracleAbi,
  BettingExchangeAbi,
  BettingExchangeClient,
  bidPriceFromMinReturnBps,
  askPriceFromMaxReturnBps,
  netReturnBpsFromPrice,
  formatEventPusdUnits,
  formatReturnPerPusd,
} = _bxSdk;

const _soSdk = globalThis.__SLX_BUNDLE_SDK_SUPER_ORACLE__ || SlxSdkNamespace;
const { SuperOracleClient, deriveSuperOracleFeedId, SUPER_ORACLE_SCHEMAS } = _soSdk;

import { mountSlxUnifiedHeader } from '@superlexicon/sdk/ui';
import { mountHfsRegistryDropdown } from '@superlexicon/sdk/hfs-deployers';

let rpcUrl = getDefaultNodeWsUrl();
const wallet = new SlxWalletManager();
const bxClient = new BettingExchangeClient({ rpcUrlFn: () => rpcUrl, preferWorldCup: false });
const soClient =
  typeof SuperOracleClient === 'function'
    ? new SuperOracleClient({ rpcUrlFn: () => rpcUrl })
    : null;

const handleCache = new Map();

const PILLAR_META = Object.freeze({
  markets: {
    key: 'markets',
    icon: '💹',
    title: 'FX Spot, Sovereign Rates, Treasury Macro, Equities & Digital Assets',
    order: 1,
  },
  energy: {
    key: 'energy',
    icon: '⛽',
    title: 'Wholesale Power, Scraped Retail Fuel, Grid Carbon, Air Quality & Space RF',
    order: 2,
  },
  mobility: {
    key: 'mobility',
    icon: '✈️',
    title: 'Aviation ADS-B Hubs, Maritime Canal Chokepoints & Urban Mobility',
    order: 3,
  },
  earth: {
    key: 'earth',
    icon: '⛈️',
    title: 'WMO Synoptic Weather, Seismic Trench Faults & Global Natural Hazards',
    order: 4,
  },
  cyber: {
    key: 'cyber',
    icon: '🛡️',
    title: 'Hyperscale Cloud SLA, BGP Routing, CISA Cyber KEV & Global Sports',
    order: 5,
  },
});

const CREATE_EVENT_PRESETS = Object.freeze({
  fx_gbp: {
    title: 'GBP/USD Interbank Spot Rate >= 1.2800 at Fixing',
    category: 'FX SPOT',
    probPct: 48,
    sourceSpec:
      'SO_JSON:{"c":5,"d":"FX_SPOT","key":"GBP/USD","p":{"base":"GBP","quote":"USD","decimals":4},"op":">=","k":12800,"s":120,"u":"1.2800"}',
  },
  eq_nvda: {
    title: 'NVIDIA Corp. (NVDA) Closes >= $150.00 on Yahoo/CNBC BFT Feed',
    category: 'EQUITIES & GOLD',
    probPct: 52,
    sourceSpec:
      'SO_JSON:{"c":8,"d":"EQUITIES_YAHOO","key":"NVDA-EQUITY","p":{"symbol":"NVDA","cnbc_symbol":"NVDA","decimals":2},"op":">=","k":15000,"s":900,"u":"$150.00"}',
  },
  mar_panama: {
    title: 'Panama Canal Daily Vessel Transits >= 32 Ships/Day (IMF PortWatch)',
    category: 'MARITIME CANALS',
    probPct: 46,
    sourceSpec:
      'SO_JSON:{"c":17,"d":"MARITIME_FREIGHT","key":"SUEZ-PANAMA-TRANSITS","p":{"kind":"suez_panama_canals"},"op":">=","k":3200,"s":800,"u":"32 ships/d"}',
  },
  net_bgp: {
    title: 'RIPEstat Global Full-Table BGP RIS Peers >= 780 Active Routers',
    category: 'CLOUD & BGP SLA',
    probPct: 54,
    sourceSpec:
      'SO_JSON:{"c":16,"d":"NET_CLOUD_SLA","key":"GLOBAL-BGP-PEERS","p":{"kind":"bgp_ris_routing"},"op":">=","k":78000,"s":4500,"u":"780 peers"}',
  },
  wx_nyc: {
    title: 'New York Central Park WMO Synoptic Temperature <= 2.0 °C',
    category: 'WEATHER & FLOOD',
    probPct: 39,
    sourceSpec:
      'SO_JSON:{"c":1,"d":"WEATHER_WMO","key":"NYC-CENTRAL-PARK","p":{"lat":40.7812,"lon":-73.9665,"metric_kind":0},"op":"<=","k":200,"s":600,"u":"2.0 °C"}',
  },
});

const initialUrlEventId = (() => {
  try {
    const raw = new URLSearchParams(window.location.search).get('event') || '';
    return /^0x[0-9a-fA-F]{64}$/.test(raw.trim()) ? raw.trim().toLowerCase() : '';
  } catch (_) {
    return '';
  }
})();

const state = {
  busy: false,
  selectedEventId: initialUrlEventId,
  pickedCellKey: '',
  activePillar: 'all',
  searchQuery: '',
  leftTab:
    typeof window !== 'undefined' && window.location.hash === '#blotter' ? 'blotter' : 'ladder',
  ticketSide: BET_SIDE.BID, // 1 = Support YES (Bid), 2 = Counter NO (Ask)
  quoteMode: 'odds', // 'odds' | 'return' | 'prob'
  full: null,
  soOverview: null,
  soFeedById: new Map(),
  blotter: {
    items: [],
    counts: { all: 0, order: 0, fulfilment: 0, subscription: 0, redemption: 0 },
    scopes: [],
  },
  blotterScope: 'all',
  blotterStage: 'all',
  blotterLoading: false,
};

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cleanLabel(s) {
  return String(s ?? '')
    .replace(/EventCLOB/gi, 'Event Exchange')
    .replace(/\bCLOB\b/gi, 'Exchange');
}

function showBanner(html, tone = 'info') {
  const el = document.getElementById('bxBanner');
  if (!el) return;
  el.className = `bx-banner ${tone === 'ok' ? 'ok' : tone === 'err' ? 'err' : ''}`;
  el.innerHTML = html;
  el.style.display = 'block';
}

async function resolveHandle(identityAddr) {
  const clean = String(identityAddr || '').toLowerCase();
  if (!clean || clean === ZERO_ADDR) return '—';
  if (handleCache.has(clean)) return handleCache.get(clean);
  const tag4 = clean.slice(-4);
  try {
    const nick = cleanLabel(await readOnChainIdentityNickname(rpcUrl, clean));
    const label = nick ? `${nick} · ${tag4}` : shortAddr(clean);
    handleCache.set(clean, label);
    return label;
  } catch (_) {
    return shortAddr(clean);
  }
}

function getActiveMyIdentity() {
  return String(
    wallet.getIdentityRecord?.()?.identityAddr || wallet.getActiveIdentityAddress?.() || ''
  ).toLowerCase();
}

function parseSoJsonSpec(sourceSpec, titleFallback = '') {
  const raw = String(sourceSpec || '').trim();
  if (!raw.startsWith('SO_JSON:')) return null;
  const body = raw.slice('SO_JSON:'.length);
  let parsed = null;
  try {
    parsed = JSON.parse(body);
  } catch (_) {
    // Handle 160-byte EventOracle `sourceSpec` cap gracefully by extracting prefix fields
    const cM = body.match(/"c"\s*:\s*(\d+)/);
    const dM = body.match(/"d"\s*:\s*"([^"]+)"/);
    const kM = body.match(/"key"\s*:\s*"([^"]+)"/);
    const opM = body.match(/"op"\s*:\s*"([^"]+)"/);
    const stM = body.match(/"k"\s*:\s*(-?\d+)/);
    const scM = body.match(/"s"\s*:\s*(\d+)/);
    const uM = body.match(/"u"\s*:\s*"([^"]+)"/);
    const tM = String(titleFallback || '').match(/(>=|<=|==)\s*([^()]+?)(?:\s*\(|$)/);
    if (dM && kM) {
      parsed = {
        c: cM ? Number(cM[1]) : 0,
        d: dM[1],
        key: kM[1],
        p: {},
        op: opM ? opM[1] : tM ? tM[1] : '>=',
        k: stM ? Number(stM[1]) : 0,
        s: scM ? Number(scM[1]) : 100,
        u: uM ? uM[1] : tM ? tM[2].trim() : '',
      };
    }
  }
  if (!parsed) return null;
  const domain = String(parsed.d || '');
  const key = String(parsed.key || '');
  const feedId =
    domain && key && typeof deriveSuperOracleFeedId === 'function'
      ? deriveSuperOracleFeedId(domain, key)
      : '';
  return {
    connectorKind: Number(parsed.c || 0),
    domain,
    key,
    params: parsed.p || {},
    op: String(parsed.op || '>='),
    strikeX100: Number(parsed.k || 0),
    scaleX100: Number(parsed.s || 100),
    unitLabel: String(parsed.u || ''),
    feedId,
  };
}

function classifyMarketPillar(m) {
  const spec = parseSoJsonSpec(m?.oracleDetails?.sourceSpec);
  const dom = (spec?.domain || '').toUpperCase();
  const key = (spec?.key || '').toUpperCase();
  const cat = String(m?.oracleDetails?.category || '').toUpperCase();

  if (
    ['FX_SPOT', 'SOVEREIGN_RATES', 'MACRO_RATES', 'EQUITIES_YAHOO', 'CRYPTO_MARKET'].includes(dom) ||
    /FX|RATE|TREASURY|MACRO|EQUIT|GOLD|DIGITAL|CRYPTO/.test(cat)
  ) {
    return 'markets';
  }
  if (
    ['POWER_COMMODITIES', 'ENERGY_GRID_CARBON', 'AIR_ENVIRONMENTAL', 'SPACE_WEATHER_RF'].includes(
      dom
    ) ||
    /POWER|FUEL|GRID|SOLAR|AIR|SPACE/.test(cat)
  ) {
    return 'energy';
  }
  if (
    ['AVIATION_FLIGHTS', 'MARITIME_FREIGHT', 'SHIPPING_TRANSIT'].includes(dom) ||
    /AVIATION|MARITIME|CANAL|TRANSIT|SHIPPING/.test(cat)
  ) {
    return 'mobility';
  }
  if (
    ['WEATHER_WMO', 'SEISMIC_FDSN', 'HYDRO_GLOFAS', 'MARINE_SURGE'].includes(dom) ||
    key.includes('HAZARD') ||
    /WEATHER|FLOOD|SEISMIC|HAZARD/.test(cat)
  ) {
    return 'earth';
  }
  return 'cyber';
}

function formatLiveSuperOracleReading(spec, feedEntry) {
  if (!spec) return null;
  const st = feedEntry?.state;
  if (!st || !st.exists || Number(st.activeCount || 0) === 0) {
    return {
      hasLive: false,
      domainTag: `${spec.domain || 'SUPER_ORACLE'} · ${spec.key || 'FEED'}`,
      liveText: `Target ${spec.op} ${spec.unitLabel || spec.strikeX100}`,
      quorumText: 'Syncing',
    };
  }

  const x = Number(st.medianScalarX100 || 0);
  const dom = spec.domain;
  let valStr = '';

  if (Number(st.schemaKind) === Number(SUPER_ORACLE_SCHEMAS?.DISCRETE_OUTCOME || 2)) {
    const outMap = { 1: 'Home Win', 2: 'Away Win', 3: 'Draw' };
    valStr = `${outMap[st.consensusOutcome] || 'Live'} (${st.consensusScoreA}-${st.consensusScoreB})`;
  } else if (Number(st.schemaKind) === Number(SUPER_ORACLE_SCHEMAS?.BYTES32_DIGEST || 3)) {
    valStr = `${String(st.consensusDigest || '').slice(0, 10)}…`;
  } else if (dom === 'FX_SPOT') {
    const dec = Number(spec.params?.decimals || 4);
    valStr = (x / Math.pow(10, dec)).toFixed(dec);
  } else if (dom === 'SOVEREIGN_RATES' || dom === 'MACRO_RATES') {
    valStr = `${(x / 100).toFixed(2)}%`;
  } else if (dom === 'EQUITIES_YAHOO' || dom === 'CRYPTO_MARKET') {
    const isPts = /SP500|INDEX/i.test(spec.key);
    const num = (x / 100).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    valStr = isPts ? `${num} pts` : `$${num}`;
  } else if (dom === 'POWER_COMMODITIES') {
    valStr = spec.key.includes('EPEX')
      ? `€${(x / 100).toFixed(2)}/MWh`
      : `$${(x / 100).toFixed(2)}/gal`;
  } else if (dom === 'ENERGY_GRID_CARBON') {
    valStr = `${(x / 100).toFixed(0)} gCO2`;
  } else if (dom === 'AIR_ENVIRONMENTAL') {
    valStr = `${(x / 100).toFixed(1)} ug/m3`;
  } else if (dom === 'SPACE_WEATHER_RF') {
    valStr = `Kp ${(x / 100).toFixed(2)}`;
  } else if (dom === 'AVIATION_FLIGHTS') {
    valStr = `${Math.round(x / 100)} flights`;
  } else if (dom === 'MARITIME_FREIGHT') {
    valStr = `${Math.round(x / 100)} ships/d`;
  } else if (dom === 'SHIPPING_TRANSIT') {
    valStr = `${Math.round(x / 100).toLocaleString('en-US')} veh`;
  } else if (dom === 'WEATHER_WMO') {
    valStr = `${(x / 100).toFixed(1)} ${spec.unitLabel.includes('°C') ? '°C' : 'mm'}`;
  } else if (dom === 'SEISMIC_FDSN') {
    valStr = `Mw ${(x / 100).toFixed(2)}`;
  } else if (dom === 'NET_CLOUD_SLA') {
    valStr = spec.key.includes('SLA')
      ? `${(x / 100).toFixed(2)}%`
      : `${Math.round(x / 100).toLocaleString('en-US')}`;
  } else if (dom === 'CIVIL_CYBER_ALERTS') {
    valStr = `${Math.round(x / 100).toLocaleString('en-US')}`;
  } else {
    valStr = (x / 100).toFixed(2);
  }

  return {
    hasLive: true,
    domainTag: `${spec.domain} · ${spec.key}`,
    valStr,
    targetStr: `${spec.op} ${spec.unitLabel || ''}`.trim(),
    liveText: `${valStr} (vs ${spec.op} ${spec.unitLabel})`,
    quorumText: `${st.activeCount}/${st.quorumM} BFT`,
    quorumBlock: st.quorumBlock || 0,
    seq: st.seq || 0,
  };
}

function getDisplayMarkets() {
  const all = (state.full?.markets || []).filter(
    (m) => !String(m?.oracleDetails?.category || '').toUpperCase().includes('WORLD CUP')
  );
  return all.length ? all : state.full?.markets || [];
}

function getSelectedMarket() {
  const markets = getDisplayMarkets();
  if (!markets.length) return null;
  if (state.selectedEventId) {
    const found = markets.find((m) => m.eventId === state.selectedEventId);
    if (found) return found;
  }
  const activeWithBook = markets.find(
    (m) =>
      m.status === BET_MARKET_STATUS.ACTIVE && ((m.bestBidBps || 0) > 0 || (m.bestAskBps || 0) > 0)
  );
  return activeWithBook || markets[0];
}

/**
 * Compute taker-facing decimal multiplier (`1.01x .. 99.00x`) for a given YES `priceBps` & side:
 *  - Support YES (`BET_SIDE.BID`): pays `P`, wins `10000` -> `10000 / P`
 *  - Counter NO (`BET_SIDE.ASK`): pays `10000 - P`, wins `10000` -> `10000 / (10000 - P)`
 */
function formatSideMultiplier(priceBps, side) {
  const p = Math.max(100, Math.min(9900, Math.round(Number(priceBps || 5000))));
  const stakeBps = side === BET_SIDE.BID ? p : LOT_PAYOUT_UNITS - p;
  const mult = LOT_PAYOUT_UNITS / Math.max(100, stakeBps);
  return mult >= 10 ? `${mult.toFixed(1)}x` : `${mult.toFixed(2)}x`;
}

function getCurrentTicketPriceBps() {
  if (state.quoteMode === 'odds') {
    const mult = Math.max(
      1.02,
      Math.min(99, Number(document.getElementById('inpDecimalOdds')?.value || 2.0))
    );
    const stakeBps = Math.max(100, Math.min(9900, Math.round(LOT_PAYOUT_UNITS / mult)));
    return state.ticketSide === BET_SIDE.BID ? stakeBps : LOT_PAYOUT_UNITS - stakeBps;
  }
  if (state.quoteMode === 'return') {
    const retPusd = Math.max(
      0.02,
      Math.min(98, Number(document.getElementById('inpNetReturnUsd')?.value || 1.2))
    );
    const retBps = Math.round(retPusd * 10_000);
    return state.ticketSide === BET_SIDE.BID
      ? bidPriceFromMinReturnBps(retBps)
      : askPriceFromMaxReturnBps(retBps);
  }
  const pct = Math.max(
    1,
    Math.min(99, Number(document.getElementById('inpProbPct')?.value || 45))
  );
  return Math.round(pct * 100);
}

function syncQuoteInputsFromPriceBps(priceBps, skipActiveMode = false) {
  const p = Math.max(100, Math.min(9900, Math.round(Number(priceBps || 4500))));
  const stakeBps = state.ticketSide === BET_SIDE.BID ? p : LOT_PAYOUT_UNITS - p;
  const mult = (LOT_PAYOUT_UNITS / Math.max(100, stakeBps)).toFixed(2);
  const retYesPusd = ((LOT_PAYOUT_UNITS - p) / p).toFixed(2);
  const probPct = (p / 100).toFixed(1);

  const oddsEl = document.getElementById('inpDecimalOdds');
  const retEl = document.getElementById('inpNetReturnUsd');
  const probEl = document.getElementById('inpProbPct');

  if (oddsEl && (!skipActiveMode || state.quoteMode !== 'odds')) oddsEl.value = mult;
  if (retEl && (!skipActiveMode || state.quoteMode !== 'return')) retEl.value = retYesPusd;
  if (probEl && (!skipActiveMode || state.quoteMode !== 'prob')) probEl.value = probPct;
}

function setTicketFromPriceBps(priceBps) {
  syncQuoteInputsFromPriceBps(priceBps, false);
  renderOrderPreview();
}

function setTicketSide(side) {
  const prevPrice = getCurrentTicketPriceBps() || 4500;
  state.ticketSide = side;
  const isYes = side === BET_SIDE.BID;

  const slip = document.getElementById('bxOrderSlip');
  if (slip) {
    slip.classList.toggle('is-yes', isYes);
    slip.classList.toggle('is-no', !isYes);
  }
  const pill = document.getElementById('lblSlipSidePill');
  if (pill) {
    pill.textContent = isYes ? 'SUPPORT YES' : 'COUNTER NO';
    pill.className = `bx-side-pill ${isYes ? 'is-yes' : 'is-no'}`;
  }
  const btnBid = document.getElementById('tabSideBid');
  const btnAsk = document.getElementById('tabSideAsk');
  if (btnBid) btnBid.className = `bx-side-btn ${isYes ? 'active-yes' : ''}`;
  if (btnAsk) btnAsk.className = `bx-side-btn ${!isYes ? 'active-no' : ''}`;

  const lblOdds = document.getElementById('lblQuoteInput');
  if (lblOdds) {
    lblOdds.textContent = isYes ? 'YES Multiplier (x)' : 'NO Multiplier (x)';
  }
  const submitBtn = document.getElementById('btnSubmitOrder');
  if (submitBtn) {
    submitBtn.className = `bx-confirm-btn ${isYes ? 'is-yes' : 'is-no'} mono`;
    submitBtn.textContent = isYes
      ? '✓ Confirm Support YES Order'
      : '✓ Confirm Counter NO Order';
  }

  syncQuoteInputsFromPriceBps(prevPrice, false);
  renderOrderPreview();
}

function setQuoteMode(mode) {
  const curPx = getCurrentTicketPriceBps() || 4500;
  state.quoteMode = mode;
  document.querySelectorAll('[data-qmode]').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-qmode') === mode);
  });
  const bOdds = document.getElementById('boxQuoteOdds');
  const bRet = document.getElementById('boxQuoteReturn');
  const bProb = document.getElementById('boxQuoteProb');
  if (bOdds) bOdds.style.display = mode === 'odds' ? 'flex' : 'none';
  if (bRet) bRet.style.display = mode === 'return' ? 'flex' : 'none';
  if (bProb) bProb.style.display = mode === 'prob' ? 'flex' : 'none';
  syncQuoteInputsFromPriceBps(curPx, false);
  renderOrderPreview();
}

function setLeftTab(tab) {
  state.leftTab = tab;
  document.querySelectorAll('.bx-left-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-left-tab') === tab);
  });
  const panes = {
    ladder: 'paneEventLadder',
    orders: 'paneOpenOrders',
    positions: 'panePositions',
    blotter: 'paneBlotter',
  };
  for (const [k, id] of Object.entries(panes)) {
    const el = document.getElementById(id);
    if (el) el.style.display = k === tab ? 'block' : 'none';
  }
}

function renderTopBarAndAccount() {
  const full = state.full;
  if (!full) return;

  const markets = getDisplayMarkets();
  const counts = { all: markets.length, markets: 0, energy: 0, mobility: 0, earth: 0, cyber: 0 };
  for (const m of markets) {
    const p = classifyMarketPillar(m);
    counts[p] = (counts[p] || 0) + 1;
  }

  const setTxt = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(v);
  };
  setTxt('cntPillarAll', counts.all);
  setTxt('cntPillarMarkets', counts.markets);
  setTxt('cntPillarEnergy', counts.energy);
  setTxt('cntPillarMobility', counts.mobility);
  setTxt('cntPillarEarth', counts.earth);
  setTxt('cntPillarCyber', counts.cyber);
  setTxt('badgeMarketsCnt', counts.all);

  const openOrders = full.portfolio?.openOrders || [];
  const openPos = (full.portfolio?.positions || []).filter(
    (p) => p.longLots + p.reservedLongLots + p.shortLots + p.reservedShortLots > 0
  );
  setTxt('badgeOrdersCnt', openOrders.length);
  setTxt('badgePositionsCnt', openPos.length);

  const escrowPill = document.getElementById('kpiPoolEscrow');
  if (escrowPill) {
    escrowPill.textContent = `${formatEventPusdUnits(
      full.overview?.lockedEscrowUnits || 0,
      0
    )} Escrowed`;
  }

  const balEl = document.getElementById('kpiMyBankroll');
  if (balEl) {
    balEl.textContent = formatEventPusdUnits(full.portfolio?.walletBalanceUnits || 0, 2);
  }

  const myId = getActiveMyIdentity();
  const idBadge = document.getElementById('lblIdentityBadge');
  if (idBadge) {
    idBadge.textContent = myId ? `ID ${shortAddr(myId)}` : 'Auto-ID on 1st Order';
  }
}

function buildLadderCellHtml(eventId, side, level, extraClass, cellIdx) {
  const cellKey = `${eventId}:${side}:${cellIdx}`;
  const isPicked = state.pickedCellKey === cellKey ? 'is-picked' : '';
  if (!level || !level.priceBps || !level.totalLots) {
    return `<button type="button" class="bx-cell mono ${extraClass}" disabled><span class="bx-c-odds">—</span><span class="bx-c-qty">0u</span></button>`;
  }
  const multStr = formatSideMultiplier(level.priceBps, side);
  const qtyStr =
    level.totalLots >= 1000
      ? `${(level.totalLots / 1000).toFixed(1)}k u`
      : `${level.totalLots}u`;
  return `
    <button
      type="button"
      class="bx-cell mono ${extraClass} ${isPicked}"
      data-ladder-event="${eventId}"
      data-ladder-side="${side}"
      data-ladder-price="${level.priceBps}"
      data-ladder-lots="${Math.min(500, Math.max(25, level.totalLots))}"
      data-ladder-key="${cellKey}"
      title="${side === BET_SIDE.BID ? 'Support YES' : 'Counter NO'} @ ${multStr} (YES Prob ${(
    level.priceBps / 100
  ).toFixed(1)}% · ${level.totalLots} units resting)"
    >
      <span class="bx-c-odds">${multStr}</span>
      <span class="bx-c-qty">${qtyStr}</span>
    </button>
  `;
}

function renderEventLadder() {
  const wrap = document.getElementById('bxLadderSections');
  if (!wrap) return;

  const markets = getDisplayMarkets();
  if (!markets.length) {
    wrap.innerHTML = `<div class="bx-empty mono">No Event Markets listed yet — click <strong>➕ List Event</strong> above to register a SuperOracle-linked contract.</div>`;
    return;
  }

  const q = state.searchQuery.trim().toLowerCase();
  const filtered = markets.filter((m) => {
    const p = classifyMarketPillar(m);
    if (state.activePillar !== 'all' && p !== state.activePillar) return false;
    if (!q) return true;
    const hay = `${m.oracleDetails?.title || ''} ${m.oracleDetails?.category || ''} ${
      m.oracleDetails?.sourceSpec || ''
    }`.toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    wrap.innerHTML = `<div class="bx-empty mono">No events match your current Pillar / search filter.</div>`;
    return;
  }

  const selectedMkt = getSelectedMarket();
  const groups = new Map();
  for (const m of filtered) {
    const pKey = classifyMarketPillar(m);
    if (!groups.has(pKey)) groups.set(pKey, []);
    groups.get(pKey).push(m);
  }

  const orderedGroupKeys = Array.from(groups.keys()).sort(
    (a, b) => (PILLAR_META[a]?.order || 99) - (PILLAR_META[b]?.order || 99)
  );

  wrap.innerHTML = orderedGroupKeys
    .map((pKey) => {
      const meta = PILLAR_META[pKey] || PILLAR_META.cyber;
      const list = groups.get(pKey) || [];
      const rowsHtml = list
        .map((m) => {
          const det = m.oracleDetails;
          const title = cleanLabel(det?.title || `Event ${m.eventId.slice(0, 10)}…`);
          const cat = cleanLabel(det?.category || 'ORACLE');
          const spec = parseSoJsonSpec(det?.sourceSpec, title);
          const feedEntry = spec?.feedId ? state.soFeedById.get(spec.feedId) : null;
          const soLive = formatLiveSuperOracleReading(spec, feedEntry);

          const snap =
            m.snapshot ||
            (state.full?.snapshot?.summary?.eventId === m.eventId ? state.full.snapshot : null);
          const asks = snap?.asks || []; // Resting Counter-NO asks -> Support YES takers hit asks[0] best!
          const bids = snap?.bids || []; // Resting Support-YES bids -> Counter NO takers hit bids[0] best!

          // Fallback synthetic top-of-book if only summary bestAsk/bestBid loaded
          const bestYesLvl =
            asks[0] ||
            (m.bestAskBps > 0 ? { priceBps: m.bestAskBps, totalLots: 100 } : null);
          const bestNoLvl =
            bids[0] ||
            (m.bestBidBps > 0 ? { priceBps: m.bestBidBps, totalLots: 100 } : null);

          const yesCells = [
            buildLadderCellHtml(m.eventId, BET_SIDE.BID, asks[2] || null, 'yes-depth hide-sm', 0),
            buildLadderCellHtml(m.eventId, BET_SIDE.BID, asks[1] || null, 'yes-depth hide-sm', 1),
            buildLadderCellHtml(m.eventId, BET_SIDE.BID, bestYesLvl, 'best-yes', 2),
          ].join('');

          const noCells = [
            buildLadderCellHtml(m.eventId, BET_SIDE.ASK, bestNoLvl, 'best-no', 3),
            buildLadderCellHtml(m.eventId, BET_SIDE.ASK, bids[1] || null, 'no-depth hide-sm', 4),
            buildLadderCellHtml(m.eventId, BET_SIDE.ASK, bids[2] || null, 'no-depth hide-sm', 5),
          ].join('');

          const fairProb = Number(m.oracleProbBps || det?.currentProbBps || 5000);
          const fairMult = formatSideMultiplier(fairProb, BET_SIDE.BID);
          const matchedPusd = formatEventPusdUnits(
            Number(m.totalMatchedLots || 0) * LOT_PAYOUT_UNITS,
            0
          );

          const liveTagHtml = soLive
            ? soLive.hasLive
              ? `<span class="bx-so-live-tag mono">🛰️ ${escapeHtml(soLive.valStr)}</span> <span>(${escapeHtml(
                  soLive.quorumText
                )})</span>`
              : `<span class="mono">🛰️ ${escapeHtml(soLive.liveText)}</span>`
            : `<span class="mono">🛰️ Bonded EventOracle</span>`;

          const isSel = selectedMkt && selectedMkt.eventId === m.eventId ? 'is-selected' : '';

          return `
            <div class="bx-ev-row ${isSel}" data-select-row="${m.eventId}">
              <div class="bx-ev-info">
                <div class="bx-ev-title-line">
                  <span class="bx-cat-chip mono">${escapeHtml(cat)}</span>
                  <span class="bx-ev-name" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
                </div>
                <div class="bx-ev-sub mono">
                  ${liveTagHtml}
                  <span>· Fair ${(fairProb / 100).toFixed(1)}% (${fairMult})</span>
                  <span>· Vol ${escapeHtml(matchedPusd)}</span>
                </div>
              </div>
              ${yesCells}
              ${noCells}
            </div>
          `;
        })
        .join('');

      return `
        <div class="bx-sec-card" data-pillar-group="${pKey}">
          <div class="bx-sec-hdr mono">
            <div class="bx-sec-hdr-title">${meta.icon} ${escapeHtml(meta.title)} (${list.length})</div>
            <div class="bx-sec-hdr-yes">Support YES ▸</div>
            <div class="bx-sec-hdr-no">◂ Counter NO</div>
          </div>
          ${rowsHtml}
        </div>
      `;
    })
    .join('');
}

function renderOrderPreview() {
  const slipTitleEl = document.getElementById('lblSlipEventTitle');
  const box = document.getElementById('orderPreviewBox');
  const mkt = getSelectedMarket();
  if (!box) return;

  if (slipTitleEl) {
    slipTitleEl.textContent = mkt
      ? cleanLabel(mkt.oracleDetails?.title || `Event ${mkt.eventId.slice(0, 10)}…`)
      : 'Select an Event…';
  }

  const priceBps = getCurrentTicketPriceBps();
  const units = Math.max(
    1,
    Math.floor(Number(document.getElementById('inpOrderLots')?.value || 100))
  );
  if (!priceBps) {
    box.innerHTML = `<span class="bx-rose">Enter a valid quote between 1.02x and 99.00x (1%–99%).</span>`;
    return;
  }

  const isYes = state.ticketSide === BET_SIDE.BID;
  const pos = (state.full?.portfolio?.positions || []).find((p) => p.eventId === mkt?.eventId);
  const availClose = isYes ? pos?.shortLots || 0 : pos?.longLots || 0;
  const closeUnits = Math.min(units, availClose);
  const openUnits = Math.max(0, units - closeUnits);

  const perUnitStake = isYes ? priceBps : LOT_PAYOUT_UNITS - priceBps;
  const escrowUnits = openUnits * perUnitStake;
  const maxPayoutUnits = openUnits * LOT_PAYOUT_UNITS;
  const netProfitUnits = Math.max(0, maxPayoutUnits - escrowUnits);
  const multStr = formatSideMultiplier(priceBps, state.ticketSide);
  const retFmt = formatReturnPerPusd(netReturnBpsFromPrice(priceBps));

  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;gap:8px;">
      <span>Side / Implied YES Prob:</span>
      <strong class="${isYes ? 'bx-sky' : 'bx-rose'}">${
    isYes ? 'SUPPORT YES' : 'COUNTER NO'
  } · ${multStr} (${(priceBps / 100).toFixed(1)}% YES / ${retFmt.shortStr})</strong>
    </div>
    <div style="display:flex;justify-content:space-between;gap:8px;">
      <span>Prefunded Escrow Debited Now:</span>
      <strong class="bx-amber">${formatEventPusdUnits(escrowUnits, 2)}</strong>
    </div>
    <div style="display:flex;justify-content:space-between;gap:8px;">
      <span>Resolution Payout if ${isYes ? 'YES Occurs' : 'NO Occurs'}:</span>
      <strong class="bx-emerald">${formatEventPusdUnits(maxPayoutUnits, 2)} (+${formatEventPusdUnits(
    netProfitUnits,
    2
  )} net)</strong>
    </div>
    ${
      closeUnits > 0
        ? `<div class="bx-emerald" style="margin-top:3px;">⚡ Offsets ${closeUnits} existing opposing units with 0.00 PUSD extra collateral!</div>`
        : ''
    }
  `;
}

function renderHistorySvg(history = [], currentProbBps = 5000) {
  const svg = document.getElementById('oracleHistorySvg');
  if (!svg) return;
  const pts =
    history.length >= 2
      ? history.map((h) => Number(h.medianProbBps || currentProbBps))
      : [currentProbBps, currentProbBps];

  const W = 460;
  const H = 112;
  const padY = 12;
  const minP = Math.max(0, Math.min(...pts) - 600);
  const maxP = Math.min(10_000, Math.max(...pts) + 600);
  const span = Math.max(400, maxP - minP);

  const coords = pts.map((p, i) => {
    const x = (i / Math.max(1, pts.length - 1)) * (W - 16) + 8;
    const y = H - padY - ((p - minP) / span) * (H - padY * 2);
    return [x, y];
  });

  const lineD = coords
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');
  const areaD = `${lineD} L${coords[coords.length - 1][0].toFixed(1)},${H} L${coords[0][0].toFixed(
    1
  )},${H} Z`;
  const last = coords[coords.length - 1];

  svg.innerHTML = `
    <defs>
      <linearGradient id="bxOraGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.38" />
        <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.02" />
      </linearGradient>
    </defs>
    <line x1="0" y1="${(H / 2).toFixed(0)}" x2="${W}" y2="${(H / 2).toFixed(
    0
  )}" stroke="rgba(148,163,184,0.16)" stroke-dasharray="3 3" />
    <path d="${areaD}" fill="url(#bxOraGrad)" />
    <path d="${lineD}" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round" />
    <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(
    1
  )}" r="4" fill="#34d399" stroke="#050a14" stroke-width="1.5" />
  `;
}

async function renderOracleXray() {
  const mkt = getSelectedMarket();
  if (!mkt) return;

  const det = mkt.oracleDetails;
  const probBps = Number(det?.currentProbBps || mkt.oracleProbBps || 5000);
  const spec = parseSoJsonSpec(det?.sourceSpec, det?.title || '');
  const feedEntry = spec?.feedId ? state.soFeedById.get(spec.feedId) : null;
  const soLive = formatLiveSuperOracleReading(spec, feedEntry);

  const setTxt = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(v);
  };

  setTxt('lblEventCategory', `${det?.category || 'SUPERORACLE'} · VERIFIED EVENTORACLE`);
  setTxt('lblEventTitle', cleanLabel(det?.title || `Event ${mkt.eventId.slice(0, 12)}…`));
  setTxt(
    'badgeOracleQuorum',
    det ? `${det.quorumM}/${det.reporterCount} BFT` : '3/5 BFT'
  );
  setTxt('oraLiveProb', `${(probBps / 100).toFixed(1)}%`);
  setTxt('oraFairOdds', formatSideMultiplier(probBps, BET_SIDE.BID));
  setTxt(
    'oraTotalBond',
    det ? formatEventPusdUnits(det.totalBondedUnits || 0, 0) : '—'
  );
  setTxt('oraResolveBlk', det ? `#${det.earliestResolveBlock}` : '#—');
  setTxt('lblChartSeq', `Seq #${det?.probSeq || 0}`);

  const soBox = document.getElementById('bxSuperOracleLinkBox');
  if (soBox) {
    if (soLive) {
      soBox.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="mono" style="font-weight:800;color:var(--bx-emerald);">🛰️ ${escapeHtml(
            soLive.domainTag
          )}</span>
          <a href="/super-oracle.html" class="mono" style="color:var(--bx-sky);font-size:10px;text-decoration:none;">Open SuperOracle ↗</a>
        </div>
        <div class="mono" style="margin-top:3px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span>Live Median: <strong>${escapeHtml(
            soLive.hasLive ? soLive.valStr : 'Syncing'
          )}</strong></span>
          <span>Strike Rule: <strong>${escapeHtml(
            soLive.targetStr || spec?.unitLabel || ''
          )}</strong></span>
          <span class="bx-emerald">${escapeHtml(soLive.quorumText)}</span>
        </div>
      `;
    } else {
      soBox.innerHTML = `<div class="mono">🔗 Attestation Source: ${escapeHtml(
        det?.sourceSpec || 'Bonded Multi-Reporter Feed'
      )}</div>`;
    }
  }

  renderHistorySvg(det?.history || [], probBps);

  const settleBtn = document.getElementById('btnSettleMarket');
  if (settleBtn) {
    const canSettle =
      mkt.status === BET_MARKET_STATUS.ACTIVE &&
      (det?.status === ORACLE_EVENT_STATUS.QUORUM_REACHED ||
        det?.status === ORACLE_EVENT_STATUS.FINALIZED);
    settleBtn.style.display = canSettle ? 'inline-flex' : 'none';
  }

  const repWrap = document.getElementById('oracleReportersList');
  if (repWrap) {
    const reps = det?.reporters || [];
    if (!reps.length) {
      repWrap.innerHTML = `<div class="mono" style="font-size:10.5px;color:var(--bx-txt-2);">Loading reporter quorum slots…</div>`;
    } else {
      const handles = await Promise.all(reps.map((r) => resolveHandle(r.reporter)));
      repWrap.innerHTML = reps
        .map((r, idx) => {
          const pTxt = r.hasLiveProb
            ? `${(r.liveProbBps / 100).toFixed(1)}% @ #${r.probBlock}`
            : 'Initial Consensus';
          const vTxt = r.votedOutcome
            ? ` · Vote: ${OUTCOME_LABELS[r.votedOutcome] || r.votedOutcome}`
            : '';
          return `
            <div class="bx-rep-row mono">
              <span><strong>#${idx + 1}</strong> ${escapeHtml(handles[idx])}</span>
              <span class="${r.slashed ? 'bx-rose' : 'bx-emerald'}">${escapeHtml(pTxt)}${escapeHtml(
            vTxt
          )}</span>
            </div>
          `;
        })
        .join('');
    }
  }
}

function renderPortfolioTables() {
  const full = state.full;
  if (!full) return;

  const byEvent = new Map(full.markets.map((m) => [m.eventId, m]));
  const ordBody = document.getElementById('tbodyOpenOrders');
  const posBody = document.getElementById('tbodyPositions');

  const orders = full.portfolio?.openOrders || [];
  if (ordBody) {
    if (!orders.length) {
      ordBody.innerHTML = `<tr><td colspan="7" class="bx-empty mono">No active or pending orders for your Identity. Click any Support YES or Counter NO cell in the ladder!</td></tr>`;
    } else {
      ordBody.innerHTML = orders
        .map((o) => {
          const m = byEvent.get(o.eventId);
          const title = cleanLabel(m?.oracleDetails?.title || `Event ${o.eventId.slice(0, 10)}…`);
          const mult = formatSideMultiplier(o.priceBps, o.side);
          const isYes = o.side === BET_SIDE.BID;
          return `
            <tr>
              <td class="mono">#${o.orderId}</td>
              <td><strong>${escapeHtml(title)}</strong></td>
              <td class="mono ${isYes ? 'bx-sky' : 'bx-rose'}">${
            isYes ? 'SUPPORT YES' : 'COUNTER NO'
          }</td>
              <td class="mono">${mult} (${(o.priceBps / 100).toFixed(1)}% YES)</td>
              <td class="mono">${o.remLots} / ${o.origLots}u</td>
              <td class="mono">${formatEventPusdUnits(o.escrowedUnits, 2)}</td>
              <td>
                <span class="mono" style="margin-right:6px;color:var(--bx-txt-2);">${
                  o.status === BET_ORDER_STATUS.PENDING ? 'COHORT' : 'RESTING'
                }</span>
                <button type="button" class="bx-chip-btn mono" data-cancel-order="${
                  o.orderId
                }">✕ Cancel</button>
              </td>
            </tr>
          `;
        })
        .join('');
    }
  }

  const positions = full.portfolio?.positions || [];
  if (posBody) {
    const rows = [];
    for (const p of positions) {
      const m = byEvent.get(p.eventId);
      const title = cleanLabel(m?.oracleDetails?.title || `Event ${p.eventId.slice(0, 10)}…`);
      const markPx = m?.oracleProbBps || 5000;

      if (p.longLots > 0 || p.reservedLongLots > 0) {
        const totYes = p.longLots + p.reservedLongLots;
        rows.push(`
          <tr>
            <td><strong>${escapeHtml(title)}</strong></td>
            <td class="mono bx-sky">SUPPORT YES</td>
            <td class="mono">${p.longLots}u${
          p.reservedLongLots ? ` (+${p.reservedLongLots}u ask)` : ''
        }</td>
            <td class="mono">${formatEventPusdUnits(p.longCostUnits, 2)}</td>
            <td class="mono bx-emerald">${formatEventPusdUnits(totYes * markPx, 2)} (${(
          markPx / 100
        ).toFixed(1)}%)</td>
            <td>
              ${
                p.marketStatus === BET_MARKET_STATUS.ACTIVE && p.longLots > 0
                  ? `<button type="button" class="bx-chip-btn bx-chip-amber mono" data-exit-long="${p.eventId}" data-exit-lots="${p.longLots}">⚡ Cash Out YES (0 PUSD Extra)</button>`
                  : `<span class="mono">${p.settledClaimed ? 'Settled' : 'Resting Exit'}</span>`
              }
            </td>
          </tr>
        `);
      }

      if (p.shortLots > 0 || p.reservedShortLots > 0) {
        const totNo = p.shortLots + p.reservedShortLots;
        rows.push(`
          <tr>
            <td><strong>${escapeHtml(title)}</strong></td>
            <td class="mono bx-rose">COUNTER NO</td>
            <td class="mono">${p.shortLots}u${
          p.reservedShortLots ? ` (+${p.reservedShortLots}u bid)` : ''
        }</td>
            <td class="mono">${formatEventPusdUnits(p.shortLiabUnits, 2)}</td>
            <td class="mono bx-emerald">${formatEventPusdUnits(
              totNo * (LOT_PAYOUT_UNITS - markPx),
              2
            )} (${((LOT_PAYOUT_UNITS - markPx) / 100).toFixed(1)}% NO)</td>
            <td>
              ${
                p.marketStatus === BET_MARKET_STATUS.ACTIVE && p.shortLots > 0
                  ? `<button type="button" class="bx-chip-btn bx-chip-violet mono" data-exit-short="${p.eventId}" data-exit-lots="${p.shortLots}">🛡️ Close NO Early (0 PUSD Extra)</button>`
                  : `<span class="mono">${p.settledClaimed ? 'Settled' : 'Resting Exit'}</span>`
              }
            </td>
          </tr>
        `);
      }
    }

    posBody.innerHTML = rows.length
      ? rows.join('')
      : `<tr><td colspan="6" class="bx-empty mono">No open Support YES or Counter NO positions yet.</td></tr>`;
  }

  const blotterWrap = document.getElementById('portBlotterWrap');
  if (blotterWrap && typeof renderDomainLifecycleBlotterHtml === 'function') {
    const curMkt = byEvent.get(state.selectedEventId);
    const curTitle = cleanLabel(curMkt?.oracleDetails?.title || '');
    blotterWrap.innerHTML = renderDomainLifecycleBlotterHtml({
      blotter: state.blotter,
      title: '🎯 Cross-Event Lifecycle Blotter — Orders • Fulfilments • Cash-Outs • Settlements',
      subtitle:
        'On-chain audit trail across all 21-domain SuperOracle Event Exchange contracts settled in PaperUSD (PUSD).',
      allScopesLabel: '🌐 All Listed Events',
      currentScopeKey: state.selectedEventId || '',
      currentScopeLabel: curTitle
        ? curTitle.length > 28
          ? `${curTitle.slice(0, 26)}…`
          : curTitle
        : '',
      selectedScope: state.blotterScope,
      selectedStage: state.blotterStage,
      myIdentityAddr: getActiveMyIdentity(),
      emptyText: 'No orders, matches, or settlements recorded yet for this Identity.',
      loading: state.blotterLoading,
      busy: state.busy,
    });
  }
}

async function refreshAll(opts = {}) {
  try {
    const myId = getActiveMyIdentity();
    const [full, soOv] = await Promise.all([
      bxClient.fetchFullState(state.selectedEventId, myId),
      soClient ? soClient.fetchOverview().catch(() => null) : Promise.resolve(null),
    ]);
    if (!full) return;

    state.full = full;
    if (soOv && Array.isArray(soOv.feeds)) {
      state.soOverview = soOv;
      const map = new Map();
      for (const f of soOv.feeds) {
        if (f?.feedId) map.set(String(f.feedId).toLowerCase(), f);
      }
      state.soFeedById = map;
    }

    const disp = getDisplayMarkets();
    if (!state.selectedEventId || !disp.some((m) => m.eventId === state.selectedEventId)) {
      state.selectedEventId = disp[0]?.eventId || full.activeEventId || '';
      const firstMkt = getSelectedMarket();
      if (firstMkt) {
        const initPx =
          state.ticketSide === BET_SIDE.BID
            ? firstMkt.bestAskBps || firstMkt.oracleProbBps || 4500
            : firstMkt.bestBidBps || firstMkt.oracleProbBps || 4500;
        syncQuoteInputsFromPriceBps(initPx, false);
      }
    }

    if (myId && typeof fetchEventExchangeLifecycleHistory === 'function') {
      state.blotterLoading = true;
      try {
        state.blotter = await fetchEventExchangeLifecycleHistory({
          rpcUrl,
          myId,
          exchangeAddr: full.exchangeAddr,
          markets: full.markets,
          traderPortfolio: full.portfolio,
          scanOlderBlocks: Number(opts?.scanOlderBlocks || 0),
        });
      } catch (_) {
      } finally {
        state.blotterLoading = false;
      }
    }

    renderTopBarAndAccount();
    renderEventLadder();
    renderOrderPreview();
    await renderOracleXray();
    renderPortfolioTables();
  } catch (err) {
    console.warn('[EventExchange] refresh warning:', err);
  }
}

function bindEvents() {
  // Pillar Filter Tabs
  document.getElementById('bxPillarTabs')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-pillar]');
    if (!btn) return;
    state.activePillar = btn.getAttribute('data-pillar') || 'all';
    document.querySelectorAll('.bx-pillar-btn').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    renderEventLadder();
  });

  // Search Input
  document.getElementById('inpMarketSearch')?.addEventListener('input', (ev) => {
    state.searchQuery = ev.target.value || '';
    renderEventLadder();
  });

  // Left Column Tabs
  document.querySelectorAll('.bx-left-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      setLeftTab(btn.getAttribute('data-left-tab') || 'ladder');
    });
  });

  // Side Switch & Quote Mode
  document.getElementById('tabSideBid')?.addEventListener('click', () => setTicketSide(BET_SIDE.BID));
  document.getElementById('tabSideAsk')?.addEventListener('click', () => setTicketSide(BET_SIDE.ASK));

  document.querySelectorAll('[data-qmode]').forEach((btn) => {
    btn.addEventListener('click', () => setQuoteMode(btn.getAttribute('data-qmode') || 'odds'));
  });

  const onQuoteEdit = () => {
    const px = getCurrentTicketPriceBps();
    if (px) syncQuoteInputsFromPriceBps(px, true);
    renderOrderPreview();
  };
  document.getElementById('inpDecimalOdds')?.addEventListener('input', onQuoteEdit);
  document.getElementById('inpNetReturnUsd')?.addEventListener('input', onQuoteEdit);
  document.getElementById('inpProbPct')?.addEventListener('input', onQuoteEdit);
  document.getElementById('inpOrderLots')?.addEventListener('input', renderOrderPreview);

  // Quick Chips (`Best Book`, `Oracle Fair`, `50u..500u`)
  document.querySelectorAll('.bx-qchip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const lots = chip.getAttribute('data-qlots');
      if (lots) {
        const inp = document.getElementById('inpOrderLots');
        if (inp) inp.value = lots;
        renderOrderPreview();
        return;
      }
      const act = chip.getAttribute('data-qact');
      const mkt = getSelectedMarket();
      if (!mkt) return;
      if (act === 'oracle') {
        setTicketFromPriceBps(mkt.oracleProbBps || 5000);
      } else if (act === 'best') {
        const bestPx =
          state.ticketSide === BET_SIDE.BID
            ? mkt.bestAskBps || mkt.oracleProbBps || 5000
            : mkt.bestBidBps || mkt.oracleProbBps || 5000;
        setTicketFromPriceBps(bestPx);
      }
    });
  });

  // Claim +500 PUSD Demo Faucet
  document.getElementById('btnClaimBankroll')?.addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    try {
      showBanner('⏳ Claiming +500.00 PUSD demo paper balance into your verified Identity HFS…', 'info');
      await bxClient.executeViaIdentity(
        wallet,
        bxClient.exchangeAddr,
        BettingExchangeAbi.claimDemoBankroll()
      );
      window.dispatchEvent(new CustomEvent('slx:pusd-updated', { detail: { source: 'betting' } }));
      await refreshAll();
      showBanner('✅ +500.00 PUSD demo paper balance credited to your Identity account!', 'ok');
    } catch (err) {
      showBanner(`🚫 Demo faucet error: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  // Clear Batch (`matchMarket`)
  document.getElementById('btnMatchAll')?.addEventListener('click', async () => {
    if (state.busy) return;
    const mkt = getSelectedMarket();
    if (!mkt) return;
    state.busy = true;
    try {
      showBanner('⏳ Clearing sealed prior-block intake cohort for selected event…', 'info');
      await bxClient.triggerMatchMarket(wallet, mkt.eventId, mkt.oracleAddr);
      await refreshAll();
      showBanner('⚡ Batch cohort cleared at single uniform clearing probability!', 'ok');
    } catch (err) {
      showBanner(`ℹ️ ${escapeHtml(err.message || err)}`, 'info');
    } finally {
      state.busy = false;
    }
  });

  // Settle Market
  document.getElementById('btnSettleMarket')?.addEventListener('click', async () => {
    if (state.busy) return;
    const mkt = getSelectedMarket();
    if (!mkt) return;
    state.busy = true;
    try {
      const det = mkt.oracleDetails;
      if (det?.status === ORACLE_EVENT_STATUS.QUORUM_REACHED) {
        await bxClient.executeViaIdentity(
          wallet,
          mkt.oracleAddr,
          EventOracleAbi.finalizeEventOutcome(mkt.eventId),
          { extraTargets: [mkt.oracleAddr] }
        );
      }
      await bxClient.executeViaIdentity(
        wallet,
        bxClient.exchangeAddr,
        BettingExchangeAbi.settleEventMarket(mkt.eventId),
        { extraTargets: [mkt.oracleAddr] }
      );
      await refreshAll();
      showBanner('🏆 Event settled and escrowed PUSD distributed to winning positions!', 'ok');
    } catch (err) {
      showBanner(`🚫 Settlement failed: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  // Submit Support YES / Counter NO Order
  document.getElementById('formPlaceOrder')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (state.busy) return;
    const mkt = getSelectedMarket();
    if (!mkt) return;

    const priceBps = getCurrentTicketPriceBps();
    const units = Math.max(
      1,
      Math.floor(Number(document.getElementById('inpOrderLots')?.value || 100))
    );
    if (!priceBps) return;

    state.busy = true;
    try {
      const isYes = state.ticketSide === BET_SIDE.BID;
      const pos = (state.full?.portfolio?.positions || []).find((p) => p.eventId === mkt.eventId);
      const availClose = isYes ? pos?.shortLots || 0 : pos?.longLots || 0;
      const openUnits = Math.max(0, units - Math.min(units, availClose));
      const neededUnits = openUnits * (isYes ? priceBps : LOT_PAYOUT_UNITS - priceBps);

      const curBal = state.full?.portfolio?.walletBalanceUnits || 0;
      const autoTopUp = document.getElementById('chkAutoBankroll')?.checked;
      if (neededUnits > curBal && autoTopUp) {
        showBanner('⏳ Auto-claiming +500.00 PUSD demo balance before escrowing order…', 'info');
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.claimDemoBankroll()
        );
      }

      const keepInPlay = Boolean(document.getElementById('chkKeepInPlay')?.checked);
      let innerHex;
      if (state.quoteMode === 'return') {
        const retBps = Math.round(
          Math.max(0.02, Number(document.getElementById('inpNetReturnUsd')?.value || 1.2)) * 10_000
        );
        innerHex = keepInPlay
          ? isYes
            ? BettingExchangeAbi.placeBidByReturnWithFlags(mkt.eventId, retBps, units, true)
            : BettingExchangeAbi.placeAskByReturnWithFlags(mkt.eventId, retBps, units, true)
          : isYes
            ? BettingExchangeAbi.placeBidByReturn(mkt.eventId, retBps, units)
            : BettingExchangeAbi.placeAskByReturn(mkt.eventId, retBps, units);
      } else {
        innerHex = keepInPlay
          ? isYes
            ? BettingExchangeAbi.placeBidWithFlags(mkt.eventId, priceBps, units, true)
            : BettingExchangeAbi.placeAskWithFlags(mkt.eventId, priceBps, units, true)
          : isYes
            ? BettingExchangeAbi.placeBid(mkt.eventId, priceBps, units)
            : BettingExchangeAbi.placeAsk(mkt.eventId, priceBps, units);
      }

      showBanner('⏳ Prefunding PaperUSD (PUSD) into Exchange Escrow…', 'info');
      await bxClient.executeViaIdentity(wallet, bxClient.exchangeAddr, innerHex, {
        extraTargets: [mkt.oracleAddr],
      });
      window.dispatchEvent(new CustomEvent('slx:pusd-updated', { detail: { source: 'betting-order' } }));
      await refreshAll();
      const multStr = formatSideMultiplier(priceBps, state.ticketSide);
      showBanner(
        `✅ ${isYes ? 'Support YES' : 'Counter NO'} order placed (${units}u @ ${multStr})!`,
        'ok'
      );
    } catch (err) {
      showBanner(`🚫 Order failed: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  // Create Event Modal & Preset Selector
  const modal = document.getElementById('modalCreateEvent');
  const openModal = () => {
    if (modal) modal.style.display = 'flex';
  };
  const closeModal = () => {
    if (modal) modal.style.display = 'none';
  };
  document.getElementById('btnOpenCreateEvent')?.addEventListener('click', openModal);
  document.getElementById('btnCloseCreateModal')?.addEventListener('click', closeModal);
  document.getElementById('btnCancelCreateModal')?.addEventListener('click', closeModal);

  document.getElementById('selCreatePreset')?.addEventListener('change', (ev) => {
    const preset = CREATE_EVENT_PRESETS[ev.target.value];
    if (!preset) return;
    document.getElementById('inpEvTitle').value = preset.title;
    document.getElementById('inpEvCategory').value = preset.category;
    document.getElementById('inpEvInitProb').value = String(preset.probPct);
    document.getElementById('inpEvSource').value = preset.sourceSpec;
  });

  document.getElementById('formCreateEvent')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (state.busy) return;
    const mkt = getSelectedMarket();
    const oracleAddr = mkt?.oracleAddr;
    const defaultReps = mkt?.oracleDetails?.reporters?.map((r) => r.reporter) || [];
    if (!oracleAddr || defaultReps.length < 3) {
      showBanner('🚫 Active EventOracle reporter set not yet loaded.', 'err');
      return;
    }

    const title = document.getElementById('inpEvTitle').value.trim();
    const category = document.getElementById('inpEvCategory').value.trim();
    const initProbPct = Math.max(
      5,
      Math.min(95, Number(document.getElementById('inpEvInitProb').value || 50))
    );
    const sourceSpec = document.getElementById('inpEvSource').value.trim();
    const horizonBlocks = Math.max(
      15,
      Number(document.getElementById('inpEvHorizonBlocks').value || 45000)
    );
    const quorumM = Math.max(
      3,
      Math.min(defaultReps.length, Number(document.getElementById('inpEvQuorum').value || 3))
    );

    state.busy = true;
    try {
      const curBlk = Number(BigInt(await slxNodeRpc(rpcUrl, 'eth_blockNumber', [])));
      const eventId = keccak256Hex(utf8ToBytes(`SLX_SO_EVENT:${title}:${curBlk}`));

      showBanner('⏳ Step 1/2: Registering SuperOracle-linked event on EventOracle…', 'info');
      await bxClient.executeViaIdentity(
        wallet,
        oracleAddr,
        EventOracleAbi.registerEvent({
          eventId,
          title,
          category,
          sourceSpec,
          earliestResolveBlock: curBlk + horizonBlocks,
          initialProbBps: Math.round(initProbPct * 100),
          quorumM,
          minReporterBond: 1_000_000,
          challengeBlocks: 2,
          reporters: defaultReps,
        }),
        { extraTargets: [oracleAddr, ...defaultReps] }
      );

      showBanner('⏳ Step 2/2: Listing verified EventOracle market on Event Exchange…', 'info');
      await bxClient.executeViaIdentity(
        wallet,
        bxClient.exchangeAddr,
        BettingExchangeAbi.listEventMarket(eventId, oracleAddr),
        { extraTargets: [oracleAddr] }
      );

      state.selectedEventId = eventId.toLowerCase();
      closeModal();
      await refreshAll();
      showBanner(`🎉 Listed "${escapeHtml(title)}" on SuperOracle Event Exchange!`, 'ok');
    } catch (err) {
      showBanner(`🚫 Event listing failed: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  // Delegated Clicks: Ladder Cells, Event Rows, Cancel Order, Secondary Cash-Out, Blotter Filters
  document.addEventListener('click', async (ev) => {
    const cell = ev.target.closest('[data-ladder-event]');
    if (cell) {
      ev.stopPropagation();
      const eid = cell.getAttribute('data-ladder-event');
      const side = Number(cell.getAttribute('data-ladder-side'));
      const px = Number(cell.getAttribute('data-ladder-price'));
      const lots = Number(cell.getAttribute('data-ladder-lots') || 100);
      state.selectedEventId = eid;
      state.pickedCellKey = cell.getAttribute('data-ladder-key') || '';
      const lotsInp = document.getElementById('inpOrderLots');
      if (lotsInp) lotsInp.value = String(lots);
      setTicketSide(side);
      setTicketFromPriceBps(px);
      renderEventLadder();
      renderOracleXray();
      return;
    }

    const row = ev.target.closest('[data-select-row]');
    if (row) {
      const eid = row.getAttribute('data-select-row');
      if (eid && eid !== state.selectedEventId) {
        state.selectedEventId = eid;
        state.pickedCellKey = '';
        const mkt = getSelectedMarket();
        if (mkt) {
          const px =
            state.ticketSide === BET_SIDE.BID
              ? mkt.bestAskBps || mkt.oracleProbBps || 5000
              : mkt.bestBidBps || mkt.oracleProbBps || 5000;
          setTicketFromPriceBps(px);
        }
        renderEventLadder();
        renderOrderPreview();
        renderOracleXray();
      }
      return;
    }

    const cancelBtn = ev.target.closest('[data-cancel-order]');
    if (cancelBtn && !state.busy) {
      state.busy = true;
      const oid = Number(cancelBtn.getAttribute('data-cancel-order'));
      try {
        showBanner(`⏳ Cancelling Order #${oid} & refunding escrowed PUSD…`, 'info');
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.cancelOrder(oid)
        );
        await refreshAll();
        showBanner(`✅ Order #${oid} cancelled and prefunded PUSD returned!`, 'ok');
      } catch (err) {
        showBanner(`🚫 Cancel failed: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
      }
      return;
    }

    const exitLongBtn = ev.target.closest('[data-exit-long]');
    if (exitLongBtn && !state.busy) {
      state.busy = true;
      const eid = exitLongBtn.getAttribute('data-exit-long');
      const units = Number(exitLongBtn.getAttribute('data-exit-lots'));
      const mkt = state.full?.markets?.find((m) => m.eventId === eid);
      const targetPx = Math.max(100, mkt?.bestBidBps || mkt?.oracleProbBps || 5000);
      try {
        showBanner(`⏳ Posting secondary exit Ask for ${units} YES units (0.00 PUSD extra cash)…`, 'info');
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.sellBoughtWager(eid, targetPx, units),
          { extraTargets: mkt?.oracleAddr ? [mkt.oracleAddr] : [] }
        );
        await refreshAll();
        showBanner(`⚡ Listed ${units} YES units for early cash-out!`, 'ok');
      } catch (err) {
        showBanner(`🚫 Cash-out failed: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
      }
      return;
    }

    const exitShortBtn = ev.target.closest('[data-exit-short]');
    if (exitShortBtn && !state.busy) {
      state.busy = true;
      const eid = exitShortBtn.getAttribute('data-exit-short');
      const units = Number(exitShortBtn.getAttribute('data-exit-lots'));
      const mkt = state.full?.markets?.find((m) => m.eventId === eid);
      const targetPx = Math.min(9900, mkt?.bestAskBps || mkt?.oracleProbBps || 5000);
      try {
        showBanner(`⏳ Posting secondary exit Bid for ${units} NO units (0.00 PUSD extra cash)…`, 'info');
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.closeShortLiability(eid, targetPx, units),
          { extraTargets: mkt?.oracleAddr ? [mkt.oracleAddr] : [] }
        );
        await refreshAll();
        showBanner(`🛡️ Listed ${units} NO units for early closeout!`, 'ok');
      } catch (err) {
        showBanner(`🚫 Closeout failed: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
      }
      return;
    }

    const sc = ev.target.closest('[data-blotter-scope]');
    if (sc) {
      state.blotterScope = sc.getAttribute('data-blotter-scope') || 'all';
      renderPortfolioTables();
      return;
    }
    const st = ev.target.closest('[data-blotter-stage]');
    if (st) {
      state.blotterStage = st.getAttribute('data-blotter-stage') || 'all';
      renderPortfolioTables();
      return;
    }
    if (ev.target.closest('[data-blotter-refresh]')) {
      await refreshAll();
      return;
    }
    if (ev.target.closest('[data-blotter-scan-older]')) {
      await refreshAll({ scanOlderBlocks: 5600 });
    }
  });

  window.addEventListener('slx:pusd-updated', () => refreshAll());
}

async function boot() {
  bindEvents();

  const handleRpcSwitch = (newRpc) => {
    rpcUrl = newRpc;
    bxClient.exchangeAddr = '';
    bxClient.staticCfg = null;
    if (soClient) {
      soClient.registryAddr = '';
      soClient.oracleAddr = '';
    }
    refreshAll();
  };

  const headerApi = mountSlxUnifiedHeader({
    mountEl: document.getElementById('slxUnifiedHeaderMount'),
    mountId: 'slxUnifiedHeaderMount',
    currentAppId: 'betting',
    appSlug: 'betting',
    title: '🎯 SuperOracle Event Exchange — 21-Domain P2P Outcomes Desk',
    appTitle: '🎯 SuperOracle Event Exchange — 21-Domain P2P Outcomes Desk',
    subtitle:
      'Top-3 Support YES × Top-3 Counter NO Ladder • Linked Live to 21 SuperOracle BFT Domains • 100% PaperUSD (PUSD) Escrow',
    wallet,
    onEndpointChange: handleRpcSwitch,
    onRpcChange: handleRpcSwitch,
    onWalletChange: () => refreshAll(),
    onWalletSwitch: () => refreshAll(),
  });

  const regMount = headerApi?.contextSlotEl || document.getElementById('bxRegistryMount');
  if (regMount) {
    mountHfsRegistryDropdown({
      container: regMount,
      typeName: 'BETTING_EXCHANGE',
      wallet,
      rpcUrlFn: () => rpcUrl,
      onSelect: (entry) => {
        if (entry?.primaryAddr) {
          bxClient.exchangeAddr = entry.primaryAddr.toLowerCase();
          bxClient.staticCfg = null;
          state.selectedEventId = '';
          refreshAll();
        }
      },
    });
  }

  setLeftTab(state.leftTab);
  setTicketSide(BET_SIDE.BID);
  setQuoteMode('odds');
  await refreshAll();

  slxWatchChainApp({
    rpcUrl: () => rpcUrl,
    onBlock: () => refreshAll(),
    filter: {
      topics: [
        [
          BETTING_EXCHANGE_TOPICS.MARKET_LISTED,
          BETTING_EXCHANGE_TOPICS.ORDER_PLACED,
          BETTING_EXCHANGE_TOPICS.ORDER_CANCELLED,
          BETTING_EXCHANGE_TOPICS.MARKET_MATCHED,
          BETTING_EXCHANGE_TOPICS.MARKET_SETTLED,
          BETTING_EXCHANGE_TOPICS.PAYOUT_CLAIMED,
          BETTING_EXCHANGE_TOPICS.ORACLE_PROB_UPDATED,
          BETTING_EXCHANGE_TOPICS.ORACLE_FINALIZED,
        ],
      ],
    },
    onRefresh: () => refreshAll(),
  });
}

boot();
