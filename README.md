<div align="center">

<img src="src-rust/icon.png" alt="ValMusic Logo" width="108" height="108" />

# ValMusic (Valtify)

**Ad-free, high-quality music streaming desktop app powered by YouTube Music, `yt-dlp`, Rust WebView2 / Electron, OBS Overlay, and Discord Rich Presence.**

[![License](https://img.shields.io/badge/License-MIT-white?style=for-the-badge)](LICENSE)
[![Platform](docs/badges/platform.svg)](#-quick-start)
[![Node](https://img.shields.io/badge/Node.js-%E2%89%A518-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Rust](https://img.shields.io/badge/Rust-tao%20%2B%20wry-000000?style=for-the-badge&logo=rust&logoColor=white)](https://www.rust-lang.org/)

**English** · [Bahasa Indonesia](README.id.md)

[Screenshots](#-screenshots) · [Features](#-features) · [Quick Start](#-quick-start) · [Discord RPC](#-discord-rich-presence) · [OBS Overlay](#-obs-overlay)

</div>

---

## 📸 Screenshots

| Home (Personalized Mix & Snow Effect) |
| :---: |
| ![ValMusic Home](docs/screenshots/home.png) |

| Library (Playlist Grid & Backup/Restore) | OBS Overlay & Discord Rich Presence |
| :---: | :---: |
| ![ValMusic Library](docs/screenshots/library-playlists.png) | ![ValMusic OBS & Discord RPC](docs/screenshots/obs-discord.png) |

---

## ✨ Features

- **Direct Audio Streaming via `yt-dlp`** — Streams ad-free audio through HTML5 `<audio>` with HTTP `Range` support (smooth seeking), URL caching, smart optional `cookies.txt` fallback (auto-detects `data/cookies.txt` + startup status log), and automatic quality fallback.
- **Direct Audio Mode (PC EQ Friendly)** — Bypasses `AudioContext` processing by default so audio matches downloaded quality and respects your Windows/Realtek/Dolby/Equalizer APO EQ.
- **Seamless Audio Quality Switcher** — Switch between `HIGH`, `STD`, and `LOW` on the fly with dual-deck crossfade (no restarts, no gaps).
- **Spotify-Style Equal-Power Crossfade** — Smooth `sin`/`cos` curve crossfade between tracks (`Off`, `3s`, `6s`, `9s`, `12s`) with smart preloading.
- **Chunked Fast Downloads** — Download single tracks, community playlists, personal playlists, or original albums (`.m4a`, quality picker `HIGH`/`STD`/`LOW`) using 2 MB bounded `Range` chunks with 3× per-chunk retry.
- **Spotify & YT Music Playlist Import** — Paste any public Spotify (`open.spotify.com/playlist/...`) or YouTube Music playlist/profile URL to import and auto-match playable tracks.
- **Rich YouTube Music Search** — Instant dropdown with search history, query suggestions, songs with album art, circular artist profiles, and community playlist recommendations (`+ Simpan` / `↓` download).
- **Balanced Personalized Mix** — Multi-seed round-robin recommendations weighted by `playCount` frequency and favorites.
- **Library & Playlists** — Favorites, history, custom playlists, playlist grid tab inside **Koleksi**, and JSON backup/restore.
- **Real-Time Synced Lyrics** — Automatic lyrics with CJK romanization (`kuroshiro` / `pinyin-pro` / `wanakana`), offset controls, and dedicated OBS lyrics overlay.
- **OBS Stream Overlay** — Live Server-Sent Events (SSE) overlays at `/overlay` and `/lyrics`.
- **Customizable Discord Rich Presence** — Zero-dependency Windows IPC client (`\\.\pipe\discord-ipc-*`) with customizable status header (`Listening to <Artist>` / `<Title>` / `ValMusic`), cover art, timestamps, and button label. Works automatically in Web, Rust WebView2, and Electron modes.
- **Flexible Runtimes** — Run via browser (`start.bat`), lightweight Rust WebView2 wrapper (`src-rust/`), or stripped Electron shell (`start-electron.bat`).
- **Local Music Support** — Drop `.mp3`, `.m4a`, `.wav`, `.flac`, or `.ogg` files into `music/` for instant offline playback.
- **Seasonal Snow Effect** — Lightweight 30 fps canvas snow effect (auto-enabled in December, toggleable anytime).

---

## 📦 Build From Source (No Pre-Built Binaries)

> This repository does **not** distribute pre-built binaries (`.exe` / `.apk`) on the Releases page.  
> If you want a build, please **clone and build it yourself from source** using the instructions below.

---

## 🚀 Quick Start

### Prerequisites

- [Node.js](https://nodejs.org/) **>= 18.0.0**
- [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) available in your `PATH` (or set `YTDLP_PATH` env var)
- **WebView2 Runtime** (pre-installed on Windows 11) — only needed if building the Rust wrapper

### Run Web Version

```bash
git clone https://github.com/valchiweeb/valtify.git
cd valtify
npm install
npm start
```

Open **`http://localhost:3456`** in your browser (or double-click `start.bat`).

### Run Lean Electron Shell

```bash
npm run electron
```

(Or double-click `start-electron.bat`.)

### Build the Rust WebView2 Wrapper

```bash
cd src-rust
cargo build --release
```

Output binary: `src-rust/target/release/valmusic.exe`.

---

## 🎮 Discord Rich Presence

ValMusic includes a **zero-dependency** Discord IPC client in `discord-rpc.js` that runs inside `server.js` (so it works for Web, Rust WebView2, and Electron alike).

1. Create an application at the [Discord Developer Portal](https://discord.com/developers/applications) (e.g., named `ValMusic`).
2. Copy `data/discord.example.json` to `data/discord.json`.
3. Paste your **Application ID** into `clientId` and set `"enabled": true`:

```json
{
  "clientId": "YOUR_DISCORD_APPLICATION_ID",
  "enabled": true,
  "statusDisplayType": 1,
  "showCover": true,
  "showButtons": true,
  "buttonLabel": "Listen on YT Music"
}
```

You can also customize every option live under **OBS Overlay → Discord Rich Presence**.

| `statusDisplayType` | Discord Header |
| --- | --- |
| `1` | `Listening to <Artist>` (Spotify-style, default) |
| `2` | `Listening to <Track Title>` |
| `0` | `Listening to ValMusic` |

---

## 🎥 OBS Overlay

Add a **Browser Source** in OBS Studio pointing to:

- **Now Playing Overlay:** `http://localhost:3456/overlay`
- **Synced Lyrics Overlay:** `http://localhost:3456/lyrics`

---

## 🗂 Project Structure

```text
valtify/
├── server.js              # HTTP API, yt-dlp proxy, chunked downloads, Spotify import, SSE
├── discord-rpc.js         # Zero-dependency Discord Local IPC client
├── electron/
│   └── main.js            # Stripped Electron shell (embedded server.js)
├── public/                # Frontend (HTML, CSS, JS, overlays)
├── src-rust/              # Lightweight tao + wry WebView2 desktop wrapper
├── data/
│   └── discord.example.json
├── start.bat
└── start-electron.bat
```

---

## ⚙️ Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3456` | Local server port |
| `HOST` | `0.0.0.0` | Server bind address |
| `YTDLP_PATH` | `yt-dlp` | Path to the `yt-dlp` executable |
| `YTDLP_COOKIES` | `data/cookies.txt` | Optional Netscape `cookies.txt` path used as fallback when YouTube asks for sign-in |
| `DISCORD_CLIENT_ID` | — | Overrides `data/discord.json` `clientId` |

---

## 🤝 Contributing

Contributions, issues, and feature requests are welcome! Feel free to open an issue or submit a pull request.

## 📄 License

Distributed under the [MIT License](LICENSE).

## ⚠️ Disclaimer

This project is intended for personal and educational use. ValMusic does not host, store, or distribute copyrighted audio files. All streaming requests are proxied directly from upstream sources via `yt-dlp`.
