/**
 * SuperOracle — 21-Domain BFT Data Sources, Categories & Live Line-Item Explorer
 * (`app-sources/super-oracle/app.js`, SuperLexicon HFS)
 *
 * Visualizes:
 *  1. Every integrated External Data Source (45+ scientific, market, aviation, macro, energy,
 *     transit & commercial banking providers).
 *  2. Every Category inside each Data Source.
 *  3. Specific Data Line Items & Live BFT Consensus Values (including unpacked 64-bit covariate
 *     sub-line-items, per-agency BFT slot values, `keccak256` HTTP payload provenance hashes,
 *     and 32-step chronological history sparklines).
 */

import {
  shortAddr,
  SlxWalletManager,
  getDefaultNodeWsUrl,
  slxWatchChainApp,
} from '@superlexicon/sdk';
import { mountSlxUnifiedHeader } from '@superlexicon/sdk/ui';

const {
  SUPER_ORACLE_SCHEMAS,
  SUPER_ORACLE_CONNECTORS,
  SuperOracleClient,
  deriveSuperOracleFeedId,
} =
  globalThis.__SLX_BUNDLE_SDK_SUPER_ORACLE__ ||
  globalThis.__SLX_HOST_MODULES__?.['@superlexicon/sdk/super-oracle'] ||
  globalThis.__SLX_HOST_MODULES__?.['@superlexicon/sdk'] ||
  {};

let rpcUrl = getDefaultNodeWsUrl();
const wallet = new SlxWalletManager();
const soClient = new SuperOracleClient({ rpcUrlFn: () => rpcUrl });
if (typeof window !== 'undefined') {
  window.__SLX_WALLET__ = wallet;
}

// ============================================================================
// 15 PUBLIC CONNECTOR DOMAINS + ENTERPRISE BANKING METADATA
// ============================================================================

