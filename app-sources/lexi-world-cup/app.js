/**
 * Lexi World Cup — Live Stochastic LSM Match & Probabilistic Forecast Visualizer (`app.js`)
 *
 * Connects live to `lexi_world_cup.wasm` on SuperLexicon Subnet 1:
 *  - Smoothly animates all 22 players + ball across the 105m x 68m SVG pitch at 1 VRF window / block
 *  - Displays Coach AI formations, defensive lines, pressing/tempo/directness, and match box scores
 *  - Interactive Click-to-Inspect 3-pool stamina (`instant`, `capacity`, `effort`) & role-fit telemetry
 *  - Stationary Ornstein-Uhlenbeck dynamic Elo, xG form, champion carry, and stochastic upset variance
 *  - Free non-monetary Community Match Forecast & Brier Skill Benchmark (zero currency, non-transferable)
 */

import * as SlxSdkNamespace from '@superlexicon/sdk';
import { mountSlxUnifiedHeader } from '@superlexicon/sdk/ui';

const {
  shortAddr,
  SlxWalletManager,
  getDefaultNodeWsUrl,
  slxWatchChainApp,
  DOMAIN_LIFECYCLE_TOPICS = {},
  fetchWorldCupCrossMatchHistory,
  renderDomainLifecycleBlotterHtml,
} = SlxSdkNamespace;
const _lwcSdk = globalThis.__SLX_BUNDLE_SDK_LEXI_WORLD_CUP__ || SlxSdkNamespace;
const _bxSdk = globalThis.__SLX_BUNDLE_SDK_BETTING_EXCHANGE__ || SlxSdkNamespace;

const {
  MATCH_PHASE,
  POS_MASKS,
  FORMATION_SPECS,
  VENUES_2026,
  LEXI_WORLD_CUP_TOPICS,
  PUSD_UNIT_SCALE = 10_000,
  PUSD_MARKETS = {
    HOME_WIN_90: 1,
    DRAW_90: 2,
    AWAY_WIN_90: 3,
    OVER_25_90: 4,
    UNDER_25_90: 5,
    HOME_ADVANCE: 6,
    AWAY_ADVANCE: 7,
  },
  PUSD_TICKET_STATUS = {
    NONE: 0,
    LIVE: 1,
    WON_PAID: 2,
    LOST: 3,
    CASHED_OUT: 4,
    REFUNDED: 5,
    WON_CLAIMABLE: 6,
    LOST_SETTLEABLE: 7,
  },
  LWC_MARKET_LEGS = {
    HOME_WIN_90: 'HOME_WIN_90',
    DRAW_90: 'DRAW_90',
    AWAY_WIN_90: 'AWAY_WIN_90',
    OVER_25_90: 'OVER_25_90',
    HOME_ADVANCE: 'HOME_ADVANCE',
  },
  computeWorldCupMarketEventId,
  formatPusdUnits = (u) =>
    `${(Number(u || 0) / 10_000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} PUSD`,
  LexiWorldCupClient,
  estimateRoleCompatibility,
} = _lwcSdk;

const {
  LOT_PAYOUT_UNITS = 10_000,
  BET_SIDE = { BID: 1, ASK: 2 },
  BET_ORDER_STATUS = { PENDING: 1, RESTING: 2 },
  BET_MARKET_STATUS = { ACTIVE: 1, SETTLED: 2 },
  BETTING_EXCHANGE_TOPICS = {},
  BettingExchangeAbi,
  BettingExchangeClient,
  bidPriceFromMinReturnBps,
  askPriceFromMaxReturnBps,
  netReturnBpsFromPrice,
  formatEventPusdUnits = (u) =>
    `${(Number(u || 0) / 10_000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} PUSD`,
  formatReturnPerPusd = (bps) => {
    const net = Number(bps || 0) / 10_000;
    return {
      netStr: `+${net.toFixed(2)} PUSD`,
      shortStr: `+${net.toFixed(2)}`,
      grossMultStr: `${(1 + net).toFixed(2)}x`,
    };
  },
} = _bxSdk;

const SVG_NS = 'http://www.w3.org/2000/svg';

let rpcUrl = getDefaultNodeWsUrl();
const wallet = new SlxWalletManager();
const lwcClient = new LexiWorldCupClient({ rpcUrlFn: () => rpcUrl });
const bxClient = BettingExchangeClient
  ? new BettingExchangeClient({ rpcUrlFn: () => rpcUrl, preferWorldCup: true })
  : null;

const state = {
  busy: false,
  autoFollowLatest: true,
  selectedMatchId: 0,
  leftTab: 'exchange', // 'exchange' | 'pending' | 'positions'
  rightTab: 'stats', // 'stats' | 'coach' | 'feed' | 'lineups'
  hubModalTab: 'overview', // 'overview' | 'forecast' | 'schedule' | 'champions' | 'pool48'
  lineupSide: 0, // 0 = Home XI, 1 = Away XI, 2 = 48 Squads
  selectedPlayer: { side: 0, slotIdx: 10 }, // Default inspect Home #11 Striker
  selectedExLeg: 'HOME_WIN_90',
  exSide: 1, // 1 = Back (YES Bid), 2 = Lay (NO Ask)
  exactClickedPriceBps: 0,
  selectedCellKey: '',
  keepInPlay: false, // false = Auto-Cancel Resting Maker Quote on Goal/Red/Penalty; true = Keep In-Play
  exSlice: null,
  exSeedKey: '',
  prevStatSig: {},
  bundle: null,
  allRosters: [],
  // Role-Mismatch Lab state
  labHomeTeam: 40, // Portugal
  labAwayTeam: 28, // Spain
  labVenue: 5, // MetLyfe
  labXi: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  labSwapSlot: null,
  // Past World Cups Archive & Connected Knockout Bracket state
  selectedArchiveSeasonId: null,
  archiveSubView: 'bracket', // 'bracket' | 'groups' | 'matches'
};

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function surnameOf(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/);
  return parts[parts.length - 1] || fullName || '—';
}

function staminaColor(pct) {
  if (pct >= 68) return '#10b981';
  if (pct >= 45) return '#f59e0b';
  return '#f43f5e';
}

function showBanner(html, tone = 'info') {
  const el = document.getElementById('lwcBanner');
  if (!el) return;
  el.className = `lwc-banner ${tone === 'ok' ? 'ok' : tone === 'err' ? 'err' : ''}`;
  el.innerHTML = html;
  el.style.display = 'block';
}

function clearBanner() {
  const el = document.getElementById('lwcBanner');
  if (el) el.style.display = 'none';
}

function slotZoneMaskFor(formationId, slotIdx) {
  const spec = FORMATION_SPECS[formationId]?.slots?.[slotIdx];
  if (spec) return spec.zoneMask;
  if (slotIdx === 0) return POS_MASKS.GK;
  if (slotIdx === 1) return POS_MASKS.LB;
  if (slotIdx === 2 || slotIdx === 3) return POS_MASKS.CB;
  if (slotIdx === 4) return POS_MASKS.RB;
  if (slotIdx === 5) return POS_MASKS.DM;
  if (slotIdx === 6 || slotIdx === 7) return POS_MASKS.CM;
  if (slotIdx === 8) return POS_MASKS.LW;
  if (slotIdx === 9) return POS_MASKS.RW;
  return POS_MASKS.ST;
}

// ─── Tournament Lookup & Sequential Bracket Helpers ──────────────────────────

function lookupTeamBrief(teamId) {
  if (teamId == null || teamId >= 48) return null;
  if (state.allRosters[teamId]) return state.allRosters[teamId];
  const b = state.bundle;
  if (b?.homeRoster?.id === teamId) return b.homeRoster;
  if (b?.awayRoster?.id === teamId) return b.awayRoster;
  const dyn = b?.nationDynamics?.[teamId];
  return {
    id: teamId,
    code: `T${teamId}`,
    name: `Nation #${teamId}`,
    worldElo: dyn?.liveElo || 1700,
    liveElo: dyn?.liveElo || 1700,
    baseElo: dyn?.baseElo || 1700,
    eloDelta: dyn?.eloDelta || 0,
    formPct: dyn?.formPct || 100.0,
  };
}

function formatEloDeltaHtml(delta) {
  const d = Number(delta || 0);
  if (d > 0) return `<span class="lwc-dyn-up">(+${d})</span>`;
  if (d < 0) return `<span class="lwc-dyn-down">(${d})</span>`;
  return `<span class="lwc-muted">(±0)</span>`;
}

function formatFormHtml(formPct) {
  const f = Number(formPct || 100);
  const str = `${f.toFixed(1)}%`;
  if (f >= 101.5) return `<span class="lwc-dyn-up">${str}</span>`;
  if (f <= 98.5) return `<span class="lwc-dyn-down">${str}</span>`;
  return `<span>${str}</span>`;
}

function getSortedSeasonGroup(tourn, groupIdx) {
  if (!tourn?.teams?.length) return [];
  return tourn.teams
    .filter((t) => t.groupIdx === groupIdx)
    .slice()
    .sort((a, b) => (a.rank || 9) - (b.rank || 9) || b.pts - a.pts || b.gd - a.gd);
}

const QF_SEED_SLOTS = [
  ['1A', 0, 0, '2B', 1, 1],
  ['1C', 2, 0, '2D', 3, 1],
  ['1B', 1, 0, '2A', 0, 1],
  ['1D', 3, 0, '2C', 2, 1],
];

function formatFixtureTeamLabel(tourn, fx, isHome, compact = false) {
  const tid = isHome ? fx.homeTeam : fx.awayTeam;
  if (tid < 48) {
    const info = lookupTeamBrief(tid);
    return compact ? info.code : `${info.code} ${info.name}`;
  }
  if (fx.fixtureIdx >= 24 && fx.fixtureIdx < 28) {
    const q = QF_SEED_SLOTS[fx.fixtureIdx - 24];
    const seedTag = isHome ? q[0] : q[3];
    const gIdx = isHome ? q[1] : q[4];
    const rIdx = isHome ? q[2] : q[5];
    const grp = getSortedSeasonGroup(tourn, gIdx);
    const prov = grp[rIdx] ? lookupTeamBrief(grp[rIdx].teamId) : null;
    if (prov) {
      return compact ? `${seedTag} (${prov.code})` : `${seedTag} • Prov. ${prov.code}`;
    }
    return seedTag;
  }
  if (fx.fixtureIdx === 28) return isHome ? 'Winner QF1' : 'Winner QF2';
  if (fx.fixtureIdx === 29) return isHome ? 'Winner QF3' : 'Winner QF4';
  if (fx.fixtureIdx === 30) return isHome ? 'Winner SF1' : 'Winner SF2';
  return 'TBD';
}

const JERSEY_CREST_GRADIENTS = {
  BRA: 'linear-gradient(135deg, #eab308, #15803d)',
  ARG: 'linear-gradient(135deg, #38bdf8, #0284c7)',
  JPN: 'linear-gradient(135deg, #1d4ed8, #1e1b4b)',
  FRA: 'linear-gradient(135deg, #2563eb, #1e3a8a)',
  ESP: 'linear-gradient(135deg, #dc2626, #b45309)',
  GER: 'linear-gradient(135deg, #334155, #ca8a04)',
  POR: 'linear-gradient(135deg, #be123c, #047857)',
  ENG: 'linear-gradient(135deg, #2563eb, #dc2626)',
  NED: 'linear-gradient(135deg, #f97316, #c2410c)',
  MAR: 'linear-gradient(135deg, #be123c, #047857)',
  NOR: 'linear-gradient(135deg, #e11d48, #1e3a8a)',
  RSA: 'linear-gradient(135deg, #059669, #d97706)',
  COL: 'linear-gradient(135deg, #d97706, #1d4ed8)',
  PAR: 'linear-gradient(135deg, #dc2626, #1d4ed8)',
  CIV: 'linear-gradient(135deg, #ea580c, #059669)',
  USA: 'linear-gradient(135deg, #1d4ed8, #dc2626)',
  MEX: 'linear-gradient(135deg, #047857, #b91c1c)',
  ITA: 'linear-gradient(135deg, #0284c7, #1d4ed8)',
  URU: 'linear-gradient(135deg, #38bdf8, #0369a1)',
  CRO: 'linear-gradient(135deg, #dc2626, #2563eb)',
  KOR: 'linear-gradient(135deg, #e11d48, #1e293b)',
  SEN: 'linear-gradient(135deg, #059669, #ca8a04)',
};

const FALLBACK_CREST_PALETTE = [
  'linear-gradient(135deg, #0284c7, #0369a1)',
  'linear-gradient(135deg, #e11d48, #9f1239)',
  'linear-gradient(135deg, #059669, #065f46)',
  'linear-gradient(135deg, #7c3aed, #4c1d95)',
  'linear-gradient(135deg, #d97706, #92400e)',
  'linear-gradient(135deg, #0891b2, #155e75)',
];

function renderMiniCrestHtml(teamId, extraClass = '') {
  if (teamId == null || teamId >= 48) {
    return `<span class="lwc-mini-crest ${extraClass}" style="background:rgba(100,116,139,0.5);">TBD</span>`;
  }
  const info = lookupTeamBrief(teamId);
  const code = info?.code || `T${teamId}`;
  const bg =
    JERSEY_CREST_GRADIENTS[code] ||
    FALLBACK_CREST_PALETTE[Number(teamId) % FALLBACK_CREST_PALETTE.length];
  return `<span class="lwc-mini-crest mono ${extraClass}" style="background:${bg};">${escapeHtml(code)}</span>`;
}

function findArchivedFixtureByMatchId(matchId) {
  for (const s of state.bundle?.pastWorldCups || []) {
    const fx = (s.fixtures || []).find((f) => f.matchId === matchId);
    if (fx) return { season: s, fixture: fx };
  }
  return null;
}

function inspectMatchById(matchId) {
  const id = Number(matchId || 0);
  if (id <= 0) return;
  const latestId = Number(state.bundle?.latestMatchId || id);
  const minRingId = Math.max(1, latestId - 63);
  const archived = findArchivedFixtureByMatchId(id);

  const modal = document.getElementById('modalGroups');
  if (modal) modal.style.display = 'none';

  if (id < minRingId) {
    if (archived) {
      const { season, fixture: fx } = archived;
      const hInfo = lookupTeamBrief(fx.homeTeam);
      const aInfo = lookupTeamBrief(fx.awayTeam);
      const penTxt =
        fx.pensHome || fx.pensAway ? ` (${fx.pensHome}–${fx.pensAway} pens)` : '';
      showBanner(
        `🏛️ <strong>Archived World Cup #${season.seasonId} • ${escapeHtml(fx.stageLabel)} (Match #${id}):</strong> ` +
          `<strong>${escapeHtml(hInfo?.code || '')} ${escapeHtml(hInfo?.name || '')} ${fx.scoreHome} – ${fx.scoreAway}${escapeHtml(penTxt)} ${escapeHtml(aInfo?.code || '')} ${escapeHtml(aInfo?.name || '')}</strong> ` +
          `at ${escapeHtml(fx.venue?.name || 'Host Arena')}${fx.completedBlock ? ` • Finalized Block #${fx.completedBlock.toLocaleString('en-US')}` : ''}`,
        'ok'
      );
    }
    return;
  }

  state.selectedMatchId = id;
  state.autoFollowLatest = id === latestId;
  refreshAll();
  document.querySelector('.lwc-scorebug-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (id !== latestId && archived) {
    const { season, fixture: fx } = archived;
    const hInfo = lookupTeamBrief(fx.homeTeam);
    const aInfo = lookupTeamBrief(fx.awayTeam);
    const penTxt = fx.pensHome || fx.pensAway ? ` (${fx.pensHome}–${fx.pensAway}p)` : '';
    showBanner(
      `📼 Loaded Historical Match <strong>#${id}</strong> — <strong>World Cup #${season.seasonId} ${escapeHtml(fx.stageLabel)}: ` +
        `${escapeHtml(hInfo?.code || '')} ${fx.scoreHome} – ${fx.scoreAway}${escapeHtml(penTxt)} ${escapeHtml(aInfo?.code || '')}</strong> ` +
        `onto the 2D Pitch &amp; Box Score! Click <strong>🔴 Live Match #${latestId}</strong> anytime to return.`,
      'ok'
    );
  }
}

function renderTournamentRibbon() {
  const b = state.bundle;
  const tourn = b?.tournament;
  const ms = b?.match;

  const badgeEl = document.getElementById('lblMiniSeasonBadge');
  const matchNoEl = document.getElementById('lblMiniMatchNum');
  const stageEl = document.getElementById('lblMiniStageName');
  const cupsEl = document.getElementById('lblMiniSeasonCount');
  const progEl = document.getElementById('barMiniTournProg');

  if (!tourn || tourn.seasonId === 0) {
    if (badgeEl) badgeEl.textContent = '🏆 WORLD CUP';
    if (matchNoEl) matchNoEl.textContent = 'Initializing…';
    if (stageEl) stageEl.textContent = 'Sequential Engine';
    return;
  }

  const isCustomLive = ms && ms.tournamentId === 0 && ms.phase !== MATCH_PHASE.FINISHED;
  const finishedFixtures = (tourn.fixtures || []).filter((f) => f.status === 2).length;
  const progPct = Math.max(3, Math.min(100, Math.round(((finishedFixtures + (isCustomLive ? 0 : 0.5)) / 31) * 100)));

  if (badgeEl) {
    badgeEl.textContent =
      ms && ms.tournamentId > 0 ? `🏆 WORLD CUP #${ms.tournamentId}` : `🏆 WORLD CUP #${tourn.seasonId}`;
  }
  if (matchNoEl) {
    if (isCustomLive) {
      matchNoEl.textContent = `Exhibition (#${ms.matchId})`;
    } else {
      const fx = (tourn.fixtures || []).find((f) => f.matchId === ms?.matchId);
      const mNum = fx ? fx.matchNumber : tourn.currentMatchNumber;
      matchNoEl.textContent = `Match ${mNum} / 31`;
    }
  }
  if (stageEl) {
    stageEl.textContent = ms?.stageLabel || tourn.currentStageLabel || 'Group Stage';
  }
  if (cupsEl) {
    const pastCnt = getPastWorldCupsList().length || tourn.completedSeasons || 0;
    cupsEl.textContent = `${finishedFixtures}/31 FT${pastCnt > 0 ? ` • ${pastCnt} Past` : ''}`;
  }
  if (progEl) {
    progEl.style.width = `${progPct}%`;
  }
}

// ─── Render Top-Center Broadcast Scoreboard ──────────────────────────────────

function renderScorebug() {
  const b = state.bundle;
  const ms = b?.match;
  if (!ms) return;

  const hRos = b.homeRoster;
  const aRos = b.awayRoster;
  const isFinished = ms.phase === MATCH_PHASE.FINISHED;
  const tourn = b.tournament;

  const phaseEl = document.getElementById('badgeMatchPhase');
  if (phaseEl) {
    phaseEl.textContent = isFinished ? 'FT' : ms.phaseLabel;
  }

  const retBtn = document.getElementById('btnReturnLiveMatch');
  if (retBtn) {
    const viewingHistorical = !state.autoFollowLatest && b.latestMatchId > 0 && ms.matchId !== b.latestMatchId;
    retBtn.style.display = viewingHistorical ? 'inline-flex' : 'none';
    if (viewingHistorical) {
      retBtn.textContent = `🔴 Live #${b.latestMatchId}`;
    }
  }

  // Populate compact match dropdown (`1..latestMatchId`, capped to ring buffer 64)
  const sel = document.getElementById('selActiveMatch');
  if (sel) {
    const maxId = Math.max(ms.matchId, b.latestMatchId || 1);
    const minId = Math.max(1, maxId - 63);
    const fxByMatchId = new Map(
      (tourn?.fixtures || []).filter((f) => f.matchId > 0).map((f) => [f.matchId, f])
    );
    sel.innerHTML = '';
    for (let id = maxId; id >= minId; id--) {
      const opt = document.createElement('option');
      opt.value = String(id);
      const fx = fxByMatchId.get(id);
      const fxSuffix = fx
        ? ` • M${fx.matchNumber}/31 ${formatFixtureTeamLabel(tourn, fx, true, true)}-${formatFixtureTeamLabel(tourn, fx, false, true)}`
        : '';
      opt.textContent = id === b.latestMatchId ? `🟢 #${id} Live${fxSuffix}` : `#${id}${fxSuffix}`;
      sel.appendChild(opt);
    }
    sel.value = String(ms.matchId);
  }

  const buildCompactEloHtml = (ros, matchLiveElo, matchSuspCnt) => {
    const liveElo = matchLiveElo || ros?.liveElo || ros?.worldElo || 0;
    const baseElo = ros?.baseElo || liveElo;
    const delta = liveElo - baseElo;
    const suspCnt = matchSuspCnt ?? ros?.suspendedCount ?? 0;
    let html = `ELO ${liveElo || '—'} ${formatEloDeltaHtml(delta)}`;
    if (suspCnt > 0) html += ` <span class="lwc-ban-pill">🟥${suspCnt}</span>`;
    return html;
  };

  document.getElementById('crestHome').textContent = hRos?.code || `T${ms.homeTeam}`;
  document.getElementById('lblHomeName').textContent = hRos?.name || `Nation #${ms.homeTeam}`;
  document.getElementById('lblHomeElo').innerHTML = buildCompactEloHtml(
    hRos,
    ms.liveEloHome,
    ms.suspHomeCount
  );
  document.getElementById('lblHomeFormation').textContent = ms.tacticsHome.formationName;

  document.getElementById('crestAway').textContent = aRos?.code || `T${ms.awayTeam}`;
  document.getElementById('lblAwayName').textContent = aRos?.name || `Nation #${ms.awayTeam}`;
  document.getElementById('lblAwayElo').innerHTML = buildCompactEloHtml(
    aRos,
    ms.liveEloAway,
    ms.suspAwayCount
  );
  document.getElementById('lblAwayFormation').textContent = ms.tacticsAway.formationName;

  document.getElementById('lblScoreHome').textContent = String(ms.scoreHome);
  document.getElementById('lblScoreAway').textContent = String(ms.scoreAway);

  const penEl = document.getElementById('lblPenaltySub');
  if (penEl) {
    if (ms.pensHome > 0 || ms.pensAway > 0) {
      penEl.style.display = 'block';
      penEl.textContent = `PENALTIES ${ms.pensHome} - ${ms.pensAway}`;
    } else {
      penEl.style.display = 'none';
    }
  }

  document.getElementById('lblMatchClock').textContent = ms.clockFormatted;
  document.getElementById('lblStoppage').textContent = `+${ms.halfStoppageMin}'`;
  const dot = document.getElementById('dotLiveClock');
  if (dot) dot.className = `lwc-pulse-dot ${isFinished ? 'finished' : ''}`;

  // Momentum Tug-of-War
  const mSum = Math.max(1, ms.momentumHomePct + ms.momentumAwayPct);
  const hMomShare = Math.round((ms.momentumHomePct * 100) / mSum);
  document.getElementById('lblMomHome').textContent = `${hRos?.code || 'HOM'} ${hMomShare}%`;
  document.getElementById('lblMomAway').textContent = `${100 - hMomShare}% ${aRos?.code || 'AWY'}`;
  document.getElementById('barMomHome').style.width = `${hMomShare}%`;

  document.getElementById('svgHomeDirLbl').textContent = `${hRos?.code || 'HOME'} ATTACKS ▶`;
  document.getElementById('svgAwayDirLbl').textContent = `◀ ${aRos?.code || 'AWAY'} ATTACKS`;
}

