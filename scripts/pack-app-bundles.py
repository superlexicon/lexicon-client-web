#!/usr/bin/env python3
"""
SuperLexicon Content-Addressed HFS App Bundle Packer (`scripts/pack-app-bundles.py`)

Packages all 21 core SuperLexicon HFS use-case UIs into deterministic `gzip` single-file HTML
bundles (`public/app-bundles/<slug>.html.gz`), computes exact Ethereum/Lexicon `Keccak-256` (`0x01`
domain separator) `uiHash` digests, writes `public/app-bundles/manifest.json`, and emits lightweight
Universal Host Runner stubs for `/<slug>.html` so every use-case UI runs dynamically through the HFS
App Store architecture.
"""

import gzip
import io
import json
import pathlib
import re
import shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP_SOURCES_DIR = ROOT / "app-sources"
OUT_BUNDLES_DIR = ROOT / "public" / "app-bundles"
CONTRACTS_DIR = ROOT / "public" / "contracts"
ASSETS_DIR = ROOT / "public" / "assets"
SRC_DIR = ROOT / "src"

MIME_BY_EXT = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".gif": "image/gif",
    ".avif": "image/avif",
}
MAX_ONCHAIN_ASSET_BYTES = 262_144  # 256 KiB per 0x0101 blob

# ---------------------------------------------------------------------------
# Exact Pure-Python Keccak-256 (Ethereum / SuperLexicon 0x01 Domain Byte)
# ---------------------------------------------------------------------------
_RC = [
    0x0000000000000001, 0x0000000000008082, 0x800000000000808A, 0x8000000080008000,
    0x000000000000808B, 0x0000000080000001, 0x8000000080008081, 0x8000000000008009,
    0x000000000000008A, 0x0000000000000088, 0x0000000080008009, 0x000000008000000A,
    0x000000008000808B, 0x800000000000008B, 0x8000000000008089, 0x8000000000008003,
    0x8000000000008002, 0x8000000000000080, 0x000000000000800A, 0x800000008000000A,
    0x8000000080008081, 0x8000000000008080, 0x0000000080000001, 0x8000000080008008,
]
_ROTC = [1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44]
_PILN = [10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1]
_MASK64 = 0xFFFFFFFFFFFFFFFF


def _rotl64(x: int, n: int) -> int:
    return ((x << n) | (x >> (64 - n))) & _MASK64


def _keccak_f1600(st: list[int]) -> None:
    for r in range(24):
        bc = [st[i] ^ st[i + 5] ^ st[i + 10] ^ st[i + 15] ^ st[i + 20] for i in range(5)]
        for i in range(5):
            t = bc[(i + 4) % 5] ^ _rotl64(bc[(i + 1) % 5], 1)
            for j in range(0, 25, 5):
                st[j + i] ^= t
        t = st[1]
        for i in range(24):
            j = _PILN[i]
            st[j], t = _rotl64(t, _ROTC[i]), st[j]
        for j in range(0, 25, 5):
            row = st[j : j + 5]
            for i in range(5):
                st[j + i] ^= ((~row[(i + 1) % 5]) & _MASK64) & row[(i + 2) % 5]
        st[0] ^= _RC[r]


def keccak256_hex(data: bytes) -> str:
    st = [0] * 25
    rate = 136
    mv = memoryview(data)
    off = 0
    while off + rate <= len(mv):
        blk = mv[off : off + rate]
        for lane in range(17):
            st[lane] ^= int.from_bytes(blk[lane * 8 : (lane + 1) * 8], "little")
        _keccak_f1600(st)
        off += rate
    rem = bytearray(rate)
    tail = mv[off:]
    rem[: len(tail)] = tail
    rem[len(tail)] ^= 0x01
    rem[rate - 1] ^= 0x80
    for lane in range(17):
        st[lane] ^= int.from_bytes(rem[lane * 8 : (lane + 1) * 8], "little")
    _keccak_f1600(st)
    out = bytearray(32)
    for lane in range(4):
        out[lane * 8 : (lane + 1) * 8] = st[lane].to_bytes(8, "little")
    return "0x" + out.hex()


assert (
    keccak256_hex(b"")
    == "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"
), "Keccak-256 self-test failed"


def deterministic_gzip(raw_bytes: bytes) -> bytes:
    buf = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=buf, compresslevel=9, mtime=0) as gz:
        gz.write(raw_bytes)
    return buf.getvalue()


