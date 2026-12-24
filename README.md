<div align="center">

<img src="src-rust/icon.png" alt="ValMusic Logo" width="108" height="108" />

# ValMusic (Valtify)

**Ad-free, high-quality music streaming desktop app powered by YouTube Music, `yt-dlp`, Rust WebView2, OBS Overlay, and Discord Rich Presence.**

[![Release](https://img.shields.io/github/v/release/valchiweeb/valtify?style=for-the-badge&color=ff0033)](https://github.com/valchiweeb/valtify/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-white?style=for-the-badge)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20Android-0078D6?style=for-the-badge)](https://github.com/valchiweeb/valtify/releases)
[![Node](https://img.shields.io/badge/Node.js-%E2%89%A518-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Rust](https://img.shields.io/badge/Rust-tao%20%2B%20wry-000000?style=for-the-badge&logo=rust&logoColor=white)](https://www.rust-lang.org/)

[Download v0.2.0](https://github.com/valchiweeb/valtify/releases/tag/v0.2.0) · [Screenshots](#-screenshots) · [Features](#-features) · [Quick Start](#-quick-start) · [Discord RPC](#-discord-rich-presence) · [OBS Overlay](#-obs-overlay)

</div>

---

## 📸 Screenshots

| Beranda (Personalized Mix & Snow Effect) |
| :---: |
| ![ValMusic Home](docs/screenshots/home.png) |

| Koleksi (Playlist Grid & Backup/Restore) | OBS Overlay & Discord Rich Presence |
| :---: | :---: |
| ![ValMusic Library](docs/screenshots/library-playlists.png) | ![ValMusic OBS & Discord RPC](docs/screenshots/obs-discord.png) |

---

## ✨ Features

- **Direct Audio Streaming via `yt-dlp`** — Streams ad-free audio directly through HTML5 `<audio>` with HTTP `Range` support (smooth seeking), URL caching, and automatic fallback.
- **Seamless Audio Quality Switcher** — Switch between `HIGH`, `STD`, and `LOW` on the fly with **dual-deck crossfade** (no restarts, no gaps).
- **Spotify-Style Equal-Power Crossfade** — Smooth `sin`/`cos` curve crossfade between tracks (`Off`, `3s`, `6s`, `9s`, `12s`) with smart preloading.
- **Balanced Personalized Mix** — Multi-seed round-robin recommendations weighted by `playCount` frequency and favorites, so playing a single track from another genre nudges your mix instead of hijacking it.
- **Rich YouTube Music Search** — Instant dropdown with search history, query suggestions, songs with album art, and **artist profiles** with circular avatars.
- **Library & Playlists** — Favorites, history, custom playlists, playlist grid tab inside **Koleksi**, backup & restore JSON, plus YouTube Music playlist import.
- **Real-Time Synced Lyrics** — Automatic lyrics with CJK romanization support (`kuroshiro` / `pinyin-pro` / `wanakana`), adjustable lyric offset, and dedicated OBS lyrics overlay.
- **OBS Stream Overlay** — Live Server-Sent Events (SSE) overlay with real-time Web Audio equalizer bars at `/overlay` and `/lyrics`.
- **Customizable Discord Rich Presence** — Zero-dependency native Windows IPC client (`\\.\pipe\discord-ipc-*`) with customizable status header (`Listening to <Artist>` / `<Title>` / `ValMusic`), cover art, timestamps, and button label.
- **Lightweight Rust Desktop Wrapper** — Thin `tao` + `wry` WebView2 shell (`ValMusic.exe`, ~562 KB) with low-RAM Chromium flags and embedded multi-size icon.
- **Local Music Support** — Drop `.mp3`, `.m4a`, `.wav`, `.flac`, or `.ogg` files into `music/` for instant offline playback.
- **Seasonal Snow Effect** — Lightweight 30 fps canvas snow effect (auto-enabled in December, toggleable anytime).

---

## 📦 Downloads (v0.2.0)

Grab pre-built binaries from the [**Releases page**](https://github.com/valchiweeb/valtify/releases/tag/v0.2.0):

| Artifact | Platform | Notes |
| --- | --- | --- |
| `ValMusic.exe` | Windows 10/11 (x64) | Rust WebView2 wrapper (requires Node.js ≥18 & `yt-dlp` on PATH) |
| `ValMusic-Android-v0.2.0.apk` | Android 7.0+ | Standalone mobile APK (Media3 ExoPlayer, no OBS/Discord RPC) |

---

## 🚀 Quick Start

### Prerequisites (Desktop)

- [Node.js](https://nodejs.org/) **>= 18.0.0**
- [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) available in your `PATH` (or set `YTDLP_PATH` env var)
- **WebView2 Runtime** (pre-installed on Windows 11)

### Run from Source

```bash
git clone https://github.com/valchiweeb/valtify.git
cd valtify
npm install
npm start
```

Then open **`http://localhost:3456`** in your browser — or run **`ValMusic.exe`** to launch the desktop window.

### Build the Rust Wrapper

```bash
cd src-rust
cargo build --release
```

Output binary: `src-rust/target/release/valmusic.exe`.

---

## 🎮 Discord Rich Presence

ValMusic includes a **zero-dependency** Discord IPC client in `discord-rpc.js`.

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

You can also customize every option live inside the app under the **OBS Overlay → Discord Rich Presence** panel.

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

Customize themes, alignment, fonts, opacity, and equalizer visibility directly from the **OBS Overlay** tab in ValMusic.

---

## 🗂 Project Structure

```text
valtify/
├── server.js              # HTTP API, yt-dlp audio proxy, lyrics, personalized mix, SSE
├── discord-rpc.js         # Zero-dependency Discord Local IPC client
├── public/                # Frontend (HTML, CSS, JS, overlays)
│   ├── index.html
│   ├── app.js
│   ├── styles.css
│   ├── overlay.{html,js,css}
│   └── lyrics.{html,js,css}
├── src-rust/              # Lightweight tao + wry WebView2 desktop wrapper
│   ├── src/main.rs
│   ├── build.rs
│   ├── icon.ico
│   └── icon.png
├── data/
│   └── discord.example.json
└── start.bat
```

---

## ⚙️ Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3456` | Local server port |
| `HOST` | `0.0.0.0` | Server bind address |
| `YTDLP_PATH` | `yt-dlp` | Path to the `yt-dlp` executable |
| `DISCORD_CLIENT_ID` | — | Overrides `data/discord.json` `clientId` |

---

## 🤝 Contributing

Contributions, issues, and feature requests are welcome! Feel free to open an issue or submit a pull request.

## 📄 License

Distributed under the [MIT License](LICENSE).

## ⚠️ Disclaimer

This project is intended for personal and educational use. ValMusic does not host, store, or distribute copyrighted audio files. All streaming requests are proxied directly from upstream sources via `yt-dlp`.