// ─── Right Panel Tab 1 & Tab 2: Live Reacting Match Stats & Coach AI ─────────

function renderMatchStatsTab() {
  const b = state.bundle;
  const ms = b?.match;
  const fc = b?.liveForecast;
  if (!b || !ms) return;

  const hCode = b.homeRoster?.code || 'HOM';
  const aCode = b.awayRoster?.code || 'AWY';

  // 1. Live Win & 3+ Goals Trajectory SVG Sparkline
  if (fc) {
    const epochEl = document.getElementById('lblForecastEpochBadge');
    if (epochEl) {
      epochEl.textContent = `BlkWin #${ms.windowSeq}`;
    }
    const legH = document.getElementById('lblLegendHome');
    const legD = document.getElementById('lblLegendDraw');
    const legA = document.getElementById('lblLegendAway');
    const legO = document.getElementById('lblLegendOver');
    if (legH) legH.textContent = `● ${hCode} ${fc.homeWinPct}`;
    if (legD) legD.textContent = `● Draw ${fc.drawPct}`;
    if (legA) legA.textContent = `● ${aCode} ${fc.awayWinPct}`;
    if (legO) legO.textContent = `┅ 3+G ${fc.over25Pct}`;

    const svg = document.getElementById('liveForecastHistorySvg');
    if (svg) {
      const ticks = b.forecastHistory?.length
        ? b.forecastHistory
        : [
            {
              windowSeq: ms.windowSeq,
              minute: ms.minute,
              pHomeWin90Bps: fc.pHomeWin90Bps,
              pDraw90Bps: fc.pDraw90Bps,
              pAwayWin90Bps: fc.pAwayWin90Bps,
              pOver25Bps: fc.pOver25Bps,
            },
          ];
      const W = 340;
      const H = 104;
      const padX = 8;
      const padY = 8;
      const innerW = W - padX * 2;
      const innerH = H - padY * 2;
      const denom = Math.max(1, ticks.length - 1);

      const makePts = (key) =>
        ticks
          .map((t, idx) => {
            const x = (padX + (idx * innerW) / denom).toFixed(1);
            const y = (padY + innerH - ((t[key] || 0) / 10000) * innerH).toFixed(1);
            return `${x},${y}`;
          })
          .join(' ');

      const goalMarkers = ticks
        .map((t, idx) => {
          if (!t.hadGoal && !t.hadRed) return '';
          const x = (padX + (idx * innerW) / denom).toFixed(1);
          const col = t.hadRed ? '#f43f5e' : '#10b981';
          return `<line x1="${x}" y1="${padY}" x2="${x}" y2="${H - padY}" stroke="${col}" stroke-width="1.3" stroke-dasharray="2 2"></line>`;
        })
        .join('');

      svg.innerHTML = `
        <line x1="${padX}" y1="${padY + innerH * 0.5}" x2="${W - padX}" y2="${padY + innerH * 0.5}" stroke="rgba(148,163,184,0.18)" stroke-width="1" stroke-dasharray="3 3"></line>
        ${goalMarkers}
        <polyline fill="none" stroke="#10b981" stroke-width="1.6" stroke-dasharray="4 3" points="${makePts('pOver25Bps')}"></polyline>
        <polyline fill="none" stroke="#f59e0b" stroke-width="1.8" points="${makePts('pDraw90Bps')}"></polyline>
        <polyline fill="none" stroke="#fb7185" stroke-width="2.2" points="${makePts('pAwayWin90Bps')}"></polyline>
        <polyline fill="none" stroke="#38bdf8" stroke-width="2.4" points="${makePts('pHomeWin90Bps')}"></polyline>
      `;
    }
  }

  // 2. Constantly Reacting Head-to-Head Visualised Stat Bars
  const sh = ms.statsHome;
  const sa = ms.statsAway;
  const xgEl = document.getElementById('lblXgSummary');
  if (xgEl) {
    xgEl.textContent = `xG ${sh.xg.toFixed(2)} - ${sa.xg.toFixed(2)}`;
  }

  const avgStam = (lineup) => {
    const active = (lineup || []).filter((p) => !p.isSentOff);
    if (!active.length) return 0;
    return Math.round(active.reduce((acc, p) => acc + (p.instantStaminaPct || 0), 0) / active.length);
  };
  const stamH = avgStam(ms.lineupHome);
  const stamA = avgStam(ms.lineupAway);

  const statRows = [
    ['Possession', `${sh.possessionPct}%`, `${sa.possessionPct}%`, sh.possessionPct, sa.possessionPct],
    ['Expected Goals (xG)', sh.xg.toFixed(2), sa.xg.toFixed(2), sh.xg + 0.01, sa.xg + 0.01],
    ['Shots (On Target)', `${sh.shots} (${sh.shotsOnTarget})`, `${sa.shots} (${sa.shotsOnTarget})`, sh.shots + 0.2, sa.shots + 0.2],
    ['Passes (Accuracy)', `${sh.passesCmp} (${sh.passPct}%)`, `${sa.passesCmp} (${sa.passPct}%)`, sh.passesCmp + 1, sa.passesCmp + 1],
    ['Tackles + Interceptions', `${sh.tacklesWon + sh.interceptions}`, `${sa.tacklesWon + sa.interceptions}`, sh.tacklesWon + sh.interceptions + 0.5, sa.tacklesWon + sa.interceptions + 0.5],
    ['Corners / Offsides', `${sh.corners} / ${sh.offsides}`, `${sa.corners} / ${sa.offsides}`, sh.corners + 0.5, sa.corners + 0.5],
    ['Fouls (YC / RC)', `${sh.fouls} (${sh.yellows}Y/${sh.reds}R)`, `${sa.fouls} (${sa.yellows}Y/${sa.reds}R)`, sh.fouls + 0.5, sa.fouls + 0.5],
    ['Saves / Stamina', `${sh.saves} sv · ${stamH}%`, `${sa.saves} sv · ${stamA}%`, stamH, stamA],
  ];

  const prevSig = state.prevStatSig || {};
  const nextSig = { __matchId: ms.matchId };
  const sameMatch = prevSig.__matchId === ms.matchId;

  const barsEl = document.getElementById('boxStatsBars');
  if (barsEl) {
    barsEl.innerHTML = statRows
      .map(([label, hTxt, aTxt, hNum, aNum]) => {
        const sigVal = `${hTxt}|${aTxt}`;
        nextSig[label] = sigVal;
        const bumped = sameMatch && prevSig[label] && prevSig[label] !== sigVal;
        const tot = Number(hNum) + Number(aNum);
        const hPct = tot > 0 ? Math.round((Number(hNum) * 100) / tot) : 50;
        return `
          <div class="lwc-stat-item ${bumped ? 'stat-bumped' : ''}">
            <div class="lwc-stat-top mono">
              <strong class="lwc-cyan">${escapeHtml(hTxt)}</strong>
              <span class="lwc-stat-lbl">${escapeHtml(label)}</span>
              <strong class="lwc-rose">${escapeHtml(aTxt)}</strong>
            </div>
            <div class="lwc-dual-bar">
              <div class="lwc-bar-h" style="width:${hPct}%;"></div>
              <div class="lwc-bar-a" style="width:${100 - hPct}%;"></div>
            </div>
          </div>
        `;
      })
      .join('');
  }
  state.prevStatSig = nextSig;

  // 3. Compact Latest Match Incidents Strip
  const incEl = document.getElementById('liveMiniIncidents');
  if (incEl) {
    const recent = [...(b.highlights || [])].slice(-3).reverse();
    if (!recent.length) {
      incEl.innerHTML = `<div class="lwc-sub mono" style="font-size:10.8px;">⚡ Live telemetry stepping 60 match-seconds per block…</div>`;
    } else {
      incEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:10.5px;" class="mono">
          <span class="lwc-muted">LATEST MATCH INCIDENTS</span>
          <button type="button" class="lwc-chip-btn mono" data-jump-right-tab="feed" style="padding:1px 6px;font-size:10px;">Full Feed →</button>
        </div>
        ${recent
          .map((ev) => {
            const tRos = ev.team === 0 ? b.homeRoster : b.awayRoster;
            const p1Name = ev.primaryPlayer < 18 ? surnameOf(tRos?.players?.[ev.primaryPlayer]?.name || '') : '';
            return `
              <div class="lwc-ev-item tone-${ev.tone}" style="padding:5px 8px;font-size:11px;">
                <div class="lwc-ev-top mono" style="margin:0;">
                  <span>${ev.icon} ${escapeHtml(ev.clock)} ${escapeHtml(tRos?.code || '')} • ${escapeHtml(ev.label)}${p1Name ? ` (${escapeHtml(p1Name)})` : ''}</span>
                  <span>${ev.scoreHome}-${ev.scoreAway}</span>
                </div>
              </div>
            `;
          })
          .join('')}
      `;
      incEl.querySelector('[data-jump-right-tab]')?.addEventListener('click', () => {
        state.rightTab = 'feed';
        renderRightTabs();
      });
    }
  }
}

function renderCoachTab() {
  const b = state.bundle;
  const ms = b?.match;
  const fc = b?.liveForecast;
  if (!b || !ms) return;

  const th = ms.tacticsHome;
  const ta = ms.tacticsAway;
  const hRos = b.homeRoster;
  const aRos = b.awayRoster;
  const maxSubs = ms.phase >= MATCH_PHASE.EXTRA_TIME_1 ? 6 : 5;
  const subEl = document.getElementById('lblSubSummary');
  if (subEl) {
    subEl.textContent = `Subs ${ms.subsUsedHome}/${maxSubs} • ${ms.subsUsedAway}/${maxSubs}`;
  }

  const formCardsEl = document.getElementById('coachFormationsSummary');
  if (formCardsEl) {
    formCardsEl.innerHTML = `
      <div class="lwc-coach-mini-card">
        <div class="lwc-cyan" style="font-weight:800;">${escapeHtml(hRos?.code || 'HOM')} • ${escapeHtml(th.formationName)}</div>
        <div class="lwc-muted" style="margin-top:2px;">Coach ${escapeHtml(hRos?.coachName || '—')}</div>
        <div style="margin-top:2px;font-weight:700;">${escapeHtml(th.styleName)}</div>
      </div>
      <div class="lwc-coach-mini-card" style="text-align:right;">
        <div class="lwc-rose" style="font-weight:800;">${escapeHtml(ta.formationName)} • ${escapeHtml(aRos?.code || 'AWY')}</div>
        <div class="lwc-muted" style="margin-top:2px;">Coach ${escapeHtml(aRos?.coachName || '—')}</div>
        <div style="margin-top:2px;font-weight:700;">${escapeHtml(ta.styleName)}</div>
      </div>
    `;
  }

  const tacRows = [
    [`${th.lineHeight_m}m`, 'Def Line Height', `${ta.lineHeight_m}m`],
    [`${th.pressingPct}%`, 'Pressing Intensity', `${ta.pressingPct}%`],
    [`${th.tempoPct}%`, 'Pass Tempo', `${ta.tempoPct}%`],
    [`${th.directnessPct}%`, 'Directness / Lobs', `${ta.directnessPct}%`],
    [`${th.widthPct}%`, 'Attacking Width', `${ta.widthPct}%`],
    [th.offsideTrap ? 'ON ⚡' : 'Standard', 'SAOT Offside Trap', ta.offsideTrap ? 'ON ⚡' : 'Standard'],
  ];
  const tacEl = document.getElementById('tacticsCompareBox');
  if (tacEl) {
    tacEl.innerHTML = tacRows
      .map(
        ([hv, lbl, av]) => `
        <div class="lwc-tac-row mono">
          <strong class="lwc-cyan">${escapeHtml(hv)}</strong>
          <span>${escapeHtml(lbl)}</span>
          <strong class="lwc-rose">${escapeHtml(av)}</strong>
        </div>`
      )
      .join('');
  }

  const envEl = document.getElementById('envRefereeStrip');
  if (envEl) {
    envEl.innerHTML = `
      <span>🏟️ ${escapeHtml(ms.venue.name)}</span>
      <span>🌬️ Air ${ms.env.airDensityPct}%</span>
      <span>🌿 Drag ${ms.env.groundDragPct}%</span>
      <span>⚖️ Ref ${ms.referee.strictnessPct}%</span>
      <span>🖥️ VAR ${ms.referee.varRigorPct}%</span>
    `;
  }

  const telemEl = document.getElementById('pusdTelemetrySummaryCard');
  if (telemEl && fc) {
    const hCode = hRos?.code || 'HOM';
    const nextGoalHomePct = (fc.pNextGoalHomeBps / 100).toFixed(1);
    const nextGoalAwayPct = (fc.pNextGoalAwayBps / 100).toFixed(1);
    telemEl.innerHTML = `
      <div class="lwc-forecast-card mono">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
          <strong>📡 Stochastic Multi-Model Telemetry</strong>
          <span class="lwc-badge">Rem xG ${fc.remXgHome.toFixed(2)} - ${fc.remXgAway.toFixed(2)}</span>
        </div>
        <div class="lwc-forecast-grid">
          <div class="lwc-forecast-metric">
            <span>Both Score</span>
            <strong>${fc.bttsYesPct}</strong>
          </div>
          <div class="lwc-forecast-metric">
            <span>${ms.isKnockout ? `🏆 ${escapeHtml(hCode)} Adv` : 'Next Goal H/A'}</span>
            <strong>${ms.isKnockout ? fc.homeAdvancePct : `${nextGoalHomePct}%/${nextGoalAwayPct}%`}</strong>
          </div>
          <div class="lwc-forecast-metric">
            <span>Scouted XI</span>
            <strong>${fc.effStrengthHomePct}% / ${fc.effStrengthAwayPct}%</strong>
          </div>
          <div class="lwc-forecast-metric">
            <span>3+ Goals</span>
            <strong class="lwc-emerald">${fc.over25Pct}</strong>
          </div>
        </div>
      </div>
    `;
  }
}

// ─── Render Center Column: 2D Interactive SVG Tactical Pitch + Inspector ─────

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function renderPitchSvg() {
  const b = state.bundle;
  const ms = b?.match;
  if (!ms) return;

  const showDefLines = document.getElementById('chkDefLines')?.checked;
  const showMesh = document.getElementById('chkFormationLinks')?.checked;
  const showNames = document.getElementById('chkPlayerNames')?.checked;

  const hRos = b.homeRoster;
  const aRos = b.awayRoster;

  // Update live possession status subtitle
  const possSideRos = ms.possTeam === 0 ? hRos : aRos;
  const carrierSlotObj =
    ms.possTeam === 0 ? ms.lineupHome[ms.carrierSlot] : ms.lineupAway[ms.carrierSlot];
  const carrierPlayer = possSideRos?.players?.[carrierSlotObj?.squadIdx ?? 0];
  document.getElementById('lblPossessionBanner').textContent = carrierPlayer
    ? `⚽ In Possession: ${possSideRos.name} — ${carrierPlayer.name} (${carrierSlotObj.roleName}) @ (${ms.ballX_m}m, ${ms.ballY_m}m)`
    : 'Click any player token to inspect live biometric stamina & role-mismatch physics';

  // 1. Defensive Line Laser Guides
  const defLayer = document.getElementById('layerDefLines');
  defLayer.innerHTML = '';
  if (showDefLines) {
    const hx = Math.round(ms.tacticsHome.lineHeight_m * 10);
    const ax = 1050 - Math.round(ms.tacticsAway.lineHeight_m * 10);
    defLayer.appendChild(
      createSvgEl('line', {
        x1: hx,
        y1: 0,
        x2: hx,
        y2: 680,
        stroke: 'rgba(56, 189, 248, 0.42)',
        'stroke-width': 2,
        'stroke-dasharray': '8 6',
      })
    );
    defLayer.appendChild(
      createSvgEl('line', {
        x1: ax,
        y1: 0,
        x2: ax,
        y2: 680,
        stroke: 'rgba(251, 113, 133, 0.42)',
        'stroke-width': 2,
        'stroke-dasharray': '8 6',
      })
    );
  }

  // 2. Tactical Shape Mesh Lines (connecting backline & midfield lines)
  const meshLayer = document.getElementById('layerFormationMesh');
  meshLayer.innerHTML = '';
  if (showMesh) {
    const drawTeamChain = (lineup, indices, stroke) => {
      const active = indices.map((i) => lineup[i]).filter((s) => s && !s.isSentOff);
      if (active.length < 2) return;
      active.sort((a, c) => a.y_m - c.y_m);
      const pts = active.map((s) => `${Math.round(s.x_m * 10)},${Math.round(s.y_m * 10)}`).join(' ');
      meshLayer.appendChild(
        createSvgEl('polyline', {
          points: pts,
          fill: 'none',
          stroke,
          'stroke-width': 1.8,
          'stroke-dasharray': '4 5',
        })
      );
    };
    drawTeamChain(ms.lineupHome, [1, 2, 3, 4], 'rgba(56, 189, 248, 0.30)');
    drawTeamChain(ms.lineupHome, [5, 6, 7], 'rgba(56, 189, 248, 0.24)');
    drawTeamChain(ms.lineupAway, [1, 2, 3, 4], 'rgba(251, 113, 133, 0.30)');
    drawTeamChain(ms.lineupAway, [5, 6, 7], 'rgba(251, 113, 133, 0.24)');
  }

  // 3. Keyed 22 Player Tokens (smooth CSS transform transitions!)
  const playersLayer = document.getElementById('layerPlayers');
  const renderTeamTokens = (side, lineup, roster, formationId) => {
    for (let s = 0; s < 11; s++) {
      const slot = lineup[s];
      const nodeId = `svg-p-${side}-${s}`;
      let g = document.getElementById(nodeId);
      if (!g) {
        g = createSvgEl('g', { id: nodeId, class: 'lwc-svg-player' });
        g.addEventListener('click', () => {
          state.selectedPlayer = { side, slotIdx: s };
          renderSelectedPlayerInspector();
          renderPitchSvg();
          if (state.rightTab === 'lineups') renderRightTabs();
        });
        playersLayer.appendChild(g);
      }

      const px = slot.isSentOff ? (side === 0 ? 40 + s * 22 : 1010 - s * 22) : Math.round(slot.x_m * 10);
      const py = slot.isSentOff ? -14 : Math.round(slot.y_m * 10);
      g.style.transform = `translate(${px}px, ${py}px)`;
      g.style.opacity = slot.isSentOff ? '0.42' : '1';

      const pInfo = roster?.players?.[slot.squadIdx];
      const fit = estimateRoleCompatibility(
        pInfo,
        slotZoneMaskFor(formationId, s),
        slot.roleId
      );
      const isSelected =
        state.selectedPlayer.side === side && state.selectedPlayer.slotIdx === s;
      const isCarrier = !slot.isSentOff && ms.possTeam === side && ms.carrierSlot === s;

      const fillCol = side === 0 ? '#0284c7' : '#e11d48';
      const strokeCol = fit.tier === 'severe' ? '#facc15' : isSelected ? '#ffffff' : 'rgba(255,255,255,0.85)';
      const stamCol = staminaColor(slot.instantStaminaPct);
      const dashLen = Math.round((slot.instantStaminaPct / 100) * 125.6);

      g.innerHTML = `
        ${isCarrier ? `<circle r="26" fill="url(#ballGlowGrad)" opacity="0.78"></circle>` : ''}
        ${isSelected ? `<circle r="23" fill="none" stroke="#ffffff" stroke-width="2" stroke-dasharray="4 3"></circle>` : ''}
        ${fit.tier === 'severe' ? `<circle r="22" fill="none" stroke="#f43f5e" stroke-width="2.5"></circle>` : ''}
        <circle r="20" fill="none" stroke="rgba(0,0,0,0.45)" stroke-width="3.2"></circle>
        <circle r="20" fill="none" stroke="${stamCol}" stroke-width="3.2"
          stroke-dasharray="${dashLen} 130" transform="rotate(-90)"></circle>
        <circle class="lwc-p-core" r="15.5" fill="${fillCol}" stroke="${strokeCol}" stroke-width="2"></circle>
        <text y="4.5" text-anchor="middle" fill="#ffffff" font-size="11.5" font-weight="800" font-family="monospace">${slot.squadIdx + 1}</text>
        ${
          showNames && pInfo
            ? `<text y="32" text-anchor="middle" fill="#f8fafc" font-size="10.5" font-weight="700" paint-order="stroke" stroke="rgba(2,6,23,0.88)" stroke-width="3">${escapeHtml(surnameOf(pInfo.name))}</text>`
            : ''
        }
        ${slot.hasYellow && !slot.isSentOff ? `<rect x="11" y="-19" width="7" height="10" rx="1.5" fill="#facc15" stroke="#000" stroke-width="0.8"></rect>` : ''}
        ${slot.isSentOff ? `<rect x="11" y="-19" width="7" height="10" rx="1.5" fill="#ef4444" stroke="#000" stroke-width="0.8"></rect>` : ''}
        ${slot.goals > 0 ? `<text x="-15" y="-12" font-size="11">⚽${slot.goals > 1 ? slot.goals : ''}</text>` : ''}
        ${slot.hasMinorKnock ? `<text x="13" y="16" font-size="10">🩹</text>` : ''}
      `;
    }
  };

  renderTeamTokens(0, ms.lineupHome, hRos, ms.tacticsHome.formation);
  renderTeamTokens(1, ms.lineupAway, aRos, ms.tacticsAway.formation);

  // 4. Keyed Animated Soccer Ball
  const ballLayer = document.getElementById('layerBall');
  let ballG = document.getElementById('svg-ball-node');
  if (!ballG) {
    ballG = createSvgEl('g', { id: 'svg-ball-node', class: 'lwc-svg-ball' });
    ballLayer.appendChild(ballG);
  }
  const bx = Math.round(ms.ballX_m * 10);
  const by = Math.round(ms.ballY_m * 10);
  const loftOffset = Math.min(18, Math.round(Math.max(0, ms.ballZ_cm) / 16));
  ballG.style.transform = `translate(${bx}px, ${by}px)`;
  ballG.innerHTML = `
    <ellipse cx="0" cy="${4 + loftOffset / 2}" rx="${7 + loftOffset / 4}" ry="4" fill="rgba(0,0,0,0.45)"></ellipse>
    <circle cx="0" cy="${-loftOffset}" r="7.5" fill="#ffffff" stroke="#0f172a" stroke-width="2"></circle>
    <circle cx="-2" cy="${-loftOffset - 2}" r="2.2" fill="#0f172a"></circle>
    <circle cx="2.5" cy="${-loftOffset + 1.8}" r="2" fill="#0f172a"></circle>
  `;
}

function formatProspectTagsHtml(p) {
  if (!p) return '';
  const pills = [];
  if (p.isWonderkid) {
    pills.push('<span class="lwc-wonder-pill" title="Gumbel Extreme-Value Academy Wonderkid">⭐ Wonderkid</span>');
  } else if (p.isAcademyGrad) {
    pills.push('<span class="lwc-acad-pill" title="Promoted from National Youth Academy">🎓 Academy</span>');
  }
  if (p.potentialGrade === 'S+' || p.potentialGrade === 'A') {
    pills.push(`<span class="lwc-pot-pill" title="Projected Ceiling Tier">Pot ${escapeHtml(p.potentialGrade)}</span>`);
  }
  if (!p.isFullyScouted) {
    pills.push(
      `<span class="lwc-fog-pill" title="Scouting Fog-of-War narrows over 180 live World Cup minutes (${p.wcMinutes || 0}/180m played)">🔭 ${p.scoutingConfidencePct}% Scouted</span>`
    );
  }
  return pills.join(' ');
}

function renderSelectedPlayerInspector() {
  const box = document.getElementById('selectedPlayerCard');
  const b = state.bundle;
  const ms = b?.match;
  if (!box || !ms) return;

  const { side, slotIdx } = state.selectedPlayer;
  const lineup = side === 0 ? ms.lineupHome : ms.lineupAway;
  const roster = side === 0 ? b.homeRoster : b.awayRoster;
  const formationId = side === 0 ? ms.tacticsHome.formation : ms.tacticsAway.formation;
  const slot = lineup[slotIdx] || lineup[0];
  const pInfo = roster?.players?.[slot.squadIdx];
  const fit = estimateRoleCompatibility(pInfo, slotZoneMaskFor(formationId, slotIdx), slot.roleId);

  const fitBadge =
    fit.tier === 'severe'
      ? `🔴 ${fit.familiarityPct}% Severe Role Mismatch (+${fit.hesitationMs}ms Hesitation • ${fit.spatialDrift_m}m Drift • ${fit.clumsyFoulMult}x Foul Risk)`
      : fit.tier === 'makeshift'
      ? `🟡 ${fit.familiarityPct}% Secondary Role (+${fit.hesitationMs}ms Hesitation)`
      : `🟢 ${fit.familiarityPct}% Natural Tactical Fit`;

  const ovrLabel = pInfo
    ? pInfo.isFullyScouted
      ? `OVR ${pInfo.baseOvr} → Eff ${fit.effectiveOvr}`
      : `🔭 OVR ${escapeHtml(pInfo.ovrBandLabel)} (Est ${pInfo.baseOvr} → Eff ${fit.effectiveOvr})`
    : `OVR —`;
  const careerMeta = pInfo
    ? ` • UID #${pInfo.playerUid || slot.squadIdx + 1} • WC ${pInfo.careerCaps || 0}c/${pInfo.careerGoals || 0}g (${pInfo.wcMinutes || 0}m)`
    : '';

  box.innerHTML = `
    <div class="lwc-insp-top">
      <div>
        <div class="lwc-insp-name" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span class="${side === 0 ? 'lwc-cyan' : 'lwc-rose'} mono">#${slot.squadIdx + 1}</span>
          ${escapeHtml(pInfo?.name || `Player #${slot.squadIdx}`)}
          <span class="lwc-badge mono">${escapeHtml(roster?.code || '')} • ${ovrLabel}</span>
          ${formatProspectTagsHtml(pInfo)}
        </div>
        <div class="lwc-insp-meta">
          Natural: <strong>${escapeHtml(pInfo?.posLabel || '—')}</strong> (${escapeHtml(pInfo?.prefRoleName || '—')})
          • Assigned Slot: <strong>${escapeHtml(slot.roleName)} (${escapeHtml(slot.dutyName)})</strong>
          • ${pInfo ? `${pInfo.age}y, ${pInfo.heightCm}cm, ${pInfo.weightKg}kg, ${pInfo.footLabel} Foot${careerMeta}` : ''}
        </div>
        <div class="lwc-insp-meta" style="margin-top:3px;">${fitBadge}</div>
      </div>
      <div class="lwc-rating-chip mono">Rating ${slot.rating.toFixed(2)}</div>
    </div>

    <div class="lwc-insp-grid mono">
      <div class="lwc-insp-metric">
        <span>3-Pool Stamina (rcssserver)</span>
        <strong style="color:${staminaColor(slot.instantStaminaPct)};">
          Inst ${slot.instantStaminaPct}% • Cap ${slot.staminaCapacityPct}% • Eff ${slot.effortPct}%
        </strong>
      </div>
      <div class="lwc-insp-metric">
        <span>Live Pitch Coordinates</span>
        <strong>(${slot.x_m}m, ${slot.y_m}m) • ${slot.headingDeg}°</strong>
      </div>
      <div class="lwc-insp-metric">
        <span>Attacking Output</span>
        <strong>${slot.goals}G • ${slot.assists}A • ${slot.shotsAndKeyPasses} Sh/KP</strong>
      </div>
      <div class="lwc-insp-metric">
        <span>Defensive &amp; Discipline</span>
        <strong>${slot.tacklesAndSaves} Tkl/Sv • ${slot.foulsCommitted} Fls ${slot.hasYellow ? '🟨' : ''}${slot.isSentOff ? '🟥' : ''}</strong>
      </div>
    </div>
  `;
}

// ─── Render Right Column Tabs (Live Stats, Coach AI, Feed, XI & 48 Squads) ──

function renderRightTabs() {
  const b = state.bundle;
  const ms = b?.match;
  if (!b || !ms) return;

  document.querySelectorAll('.lwc-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === state.rightTab);
  });
  const statsPane = document.getElementById('tabPaneStats');
  const coachPane = document.getElementById('tabPaneCoach');
  const feedPane = document.getElementById('tabPaneFeed');
  const lineupsPane = document.getElementById('tabPaneLineups');
  if (statsPane) statsPane.style.display = state.rightTab === 'stats' ? 'block' : 'none';
  if (coachPane) coachPane.style.display = state.rightTab === 'coach' ? 'block' : 'none';
  if (feedPane) feedPane.style.display = state.rightTab === 'feed' ? 'block' : 'none';
  if (lineupsPane) lineupsPane.style.display = state.rightTab === 'lineups' ? 'block' : 'none';

  if (state.rightTab === 'stats') {
    renderMatchStatsTab();
  }
  if (state.rightTab === 'coach') {
    renderCoachTab();
  }

  // Tab 3: VRF Proof Box & Reverse-Chronological Play-by-Play Ticker
  if (state.rightTab === 'feed') {
    const vrfBox = document.getElementById('vrfSecurityBox');
    if (vrfBox) {
      vrfBox.innerHTML = `
        <div><strong>HFS:</strong> ${shortAddr(b.contractAddr)} • <strong>Beacon:</strong> ${shortAddr(b.vrfBeaconAddr)}</div>
        <div><strong>LSM Weights:</strong> ${b.lsmWeightsHash.slice(0, 18)}…</div>
        <div><strong>VRF Chain Root:</strong> ${ms.vrfChainRoot.slice(0, 22)}…</div>
      `;
    }

    const hRos = b.homeRoster;
    const aRos = b.awayRoster;
    const evs = [...(b.highlights || [])].reverse();
    const listEl = document.getElementById('matchEventsList');
    if (listEl) {
      if (!evs.length) {
        listEl.innerHTML = `<div class="lwc-ev-item"><div class="lwc-ev-desc">Awaiting first Threshold-VRF window fulfillment…</div></div>`;
      } else {
        listEl.innerHTML = evs
          .map((ev) => {
            const tRos = ev.team === 0 ? hRos : aRos;
            const p1Name = ev.primaryPlayer < 18 ? tRos?.players?.[ev.primaryPlayer]?.name : '';
            const p2Name = ev.secondaryPlayer < 18 ? tRos?.players?.[ev.secondaryPlayer]?.name : '';
            let detail = `${tRos?.name || 'Match'}`;
            if (p1Name) detail += ` — <strong>${escapeHtml(p1Name)}</strong>`;
            if (p2Name && ev.code === 'GOAL') detail += ` (Assist: ${escapeHtml(p2Name)})`;
            if (ev.xg > 0) detail += ` • xG ${ev.xg.toFixed(2)}`;
            detail += ` @ (${ev.x_m}m, ${ev.y_m}m)`;
            return `
              <div class="lwc-ev-item tone-${ev.tone}">
                <div class="lwc-ev-top mono">
                  <span>${ev.icon} ${escapeHtml(ev.clock)} • ${escapeHtml(ev.label)}</span>
                  <span>${ev.scoreHome} - ${ev.scoreAway}</span>
                </div>
                <div class="lwc-ev-desc">${detail}</div>
              </div>
            `;
          })
          .join('');
      }
    }
  }

  // Tab 4: Live Starting XI + 7 Bench Sheet & 48-Nation Squad Explorer
  if (state.rightTab === 'lineups') {
    const side = state.lineupSide;
    const btnHome = document.getElementById('btnLineupHome');
    const btnAway = document.getElementById('btnLineupAway');
    const btnSquads = document.getElementById('btnLineupSquads');
    const sheetEl = document.getElementById('liveLineupSheet');
    const sqWrapEl = document.getElementById('squadExplorerWrap');

    if (btnHome) {
      btnHome.textContent = `${b.homeRoster?.code || 'Home'} XI`;
      btnHome.classList.toggle('active', side === 0);
    }
    if (btnAway) {
      btnAway.textContent = `${b.awayRoster?.code || 'Away'} XI`;
      btnAway.classList.toggle('active', side === 1);
    }
    if (btnSquads) {
      btnSquads.classList.toggle('active', side === 2);
    }

    if (side === 2) {
      if (sheetEl) sheetEl.style.display = 'none';
      if (sqWrapEl) sqWrapEl.style.display = 'block';
      renderSquadExplorer();
      return;
    }

    if (sheetEl) sheetEl.style.display = 'flex';
    if (sqWrapEl) sqWrapEl.style.display = 'none';

    const ros = side === 0 ? b.homeRoster : b.awayRoster;
    const lineup = side === 0 ? ms.lineupHome : ms.lineupAway;
    const formId = side === 0 ? ms.tacticsHome.formation : ms.tacticsAway.formation;
    const benchMask = side === 0 ? ms.benchUsedHomeMask : ms.benchUsedAwayMask;

    const activeRows = lineup
      .map((slot, sIdx) => {
        const p = ros?.players?.[slot.squadIdx];
        const fit = estimateRoleCompatibility(p, slotZoneMaskFor(formId, sIdx), slot.roleId);
        const sel = state.selectedPlayer.side === side && state.selectedPlayer.slotIdx === sIdx;
        const ovrTag = p && !p.isFullyScouted ? `🔭${escapeHtml(p.ovrBandLabel)}` : `OVR ${p?.baseOvr || '—'}`;
        return `
          <div class="lwc-p-row ${sel ? 'selected' : ''} ${fit.tier === 'severe' ? 'mismatch' : ''}" data-pick-side="${side}" data-pick-slot="${sIdx}">
            <div>
              <strong class="mono">#${slot.squadIdx + 1}</strong>
              <strong>${escapeHtml(p?.name || '—')}</strong> ${p?.isWonderkid ? '<span title="Wonderkid">⭐</span>' : ''}
              <div class="lwc-sub mono">${escapeHtml(slot.roleCode)} (${escapeHtml(p?.posLabel || '')}) • ${ovrTag} ${fit.tier === 'severe' ? '⚠️ 35% FIT' : ''} ${slot.goals ? '⚽'.repeat(slot.goals) : ''} ${slot.hasYellow ? '🟨' : ''}${slot.isSentOff ? '🟥' : ''}</div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <div class="lwc-stam-mini" title="Stamina ${slot.instantStaminaPct}%">
                <div style="width:${slot.instantStaminaPct}%;background:${staminaColor(slot.instantStaminaPct)};"></div>
              </div>
              <span class="lwc-badge mono">${slot.rating.toFixed(1)}</span>
            </div>
          </div>
        `;
      })
      .join('');

    const onPitchSet = new Set(lineup.map((s) => s.squadIdx));
    const benchRows = (ros?.players || [])
      .filter((p) => !onPitchSet.has(p.squadIdx))
      .map((p) => {
        const used = (benchMask & (1 << p.squadIdx)) !== 0;
        const statusStr = p.isSuspended
          ? '<span class="lwc-ban-pill">🟥 SUSPENDED (1-Match Ban)</span>'
          : used
          ? '• Subbed Off'
          : '• Bench';
        const ovrDisp = p.isFullyScouted
          ? `OVR ${p.baseOvr}`
          : `🔭 ${escapeHtml(p.ovrBandLabel)} (${p.scoutingConfidencePct}%)`;
        return `
          <div class="lwc-p-row" style="opacity:${p.isSuspended ? '0.68' : '0.86'};cursor:default;">
            <div>
              <span class="mono">#${p.squadIdx + 1}</span> ${escapeHtml(p.name)} ${p.isWonderkid ? '<span title="Wonderkid">⭐</span>' : p.isAcademyGrad ? '<span title="Academy Grad">🎓</span>' : ''}
              <div class="lwc-sub mono">${escapeHtml(p.posLabel)} • ${escapeHtml(p.prefRoleCode)} • ${p.age}y ${statusStr}</div>
            </div>
            <span class="lwc-badge mono">${ovrDisp}</span>
          </div>
        `;
      })
      .join('');

    if (sheetEl) {
      sheetEl.innerHTML = `
        <div class="lwc-sub mono" style="margin-bottom:4px;">ACTIVE ON PITCH (11 SLOTS)</div>
        ${activeRows}
        <div class="lwc-sub mono" style="margin:8px 0 4px;">TACTICAL BENCH &amp; SUBBED</div>
        ${benchRows}
      `;
      sheetEl.querySelectorAll('[data-pick-slot]').forEach((row) => {
        row.addEventListener('click', () => {
          state.selectedPlayer = {
            side: Number(row.dataset.pickSide),
            slotIdx: Number(row.dataset.pickSlot),
          };
          renderSelectedPlayerInspector();
          renderPitchSvg();
          renderRightTabs();
        });
      });
    }
  }
}

async function ensureAllRostersLoaded() {
  if (state.allRosters.length === 48) return state.allRosters;
  state.allRosters = await lwcClient.loadAll48Rosters();
  populateNationAndVenueSelects();
  renderTournamentRibbon();
  renderPastWorldCupsSection();
  if (document.getElementById('modalGroups')?.style.display === 'flex') {
    renderGroupsModal();
  }
  return state.allRosters;
}

function populateNationAndVenueSelects() {
  const rosters = state.allRosters;
  if (!rosters.length) return;

  const nationOptions = rosters
    .map(
      (r) =>
        `<option value="${r.id}">[Grp ${r.groupLetter}] ${escapeHtml(r.name)} (${r.code} • ELO ${r.worldElo})</option>`
    )
    .join('');

  for (const id of ['inpKoHome', 'inpKoAway', 'selLabHomeTeam', 'selLabAwayTeam', 'selExplorerNation']) {
    const el = document.getElementById(id);
    if (el && !el.options.length) {
      el.innerHTML = nationOptions;
    }
  }
  if (document.getElementById('inpKoHome')) document.getElementById('inpKoHome').value = '8'; // Brazil
  if (document.getElementById('inpKoAway')) document.getElementById('inpKoAway').value = '9'; // Morocco
  if (document.getElementById('selLabHomeTeam')) document.getElementById('selLabHomeTeam').value = String(state.labHomeTeam);
  if (document.getElementById('selLabAwayTeam')) document.getElementById('selLabAwayTeam').value = String(state.labAwayTeam);

  const venueOpts = VENUES_2026.map(
    (v) =>
      `<option value="${v.id}">${escapeHtml(v.name)} — ${escapeHtml(v.city)} (${v.altitude_m}m${v.dome ? ' • Dome' : ''})</option>`
  ).join('');
  for (const id of ['inpKoVenue', 'selLabVenue']) {
    const el = document.getElementById(id);
    if (el && !el.options.length) {
      el.innerHTML = venueOpts;
      el.value = '5';
    }
  }
}

async function renderSquadExplorer() {
  await ensureAllRostersLoaded();
  const sel = document.getElementById('selExplorerNation');
  const teamId = Number(sel?.value || 8);
  const ros = state.allRosters[teamId] || (await lwcClient.getNationRoster(teamId));
  if (!ros) return;

  const popMeta = state.bundle?.populationMeta;
  const cohortLogs = (state.bundle?.cohortEvolutionLogs || []).filter((c) => c.teamId === teamId);
  const globalPopBanner = popMeta
    ? `
      <div class="lwc-pop-summary-bar mono">
        <span>🧬 <strong>Gen #${popMeta.generationSeq}</strong> • ${popMeta.nextPlayerUid || 864} Total Capped UIDs</span>
        <span>Stationary Mean OVR: <strong>${(popMeta.globalMeanOvr || 78.2).toFixed(1)}</strong></span>
      </div>
    `
    : '';

  const academyHistoryHtml = cohortLogs.length
    ? `
      <div class="lwc-ev-item tone-amber" style="margin-top:6px;">
        <div class="lwc-ev-top mono">
          <span>🎓 Academy Rollover Log (${cohortLogs.length})</span>
          <span>4-Yr Weibull + Gumbel</span>
        </div>
        <div class="lwc-ev-desc mono" style="font-size:10.6px;">
          ${cohortLogs
            .slice(-3)
            .reverse()
            .map(
              (c) =>
                `<div>Season #${c.seasonId}: <strong>+${c.promotedCount} Graduated</strong> / -${c.retiredCount} Retired • Squad Mean ${(c.meanTrueOvrBps / 100).toFixed(1)} • Top Prospect <strong>${escapeHtml(c.topProspectName || 'Academy')}</strong> (Pot ${c.topProspectPot})</div>`
            )
            .join('')}
        </div>
      </div>
    `
    : '';

  document.getElementById('squadExplorerBody').innerHTML = `
    ${globalPopBanner}
    <div class="lwc-ev-item tone-cyan">
      <div class="lwc-ev-top">
        <span>${escapeHtml(ros.name)} (${escapeHtml(ros.code)}) • Group ${ros.groupLetter}</span>
        <span class="mono">ELO ${ros.liveElo || ros.worldElo} ${formatEloDeltaHtml(ros.eloDelta)}</span>
      </div>
      <div class="lwc-ev-desc">
        Head Coach: <strong>${escapeHtml(ros.coachName)}</strong> • Live Form: <strong>${formatFormHtml(ros.formPct)}</strong>
        • Pyramid: <strong>${escapeHtml(ros.cultureLabel || 'National')}</strong> (Gen #${ros.generationSeq || 1})
        ${ros.wonderkidCount > 0 ? ` • <span class="lwc-wonder-pill">⭐ ${ros.wonderkidCount} Wonderkid${ros.wonderkidCount > 1 ? 's' : ''}</span>` : ''}
        ${ros.unscoutedCount > 0 ? ` • <span class="lwc-fog-pill">🔭 ${ros.unscoutedCount} Unscouted</span>` : ''}
        ${ros.suspendedCount > 0 ? ` • <span class="lwc-ban-pill">🟥 ${ros.suspendedCount} Ban</span>` : ''}
        ${ros.fatiguePct >= 2 ? ` • <span class="lwc-amber">🥵 ${ros.fatiguePct}% Fatigue</span>` : ''}
      </div>
    </div>
    ${ros.players
      .map((p) => {
        const ovrChip = p.isFullyScouted
          ? `OVR ${p.baseOvr}`
          : `🔭 ${escapeHtml(p.ovrBandLabel)} (${p.scoutingConfidencePct}%)`;
        return `
      <div class="lwc-p-row" style="cursor:default;">
        <div>
          <strong class="mono">#${p.squadIdx + 1}</strong> ${escapeHtml(p.name)}
          ${formatProspectTagsHtml(p)}
          ${p.isSuspended ? '<span class="lwc-ban-pill">🟥 1-MATCH BAN</span>' : ''}
          <div class="lwc-sub mono">${escapeHtml(p.posLabel)} • ${escapeHtml(p.prefRoleName)} • ${p.age}y ${p.heightCm}cm ${p.footLabel} • UID #${p.playerUid || p.squadIdx + 1} • WC ${p.careerCaps || 0}c/${p.careerGoals || 0}g</div>
        </div>
        <span class="lwc-badge mono">${ovrChip}</span>
      </div>`;
      })
      .join('')}
    ${academyHistoryHtml}
  `;
}

// ─── Role-Mismatch Lab Modal ─────────────────────────────────────────────────

async function renderMismatchLab() {
  await ensureAllRostersLoaded();
  const hTeam = Number(document.getElementById('selLabHomeTeam')?.value ?? state.labHomeTeam);
  state.labHomeTeam = hTeam;
  const ros = state.allRosters[hTeam] || (await lwcClient.getNationRoster(hTeam));
  if (!ros) return;

  const baseSlots = FORMATION_SPECS[0].slots;
  const grid = document.getElementById('labSlotsGrid');
  grid.innerHTML = state.labXi
    .map((sqIdx, slotIdx) => {
      const p = ros.players[sqIdx] || ros.players[0];
      const slotSpec = baseSlots[slotIdx];
      const fit = estimateRoleCompatibility(p, slotSpec.zoneMask, slotSpec.defaultRole);
      const isPicked = state.labSwapSlot === slotIdx;
      return `
        <div class="lwc-lab-slot tier-${fit.tier} ${isPicked ? 'swap-selected' : ''}" data-lab-slot="${slotIdx}">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong class="mono">${escapeHtml(slotSpec.label)} Slot #${slotIdx + 1}</strong>
            <span class="lwc-badge mono">Fit ${fit.familiarityPct}% (OVR ${p.baseOvr}→${fit.effectiveOvr})</span>
          </div>
          <div style="margin-top:4px;font-weight:700;font-size:13px;">
            #${sqIdx + 1} ${escapeHtml(p.name)} <span class="lwc-muted mono">(${escapeHtml(p.posLabel)})</span>
          </div>
          <div class="lwc-sub mono" style="margin-top:3px;">
            Delay +${fit.hesitationMs}ms • Drift ${fit.spatialDrift_m}m • Foul ${fit.clumsyFoulMult}x
          </div>
        </div>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-lab-slot]').forEach((card) => {
    card.addEventListener('click', () => {
      const clicked = Number(card.dataset.labSlot);
      if (state.labSwapSlot === null) {
        state.labSwapSlot = clicked;
      } else if (state.labSwapSlot === clicked) {
        state.labSwapSlot = null;
      } else {
        const tmp = state.labXi[state.labSwapSlot];
        state.labXi[state.labSwapSlot] = state.labXi[clicked];
        state.labXi[clicked] = tmp;
        state.labSwapSlot = null;
      }
      renderMismatchLab();
    });
  });
}