const DOMAIN_META = {
  8: {
    id: 8,
    code: 'EQUITIES_YAHOO',
    emoji: '📈',
    pillar: 'markets',
    title: 'Global Equities, Benchmark Indices & Commodities',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'Synthetic Equities · Gold/Oil RWAs · Portfolio NAV',
    sources: [
      'Yahoo Finance v8 (query1)',
      'CNBC Real-Time Quote',
      'Yahoo Finance v8 (query2)',
    ],
    slotSources: ['YAHOO-Q1', 'CNBC-QUOTE', 'YAHOO-Q2', 'CNBC-QUOTE', 'YAHOO-Q1'],
  },
  9: {
    id: 9,
    code: 'AVIATION_FLIGHTS',
    emoji: '✈️',
    pillar: 'mobility',
    title: 'Live Flight Arrivals, Departures & Airport Operations',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'Parametric Flight Delay Cover · Air-Cargo SLA Escrow',
    sources: [
      'adsb.lol ADS-B',
      'opendata.adsb.fi',
      'OpenSky Network',
      'ICAO AviationWeather METAR',
      'FAA NAS Airport Status',
    ],
    slotSources: ['ADSB-LOL + METAR', 'ADSB-FI + METAR', 'OPENSKY + METAR', 'ADSB-LOL', 'ADSB-FI'],
  },
  10: {
    id: 10,
    code: 'CRYPTO_MARKET',
    emoji: '🪙',
    pillar: 'markets',
    title: 'Digital Asset & Multi-Exchange Spot Orderbooks',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'DEX CLOB Mark Prices · Lending Collateral & Liquidations',
    sources: ['Binance', 'Coinbase Exchange', 'Kraken', 'CoinGecko', 'OKX / Bitstamp'],
    slotSources: ['BINANCE', 'COINBASE-EX', 'KRAKEN', 'COINGECKO', 'OKX'],
  },
  5: {
    id: 5,
    code: 'FX_SPOT',
    emoji: '💱',
    pillar: 'markets',
    title: 'Foreign Exchange Interbank & Spot Rates',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'IFRS Multi-Currency Revaluation · FX CLOB · PUSD Pegs',
    sources: [
      'Yahoo Finance 1m Interbank FX',
      'CNBC Reuters RIC Real-Time FX',
      'Coinbase Multi-Currency Spot',
      'Open ExchangeRate / ECB Failover',
    ],
    slotSources: ['YAHOO-FX-Q1', 'CNBC-REUTERS-FX', 'COINBASE-FX', 'YAHOO-FX-Q2', 'OPEN-ER / ECB'],
  },
  11: {
    id: 11,
    code: 'MACRO_RATES',
    emoji: '🏛️',
    pillar: 'markets',
    title: 'Sovereign Treasury Yields, Central Bank & Inflation Macro',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'Tokenized T-Bill RWAs · Risk-Free Rate · CPI Swaps',
    sources: [
      'US Treasury FiscalData API',
      'Yahoo Treasury Yields (^TNX / ^IRX)',
      'World Bank Open Data (CPI)',
    ],
    slotSources: ['US-TREASURY / YAHOO-Q1', 'US-TREASURY / YAHOO-Q2', 'US-TREASURY / YAHOO-Q1', 'YAHOO-Q2', 'YAHOO-Q1'],
  },
  1: {
    id: 1,
    code: 'WEATHER_WMO',
    emoji: '⛈️',
    pillar: 'earth',
    title: 'Multi-Agency Synoptic Weather & National Stations',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'WeatherShield Crop, Rain, Freeze & Event Insurance',
    sources: [
      'ECMWF IFS 0.25°',
      'NOAA GFS + US NWS (api.weather.gov)',
      'DWD ICON',
      'JMA GSM + SG NEA (data.gov.sg)',
      'ECCC GEM + MET Norway',
    ],
    slotSources: ['ECMWF-IFS / NWS', 'NOAA-GFS', 'DWD-ICON / NWS', 'JMA-GSM', 'ECCC-GEM'],
  },
  2: {
    id: 2,
    code: 'SEISMIC_FDSN',
    emoji: '🌋',
    pillar: 'earth',
    title: 'Global FDSNWS Earthquake & Fault Telemetry',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'Parametric Earthquake Cat-Bonds & Municipal Relief',
    sources: ['USGS ComCat', 'EMSC Europe', 'GFZ Potsdam', 'INGV Rome', 'NRCan Canada'],
    slotSources: ['USGS-COMCAT', 'EMSC-EU', 'GFZ-GEOFON', 'INGV-ROME', 'NRCAN-CA'],
  },
  3: {
    id: 3,
    code: 'HYDRO_GLOFAS',
    emoji: '🌊',
    pillar: 'earth',
    title: 'Riverine Flood Discharge & Streamflow Gauges',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'Flood Parametric Cover · Hydropower & Barge SLAs',
    sources: [
      'WSV Pegelonline Rhine Federal Gauges (Köln / Bonn)',
      'USGS NWIS Real-Time Water Services',
      'Copernicus ECMWF GloFAS v4',
    ],
    slotSources: ['WSV-KOELN / USGS', 'GLOFAS / WSV-BONN', 'WSV-KOELN / USGS', 'GLOFAS-P25', 'GLOFAS-P75'],
  },
  4: {
    id: 4,
    code: 'MARINE_SURGE',
    emoji: '🚢',
    pillar: 'earth',
    title: 'Ocean Wave Height, Swell & Sea Surface Temperature',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'Coastal Storm-Surge Cover · Offshore Wind & Charter Clauses',
    sources: ['ECMWF WAM', 'NOAA WaveWatch III', 'DWD GWAM', 'NOAA NDBC Live Buoys', 'MET Norway Ocean'],
    slotSources: ['ECMWF-WAM / NDBC', 'NOAA-WAVE / NDBC', 'DWD-GWAM / MET-SEA', 'MF-OCEAN', 'ERA5-OCN'],
  },
  12: {
    id: 12,
    code: 'AIR_ENVIRONMENTAL',
    emoji: '🌫️',
    pillar: 'energy',
    title: 'Air Quality, Wildfire Haze PM2.5, US-AQI & UV Index',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'Haze/Smoke Health Micro-Insurance · Outdoor Safety Triggers',
    sources: ['Singapore NEA Real-Time PM2.5 / PSI / UV', 'Sensor.Community + US EPA Envirofacts', 'Copernicus CAMS'],
    slotSources: ['SG-NEA-PSI / SENSORCOMM', 'SG-NEA-PM25 / EPA', 'SG-NEA-PSI / SENSORCOMM', 'SG-NEA', 'CAMS-AQ'],
  },
  13: {
    id: 13,
    code: 'ENERGY_GRID_CARBON',
    emoji: '⚡',
    pillar: 'energy',
    title: 'Power Grid Carbon Intensity & Solar Irradiance',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'REC / Carbon Credits · Green AI Compute · Solar PPAs',
    sources: ['UK National Grid ESO (carbonintensity.org.uk)', '5-Model Global Solar GHI / DNI'],
    slotSources: ['UK-ESO / ECMWF-SOLAR', 'UK-ESO / GFS-SOLAR', 'UK-ESO / ICON-SOLAR', 'JMA-SOLAR', 'GEM-SOLAR'],
  },
  14: {
    id: 14,
    code: 'SPACE_WEATHER_RF',
    emoji: '🛰️',
    pillar: 'energy',
    title: 'Geomagnetic Kp Storm Index & L1 Solar Wind (RF / GNSS)',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'SuperLexicon LoRa/RF Mesh Resilience · Satellite & Grid GIC Cover',
    sources: ['NOAA Space Weather Prediction Center (SWPC)', 'GFZ Potsdam Planetary Kp'],
    slotSources: ['NOAA-SWPC', 'GFZ-POTSDAM', 'NOAA-SWPC', 'GFZ-POTSDAM', 'NOAA-SWPC'],
  },
  15: {
    id: 15,
    code: 'SHIPPING_TRANSIT',
    emoji: '🚖',
    pillar: 'mobility',
    title: 'Urban Live Fleet Supply & Maritime Port Water Levels',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'TransitDEX Fleet Supply Benchmark · Port Channel Clearance',
    sources: ['Singapore LTA Data.gov.sg Live Taxis', 'NOAA CO-OPS Tides & Currents'],
    slotSources: ['SG-LTA / NOAA-COOPS', 'SG-LTA / NOAA-COOPS', 'SG-LTA / NOAA-COOPS', 'NOAA-COOPS', 'SG-LTA'],
  },
  6: {
    id: 6,
    code: 'SPORTS_EVENTS',
    emoji: '🏆',
    pillar: 'enterprise',
    title: 'Global Sports Scoreboards & Match Outcomes',
    schemaLabel: 'DISCRETE_OUTCOME',
    useCases: 'Lexi World Cup · Peer-to-Peer Sports Prediction CLOB',
    sources: ['ESPN Site Scoreboard API (EPL / NBA / FIFA)', 'OpenLigaDB Bundesliga'],
    slotSources: ['ESPN-S0', 'ESPN-S1', 'ESPN-S2', 'OPENLIGADB', 'ESPN-S4'],
  },
  7: {
    id: 7,
    code: 'WEBHOOK_DIGEST',
    emoji: '🔐',
    pillar: 'enterprise',
    title: 'HTTPS / Cloud / IoT JSON-Pointer Keccak-256 Attestations',
    schemaLabel: 'BYTES32_DIGEST',
    useCases: 'Cloud SLA Insurance · Supply-Chain BoL · IoT State Roots',
    sources: ['GitHub Status API', 'Arbitrary HTTPS / IoT JSON-Pointer Endpoints'],
    slotSources: ['WEBHOOK-S0', 'WEBHOOK-S1', 'WEBHOOK-S2', 'WEBHOOK-S3', 'WEBHOOK-S4'],
  },
  16: {
    id: 16,
    code: 'NET_CLOUD_SLA',
    emoji: '🌐',
    pillar: 'enterprise',
    title: 'Internet BGP Routing & Hyperscale Cloud Status SLA',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'Cloud & Telecom Outage SLA Insurance · RF Mesh Failover Triggers',
    sources: [
      'RIPE Stat RIS BGP Peers',
      'AWS Service Health RSS (Scraped XML)',
      'Cloudflare Edge Status',
      'Google Cloud Incidents',
      'GitHub & NPM Registry Status',
    ],
    slotSources: ['RIPE-RIS / MULTICLOUD-S0', 'RIPE-RIS / MULTICLOUD-S1', 'RIPE-RIS / MULTICLOUD-S2', 'MULTICLOUD-S3', 'MULTICLOUD-S4'],
  },
  17: {
    id: 17,
    code: 'MARITIME_FREIGHT',
    emoji: '⚓',
    pillar: 'mobility',
    title: 'Global Maritime Chokepoints & Canal Vessel Transits',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'Supply-Chain Demurrage Escrows · Canal Queue Trade Finance',
    sources: [
      'IMF PortWatch Chokepoints (Malacca Strait)',
      'IMF PortWatch Suez Canal Transits',
      'IMF PortWatch Panama Canal Transits',
    ],
    slotSources: ['IMF-PORTWATCH-S0', 'IMF-PORTWATCH-S1', 'IMF-PORTWATCH-S2', 'IMF-PORTWATCH-S3', 'IMF-PORTWATCH-S4'],
  },
  18: {
    id: 18,
    code: 'POWER_COMMODITIES',
    emoji: '⛽',
    pillar: 'energy',
    title: 'Wholesale Electricity Spot & Scraped Retail Fuel / Crude',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'TransitDEX Dynamic Fuel Surcharges · AI Compute $/MWh Hosting',
    sources: [
      'Fraunhofer ISE Energy-Charts (EPEX DE-LU & FR)',
      'AAA National Fuel Gauge (Scraped HTML)',
      'CNBC ICE Brent Crude (@LCO.1) & RBOB',
    ],
    slotSources: ['EPEX / AAA-SCRAPE-S0', 'EPEX / AAA-SCRAPE-S1', 'EPEX / AAA-SCRAPE-S2', 'EPEX-FR', 'CNBC-ICE'],
  },
  19: {
    id: 19,
    code: 'SOVEREIGN_RATES',
    emoji: '🏦',
    pillar: 'markets',
    title: 'Global Central Bank Overnight Benchmark Rates (SOFR, €STR, CORRA)',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'Floating-Rate Corporate Bonds (SOFR + bps) · PUSD Money-Market Yield',
    sources: [
      'Federal Reserve Bank of New York (SOFR & EFFR)',
      'European Central Bank Data Portal (€STR)',
      'Bank of Canada Valet API (CORRA)',
    ],
    slotSources: ['NYFED-SOFR / ECB-ESTR', 'NYFED-EFFR / BOC-CORRA', 'NYFED-SOFR / ECB-ESTR', 'ECB-ESTR', 'BOC-CORRA'],
  },
  20: {
    id: 20,
    code: 'BEACON_ANCHORS',
    emoji: '🎲',
    pillar: 'enterprise',
    title: 'League of Entropy drand Randomness & Bitcoin Mainnet Anchors',
    schemaLabel: 'BYTES32_DIGEST + SCALAR_I64',
    useCases: 'Unbiasable Game/Jury Randomness · BTC Mempool Fee Hedging',
    sources: [
      'drand Protocol Labs Relays (api.drand.sh)',
      'Cloudflare drand Relay',
      'mempool.space & mempool.emzy.de',
      'Blockstream Bitcoin Indexer',
    ],
    slotSources: ['DRAND-PL1 / MEMPOOL', 'DRAND-CF / EMZY', 'DRAND-PL2 / BLOCKSTREAM', 'DRAND-PL3', 'DRAND-CF'],
  },
  21: {
    id: 21,
    code: 'CIVIL_CYBER_ALERTS',
    emoji: '🛡️',
    pillar: 'earth',
    title: 'CISA Zero-Day KEV Cyber Catalog & NASA/USGS Natural Hazards',
    schemaLabel: 'SCALAR_I64_STREAM',
    useCases: 'Zero-Day Patch-SLA Bounties · Humanitarian Emergency Charter Unlocks',
    sources: [
      'US CISA Known Exploited Vulnerabilities (KEV)',
      'NASA Earth Observatory EONET (Wildfires & Storms)',
      'USGS Volcano Hazards Program (VHP Alerts)',
    ],
    slotSources: ['CISA-KEV / NASA-EONET', 'CISA-KEV / USGS-VHP', 'CISA-KEV / NASA-EONET', 'NASA-EONET', 'USGS-VHP'],
  },
};

const DISPLAY_DOMAIN_ORDER = [8, 5, 19, 11, 10, 9, 17, 15, 18, 13, 12, 14, 1, 2, 3, 4, 21, 16, 20, 6, 7];