CORE_APPS = [
    # 1. Personal: Persona, LexiComm, Dataroom, SecretVote
    {
        "slug": "persona",
        "title": "Persona",
        "icon": "🪪",
        "category": 1,
        "version": "2.0.0",
        "summary": "Keypair & devices management, master key & video-selfie recovery, HFS contract whitelisting, and generic HFS contract associations with live fiat balances, shareholdings, and transactions.",
        "wasmKey": "identity",
        "wasmFile": "identity.wasm",
        "instKey": "identityRegistry",
        "hasCss": True,
    },
    {
        "slug": "telephony",
        "title": "LexiComm — Social Network, Groups, DMs & Live Broadcast",
        "icon": "🌐",
        "category": 1,
        "version": "5.0.0",
        "summary": "Interactive Social Network diagram, Slack/Discord-style Communications Groups, 1:1 Direct Messages, built-in audio/video calls, multi-speaker Live Broadcasts, and screen/window sharing.",
        "wasmKey": "webrtc_signal",
        "wasmFile": "webrtc_signal.wasm",
        "instKey": "",
        "defaultHfsPath": ("webrtcSignal", "contractAddr"),
        "hasCss": True,
    },
    {
        "slug": "vault",
        "title": "Dataroom — Encrypted Files, Archives & Data Rooms",
        "icon": "🗄️",
        "category": 1,
        "version": "3.1.0",
        "summary": "Publish encrypted .slxvault files & multi-file ZIP archives with 0 bytes on-chain, Dual-Radio-ready 16 KiB Merkle chunks, E2EE access requests, and per-Identity ML-KEM-1024 + X25519 grants.",
        "wasmKey": "diligence_vault",
        "wasmFile": "diligence_vault.wasm",
        "instKey": "",
        "defaultHfsPath": ("cipherVault", "contractAddr"),
        "inlineSdkModule": ("packages/sdk/src/diligence-vault.js", "__SLX_BUNDLE_SDK_DILIGENCE_VAULT__"),
        "hasCss": True,
    },
    {
        "slug": "ballot",
        "title": "SecretVote — Verifiable Secret Ballot",
        "icon": "🗳️",
        "category": 1,
        "version": "2.3.0",
        "summary": "Threshold ElGamal homomorphic encrypted tallying and zero-knowledge 1-hot ballot validity proofs.",
        "wasmKey": "secret_ballot",
        "wasmFile": "secret_ballot.wasm",
        "instKey": "",
        "hasCss": True,
    },
    # 2. Corporate: Charter, IFRS Books
    {
        "slug": "charter",
        "title": "Charter — Corporate Governance",
        "icon": "🏛️",
        "category": 2,
        "version": "2.5.2",
        "summary": "Statutory corporate constitution, multi-stage board quorums, PaperUSD (PUSD) share issuance, and 3-window ROFR/Tag-Along auctions.",
        "wasmKey": "corporate_charter",
        "wasmFile": "corporate_charter.wasm",
        "instKey": "corporateCharter",
        "regulatedProfile": "corporate_securities",
        "hasCss": False,
    },
    {
        "slug": "accounting",
        "title": "IFRS Books — Double-Entry & Confidential Accounting",
        "icon": "📒",
        "category": 2,
        "version": "2.5.2",
        "summary": "Double-entry IAS/IFRS PaperUSD (PUSD) financial statements, ElGamal homomorphic category balances, and Bulletproof range proofs.",
        "wasmKey": "accounting_ledger",
        "wasmFile": "accounting_ledger.wasm",
        "instKey": "accountingLedger",
        "regulatedProfile": "banking_payments",
        "hasCss": True,
    },
    # 3. E-commerce: Storefront, Launchpad
    {
        "slug": "commerce",
        "title": "Storefront — Retail & B2B Catalog",
        "icon": "🛒",
        "category": 3,
        "version": "2.3.2",
        "summary": "On-chain ProductLedger retail & B2B bulk catalog settled in PaperUSD (PUSD) with atomic double-entry IFRS revenue & COGS posting.",
        "wasmKey": "product_ledger",
        "wasmFile": "product_ledger.wasm",
        "instKey": "productLedger",
        "regulatedProfile": "banking_payments",
        "hasCss": False,
    },
    {
        "slug": "crowdfunding",
        "title": "Launchpad — Charter-Governed Pre-Order Vault",
        "icon": "🚀",
        "category": 3,
        "version": "3.3.1",
        "summary": "Two-Stage Pre-Order Launchpad & Campaign Studio: deploy an on-chain STATE_DRAFT campaign, upload verified on-chain photos, complete product story/specs/risks & readiness checklist, and ratify live via CorporateCharter Board Resolution.",
        "wasmKey": "crowdfunding",
        "wasmFile": "crowdfunding.wasm",
        "instKey": "",
        "inlineSdkModule": ("packages/sdk/src/crowdfunding.js", "__SLX_BUNDLE_SDK_CROWDFUNDING__"),
        "regulatedProfile": "corporate_securities",
        "hasCss": True,
    },
    # 4. Secondary Markets: dCLOB DEX, WeatherShield, TransitDEX
    {
        "slug": "dex",
        "title": "dCLOB DEX — LULD Circuit Breakers & MEV-Proof CLOB",
        "icon": "📈",
        "category": 4,
        "version": "3.2.0",
        "summary": "Multi-asset Central Limit Order Book (CLOB) with LULD Crash/Spike & Governance Circuit Breakers, discrete-time MEV-proof batch matching, and atomic Equity / PaperUSD (PUSD) settlement.",
        "wasmKey": "dex_clob",
        "wasmFile": "dex_clob.wasm",
        "instKey": "",
        "defaultHfsPath": ("circuitBreakerDex", "dexClob"),
        "inlineSdkModule": ("packages/sdk/src/betting-exchange.js", "__SLX_BUNDLE_SDK_BETTING_EXCHANGE__"),
        "regulatedProfile": "investment_finance",
        "hasCss": False,
    },
    {
        "slug": "weather-insurance",
        "title": "WeatherShield — Markov Weather & Cat-Bond Exchange",
        "icon": "⛈️",
        "category": 4,
        "version": "3.0.2",
        "summary": "Simplified 2-column Top-3 Bids & Offers Weather and Natural Disaster Exchange powered by a 5-state non-homogeneous Markov regime-trajectory engine and 3-of-5 BFT multi-agency oracle.",
        "wasmKey": "weather_insurance",
        "wasmFile": "weather_insurance.wasm",
        "instKey": "",
        "defaultHfsPath": ("weatherInsurance", "contractAddr"),
        "inlineSdkModule": ("packages/sdk/src/weather-insurance.js", "__SLX_BUNDLE_SDK_WEATHER_INSURANCE__"),
        "regulatedProfile": "parametric_insurance",
        "hasCss": True,
    },
    {
        "slug": "rides",
        "title": "TransitDEX — Ride Service Futures",
        "icon": "🚖",
        "category": 4,
        "version": "1.2.2",
        "summary": "6-zone Singapore Ride Service Futures exchange with Top-3 Bid/Ask ladder, non-overlapping district map, and PaperUSD (PUSD) physical delivery escrow.",
        "wasmKey": "ride_exchange",
        "wasmFile": "ride_exchange.wasm",
        "instKey": "",
        "defaultHfsPath": ("rideExchange", "contractAddr"),
        "regulatedProfile": "mobility_telecom",
        "hasCss": True,
    },
    # 5. External Systems: SuperOracle
    {
        "slug": "super-oracle",
        "title": "SuperOracle — 21-Domain BFT Data & Banking Explorer",
        "icon": "🛰️",
        "category": 5,
        "version": "1.2.3",
        "summary": "Visualizes all 21 public API & scraped BFT data domains (Yahoo Finance, SOFR/€STR, Suez/Malacca Maritime, Scraped AAA Fuel/EPEX Power, RIPE BGP/Cloud SLA, drand/BTC, CISA KEV/NASA Hazards, ADS-B Flights, WMO Weather) + Banking rails.",
        "wasmKey": "super_oracle",
        "wasmFile": "super_oracle.wasm",
        "instKey": "",
        "topLevelAddrKey": "superOracle",
        "inlineSdkModule": ("packages/sdk/src/super-oracle.js", "__SLX_BUNDLE_SDK_SUPER_ORACLE__"),
        "regulatedProfile": "banking_payments",
        "hasCss": True,
    },
    # 6. Software Engineer: HFS Studio, Code Auditor
    {
        "slug": "hfs-ide",
        "title": "HFS Studio — Rust Smart Contracts, Live UI & AI Copilot",
        "icon": "🛠️",
        "category": 6,
        "version": "1.1.1",
        "summary": "Full-stack #![no_std] Rust (hps-sdk) IDE with BYOK AI Copilot (Gemini, Z.ai, ChatGPT, Anthropic, Offline LLM) pre-loaded with hps-sdk/README.md, in-browser WASM VM, auto-wired window.HFS bridge, and 1-click Subnet 1 publisher.",
        "wasmKey": "app_store",
        "wasmFile": "app_store.wasm",
        "instKey": "",
        "inlineTextGlobals": [
            (
                [
                    "../haltproof-subroutines/crates/hps-sdk/README.md",
                    "app-sources/hfs-ide/hps-sdk-readme.md",
                ],
                "__SLX_HPS_SDK_README__",
            ),
        ],
        "hasCss": True,
    },
    {
        "slug": "code-auditor",
        "title": "Code Auditor — Verify HFS Safety & Fairness Before Engaging",
        "icon": "🛡️",
        "category": 6,
        "version": "1.0.0",
        "summary": "In-browser cryptographic & WebAssembly HFS auditor: verify live Keccak-256 bytecode & 0x0101 UI hashes, inspect host transfer/custody permissions, check VRF game fairness & determinism, and run pre-engagement Q&A.",
        "wasmKey": "hfs_registry",
        "wasmFile": "hfs_registry.wasm",
        "instKey": "",
        "hasCss": True,
    },
    # 7. Games: All 8 On-Chain Games
    {
        "slug": "lexi-world-cup",
        "title": "World Cup — Pitch Simulator & P2P Odds Exchange",
        "icon": "⚽",
        "category": 7,
        "version": "3.2.1",
        "summary": "Full 31-match sequential World Cup stepping 60s/block via Threshold ECVRF with top-and-center 2D spatiotemporal pitch, peer-to-peer 3-Back/3-Lay PUSD Odds Exchange, and live visualised match stats.",
        "wasmKey": "lexi_world_cup",
        "wasmFile": "lexi_world_cup.wasm",
        "instKey": "",
        "defaultHfsPath": ("lexiWorldCup", "contractAddr"),
        "inlineSdkModules": [
            ("packages/sdk/src/lexi-world-cup.js", "__SLX_BUNDLE_SDK_LEXI_WORLD_CUP__"),
            ("packages/sdk/src/betting-exchange.js", "__SLX_BUNDLE_SDK_BETTING_EXCHANGE__"),
        ],
        "regulatedProfile": "wagering_exchange",
        "hasCss": True,
    },
    {
        "slug": "battleship",
        "title": "Phantom Fleet Naval Arena",
        "icon": "⚓",
        "category": 7,
        "version": "2.4.1",
        "summary": "Real-time 100-player naval warfare on deterministic Haltproof WASM subroutines with live fleet comms.",
        "wasmKey": "battleship",
        "wasmFile": "battleship.wasm",
        "instKey": "",
        "hasCss": True,
    },
    {
        "slug": "cipher-noir",
        "title": "Cipher Noir ZK Deduction",
        "icon": "🔐",
        "category": 7,
        "version": "2.3.1",
        "summary": "Arbiter-free mental poker and zero-knowledge cryptographic espionage deduction at the Geneva Clearinghouse.",
        "wasmKey": "cipher_noir",
        "wasmFile": "cipher-noir.wasm",
        "instKey": "",
        "hasCss": True,
    },
    {
        "slug": "hegemony",
        "title": "Fractured Hegemony",
        "icon": "⬢",
        "category": 7,
        "version": "2.3.1",
        "summary": "Simultaneous commit-reveal global grand strategy and verifiable cross-bloc diplomacy.",
        "wasmKey": "hegemony",
        "wasmFile": "hegemony.wasm",
        "instKey": "",
        "hasCss": True,
    },
    {
        "slug": "lottery",
        "title": "Quantum 4D Threshold-VRF Jackpot",
        "icon": "🎰",
        "category": 7,
        "version": "2.4.1",
        "summary": "Provably fair PaperUSD (PUSD) 4D sweeps powered by validator-quorum Edwards25519 Chaum-Pedersen DLEQ + Lagrange threshold VRF.",
        "wasmKey": "lottery",
        "wasmFile": "lottery.wasm",
        "instKey": "",
        "regulatedProfile": "lottery_gaming",
        "hasCss": True,
    },
    {
        "slug": "volatile-voles",
        "title": "Volatile Voles — Chaotic Burrow Sabotage",
        "icon": "🐹",
        "category": 7,
        "version": "1.1.1",
        "summary": "2–5 player chaotic creature-collection & out-of-turn SQUEAK-NO! counter-stack card game with Baby Nest, Perks, Potato Hexes, and verified Identity HFS seats.",
        "wasmKey": "volatile_voles",
        "wasmFile": "volatile_voles.wasm",
        "instKey": "",
        "defaultHfsPath": ("volatileVoles", "contractAddr"),
        "hasCss": True,
    },
    {
        "slug": "jones",
        "title": "Jones in the Blockchain — Cyberpunk Life-Sim",
        "icon": "⚡",
        "category": 7,
        "version": "2.1.1",
        "summary": "Cyberpunk 1–4 player career, Cyber-U. & life-sim board game with a full illustrated 12-venue city map, overlaid interactive hitboxes, and 60-hour chrono-weeks!",
        "wasmKey": "jones_blockchain",
        "wasmFile": "jones_blockchain.wasm",
        "instKey": "",
        "defaultHfsPath": ("jonesBlockchain", "contractAddr"),
        "hasCss": True,
    },
    {
        "slug": "haltfree-ecosystem",
        "title": "Haltfree Ecosystem — Turn-Based Permaculture Game",
        "icon": "🌿",
        "category": 7,
        "version": "2.1.1",
        "summary": "Turn-based 60-FPS animated on-chain ecology game: play 8 seasonal rounds on Subnet 1 across the 2,400-year-old Chinese Mulberry-Dyke Carp Pond, Aztec Chinampas, Aquaponics & Mars Biodome!",
        "wasmKey": "haltfree_ecosystem",
        "wasmFile": "haltfree_ecosystem.wasm",
        "instKey": "",
        "defaultHfsPath": ("haltfreeEcosystem", "contractAddr"),
        "hasCss": True,
    },
    {
        "slug": "swarm-mesh",
        "title": "SwarmMesh — Autonomous Drone Swarm Subnet",
        "icon": "🛸",
        "category": 7,
        "version": "3.6.1",
        "summary": "Autonomous drone swarm simulation with unobstructed hexagon drone markers (decreasing battery-gauge border, Drone ID, signal bars inside radio limit & red dot outside radio limit), dynamic Home Base pads, Search & BDA progress, and Return-to-Base sync.",
        "wasmKey": "swarm_mesh",
        "wasmFile": "swarm_mesh.wasm",
        "instKey": "",
        "defaultHfsPath": ("swarmMesh", "contractAddr"),
        "hasCss": True,
    },
]

