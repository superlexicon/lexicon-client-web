/**
 * TransitDEX — Simplified 2-Column 6-Zone Ride Service Futures Exchange
 * (`app-sources/rides/app.js`, SuperLexicon HFS)
 *
 * Layout & UX (aligned with Lexi World Cup):
 *  - Left Panel: Compact PUSD Margin Bar + 3 Tabs (`📊 Bids & Asks` | `⏳ Orders` | `🚕 Trips`),
 *    2-sided `Top 3 Bids × Top 3 Asks` depth ladder across the 6 non-overlapping Singapore
 *    pickup zones, and an inline `🙋 Book Ride` / `🚖 List Car` order slip.
 *  - Right Panel: Full-width Singapore 6-Zone Spatial Map with true non-overlapping clipped
 *    district polygons (`Downtown CBD` inner ERP core vs. `City Fringe Ring` outer arch).
 */

import {
  ZERO_ADDR,
  shortAddr,
  SlxWalletManager,
  getDefaultNodeWsUrl,
  readOnChainIdentityNickname,
  slxWatchChainApp,
  SG_REGIMES,
  SG_LANDMARKS,
  RIDE_ORDER_STATUS,
  RIDE_FUTURES_STATUS,
  RIDE_MAKER_SIDE,
  RIDE_EXCHANGE_TOPICS,
  RideExchangeAbi,
  RideExchangeClient,
  classifySgRegime,
  computeRoadDistanceM,
  computeTripFareCeilCents,
  computeDefaultSgTollCents,
} from '@superlexicon/sdk';
import { mountSlxUnifiedHeader } from '@superlexicon/sdk/ui';
import { mountHfsRegistryDropdown } from '@superlexicon/sdk/hfs-deployers';

// Map viewport bounds covering Singapore Mainland, Sentosa & Tuas (920 x 556 SVG)
const MAP_BOUNDS = {
  minLon: 103.605,
  maxLon: 104.035,
  minLat: 1.232,
  maxLat: 1.462,
  w: 920,
  h: 556,
};

const SG_MAINLAND_RING = [
  [103.622, 1.262],
  [103.616, 1.312],
  [103.638, 1.345],
  [103.666, 1.398],
  [103.702, 1.434],
  [103.758, 1.448],
  [103.805, 1.454],
  [103.852, 1.444],
  [103.884, 1.422],
  [103.914, 1.414],
  [103.962, 1.392],
  [104.008, 1.378],
  [104.018, 1.344],
  [103.992, 1.318],
  [103.942, 1.306],
  [103.888, 1.294],
  [103.864, 1.274],
  [103.834, 1.265],
  [103.788, 1.276],
  [103.742, 1.296],
  [103.694, 1.298],
  [103.652, 1.288],
  [103.636, 1.244],
];

const SG_SENTOSA_RING = [
  [103.809, 1.259],
  [103.826, 1.261],
  [103.839, 1.249],
  [103.829, 1.241],
  [103.812, 1.247],
];

const SG_JURONG_ISLAND_RING = [
  [103.666, 1.278],
  [103.715, 1.282],
  [103.726, 1.262],
  [103.684, 1.253],
  [103.661, 1.264],
];

// Clear, non-overlapping Pickup Zone presentation metadata (ordered geographically)
const ZONE_UI_ORDER = [0, 1, 2, 4, 5, 3];

const ZONE_META = {
  0: {
    id: 0,
    title: 'Downtown CBD',
    shortTag: 'CBD Core',
    sub: 'Inner Core · +$3 ERP',
    explain: 'Marina Bay, Raffles Place & Tanjong Pagar inner ERP core (+$3.00 ERP)',
    icon: '🏙️',
    color: '#f59e0b',
    hubId: 'mbs',
    defaultMidCents: 185,
    labelCoord: { lat: 1.261, lon: 103.884 },
    leaderTarget: { lat: 1.278, lon: 103.861 },
  },
  1: {
    id: 1,
    title: 'City Fringe Ring',
    shortTag: 'Fringe Ring',
    sub: 'Outside CBD · $0 Toll',
    explain: 'Outer ring wrapping around CBD: Orchard, Bugis, Novena & One-North ($0 toll)',
    icon: '🛍️',
    color: '#38bdf8',
    hubId: 'orchard',
    defaultMidCents: 170,
    labelCoord: { lat: 1.3125, lon: 103.825 },
  },
  2: {
    id: 2,
    title: 'Changi & East',
    shortTag: 'Changi East',
    sub: 'Airport · +$4 Fee',
    explain: 'Changi Airport T1–T4, Tampines & East Coast (+$4.00 airport pickup fee)',
    icon: '✈️',
    color: '#10b981',
    hubId: 'changi_t3',
    defaultMidCents: 180,
    labelCoord: { lat: 1.348, lon: 103.952 },
  },
  4: {
    id: 4,
    title: 'Jurong & West',
    shortTag: 'Jurong West',
    sub: 'West Hub · $0 Toll',
    explain: 'Jurong East, Clementi & NUS West regional hub ($0 toll)',
    icon: '🏭',
    color: '#a855f7',
    hubId: 'jurong_jem',
    defaultMidCents: 165,
    labelCoord: { lat: 1.344, lon: 103.736 },
  },
  5: {
    id: 5,
    title: 'North Heartland',
    shortTag: 'Heartland',
    sub: 'North/NE · $0 Toll',
    explain: 'Bishan, Serangoon, Punggol & Woodlands residential heartlands ($0 toll)',
    icon: '🌳',
    color: '#22d3ee',
    hubId: 'bishan',
    defaultMidCents: 165,
    labelCoord: { lat: 1.396, lon: 103.832 },
  },
  3: {
    id: 3,
    title: 'Tuas & Sentosa',
    shortTag: 'Tuas/Sentosa',
    sub: 'Outlying · +$4 Gate',
    explain: 'Sentosa Island & Tuas Port (+$4.00 gate fee + optional driver remote $/km)',
    icon: '⚓',
    color: '#f43f5e',
    hubId: 'sentosa',
    defaultMidCents: 195,
    labelCoord: { lat: 1.304, lon: 103.652 },
    secondaryLabel: { lat: 1.249, lon: 103.825, text: '⚓ Sentosa' },
  },
};

function projectGeo(lat, lon) {
  const x = ((lon - MAP_BOUNDS.minLon) / (MAP_BOUNDS.maxLon - MAP_BOUNDS.minLon)) * MAP_BOUNDS.w;
  const y =
    MAP_BOUNDS.h -
    ((lat - MAP_BOUNDS.minLat) / (MAP_BOUNDS.maxLat - MAP_BOUNDS.minLat)) * MAP_BOUNDS.h;
  return [Number(x.toFixed(1)), Number(y.toFixed(1))];
}

function unprojectSvg(svgX, svgY) {
  const lon = MAP_BOUNDS.minLon + (svgX / MAP_BOUNDS.w) * (MAP_BOUNDS.maxLon - MAP_BOUNDS.minLon);
  const lat =
    MAP_BOUNDS.minLat + ((MAP_BOUNDS.h - svgY) / MAP_BOUNDS.h) * (MAP_BOUNDS.maxLat - MAP_BOUNDS.minLat);
  return {
    lat: Number(Math.max(1.236, Math.min(1.456, lat)).toFixed(5)),
    lon: Number(Math.max(103.612, Math.min(104.025, lon)).toFixed(5)),
  };
}

function ringToPath(ring) {
  return (
    ring
      .map(([lon, lat], idx) => {
        const [x, y] = projectGeo(lat, lon);
        return `${idx === 0 ? 'M' : 'L'}${x},${y}`;
      })
      .join(' ') + ' Z'
  );
}

function boxToPath(minLat, maxLat, minLon, maxLon) {
  const [x1, y1] = projectGeo(maxLat, minLon);
  const [x2, y2] = projectGeo(minLat, maxLon);
  return `M${x1},${y1} L${x2},${y1} L${x2},${y2} L${x1},${y2} Z`;
}

// Exact non-overlapping SVG paths matching `classifySgRegime(lat, lon)` (`City Fringe` has `CBD` cut out!)
function buildNonOverlappingZonePaths() {
  const cbd = boxToPath(1.268, 1.298, 103.838, 103.868);
  const fringeArch = ringToPath([
    [103.782, 1.27],
    [103.782, 1.328],
    [103.888, 1.328],
    [103.888, 1.27],
    [103.868, 1.27],
    [103.868, 1.298],
    [103.838, 1.298],
    [103.838, 1.27],
  ]);
  const changi = boxToPath(1.298, 1.395, 103.892, 104.035);
  const jurong = boxToPath(1.295, 1.395, 103.688, 103.782);
  const remote = [
    boxToPath(1.235, 1.2665, 103.805, 103.842),
    boxToPath(1.232, 1.36, 103.605, 103.688),
    boxToPath(1.395, 1.462, 103.66, 103.745),
  ].join(' ');
  return { 0: cbd, 1: fringeArch, 2: changi, 3: remote, 4: jurong };
}

function fmtSgd(cents) {
  return `$${(Number(cents || 0) / 100).toFixed(2)}`;
}

function fmtRateShort(cents) {
  return `$${(Number(cents || 0) / 100).toFixed(2)}`;
}