// ─── World Cup Bracket, Groups A–D, 31-Match Schedule & Champions ────────────

function buildTieCardHtml(tourn, fx, tieTitle, isFinal = false) {
  if (!fx) return '';
  const clickable = fx.matchId > 0;
  const isLive = fx.status === 1;
  const isDone = fx.status === 2;
  const hLbl = formatFixtureTeamLabel(tourn, fx, true, false);
  const aLbl = formatFixtureTeamLabel(tourn, fx, false, false);
  const hWon = isDone && fx.winnerTeam < 48 && fx.winnerTeam === fx.homeTeam;
  const aWon = isDone && fx.winnerTeam < 48 && fx.winnerTeam === fx.awayTeam;
  const statusTag = isLive
    ? `<span class="lwc-emerald">🟢 LIVE #${fx.matchId}</span>`
    : isDone
    ? `<span>✅ FT #${fx.matchId}</span>`
    : `<span>⏳ M${fx.matchNumber}/31</span>`;
  const penNote =
    isDone && (fx.pensHome > 0 || fx.pensAway > 0)
      ? ` <span class="lwc-amber">(${fx.pensHome}-${fx.pensAway}p)</span>`
      : '';

  return `
    <div class="lwc-tie-card mono ${clickable ? 'clickable' : ''} ${isLive ? 'status-live' : ''} ${isFinal ? 'is-final' : ''}"
      ${clickable ? `data-inspect-match="${fx.matchId}"` : ''}>
      <div class="lwc-tie-hdr">
        <strong>${escapeHtml(tieTitle)}</strong>
        ${statusTag}
      </div>
      <div class="lwc-tie-side ${hWon ? 'winner' : ''}">
        <span>${escapeHtml(hLbl)}</span>
        <strong>${isLive || isDone ? fx.scoreHome : '—'}</strong>
      </div>
      <div class="lwc-tie-side ${aWon ? 'winner' : ''}">
        <span>${escapeHtml(aLbl)}</span>
        <strong>${isLive || isDone ? fx.scoreAway : '—'}${aWon || hWon ? penNote : ''}</strong>
      </div>
    </div>
  `;
}