COMMUNITY_SANDBOX_APPS: list[dict] = []


def migrate_sources_if_needed() -> None:
    """
    Moves the 12 core use-case UIs (`<slug>.html`, `src/<slug>.js`, and optional `src/<slug>.css`)
    into `app-sources/<slug>/` on first run (idempotent on subsequent runs!).
    """
    APP_SOURCES_DIR.mkdir(parents=True, exist_ok=True)
    for spec in CORE_APPS:
        slug = spec["slug"]
        dest_dir = APP_SOURCES_DIR / slug
        dest_dir.mkdir(parents=True, exist_ok=True)

        root_html = ROOT / f"{slug}.html"
        src_js = SRC_DIR / f"{slug}.js"
        src_css = SRC_DIR / f"{slug}.css"

        target_html = dest_dir / "app.html"
        target_js = dest_dir / "app.js"
        target_css = dest_dir / "app.css"

        # Copy root_html -> app-sources/<slug>/app.html ONLY if root_html is not already a Host Stub
        if root_html.exists():
            txt = root_html.read_text()
            if "data-slx-app-slug=" not in txt:
                target_html.write_text(txt)

        if src_js.exists():
            shutil.move(str(src_js), str(target_js))

        if spec["hasCss"] and src_css.exists():
            shutil.move(str(src_css), str(target_css))

    for cspec in COMMUNITY_SANDBOX_APPS:
        cdir = APP_SOURCES_DIR / cspec["slug"]
        cdir.mkdir(parents=True, exist_ok=True)
        chtml = cdir / "app.html"
        if not chtml.exists():
            chtml.write_text(cspec["html"])