function fmtKm(meters) {
  return `${(Number(meters || 0) / 1000).toFixed(1)} km`;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const wallet = new SlxWalletManager({ storagePrefix: 'slx_wallet' });
let rpcUrl = getDefaultNodeWsUrl();
const rxClient = new RideExchangeClient({ rpcUrlFn: () => rpcUrl });

const nickCache = new Map();

const state = {
  busy: false,
  leftTab: 'exchange', // 'exchange' | 'pending' | 'positions'
  mapFilterZone: -1, // -1 = show all 6 zones on map; 0..5 = spotlight single zone
  activeZone: 0, // Currently highlighted row in the Left 6-Zone Depth Grid (synced to Pickup/Car)
  selectedCellKey: '',
  ticketMode: 'rider', // 'rider' | 'driver'
  mapClickMode: 'from', // 'from' | 'to' | 'driver'
  fromCoord: { lat: SG_LANDMARKS[0].lat, lon: SG_LANDMARKS[0].lon, label: SG_LANDMARKS[0].label },
  toCoord: { lat: SG_LANDMARKS[7].lat, lon: SG_LANDMARKS[7].lon, label: SG_LANDMARKS[7].label },
  driverCoord: { lat: SG_LANDMARKS[1].lat, lon: SG_LANDMARKS[1].lon, label: SG_LANDMARKS[1].label },
  destMask: 0x3f,
  snap: null,
  autoClearAfterBlock: 0,
  autoClearBusy: false,
};

function showBanner(html, tone = 'info') {
  const el = document.getElementById('rxBanner');
  if (!el) return;
  el.className = `rx-banner ${tone}`;
  el.innerHTML = html;
  el.style.display = 'block';
}

function resolveDisplayTag(identityAddr) {
  if (!identityAddr || identityAddr === ZERO_ADDR) return '—';
  const k = identityAddr.toLowerCase();
  if (nickCache.has(k)) return nickCache.get(k);
  const fallback = shortAddr(k);
  nickCache.set(k, fallback);
  readOnChainIdentityNickname(rpcUrl, k)
    .then((nick) => {
      if (nick) {
        nickCache.set(k, `${nick} · ${k.slice(2, 6)}`);
        renderAllPanels();
      }
    })
    .catch(() => {});
  return fallback;
}

function getTollCents(origRegime, destRegime) {
  const mat = state.snap?.overview?.tollMatrix;
  if (mat && mat[origRegime] && typeof mat[origRegime][destRegime] === 'number') {
    return mat[origRegime][destRegime];
  }
  return computeDefaultSgTollCents(origRegime, destRegime);
}

function findBestFeasibleAskForRoute(fromLat, fromLon, toLat, toLon, maxPickupM) {
  const asks = state.snap?.asks || [];
  const origReg = classifySgRegime(fromLat, fromLon);
  const destReg = classifySgRegime(toLat, toLon);
  const tripM = computeRoadDistanceM(fromLat, fromLon, toLat, toLon);
  let best = null;

  for (const a of asks) {
    if (a.regime !== origReg && !a.crossBorder) continue;
    if ((a.destMask & (1 << destReg)) === 0) continue;
    const pickupM = computeRoadDistanceM(a.lat, a.lon, fromLat, fromLon);
    if (pickupM > maxPickupM || pickupM > a.maxPickupM) continue;
    if (pickupM + tripM > a.maxDistanceM) continue;
    const effCents = a.askPerKmCents + (destReg === 3 ? a.remoteBasisCents : 0);
    if (
      !best ||
      effCents < best.effCents ||
      (effCents === best.effCents && pickupM < best.pickupM)
    ) {
      best = { ask: a, effCents, pickupM, tripM };
    }
  }
  return best;
}

function buildZoneDepthLevels(zoneId) {
  const bids = (state.snap?.bids || []).filter((b) => b.origRegime === zoneId);
  const asks = (state.snap?.asks || []).filter((a) => a.regime === zoneId);

  const bidMap = new Map();
  for (const b of bids) {
    const px = Number(b.bidPerKmCents || 0);
    const cur = bidMap.get(px) || { priceCents: px, count: 0, totalTripM: 0 };
    cur.count += 1;
    cur.totalTripM += Number(b.tripM || 0);
    bidMap.set(px, cur);
  }
  const topBids = Array.from(bidMap.values())
    .sort((a, b) => b.priceCents - a.priceCents)
    .slice(0, 3);

  const askMap = new Map();
  for (const a of asks) {
    const px = Number(a.askPerKmCents || 0);
    const cur = askMap.get(px) || { priceCents: px, count: 0 };
    cur.count += 1;
    askMap.set(px, cur);
  }
  const topAsks = Array.from(askMap.values())
    .sort((a, b) => a.priceCents - b.priceCents)
    .slice(0, 3);

  return { topBids, topAsks, totalBids: bids.length, totalAsks: asks.length };
}

function populateLandmarkSelects() {
  const groupedHtml =
    ZONE_UI_ORDER.map((zId) => {
      const zm = ZONE_META[zId];
      const items = SG_LANDMARKS.filter((lm) => lm.regime === zId)
        .map((lm) => `<option value="${lm.id}">${zm.icon} ${escapeHtml(lm.label)}</option>`)
        .join('');
      return `<optgroup label="${zm.icon} ${zm.title} (${zm.sub})">${items}</optgroup>`;
    }).join('') + `<option value="__custom__">📍 Custom Map Pin</option>`;

  const sFrom = document.getElementById('selRiderFrom');
  const sTo = document.getElementById('selRiderTo');
  const sDrv = document.getElementById('selDriverLoc');
  sFrom.innerHTML = groupedHtml;
  sTo.innerHTML = groupedHtml;
  sDrv.innerHTML = groupedHtml;

  sFrom.value = 'mbs';
  sTo.value = 'changi_t3';
  sDrv.value = 'raffles';

  const maskWrap = document.getElementById('driverDestMaskGroup');
  maskWrap.innerHTML = ZONE_UI_ORDER.map((zId) => {
    const zm = ZONE_META[zId];
    return `
      <label class="rx-dest-chip" title="${escapeHtml(zm.explain)}">
        <input type="checkbox" data-dest-bit="${zId}" checked />
        <span>${zm.icon} ${escapeHtml(zm.shortTag)}</span>
      </label>
    `;
  }).join('');
}

function syncZoneSelectionFromPin() {
  const coord = state.ticketMode === 'driver' ? state.driverCoord : state.fromCoord;
  state.activeZone = classifySgRegime(coord.lat, coord.lon);
}

function moveActivePinToZoneIfOutside(zoneId) {
  const targetCoord = state.ticketMode === 'driver' ? state.driverCoord : state.fromCoord;
  const curZone = classifySgRegime(targetCoord.lat, targetCoord.lon);
  if (curZone === zoneId) return;
  const hubId = ZONE_META[zoneId]?.hubId;
  const lm = SG_LANDMARKS.find((x) => x.id === hubId);
  if (!lm) return;
  if (state.ticketMode === 'driver') {
    state.driverCoord = { lat: lm.lat, lon: lm.lon, label: lm.label };
    document.getElementById('selDriverLoc').value = lm.id;
  } else {
    state.fromCoord = { lat: lm.lat, lon: lm.lon, label: lm.label };
    document.getElementById('selRiderFrom').value = lm.id;
    // If pickup and dropoff became identical, bump dropoff cleanly to Changi or MBS
    if (
      Math.abs(state.fromCoord.lat - state.toCoord.lat) < 0.0005 &&
      Math.abs(state.fromCoord.lon - state.toCoord.lon) < 0.0005
    ) {
      const altId = lm.id === 'changi_t3' ? 'mbs' : 'changi_t3';
      const alt = SG_LANDMARKS.find((x) => x.id === altId);
      if (alt) {
        state.toCoord = { lat: alt.lat, lon: alt.lon, label: alt.label };
        document.getElementById('selRiderTo').value = alt.id;
      }
    }
  }
}

function setTicketMode(mode) {
  state.ticketMode = mode === 'driver' ? 'driver' : 'rider';
  const isDriver = state.ticketMode === 'driver';

  const slip = document.getElementById('rxOrderSlip');
  slip.classList.toggle('is-bid', !isDriver);
  slip.classList.toggle('is-ask', isDriver);

  const pill = document.getElementById('lblSlipSidePill');
  pill.textContent = isDriver ? 'DRIVER ASK' : 'RIDER BID';
  pill.className = `rx-bf-side-pill ${isDriver ? 'ask' : 'bid'}`;

  document.getElementById('tabRiderMode').className = `rx-bf-mini-side ${!isDriver ? 'active-bid' : ''}`;
  document.getElementById('tabDriverMode').className = `rx-bf-mini-side ${isDriver ? 'active-ask' : ''}`;

  document.getElementById('formRiderBid').style.display = !isDriver ? 'flex' : 'none';
  document.getElementById('formDriverAsk').style.display = isDriver ? 'flex' : 'none';

  state.mapClickMode = isDriver ? 'driver' : 'from';
  document.querySelectorAll('[data-map-click-mode]').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-map-click-mode') === state.mapClickMode);
  });

  syncZoneSelectionFromPin();
}

