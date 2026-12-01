/**
 * Event Exchange — Peer-to-Peer PaperUSD (PUSD) Outcomes & Bonded BFT Event Oracle
 * (`app-sources/betting/app.js`, SuperLexicon HFS v2.0.0)
 *
 * Implements:
 *  - Return-per-1-PUSD Support YES Bids (`placeBidByReturn`) & Counter NO Asks (`placeAskByReturn`)
 *  - 100% PaperUSD (`PUSD` AssetLedger) Prefunding into Exchange Escrow on Placement
 *  - Secondary Trading / Early Exits (`sellBoughtWager` for YES Support, `closeShortLiability` for NO Counter)
 *    requiring 0.00 PUSD additional cash
 *  - Mandatory Verified `HFS_TYPE_EVENT_ORACLE` Listing Gate + Live Moving Median Probability Feed
 *    + M-of-N Quorum Final Resolution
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
  EVENT_OUTCOME,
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
import { mountSlxUnifiedHeader } from '@superlexicon/sdk/ui';
import { mountHfsRegistryDropdown } from '@superlexicon/sdk/hfs-deployers';

let rpcUrl = getDefaultNodeWsUrl();
const wallet = new SlxWalletManager();
const bxClient = new BettingExchangeClient({ rpcUrlFn: () => rpcUrl });

const handleCache = new Map();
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
  showAllSettled: false,
  ticketSide: BET_SIDE.BID, // 1 = Support YES (Bid), 2 = Counter NO (Ask)
  quoteMode: 'return', // 'return' | 'prob'
  portfolioTab: typeof window !== 'undefined' && window.location.hash === '#blotter' ? 'blotter' : 'positions',
  full: null,
  blotter: { items: [], counts: { all: 0, order: 0, fulfilment: 0, subscription: 0, redemption: 0 }, scopes: [] },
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

function cleanProtocolLabel(s) {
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
    const nick = cleanProtocolLabel(await readOnChainIdentityNickname(rpcUrl, clean));
    const label = nick ? `${nick} · ${tag4}` : shortAddr(clean);
    handleCache.set(clean, label);
    return label;
  } catch (_) {
    return shortAddr(clean);
  }
}

function getSelectedMarket() {
  const markets = state.full?.markets || [];
  if (!markets.length) return null;
  if (state.selectedEventId) {
    const found = markets.find((m) => m.eventId === state.selectedEventId);
    if (found) return found;
  }
  if (state.full?.activeEventId) {
    const activeTarget = markets.find((m) => m.eventId === state.full.activeEventId);
    if (activeTarget) return activeTarget;
  }
  const activeWithBook = [...markets]
    .reverse()
    .find(
      (m) =>
        m.status === BET_MARKET_STATUS.ACTIVE &&
        ((m.bestBidBps || 0) > 0 || (m.bestAskBps || 0) > 0)
    );
  if (activeWithBook) return activeWithBook;
  const newestActive = [...markets].reverse().find((m) => m.status === BET_MARKET_STATUS.ACTIVE);
  return newestActive || markets[markets.length - 1];
}

function getCurrentTicketPriceBps() {
  if (state.quoteMode === 'return') {
    const retPusd = Math.max(0.02, Number(document.getElementById('inpNetReturnUsd')?.value || 1.5));
    const retBps = Math.round(retPusd * 10_000);
    return state.ticketSide === BET_SIDE.BID
      ? bidPriceFromMinReturnBps(retBps)
      : askPriceFromMaxReturnBps(retBps);
  }
  const pct = Math.max(1, Math.min(99, Number(document.getElementById('inpProbPct')?.value || 40)));
  return Math.round(pct * 100);
}

function setTicketFromPriceBps(priceBps) {
  const p = Math.max(100, Math.min(9900, Math.round(Number(priceBps || 4000))));
  const retPusd = ((LOT_PAYOUT_UNITS - p) / p).toFixed(2);
  const pct = (p / 100).toFixed(2);
  const retEl = document.getElementById('inpNetReturnUsd');
  const probEl = document.getElementById('inpProbPct');
  if (retEl) retEl.value = retPusd;
  if (probEl) probEl.value = pct;
  renderOrderPreview();
}

function getActiveMyIdentity() {
  return String(
    wallet.getIdentityRecord?.()?.identityAddr || wallet.getActiveIdentityAddress?.() || ''
  ).toLowerCase();
}

function renderKpis() {
  const full = state.full;
  if (!full) return;

  const myId = getActiveMyIdentity();
  const mkt = getSelectedMarket();

  document.getElementById('kpiExchangeLabel').textContent = 'P2P PaperUSD Event Exchange';
  document.getElementById('kpiExchangeAddrs').textContent = `Exchange ${shortAddr(
    full.exchangeAddr
  )} · Oracle ${mkt?.oracleAddr ? shortAddr(mkt.oracleAddr) : 'Verified'}`;

  document.getElementById('kpiMyBankroll').textContent = formatEventPusdUnits(
    full.portfolio?.walletBalanceUnits || 0
  );
  document.getElementById('kpiMyIdentity').textContent = myId
    ? `ID ${shortAddr(myId)}`
    : 'Verified Identity on 1st Action';

  const totalOpenPairs = full.markets.reduce((s, m) => s + (m.openPairs || 0), 0);
  const totalResting = full.markets.reduce((s, m) => s + (m.restingEscrowUnits || 0), 0);
  document.getElementById('kpiLockedEscrow').textContent = formatEventPusdUnits(
    full.overview.lockedEscrowUnits
  );
  document.getElementById('kpiEscrowSub').textContent = `${totalOpenPairs.toLocaleString()} Open Pairs • ${formatEventPusdUnits(
    totalResting
  )} Resting`;

  const totalMatchedUnits = full.markets.reduce((s, m) => s + (m.totalMatchedLots || 0), 0);
  const totalSettledUnits = full.markets.reduce((s, m) => s + (m.totalSettledPayout || 0), 0);
  document.getElementById('kpiMatchedVolume').textContent = `${totalMatchedUnits.toLocaleString()} Units`;
  document.getElementById('kpiSettledStats').textContent = `${formatEventPusdUnits(totalSettledUnits)} Settled`;
}

function renderMarketsStrip() {
  const wrap = document.getElementById('eventMarketsStrip');
  if (!wrap) return;
  const markets = state.full?.markets || [];
  if (!markets.length) {
    wrap.innerHTML = `<div class="bx-panel mono" style="font-size:0.76rem;color:#94a3b8;">No Event Markets listed yet — click <strong>+ List Event</strong> to register a bonded EventOracle market.</div>`;
    return;
  }

  const selectedMkt = getSelectedMarket();
  const sortedMarkets = [...markets].sort((a, b) => {
    const aSettled =
      a.status === BET_MARKET_STATUS.SETTLED || a.oracleDetails?.status === ORACLE_EVENT_STATUS.FINALIZED
        ? 1
        : 0;
    const bSettled =
      b.status === BET_MARKET_STATUS.SETTLED || b.oracleDetails?.status === ORACLE_EVENT_STATUS.FINALIZED
        ? 1
        : 0;
    if (aSettled !== bSettled) return aSettled - bSettled;
    const aHasBook = (a.bestBidBps || 0) + (a.bestAskBps || 0) > 0 ? 1 : 0;
    const bHasBook = (b.bestBidBps || 0) + (b.bestAskBps || 0) > 0 ? 1 : 0;
    if (!aSettled && aHasBook !== bHasBook) return bHasBook - aHasBook;
    return b.marketIdx - a.marketIdx;
  });

  const activeList = sortedMarkets.filter(
    (m) =>
      m.status !== BET_MARKET_STATUS.SETTLED &&
      m.oracleDetails?.status !== ORACLE_EVENT_STATUS.FINALIZED
  );
  const settledList = sortedMarkets.filter(
    (m) =>
      m.status === BET_MARKET_STATUS.SETTLED ||
      m.oracleDetails?.status === ORACLE_EVENT_STATUS.FINALIZED
  );
  const visibleSettled = state.showAllSettled
    ? settledList
    : settledList.filter(
        (m, idx) => idx < 6 || (selectedMkt && m.eventId === selectedMkt.eventId)
      );
  const displayMarkets = [...activeList, ...visibleSettled];
  const hiddenSettledCount = Math.max(0, settledList.length - visibleSettled.length);

  const cardsHtml = displayMarkets
    .map((m) => {
      const det = m.oracleDetails;
      const title = cleanProtocolLabel(det?.title || `Event ${m.eventId.slice(0, 10)}…`);
      const cat = det?.category || 'EVENT';
      const isSelected = selectedMkt
        ? m.eventId === selectedMkt.eventId
        : m.eventId === state.selectedEventId;
      const isSettled =
        m.status === BET_MARKET_STATUS.SETTLED || det?.status === ORACLE_EVENT_STATUS.FINALIZED;
      const retFmt = formatReturnPerPusd(m.oracleNetReturnBps);
      const poolUnits = m.openPairs * LOT_PAYOUT_UNITS + m.restingEscrowUnits;
      const hasBook = (m.bestBidBps || 0) > 0 || (m.bestAskBps || 0) > 0;

      const statusBadge = isSettled
        ? `<span class="bx-ora-tag mono" style="color:#fbbf24;">🏁 ${escapeHtml(
            OUTCOME_LABELS[m.finalOutcome || det?.finalOutcome || 0]
          )}</span>`
        : hasBook
        ? `<span class="bx-ora-tag mono">🟢 Bid ${(m.bestBidBps / 100).toFixed(1)}% · Ask ${(
            m.bestAskBps / 100
          ).toFixed(1)}%</span>`
        : `<span class="bx-ora-tag mono">🔮 ${m.oracleQuorumM}-of-${m.oracleReporterCount} BFT</span>`;

      const probLine = isSettled
        ? `<strong class="mono bx-amber">${escapeHtml(
            OUTCOME_LABELS[m.finalOutcome || det?.finalOutcome || 0]
          )}</strong>`
        : `<strong class="mono bx-cyan">${(m.oracleProbBps / 100).toFixed(
            2
          )}%</strong> <span class="mono bx-emerald">${retFmt.shortStr}/1 PUSD (${retFmt.grossMultStr})</span>`;

      return `
        <button type="button" class="bx-mkt-card ${isSelected ? 'active' : ''}" data-select-event="${m.eventId}">
          <div class="bx-mkt-top">
            <span class="bx-cat-tag mono">${escapeHtml(cat)}</span>
            ${statusBadge}
          </div>
          <div class="bx-mkt-title">${escapeHtml(title)}</div>
          <div class="bx-mkt-bot">
            <div>${probLine}</div>
            <span class="mono" style="color:#94a3b8;">Escrow ${formatEventPusdUnits(poolUnits, 0)}</span>
          </div>
        </button>
      `;
    })
    .join('');

  const toggleCardHtml =
    hiddenSettledCount > 0
      ? `<button type="button" class="bx-mkt-card" data-toggle-settled="1" style="justify-content:center;align-items:center;border-style:dashed;">
           <strong class="mono bx-cyan">+ Show ${hiddenSettledCount} Earlier Resolved Events</strong>
           <span class="mono" style="font-size:0.68rem;color:#94a3b8;">${markets.length} total markets on-chain</span>
         </button>`
      : state.showAllSettled && settledList.length > 6
      ? `<button type="button" class="bx-mkt-card" data-toggle-settled="1" style="justify-content:center;align-items:center;border-style:dashed;">
           <strong class="mono bx-cyan">− Hide Earlier Resolved Events</strong>
         </button>`
      : '';

  wrap.innerHTML = cardsHtml + toggleCardHtml;
}

function renderOracleChart(det, summary) {
  const svg = document.getElementById('oracleHistorySvg');
  if (!svg) return;
  const W = 520;
  const H = 175;
  const padL = 42;
  const padR = 14;
  const padT = 14;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const pts = det?.history?.length
    ? det.history
    : [{ block: summary?.lastMatchBlock || 1, probBps: summary?.oracleProbBps || 5000 }];

  const probs = pts.map((p) => p.probBps);
  if (summary?.bestBidBps) probs.push(summary.bestBidBps);
  if (summary?.bestAskBps) probs.push(summary.bestAskBps);

  const minP = Math.max(100, Math.min(...probs) - 600);
  const maxP = Math.min(9900, Math.max(...probs) + 600);
  const spanP = Math.max(400, maxP - minP);

  const xOf = (i) =>
    pts.length <= 1 ? padL + plotW / 2 : padL + (i / (pts.length - 1)) * plotW;
  const yOf = (p) => padT + (1 - (p - minP) / spanP) * plotH;

  const gridLines = [0, 0.5, 1]
    .map((f) => {
      const pv = minP + f * spanP;
      const y = yOf(pv).toFixed(1);
      const ret = formatReturnPerPusd(netReturnBpsFromPrice(pv));
      return `
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(71,85,105,0.32)" stroke-dasharray="3,3" />
        <text x="4" y="${Number(y) + 3}" fill="#64748b" font-size="9.5" font-family="JetBrains Mono, monospace">${(
        pv / 100
      ).toFixed(0)}%</text>
        <text x="${W - padR - 2}" y="${Number(y) - 3}" text-anchor="end" fill="rgba(52,211,153,0.65)" font-size="8.5" font-family="JetBrains Mono, monospace">${ret.shortStr}/1 PUSD</text>
      `;
    })
    .join('');

  const polyPts = pts.map((pt, idx) => `${xOf(idx).toFixed(1)},${yOf(pt.probBps).toFixed(1)}`).join(' ');
  const areaPts =
    pts.length > 1
      ? `${xOf(0).toFixed(1)},${(padT + plotH).toFixed(1)} ${polyPts} ${xOf(pts.length - 1).toFixed(
          1
        )},${(padT + plotH).toFixed(1)}`
      : '';

  let bookBands = '';
  if (summary?.bestBidBps > 0) {
    const yb = yOf(summary.bestBidBps).toFixed(1);
    bookBands += `<line x1="${padL}" y1="${yb}" x2="${W - padR}" y2="${yb}" stroke="rgba(16,185,129,0.55)" stroke-dasharray="4,2" />`;
  }
  if (summary?.bestAskBps > 0) {
    const ya = yOf(summary.bestAskBps).toFixed(1);
    bookBands += `<line x1="${padL}" y1="${ya}" x2="${W - padR}" y2="${ya}" stroke="rgba(249,115,22,0.55)" stroke-dasharray="4,2" />`;
  }

  const lastPt = pts[pts.length - 1];
  const lx = xOf(pts.length - 1).toFixed(1);
  const ly = yOf(lastPt.probBps).toFixed(1);

  svg.innerHTML = `
    <defs>
      <linearGradient id="bxOraGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.34" />
        <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.0" />
      </linearGradient>
    </defs>
    ${gridLines}
    ${bookBands}
    ${areaPts ? `<polygon points="${areaPts}" fill="url(#bxOraGrad)" />` : ''}
    ${
      pts.length > 1
        ? `<polyline fill="none" stroke="#38bdf8" stroke-width="2.4" points="${polyPts}" />`
        : ''
    }
    <circle cx="${lx}" cy="${ly}" r="4.5" fill="#34d399" stroke="#040914" stroke-width="1.5" />
    <text x="${padL}" y="${H - 5}" fill="#64748b" font-size="9" font-family="JetBrains Mono, monospace">Blk #${
    pts[0].block
  }</text>
    <text x="${W - padR}" y="${H - 5}" text-anchor="end" fill="#94a3b8" font-size="9" font-family="JetBrains Mono, monospace">Blk #${
    lastPt.block
  } (${pts.length} updates)</text>
  `;
}

async function renderOraclePanel() {
  const mkt = getSelectedMarket();
  if (!mkt) return;
  const det = mkt.oracleDetails;
  const myId = getActiveMyIdentity();

  document.getElementById('lblEventCategory').textContent = `${
    det?.category || 'VERIFIED'
  } • ORACLE ${shortAddr(mkt.oracleAddr)}`;
  document.getElementById('lblEventTitle').textContent = cleanProtocolLabel(
    det?.title || `Event ${mkt.eventId.slice(0, 14)}…`
  );
  document.getElementById('lblEventSource').textContent = cleanProtocolLabel(
    det?.sourceSpec || 'Verified M-of-N Bonded Identity Committee'
  );
  document.getElementById('badgeOracleQuorum').textContent = `${mkt.oracleQuorumM}-of-${mkt.oracleReporterCount} BFT Quorum`;

  const isFinal =
    mkt.status === BET_MARKET_STATUS.SETTLED || det?.status === ORACLE_EVENT_STATUS.FINALIZED;
  const retFmt = formatReturnPerPusd(mkt.oracleNetReturnBps);

  document.getElementById('oraLiveProb').textContent = isFinal
    ? OUTCOME_LABELS[mkt.finalOutcome || det?.finalOutcome || 0]
    : `${(mkt.oracleProbBps / 100).toFixed(2)}%`;
  document.getElementById('oraFairReturn').textContent = isFinal
    ? 'RESOLVED'
    : `${retFmt.shortStr} (${retFmt.grossMultStr})`;
  document.getElementById('oraTotalBond').textContent = det
    ? formatEventPusdUnits(det.totalBondedUnits, 0)
    : '300+ PUSD';
  document.getElementById('oraResolveBlk').textContent = det
    ? `#${det.earliestResolveBlock}`
    : 'Live';
  document.getElementById('lblChartSeq').textContent = `Seq #${mkt.oracleProbSeq}`;

  renderOracleChart(det, state.full?.snapshot?.summary || mkt);

  const settleBtn = document.getElementById('btnSettleMarket');
  const curBlk = state.full?.overview?.blockNumber || 0;
  const canFinalizeOracle =
    det?.status === ORACLE_EVENT_STATUS.QUORUM_REACHED &&
    curBlk >= det.quorumBlock + det.challengeBlocks;
  if (
    settleBtn &&
    mkt.status === BET_MARKET_STATUS.ACTIVE &&
    (det?.status === ORACLE_EVENT_STATUS.FINALIZED || canFinalizeOracle)
  ) {
    settleBtn.style.display = 'inline-flex';
  } else if (settleBtn) {
    settleBtn.style.display = 'none';
  }

  const listEl = document.getElementById('oracleReportersList');
  if (listEl && det?.reporters?.length) {
    const handles = await Promise.all(det.reporters.map((r) => resolveHandle(r.reporter)));
    listEl.innerHTML = det.reporters
      .map((r, i) => {
        const voteTag =
          r.voteOutcome === EVENT_OUTCOME.YES
            ? '<span class="bx-emerald">VOTE: YES</span>'
            : r.voteOutcome === EVENT_OUTCOME.NO
            ? '<span class="bx-rose">VOTE: NO</span>'
            : r.voteOutcome === EVENT_OUTCOME.VOID
            ? '<span class="bx-amber">VOTE: VOID</span>'
            : `<span class="bx-cyan">${(r.probBps / 100).toFixed(2)}%</span>`;
        const rRet = formatReturnPerPusd(netReturnBpsFromPrice(r.probBps));
        return `
          <div class="bx-rep-row mono">
            <div>
              <strong style="color:#f1f5f9;">#${i + 1} ${escapeHtml(handles[i])}</strong>
              <div style="font-size:0.63rem;color:#64748b;">Blk #${r.probBlock} • Implied ${rRet.shortStr}/1 PUSD</div>
            </div>
            <div style="text-align:right;">
              ${voteTag}
            </div>
          </div>
        `;
      })
      .join('');
  }

  const consoleEl = document.getElementById('reporterConsoleBox');
  const isAssignedReporter =
    myId && det?.reporters?.some((r) => r.reporter.toLowerCase() === myId);
  if (consoleEl && isAssignedReporter && det.status !== ORACLE_EVENT_STATUS.FINALIZED) {
    const canVote = curBlk >= det.earliestResolveBlock;
    consoleEl.style.display = 'flex';
    consoleEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong class="mono bx-cyan">🔮 You Are an Assigned Bonded Oracle Reporter</strong>
        <span class="mono" style="font-size:0.65rem;color:#94a3b8;">Bond: ${formatEventPusdUnits(
          state.full?.myReporterBond?.stakedBond || 0
        )}</span>
      </div>
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
        <input type="number" id="inpRepProbPct" min="1" max="99" step="0.5" value="${(
          mkt.oracleProbBps / 100
        ).toFixed(1)}" style="width:90px;padding:5px 7px;border-radius:6px;border:1px solid #334155;background:#040812;color:#fff;font-family:monospace;" />
        <button type="button" class="bx-btn bx-btn-xs bx-btn-cyan" data-rep-submit-prob="1">📡 Publish Prob %</button>
        ${
          canVote
            ? `
          <button type="button" class="bx-btn bx-btn-xs bx-btn-emerald" data-rep-vote="1">Vote YES</button>
          <button type="button" class="bx-btn bx-btn-xs bx-btn-rose" data-rep-vote="2">Vote NO</button>
        `
            : `<span class="mono" style="font-size:0.64rem;color:#64748b;">Outcome voting unlocks @ #${det.earliestResolveBlock}</span>`
        }
      </div>
    `;
  } else if (consoleEl) {
    consoleEl.style.display = 'none';
  }
}

function renderOrderbook() {
  const snap = state.full?.snapshot;
  const mkt = getSelectedMarket();
  const askEl = document.getElementById('askLadderRows');
  const bidEl = document.getElementById('bidLadderRows');
  const spreadEl = document.getElementById('bookSpreadBar');
  const pendEl = document.getElementById('pendingOrdersList');
  if (!askEl || !bidEl || !mkt) return;

  const asks = snap?.asks || [];
  const bids = snap?.bids || [];
  const maxUnits = Math.max(
    1,
    ...asks.map((a) => a.totalLots),
    ...bids.map((b) => b.totalLots)
  );

  const summary = snap?.summary || mkt;
  const lastPx = summary.lastClearingPriceBps || mkt.oracleProbBps;
  const lastRet = formatReturnPerPusd(netReturnBpsFromPrice(lastPx));
  document.getElementById('lblLastCleared').textContent = `Last: ${(lastPx / 100).toFixed(
    2
  )}% (${lastRet.shortStr}/1 PUSD)`;

  // Render Asks with highest price (lowest return) at top so best Counter Ask sits directly above spread!
  const asksDisplay = [...asks].slice(0, 7).reverse();
  if (!asksDisplay.length) {
    askEl.innerHTML = `<div class="mono" style="padding:14px 8px;color:#64748b;font-size:0.71rem;text-align:center;">No resting Counter NO Asks — place a Counter NO Ask to quote the opposing side</div>`;
  } else {
    askEl.innerHTML = asksDisplay
      .map((a) => {
        const ret = formatReturnPerPusd(a.netReturnBps);
        const noEscrowPerUnit = LOT_PAYOUT_UNITS - a.priceBps;
        const totalNoEscrow = a.totalLots * noEscrowPerUnit;
        const pctW = Math.min(100, Math.round((a.totalLots / maxUnits) * 100));
        return `
          <div class="bx-lvl-row ask" data-click-book-price="${a.priceBps}" data-click-book-side="ask" title="Click to cross this Counter NO Ask at ${ret.shortStr}/1 PUSD">
            <div class="bx-lvl-bar" style="width:${pctW}%;"></div>
            <span class="bx-amber"><strong>${ret.shortStr}</strong> <small style="opacity:0.75;">(${ret.grossMultStr})</small></span>
            <span>${(a.priceBps / 100).toFixed(2)}%</span>
            <span style="color:#fdba74;">${(noEscrowPerUnit / 10000).toFixed(2)} NO</span>
            <span style="text-align:right;">${a.totalLots.toLocaleString()}</span>
            <span style="text-align:right;color:#fde68a;">${formatEventPusdUnits(totalNoEscrow)}</span>
          </div>
        `;
      })
      .join('');
  }

  const oraRet = formatReturnPerPusd(summary.oracleNetReturnBps);
  const spreadTxt =
    summary.bestBidBps > 0 && summary.bestAskBps > 0
      ? `Spread: ${((summary.bestAskBps - summary.bestBidBps) / 100).toFixed(2)}%`
      : 'Open Spread';
  spreadEl.innerHTML = `
    <span>🔮 Oracle Fair: ${(summary.oracleProbBps / 100).toFixed(2)}% &bull; ${oraRet.shortStr}/1 PUSD (${oraRet.grossMultStr})</span>
    <span>${spreadTxt}</span>
  `;

  const bidsDisplay = bids.slice(0, 7);
  if (!bidsDisplay.length) {
    bidEl.innerHTML = `<div class="mono" style="padding:14px 8px;color:#64748b;font-size:0.71rem;text-align:center;">No resting Support YES Bids — place a Support YES Bid to back this outcome</div>`;
  } else {
    bidEl.innerHTML = bidsDisplay
      .map((b) => {
        const ret = formatReturnPerPusd(b.netReturnBps);
        const totalYesEscrow = b.totalLots * b.priceBps;
        const pctW = Math.min(100, Math.round((b.totalLots / maxUnits) * 100));
        return `
          <div class="bx-lvl-row bid" data-click-book-price="${b.priceBps}" data-click-book-side="bid" title="Click to cross this Support YES Bid at ${ret.shortStr}/1 PUSD">
            <div class="bx-lvl-bar" style="width:${pctW}%;"></div>
            <span class="bx-emerald"><strong>${ret.shortStr}</strong> <small style="opacity:0.75;">(${ret.grossMultStr})</small></span>
            <span>${(b.priceBps / 100).toFixed(2)}%</span>
            <span style="color:#6ee7b7;">${(b.priceBps / 10000).toFixed(2)} YES</span>
            <span style="text-align:right;">${b.totalLots.toLocaleString()}</span>
            <span style="text-align:right;color:#a7f3d0;">${formatEventPusdUnits(totalYesEscrow)}</span>
          </div>
        `;
      })
      .join('');
  }

  const pending = snap?.pendingOrders || [];
  document.getElementById('lblPendingCount').textContent = `${pending.length} Pending`;
  if (!pending.length) {
    pendEl.innerHTML = `<span style="color:#64748b;">0 un-ingested orders — next placement enters sealed current-block cohort</span>`;
  } else {
    pendEl.innerHTML = pending
      .map((p) => {
        const r = formatReturnPerPusd(netReturnBpsFromPrice(p.priceBps));
        return `<div style="display:flex;justify-content:space-between;">
          <span class="${p.side === BET_SIDE.BID ? 'bx-emerald' : 'bx-amber'}">#${p.orderId} ${
          p.side === BET_SIDE.BID ? 'YES BID' : 'NO ASK'
        } ${r.shortStr}/1 PUSD (${(p.priceBps / 100).toFixed(1)}%)</span>
          <span>${p.remLots} units${p.closeLots > 0 ? ` (${p.closeLots} exit)` : ''} @ Blk #${
          p.blockNumber
        }</span>
        </div>`;
      })
      .join('');
  }
}

function renderOrderPreview() {
  const box = document.getElementById('orderPreviewBox');
  const submitBtn = document.getElementById('btnSubmitOrder');
  if (!box || !submitBtn) return;

  const mkt = getSelectedMarket();
  const priceBps = getCurrentTicketPriceBps();
  const units = Math.max(1, Math.floor(Number(document.getElementById('inpOrderLots')?.value || 100)));

  if (!priceBps) {
    box.innerHTML = `<span class="bx-rose">Enter a valid Return per 1 PUSD (0.02 – 90.00) or Probability (1% – 99%).</span>`;
    return;
  }

  const pos = (state.full?.portfolio?.positions || []).find((p) => p.eventId === mkt?.eventId);
  const availClose =
    state.ticketSide === BET_SIDE.BID ? pos?.shortLots || 0 : pos?.longLots || 0;
  const closeUnits = Math.min(units, availClose);
  const openUnits = units - closeUnits;

  const retFmt = formatReturnPerPusd(netReturnBpsFromPrice(priceBps));
  const isBid = state.ticketSide === BET_SIDE.BID;

  if (isBid) {
    const escrowNow = openUnits * priceBps;
    const yesPayout = openUnits * LOT_PAYOUT_UNITS;
    const exitRelease = closeUnits * (LOT_PAYOUT_UNITS - priceBps);
    box.innerHTML = `
      <div class="bx-prev-line">
        <span>Target Support YES Return:</span>
        <strong class="mono bx-emerald">${retFmt.netStr} / 1 PUSD (${retFmt.grossMultStr})</strong>
      </div>
      <div class="bx-prev-line">
        <span>Implied Prob / Max PUSD per Unit:</span>
        <span class="mono">${(priceBps / 100).toFixed(2)}% (${(priceBps / 10000).toFixed(4)} PUSD / unit)</span>
      </div>
      ${
        closeUnits > 0
          ? `<div class="bx-prev-line bx-cyan"><span>⚡ Auto Counter-NO Netting:</span><strong class="mono">Closes ${closeUnits} NO units (0 PUSD cash, releases ~${formatEventPusdUnits(exitRelease)})</strong></div>`
          : ''
      }
      <div class="bx-prev-line" style="border-top:1px solid rgba(71,85,105,0.45);padding-top:5px;">
        <span><strong>Escrowed Now from Wallet:</strong></span>
        <strong class="mono bx-cyan">${formatEventPusdUnits(escrowNow)}</strong>
      </div>
      <div class="bx-prev-line">
        <span>Resolution if Event OCCURS (YES):</span>
        <strong class="mono bx-emerald">${formatEventPusdUnits(yesPayout)} (${
      openUnits > 0 ? `+${formatEventPusdUnits(yesPayout - escrowNow)} net` : 'NO Position Closed'
    })</strong>
      </div>
    `;
    submitBtn.className = 'bx-btn bx-btn-emerald bx-btn-lg';
    submitBtn.textContent =
      closeUnits === units
        ? `🛡️ Close ${closeUnits} NO Units Early (0 Extra PUSD)`
        : `🔒 Prefund ${formatEventPusdUnits(escrowNow)} & Place YES Bid`;
  } else {
    const noEscrowPerUnit = LOT_PAYOUT_UNITS - priceBps;
    const escrowNow = openUnits * noEscrowPerUnit;
    const noPayout = openUnits * LOT_PAYOUT_UNITS;
    const saleCash = closeUnits * priceBps;
    box.innerHTML = `
      <div class="bx-prev-line">
        <span>Max Return Offered to YES Side:</span>
        <strong class="mono bx-amber">${retFmt.netStr} / 1 PUSD (${retFmt.grossMultStr})</strong>
      </div>
      <div class="bx-prev-line">
        <span>Implied Prob / NO Escrow per Unit:</span>
        <span class="mono">${(priceBps / 100).toFixed(2)}% (${(noEscrowPerUnit / 10000).toFixed(4)} PUSD / unit)</span>
      </div>
      ${
        closeUnits > 0
          ? `<div class="bx-prev-line bx-cyan"><span>⚡ Auto Support-YES Netting:</span><strong class="mono">Closes ${closeUnits} YES units (0 PUSD cash, receives ~${formatEventPusdUnits(saleCash)})</strong></div>`
          : ''
      }
      <div class="bx-prev-line" style="border-top:1px solid rgba(71,85,105,0.45);padding-top:5px;">
        <span><strong>Counter-Escrow Debited Now:</strong></span>
        <strong class="mono bx-amber">${formatEventPusdUnits(escrowNow)}</strong>
      </div>
      <div class="bx-prev-line">
        <span>Resolution if Event Does NOT Occur (NO):</span>
        <strong class="mono bx-emerald">${formatEventPusdUnits(noPayout)} (${
      openUnits > 0 ? `+${formatEventPusdUnits(noPayout - escrowNow)} net` : 'YES Position Closed'
    })</strong>
      </div>
    `;
    submitBtn.className = 'bx-btn bx-btn-amber bx-btn-lg';
    submitBtn.textContent =
      closeUnits === units
        ? `⚡ Close ${closeUnits} YES Units Early (0 Extra PUSD)`
        : `🔒 Prefund ${formatEventPusdUnits(escrowNow)} & Place Counter NO Ask`;
  }
  if (mkt?.cbHalted) {
    submitBtn.disabled = true;
    submitBtn.textContent = `🚨 Circuit Breaker Suspended (${mkt.cbReasonLabel || 'Shock Halt'}) — Cancels Open`;
  }
}

function renderPortfolio() {
  const full = state.full;
  const posBody = document.getElementById('tbodyPositions');
  const ordBody = document.getElementById('tbodyOpenOrders');
  if (!posBody || !ordBody || !full) return;

  const byEvent = new Map(full.markets.map((m) => [m.eventId, m]));
  const positions = full.portfolio?.positions || [];

  if (!positions.length) {
    posBody.innerHTML = `<tr><td colspan="7" class="mono" style="color:#64748b;text-align:center;padding:18px;">No open YES (Support) or NO (Counter) positions yet. Place a Support YES Bid or Counter NO Ask above!</td></tr>`;
  } else {
    const rows = [];
    for (const p of positions) {
      const m = byEvent.get(p.eventId);
      const title = cleanProtocolLabel(m?.oracleDetails?.title || `Event ${p.eventId.slice(0, 10)}…`);
      const markPx = m?.oracleProbBps || 5000;

      if (p.longLots > 0 || p.reservedLongLots > 0) {
        const totYes = p.longLots + p.reservedLongLots;
        const markVal = totYes * markPx;
        rows.push(`
          <tr>
            <td><strong>${escapeHtml(title)}</strong></td>
            <td><span class="bx-badge bx-badge-emerald mono">YES (SUPPORT)</span></td>
            <td class="mono">${p.longLots} free${p.reservedLongLots ? ` + ${p.reservedLongLots} ask` : ''}</td>
            <td class="mono">${formatEventPusdUnits(p.longCostUnits)}</td>
            <td class="mono bx-cyan">${formatEventPusdUnits(markVal)} @ ${(markPx / 100).toFixed(1)}%</td>
            <td class="mono bx-emerald">${formatEventPusdUnits(p.realizedProceedsUnits)}</td>
            <td>
              ${
                p.marketStatus === BET_MARKET_STATUS.ACTIVE && p.longLots > 0
                  ? `<button type="button" class="bx-btn bx-btn-xs bx-btn-amber" data-exit-long="${p.eventId}" data-exit-lots="${p.longLots}">⚡ Close YES Early</button>`
                  : `<span class="mono" style="color:#94a3b8;">${p.settledClaimed ? 'Resolved' : 'Resting in Ask'}</span>`
              }
            </td>
          </tr>
        `);
      }

      if (p.shortLots > 0 || p.reservedShortLots > 0) {
        const totNo = p.shortLots + p.reservedShortLots;
        const markVal = totNo * (LOT_PAYOUT_UNITS - markPx);
        rows.push(`
          <tr>
            <td><strong>${escapeHtml(title)}</strong></td>
            <td><span class="bx-badge bx-badge-cyan mono">NO (COUNTER)</span></td>
            <td class="mono">${p.shortLots} free${p.reservedShortLots ? ` + ${p.reservedShortLots} bid` : ''}</td>
            <td class="mono">${formatEventPusdUnits(p.shortLiabUnits)}</td>
            <td class="mono bx-amber">${formatEventPusdUnits(markVal)} @ ${(markPx / 100).toFixed(1)}%</td>
            <td class="mono bx-emerald">${formatEventPusdUnits(p.realizedProceedsUnits)}</td>
            <td>
              ${
                p.marketStatus === BET_MARKET_STATUS.ACTIVE && p.shortLots > 0
                  ? `<button type="button" class="bx-btn bx-btn-xs bx-btn-cyan" data-exit-short="${p.eventId}" data-exit-lots="${p.shortLots}">🛡️ Close NO Early</button>`
                  : `<span class="mono" style="color:#94a3b8;">${p.settledClaimed ? 'Resolved' : 'Resting in Bid'}</span>`
              }
            </td>
          </tr>
        `);
      }

      if (
        p.longLots === 0 &&
        p.reservedLongLots === 0 &&
        p.shortLots === 0 &&
        p.reservedShortLots === 0 &&
        p.realizedProceedsUnits > 0
      ) {
        rows.push(`
          <tr>
            <td><strong>${escapeHtml(title)}</strong></td>
            <td><span class="mono" style="color:#94a3b8;">CLOSED / RESOLVED</span></td>
            <td class="mono">0</td>
            <td class="mono">0.00 PUSD</td>
            <td class="mono">—</td>
            <td class="mono bx-emerald">${formatEventPusdUnits(p.realizedProceedsUnits)}</td>
            <td><span class="mono bx-emerald">✓ PUSD Realized</span></td>
          </tr>
        `);
      }
    }
    posBody.innerHTML = rows.join('');
  }

  const orders = full.portfolio?.openOrders || [];
  if (!orders.length) {
    ordBody.innerHTML = `<tr><td colspan="7" class="mono" style="color:#64748b;text-align:center;padding:18px;">No active or pending orders for your Identity.</td></tr>`;
  } else {
    ordBody.innerHTML = orders
      .map((o) => {
        const m = byEvent.get(o.eventId);
        const title = cleanProtocolLabel(m?.oracleDetails?.title || `Event ${o.eventId.slice(0, 10)}…`);
        const ret = formatReturnPerPusd(netReturnBpsFromPrice(o.priceBps));
        return `
          <tr>
            <td class="mono">#${o.orderId}</td>
            <td>${escapeHtml(title)}</td>
            <td class="mono ${o.side === BET_SIDE.BID ? 'bx-emerald' : 'bx-amber'}">${
          o.side === BET_SIDE.BID ? 'SUPPORT YES (BID)' : 'COUNTER NO (ASK)'
        }</td>
            <td class="mono">${ret.shortStr}/1 PUSD (${(o.priceBps / 100).toFixed(2)}%)</td>
            <td class="mono">${o.remLots} / ${o.origLots}${
          o.remCloseLots > 0 ? ` (${o.remCloseLots} exit)` : ''
        }</td>
            <td class="mono">${formatEventPusdUnits(o.escrowedUnits)}</td>
            <td>
              <span class="mono" style="margin-right:8px;color:#94a3b8;">${
                o.status === BET_ORDER_STATUS.PENDING ? 'PENDING' : 'RESTING'
              }</span>
              <button type="button" class="bx-btn bx-btn-xs bx-btn-rose" data-cancel-order="${o.orderId}">✕ Cancel</button>
            </td>
          </tr>
        `;
      })
      .join('');
  }
  const blotterBtn = document.getElementById('tabPortBlotter');
  const blotterWrap = document.getElementById('portBlotterWrap');
  const blotterCnt = state.blotter?.counts?.all || 0;
  if (blotterBtn) {
    blotterBtn.textContent =
      blotterCnt > 0 ? `📜 Cross-Event Blotter (${blotterCnt})` : '📜 Cross-Event Blotter';
  }
  document.getElementById('tabPortPositions')?.classList.toggle('active', state.portfolioTab === 'positions');
  document.getElementById('tabPortOrders')?.classList.toggle('active', state.portfolioTab === 'orders');
  blotterBtn?.classList.toggle('active', state.portfolioTab === 'blotter');
  if (document.getElementById('portPositionsWrap')) {
    document.getElementById('portPositionsWrap').style.display = state.portfolioTab === 'positions' ? 'block' : 'none';
  }
  if (document.getElementById('portOrdersWrap')) {
    document.getElementById('portOrdersWrap').style.display = state.portfolioTab === 'orders' ? 'block' : 'none';
  }
  if (blotterWrap) {
    blotterWrap.style.display = state.portfolioTab === 'blotter' ? 'block' : 'none';
    if (typeof renderDomainLifecycleBlotterHtml === 'function') {
      const curMkt = byEvent.get(state.selectedEventId);
      const curTitle = cleanProtocolLabel(curMkt?.oracleDetails?.title || '');
      blotterWrap.innerHTML = renderDomainLifecycleBlotterHtml({
        blotter: state.blotter,
        title: '🎯 My Cross-Event Lifecycle History — Orders • Fulfilments • Subscriptions • Redemptions',
        subtitle:
          'Unified history across all listed Macro, Compute, Network, Climate, Sports & World Cup EventOracle markets.',
        allScopesLabel: '🌐 All Listed Events',
        currentScopeKey: state.selectedEventId || '',
        currentScopeLabel: curTitle ? (curTitle.length > 28 ? curTitle.slice(0, 26) + '…' : curTitle) : '',
        selectedScope: state.blotterScope,
        selectedStage: state.blotterStage,
        myIdentityAddr: getActiveMyIdentity(),
        emptyText: 'No orders, fulfilments, or redemptions recorded yet across Event Exchange markets.',
        loading: state.blotterLoading,
        busy: state.busy,
      });
    }
  }
}

async function refreshAll(opts = {}) {
  try {
    const myId = getActiveMyIdentity();
    const full = await bxClient.fetchFullState(state.selectedEventId, myId);
    if (!full) return;
    state.full = full;
    if (!state.selectedEventId || !full.markets.some((m) => m.eventId === state.selectedEventId)) {
      state.selectedEventId = full.activeEventId;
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
      } catch (_) {} finally {
        state.blotterLoading = false;
      }
    }

    renderKpis();
    renderMarketsStrip();
    await renderOraclePanel();
    renderOrderbook();
    renderOrderPreview();
    renderPortfolio();
  } catch (err) {
    console.warn('[EventExchange] refresh warning:', err);
  }
}

function setTicketSide(side) {
  state.ticketSide = side;
  document.getElementById('tabSideBid')?.classList.toggle('active-bid', side === BET_SIDE.BID);
  document.getElementById('tabSideAsk')?.classList.toggle('active-ask', side === BET_SIDE.ASK);
  document.getElementById('lblReturnInput').textContent =
    side === BET_SIDE.BID
      ? 'Min Net Return Wanted per 1 PUSD (PUSD)'
      : 'Max Net Return Offered per 1 PUSD YES Side (PUSD)';
  document.getElementById('lblProbInput').textContent =
    side === BET_SIDE.BID
      ? 'Max Implied Probability / PUSD per 1.00 Unit (%)'
      : 'Min Implied Probability (% -> NO Escrow = 100% - P)';
  renderOrderPreview();
}

function setQuoteMode(mode) {
  state.quoteMode = mode;
  document.getElementById('btnModeReturn')?.classList.toggle('active', mode === 'return');
  document.getElementById('btnModeProb')?.classList.toggle('active', mode === 'prob');
  document.getElementById('fieldReturnMode').style.display = mode === 'return' ? 'flex' : 'none';
  document.getElementById('fieldProbMode').style.display = mode === 'prob' ? 'flex' : 'none';
  renderOrderPreview();
}

function bindEvents() {
  document.getElementById('tabSideBid')?.addEventListener('click', () => setTicketSide(BET_SIDE.BID));
  document.getElementById('tabSideAsk')?.addEventListener('click', () => setTicketSide(BET_SIDE.ASK));
  document.getElementById('btnModeReturn')?.addEventListener('click', () => setQuoteMode('return'));
  document.getElementById('btnModeProb')?.addEventListener('click', () => setQuoteMode('prob'));

  document.getElementById('inpNetReturnUsd')?.addEventListener('input', () => {
    const px = getCurrentTicketPriceBps();
    if (px) document.getElementById('inpProbPct').value = (px / 100).toFixed(2);
    renderOrderPreview();
  });
  document.getElementById('inpProbPct')?.addEventListener('input', () => {
    const px = getCurrentTicketPriceBps();
    if (px) document.getElementById('inpNetReturnUsd').value = ((LOT_PAYOUT_UNITS - px) / px).toFixed(2);
    renderOrderPreview();
  });
  document.getElementById('inpOrderLots')?.addEventListener('input', renderOrderPreview);

  document.getElementById('tabPortPositions')?.addEventListener('click', () => {
    state.portfolioTab = 'positions';
    renderPortfolio();
  });
  document.getElementById('tabPortOrders')?.addEventListener('click', () => {
    state.portfolioTab = 'orders';
    renderPortfolio();
  });
  document.getElementById('tabPortBlotter')?.addEventListener('click', () => {
    state.portfolioTab = 'blotter';
    renderPortfolio();
  });

  document.getElementById('portBlotterWrap')?.addEventListener('click', async (ev) => {
    const sc = ev.target.closest('[data-blotter-scope]');
    if (sc) {
      state.blotterScope = sc.getAttribute('data-blotter-scope') || 'all';
      renderPortfolio();
      return;
    }
    const st = ev.target.closest('[data-blotter-stage]');
    if (st) {
      state.blotterStage = st.getAttribute('data-blotter-stage') || 'all';
      renderPortfolio();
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

  // Claim +500 PUSD Demo Faucet
  document.getElementById('btnClaimBankroll')?.addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    try {
      showBanner('⏳ Claiming +500.00 PUSD demo faucet into your verified Identity HFS…', 'info');
      await bxClient.executeViaIdentity(
        wallet,
        bxClient.exchangeAddr,
        BettingExchangeAbi.claimDemoBankroll()
      );
      window.dispatchEvent(new CustomEvent('slx:pusd-updated', { detail: { source: 'event-exchange' } }));
      await refreshAll();
      showBanner('✅ +500.00 PUSD credited to your Identity account!', 'ok');
    } catch (err) {
      showBanner(`🚫 PUSD faucet claim error: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  // Clear Batch (matchMarket)
  document.getElementById('btnMatchMarket')?.addEventListener('click', async () => {
    if (state.busy) return;
    const mkt = getSelectedMarket();
    if (!mkt) return;
    state.busy = true;
    try {
      showBanner('⏳ Executing discrete-time MEV-proof cohort clearing across active markets…', 'info');
      await bxClient.triggerMatchMarket(wallet, mkt.eventId, mkt.oracleAddr);
      await refreshAll();
      showBanner('⚡ Batch cleared! Crossing Return-per-1-PUSD cohorts matched at single clearing price.', 'ok');
    } catch (err) {
      showBanner(`ℹ️ ${escapeHtml(err.message || err)}`, 'info');
    } finally {
      state.busy = false;
    }
  });

  // Settle finalized event market
  document.getElementById('btnSettleMarket')?.addEventListener('click', async () => {
    if (state.busy) return;
    const mkt = getSelectedMarket();
    if (!mkt) return;
    state.busy = true;
    try {
      const det = mkt.oracleDetails;
      if (det?.status === ORACLE_EVENT_STATUS.QUORUM_REACHED) {
        showBanner('⏳ Finalizing EventOracle dispute window…', 'info');
        await bxClient.executeViaIdentity(
          wallet,
          mkt.oracleAddr,
          EventOracleAbi.finalizeEventOutcome(mkt.eventId),
          { extraTargets: [mkt.oracleAddr] }
        );
      }
      showBanner('⏳ Resolving Event Market & distributing 100% of escrowed PUSD to winning positions…', 'info');
      await bxClient.executeViaIdentity(
        wallet,
        bxClient.exchangeAddr,
        BettingExchangeAbi.settleEventMarket(mkt.eventId),
        { extraTargets: [mkt.oracleAddr] }
      );
      await refreshAll();
      showBanner('🏆 Event resolved! Full escrowed PUSD transferred to winning Identity accounts!', 'ok');
    } catch (err) {
      showBanner(`🚫 Resolution error: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  // Place Support YES (Bid) / Counter NO (Ask) Order Form
  document.getElementById('formPlaceOrder')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (state.busy) return;
    const mkt = getSelectedMarket();
    if (!mkt) return;

    const priceBps = getCurrentTicketPriceBps();
    const units = Math.max(1, Math.floor(Number(document.getElementById('inpOrderLots')?.value || 100)));
    if (!priceBps) return;

    state.busy = true;
    try {
      const pos = (state.full?.portfolio?.positions || []).find((p) => p.eventId === mkt.eventId);
      const availClose =
        state.ticketSide === BET_SIDE.BID ? pos?.shortLots || 0 : pos?.longLots || 0;
      const openUnits = Math.max(0, units - Math.min(units, availClose));
      const neededUnits =
        openUnits * (state.ticketSide === BET_SIDE.BID ? priceBps : LOT_PAYOUT_UNITS - priceBps);

      const curBal = state.full?.portfolio?.walletBalanceUnits || 0;
      const autoTopUp = document.getElementById('chkAutoBankroll')?.checked;
      if (neededUnits > curBal && autoTopUp) {
        showBanner('⏳ Auto-claiming +500.00 PUSD faucet before escrowing order…', 'info');
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.claimDemoBankroll()
        );
      }

      let innerHex;
      if (state.quoteMode === 'return') {
        const retBps = Math.round(
          Math.max(0.02, Number(document.getElementById('inpNetReturnUsd').value || 1.5)) * 10_000
        );
        innerHex =
          state.ticketSide === BET_SIDE.BID
            ? BettingExchangeAbi.placeBidByReturn(mkt.eventId, retBps, units)
            : BettingExchangeAbi.placeAskByReturn(mkt.eventId, retBps, units);
      } else {
        innerHex =
          state.ticketSide === BET_SIDE.BID
            ? BettingExchangeAbi.placeBid(mkt.eventId, priceBps, units)
            : BettingExchangeAbi.placeAsk(mkt.eventId, priceBps, units);
      }

      showBanner('⏳ Prefunding PUSD into Exchange Escrow & appending order to sealed intake cohort…', 'info');
      await bxClient.executeViaIdentity(wallet, bxClient.exchangeAddr, innerHex, {
        extraTargets: [mkt.oracleAddr],
      });
      window.dispatchEvent(new CustomEvent('slx:pusd-updated', { detail: { source: 'event-exchange-order' } }));
      await refreshAll();
      const rFmt = formatReturnPerPusd(netReturnBpsFromPrice(priceBps));
      showBanner(
        `✅ ${
          state.ticketSide === BET_SIDE.BID ? 'Support YES (Bid)' : 'Counter NO (Ask)'
        } placed (${units} units @ ${rFmt.shortStr}/1 PUSD)! Clears on next block.`,
        'ok'
      );
    } catch (err) {
      showBanner(`🚫 Order rejected: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  // Create & List New Event Modal
  document.getElementById('btnOpenCreateEvent')?.addEventListener('click', () => {
    const mkt = getSelectedMarket();
    const defaultReps =
      mkt?.oracleDetails?.reporters?.map((r) => r.reporter).join(', ') || '';
    const repInp = document.getElementById('inpNewEventReporters');
    if (repInp && !repInp.value) repInp.value = defaultReps;
    document.getElementById('modalCreateEvent').style.display = 'flex';
  });
  const closeCreate = () => {
    document.getElementById('modalCreateEvent').style.display = 'none';
  };
  document.getElementById('btnCloseCreateModal')?.addEventListener('click', closeCreate);
  document.getElementById('btnCancelCreateModal')?.addEventListener('click', closeCreate);

  document.getElementById('formCreateEvent')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (state.busy) return;
    const mkt = getSelectedMarket();
    const oracleAddr = mkt?.oracleAddr;
    if (!oracleAddr) {
      showBanner('🚫 No verified EventOracle resolved on this subnet.', 'err');
      return;
    }

    const title = document.getElementById('inpNewEventTitle').value.trim();
    const category = document.getElementById('selNewEventCat').value;
    const sourceSpec = document.getElementById('inpNewEventSource').value.trim();
    const initProbPct = Math.max(5, Math.min(95, Number(document.getElementById('inpNewEventProb').value || 40)));
    const plusBlocks = Math.max(6, Number(document.getElementById('inpNewEventBlocks').value || 60));
    const challengeBlocks = Math.max(0, Number(document.getElementById('inpNewEventChallenge').value || 2));
    const reporters = document
      .getElementById('inpNewEventReporters')
      .value.split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^0x[0-9a-f]{40}$/.test(s));

    if (reporters.length < 3) {
      showBanner('🚫 Security Gate: At least 3 distinct bonded Oracle Reporter Identities are required!', 'err');
      return;
    }

    state.busy = true;
    try {
      const curBlk = Number(BigInt(await slxNodeRpc(rpcUrl, 'eth_blockNumber', [])));
      const eventId = keccak256Hex(utf8ToBytes(`SLX_EVENT:${title}:${curBlk}`));
      const quorumM = Math.floor(reporters.length / 2) + 1;

      showBanner('⏳ Step 1/2: Registering bonded M-of-N Event on EventOracle HFS…', 'info');
      await bxClient.executeViaIdentity(
        wallet,
        oracleAddr,
        EventOracleAbi.registerEvent({
          eventId,
          title,
          category,
          sourceSpec,
          earliestResolveBlock: curBlk + plusBlocks,
          initialProbBps: Math.round(initProbPct * 100),
          quorumM,
          minReporterBond: 1_000_000,
          challengeBlocks,
          reporters,
        }),
        { extraTargets: [oracleAddr, ...reporters] }
      );

      showBanner('⏳ Step 2/2: Verifying Oracle WASM code_hash & listing market on Event Exchange…', 'info');
      await bxClient.executeViaIdentity(
        wallet,
        bxClient.exchangeAddr,
        BettingExchangeAbi.listEventMarket(eventId, oracleAddr),
        { extraTargets: [oracleAddr] }
      );

      state.selectedEventId = eventId.toLowerCase();
      closeCreate();
      await refreshAll();
      showBanner(`🎉 Listed "${escapeHtml(title)}" with ${quorumM}-of-${reporters.length} Bonded Oracle!`, 'ok');
    } catch (err) {
      showBanner(`🚫 Event listing failed: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  window.addEventListener('slx:pusd-updated', () => {
    refreshAll();
  });

  // Delegated clicks: Market Cards, Book Rows, Quick Chips, Secondary Exits, Cancel Order, Reporter Console
  document.addEventListener('click', async (ev) => {
    const toggleSettled = ev.target.closest('[data-toggle-settled]');
    if (toggleSettled) {
      state.showAllSettled = !state.showAllSettled;
      renderMarketsStrip();
      return;
    }

    const selCard = ev.target.closest('[data-select-event]');
    if (selCard) {
      state.selectedEventId = selCard.getAttribute('data-select-event');
      try {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set('event', state.selectedEventId);
        window.history.replaceState({}, '', nextUrl.toString());
      } catch (_) {}
      await refreshAll();
      return;
    }

    const chipRet = ev.target.closest('[data-ret-val]');
    if (chipRet) {
      setQuoteMode('return');
      document.getElementById('inpNetReturnUsd').value = chipRet.getAttribute('data-ret-val');
      const px = getCurrentTicketPriceBps();
      if (px) document.getElementById('inpProbPct').value = (px / 100).toFixed(2);
      renderOrderPreview();
      return;
    }

    const chipAct = ev.target.closest('[data-quick-action]');
    if (chipAct) {
      const act = chipAct.getAttribute('data-quick-action');
      const mkt = getSelectedMarket();
      const summary = state.full?.snapshot?.summary || mkt;
      if (act === 'oracle' && summary?.oracleProbBps) {
        setTicketFromPriceBps(summary.oracleProbBps);
      } else if (act === 'cross' && summary) {
        const targetPx =
          state.ticketSide === BET_SIDE.BID
            ? summary.bestAskBps || summary.oracleProbBps
            : summary.bestBidBps || summary.oracleProbBps;
        if (targetPx) setTicketFromPriceBps(targetPx);
      }
      return;
    }

    const chipLot = ev.target.closest('[data-lot-val]');
    if (chipLot) {
      document.getElementById('inpOrderLots').value = chipLot.getAttribute('data-lot-val');
      renderOrderPreview();
      return;
    }

    const bookRow = ev.target.closest('[data-click-book-price]');
    if (bookRow) {
      const px = Number(bookRow.getAttribute('data-click-book-price'));
      const clickedSide = bookRow.getAttribute('data-click-book-side');
      setTicketSide(clickedSide === 'ask' ? BET_SIDE.BID : BET_SIDE.ASK);
      setQuoteMode('prob');
      setTicketFromPriceBps(px);
      return;
    }

    // 1-Click Secondary Exit for YES Support (`sellBoughtWager`)
    const exitLongBtn = ev.target.closest('[data-exit-long]');
    if (exitLongBtn && !state.busy) {
      state.busy = true;
      const eid = exitLongBtn.getAttribute('data-exit-long');
      const units = Number(exitLongBtn.getAttribute('data-exit-lots'));
      const mkt = state.full?.markets?.find((m) => m.eventId === eid);
      const targetPx = Math.max(100, mkt?.bestBidBps || mkt?.oracleProbBps || 5000);
      try {
        showBanner(
          `⏳ Posting secondary exit Ask for ${units} YES (Support) units @ ${(targetPx / 100).toFixed(
            2
          )}% (0.00 PUSD extra cash required)…`,
          'info'
        );
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.sellBoughtWager(eid, targetPx, units),
          { extraTargets: mkt?.oracleAddr ? [mkt.oracleAddr] : [] }
        );
        await refreshAll();
        showBanner(`⚡ Listed ${units} YES units for early closeout (0.00 PUSD new cash debited)!`, 'ok');
      } catch (err) {
        showBanner(`🚫 Early YES closeout failed: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
      }
      return;
    }

    // 1-Click Secondary Exit for NO Counter (`closeShortLiability`)
    const exitShortBtn = ev.target.closest('[data-exit-short]');
    if (exitShortBtn && !state.busy) {
      state.busy = true;
      const eid = exitShortBtn.getAttribute('data-exit-short');
      const units = Number(exitShortBtn.getAttribute('data-exit-lots'));
      const mkt = state.full?.markets?.find((m) => m.eventId === eid);
      const targetPx = Math.min(9900, mkt?.bestAskBps || mkt?.oracleProbBps || 5000);
      try {
        showBanner(
          `⏳ Posting secondary exit Bid for ${units} NO (Counter) units @ ${(targetPx / 100).toFixed(
            2
          )}% (0.00 PUSD extra cash required)…`,
          'info'
        );
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.closeShortLiability(eid, targetPx, units),
          { extraTargets: mkt?.oracleAddr ? [mkt.oracleAddr] : [] }
        );
        await refreshAll();
        showBanner(`🛡️ Listed ${units} NO units for early closeout (0.00 PUSD new cash debited)!`, 'ok');
      } catch (err) {
        showBanner(`🚫 Early NO closeout failed: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
      }
      return;
    }

    // Cancel Order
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

    // Reporter Submit Probability
    const repProbBtn = ev.target.closest('[data-rep-submit-prob]');
    if (repProbBtn && !state.busy) {
      const mkt = getSelectedMarket();
      if (!mkt) return;
      const pct = Math.max(1, Math.min(99, Number(document.getElementById('inpRepProbPct')?.value || 50)));
      const bps = Math.round(pct * 100);
      state.busy = true;
      try {
        const evHash = keccak256Hex(utf8ToBytes(`FEED:${mkt.eventId}:${bps}:${Date.now()}`));
        showBanner(`⏳ Submitting Oracle Reporter probability reading (${pct.toFixed(2)}%)…`, 'info');
        await bxClient.executeViaIdentity(
          wallet,
          mkt.oracleAddr,
          EventOracleAbi.submitProbability(mkt.eventId, bps, evHash),
          { extraTargets: [mkt.oracleAddr] }
        );
        await refreshAll();
        showBanner(`📡 Reporter reading (${pct.toFixed(2)}%) aggregated into BFT median!`, 'ok');
      } catch (err) {
        showBanner(`🚫 Oracle update failed: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
      }
      return;
    }

    // Reporter Vote Outcome
    const repVoteBtn = ev.target.closest('[data-rep-vote]');
    if (repVoteBtn && !state.busy) {
      const mkt = getSelectedMarket();
      if (!mkt) return;
      const outCode = Number(repVoteBtn.getAttribute('data-rep-vote'));
      state.busy = true;
      try {
        const pfHash = keccak256Hex(utf8ToBytes(`OUTCOME_ATTEST:${mkt.eventId}:${outCode}`));
        showBanner(`⏳ Submitting signed Oracle Reporter outcome vote…`, 'info');
        await bxClient.executeViaIdentity(
          wallet,
          mkt.oracleAddr,
          EventOracleAbi.submitOutcomeVote(mkt.eventId, outCode, pfHash),
          { extraTargets: [mkt.oracleAddr] }
        );
        await refreshAll();
        showBanner(`✅ Outcome vote recorded on EventOracle!`, 'ok');
      } catch (err) {
        showBanner(`🚫 Outcome vote failed: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
      }
    }
  });
}

async function boot() {
  bindEvents();

  const handleRpcSwitch = (newRpc) => {
    rpcUrl = newRpc;
    bxClient.staticCfg = null;
    refreshAll();
  };
  const headerApi = mountSlxUnifiedHeader({
    mountEl: document.getElementById('slxUnifiedHeaderMount'),
    mountId: 'slxUnifiedHeaderMount',
    currentAppId: 'betting',
    appSlug: 'betting',
    title: '🎯 Event Exchange — Peer-to-Peer PaperUSD (PUSD) Outcomes',
    appTitle: '🎯 Event Exchange — Peer-to-Peer PaperUSD (PUSD) Outcomes',
    subtitle: '100% PUSD-Prefunded Support YES Bids & Counter NO Asks • Early Exits • Bonded BFT Oracle',
    wallet,
    onEndpointChange: handleRpcSwitch,
    onRpcChange: handleRpcSwitch,
    onWalletChange: () => refreshAll(),
    onWalletSwitch: () => refreshAll(),
  });

  if (headerApi?.contextSlotEl) {
    mountHfsRegistryDropdown({
      container: headerApi.contextSlotEl,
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

  renderOrderPreview();
  await refreshAll();

  slxWatchChainApp({
    rpcUrl: () => rpcUrl,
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