def collect_app_onchain_assets(raw_sources: str) -> tuple[dict, list[dict]]:
    """
    Scans `app.html + app.css + app.js` for `/assets/<subdir>/...` references, includes all files
    inside each referenced `public/assets/<subdir>/` directory (supporting dynamic template paths
    such as `/assets/cipher-noir/card_${id}.jpg`), verifies `<= 256 KiB` per blob, and computes
    `keccak256` digests for `UI_BUNDLE_STORE` (`0x0101`).
    """
    subdirs = sorted(set(re.findall(r"/assets/([a-zA-Z0-9_-]+)/", raw_sources)))
    inline_map: dict[str, dict] = {}
    manifest_list: list[dict] = []

    for sub in subdirs:
        dpath = ASSETS_DIR / sub
        if not dpath.is_dir():
            continue
        for fpath in sorted(dpath.iterdir()):
            if not fpath.is_file():
                continue
            data = fpath.read_bytes()
            if len(data) > MAX_ONCHAIN_ASSET_BYTES:
                raise ValueError(
                    f"Asset {fpath} is {len(data)} bytes (> {MAX_ONCHAIN_ASSET_BYTES} 0x0101 cap). Compress it first!"
                )
            ahash = keccak256_hex(data)
            mime = MIME_BY_EXT.get(fpath.suffix.lower(), "application/octet-stream")
            web_path = f"/assets/{sub}/{fpath.name}"
            inline_map[web_path] = {"hash": ahash, "mime": mime, "size": len(data)}
            manifest_list.append(
                {"path": web_path, "hash": ahash, "mime": mime, "size": len(data)}
            )
    return inline_map, manifest_list