function renderDepthGridHtml() {
  const rowsHtml = ZONE_UI_ORDER.map((zId) => {
    const zm = ZONE_META[zId];
    const { topBids, topAsks } = buildZoneDepthLevels(zId);
    const isRowActive = state.activeZone === zId;

    // 3 Bid columns: [3rd Bid, 2nd Bid, ★ Best Bid]
    const bidSlots = [topBids[2] || null, topBids[1] || null, topBids[0] || null];
    const bidCellsHtml = bidSlots
      .map((lvl, idx) => {
        const isBest = idx === 2;
        const cellKey = `${zId}:bid:${idx}`;
        const isSel = state.selectedCellKey === cellKey;
        const fallbackPx = zm.defaultMidCents - 15;
        const targetPx = lvl ? lvl.priceCents : fallbackPx;
        const cls = [
          'rx-bf-cell',
          isBest ? 'best-bid' : 'bid-depth',
          !lvl ? 'is-empty' : '',
          isSel ? 'is-selected' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const qtyTxt = lvl
          ? lvl.count === 1
            ? `${Math.max(1, Math.round(lvl.totalTripM / 1000))}km`
            : `${lvl.count} bids`
          : isBest
            ? 'Bid'
            : '';
        return `
          <button
            type="button"
            class="${cls}"
            data-bf-zone="${zId}"
            data-bf-side="bid"
            data-bf-px="${targetPx}"
            data-bf-cell="${cellKey}"
            title="${
              lvl
                ? `${zm.title}: ${lvl.count} Rider Bid(s) @ ${fmtSgd(lvl.priceCents)}/km — click to select`
                : `No Bid at depth ${3 - idx} in ${zm.title} — click to bid @ ${fmtSgd(fallbackPx)}/km`
            }"
          >
            <span class="bf-odds mono">${lvl ? fmtRateShort(lvl.priceCents) : '—'}</span>
            <span class="bf-qty mono">${qtyTxt}</span>
          </button>
        `;
      })
      .join('');

    // 3 Ask columns: [★ Best Ask, 2nd Ask, 3rd Ask]
    const askSlots = [topAsks[0] || null, topAsks[1] || null, topAsks[2] || null];
    const askCellsHtml = askSlots
      .map((lvl, idx) => {
        const isBest = idx === 0;
        const cellKey = `${zId}:ask:${idx}`;
        const isSel = state.selectedCellKey === cellKey;
        const fallbackPx = zm.defaultMidCents + 10;
        const targetPx = lvl ? lvl.priceCents : fallbackPx;
        const cls = [
          'rx-bf-cell',
          isBest ? 'best-ask' : 'ask-depth',
          !lvl ? 'is-empty' : '',
          isSel ? 'is-selected' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const qtyTxt = lvl ? `${lvl.count} car${lvl.count > 1 ? 's' : ''}` : isBest ? 'Ask' : '';
        return `
          <button
            type="button"
            class="${cls}"
            data-bf-zone="${zId}"
            data-bf-side="ask"
            data-bf-px="${targetPx}"
            data-bf-cell="${cellKey}"
            title="${
              lvl
                ? `${zm.title}: ${lvl.count} Car(s) asking ${fmtSgd(lvl.priceCents)}/km — click to match or quote`
                : `No Car Ask at depth ${idx + 1} in ${zm.title} — click to quote @ ${fmtSgd(fallbackPx)}/km`
            }"
          >
            <span class="bf-odds mono">${lvl ? fmtRateShort(lvl.priceCents) : '—'}</span>
            <span class="bf-qty mono">${qtyTxt}</span>
          </button>
        `;
      })
      .join('');

    return `
      <div class="rx-bf-row ${isRowActive ? 'active-runner' : ''}" style="${isRowActive ? `border-left-color:${zm.color};` : ''}">
        <button type="button" class="rx-bf-runner" data-select-zone="${zId}" title="${escapeHtml(zm.explain)}">
          <span class="rx-bf-runner-name">
            <i class="rx-zone-swatch" style="background:${zm.color};"></i>
            <span>${zm.icon} ${escapeHtml(zm.title)}</span>
          </span>
          <span class="rx-bf-runner-sub mono">${escapeHtml(zm.sub)}</span>
        </button>
        ${bidCellsHtml}
        ${askCellsHtml}
      </div>
    `;
  }).join('');

  return `
    <div class="rx-bf-section">
      <div class="rx-bf-hdr mono">
        <span class="rx-bf-hdr-title">Pickup Zone ($/km)</span>
        <span class="rx-bf-hdr-bid">◄ Top 3 Bids</span>
        <span class="rx-bf-hdr-ask">Top 3 Asks ►</span>
      </div>
      ${rowsHtml}
    </div>
  `;
}

function updateTicketPreviews() {
  const origReg = classifySgRegime(state.fromCoord.lat, state.fromCoord.lon);
  const destReg = classifySgRegime(state.toCoord.lat, state.toCoord.lon);
  const drvReg = classifySgRegime(state.driverCoord.lat, state.driverCoord.lon);

  state.activeZone = state.ticketMode === 'driver' ? drvReg : origReg;

  const zmOrig = ZONE_META[origReg];
  const zmDest = ZONE_META[destReg];
  const zmDrv = ZONE_META[drvReg];
  const zmActive = ZONE_META[state.activeZone];

  document.getElementById('lblSlipZoneName').textContent = `${zmActive.icon} ${zmActive.title}`;

  document.getElementById('lblRiderFromMeta').textContent = `${zmOrig.icon} ${zmOrig.title} (${zmOrig.sub})`;
  document.getElementById('lblRiderToMeta').textContent = `${zmDest.icon} ${zmDest.title}`;
  document.getElementById('lblDriverLocMeta').textContent = `${zmDrv.icon} ${zmDrv.title} (${zmDrv.sub})`;

  const tripM = computeRoadDistanceM(
    state.fromCoord.lat,
    state.fromCoord.lon,
    state.toCoord.lat,
    state.toCoord.lon
  );
  const maxPickupM = Math.round(Number(document.getElementById('inpRiderMaxPickupKm').value || 5.0) * 1000);
  const bidPerKmCents = Math.round(Number(document.getElementById('inpBidPerKm').value || 1.8) * 100);
  const tollCents = getTollCents(origReg, destReg);
  const cleanMaxCents = computeTripFareCeilCents(bidPerKmCents, tripM);
  const totalEscrowCents = cleanMaxCents + tollCents;

  const bestFeasible = findBestFeasibleAskForRoute(
    state.fromCoord.lat,
    state.fromCoord.lon,
    state.toCoord.lat,
    state.toCoord.lon,
    maxPickupM
  );

  const matchLine =
    bestFeasible && bidPerKmCents >= bestFeasible.effCents
      ? `<span style="color:#34d399;">⚡ Crosses Best Ask <strong>${fmtSgd(bestFeasible.effCents)}/km</strong> (${fmtKm(bestFeasible.pickupM)} away) &rarr; Est. Maker Total <strong>${fmtSgd(computeTripFareCeilCents(bestFeasible.effCents, tripM) + tollCents)}</strong></span>`
      : bestFeasible
        ? `<span style="color:#93c5fd;">⏳ Rests in <strong>${escapeHtml(zmOrig.title)}</strong> Bid Book (nearest Ask: ${fmtSgd(bestFeasible.effCents)}/km)</span>`
        : `<span style="color:#fbbf24;">⏳ Rests in <strong>${escapeHtml(zmOrig.title)}</strong> Bid Book until a car matches</span>`;

  document.getElementById('riderInvoiceBox').innerHTML = `
    <div class="rx-inv-line">
      <span>Metered Trip (${fmtKm(tripM)} &times; ${fmtSgd(bidPerKmCents)}/km)</span>
      <strong>${fmtSgd(cleanMaxCents)}</strong>
    </div>
    <div class="rx-inv-line">
      <span>Zone Toll (${escapeHtml(zmOrig.shortTag)} &rarr; ${escapeHtml(zmDest.shortTag)})</span>
      <strong>${fmtSgd(tollCents)}</strong>
    </div>
    <div class="rx-inv-total">
      <span>Escrow Margin Required</span>
      <span>${fmtSgd(totalEscrowCents)} PUSD</span>
    </div>
    <div style="font-size:10px;margin-top:2px;">${matchLine}</div>
  `;

  const submitBidBtn = document.getElementById('btnSubmitBid');
  submitBidBtn.textContent = `✓ Confirm Rider Bid (${fmtSgd(totalEscrowCents)} Escrow)`;

  const askCents = Math.round(Number(document.getElementById('inpAskPerKm').value || 1.75) * 100);
  document.getElementById('btnSubmitAsk').textContent =
    `✓ Confirm Driver Ask (${fmtSgd(askCents)}/km · ${zmDrv.shortTag})`;
}

function renderSingaporeRadarSvg() {
  const svg = document.getElementById('sgRadarSvg');
  if (!svg) return;

  const zonePaths = buildNonOverlappingZonePaths();
  const nonHeartlandUnion = [
    zonePaths[0],
    zonePaths[1],
    zonePaths[2],
    zonePaths[3],
    zonePaths[4],
  ].join(' ');

  const parts = [];

  // Defs: Coastline clip + Heartland complement mask (guarantees 100% mutually-exclusive districts!)
  parts.push(`
    <defs>
      <clipPath id="sgLandClip">
        <path d="${ringToPath(SG_MAINLAND_RING)} ${ringToPath(SG_SENTOSA_RING)} ${ringToPath(SG_JURONG_ISLAND_RING)}" />
      </clipPath>
      <mask id="sgHeartlandMask">
        <rect x="0" y="0" width="${MAP_BOUNDS.w}" height="${MAP_BOUNDS.h}" fill="#ffffff" />
        <path d="${nonHeartlandUnion}" fill="#000000" />
      </mask>
    </defs>
  `);

  // Ocean & tactical grid
  parts.push(`<rect x="0" y="0" width="${MAP_BOUNDS.w}" height="${MAP_BOUNDS.h}" fill="#030814" />`);
  for (let lon = 103.65; lon <= 104.01; lon += 0.05) {
    const [x] = projectGeo(1.3, lon);
    parts.push(`<line x1="${x}" y1="0" x2="${x}" y2="${MAP_BOUNDS.h}" stroke="rgba(30,58,138,0.2)" stroke-width="1" />`);
  }
  for (let lat = 1.25; lat <= 1.45; lat += 0.05) {
    const [, y] = projectGeo(lat, 103.8);
    parts.push(`<line x1="0" y1="${y}" x2="${MAP_BOUNDS.w}" y2="${y}" stroke="rgba(30,58,138,0.2)" stroke-width="1" />`);
  }

  // Base Landmasses
  parts.push(
    `<path d="${ringToPath(SG_MAINLAND_RING)}" fill="#0c192c" />`,
    `<path d="${ringToPath(SG_SENTOSA_RING)}" fill="#0c192c" />`,
    `<path d="${ringToPath(SG_JURONG_ISLAND_RING)}" fill="#0c192c" />`
  );

  // 6 Mutually-Exclusive Clipped Pickup Zone Fills (Zero Subset / Overlap!)
  parts.push(`<g clip-path="url(#sgLandClip)">`);
  for (const zId of ZONE_UI_ORDER) {
    const zm = ZONE_META[zId];
    const isHighlighted =
      state.mapFilterZone === zId || (state.mapFilterZone === -1 && state.activeZone === zId);
    const isDimmed = state.mapFilterZone !== -1 && state.mapFilterZone !== zId;
    const fillOp = isHighlighted ? '0.28' : isDimmed ? '0.05' : '0.14';

    if (zId === 5) {
      parts.push(
        `<rect x="0" y="0" width="${MAP_BOUNDS.w}" height="${MAP_BOUNDS.h}" fill="${zm.color}" fill-opacity="${fillOp}" mask="url(#sgHeartlandMask)" data-zone-poly="5" data-tip="${escapeHtml(zm.title)}: ${escapeHtml(zm.explain)}" />`
      );
    } else {
      parts.push(
        `<path d="${zonePaths[zId]}" fill="${zm.color}" fill-opacity="${fillOp}" stroke="${zm.color}" stroke-opacity="${isHighlighted ? '0.88' : '0.38'}" stroke-width="${isHighlighted ? '2.2' : '1.1'}" data-zone-poly="${zId}" data-tip="${escapeHtml(zm.title)}: ${escapeHtml(zm.explain)}" />`
      );
    }
  }
  parts.push(`</g>`);

  // Crisp Coastline Outlines over Zone Tints
  parts.push(
    `<path d="${ringToPath(SG_MAINLAND_RING)}" fill="none" stroke="rgba(148,163,184,0.52)" stroke-width="1.5" pointer-events="none" />`,
    `<path d="${ringToPath(SG_SENTOSA_RING)}" fill="none" stroke="rgba(244,63,94,0.65)" stroke-width="1.3" pointer-events="none" />`,
    `<path d="${ringToPath(SG_JURONG_ISLAND_RING)}" fill="none" stroke="rgba(148,163,184,0.4)" stroke-width="1.2" pointer-events="none" />`
  );

  // Open Customer Bid Route Vectors
  for (const b of state.snap?.bids || []) {
    if (state.mapFilterZone !== -1 && b.origRegime !== state.mapFilterZone) continue;
    const [x1, y1] = projectGeo(b.fromLat, b.fromLon);
    const [x2, y2] = projectGeo(b.toLat, b.toLon);
    parts.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#38bdf8" stroke-opacity="0.62" stroke-width="1.7" stroke-dasharray="5,4" pointer-events="none" />`,
      `<circle cx="${x1}" cy="${y1}" r="5.2" fill="#0ea5e9" stroke="#e0f2fe" stroke-width="1.3" data-tip="Rider Bid #${b.orderId}: ${fmtSgd(b.bidPerKmCents)}/km • ${fmtKm(b.tripM)} • Escrow ${fmtSgd(b.escrowedCents)}" />`
    );
  }

  // Active Matched / In-Progress Ride Futures Vectors
  for (const f of state.snap?.futures || []) {
    if (f.status !== RIDE_FUTURES_STATUS.MATCHED && f.status !== RIDE_FUTURES_STATUS.IN_PROGRESS) {
      continue;
    }
    const [dx, dy] = projectGeo(f.driverStartLat, f.driverStartLon);
    const [px, py] = projectGeo(f.fromLat, f.fromLon);
    const [tx, ty] = projectGeo(f.toLat, f.toLon);
    parts.push(
      `<line x1="${dx}" y1="${dy}" x2="${px}" y2="${py}" stroke="#fbbf24" stroke-opacity="0.7" stroke-width="1.5" stroke-dasharray="3,3" pointer-events="none" />`,
      `<line x1="${px}" y1="${py}" x2="${tx}" y2="${ty}" stroke="#fbbf24" stroke-width="2.4" pointer-events="none" />`,
      `<circle cx="${px}" cy="${py}" r="5.2" fill="#fbbf24" stroke="#050b16" stroke-width="1.5" data-tip="Trip #${f.futuresId} (${f.status === 2 ? 'IN PROGRESS' : 'DRIVER EN ROUTE'}): ${fmtSgd(f.clearingRateCents)}/km • Locked ${fmtSgd(f.totalCents)}" />`
    );
  }

  // Clickable Landmark Dots
  for (const lm of SG_LANDMARKS) {
    const [x, y] = projectGeo(lm.lat, lm.lon);
    const zm = ZONE_META[lm.regime];
    parts.push(
      `<g class="rx-lm-pin" data-lm-id="${lm.id}" style="cursor:pointer;" data-tip="${escapeHtml(lm.label)} (${zm.title} · ${zm.sub})">
        <circle cx="${x}" cy="${y}" r="3.5" fill="#cbd5e1" stroke="#0f172a" stroke-width="1.1" />
      </g>`
    );
  }

  // Idle Driver Cars (`Ask` Orders)
  const myId = wallet.getIdentityRecord()?.identityAddr?.toLowerCase() || '';
  for (const a of state.snap?.asks || []) {
    if (state.mapFilterZone !== -1 && a.regime !== state.mapFilterZone) continue;
    const [x, y] = projectGeo(a.lat, a.lon);
    const isMine = myId && a.driverIdentity === myId;
    const fill = isMine ? '#fbbf24' : '#10b981';
    parts.push(
      `<g transform="translate(${x},${y})" style="cursor:pointer;" data-pick-ask-rate="${(a.askPerKmCents / 100).toFixed(2)}" data-pick-ask-zone="${a.regime}" data-tip="Car #${a.orderId} (${resolveDisplayTag(a.driverIdentity)}): Ask ${fmtSgd(a.askPerKmCents)}/km • Max ${fmtKm(a.maxDistanceM)} (click to copy rate)">
        <circle r="8" fill="${fill}" fill-opacity="0.24" stroke="${fill}" stroke-width="1.5" />
        <circle r="3.8" fill="${fill}" />
      </g>`
    );
  }

  // Non-Overlapping Zone Callout Badges (Placed inside each distinct district!)
  for (const zId of ZONE_UI_ORDER) {
    const zm = ZONE_META[zId];
    const { topBids, topAsks } = buildZoneDepthLevels(zId);
    const bestAskTxt = topAsks[0] ? fmtRateShort(topAsks[0].priceCents) : '—';
    const bestBidTxt = topBids[0] ? fmtRateShort(topBids[0].priceCents) : '—';
    const [cx, cy] = projectGeo(zm.labelCoord.lat, zm.labelCoord.lon);
    const isSel = state.activeZone === zId;

    if (zm.leaderTarget) {
      const [lx, ly] = projectGeo(zm.leaderTarget.lat, zm.leaderTarget.lon);
      parts.push(
        `<line x1="${cx}" y1="${cy}" x2="${lx}" y2="${ly}" stroke="${zm.color}" stroke-width="1.4" stroke-dasharray="3,2" pointer-events="none" />`,
        `<circle cx="${lx}" cy="${ly}" r="2.6" fill="${zm.color}" pointer-events="none" />`
      );
    }

    parts.push(
      `<g transform="translate(${cx},${cy})" style="cursor:pointer;" data-map-zone-badge="${zId}" data-tip="${escapeHtml(zm.title)}: ${escapeHtml(zm.explain)}">
        <rect x="-62" y="-13" width="124" height="24" rx="7" fill="rgba(4,10,22,0.9)" stroke="${zm.color}" stroke-width="${isSel ? '2' : '1.2'}" />
        <text x="0" y="-2" text-anchor="middle" fill="#f8fafc" font-family="Inter,sans-serif" font-size="9.6" font-weight="800">${zm.icon} ${escapeHtml(zm.shortTag)}</text>
        <text x="0" y="8.5" text-anchor="middle" fill="${zm.color}" font-family="JetBrains Mono,monospace" font-size="8.6" font-weight="800">B ${bestBidTxt} · A ${bestAskTxt}</text>
      </g>`
    );

    if (zm.secondaryLabel) {
      const [sx, sy] = projectGeo(zm.secondaryLabel.lat, zm.secondaryLabel.lon);
      parts.push(
        `<g transform="translate(${sx},${sy + 15})" style="cursor:pointer;" data-map-zone-badge="${zId}" data-tip="${escapeHtml(zm.title)}: Sentosa Island">
          <rect x="-38" y="-9" width="76" height="16" rx="5" fill="rgba(4,10,22,0.88)" stroke="${zm.color}" stroke-width="1.1" />
          <text x="0" y="2.5" text-anchor="middle" fill="${zm.color}" font-family="JetBrains Mono,monospace" font-size="8.5" font-weight="800">${zm.secondaryLabel.text}</text>
        </g>`
      );
    }
  }

  // Selected Ticket Route Overlay (Rider Mode vs Driver Mode)
  if (state.ticketMode === 'rider') {
    const [fx, fy] = projectGeo(state.fromCoord.lat, state.fromCoord.lon);
    const [tx, ty] = projectGeo(state.toCoord.lat, state.toCoord.lon);
    parts.push(
      `<line x1="${fx}" y1="${fy}" x2="${tx}" y2="${ty}" stroke="#c084fc" stroke-width="2.6" stroke-dasharray="6,4" pointer-events="none" />`,
      `<g transform="translate(${fx},${fy})" pointer-events="none">
        <circle r="7.5" fill="#a855f7" stroke="#ffffff" stroke-width="2" />
        <text y="-11" text-anchor="middle" fill="#f3e8ff" font-family="JetBrains Mono,monospace" font-size="10" font-weight="900">PICKUP</text>
      </g>`,
      `<g transform="translate(${tx},${ty})" pointer-events="none">
        <circle r="7.5" fill="#ec4899" stroke="#ffffff" stroke-width="2" />
        <text y="-11" text-anchor="middle" fill="#fce7f3" font-family="JetBrains Mono,monospace" font-size="10" font-weight="900">DROPOFF</text>
      </g>`
    );
  } else {
    const [dx, dy] = projectGeo(state.driverCoord.lat, state.driverCoord.lon);
    parts.push(
      `<g transform="translate(${dx},${dy})" pointer-events="none">
        <circle r="11" fill="rgba(251,191,36,0.24)" stroke="#fbbf24" stroke-width="2" />
        <circle r="4.5" fill="#fbbf24" />
        <text y="-14" text-anchor="middle" fill="#fde68a" font-family="JetBrains Mono,monospace" font-size="10" font-weight="900">MY CAR</text>
      </g>`
    );
  }

  svg.innerHTML = parts.join('');
}

function renderAllPanels() {
  const myId = wallet.getIdentityRecord()?.identityAddr?.toLowerCase() || '';
  const asks = state.snap?.asks || [];
  const bids = state.snap?.bids || [];
  const futures = state.snap?.futures || [];
  const actor = state.snap?.actor || {};
  const ov = state.snap?.overview;

  // 1. Compact Header Balance & Identity Status
  document.getElementById('kpiMyBalance').textContent = `${fmtSgd(state.snap?.myBalanceCents || 0)} PUSD`;
  document.getElementById('lblIdentityBadge').textContent = myId
    ? resolveDisplayTag(myId)
    : 'Auto-ID on 1st Order';

  const pendingCnt =
    asks.filter((a) => a.status === RIDE_ORDER_STATUS.PENDING).length +
    bids.filter((b) => b.status === RIDE_ORDER_STATUS.PENDING).length;
  const clearBtn = document.getElementById('btnMatchBlock');
  clearBtn.textContent = pendingCnt > 0 ? `⚡ Clear (${pendingCnt})` : '⚡ Clear Batch';

  document.getElementById('lblExchFootMeta').textContent = state.snap?.exchangeAddr
    ? `HFS ${shortAddr(state.snap.exchangeAddr)} • ${bids.length} Bids · ${asks.length} Cars · ${ov?.settledFuturesCount || 0} Settled`
    : 'Resolving RIDE_EXCHANGE…';

  // Toggle Driver Cancel Button
  const cancelAskBtn = document.getElementById('btnCancelMyAsk');
  if (cancelAskBtn) {
    cancelAskBtn.style.display = actor?.activeAskId ? 'block' : 'none';
  }

  // 2. Left Panel Tab Visibility & Badges
  const myOpenBids = myId ? bids.filter((b) => b.riderIdentity === myId) : [];
  const myOpenAsks = myId ? asks.filter((a) => a.driverIdentity === myId) : [];
  const myOpenCnt = myOpenBids.length + myOpenAsks.length;
  const activeTrips = futures.filter(
    (f) => f.status === RIDE_FUTURES_STATUS.MATCHED || f.status === RIDE_FUTURES_STATUS.IN_PROGRESS
  );

  const openBadge = document.getElementById('badgeOpenCnt');
  openBadge.textContent = String(myOpenCnt || bids.length + asks.length);
  openBadge.classList.toggle('has-items', myOpenCnt > 0);

  const tripsBadge = document.getElementById('badgeTripsCnt');
  tripsBadge.textContent = String(activeTrips.length || futures.length);
  tripsBadge.classList.toggle('has-items', activeTrips.length > 0);

  document.querySelectorAll('.rx-left-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.leftTab === state.leftTab);
  });
  document.getElementById('leftPaneExchange').style.display = state.leftTab === 'exchange' ? 'block' : 'none';
  document.getElementById('leftPanePending').style.display = state.leftTab === 'pending' ? 'block' : 'none';
  document.getElementById('leftPanePositions').style.display = state.leftTab === 'positions' ? 'block' : 'none';

  // 3. Render 6-Zone Top-3 Bids x Top-3 Asks Depth Grid
  document.getElementById('rxDepthGrid').innerHTML = renderDepthGridHtml();

  // 4. Active Trip Banner (Shown when user has a live matched / in-progress ride)
  const activeWrap = document.getElementById('myActiveFuturesWrap');
  const myFutId = actor.activeRiderFuturesId || actor.activeDriverFuturesId || 0;
  const myFut = myFutId ? futures.find((f) => f.futuresId === myFutId) : null;

  if (myFut && (myFut.status === RIDE_FUTURES_STATUS.MATCHED || myFut.status === RIDE_FUTURES_STATUS.IN_PROGRESS)) {
    const iAmRider = myId && myFut.riderIdentity === myId;
    const origZ = ZONE_META[myFut.origRegime] || ZONE_META[0];
    const destZ = ZONE_META[myFut.destRegime] || ZONE_META[0];
    const stBadge =
      myFut.status === RIDE_FUTURES_STATUS.IN_PROGRESS
        ? `<span class="rx-badge-cyan mono">🚕 IN PROGRESS</span>`
        : `<span class="rx-badge-amber mono">🔒 DRIVER EN ROUTE</span>`;

    activeWrap.style.display = 'block';
    activeWrap.innerHTML = `
      <div class="rx-active-fut-card">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong class="mono" style="font-size:12.8px;color:#6ee7b7;">🚕 Active Trip #${myFut.futuresId}</strong>
            ${stBadge}
            <span class="mono" style="font-size:11.2px;color:#e2e8f0;">
              ${origZ.icon} ${origZ.shortTag} &rarr; ${destZ.icon} ${destZ.shortTag} (${fmtKm(myFut.tripM)}) @ <strong>${fmtSgd(myFut.clearingRateCents)}/km</strong> • Escrowed <strong>${fmtSgd(myFut.totalCents)} PUSD</strong>
            </span>
          </div>
        </div>
        <div style="display:flex;gap:7px;flex-wrap:wrap;">
          ${
            myFut.status === RIDE_FUTURES_STATUS.MATCHED
              ? `<button type="button" class="rx-btn rx-btn-xs rx-btn-cyan mono" data-confirm-pickup="${myFut.futuresId}">🚕 Confirm Boarding</button>`
              : ''
          }
          ${
            iAmRider
              ? `<button type="button" class="rx-btn rx-btn-xs rx-btn-emerald mono" data-complete-ride="${myFut.futuresId}">✅ Complete &amp; Release ${fmtSgd(myFut.totalCents)}</button>`
              : `<span class="mono" style="font-size:10.5px;color:#fde68a;align-self:center;">⏳ Awaiting Rider completeRide()</span>`
          }
          ${
            myFut.status === RIDE_FUTURES_STATUS.MATCHED
              ? `<button type="button" class="rx-btn rx-btn-xs rx-btn-ghost mono" data-cancel-futures="${myFut.futuresId}">✕ Cancel</button>`
              : ''
          }
        </div>
      </div>
    `;
  } else {
    activeWrap.style.display = 'none';
    activeWrap.innerHTML = '';
  }

  // 5. Render Tab 2 (`#rxOpenOrdersList` — User's Open Orders + Zone Resting Book)
  const ordEl = document.getElementById('rxOpenOrdersList');
  const cards = [];
  if (myOpenBids.length || myOpenAsks.length) {
    cards.push(`<div class="rx-section-lbl">Your Open Orders (${myOpenCnt})</div>`);
    for (const b of myOpenBids) {
      const oZ = ZONE_META[b.origRegime] || ZONE_META[0];
      const dZ = ZONE_META[b.destRegime] || ZONE_META[0];
      cards.push(`
        <div class="rx-order-card side-bid">
          <div>
            <div>
              <span class="rx-bf-side-pill bid">YOUR BID</span>
              <strong style="margin-left:5px;">${oZ.icon} ${oZ.shortTag} &rarr; ${dZ.shortTag}</strong>
            </div>
            <div class="rx-muted" style="margin-top:3px;">
              <strong>${fmtSgd(b.bidPerKmCents)}/km</strong> • ${fmtKm(b.tripM)} • Escrow ${fmtSgd(b.escrowedCents)} (${b.status === RIDE_ORDER_STATUS.PENDING ? '⏳ Next Batch' : '🟢 Active'})
            </div>
          </div>
          <button type="button" class="rx-chip-btn mono" data-cancel-bid="${b.orderId}">✕ Cancel</button>
        </div>
      `);
    }
    for (const a of myOpenAsks) {
      const z = ZONE_META[a.regime] || ZONE_META[0];
      cards.push(`
        <div class="rx-order-card side-ask">
          <div>
            <div>
              <span class="rx-bf-side-pill ask">YOUR CAR</span>
              <strong style="margin-left:5px;">${z.icon} ${z.title}</strong>
            </div>
            <div class="rx-muted" style="margin-top:3px;">
              <strong>${fmtSgd(a.askPerKmCents)}/km</strong> • Max ${fmtKm(a.maxDistanceM)} (${a.status === RIDE_ORDER_STATUS.PENDING ? '⏳ Next Batch' : '🟢 Active'})
            </div>
          </div>
          <button type="button" class="rx-chip-btn mono" data-cancel-my-ask="1">✕ Cancel</button>
        </div>
      `);
    }
  }

  const zmFocus = ZONE_META[state.activeZone] || ZONE_META[0];
  const zoneBids = bids
    .filter((b) => b.origRegime === state.activeZone)
    .sort((a, b) => b.bidPerKmCents - a.bidPerKmCents);
  const zoneAsks = asks
    .filter((a) => a.regime === state.activeZone)
    .sort((a, b) => a.askPerKmCents - b.askPerKmCents);

  cards.push(`<div class="rx-section-lbl">${zmFocus.icon} ${zmFocus.title} Resting Book (${zoneBids.length}B · ${zoneAsks.length}A)</div>`);
  if (!zoneBids.length && !zoneAsks.length) {
    cards.push(`<div class="rx-order-card"><span class="rx-muted">No resting orders in ${escapeHtml(zmFocus.title)} yet.</span></div>`);
  } else {
    for (const a of zoneAsks) {
      cards.push(`
        <div class="rx-order-card side-ask">
          <div>
            <span class="rx-bf-side-pill ask">ASK</span>
            <strong style="margin-left:5px;">${fmtSgd(a.askPerKmCents)}/km</strong>
            <span class="rx-muted"> • Max ${fmtKm(a.maxDistanceM)} • ${escapeHtml(resolveDisplayTag(a.driverIdentity))}</span>
          </div>
          <button type="button" class="rx-chip-btn mono" data-pick-ask-rate="${(a.askPerKmCents / 100).toFixed(2)}" data-pick-ask-zone="${a.regime}">Match</button>
        </div>
      `);
    }
    for (const b of zoneBids) {
      const dZ = ZONE_META[b.destRegime] || ZONE_META[0];
      cards.push(`
        <div class="rx-order-card side-bid">
          <div>
            <span class="rx-bf-side-pill bid">BID</span>
            <strong style="margin-left:5px;">${fmtSgd(b.bidPerKmCents)}/km</strong>
            <span class="rx-muted"> • &rarr; ${dZ.shortTag} (${fmtKm(b.tripM)}) • ${escapeHtml(resolveDisplayTag(b.riderIdentity))}</span>
          </div>
        </div>
      `);
    }
  }
  ordEl.innerHTML = cards.join('');

  // 6. Render Tab 3 (`#rxTripsList` — Matched & Settled Ride Futures)
  const tripsEl = document.getElementById('rxTripsList');
  if (!futures.length) {
    tripsEl.innerHTML = `
      <div class="rx-order-card side-trip">
        <div>
          <strong>No Ride Service Futures Yet</strong>
          <div class="rx-muted" style="margin-top:3px;">Cross any <strong>Best Ask</strong> or <strong>Best Bid</strong> in the Exchange tab to lock PUSD escrow into a physical Ride Futures contract.</div>
        </div>
      </div>
    `;
  } else {
    tripsEl.innerHTML = futures
      .map((f) => {
        const oZ = ZONE_META[f.origRegime] || ZONE_META[0];
        const dZ = ZONE_META[f.destRegime] || ZONE_META[0];
        const iAmRider = myId && f.riderIdentity === myId;
        let actionHtml = '';
        if (f.status === RIDE_FUTURES_STATUS.SETTLED) {
          actionHtml = `<span class="rx-emerald">✅ Settled</span>`;
        } else if (f.status === RIDE_FUTURES_STATUS.CANCELLED) {
          actionHtml = `<span class="rx-muted">✕ Cancelled</span>`;
        } else if (iAmRider) {
          actionHtml = `<button type="button" class="rx-btn rx-btn-xs rx-btn-emerald mono" data-complete-ride="${f.futuresId}">✅ Pay</button>`;
        } else {
          actionHtml = `<span class="rx-amber">${f.status === RIDE_FUTURES_STATUS.IN_PROGRESS ? '🚕 Riding' : '🔒 Escrowed'}</span>`;
        }
        return `
          <div class="rx-order-card side-trip">
            <div>
              <div>
                <strong>#${f.futuresId} ${oZ.icon}${oZ.shortTag} &rarr; ${dZ.icon}${dZ.shortTag}</strong>
                <span class="rx-muted"> (${fmtKm(f.tripM)})</span>
              </div>
              <div class="rx-muted" style="margin-top:3px;">
                <strong>${fmtSgd(f.clearingRateCents)}/km</strong> • Total <strong>${fmtSgd(f.totalCents)}</strong> (${fmtSgd(f.cleanFareCents)} + ${fmtSgd(f.tollCents)} toll)
              </div>
            </div>
            ${actionHtml}
          </div>
        `;
      })
      .join('');
  }

  // 7. Sync Map Subtitle & All-Zones Button
  const allBtn = document.getElementById('btnShowAllZones');
  allBtn.classList.toggle('active', state.mapFilterZone === -1);
  allBtn.textContent =
    state.mapFilterZone === -1
      ? '🌐 All 6 Zones'
      : `🌐 Show All (Viewing ${ZONE_META[state.mapFilterZone].shortTag})`;

  document.getElementById('lblMapZoneSummary').innerHTML =
    state.mapFilterZone !== -1
      ? `Spotlighting <strong>${ZONE_META[state.mapFilterZone].icon} ${escapeHtml(ZONE_META[state.mapFilterZone].title)}</strong> — ${escapeHtml(ZONE_META[state.mapFilterZone].explain)}`
      : `6 mutually-exclusive pickup zones — <strong>Downtown CBD</strong> is the inner ERP core; <strong>City Fringe Ring</strong> wraps outside it`;

  updateTicketPreviews();
  renderSingaporeRadarSvg();
}