const ENTERPRISE_BANKING_SPEC = {
  pillar: 'enterprise',
  emoji: '🏦',
  code: 'CAP_BANKING_ACQUIRING',
  title: 'Enterprise Commercial Banking, Card Acquiring & Internal HFS Outbox',
  schemaLabel: 'AUTHENTICATED_1_OF_1 + SWEEP_FINALITY',
  useCases: 'AssetLedger Cash Mint/Burn · IFRS Invoice Settlement · Hardware SLXR Vouchers',
  sources: [
    'Airwallex Global Accounts & PA',
    'CONNECT2OCBC (7 Corporate & Card APIs)',
    'ISO 20022 (camt.053 / camt.054 / pain.001)',
    'Stripe Payment Acquiring',
  ],
  items: [
    {
      id: 'bank:airwallex',
      category: 'Multi-Currency Global Treasury & Crowdfunding',
      title: 'Airwallex Global Accounts, Payouts & Pre-Order Card Holds',
      primaryValue: 'T+0 / Hold-to-Capture',
      badge: 'HMAC-SHA256 + OAuth2',
      subItems: [
        ['Card Pre-Orders', 'auto_capture: false ($0 Cancel)'],
        ['FX & Rails', 'FAST / PayNow / ACH / SEPA / SWIFT'],
        ['IFRS Accounts', 'Dr 1140 Clearing -> Dr 1010 Bank'],
        ['Target HFS', 'AssetLedger · RewardVoucher'],
      ],
      details: {
        rail: 'Airwallex Global Accounts + Payment Acceptance',
        endpoints: 'POST /v1/webhooks/banks/airwallex_bank · POST /v1/webhooks/acquirers/airwallex',
        settlement:
          'Two-stage finality: holds/captures book to 1140 Acquirer Clearing; on-chain MintOperatingBankCash & IssuePaidHardwareVoucher fire strictly after settled bank sweep lands in 1010 Cash at Bank.',
      },
    },
    {
      id: 'bank:ocbc',
      category: 'Singapore Corporate CASA, MEPS & PayNow UEN',
      title: 'CONNECT2OCBC Corporate Suite (7 Official Production APIs)',
      primaryValue: '10 calls/min Guarded',
      badge: 'OAuth2 Vault + JWS',
      subItems: [
        ['CASA History', 'corpTransHistory/1.0'],
        ['RTGS High-Value', 'corp/payment/meps/1.0'],
        ['Pull Collection', 'paynowcollection/1.0 (UEN)'],
        ['Merchant Card', 'authorize / sale / capture / void'],
      ],
      details: {
        rail: 'Official CONNECT2OCBC Corporate & Merchant Card Suite',
        endpoints: 'GET /v1/oauth/ocbc/authorize · POST /v1/payments/outbound · POST /v1/collections/direct',
        settlement:
          'Enforces balanced IFRS journals (sum(Dr) == sum(Cr)) and settles open receivables on AccountingLedger.settleCreditInvoice or quarantines unattributed cash in 2900 Suspense.',
      },
    },
    {
      id: 'bank:iso20022-stripe',
      category: 'Institutional Statements & Global Card Acquiring',
      title: 'ISO 20022 (camt.053 / pain.001) + Stripe Payout Sweep Bridge',
      primaryValue: 'Any Internal HFS',
      badge: 'Identity.execute ($0 Gas)',
      subItems: [
        ['Statements', 'camt.053 EOD + camt.054 Intraday'],
        ['Card Sweeps', 'Batch-First & Deposit-First Match'],
        ['BFT Digest', 'SuperOracle.submitDigestAttestation'],
        ['Generic HFS', 'InvokeInternalHfs(target, calldata)'],
      ],
      details: {
        rail: 'ISO 20022 XML/JSON + Stripe Balance Transactions & Payouts',
        endpoints: 'POST /v1/webhooks/acquirers/stripe · GET /v1/reconciliation/state',
        settlement:
          'Routes finalized settlement tasks via sovereign Identity.execute(address,bytes) into AssetLedger, AccountingLedger, RewardVoucher, SuperOracle, or any custom CorporateCharter / ProductLedger HFS.',
      },
    },
  ],
};

const REGISTER_PRESETS = {
  8: {
    key: 'NASDAQ-NVDA',
    label: 'NVIDIA Corp. Equity (NVDA, USD x100)',
    cadence: 14,
    params: '{"symbol":"NVDA","cnbc_symbol":"NVDA","decimals":2}',
  },
  9: {
    key: 'EGLL-HEATHROW-OPS',
    label: 'London Heathrow (EGLL) Live Arrivals + Departures',
    cadence: 12,
    params: '{"icao":"EGLL","lat":51.4700,"lon":-0.4543,"radius_nm":30,"metric":"movements"}',
  },
  10: {
    key: 'SOL/USD',
    label: 'Solana Spot Price (SOL/USD, x100)',
    cadence: 10,
    params: '{"base":"SOL","quote":"USD","coingecko_id":"solana","decimals":2}',
  },
  5: {
    key: 'GBP/USD',
    label: 'GBP/USD Spot FX Rate (x10^4)',
    cadence: 12,
    params: '{"base":"GBP","quote":"USD","decimals":4}',
  },
  1: {
    key: 'JP-TOKYO-RAIN72H',
    label: 'Tokyo Haneda 72h Rainfall (mm)',
    cadence: 12,
    params: '{"lat":35.5494,"lon":139.7798,"metric_kind":1}',
  },
  11: {
    key: 'USA-CPI-YOY',
    label: 'US CPI Inflation YoY (bps, World Bank)',
    cadence: 40,
    params: '{"kind":"worldbank_cpi","country":"USA"}',
  },
  12: {
    key: 'EU-PARIS-AQI',
    label: 'Paris Urban Air Quality US-AQI (x100)',
    cadence: 20,
    params: '{"lat":48.8566,"lon":2.3522,"metric":"us_aqi"}',
  },
  13: {
    key: 'AU-SYDNEY-SOLAR',
    label: 'Sydney Basin Solar Irradiance GHI (W/m2 x100)',
    cadence: 20,
    params: '{"kind":"solar_ghi","lat":-33.8688,"lon":151.2093}',
  },
  14: {
    key: 'PLANETARY-KP-CUSTOM',
    label: 'Planetary Geomagnetic Kp Index (x100)',
    cadence: 24,
    params: '{"metric":"kp_index"}',
  },
  15: {
    key: 'SF-BAY-TIDE',
    label: 'San Francisco Bay Maritime Water Level (m MLLW x100)',
    cadence: 24,
    params: '{"kind":"noaa_port_tide","station":"9414290"}',
  },
  16: {
    key: 'GLOBAL-BGP-PEERS',
    label: 'Global BGP RIS Active IPv4/IPv6 Peers (RIPE Stat)',
    cadence: 20,
    params: '{"kind":"bgp_ris_peers"}',
  },
  17: {
    key: 'HORMUZ-CHOKEPOINT',
    label: 'Strait of Hormuz Daily Ship Transits (IMF PortWatch)',
    cadence: 24,
    params: '{"kind":"chokepoint_malacca","portname":"Strait of Hormuz"}',
  },
  18: {
    key: 'FR-EPEX-POWER',
    label: 'France EPEX Day-Ahead Wholesale Power (EUR/MWh x100)',
    cadence: 16,
    params: '{"kind":"epex_eu_power","bzn":"FR"}',
  },
  19: {
    key: 'US-NYFED-SOFR',
    label: 'NY Fed Secured Overnight Financing Rate (SOFR, bps)',
    cadence: 24,
    params: '{"kind":"nyfed_sofr"}',
  },
  20: {
    key: 'BTC-MEMPOOL-FEES',
    label: 'Bitcoin Mainnet Priority Fee & Tip Height (sat/vB)',
    cadence: 10,
    params: '{"kind":"btc_mempool_fees"}',
  },
  21: {
    key: 'US-CISA-KEV',
    label: 'CISA Known Exploited Zero-Day Catalog (CVE Count)',
    cadence: 24,
    params: '{"kind":"cisa_kev_catalog"}',
  },
};

