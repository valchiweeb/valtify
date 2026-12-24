const net = require('node:net');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;

const DEFAULT_CONFIG = {
  clientId: '',
  enabled: false,
  statusDisplayType: 1, // 0 = app name, 1 = artist (state), 2 = title (details)
  showCover: true,
  showButtons: true,
  buttonLabel: 'Listen on YT Music',
};

function clampText(str, fallback = 'ValMusic', max = 128) {
  const s = String(str || fallback).trim();
  if (s.length < 2) return `${s} `.padEnd(2, ' ');
  return s.slice(0, max);
}

function encodeFrame(opcode, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const header = Buffer.alloc(8);
  header.writeUInt32LE(opcode, 0);
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

function normalizeConfig(raw = {}) {
  const displayType = Number(raw.statusDisplayType);
  return {
    clientId: String(raw.clientId || '').trim(),
    enabled: raw.enabled !== false && Boolean(String(raw.clientId || '').trim()),
    statusDisplayType: [0, 1, 2].includes(displayType) ? displayType : 1,
    showCover: raw.showCover !== false,
    showButtons: raw.showButtons !== false,
    buttonLabel: String(raw.buttonLabel || 'Listen on YT Music').trim().slice(0, 32) || 'Listen on YT Music',
  };
}

function loadConfig(dataDir) {
  const cfgPath = path.join(dataDir, 'discord.json');
  let fileCfg = {};
  try {
    if (fs.existsSync(cfgPath)) {
      fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    }
  } catch {
    fileCfg = {};
  }
  const envId = (process.env.DISCORD_CLIENT_ID || '').trim();
  return normalizeConfig({
    ...DEFAULT_CONFIG,
    ...fileCfg,
    ...(envId ? { clientId: envId } : {}),
  });
}

function getIpcPath(index) {
  if (process.platform === 'win32') {
    return `\\\\?\\pipe\\discord-ipc-${index}`;
  }
  const base =
    process.env.XDG_RUNTIME_DIR ||
    process.env.TMPDIR ||
    process.env.TMP ||
    process.env.TEMP ||
    '/tmp';
  return path.join(base, `discord-ipc-${index}`);
}

class DiscordRpcClient {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.cfgPath = path.join(dataDir, 'discord.json');
    this.config = loadConfig(dataDir);
    this.socket = null;
    this.ready = false;
    this.connecting = false;
    this.reconnectTimer = null;
    this.rxBuf = Buffer.alloc(0);
    this.lastActivity = null;
    this.lastSignature = '';
    this.lastStartSec = 0;

    if (this.config.enabled && this.config.clientId) {
      this.connect(0);
    }
  }

  getStatus() {
    return {
      ...this.config,
      connected: this.ready,
    };
  }

  updateConfig(patch = {}, currentPlaybackState = null) {
    const merged = normalizeConfig({
      ...this.config,
      ...patch,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : this.config.enabled,
    });
    const clientChanged = merged.clientId !== this.config.clientId;
    this.config = merged;
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.cfgPath, JSON.stringify(this.config, null, 2));
    } catch {
      // ignore disk errors
    }

    if (!this.config.enabled || !this.config.clientId) {
      this.lastSignature = 'none';
      this.lastActivity = null;
      this.sendActivity(null);
      return this.getStatus();
    }

    if (clientChanged && this.socket) {
      try { this.socket.destroy(); } catch {}
      this.socket = null;
      this.ready = false;
      this.connecting = false;
    }

    if (!this.ready && !this.connecting) {
      this.connect(0);
    }

    // Force immediate refresh on Discord with updated display settings
    this.lastSignature = '';
    if (currentPlaybackState) {
      this.updateFromPlayback(currentPlaybackState);
    }
    return this.getStatus();
  }

  connect(pipeIndex = 0) {
    if (!this.config.enabled || !this.config.clientId) return;
    if (this.connecting || this.ready) return;

    this.connecting = true;
    const sock = net.createConnection(getIpcPath(pipeIndex));
    let movedOn = false;

    const tryNextOrWait = () => {
      if (movedOn) return;
      movedOn = true;
      this.connecting = false;
      this.ready = false;
      if (this.socket === sock) this.socket = null;
      try { sock.destroy(); } catch {}

      if (pipeIndex < 9) {
        this.connect(pipeIndex + 1);
      } else {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => this.connect(0), 15_000);
      }
    };

    sock.once('connect', () => {
      this.socket = sock;
      this.rxBuf = Buffer.alloc(0);
      try {
        sock.write(encodeFrame(OP_HANDSHAKE, { v: 1, client_id: this.config.clientId }));
      } catch {
        tryNextOrWait();
      }
    });

    sock.on('data', (chunk) => {
      this.rxBuf = Buffer.concat([this.rxBuf, chunk]);
      while (this.rxBuf.length >= 8) {
        const op = this.rxBuf.readUInt32LE(0);
        const len = this.rxBuf.readUInt32LE(4);
        if (this.rxBuf.length < 8 + len) break;
        const jsonBuf = this.rxBuf.subarray(8, 8 + len);
        this.rxBuf = this.rxBuf.subarray(8 + len);

        if (op === OP_CLOSE) {
          tryNextOrWait();
          return;
        }
        try {
          const msg = JSON.parse(jsonBuf.toString('utf8'));
          if (msg.cmd === 'DISPATCH' && msg.evt === 'READY') {
            this.ready = true;
            this.connecting = false;
            console.log(`  Discord RPC : Connected (${this.config.clientId})`);
            if (this.lastActivity) this.sendActivity(this.lastActivity);
          }
        } catch {
          // ignore malformed frame
        }
      }
    });

    sock.on('error', () => {
      if (!this.ready) tryNextOrWait();
      else this.handleDisconnect();
    });

    sock.on('close', () => {
      if (!this.ready) tryNextOrWait();
      else this.handleDisconnect();
    });
  }

  handleDisconnect() {
    this.ready = false;
    this.connecting = false;
    this.socket = null;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(0), 15_000);
  }

  sendActivity(activity) {
    if (!this.ready || !this.socket || this.socket.destroyed) return;
    try {
      const payload = {
        cmd: 'SET_ACTIVITY',
        args: {
          pid: process.pid,
          activity,
        },
        nonce: crypto.randomUUID(),
      };
      this.socket.write(encodeFrame(OP_FRAME, payload));
    } catch {
      this.handleDisconnect();
    }
  }

  updateFromPlayback(state) {
    if (!this.config.enabled || !this.config.clientId) return;

    const track = state?.track;
    if (!track || !track.title) {
      if (this.lastSignature !== 'none') {
        this.lastSignature = 'none';
        this.lastActivity = null;
        this.sendActivity(null);
      }
      return;
    }

    const isPlaying = Boolean(state.isPlaying);
    const curSec = Math.max(0, Number(state.currentTime) || 0);
    const durSec = Math.max(0, Number(state.duration) || Number(track.duration) || 0);
    const nowSec = Math.floor(Date.now() / 1000);
    const startSec = Math.floor(nowSec - curSec);
    const endSec = durSec > 0 ? Math.floor(startSec + durSec) : 0;

    const baseSig = `${track.id || track.title}|${isPlaying ? 1 : 0}|${this.config.statusDisplayType}|${this.config.showCover ? 1 : 0}|${this.config.showButtons ? 1 : 0}|${this.config.buttonLabel}`;
    const seekDrifted = isPlaying && Math.abs(startSec - this.lastStartSec) > 3;
    if (baseSig === this.lastSignature && !seekDrifted) {
      return;
    }

    this.lastSignature = baseSig;
    this.lastStartSec = startSec;

    const activity = {
      type: 2, // LISTENING
      status_display_type: this.config.statusDisplayType,
      details: clampText(track.title, 'Unknown Track'),
      state: clampText(track.artist || 'Unknown Artist', 'Unknown Artist'),
      instance: false,
    };

    if (isPlaying && durSec > 0) {
      activity.timestamps = { start: startSec, end: endSec };
    }

    const art = typeof track.artwork === 'string' && /^https?:\/\//i.test(track.artwork)
      ? track.artwork
      : '';
    if (this.config.showCover && art) {
      activity.assets = {
        large_image: art,
        large_text: clampText(track.album || 'ValMusic', 'ValMusic'),
      };
    } else {
      activity.assets = {
        large_text: 'ValMusic',
      };
    }

    if (!isPlaying) {
      activity.assets.small_text = 'Dijeda';
    }

    if (this.config.showButtons && track.videoId && /^[a-zA-Z0-9_-]{11}$/.test(track.videoId)) {
      activity.buttons = [
        {
          label: clampText(this.config.buttonLabel, 'Listen on YT Music', 32),
          url: `https://music.youtube.com/watch?v=${track.videoId}`,
        },
      ];
    }

    this.lastActivity = activity;
    this.sendActivity(activity);
  }
}

module.exports = { DiscordRpcClient };
