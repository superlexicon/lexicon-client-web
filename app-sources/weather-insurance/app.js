/**
 * WeatherShield v3.0 — Simplified 2-Column Top-3 Bids/Offers Exchange & 5-State Markov Trajectory Desk
 * (`app-sources/weather-insurance/app.js`, SuperLexicon HFS)
 *
 * Implements:
 *  - Clean 2-column layout (matching Lexi World Cup & TransitDEX):
 *      • Left Panel: Compact PUSD Capital bar + 3 Tabs (Bids & Offers | Quotes | Policies)
 *        + 2-sided Top-3 Policyholder Bids × Top-3 Underwriter Offers Peril Ladder
 *        + Inline Order Slip (Buy Cover / Underwrite + collapsible $0-cash Secondary & Reinsurance)
 *      • Right Panel: Interactive 5-State Non-Homogeneous Markov Regime-Trajectory Visualiser
 *        (velocity Δx/Δt, acceleration Δ²x/dt², physical precursors, K-step probabilities)
 *        + Live 4-Sensor Telemetry + Station Trajectory & Markov Cone + Parametric Payout Curve
 *        + Compact 5-Agency BFT Physical Quorum Strip
 */

import {
  ZERO_ADDR,
  shortAddr,
  keccak256Hex,
  utf8ToBytes,
  SlxWalletManager,
  getDefaultNodeWsUrl,
  slxNodeRpc,
  readOnChainIdentityNickname,
  slxWatchChainApp,
  fetchWeatherLifecycleHistory,
  renderDomainLifecycleBlotterHtml,
} from '@superlexicon/sdk';
import { mountSlxUnifiedHeader } from '@superlexicon/sdk/ui';
import { mountHfsRegistryDropdown } from '@superlexicon/sdk/hfs-deployers';

const {
  COVERAGE_LOT_UNITS,
  WEATHER_METRICS,
  WEATHER_PERIL_DOMAINS,
  WEATHER_DIRECTIONS,
  WEATHER_PAYOUT_MODES,
  WEATHER_PERIL_STATUS,
  WEATHER_POLICY_STATUS,
  WEATHER_MARKOV_STATES,
  WEATHER_SIDE,
  WEATHER_INSURANCE_TOPICS,
  WEATHER_STATION_PRESETS,
  WeatherOracleAbi,
  WeatherInsuranceAbi,
  WeatherInsuranceClient,
  computeParametricPayoutBps,
  evaluateMarkovTrajectoryModel,
  unpackSynopCellsForMetric,
  formatWeatherMetricValue,
  bidPriceFromMinReturnBps,
  askPriceFromMaxReturnBps,
  netReturnBpsFromPrice,
  formatUsdUnits,
} =
  globalThis.__SLX_BUNDLE_SDK_WEATHER_INSURANCE__ ||
  globalThis.__SLX_HOST_MODULES__?.['@superlexicon/sdk/weather-insurance'] ||
  globalThis.__SLX_HOST_MODULES__?.['@superlexicon/sdk'] ||
  {};

let rpcUrl = getDefaultNodeWsUrl();
const wallet = new SlxWalletManager();
const wsClient = new WeatherInsuranceClient({ rpcUrlFn: () => rpcUrl });
if (typeof window !== 'undefined') {
  window.__SLX_WALLET__ = wallet;
  window.__E2E_ERRORS__ = window.__E2E_ERRORS__ || [];
  window.addEventListener('error', (e) => window.__E2E_ERRORS__.push(String(e?.message || e)));
  window.addEventListener('unhandledrejection', (e) =>
    window.__E2E_ERRORS__.push(String(e?.reason?.message || e?.reason || e))
  );
}

const handleCache = new Map();

const REGION_FLAGS = {
  'SG-CHANGI': '🇸🇬',
  'SG-LIVE-WMO': '🇸🇬',
  'JP-TOKYO': '🇯🇵',
  'JP-SAGAMI-EQ': '🌋',
  'VN-MEKONG': '🇻🇳',
  'VN-SEAS5-CAT': '🛰️',
  'DE-NORTHSEA': '🇩🇪',
  'DE-RHINE': '🇩🇪',
  'US-MIAMI': '🇺🇸',
  'US-MIAMI-SURGE': '🌀',
  'US-FL-LIVECAT': '⚡',
  'US-MISS-FLOOD': '🌊',
  'US-LA-WILDFIRE': '🔥',
};

const SHORT_REGION_NAMES = {
  'SG-CHANGI': 'SG Monsoon Rain',
  'SG-LIVE-WMO': 'SG Downpour',
  'US-FL-LIVECAT': 'Miami Peak Gust',
  'US-MIAMI-SURGE': 'Miami Wave Surge',
  'JP-TOKYO': 'Tokyo Bay Low-P',
  'JP-SAGAMI-EQ': 'Tokyo Quake Mw6+',
  'DE-RHINE': 'Rhine Heatwave',
  'DE-NORTHSEA': 'North Sea Wind',
  'US-MISS-FLOOD': 'Mississippi Flood',
  'US-LA-WILDFIRE': 'SoCal Wildfire',
  'VN-SEAS5-CAT': 'Mekong Monsoon',
};

const state = {
  busy: false,
  viewMode:
    typeof window !== 'undefined' &&
    (window.location.hash === '#docs' ||
      new URLSearchParams(window.location.search).get('tab') === 'docs')
      ? 'docs'
      : 'desk',
  leftTab:
    typeof window !== 'undefined' && window.location.hash === '#blotter'
      ? 'positions'
      : 'exchange', // 'exchange' | 'orders' | 'positions'
  positionsSubTab:
    typeof window !== 'undefined' && window.location.hash === '#blotter'
      ? 'blotter'
      : 'book', // 'book' | 'blotter'
  selectedPerilId: '',
  domainFilter: 'all', // 'all' | 'weather' | 'disaster'
  ticketTier: 'primary', // 'primary' | 'secondary'
  persona: WEATHER_SIDE.BUY_COVERAGE, // 1 = Policyholder Buy, 2 = Insurer Underwrite
  secAction: 'assign_policy', // 'assign_policy' | 'cede_reinsurance' | 'buy_secondary' | 'assume_reinsurance'
  quoteMode: 'rate', // 'rate' | 'multiple'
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

function showBanner(html, tone = 'info') {
  const el = document.getElementById('wsBanner');
  if (!el) return;
  el.className = `ws-banner ${tone === 'ok' ? 'ok' : tone === 'err' ? 'err' : ''}`;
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

function flagForRegion(regionCode) {
  const code = String(regionCode || '').toUpperCase();
  if (REGION_FLAGS[code]) return REGION_FLAGS[code];
  if (code.startsWith('SG')) return '🇸🇬';
  if (code.startsWith('JP')) return '🇯🇵';
  if (code.startsWith('VN')) return '🇻🇳';
  if (code.startsWith('DE')) return '🇩🇪';
  if (code.startsWith('US')) return '🇺🇸';
  return '🌍';
}

function shortPerilLabel(pol) {
  const reg = String(pol?.perilDetails?.regionCode || '').toUpperCase();
  if (SHORT_REGION_NAMES[reg]) return SHORT_REGION_NAMES[reg];
  const rawTitle = String(pol?.perilDetails?.title || reg || `Peril #${pol?.marketIdx || 0}`);
  return rawTitle.length > 20 ? `${rawTitle.slice(0, 19)}…` : rawTitle;
}

function getSelectedPolicy() {
  if (!state.full?.policies?.length) return null;
  return (
    state.full.policies.find((p) => p.perilId === state.selectedPerilId) ||
    state.full.policies[0] ||
    null
  );
}

function getPolicyMarkov(pol) {
  if (!pol) return null;
  if (pol.markov) return pol.markov;
  if (typeof evaluateMarkovTrajectoryModel === 'function') {
    return evaluateMarkovTrajectoryModel(
      pol,
      pol.perilDetails,
      pol.actuarialPricing,
      state.full?.overview?.blockNumber || 0
    );
  }
  return null;
}

function formatTriggerRange(pol) {
  const mk = Number(pol.metricKind || 1);
  const spec = WEATHER_METRICS[mk] || WEATHER_METRICS[1];
  const dirSym = pol.direction === WEATHER_DIRECTIONS.LTE_LOWER ? '≤' : '≥';
  const fmtN = (x100) => {
    const v = x100 / 100;
    if (mk === 8) return `${Math.round(v / 100) / 10}k`;
    if (mk === 7 || mk === 10) return v.toFixed(1);
    return v.toFixed(0);
  };
  const att = fmtN(pol.attachValX100);
  const exh = fmtN(pol.exhaustValX100);
  if (pol.payoutMode === WEATHER_PAYOUT_MODES.BINARY_CLIFF || pol.attachValX100 === pol.exhaustValX100) {
    return `${dirSym}${att}${spec.unit}`;
  }
  return `${att}→${exh}${spec.unit}`;
}

function policyMatchesFilter(p, filt) {
  if (!filt || filt === 'all') return true;
  const mk = Number(p.metricKind || 1);
  const isDisaster = mk >= 7 || (mk === 6 && p.direction === WEATHER_DIRECTIONS.LTE_LOWER);
  if (filt === 'disaster') return isDisaster;
  if (filt === 'weather') return !isDisaster;
  return true;
}

function getMyPositionForPeril(perilId) {
  if (!perilId || !state.full?.portfolio?.positions) return null;
  return state.full.portfolio.positions.find((p) => p.perilId === perilId) || null;
}

function isEffectiveBuySide() {
  if (state.ticketTier === 'secondary') {
    return state.secAction === 'cede_reinsurance' || state.secAction === 'buy_secondary';
  }
  return state.persona === WEATHER_SIDE.BUY_COVERAGE;
}

function currentEffectiveRateBps() {
  const rawVal = Number(document.getElementById('inpQuoteVal')?.value || 5.5);
  if (state.quoteMode === 'rate') {
    return Math.max(100, Math.min(9800, Math.round(rawVal * 100)));
  }
  const netBps = Math.max(150, Math.min(990_000, Math.round(rawVal * 10_000)));
  return isEffectiveBuySide()
    ? bidPriceFromMinReturnBps(netBps)
    : askPriceFromMaxReturnBps(netBps);
}

function applyRateToTicket(rateBps) {
  const inp = document.getElementById('inpQuoteVal');
  if (!inp) return;
  const clamped = Math.max(100, Math.min(9800, Math.round(Number(rateBps || 500))));
  if (state.quoteMode === 'rate') {
    inp.value = (clamped / 100).toFixed(2);
  } else {
    const netBps = netReturnBpsFromPrice(clamped);
    inp.value = (netBps / 10_000).toFixed(2);
  }
  updateTicketPreview();
}

function setLeftTab(tab) {
  state.leftTab = tab;
  document.querySelectorAll('[data-left-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-left-tab') === tab);
  });
  const ex = document.getElementById('leftPaneExchange');
  const ords = document.getElementById('leftPaneOrders');
  const pos = document.getElementById('leftPanePositions');
  if (ex) ex.style.display = tab === 'exchange' ? '' : 'none';
  if (ords) ords.style.display = tab === 'orders' ? '' : 'none';
  if (pos) pos.style.display = tab === 'positions' ? '' : 'none';
}

