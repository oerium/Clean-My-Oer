<p align="right">
  <strong>🇬🇧 English</strong> | <a href="README.tr.md">🇹🇷 Türkçe</a>
</p>

# Clean My OER — Smart System Care & Space Lens

A **100% local, open-source, security-first** system cleaner, interactive **Space Lens**, and maintenance studio rebuilt from scratch for **macOS (Apple Silicon & Intel)** and **Windows 10/11 (64-bit)**.

> **100% Free ($0) · Zero Ads · Zero Telemetry · MIT License**

![Clean My OER v3.0 Animated Demo](docs/kurulum/clean-my-oer-demo.gif)

---

## Key Features

- **Smart Care Dashboard:** One-click **0–100 Health Score**, live Disk/RAM/Security Shield overview, and safe cache cleanup.
- **Interactive Space Lens (Sunburst) + Collector:** Visually explore storage with a clickable SVG Sunburst disk map, drill down into folders, queue targets in the **Collector Dock**, and review every path before cleaning.
- **Video Editor & Render Cache Protection:** Safely cleans Adobe Media Cache, Peak Files, After Effects disk cache, CapCut, and DaVinci cache while **kernel-locking original `.prproj`, `.aep`, `.drp`, and `.fcpxml` project files** against deletion.
- **6 Curated Themes + Live Color Studio:** Switch between *Obsidian Emerald*, *Nordic Frost*, *Midnight Ocean*, *Warm Graphite Studio*, *Amethyst Velvet*, and *Minimal Paper* — or pick custom accent & sidebar colors with automatic **WCAG AA contrast protection**.
- **Deep App Uninstaller & Maintenance:** Detects leftover `Caches`, `Preferences`, and `Application Support` directories; includes DNS flush, QuickLook/Font cache reset, LaunchServices repair, and non-destructive startup item toggles.
- **Large & SHA-256 Duplicate Finder (Cloud-Safe):** Finds exact duplicates via SHA-256 while respecting APFS `SF_DATALESS` and Windows `FILE_ATTR_UNPINNED` flags so **iCloud Drive, Google Drive, and OneDrive cloud-only files are NEVER downloaded**.
- **Security-First Architecture:** Default recoverable **Trash / Recycle Bin** mode, **Dry-Run (Simulation)** mode, **Protected Folders (Whitelist)**, scrollable full-path confirmation modal (`Escape` to cancel), 256-bit CSPRNG + constant-time auth, DNS Rebinding & CSRF protection, zero shell injection (`execFile`), and live TR ↔ EN language switching inside Settings.

## Visual Feature & Setup Guides

### Smart Care & Video Editor Protection
![Smart Care](docs/kurulum/ozellikler-akilli-bakim.svg)

### Interactive Space Lens & Cloud Safety
![Space Lens](docs/kurulum/alan-mercegi-sunburst.svg)

### 6 Designer Themes & Live Color Studio
![Theme Studio](docs/kurulum/renk-studyosu-ve-guvenlik.svg)

## Comparison with Alternatives

| Feature | Clean My OER v3.0 | CleanMyMac 5 | BleachBit | Pearcleaner / DaisyDisk |
| :--- | :--- | :--- | :--- | :--- |
| Price / License | 100% Free (MIT) | Subscription (~$40+/yr) | Free (GPLv3) | Free / $9.99 one-time |
| Platforms | macOS + Windows (Unified) | macOS only | Windows / Linux | macOS only |
| Visual Disk Map | Interactive Sunburst + Collector | Space Lens | None | DaisyDisk only |
| Video Project Guard | `.prproj`/`.aep`/`.drp` locked | General scan | None | None |
| Theme & Color Studio | 6 Themes + Custom Colors | Fixed | Classic OS UI | Fixed |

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