async function refreshAll(meta = null) {
  try {
    const myId = wallet.getIdentityRecord()?.identityAddr || '';
    const snap = await rxClient.fetchFullState(myId);
    if (snap) {
      state.snap = snap;
    }
    renderAllPanels();

    const headBlk = Number(meta?.blockNumber || 0);
    if (
      state.autoClearAfterBlock > 0 &&
      !state.autoClearBusy &&
      headBlk > state.autoClearAfterBlock
    ) {
      state.autoClearBusy = true;
      const targetBlk = state.autoClearAfterBlock;
      state.autoClearAfterBlock = 0;
      rxClient
        .triggerMatchBlock(wallet)
        .then(async () => {
          const fresh = await rxClient.fetchFullState(wallet.getIdentityRecord()?.identityAddr || '');
          if (fresh) state.snap = fresh;
          renderAllPanels();
          showBanner(`⚡ Batch cleared after Block #${targetBlk}!`, 'ok');
        })
        .catch(() => {})
        .finally(() => {
          state.autoClearBusy = false;
        });
    }
  } catch (_) {}
}

function bindEvents() {
  // Left Panel 3-Tab Switcher
  document.querySelectorAll('.rx-left-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.leftTab = btn.dataset.leftTab || 'exchange';
      renderAllPanels();
    });
  });

  // Slip Role Switch (`🙋 Book Ride` vs `🚖 List Car`)
  document.getElementById('tabRiderMode').addEventListener('click', () => {
    setTicketMode('rider');
    renderAllPanels();
  });
  document.getElementById('tabDriverMode').addEventListener('click', () => {
    setTicketMode('driver');
    renderAllPanels();
  });

  // Landmark Selectors
  document.getElementById('selRiderFrom').addEventListener('change', (e) => {
    const lm = SG_LANDMARKS.find((x) => x.id === e.target.value);
    if (lm) {
      state.fromCoord = { lat: lm.lat, lon: lm.lon, label: lm.label };
      state.selectedCellKey = '';
      renderAllPanels();
    }
  });
  document.getElementById('selRiderTo').addEventListener('change', (e) => {
    const lm = SG_LANDMARKS.find((x) => x.id === e.target.value);
    if (lm) {
      state.toCoord = { lat: lm.lat, lon: lm.lon, label: lm.label };
      renderAllPanels();
    }
  });
  document.getElementById('selDriverLoc').addEventListener('change', (e) => {
    const lm = SG_LANDMARKS.find((x) => x.id === e.target.value);
    if (lm) {
      state.driverCoord = { lat: lm.lat, lon: lm.lon, label: lm.label };
      state.selectedCellKey = '';
      renderAllPanels();
    }
  });

  document.getElementById('btnSwapRoute').addEventListener('click', () => {
    const tmp = state.fromCoord;
    state.fromCoord = state.toCoord;
    state.toCoord = tmp;
    const sf = document.getElementById('selRiderFrom');
    const st = document.getElementById('selRiderTo');
    const sv = sf.value;
    sf.value = st.value;
    st.value = sv;
    renderAllPanels();
  });

  document.getElementById('inpBidPerKm').addEventListener('input', updateTicketPreviews);
  document.getElementById('inpRiderMaxPickupKm').addEventListener('input', updateTicketPreviews);
  document.getElementById('inpAskPerKm').addEventListener('input', updateTicketPreviews);

  document.getElementById('btnBidCrossBest').addEventListener('click', () => {
    const maxPk = Math.round(Number(document.getElementById('inpRiderMaxPickupKm').value || 5.0) * 1000);
    const best = findBestFeasibleAskForRoute(
      state.fromCoord.lat,
      state.fromCoord.lon,
      state.toCoord.lat,
      state.toCoord.lon,
      maxPk
    );
    if (best) {
      document.getElementById('inpBidPerKm').value = (best.effCents / 100).toFixed(2);
    } else {
      const { topAsks } = buildZoneDepthLevels(state.activeZone);
      if (topAsks[0]) {
        document.getElementById('inpBidPerKm').value = (topAsks[0].priceCents / 100).toFixed(2);
      }
    }
    updateTicketPreviews();
  });

  document.getElementById('btnBidPlus15').addEventListener('click', () => {
    const cur = Number(document.getElementById('inpBidPerKm').value || 1.8);
    document.getElementById('inpBidPerKm').value = (cur * 1.1).toFixed(2);
    updateTicketPreviews();
  });

  document.getElementById('btnAskHitBestBid').addEventListener('click', () => {
    const { topBids } = buildZoneDepthLevels(state.activeZone);
    if (topBids[0]) {
      document.getElementById('inpAskPerKm').value = (topBids[0].priceCents / 100).toFixed(2);
      updateTicketPreviews();
    }
  });

  document.getElementById('driverDestMaskGroup').addEventListener('change', () => {
    let m = 0;
    document.querySelectorAll('[data-dest-bit]').forEach((cb) => {
      if (cb.checked) m |= 1 << Number(cb.getAttribute('data-dest-bit'));
    });
    state.destMask = m || 0x3f;
  });

  document.getElementById('btnShowAllZones').addEventListener('click', () => {
    state.mapFilterZone = -1;
    renderAllPanels();
  });

  // Interactive SVG Map Hover & Clicks
  const svg = document.getElementById('sgRadarSvg');
  const tip = document.getElementById('mapHoverTooltip');
  svg.addEventListener('mousemove', (ev) => {
    const tEl = ev.target.closest('[data-tip]');
    if (!tEl) {
      tip.style.display = 'none';
      return;
    }
    const rect = svg.getBoundingClientRect();
    tip.textContent = tEl.getAttribute('data-tip');
    tip.style.left = `${Math.min(rect.width - 230, Math.max(8, ev.clientX - rect.left + 12))}px`;
    tip.style.top = `${Math.max(8, ev.clientY - rect.top - 28)}px`;
    tip.style.display = 'block';
  });
  svg.addEventListener('mouseleave', () => {
    tip.style.display = 'none';
  });

  svg.addEventListener('click', (ev) => {
    const badgeHit = ev.target.closest('[data-map-zone-badge]');
    if (badgeHit) {
      const zId = Number(badgeHit.getAttribute('data-map-zone-badge'));
      state.mapFilterZone = state.mapFilterZone === zId ? -1 : zId;
      state.activeZone = zId;
      moveActivePinToZoneIfOutside(zId);
      renderAllPanels();
      return;
    }

    const askHit = ev.target.closest('[data-pick-ask-rate]');
    if (askHit) {
      const rateStr = askHit.getAttribute('data-pick-ask-rate');
      const zAttr = askHit.getAttribute('data-pick-ask-zone');
      if (zAttr !== null) moveActivePinToZoneIfOutside(Number(zAttr));
      document.getElementById('inpBidPerKm').value = rateStr;
      document.getElementById('inpAskPerKm').value = rateStr;
      renderAllPanels();
      return;
    }

    const lmHit = ev.target.closest('[data-lm-id]');
    let chosen;
    let selId = '__custom__';
    if (lmHit) {
      const lm = SG_LANDMARKS.find((x) => x.id === lmHit.getAttribute('data-lm-id'));
      if (lm) {
        chosen = { lat: lm.lat, lon: lm.lon, label: lm.label };
        selId = lm.id;
      }
    } else {
      const rect = svg.getBoundingClientRect();
      const sx = ((ev.clientX - rect.left) / rect.width) * MAP_BOUNDS.w;
      const sy = ((ev.clientY - rect.top) / rect.height) * MAP_BOUNDS.h;
      const c = unprojectSvg(sx, sy);
      chosen = { lat: c.lat, lon: c.lon, label: 'Custom Pin' };
    }
    if (!chosen) return;

    if (state.mapClickMode === 'from') {
      state.fromCoord = chosen;
      document.getElementById('selRiderFrom').value = selId;
    } else if (state.mapClickMode === 'to') {
      state.toCoord = chosen;
      document.getElementById('selRiderTo').value = selId;
    } else {
      state.driverCoord = chosen;
      document.getElementById('selDriverLoc').value = selId;
    }
    state.selectedCellKey = '';
    renderAllPanels();
  });

  // Claim +$250 Demo Margin
  document.getElementById('btnClaimMargin').addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    try {
      showBanner('⏳ Verifying Identity HFS & claiming +$250.00 PUSD margin…', 'info');
      await rxClient.executeViaIdentity(wallet, RideExchangeAbi.claimDemoMargin());
      await refreshAll();
      showBanner('✅ Credited +$250.00 PUSD into your Identity HFS!', 'ok');
    } catch (err) {
      showBanner(`🚫 Margin top-up failed: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  // Manual `matchBlock()`
  document.getElementById('btnMatchBlock').addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    try {
      showBanner('⏳ Clearing discrete-time batch across all 6 Singapore Pickup Zones…', 'info');
      await rxClient.triggerMatchBlock(wallet);
      await refreshAll();
      showBanner('✅ Batch cleared across all 6 Singapore Pickup Zones!', 'ok');
    } catch (err) {
      showBanner(`⚠ ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  // Submit Customer Ride Bid
  document.getElementById('formRiderBid').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (state.busy) return;
    state.busy = true;
    try {
      const bidPerKmCents = Math.round(Number(document.getElementById('inpBidPerKm').value || 1.8) * 100);
      const maxPickupM = Math.round(Number(document.getElementById('inpRiderMaxPickupKm').value || 5.0) * 1000);
      const origReg = classifySgRegime(state.fromCoord.lat, state.fromCoord.lon);
      const destReg = classifySgRegime(state.toCoord.lat, state.toCoord.lon);
      const tripM = computeRoadDistanceM(
        state.fromCoord.lat,
        state.fromCoord.lon,
        state.toCoord.lat,
        state.toCoord.lon
      );
      const neededCents = computeTripFareCeilCents(bidPerKmCents, tripM) + getTollCents(origReg, destReg);

      await wallet.ensureIdentityWithPrompt({
        rpcUrl,
        appName: 'TransitDEX Ride Futures',
      });
      await refreshAll();

      const calls = [];
      if ((state.snap?.myBalanceCents || 0) < neededCents && document.getElementById('chkAutoTopUp').checked) {
        calls.push({
          data: RideExchangeAbi.claimDemoMargin(),
          fnLabel: 'claimDemoMargin()',
        });
      }
      calls.push({
        data: RideExchangeAbi.postRiderBid({
          fromLat: state.fromCoord.lat,
          fromLon: state.fromCoord.lon,
          toLat: state.toCoord.lat,
          toLon: state.toCoord.lon,
          bidPerKmCents,
          maxPickupM,
        }),
        fnLabel: 'postRiderBid()',
      });

      showBanner(
        calls.length > 1
          ? `⏳ Auto-claiming +$250.00 PUSD Margin & posting Rider Bid (${fmtKm(tripM)} @ ${fmtSgd(bidPerKmCents)}/km) in 1 atomic call…`
          : `⏳ Escrowing ${fmtSgd(neededCents)} PUSD & posting Rider Bid (${fmtKm(tripM)} @ ${fmtSgd(bidPerKmCents)}/km)…`,
        'info'
      );
      const { receipt } = await rxClient.executeBatchViaIdentity(wallet, calls, {
        fnLabel: calls.length > 1 ? 'claimMarginAndPostRiderBid()' : 'postRiderBid()',
      });
      const ordBlk = Number(BigInt(receipt.blockNumber));
      state.autoClearAfterBlock = ordBlk;
      await refreshAll();
      showBanner(
        `✅ Rider Bid posted in Block #${ordBlk} (${fmtSgd(neededCents)} escrowed)! Auto-clearing on next block…`,
        'ok'
      );
    } catch (err) {
      showBanner(`🚫 Rider Bid failed: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  // Submit / Update Driver Ask
  document.getElementById('formDriverAsk').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (state.busy) return;
    state.busy = true;
    try {
      const askPerKmCents = Math.round(Number(document.getElementById('inpAskPerKm').value || 1.75) * 100);
      const maxDistanceM = Math.round(Number(document.getElementById('inpDriverMaxDistKm').value || 32) * 1000);
      const maxPickupM = Math.round(Number(document.getElementById('inpDriverMaxPickupKm').value || 5.0) * 1000);
      const remoteBasisCents = Math.round(Number(document.getElementById('inpRemoteBasis').value || 0.4) * 100);
      const crossBorder = document.getElementById('chkCrossBorder').checked;

      await wallet.ensureIdentityWithPrompt({
        rpcUrl,
        appName: 'TransitDEX Ride Futures',
      });

      showBanner(
        `⏳ Listing Car Ask (${fmtSgd(askPerKmCents)}/km, Max ${fmtKm(maxDistanceM)})…`,
        'info'
      );
      const { receipt } = await rxClient.executeViaIdentity(
        wallet,
        RideExchangeAbi.upsertDriverAsk({
          lat: state.driverCoord.lat,
          lon: state.driverCoord.lon,
          askPerKmCents,
          maxDistanceM,
          maxPickupM,
          destMask: state.destMask,
          remoteBasisCents,
          crossBorder,
        })
      );
      const ordBlk = Number(BigInt(receipt.blockNumber));
      state.autoClearAfterBlock = ordBlk;
      await refreshAll();
      const zm = ZONE_META[classifySgRegime(state.driverCoord.lat, state.driverCoord.lon)];
      showBanner(
        `✅ Car Ask posted in Block #${ordBlk} (${zm.title})! Auto-clearing on next block…`,
        'ok'
      );
    } catch (err) {
      showBanner(`🚫 Driver Ask failed: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  // O(1) Driver GPS Ping
  document.getElementById('btnDriverGpsPing').addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    try {
      showBanner('⏳ Updating Car GPS in O(1) (preserving price seniority)…', 'info');
      await rxClient.executeViaIdentity(
        wallet,
        RideExchangeAbi.updateDriverLocation(state.driverCoord.lat, state.driverCoord.lon)
      );
      await refreshAll();
      showBanner('✅ Car GPS updated with seniority preserved!', 'ok');
    } catch (err) {
      showBanner(`🚫 GPS ping failed (list a Car Ask first): ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  // Cancel Driver Ask
  async function handleCancelMyAsk() {
    if (state.busy) return;
    state.busy = true;
    try {
      showBanner('⏳ Cancelling active Car Ask…', 'info');
      await rxClient.executeViaIdentity(wallet, RideExchangeAbi.cancelDriverAsk());
      await refreshAll();
      showBanner('✅ Car Ask removed from book.', 'ok');
    } catch (err) {
      showBanner(`🚫 Cancel failed: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  }
  document.getElementById('btnCancelMyAsk').addEventListener('click', handleCancelMyAsk);

  // Delegated Clicks (Depth Cells, Zone Rows, Quick Chips, Orders & Trips Actions)
  document.addEventListener('click', async (ev) => {
    // 1. Depth Cell Click (`Top 3 Bids` / `Top 3 Asks`)
    const bfCell = ev.target.closest('[data-bf-cell]');
    if (bfCell) {
      const zId = Number(bfCell.getAttribute('data-bf-zone'));
      const pxCents = Number(bfCell.getAttribute('data-bf-px') || 180);
      state.selectedCellKey = bfCell.getAttribute('data-bf-cell') || '';
      state.activeZone = zId;
      moveActivePinToZoneIfOutside(zId);
      const pxStr = (pxCents / 100).toFixed(2);
      document.getElementById('inpBidPerKm').value = pxStr;
      document.getElementById('inpAskPerKm').value = pxStr;
      renderAllPanels();
      return;
    }

    // 2. Zone Runner Row Click
    const zoneBtn = ev.target.closest('[data-select-zone]');
    if (zoneBtn) {
      const zId = Number(zoneBtn.getAttribute('data-select-zone'));
      state.activeZone = zId;
      state.mapFilterZone = state.mapFilterZone === zId ? -1 : zId;
      moveActivePinToZoneIfOutside(zId);
      renderAllPanels();
      return;
    }

    // 3. Quick Price Chips
    const qBid = ev.target.closest('[data-quick-bid]');
    if (qBid) {
      document.getElementById('inpBidPerKm').value = qBid.getAttribute('data-quick-bid');
      updateTicketPreviews();
      return;
    }
    const qAsk = ev.target.closest('[data-quick-ask]');
    if (qAsk) {
      document.getElementById('inpAskPerKm').value = qAsk.getAttribute('data-quick-ask');
      updateTicketPreviews();
      return;
    }

    // 4. Map Click Mode Pills
    const modeBtn = ev.target.closest('[data-map-click-mode]');
    if (modeBtn) {
      const m = modeBtn.getAttribute('data-map-click-mode');
      if (m === 'driver' && state.ticketMode !== 'driver') {
        setTicketMode('driver');
      } else if ((m === 'from' || m === 'to') && state.ticketMode !== 'rider') {
        setTicketMode('rider');
      }
      state.mapClickMode = m;
      document.querySelectorAll('[data-map-click-mode]').forEach((b) => {
        b.classList.toggle('active', b === modeBtn);
      });
      renderAllPanels();
      return;
    }

    // 5. Match Ask from Orders Tab
    const askRow = ev.target.closest('[data-pick-ask-rate]');
    if (askRow && !ev.target.closest('svg')) {
      const rateStr = askRow.getAttribute('data-pick-ask-rate');
      const zAttr = askRow.getAttribute('data-pick-ask-zone');
      state.leftTab = 'exchange';
      setTicketMode('rider');
      if (zAttr !== null) moveActivePinToZoneIfOutside(Number(zAttr));
      document.getElementById('inpBidPerKm').value = rateStr;
      renderAllPanels();
      return;
    }

    // 6. Cancel Driver Ask from Orders Tab
    if (ev.target.closest('[data-cancel-my-ask]')) {
      await handleCancelMyAsk();
      return;
    }

    // 7. Cancel Rider Bid
    const cancelBidBtn = ev.target.closest('[data-cancel-bid]');
    if (cancelBidBtn && !state.busy) {
      state.busy = true;
      const oid = Number(cancelBidBtn.getAttribute('data-cancel-bid'));
      try {
        showBanner(`⏳ Cancelling Rider Bid #${oid} & refunding PUSD…`, 'info');
        await rxClient.executeViaIdentity(wallet, RideExchangeAbi.cancelRiderBid(oid));
        await refreshAll();
        showBanner(`✅ Rider Bid #${oid} cancelled — 100% of escrowed PUSD refunded!`, 'ok');
      } catch (err) {
        showBanner(`🚫 Cancel failed: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
      }
      return;
    }

    // 8. Confirm Boarding
    const pickupBtn = ev.target.closest('[data-confirm-pickup]');
    if (pickupBtn && !state.busy) {
      state.busy = true;
      const fid = Number(pickupBtn.getAttribute('data-confirm-pickup'));
      try {
        showBanner(`⏳ Confirming passenger boarding on Trip #${fid}…`, 'info');
        await rxClient.executeViaIdentity(wallet, RideExchangeAbi.confirmPickup(fid));
        await refreshAll();
        showBanner(`🚕 Trip #${fid} IN PROGRESS — meter running!`, 'ok');
      } catch (err) {
        showBanner(`🚫 Boarding confirmation failed: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
      }
      return;
    }

    // 9. Complete Ride & Release Escrow
    const compBtn = ev.target.closest('[data-complete-ride]');
    if (compBtn && !state.busy) {
      state.busy = true;
      const fid = Number(compBtn.getAttribute('data-complete-ride'));
      const fut = (state.snap?.futures || []).find((x) => x.futuresId === fid);
      try {
        showBanner(`⏳ Signing completeRide(#${fid}) & releasing escrow to Driver…`, 'info');
        await rxClient.executeViaIdentity(wallet, RideExchangeAbi.completeRide(fid), {
          extraIdentityTargets: fut?.driverIdentity ? [fut.driverIdentity] : [],
        });
        await refreshAll();
        showBanner(
          `🎉 Trip #${fid} settled! Escrowed ${fut ? fmtSgd(fut.totalCents) : ''} PUSD released to Driver!`,
          'ok'
        );
      } catch (err) {
        showBanner(`🚫 Settlement failed: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
      }
      return;
    }

    // 10. Cancel Pre-Pickup Futures
    const canFutBtn = ev.target.closest('[data-cancel-futures]');
    if (canFutBtn && !state.busy) {
      state.busy = true;
      const fid = Number(canFutBtn.getAttribute('data-cancel-futures'));
      try {
        showBanner(`⏳ Cancelling pre-pickup Trip #${fid}…`, 'info');
        await rxClient.executeViaIdentity(wallet, RideExchangeAbi.cancelRideFutures(fid));
        await refreshAll();
        showBanner(`✅ Trip #${fid} cancelled and margin settled.`, 'ok');
      } catch (err) {
        showBanner(`🚫 Cancel failed: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
      }
    }
  });
}

async function boot() {
  populateLandmarkSelects();
  bindEvents();

  const headerApi = mountSlxUnifiedHeader({
    mountEl: document.getElementById('slxUnifiedHeaderMount'),
    currentAppId: 'rides',
    title: 'TransitDEX — Ride Service Futures',
    subtitle: '6-Zone Bid/Ask Orderbook & Physical Delivery Escrow',
    wallet,
    onEndpointChange: (newRpc) => {
      rpcUrl = newRpc;
      refreshAll();
    },
    onWalletChange: () => {
      refreshAll();
    },
  });

  if (headerApi?.contextSlotEl) {
    mountHfsRegistryDropdown({
      container: headerApi.contextSlotEl,
      typeName: 'RIDE_EXCHANGE',
      wallet,
      rpcUrlFn: () => rpcUrl,
      onSelect: (entry) => {
        if (entry?.primaryAddr) {
          rxClient.exchangeAddr = entry.primaryAddr.toLowerCase();
          rxClient.overview = null;
          refreshAll();
        }
      },
    });
  }

  renderAllPanels();
  await refreshAll();

  slxWatchChainApp({
    rpcUrl: () => rpcUrl,
    filter: {
      topics: [
        [
          RIDE_EXCHANGE_TOPICS.DRIVER_ASK_POSTED,
          RIDE_EXCHANGE_TOPICS.DRIVER_LOC_UPDATED,
          RIDE_EXCHANGE_TOPICS.RIDER_BID_POSTED,
          RIDE_EXCHANGE_TOPICS.ORDER_CANCELLED,
          RIDE_EXCHANGE_TOPICS.RIDE_MATCHED,
          RIDE_EXCHANGE_TOPICS.RIDE_PICKUP,
          RIDE_EXCHANGE_TOPICS.RIDE_COMPLETED,
          RIDE_EXCHANGE_TOPICS.RIDE_CANCELLED,
          RIDE_EXCHANGE_TOPICS.BLOCK_MATCHED,
        ],
      ],
    },
    onRefresh: (meta) => refreshAll(meta),
  });
}

boot();
