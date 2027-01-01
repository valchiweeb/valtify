<div align="center">

<img src="src-rust/icon.png" alt="Logo ValMusic" width="108" height="108" />

# ValMusic (Valtify)

**Aplikasi streaming musik desktop bebas iklan & berkualitas tinggi berbasis YouTube Music, `yt-dlp`, Rust WebView2 / Electron, OBS Overlay, dan Discord Rich Presence.**

[![License](https://img.shields.io/badge/License-MIT-white?style=for-the-badge)](LICENSE)
[![Platform](docs/badges/platform.svg)](#-cara-menjalankan)
[![Node](https://img.shields.io/badge/Node.js-%E2%89%A518-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Rust](https://img.shields.io/badge/Rust-tao%20%2B%20wry-000000?style=for-the-badge&logo=rust&logoColor=white)](https://www.rust-lang.org/)

[English](README.md) · **Bahasa Indonesia**

[Screenshot](#-screenshot) · [Fitur](#-fitur) · [Cara Menjalankan](#-cara-menjalankan) · [Discord RPC](#-discord-rich-presence) · [OBS Overlay](#-obs-overlay)

</div>

---

## 📸 Screenshot

| Beranda (Mix Personal & Efek Salju) |
| :---: |
| ![ValMusic Home](docs/screenshots/home.png) |

| Koleksi (Grid Playlist & Backup/Restore) | OBS Overlay & Discord Rich Presence |
| :---: | :---: |
| ![ValMusic Library](docs/screenshots/library-playlists.png) | ![ValMusic OBS & Discord RPC](docs/screenshots/obs-discord.png) |

---

## ✨ Fitur

- **Streaming Audio Langsung via `yt-dlp`** — Streaming bebas iklan lewat HTML5 `<audio>` dengan dukungan HTTP `Range` (seeking halus), cache URL, fallback `cookies.txt` pintar opsional (deteksi otomatis `data/cookies.txt` + log status di CMD), dan fallback kualitas otomatis.
- **Mode Direct Audio (Sesuai EQ PC)** — Melewati `AudioContext` secara default agar suara streaming identik dengan file download dan mengikuti EQ Windows/Realtek/Dolby/Equalizer APO Anda.
- **Ganti Kualitas Audio Seamless** — Pindah antara `HIGH`, `STD`, dan `LOW` langsung saat lagu berjalan dengan crossfade dual-deck (tanpa mengulang & tanpa jeda).
- **Crossfade Ala Spotify** — Kurva equal-power `sin`/`cos` antar lagu (`Off`, `3s`, `6s`, `9s`, `12s`) dengan preload otomatis.
- **Download Cepat Bertahap (Chunked)** — Download 1 lagu, playlist komunitas, playlist pribadi, atau original album (`.m4a`, pilih kualitas `HIGH`/`STD`/`LOW`) dalam chunk `2 MB` dengan retry 3× per chunk.
- **Impor Playlist Spotify & YT Music** — Tempel link playlist publik Spotify (`open.spotify.com/playlist/...`) atau YT Music / profil channel untuk diimpor & dicocokkan otomatis.
- **Pencarian Lengkap ala YouTube Music** — Dropdown instan dengan riwayat pencarian, saran teks, lagu dengan cover, profil artis bulat, dan rekomendasi playlist komunitas (`+ Simpan` / `↓` download).
- **Mix Personal Seimbang** — Rekomendasi multi-seed round-robin berdasarkan frekuensi putar (`playCount`) dan favorit.
- **Koleksi & Playlist** — Disukai, Riwayat, tab grid **Playlist**, buat/edit/hapus playlist, serta backup & restore JSON.
- **Lirik Tersinkronisasi Real-Time** — Dukungan romanisasi CJK (`kuroshiro` / `pinyin-pro` / `wanakana`), kontrol offset lirik, dan overlay lirik khusus OBS.
- **OBS Stream Overlay** — Overlay real-time berbasis Server-Sent Events (SSE) di `/overlay` dan `/lyrics`.
- **Discord Rich Presence Kustom** — Client Windows IPC tanpa dependency tambahan (`\\.\pipe\discord-ipc-*`) dengan header status yang bisa dikustom (`Listening to <Artis>` / `<Judul>` / `ValMusic`), cover art, progress bar waktu nyata, dan label tombol. Otomatis aktif di mode Web, Rust WebView2, dan Electron.
- **Multi Runtime** — Bisa dijalankan via browser (`start.bat`), wrapper Rust WebView2 (`src-rust/`), atau Electron ramping (`start-electron.bat`).
- **Musik Lokal Offline** — Simpan file `.mp3`, `.m4a`, `.wav`, `.flac`, atau `.ogg` ke folder `music/`.
- **Efek Salju Natal** — Efek salju canvas ringan 30 fps (otomatis menyala di bulan Desember, bisa di-toggle kapan saja).

---

## 📦 Build Sendiri (Tanpa File Build Siap Pakai)

> Repository ini **tidak** menyediakan file build (`.exe` / `.apk`) di halaman Releases.  
> Jika ingin menggunakan versi desktop atau menjalankannya secara lokal, silakan **clone dan build sendiri dari source code** mengikuti panduan di bawah ini.

---

## 🚀 Cara Menjalankan

### Prasyarat

- [Node.js](https://nodejs.org/) **>= 18.0.0**
- [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) tersedia di `PATH` (atau atur lewat env `YTDLP_PATH`)
- **WebView2 Runtime** (sudah bawaan di Windows 11) — hanya diperlukan jika membangun wrapper Rust

### Jalankan Versi Web

```bash
git clone https://github.com/valchiweeb/valtify.git
cd valtify
npm install
npm start
```

Buka **`http://localhost:3456`** di browser Anda (atau double-click `start.bat`).

### Jalankan Versi Electron Ramping

```bash
npm run electron
```

(Atau double-click `start-electron.bat`.)

### Build Wrapper Rust WebView2

```bash
cd src-rust
cargo build --release
```

Hasil binary: `src-rust/target/release/valmusic.exe`.

---

## 🎮 Discord Rich Presence

ValMusic dilengkapi client Discord IPC **tanpa dependency tambahan** di `discord-rpc.js` yang berjalan langsung di dalam `server.js` (otomatis bekerja di mode Web, Rust WebView2, dan Electron).

1. Buat aplikasi di [Discord Developer Portal](https://discord.com/developers/applications) (misalnya beri nama `ValMusic`).
2. Salin `data/discord.example.json` menjadi `data/discord.json`.
3. Tempel **Application ID** Anda ke `clientId` dan ubah `"enabled": true`:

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

Semua opsi juga bisa dikustom langsung dari dalam aplikasi di tab **OBS Overlay → Discord Rich Presence**.

| `statusDisplayType` | Header Discord |
| --- | --- |
| `1` | `Listening to <Artis>` (ala Spotify, default) |
| `2` | `Listening to <Judul Lagu>` |
| `0` | `Listening to ValMusic` |

---

## 🎥 OBS Overlay

Tambahkan **Browser Source** di OBS Studio ke URL berikut:

- **Overlay Now Playing:** `http://localhost:3456/overlay`
- **Overlay Lirik Sync:** `http://localhost:3456/lyrics`

---

## 🗂 Struktur Project

```text
valtify/
├── server.js              # API HTTP, proxy yt-dlp, download chunked, impor Spotify, SSE
├── discord-rpc.js         # Client Discord Local IPC tanpa dependency
├── electron/
│   └── main.js            # Shell Electron ramping (embedded server.js)
├── public/                # Frontend (HTML, CSS, JS, overlay)
├── src-rust/              # Wrapper desktop ringan tao + wry WebView2
├── data/
│   └── discord.example.json
├── start.bat
└── start-electron.bat
```

---

## ⚙️ Environment Variables

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `PORT` | `3456` | Port server lokal |
| `HOST` | `0.0.0.0` | Alamat bind server |
| `YTDLP_PATH` | `yt-dlp` | Path ke executable `yt-dlp` |
| `YTDLP_COOKIES` | `data/cookies.txt` | Path file Netscape `cookies.txt` opsional sebagai fallback saat YouTube meminta login |
| `DISCORD_CLIENT_ID` | — | Override `clientId` di `data/discord.json` |

---

## 🤝 Kontribusi

Kontribusi, laporan bug, dan saran fitur sangat diterima! Silakan buka issue atau kirim pull request.

## 📄 Lisensi

Didistribusikan di bawah [MIT License](LICENSE).

## ⚠️ Disclaimer

Project ini ditujukan untuk penggunaan pribadi dan edukasi. ValMusic tidak menyimpan atau mendistribusikan file audio berhak cipta. Semua permintaan streaming diteruskan langsung dari sumber upstream melalui `yt-dlp`.