function updateTicketPreview() {
  const pol = getSelectedPolicy();
  const myPos = getMyPositionForPeril(pol?.perilId);
  const curBlk = state.full?.overview?.blockNumber || 0;
  const cutoffPassed = Boolean(pol && curBlk > 0 && curBlk >= pol.tradingCutoffBlock);
  const closed = Boolean(pol && pol.status !== WEATHER_POLICY_STATUS.ACTIVE);

  const isSec = state.ticketTier === 'secondary';
  const isBuy = state.persona === WEATHER_SIDE.BUY_COVERAGE;

  const slipEl = document.getElementById('wsOrderSlip');
  const sidePill = document.getElementById('lblSlipSidePill');
  const slipName = document.getElementById('lblSlipPerilName');
  if (slipName && pol) {
    slipName.textContent = `${flagForRegion(pol.perilDetails?.regionCode)} ${shortPerilLabel(pol)}`;
  }

  document.getElementById('btnPersonaBuy')?.classList.toggle('active-buy', !isSec && isBuy);
  document.getElementById('btnPersonaUnderwrite')?.classList.toggle('active-uw', !isSec && !isBuy);
  document.getElementById('btnModeRate')?.classList.toggle('active', state.quoteMode === 'rate');
  document.getElementById('btnModeMultiple')?.classList.toggle('active', state.quoteMode === 'multiple');

  document.querySelectorAll('[data-sec-action]').forEach((btn) => {
    btn.classList.toggle('active', isSec && btn.getAttribute('data-sec-action') === state.secAction);
  });
  const resetBtn = document.getElementById('btnResetPrimary');
  if (resetBtn) resetBtn.style.display = isSec ? 'block' : 'none';
  const secStateLbl = document.getElementById('lblSecSummaryState');
  if (secStateLbl) {
    secStateLbl.textContent = isSec
      ? 'ACTIVE IN SLIP'
      : cutoffPassed
      ? '⚡ Live-Cat Open'
      : 'Primary Active';
  }

  const rateBps = currentEffectiveRateBps();
  const lots = Math.max(1, Math.floor(Number(document.getElementById('inpCoverageLots')?.value || 250)));
  const reserveBps = COVERAGE_LOT_UNITS - rateBps;
  const premiumUnits = lots * rateBps;
  const uwReserveUnits = lots * reserveBps;
  const totalPotUnits = lots * COVERAGE_LOT_UNITS;

  const lblInp = document.getElementById('lblQuoteInput');
  const lblUnit = document.getElementById('lblQuoteUnit');
  const lblLots = document.getElementById('lblLotsInput');
  const lblCut = document.getElementById('lblCutoffHint');
  const depLbl = document.getElementById('bdYourDepositLbl');
  const depVal = document.getElementById('bdYourDepositVal');
  const cpLbl = document.getElementById('bdCounterpartyLbl');
  const cpVal = document.getElementById('bdCounterpartyVal');
  const potVal = document.getElementById('bdTotalPotVal');
  const scenVal = document.getElementById('scenOutcomeVal');

  if (lblUnit) lblUnit.textContent = state.quoteMode === 'rate' ? '%' : 'x';
  if (potVal) potVal.textContent = formatUsdUnits(totalPotUnits);

  const isCloseMode = isSec && (state.secAction === 'assign_policy' || state.secAction === 'cede_reinsurance');
  const maxCloseLots =
    state.secAction === 'assign_policy'
      ? myPos?.insuredLots || 0
      : state.secAction === 'cede_reinsurance'
      ? myPos?.underwrittenLots || 0
      : 0;

  if (!isSec) {
    if (slipEl) slipEl.className = `ws-bf-slip ${isBuy ? 'is-buy' : 'is-uw'}`;
    if (sidePill) {
      sidePill.className = `ws-bf-side-pill ${isBuy ? 'buy' : 'uw'}`;
      sidePill.textContent = isBuy ? 'BUY COVER' : 'UNDERWRITE';
    }
    if (lblCut) lblCut.textContent = cutoffPassed ? '🔒 Cutoff' : '$1/lot';
    if (isBuy) {
      if (lblInp) lblInp.textContent = state.quoteMode === 'rate' ? 'Max Premium (%)' : 'Min Multiple';
      if (lblLots) lblLots.textContent = 'Coverage ($ USD)';
      if (depLbl) depLbl.textContent = `Your Premium (${(rateBps / 100).toFixed(2)}%)`;
      if (depVal) depVal.textContent = `${formatUsdUnits(premiumUnits)} PUSD`;
      if (cpLbl) cpLbl.textContent = `Insurer Reserve (${(reserveBps / 100).toFixed(2)}%)`;
      if (cpVal) cpVal.textContent = formatUsdUnits(uwReserveUnits);
      if (scenVal) {
        scenVal.textContent = `100% Claim: +${formatUsdUnits(uwReserveUnits)} net • Safe: −${formatUsdUnits(premiumUnits)}`;
      }
    } else {
      if (lblInp) lblInp.textContent = state.quoteMode === 'rate' ? 'Min Premium (%)' : 'Max Multiple';
      if (lblLots) lblLots.textContent = 'Capacity ($ USD)';
      if (depLbl) depLbl.textContent = `Your Statutory Reserve (${(reserveBps / 100).toFixed(2)}%)`;
      if (depVal) depVal.textContent = `${formatUsdUnits(uwReserveUnits)} PUSD`;
      if (cpLbl) cpLbl.textContent = `Premium Yield (${(rateBps / 100).toFixed(2)}%)`;
      if (cpVal) cpVal.textContent = formatUsdUnits(premiumUnits);
      if (scenVal) {
        scenVal.textContent = `Safe: +${formatUsdUnits(premiumUnits)} yield • 100% Trigger: −${formatUsdUnits(uwReserveUnits)}`;
      }
    }
  } else {
    if (slipEl) slipEl.className = 'ws-bf-slip is-buy';
    if (sidePill) {
      sidePill.className = 'ws-bf-side-pill sec';
      sidePill.textContent = 'SECONDARY';
    }
    if (state.secAction === 'assign_policy') {
      if (lblInp) lblInp.textContent = 'Min Sale Rate (%)';
      if (lblLots) lblLots.textContent = 'Lots to Assign';
      if (lblCut) lblCut.textContent = `Held: $${maxCloseLots}`;
      if (depLbl) depLbl.textContent = 'Extra Wallet Cash';
      if (depVal) depVal.textContent = '$0.00 (Policy-Backed)';
      if (cpLbl) cpLbl.textContent = `Cash Proceeds (${(rateBps / 100).toFixed(2)}%)`;
      if (cpVal) cpVal.textContent = `+${formatUsdUnits(premiumUnits)}`;
      if (scenVal) scenVal.textContent = `Locks in +${formatUsdUnits(premiumUnits)} cash with ΔOI = 0`;
    } else if (state.secAction === 'cede_reinsurance') {
      if (lblInp) lblInp.textContent = 'Max Cede Rate (%)';
      if (lblLots) lblLots.textContent = 'Liability to Cede';
      if (lblCut) lblCut.textContent = `Held: $${maxCloseLots}`;
      if (depLbl) depLbl.textContent = 'Extra Wallet Cash';
      if (depVal) depVal.textContent = '$0.00 (Pot-Backed)';
      if (cpLbl) cpLbl.textContent = `Reserve Released (${(reserveBps / 100).toFixed(2)}%)`;
      if (cpVal) cpVal.textContent = `+${formatUsdUnits(uwReserveUnits)}`;
      if (scenVal) scenVal.textContent = 'Reinsurer assumes 100% of ceded catastrophe tail risk';
    } else if (state.secAction === 'buy_secondary') {
      if (lblInp) lblInp.textContent = 'Max Buy Rate (%)';
      if (lblLots) lblLots.textContent = 'Secondary Lots';
      if (lblCut) lblCut.textContent = 'ΔOI = 0';
      if (depLbl) depLbl.textContent = `Purchase Cost (${(rateBps / 100).toFixed(2)}%)`;
      if (depVal) depVal.textContent = `${formatUsdUnits(premiumUnits)} PUSD`;
      if (cpLbl) cpLbl.textContent = 'Existing Pot Reserve';
      if (cpVal) cpVal.textContent = formatUsdUnits(uwReserveUnits);
      if (scenVal) scenVal.textContent = 'Steps into active Policyholder cover (open post-cutoff)';
    } else {
      if (lblInp) lblInp.textContent = 'Min Reins Rate (%)';
      if (lblLots) lblLots.textContent = 'Reins Capacity';
      if (lblCut) lblCut.textContent = 'ΔOI = 0';
      if (depLbl) depLbl.textContent = `Reinsurance Reserve (${(reserveBps / 100).toFixed(2)}%)`;
      if (depVal) depVal.textContent = `${formatUsdUnits(uwReserveUnits)} PUSD`;
      if (cpLbl) cpLbl.textContent = `Premium Earned (${(rateBps / 100).toFixed(2)}%)`;
      if (cpVal) cpVal.textContent = formatUsdUnits(premiumUnits);
      if (scenVal) scenVal.textContent = 'Assumes ceded insurer liability for reinsurance yield';
    }
  }

  const subBtn = document.getElementById('btnSubmitOrder');
  if (subBtn) {
    const missingHeld = isCloseMode && maxCloseLots <= 0;
    const blockedPrimary = !isSec && cutoffPassed;
    subBtn.disabled = state.busy || closed || blockedPrimary || missingHeld;
    const buyStyle =
      (!isSec && isBuy) ||
      (isSec && (state.secAction === 'assign_policy' || state.secAction === 'buy_secondary'));
    subBtn.className = `ws-submit-btn mono ${buyStyle ? 'ws-submit-buy' : 'ws-submit-uw'}`;

    if (closed) {
      subBtn.textContent = 'Policy Settled';
    } else if (blockedPrimary) {
      subBtn.textContent = '🔒 Primary Cutoff — Open Secondary Below';
    } else if (missingHeld) {
      subBtn.textContent =
        state.secAction === 'assign_policy'
          ? 'No Active Policy Held to Assign'
          : 'No Underwritten Risk Held to Cede';
    } else if (!isSec) {
      subBtn.textContent = isBuy
        ? `✓ Buy $${lots.toLocaleString()} Coverage (${formatUsdUnits(premiumUnits)} Prem)`
        : `✓ Underwrite $${lots.toLocaleString()} Risk (${formatUsdUnits(uwReserveUnits)} Reserve)`;
    } else if (state.secAction === 'assign_policy') {
      subBtn.textContent = `🔄 Assign $${Math.min(lots, maxCloseLots).toLocaleString()} Policy ($0 Cash)`;
    } else if (state.secAction === 'cede_reinsurance') {
      subBtn.textContent = `♻️ Cede $${Math.min(lots, maxCloseLots).toLocaleString()} Reinsurance ($0 Cash)`;
    } else if (state.secAction === 'buy_secondary') {
      subBtn.textContent = `⚡ Buy $${lots.toLocaleString()} Assigned Policy (${formatUsdUnits(premiumUnits)})`;
    } else {
      subBtn.textContent = `🏛️ Assume $${lots.toLocaleString()} Reinsurance (${formatUsdUnits(uwReserveUnits)})`;
    }
  }
}