def inline_sdk_module_to_global(sdk_rel_path: str, global_key: str) -> str:
    src = (ROOT / sdk_rel_path).read_text()
    # Rewrite relative SDK sibling imports (`from './crypto.js'`) to canonical `@superlexicon/sdk`
    src = re.sub(r"from\s+['\"]\./[^'\"]+\.js['\"]", "from '@superlexicon/sdk'", src)

    export_bindings: list[str] = []

    def _strip_decl_export(m: re.Match) -> str:
        kw = m.group(1)
        ident = m.group(2)
        export_bindings.append(ident)
        return f"{kw} {ident}"

    src = re.sub(
        r"^export\s+(const|let|var|async\s+function|function|class)\s+([A-Za-z_$][\w$]*)",
        _strip_decl_export,
        src,
        flags=re.M,
    )

    def _strip_block_export(m: re.Match) -> str:
        inner = m.group(1)
        for raw_part in inner.split(","):
            part = raw_part.strip()
            if not part:
                continue
            as_m = re.match(r"^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$", part)
            if as_m:
                export_bindings.append(f"{as_m.group(2)}: {as_m.group(1)}")
            else:
                export_bindings.append(part)
        return ""

    src = re.sub(r"^export\s*\{([\s\S]*?)\}\s*;?", _strip_block_export, src, flags=re.M)
    footer = f"\nglobalThis[{json.dumps(global_key)}] = Object.freeze({{\n  " + ",\n  ".join(export_bindings) + "\n});\n"
    return src + footer