function buildKoNodeCardHtml(tourn, fx, { tieCode, seedHome, seedAway, isFinal = false } = {}) {
  if (!fx) {
    return `
      <div class="lwc-ko-node mono ${isFinal ? 'is-final' : ''}">
        <div class="lwc-ko-node-hdr">
          <strong>${escapeHtml(tieCode || 'KO')}</strong>
          <span>⏳ Pending</span>
        </div>
        <div class="lwc-ko-team-row"><span class="lwc-ko-seed">${escapeHtml(seedHome || 'TBD')}</span><span class="lwc-muted">TBD</span></div>
        <div class="lwc-ko-team-row"><span class="lwc-ko-seed">${escapeHtml(seedAway || 'TBD')}</span><span class="lwc-muted">TBD</span></div>
      </div>
    `;
  }
  const clickable = fx.matchId > 0;
  const isLive = fx.status === 1;
  const isDone = fx.status === 2;
  const hKnown = fx.homeTeam != null && fx.homeTeam < 48;
  const aKnown = fx.awayTeam != null && fx.awayTeam < 48;
  const hInfo = hKnown ? lookupTeamBrief(fx.homeTeam) : null;
  const aInfo = aKnown ? lookupTeamBrief(fx.awayTeam) : null;
  const hName = hInfo ? hInfo.name : formatFixtureTeamLabel(tourn, fx, true, false);
  const aName = aInfo ? aInfo.name : formatFixtureTeamLabel(tourn, fx, false, false);
  const hWon = isDone && fx.winnerTeam < 48 && fx.winnerTeam === fx.homeTeam;
  const aWon = isDone && fx.winnerTeam < 48 && fx.winnerTeam === fx.awayTeam;
  const hasPens = isDone && ((fx.pensHome || 0) > 0 || (fx.pensAway || 0) > 0);

  const cityShort = String(fx.venue?.city || fx.venue?.name || '').split(',')[0] || 'Host';
  const statusTag = isLive
    ? `<span class="lwc-emerald">🟢 LIVE #${fx.matchId}</span>`
    : isDone
    ? `<span class="lwc-cyan">✅ FT #${fx.matchId}</span>`
    : `<span>⏳ M${fx.matchNumber}/31</span>`;

  return `
    <div class="lwc-ko-node mono ${clickable ? 'clickable' : ''} ${isLive ? 'status-live' : ''} ${isFinal ? 'is-final' : ''}"
      ${clickable ? `data-inspect-match="${fx.matchId}" title="Click to inspect Match #${fx.matchId} on the 2D Tactical Pitch & Box Score"` : ''}>
      <div class="lwc-ko-node-hdr">
        <strong>${escapeHtml(tieCode)} • ${escapeHtml(cityShort)}</strong>
        ${statusTag}
      </div>
      <div class="lwc-ko-team-row ${hWon ? 'winner' : isDone ? 'eliminated' : ''}">
        <div class="lwc-ko-team-left">
          <span class="lwc-ko-seed">${escapeHtml(seedHome)}</span>
          ${hKnown ? renderMiniCrestHtml(fx.homeTeam) : ''}
          <span class="lwc-ko-team-name">${escapeHtml(hName)}</span>
        </div>
        <span class="lwc-ko-score">
          ${isLive || isDone ? fx.scoreHome : '—'}
          ${hasPens ? `<span class="lwc-ko-pen-tag">(${fx.pensHome}p)</span>` : ''}
        </span>
      </div>
      <div class="lwc-ko-team-row ${aWon ? 'winner' : isDone ? 'eliminated' : ''}">
        <div class="lwc-ko-team-left">
          <span class="lwc-ko-seed">${escapeHtml(seedAway)}</span>
          ${aKnown ? renderMiniCrestHtml(fx.awayTeam) : ''}
          <span class="lwc-ko-team-name">${escapeHtml(aName)}</span>
        </div>
        <span class="lwc-ko-score">
          ${isLive || isDone ? fx.scoreAway : '—'}
          ${hasPens ? `<span class="lwc-ko-pen-tag">(${fx.pensAway}p)</span>` : ''}
        </span>
      </div>
      ${
        hasPens || isFinal
          ? `<div class="lwc-ko-node-ftr">
              <span>${hasPens ? `🎯 Shootout ${fx.pensHome}–${fx.pensAway}` : `🏟️ ${escapeHtml(fx.venue?.name || 'Final')}`}</span>
              ${clickable ? `<span>🔍 Pitch ↗</span>` : ''}
            </div>`
          : ''
      }
    </div>
  `;
}