function renderDepthGrid(policies, selectedPerilId) {
  const wrap = document.getElementById('wsDepthGrid');
  if (!wrap) return;

  const filtered = policies.filter((p) => policyMatchesFilter(p, state.domainFilter));
  const list = filtered.length ? filtered : policies;

  if (!list.length) {
    wrap.innerHTML = `<div class="mono ws-muted" style="padding:12px;font-size:11px;">Loading live Subnet 1 weather &amp; catastrophe perils…</div>`;
    return;
  }

  const fmtCellRate = (bps) => `${(bps / 100).toFixed(1)}%`;
  const fmtCellSz = (lots) => (lots >= 1000 ? `$${(lots / 1000).toFixed(1)}k` : `$${lots}`);

  const rowsHtml = list
    .map((p) => {
      const pd = p.perilDetails;
      const isSel = p.perilId === selectedPerilId;
      const flag = flagForRegion(pd?.regionCode);
      const shortName = shortPerilLabel(p);
      const mkv = getPolicyMarkov(p);
      const stSpec = mkv?.stateSpec || WEATHER_MARKOV_STATES?.[0] || { colorHex: '#64748b', id: 0 };
      const fairPct = mkv?.markovFairQuote?.premiumRatePct || p.fairQuote?.premiumRatePct || '—';
      const trigTxt = formatTriggerRange(p);

      const bids = p.snapshot?.bids || []; // [0]=Best Bid, [1]=2nd, [2]=3rd
      const asks = p.snapshot?.asks || []; // [0]=Best Ask, [1]=2nd, [2]=3rd

      // Depth ladder order: [Bid3, Bid2, BestBid] | [BestOffer, Offer2, Offer3]
      const bidSlots = [bids[2] || null, bids[1] || null, bids[0] || null];
      const askSlots = [asks[0] || null, asks[1] || null, asks[2] || null];

      const bidCellsHtml = bidSlots
        .map((b, idx) => {
          const lv = 2 - idx; // lv2, lv1, lv0 (Best)
          if (!b) {
            return `<button type="button" class="ws-bf-cell bid-lv${lv} is-empty mono" data-cell-peril="${escapeHtml(p.perilId)}" data-cell-side="uw" data-cell-rate="${mkv?.blendedTechnicalBps || p.liveHazardBps || 500}">
              <span class="ws-bf-rate">—</span>
              <span class="ws-bf-sz">$0</span>
            </button>`;
          }
          return `<button type="button" class="ws-bf-cell bid-lv${lv} mono" data-cell-peril="${escapeHtml(p.perilId)}" data-cell-side="uw" data-cell-rate="${b.rateBps}" title="Policyholder Bid: ${(b.rateBps / 100).toFixed(2)}% ($${b.lots} demand) — Click to Underwrite">
            <span class="ws-bf-rate">${fmtCellRate(b.rateBps)}</span>
            <span class="ws-bf-sz">${fmtCellSz(b.lots)}</span>
          </button>`;
        })
        .join('');

      const askCellsHtml = askSlots
        .map((a, idx) => {
          const lv = idx; // lv0 (Best), lv1, lv2
          if (!a) {
            return `<button type="button" class="ws-bf-cell ask-lv${lv} is-empty mono" data-cell-peril="${escapeHtml(p.perilId)}" data-cell-side="buy" data-cell-rate="${mkv?.blendedTechnicalBps || p.liveHazardBps || 600}">
              <span class="ws-bf-rate">—</span>
              <span class="ws-bf-sz">$0</span>
            </button>`;
          }
          return `<button type="button" class="ws-bf-cell ask-lv${lv} mono" data-cell-peril="${escapeHtml(p.perilId)}" data-cell-side="buy" data-cell-rate="${a.rateBps}" title="Underwriter Offer: ${(a.rateBps / 100).toFixed(2)}% ($${a.lots} capacity) — Click to Buy Cover">
            <span class="ws-bf-rate">${fmtCellRate(a.rateBps)}</span>
            <span class="ws-bf-sz">${fmtCellSz(a.lots)}</span>
          </button>`;
        })
        .join('');

      return `
        <div class="ws-bf-row ${isSel ? 'is-selected' : ''}" data-row-peril="${escapeHtml(p.perilId)}">
          <div class="ws-bf-peril" data-pick-peril="${escapeHtml(p.perilId)}" title="${escapeHtml(pd?.title || shortName)}">
            <div class="ws-bf-peril-name">${flag} ${escapeHtml(shortName)}</div>
            <div class="ws-bf-peril-sub mono">
              <span class="ws-mkv-dot" style="background:${stSpec.colorHex};"></span>
              <span>S${stSpec.id ?? 0}·${escapeHtml(fairPct)}</span>
              <span>· ${escapeHtml(trigTxt)}</span>
            </div>
          </div>
          ${bidCellsHtml}
          ${askCellsHtml}
        </div>
      `;
    })
    .join('');

  wrap.innerHTML = `
    <div class="ws-bf-hdr mono">
      <span>PERIL &amp; MARKOV</span>
      <span class="ws-bf-hdr-bids">POLICYHOLDER BIDS (3·2·BEST)</span>
      <span class="ws-bf-hdr-asks">INSURER OFFERS (BEST·2·3)</span>
    </div>
    ${rowsHtml}
  `;
}

function renderMarkovChainSvg(pol, mkv) {
  const svg = document.getElementById('markovChainSvg');
  if (!svg || !pol || !mkv) return;

  const P = mkv.transitionMatrixBps || [
    [9730, 240, 30, 0, 0],
    [1200, 7290, 550, 60, 900],
    [0, 650, 7400, 1400, 550],
    [0, 0, 400, 9400, 200],
    [2800, 600, 0, 0, 6600],
  ];
  const probs = mkv.horizonProbsBps || [8000, 1000, 500, 300, 200];
  const cur = mkv.currentState ?? 0;

  const nodes = [
    { id: 0, code: 'S0 QUIESCENT', sub: 'Calm Baseline', x: 84, y: 42, w: 132, h: 52, col: '#94a3b8', bg: '#0f172a' },
    { id: 1, code: 'S1 PRECURSOR', sub: 'Drift / Coupling', x: 268, y: 42, w: 132, h: 52, col: '#38bdf8', bg: '#082f49' },
    { id: 2, code: 'S2 INTENSIFYING', sub: 'Δx/Δt > 0 Surge', x: 454, y: 42, w: 136, h: 52, col: '#f59e0b', bg: '#451a03' },
    { id: 3, code: 'S3 CRITICAL', sub: 'Trigger Zone', x: 648, y: 42, w: 138, h: 52, col: '#f43f5e', bg: '#4c0519' },
    { id: 4, code: 'S4 DECAYING', sub: 'Receding Post-Peak', x: 268, y: 120, w: 168, h: 36, col: '#10b981', bg: '#064e3b' },
  ];

  const pct = (bps) => `${(Number(bps || 0) / 100).toFixed(1)}%`;

  const arrowPill = (x, y, txt, strokeCol) => `
    <g>
      <rect x="${x - 21}" y="${y - 8}" width="42" height="15" rx="4" fill="#070d19" stroke="${strokeCol}" stroke-opacity="0.55" stroke-width="1"/>
      <text x="${x}" y="${y + 3}" text-anchor="middle" fill="${strokeCol}" font-size="8.6" font-family="monospace" font-weight="bold">${txt}</text>
    </g>
  `;

  const nodesSvg = nodes
    .map((n) => {
      const active = cur === n.id;
      const x0 = n.x - n.w / 2;
      const y0 = n.y - n.h / 2;
      const strokeW = active ? 2.4 : 1.2;
      const glow = active ? `filter="url(#mkvGlow)"` : '';
      const nowTag = active
        ? `<rect x="${x0 + n.w - 40}" y="${y0 + 4}" width="35" height="12" rx="6" fill="${n.col}" fill-opacity="0.24" stroke="${n.col}" stroke-width="0.9"/>
           <text x="${x0 + n.w - 22.5}" y="${y0 + 12.6}" text-anchor="middle" fill="#ffffff" font-size="7.4" font-family="monospace" font-weight="bold">NOW</text>`
        : '';

      if (n.id === 4) {
        return `
          <g ${glow}>
            <rect x="${x0}" y="${y0}" width="${n.w}" height="${n.h}" rx="9" fill="${active ? n.bg : '#0b1324'}" stroke="${n.col}" stroke-opacity="${active ? '1' : '0.42'}" stroke-width="${strokeW}"/>
            <text x="${x0 + 10}" y="${y0 + 14}" fill="${n.col}" font-size="8.6" font-family="monospace" font-weight="bold">${n.code}</text>
            <text x="${x0 + 10}" y="${y0 + 27}" fill="#94a3b8" font-size="8" font-family="sans-serif">${n.sub}</text>
            <text x="${x0 + n.w - 10}" y="${y0 + 23}" text-anchor="end" fill="#f8fafc" font-size="12" font-family="monospace" font-weight="bold">${pct(probs[4])}</text>
          </g>
        `;
      }

      return `
        <g ${glow}>
          <rect x="${x0}" y="${y0}" width="${n.w}" height="${n.h}" rx="10" fill="${active ? n.bg : '#0b1324'}" stroke="${n.col}" stroke-opacity="${active ? '1' : '0.42'}" stroke-width="${strokeW}"/>
          <text x="${x0 + 9}" y="${y0 + 14}" fill="${n.col}" font-size="8.5" font-family="monospace" font-weight="bold">${n.code}</text>
          ${nowTag}
          <text x="${x0 + 9}" y="${y0 + 34}" fill="#f8fafc" font-size="14.5" font-family="monospace" font-weight="bold">${pct(probs[n.id])}</text>
          <text x="${x0 + n.w - 8}" y="${y0 + 44}" text-anchor="end" fill="#94a3b8" font-size="7.8" font-family="sans-serif">${n.sub}</text>
        </g>
      `;
    })
    .join('');

  svg.innerHTML = `
    <defs>
      <filter id="mkvGlow" x="-15%" y="-15%" width="130%" height="130%">
        <feDropShadow dx="0" dy="0" stdDeviation="3.5" flood-color="#38bdf8" flood-opacity="0.45"/>
      </filter>
      <marker id="arrSky" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8"/>
      </marker>
      <marker id="arrAmb" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b"/>
      </marker>
      <marker id="arrRose" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#f43f5e"/>
      </marker>
      <marker id="arrEm" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#10b981"/>
      </marker>
    </defs>

    <!-- Forward Intensification Spine: S0 -> S1 -> S2 -> S3 -->
    <line x1="150" y1="42" x2="200" y2="42" stroke="#38bdf8" stroke-width="1.8" marker-end="url(#arrSky)"/>
    <line x1="334" y1="42" x2="384" y2="42" stroke="#f59e0b" stroke-width="1.9" marker-end="url(#arrAmb)"/>
    <line x1="522" y1="42" x2="577" y2="42" stroke="#f43f5e" stroke-width="2.1" marker-end="url(#arrRose)"/>

    <!-- Relaxation / Decay Arcs via S4 -->
    <path d="M 454 68 Q 454 120 356 120" fill="none" stroke="#10b981" stroke-width="1.4" stroke-dasharray="3,2" marker-end="url(#arrEm)"/>
    <line x1="268" y1="68" x2="268" y2="100" stroke="#10b981" stroke-width="1.3" stroke-dasharray="3,2" marker-end="url(#arrEm)"/>
    <path d="M 184 120 Q 84 120 84 70" fill="none" stroke="#10b981" stroke-width="1.5" marker-end="url(#arrEm)"/>

    ${nodesSvg}

    <!-- Live Dynamic Transition Probability Pills -->
    ${arrowPill(175, 22, pct(P[0][1]), '#38bdf8')}
    ${arrowPill(359, 22, pct(P[1][2]), '#f59e0b')}
    ${arrowPill(550, 22, pct(P[2][3]), '#f43f5e')}
    ${arrowPill(424, 108, pct(P[2][4]), '#10b981')}
    ${arrowPill(116, 110, pct(P[4][0]), '#10b981')}
  `;

  // Update Markov Header Badge & 4-Cell Readout
  const badgeEl = document.getElementById('badgeMarkovState');
  if (badgeEl) {
    const toneMap = { slate: 'ws-badge-slate', cyan: 'ws-badge-cyan', amber: 'ws-badge-amber', rose: 'ws-badge-rose', emerald: 'ws-badge-emerald' };
    badgeEl.className = `ws-badge mono ${toneMap[mkv.stateSpec?.badgeTone] || 'ws-badge-cyan'}`;
    badgeEl.textContent = mkv.stateSpec?.label?.toUpperCase() || 'S0 · QUIESCENT';
  }
  const descEl = document.getElementById('lblMarkovDesc');
  if (descEl && mkv.stateSpec?.desc) {
    descEl.textContent = `${mkv.stateSpec.desc} (${mkv.kSteps}-step forward horizon rollout).`;
  }
  const wLbl = document.getElementById('lblMarkovWeight');
  if (wLbl) {
    const wPct = Math.round((mkv.markovWeightBps || 7800) / 100);
    wLbl.textContent = `${wPct}% Markov Trajectory • ${100 - wPct}% 5-Agency Ensemble`;
  }

  const mk = Number(pol.metricKind || 1);
  const spec = WEATHER_METRICS[mk] || WEATHER_METRICS[1];
  const dec = typeof spec.decimals === 'number' ? spec.decimals : 1;
  const rawStepUnit = (mkv.velocityPerStepX100 || 0) / 100;
  const rawSign = rawStepUnit >= 0 ? '+' : '';
  const velStr = `${rawSign}${rawStepUnit.toFixed(dec)} ${spec.unit}/step (${mkv.velocityBps >= 0 ? '+' : ''}${mkv.velocityBps} bps)`;

  const velEl = document.getElementById('mkvVelocityVal');
  if (velEl) {
    velEl.textContent = velStr;
    velEl.className = mkv.velocityBps > 80 ? 'ws-amber' : mkv.velocityBps < -80 ? 'ws-emerald' : 'ws-cyan';
  }

  const accEl = document.getElementById('mkvAccelVal');
  if (accEl) {
    const tag = mkv.accelBps > 60 ? 'Accelerating' : mkv.accelBps < -60 ? 'Decelerating' : 'Steady';
    accEl.textContent = `${mkv.accelBps >= 0 ? '+' : ''}${mkv.accelBps} bps (${tag})`;
    accEl.className = mkv.accelBps > 60 ? 'ws-rose' : mkv.accelBps < -60 ? 'ws-emerald' : '';
  }

  const precEl = document.getElementById('mkvPrecursorVal');
  if (precEl) {
    const mult = ((mkv.synopAmpBps || 10_000) / 10_000).toFixed(2);
    precEl.textContent =
      mkv.precursorBoostBps >= 800 ? `${mult}x Active Coupling` : `${mult}x Baseline`;
    precEl.className = mkv.precursorBoostBps >= 800 ? 'ws-amber' : '';
  }

  const fairEl = document.getElementById('mkvFairVal');
  if (fairEl) {
    fairEl.textContent = `${(mkv.blendedPureBps / 100).toFixed(2)}% → ${(mkv.blendedTechnicalBps / 100).toFixed(2)}%`;
  }
}