def build_self_contained_core_html(spec: dict) -> tuple[str, list[dict]]:
    slug = spec["slug"]
    sdir = APP_SOURCES_DIR / slug
    raw_html = (sdir / "app.html").read_text()
    raw_js = (sdir / "app.js").read_text()
    raw_css = (sdir / "app.css").read_text() if (sdir / "app.css").exists() else ""

    inline_assets, manifest_assets = collect_app_onchain_assets(
        f"{raw_html}\n{raw_css}\n{raw_js}"
    )

    # Strip external local stylesheet links (`/src/...css`) and external `<script src="/src/...">` tags
    cleaned = re.sub(
        r'\s*<link[^>]+href=["\']/src/[^"\']+\.css["\'][^>]*/?>',
        "",
        raw_html,
        flags=re.I,
    )
    cleaned = re.sub(
        r'\s*<script[^>]+src=["\']/src/[^"\']+\.js["\'][^>]*>\s*</script>',
        "",
        cleaned,
        flags=re.I,
    )

    if inline_assets:
        assets_json = json.dumps(inline_assets, separators=(",", ":"), sort_keys=True)
        asset_tag = (
            f'\n  <script type="application/json" id="slx-bundle-assets">{assets_json}</script>\n'
        )
        cleaned = re.sub(r"</head>", lambda _: asset_tag + "</head>", cleaned, count=1, flags=re.I)

    # Escape accidental `</style` or `</script` inside embedded CSS/JS safely if needed
    if raw_css:
        style_block = f'\n  <style data-slx-bundle-css="{slug}">\n{raw_css}\n  </style>\n'
        cleaned = re.sub(r"</head>", lambda _: style_block + "</head>", cleaned, count=1, flags=re.I)

    sdk_script_block = ""
    for candidate_paths, global_key in spec.get("inlineTextGlobals") or []:
        paths = [candidate_paths] if isinstance(candidate_paths, str) else list(candidate_paths)
        resolved_txt = None
        for rel_p in paths:
            full_p = (ROOT / rel_p).resolve()
            if full_p.is_file():
                resolved_txt = full_p.read_text(encoding="utf-8")
                break
        if resolved_txt is None:
            raise FileNotFoundError(f"Missing inlineTextGlobals file for {slug}: {paths}")
        # Keep local repo fallback copy in sync if multiple candidate paths were provided
        if len(paths) >= 2:
            fallback_p = ROOT / paths[-1]
            if not fallback_p.exists() or fallback_p.read_text(encoding="utf-8") != resolved_txt:
                fallback_p.parent.mkdir(parents=True, exist_ok=True)
                fallback_p.write_text(resolved_txt, encoding="utf-8")
        safe_json_txt = re.sub(r"</script>", r"<\/script>", json.dumps(resolved_txt), flags=re.I)
        sdk_script_block += (
            f'\n  <script data-slx-bundle-text="{global_key}">'
            f"globalThis[{json.dumps(global_key)}] = {safe_json_txt};"
            f"</script>"
        )

    sdk_mods = list(spec.get("inlineSdkModules") or [])
    if spec.get("inlineSdkModule"):
        sdk_mods.append(spec["inlineSdkModule"])
    for idx, (sdk_rel, global_key) in enumerate(sdk_mods):
        sdk_js = inline_sdk_module_to_global(sdk_rel, global_key)
        safe_sdk_js = re.sub(r"</script>", r"<\/script>", sdk_js, flags=re.I)
        attr_val = slug if idx == 0 else f"{slug}-{idx}"
        sdk_script_block += f'\n  <script type="module" data-slx-bundle-sdk="{attr_val}">\n{safe_sdk_js}\n  </script>'

    # Note: In JS, escape literal `</script>` inside string literals if any exist (`<\/script>`)
    safe_js = re.sub(r"</script>", r"<\/script>", raw_js, flags=re.I)
    reg_block = ""
    if spec.get("regulatedProfile"):
        reg_src = (ROOT / "packages/sdk/src/ui/regulated-disclaimer.js").read_text(encoding="utf-8")
        safe_reg = re.sub(r"</script>", r"<\/script>", reg_src, flags=re.I)
        reg_block = (
            f'\n  <script type="module" data-slx-bundle-reg="{slug}">\n'
            f"{safe_reg}\n"
            f"mountRegulatedActivityDisclaimer({json.dumps(slug)}, {json.dumps(spec['regulatedProfile'])});\n"
            f"  </script>"
        )
    script_block = f'{sdk_script_block}\n  <script type="module" data-slx-bundle-entry="{slug}">\n{safe_js}\n  </script>{reg_block}\n'
    cleaned = re.sub(r"</body>", lambda _: script_block + "</body>", cleaned, count=1, flags=re.I)
    return cleaned, manifest_assets