// ============================================================================
// FORMATTING & 64-BIT COVARIATE LINE-ITEM DECODERS
// ============================================================================

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function classifyFeedCategory(feed) {
  const p = feed.params || {};
  switch (feed.connectorKind) {
    case 8: {
      const sym = String(p.symbol || '');
      if (sym.startsWith('^')) return 'Equity Benchmark Index';
      if (sym.includes('=F')) return 'Commodities Futures';
      return 'Listed Corporate Equity';
    }
    case 9:
      return p.faa_code ? 'US Hub Terminal & FAA NAS' : 'International Hub Terminal ADS-B';
    case 10:
      return `${p.base || 'Crypto'}/${p.quote || 'USD'} Multi-Exchange Spot`;
    case 5:
      return `${p.base || 'FX'}/${p.quote || 'FX'} Interbank Spot`;
    case 11:
      if (p.kind === 'worldbank_cpi') return 'Sovereign CPI Inflation';
      if (p.kind === 'us_10y') return 'Long-Term Benchmark Yield';
      return 'Short-Term Treasury Bills';
    case 1:
      if (p.source_mode === 'noaa_nws') return 'US NWS Met Station + NWP';
      if (Number(p.metric_kind) === 1) return '72h Cumulative Precipitation';
      return 'Synoptic Surface Meteorology';
    case 2:
      return '30d Basin Peak Magnitude & 7d Swarm';
    case 3:
      return p.usgs_site ? 'USGS Streamflow Gauge + GloFAS' : 'Copernicus GloFAS River Basin';
    case 4:
      return '72h Significant Wave & Swell';
    case 12:
      return p.region === 'SG' ? 'SG NEA Official Haze PM2.5' : 'Copernicus CAMS Urban AQI';
    case 13:
      return p.kind === 'solar_ghi' ? 'Solar Shortwave Irradiance (GHI)' : 'Live Power Grid Carbon Intensity';
    case 14:
      return p.metric === 'solar_wind_kms' ? 'ACE/DSCOVR L1 Solar Wind' : 'Planetary Geomagnetic Storm Kp';
    case 15:
      return p.kind === 'noaa_port_tide' ? 'Maritime Harbor Water Level' : 'Real-Time Urban Mobility Fleet';
    case 6:
      return String(p.sport_path || '').includes('nba') ? 'Basketball Scoreboard' : 'Football Match Result';
    case 7:
      return 'Cloud / Webhook State Digest';
    case 16:
      return p.kind === 'bgp_ris_peers' ? 'Global BGP Routing Table' : 'Multi-Cloud & Scraped AWS SLA';
    case 17:
      return p.kind === 'suez_panama_canals' ? 'Suez & Panama Canal Queues' : 'Maritime Trade Chokepoint';
    case 18:
      return p.kind === 'us_fuel_brent' ? 'Scraped AAA Retail Fuel & Brent' : 'EPEX Day-Ahead Power Spot';
    case 19:
      return p.kind === 'ecb_estr' ? 'Eurozone €STR & BoC CORRA' : 'US Repo Benchmark (NY Fed SOFR)';
    case 20:
      return p.kind === 'drand_bls_beacon' ? 'Threshold BLS Randomness Root' : 'Bitcoin L1 Mempool & Tip';
    case 21:
      return p.kind === 'nasa_usgs_hazards' ? 'NASA EONET & USGS Volcano Watch' : 'CISA Active Zero-Day KEV';
    default:
      return 'On-Chain Feed';
  }
}