function renderTrajectoryAndConeSvg(pol, det, mkv) {
  const svg = document.getElementById('hazardHistorySvg');
  const lblSeq = document.getElementById('lblTelemetrySeq');
  if (!svg || !pol) return;
  if (lblSeq) lblSeq.textContent = `Seq #${det?.telemetrySeq || 0} + ${mkv?.kSteps || 4}d Cone`;

  const hist = det?.history || [];
  const proj = mkv?.projectedTrajectory || [];
  const W = 460;
  const H = 156;
  const padL = 44;
  const padR = 14;
  const padT = 16;
  const padB = 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  if (!hist.length) {
    svg.innerHTML = `<text x="230" y="82" text-anchor="middle" fill="#64748b" font-size="11" font-family="monospace">Streaming 5-Agency Physical Telemetry…</text>`;
    return;
  }

  const spec = WEATHER_METRICS[pol.metricKind] || WEATHER_METRICS[1];
  const att = pol.attachValX100 / 100;
  const obsVals = hist.map((h) => h.metricValX100 / 100);
  const coneVals = proj.flatMap((c) => [
    c.expectedValX100 / 100,
    c.upperIntensifyingX100 / 100,
    c.lowerRelaxingX100 / 100,
  ]);
  const allVals = [...obsVals, ...coneVals, att];
  const vMinRaw = Math.min(...allVals);
  const vMaxRaw = Math.max(...allVals);
  const vSpan = Math.max(1, vMaxRaw - vMinRaw);
  const yMin = vMinRaw - vSpan * 0.14;
  const yMax = vMaxRaw + vSpan * 0.16;

  const xSplit = proj.length ? padL + plotW * 0.72 : padL + plotW;
  const yOf = (v) => padT + (1 - (v - yMin) / Math.max(0.001, yMax - yMin)) * plotH;

  const obsPts = hist.map((pt, idx) => {
    const x = hist.length === 1 ? padL + (xSplit - padL) / 2 : padL + (idx / (hist.length - 1)) * (xSplit - padL);
    const val = pt.metricValX100 / 100;
    return { x, y: yOf(val), val, block: pt.block };
  });

  const obsLine = obsPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const lastObs = obsPts[obsPts.length - 1];

  let coneSvg = '';
  if (proj.length && lastObs) {
    const coneW = padL + plotW - xSplit;
    const expPts = [`${lastObs.x.toFixed(1)},${lastObs.y.toFixed(1)}`];
    const upPts = [`${lastObs.x.toFixed(1)},${lastObs.y.toFixed(1)}`];
    const dnPts = [`${lastObs.x.toFixed(1)},${lastObs.y.toFixed(1)}`];

    proj.forEach((c, idx) => {
      const cx = xSplit + ((idx + 1) / proj.length) * coneW;
      expPts.push(`${cx.toFixed(1)},${yOf(c.expectedValX100 / 100).toFixed(1)}`);
      upPts.push(`${cx.toFixed(1)},${yOf(c.upperIntensifyingX100 / 100).toFixed(1)}`);
      dnPts.push(`${cx.toFixed(1)},${yOf(c.lowerRelaxingX100 / 100).toFixed(1)}`);
    });

    const fanPoly = [...upPts, ...dnPts.reverse()].join(' ');
    coneSvg = `
      <line x1="${xSplit.toFixed(1)}" y1="${padT}" x2="${xSplit.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(168,85,247,0.4)" stroke-dasharray="2,2"/>
      <polygon points="${fanPoly}" fill="rgba(168,85,247,0.20)" stroke="rgba(168,85,247,0.35)" stroke-width="0.8"/>
      <polyline points="${expPts.join(' ')}" fill="none" stroke="#c084fc" stroke-width="2" stroke-dasharray="4,3"/>
      <text x="${((xSplit + W - padR) / 2).toFixed(1)}" y="${padT + 10}" text-anchor="middle" fill="#d8b4fe" font-size="8.4" font-family="monospace">MARKOV CONE</text>
    `;
  }

  const yAtt = Math.max(padT, Math.min(padT + plotH, yOf(att)));
  const fmtAxis = (v) => (pol.metricKind === 8 ? `${Math.round(v / 100) / 10}k` : v.toFixed(pol.metricKind === 7 ? 1 : 0));

  svg.innerHTML = `
    <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="rgba(148,163,184,0.14)" stroke-dasharray="3,3"/>
    <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(148,163,184,0.26)"/>
    <text x="5" y="${padT + 5}" fill="#94a3b8" font-size="8.6" font-family="monospace">${fmtAxis(yMax)}</text>
    <text x="5" y="${padT + plotH}" fill="#94a3b8" font-size="8.6" font-family="monospace">${fmtAxis(yMin)}</text>

    <!-- Attachment Trigger Line -->
    <line x1="${padL}" y1="${yAtt.toFixed(1)}" x2="${W - padR}" y2="${yAtt.toFixed(1)}" stroke="rgba(244,63,94,0.7)" stroke-width="1.3" stroke-dasharray="4,3"/>
    <text x="${padL + 4}" y="${Math.max(padT + 10, yAtt - 4).toFixed(1)}" fill="#fda4af" font-size="8.5" font-family="monospace">Trigger ${fmtAxis(att)}${spec.unit}</text>

    <!-- Observed 32-Block Trajectory -->
    <polyline points="${obsLine}" fill="none" stroke="#38bdf8" stroke-width="2.3" stroke-linejoin="round"/>
    <circle cx="${lastObs.x.toFixed(1)}" cy="${lastObs.y.toFixed(1)}" r="4" fill="#38bdf8" stroke="#082f49" stroke-width="1.8"/>

    ${coneSvg}

    <text x="${padL}" y="${H - 6}" fill="#64748b" font-size="8.6" font-family="monospace">Blk #${obsPts[0].block}</text>
    <text x="${xSplit.toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="#7dd3fc" font-size="8.6" font-family="monospace">Now #${lastObs.block}</text>
    <text x="${W - padR}" y="${H - 6}" text-anchor="end" fill="#d8b4fe" font-size="8.6" font-family="monospace">+${proj.length} Steps</text>
  `;
}

