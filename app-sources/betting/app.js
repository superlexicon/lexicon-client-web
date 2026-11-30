/**
 * EventCLOB — Return-per-Dollar Prefunded Event Betting Exchange & Bonded BFT Event Oracle
 * (`app-sources/betting/app.js`, SuperLexicon HFS)
 *
 * Implements:
 *  - Return-per-$1 Buyer Bids (`placeBidByReturn`) & Seller Liability Asks (`placeAskByReturn`)
 *  - 100% Fiat Prefunding (`USD-BET` AssetLedger) into Exchange Escrow on Placement
 *  - Secondary Trading / Early Exits (`sellBoughtWager` for Longs, `closeShortLiability` for Shorts)
 *    requiring $0.00 additional fiat
 *  - Mandatory Verified `HFS_TYPE_EVENT_ORACLE` Listing Gate + Live Moving Median Probability Feed
 *    + M-of-N Quorum Final Settlement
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
  formatUsdUnits,
  formatReturnPerDollar,
} = _bxSdk;
import { mountSlxUnifiedHeader } from '@superlexicon/sdk/ui';
import { mountHfsRegistryDropdown } from '@superlexicon/sdk/hfs-deployers';

let rpcUrl = getDefaultNodeWsUrl();
const wallet = new SlxWalletManager();
const bxClient = new BettingExchangeClient({ rpcUrlFn: () => rpcUrl });

const handleCache = new Map();

const state = {
  busy: false,
  selectedEventId: '',
  ticketSide: BET_SIDE.BID, // 1 = Buyer Bid, 2 = Seller Ask
  quoteMode: 'return', // 'return' | 'prob'
  portfolioTab: 'positions', // 'positions' | 'orders'
  full: null,
};

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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
    const nick = await readOnChainIdentityNickname(rpcUrl, clean);
    const label = nick ? `${nick} · ${tag4}` : shortAddr(clean);
    handleCache.set(clean, label);
    return label;
  } catch (_) {
    return shortAddr(clean);
  }
}

function getSelectedMarket() {
  if (!state.full?.markets?.length) return null;
  if (state.selectedEventId) {
    const found = state.full.markets.find((m) => m.eventId === state.selectedEventId);
    if (found) return found;
  }
  const activeWc = state.full.markets.find(
    (m) => m.status === BET_MARKET_STATUS.ACTIVE && m.oracleDetails?.category === 'WORLD CUP'
  );
  if (activeWc) return activeWc;
  const anyActive = state.full.markets.find((m) => m.status === BET_MARKET_STATUS.ACTIVE);
  return anyActive || state.full.markets[0];
}

function getCurrentTicketPriceBps() {
  if (state.quoteMode === 'return') {
    const retUsd = Math.max(0.02, Number(document.getElementById('inpNetReturnUsd')?.value || 1.5));
    const retBps = Math.round(retUsd * 10_000);
    return state.ticketSide === BET_SIDE.BID
      ? bidPriceFromMinReturnBps(retBps)
      : askPriceFromMaxReturnBps(retBps);
  }
  const pct = Math.max(1, Math.min(99, Number(document.getElementById('inpProbPct')?.value || 40)));
  return Math.round(pct * 100);
}

function setTicketFromPriceBps(priceBps) {
  const p = Math.max(100, Math.min(9900, Math.round(Number(priceBps || 4000))));
  const retUsd = ((LOT_PAYOUT_UNITS - p) / p).toFixed(2);
  const pct = (p / 100).toFixed(2);
  const retEl = document.getElementById('inpNetReturnUsd');
  const probEl = document.getElementById('inpProbPct');
  if (retEl) retEl.value = retUsd;
  if (probEl) probEl.value = pct;
  renderOrderPreview();
}

function renderKpis() {
  const full = state.full;
  if (!full) return;

  const myId = wallet.getActiveIdentityAddress?.()?.toLowerCase() || '';
  const mkt = getSelectedMarket();

  document.getElementById('kpiExchangeLabel').textContent = 'EventCLOB Fiat DEX';
  document.getElementById('kpiExchangeAddrs').textContent = `DEX ${shortAddr(full.exchangeAddr)} · Oracle ${
    mkt?.oracleAddr ? shortAddr(mkt.oracleAddr) : 'Verified'
  }`;

  document.getElementById('kpiMyBankroll').textContent = formatUsdUnits(
    full.portfolio?.walletBalanceUnits || 0
  );
  document.getElementById('kpiMyIdentity').textContent = myId
    ? `ID ${shortAddr(myId)}`
    : 'Deploy Identity on 1st Order';

  const totalOpenPairs = full.markets.reduce((s, m) => s + (m.openPairs || 0), 0);
  const totalResting = full.markets.reduce((s, m) => s + (m.restingEscrowUnits || 0), 0);
  document.getElementById('kpiLockedEscrow').textContent = formatUsdUnits(
    full.overview.lockedEscrowUnits
  );
  document.getElementById('kpiEscrowSub').textContent = `${totalOpenPairs.toLocaleString()} Open Pairs • ${formatUsdUnits(
    totalResting
  )} Resting`;

  const totalMatchedLots = full.markets.reduce((s, m) => s + (m.totalMatchedLots || 0), 0);
  const totalSettledUnits = full.markets.reduce((s, m) => s + (m.totalSettledPayout || 0), 0);
  document.getElementById('kpiMatchedVolume').textContent = `${totalMatchedLots.toLocaleString()} Lots`;
  document.getElementById('kpiSettledStats').textContent = `${formatUsdUnits(totalSettledUnits)} Settled`;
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
    const aSettled = a.status === BET_MARKET_STATUS.SETTLED || a.oracleDetails?.status === ORACLE_EVENT_STATUS.FINALIZED ? 1 : 0;
    const bSettled = b.status === BET_MARKET_STATUS.SETTLED || b.oracleDetails?.status === ORACLE_EVENT_STATUS.FINALIZED ? 1 : 0;
    if (aSettled !== bSettled) return aSettled - bSettled;
    const aWc = a.oracleDetails?.category === 'WORLD CUP' ? 0 : 1;
    const bWc = b.oracleDetails?.category === 'WORLD CUP' ? 0 : 1;
    if (aWc !== bWc) return aWc - bWc;
    return b.marketIdx - a.marketIdx;
  });

  wrap.innerHTML = sortedMarkets
    .map((m) => {
      const det = m.oracleDetails;
      const title = det?.title || `Event ${m.eventId.slice(0, 10)}…`;
      const cat = det?.category || 'EVENT';
      const isSelected = selectedMkt ? m.eventId === selectedMkt.eventId : m.eventId === state.selectedEventId;
      const isSettled = m.status === BET_MARKET_STATUS.SETTLED || det?.status === ORACLE_EVENT_STATUS.FINALIZED;
      const retFmt = formatReturnPerDollar(m.oracleNetReturnBps);
      const potUnits = m.openPairs * LOT_PAYOUT_UNITS + m.restingEscrowUnits;

      const statusBadge = isSettled
        ? `<span class="bx-ora-tag mono" style="color:#fbbf24;">🏁 ${escapeHtml(
            OUTCOME_LABELS[m.finalOutcome || det?.finalOutcome || 0]
          )}</span>`
        : `<span class="bx-ora-tag mono">🔮 ${m.oracleQuorumM}-of-${m.oracleReporterCount} Bonded BFT</span>`;

      const probLine = isSettled
        ? `<strong class="mono bx-amber">${escapeHtml(
            OUTCOME_LABELS[m.finalOutcome || det?.finalOutcome || 0]
          )}</strong>`
        : `<strong class="mono bx-cyan">${(m.oracleProbBps / 100).toFixed(2)}%</strong> <span class="mono bx-emerald">${retFmt.netUsdStr}/$1 (${retFmt.grossMultStr})</span>`;

      return `
        <button type="button" class="bx-mkt-card ${isSelected ? 'active' : ''}" data-select-event="${m.eventId}">
          <div class="bx-mkt-top">
            <span class="bx-cat-tag mono">${escapeHtml(cat)}</span>
            ${statusBadge}
          </div>
          <div class="bx-mkt-title">${escapeHtml(title)}</div>
          <div class="bx-mkt-bot">
            <div>${probLine}</div>
            <span class="mono" style="color:#94a3b8;">Pot ${formatUsdUnits(potUnits, 0)}</span>
          </div>
        </button>
      `;
    })
    .join('');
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
      const ret = formatReturnPerDollar(netReturnBpsFromPrice(pv));
      return `
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(71,85,105,0.32)" stroke-dasharray="3,3" />
        <text x="4" y="${Number(y) + 3}" fill="#64748b" font-size="9.5" font-family="JetBrains Mono, monospace">${(
        pv / 100
      ).toFixed(0)}%</text>
        <text x="${W - padR - 2}" y="${Number(y) - 3}" text-anchor="end" fill="rgba(52,211,153,0.65)" font-size="8.5" font-family="JetBrains Mono, monospace">${ret.netUsdStr}/$1</text>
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
  const myId = wallet.getActiveIdentityAddress?.()?.toLowerCase() || '';

  document.getElementById('lblEventCategory').textContent = `${
    det?.category || 'VERIFIED'
  } • ORACLE ${shortAddr(mkt.oracleAddr)}`;
  document.getElementById('lblEventTitle').textContent =
    det?.title || `Event ${mkt.eventId.slice(0, 14)}…`;
  document.getElementById('lblEventSource').textContent =
    det?.sourceSpec || 'Verified M-of-N Bonded Identity Committee';
  document.getElementById('badgeOracleQuorum').textContent = `${mkt.oracleQuorumM}-of-${mkt.oracleReporterCount} BFT Quorum`;

  const isFinal =
    mkt.status === BET_MARKET_STATUS.SETTLED || det?.status === ORACLE_EVENT_STATUS.FINALIZED;
  const retFmt = formatReturnPerDollar(mkt.oracleNetReturnBps);

  document.getElementById('oraLiveProb').textContent = isFinal
    ? OUTCOME_LABELS[mkt.finalOutcome || det?.finalOutcome || 0]
    : `${(mkt.oracleProbBps / 100).toFixed(2)}%`;
  document.getElementById('oraFairReturn').textContent = isFinal
    ? 'FINALIZED'
    : `${retFmt.netUsdStr} (${retFmt.grossMultStr})`;
  document.getElementById('oraTotalBond').textContent = det
    ? formatUsdUnits(det.totalBondedUnits, 0)
    : '$300+';
  document.getElementById('oraResolveBlk').textContent = det
    ? `#${det.earliestResolveBlock}`
    : 'Live';
  document.getElementById('lblChartSeq').textContent = `Seq #${mkt.oracleProbSeq}`;

  renderOracleChart(det, state.full?.snapshot?.summary || mkt);

  // Settle Market button if EventOracle finalized (or quorum reached past challenge window) and market not yet settled!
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
        const rRet = formatReturnPerDollar(netReturnBpsFromPrice(r.probBps));
        return `
          <div class="bx-rep-row mono">
            <div>
              <strong style="color:#f1f5f9;">#${i + 1} ${escapeHtml(handles[i])}</strong>
              <div style="font-size:0.63rem;color:#64748b;">Blk #${r.probBlock} • Implied ${rRet.netUsdStr}/$1</div>
            </div>
            <div style="text-align:right;">
              ${voteTag}
            </div>
          </div>
        `;
      })
      .join('');
  }

  // If connected Identity is one of the assigned Oracle Reporters on this event, show live Reporter Console!
  const consoleEl = document.getElementById('reporterConsoleBox');
  const isAssignedReporter =
    myId && det?.reporters?.some((r) => r.reporter.toLowerCase() === myId);
  if (consoleEl && isAssignedReporter && det.status !== ORACLE_EVENT_STATUS.FINALIZED) {
    const canVote = curBlk >= det.earliestResolveBlock;
    consoleEl.style.display = 'flex';
    consoleEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong class="mono bx-cyan">🔮 You Are an Assigned Bonded Oracle Reporter</strong>
        <span class="mono" style="font-size:0.65rem;color:#94a3b8;">Bond: ${formatUsdUnits(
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
  const maxLots = Math.max(
    1,
    ...asks.map((a) => a.totalLots),
    ...bids.map((b) => b.totalLots)
  );

  const summary = snap?.summary || mkt;
  const lastPx = summary.lastClearingPriceBps || mkt.oracleProbBps;
  const lastRet = formatReturnPerDollar(netReturnBpsFromPrice(lastPx));
  document.getElementById('lblLastCleared').textContent = `Last: ${(lastPx / 100).toFixed(
    2
  )}% (${lastRet.netUsdStr}/$1)`;

  // Render Asks with highest price (lowest return) at top so best Ask (lowest price / highest return Seller pays) sits right above spread!
  const asksDisplay = [...asks].slice(0, 7).reverse();
  if (!asksDisplay.length) {
    askEl.innerHTML = `<div class="mono" style="padding:14px 8px;color:#64748b;font-size:0.71rem;text-align:center;">No resting Seller Asks — place an Ask to earn Buyer wagers</div>`;
  } else {
    askEl.innerHTML = asksDisplay
      .map((a) => {
        const ret = formatReturnPerDollar(a.netReturnBps);
        const liabPerLot = LOT_PAYOUT_UNITS - a.priceBps;
        const totalLiab = a.totalLots * liabPerLot;
        const pctW = Math.min(100, Math.round((a.totalLots / maxLots) * 100));
        return `
          <div class="bx-lvl-row ask" data-click-book-price="${a.priceBps}" data-click-book-side="ask" title="Click to cross this Seller Ask at ${ret.netUsdStr}/$1">
            <div class="bx-lvl-bar" style="width:${pctW}%;"></div>
            <span class="bx-amber"><strong>${ret.netUsdStr}</strong> <small style="opacity:0.75;">(${ret.grossMultStr})</small></span>
            <span>${(a.priceBps / 100).toFixed(2)}%</span>
            <span style="color:#fdba74;">$${(liabPerLot / 10000).toFixed(2)} liab</span>
            <span style="text-align:right;">${a.totalLots.toLocaleString()}</span>
            <span style="text-align:right;color:#fde68a;">${formatUsdUnits(totalLiab)}</span>
          </div>
        `;
      })
      .join('');
  }

  const oraRet = formatReturnPerDollar(summary.oracleNetReturnBps);
  const spreadTxt =
    summary.bestBidBps > 0 && summary.bestAskBps > 0
      ? `Spread: ${((summary.bestAskBps - summary.bestBidBps) / 100).toFixed(2)}%`
      : 'Open Spread';
  spreadEl.innerHTML = `
    <span>🔮 Oracle Fair: ${(summary.oracleProbBps / 100).toFixed(2)}% &bull; ${oraRet.netUsdStr}/$1 (${oraRet.grossMultStr})</span>
    <span>${spreadTxt}</span>
  `;

  const bidsDisplay = bids.slice(0, 7);
  if (!bidsDisplay.length) {
    bidEl.innerHTML = `<div class="mono" style="padding:14px 8px;color:#64748b;font-size:0.71rem;text-align:center;">No resting Buyer Bids — place a Bid to back this event</div>`;
  } else {
    bidEl.innerHTML = bidsDisplay
      .map((b) => {
        const ret = formatReturnPerDollar(b.netReturnBps);
        const totalStake = b.totalLots * b.priceBps;
        const pctW = Math.min(100, Math.round((b.totalLots / maxLots) * 100));
        return `
          <div class="bx-lvl-row bid" data-click-book-price="${b.priceBps}" data-click-book-side="bid" title="Click to cross this Buyer Bid at ${ret.netUsdStr}/$1">
            <div class="bx-lvl-bar" style="width:${pctW}%;"></div>
            <span class="bx-emerald"><strong>${ret.netUsdStr}</strong> <small style="opacity:0.75;">(${ret.grossMultStr})</small></span>
            <span>${(b.priceBps / 100).toFixed(2)}%</span>
            <span style="color:#6ee7b7;">$${(b.priceBps / 10000).toFixed(2)} stake</span>
            <span style="text-align:right;">${b.totalLots.toLocaleString()}</span>
            <span style="text-align:right;color:#a7f3d0;">${formatUsdUnits(totalStake)}</span>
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
        const r = formatReturnPerDollar(netReturnBpsFromPrice(p.priceBps));
        return `<div style="display:flex;justify-content:space-between;">
          <span class="${p.side === BET_SIDE.BID ? 'bx-emerald' : 'bx-amber'}">#${p.orderId} ${
          p.side === BET_SIDE.BID ? 'BID' : 'ASK'
        } ${r.netUsdStr}/$1 (${(p.priceBps / 100).toFixed(1)}%)</span>
          <span>${p.remLots} lots${p.closeLots > 0 ? ` (${p.closeLots} exit)` : ''} @ Blk #${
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
  const lots = Math.max(1, Math.floor(Number(document.getElementById('inpOrderLots')?.value || 100)));

  if (!priceBps) {
    box.innerHTML = `<span class="bx-rose">Enter a valid Return per $1 ($0.02 – $90.00) or Probability (1% – 99%).</span>`;
    return;
  }

  const pos = (state.full?.portfolio?.positions || []).find((p) => p.eventId === mkt?.eventId);
  const availClose =
    state.ticketSide === BET_SIDE.BID ? pos?.shortLots || 0 : pos?.longLots || 0;
  const closeLots = Math.min(lots, availClose);
  const openLots = lots - closeLots;

  const retFmt = formatReturnPerDollar(netReturnBpsFromPrice(priceBps));
  const isBid = state.ticketSide === BET_SIDE.BID;

  if (isBid) {
    const escrowNow = openLots * priceBps;
    const yesPayout = openLots * LOT_PAYOUT_UNITS;
    const exitRelease = closeLots * (LOT_PAYOUT_UNITS - priceBps);
    box.innerHTML = `
      <div class="bx-prev-line">
        <span>Target Buyer Return per $1:</span>
        <strong class="mono bx-emerald">${retFmt.netUsdStr} profit / $1 (${retFmt.grossMultStr} payout)</strong>
      </div>
      <div class="bx-prev-line">
        <span>Implied Prob / Max Stake per Lot:</span>
        <span class="mono">${(priceBps / 100).toFixed(2)}% ($${(priceBps / 10000).toFixed(4)} / lot)</span>
      </div>
      ${
        closeLots > 0
          ? `<div class="bx-prev-line bx-cyan"><span>⚡ Auto Liability Netting:</span><strong class="mono">Closes ${closeLots} SHORT lots ($0 cash, releases ~${formatUsdUnits(exitRelease)})</strong></div>`
          : ''
      }
      <div class="bx-prev-line" style="border-top:1px solid rgba(71,85,105,0.45);padding-top:5px;">
        <span><strong>Debited Now to DEX Escrow:</strong></span>
        <strong class="mono bx-cyan">${formatUsdUnits(escrowNow)} USD-BET</strong>
      </div>
      <div class="bx-prev-line">
        <span>Payout if Event OCCURS (YES):</span>
        <strong class="mono bx-emerald">${formatUsdUnits(yesPayout)} (${openLots > 0 ? `+${formatUsdUnits(yesPayout - escrowNow)} net` : 'Liability Closed'})</strong>
      </div>
    `;
    submitBtn.className = 'bx-btn bx-btn-emerald bx-btn-lg';
    submitBtn.textContent =
      closeLots === lots
        ? `🛡️ Exit ${closeLots} Liability Lots ($0 Extra Cash)`
        : `🔒 Prefund ${formatUsdUnits(escrowNow)} & Place Buyer Bid`;
  } else {
    const liabPerLot = LOT_PAYOUT_UNITS - priceBps;
    const escrowNow = openLots * liabPerLot;
    const noPayout = openLots * LOT_PAYOUT_UNITS;
    const saleCash = closeLots * priceBps;
    box.innerHTML = `
      <div class="bx-prev-line">
        <span>Max Return Willing to Pay per $1:</span>
        <strong class="mono bx-amber">${retFmt.netUsdStr} / $1 Buyer Stake (${retFmt.grossMultStr})</strong>
      </div>
      <div class="bx-prev-line">
        <span>Implied Prob / Liability per Lot:</span>
        <span class="mono">${(priceBps / 100).toFixed(2)}% ($${(liabPerLot / 10000).toFixed(4)} liab / lot)</span>
      </div>
      ${
        closeLots > 0
          ? `<div class="bx-prev-line bx-cyan"><span>⚡ Auto Wager Sale Netting:</span><strong class="mono">Sells ${closeLots} LONG lots ($0 cash, receives ~${formatUsdUnits(saleCash)})</strong></div>`
          : ''
      }
      <div class="bx-prev-line" style="border-top:1px solid rgba(71,85,105,0.45);padding-top:5px;">
        <span><strong>Full Liability Debited Now:</strong></span>
        <strong class="mono bx-amber">${formatUsdUnits(escrowNow)} USD-BET</strong>
      </div>
      <div class="bx-prev-line">
        <span>Full Pot Won if Event Does NOT Occur:</span>
        <strong class="mono bx-emerald">${formatUsdUnits(noPayout)} (${openLots > 0 ? `+${formatUsdUnits(noPayout - escrowNow)} Buyer stake won` : 'Wager Sold'})</strong>
      </div>
    `;
    submitBtn.className = 'bx-btn bx-btn-amber bx-btn-lg';
    submitBtn.textContent =
      closeLots === lots
        ? `💸 Sell ${closeLots} Bought Wager Lots ($0 Extra Cash)`
        : `🔒 Prefund ${formatUsdUnits(escrowNow)} Liability & Place Seller Ask`;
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
    posBody.innerHTML = `<tr><td colspan="7" class="mono" style="color:#64748b;text-align:center;padding:18px;">No open bought wagers (LONG) or offered liabilities (SHORT) yet. Place a Bid or Ask above!</td></tr>`;
  } else {
    const rows = [];
    for (const p of positions) {
      const m = byEvent.get(p.eventId);
      const title = m?.oracleDetails?.title || `Event ${p.eventId.slice(0, 10)}…`;
      const markPx = m?.oracleProbBps || 5000;

      if (p.longLots > 0 || p.reservedLongLots > 0) {
        const totL = p.longLots + p.reservedLongLots;
        const markVal = totL * markPx;
        rows.push(`
          <tr>
            <td><strong>${escapeHtml(title)}</strong></td>
            <td><span class="bx-badge bx-badge-emerald mono">BUYER LONG (YES)</span></td>
            <td class="mono">${p.longLots} free${p.reservedLongLots ? ` + ${p.reservedLongLots} ask` : ''}</td>
            <td class="mono">${formatUsdUnits(p.longCostUnits)} staked</td>
            <td class="mono bx-cyan">${formatUsdUnits(markVal)} @ ${(markPx / 100).toFixed(1)}%</td>
            <td class="mono bx-emerald">${formatUsdUnits(p.realizedProceedsUnits)}</td>
            <td>
              ${
                p.marketStatus === BET_MARKET_STATUS.ACTIVE && p.longLots > 0
                  ? `<button type="button" class="bx-btn bx-btn-xs bx-btn-amber" data-exit-long="${p.eventId}" data-exit-lots="${p.longLots}">💸 Sell Wager Early</button>`
                  : `<span class="mono" style="color:#94a3b8;">${p.settledClaimed ? 'Settled' : 'Locked in Ask'}</span>`
              }
            </td>
          </tr>
        `);
      }

      if (p.shortLots > 0 || p.reservedShortLots > 0) {
        const totS = p.shortLots + p.reservedShortLots;
        const markVal = totS * (LOT_PAYOUT_UNITS - markPx);
        rows.push(`
          <tr>
            <td><strong>${escapeHtml(title)}</strong></td>
            <td><span class="bx-badge bx-badge-cyan mono">SELLER SHORT (LIAB)</span></td>
            <td class="mono">${p.shortLots} free${p.reservedShortLots ? ` + ${p.reservedShortLots} bid` : ''}</td>
            <td class="mono">${formatUsdUnits(p.shortLiabUnits)} liability</td>
            <td class="mono bx-amber">${formatUsdUnits(markVal)} @ ${(markPx / 100).toFixed(1)}%</td>
            <td class="mono bx-emerald">${formatUsdUnits(p.realizedProceedsUnits)}</td>
            <td>
              ${
                p.marketStatus === BET_MARKET_STATUS.ACTIVE && p.shortLots > 0
                  ? `<button type="button" class="bx-btn bx-btn-xs bx-btn-cyan" data-exit-short="${p.eventId}" data-exit-lots="${p.shortLots}">🛡️ Exit Liability Early</button>`
                  : `<span class="mono" style="color:#94a3b8;">${p.settledClaimed ? 'Settled' : 'Locked in Bid'}</span>`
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
            <td><span class="mono" style="color:#94a3b8;">CLOSED / SETTLED</span></td>
            <td class="mono">0</td>
            <td class="mono">$0.00</td>
            <td class="mono">—</td>
            <td class="mono bx-emerald">${formatUsdUnits(p.realizedProceedsUnits)}</td>
            <td><span class="mono bx-emerald">✓ Cash Realized</span></td>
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
        const title = m?.oracleDetails?.title || `Event ${o.eventId.slice(0, 10)}…`;
        const ret = formatReturnPerDollar(netReturnBpsFromPrice(o.priceBps));
        return `
          <tr>
            <td class="mono">#${o.orderId}</td>
            <td>${escapeHtml(title)}</td>
            <td class="mono ${o.side === BET_SIDE.BID ? 'bx-emerald' : 'bx-amber'}">${
          o.side === BET_SIDE.BID ? 'BUYER BID' : 'SELLER ASK'
        }</td>
            <td class="mono">${ret.netUsdStr}/$1 (${(o.priceBps / 100).toFixed(2)}%)</td>
            <td class="mono">${o.remLots} / ${o.origLots}${
          o.remCloseLots > 0 ? ` (${o.remCloseLots} exit)` : ''
        }</td>
            <td class="mono">${formatUsdUnits(o.escrowedUnits)}</td>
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
}

async function refreshAll() {
  try {
    const myId = wallet.getActiveIdentityAddress?.() || '';
    const full = await bxClient.fetchFullState(state.selectedEventId, myId);
    if (!full) return;
    state.full = full;
    if (!state.selectedEventId || !full.markets.some((m) => m.eventId === state.selectedEventId)) {
      state.selectedEventId = full.activeEventId;
    }

    renderKpis();
    renderMarketsStrip();
    await renderOraclePanel();
    renderOrderbook();
    renderOrderPreview();
    renderPortfolio();
  } catch (err) {
    console.warn('[EventCLOB] refresh warning:', err);
  }
}

function setTicketSide(side) {
  state.ticketSide = side;
  document.getElementById('tabSideBid')?.classList.toggle('active-bid', side === BET_SIDE.BID);
  document.getElementById('tabSideAsk')?.classList.toggle('active-ask', side === BET_SIDE.ASK);
  document.getElementById('lblReturnInput').textContent =
    side === BET_SIDE.BID
      ? 'Min Net Profit Wanted per $1 Wagered ($ USD)'
      : 'Max Net Profit Willing to Pay per $1 Buyer Stake ($ USD)';
  document.getElementById('lblProbInput').textContent =
    side === BET_SIDE.BID
      ? 'Max Implied Probability / Stake per Lot (%)'
      : 'Min Implied Probability / Buyer Stake (% -> Liability = 100% - P)';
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
    document.getElementById('tabPortPositions').classList.add('active');
    document.getElementById('tabPortOrders').classList.remove('active');
    document.getElementById('portPositionsWrap').style.display = 'block';
    document.getElementById('portOrdersWrap').style.display = 'none';
  });
  document.getElementById('tabPortOrders')?.addEventListener('click', () => {
    document.getElementById('tabPortOrders').classList.add('active');
    document.getElementById('tabPortPositions').classList.remove('active');
    document.getElementById('portOrdersWrap').style.display = 'block';
    document.getElementById('portPositionsWrap').style.display = 'none';
  });

  // Claim +$500 Demo Bankroll
  document.getElementById('btnClaimBankroll')?.addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    try {
      showBanner('⏳ Claiming +$500.00 USD-BET demo bankroll into your verified Identity HFS…', 'info');
      await bxClient.executeViaIdentity(
        wallet,
        bxClient.exchangeAddr,
        BettingExchangeAbi.claimDemoBankroll()
      );
      await refreshAll();
      showBanner('✅ +$500.00 USD-BET credited to your Identity account!', 'ok');
    } catch (err) {
      showBanner(`🚫 Bankroll claim failed: ${escapeHtml(err.message || err)}`, 'err');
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
      showBanner('⚡ Batch cleared! Crossing Return-per-$1 cohorts matched at single clearing price.', 'ok');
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
      showBanner('⏳ Settling Event Market & distributing 100% of escrowed pot to winners…', 'info');
      await bxClient.executeViaIdentity(
        wallet,
        bxClient.exchangeAddr,
        BettingExchangeAbi.settleEventMarket(mkt.eventId),
        { extraTargets: [mkt.oracleAddr] }
      );
      await refreshAll();
      showBanner('🏆 Event settled! Full escrowed pot transferred to winning Identity accounts!', 'ok');
    } catch (err) {
      showBanner(`🚫 Settlement error: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
    }
  });

  // Place Bid / Ask Order Form
  document.getElementById('formPlaceOrder')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (state.busy) return;
    const mkt = getSelectedMarket();
    if (!mkt) return;

    const priceBps = getCurrentTicketPriceBps();
    const lots = Math.max(1, Math.floor(Number(document.getElementById('inpOrderLots')?.value || 100)));
    if (!priceBps) return;

    state.busy = true;
    try {
      const pos = (state.full?.portfolio?.positions || []).find((p) => p.eventId === mkt.eventId);
      const availClose =
        state.ticketSide === BET_SIDE.BID ? pos?.shortLots || 0 : pos?.longLots || 0;
      const openLots = Math.max(0, lots - Math.min(lots, availClose));
      const neededUnits =
        openLots * (state.ticketSide === BET_SIDE.BID ? priceBps : LOT_PAYOUT_UNITS - priceBps);

      const curBal = state.full?.portfolio?.walletBalanceUnits || 0;
      const autoTopUp = document.getElementById('chkAutoBankroll')?.checked;
      if (neededUnits > curBal && autoTopUp) {
        showBanner('⏳ Auto-claiming +$500.00 USD-BET bankroll before escrowing order…', 'info');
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
            ? BettingExchangeAbi.placeBidByReturn(mkt.eventId, retBps, lots)
            : BettingExchangeAbi.placeAskByReturn(mkt.eventId, retBps, lots);
      } else {
        innerHex =
          state.ticketSide === BET_SIDE.BID
            ? BettingExchangeAbi.placeBid(mkt.eventId, priceBps, lots)
            : BettingExchangeAbi.placeAsk(mkt.eventId, priceBps, lots);
      }

      showBanner('⏳ Prefunding fiat into DEX Escrow & appending order to sealed intake queue…', 'info');
      await bxClient.executeViaIdentity(wallet, bxClient.exchangeAddr, innerHex, {
        extraTargets: [mkt.oracleAddr],
      });
      await refreshAll();
      const rFmt = formatReturnPerDollar(netReturnBpsFromPrice(priceBps));
      showBanner(
        `✅ ${state.ticketSide === BET_SIDE.BID ? 'Buyer Bid' : 'Seller Ask'} placed (${lots} lots @ ${
          rFmt.netUsdStr
        }/$1)! Clears on next block.`,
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

      showBanner('⏳ Step 2/2: Verifying Oracle WASM code_hash & listing market on BettingExchange…', 'info');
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

  // Delegated clicks: Market Cards, Book Rows, Quick Chips, Secondary Exits, Cancel Order, Reporter Console
  document.addEventListener('click', async (ev) => {
    const selCard = ev.target.closest('[data-select-event]');
    if (selCard) {
      state.selectedEventId = selCard.getAttribute('data-select-event');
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

    // 1-Click Secondary Exit for Buyer LONG (`sellBoughtWager`)
    const exitLongBtn = ev.target.closest('[data-exit-long]');
    if (exitLongBtn && !state.busy) {
      state.busy = true;
      const eid = exitLongBtn.getAttribute('data-exit-long');
      const lots = Number(exitLongBtn.getAttribute('data-exit-lots'));
      const mkt = state.full?.markets?.find((m) => m.eventId === eid);
      const targetPx = Math.max(100, (mkt?.bestBidBps || mkt?.oracleProbBps || 5000));
      try {
        showBanner(
          `⏳ Posting secondary exit Ask for ${lots} bought LONG lots @ ${(targetPx / 100).toFixed(
            2
          )}% ($0 extra cash required)…`,
          'info'
        );
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.sellBoughtWager(eid, targetPx, lots),
          { extraTargets: mkt?.oracleAddr ? [mkt.oracleAddr] : [] }
        );
        await refreshAll();
        showBanner(`💸 Listed ${lots} LONG wager lots for early sale ($0 new cash debited)!`, 'ok');
      } catch (err) {
        showBanner(`🚫 Secondary sale failed: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
      }
      return;
    }

    // 1-Click Secondary Exit for Seller SHORT (`closeShortLiability`)
    const exitShortBtn = ev.target.closest('[data-exit-short]');
    if (exitShortBtn && !state.busy) {
      state.busy = true;
      const eid = exitShortBtn.getAttribute('data-exit-short');
      const lots = Number(exitShortBtn.getAttribute('data-exit-lots'));
      const mkt = state.full?.markets?.find((m) => m.eventId === eid);
      const targetPx = Math.min(9900, (mkt?.bestAskBps || mkt?.oracleProbBps || 5000));
      try {
        showBanner(
          `⏳ Posting secondary liability exit Bid for ${lots} SHORT lots @ ${(targetPx / 100).toFixed(
            2
          )}% ($0 extra cash required)…`,
          'info'
        );
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.closeShortLiability(eid, targetPx, lots),
          { extraTargets: mkt?.oracleAddr ? [mkt.oracleAddr] : [] }
        );
        await refreshAll();
        showBanner(`🛡️ Listed ${lots} SHORT liability lots for early closeout ($0 new cash debited)!`, 'ok');
      } catch (err) {
        showBanner(`🚫 Liability closeout failed: ${escapeHtml(err.message || err)}`, 'err');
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
        showBanner(`⏳ Cancelling Order #${oid} & refunding escrowed fiat…`, 'info');
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.cancelOrder(oid)
        );
        await refreshAll();
        showBanner(`✅ Order #${oid} cancelled and prefunded escrow returned!`, 'ok');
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

  const headerApi = mountSlxUnifiedHeader({
    mountEl: document.getElementById('slxUnifiedHeaderMount'),
    currentAppId: 'betting',
    title: 'EventCLOB — Return-per-$1 Betting Exchange',
    subtitle: '100% Fiat-Prefunded CLOB • Secondary Early Exits • Mandatory Bonded BFT Event Oracle',
    wallet,
    onEndpointChange: (newRpc) => {
      rpcUrl = newRpc;
      bxClient.staticCfg = null;
      refreshAll();
    },
    onWalletChange: () => {
      refreshAll();
    },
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