function formatScalarValue(feed, rawValX100) {
  const v = Number(rawValX100 || 0);
  const p = feed.params || {};
  switch (feed.connectorKind) {
    case 5: {
      const dec = Number(p.decimals ?? 4);
      return (v / Math.pow(10, dec)).toFixed(dec);
    }
    case 8: {
      const sym = String(p.symbol || '');
      const num = (v / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      if (sym.startsWith('^')) return `${num} pts`;
      if (sym === 'GC=F') return `$${num} / oz`;
      return `$${num}`;
    }
    case 9: {
      const cnt = Math.round(v / 100);
      return `${cnt} active flights`;
    }
    case 10:
      return `$${(v / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case 11:
    case 19:
      return `${(v / 100).toFixed(2)}% (${v} bps)`;
    case 1: {
      const mk = Number(p.metric_kind || 1);
      if (mk === 1) return `${(v / 100).toFixed(2)} mm`;
      if (mk === 3 || mk === 4) return `${(v / 100).toFixed(2)} °C`;
      if (mk === 6) return `${(v / 100).toFixed(1)} hPa`;
      return `${(v / 100).toFixed(1)} km/h`;
    }
    case 2:
      return `Mw ${(v / 100).toFixed(2)}`;
    case 3:
      return `${(v / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m³/s`;
    case 4:
      return `${(v / 100).toFixed(2)} m`;
    case 12:
      return p.metric === 'us_aqi' ? `${(v / 100).toFixed(0)} US-AQI` : `${(v / 100).toFixed(1)} µg/m³`;
    case 13:
      return p.kind === 'solar_ghi' ? `${(v / 100).toFixed(0)} W/m²` : `${(v / 100).toFixed(0)} gCO₂/kWh`;
    case 14:
      return p.metric === 'solar_wind_kms' ? `${(v / 100).toFixed(1)} km/s` : `Kp ${(v / 100).toFixed(2)}`;
    case 15:
      return p.kind === 'noaa_port_tide'
        ? `${(v / 100).toFixed(2)} m MLLW`
        : `${Math.round(v / 100).toLocaleString('en-US')} taxis`;
    case 16:
      return p.kind === 'bgp_ris_peers'
        ? `${Math.round(v / 100).toLocaleString('en-US')} BGP peers`
        : `${(v / 100).toFixed(2)}% SLA`;
    case 17:
      return `${Math.round(v / 100).toLocaleString('en-US')} ships/day`;
    case 18:
      return p.kind === 'us_fuel_brent'
        ? `$${(v / 100).toFixed(2)} / gal`
        : `€${(v / 100).toFixed(2)} / MWh`;
    case 20:
      return `${(v / 100).toFixed(1)} sat/vB`;
    case 21:
      return p.kind === 'nasa_usgs_hazards'
        ? `${Math.round(v / 100).toLocaleString('en-US')} active hazards`
        : `${Math.round(v / 100).toLocaleString('en-US')} KEV CVEs`;
    default:
      return (v / 100).toFixed(2);
  }
}

function formatPrimaryConsensus(feed) {
  const st = feed.state;
  if (!st || !st.exists || st.activeCount === 0) return 'Awaiting Quorum';
  if (feed.schemaKind === SUPER_ORACLE_SCHEMAS.DISCRETE_OUTCOME) {
    const outMap = { 1: 'Home Win', 2: 'Draw', 3: 'Away Win' };
    const lbl = outMap[st.consensusOutcome] || `Outcome #${st.consensusOutcome}`;
    return `${lbl} (${st.consensusScoreA} : ${st.consensusScoreB})`;
  }
  if (feed.schemaKind === SUPER_ORACLE_SCHEMAS.BYTES32_DIGEST) {
    return `${st.consensusDigest.slice(0, 14)}…`;
  }
  return formatScalarValue(feed, st.medianScalarX100);
}

function unpackFeedSubLineItems(feed, covBig) {
  const cov = BigInt(covBig || 0n);
  const w0 = Number((cov >> 48n) & 0xffffn);
  const w1 = Number((cov >> 32n) & 0xffffn);
  const w2 = Number((cov >> 16n) & 0xffffn);
  const w3 = Number(cov & 0xffffn);
  const p = feed.params || {};

  if (feed.schemaKind === SUPER_ORACLE_SCHEMAS.DISCRETE_OUTCOME) {
    const st = feed.state;
    return [
      ['Home Score', String(st?.consensusScoreA ?? 0)],
      ['Away Score', String(st?.consensusScoreB ?? 0)],
      ['League Path', String(p.sport_path || 'scoreboard')],
    ];
  }
  if (feed.schemaKind === SUPER_ORACLE_SCHEMAS.BYTES32_DIGEST) {
    if (feed.connectorKind === 20 || p.kind === 'drand_bls_beacon') {
      return [
        ['Scheme', 'BLS12-381 Threshold'],
        ['Epoch Step', `${p.epoch_rounds || 6} rounds (3m)`],
        ['Relays', 'Protocol Labs + Cloudflare'],
      ];
    }
    return [
      ['JSON Pointer', String(p.json_pointer || '/')],
      ['Hash Algo', 'Keccak-256 (32B)'],
    ];
  }

  switch (feed.connectorKind) {
    case 9: {
      const fltCatMap = { 1: 'VFR (Clear)', 2: 'MVFR', 3: 'IFR', 4: 'LIFR' };
      const fltCat = fltCatMap[w3 & 0xff] || 'VFR';
      const faaDelay = (w3 >> 8) & 0xff ? 'Ground Delay' : 'Normal';
      const items = [
        ['🛬 Arriving', `${w0} flights`],
        ['🛫 Departing', `${w1} flights`],
        ['📡 Terminal 30nm', `${w2} aircraft`],
        ['🌤️ Flight Rules', fltCat],
      ];
      if (p.faa_code) items.push(['FAA NAS', faaDelay]);
      return items;
    }
    case 8: {
      const chgBps = w0 > 0 ? w0 - 32768 : 0;
      const sign = chgBps >= 0 ? '+' : '';
      const items = [
        ['Ticker', String(p.symbol || '—')],
        ['24h Δ', `${sign}${(chgBps / 100).toFixed(2)}%`],
      ];
      if (w2 > 0) items.push(['Volume', `${w2.toLocaleString('en-US')}M`]);
      if (p.cnbc_symbol) items.push(['Cross-Check', String(p.cnbc_symbol)]);
      return items;
    }
    case 1: {
      if (cov === 0n) return [['Coords', `${p.lat}, ${p.lon}`]];
      const tempC = (w0 / 10 - 100).toFixed(1);
      const rainMm = (w1 / 10).toFixed(1);
      const gustKmh = (w2 / 10).toFixed(1);
      if (p.source_mode === 'noaa_nws' && w1 === 0) {
        return [
          ['🌡️ Temp', `${tempC} °C`],
          ['💨 Wind', `${gustKmh} km/h`],
          ['⏲️ Pressure', `${(w3 / 10).toFixed(1)} hPa`],
        ];
      }
      const dp3h = ((w3 - 10000) / 10).toFixed(1);
      return [
        ['🌡️ Temp', `${tempC} °C`],
        ['🌧️ 72h Rain', `${rainMm} mm`],
        ['💨 Wind Gust', `${gustKmh} km/h`],
        ['📉 3h ΔP', `${dp3h >= 0 ? '+' : ''}${dp3h} hPa`],
      ];
    }
    case 2:
      return [
        ['7d Swarm (M≥3.5)', `${w0} quakes`],
        ['Shallowest Depth', `${(w2 / 10).toFixed(1)} km`],
        ['Search Radius', `${p.radius_km || 450} km`],
      ];
    case 3:
      if (p.usgs_site && w0 === 0 && w3 > 0) {
        return [
          ['USGS Gauge', `#${p.usgs_site}`],
          ['Raw Flow', `${w3.toLocaleString('en-US')} ft³/s`],
        ];
      }
      return [
        ['24h Δ Discharge', `${w0 > 0 ? w0 - 32768 : 0} m³/s`],
        ['Peak Window', '14d Forecast'],
      ];
    case 4: {
      const sst = w0 > 0 ? `${(w0 / 10 - 50).toFixed(1)} °C` : '—';
      return [
        ['Sea Surface Temp', sst],
        ['Coords', `${p.lat}, ${p.lon}`],
      ];
    }
    case 5:
      return [
        ['Pair', `${p.base}/${p.quote}`],
        ['Precision', `10^-${p.decimals ?? 4}`],
        ['Cross-Check', '5 FX Feeds'],
      ];
    case 10:
      return [
        ['Pair', `${p.base}/${p.quote}`],
        ['Orderbooks', '5 Exchanges + Med3 Guard'],
      ];
    case 11:
      return [
        ['Series', String(p.kind || 'treasury')],
        ['Benchmark', String(p.symbol || 'FiscalData Official')],
      ];
    case 12:
      if (w1 === 0 && w2 === 0 && w0 > 0) {
        return [
          ['NEA Peak PM2.5', `${(w0 / 10).toFixed(1)} µg/m³`],
          ['Region', 'Singapore 5-Zone'],
        ];
      }
      return [
        ['PM2.5', `${(w0 / 10).toFixed(1)} µg/m³`],
        ['PM10', `${(w1 / 10).toFixed(1)} µg/m³`],
        ['US-AQI', String(w2)],
        ['UV Index', `${(w3 / 10).toFixed(1)}`],
      ];
    case 13:
      if (p.kind === 'solar_ghi') {
        return [
          ['24h Peak GHI', `${w0} W/m²`],
          ['Direct DNI', `${w1} W/m²`],
        ];
      }
      return [
        ['ESO Forecast', `${w0} gCO₂/kWh`],
        ['Grid', 'Great Britain National ESO'],
      ];
    case 14:
      if (p.metric === 'solar_wind_kms') {
        return [
          ['Proton Density', `${(w0 / 10).toFixed(1)} p/cm³`],
          ['Lagrange Point', 'L1 ACE / DSCOVR'],
        ];
      }
      return [
        ['Scale', '0.00 – 9.00 NOAA G-Scale'],
        ['Agencies', 'NOAA SWPC + GFZ Potsdam'],
      ];
    case 15:
      if (p.kind === 'noaa_port_tide') {
        return [
          ['CO-OPS Station', `#${p.station || '8518750'}`],
          ['Datum', 'Meters MLLW'],
        ];
      }
      return [
        ['Active Taxis', `${w0.toLocaleString('en-US')} vehicles`],
        ['Authority', 'Singapore LTA Data.gov.sg'],
      ];
    case 16:
      if (p.kind === 'bgp_ris_peers') {
        return [
          ['IPv4 Full-Feed', `${w0} peers`],
          ['IPv6 Total', `${w1} peers`],
          ['IPv6 Full-Feed', `${w2} peers`],
        ];
      }
      return [
        ['Clouds Polled', `${w0} hyperscalers`],
        ['Components', `${w1} checked`],
        ['Degraded', String(w2)],
        ['Open Incidents', String(w3)],
      ];
    case 17:
      if (p.kind === 'suez_panama_canals') {
        return [
          ['Suez Boxships', `${w0}/d`],
          ['Suez Tankers', `${w1}/d`],
          ['Panama Total', `${w2} ships/d`],
          ['Combined DWT', `${w3.toLocaleString('en-US')} kt`],
        ];
      }
      return [
        ['Container Ships', `${w0}/d`],
        ['Tankers', `${w1}/d`],
        ['Cargo Tonnage', `${w2.toLocaleString('en-US')} kt DWT`],
        ['Bulk / Other', `${w3}/d`],
      ];
    case 18:
      if (p.kind === 'us_fuel_brent') {
        return [
          ['Diesel Avg', `$${(w0 / 100).toFixed(2)}/gal`],
          ['Premium Avg', `$${(w1 / 100).toFixed(2)}/gal`],
          ['ICE Brent', w2 > 0 ? `$${(w2 / 10).toFixed(1)}/bbl` : '—'],
          ['E85 Flex', `$${(w3 / 100).toFixed(2)}/gal`],
        ];
      }
      return [
        ['Clean Grid Share', `${(w0 / 10).toFixed(1)}%`],
        ['24h Peak', `€${w1}/MWh`],
        ['FR Interconnect', `€${w2}/MWh`],
        ['24h Mean', `€${w3}/MWh`],
      ];
    case 19:
      if (p.kind === 'ecb_estr') {
        return [
          ['Exact €STR', `${(w0 / 1000).toFixed(3)}%`],
          ['BoC CORRA', w1 > 0 ? `${(w1 / 100).toFixed(2)}%` : '—'],
          ['Central Banks', 'ECB + Bank of Canada'],
        ];
      }
      return [
        ['Repo Volume', `$${w0.toLocaleString('en-US')}B`],
        ['25th–75th Pct', `${(w1 / 100).toFixed(2)}–${(w2 / 100).toFixed(2)}%`],
        ['Unsecured EFFR', w3 > 0 ? `${(w3 / 100).toFixed(2)}%` : '—'],
      ];
    case 20: {
      const tipHeight = ((w0 << 16) >>> 0) + w1;
      return [
        ['BTC Tip Height', tipHeight > 0 ? `#${tipHeight.toLocaleString('en-US')}` : '—'],
        ['30m Fee', `${w2} sat/vB`],
        ['60m Fee', `${w3} sat/vB`],
      ];
    }
    case 21:
      if (p.kind === 'nasa_usgs_hazards') {
        return [
          ['🔥 Wildfires', String(w0)],
          ['🌪️ Storms/Volc', String(w1)],
          ['🌋 USGS Elevated', `${w2} / ${w3}`],
        ];
      }
      return [
        ['Total KEV CVEs', w0.toLocaleString('en-US')],
        ['Ransomware Linked', w1.toLocaleString('en-US')],
        [`Added in ${w2 || 2026}`, String(w3)],
      ];
    default:
      return [];
  }
}

// ============================================================================
// APPLICATION STATE & RENDERING
// ============================================================================

const state = {
  overview: null,
  reporters: [],
  activePillar: 'all',
  searchQuery: '',
  selectedKey: '', // either feedId (`0x...`) or `bank:...`
  selectedDetails: null,
  loadingDetailsFor: '',
  busy: false,
  prevFeedSig: new Map(),
  flashUntilByFeed: new Map(),
  watchedAddrsKey: '',
};

function showToast(msg) {
  const el = document.getElementById('soToast');
  if (!el) return;
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.style.display = 'none';
  }, 5500);
}

function matchesSearch(textBlob) {
  const q = state.searchQuery.trim().toLowerCase();
  if (!q) return true;
  return textBlob.toLowerCase().includes(q);
}

function renderTopMetrics() {
  const ov = state.overview;
  const feeds = ov?.feeds || [];
  const quorumReady = feeds.filter((f) => (f.state?.activeCount || 0) >= (f.quorumM || 1)).length;

  document.getElementById('lblChainBlock').textContent = ov?.currentBlock
    ? `Block #${ov.currentBlock.toLocaleString('en-US')}`
    : 'Block #—';
  document.getElementById('kpiDomainsCount').textContent = '21 + Banking';
  document.getElementById('kpiFeedsCount').textContent = String(feeds.length);
  document.getElementById('kpiQuorumReady').textContent = `${quorumReady} / ${feeds.length}`;

  const activeReps = state.reporters.filter((r) => r.active);
  const totalBondUsd = activeReps.reduce((acc, r) => acc + (r.stakedBondUnits || 0) / 10000, 0);
  document.getElementById('kpiReportersBond').textContent =
    activeReps.length > 0
      ? `${activeReps.length} · $${totalBondUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })} PUSD`
      : '—';

  if (ov?.registryAddr) {
    document.getElementById('lblRegistryShort').textContent = shortAddr(ov.registryAddr);
  }
}

function renderCatalog() {
  const container = document.getElementById('soCatalogContainer');
  const feeds = state.overview?.feeds || [];
  const byDomain = new Map();
  for (const f of feeds) {
    if (!byDomain.has(f.connectorKind)) byDomain.set(f.connectorKind, []);
    byDomain.get(f.connectorKind).push(f);
  }

  const cardsHtml = [];

  for (const domId of DISPLAY_DOMAIN_ORDER) {
    const meta = DOMAIN_META[domId];
    if (!meta) continue;
    if (state.activePillar !== 'all' && meta.pillar !== state.activePillar) continue;

    const domFeeds = (byDomain.get(domId) || []).filter((f) => {
      const cat = classifyFeedCategory(f);
      const blob = `${meta.title} ${meta.code} ${meta.sources.join(' ')} ${cat} ${f.label} ${f.paramsJson}`;
      return matchesSearch(blob);
    });
    if (domFeeds.length === 0) continue;

    const rowsHtml = domFeeds
      .map((f) => {
        const cat = classifyFeedCategory(f);
        const primaryVal = formatPrimaryConsensus(f);
        const subItems = unpackFeedSubLineItems(f, f.state?.bftCovariates || 0n);
        const st = f.state;
        const repCnt = st?.activeCount || 0;
        const qOk = repCnt >= f.quorumM;
        const spreadTxt =
          f.schemaKind === 1 && st?.spreadX100 !== undefined
            ? ` · ±${(st.spreadX100 / 100).toFixed(2)}`
            : '';
        const isSel = state.selectedKey === f.feedId;
        const isFlashed = (state.flashUntilByFeed.get(f.feedId) || 0) > Date.now();

        return `
          <div class="so-item-row ${isSel ? 'selected' : ''} ${isFlashed ? 'so-live-flash' : ''}" data-select-feed="${f.feedId}">
            <div>
              <div class="so-item-cat-row">
                <span class="so-cat-tag">${escapeHtml(cat)}</span>
                <span class="mono" style="font-size:10px;color:var(--so-subtle);">cadence ${f.cadenceBlocks}b</span>
              </div>
              <div class="so-item-title">${escapeHtml(f.label)}</div>
            </div>

            <div class="so-subitems-wrap">
              ${subItems
                .map(
                  ([k, v]) =>
                    `<span class="so-subitem-chip">${escapeHtml(k)}: <strong class="mono">${escapeHtml(v)}</strong></span>`
                )
                .join('')}
            </div>

            <div class="so-item-val-col">
              <div class="so-item-val mono ${isFlashed ? 'so-live-flash' : ''}">${escapeHtml(primaryVal)}</div>
              <span class="so-quorum-pill mono ${qOk ? '' : 'pending'}">
                ${qOk ? '✓' : '⏳'} ${repCnt}/${f.quorumM} BFT${escapeHtml(spreadTxt)} · #${st?.seq || 0}
              </span>
            </div>
          </div>
        `;
      })
      .join('');

    cardsHtml.push(`
      <article class="so-domain-card" data-domain-id="${domId}">
        <header class="so-domain-hdr">
          <div class="so-domain-hdr-top">
            <div class="so-domain-title-wrap">
              <div class="so-domain-emoji">${meta.emoji}</div>
              <div>
                <div class="so-domain-code mono">DOMAIN #${domId} · ${meta.code}</div>
                <h2 class="so-domain-name">${escapeHtml(meta.title)}</h2>
              </div>
            </div>
            <div class="so-domain-badges">
              <span class="so-schema-pill mono">${meta.schemaLabel}</span>
              <span class="so-usecase-pill">${escapeHtml(meta.useCases)}</span>
            </div>
          </div>

          <div class="so-sources-strip">
            <span class="so-src-lbl">Data Sources:</span>
            ${meta.sources.map((s) => `<span class="so-provider-chip">${escapeHtml(s)}</span>`).join('')}
          </div>
        </header>
        <div class="so-items-list">${rowsHtml}</div>
      </article>
    `);
  }

  // Render 16th Enterprise Commercial Banking & Acquiring Domain Card
  if (
    state.activePillar === 'all' ||
    state.activePillar === ENTERPRISE_BANKING_SPEC.pillar
  ) {
    const bankItems = ENTERPRISE_BANKING_SPEC.items.filter((it) =>
      matchesSearch(
        `${ENTERPRISE_BANKING_SPEC.title} ${ENTERPRISE_BANKING_SPEC.sources.join(' ')} ${it.category} ${it.title} ${it.subItems.flat().join(' ')}`
      )
    );
    if (bankItems.length > 0) {
      cardsHtml.push(`
        <article class="so-domain-card" data-domain-id="banking">
          <header class="so-domain-hdr">
            <div class="so-domain-hdr-top">
              <div class="so-domain-title-wrap">
                <div class="so-domain-emoji">${ENTERPRISE_BANKING_SPEC.emoji}</div>
                <div>
                  <div class="so-domain-code mono">ENTERPRISE GATEWAY · ${ENTERPRISE_BANKING_SPEC.code}</div>
                  <h2 class="so-domain-name">${escapeHtml(ENTERPRISE_BANKING_SPEC.title)}</h2>
                </div>
              </div>
              <div class="so-domain-badges">
                <span class="so-schema-pill mono">${ENTERPRISE_BANKING_SPEC.schemaLabel}</span>
                <span class="so-usecase-pill">${escapeHtml(ENTERPRISE_BANKING_SPEC.useCases)}</span>
              </div>
            </div>
            <div class="so-sources-strip">
              <span class="so-src-lbl">Banking &amp; PSP Sources:</span>
              ${ENTERPRISE_BANKING_SPEC.sources
                .map((s) => `<span class="so-provider-chip">${escapeHtml(s)}</span>`)
                .join('')}
            </div>
          </header>
          <div class="so-items-list">
            ${bankItems
              .map(
                (it) => `
                <div class="so-item-row ${state.selectedKey === it.id ? 'selected' : ''}" data-select-feed="${it.id}">
                  <div>
                    <div class="so-item-cat-row">
                      <span class="so-cat-tag">${escapeHtml(it.category)}</span>
                    </div>
                    <div class="so-item-title">${escapeHtml(it.title)}</div>
                  </div>
                  <div class="so-subitems-wrap">
                    ${it.subItems
                      .map(
                        ([k, v]) =>
                          `<span class="so-subitem-chip">${escapeHtml(k)}: <strong class="mono">${escapeHtml(v)}</strong></span>`
                      )
                      .join('')}
                  </div>
                  <div class="so-item-val-col">
                    <div class="so-item-val mono">${escapeHtml(it.primaryValue)}</div>
                    <span class="so-quorum-pill mono">✓ ${escapeHtml(it.badge)}</span>
                  </div>
                </div>
              `
              )
              .join('')}
          </div>
        </article>
      `);
    }
  }

  container.innerHTML =
    cardsHtml.length > 0
      ? cardsHtml.join('')
      : `<div class="so-empty-loading mono">No data feeds match your current filter.</div>`;
}

function buildHistorySparklineSvg(feed, history) {
  if (!history || history.length === 0 || feed.schemaKind !== 1) return '';
  const pts = history.slice(-32);
  const vals = pts.map((h) => h.medianX100 / 100);
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const span = Math.max(maxV - minV, 1e-6);
  const W = 380;
  const H = 88;
  const padX = 8;
  const padY = 10;

  const coords = vals.map((v, i) => {
    const x = pts.length === 1 ? W / 2 : padX + (i / (pts.length - 1)) * (W - padX * 2);
    const y = H - padY - ((v - minV) / span) * (H - padY * 2);
    return [x, y];
  });

  const pathD = coords
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');
  const areaD = `${pathD} L${coords[coords.length - 1][0].toFixed(1)},${H} L${coords[0][0].toFixed(1)},${H} Z`;

  return `
    <div class="so-chart-box">
      <div class="so-chart-hdr mono">
        <span>32-Step On-Chain Ring Buffer (${pts.length} pts)</span>
        <span>Blk #${pts[0].block} → #${pts[pts.length - 1].block}</span>
      </div>
      <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" style="display:block;">
        <defs>
          <linearGradient id="soSparkGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.34" />
            <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.0" />
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#soSparkGrad)" />
        <path d="${pathD}" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round" />
        ${coords
          .map(
            ([x, y]) =>
              `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6" fill="#34d399" />`
          )
          .join('')}
      </svg>
      <div class="so-chart-hdr mono" style="margin:4px 0 0;">
        <span>Min: ${formatScalarValue(feed, Math.round(minV * 100))}</span>
        <span>Max: ${formatScalarValue(feed, Math.round(maxV * 100))}</span>
      </div>
    </div>
  `;
}

function renderInspector() {
  const el = document.getElementById('soInspectorContent');
  if (!el) return;

  // Check if an Enterprise Banking item is selected
  if (state.selectedKey.startsWith('bank:')) {
    const item = ENTERPRISE_BANKING_SPEC.items.find((x) => x.id === state.selectedKey);
    if (item) {
      el.innerHTML = `
        <div class="so-card">
          <div class="so-card-hdr">
            <div>
              <div class="so-eyebrow mono">ENTERPRISE BANKING &amp; ACQUIRING RAIL</div>
              <h3 class="so-card-title">${escapeHtml(item.title)}</h3>
            </div>
            <span class="so-badge mono">${escapeHtml(item.badge)}</span>
          </div>
          <div class="so-hero-readout">
            <div class="so-hero-big mono">${escapeHtml(item.primaryValue)}</div>
            <div class="so-hero-meta mono">${escapeHtml(item.category)}</div>
          </div>
          <div class="so-breakdown-grid">
            ${item.subItems
              .map(
                ([k, v]) => `
                <div class="so-bbox">
                  <div class="so-bbox-lbl">${escapeHtml(k)}</div>
                  <div class="so-bbox-val mono">${escapeHtml(v)}</div>
                </div>
              `
              )
              .join('')}
          </div>
          <div>
            <div class="so-eyebrow mono" style="margin-bottom:4px;">WEBHOOK &amp; API ENDPOINTS</div>
            <div class="so-params-code mono">${escapeHtml(item.details.endpoints)}</div>
          </div>
          <div>
            <div class="so-eyebrow mono" style="margin-bottom:4px;">TWO-STAGE IFRS &amp; HFS FINALITY</div>
            <div class="so-params-code">${escapeHtml(item.details.settlement)}</div>
          </div>
        </div>
      `;
      return;
    }
  }

  const feeds = state.overview?.feeds || [];
  const feed = feeds.find((f) => f.feedId === state.selectedKey) || feeds[0];
  if (!feed) {
    el.innerHTML = `<div class="so-card"><div class="so-hero-meta mono">Select any data line item to inspect live BFT reporter slots and cryptographic HTTP provenance.</div></div>`;
    return;
  }

  const domMeta = DOMAIN_META[feed.connectorKind] || {};
  const subItems = unpackFeedSubLineItems(feed, feed.state?.bftCovariates || 0n);
  const det = state.selectedDetails?.feedId === feed.feedId ? state.selectedDetails.data : null;
  const repByAddr = new Map(state.reporters.map((r) => [r.identityAddr.toLowerCase(), r]));

  const slotsHtml = (det?.slots || [])
    .map((s) => {
      const repProf = repByAddr.get(s.reporter.toLowerCase());
      const aSlot = repProf ? repProf.agencySlot : s.slotIndex;
      const agencyName =
        domMeta.slotSources?.[aSlot % 5] || repProf?.endpointLabel || `Agency Slot #${aSlot}`;
      let slotValStr = '—';
      if (feed.schemaKind === 1) slotValStr = formatScalarValue(feed, s.scalarX100);
      else if (feed.schemaKind === 2) slotValStr = `Out #${s.outcomeCode} (${s.scoreA}:${s.scoreB})`;
      else slotValStr = `${s.rawDigest.slice(0, 14)}…`;

      const bondUsd = repProf ? (repProf.stakedBondUnits / 10000).toFixed(0) : '500';
      return `
        <div class="so-slot-row">
          <div class="so-slot-top">
            <strong>Slot #${aSlot} · <span class="text-cyan mono">${escapeHtml(agencyName)}</span></strong>
            <strong class="mono text-emerald">${escapeHtml(slotValStr)}</strong>
          </div>
          <div class="so-slot-sub mono">
            <span>ID ${shortAddr(s.reporter)} · $${bondUsd} PUSD</span>
            <span>Blk #${s.lastBlock}</span>
          </div>
          <div class="so-slot-sub mono" style="font-size:10px;">
            <span>HTTP keccak256: ${s.rawDigest.slice(0, 22)}…</span>
            <span>${s.slashed ? '⚠️ SLASHED' : '✓ Honest'}</span>
          </div>
        </div>
      `;
    })
    .join('');

  el.innerHTML = `
    <div class="so-card">
      <div class="so-card-hdr">
        <div>
          <div class="so-eyebrow mono">${escapeHtml(domMeta.code || 'SUPER_ORACLE')} · LIVE X-RAY</div>
          <h3 class="so-card-title">${escapeHtml(feed.label)}</h3>
        </div>
        <span class="so-badge mono">Quorum ${feed.state?.activeCount || 0}/${feed.quorumM}</span>
      </div>

      <div class="so-hero-readout">
        <div class="so-hero-big mono">${escapeHtml(formatPrimaryConsensus(feed))}</div>
        <div class="so-hero-meta mono">
          Seq #${feed.state?.seq || 0} · Spread ±${((feed.state?.spreadX100 || 0) / 100).toFixed(2)}
        </div>
      </div>

      <div class="so-breakdown-grid">
        <div class="so-bbox">
          <div class="so-bbox-lbl">Category</div>
          <div class="so-bbox-val">${escapeHtml(classifyFeedCategory(feed))}</div>
        </div>
        <div class="so-bbox">
          <div class="so-bbox-lbl">Cadence / Bond</div>
          <div class="so-bbox-val mono">${feed.cadenceBlocks} blks · $${((feed.minBondUnits || 1000000) / 10000).toFixed(0)} PUSD</div>
        </div>
        ${subItems
          .map(
            ([k, v]) => `
            <div class="so-bbox">
              <div class="so-bbox-lbl">${escapeHtml(k)}</div>
              <div class="so-bbox-val mono">${escapeHtml(v)}</div>
            </div>
          `
          )
          .join('')}
      </div>

      ${det ? buildHistorySparklineSvg(feed, det.history) : ''}

      <div>
        <div class="so-eyebrow mono" style="margin-bottom:6px;">
          PER-AGENCY BFT REPORTER SLOTS (${det?.slots?.length ?? feed.state?.activeCount ?? 0})
        </div>
        <div class="so-slots-list">
          ${slotsHtml || '<div class="so-hero-meta mono">Loading per-agency slot attestations…</div>'}
        </div>
      </div>

      <div>
        <div class="so-eyebrow mono" style="margin-bottom:4px;">ON-CHAIN FEED SPEC (<code>OracleRegistry</code>)</div>
        <div class="so-params-code mono">feedId: ${feed.feedId}\nparams: ${escapeHtml(feed.paramsJson)}</div>
      </div>
    </div>
  `;
}

