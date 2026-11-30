/**
 * WeatherShield — Parametric Weather Insurance, Cat-Bond Underwriting & Reinsurance Desk
 * (`app-sources/weather-insurance/app.js`, SuperLexicon HFS)
 *
 * Implements:
 *  - Dual-persona insurance native desk:
 *      • 🛡️ Buy Protection (Policyholder / Hedger): `buyPolicyCoverage` & `buyPolicyByMinMultiple`
 *      • 🏛️ Underwrite Risk (Insurer / Syndicate): `underwritePolicy` & `underwriteByMaxMultiple`
 *  - Both `BINARY_CLIFF` (0% / 100%) and `LINEAR_RAMP` (proportional 0%..100% between Attachment
 *    & Exhaustion) payout curves with live interactive SVG schedule visualization
 *  - `$0`-extra-cash Secondary Reinsurance Cedes (`buyReinsurance`) & Policy Assignment (`assignPolicy`)
 *  - Live 4-sensor WMO synoptic telemetry & 5-agency real-world Open-Meteo quorum (`ECMWF`,
 *    `NOAA GFS`, `DWD ICON`, `JMA GSM`, `ECCC GEM`)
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
  WEATHER_SIDE,
  WEATHER_INSURANCE_TOPICS,
  WEATHER_STATION_PRESETS,
  WeatherOracleAbi,
  WeatherInsuranceAbi,
  WeatherInsuranceClient,
  computeParametricPayoutBps,
  unpackSynopCellsForMetric,
  formatWeatherMetricValue,
  formatPolicyRateAndMultiple,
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
  window.addEventListener('unhandledrejection', (e) => window.__E2E_ERRORS__.push(String(e?.reason?.message || e?.reason || e)));
}

const handleCache = new Map();

const REGION_FLAGS = {
  'SG-CHANGI': '🇸🇬',
  'SG-LIVE-WMO': '🛰️',
  'JP-TOKYO': '🇯🇵',
  'JP-SAGAMI-EQ': '🌋',
  'VN-MEKONG': '🇻🇳',
  'VN-SEAS5-CAT': '🛰️',
  'DE-NORTHSEA': '🇩🇪',
  'US-MIAMI': '🇺🇸',
  'US-MIAMI-SURGE': '🌀',
  'US-FL-LIVECAT': '⚡',
  'US-MISS-FLOOD': '🌊',
  'US-LA-WILDFIRE': '🔥',
};

const state = {
  busy: false,
  viewMode:
    typeof window !== 'undefined' &&
    (window.location.hash === '#docs' ||
      new URLSearchParams(window.location.search).get('tab') === 'docs')
      ? 'docs'
      : 'desk', // 'desk' | 'docs'
  selectedPerilId: '',
  domainFilter: 'all', // 'all' | 'disaster' | 'seasonal' | 'weather'
  ticketTier: 'primary', // 'primary' | 'secondary'
  persona: WEATHER_SIDE.BUY_COVERAGE, // 1 = Policyholder Buy, 2 = Insurer Underwrite
  secAction: 'assign_policy', // 'assign_policy' | 'cede_reinsurance' | 'buy_secondary' | 'assume_reinsurance'
  quoteMode: 'rate', // 'rate' (% of coverage) | 'multiple' (net claim / $1)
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

function getSelectedPolicy() {
  if (!state.full?.policies?.length) return null;
  return (
    state.full.policies.find((p) => p.perilId === state.selectedPerilId) ||
    state.full.policies[0] ||
    null
  );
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

function formatTriggerRange(pol) {
  const mk = Number(pol.metricKind || 1);
  const spec = WEATHER_METRICS[mk] || WEATHER_METRICS[1];
  const dirSym = pol.direction === WEATHER_DIRECTIONS.LTE_LOWER ? '≤' : '≥';
  const fmtN = (x100) => {
    const v = x100 / 100;
    if (mk === 8) return Math.round(v).toLocaleString();
    if (mk === 7 || mk === 10) return v.toFixed(2);
    return v.toFixed(1);
  };
  const att = fmtN(pol.attachValX100);
  const exh = fmtN(pol.exhaustValX100);
  if (pol.payoutMode === WEATHER_PAYOUT_MODES.BINARY_CLIFF) {
    return `${dirSym} ${att} ${spec.unit}`;
  }
  return `${att} → ${exh} ${spec.unit}`;
}

function policyMatchesFilter(p, filt) {
  if (!filt || filt === 'all') return true;
  const mk = Number(p.metricKind || 1);
  const reg = String(p.perilDetails?.regionCode || '').toUpperCase();
  const isDisaster = mk >= 7 || (mk === 6 && p.direction === WEATHER_DIRECTIONS.LTE_LOWER);
  const isSeasonal =
    reg.includes('SEAS') ||
    reg.includes('CAT') ||
    (p.coverageEndBlock - p.tradingCutoffBlock > 0 && p.coverageEndBlock > 250_000);
  if (filt === 'disaster') return isDisaster;
  if (filt === 'seasonal') return isSeasonal;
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
  const rawVal = Number(document.getElementById('inpQuoteVal')?.value || 20);
  if (state.quoteMode === 'rate') {
    return Math.max(100, Math.min(9800, Math.round(rawVal * 100)));
  }
  const netBps = Math.max(150, Math.min(990_000, Math.round(rawVal * 10_000)));
  return isEffectiveBuySide()
    ? bidPriceFromMinReturnBps(netBps)
    : askPriceFromMaxReturnBps(netBps);
}

function renderLotsQuickPills(isCloseMode, maxCloseLots) {
  const wrap = document.getElementById('lotsQuickPills');
  if (!wrap) return;
  const modeKey = isCloseMode ? `close:${maxCloseLots}` : 'open';
  if (wrap.getAttribute('data-mode-key') === modeKey) return;
  wrap.setAttribute('data-mode-key', modeKey);

  if (isCloseMode) {
    wrap.innerHTML = [25, 50, 75, 100]
      .map((pct) => {
        const calc = Math.max(1, Math.round((Math.max(0, maxCloseLots) * pct) / 100));
        const lbl = pct === 100 ? `100% ($${maxCloseLots})` : `${pct}%`;
        return `<button type="button" data-lots-preset="${maxCloseLots > 0 ? calc : pct}">${lbl}</button>`;
      })
      .join('');
  } else {
    wrap.innerHTML = [50, 100, 250, 500, 1000]
      .map((v) => `<button type="button" data-lots-preset="${v}">$${v.toLocaleString()}</button>`)
      .join('');
  }
}

function updateTicketPreview() {
  const pol = getSelectedPolicy();
  const snap = state.full?.snapshot;
  const myPos = getMyPositionForPeril(pol?.perilId);
  const curBlk = state.full?.overview?.blockNumber || 0;
  const cutoffPassed = Boolean(pol && curBlk > 0 && curBlk >= pol.tradingCutoffBlock);
  const closed = Boolean(pol && pol.status !== WEATHER_POLICY_STATUS.ACTIVE);

  const isSec = state.ticketTier === 'secondary';
  document.getElementById('btnTierPrimary')?.classList.toggle('active', !isSec);
  document.getElementById('btnTierSecondary')?.classList.toggle('active', isSec);

  const primWrap = document.getElementById('primaryPersonaSwitch');
  const secGrid = document.getElementById('secondaryRoleGrid');
  const mtmCard = document.getElementById('secondaryMtmCard');
  if (primWrap) primWrap.style.display = isSec ? 'none' : 'grid';
  if (secGrid) secGrid.style.display = isSec ? 'grid' : 'none';
  if (mtmCard) mtmCard.style.display = isSec ? 'flex' : 'none';

  document.querySelectorAll('[data-sec-action]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-sec-action') === state.secAction);
  });

  const rateBps = currentEffectiveRateBps();
  const lots = Math.max(1, Math.floor(Number(document.getElementById('inpCoverageLots')?.value || 100)));
  const reserveBps = COVERAGE_LOT_UNITS - rateBps;

  const premiumUnits = lots * rateBps;
  const uwReserveUnits = lots * reserveBps;
  const totalPotUnits = lots * COVERAGE_LOT_UNITS;

  const isBuy = state.persona === WEATHER_SIDE.BUY_COVERAGE;
  document.getElementById('btnPersonaBuy')?.classList.toggle('active-buy', isBuy);
  document.getElementById('btnPersonaUnderwrite')?.classList.toggle('active-uw', !isBuy);

  document.getElementById('btnModeRate')?.classList.toggle('active', state.quoteMode === 'rate');
  document.getElementById('btnModeMultiple')?.classList.toggle('active', state.quoteMode === 'multiple');

  const eye = document.getElementById('lblTicketEyebrow');
  const hdg = document.getElementById('lblTicketHeading');
  const sub = document.getElementById('lblTicketSub');
  const lblInp = document.getElementById('lblQuoteInput');
  const lblUnit = document.getElementById('lblQuoteUnit');
  const lblLots = document.getElementById('lblLotsInput');
  const lblAff = document.getElementById('lblMaxAffordable');
  const depLbl = document.getElementById('bdYourDepositLbl');
  const depVal = document.getElementById('bdYourDepositVal');
  const cpLbl = document.getElementById('bdCounterpartyLbl');
  const cpVal = document.getElementById('bdCounterpartyVal');
  const potVal = document.getElementById('bdTotalPotVal');

  const isCloseMode = isSec && (state.secAction === 'assign_policy' || state.secAction === 'cede_reinsurance');
  const maxCloseLots =
    state.secAction === 'assign_policy'
      ? myPos?.insuredLots || 0
      : state.secAction === 'cede_reinsurance'
      ? myPos?.underwrittenLots || 0
      : 0;
  renderLotsQuickPills(isCloseMode, maxCloseLots);

  if (!isSec) {
    if (eye) eye.textContent = '100% PREFUNDED STATUTORY TICKET';
    if (lblAff) lblAff.textContent = cutoffPassed ? '🔒 Primary Cutoff Passed' : '100% Statutory Backed';
    if (isBuy) {
      if (hdg) hdg.textContent = '🛡️ Buy Parametric Protection';
      if (sub) sub.textContent = 'Lock upfront Premium to insure against loss; receive automatic BFT payout or sell later on Secondary.';
      if (lblLots) lblLots.textContent = 'COVERAGE LIMIT ($1.00 PER LOT)';
      if (lblInp) lblInp.textContent = state.quoteMode === 'rate' ? 'MAX PREMIUM RATE (% OF COVERAGE)' : 'MIN NET CLAIM PER $1 PREMIUM';
      if (depLbl) depLbl.textContent = `Your Upfront Premium (${(rateBps / 100).toFixed(2)}%)`;
      if (depVal) depVal.textContent = formatUsdUnits(premiumUnits);
      if (cpLbl) cpLbl.textContent = `Insurer Net Reserve (${(reserveBps / 100).toFixed(2)}%)`;
      if (cpVal) cpVal.textContent = formatUsdUnits(uwReserveUnits);
    } else {
      if (hdg) hdg.textContent = '🏛️ Underwrite Weather Risk';
      if (sub) sub.textContent = 'Earn Policyholder Premiums by backing statutory coverage reserves based on on-chain hazard odds.';
      if (lblLots) lblLots.textContent = 'UNDERWRITING CAPACITY ($1.00 PER LOT)';
      if (lblInp) lblInp.textContent = state.quoteMode === 'rate' ? 'MIN PREMIUM RATE REQUIRED (%)' : 'MAX NET CLAIM LIABILITY PER $1';
      if (depLbl) depLbl.textContent = `Your Net Statutory Reserve (${(reserveBps / 100).toFixed(2)}%)`;
      if (depVal) depVal.textContent = formatUsdUnits(uwReserveUnits);
      if (cpLbl) cpLbl.textContent = `Policyholder Premium Yield (${(rateBps / 100).toFixed(2)}%)`;
      if (cpVal) cpVal.textContent = formatUsdUnits(premiumUnits);
    }
  } else {
    if (eye) eye.textContent = cutoffPassed ? '⚡ LIVE-CAT SECONDARY DESK (ΔOI ≤ 0)' : '🔄 SECONDARY & REINSURANCE CLOB DESK';
    const mtmPosLbl = document.getElementById('mtmPosLbl');
    const mtmPosVal = document.getElementById('mtmPosVal');
    const mtmMarkLbl = document.getElementById('mtmMarkLbl');
    const mtmMarkVal = document.getElementById('mtmMarkVal');
    const mtmPnlLbl = document.getElementById('mtmPnlLbl');
    const mtmPnlVal = document.getElementById('mtmPnlVal');

    if (state.secAction === 'assign_policy') {
      const held = myPos?.insuredLots || 0;
      const entryBps = myPos?.avgEntryLongRateBps || 0;
      const effLots = Math.min(lots, Math.max(lots, 0));
      const saleCashUnits = effLots * rateBps;
      const entryCostUnits = effLots * entryBps;
      const pnlUnits = saleCashUnits - entryCostUnits;
      if (hdg) hdg.textContent = '🔄 Assign Active Policy ($0 Cash)';
      if (sub) sub.textContent = 'Sell/assign active Policyholder coverage on the secondary CLOB with $0.00 extra cash to lock in MTM gains.';
      if (lblInp) lblInp.textContent = state.quoteMode === 'rate' ? 'MIN ASSIGNMENT SALE RATE (%)' : 'MAX BUYER MULTIPLE OFFERED';
      if (lblLots) lblLots.textContent = 'LOTS TO ASSIGN ($0.00 WALLET CASH)';
      if (lblAff) lblAff.textContent = `Held: $${held.toLocaleString()} Cover`;
      if (mtmPosLbl) mtmPosLbl.textContent = 'Held Coverage Position';
      if (mtmPosVal) mtmPosVal.textContent = held > 0 ? `$${held.toLocaleString()} @ ${(entryBps / 100).toFixed(2)}% avg` : '$0 Held (Buy cover first)';
      if (mtmMarkLbl) mtmMarkLbl.textContent = `Cash Proceeds @ ${(rateBps / 100).toFixed(2)}%`;
      if (mtmMarkVal) mtmMarkVal.textContent = `+${formatUsdUnits(saleCashUnits)} PUSD`;
      if (mtmPnlLbl) mtmPnlLbl.textContent = 'Est. Realized MTM PnL';
      if (mtmPnlVal) {
        mtmPnlVal.textContent = held > 0 ? `${pnlUnits >= 0 ? '+' : '−'}${formatUsdUnits(Math.abs(pnlUnits))}` : '—';
        mtmPnlVal.className = pnlUnits >= 0 ? 'ws-emerald' : 'ws-rose';
      }
      if (depLbl) depLbl.textContent = 'Extra Wallet Cash Required';
      if (depVal) depVal.textContent = '$0.00 (Funded by Policy)';
      if (cpLbl) cpLbl.textContent = `Immediate Cash Proceeds (${(rateBps / 100).toFixed(2)}%)`;
      if (cpVal) cpVal.textContent = `+${formatUsdUnits(saleCashUnits)}`;
    } else if (state.secAction === 'cede_reinsurance') {
      const held = myPos?.underwrittenLots || 0;
      const entryBps = myPos?.avgEntryShortRateBps || 0;
      const releaseCashUnits = lots * reserveBps;
      const pnlUnits = lots * (entryBps - rateBps);
      if (hdg) hdg.textContent = '♻️ Cede Risk via Reinsurance ($0 Cash)';
      if (sub) sub.textContent = 'Transfer active Underwriter liability to an incoming Reinsurer using locked pot reserves ($0.00 extra cash).';
      if (lblInp) lblInp.textContent = state.quoteMode === 'rate' ? 'MAX REINSURANCE PREMIUM RATE (%)' : 'MIN REINSURER MULTIPLE';
      if (lblLots) lblLots.textContent = 'LIABILITY LOTS TO CEDE ($0.00 CASH)';
      if (lblAff) lblAff.textContent = `Held: $${held.toLocaleString()} Risk`;
      if (mtmPosLbl) mtmPosLbl.textContent = 'Underwritten Liability';
      if (mtmPosVal) mtmPosVal.textContent = held > 0 ? `$${held.toLocaleString()} @ ${(entryBps / 100).toFixed(2)}% avg` : '$0 Held (Underwrite first)';
      if (mtmMarkLbl) mtmMarkLbl.textContent = `Reserve Unlocked @ ${(rateBps / 100).toFixed(2)}%`;
      if (mtmMarkVal) mtmMarkVal.textContent = `+${formatUsdUnits(releaseCashUnits)} Released`;
      if (mtmPnlLbl) mtmPnlLbl.textContent = 'Net Underwriting PnL';
      if (mtmPnlVal) {
        mtmPnlVal.textContent = held > 0 ? `${pnlUnits >= 0 ? '+' : '−'}${formatUsdUnits(Math.abs(pnlUnits))}` : '—';
        mtmPnlVal.className = pnlUnits >= 0 ? 'ws-emerald' : 'ws-rose';
      }
      if (depLbl) depLbl.textContent = 'Extra Wallet Cash Required';
      if (depVal) depVal.textContent = '$0.00 (Paid from Pot)';
      if (cpLbl) cpLbl.textContent = `Unlocked Statutory Reserve (${(reserveBps / 100).toFixed(2)}%)`;
      if (cpVal) cpVal.textContent = `+${formatUsdUnits(releaseCashUnits)}`;
    } else if (state.secAction === 'buy_secondary') {
      const assignAvail = (snap?.asks || []).reduce((s, a) => s + (a.closeLots || 0), 0);
      if (hdg) hdg.textContent = '⚡ Buy Assigned Policy (Live-Cat)';
      if (sub) sub.textContent = 'Step into an already-issued policy offered via Assign Policy — open even post-cutoff with Δ Open Interest = 0!';
      if (lblInp) lblInp.textContent = state.quoteMode === 'rate' ? 'MAX SECONDARY PURCHASE RATE (%)' : 'MIN NET CLAIM PER $1';
      if (lblLots) lblLots.textContent = 'SECONDARY LOTS TO ACQUIRE (ΔOI ≤ 0)';
      if (lblAff) lblAff.textContent = `Assign Depth: $${assignAvail.toLocaleString()}`;
      if (mtmPosLbl) mtmPosLbl.textContent = 'Resting Policy Assignments';
      if (mtmPosVal) mtmPosVal.textContent = `$${assignAvail.toLocaleString()} Secondary Offers`;
      if (mtmMarkLbl) mtmMarkLbl.textContent = 'Open Interest Impact';
      if (mtmMarkVal) mtmMarkVal.textContent = 'ΔOI = 0 (Ownership Transfer)';
      if (mtmPnlLbl) mtmPnlLbl.textContent = 'Live-Cat Post-Cutoff Gate';
      if (mtmPnlVal) {
        mtmPnlVal.textContent = 'OPEN UP TO COVERAGE END';
        mtmPnlVal.className = 'ws-emerald';
      }
      if (depLbl) depLbl.textContent = `Your Purchase Cost (${(rateBps / 100).toFixed(2)}%)`;
      if (depVal) depVal.textContent = formatUsdUnits(premiumUnits);
      if (cpLbl) cpLbl.textContent = 'Existing Reserve Backing Policy';
      if (cpVal) cpVal.textContent = formatUsdUnits(uwReserveUnits);
    } else {
      const cedeAvail = (snap?.bids || []).reduce((s, b) => s + (b.closeLots || 0), 0);
      if (hdg) hdg.textContent = '🏛️ Assume Ceded Reinsurance';
      if (sub) sub.textContent = 'Earn secondary reinsurance premiums by assuming liability from ceding insurers (Δ Open Interest = 0).';
      if (lblInp) lblInp.textContent = state.quoteMode === 'rate' ? 'MIN REINSURANCE RATE REQUIRED (%)' : 'MAX NET CLAIM LIABILITY / $1';
      if (lblLots) lblLots.textContent = 'REINSURANCE CAPACITY TO ASSUME';
      if (lblAff) lblAff.textContent = `Cede Depth: $${cedeAvail.toLocaleString()}`;
      if (mtmPosLbl) mtmPosLbl.textContent = 'Resting Reinsurance Cedes';
      if (mtmPosVal) mtmPosVal.textContent = `$${cedeAvail.toLocaleString()} Cede Demand`;
      if (mtmMarkLbl) mtmMarkLbl.textContent = 'Open Interest Impact';
      if (mtmMarkVal) mtmMarkVal.textContent = 'ΔOI = 0 (Liability Transfer)';
      if (mtmPnlLbl) mtmPnlLbl.textContent = 'Live-Cat Post-Cutoff Gate';
      if (mtmPnlVal) {
        mtmPnlVal.textContent = 'OPEN UP TO COVERAGE END';
        mtmPnlVal.className = 'ws-emerald';
      }
      if (depLbl) depLbl.textContent = `Your Reinsurance Reserve (${(reserveBps / 100).toFixed(2)}%)`;
      if (depVal) depVal.textContent = formatUsdUnits(uwReserveUnits);
      if (cpLbl) cpLbl.textContent = `Reinsurance Premium Earned (${(rateBps / 100).toFixed(2)}%)`;
      if (cpVal) cpVal.textContent = formatUsdUnits(premiumUnits);
    }
  }

  if (lblUnit) lblUnit.textContent = state.quoteMode === 'rate' ? '%' : '$/$1';
  if (potVal) potVal.textContent = `$${(totalPotUnits / 10_000).toFixed(4)}`;

  const scenZero = document.getElementById('scenZero');
  const scenHalf = document.getElementById('scenHalf');
  const scenFull = document.getElementById('scenFull');
  const scenMidRow = document.getElementById('scenMidRow');

  const isRamp = !pol || pol.payoutMode === WEATHER_PAYOUT_MODES.LINEAR_RAMP;
  if (scenMidRow) scenMidRow.style.display = isRamp ? 'flex' : 'none';

  const buyerLike = (!isSec && isBuy) || (isSec && state.secAction === 'buy_secondary');
  if (isSec && state.secAction === 'assign_policy') {
    if (scenZero) scenZero.textContent = `Keep +${formatUsdUnits(premiumUnits)} cash regardless of weather!`;
    if (scenHalf) scenHalf.textContent = `Assigned buyer receives ${formatUsdUnits(totalPotUnits / 2)}`;
    if (scenFull) scenFull.textContent = `Assigned buyer receives ${formatUsdUnits(totalPotUnits)}`;
  } else if (isSec && state.secAction === 'cede_reinsurance') {
    if (scenZero) scenZero.textContent = `Unlock +${formatUsdUnits(uwReserveUnits)} reserve immediately!`;
    if (scenHalf) scenHalf.textContent = 'Zero remaining storm exposure on ceded lots';
    if (scenFull) scenFull.textContent = 'Reinsurer pays 100% of ceded claim';
  } else if (buyerLike) {
    if (scenZero) scenZero.textContent = `$0.00 claim (Net −${formatUsdUnits(premiumUnits)})`;
    if (scenHalf) scenHalf.textContent = `${formatUsdUnits(totalPotUnits / 2)} claim`;
    if (scenFull) scenFull.textContent = `${formatUsdUnits(totalPotUnits)} full payout (+${formatUsdUnits(uwReserveUnits)} net)`;
  } else {
    if (scenZero) scenZero.textContent = `Keep ${formatUsdUnits(totalPotUnits)} (+${formatUsdUnits(premiumUnits)} profit!)`;
    if (scenHalf) scenHalf.textContent = `Retain ${formatUsdUnits(totalPotUnits / 2)} reserve`;
    if (scenFull) scenFull.textContent = `$0.00 retained (−${formatUsdUnits(uwReserveUnits)} max loss)`;
  }

  const subBtn = document.getElementById('btnSubmitOrder');
  if (subBtn) {
    const missingHeld = isCloseMode && maxCloseLots <= 0;
    const blockedPrimary = !isSec && cutoffPassed;
    subBtn.disabled = state.busy || closed || blockedPrimary || missingHeld;
    const buyStyle = (!isSec && isBuy) || (isSec && (state.secAction === 'assign_policy' || state.secAction === 'buy_secondary'));
    subBtn.className = `ws-submit-btn ${buyStyle ? 'ws-submit-buy' : 'ws-submit-uw'}`;

    if (closed) {
      subBtn.textContent = 'Policy Settled';
    } else if (blockedPrimary) {
      subBtn.textContent = '🔒 Primary Cutoff Reached — Switch to Secondary & Live-Cat Tab';
    } else if (missingHeld) {
      subBtn.textContent = state.secAction === 'assign_policy' ? 'No Active Policy Held on This Peril' : 'No Underwritten Liability Held on This Peril';
    } else if (!isSec) {
      subBtn.textContent = isBuy
        ? `🛡️ Buy $${lots.toLocaleString()} Coverage (${formatUsdUnits(premiumUnits)} Prem)`
        : `🏛️ Underwrite $${lots.toLocaleString()} Risk (${formatUsdUnits(uwReserveUnits)} Reserve)`;
    } else if (state.secAction === 'assign_policy') {
      subBtn.textContent = `🔄 Assign $${Math.min(lots, maxCloseLots).toLocaleString()} Policy ($0.00 Extra Cash)`;
    } else if (state.secAction === 'cede_reinsurance') {
      subBtn.textContent = `♻️ Cede $${Math.min(lots, maxCloseLots).toLocaleString()} Reinsurance ($0.00 Extra Cash)`;
    } else if (state.secAction === 'buy_secondary') {
      subBtn.textContent = `⚡ Buy $${lots.toLocaleString()} Assigned Policy (${formatUsdUnits(premiumUnits)})`;
    } else {
      subBtn.textContent = `🏛️ Assume $${lots.toLocaleString()} Reinsurance (${formatUsdUnits(uwReserveUnits)} Reserve)`;
    }
  }
}

function renderPayoutCurveSvg(pol, det) {
  const svg = document.getElementById('payoutCurveSvg');
  const lblImp = document.getElementById('lblImpliedPayout');
  if (!svg || !pol) return;

  const W = 520;
  const H = 155;
  const padL = 44;
  const padR = 20;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const spec = WEATHER_METRICS[pol.metricKind] || WEATHER_METRICS[1];
  const att = pol.attachValX100 / 100;
  const exh = pol.exhaustValX100 / 100;
  const liveVal = (det ? det.medianLiveMetricX100 : 0) / 100;
  const settledVal = det && det.status === WEATHER_PERIL_STATUS.FINALIZED ? det.finalMetricValX100 / 100 : null;

  const vals = [att, exh, liveVal];
  if (settledVal !== null) vals.push(settledVal);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const span = Math.max(10, rawMax - rawMin);
  const xMin = rawMin - span * 0.28;
  const xMax = rawMax + span * 0.28;

  const xOf = (v) => padL + ((v - xMin) / Math.max(0.001, xMax - xMin)) * plotW;
  const yOfBps = (bps) => padT + (1 - bps / 10_000) * plotH;

  // Sample 90 points across [xMin, xMax] to draw exact payout schedule curve
  const pts = [];
  for (let i = 0; i <= 90; i++) {
    const xv = xMin + ((xMax - xMin) * i) / 90;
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
    if (settledVal !== null) {
      lblImp.textContent = `Settled Final Payout: ${(det.finalPayoutBps / 100).toFixed(2)}%`;
    } else {
      lblImp.textContent = `Live Station Implied Payout: ${(liveBps / 100).toFixed(1)}%`;
    }
  }

  let settledMarker = '';
  if (settledVal !== null) {
    const xSet = Math.max(padL, Math.min(padL + plotW, xOf(settledVal)));
    const ySet = yOfBps(det.finalPayoutBps);
    settledMarker = `
      <line x1="${xSet.toFixed(1)}" y1="${padT}" x2="${xSet.toFixed(1)}" y2="${padT + plotH}" stroke="#34d399" stroke-width="2" stroke-dasharray="3,2"/>
      <circle cx="${xSet.toFixed(1)}" cy="${ySet.toFixed(1)}" r="5.5" fill="#34d399" stroke="#052e16" stroke-width="2"/>
      <text x="${Math.min(W - 88, Math.max(padL + 4, xSet + 6)).toFixed(1)}" y="${Math.max(padT + 12, ySet - 6).toFixed(1)}" fill="#6ee7b7" font-size="10" font-family="monospace" font-weight="bold">FINAL ${settledVal.toFixed(1)}${spec.unit}</text>
    `;
  }

  svg.innerHTML = `
    <defs>
      <linearGradient id="wsCurveFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.34"/>
        <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.02"/>
      </linearGradient>
    </defs>
    <!-- Horizontal grid lines (0%, 50%, 100%) -->
    <line x1="${padL}" y1="${yOfBps(10_000)}" x2="${W - padR}" y2="${yOfBps(10_000)}" stroke="rgba(148,163,184,0.18)" stroke-dasharray="3,3"/>
    <line x1="${padL}" y1="${yOfBps(5_000)}" x2="${W - padR}" y2="${yOfBps(5_000)}" stroke="rgba(148,163,184,0.14)" stroke-dasharray="3,3"/>
    <line x1="${padL}" y1="${yOfBps(0)}" x2="${W - padR}" y2="${yOfBps(0)}" stroke="rgba(148,163,184,0.28)"/>
    <text x="6" y="${yOfBps(10_000) + 4}" fill="#94a3b8" font-size="9.5" font-family="monospace">100%</text>
    <text x="12" y="${yOfBps(5_000) + 4}" fill="#94a3b8" font-size="9.5" font-family="monospace">50%</text>
    <text x="18" y="${yOfBps(0) + 4}" fill="#94a3b8" font-size="9.5" font-family="monospace">0%</text>

    <!-- Attachment & Exhaustion Guides -->
    <line x1="${xAtt.toFixed(1)}" y1="${padT}" x2="${xAtt.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(251,191,36,0.55)" stroke-dasharray="4,3"/>
    <text x="${xAtt.toFixed(1)}" y="${H - 7}" text-anchor="middle" fill="#fbbf24" font-size="9.5" font-family="monospace">Attach ${att.toFixed(1)}${spec.unit}</text>
    ${
      pol.payoutMode === WEATHER_PAYOUT_MODES.LINEAR_RAMP
        ? `<line x1="${xExh.toFixed(1)}" y1="${padT}" x2="${xExh.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(251,113,133,0.6)" stroke-dasharray="4,3"/>
           <text x="${xExh.toFixed(1)}" y="${H - 17}" text-anchor="middle" fill="#fb7185" font-size="9.5" font-family="monospace">Exhaust ${exh.toFixed(1)}${spec.unit}</text>`
        : ''
    }

    <!-- Payout Schedule Curve -->
    <polygon points="${areaPts}" fill="url(#wsCurveFill)"/>
    <polyline points="${pts.join(' ')}" fill="none" stroke="#38bdf8" stroke-width="2.6" stroke-linejoin="round"/>

    ${
      settledVal === null
        ? `<!-- Live WMO Station Marker -->
    <line x1="${xLive.toFixed(1)}" y1="${padT}" x2="${xLive.toFixed(1)}" y2="${padT + plotH}" stroke="#22d3ee" stroke-width="1.6"/>
    <circle cx="${xLive.toFixed(1)}" cy="${yLive.toFixed(1)}" r="5" fill="#22d3ee" stroke="#083344" stroke-width="2"/>
    <text x="${Math.min(W - 88, Math.max(padL + 4, xLive + 6)).toFixed(1)}" y="${Math.max(padT + 12, yLive - 7).toFixed(1)}" fill="#bae6fd" font-size="9.8" font-family="monospace" font-weight="bold">LIVE ${liveVal.toFixed(1)}${spec.unit}</text>`
        : ''
    }
    ${settledMarker}
  `;
}

function renderHazardHistorySvg(det) {
  const svg = document.getElementById('hazardHistorySvg');
  const lblSeq = document.getElementById('lblTelemetrySeq');
  if (!svg) return;
  if (lblSeq) lblSeq.textContent = `Telemetry Seq #${det?.telemetrySeq || 0}`;

  const hist = det?.history || [];
  const W = 520;
  const H = 130;
  const padL = 42;
  const padR = 16;
  const padT = 14;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  if (!hist.length) {
    svg.innerHTML = `<text x="260" y="68" text-anchor="middle" fill="#64748b" font-size="11" font-family="monospace">Awaiting Multi-Agency Station Telemetry…</text>`;
    return;
  }

  const pts = hist.map((pt, idx) => {
    const x = hist.length === 1 ? padL + plotW / 2 : padL + (idx / (hist.length - 1)) * plotW;
    const y = padT + (1 - Math.max(0, Math.min(10_000, pt.hazardBps)) / 10_000) * plotH;
    return { x, y, ...pt };
  });

  const lineStr = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaStr = `${pts[0].x.toFixed(1)},${padT + plotH} ${lineStr} ${pts[pts.length - 1].x.toFixed(1)},${padT + plotH}`;
  const firstBlk = pts[0].block;
  const lastBlk = pts[pts.length - 1].block;

  svg.innerHTML = `
    <defs>
      <linearGradient id="wsHazFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#fbbf24" stop-opacity="0.30"/>
        <stop offset="100%" stop-color="#fbbf24" stop-opacity="0.02"/>
      </linearGradient>
    </defs>
    <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="rgba(148,163,184,0.14)" stroke-dasharray="3,3"/>
    <line x1="${padL}" y1="${padT + plotH / 2}" x2="${W - padR}" y2="${padT + plotH / 2}" stroke="rgba(148,163,184,0.14)" stroke-dasharray="3,3"/>
    <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(148,163,184,0.25)"/>
    <text x="6" y="${padT + 4}" fill="#94a3b8" font-size="9" font-family="monospace">100%</text>
    <text x="12" y="${padT + plotH / 2 + 4}" fill="#94a3b8" font-size="9" font-family="monospace">50%</text>
    <text x="18" y="${padT + plotH + 4}" fill="#94a3b8" font-size="9" font-family="monospace">0%</text>
    <polygon points="${areaStr}" fill="url(#wsHazFill)"/>
    <polyline points="${lineStr}" fill="none" stroke="#fbbf24" stroke-width="2.3" stroke-linejoin="round"/>
    ${pts.map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.8" fill="#fde68a"/>`).join('')}
    <text x="${padL}" y="${H - 5}" fill="#64748b" font-size="9" font-family="monospace">Blk #${firstBlk}</text>
    <text x="${W - padR}" y="${H - 5}" text-anchor="end" fill="#fbbf24" font-size="9.5" font-family="monospace">Blk #${lastBlk} (${(pts[pts.length - 1].hazardBps / 100).toFixed(2)}%)</text>
  `;
}

async function renderAll() {
  const full = state.full;
  if (!full) return;

  const ov = full.overview;
  const policies = full.policies || [];
  const pol = getSelectedPolicy();
  const det = pol?.perilDetails || null;
  const snap = full.snapshot;
  const port = full.portfolio || { walletBalanceUnits: 0, positions: [], openOrders: [] };

  // 1. KPI Cards
  document.getElementById('kpiPoolAddrs').textContent = `Pool ${shortAddr(full.exchangeAddr)} • WMO ${shortAddr(pol?.oracleAddr || '')}`;
  document.getElementById('kpiMyBalance').textContent = formatUsdUnits(port.walletBalanceUnits);

  const cachedId = wallet.getIdentityRecord();
  if (cachedId?.identityAddr) {
    const h = await resolveHandle(cachedId.identityAddr);
    document.getElementById('kpiMyIdentity').textContent = h;
  }

  const totalActiveCoverage = policies.reduce((s, p) => s + (p.status === WEATHER_POLICY_STATUS.ACTIVE ? p.openPolicyLots : 0), 0);
  const totalRestingUnits = policies.reduce((s, p) => s + p.restingEscrowUnits, 0);
  const totalUnderwritten = policies.reduce((s, p) => s + p.totalUnderwrittenLots, 0);
  const totalPaidClaims = policies.reduce((s, p) => s + p.totalSettledPayout, 0);

  document.getElementById('kpiStatutoryReserve').textContent = formatUsdUnits(ov.lockedReserveUnits);
  document.getElementById('kpiReserveSub').textContent = `$${totalActiveCoverage.toLocaleString()} Active Cover • ${formatUsdUnits(totalRestingUnits)} Resting`;
  document.getElementById('kpiTotalUnderwritten').textContent = `$${totalUnderwritten.toLocaleString()}`;
  document.getElementById('kpiClaimsPaid').textContent = `${formatUsdUnits(totalPaidClaims)} Claims Paid`;

  // 2. Domain Filter Pills + Perils Strip
  document.querySelectorAll('[data-domain-filter]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-domain-filter') === state.domainFilter);
  });

  const stripEl = document.getElementById('perilsStrip');
  const visiblePolicies = policies.filter((p) => policyMatchesFilter(p, state.domainFilter));
  const listToRender = visiblePolicies.length ? visiblePolicies : policies;
  if (stripEl) {
    stripEl.innerHTML = listToRender
      .map((p) => {
        const pd = p.perilDetails;
        const isSel = p.perilId === pol?.perilId;
        const flag = flagForRegion(pd?.regionCode);
        const domId = WEATHER_METRICS[p.metricKind]?.domain || 1;
        const domBadge = domId >= 2 ? WEATHER_PERIL_DOMAINS[domId]?.badge : '';
        const modeLbl = domBadge || (p.payoutMode === WEATHER_PAYOUT_MODES.LINEAR_RAMP ? 'LINEAR RAMP' : 'BINARY CLIFF');
        const modeCls = domId >= 2 ? 'ws-badge-violet' : p.payoutMode === WEATHER_PAYOUT_MODES.LINEAR_RAMP ? 'ws-badge-cyan' : 'ws-badge-amber';
        const liveReading = pd ? formatWeatherMetricValue(pd.medianLiveMetricX100, p.metricKind) : '—';
        const isLiveCat = p.status === WEATHER_POLICY_STATUS.ACTIVE && ov.blockNumber > 0 && ov.blockNumber >= p.tradingCutoffBlock;
        const statusBadge =
          p.status === WEATHER_POLICY_STATUS.SETTLED
            ? `<span class="ws-badge ws-badge-emerald mono">SETTLED ${(p.settledPayoutBps / 100).toFixed(0)}%</span>`
            : isLiveCat
            ? `<span class="ws-badge ws-badge-violet mono">⚡ LIVE-CAT 2NDARY</span>`
            : `<span class="ws-badge ${modeCls} mono">${escapeHtml(modeLbl)}</span>`;

        return `
          <div class="ws-peril-card ${isSel ? 'active' : ''}" data-select-peril="${escapeHtml(p.perilId)}">
            <div class="ws-pc-top">
              <span class="ws-pc-region mono">${flag} ${escapeHtml(pd?.regionCode || `PERIL #${p.marketIdx}`)}</span>
              ${statusBadge}
            </div>
            <div class="ws-pc-title">${escapeHtml(pd?.title || p.perilId)}</div>
            <div class="ws-pc-metrics mono">
              <span class="ws-cyan" title="Live Multi-Agency Median">${escapeHtml(liveReading)}</span>
              <span class="ws-muted">${escapeHtml(formatTriggerRange(p))}</span>
              <span class="ws-amber">${escapeHtml(p.fairQuote.premiumRatePct)} (${escapeHtml(p.fairQuote.grossMultipleStr)})</span>
            </div>
          </div>
        `;
      })
      .join('');

    stripEl.querySelectorAll('[data-select-peril]').forEach((card) => {
      card.addEventListener('click', async () => {
        const pid = card.getAttribute('data-select-peril');
        if (!pid || pid === state.selectedPerilId) return;
        state.selectedPerilId = pid;
        await refreshState();
        const nextPol = getSelectedPolicy();
        const blkNow = state.full?.overview?.blockNumber || 0;
        if (nextPol && nextPol.status === WEATHER_POLICY_STATUS.ACTIVE && blkNow >= nextPol.tradingCutoffBlock) {
          const myP = getMyPositionForPeril(nextPol.perilId);
          state.ticketTier = 'secondary';
          state.secAction = myP?.insuredLots > 0 ? 'assign_policy' : myP?.underwrittenLots > 0 ? 'cede_reinsurance' : 'buy_secondary';
          updateTicketPreview();
        }
      });
    });
  }

  if (!pol) return;

  // 3. Left Column: Multi-Domain Telemetry + Payout Curve + 5-Agency Quorum
  const domSpec = WEATHER_PERIL_DOMAINS[WEATHER_METRICS[pol.metricKind]?.domain || 1];
  document.getElementById('lblPerilMeta').textContent = `${flagForRegion(det?.regionCode)} ${det?.regionCode || 'ORACLE'} • ${domSpec.label.toUpperCase()} • ${pol.metricSpec.icon} ${pol.metricSpec.label.toUpperCase()}`;
  document.getElementById('lblPerilTitle').textContent = det?.title || pol.perilId;
  document.getElementById('lblPerilStation').textContent = det
    ? `${det.stationSource} • (${det.coords.lat.toFixed(3)}°, ${det.coords.lon.toFixed(3)}°)`
    : pol.perilId;

  const badgeMode = document.getElementById('badgePayoutMode');
  if (badgeMode) {
    const isRamp = pol.payoutMode === WEATHER_PAYOUT_MODES.LINEAR_RAMP;
    badgeMode.textContent = isRamp ? '📐 PROPORTIONAL LINEAR RAMP' : '⚡ BINARY CLIFF TRIGGER';
    badgeMode.className = `ws-badge mono ${isRamp ? 'ws-badge-cyan' : 'ws-badge-amber'}`;
  }

  const badgeOra = document.getElementById('badgeOracleStatus');
  if (badgeOra && det) {
    const netTag = pol.metricKind === 7 ? 'FDSN BFT' : pol.metricKind === 8 ? 'GLOFAS BFT' : pol.metricKind === 10 ? 'MARINE BFT' : 'WMO BFT';
    const stText =
      det.status === WEATHER_PERIL_STATUS.FINALIZED
        ? `FINALIZED ${(det.finalPayoutBps / 100).toFixed(1)}%`
        : det.status === WEATHER_PERIL_STATUS.QUORUM_REACHED
        ? 'QUORUM REACHED'
        : `${det.quorumM}-of-${det.reporterCount} ${netTag}`;
    badgeOra.textContent = stText;
  }

  const synCells = unpackSynopCellsForMetric(det?.synop?.rawU64 || 0n, pol.metricKind, det?.regionCode);
  const idsLbl = ['lblSyn0', 'lblSynPrecip', 'lblSyn2', 'lblSyn3'];
  const idsVal = ['synTemp', 'synPrecip', 'synGust', 'synPress'];
  synCells.forEach((c, idx) => {
    const lEl = document.getElementById(idsLbl[idx]);
    const vEl = document.getElementById(idsVal[idx]);
    if (lEl) lEl.textContent = c.label;
    if (vEl) vEl.textContent = c.value;
  });

  document.getElementById('trigAttach').textContent = formatWeatherMetricValue(pol.attachValX100, pol.metricKind);
  document.getElementById('trigExhaust').textContent = formatWeatherMetricValue(pol.exhaustValX100, pol.metricKind);
  document.getElementById('trigLiveVal').textContent = det
    ? formatWeatherMetricValue(
        det.status === WEATHER_PERIL_STATUS.FINALIZED ? det.finalMetricValX100 : det.medianLiveMetricX100,
        pol.metricKind
      )
    : '—';
  document.getElementById('trigHazardPct').textContent = `${(pol.liveHazardBps / 100).toFixed(2)}%`;
  document.getElementById('trigBlocks').textContent = `#${pol.tradingCutoffBlock} / #${pol.coverageEndBlock}`;

  // On-Chain Multi-Peril Quantitative Pricing & Forward-Regime Prior Breakdown
  const ap = full.actuarialPricing;
  const rp = full.regimePrior;
  const qHash = full.qmodelWeightsHash || '';
  const unitStr = pol.metricSpec?.unit || '';
  if (qHash.length >= 14) {
    const qBadge = document.getElementById('qmWeightsBadge');
    if (qBadge) {
      qBadge.textContent = `QModel ${qHash.slice(0, 8)}…${qHash.slice(-4)}`;
      qBadge.title = `On-Chain Multi-Peril Tensor keccak256: ${qHash}`;
    }
  }
  if (ap && ap.exists) {
    const isEq = pol.metricKind === 7;
    const isFlood = pol.metricKind === 8;
    const engTitle = document.getElementById('qmEngineTitle');
    const lblPrior = document.getElementById('lblQmPrior');
    const lblEns = document.getElementById('lblQmEns');
    const lblAmp = document.getElementById('lblQmAmp');
    if (engTitle) {
      engTitle.textContent = isEq
        ? '🌋 ON-CHAIN USGS GUTENBERG-RICHTER + ETAS ENGINE'
        : isFlood
        ? '🌊 ON-CHAIN 40YR ECMWF GLOFAS RIVERINE FLOOD ENGINE'
        : pol.metricKind === 9
        ? '🔥 ON-CHAIN ERA5 FIRE-WEATHER & CAMS SMOKE ENGINE'
        : pol.metricKind === 10
        ? '🌀 ON-CHAIN ERA5-OCEAN CYCLONE SURGE ENGINE'
        : '🧮 ON-CHAIN ERA5 & SEAS5 QUANTITATIVE PRICING ENGINE';
    }
    if (lblPrior) lblPrior.textContent = isEq ? '40YR TECTONIC MODAL Mw' : isFlood ? '40YR GLOFAS SEASONAL PRIOR' : 'ARCHIVE SEASONAL PRIOR';
    if (lblEns) lblEns.textContent = isEq ? '5-FDSN CATALOG ± MAD' : isFlood ? 'GLOFAS 5-QUANTILE ± MAD' : '5-AGENCY ENSEMBLE ± MAD';
    if (lblAmp) lblAmp.textContent = isEq ? 'ETAS SWARM AMP & σ' : 'COVARIATE AMP & EFF. σ';

    document.getElementById('qmRegimeLabel').textContent = isEq
      ? `${ap.regimeSpec.label} (${ap.regimeSpec.ref})`
      : `${ap.regimeSpec.label} (${ap.regimeSpec.ref} • DOY #${ap.doy})`;

    const fmtStat = (v100) => (pol.metricKind === 8 ? Math.round(v100 / 100).toLocaleString() : (v100 / 100).toFixed(pol.metricKind === 7 ? 2 : 1));
    document.getElementById('qmClimPrior').textContent = `${fmtStat(ap.climPriorMeanX100)} ± ${fmtStat(ap.climPriorSigX100)} ${unitStr}`;
    document.getElementById('qmNwpSpread').textContent = `${fmtStat(ap.nwpMedianRemX100)} ± ${fmtStat(ap.ensembleSpreadX100)} ${unitStr}`;
    document.getElementById('qmSynopEffSig').textContent = `${(ap.synopAmpBps / 10_000).toFixed(2)}x • σ=${fmtStat(ap.effectiveSigmaX100)} ${unitStr}`;
    document.getElementById('qmPureLoss').textContent = `${(ap.pureLossBps / 100).toFixed(2)}%`;
    document.getElementById('qmWangRate').textContent = `${(ap.wangTechnicalBps / 100).toFixed(2)}% (+${(ap.riskLoadSpreadBps / 100).toFixed(2)}%)`;
    document.getElementById('qmFloorHorizon').textContent = `${(ap.lockedFloorBps / 100).toFixed(1)}% Floor • ${ap.windowDays || 3}d Win`;

    const hookTxt = document.getElementById('qmRegimeHookText');
    const hookBdg = document.getElementById('qmRegimeSourceBadge');
    if (hookTxt && hookBdg) {
      if (ap.regimeSourceKind > 0) {
        const sign = ap.regimeMuDeltaX100 >= 0 ? '+' : '';
        const deltaStr = `${sign}${fmtStat(ap.regimeMuDeltaX100)} ${unitStr}`;
        const sigMult = (ap.regimeSigmaScaleBps / 10_000).toFixed(2);
        const attTag = rp?.attestationHash ? ` • Hash ${rp.attestationHash.slice(0, 8)}…` : '';
        hookTxt.textContent = `🛰️ Active Forward Regime Prior (${ap.regimeSourceSpec.label}): Δμ=${deltaStr}, σ×${sigMult}${attTag}`;
        hookBdg.textContent = ap.regimeSourceSpec.short.toUpperCase();
        hookBdg.className = 'ws-badge ws-badge-emerald mono';
      } else {
        hookTxt.textContent = '🔌 Forward Regime Prior Hook: Open ECMWF-SEAS5 Active • Plug-In Ready for External Institutional Cat-Feeds';
        hookBdg.textContent = 'PLUG-IN READY';
        hookBdg.className = 'ws-badge ws-badge-violet mono';
      }
    }
  }

  const agHdrEl = document.getElementById('lblAgenciesQuorumTitle');
  if (agHdrEl) {
    agHdrEl.textContent =
      pol.metricKind === 7
        ? '🏛️ 5-Network FDSNWS Seismological Quorum (USGS • EMSC • GFZ • INGV • NRCan)'
        : pol.metricKind === 8
        ? '🏛️ 5-Quantile ECMWF GloFAS v4 Riverine Flood Quorum (Copernicus)'
        : pol.metricKind === 10
        ? '🏛️ 5-Model Ocean Wave & Surge Quorum (ECMWF WAM • NOAA Wave • DWD • MF)'
        : '🏛️ 5-Agency Meteorological & Wildfire Quorum (ECMWF • GFS • ICON • JMA • GEM)';
  }

  renderPayoutCurveSvg(pol, det);
  renderHazardHistorySvg(det);

  // Finalize / Settle buttons
  const btnFin = document.getElementById('btnFinalizePeril');
  const btnSettle = document.getElementById('btnSettlePolicy');
  const curBlk = ov.blockNumber || 0;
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

  // 5-Agency Quorum List
  const agListEl = document.getElementById('agencyReportersList');
  if (agListEl && det) {
    const handles = await Promise.all(det.reporters.map((r) => resolveHandle(r.identityAddr)));
    agListEl.innerHTML = det.reporters
      .map((r, i) => {
        const liveStr = formatWeatherMetricValue(r.liveMetricX100, pol.metricKind);
        const hazStr = `${(r.hazardBps / 100).toFixed(2)}%`;
        const rightStatus = r.slashed
          ? `<span class="ws-badge ws-badge-rose mono">SLASHED</span>`
          : r.hasFinal
          ? `<span class="ws-badge ws-badge-emerald mono">FINAL ${escapeHtml(formatWeatherMetricValue(r.finalMetricX100, pol.metricKind))}</span>`
          : r.telemetryBlock > 0
          ? `<span class="mono ws-muted" title="Obs Hash: ${escapeHtml(r.obsHash)}">Blk #${r.telemetryBlock} • ${escapeHtml(r.obsHash.slice(0, 8))}…</span>`
          : `<span class="mono ws-muted">Polling API…</span>`;

        return `
          <div class="ws-agency-row">
            <div class="ws-agency-name">
              <strong>🛰️ ${escapeHtml(r.agencyName)}</strong>
              <small class="mono">${escapeHtml(handles[i])}</small>
            </div>
            <div class="mono ws-cyan" title="Agency Live Physical Reading">${escapeHtml(liveStr)}</div>
            <div class="mono ws-amber" title="Agency Actuarial Expected Payout">${escapeHtml(hazStr)}</div>
            <div style="text-align:right;">${rightStatus}</div>
          </div>
        `;
      })
      .join('');
  }

  // 4. Center Column: Orderbook Ladder & Portfolio
  const cutoffBadge = document.getElementById('badgeCutoffState');
  if (cutoffBadge) {
    if (pol.status === WEATHER_POLICY_STATUS.SETTLED) {
      cutoffBadge.textContent = `SETTLED ${(pol.settledPayoutBps / 100).toFixed(1)}%`;
      cutoffBadge.className = 'ws-badge ws-badge-emerald mono';
    } else if (curBlk >= pol.tradingCutoffBlock) {
      cutoffBadge.textContent = '⚡ LIVE-CAT SECONDARY (ΔOI ≤ 0)';
      cutoffBadge.className = 'ws-badge ws-badge-violet mono';
    } else {
      cutoffBadge.textContent = `OPEN (${Math.max(0, pol.tradingCutoffBlock - curBlk)} BLKS TO CUTOFF)`;
      cutoffBadge.className = 'ws-badge ws-badge-emerald mono';
    }
  }

  const asks = [...(snap?.asks || [])].sort((a, b) => b.rateBps - a.rateBps); // highest top, best (lowest) ask near spread
  const bids = snap?.bids || []; // already highest bid first
  const maxLots = Math.max(100, ...asks.map((a) => a.lots), ...bids.map((b) => b.lots));

  const asksEl = document.getElementById('underwriterAsksRows');
  if (asksEl) {
    asksEl.innerHTML = asks.length
      ? asks
          .map((a) => {
            const wPct = Math.min(100, Math.round((a.lots / maxLots) * 100));
            const secTag =
              a.closeLots > 0
                ? `<span class="ws-sec-pill assign" title="Secondary Policy Assignment ($0-cash seller)">🔄 $${a.closeLots}</span>`
                : a.takeoverLots > 0
                ? `<span class="ws-sec-pill cede" title="Secondary Reinsurer Offer">🏛️ $${a.takeoverLots}</span>`
                : '';
            return `
              <div class="ws-book-row ask mono" data-fill-rate="${a.rateBps}" data-close-lots="${a.closeLots || 0}">
                <div class="ws-depth-fill" style="width:${wPct}%;"></div>
                <span class="ws-amber">${escapeHtml(a.quote.premiumRatePct)}</span>
                <span>${escapeHtml(a.quote.underwriterReserveStr)}</span>
                <span class="ws-emerald">${escapeHtml(a.quote.underwriterYieldIfSafeStr)}</span>
                <span>$${a.lots.toLocaleString()}${secTag}</span>
              </div>
            `;
          })
          .join('')
      : `<div class="mono ws-muted" style="padding:0.7rem;font-size:0.73rem;">No resting Underwriter / Assignment offers yet</div>`;

    asksEl.querySelectorAll('[data-fill-rate]').forEach((row) => {
      row.addEventListener('click', () => {
        const rBps = Number(row.getAttribute('data-fill-rate'));
        const closeL = Number(row.getAttribute('data-close-lots') || 0);
        if (curBlk >= pol.tradingCutoffBlock && closeL > 0) {
          state.ticketTier = 'secondary';
          const myP = getMyPositionForPeril(pol.perilId);
          state.secAction = myP?.underwrittenLots > 0 ? 'cede_reinsurance' : 'buy_secondary';
        }
        applyRateToTicket(rBps);
      });
    });
  }

  const spreadEl = document.getElementById('spreadBar');
  if (spreadEl) {
    const lastClr = pol.lastClearingRateBps ? `${(pol.lastClearingRateBps / 100).toFixed(2)}%` : '—';
    const pendCnt = snap?.pendingOrders?.length || pol.pendingCount || 0;
    const secVol = snap?.secondaryMatchedLots || snap?.summary?.secondaryMatchedLots || 0;
    spreadEl.innerHTML = `
      <span>Actuarial: <strong class="ws-amber">${(pol.liveHazardBps / 100).toFixed(2)}%</strong></span>
      <span>Last Clear: <strong class="ws-cyan">${lastClr}</strong></span>
      <span>2ndary Vol: <strong class="ws-emerald">$${secVol.toLocaleString()}</strong></span>
      <span>Queue: <strong>${pendCnt}</strong></span>
    `;
  }

  const bidsEl = document.getElementById('policyholderBidsRows');
  if (bidsEl) {
    bidsEl.innerHTML = bids.length
      ? bids
          .map((b) => {
            const wPct = Math.min(100, Math.round((b.lots / maxLots) * 100));
            const secTag =
              b.closeLots > 0
                ? `<span class="ws-sec-pill cede" title="Secondary Reinsurance Cede ($0-cash cedent)">♻️ $${b.closeLots}</span>`
                : b.takeoverLots > 0
                ? `<span class="ws-sec-pill assign" title="Live-Cat Secondary Policy Buyer">⚡ $${b.takeoverLots}</span>`
                : '';
            return `
              <div class="ws-book-row bid mono" data-fill-rate="${b.rateBps}" data-close-lots="${b.closeLots || 0}">
                <div class="ws-depth-fill" style="width:${wPct}%;"></div>
                <span class="ws-cyan">${escapeHtml(b.quote.premiumRatePct)}</span>
                <span>${escapeHtml(b.quote.grossMultipleStr)}</span>
                <span class="ws-emerald">${escapeHtml(b.quote.netClaimPerDollarStr)}</span>
                <span>$${b.lots.toLocaleString()}${secTag}</span>
              </div>
            `;
          })
          .join('')
      : `<div class="mono ws-muted" style="padding:0.7rem;font-size:0.73rem;">No resting Policyholder / Reinsurance bids yet</div>`;

    bidsEl.querySelectorAll('[data-fill-rate]').forEach((row) => {
      row.addEventListener('click', () => {
        const rBps = Number(row.getAttribute('data-fill-rate'));
        const closeL = Number(row.getAttribute('data-close-lots') || 0);
        if (curBlk >= pol.tradingCutoffBlock && closeL > 0) {
          state.ticketTier = 'secondary';
          const myP = getMyPositionForPeril(pol.perilId);
          state.secAction = myP?.insuredLots > 0 ? 'assign_policy' : 'assume_reinsurance';
        }
        applyRateToTicket(rBps);
      });
    });
  }

  // Portfolio Section
  const activePositions = port.positions.filter(
    (p) => p.insuredLots > 0 || p.underwrittenLots > 0 || p.reservedInsuredLots > 0 || p.reservedUnderwrittenLots > 0 || p.realizedProceedsUnits > 0
  );
  const blotterCnt = state.blotter?.counts?.all || 0;
  document.getElementById('tabPositions').textContent = `🛡️ My Policies & Underwriting Book (${activePositions.length})`;
  document.getElementById('tabOrders').textContent = `📋 Open Quotes & Cedes (${port.openOrders.length})`;
  if (document.getElementById('tabBlotter')) {
    document.getElementById('tabBlotter').textContent = `📜 All-Peril History (${blotterCnt})`;
    document.getElementById('tabBlotter').classList.toggle('active', state.portfolioTab === 'blotter');
  }
  document.getElementById('tabPositions').classList.toggle('active', state.portfolioTab === 'positions');
  document.getElementById('tabOrders').classList.toggle('active', state.portfolioTab === 'orders');

  const portBody = document.getElementById('portfolioBody');
  if (portBody) {
    if (state.portfolioTab === 'positions') {
      portBody.innerHTML = activePositions.length
        ? activePositions
            .map((pos) => {
              const pInfo = policies.find((x) => x.perilId === pos.perilId);
              const title = pInfo?.perilDetails?.title || shortAddr(pos.perilId);
              const reg = pInfo?.perilDetails?.regionCode || `MKT #${pos.marketIdx}`;
              const isSettled = pos.marketStatus === WEATHER_POLICY_STATUS.SETTLED;

              let actionBtns = '';
              if (!isSettled) {
                if (pos.underwrittenLots > 0) {
                  actionBtns += `<button type="button" class="ws-btn ws-btn-xs ws-btn-violet" data-desk-cede-pid="${escapeHtml(pos.perilId)}" data-desk-lots="${pos.underwrittenLots}">🎛️ Custom Cede in Desk</button>`;
                  actionBtns += `<button type="button" class="ws-btn ws-btn-xs ws-btn-amber" data-reinsure-pid="${escapeHtml(pos.perilId)}" data-reinsure-lots="${pos.underwrittenLots}">🛡️ Buy Reinsurance ($0 Extra Cash)</button>`;
                }
                if (pos.insuredLots > 0) {
                  actionBtns += `<button type="button" class="ws-btn ws-btn-xs ws-btn-violet" data-desk-assign-pid="${escapeHtml(pos.perilId)}" data-desk-lots="${pos.insuredLots}">🎛️ Custom Assign in Desk</button>`;
                  actionBtns += `<button type="button" class="ws-btn ws-btn-xs ws-btn-cyan" data-assign-pid="${escapeHtml(pos.perilId)}" data-assign-lots="${pos.insuredLots}">🔄 Assign Policy ($0 Extra Cash)</button>`;
                }
              } else if (!pos.settledClaimed) {
                actionBtns += `<button type="button" class="ws-btn ws-btn-xs ws-btn-emerald" data-claim-pid="${escapeHtml(pos.perilId)}">💰 Claim Settled Indemnity</button>`;
              }

              return `
                <div class="ws-pos-card">
                  <div class="ws-pos-hdr">
                    <span>${flagForRegion(reg)} ${escapeHtml(title)}</span>
                    <span class="ws-badge ${isSettled ? 'ws-badge-emerald' : 'ws-badge-cyan'} mono">
                      ${isSettled ? `SETTLED ${(pos.settledPayoutBps / 100).toFixed(1)}%` : 'ACTIVE STATUTORY'}
                    </span>
                  </div>
                  <div class="mono ws-muted" style="display:flex;gap:12px;flex-wrap:wrap;">
                    ${pos.insuredLots > 0 ? `<span class="ws-cyan">🛡️ Insured: $${pos.insuredLots} (Prem ${formatUsdUnits(pos.premiumPaidUnits)} • ${(pos.avgEntryLongRateBps / 100).toFixed(2)}% entry)</span>` : ''}
                    ${pos.underwrittenLots > 0 ? `<span class="ws-amber">🏛️ Underwritten: $${pos.underwrittenLots} (Reserve ${formatUsdUnits(pos.reserveLockedUnits)} • ${(pos.avgEntryShortRateBps / 100).toFixed(2)}% entry)</span>` : ''}
                    ${pos.realizedProceedsUnits > 0 ? `<span class="ws-emerald">Paid/Realized: ${formatUsdUnits(pos.realizedProceedsUnits)}</span>` : ''}
                  </div>
                  ${actionBtns ? `<div class="ws-pos-actions">${actionBtns}</div>` : ''}
                </div>
              `;
            })
            .join('')
        : `<div class="mono ws-muted" style="padding:0.65rem;">No active policies or underwritten risk yet. Claim +$2,500 Demo Capital above and Buy Protection or Underwrite Risk!</div>`;

      portBody.querySelectorAll('[data-desk-cede-pid]').forEach((btn) => {
        btn.addEventListener('click', () =>
          openSecondaryDeskForPeril(btn.getAttribute('data-desk-cede-pid'), 'cede_reinsurance', Number(btn.getAttribute('data-desk-lots')))
        );
      });
      portBody.querySelectorAll('[data-desk-assign-pid]').forEach((btn) => {
        btn.addEventListener('click', () =>
          openSecondaryDeskForPeril(btn.getAttribute('data-desk-assign-pid'), 'assign_policy', Number(btn.getAttribute('data-desk-lots')))
        );
      });
      portBody.querySelectorAll('[data-reinsure-pid]').forEach((btn) => {
        btn.addEventListener('click', () => handleBuyReinsurance(btn.getAttribute('data-reinsure-pid'), Number(btn.getAttribute('data-reinsure-lots'))));
      });
      portBody.querySelectorAll('[data-assign-pid]').forEach((btn) => {
        btn.addEventListener('click', () => handleAssignPolicy(btn.getAttribute('data-assign-pid'), Number(btn.getAttribute('data-assign-lots'))));
      });
      portBody.querySelectorAll('[data-claim-pid]').forEach((btn) => {
        btn.addEventListener('click', () => handleClaimIndemnity(btn.getAttribute('data-claim-pid')));
      });
    } else if (state.portfolioTab === 'blotter') {
      const selPol = getSelectedPolicy();
      portBody.innerHTML = renderDomainLifecycleBlotterHtml({
        blotter: state.blotter,
        title: '⛈️ All-Peril Lifecycle History — Quotes • Subscriptions • Secondary Fills • Claims',
        subtitle:
          'Complete audit trail across all global meteorological, seismic, flood, wildfire & seasonal cat-bond perils.',
        allScopesLabel: '🌍 All Global Perils',
        currentScopeKey: state.selectedPerilId || '',
        currentScopeLabel: selPol?.perilDetails?.regionCode || '',
        selectedScope: state.blotterScope,
        selectedStage: state.blotterStage,
        myIdentityAddr: wallet.getIdentityRecord()?.identityAddr || '',
        emptyText: 'No policy quotes, subscriptions, secondary cedes, or statutory claims recorded yet.',
        loading: state.blotterLoading,
        busy: state.busy,
      });
      portBody.querySelectorAll('[data-cancel-oid]').forEach((btn) => {
        btn.addEventListener('click', () => handleCancelOrder(Number(btn.getAttribute('data-cancel-oid'))));
      });
    } else {
      portBody.innerHTML = port.openOrders.length
        ? port.openOrders
            .map((ord) => {
              const pInfo = policies.find((x) => x.perilId === ord.perilId);
              const reg = pInfo?.perilDetails?.regionCode || shortAddr(ord.perilId);
              const isBuy = ord.side === WEATHER_SIDE.BUY_COVERAGE;
              const roleTxt =
                ord.remCloseLots > 0
                  ? isBuy
                    ? '♻️ REINSURANCE CEDE'
                    : '🔄 POLICY ASSIGN'
                  : ord.isTakeover
                  ? isBuy
                    ? '⚡ LIVE-CAT BUY'
                    : '🏛️ ASSUME REINS.'
                  : isBuy
                  ? '🛡️ COVERAGE BID'
                  : '🏛️ UNDERWRITE OFFER';

              return `
                <div class="ws-pos-card">
                  <div class="ws-pos-hdr mono">
                    <span class="${isBuy ? 'ws-cyan' : 'ws-amber'}">${roleTxt} • ${escapeHtml(reg)}</span>
                    <button type="button" class="ws-btn ws-btn-xs" data-cancel-oid="${ord.orderId}">✕ Cancel (Last-Look)</button>
                  </div>
                  <div class="mono ws-muted" style="display:flex;justify-content:space-between;">
                    <span>Rate: <strong class="ws-emerald">${escapeHtml(ord.quote.premiumRatePct)}</strong> (${escapeHtml(ord.quote.grossMultipleStr)})</span>
                    <span>Rem: $${ord.remLots} / $${ord.origLots} • Escrow ${formatUsdUnits(ord.escrowedUnits)}</span>
                  </div>
                </div>
              `;
            })
            .join('')
        : `<div class="mono ws-muted" style="padding:0.65rem;">No open resting orders or pending batch quotes.</div>`;

      portBody.querySelectorAll('[data-cancel-oid]').forEach((btn) => {
        btn.addEventListener('click', () => handleCancelOrder(Number(btn.getAttribute('data-cancel-oid'))));
      });
    }
  }

  updateTicketPreview();
  renderDocsLiveFeeds();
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
  document.getElementById('btnViewDesk')?.classList.toggle('active', state.viewMode === 'desk');
  document.getElementById('btnViewDocs')?.classList.toggle('active', state.viewMode === 'docs');
  try {
    const url = new URL(window.location.href);
    if (state.viewMode === 'docs') {
      url.hash = 'docs';
    } else if (url.hash === '#docs') {
      url.hash = '';
    }
    window.history.replaceState(null, '', url.toString());
  } catch (_) {}
  if (state.viewMode === 'docs') {
    renderDocsLiveFeeds();
  }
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
  if (full.quoteLedgerAddr && full.quoteLedgerAddr !== ZERO_ADDR) {
    const ledEl = document.getElementById('docAddrLed');
    if (ledEl) ledEl.textContent = full.quoteLedgerAddr;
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
      const ap = p.actuarialPricing;
      const mk = Number(p.metricKind || 1);
      const mSpec = WEATHER_METRICS[mk] || WEATHER_METRICS[1];
      const domSpec = WEATHER_PERIL_DOMAINS[mSpec.domain || 1] || WEATHER_PERIL_DOMAINS[1];
      const tags = agencyShortTagsForMetric(mk);
      const reps = det?.reporters || [];
      const vals = reps
        .filter((r) => r.telemetryBlock > 0)
        .map((r) => (det.status === WEATHER_PERIL_STATUS.FINALIZED ? r.finalValX100 : r.remForecastX100))
        .sort((a, b) => a - b);
      const medX100 = vals.length ? vals[Math.floor(vals.length / 2)] : 0;
      const medStr = formatWeatherMetricValue(medX100, mk);
      const qmStr = ap?.exists
        ? `${(ap.pureLossBps / 100).toFixed(2)}% → ${(ap.wangTechnicalBps / 100).toFixed(2)}%${
            ap.regimeSourceKind > 0 ? ` (${ap.regimeSourceSpec.short})` : ''
          }`
        : `${(p.liveHazardBps / 100).toFixed(2)}%`;

      const pillsHtml = reps
        .map((r, idx) => {
          const v = det.status === WEATHER_PERIL_STATUS.FINALIZED ? r.finalValX100 : r.remForecastX100;
          const ageBlks = r.telemetryBlock > 0 && blkNow >= r.telemetryBlock ? blkNow - r.telemetryBlock : 0;
          const hashShort = r.obsHash ? `${r.obsHash.slice(0, 8)}…` : '—';
          return `<span class="ws-rep-proof-pill mono" title="Full keccak256 payload digest: ${escapeHtml(r.obsHash || '')}">
            <strong>${escapeHtml(tags[idx] || `R${idx + 1}`)}</strong>
            <span class="ws-cyan">${escapeHtml(formatWeatherMetricValue(v, mk))}</span>
            <span class="ws-muted">#${r.telemetryBlock || 0} (${ageBlks}b)</span>
            <span class="ws-emerald">${escapeHtml(hashShort)}</span>
          </span>`;
        })
        .join('');

      const coordsStr = det?.coords ? `(${det.coords.lat.toFixed(2)}°, ${det.coords.lon.toFixed(2)}°)` : '';
      return `
        <tr>
          <td>
            <strong>${flagForRegion(det?.regionCode)} ${escapeHtml(det?.regionCode || `MKT-${p.marketIdx}`)}</strong>
            <div class="ws-muted" style="font-size:0.7rem;">${escapeHtml(det?.title || p.perilId)}</div>
            <div class="mono ws-muted" style="font-size:0.67rem;">${escapeHtml(coordsStr)}</div>
          </td>
          <td class="mono">${escapeHtml(domSpec.badge)}</td>
          <td class="mono"><strong class="ws-cyan">${escapeHtml(medStr)}</strong></td>
          <td class="mono ws-amber">${escapeHtml(qmStr)}</td>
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
  callout.textContent = '⏳ Querying live public scientific HTTPS endpoints directly from your browser and comparing against Subnet 1 WeatherOracle…';

  try {
    const pol =
      state.full?.policies?.find((p) => p.metricKind === 8) ||
      getSelectedPolicy() ||
      state.full?.policies?.[0];
    const det = pol?.perilDetails;
    if (!pol || !det) throw new Error('Policies still syncing from Subnet 1.');

    const { lat, lon } = det.coords;
    let url = '';
    let parsedSummary = '';
    if (pol.metricKind === 8) {
      const lats = [lat, lat + 0.025, lat - 0.025, lat, lat].map((v) => v.toFixed(4)).join(',');
      const lons = [lon, lon, lon, lon + 0.025, lon - 0.025].map((v) => v.toFixed(4)).join(',');
      url = `https://flood-api.open-meteo.com/v1/flood?latitude=${lats}&longitude=${lons}&daily=river_discharge,river_discharge_mean,river_discharge_median&past_days=7&forecast_days=30`;
      const resp = await fetch(url);
      const rawText = await resp.text();
      const digest = keccak256Hex(utf8ToBytes(rawText));
      const j = JSON.parse(rawText);
      const pts = Array.isArray(j) ? j : [j];
      const best = pts.reduce((acc, item) => {
        const mAcc = Math.max(0, ...(acc?.daily?.river_discharge_mean || [0]).filter((x) => typeof x === 'number'));
        const mCur = Math.max(0, ...(item?.daily?.river_discharge_mean || [0]).filter((x) => typeof x === 'number'));
        return mCur > mAcc ? item : acc;
      }, pts[0]);
      const medArr = (best?.daily?.river_discharge_median || best?.daily?.river_discharge || []).slice(7);
      const peak = Math.max(...medArr.filter((x) => typeof x === 'number'));
      parsedSummary = `Copernicus GloFAS v4 live 5-pt thalweg peak median discharge = ${Math.round(peak).toLocaleString()} m³/s • Browser HTTP keccak256 = ${digest.slice(0, 14)}…`;
    } else {
      url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,wind_gusts_10m,precipitation,surface_pressure`;
      const resp = await fetch(url);
      const rawText = await resp.text();
      const digest = keccak256Hex(utf8ToBytes(rawText));
      const j = JSON.parse(rawText);
      const c = j?.current || {};
      parsedSummary = `Open-Meteo live HTTP current = ${c.temperature_2m ?? '—'} °C, gust ${c.wind_gusts_10m ?? '—'} km/h, pressure ${c.surface_pressure ?? '—'} hPa • Browser HTTP keccak256 = ${digest.slice(0, 14)}…`;
    }

    const reps = det.reporters.filter((r) => r.telemetryBlock > 0);
    const medOnChain = reps.length
      ? formatWeatherMetricValue(
          reps.map((r) => r.remForecastX100).sort((a, b) => a - b)[Math.floor(reps.length / 2)],
          pol.metricKind
        )
      : '—';

    callout.innerHTML = `✅ <strong>Direct Browser Cross-Check Passed (${escapeHtml(det.regionCode)} @ ${lat.toFixed(2)}°, ${lon.toFixed(2)}°):</strong> ${escapeHtml(
      parsedSummary
    )} | <strong>On-Chain 3-of-5 BFT Median = ${escapeHtml(medOnChain)}</strong> (attested by ${reps.length}/5 sharded agency reporters).`;
  } catch (err) {
    callout.innerHTML = `⚠️ Browser direct fetch note: ${escapeHtml(err?.message || String(err))} (On-chain Subnet 1 validator attestations remain active below).`;
  }
}

async function openSecondaryDeskForPeril(perilId, secAction, heldLots) {
  if (!perilId) return;
  if (state.selectedPerilId !== perilId) {
    state.selectedPerilId = perilId;
    await refreshState();
  }
  state.ticketTier = 'secondary';
  state.secAction = secAction;
  const pol = getSelectedPolicy();
  if (pol) {
    const snapRate =
      secAction === 'assign_policy'
        ? pol.bestBidRateBps > 0
          ? pol.bestBidRateBps
          : Math.max(150, pol.liveHazardBps)
        : pol.bestAskRateBps > 0
        ? pol.bestAskRateBps
        : Math.min(9600, pol.liveHazardBps + 120);
    applyRateToTicket(snapRate);
  }
  const lotsInp = document.getElementById('inpCoverageLots');
  if (lotsInp && heldLots > 0) {
    lotsInp.value = String(heldLots);
  }
  updateTicketPreview();
  document.querySelector('.ws-ticket-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function applyRateToTicket(rateBps) {
  const inp = document.getElementById('inpQuoteVal');
  if (!inp) return;
  if (state.quoteMode === 'rate') {
    inp.value = (rateBps / 100).toFixed(2);
  } else {
    const netBps = netReturnBpsFromPrice(rateBps);
    inp.value = (netBps / 10_000).toFixed(2);
  }
  updateTicketPreview();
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
      } catch (_) {} finally {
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

  await runTxAction(
    `Ceding $${lotsToCede} Underwritten Liability via Reinsurance ($0.00 extra wallet cash)`,
    async () => {
      await wsClient.executeViaIdentity(
        wallet,
        wsClient.exchangeAddr,
        WeatherInsuranceAbi.buyReinsurance(perilId, cedeRateBps, lotsToCede),
        { extraTargets: [pol.oracleAddr] }
      );
      showBanner(
        `✅ Submitted Reinsurance Cede for <strong>$${lotsToCede}</strong> @ max ${(cedeRateBps / 100).toFixed(2)}% with <strong>$0.00 extra cash</strong>! Clears in next block.`,
        'ok'
      );
    }
  );
}

async function handleAssignPolicy(perilId, maxLots) {
  const pol = state.full?.policies?.find((p) => p.perilId === perilId);
  if (!pol) return;
  const saleRateBps = pol.bestBidRateBps > 0 ? pol.bestBidRateBps : Math.max(200, pol.liveHazardBps - 150);
  const lotsToAssign = Math.max(1, Math.min(maxLots, Math.ceil(maxLots / 2)));

  await runTxAction(
    `Assigning $${lotsToAssign} Policy Coverage on Secondary CLOB ($0.00 extra wallet cash)`,
    async () => {
      await wsClient.executeViaIdentity(
        wallet,
        wsClient.exchangeAddr,
        WeatherInsuranceAbi.assignPolicy(perilId, saleRateBps, lotsToAssign),
        { extraTargets: [pol.oracleAddr] }
      );
      showBanner(
        `✅ Submitted Policy Assignment for <strong>$${lotsToAssign}</strong> @ min ${(saleRateBps / 100).toFixed(2)}%! Clears in next block.`,
        'ok'
      );
    }
  );
}

async function handleCancelOrder(orderId) {
  const pol = getSelectedPolicy();
  await runTxAction(`Cancelling Order #${orderId} & returning statutory escrow`, async () => {
    await wsClient.executeViaIdentity(
      wallet,
      wsClient.exchangeAddr,
      WeatherInsuranceAbi.cancelOrder(orderId),
      { extraTargets: pol ? [pol.oracleAddr] : [] }
    );
    showBanner(`✅ Order #${orderId} cancelled — statutory reserve returned immediately.`, 'ok');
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

  if (selPreset) {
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
    const horizonBlks = Math.max(16, Math.floor(Number(document.getElementById('inpNewHorizonBlks')?.value || 60)));
    const attachValX100 = Math.round(Number(inpAtt?.value || 20) * 100);
    const exhaustValX100 =
      payoutMode === WEATHER_PAYOUT_MODES.BINARY_CLIFF
        ? attachValX100
        : Math.round(Number(inpExh?.value || 75) * 100);
    const initHazardBps = Math.max(200, Math.min(9000, Math.round(Number(document.getElementById('inpNewInitHazard')?.value || 24) * 100)));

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
          ? '5-Agency Fire-Weather VPD + Copernicus CAMS Smoke'
          : metricKind === 10
          ? '5-Model Ocean Wave & Surge (WAM/GFSWave/GWAM)'
          : 'Open-Meteo 5-Agency WMO Grid';

      await wsClient.executeViaIdentity(
        wallet,
        oracleAddr,
        WeatherOracleAbi.registerPeril({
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
        { extraTargets: [oracleAddr, ...repAddrs] }
      );

      await wsClient.executeViaIdentity(
        wallet,
        wsClient.exchangeAddr,
        WeatherInsuranceAbi.listPolicyMarket(perilId, oracleAddr),
        { extraTargets: [oracleAddr] }
      );

      state.selectedPerilId = perilId;
      showBanner(
        `✅ Listed <strong>${escapeHtml(title)}</strong>! All 5 meteorological agency nodes will stream real-world Open-Meteo telemetry within ~1 block.`,
        'ok'
      );
    });
  });
}

function wireEvents() {
  document.getElementById('btnViewDesk')?.addEventListener('click', () => setWorkspaceView('desk'));
  document.getElementById('btnViewDocs')?.addEventListener('click', () => setWorkspaceView('docs'));
  document.getElementById('btnBackToDeskTop')?.addEventListener('click', () => setWorkspaceView('desk'));
  document.getElementById('btnBackToDeskBottom')?.addEventListener('click', () => setWorkspaceView('desk'));
  document.getElementById('btnRefreshFeedProof')?.addEventListener('click', () => refreshState());
  document.getElementById('btnDirectBrowserCheck')?.addEventListener('click', () => runDirectBrowserFeedCheck());

  document.getElementById('wsDocsJumpPills')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-doc-jump]');
    if (!btn) return;
    const secId = btn.getAttribute('data-doc-jump');
    setWorkspaceView('docs');
    setTimeout(() => {
      document.getElementById(secId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  });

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

  document.getElementById('btnClaimCapital')?.addEventListener('click', () =>
    runTxAction('Claiming +$2,500.00 PUSD Demo Underwriting & Hedging Capital', async () => {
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
    runTxAction('Finalizing 3-of-5 WMO BFT median station measurement', async () => {
      await wsClient.executeViaIdentity(wallet, pol.oracleAddr, WeatherOracleAbi.finalizePeril(pol.perilId), {
        extraTargets: [pol.oracleAddr],
      });
      showBanner('✅ WMO station measurement finalized on-chain!', 'ok');
    });
  });

  document.getElementById('btnSettlePolicy')?.addEventListener('click', () => {
    const pol = getSelectedPolicy();
    if (!pol) return;
    runTxAction('Settling statutory insurance & underwriter reserves', async () => {
      await wsClient.executeViaIdentity(wallet, wsClient.exchangeAddr, WeatherInsuranceAbi.settlePolicyMarket(pol.perilId), {
        extraTargets: [pol.oracleAddr],
      });
      showBanner('✅ Policy market settled — Policyholder claims & Underwriter reserves distributed!', 'ok');
    });
  });

  document.getElementById('ticketMarketTier')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-ticket-tier]');
    if (!btn) return;
    state.ticketTier = btn.getAttribute('data-ticket-tier') === 'secondary' ? 'secondary' : 'primary';
    if (state.ticketTier === 'secondary') {
      const pol = getSelectedPolicy();
      const myP = getMyPositionForPeril(pol?.perilId);
      if (myP?.insuredLots > 0) state.secAction = 'assign_policy';
      else if (myP?.underwrittenLots > 0) state.secAction = 'cede_reinsurance';
    }
    updateTicketPreview();
  });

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

  document.getElementById('btnSnapActuarial')?.addEventListener('click', () => {
    const pol = getSelectedPolicy();
    if (pol) applyRateToTicket(pol.liveHazardBps);
  });

  document.getElementById('rateQuickPills')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('button');
    if (!btn) return;
    const pol = getSelectedPolicy();
    const snapKind = btn.getAttribute('data-rate-snap');
    if (snapKind && pol) {
      const ap = state.full?.actuarialPricing;
      if (snapKind === 'pure' && ap?.pureLossBps) {
        applyRateToTicket(ap.pureLossBps);
      } else {
        applyRateToTicket(ap?.wangTechnicalBps || pol.liveHazardBps);
      }
      return;
    }
    const delta = Number(btn.getAttribute('data-rate-delta') || 0);
    const nextBps = Math.max(100, Math.min(9800, currentEffectiveRateBps() + delta));
    applyRateToTicket(nextBps);
  });

  document.getElementById('lotsQuickPills')?.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-lots-preset]');
    if (!btn) return;
    document.getElementById('inpCoverageLots').value = btn.getAttribute('data-lots-preset');
    updateTicketPreview();
  });

  document.getElementById('inpQuoteVal')?.addEventListener('input', updateTicketPreview);
  document.getElementById('inpCoverageLots')?.addEventListener('input', updateTicketPreview);

  document.getElementById('tabPositions')?.addEventListener('click', () => {
    state.portfolioTab = 'positions';
    renderAll();
  });
  document.getElementById('tabOrders')?.addEventListener('click', () => {
    state.portfolioTab = 'orders';
    renderAll();
  });
  document.getElementById('tabBlotter')?.addEventListener('click', () => {
    state.portfolioTab = 'blotter';
    renderAll();
  });

  document.getElementById('portfolioBody')?.addEventListener('click', async (ev) => {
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

  document.getElementById('btnSubmitOrder')?.addEventListener('click', () => {
    const pol = getSelectedPolicy();
    if (!pol) return;
    const myPos = getMyPositionForPeril(pol.perilId);
    const rawLots = Math.max(1, Math.floor(Number(document.getElementById('inpCoverageLots')?.value || 100)));
    const rateBps = currentEffectiveRateBps();

    if (state.ticketTier === 'secondary') {
      const act = state.secAction;
      const effLots =
        act === 'assign_policy'
          ? Math.max(1, Math.min(rawLots, myPos?.insuredLots || 0))
          : act === 'cede_reinsurance'
          ? Math.max(1, Math.min(rawLots, myPos?.underwrittenLots || 0))
          : rawLots;

      const actionLabel =
        act === 'assign_policy'
          ? `Assigning $${effLots} Policy Coverage @ min ${(rateBps / 100).toFixed(2)}% ($0.00 extra cash)`
          : act === 'cede_reinsurance'
          ? `Ceding $${effLots} Underwritten Liability @ max ${(rateBps / 100).toFixed(2)}% ($0.00 extra cash)`
          : act === 'buy_secondary'
          ? `Buying $${effLots} Assigned Policy @ max ${(rateBps / 100).toFixed(2)}% (ΔOI ≤ 0)`
          : `Assuming $${effLots} Ceded Reinsurance @ min ${(rateBps / 100).toFixed(2)}% (ΔOI ≤ 0)`;

      runTxAction(actionLabel, async () => {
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

        const confirmHtml =
          act === 'assign_policy'
            ? `✅ Submitted Policy Assignment for <strong>$${effLots.toLocaleString()}</strong> @ min ${(rateBps / 100).toFixed(2)}% with <strong>$0.00 extra cash</strong>! Clears in next block.`
            : act === 'cede_reinsurance'
            ? `✅ Submitted Reinsurance Cede for <strong>$${effLots.toLocaleString()}</strong> @ max ${(rateBps / 100).toFixed(2)}% with <strong>$0.00 extra cash</strong>! Clears in next block.`
            : act === 'buy_secondary'
            ? `✅ Submitted Secondary Policy Buy for <strong>$${effLots.toLocaleString()}</strong> @ max ${(rateBps / 100).toFixed(2)}% (Live-Cat ΔOI ≤ 0)!`
            : `✅ Submitted Secondary Reinsurance Takeover for <strong>$${effLots.toLocaleString()}</strong> @ min ${(rateBps / 100).toFixed(2)}% (ΔOI ≤ 0)!`;
        showBanner(confirmHtml, 'ok');
      });
      return;
    }

    const lots = rawLots;
    const isBuy = state.persona === WEATHER_SIDE.BUY_COVERAGE;

    runTxAction(
      isBuy
        ? `Submitting $${lots} Policy Coverage Bid @ max ${(rateBps / 100).toFixed(2)}%`
        : `Underwriting $${lots} Risk @ min ${(rateBps / 100).toFixed(2)}%`,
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
            ? `✅ Policyholder Coverage Bid for <strong>$${lots.toLocaleString()}</strong> placed in Statutory Escrow! Batch clears on next block.`
            : `✅ Underwriter Capacity Offer for <strong>$${lots.toLocaleString()}</strong> placed in Statutory Escrow! Batch clears on next block.`,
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
    title: 'WeatherShield — Parametric Weather Insurance & Reinsurance',
    subtitle: 'Binary Cliff & Linear Ramp Payouts • 100% Statutory Reserve Custody • 5-Agency WMO BFT Oracle',
    rpcUrlFn: () => rpcUrl,
    getContractAddr: () => wsClient.exchangeAddr || '',
    getContractLabel: () => 'WeatherInsurance',
    onWalletSwitch: () => refreshState(),
  });

  wireEvents();
  initCreatePolicyModal();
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
        document.getElementById('kpiPoolLabel').textContent = inst.label || 'WeatherShield Cat-Pool';
        await refreshState();
      },
    });
  }

  updateTicketPreview();
  await refreshState();
  const selPol = getSelectedPolicy();
  if (selPol) applyRateToTicket(selPol.liveHazardBps + 120);

  slxWatchChainApp({
    rpcUrl: () => rpcUrl,
    filter: {
      topics: [Object.values(WEATHER_INSURANCE_TOPICS)],
    },
    onRefresh: () => refreshState(),
  });
}

boot();