function renderPayoutCurveSvg(pol, det) {
  const svg = document.getElementById('payoutCurveSvg');
  const lblImp = document.getElementById('lblImpliedPayout');
  if (!svg || !pol) return;

  const W = 460;
  const H = 156;
  const padL = 40;
  const padR = 16;
  const padT = 16;
  const padB = 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const spec = WEATHER_METRICS[pol.metricKind] || WEATHER_METRICS[1];
  const att = pol.attachValX100 / 100;
  const exh = pol.exhaustValX100 / 100;
  const liveVal = (det ? det.medianLiveMetricX100 : 0) / 100;
  const settledVal =
    det && det.status === WEATHER_PERIL_STATUS.FINALIZED ? det.finalMetricValX100 / 100 : null;

  const vals = [att, exh, liveVal];
  if (settledVal !== null) vals.push(settledVal);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const span = Math.max(4, rawMax - rawMin);
  const xMin = rawMin - span * 0.25;
  const xMax = rawMax + span * 0.25;

  const xOf = (v) => padL + ((v - xMin) / Math.max(0.001, xMax - xMin)) * plotW;
  const yOfBps = (bps) => padT + (1 - bps / 10_000) * plotH;

  const pts = [];
  for (let i = 0; i <= 80; i++) {
    const xv = xMin + ((xMax - xMin) * i) / 80;
    const bps = computeParametricPayoutBps(
      Math.round(xv * 100),
      pol.direction,
      pol.payoutMode,
      pol.attachValX100,
      pol.exhaustValX100
    );
    pts.push(`${xOf(xv).toFixed(1)},${yOfBps(bps).toFixed(1)}`);
  }

  const areaPts = `${padL},${padT + plotH} ${pts.join(' ')} ${padL + plotW},${padT + plotH}`;
  const xAtt = xOf(att);
  const xExh = xOf(exh);
  const xLive = Math.max(padL, Math.min(padL + plotW, xOf(liveVal)));
  const liveBps = computeParametricPayoutBps(
    Math.round(liveVal * 100),
    pol.direction,
    pol.payoutMode,
    pol.attachValX100,
    pol.exhaustValX100
  );
  const yLive = yOfBps(liveBps);

  if (lblImp) {
    lblImp.textContent =
      settledVal !== null
        ? `Settled: ${(det.finalPayoutBps / 100).toFixed(1)}%`
        : `Live Payout: ${(liveBps / 100).toFixed(1)}%`;
  }

  const fmtX = (v) => (pol.metricKind === 8 ? `${Math.round(v / 100) / 10}k` : v.toFixed(pol.metricKind === 7 ? 1 : 1));

  svg.innerHTML = `
    <defs>
      <linearGradient id="wsCurveFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.32"/>
        <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.02"/>
      </linearGradient>
    </defs>
    <line x1="${padL}" y1="${yOfBps(10_000)}" x2="${W - padR}" y2="${yOfBps(10_000)}" stroke="rgba(148,163,184,0.16)" stroke-dasharray="3,3"/>
    <line x1="${padL}" y1="${yOfBps(5_000)}" x2="${W - padR}" y2="${yOfBps(5_000)}" stroke="rgba(148,163,184,0.12)" stroke-dasharray="3,3"/>
    <line x1="${padL}" y1="${yOfBps(0)}" x2="${W - padR}" y2="${yOfBps(0)}" stroke="rgba(148,163,184,0.28)"/>
    <text x="5" y="${yOfBps(10_000) + 4}" fill="#94a3b8" font-size="8.8" font-family="monospace">100%</text>
    <text x="10" y="${yOfBps(5_000) + 4}" fill="#94a3b8" font-size="8.8" font-family="monospace">50%</text>
    <text x="16" y="${yOfBps(0) + 4}" fill="#94a3b8" font-size="8.8" font-family="monospace">0%</text>

    <line x1="${xAtt.toFixed(1)}" y1="${padT}" x2="${xAtt.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(251,191,36,0.55)" stroke-dasharray="4,3"/>
    <text x="${xAtt.toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="#fbbf24" font-size="8.6" font-family="monospace">Att ${fmtX(att)}${spec.unit}</text>
    ${
      pol.payoutMode === WEATHER_PAYOUT_MODES.LINEAR_RAMP && pol.attachValX100 !== pol.exhaustValX100
        ? `<line x1="${xExh.toFixed(1)}" y1="${padT}" x2="${xExh.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(251,113,133,0.6)" stroke-dasharray="4,3"/>
           <text x="${xExh.toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="#fb7185" font-size="8.6" font-family="monospace">Exh ${fmtX(exh)}${spec.unit}</text>`
        : ''
    }

    <polygon points="${areaPts}" fill="url(#wsCurveFill)"/>
    <polyline points="${pts.join(' ')}" fill="none" stroke="#38bdf8" stroke-width="2.5" stroke-linejoin="round"/>

    <line x1="${xLive.toFixed(1)}" y1="${padT}" x2="${xLive.toFixed(1)}" y2="${padT + plotH}" stroke="#22d3ee" stroke-width="1.5"/>
    <circle cx="${xLive.toFixed(1)}" cy="${yLive.toFixed(1)}" r="4.5" fill="#22d3ee" stroke="#083344" stroke-width="1.8"/>
    <text x="${Math.min(W - 76, Math.max(padL + 4, xLive + 5)).toFixed(1)}" y="${Math.max(padT + 12, yLive - 6).toFixed(1)}" fill="#bae6fd" font-size="8.8" font-family="monospace" font-weight="bold">LIVE ${fmtX(liveVal)}${spec.unit}</text>
  `;
}

function renderOrdersAndPositionsPanes(policies, port) {
  const activePos = (port.positions || []).filter(
    (x) =>
      x.insuredLots + x.reservedInsuredLots + x.underwrittenLots + x.reservedUnderwrittenLots > 0 ||
      !x.settledClaimed
  );
  const openOrds = port.openOrders || [];

  const bOrds = document.getElementById('badgeOrdersCnt');
  const bPos = document.getElementById('badgePoliciesCnt');
  if (bOrds) bOrds.textContent = String(openOrds.length);
  if (bPos) bPos.textContent = String(activePos.length);

  // Quotes Tab
  const ordsEl = document.getElementById('ordersListWrap');
  if (ordsEl) {
    ordsEl.innerHTML = openOrds.length
      ? openOrds
          .map((ord) => {
            const pInfo = policies.find((x) => x.perilId === ord.perilId);
            const reg = pInfo ? shortPerilLabel(pInfo) : shortAddr(ord.perilId);
            const isBuy = ord.side === WEATHER_SIDE.BUY_COVERAGE;
            const roleTxt =
              ord.remCloseLots > 0
                ? isBuy
                  ? '♻️ REINS. CEDE'
                  : '🔄 ASSIGN'
                : isBuy
                ? '🛡️ COVER BID'
                : '🏛️ UNDERWRITE';

            return `
              <div class="ws-pos-card">
                <div class="ws-pos-hdr mono">
                  <span class="${isBuy ? 'ws-cyan' : 'ws-rose'}">${roleTxt} · ${escapeHtml(reg)}</span>
                  <button type="button" class="ws-chip-btn mono" data-cancel-oid="${ord.orderId}">✕ Cancel</button>
                </div>
                <div class="mono ws-muted" style="display:flex;justify-content:space-between;font-size:10px;">
                  <span>Rate <strong class="ws-emerald">${escapeHtml(ord.quote.premiumRatePct)}</strong></span>
                  <span>$${ord.remLots}/$${ord.origLots} · Escrow ${formatUsdUnits(ord.escrowedUnits)}</span>
                </div>
              </div>
            `;
          })
          .join('')
      : `<div class="mono ws-muted" style="padding:10px;font-size:11px;">No resting quotes. Submit a Buy Cover or Underwrite quote from the Bids &amp; Offers tab.</div>`;
  }

  // Policies Tab
  document.getElementById('btnSubPosBook')?.classList.toggle('active', state.positionsSubTab === 'book');
  document.getElementById('btnSubPosBlotter')?.classList.toggle('active', state.positionsSubTab === 'blotter');

  const posEl = document.getElementById('positionsListWrap');
  if (!posEl) return;

  if (state.positionsSubTab === 'blotter') {
    const selPol = getSelectedPolicy();
    posEl.innerHTML = renderDomainLifecycleBlotterHtml({
      blotter: state.blotter,
      title: '⛈️ All-Peril Lifecycle Blotter',
      subtitle: 'Quotes, underwritten policies, secondary transfers & settled claims.',
      allScopesLabel: '🌍 All Perils',
      currentScopeKey: state.selectedPerilId || '',
      currentScopeLabel: selPol?.perilDetails?.regionCode || '',
      selectedScope: state.blotterScope,
      selectedStage: state.blotterStage,
      myIdentityAddr: wallet.getIdentityRecord()?.identityAddr || '',
      emptyText: 'No policy activity recorded for this wallet yet.',
      loading: state.blotterLoading,
      busy: state.busy,
    });
    return;
  }

  posEl.innerHTML = activePos.length
    ? activePos
        .map((pos) => {
          const pInfo = policies.find((x) => x.perilId === pos.perilId);
          const reg = pInfo ? shortPerilLabel(pInfo) : shortAddr(pos.perilId);
          const totLong = pos.insuredLots + pos.reservedInsuredLots;
          const totShort = pos.underwrittenLots + pos.reservedUnderwrittenLots;
          const isSettled = pos.marketStatus === WEATHER_POLICY_STATUS.SETTLED;

          const btns = [];
          if (!isSettled && pos.insuredLots > 0) {
            btns.push(
              `<button type="button" class="ws-chip-btn ws-chip-cyan mono" data-assign-pid="${escapeHtml(pos.perilId)}" data-assign-lots="${pos.insuredLots}">🔄 Assign ($0 Cash)</button>`
            );
          }
          if (!isSettled && pos.underwrittenLots > 0) {
            btns.push(
              `<button type="button" class="ws-chip-btn ws-chip-amber mono" data-reinsure-pid="${escapeHtml(pos.perilId)}" data-reinsure-lots="${pos.underwrittenLots}">♻️ Cede Reins ($0)</button>`
            );
          }
          if (isSettled && !pos.settledClaimed && (totLong > 0 || totShort > 0)) {
            btns.push(
              `<button type="button" class="ws-chip-btn ws-chip-emerald mono" data-claim-pid="${escapeHtml(pos.perilId)}">🏆 Claim Payout</button>`
            );
          }

          return `
            <div class="ws-pos-card">
              <div class="ws-pos-hdr mono">
                <span>${flagForRegion(pInfo?.perilDetails?.regionCode)} ${escapeHtml(reg)}</span>
                <span class="ws-badge ${isSettled ? 'ws-badge-emerald' : 'ws-badge-cyan'} mono">
                  ${isSettled ? `SETTLED ${(pos.settledPayoutBps / 100).toFixed(0)}%` : 'ACTIVE'}
                </span>
              </div>
              ${
                totLong > 0
                  ? `<div class="mono" style="font-size:10.3px;">🛡️ Insured Cover: <strong class="ws-cyan">$${totLong.toLocaleString()}</strong> @ ${(pos.avgEntryLongRateBps / 100).toFixed(2)}%</div>`
                  : ''
              }
              ${
                totShort > 0
                  ? `<div class="mono" style="font-size:10.3px;">🏛️ Underwritten Risk: <strong class="ws-rose">$${totShort.toLocaleString()}</strong> @ ${(pos.avgEntryShortRateBps / 100).toFixed(2)}%</div>`
                  : ''
              }
              ${btns.length ? `<div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:3px;">${btns.join('')}</div>` : ''}
            </div>
          `;
        })
        .join('')
    : `<div class="mono ws-muted" style="padding:10px;font-size:11px;">No active policies or underwriting positions yet.</div>`;
}

async function renderAll() {
  const full = state.full;
  if (!full) return;

  const ov = full.overview;
  const policies = full.policies || [];
  const pol = getSelectedPolicy();
  const det = pol?.perilDetails || null;
  const port = full.portfolio || { walletBalanceUnits: 0, positions: [], openOrders: [] };

  // 1. Left Header Balance & Identity
  const balEl = document.getElementById('kpiMyBalance');
  if (balEl) balEl.textContent = `${formatUsdUnits(port.walletBalanceUnits)} PUSD`;

  const cachedId = wallet.getIdentityRecord();
  const idBadge = document.getElementById('lblIdentityBadge');
  if (idBadge) {
    if (cachedId?.identityAddr) {
      idBadge.textContent = await resolveHandle(cachedId.identityAddr);
    } else {
      idBadge.textContent = 'Guest Wallet';
    }
  }

  // 2. Domain Filter Pills + Top-3 Bids/Offers Grid + Orders/Positions
  document.querySelectorAll('[data-domain-filter]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-domain-filter') === state.domainFilter);
  });

  renderDepthGrid(policies, pol?.perilId || '');
  renderOrdersAndPositionsPanes(policies, port);

  if (!pol) return;
  const mkv = getPolicyMarkov(pol);

  // 3. Right Panel: Selected Peril Header
  const domSpec = WEATHER_PERIL_DOMAINS[WEATHER_METRICS[pol.metricKind]?.domain || 1];
  const metaEl = document.getElementById('lblPerilMeta');
  if (metaEl) {
    metaEl.textContent = `${flagForRegion(det?.regionCode)} ${det?.regionCode || 'ORACLE'} • ${domSpec.label.toUpperCase()} • ${pol.metricSpec.icon} ${pol.metricSpec.label.toUpperCase()}`;
  }
  const titleEl = document.getElementById('lblPerilTitle');
  if (titleEl) titleEl.textContent = det?.title || pol.perilId;
  const stnEl = document.getElementById('lblPerilStation');
  if (stnEl) {
    stnEl.textContent = det
      ? `${det.stationSource} • (${det.coords.lat.toFixed(3)}°, ${det.coords.lon.toFixed(3)}°)`
      : pol.perilId;
  }

  const badgeMode = document.getElementById('badgePayoutMode');
  if (badgeMode) {
    const isRamp = pol.payoutMode === WEATHER_PAYOUT_MODES.LINEAR_RAMP;
    badgeMode.textContent = isRamp ? '📐 LINEAR RAMP' : '⚡ BINARY CLIFF';
    badgeMode.className = `ws-badge mono ${isRamp ? 'ws-badge-cyan' : 'ws-badge-amber'}`;
  }

  const badgeOra = document.getElementById('badgeOracleStatus');
  if (badgeOra && det) {
    const netTag =
      pol.metricKind === 7
        ? 'FDSN BFT'
        : pol.metricKind === 8
        ? 'GLOFAS BFT'
        : pol.metricKind === 10
        ? 'MARINE BFT'
        : 'WMO BFT';
    badgeOra.textContent =
      det.status === WEATHER_PERIL_STATUS.FINALIZED
        ? `FINALIZED ${(det.finalPayoutBps / 100).toFixed(1)}%`
        : `${det.quorumM}-of-${det.reporterCount} ${netTag}`;
  }

  const curBlk = ov.blockNumber || 0;
  const cutoffBadge = document.getElementById('badgeCutoffState');
  if (cutoffBadge) {
    if (pol.status === WEATHER_POLICY_STATUS.SETTLED) {
      cutoffBadge.textContent = `SETTLED ${(pol.settledPayoutBps / 100).toFixed(0)}%`;
      cutoffBadge.className = 'ws-badge ws-badge-emerald mono';
    } else if (curBlk >= pol.tradingCutoffBlock) {
      cutoffBadge.textContent = '⚡ LIVE-CAT 2NDARY';
      cutoffBadge.className = 'ws-badge ws-badge-violet mono';
    } else {
      cutoffBadge.textContent = `OPEN · ${Math.max(0, pol.tradingCutoffBlock - curBlk)}b`;
      cutoffBadge.className = 'ws-badge ws-badge-slate mono';
    }
  }

  // Finalize / Settle buttons
  const btnFin = document.getElementById('btnFinalizePeril');
  const btnSettle = document.getElementById('btnSettlePolicy');
  if (btnFin) {
    const canFin =
      det &&
      det.status === WEATHER_PERIL_STATUS.QUORUM_REACHED &&
      curBlk >= det.quorumBlock + det.challengeBlocks;
    btnFin.style.display = canFin ? 'inline-flex' : 'none';
  }
  if (btnSettle) {
    const canSettle =
      pol.status === WEATHER_POLICY_STATUS.ACTIVE &&
      det &&
      det.status === WEATHER_PERIL_STATUS.FINALIZED;
    btnSettle.style.display = canSettle ? 'inline-flex' : 'none';
  }

  // 4. Hero Markov Chain SVG & Trajectory Bar
  renderMarkovChainSvg(pol, mkv);

  // 5. Compact 6-Cell Synoptic + Trigger Strip
  const synCells = unpackSynopCellsForMetric(det?.synop?.rawU64 || 0n, pol.metricKind, det?.regionCode);
  const idsLbl = ['lblSyn0', 'lblSynPrecip', 'lblSyn2', 'lblSyn3'];
  const idsVal = ['synTemp', 'synPrecip', 'synGust', 'synPress'];
  synCells.forEach((c, idx) => {
    const lEl = document.getElementById(idsLbl[idx]);
    const vEl = document.getElementById(idsVal[idx]);
    if (lEl) lEl.textContent = c.label;
    if (vEl) vEl.textContent = c.value;
  });

  const liveEl = document.getElementById('trigLiveVal');
  if (liveEl) {
    liveEl.textContent = det
      ? formatWeatherMetricValue(
          det.status === WEATHER_PERIL_STATUS.FINALIZED
            ? det.finalMetricValX100
            : det.medianLiveMetricX100,
          pol.metricKind
        )
      : '—';
  }
  const bandEl = document.getElementById('trigBand');
  if (bandEl) bandEl.textContent = formatTriggerRange(pol);

  // 6. Side-by-Side Charts: Trajectory + Markov Cone | Payout Curve
  renderTrajectoryAndConeSvg(pol, det, mkv);
  renderPayoutCurveSvg(pol, det);

  // 7. Compact 5-Agency BFT Strip
  const agHdrEl = document.getElementById('lblAgenciesQuorumTitle');
  if (agHdrEl) {
    agHdrEl.textContent =
      pol.metricKind === 7
        ? '🏛️ 5-Network FDSN Seismological Quorum (USGS • EMSC • GFZ • INGV • NRCan)'
        : pol.metricKind === 8
        ? '🏛️ 5-Quantile Copernicus ECMWF GloFAS v4 Riverine Flood Quorum'
        : pol.metricKind === 10
        ? '🏛️ 5-Model Marine Wave & Surge Quorum (ECMWF WAM • NOAA • DWD • MF)'
        : '🏛️ 5-Agency WMO Synoptic Quorum (ECMWF • NOAA GFS • DWD ICON • JMA • ECCC)';
  }
  const pairEl = document.getElementById('lblContractPair');
  if (pairEl) {
    pairEl.textContent = `Escrow ${formatUsdUnits(ov.lockedReserveUnits)} • Pool ${shortAddr(full.exchangeAddr)}`;
  }

  const agListEl = document.getElementById('agencyReportersList');
  if (agListEl && det) {
    agListEl.innerHTML = det.reporters
      .map((r) => {
        const liveStr = formatWeatherMetricValue(r.liveMetricX100, pol.metricKind);
        const statusMeta = r.slashed
          ? 'SLASHED'
          : r.hasFinal
          ? `FINAL ${formatWeatherMetricValue(r.finalMetricX100, pol.metricKind)}`
          : r.telemetryBlock > 0
          ? `#${r.telemetryBlock} · ${r.obsHash.slice(0, 8)}…`
          : 'Polling API…';

        return `
          <div class="ws-agency-card" title="${escapeHtml(r.agencyName)} (${escapeHtml(r.obsHash || '')})">
            <div class="ws-agency-top mono">
              <span>🛰️ ${escapeHtml(r.agencyCode)}</span>
              <span class="ws-amber">${(r.hazardBps / 100).toFixed(1)}%</span>
            </div>
            <div class="ws-agency-val mono">${escapeHtml(liveStr)}</div>
            <div class="ws-agency-meta mono">${escapeHtml(statusMeta)}</div>
          </div>
        `;
      })
      .join('');
  }

  updateTicketPreview();
  if (state.viewMode === 'docs') renderDocsLiveFeeds();
}