def emit_host_stub_html(slug: str, title: str, icon: str) -> str:
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{icon} {title} — SuperLexicon HFS App</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/src/slx-wallet.css" />
  <link rel="stylesheet" href="/src/slx-inst.css" />
</head>
<body data-slx-app-slug="{slug}" style="margin:0;min-height:100vh;background:#050a14;color:#f8fafc;font-family:Inter,system-ui,-apple-system,sans-serif;">
  <script type="module" src="/src/app-host-boot.js"></script>
</body>
</html>
"""


def main() -> None:
    migrate_sources_if_needed()
    OUT_BUNDLES_DIR.mkdir(parents=True, exist_ok=True)

    deploy_json = json.loads((CONTRACTS_DIR / "subnet1-deployments.json").read_text())
    code_hashes = deploy_json.get("codeHashes", {})
    inst = deploy_json.get("institutional", {})

    manifest_apps = []
    app_id_seq = 1

    # 1. Pack all 12 Core System HFS Apps + write Universal Host Stubs to `/<slug>.html`
    for spec in CORE_APPS:
        slug = spec["slug"]
        full_html, manifest_assets = build_self_contained_core_html(spec)
        raw_bytes = full_html.encode("utf-8")
        gz_bytes = deterministic_gzip(raw_bytes)
        ui_hash = keccak256_hex(gz_bytes)
        slug_id = keccak256_hex(slug.encode("utf-8"))

        wasm_hash = code_hashes.get(spec["wasmKey"], "")
        if not wasm_hash and spec["wasmFile"] and (CONTRACTS_DIR / spec["wasmFile"]).exists():
            wasm_hash = keccak256_hex((CONTRACTS_DIR / spec["wasmFile"]).read_bytes())
        if not wasm_hash:
            wasm_hash = "0x" + "00" * 32

        default_hfs = inst.get(spec["instKey"], "") if spec["instKey"] else ""
        if not default_hfs and spec.get("defaultHfsPath"):
            k1, k2 = spec["defaultHfsPath"]
            default_hfs = deploy_json.get(k1, {}).get(k2, "")
        if not default_hfs and spec.get("topLevelAddrKey"):
            val = deploy_json.get(spec["topLevelAddrKey"], "")
            if isinstance(val, str):
                default_hfs = val
        if not default_hfs:
            default_hfs = "0x" + "00" * 20

        out_gz = OUT_BUNDLES_DIR / f"{slug}.html.gz"
        out_gz.write_bytes(gz_bytes)

        chunks = (len(gz_bytes) + 40959) // 40960
        manifest_apps.append(
            {
                "appId": app_id_seq,
                "slug": slug,
                "slugId": slug_id,
                "title": spec["title"],
                "summary": spec["summary"],
                "icon": spec["icon"],
                "category": spec["category"],
                "version": spec["version"],
                "execMode": 1,  # VERIFIED_HOST
                "uiHash": ui_hash,
                "uncompressedLen": len(raw_bytes),
                "compressedLen": len(gz_bytes),
                "chunkCount": chunks,
                "bundleUrl": f"/app-bundles/{slug}.html.gz",
                "route": f"/app/{slug}",
                "wasmCodeHash": wasm_hash.lower(),
                "defaultHfsAddr": default_hfs.lower(),
                "assets": manifest_assets,
                "publisherLabel": "SuperLexicon Core · HFS",
                "isSystemCore": True,
            }
        )
        asset_note = f" + {len(manifest_assets):2d} assets" if manifest_assets else ""
        print(
            f"[CORE #{app_id_seq:02d}] {slug:14s} | raw={len(raw_bytes)/1024:6.1f} KiB -> gzip={len(gz_bytes)/1024:5.1f} KiB ({chunks} chunk{asset_note}) | uiHash={ui_hash[:18]}…"
        )
        app_id_seq += 1

    # 2. Pack the 3 Zero-Trust Sandboxed Community Starter Apps
    for cspec in COMMUNITY_SANDBOX_APPS:
        slug = cspec["slug"]
        full_html = (APP_SOURCES_DIR / slug / "app.html").read_text()
        raw_bytes = full_html.encode("utf-8")
        gz_bytes = deterministic_gzip(raw_bytes)
        ui_hash = keccak256_hex(gz_bytes)
        slug_id = keccak256_hex(slug.encode("utf-8"))

        out_gz = OUT_BUNDLES_DIR / f"{slug}.html.gz"
        out_gz.write_bytes(gz_bytes)

        chunks = (len(gz_bytes) + 40959) // 40960
        manifest_apps.append(
            {
                "appId": app_id_seq,
                "slug": slug,
                "slugId": slug_id,
                "title": cspec["title"],
                "summary": cspec["summary"],
                "icon": cspec["icon"],
                "category": cspec["category"],
                "version": cspec["version"],
                "execMode": 0,  # SANDBOX_IFRAME
                "uiHash": ui_hash,
                "uncompressedLen": len(raw_bytes),
                "compressedLen": len(gz_bytes),
                "chunkCount": chunks,
                "bundleUrl": f"/app-bundles/{slug}.html.gz",
                "route": f"/apps.html?run={slug}",
                "wasmCodeHash": "0x" + "00" * 32,
                "defaultHfsAddr": "0x" + "00" * 20,
                "publisherLabel": "Community Sandbox · HFS",
                "isSystemCore": False,
            }
        )
        print(
            f"[SBOX #{app_id_seq:02d}] {slug:14s} | raw={len(raw_bytes)/1024:6.1f} KiB -> gzip={len(gz_bytes)/1024:5.1f} KiB ({chunks} chunk) | uiHash={ui_hash[:18]}…"
        )
        app_id_seq += 1

    manifest_obj = {
        "schema": "SuperLexicon-HFS-AppStore-Catalog-v2",
        "appStoreCodeHash": "0xeb4814dda67ae256ea63bf3d7b2154d24352368f8538faa250e7fbc380c2a07a",
        "uiBundleStoreAddress": "0x0000000000000000000000000000000000000101",
        "chunkSizeBytes": 40960,
        "apps": manifest_apps,
    }
    (OUT_BUNDLES_DIR / "manifest.json").write_text(json.dumps(manifest_obj, indent=2) + "\n")
    print(f"\n✓ Packed {len(manifest_apps)} HFS App Store UI bundles into {OUT_BUNDLES_DIR}")


if __name__ == "__main__":
    main()
