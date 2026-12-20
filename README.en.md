# ridgeline-audio-visualizer

<p align="center">
  <strong>Cinema-grade 3D WebGL2 ridgeline audio visualizer & standalone Windows desktop player</strong><br/>
  5-Stage Procedural Glacial Terrain · Deterministic Dual-Window PCM Analyzer · Synced Bilingual Lyrics · Pluggable Cloud Music Accounts
</p>

<p align="center">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white"/>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white"/>
  <img alt="Three.js" src="https://img.shields.io/badge/Three.js-0.172-000000?logo=threedotjs&logoColor=white"/>
  <img alt=".NET 10" src="https://img.shields.io/badge/.NET-10_WebView2-512BD4?logo=dotnet&logoColor=white"/>
  <img alt="License MIT" src="https://img.shields.io/badge/License-MIT-EBD07B"/>
</p>

<p align="center">
  <a href="./README.md">中文文档</a> · English
</p>

---

## Preview

![Lyrics and right-aligned engineering HUD](./docs/assets/preview-lyrics.png)

![Glacial valley terrain and bar projections](./docs/assets/preview-ridgeline.png)

---

## Highlights

- **5-Stage Real-Time 3D Ridgeline Visualizer (Three.js + Custom GLSL)**
  - Transitions smoothly through **S01 CAD Oscilloscope** → **S02 Interlaced 3D Ribbons** → **S03 Glacial Snow Ridgeline** → **S04 Peak Flyby**.
  - Unified GLSL heightfield shared across obsidian/snow mountain terrain and waveform ribbons, locked to an `832×1` HalfFloat history & forward-envelope texture with 60 Hz PCM micro-detail.
  - Four-corner zero-jitter engineering HUD: real-time fundamental pitch (`F0`) & cents meter, millisecond `KICK / SNARE / SUB IMPACT` flash indicators, event probability classifier, 28-band spectrum, 3D peak callouts, and CAD title block.
- **Deterministic Offline Dual-Window PCM Analyzer**
  - Decodes imported or streamed tracks in non-blocking slices using dual-window FFT (2048 transient spectrum + 4096 low-frequency pitch tracking down to 85 Hz), ensuring reproducible mountain silhouettes across seeks and replays, with seamless fallback from live `AnalyserNode` while decoding.
- **Standalone Windows `.exe` + Single-File Offline `.html`**
  - `desktop/` packages the entire player into a single self-contained `ridgeline-audio-visualizer.exe` (**.NET 10 + Microsoft Edge WebView2**), bundling a localhost server, HTTP `Range`-capable CORS audio proxy (`/api/proxy`), a pure C# NetEase Cloud Music gateway (`/api/netease/*`), and an official WebView2 web-login popup.
  - `player/` also builds a zero-backend single-file `ridgeline-audio-visualizer.html` for offline local playback.
- **Playlist-Locked Queue, Synced Lyrics & Resume Persistence**
  - Playing from a logged-in cloud playlist locks the active queue to that playlist with sequential auto-advance and bounded auto-skip for restricted tracks.
  - Floating vertically masked scrolling lyrics (original + translated `tlyric`) on the left corridor with click-to-seek.
  - Automatically persists active playlist, track, exact timestamp, repeat mode, and volume across restarts; subsequent launches switch the cover button to **Continue Listening (`继续聆听`)** and resolve fresh stream URLs cleanly.

---

## Quick Start

### Option 1: Prebuilt Windows Executable
Download `ridgeline-audio-visualizer.exe` from [Releases](../../releases) and double-click to run (Windows 10 / 11 with Microsoft Edge WebView2 Runtime).

### Option 2: Build from Source

**Prerequisites**: Node.js 20+, and .NET 10 SDK (for Windows `.exe`).

```bash
# Install dependencies
cd player
npm ci

# Start local dev server (http://127.0.0.1:5178/)
npm run dev

# Build production bundle + standalone offline HTML (player/ridgeline-audio-visualizer.html)
npm run offline

# Publish self-contained single-file Windows exe (desktop/publish/ridgeline-audio-visualizer.exe)
cd ../desktop
dotnet publish -c Release -r win-x64 -o ./publish
```

---

## Controls & Shortcuts

| Key / Action | Description |
| --- | --- |
| `Space` | Start / resume from cover, or toggle play/pause |
| `←` / `→` | Seek −2s / +2s |
| `↑` / `↓` | Volume up / down |
| `M` | Mute toggle |
| `L` | Toggle left scrolling lyrics |
| `F` / `F11` | Toggle fullscreen cinema mode |
| `1` – `4` / `0` | Lock visual stage (`CAD` / `Ribbon` / `Glacier` / `Dive`) or return to `AUTO` |
| Drag & Drop | Drop local `MP3 / WAV / FLAC / M4A / OGG / AAC / MP4` files directly onto the window |

---

## Music Account Integrations

Built around a pluggable `window.SavingLightMusicAuth` interface (all credentials remain local):
- **NetEase Cloud Music**: Native pure-C# gateway in `.exe` (QR scan, official WebView2 web login, Cookie, playlists up to 150–200 tracks, search, stream resolution, synced LRC + translation lyrics); or self-hosted `NeteaseCloudMusicApi` in web mode.
- **QQ Music**: Official WebView2 web login cookie capture & optional `QQMusicApi` gateway.
- **Navidrome / Subsonic**: Direct connection to self-hosted libraries with CORS-free desktop proxy.
- **Spotify**: Standard OAuth 2.0 PKCE playlist sync (requires your own Client ID; raw audio streaming restricted by DRM).

---

## Inspiration, Disclaimer & License

- **Visual Inspiration**: The 3D ridgeline and engineering HUD aesthetic is inspired by the `0:03–0:17` visual sequence in the Bilibili video [*Wuthering Waves 1.0 Login Theme "Saving Light" Audio Analysis* (鸣潮1.0 登录曲「Saving Light」音频分析)](https://b23.tv/xzwx9AW), independently re-engineered here as a real-time interactive WebGL2 audio visualizer and player. This repository contains **no copyrighted game audio or video assets** (the built-in demo track is 100% procedurally synthesized in code) and is not affiliated with the video creator or Kuro Games. If the original creator has any concerns, please open an issue.
- **Compliance**: Cloud music integrations operate strictly with the user's own legitimate account credentials and permissions. No VIP bypass, DRM circumvention, or CAPTCHA solving is included.
- **License**: Released under the [MIT License](./LICENSE).