function agencyShortTagsForMetric(metricKind) {
  if (metricKind === 7) return ['USGS', 'EMSC', 'GFZ', 'INGV', 'NRCan'];
  if (metricKind === 8) return ['CTRL', 'MEAN', 'MED', 'P25', 'P75'];
  if (metricKind === 10) return ['WAM', 'NOAA', 'GWAM', 'MF', 'ERA5'];
  return ['ECMWF', 'GFS', 'ICON', 'JMA', 'GEM'];
}

function setWorkspaceView(mode) {
  state.viewMode = mode === 'docs' ? 'docs' : 'desk';
  const deskEl = document.getElementById('wsTradingDeskView');
  const docsEl = document.getElementById('wsDocsView');
  if (deskEl) deskEl.style.display = state.viewMode === 'desk' ? '' : 'none';
  if (docsEl) docsEl.style.display = state.viewMode === 'docs' ? 'flex' : 'none';
  if (state.viewMode === 'docs') renderDocsLiveFeeds();
}

function renderDocsLiveFeeds() {
  const full = state.full;
  if (!full?.policies?.length) return;
  const blkNow = full.overview?.blockNumber || 0;
  const blkBadge = document.getElementById('docsChainHeightBadge');
  if (blkBadge) blkBadge.textContent = `Subnet 1 Block #${blkNow.toLocaleString()}`;

  const firstOra = full.policies[0]?.oracleAddr || '';
  if (wsClient.exchangeAddr) {
    const insEl = document.getElementById('docAddrIns');
    if (insEl) insEl.textContent = wsClient.exchangeAddr;
  }
  if (firstOra) {
    const oraEl = document.getElementById('docAddrOra');
    if (oraEl) oraEl.textContent = firstOra;
    const oraHdrEl = document.getElementById('docsOracleAddrLbl');
    if (oraHdrEl) oraHdrEl.textContent = shortAddr(firstOra);
  }
  if (full.quoteLedger && full.quoteLedger !== ZERO_ADDR) {
    const ledEl = document.getElementById('docAddrLed');
    if (ledEl) ledEl.textContent = full.quoteLedger;
  }

  const updEl = document.getElementById('docsProofUpdatedLbl');
  if (updEl) {
    updEl.textContent = `Synced @ Subnet 1 Block #${blkNow.toLocaleString()} (${full.policies.length} markets)`;
  }

  const tbody = document.getElementById('docsLiveFeedsBody');
  if (!tbody) return;

  tbody.innerHTML = full.policies
    .map((p) => {
      const det = p.perilDetails;
      const mkv = getPolicyMarkov(p);
      const mk = Number(p.metricKind || 1);
      const mSpec = WEATHER_METRICS[mk] || WEATHER_METRICS[1];
      const domSpec = WEATHER_PERIL_DOMAINS[mSpec.domain || 1] || WEATHER_PERIL_DOMAINS[1];
      const tags = agencyShortTagsForMetric(mk);
      const reps = det?.reporters || [];
      const medStr = det ? formatWeatherMetricValue(det.medianLiveMetricX100, mk) : '—';
      const mkvStr = mkv
        ? `${mkv.stateSpec.short} · ${(mkv.blendedTechnicalBps / 100).toFixed(2)}%`
        : `${(p.liveHazardBps / 100).toFixed(2)}%`;

      const pillsHtml = reps
        .map((r, idx) => {
          const hashShort = r.obsHash ? `${r.obsHash.slice(0, 8)}…` : '—';
          return `<span class="ws-rep-proof-pill mono">
            <strong>${escapeHtml(tags[idx] || `R${idx + 1}`)}</strong>
            <span class="ws-cyan">${escapeHtml(formatWeatherMetricValue(r.liveMetricX100, mk))}</span>
            <span class="ws-muted">#${r.telemetryBlock || 0}</span>
            <span class="ws-emerald">${escapeHtml(hashShort)}</span>
          </span>`;
        })
        .join('');

      return `
        <tr>
          <td>
            <strong>${flagForRegion(det?.regionCode)} ${escapeHtml(det?.regionCode || `MKT-${p.marketIdx}`)}</strong>
            <div class="ws-muted" style="font-size:10px;">${escapeHtml(det?.title || p.perilId)}</div>
          </td>
          <td class="mono">${escapeHtml(domSpec.badge)}</td>
          <td class="mono"><strong class="ws-cyan">${escapeHtml(medStr)}</strong></td>
          <td class="mono ws-amber">${escapeHtml(mkvStr)}</td>
          <td><div class="ws-rep-pill-row">${pillsHtml}</div></td>
        </tr>
      `;
    })
    .join('');
}

async function runDirectBrowserFeedCheck() {
  const callout = document.getElementById('docsBrowserCheckResult');
  if (!callout) return;
  callout.style.display = 'block';
  callout.textContent = '⏳ Querying live public scientific HTTPS endpoints directly from your browser…';
  try {
    const pol = getSelectedPolicy() || state.full?.policies?.[0];
    const det = pol?.perilDetails;
    if (!pol || !det) throw new Error('Policies still syncing from Subnet 1.');
    const { lat, lon } = det.coords;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,wind_gusts_10m,precipitation,surface_pressure`;
    const resp = await fetch(url);
    const rawText = await resp.text();
    const digest = keccak256Hex(utf8ToBytes(rawText));
    const j = JSON.parse(rawText);
    const c = j?.current || {};
    callout.innerHTML = `✅ <strong>Live Cross-Check (${escapeHtml(det.regionCode)} @ ${lat.toFixed(2)}°, ${lon.toFixed(2)}°):</strong> ${c.temperature_2m ?? '—'} °C, gust ${c.wind_gusts_10m ?? '—'} km/h, ${c.surface_pressure ?? '—'} hPa • Digest <code>${digest.slice(0, 14)}…</code>`;
  } catch (err) {
    callout.innerHTML = `⚠️ Browser check note: ${escapeHtml(err?.message || String(err))}`;
  }
}

async function refreshState(opts = {}) {
  try {
    const myId = wallet.getIdentityRecord()?.identityAddr || '';
    const full = await wsClient.fetchFullState(state.selectedPerilId, myId);
    if (!full) return;
    state.full = full;
    if (!state.selectedPerilId || !full.policies.some((p) => p.perilId === state.selectedPerilId)) {
      state.selectedPerilId = full.selectedPerilId;
    }
    if (myId && typeof fetchWeatherLifecycleHistory === 'function') {
      state.blotterLoading = true;
      try {
        state.blotter = await fetchWeatherLifecycleHistory({
          rpcUrl,
          myId,
          insuranceAddr: wsClient.exchangeAddr || '',
          policies: full.policies,
          portfolio: full.portfolio,
          scanOlderBlocks: Number(opts?.scanOlderBlocks || 0),
        });
      } catch (_) {
      } finally {
        state.blotterLoading = false;
      }
    }
    await renderAll();
  } catch (err) {
    console.warn('[WeatherShield] refresh warning:', err);
  }
}

async function runTxAction(label, fn) {
  if (state.busy) return;
  state.busy = true;
  updateTicketPreview();
  showBanner(`⏳ ${escapeHtml(label)}…`);
  try {
    await fn();
    await refreshState();
  } catch (err) {
    if (!err?.isIdentityPromptCanceled) {
      showBanner(`⚠️ ${escapeHtml(err?.message || String(err))}`, 'err');
    }
  } finally {
    state.busy = false;
    updateTicketPreview();
  }
}

async function handleBuyReinsurance(perilId, maxLots) {
  const pol = state.full?.policies?.find((p) => p.perilId === perilId);
  if (!pol) return;
  const cedeRateBps = pol.bestAskRateBps > 0 ? pol.bestAskRateBps : Math.min(9500, pol.liveHazardBps + 250);
  const lotsToCede = Math.max(1, Math.min(maxLots, Math.ceil(maxLots / 2)));
  await runTxAction(`Ceding $${lotsToCede} Underwritten Risk via Reinsurance ($0 cash)`, async () => {
    await wsClient.executeViaIdentity(
      wallet,
      wsClient.exchangeAddr,
      WeatherInsuranceAbi.buyReinsurance(perilId, cedeRateBps, lotsToCede),
      { extraTargets: [pol.oracleAddr] }
    );
    showBanner(`✅ Submitted Reinsurance Cede for <strong>$${lotsToCede}</strong> with $0.00 extra cash!`, 'ok');
  });
}

async function handleAssignPolicy(perilId, maxLots) {
  const pol = state.full?.policies?.find((p) => p.perilId === perilId);
  if (!pol) return;
  const saleRateBps = pol.bestBidRateBps > 0 ? pol.bestBidRateBps : Math.max(200, pol.liveHazardBps - 150);
  const lotsToAssign = Math.max(1, Math.min(maxLots, Math.ceil(maxLots / 2)));
  await runTxAction(`Assigning $${lotsToAssign} Policy Coverage ($0 cash)`, async () => {
    await wsClient.executeViaIdentity(
      wallet,
      wsClient.exchangeAddr,
      WeatherInsuranceAbi.assignPolicy(perilId, saleRateBps, lotsToAssign),
      { extraTargets: [pol.oracleAddr] }
    );
    showBanner(`✅ Submitted Policy Assignment for <strong>$${lotsToAssign}</strong> with $0.00 extra cash!`, 'ok');
  });
}

async function handleCancelOrder(orderId) {
  const pol = getSelectedPolicy();
  await runTxAction(`Cancelling Order #${orderId}`, async () => {
    await wsClient.executeViaIdentity(
      wallet,
      wsClient.exchangeAddr,
      WeatherInsuranceAbi.cancelOrder(orderId),
      { extraTargets: pol ? [pol.oracleAddr] : [] }
    );
    showBanner(`✅ Order #${orderId} cancelled — statutory reserve refunded.`, 'ok');
  });
}