function renderReportersPool() {
  const listEl = document.getElementById('soReportersList');
  if (!listEl) return;
  if (!state.reporters.length) {
    listEl.innerHTML = `<div class="so-hero-meta mono">No reporters found.</div>`;
    return;
  }
  listEl.innerHTML = state.reporters
    .map((r) => {
      const bondUsd = (r.stakedBondUnits / 10000).toFixed(2);
      const capsHex = '0x' + r.capabilitiesMask.toString(16);
      return `
        <div class="so-slot-row">
          <div class="so-slot-top">
            <strong>${escapeHtml(r.endpointLabel || `Reporter Slot #${r.agencySlot}`)}</strong>
            <span class="text-emerald mono">$${bondUsd} PUSD</span>
          </div>
          <div class="so-slot-sub mono">
            <span>${shortAddr(r.identityAddr)} · Slot #${r.agencySlot} · Caps ${capsHex}</span>
            <span>${r.reportsCount} reports · ${r.slashesCount} slashes</span>
          </div>
        </div>
      `;
    })
    .join('');
}

async function loadSelectedFeedDetails() {
  if (!state.selectedKey || state.selectedKey.startsWith('bank:')) {
    renderInspector();
    return;
  }
  const feed = (state.overview?.feeds || []).find((f) => f.feedId === state.selectedKey);
  if (!feed) return;
  const reqId = feed.feedId;
  state.loadingDetailsFor = reqId;
  try {
    const det = await soClient.fetchFeedDetails(feed.feedId, feed.targetOracle);
    if (state.loadingDetailsFor === reqId && det) {
      state.selectedDetails = { feedId: reqId, data: det };
      renderInspector();
    }
  } catch (_) {}
}

let oracleWatcher = null;

async function refreshAll() {
  try {
    const [overview, reporters] = await Promise.all([
      soClient.fetchOverview(),
      soClient.fetchReporters(),
    ]);
    if (overview) {
      const now = Date.now();
      const hadPrior = state.prevFeedSig.size > 0;
      for (const f of overview.feeds) {
        const st = f.state;
        const sig = st
          ? `${st.seq}:${st.medianScalarX100}:${st.consensusOutcome}:${st.consensusDigest}`
          : 'none';
        const prev = state.prevFeedSig.get(f.feedId);
        if (hadPrior && prev && prev !== sig) {
          state.flashUntilByFeed.set(f.feedId, now + 1800);
        }
        state.prevFeedSig.set(f.feedId, sig);
      }

      state.overview = overview;
      if (!state.selectedKey && overview.feeds.length > 0) {
        // Default-select S&P 500 or Changi Flights for an immediate rich X-ray!
        const sp500 = overview.feeds.find((f) => f.connectorKind === 8);
        state.selectedKey = (sp500 || overview.feeds[0]).feedId;
      }

      const addrKey = `${overview.oracleAddr || ''}:${overview.registryAddr || ''}`;
      if (addrKey !== state.watchedAddrsKey && overview.oracleAddr) {
        state.watchedAddrsKey = addrKey;
        oracleWatcher?.refreshFilter?.();
      }
    }
    state.reporters = reporters || [];
    renderTopMetrics();
    renderCatalog();
    renderReportersPool();
    await loadSelectedFeedDetails();
  } catch (err) {
    showToast(`RPC sync warning: ${err?.message || err}`);
  }
}

// ============================================================================
// BOOTSTRAP & INTERACTIVE EVENTS
// ============================================================================

const headerCtrl = mountSlxUnifiedHeader({
  mountContainer: document.getElementById('slxUnifiedHeaderMount'),
  wallet,
  activeAppId: 'super-oracle',
  title: 'SuperOracle — Universal 21-Domain BFT Data & Banking Gateway',
  subtitle:
    'Stateless OracleRegistry · Bonded M-of-N SuperOracle HFS · 45+ Public Data Sources + Banking Rails',
  rpcUrlFn: () => rpcUrl,
  onWalletSwitch: () => refreshAll(),
});

document.getElementById('soPillarTabs').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-pillar]');
  if (!btn) return;
  state.activePillar = btn.getAttribute('data-pillar') || 'all';
  for (const el of document.querySelectorAll('.so-pillar-btn')) {
    el.classList.toggle('active', el === btn);
  }
  renderCatalog();
});

document.getElementById('inpFeedSearch').addEventListener('input', (ev) => {
  state.searchQuery = ev.target.value || '';
  renderCatalog();
});

document.getElementById('btnRefreshNow').addEventListener('click', () => refreshAll());

document.getElementById('soCatalogContainer').addEventListener('click', (ev) => {
  const row = ev.target.closest('[data-select-feed]');
  if (!row) return;
  state.selectedKey = row.getAttribute('data-select-feed') || '';
  renderCatalog();
  renderInspector();
  loadSelectedFeedDetails();
});

// Modal handlers
const modalEl = document.getElementById('soRegisterModal');
document.getElementById('btnOpenRegisterModal').addEventListener('click', () => {
  modalEl.style.display = 'grid';
});
document.getElementById('btnCloseRegisterModal').addEventListener('click', () => {
  modalEl.style.display = 'none';
});
document.getElementById('btnCancelRegisterModal').addEventListener('click', () => {
  modalEl.style.display = 'none';
});

document.getElementById('selRegConnector').addEventListener('change', (ev) => {
  const cid = Number(ev.target.value);
  const preset = REGISTER_PRESETS[cid];
  if (preset) {
    document.getElementById('inpRegKey').value = preset.key;
    document.getElementById('inpRegLabel').value = preset.label;
    document.getElementById('inpRegCadence').value = String(preset.cadence);
    document.getElementById('inpRegParams').value = preset.params;
  }
});

document.getElementById('formRegisterFeed').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (state.busy) return;
  state.busy = true;
  try {
    const connId = Number(document.getElementById('selRegConnector').value);
    const key = document.getElementById('inpRegKey').value.trim();
    const label = document.getElementById('inpRegLabel').value.trim();
    const quorumM = Number(document.getElementById('inpRegQuorum').value || 3);
    const cadenceBlocks = Number(document.getElementById('inpRegCadence').value || 14);
    const paramsRaw = document.getElementById('inpRegParams').value.trim();
    JSON.parse(paramsRaw); // validate JSON

    const domCode = DOMAIN_META[connId]?.code || `CONN_${connId}`;
    const schemaKind =
      connId === SUPER_ORACLE_CONNECTORS.SPORTS_EVENTS
        ? SUPER_ORACLE_SCHEMAS.DISCRETE_OUTCOME
        : connId === SUPER_ORACLE_CONNECTORS.WEBHOOK_DIGEST
          ? SUPER_ORACLE_SCHEMAS.BYTES32_DIGEST
          : SUPER_ORACLE_SCHEMAS.SCALAR_I64_STREAM;
    const feedId = deriveSuperOracleFeedId(domCode, key);

    showToast(`⏳ Registering '${label}' on OracleRegistry ($0.00 gas)…`);
    await soClient.registerFeedOnChain(wallet, {
      feedId,
      schemaKind,
      connectorKind: connId,
      quorumM,
      cadenceBlocks,
      maxDeviationX100: 5000,
      label,
      paramsJson: paramsRaw,
    });
    modalEl.style.display = 'none';
    state.selectedKey = feedId;
    await refreshAll();
    showToast(`✅ Registered '${label}'! Running superoracle nodes will attest it automatically.`);
  } catch (err) {
    showToast(`🚫 Register failed: ${err?.message || err}`);
  } finally {
    state.busy = false;
  }
});

oracleWatcher = slxWatchChainApp({
  rpcUrl: () => rpcUrl,
  filter: () => {
    const addrs = [state.overview?.oracleAddr, state.overview?.registryAddr].filter(Boolean);
    return addrs.length ? { address: addrs } : null;
  },
  onHead: (head) => {
    if (head?.blockNumberNum && state.overview && head.blockNumberNum > state.overview.currentBlock) {
      state.overview.currentBlock = head.blockNumberNum;
      renderTopMetrics();
    }
  },
  onLog: (lg) => {
    if (!lg?.isBackfill) {
      oracleWatcher?.triggerRefresh?.({ source: 'log', blockNumber: lg.blockNumberNum || 0 });
    }
  },
  onRefresh: () => refreshAll(),
  offlineFallbackMs: 4500,
});
refreshAll();
headerCtrl?.refresh?.();
