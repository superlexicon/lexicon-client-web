# WeatherShield v2.2 — Parametric Weather, Natural Disaster & Cat-Bond Exchange

**WeatherShield** (`app-sources/weather-insurance/`) is a zero-float Rust/WASM parametric insurance, reinsurance, and secondary catastrophe-bond exchange running natively on SuperLexicon Subnet 1. Rather than relisting external weather derivative quotes, WeatherShield combines **live multi-agency geophysical/meteorological HTTPS telemetry**, an **embedded 3,387-byte multi-decade quantitative pricing engine (`WeatherQModel` v2.0)**, **3-of-5 BFT median settlement with outlier slashing**, and **100% statutory reserve escrow with post-cutoff Live-Cat (`ΔOI ≤ 0`) secondary trading**.

> **Interactive In-App Documentation & Live Verifier:** Open `/app/weather-insurance#docs` (or click **📖 Architecture, Live Feeds & Quantitative Spec** inside WeatherShield) to inspect live Subnet 1 reporter block attestations, `keccak256` HTTP payload digests, and direct browser-to-agency cross-checks in real time.

---

## 1. Live Multi-Agency Telemetry Pipeline (`src/sim/weather_ai.rs`)

Each Subnet 1 validator runs **Engine 12**, polling real-world public scientific and government endpoints via non-blocking background caches (`120s–180s` TTL per `(lat, lon)` coordinate). Every signed `submitPhysicalTelemetry` and `submitFinalMeasurement` call commits `obs_hash = keccak256(raw_http_body)` on-chain. Zero synthetic random-walk generators exist anywhere in the stack.

| Peril Domain | Metrics (`metric_kind`) | Live External HTTPS Endpoints | 5 Independent Agency Models / Networks | Failover & Extraction Details |
| :--- | :--- | :--- | :--- | :--- |
| **Synoptic Weather & Wildfire** | `1` Rainfall (`mm`), `2` Wind Gust (`km/h`), `3` Max Temp (`°C`), `4` Frost Temp (`°C`), `5` Mean Wind (`km/h`), `6` Pressure (`hPa`), `9` Wildfire (`FWI`) | `https://api.open-meteo.com/v1/forecast`<br>`https://air-quality-api.open-meteo.com/v1/air-quality` | `ecmwf_ifs025` (ECMWF), `gfs_seamless` (NOAA), `icon_seamless` (DWD), `jma_seamless` (JMA), `gem_seamless` (ECCC) + Copernicus CAMS `pm2_5` | `180s` cache TTL. Automatic WMO failover to **Norwegian Meteorological Institute** (`https://api.met.no/weatherapi/locationforecast/2.0/complete`, ECMWF HRES) if Open-Meteo's free multi-model endpoint returns HTTP 429. |
| **Seismological Fault & ETAS** | `7` Moment Magnitude (`Mw`) | `https://earthquake.usgs.gov/fdsnws/event/1/query`<br>`https://www.seismicportal.eu/fdsnws/event/1/query`<br>`https://geofon.gfz-potsdam.de/fdsnws/event/1/query`<br>`https://webservices.ingv.it/fdsnws/event/1/query`<br>`https://earthquakescanada.nrcan.gc.ca/fdsnws/event/1/query` | **USGS ComCat NEIC** (USA), **EMSC** (Europe), **GFZ GEOFON** (Germany), **INGV** (Italy), **NRCan** (Canada) | `120s` cache TTL. Queries 30-day FDSNWS earthquake catalogs within a `480 km` Haversine radius; extracts 24h/7d peak `Mw`, `M ≥ 3.5` foreshock swarm count, and hypocenter depth. |
| **Riverine Flood** | `8` River Discharge (`m³/s`) | `https://flood-api.open-meteo.com/v1/flood` | Copernicus **ECMWF GloFAS v4**: Control, Mean, Median, P25, P75 | `120s` cache TTL. Evaluates a 5-point `±0.025°` thalweg search cross around `(lat, lon)` to snap onto the mainstem river channel pixel. |
| **Coastal Cyclone Wave & Surge** | `10` Significant Wave Surge (`m`) | `https://marine-api.open-meteo.com/v1/marine` | `ecmwf_wam025`, `ncep_gfswave025` (NOAA), `dwd_gwam`, `meteofrance_currents`, `ERA5-Ocean` | `120s` cache TTL. Streams significant wave height (`m`) and Sea Surface Temperature (`°C`) convective fuel covariate. |
| **Seasonal Cat-Bond Priors** | `submitRegimePrior` (`source_kind = 1`) | `https://seasonal-api.open-meteo.com/v1/seasonal` | Copernicus **ECMWF-SEAS5** 51-Member Daily Ensemble (`member01..50`) | `600`-block cadence. Computes 90-day ensemble mean shift `Δμ`, dispersion scale `σ×`, and tail bonus `+Δλ` strictly separated from post-event claim settlement. |

---

## 2. Custom On-Chain Quantitative Pricing Engine (`WeatherQModel` v2.0)

Compiled directly inside `examples/weather-oracle/src/qmodel.rs` (`#![deny(clippy::float_arithmetic)]`), `WeatherQModel` v2.0 prices arbitrary parametric perils in deterministic integer arithmetic:

1. **Offline Archive Distillation (`3,387` Bytes, `QMODEL_WEIGHTS_HASH = 0x3414277f…fc3b`):**
   - **10-Year ECMWF ERA5 Reanalysis (`2015–2024`, `29,224` station-days):** 2-harmonic seasonal Fourier coefficients for mean and volatility across 8 Köppen-Synoptic regimes.
   - **40-Year USGS ComCat Catalog (`1985–2024`):** Truncated Aki-Utsu Gutenberg-Richter `(a, b, M_max)` parameters across 8 tectonic megathrust/transform fault provinces.
   - **40-Year Copernicus GloFAS v4 Archive (`1985–2024`):** Log-Gumbel extreme river discharge baselines (`m³/s`).
   - **10-Year ERA5-Ocean Archive (`2015–2024`):** Coastal cyclone significant wave surge baselines.
2. **Horizon-Aware Bayesian Shrinkage:** Blends `86%` live 5-agency NWP at short horizons (`≤ 72h`), decaying smoothly to `12%` NWP + `88%` Climatology & `ECMWF-SEAS5` seasonal priors on 30–180 day Cat Bonds.
3. **Epistemic Model-Disagreement Penalty (`2.20 × MAD`):** Widens effective tail volatility whenever the 5 agency models diverge on storm track or intensity.
4. **Physical Covariate & ETAS Amplification:** Scales tail dispersion from barometric pressure drop, 7-day Omori-Utsu foreshock swarm clustering, antecedent river discharge, or warm SSTs.
5. **17-Point Stratified Quantile Integration & Wang Distortion:** Integrates exact Binary Cliff or Proportional Linear Ramp payoffs over heavy-tailed Z-knots to compute **Pure Actuarial Loss `Eᴾ[Payout]`**, then applies Wang's proportional-hazards transform `S*(x) = Φ(Φ⁻¹(S(x)) + λ)` to compute the **Catastrophe Technical Rate `Eℚ[Payout]`**.

---

## 3. 3-of-5 BFT Oracle Quorum, Sharding & Outlier Slashing (`weather_oracle.wasm` v2.0)

- **Collision-Free Validator Sharding:** Each of the 5 sovereign agency identities (`SLX_WEATHER_ORACLE_REP_V1:0..4`) and 4 underwriting syndicates (`SLX_WEATHER_SYNDICATE_V1:0..3`) is derived so `tail_u64(eoa_addr) % 4 == validator_rank`, ensuring every Subnet 1 validator signs exclusively for its own shard with zero mempool nonce collisions.
- **Bonded BFT Median & Slashing:** Every reporter locks `$20.00 USD-INS` via `stakeReporterBond`. At `coverage_end_block`, `quorum_m = 3` `submitFinalMeasurement` calls lock the sorted BFT median and open `challenge_blocks`. Upon `finalizePeril`, any reporter deviating from the BFT median by more than `max_deviation_x100` has **50% of its staked bond automatically slashed**.

---

## 4. Statutory Escrow, Batch Clearing & Live-Cat Secondary DEX (`weather_insurance.wasm` v2.1)

- **100% Prefunded Statutory Reserve:** Every `$1.00` coverage lot locks `Policyholder Premium (R) + Underwriter Reserve ($1 - R) = $1.000000 USD-INS` upfront in the contract's sovereign `escrowIdentity` (`0%` counterparty default risk).
- **Binary Cliff & Proportional Linear Ramp:** Supports both `0% / 100%` binary triggers and proportional `clamp((x - attach) / (exhaust - attach), 0, 100%)` catastrophe bond ramps with exact integer conservation (`claim + refund == $1.000000`).
- **MEV-Proof Uniform Batch Clearing:** Orders rest for at least 1 block (`order.created_block < current_block`) and clear at a single uniform surplus-maximizing rate.
- **`$0`-Extra-Cash Secondary Exits:** Active policyholders sell coverage via `assignPolicy` (collateralized by locked long lots); active underwriters cede risk via `buyReinsurance` (collateralized by locked statutory reserve via atomic reserve novation).
- **Post-Cutoff Live-Cat Secondary Transfers (`ΔOI ≤ 0`):** At `trading_cutoff_block`, stale primary orders are automatically pruned and refunded to prevent adverse selection. Between `trading_cutoff_block` and `coverage_end_block`, `assignPolicy`, `buyReinsurance`, `buySecondaryPolicy`, and `underwriteReinsurance` clear via two-cohort matching (`eff_demand = b_close + min(b_takeover, a_close)`, `eff_supply = a_close + min(a_takeover, b_close)`), strictly enforcing `ΔOI ≤ 0`.

---

## 5. Deployed Subnet 1 Manifest

- **`WeatherInsurance` v2.1:** `0x912bd4e4b6e6b72bf37c1aa387be34e454472ffd` (`codeHash = 0x29cf2a345304405165df9e7c8e3fe561d89be9255101adf1a1ee18f46bebf316`)
- **`WeatherOracle` v2.0:** `0xed3c7b6b1b8eee8eb354ff3cdce67baad37226aa` (`codeHash = 0x8965f17c6d392784819518bc576a838343154224a782f9d5131441dc2f1b434b`)
- **Statutory Quote Ledger (`USD-INS`):** `0xf4b41077b20cfcbeb5f269ca4bf4999e46c75bc6`
- **Zero-Redeploy `0x0101` Self-Bundling:** `scripts/pack-app-bundles.py` inlines `packages/sdk/src/weather-insurance.js` into `globalThis.__SLX_BUNDLE_SDK_WEATHER_INSURANCE__`, allowing un-redeployed static Host Shells to verify and mount `weather-insurance.html.gz` directly from `UI_BUNDLE_STORE` (`0x0101`).