function buildConnectedKnockoutBracketHtml(tourn, { isHistorical = false } = {}) {
  if (!tourn) {
    return `<div class="lwc-sub mono">Tournament bracket initializing…</div>`;
  }
  const qf = tourn.quarterFinals || [];
  const sf = tourn.semiFinals || [];
  const fin = tourn.finalMatch || null;

  const doneStroke = '#10b981';
  const goldStroke = '#f59e0b';
  const pendStroke = 'rgba(148, 163, 184, 0.42)';

  const qf0Done = qf[0]?.status === 2;
  const qf1Done = qf[1]?.status === 2;
  const qf2Done = qf[2]?.status === 2;
  const qf3Done = qf[3]?.status === 2;
  const sf0Done = sf[0]?.status === 2;
  const sf1Done = sf[1]?.status === 2;
  const finDone = fin?.status === 2 || Boolean(tourn.isCompleted);

  const armAttr = (done, isGold = false) =>
    `fill="none" stroke="${done ? (isGold ? goldStroke : doneStroke) : pendStroke}" stroke-width="${done ? '2.4' : '1.6'}" ${done ? '' : 'stroke-dasharray="4 4"'} vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"`;

  // Champion Podium or Live Title Race Card (Column 7)
  let col7Html = '';
  if (finDone && (tourn.championTeam != null || fin?.winnerTeam < 48)) {
    const champId = tourn.championTeam != null ? tourn.championTeam : fin.winnerTeam;
    const runnerId =
      tourn.runnerUpTeam != null
        ? tourn.runnerUpTeam
        : fin
        ? fin.homeTeam === champId
          ? fin.awayTeam
          : fin.homeTeam
        : 0xff;
    const cInfo = lookupTeamBrief(champId);
    const rInfo = runnerId < 48 ? lookupTeamBrief(runnerId) : null;
    const s1Info = tourn.semiLoser1 != null && tourn.semiLoser1 < 48 ? lookupTeamBrief(tourn.semiLoser1) : null;
    const s2Info = tourn.semiLoser2 != null && tourn.semiLoser2 < 48 ? lookupTeamBrief(tourn.semiLoser2) : null;
    const crestBg =
      JERSEY_CREST_GRADIENTS[cInfo?.code] ||
      FALLBACK_CREST_PALETTE[Number(champId || 0) % FALLBACK_CREST_PALETTE.length];

    const roadMatches =
      tourn.championPath && tourn.championPath.length
        ? tourn.championPath
        : [...qf, ...sf, fin].filter(
            (fx) => fx && fx.status === 2 && (fx.homeTeam === champId || fx.awayTeam === champId)
          );

    const roadHtml = roadMatches
      .map((fx) => {
        const oppId = fx.homeTeam === champId ? fx.awayTeam : fx.homeTeam;
        const opp = lookupTeamBrief(oppId);
        const cGoals = fx.homeTeam === champId ? fx.scoreHome : fx.scoreAway;
        const oGoals = fx.homeTeam === champId ? fx.scoreAway : fx.scoreHome;
        const cPens = fx.homeTeam === champId ? fx.pensHome : fx.pensAway;
        const oPens = fx.homeTeam === champId ? fx.pensAway : fx.pensHome;
        const stgShort = fx.stageCode === 4 ? 'QF' : fx.stageCode === 5 ? 'SF' : 'FINAL';
        const penSuf = cPens || oPens ? ` (${cPens}-${oPens}p)` : '';
        return `
          <div class="lwc-ko-road-step">
            <span class="lwc-muted">${stgShort} vs ${escapeHtml(opp?.code || 'OPP')}</span>
            <strong class="lwc-emerald">${cGoals}–${oGoals}${escapeHtml(penSuf)}</strong>
          </div>
        `;
      })
      .join('');

    col7Html = `
      <div class="lwc-ko-podium mono">
        <span class="lwc-ko-podium-crown">🏆 WORLD CUP #${tourn.seasonId} WINNER</span>
        <div class="lwc-ko-podium-hero">
          <div class="lwc-ko-podium-crest" style="background:${crestBg};">${escapeHtml(cInfo?.code || 'WIN')}</div>
          <div>
            <div style="font-size:15.5px;font-weight:900;line-height:1.15;">${escapeHtml(cInfo?.name || 'Champion')}</div>
            <div class="lwc-sub" style="font-size:10.5px;">${cInfo?.coachName ? `Coach ${escapeHtml(cInfo.coachName)}` : 'World Champions'}</div>
          </div>
        </div>
        ${
          roadHtml
            ? `<div class="lwc-ko-podium-road">
                <div style="font-size:9.5px;font-weight:800;color:var(--lwc-amber);letter-spacing:0.04em;">CHAMPION'S ROAD TO GLORY</div>
                ${roadHtml}
              </div>`
            : ''
        }
        <div style="font-size:10.6px;display:flex;flex-direction:column;gap:2px;">
          ${rInfo ? `<span>🥈 Runner-Up: <strong>${escapeHtml(rInfo.code)} ${escapeHtml(rInfo.name)}</strong></span>` : ''}
          ${
            s1Info || s2Info
              ? `<span class="lwc-muted">🏅 Semi-Finalists: ${escapeHtml(s1Info?.code || '—')} &amp; ${escapeHtml(s2Info?.code || '—')}</span>`
              : ''
          }
        </div>
      </div>
    `;
  } else {
    const top3 = (tourn.championLeaderboard || []).filter((t) => !t.isEliminated).slice(0, 3);
    col7Html = `
      <div class="lwc-ko-podium mono">
        <span class="lwc-ko-podium-crown">🎯 SEASON #${tourn.seasonId} TITLE RACE</span>
        <div style="font-size:12px;font-weight:800;">Match ${tourn.currentMatchNumber || 1} / 31 Live</div>
        <div class="lwc-ko-podium-road">
          <div style="font-size:9.5px;font-weight:800;color:var(--lwc-home);">TOP BAYESIAN CONTENDERS</div>
          ${
            top3.length
              ? top3
                  .map((t, i) => {
                    const inf = lookupTeamBrief(t.teamId);
                    return `<div class="lwc-ko-road-step"><span>#${i + 1} ${escapeHtml(inf?.code || '')} ${escapeHtml(inf?.name || '')}</span><strong class="lwc-emerald">${t.championProbPct}</strong></div>`;
                  })
                  .join('')
              : `<div class="lwc-muted">Computing live odds…</div>`
          }
        </div>
        <div class="lwc-sub" style="font-size:10.2px;">
          🔄 Winner crowned at FT of Match #31; Season #${(tourn.seasonId || 1) + 1} draws immediately!
        </div>
      </div>
    `;
  }

  return `
    <div class="lwc-ko-diagram-scroll">
      <div class="lwc-ko-diagram">
        <div class="lwc-ko-col-headers mono">
          <div class="lwc-ko-col-title">Quarter-Finals (M25–M28)</div>
          <div></div>
          <div class="lwc-ko-col-title">Semi-Finals (M29–M30)</div>
          <div></div>
          <div class="lwc-ko-col-title gold">🏆 World Cup Final (M31)</div>
          <div></div>
          <div class="lwc-ko-col-title gold">${finDone ? '👑 World Champion' : '🎯 Cup Contenders'}</div>
        </div>

        <div class="lwc-ko-tree-stage">
          <!-- Column 1: 4 Quarter-Finals -->
          <div class="lwc-ko-cell" style="grid-column:1;grid-row:1;">
            ${buildKoNodeCardHtml(tourn, qf[0], { tieCode: 'QF1', seedHome: '1A', seedAway: '2B' })}
          </div>
          <div class="lwc-ko-cell" style="grid-column:1;grid-row:2;">
            ${buildKoNodeCardHtml(tourn, qf[1], { tieCode: 'QF2', seedHome: '1C', seedAway: '2D' })}
          </div>
          <div class="lwc-ko-cell" style="grid-column:1;grid-row:3;">
            ${buildKoNodeCardHtml(tourn, qf[2], { tieCode: 'QF3', seedHome: '1B', seedAway: '2A' })}
          </div>
          <div class="lwc-ko-cell" style="grid-column:1;grid-row:4;">
            ${buildKoNodeCardHtml(tourn, qf[3], { tieCode: 'QF4', seedHome: '1D', seedAway: '2C' })}
          </div>

          <!-- Column 2: Orthogonal Connector Elbows QF -> SF -->
          <svg class="lwc-ko-conn" style="grid-column:2;grid-row:1 / 5;" viewBox="0 0 40 400" preserveAspectRatio="none" aria-hidden="true">
            <path d="M 0 50 L 20 50 L 20 100" ${armAttr(qf0Done)} />
            <path d="M 0 150 L 20 150 L 20 100" ${armAttr(qf1Done)} />
            <path d="M 20 100 L 40 100" ${armAttr(qf0Done || qf1Done)} />
            <path d="M 0 250 L 20 250 L 20 300" ${armAttr(qf2Done)} />
            <path d="M 0 350 L 20 350 L 20 300" ${armAttr(qf3Done)} />
            <path d="M 20 300 L 40 300" ${armAttr(qf2Done || qf3Done)} />
          </svg>

          <!-- Column 3: 2 Semi-Finals -->
          <div class="lwc-ko-cell" style="grid-column:3;grid-row:1 / 3;">
            ${buildKoNodeCardHtml(tourn, sf[0], { tieCode: 'SF1', seedHome: 'W-QF1', seedAway: 'W-QF2' })}
          </div>
          <div class="lwc-ko-cell" style="grid-column:3;grid-row:3 / 5;">
            ${buildKoNodeCardHtml(tourn, sf[1], { tieCode: 'SF2', seedHome: 'W-QF3', seedAway: 'W-QF4' })}
          </div>

          <!-- Column 4: Orthogonal Connector Elbows SF -> Final -->
          <svg class="lwc-ko-conn" style="grid-column:4;grid-row:1 / 5;" viewBox="0 0 40 400" preserveAspectRatio="none" aria-hidden="true">
            <path d="M 0 100 L 20 100 L 20 200" ${armAttr(sf0Done)} />
            <path d="M 0 300 L 20 300 L 20 200" ${armAttr(sf1Done)} />
            <path d="M 20 200 L 40 200" ${armAttr(sf0Done && sf1Done, true)} />
          </svg>

          <!-- Column 5: World Cup Final -->
          <div class="lwc-ko-cell" style="grid-column:5;grid-row:1 / 5;">
            ${buildKoNodeCardHtml(tourn, fin, {
              tieCode: `🏆 WC #${tourn.seasonId} FINAL`,
              seedHome: 'W-SF1',
              seedAway: 'W-SF2',
              isFinal: true,
            })}
          </div>

          <!-- Column 6: Gold Trophy Stem Final -> Champion -->
          <svg class="lwc-ko-conn" style="grid-column:6;grid-row:1 / 5;" viewBox="0 0 40 400" preserveAspectRatio="none" aria-hidden="true">
            <path d="M 0 200 L 40 200" ${armAttr(finDone, true)} />
          </svg>

          <!-- Column 7: World Champion Podium / Contenders -->
          <div class="lwc-ko-cell" style="grid-column:7;grid-row:1 / 5;">
            ${col7Html}
          </div>
        </div>
      </div>
    </div>
  `;
}

function buildBracketGridHtml(tourn) {
  return buildConnectedKnockoutBracketHtml(tourn, { isHistorical: Boolean(tourn?.isCompleted) });
}

function buildChampionForecastHtml(tourn, maxRows = 16, compact = false) {
  const board = tourn?.championLeaderboard || [];
  if (!board.length) return '';
  const shown = board.slice(0, maxRows);
  const topBps = Math.max(1, board[0]?.championProbBps || 2500);
  return `
    <div class="lwc-outright-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px;">
        <h4 style="margin:0;font-size:12.5px;">🎯 Live World Cup #${tourn.seasonId} Champion Probabilities &amp; Dynamic Form</h4>
        <span class="lwc-sub mono">Stationary Bayesian ELO + xG Form + Stochastic Upset Variance</span>
      </div>
      <table class="lwc-group-tbl mono">
        <thead>
          <tr>
            <th>#</th>
            <th>Nation</th>
            ${compact ? '' : '<th>Grp</th>'}
            <th>Live ELO (Δ)</th>
            <th>Form</th>
            ${compact ? '' : '<th>Carryover</th>'}
            <th>Win Cup %</th>
          </tr>
        </thead>
        <tbody>
          ${shown
            .map((t, idx) => {
              const info = lookupTeamBrief(t.teamId);
              const barPct = Math.min(100, Math.round(((t.championProbBps || 0) * 100) / topBps));
              const carryTags = [];
              if (t.suspendedCount > 0) carryTags.push(`<span class="lwc-ban-pill">🟥${t.suspendedCount} Ban</span>`);
              if (t.fatiguePct >= 2) carryTags.push(`<span class="lwc-amber">🥵${t.fatiguePct}% Fat</span>`);
              const carryHtml = carryTags.length ? carryTags.join(' ') : '<span class="lwc-muted">Fresh</span>';
              return `
                <tr class="${idx === 0 && !t.isEliminated ? 'lwc-row-qual' : ''}" style="${t.isEliminated ? 'opacity:0.55;' : ''}">
                  <td>${idx + 1}</td>
                  <td><strong>${escapeHtml(info?.code || `T${t.teamId}`)}</strong> ${compact ? '' : escapeHtml(info?.name || '')}</td>
                  ${compact ? '' : `<td>Grp ${t.groupLetter} (P${t.played})</td>`}
                  <td>${t.liveElo || info?.worldElo || '—'} ${formatEloDeltaHtml(t.eloDelta)}</td>
                  <td>${formatFormHtml(t.formPct)}</td>
                  ${compact ? '' : `<td>${carryHtml}</td>`}
                  <td>
                    ${
                      t.isEliminated
                        ? `<span class="lwc-elim-tag">ELIMINATED</span>`
                        : `${compact ? '' : `<span class="lwc-outright-bar-wrap"><span class="lwc-outright-bar-fill" style="width:${barPct}%;"></span></span>`}<strong class="lwc-emerald">${t.championProbPct}</strong>`
                    }
                  </td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function buildSeasonGroupsGridHtml(tourn, compact = false) {
  if (!tourn || !tourn.teams?.length) return '';
  const isHist = Boolean(tourn.isCompleted);
  const cards = [];
  for (let g = 0; g < 4; g++) {
    const letter = String.fromCharCode(65 + g);
    const rows = getSortedSeasonGroup(tourn, g);
    cards.push(`
      <div class="lwc-group-card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
          <h4 style="margin:0;">Group ${letter} (Top 2 → QF)</h4>
          <span class="lwc-sub mono">Season #${tourn.seasonId}</span>
        </div>
        <table class="lwc-group-tbl mono">
          <thead>
            <tr>
              <th>Nation</th>
              ${compact ? '' : isHist ? '<th>Pot</th><th>GF-GA</th>' : '<th>ELO (Δ)</th><th>Form</th>'}
              <th>P</th>
              ${compact ? '' : '<th>W-D-L</th>'}
              <th>GD</th>
              <th>PTS</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map((t, idx) => {
                const info = lookupTeamBrief(t.teamId);
                const inTop2 = idx < 2;
                const liveElo = t.liveElo || info?.liveElo || info?.worldElo || '—';
                return `
                  <tr class="${inTop2 ? 'lwc-row-qual' : ''}">
                    <td>
                      <strong>${escapeHtml(info?.code || `T${t.teamId}`)}</strong>
                      ${compact ? '' : escapeHtml(info?.name || '')}
                      ${t.qualified ? `<span class="lwc-qual-tag">Q</span>` : inTop2 ? `<span class="lwc-qual-tag" style="opacity:0.7;">Top2</span>` : ''}
                      ${!isHist && t.suspendedCount > 0 ? `<span class="lwc-ban-pill">🟥${t.suspendedCount}</span>` : ''}
                    </td>
                    ${
                      compact
                        ? ''
                        : isHist
                        ? `<td>Pot ${t.pot || '—'}</td><td>${t.gf}-${t.ga}</td>`
                        : `<td>${liveElo} ${formatEloDeltaHtml(t.eloDelta)}</td><td>${formatFormHtml(t.formPct)}</td>`
                    }
                    <td>${t.played}</td>
                    ${compact ? '' : `<td>${t.won}-${t.drawn}-${t.lost}</td>`}
                    <td>${t.gd >= 0 ? `+${t.gd}` : t.gd}</td>
                    <td><strong>${t.pts}</strong></td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `);
  }
  return `<div class="lwc-groups-grid" style="${compact ? 'grid-template-columns:1fr;margin:0;' : ''}">${cards.join('')}</div>`;
}

function buildSeasonScheduleGridHtml(tourn) {
  if (!tourn?.fixtures?.length) {
    return `<div class="lwc-sub mono">No match schedule recorded for this edition.</div>`;
  }
  const rowsHtml = tourn.fixtures
    .map((fx) => {
      const isLive = fx.status === 1;
      const isDone = fx.status === 2;
      const hStr = formatFixtureTeamLabel(tourn, fx, true, true);
      const aStr = formatFixtureTeamLabel(tourn, fx, false, true);
      const grpNote =
        fx.stageCode === 1
          ? `Grp ${String.fromCharCode(65 + (fx.groupOrTie % 4))}`
          : fx.stageLabel;
      const rightScore =
        isLive || isDone
          ? `<strong>${fx.scoreHome} - ${fx.scoreAway}${fx.pensHome || fx.pensAway ? ` (${fx.pensHome}-${fx.pensAway}p)` : ''}</strong>`
          : `<span class="lwc-muted">vs</span>`;
      const badge = isLive
        ? `<span class="lwc-emerald">🟢 LIVE #${fx.matchId}</span>`
        : isDone
        ? `<span class="lwc-cyan">✅ FT #${fx.matchId}</span>`
        : `<span class="lwc-muted">⏳ Seq Queue</span>`;
      return `
        <div class="lwc-sched-row mono ${isLive ? 'live' : isDone ? 'done' : ''}"
          ${fx.matchId > 0 ? `data-inspect-match="${fx.matchId}"` : ''}>
          <div>
            <strong>M${fx.matchNumber}/31</strong> • <span class="lwc-muted">${escapeHtml(grpNote)}</span>
            <div style="margin-top:2px;">${escapeHtml(hStr)} ${rightScore} ${escapeHtml(aStr)}</div>
          </div>
          <div style="text-align:right;font-size:10.5px;">
            ${badge}
            <div class="lwc-muted">${escapeHtml(fx.venue?.name || 'Host Arena')}</div>
          </div>
        </div>
      `;
    })
    .join('');
  return `<div class="lwc-sched-grid">${rowsHtml}</div>`;
}

function getPastWorldCupsList() {
  const fromBundle = state.bundle?.pastWorldCups;
  if (Array.isArray(fromBundle) && fromBundle.length > 0) return fromBundle;
  const fallbackChamps = state.bundle?.tournament?.champions || [];
  return fallbackChamps
    .slice()
    .sort((a, b) => b.seasonId - a.seasonId)
    .map((ch) => ({
      seasonId: ch.seasonId,
      isCompleted: true,
      completedBlock: 0,
      finalMatchId: ch.finalMatchId,
      championTeam: ch.championTeam,
      runnerUpTeam: ch.runnerUpTeam,
      semiLoser1: ch.semiLoser1,
      semiLoser2: ch.semiLoser2,
      finalScoreHome: ch.scoreHome,
      finalScoreAway: ch.scoreAway,
      finalPensHome: ch.pensHome,
      finalPensAway: ch.pensAway,
      finalHomeTeam:
        ch.scoreHome > ch.scoreAway || (ch.scoreHome === ch.scoreAway && ch.pensHome >= ch.pensAway)
          ? ch.championTeam
          : ch.runnerUpTeam,
      finalAwayTeam:
        ch.scoreHome > ch.scoreAway || (ch.scoreHome === ch.scoreAway && ch.pensHome >= ch.pensAway)
          ? ch.runnerUpTeam
          : ch.championTeam,
      totalMatches: 31,
      totalGoals: ch.scoreHome + ch.scoreAway,
      goalsPerMatch: 0,
      shootoutCount: ch.pensHome + ch.pensAway > 0 ? 1 : 0,
      teams: [],
      fixtures: [],
      quarterFinals: [null, null, null, null],
      semiFinals: [null, null],
      finalMatch: null,
      championPath: [],
    }));
}

function buildPastWorldCupsExplorerHtml({ inModal = false } = {}) {
  const pastList = getPastWorldCupsList();
  const liveTourn = state.bundle?.tournament;

  if (!pastList.length) {
    return `
      <div class="lwc-archive-hdr">
        <div class="lwc-archive-title-wrap">
          <h2>🏛️ Past World Cups &amp; Hall of Champions</h2>
          <p class="lwc-sub">Click any completed World Cup row to open its full Tournament &amp; Knockout Bracket diagram.</p>
        </div>
      </div>
      <div class="lwc-ev-item tone-cyan mono" style="margin-top:10px;">
        <div class="lwc-ev-top">
          <span>🏆 Inaugural World Cup Season #${liveTourn?.seasonId || 1} In Progress (Match ${liveTourn?.currentMatchNumber || 1} / 31)</span>
          <span>0 Completed Editions Yet</span>
        </div>
        <div class="lwc-ev-desc">
          As soon as Match #31 (World Cup Final) finishes on Subnet 1, the Champion &amp; full 31-match Knockout Bracket are permanently indexed in <code>CF_LOG_INDEX</code> and listed right here!
        </div>
      </div>
    `;
  }

  const selSeason =
    state.selectedArchiveSeasonId === 'live' && liveTourn
      ? liveTourn
      : pastList.find((s) => s.seasonId === state.selectedArchiveSeasonId) || null;

  const rowsHtml = pastList
    .map((s) => {
      const isSel = selSeason && !selSeason.activeMatchId && selSeason.seasonId === s.seasonId;
      const cInfo = lookupTeamBrief(s.championTeam);
      const rInfo = lookupTeamBrief(s.runnerUpTeam);
      const fhInfo = lookupTeamBrief(s.finalHomeTeam);
      const faInfo = lookupTeamBrief(s.finalAwayTeam);
      const s1Info = s.semiLoser1 != null && s.semiLoser1 < 48 ? lookupTeamBrief(s.semiLoser1) : null;
      const s2Info = s.semiLoser2 != null && s.semiLoser2 < 48 ? lookupTeamBrief(s.semiLoser2) : null;
      const hasFinalPens = (s.finalPensHome || 0) + (s.finalPensAway || 0) > 0;
      const finalScoreStr = `${fhInfo?.code || ''} ${s.finalScoreHome} – ${s.finalScoreAway} ${faInfo?.code || ''}`;
      const dramaParts = [`${s.totalMatches || 31} Matches`];
      if (s.totalGoals > 0) {
        dramaParts.push(`${s.totalGoals} Goals${s.goalsPerMatch ? ` (${s.goalsPerMatch}/gm)` : ''}`);
      }
      if (s.shootoutCount > 0) {
        dramaParts.push(`🎯 ${s.shootoutCount} Shootout${s.shootoutCount > 1 ? 's' : ''}`);
      }
      if (s.completedBlock > 0) {
        dramaParts.push(`Blk #${s.completedBlock.toLocaleString('en-US')}`);
      }

      return `
        <tr class="lwc-archive-row ${isSel ? 'selected' : ''}" data-select-archive-season="${s.seasonId}">
          <td>
            <span class="lwc-edition-pill">🏆 World Cup #${s.seasonId}</span>
          </td>
          <td>
            <div class="lwc-team-inline">
              ${renderMiniCrestHtml(s.championTeam)}
              <div>
                <strong class="lwc-emerald" style="font-size:13px;">👑 ${escapeHtml(cInfo?.name || `Nation #${s.championTeam}`)}</strong>
                ${cInfo?.coachName ? `<div class="lwc-sub" style="font-size:10.4px;margin:0;">Coach ${escapeHtml(cInfo.coachName)}</div>` : ''}
              </div>
            </div>
          </td>
          <td>
            <span class="lwc-score-pill">
              ${escapeHtml(finalScoreStr)}
              ${hasFinalPens ? `<span class="lwc-ko-pen-tag">(${s.finalPensHome}-${s.finalPensAway}p)</span>` : ''}
            </span>
          </td>
          <td>
            <div class="lwc-team-inline">
              ${renderMiniCrestHtml(s.runnerUpTeam)}
              <span>🥈 ${escapeHtml(rInfo?.name || `Nation #${s.runnerUpTeam}`)}</span>
            </div>
          </td>
          <td>
            <span class="lwc-muted">
              ${s1Info ? `${escapeHtml(s1Info.code)} ${escapeHtml(s1Info.name)}` : '—'}${s2Info ? ` • ${escapeHtml(s2Info.code)} ${escapeHtml(s2Info.name)}` : ''}
            </span>
          </td>
          <td class="lwc-muted" style="font-size:11.2px;">
            ${escapeHtml(dramaParts.join(' • '))}
          </td>
          <td style="text-align:right;">
            <span class="lwc-view-bracket-pill">
              ${isSel ? '🌳 Bracket Open ▾' : '🌳 View Bracket →'}
            </span>
          </td>
        </tr>
      `;
    })
    .join('');

  let drawerHtml = '';
  if (selSeason) {
    const isLiveSel = state.selectedArchiveSeasonId === 'live';
    const subView = state.archiveSubView || 'bracket';
    let bodyContent = '';
    if (subView === 'groups' && selSeason.teams?.length) {
      bodyContent = `
        <div class="lwc-sub mono" style="margin-bottom:8px;">
          WORLD CUP #${selSeason.seasonId} — GROUP STAGE STANDINGS (TOP 2 FROM EACH GROUP ADVANCED TO QUARTER-FINALS)
        </div>
        ${buildSeasonGroupsGridHtml(selSeason, false)}
      `;
    } else if (subView === 'matches' && selSeason.fixtures?.length) {
      bodyContent = `
        <div class="lwc-sub mono" style="margin-bottom:8px;">
          WORLD CUP #${selSeason.seasonId} — ALL 31 SEQUENTIAL TOURNAMENT MATCHES (CLICK ANY MATCH TO LOAD PITCH / SUMMARY)
        </div>
        ${buildSeasonScheduleGridHtml(selSeason)}
      `;
    } else {
      bodyContent = buildConnectedKnockoutBracketHtml(selSeason, { isHistorical: !isLiveSel });
    }

    const cBannerInfo = !isLiveSel ? lookupTeamBrief(selSeason.championTeam) : null;
    drawerHtml = `
      <div class="lwc-ko-drawer" data-archive-drawer="${selSeason.seasonId}">
        <div class="lwc-ko-drawer-top mono">
          <div class="lwc-ko-drawer-title">
            <span class="lwc-edition-pill ${isLiveSel ? 'live' : ''}">
              ${isLiveSel ? `🟢 Live World Cup #${selSeason.seasonId}` : `🏆 World Cup #${selSeason.seasonId} Bracket`}
            </span>
            <h3>
              ${
                isLiveSel
                  ? `In-Progress Knockout Bracket (Match ${selSeason.currentMatchNumber}/31)`
                  : `Champion: ${escapeHtml(cBannerInfo?.code || '')} ${escapeHtml(cBannerInfo?.name || '')} • Official Knockout Bracket`
              }
            </h3>
            <span class="lwc-sub">🔍 Click any match card to inspect on the 2D Pitch &amp; Box Score</span>
          </div>
          <div class="lwc-ko-subtabs">
            <button type="button" class="lwc-mini-tab ${subView === 'bracket' ? 'active' : ''}" data-archive-subview="bracket">
              🌳 Knockout Bracket
            </button>
            ${
              selSeason.teams?.length
                ? `<button type="button" class="lwc-mini-tab ${subView === 'groups' ? 'active' : ''}" data-archive-subview="groups">
                    📊 Groups A–D (16)
                  </button>`
                : ''
            }
            ${
              selSeason.fixtures?.length
                ? `<button type="button" class="lwc-mini-tab ${subView === 'matches' ? 'active' : ''}" data-archive-subview="matches">
                    📅 All 31 Matches
                  </button>`
                : ''
            }
            <button type="button" class="lwc-mini-tab" data-close-archive-drawer="1" title="Collapse bracket diagram">
              ✕ Hide
            </button>
          </div>
        </div>
        ${bodyContent}
      </div>
    `;
  }

  return `
    ${
      inModal
        ? ''
        : `<div class="lwc-archive-hdr">
            <div class="lwc-archive-title-wrap">
              <h2>🏛️ Past World Cups &amp; Winners — Click Any Row for Knockout Bracket</h2>
              <p class="lwc-sub">
                Reconstructed directly from indexed <code>WorldCupCompleted</code> &amp; <code>MatchFinalized</code> HFS event logs (<code>CF_LOG_INDEX</code>) with zero unbounded contract state.
              </p>
            </div>
            <div class="lwc-archive-kpis mono">
              <span class="lwc-pill">🏆 Completed Cups: <strong>${pastList.length}</strong></span>
              ${
                liveTourn?.seasonId
                  ? `<button type="button" class="lwc-chip-btn mono ${state.selectedArchiveSeasonId === 'live' ? 'lwc-emerald' : ''}" data-select-archive-season="live">
                      🟢 ${state.selectedArchiveSeasonId === 'live' ? 'Viewing' : 'Preview'} Live Cup #${liveTourn.seasonId} (M${liveTourn.currentMatchNumber}/31)
                    </button>`
                  : ''
              }
            </div>
          </div>`
    }

    <div class="lwc-archive-tbl-wrap">
      <table class="lwc-archive-tbl mono">
        <thead>
          <tr>
            <th>World Cup</th>
            <th>🏆 Winner (Champion)</th>
            <th>Final Score</th>
            <th>🥈 Runner-Up</th>
            <th>🏅 Semi-Finalists</th>
            <th>Tournament Telemetry</th>
            <th style="text-align:right;">Knockout Bracket</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>

    ${
      !selSeason
        ? `<div class="lwc-sub mono" style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
            <span>👆 Click any Past World Cup row above to display its full <strong>Quarter-Finals → Semi-Finals → World Cup Final → Champion</strong> Knockout Bracket diagram.</span>
          </div>`
        : ''
    }

    ${drawerHtml}
  `;
}

function wirePastWorldCupsClicks(container) {
  if (!container) return;
  container.querySelectorAll('[data-select-archive-season]').forEach((el) => {
    el.addEventListener('click', () => {
      const raw = el.getAttribute('data-select-archive-season');
      const nextVal = raw === 'live' ? 'live' : Number(raw || 0);
      if (!nextVal) return;
      if (state.selectedArchiveSeasonId === nextVal) {
        state.selectedArchiveSeasonId = null;
      } else {
        state.selectedArchiveSeasonId = nextVal;
        state.archiveSubView = 'bracket';
      }
      renderPastWorldCupsSection();
      if (document.getElementById('modalGroups')?.style.display === 'flex') {
        renderGroupsModal();
      }
    });
  });

  container.querySelectorAll('[data-archive-subview]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.archiveSubView = btn.getAttribute('data-archive-subview') || 'bracket';
      renderPastWorldCupsSection();
      if (document.getElementById('modalGroups')?.style.display === 'flex') {
        renderGroupsModal();
      }
    });
  });

  container.querySelector('[data-close-archive-drawer]')?.addEventListener('click', () => {
    state.selectedArchiveSeasonId = null;
    renderPastWorldCupsSection();
    if (document.getElementById('modalGroups')?.style.display === 'flex') {
      renderGroupsModal();
    }
  });

  wireInspectMatchClicks(container);
}

function renderPastWorldCupsSection() {
  const sec = document.getElementById('pastWorldCupsSection');
  const pastList = getPastWorldCupsList();
  const jumpBtn = document.getElementById('btnJumpPastCups');
  if (jumpBtn) {
    jumpBtn.textContent =
      pastList.length > 0
        ? `🏛️ Past World Cups (${pastList.length}) ↓`
        : '🏛️ Past World Cups ↓';
  }
  if (!sec) return;
  sec.innerHTML = buildPastWorldCupsExplorerHtml({ inModal: false });
  wirePastWorldCupsClicks(sec);
}

function wireInspectMatchClicks(container) {
  if (!container) return;
  container.querySelectorAll('[data-inspect-match]').forEach((el) => {
    el.addEventListener('click', () => {
      inspectMatchById(Number(el.dataset.inspectMatch));
    });
  });
}

function renderCupSidebarTab() {
  const pane = document.getElementById('tabPaneCup');
  const tourn = state.bundle?.tournament;
  if (!pane) return;
  if (!tourn || tourn.seasonId === 0) {
    pane.innerHTML = `<div class="lwc-sub mono">Loading World Cup tournament bracket…</div>`;
    return;
  }

  const qf = tourn.quarterFinals;
  const sf = tourn.semiFinals;
  const fin = tourn.finalMatch;
  const pastList = getPastWorldCupsList();

  const pastMiniHtml = pastList.length
    ? `
      <div class="lwc-sub mono" style="margin-top:2px;">🏛️ PAST WORLD CUPS (CLICK FOR BRACKET)</div>
      <div style="display:flex;flex-direction:column;gap:5px;">
        ${pastList
          .slice(0, 5)
          .map((s) => {
            const cInf = lookupTeamBrief(s.championTeam);
            const rInf = lookupTeamBrief(s.runnerUpTeam);
            return `
              <div class="lwc-tie-card is-final clickable mono" data-sidebar-past-season="${s.seasonId}">
                <div class="lwc-tie-hdr">
                  <strong>🏆 World Cup #${s.seasonId}</strong>
                  <span class="lwc-cyan">🌳 Bracket →</span>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                  <span class="lwc-emerald" style="font-weight:800;">👑 ${escapeHtml(cInf?.code || '')} ${escapeHtml(cInf?.name || '')}</span>
                  <span><strong>${s.finalScoreHome}–${s.finalScoreAway}</strong> vs ${escapeHtml(rInf?.code || '')}</span>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `
    : '';

  pane.innerHTML = `
    <div class="lwc-cup-sidebar-scroll">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
        <strong class="mono" style="font-size:12px;">🏆 Season #${tourn.seasonId} • M${tourn.currentMatchNumber}/31</strong>
        <button type="button" id="btnSidebarOpenFullHub" class="lwc-btn lwc-btn-cyan" style="padding:3px 8px;font-size:11px;">
          Full Bracket &amp; Past Cups ↗
        </button>
      </div>
      ${pastMiniHtml}
      ${buildChampionForecastHtml(tourn, 6, true)}
      <div class="lwc-sub mono">LIVE KNOCKOUT TREE (CLICK LIVE/FT TO WATCH)</div>
      ${buildTieCardHtml(tourn, fin, '🏆 World Cup Final (M31)', true)}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        ${buildTieCardHtml(tourn, sf[0], 'SF1 (M29)')}
        ${buildTieCardHtml(tourn, sf[1], 'SF2 (M30)')}
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        ${buildTieCardHtml(tourn, qf[0], 'QF1 1A-2B')}
        ${buildTieCardHtml(tourn, qf[1], 'QF2 1C-2D')}
        ${buildTieCardHtml(tourn, qf[2], 'QF3 1B-2A')}
        ${buildTieCardHtml(tourn, qf[3], 'QF4 1D-2C')}
      </div>
      <div class="lwc-sub mono" style="margin-top:4px;">LIVE GROUPS A–D (16 DRAWN NATIONS)</div>
      ${buildSeasonGroupsGridHtml(tourn, true)}
    </div>
  `;

  pane.querySelector('#btnSidebarOpenFullHub')?.addEventListener('click', async () => {
    document.getElementById('modalGroups').style.display = 'flex';
    await renderGroupsModal();
  });
  pane.querySelectorAll('[data-sidebar-past-season]').forEach((card) => {
    card.addEventListener('click', () => {
      const sId = Number(card.getAttribute('data-sidebar-past-season') || 0);
      if (sId > 0) {
        state.selectedArchiveSeasonId = sId;
        state.archiveSubView = 'bracket';
        renderPastWorldCupsSection();
        document.getElementById('pastWorldCupsSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });
  wireInspectMatchClicks(pane);
}

async function renderGroupsModal() {
  await ensureAllRostersLoaded();
  const tourn = state.bundle?.tournament;
  const titleEl = document.getElementById('lblHubModalTitle');
  if (titleEl && tourn?.seasonId) {
    titleEl.textContent = `🏆 Lexi World Cup Season #${tourn.seasonId} — Match ${tourn.currentMatchNumber}/31 (${tourn.currentStageLabel})`;
  }

  document.querySelectorAll('#hubModalTabs [data-hub-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.hubTab === state.hubModalTab);
  });

  const gridEl = document.getElementById('groupsTablesGrid');
  if (!gridEl) return;

  if (!tourn || tourn.seasonId === 0) {
    gridEl.innerHTML = `<div class="lwc-sub mono">Awaiting Season #1 tournament state…</div>`;
    return;
  }

  if (state.hubModalTab === 'overview') {
    gridEl.innerHTML = `
      <div>
        ${buildChampionForecastHtml(tourn, 8, false)}
      </div>
      <div>
        <div class="lwc-sub mono" style="margin-bottom:6px;">KNOCKOUT STAGE BRACKET (QUARTER-FINALS → SEMI-FINALS → WORLD CUP FINAL)</div>
        ${buildBracketGridHtml(tourn)}
      </div>
      <div>
        <div class="lwc-sub mono" style="margin-bottom:6px;">SEASON #${tourn.seasonId} GROUP STAGE STANDINGS &amp; LIVE CROSS-MATCH ELO / FORM (TOP 2 ADVANCE TO QF)</div>
        ${buildSeasonGroupsGridHtml(tourn, false)}
      </div>
    `;
    wireInspectMatchClicks(gridEl);
    return;
  }

  if (state.hubModalTab === 'forecast') {
    gridEl.innerHTML = `
      <div class="lwc-ev-item tone-cyan mono" style="margin-bottom:8px;">
        <div class="lwc-ev-top">
          <span>📈 Stationary Ornstein-Uhlenbeck ELO + xG Form + Stochastic Upset Variance (v2.2)</span>
          <span>Zero Long-Run Rating Drift</span>
        </div>
        <div class="lwc-ev-desc">
          Defending World Cup champions carry positive earned momentum into the new season while <strong>Ornstein-Uhlenbeck mean reversion (55% pull toward baseline + generational cycle noise)</strong> prevents multi-season rating runaway. Inside every match, shared tactical rhythm shocks, individual player sharpness variance, weather, Gumbel-Max action sampling, VAR, red cards, and shootouts ensure favourites can organically stumble—updating subsequent match and champion probabilities immediately!
        </div>
      </div>
      ${buildChampionForecastHtml(tourn, 16, false)}
    `;
    return;
  }

  if (state.hubModalTab === 'schedule') {
    gridEl.innerHTML = `
      <div class="lwc-sub mono">STRICT SEQUENTIAL EXECUTION: MATCHES #1 → #31 NEVER RUN IN PARALLEL (CLICK ANY LIVE/FT MATCH TO INSPECT)</div>
      ${buildSeasonScheduleGridHtml(tourn)}
    `;
    wireInspectMatchClicks(gridEl);
    return;
  }

  if (state.hubModalTab === 'champions') {
    gridEl.innerHTML = buildPastWorldCupsExplorerHtml({ inModal: true });
    wirePastWorldCupsClicks(gridEl);
    return;
  }

  // `pool48`: Show all 48 Global Pool Nations sorted by Live ELO into Pots 1–4
  const activeSet = new Set(tourn.teams.map((t) => t.teamId));
  const sortedByElo = state.allRosters
    .slice()
    .sort((a, b) => (b.liveElo || b.worldElo) - (a.liveElo || a.worldElo) || a.id - b.id);
  const potCards = [0, 1, 2, 3].map((potIdx) => {
    const slice = sortedByElo.slice(potIdx * 12, (potIdx + 1) * 12);
    return `
      <div class="lwc-group-card">
        <h4>Live ELO Seeding Pot ${potIdx + 1} (4 Drawn / Season)</h4>
        <table class="lwc-group-tbl mono">
          <thead>
            <tr><th>Nation</th><th>Live ELO (Δ)</th><th>Form</th><th>Academy / Fog</th><th>Season #${tourn.seasonId}</th></tr>
          </thead>
          <tbody>
            ${slice
              .map((r) => {
                const inCup = activeSet.has(r.id);
                return `
                  <tr class="${inCup ? 'lwc-row-qual' : ''}">
                    <td><strong>${escapeHtml(r.code)}</strong> ${escapeHtml(r.name)}</td>
                    <td>${r.liveElo || r.worldElo} ${formatEloDeltaHtml(r.eloDelta)}</td>
                    <td>${formatFormHtml(r.formPct)}</td>
                    <td>Gen #${r.generationSeq || 1}${r.wonderkidCount ? ` • ⭐${r.wonderkidCount}` : ''}${r.unscoutedCount ? ` • 🔭${r.unscoutedCount}` : ''}</td>
                    <td>${inCup ? '<span class="lwc-qual-tag">DRAWN</span>' : '<span class="lwc-muted">Pool</span>'}</td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  });
  gridEl.innerHTML = `<div class="lwc-groups-grid">${potCards.join('')}</div>`;
}

// ─── Peer-to-Peer Back & Lay Odds Exchange + Pending Orders & Positions ─────

function formatDecimalOdds(priceBps) {
  const px = Math.max(100, Math.min(9900, Math.round(Number(priceBps || 5000))));
  const d = LOT_PAYOUT_UNITS / px;
  if (d >= 10) return d.toFixed(1);
  return d.toFixed(2);
}

function formatLadderLots(totalLots) {
  const n = Math.max(0, Math.floor(Number(totalLots || 0)));
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k u`;
  return `${n}u`;
}

function getMatchEventLegs(ms, b, fc) {
  if (!ms || !lwcClient.contractAddr || typeof computeWorldCupMarketEventId !== 'function') {
    return { legs: [], selectedLeg: null };
  }
  const hName = b?.homeRoster?.name || 'Home';
  const aName = b?.awayRoster?.name || 'Away';
  const hCode = b?.homeRoster?.code || 'HOM';
  const aCode = b?.awayRoster?.code || 'AWY';
  const clamp = (bps) => Math.max(200, Math.min(9700, Math.round(Number(bps || 3333))));

  const legs = [
    {
      leg: LWC_MARKET_LEGS.HOME_WIN_90,
      group: 'match',
      eventId: computeWorldCupMarketEventId(lwcClient.contractAddr, ms.matchId, LWC_MARKET_LEGS.HOME_WIN_90),
      shortTitle: hName,
      codeTitle: `${hCode} 90m`,
      fullTitle: `${hName} (90m)`,
      fallbackProbBps: clamp(fc?.pHomeWin90Bps),
      toneClass: 'lwc-cyan',
    },
    {
      leg: LWC_MARKET_LEGS.DRAW_90,
      group: 'match',
      eventId: computeWorldCupMarketEventId(lwcClient.contractAddr, ms.matchId, LWC_MARKET_LEGS.DRAW_90),
      shortTitle: 'The Draw',
      codeTitle: 'Draw 90m',
      fullTitle: 'The Draw (90m)',
      fallbackProbBps: clamp(fc?.pDraw90Bps),
      toneClass: 'lwc-amber',
    },
    {
      leg: LWC_MARKET_LEGS.AWAY_WIN_90,
      group: 'match',
      eventId: computeWorldCupMarketEventId(lwcClient.contractAddr, ms.matchId, LWC_MARKET_LEGS.AWAY_WIN_90),
      shortTitle: aName,
      codeTitle: `${aCode} 90m`,
      fullTitle: `${aName} (90m)`,
      fallbackProbBps: clamp(fc?.pAwayWin90Bps),
      toneClass: 'lwc-rose',
    },
    {
      leg: LWC_MARKET_LEGS.OVER_25_90,
      group: 'goals',
      eventId: computeWorldCupMarketEventId(lwcClient.contractAddr, ms.matchId, LWC_MARKET_LEGS.OVER_25_90),
      shortTitle: 'Over 2.5 Goals',
      codeTitle: '3+ Goals',
      fullTitle: 'Over 2.5 Goals (3+)',
      fallbackProbBps: clamp(fc?.pOver25Bps),
      toneClass: 'lwc-emerald',
    },
  ];
  if (ms.isKnockout) {
    legs.push({
      leg: LWC_MARKET_LEGS.HOME_ADVANCE,
      group: 'goals',
      eventId: computeWorldCupMarketEventId(lwcClient.contractAddr, ms.matchId, LWC_MARKET_LEGS.HOME_ADVANCE),
      shortTitle: `${hCode} To Advance`,
      codeTitle: `🏆 ${hCode} Adv`,
      fullTitle: `${hName} To Advance`,
      fallbackProbBps: clamp(fc?.pHomeAdvanceBps),
      toneClass: 'lwc-cyan',
    });
  } else if (state.selectedExLeg === LWC_MARKET_LEGS.HOME_ADVANCE) {
    state.selectedExLeg = LWC_MARKET_LEGS.HOME_WIN_90;
  }

  const selectedLeg = legs.find((x) => x.leg === state.selectedExLeg) || legs[0] || null;
  return { legs, selectedLeg };
}

function getLwcTicketPriceBps() {
  if (state.exactClickedPriceBps >= 100 && state.exactClickedPriceBps <= 9900) {
    return state.exactClickedPriceBps;
  }
  const oddsVal = Number(document.getElementById('inpLwcExOdds')?.value || 2.0);
  if (!Number.isFinite(oddsVal) || oddsVal < 1.0101 || oddsVal > 100) return 0;
  const px = Math.round(LOT_PAYOUT_UNITS / oddsVal);
  return px >= 100 && px <= 9900 ? px : 0;
}

function getSnapshotForEvent(eventId) {
  if (!eventId || !state.exSlice) return null;
  const norm = String(eventId).toLowerCase();
  if (state.exSlice.snapshotsByEventId instanceof Map) {
    const found = state.exSlice.snapshotsByEventId.get(norm);
    if (found) return found;
  }
  if (state.exSlice.selectedMarket?.eventId === norm) {
    return state.exSlice.snapshot || null;
  }
  return null;
}

function renderLwcExchangeOrderPreview() {
  const b = state.bundle;
  const ms = b?.match;
  const fc = b?.liveForecast;
  const prevEl = document.getElementById('lwcExOrderPreview');
  const submitEl = document.getElementById('btnSubmitLwcExchangeOrder');
  const slipBox = document.getElementById('lwcExchangeTicketBox');
  const sidePill = document.getElementById('lblSlipSidePill');
  const runnerNameEl = document.getElementById('lblSlipRunnerName');
  if (!prevEl || !submitEl || !ms) return;

  const { selectedLeg } = getMatchEventLegs(ms, b, fc);
  const listedMkt = selectedLeg
    ? state.exSlice?.marketsByEventId?.get(selectedLeg.eventId) || null
    : null;
  const isBack = state.exSide === BET_SIDE.BID;

  if (slipBox) {
    slipBox.classList.toggle('is-back', isBack);
    slipBox.classList.toggle('is-lay', !isBack);
  }
  if (sidePill) {
    sidePill.textContent = isBack ? 'BACK' : 'LAY';
    sidePill.className = `lwc-bf-side-pill ${isBack ? 'back' : 'lay'}`;
  }
  if (runnerNameEl) {
    runnerNameEl.textContent = selectedLeg?.fullTitle || 'Match Winner';
  }
  document.getElementById('btnLwcSideBid')?.classList.toggle('active-back', isBack);
  document.getElementById('btnLwcSideAsk')?.classList.toggle('active-lay', !isBack);

  const retCapEl = document.getElementById('lblLwcExRetCaption');
  if (retCapEl) {
    retCapEl.textContent = isBack ? 'Back Odds (Decimal)' : 'Lay Odds (Decimal)';
  }

  const priceBps = getLwcTicketPriceBps();
  const units = Math.max(
    1,
    Math.min(50000, Math.floor(Number(document.getElementById('inpLwcExUnits')?.value || 50)))
  );

  if (!priceBps) {
    prevEl.innerHTML = `<span class="lwc-rose">Enter Decimal Odds between 1.02 and 99.00</span>`;
    submitEl.disabled = true;
    return;
  }

  const oddsDisp = formatDecimalOdds(priceBps);
  const pos = (state.exSlice?.portfolio?.positions || []).find(
    (p) => p.eventId === selectedLeg?.eventId
  );
  const availClose = isBack ? pos?.shortLots || 0 : pos?.longLots || 0;
  const closeUnits = Math.min(units, availClose);
  const openUnits = units - closeUnits;

  const marketOpen =
    listedMkt &&
    listedMkt.status === BET_MARKET_STATUS.ACTIVE &&
    ms.phase !== MATCH_PHASE.FINISHED;

  if (isBack) {
    const stakeUnits = openUnits * priceBps;
    const profitUnits = openUnits * (LOT_PAYOUT_UNITS - priceBps);
    prevEl.innerHTML = `
      <div class="lwc-ex-prev-row">
        <span>Stake (Escrow): <strong>${escapeHtml(formatEventPusdUnits(stakeUnits))}</strong></span>
        <span>Odds: <strong class="lwc-cyan">${oddsDisp}x (${(priceBps / 100).toFixed(1)}%)</strong></span>
      </div>
      <div class="lwc-ex-prev-row">
        <span>Profit if Wins: <strong class="lwc-emerald">+${escapeHtml(formatEventPusdUnits(profitUnits))}</strong></span>
        <span>Payout: <strong>${escapeHtml(formatEventPusdUnits(openUnits * LOT_PAYOUT_UNITS))}</strong></span>
      </div>
      ${
        closeUnits > 0
          ? `<div class="lwc-ex-prev-row lwc-cyan"><span>⚡ Offsets ${closeUnits}u existing Lay liability (0 extra PUSD)</span></div>`
          : ''
      }
    `;
    submitEl.className = 'lwc-btn lwc-bf-confirm-btn is-back mono';
    if (state.busy) {
      submitEl.disabled = true;
      submitEl.textContent = '⏳ Confirming Order on Subnet 1…';
    } else if (!listedMkt) {
      submitEl.disabled = true;
      submitEl.textContent = '⏳ Listing Match Market (~1–2 Blks)…';
    } else if (listedMkt.cbHalted || fc?.isDangerState) {
      submitEl.disabled = true;
      submitEl.textContent = `🚨 Suspended (${listedMkt.cbReasonLabel || 'Match Shock'})`;
    } else if (!marketOpen) {
      submitEl.disabled = true;
      submitEl.textContent = '🏁 Market Closed — Next Match Soon';
    } else {
      submitEl.disabled = false;
      submitEl.textContent =
        closeUnits === units
          ? `✓ Confirm Close (${closeUnits}u Lay @ ${oddsDisp})`
          : `✓ Confirm Back (${units}u @ ${oddsDisp} • ${formatEventPusdUnits(stakeUnits)})`;
    }
  } else {
    const liabUnits = openUnits * (LOT_PAYOUT_UNITS - priceBps);
    const profitUnits = openUnits * priceBps;
    prevEl.innerHTML = `
      <div class="lwc-ex-prev-row">
        <span>Liability (Escrow): <strong>${escapeHtml(formatEventPusdUnits(liabUnits))}</strong></span>
        <span>Lay Odds: <strong class="lwc-rose">${oddsDisp}x (${(priceBps / 100).toFixed(1)}%)</strong></span>
      </div>
      <div class="lwc-ex-prev-row">
        <span>Win if Loses: <strong class="lwc-emerald">+${escapeHtml(formatEventPusdUnits(profitUnits))}</strong></span>
        <span>Backer Stake: <strong>${escapeHtml(formatEventPusdUnits(profitUnits))}</strong></span>
      </div>
      ${
        closeUnits > 0
          ? `<div class="lwc-ex-prev-row lwc-cyan"><span>⚡ Offsets ${closeUnits}u existing Back position (0 extra PUSD)</span></div>`
          : ''
      }
    `;
    submitEl.className = 'lwc-btn lwc-bf-confirm-btn is-lay mono';
    if (state.busy) {
      submitEl.disabled = true;
      submitEl.textContent = '⏳ Confirming Order on Subnet 1…';
    } else if (!listedMkt) {
      submitEl.disabled = true;
      submitEl.textContent = '⏳ Listing Match Market (~1–2 Blks)…';
    } else if (listedMkt.cbHalted || fc?.isDangerState) {
      submitEl.disabled = true;
      submitEl.textContent = `🚨 Suspended (${listedMkt.cbReasonLabel || 'Match Shock'})`;
    } else if (!marketOpen) {
      submitEl.disabled = true;
      submitEl.textContent = '🏁 Market Closed — Next Match Soon';
    } else {
      submitEl.disabled = false;
      submitEl.textContent =
        closeUnits === units
          ? `✓ Confirm Cash Out (${closeUnits}u Back @ ${oddsDisp})`
          : `✓ Confirm Lay (${units}u @ ${oddsDisp} • Liab ${formatEventPusdUnits(liabUnits)})`;
    }
  }
}

function renderOddsLadderSectionHtml(title, runnerLegs, posByEv) {
  if (!runnerLegs.length) return '';
  const rowsHtml = runnerLegs
    .map((opt) => {
      const mkt = state.exSlice?.marketsByEventId?.get(opt.eventId) || null;
      const snap = getSnapshotForEvent(opt.eventId);
      const asks = snap?.asks || []; // Resting NO asks -> Backers cross these! asks[0] = Best Back
      const bids = snap?.bids || []; // Resting YES bids -> Layers cross these! bids[0] = Best Lay
      const fairPx = Math.max(150, Math.min(9800, mkt?.oracleProbBps || opt.fallbackProbBps || 5000));
      const fairOdds = formatDecimalOdds(fairPx);

      const pos = posByEv.get(opt.eventId);
      let subText = `Fair ${fairOdds}x (${(fairPx / 100).toFixed(0)}%)`;
      if (pos && (pos.longLots > 0 || pos.shortLots > 0)) {
        const tags = [];
        if (pos.longLots > 0) tags.push(`+${pos.longLots}u Back`);
        if (pos.shortLots > 0) tags.push(`-${pos.shortLots}u Lay`);
        subText = tags.join(' · ');
      }

      // 3 Back cells: [asks[2], asks[1], asks[0] (Best Back)]
      const backLevels = [asks[2] || null, asks[1] || null, asks[0] || null];
      const backCellsHtml = backLevels
        .map((lvl, idx) => {
          const hasDepth = Boolean(lvl && lvl.totalLots > 0);
          const isBest = idx === 2;
          const cellKey = `${opt.leg}:back:${idx}`;
          const isSel = state.selectedCellKey === cellKey;
          const targetPx = hasDepth ? lvl.priceBps : fairPx;
          const targetQty = hasDepth ? lvl.totalLots : 50;
          const cls = [
            'lwc-bf-cell',
            isBest ? 'best-back' : 'back-depth',
            !hasDepth ? 'is-empty' : '',
            isSel ? 'is-selected' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return `
            <button
              type="button"
              class="${cls}"
              data-bf-leg="${opt.leg}"
              data-bf-side="back"
              data-bf-px="${targetPx}"
              data-bf-qty="${targetQty}"
              data-bf-cell="${cellKey}"
              title="${
                hasDepth
                  ? `Click to Back ${escapeHtml(opt.shortTitle)} @ ${formatDecimalOdds(lvl.priceBps)} (${lvl.totalLots}u aggregated across ${lvl.orderCount || 1} order(s))`
                  : `0u resting at Back depth ${3 - idx} — click to post Back quote @ ${fairOdds}`
              }"
            >
              <span class="bf-odds mono">${hasDepth ? formatDecimalOdds(lvl.priceBps) : '—'}</span>
              <span class="bf-qty mono">${hasDepth ? formatLadderLots(lvl.totalLots) : ''}</span>
            </button>
          `;
        })
        .join('');

      // 3 Lay cells: [bids[0] (Best Lay), bids[1], bids[2]]
      const layLevels = [bids[0] || null, bids[1] || null, bids[2] || null];
      const layCellsHtml = layLevels
        .map((lvl, idx) => {
          const hasDepth = Boolean(lvl && lvl.totalLots > 0);
          const isBest = idx === 0;
          const cellKey = `${opt.leg}:lay:${idx}`;
          const isSel = state.selectedCellKey === cellKey;
          const targetPx = hasDepth ? lvl.priceBps : fairPx;
          const targetQty = hasDepth ? lvl.totalLots : 50;
          const cls = [
            'lwc-bf-cell',
            isBest ? 'best-lay' : 'lay-depth',
            !hasDepth ? 'is-empty' : '',
            isSel ? 'is-selected' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return `
            <button
              type="button"
              class="${cls}"
              data-bf-leg="${opt.leg}"
              data-bf-side="lay"
              data-bf-px="${targetPx}"
              data-bf-qty="${targetQty}"
              data-bf-cell="${cellKey}"
              title="${
                hasDepth
                  ? `Click to Lay ${escapeHtml(opt.shortTitle)} @ ${formatDecimalOdds(lvl.priceBps)} (${lvl.totalLots}u aggregated across ${lvl.orderCount || 1} order(s))`
                  : `0u resting at Lay depth ${idx + 1} — click to post Lay offer @ ${fairOdds}`
              }"
            >
              <span class="bf-odds mono">${hasDepth ? formatDecimalOdds(lvl.priceBps) : '—'}</span>
              <span class="bf-qty mono">${hasDepth ? formatLadderLots(lvl.totalLots) : ''}</span>
            </button>
          `;
        })
        .join('');

      const isRunnerActive = state.selectedExLeg === opt.leg;
      return `
        <div class="lwc-bf-row ${isRunnerActive ? 'active-runner' : ''}">
          <div class="lwc-bf-runner">
            <span class="lwc-bf-runner-name">${escapeHtml(opt.shortTitle)}</span>
            <span class="lwc-bf-runner-sub mono">${escapeHtml(subText)}</span>
          </div>
          ${backCellsHtml}
          ${layCellsHtml}
        </div>
      `;
    })
    .join('');

  return `
    <div class="lwc-bf-section">
      <div class="lwc-bf-hdr mono">
        <span class="lwc-bf-hdr-title">${escapeHtml(title)}</span>
        <span class="lwc-bf-hdr-back">Back</span>
        <span class="lwc-bf-hdr-lay">Lay</span>
      </div>
      ${rowsHtml}
    </div>
  `;
}

function renderLeftExchangePanel() {
  const b = state.bundle;
  const ms = b?.match;
  const fc = b?.liveForecast;
  if (!b || !ms) return;

  const { legs, selectedLeg } = getMatchEventLegs(ms, b, fc);
  const legByEv = new Map(legs.map((l) => [l.eventId, l]));

  const openOrders = state.exSlice?.portfolio?.openOrders || [];
  const activePositions = (state.exSlice?.portfolio?.positions || []).filter(
    (p) => p.longLots + p.reservedLongLots + p.shortLots + p.reservedShortLots > 0
  );

  // Sync Left Panel Tab Buttons & Counts
  const pendBadge = document.getElementById('badgePendingCnt');
  const posBadge = document.getElementById('badgePositionsCnt');
  if (pendBadge) {
    pendBadge.textContent = String(openOrders.length);
    pendBadge.classList.toggle('has-items', openOrders.length > 0);
  }
  if (posBadge) {
    posBadge.textContent = String(activePositions.length);
    posBadge.classList.toggle('has-items', activePositions.length > 0);
  }

  document.querySelectorAll('.lwc-left-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.leftTab === state.leftTab);
  });
  const exPane = document.getElementById('leftPaneExchange');
  const pendPane = document.getElementById('leftPanePending');
  const posPane = document.getElementById('leftPanePositions');
  if (exPane) exPane.style.display = state.leftTab === 'exchange' ? 'block' : 'none';
  if (pendPane) pendPane.style.display = state.leftTab === 'pending' ? 'block' : 'none';
  if (posPane) posPane.style.display = state.leftTab === 'positions' ? 'block' : 'none';

  // 1. Compact PUSD Balance & Circuit Breaker Header
  const hdrEl = document.getElementById('lwcExBalanceHeader');
  const selMktHdr = selectedLeg
    ? state.exSlice?.marketsByEventId?.get(selectedLeg.eventId) || null
    : null;
  const exBalUnits = state.exSlice?.portfolio?.walletBalanceUnits || 0;
  const cbHaltedNow = Boolean(selMktHdr?.cbHalted || fc?.isDangerState);
  if (hdrEl) {
    hdrEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px;">
        <strong style="font-size:13.2px;">🎯 P2P Betting Exchange</strong>
        <span class="lwc-badge mono" title="Shared hps_sdk::circuit_breaker engine: suspends matching on Goal, Red Card &amp; Penalty">${cbHaltedNow ? '🚨 SUSPENDED' : '🛡️ Shock-Guard'}</span>
      </div>
      ${
        cbHaltedNow
          ? `<div class="lwc-ev-item tone-red mono" style="margin-bottom:6px;padding:6px 8px;font-size:10.4px;">
              <strong>🚨 SUSPENDED:</strong> ${escapeHtml(selMktHdr?.cbReasonLabel || 'Match Shock')} — non-persistent quotes refunded; cancels open.
            </div>`
          : ''
      }
      <div class="lwc-pusd-bal-bar mono">
        <div>
          <div style="font-size:9.6px;color:var(--lwc-muted);">Available Exchange Balance</div>
          <div class="lwc-pusd-bal-val" id="lblLivePusdBalance">${escapeHtml(formatEventPusdUnits(exBalUnits))}</div>
        </div>
        <button type="button" id="btnLwcExFaucet" class="lwc-pusd-faucet-btn mono" ${state.busy ? 'disabled' : ''}>
          💧 +500 PUSD
        </button>
      </div>
    `;

    hdrEl.querySelector('#btnLwcExFaucet')?.addEventListener('click', async () => {
      if (state.busy || !bxClient) return;
      state.busy = true;
      renderLeftExchangePanel();
      try {
        showBanner('⏳ Claiming <strong>+500.00 PUSD</strong> into your Identity Exchange balance…');
        await bxClient.ensureStaticConfig();
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.claimDemoBankroll()
        );
        window.dispatchEvent(new CustomEvent('slx:pusd-updated', { detail: { source: 'lwc-exchange-faucet' } }));
        await refreshAll();
        showBanner('✅ Credited <strong>+500.00 PUSD</strong> to your Exchange balance!', 'ok');
      } catch (err) {
        showBanner(`❌ PUSD faucet error: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
        renderLeftExchangePanel();
      }
    });
  }

  // 2. Render 3-Back x 3-Lay Odds Ladder (`#lwcOddsLadderGrid`)
  const bfGridEl = document.getElementById('lwcOddsLadderGrid');
  const posByEv = new Map(activePositions.map((p) => [p.eventId, p]));
  if (bfGridEl) {
    const matchLegs = legs.filter((l) => l.group === 'match');
    const goalLegs = legs.filter((l) => l.group === 'goals');
    bfGridEl.innerHTML =
      renderOddsLadderSectionHtml('Match Odds (90m)', matchLegs, posByEv) +
      renderOddsLadderSectionHtml(ms.isKnockout ? 'Goals & Knockout' : 'Total Goals (90m)', goalLegs, posByEv);
  }

  // Seed initial odds on match/leg switch if user hasn't clicked a specific cell yet
  const snapSel = selectedLeg ? getSnapshotForEvent(selectedLeg.eventId) : null;
  const listedMkt = selectedLeg
    ? state.exSlice?.marketsByEventId?.get(selectedLeg.eventId) || null
    : null;
  const nextSeedKey = `${ms.matchId}:${selectedLeg?.leg || ''}:${state.exSide}`;
  const oddsInp = document.getElementById('inpLwcExOdds');
  if (oddsInp && state.exSeedKey !== nextSeedKey && document.activeElement !== oddsInp && !state.exactClickedPriceBps) {
    state.exSeedKey = nextSeedKey;
    const summary = snapSel?.summary || listedMkt;
    const refPx =
      state.exSide === BET_SIDE.BID
        ? summary?.bestAskBps || summary?.oracleProbBps || selectedLeg?.fallbackProbBps || 4500
        : summary?.bestBidBps || summary?.oracleProbBps || selectedLeg?.fallbackProbBps || 4500;
    const clampedPx = Math.max(150, Math.min(9800, refPx));
    oddsInp.value = (LOT_PAYOUT_UNITS / clampedPx).toFixed(2);
  }

  const chkKeepEl = document.getElementById('chkLwcKeepInPlay');
  const lblShockEl = document.getElementById('lblLwcShockGuardMode');
  if (chkKeepEl) {
    chkKeepEl.checked = Boolean(state.keepInPlay);
    chkKeepEl.closest('.lwc-shock-guard-row')?.classList.toggle('keep-active', Boolean(state.keepInPlay));
  }
  if (lblShockEl) {
    lblShockEl.textContent = state.keepInPlay
      ? '📌 Keep-In-Play ON (Persist Across Goal / Red / Pen)'
      : '🛡️ Auto-Cancel Unmatched Quote on Goal / Red / Pen';
  }

  renderLwcExchangeOrderPreview();

  // 3. Render Tab 2: Pending / Unmatched Orders (`#lwcPendingOrdersList`)
  const pendEl = document.getElementById('lwcPendingOrdersList');
  if (pendEl) {
    if (!openOrders.length) {
      pendEl.innerHTML = `
        <div class="lwc-ev-item" style="border-left-color:var(--lwc-home);">
          <div class="lwc-ev-top"><span>No Pending / Unmatched Orders</span></div>
          <div class="lwc-ev-desc">Click any <strong>Back</strong> or <strong>Lay</strong> cell in the Exchange tab to autofill price &amp; quantity and place an order.</div>
        </div>
      `;
    } else {
      const totalEscrow = openOrders.reduce((s, o) => s + Number(o.escrowedUnits || 0), 0);
      pendEl.innerHTML = `
        <div class="lwc-sub" style="display:flex;justify-content:space-between;align-items:center;">
          <span>${openOrders.length} Active Unmatched Order${openOrders.length === 1 ? '' : 's'}</span>
          <strong>Escrow: ${escapeHtml(formatEventPusdUnits(totalEscrow))}</strong>
        </div>
        ${openOrders
          .map((o) => {
            const legInfo = legByEv.get(o.eventId);
            const lbl = legInfo ? legInfo.fullTitle : `Match Event ${o.eventId.slice(0, 8)}…`;
            const isBack = o.side === BET_SIDE.BID;
            const odds = formatDecimalOdds(o.priceBps);
            const filledLots = Math.max(0, Number(o.origLots || o.remLots) - Number(o.remLots || 0));
            const guardTag = o.keepInPlay ? '📌 Keep-In-Play' : '🛡️ Shock-Guard';
            return `
              <div class="lwc-order-card ${isBack ? 'side-back' : 'side-lay'}">
                <div>
                  <div>
                    <span class="lwc-bf-side-pill ${isBack ? 'back' : 'lay'}">${isBack ? 'BACK' : 'LAY'}</span>
                    <strong style="margin-left:5px;">${escapeHtml(lbl)}</strong>
                  </div>
                  <div class="lwc-sub" style="margin-top:3px;">
                    <strong>${o.remLots}u</strong> open${filledLots > 0 ? ` (${filledLots}u matched)` : ''} @ <strong>${odds}x</strong> • Escrow ${escapeHtml(formatEventPusdUnits(o.escrowedUnits))}
                  </div>
                  <div class="lwc-sub" style="font-size:10px;">
                    Order #${o.orderId} • ${o.status === BET_ORDER_STATUS.PENDING ? 'Pending Batch' : 'Resting on Book'} • ${guardTag}
                  </div>
                </div>
                <button type="button" class="lwc-chip-btn mono" data-lwc-cancel-order="${o.orderId}" ${state.busy ? 'disabled' : ''}>
                  ✕ Cancel
                </button>
              </div>
            `;
          })
          .join('')}
      `;
    }
  }

  // 4. Render Tab 3: Current Matched Positions (`#lwcCurrentPositionsList`)
  const posEl = document.getElementById('lwcCurrentPositionsList');
  if (posEl) {
    if (!activePositions.length) {
      posEl.innerHTML = `
        <div class="lwc-ev-item" style="border-left-color:var(--lwc-emerald);">
          <div class="lwc-ev-top"><span>No Active Matched Positions</span></div>
          <div class="lwc-ev-desc">Matched <strong>Back</strong> and <strong>Lay</strong> contracts appear here with live exposure, max payout, and 1-click Cash Out.</div>
        </div>
      `;
    } else {
      const cards = [];
      for (const p of activePositions) {
        const legInfo = legByEv.get(p.eventId);
        const lbl = legInfo ? legInfo.fullTitle : `Match Event ${p.eventId.slice(0, 8)}…`;
        if (p.longLots > 0 || p.reservedLongLots > 0) {
          const totU = p.longLots + p.reservedLongLots;
          cards.push(`
            <div class="lwc-order-card side-back">
              <div>
                <div>
                  <span class="lwc-bf-side-pill back">BACK</span>
                  <strong style="margin-left:5px;">${escapeHtml(lbl)}</strong>
                </div>
                <div class="lwc-sub" style="margin-top:3px;">
                  <strong>${totU}u</strong> matched${p.reservedLongLots ? ` (${p.reservedLongLots}u closing)` : ''} • Stake <strong>${escapeHtml(formatEventPusdUnits(p.longCostUnits))}</strong>
                </div>
                <div class="lwc-sub lwc-emerald" style="font-size:10.3px;">
                  Payout if Wins: ${escapeHtml(formatEventPusdUnits(totU * LOT_PAYOUT_UNITS))}
                </div>
              </div>
              <div>
                ${
                  p.marketStatus === BET_MARKET_STATUS.ACTIVE && p.longLots > 0
                    ? `<button type="button" class="lwc-chip-btn mono" data-lwc-exit-yes="${p.eventId}" data-lwc-exit-units="${p.longLots}" ${state.busy ? 'disabled' : ''}>⚡ Cash Out</button>`
                    : `<span class="lwc-muted">${p.marketStatus === BET_MARKET_STATUS.SETTLED ? 'Settled' : 'Closing'}</span>`
                }
              </div>
            </div>
          `);
        }
        if (p.shortLots > 0 || p.reservedShortLots > 0) {
          const totU = p.shortLots + p.reservedShortLots;
          cards.push(`
            <div class="lwc-order-card side-lay">
              <div>
                <div>
                  <span class="lwc-bf-side-pill lay">LAY</span>
                  <strong style="margin-left:5px;">${escapeHtml(lbl)}</strong>
                </div>
                <div class="lwc-sub" style="margin-top:3px;">
                  <strong>${totU}u</strong> matched${p.reservedShortLots ? ` (${p.reservedShortLots}u closing)` : ''} • Liability <strong>${escapeHtml(formatEventPusdUnits(p.shortLiabUnits))}</strong>
                </div>
                <div class="lwc-sub lwc-emerald" style="font-size:10.3px;">
                  Return if Loses: ${escapeHtml(formatEventPusdUnits(totU * LOT_PAYOUT_UNITS))}
                </div>
              </div>
              <div>
                ${
                  p.marketStatus === BET_MARKET_STATUS.ACTIVE && p.shortLots > 0
                    ? `<button type="button" class="lwc-chip-btn mono" data-lwc-exit-no="${p.eventId}" data-lwc-exit-units="${p.shortLots}" ${state.busy ? 'disabled' : ''}>🛡️ Close Lay</button>`
                    : `<span class="lwc-muted">${p.marketStatus === BET_MARKET_STATUS.SETTLED ? 'Settled' : 'Closing'}</span>`
                }
              </div>
            </div>
          `);
        }
      }
      posEl.innerHTML = cards.join('');
    }
  }
}

// ─── Refresh & Event Wiring ──────────────────────────────────────────────────

async function refreshAll() {
  try {
    const reqId = state.autoFollowLatest ? 0 : state.selectedMatchId;
    const myEoa = wallet.keypair?.address || '';
    const myIdAddr = wallet.getIdentityRecord()?.identityAddr || '';
    const bundle = await lwcClient.fetchLiveBundle(reqId, myEoa, myIdAddr);
    if (!bundle) return;
    state.bundle = bundle;
    if (state.autoFollowLatest && bundle.latestMatchId > 0) {
      state.selectedMatchId = bundle.latestMatchId;
    }
    if (bxClient && bundle.match && lwcClient.contractAddr) {
      const { legs, selectedLeg } = getMatchEventLegs(
        bundle.match,
        bundle,
        bundle.liveForecast
      );
      if (legs.length) {
        state.exSlice = await bxClient
          .fetchMatchExchangeSlice({
            eventIds: legs.map((l) => l.eventId),
            selectedEventId: selectedLeg?.eventId || legs[0].eventId,
            myIdentityAddr: myIdAddr,
          })
          .catch(() => state.exSlice);
      }
    }

    renderTournamentRibbon();
    renderScorebug();
    renderLeftExchangePanel();
    renderPitchSvg();
    renderSelectedPlayerInspector();
    renderRightTabs();
    renderPastWorldCupsSection();
    if (document.getElementById('modalGroups')?.style.display === 'flex') {
      renderGroupsModal();
    }
  } catch (err) {
    console.warn('[LexiWorldCup] refresh warning:', err);
  }
}

function wireEvents() {
  // Pitch toggles
  for (const id of ['chkDefLines', 'chkFormationLinks', 'chkPlayerNames']) {
    document.getElementById(id)?.addEventListener('change', () => renderPitchSvg());
  }

  document.getElementById('btnReturnLiveMatch')?.addEventListener('click', () => {
    state.autoFollowLatest = true;
    state.selectedMatchId = state.bundle?.latestMatchId || 0;
    refreshAll();
  });

  // Match selector
  document.getElementById('selActiveMatch')?.addEventListener('change', (e) => {
    const picked = Number(e.target.value);
    state.selectedMatchId = picked;
    state.autoFollowLatest = picked === (state.bundle?.latestMatchId || picked);
    state.exactClickedPriceBps = 0;
    state.selectedCellKey = '';
    refreshAll();
  });

  // Left column tabs (`Back & Lay` | `Pending` | `Positions`)
  document.querySelectorAll('.lwc-left-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.leftTab = btn.dataset.leftTab || 'exchange';
      renderLeftExchangePanel();
    });
  });

  // Right column tabs (`Stats` | `Coach AI` | `Feed` | `XI & 48`)
  document.querySelectorAll('.lwc-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.rightTab = btn.dataset.tab || 'stats';
      renderRightTabs();
    });
  });

  // Tournament Hub modal tabs
  document.querySelectorAll('#hubModalTabs [data-hub-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.hubModalTab = btn.dataset.hubTab;
      renderGroupsModal();
    });
  });

  document.getElementById('btnLineupHome')?.addEventListener('click', () => {
    state.lineupSide = 0;
    renderRightTabs();
  });
  document.getElementById('btnLineupAway')?.addEventListener('click', () => {
    state.lineupSide = 1;
    renderRightTabs();
  });
  document.getElementById('btnLineupSquads')?.addEventListener('click', () => {
    state.lineupSide = 2;
    renderRightTabs();
  });
  document.getElementById('selExplorerNation')?.addEventListener('change', () => renderSquadExplorer());

  // Modal openers & closers
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const el = document.getElementById(btn.dataset.close);
      if (el) el.style.display = 'none';
    });
  });

  document.getElementById('btnOpenKickoffModal')?.addEventListener('click', async () => {
    await ensureAllRostersLoaded();
    document.getElementById('modalKickoff').style.display = 'flex';
  });

  document.getElementById('btnOpenMismatchLab')?.addEventListener('click', async () => {
    document.getElementById('modalMismatchLab').style.display = 'flex';
    await renderMismatchLab();
  });

  document.getElementById('btnOpenGroupsModal')?.addEventListener('click', async () => {
    document.getElementById('modalGroups').style.display = 'flex';
    await renderGroupsModal();
  });

  // Kickoff presets
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.preset;
      if (p === 'bra-mar') {
        document.getElementById('inpKoHome').value = '8';
        document.getElementById('inpKoAway').value = '9';
        document.getElementById('inpKoVenue').value = '5';
        document.getElementById('inpKoMode').value = 'group';
      } else if (p === 'fra-arg') {
        document.getElementById('inpKoHome').value = '32';
        document.getElementById('inpKoAway').value = '36';
        document.getElementById('inpKoVenue').value = '0';
        document.getElementById('inpKoMode').value = 'knockout';
      } else if (p === 'esp-ger') {
        document.getElementById('inpKoHome').value = '28';
        document.getElementById('inpKoAway').value = '16';
        document.getElementById('inpKoVenue').value = '8';
        document.getElementById('inpKoMode').value = 'knockout';
      }
    });
  });

  // Submit New Match Kickoff
  document.getElementById('btnSubmitKickoff')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    clearBanner();
    try {
      const homeTeam = Number(document.getElementById('inpKoHome').value);
      const awayTeam = Number(document.getElementById('inpKoAway').value);
      const venueId = Number(document.getElementById('inpKoVenue').value);
      const isKnockout = document.getElementById('inpKoMode').value === 'knockout';

      showBanner('⏳ Submitting <code>startExhibitionMatch</code> (strict sequential mode — never 2 matches in parallel)…');
      const prevMatchId = state.bundle?.latestMatchId || 0;
      await lwcClient.startExhibitionMatch(wallet, { homeTeam, awayTeam, venueId, isKnockout });
      document.getElementById('modalKickoff').style.display = 'none';
      state.autoFollowLatest = true;
      await refreshAll();
      if (state.bundle?.tournament?.hasQueuedCustom && state.bundle?.latestMatchId === prevMatchId) {
        showBanner(
          `✅ Queued in 1-Slot Sequential Buffer! Active Match #${prevMatchId} finishes uninterrupted (0 parallel matches), then your Exhibition kicks off automatically before the World Cup resumes.`,
          'ok'
        );
      } else {
        showBanner('✅ Match kicked off on Subnet 1! Consensus validators are stepping 60 match-seconds per block.', 'ok');
      }
    } catch (err) {
      showBanner(`❌ Failed to queue/start match: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  // Role-Mismatch Lab controls
  document.getElementById('selLabHomeTeam')?.addEventListener('change', () => {
    state.labXi = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    state.labSwapSlot = null;
    renderMismatchLab();
  });

  document.getElementById('btnResetLabNatural')?.addEventListener('click', () => {
    state.labXi = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    state.labSwapSlot = null;
    renderMismatchLab();
  });

  document.getElementById('btnPresetRonalduCb')?.addEventListener('click', () => {
    document.getElementById('selLabHomeTeam').value = '40'; // Portugal
    document.getElementById('selLabAwayTeam').value = '28'; // Spain
    state.labHomeTeam = 40;
    state.labAwayTeam = 28;
    state.labXi = [0, 1, 2, 10, 4, 5, 6, 7, 8, 9, 3];
    state.labSwapSlot = null;
    renderMismatchLab();
  });

  document.getElementById('btnLaunchCustomMatch')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    clearBanner();
    try {
      const homeTeam = Number(document.getElementById('selLabHomeTeam').value);
      const awayTeam = Number(document.getElementById('selLabAwayTeam').value);
      const venueId = Number(document.getElementById('selLabVenue').value);
      const naturalAway = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      const prevMatchId = state.bundle?.latestMatchId || 0;

      showBanner('⏳ Submitting Custom Role-Mismatch Lineup (strict sequential mode — 0 parallel matches)…');
      await lwcClient.startCustomLineupMatch(wallet, {
        homeTeam,
        awayTeam,
        venueId,
        isKnockout: false,
        homeXi: state.labXi,
        awayXi: naturalAway,
      });
      document.getElementById('modalMismatchLab').style.display = 'none';
      state.autoFollowLatest = true;
      state.selectedPlayer = { side: 0, slotIdx: 3 };
      await refreshAll();
      if (state.bundle?.tournament?.hasQueuedCustom && state.bundle?.latestMatchId === prevMatchId) {
        showBanner(
          `✅ Custom Role-Mismatch Lineup Queued Next! Active Match #${prevMatchId} finishes first (0 parallel matches), then your custom match kicks off automatically at Full-Time!`,
          'ok'
        );
      } else {
        showBanner('✅ Custom Lineup Match live! Inspect RCB Slot #4 on the pitch to watch the 35% Role-Mismatch telemetry live!', 'ok');
      }
    } catch (err) {
      showBanner(`❌ Failed to launch custom match: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  // Back & Lay Slip Side, Odds & Quantity Controls
  document.getElementById('btnLwcSideBid')?.addEventListener('click', () => {
    state.exSide = BET_SIDE.BID;
    state.exactClickedPriceBps = 0;
    state.selectedCellKey = '';
    renderLeftExchangePanel();
  });
  document.getElementById('btnLwcSideAsk')?.addEventListener('click', () => {
    state.exSide = BET_SIDE.ASK;
    state.exactClickedPriceBps = 0;
    state.selectedCellKey = '';
    renderLeftExchangePanel();
  });
  document.getElementById('chkLwcKeepInPlay')?.addEventListener('change', (ev) => {
    state.keepInPlay = Boolean(ev.target.checked);
    renderLeftExchangePanel();
  });

  document.getElementById('inpLwcExOdds')?.addEventListener('input', () => {
    state.exactClickedPriceBps = 0;
    state.selectedCellKey = '';
    renderLwcExchangeOrderPreview();
  });
  document.getElementById('inpLwcExUnits')?.addEventListener('input', () => {
    renderLwcExchangeOrderPreview();
  });

  document.querySelectorAll('[data-lwc-ex-units]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const inp = document.getElementById('inpLwcExUnits');
      if (inp) {
        inp.value = String(btn.getAttribute('data-lwc-ex-units') || '50');
        renderLwcExchangeOrderPreview();
      }
    });
  });

  document.querySelectorAll('[data-lwc-ex-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.getAttribute('data-lwc-ex-act');
      const b = state.bundle;
      const { selectedLeg } = getMatchEventLegs(b?.match, b, b?.liveForecast);
      if (!selectedLeg) return;
      const listedMkt = state.exSlice?.marketsByEventId?.get(selectedLeg.eventId);
      const snap = getSnapshotForEvent(selectedLeg.eventId);
      const summary = snap?.summary || listedMkt;
      let targetPx = summary?.oracleProbBps || selectedLeg.fallbackProbBps || 4500;
      let fullQty = null;
      if (act === 'best') {
        if (state.exSide === BET_SIDE.BID && snap?.asks?.length) {
          targetPx = snap.asks[0].priceBps;
          fullQty = snap.asks[0].totalLots;
        } else if (state.exSide === BET_SIDE.ASK && snap?.bids?.length) {
          targetPx = snap.bids[0].priceBps;
          fullQty = snap.bids[0].totalLots;
        }
      }
      const clampedPx = Math.max(150, Math.min(9800, targetPx));
      state.exactClickedPriceBps = clampedPx;
      const oddsInp = document.getElementById('inpLwcExOdds');
      if (oddsInp) oddsInp.value = (LOT_PAYOUT_UNITS / clampedPx).toFixed(2);
      if (fullQty != null) {
        const unitsInp = document.getElementById('inpLwcExUnits');
        if (unitsInp) unitsInp.value = String(fullQty);
      }
      renderLeftExchangePanel();
    });
  });

  document.getElementById('btnSubmitLwcExchangeOrder')?.addEventListener('click', async () => {
    if (state.busy || !bxClient || !state.bundle?.match) return;
    const b = state.bundle;
    const { selectedLeg } = getMatchEventLegs(b.match, b, b.liveForecast);
    const listedMkt = selectedLeg
      ? state.exSlice?.marketsByEventId?.get(selectedLeg.eventId)
      : null;
    if (!listedMkt) return;

    const priceBps = getLwcTicketPriceBps();
    const units = Math.max(
      1,
      Math.min(50000, Math.floor(Number(document.getElementById('inpLwcExUnits')?.value || 50)))
    );
    if (!priceBps) return;

    state.busy = true;
    renderLeftExchangePanel();
    clearBanner();
    try {
      await bxClient.ensureStaticConfig();
      const pos = (state.exSlice?.portfolio?.positions || []).find(
        (p) => p.eventId === listedMkt.eventId
      );
      const availClose = state.exSide === BET_SIDE.BID ? pos?.shortLots || 0 : pos?.longLots || 0;
      const openUnits = Math.max(0, units - Math.min(units, availClose));
      const neededUnits =
        openUnits * (state.exSide === BET_SIDE.BID ? priceBps : LOT_PAYOUT_UNITS - priceBps);
      const curBal = state.exSlice?.portfolio?.walletBalanceUnits || 0;

      const keepInPlay = Boolean(document.getElementById('chkLwcKeepInPlay')?.checked);
      let innerHex;
      if (typeof BettingExchangeAbi.placeBidWithFlags === 'function' && keepInPlay) {
        innerHex =
          state.exSide === BET_SIDE.BID
            ? BettingExchangeAbi.placeBidWithFlags(listedMkt.eventId, priceBps, units, true)
            : BettingExchangeAbi.placeAskWithFlags(listedMkt.eventId, priceBps, units, true);
      } else if (typeof BettingExchangeAbi.placeBid === 'function') {
        innerHex =
          state.exSide === BET_SIDE.BID
            ? BettingExchangeAbi.placeBid(listedMkt.eventId, priceBps, units)
            : BettingExchangeAbi.placeAsk(listedMkt.eventId, priceBps, units);
      } else {
        const retBps = Math.max(200, Math.round(((LOT_PAYOUT_UNITS - priceBps) * 10_000) / priceBps));
        innerHex =
          state.exSide === BET_SIDE.BID
            ? BettingExchangeAbi.placeBidByReturn(listedMkt.eventId, retBps, units)
            : BettingExchangeAbi.placeAskByReturn(listedMkt.eventId, retBps, units);
      }

      const extraOrderTargets = [listedMkt.oracleAddr, lwcClient.contractAddr].filter(Boolean);
      const calls = [];
      if (neededUnits > curBal && neededUnits <= 5_000_000) {
        calls.push({
          target: bxClient.exchangeAddr,
          data: BettingExchangeAbi.claimDemoBankroll(),
          fnLabel: 'claimDemoBankroll()',
        });
      }
      calls.push({
        target: bxClient.exchangeAddr,
        data: innerHex,
        extraTargets: extraOrderTargets,
        fnLabel: state.exSide === BET_SIDE.BID ? 'placeBid()' : 'placeAsk()',
      });

      const oddsDisp = formatDecimalOdds(priceBps);
      showBanner(
        calls.length > 1
          ? `⏳ Auto-claiming +500.00 PUSD &amp; submitting <strong>${state.exSide === BET_SIDE.BID ? 'BACK' : 'LAY'}</strong> (${units}u @ ${oddsDisp}x) in 1 atomic call…`
          : `⏳ Submitting <strong>${state.exSide === BET_SIDE.BID ? 'BACK' : 'LAY'}</strong> (${units}u @ ${oddsDisp}x • ${keepInPlay ? '📌 Keep-In-Play' : '🛡️ Shock-Guard'}) on <strong>${escapeHtml(selectedLeg.fullTitle)}</strong>…`
      );
      await bxClient.executeBatchViaIdentity(wallet, calls, {
        extraTargets: extraOrderTargets,
        fnLabel:
          calls.length > 1
            ? `claimBankrollAnd${state.exSide === BET_SIDE.BID ? 'PlaceBid' : 'PlaceAsk'}()`
            : state.exSide === BET_SIDE.BID
              ? 'placeBid()'
              : 'placeAsk()',
      });
      window.dispatchEvent(new CustomEvent('slx:pusd-updated', { detail: { source: 'lwc-exchange-order' } }));
      await refreshAll();
      showBanner(
        `✅ Confirmed <strong>${state.exSide === BET_SIDE.BID ? 'BACK' : 'LAY'}</strong> (${units}u @ ${oddsDisp}x) on <strong>${escapeHtml(selectedLeg.fullTitle)}</strong>!`,
        'ok'
      );
    } catch (err) {
      showBanner(`❌ Exchange order error: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      state.busy = false;
      renderLeftExchangePanel();
    }
  });

  // Delegated clicks inside `#lwcExchangePane` (Back/Lay cells, Cash Out, Cancel Order)
  document.getElementById('lwcExchangePane')?.addEventListener('click', async (ev) => {
    const bfCell = ev.target.closest('[data-bf-leg]');
    if (bfCell) {
      const leg = bfCell.getAttribute('data-bf-leg') || LWC_MARKET_LEGS.HOME_WIN_90;
      const sideStr = bfCell.getAttribute('data-bf-side') || 'back';
      const px = Math.max(100, Math.min(9900, Number(bfCell.getAttribute('data-bf-px') || 5000)));
      const qty = Math.max(1, Math.min(50000, Math.floor(Number(bfCell.getAttribute('data-bf-qty') || 50))));
      state.selectedExLeg = leg;
      state.exSide = sideStr === 'back' ? BET_SIDE.BID : BET_SIDE.ASK;
      state.exactClickedPriceBps = px;
      state.selectedCellKey = bfCell.getAttribute('data-bf-cell') || '';
      const oddsInp = document.getElementById('inpLwcExOdds');
      const unitsInp = document.getElementById('inpLwcExUnits');
      if (oddsInp) oddsInp.value = (LOT_PAYOUT_UNITS / px).toFixed(2);
      if (unitsInp) unitsInp.value = String(qty);
      renderLeftExchangePanel();
      return;
    }

    const exitYesBtn = ev.target.closest('[data-lwc-exit-yes]');
    if (exitYesBtn && !state.busy && bxClient) {
      const eid = exitYesBtn.getAttribute('data-lwc-exit-yes');
      const units = Number(exitYesBtn.getAttribute('data-lwc-exit-units') || 1);
      const mkt = state.exSlice?.marketsByEventId?.get(eid);
      const targetPx = Math.max(100, mkt?.bestBidBps || mkt?.oracleProbBps || 5000);
      state.busy = true;
      renderLeftExchangePanel();
      try {
        await bxClient.ensureStaticConfig();
        showBanner(`⏳ Cashing out ${units}u Back position…`);
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.sellBoughtWager(eid, targetPx, units),
          { extraTargets: mkt?.oracleAddr ? [mkt.oracleAddr] : [] }
        );
        await refreshAll();
        showBanner(`✅ Listed ${units}u Back position for cash out!`, 'ok');
      } catch (err) {
        showBanner(`❌ Cash-out error: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
        renderLeftExchangePanel();
      }
      return;
    }

    const exitNoBtn = ev.target.closest('[data-lwc-exit-no]');
    if (exitNoBtn && !state.busy && bxClient) {
      const eid = exitNoBtn.getAttribute('data-lwc-exit-no');
      const units = Number(exitNoBtn.getAttribute('data-lwc-exit-units') || 1);
      const mkt = state.exSlice?.marketsByEventId?.get(eid);
      const targetPx = Math.min(9900, mkt?.bestAskBps || mkt?.oracleProbBps || 5000);
      state.busy = true;
      renderLeftExchangePanel();
      try {
        await bxClient.ensureStaticConfig();
        showBanner(`⏳ Closing ${units}u Lay liability…`);
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.closeShortLiability(eid, targetPx, units),
          { extraTargets: mkt?.oracleAddr ? [mkt.oracleAddr] : [] }
        );
        await refreshAll();
        showBanner(`✅ Listed ${units}u Lay liability for closeout!`, 'ok');
      } catch (err) {
        showBanner(`❌ Close Lay error: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
        renderLeftExchangePanel();
      }
      return;
    }

    const cancelBtn = ev.target.closest('[data-lwc-cancel-order]');
    if (cancelBtn && !state.busy && bxClient) {
      const oid = Number(cancelBtn.getAttribute('data-lwc-cancel-order') || 0);
      if (!oid) return;
      state.busy = true;
      renderLeftExchangePanel();
      try {
        await bxClient.ensureStaticConfig();
        showBanner(`⏳ Cancelling Order #${oid} &amp; returning escrowed PUSD…`);
        await bxClient.executeViaIdentity(
          wallet,
          bxClient.exchangeAddr,
          BettingExchangeAbi.cancelOrder(oid)
        );
        await refreshAll();
        showBanner(`✅ Cancelled Order #${oid} and returned escrowed PUSD!`, 'ok');
      } catch (err) {
        showBanner(`❌ Cancel error: ${escapeHtml(err.message || err)}`, 'err');
      } finally {
        state.busy = false;
        renderLeftExchangePanel();
      }
    }
  });

  window.addEventListener('slx:pusd-updated', () => {
    refreshAll();
  });

  document.getElementById('btnStepIdleTournament')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      showBanner('⏳ Checking / stepping sequential World Cup engine via <code>stepTournamentIfIdle()</code>…');
      await lwcClient.stepTournamentIfIdle(wallet);
      state.autoFollowLatest = true;
      await refreshAll();
      const ms = state.bundle?.match;
      showBanner(
        ms && ms.phase !== MATCH_PHASE.FINISHED
          ? `✅ Sequential Engine Active: Match #${ms.matchId} (${ms.phaseLabel} • ${ms.clockFormatted}) stepping 1 VRF window/block!`
          : '✅ Next sequential World Cup match kicked off on Subnet 1!',
        'ok'
      );
    } catch (err) {
      showBanner(`❌ Tournament step error: ${escapeHtml(err.message || err)}`, 'err');
    } finally {
      btn.disabled = false;
    }
  });
}