async function handleClaimIndemnity(perilId) {
  const pol = state.full?.policies?.find((p) => p.perilId === perilId);
  await runTxAction('Claiming settled statutory indemnity', async () => {
    await wsClient.executeViaIdentity(
      wallet,
      wsClient.exchangeAddr,
      WeatherInsuranceAbi.claimIndemnity(perilId),
      { extraTargets: pol ? [pol.oracleAddr] : [] }
    );
    showBanner('✅ Statutory indemnity credited to your PUSD balance!', 'ok');
  });
}

function initCreatePolicyModal() {
  const modal = document.getElementById('createPolicyModal');
  const selPreset = document.getElementById('selStationPreset');
  const selMode = document.getElementById('selNewPayoutMode');
  const inpAtt = document.getElementById('inpNewAttach');
  const inpExh = document.getElementById('inpNewExhaust');

  if (selPreset && WEATHER_STATION_PRESETS?.length) {
    selPreset.innerHTML = WEATHER_STATION_PRESETS.map(
      (p, i) => `<option value="${i}">${escapeHtml(p.flag)} ${escapeHtml(p.name)} (${p.lat.toFixed(2)}°, ${p.lon.toFixed(2)}°)</option>`
    ).join('');

    const applyPreset = (idx) => {
      const p = WEATHER_STATION_PRESETS[idx] || WEATHER_STATION_PRESETS[0];
      document.getElementById('inpNewTitle').value = p.defaultTitle;
      document.getElementById('inpNewRegion').value = p.regionCode;
      document.getElementById('inpNewLat').value = p.lat;
      document.getElementById('inpNewLon').value = p.lon;
      document.getElementById('selNewMetric').value = String(p.metricKind);
      document.getElementById('selNewDirection').value = String(p.direction);
      document.getElementById('selNewPayoutMode').value = String(p.payoutMode);
      inpAtt.value = p.attachUnit;
      inpExh.value = p.exhaustUnit;
      inpExh.disabled = p.payoutMode === WEATHER_PAYOUT_MODES.BINARY_CLIFF;
    };

    selPreset.addEventListener('change', () => applyPreset(Number(selPreset.value)));
    applyPreset(0);
  }

  selMode?.addEventListener('change', () => {
    const isCliff = Number(selMode.value) === WEATHER_PAYOUT_MODES.BINARY_CLIFF;
    if (isCliff) inpExh.value = inpAtt.value;
    inpExh.disabled = isCliff;
  });
  inpAtt?.addEventListener('input', () => {
    if (Number(selMode?.value) === WEATHER_PAYOUT_MODES.BINARY_CLIFF) {
      inpExh.value = inpAtt.value;
    }
  });

  document.getElementById('btnOpenCreatePolicy')?.addEventListener('click', () => {
    if (modal) modal.style.display = 'flex';
  });
  const close = () => {
    if (modal) modal.style.display = 'none';
  };
  document.getElementById('btnCloseCreateModal')?.addEventListener('click', close);
  document.getElementById('btnCancelCreateModal')?.addEventListener('click', close);

  document.getElementById('btnConfirmCreatePolicy')?.addEventListener('click', async () => {
    const firstPol = state.full?.policies?.[0];
    const oracleAddr = firstPol?.oracleAddr || '';
    const repAddrs = (firstPol?.perilDetails?.reporters || []).map((r) => r.identityAddr);
    if (!oracleAddr || repAddrs.length < 3) {
      showBanner('⚠️ WeatherOracle 5-Agency panel not yet discovered.', 'err');
      return;
    }

    const title = String(document.getElementById('inpNewTitle')?.value || '').trim();
    const regionCode = String(document.getElementById('inpNewRegion')?.value || 'CUSTOM-WMO').trim().toUpperCase();
    const lat = Number(document.getElementById('inpNewLat')?.value || 1.3644);
    const lon = Number(document.getElementById('inpNewLon')?.value || 103.9915);
    const metricKind = Number(document.getElementById('selNewMetric')?.value || 1);
    const payoutMode = Number(document.getElementById('selNewPayoutMode')?.value || 2);
    const direction = Number(document.getElementById('selNewDirection')?.value || 1);
    const horizonBlks = Math.max(16, Math.floor(Number(document.getElementById('inpNewHorizonBlks')?.value || 180)));
    const attachValX100 = Math.round(Number(inpAtt?.value || 20) * 100);
    const exhaustValX100 =
      payoutMode === WEATHER_PAYOUT_MODES.BINARY_CLIFF
        ? attachValX100
        : Math.round(Number(inpExh?.value || 75) * 100);
    const initHazardBps = Math.max(200, Math.min(9000, Math.round(Number(document.getElementById('inpNewInitHazard')?.value || 12) * 100)));

    if (!title) {
      showBanner('⚠️ Enter a descriptive Parametric Policy title.', 'err');
      return;
    }
    close();

    await runTxAction(`Registering "${title}" in WeatherOracle & listing on WeatherShield`, async () => {
      const curBlk = Number(BigInt(await slxNodeRpc(rpcUrl, 'eth_blockNumber', [])));
      const cutoffBlk = curBlk + Math.max(8, Math.floor(horizonBlks * 0.8));
      const endBlk = curBlk + horizonBlks;
      const perilId = keccak256Hex(utf8ToBytes(`CUSTOM_PERIL:${regionCode}:${title}:${Date.now()}`)).toLowerCase();
      const srcPrefix =
        metricKind === 7
          ? '5-Network FDSNWS USGS/EMSC/GFZ/INGV/NRCan'
          : metricKind === 8
          ? 'ECMWF GloFAS v4 Mainstem River Gauge'
          : metricKind === 9
          ? '5-Agency Fire-Weather VPD + CAMS Smoke'
          : metricKind === 10
          ? '5-Model Ocean Wave & Surge'
          : 'Open-Meteo 5-Agency WMO Grid';

      await wsClient.executeBatchViaIdentity(
        wallet,
        [
          {
            target: oracleAddr,
            data: WeatherOracleAbi.registerPeril({
              perilId,
              title,
              regionCode,
              stationSource: `${srcPrefix} (${lat.toFixed(3)}, ${lon.toFixed(3)})`,
              lat,
              lon,
              metricKind,
              direction,
              payoutMode,
              quorumM: 3,
              attachValX100,
              exhaustValX100,
              tradingCutoffBlock: cutoffBlk,
              coverageEndBlock: endBlk,
              initialHazardBps: initHazardBps,
              minReporterBond: 2_000_000,
              challengeBlocks: 1,
              maxDeviationX100: 2500,
              reporters: repAddrs,
            }),
            extraTargets: [oracleAddr, ...repAddrs],
            fnLabel: 'registerPeril()',
          },
          {
            target: wsClient.exchangeAddr,
            data: WeatherInsuranceAbi.listPolicyMarket(perilId, oracleAddr),
            extraTargets: [oracleAddr],
            fnLabel: 'listPolicyMarket()',
          },
        ],
        {
          extraTargets: [oracleAddr, ...repAddrs],
          fnLabel: 'registerAndListPolicyMarket()',
        }
      );

      state.selectedPerilId = perilId;
      showBanner(`✅ Listed <strong>${escapeHtml(title)}</strong>! 5 agency nodes will stream telemetry automatically.`, 'ok');
    });
  });
}

