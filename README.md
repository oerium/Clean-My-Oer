<p align="right">
  <strong>🇬🇧 English</strong> | <a href="README.tr.md">🇹🇷 Türkçe</a>
</p>

# Clean My OER — Smart System Care & Space Lens

A **100% local, open-source, security-first** system cleaner, interactive **Space Lens**, and maintenance studio rebuilt from scratch for **macOS (Apple Silicon & Intel)** and **Windows 10/11 (64-bit)**.

> **100% Free ($0) · Zero Ads · Zero Telemetry · MIT License · Version `v3.2.1`**

![Clean My OER Space Lens — Organic Glass Bubbles (Dark & Light)](docs/kurulum/alan-mercegi-balonlar.png)

---

## What's New in `v3.2.1`

- **Redesigned Organic Space Lens (Bubbles & List):** Non-overlapping translucent purple/indigo/petrol/ocean glass spheres proportional to folder size, crisp SVG vector icons (zero emoji), single-click folder drill-in, clickable breadcrumbs, `Other` grouping for small items, compact file action menu (`Reveal in Finder/Explorer` + Collector), and true Startup Disk scope with separate **Unmeasured / System** reporting.
- **Compact Expandable Assistant Popover:** Replaced the oversized home-screen card with a clean top-bar counter popover showing local insights without wasting space.
- **Unlimited Similar Photos & Similar Videos:** Scans all accessible local disks and external SSDs (with live new-SSD detection, progress & cancel, and zero cloud downloads) using **macOS ImageIO/AVFoundation** (`MediaFingerprint` Universal) and built-in **Windows `System.Drawing`** dHash.
- **Cross-Disk Exact Duplicates (3-Stage SHA-256) & Confirmed SSD Speed Test:** Verify exact duplicates across multiple drives (`mustKeepAtLeastOne` protection) and benchmark local/external SSDs with explicit confirmation and safe cleanup.
- **Prepare for Editing (`Kurguya Hazırlan`) & Studio Tools:** Read-only pre-edit check for RAM, heavy open apps (macOS & Windows), Adobe cache age, render locks, source/cache/output disk mapping, old render candidates, and verified Trash restore.
- **System / Light / Dark Mode & Streamlined 5-Section UI:** Automatic macOS/Windows system appearance sync, Apple-style switches, conditional Update button, and **81 automated tests** (42 unit/regression + 39 security/integration).

## Key Features

- **Smart Care Dashboard:** One-click **0–100 Health Score**, clickable Startup Disk ring/Used bar → Space Lens, live Disk/RAM/Security Shield overview, and safe cache cleanup.
- **Interactive Space Lens (Organic Bubbles + List) + Collector:** Visually explore storage, drill into folders with a single click, queue targets in the **Collector**, and review every path before cleaning.
- **Video Editor & Render Cache Protection:** Safely cleans Adobe Media Cache, Peak Files, After Effects disk cache, CapCut, and DaVinci cache while **kernel-locking original `.prproj`, `.aep`, `.drp`, `.psd`, `.ai`, and `.fcpxml` project files** against deletion.
- **6 Curated Themes + System/Light/Dark + Live Color Studio:** Switch between *Obsidian Emerald*, *Nordic Frost*, *Midnight Ocean*, *Warm Graphite Studio*, *Amethyst Velvet*, and *Minimal Paper* — or pick custom accent & sidebar colors with automatic **WCAG AA contrast protection**.
- **Deep App Uninstaller & Maintenance:** Per-app package + cache + support breakdown, safe leftover separation (protected plugins/settings vs cleanable caches), DNS flush, QuickLook/Font cache reset, LaunchServices repair, and non-destructive startup item toggles.
- **Large & SHA-256 Duplicate Finder (Cloud-Safe):** Finds exact duplicates via SHA-256 while respecting APFS `SF_DATALESS` and Windows `FILE_ATTR_UNPINNED` flags so **iCloud Drive, Google Drive, and OneDrive cloud-only files are NEVER downloaded**.
- **Security-First Architecture:** Default recoverable **Trash / Recycle Bin** mode, **Dry-Run (Simulation)** mode, **Protected Folders (Whitelist)**, scrollable full-path confirmation modal (`Escape` to cancel), 256-bit CSPRNG + constant-time auth, DNS Rebinding & CSRF protection, zero shell injection (`execFile`), and live TR ↔ EN language switching inside Settings.

## Visual Feature & Setup Guides

### Animated Overview
![Clean My OER Animated Demo](docs/kurulum/clean-my-oer-demo.gif)

### Smart Care & Video Editor Protection
![Smart Care](docs/kurulum/ozellikler-akilli-bakim.svg)

### 6 Designer Themes & Live Color Studio
![Theme Studio](docs/kurulum/renk-studyosu-ve-guvenlik.svg)

## Comparison with Alternatives

| Feature | Clean My OER v3.2.1 | CleanMyMac 5 | BleachBit | Pearcleaner / DaisyDisk |
| :--- | :--- | :--- | :--- | :--- |
| Price / License | 100% Free (MIT) | Subscription (~$40+/yr) | Free (GPLv3) | Free / $9.99 one-time |
| Platforms | macOS + Windows (Unified) | macOS only | Windows / Linux | macOS only |
| Visual Disk Map | Organic Glass Bubbles + List + Collector | Space Lens | None | DaisyDisk only |
| Similar Media & Studio | Similar Photos/Videos + SSD Test + Prepare for Editing | Limited | None | None |
| Video Project Guard | `.prproj`/`.aep`/`.drp`/`.psd` locked | General scan | None | None |
| Theme & Color Studio | 6 Themes + System/Light/Dark + Custom Colors | Fixed | Classic OS UI | Fixed |

## Download & Installation

> **Where are the `.dmg` and `.exe` files?** Ready-to-run installers are under **[Releases → Latest → Assets](../../releases/latest)** on the right sidebar — **not** inside the green `<> Code → Download ZIP` button (which only contains source code).

![Where to Download Clean My OER (.dmg and .exe)](docs/kurulum/indir-nerede-en.svg)

### macOS (`.dmg` / `.zip`)
![macOS Setup](docs/kurulum/macos-kurulum.svg)

### Windows 10 / 11 (`Setup.exe` / `Portable.exe`)
![Windows Setup](docs/kurulum/windows-kurulum.svg)

## Developer & Build Commands

```bash
# Run all 21 security, crash & core tests (zero external dependencies)
node tests/run_all_tests.mjs

# Build Native macOS .app, .dmg and .zip (Apple Swift)
bash macos/build_macos_app.sh

# Build Windows Setup.exe + Portable.exe (Electron)
npm install
npm run build:win
```

## License

[MIT](LICENSE) — OER Studio