async function boot() {
  mountSlxUnifiedHeader({
    mountId: 'slxUnifiedHeaderMount',
    appSlug: 'lexi-world-cup',
    appTitle: '⚽ Lexi World Cup — Stochastic Multi-Model Pitch & P2P Odds Exchange',
    wallet,
    onRpcChange: (nextUrl) => {
      rpcUrl = nextUrl;
      if (bxClient) bxClient.staticCfg = null;
      refreshAll();
    },
    onWalletSwitch: () => {
      refreshAll();
    },
  });

  wireEvents();
  await Promise.all([
    lwcClient.ensureResolved(),
    bxClient ? bxClient.ensureStaticConfig().catch(() => null) : Promise.resolve(null),
  ]);
  await refreshAll();
  // Warm 48 rosters in background for instant dropdowns & explorer
  ensureAllRostersLoaded().catch(() => {});

  // Real-time event-driven subscription on LexiWorldCup, WorldCupPaperPool & P2P Event Exchange
  const watchAddrs = [lwcClient.contractAddr, lwcClient.pusdPoolAddr, bxClient?.exchangeAddr].filter(Boolean);
  const watchTopics = [
    LEXI_WORLD_CUP_TOPICS.MatchStarted,
    LEXI_WORLD_CUP_TOPICS.MatchWindowStepped,
    LEXI_WORLD_CUP_TOPICS.MatchFinalized,
    LEXI_WORLD_CUP_TOPICS.WorldCupCompleted,
    BETTING_EXCHANGE_TOPICS.MARKET_LISTED,
    BETTING_EXCHANGE_TOPICS.ORDER_PLACED,
    BETTING_EXCHANGE_TOPICS.ORDER_CANCELLED,
    BETTING_EXCHANGE_TOPICS.MARKET_MATCHED,
    BETTING_EXCHANGE_TOPICS.PAYOUT_CLAIMED,
    BETTING_EXCHANGE_TOPICS.ORACLE_PROB_UPDATED,
  ].filter(Boolean);

  if (watchAddrs.length) {
    slxWatchChainApp({
      rpcUrl: () => rpcUrl,
      addresses: watchAddrs,
      topics: [watchTopics],
      onRefresh: () => refreshAll(),
      fallbackPollMs: 3500,
    });
  }
}

boot();