function wireEvents() {
  // Left Panel 3-Tab Switcher
  document.querySelectorAll('[data-left-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setLeftTab(btn.getAttribute('data-left-tab') || 'exchange'));
  });

  // Docs Toggle
  document.getElementById('btnViewDocs')?.addEventListener('click', () => setWorkspaceView('docs'));
  document.getElementById('btnBackToDeskTop')?.addEventListener('click', () => setWorkspaceView('desk'));
  document.getElementById('btnBackToDeskBottom')?.addEventListener('click', () => setWorkspaceView('desk'));
  document.getElementById('btnRefreshFeedProof')?.addEventListener('click', () => refreshState());
  document.getElementById('btnDirectBrowserCheck')?.addEventListener('click', () => runDirectBrowserFeedCheck());

  // Domain Filters
  document.getElementById('perilDomainFilters')?.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-domain-filter]');
    if (!btn) return;
    const f = btn.getAttribute('data-domain-filter') || 'all';
    state.domainFilter = f;
    const policies = state.full?.policies || [];
    const vis = policies.filter((p) => policyMatchesFilter(p, f));
    if (vis.length && !vis.some((p) => p.perilId === state.selectedPerilId)) {
      state.selectedPerilId = vis[0].perilId;
      await refreshState();
      return;
    }
    await renderAll();
  });

  // Top-3 Bids x Top-3 Offers Ladder Clicks
  document.getElementById('wsDepthGrid')?.addEventListener('click', async (ev) => {
    const cell = ev.target.closest('[data-cell-peril]');
    if (cell) {
      const pid = cell.getAttribute('data-cell-peril');
      const side = cell.getAttribute('data-cell-side');
      const rateBps = Number(cell.getAttribute('data-cell-rate') || 500);
      state.ticketTier = 'primary';
      state.persona = side === 'uw' ? WEATHER_SIDE.UNDERWRITE : WEATHER_SIDE.BUY_COVERAGE;
      if (pid && pid !== state.selectedPerilId) {
        state.selectedPerilId = pid;
        await renderAll();
      }
      applyRateToTicket(rateBps);
      return;
    }

    const pick = ev.target.closest('[data-pick-peril]');
    if (pick) {
      const pid = pick.getAttribute('data-pick-peril');
      if (pid && pid !== state.selectedPerilId) {
        state.selectedPerilId = pid;
        await renderAll();
        const pol = getSelectedPolicy();
        const mkv = getPolicyMarkov(pol);
        if (mkv?.blendedTechnicalBps) applyRateToTicket(mkv.blendedTechnicalBps);
      }
    }
  });

  // Faucet & Batch Clear
  document.getElementById('btnClaimCapital')?.addEventListener('click', () =>
    runTxAction('Claiming +$2,500.00 PUSD Statutory Capital', async () => {
      await wsClient.executeViaIdentity(wallet, wsClient.exchangeAddr, WeatherInsuranceAbi.claimDemoTreasury());
      showBanner('✅ Credited <strong>+$2,500.00 PUSD</strong> from Statutory Demo Treasury!', 'ok');
    })
  );

  document.getElementById('btnMatchPolicies')?.addEventListener('click', () =>
    runTxAction('Clearing prior-block Policyholder & Underwriter batch queue', async () => {
      const pol = getSelectedPolicy();
      await wsClient.triggerMatchPolicies(wallet, pol?.perilId || '', pol?.oracleAddr || '');
      showBanner('✅ Batch cleared at uniform MEV-proof rate!', 'ok');
    })
  );

  document.getElementById('btnFinalizePeril')?.addEventListener('click', () => {
    const pol = getSelectedPolicy();
    if (!pol) return;
    runTxAction('Finalizing 3-of-5 BFT median station measurement', async () => {
      await wsClient.executeViaIdentity(wallet, pol.oracleAddr, WeatherOracleAbi.finalizePeril(pol.perilId), {
        extraTargets: [pol.oracleAddr],
      });
      showBanner('✅ Station measurement finalized on-chain!', 'ok');
    });
  });

  document.getElementById('btnSettlePolicy')?.addEventListener('click', () => {
    const pol = getSelectedPolicy();
    if (!pol) return;
    runTxAction('Settling statutory claims & underwriter reserves', async () => {
      await wsClient.executeViaIdentity(
        wallet,
        wsClient.exchangeAddr,
        WeatherInsuranceAbi.settlePolicyMarket(pol.perilId),
        { extraTargets: [pol.oracleAddr] }
      );
      showBanner('✅ Policy market settled — claims & reserves distributed!', 'ok');
    });
  });

  // Persona & Mode Toggles
  document.getElementById('btnPersonaBuy')?.addEventListener('click', () => {
    state.ticketTier = 'primary';
    state.persona = WEATHER_SIDE.BUY_COVERAGE;
    updateTicketPreview();
  });
  document.getElementById('btnPersonaUnderwrite')?.addEventListener('click', () => {
    state.ticketTier = 'primary';
    state.persona = WEATHER_SIDE.UNDERWRITE;
    updateTicketPreview();
  });

  document.getElementById('btnModeRate')?.addEventListener('click', () => {
    const curRate = currentEffectiveRateBps();
    state.quoteMode = 'rate';
    document.getElementById('inpQuoteVal').value = (curRate / 100).toFixed(2);
    updateTicketPreview();
  });
  document.getElementById('btnModeMultiple')?.addEventListener('click', () => {
    const curRate = currentEffectiveRateBps();
    state.quoteMode = 'multiple';
    document.getElementById('inpQuoteVal').value = (netReturnBpsFromPrice(curRate) / 10_000).toFixed(2);
    updateTicketPreview();
  });

  // Quick-Fill Chips
  document.getElementById('wsQuickRow')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('button');
    if (!btn) return;
    const pol = getSelectedPolicy();
    const mkv = getPolicyMarkov(pol);

    if (btn.id === 'btnSnapBest' && pol) {
      const asks = pol.snapshot?.asks || [];
      const bids = pol.snapshot?.bids || [];
      if (isEffectiveBuySide() && asks.length) {
        applyRateToTicket(asks[0].rateBps);
      } else if (!isEffectiveBuySide() && bids.length) {
        applyRateToTicket(bids[0].rateBps);
      } else if (mkv?.blendedTechnicalBps) {
        applyRateToTicket(mkv.blendedTechnicalBps);
      }
      return;
    }

    if (btn.id === 'btnSnapMarkov' && mkv?.blendedTechnicalBps) {
      applyRateToTicket(mkv.blendedTechnicalBps);
      return;
    }

    const delta = btn.getAttribute('data-rate-delta');
    if (delta !== null) {
      applyRateToTicket(currentEffectiveRateBps() + Number(delta));
      return;
    }

    const presetLots = btn.getAttribute('data-lots-preset');
    if (presetLots) {
      document.getElementById('inpCoverageLots').value = presetLots;
      updateTicketPreview();
    }
  });

  // Secondary Drawer
  document.getElementById('secondaryRoleGrid')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-sec-action]');
    if (!btn) return;
    state.ticketTier = 'secondary';
    state.secAction = btn.getAttribute('data-sec-action') || 'assign_policy';
    const pol = getSelectedPolicy();
    const myP = getMyPositionForPeril(pol?.perilId);
    const lotsInp = document.getElementById('inpCoverageLots');
    if (lotsInp) {
      if (state.secAction === 'assign_policy' && myP?.insuredLots > 0) {
        lotsInp.value = String(myP.insuredLots);
      } else if (state.secAction === 'cede_reinsurance' && myP?.underwrittenLots > 0) {
        lotsInp.value = String(myP.underwrittenLots);
      }
    }
    updateTicketPreview();
  });

  document.getElementById('btnResetPrimary')?.addEventListener('click', () => {
    state.ticketTier = 'primary';
    updateTicketPreview();
  });

  document.getElementById('inpQuoteVal')?.addEventListener('input', updateTicketPreview);
  document.getElementById('inpCoverageLots')?.addEventListener('input', updateTicketPreview);

  // Quotes & Policies Actions
  document.getElementById('ordersListWrap')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-cancel-oid]');
    if (btn) handleCancelOrder(Number(btn.getAttribute('data-cancel-oid')));
  });

  document.getElementById('btnSubPosBook')?.addEventListener('click', () => {
    state.positionsSubTab = 'book';
    renderAll();
  });
  document.getElementById('btnSubPosBlotter')?.addEventListener('click', () => {
    state.positionsSubTab = 'blotter';
    renderAll();
  });

  document.getElementById('positionsListWrap')?.addEventListener('click', async (ev) => {
    const assignBtn = ev.target.closest('[data-assign-pid]');
    if (assignBtn) {
      handleAssignPolicy(assignBtn.getAttribute('data-assign-pid'), Number(assignBtn.getAttribute('data-assign-lots')));
      return;
    }
    const cedeBtn = ev.target.closest('[data-reinsure-pid]');
    if (cedeBtn) {
      handleBuyReinsurance(cedeBtn.getAttribute('data-reinsure-pid'), Number(cedeBtn.getAttribute('data-reinsure-lots')));
      return;
    }
    const claimBtn = ev.target.closest('[data-claim-pid]');
    if (claimBtn) {
      handleClaimIndemnity(claimBtn.getAttribute('data-claim-pid'));
      return;
    }
    const cancelBtn = ev.target.closest('[data-cancel-oid]');
    if (cancelBtn) {
      handleCancelOrder(Number(cancelBtn.getAttribute('data-cancel-oid')));
      return;
    }
    const sc = ev.target.closest('[data-blotter-scope]');
    if (sc) {
      state.blotterScope = sc.getAttribute('data-blotter-scope') || 'all';
      renderAll();
      return;
    }
    const st = ev.target.closest('[data-blotter-stage]');
    if (st) {
      state.blotterStage = st.getAttribute('data-blotter-stage') || 'all';
      renderAll();
      return;
    }
    if (ev.target.closest('[data-blotter-refresh]')) {
      await refreshState();
      return;
    }
    if (ev.target.closest('[data-blotter-scan-older]')) {
      await refreshState({ scanOlderBlocks: 5600 });
    }
  });

  // Submit Order
  document.getElementById('btnSubmitOrder')?.addEventListener('click', () => {
    const pol = getSelectedPolicy();
    if (!pol) return;
    const myPos = getMyPositionForPeril(pol.perilId);
    const rawLots = Math.max(1, Math.floor(Number(document.getElementById('inpCoverageLots')?.value || 250)));
    const rateBps = currentEffectiveRateBps();

    if (state.ticketTier === 'secondary') {
      const act = state.secAction;
      const effLots =
        act === 'assign_policy'
          ? Math.max(1, Math.min(rawLots, myPos?.insuredLots || 0))
          : act === 'cede_reinsurance'
          ? Math.max(1, Math.min(rawLots, myPos?.underwrittenLots || 0))
          : rawLots;

      runTxAction(`Submitting Secondary ${act} ($${effLots})`, async () => {
        const calldata =
          act === 'assign_policy'
            ? WeatherInsuranceAbi.assignPolicy(pol.perilId, rateBps, effLots)
            : act === 'cede_reinsurance'
            ? WeatherInsuranceAbi.buyReinsurance(pol.perilId, rateBps, effLots)
            : act === 'buy_secondary'
            ? WeatherInsuranceAbi.buySecondaryPolicy(pol.perilId, rateBps, effLots)
            : WeatherInsuranceAbi.underwriteReinsurance(pol.perilId, rateBps, effLots);

        await wsClient.executeViaIdentity(wallet, wsClient.exchangeAddr, calldata, {
          extraTargets: [pol.oracleAddr],
        });
        showBanner(`✅ Submitted Secondary order for <strong>$${effLots.toLocaleString()}</strong> @ ${(rateBps / 100).toFixed(2)}%!`, 'ok');
      });
      return;
    }

    const lots = rawLots;
    const isBuy = state.persona === WEATHER_SIDE.BUY_COVERAGE;

    runTxAction(
      isBuy
        ? `Submitting $${lots} Coverage Bid @ ${(rateBps / 100).toFixed(2)}%`
        : `Underwriting $${lots} Risk @ ${(rateBps / 100).toFixed(2)}%`,
      async () => {
        let calldata;
        if (state.quoteMode === 'rate') {
          calldata = isBuy
            ? WeatherInsuranceAbi.buyPolicyCoverage(pol.perilId, rateBps, lots)
            : WeatherInsuranceAbi.underwritePolicy(pol.perilId, rateBps, lots);
        } else {
          const netBps = Math.max(150, Math.round(Number(document.getElementById('inpQuoteVal')?.value || 3) * 10_000));
          calldata = isBuy
            ? WeatherInsuranceAbi.buyPolicyByMinMultiple(pol.perilId, netBps, lots)
            : WeatherInsuranceAbi.underwriteByMaxMultiple(pol.perilId, netBps, lots);
        }

        await wsClient.executeViaIdentity(wallet, wsClient.exchangeAddr, calldata, {
          extraTargets: [pol.oracleAddr],
        });

        showBanner(
          isBuy
            ? `✅ Policyholder Coverage Bid for <strong>$${lots.toLocaleString()}</strong> locked in Statutory Escrow!`
            : `✅ Underwriter Capacity Offer for <strong>$${lots.toLocaleString()}</strong> locked in Statutory Escrow!`,
          'ok'
        );
      }
    );
  });
}

async function boot() {
  const headerApi = mountSlxUnifiedHeader({
    wallet,
    activeAppId: 'weather-insurance',
    title: 'WeatherShield — Markov Trajectory Cat-Bond & Weather Exchange',
    subtitle: 'Top-3 Bids/Offers CLOB • 5-State Markov Trajectory Engine • 3-of-5 BFT Multi-Agency Oracle',
    rpcUrlFn: () => rpcUrl,
    getContractAddr: () => wsClient.exchangeAddr || '',
    getContractLabel: () => 'WeatherInsurance',
    onWalletSwitch: () => refreshState(),
  });

  wireEvents();
  initCreatePolicyModal();
  setLeftTab(state.leftTab);
  setWorkspaceView(state.viewMode);

  await wsClient.resolveAddress();
  if (headerApi?.contextSlotEl) {
    mountHfsRegistryDropdown({
      container: headerApi.contextSlotEl,
      typeName: 'WEATHER_INSURANCE',
      wallet,
      rpcUrlFn: () => rpcUrl,
      onSelect: async (inst) => {
        if (!inst?.primaryAddr) return;
        wsClient.exchangeAddr = inst.primaryAddr.toLowerCase();
        wsClient.staticCfg = null;
        state.selectedPerilId = '';
        await refreshState();
      },
    });
  }

  updateTicketPreview();
  await refreshState();
  const selPol = getSelectedPolicy();
  const mkv = getPolicyMarkov(selPol);
  if (mkv?.blendedTechnicalBps) {
    applyRateToTicket(mkv.blendedTechnicalBps);
  } else if (selPol) {
    applyRateToTicket(selPol.liveHazardBps || 550);
  }

  slxWatchChainApp({
    rpcUrl: () => rpcUrl,
    filter: {
      topics: [Object.values(WEATHER_INSURANCE_TOPICS)],
    },
    onRefresh: () => refreshState(),
  });
}

boot();
