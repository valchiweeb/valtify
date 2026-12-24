(() => {
  const GENRES = [
    'Senang', 'Perjalanan', 'Bersantai', 'Sedih', 'Mengisi energi',
    'Romansa', 'Fokus', 'Tidur', 'Pesta', 'Olahraga'
  ];

  const MOOD_QUERY = {
    'Senang': 'upbeat happy feel good songs',
    'Perjalanan': 'road trip driving music playlist',
    'Bersantai': 'chill relaxing indie lo-fi songs',
    'Sedih': 'sad emotional songs ballad',
    'Mengisi energi': 'energetic hype workout music',
    'Romansa': 'romantic love songs',
    'Fokus': 'focus study instrumental lofi',
    'Tidur': 'sleep calm ambient music',
    'Pesta': 'party dance hits',
    'Olahraga': 'gym workout motivation music',
  };

  const state = {
    view: 'home',
    source: 'ytm', // 'ytm' | 'audius'
    searchType: 'songs', // 'songs' | 'videos' | 'audius'
    lastQuery: '',
    genre: 'All',
    exploreTime: 'week',
    ytmSections: [],
    personalized: null,
    trending: [],
    explore: [],
    local: [],
    library: { favorites: [], playlists: [], history: [], overlay: {} },
    activePlaylistId: null,
    libTab: 'favorites',
    queue: [],
    queueIndex: -1,
    currentTrack: null,
    shuffle: false,
    repeat: false,
    lastSyncAt: 0,
    activeEngine: 'audio', // 'audio' | 'yt'
    ytReady: false,
    ytPlayer: null,
    pendingYtVideoId: null,
    ytPollTimer: null,
    lyricsLines: [], // [{ time, text }]
    lyricsData: null,
    lyricOffset: 0, // seconds (+ advances lyrics earlier, - delays)
    romanizeLyrics: localStorage.getItem('valmusic:romanize') !== '0',
    audioQuality: ['low', 'medium', 'high'].includes(localStorage.getItem('valmusic:audioQuality'))
      ? localStorage.getItem('valmusic:audioQuality')
      : 'high',
    crossfadeSec: [0, 3, 6, 9, 12].includes(Number(localStorage.getItem('valmusic:crossfadeSec')))
      ? Number(localStorage.getItem('valmusic:crossfadeSec'))
      : 0,
    directAudio: localStorage.getItem('valmusic:directAudio') !== '0', // default ON: bypasses AudioContext so PC EQ applies cleanly
    radioLoading: false,
    autoplayRadio: true,
  };

  const $ = (sel) => document.querySelector(sel);
  const audioA = $('#audio');
  const audioB = new Audio();
  audioB.preload = 'auto';
  audioB.crossOrigin = 'anonymous';
  let audio = audioA;
  let standbyAudio = audioB;
  let qualitySwitchToken = 0;
  let qualitySwapTimer = null;
  let crossfadeActive = false;
  let crossfadeForTrackId = null;
  let crossfadeCleanupTimer = null;

  // ---- Official YouTube IFrame Player API ----
  function initYouTubePlayer() {
    if (!window.YT || !window.YT.Player || state.ytPlayer) return;
    state.ytPlayer = new window.YT.Player('ytPlayerMount', {
      height: '100%',
      width: '100%',
      playerVars: {
        autoplay: 1,
        controls: 1,
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
      },
      events: {
        onReady: () => {
          state.ytReady = true;
          const vol = Math.round(audio.volume * 100);
          state.ytPlayer.setVolume(vol);
          if (state.pendingYtVideoId) {
            state.ytPlayer.loadVideoById(state.pendingYtVideoId);
            state.pendingYtVideoId = null;
          }
        },
        onStateChange: (e) => {
          if (state.activeEngine !== 'yt') return;
          const YT = window.YT.PlayerState;
          if (e.data === YT.PLAYING) {
            setPlayButtonUI(true);
            syncPlaybackState(true);
          } else if (e.data === YT.PAUSED || e.data === YT.CUED) {
            setPlayButtonUI(false);
            syncPlaybackState(true);
          } else if (e.data === YT.ENDED) {
            if (state.repeat) {
              state.ytPlayer.seekTo(0, true);
              state.ytPlayer.playVideo();
            } else {
              playNext();
            }
          }
        },
        onError: () => {
          showToast('Video ini dibatasi embed oleh YouTube. Mencoba lagu berikutnya...');
          setTimeout(playNext, 900);
        },
      },
    });
  }

  window.onYouTubeIframeAPIReady = () => initYouTubePlayer();
  if (window.YT && window.YT.Player) initYouTubePlayer();

  // ---- Unified Playback Getters ----
  function getCurrentTime() {
    if (state.activeEngine === 'yt' && state.ytReady && state.ytPlayer?.getCurrentTime) {
      return Number(state.ytPlayer.getCurrentTime()) || 0;
    }
    return Number(audio.currentTime) || 0;
  }

  function getDuration() {
    if (state.activeEngine === 'yt' && state.ytReady && state.ytPlayer?.getDuration) {
      return Number(state.ytPlayer.getDuration()) || Number(state.currentTrack?.duration) || 0;
    }
    return Number(audio.duration) || Number(state.currentTrack?.duration) || 0;
  }

  function isPlayingNow() {
    if (!state.currentTrack) return false;
    if (state.activeEngine === 'yt' && state.ytReady && state.ytPlayer?.getPlayerState) {
      return state.ytPlayer.getPlayerState() === window.YT?.PlayerState?.PLAYING;
    }
    return !audio.paused;
  }

  function setPlayButtonUI(playing) {
    $('#playIcon').classList.toggle('hidden', playing);
    $('#pauseIcon').classList.toggle('hidden', !playing);
  }

  // ---- Utilities ----
  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function escapeHtml(str = '') {
    return String(str).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  let toastTimer;
  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function isFav(trackId) {
    return state.library.favorites.some((t) => t.id === trackId);
  }

  function artHtml(track) {
    if (track?.artwork) {
      const fallback = track.videoId ? `https://i.ytimg.com/vi/${encodeURIComponent(track.videoId)}/hqdefault.jpg` : '';
      const onErr = fallback
        ? `onerror="if(this.src!=='${fallback}'){this.src='${fallback}';}else{this.style.display='none';}"`
        : `onerror="this.style.display='none';"`;
      return `<img src="${escapeHtml(track.artwork)}" alt="" loading="lazy" referrerpolicy="no-referrer" ${onErr} />`;
    }
    if (track?.videoId) {
      return `<img src="https://i.ytimg.com/vi/${encodeURIComponent(track.videoId)}/hqdefault.jpg" alt="" loading="lazy" referrerpolicy="no-referrer" />`;
    }
    return `<span>♪</span>`;
  }

  // ---- Real Web Audio API Equalizer (shared across dual <audio> decks for seamless crossfade) ----
  let audioCtx = null;
  let analyser = null;
  let eqData = null;
  let eqConnected = false;
  const deckNodes = new Map();

  function connectDeckToEq(el) {
    if (!audioCtx || !analyser || deckNodes.has(el)) return deckNodes.get(el) || null;
    try {
      const src = audioCtx.createMediaElementSource(el);
      const gain = audioCtx.createGain();
      gain.gain.value = el === audio ? 1 : 0;
      src.connect(gain);
      gain.connect(analyser);
      const node = { src, gain };
      deckNodes.set(el, node);
      return node;
    } catch (err) {
      console.warn('Web Audio deck bind skipped:', err.message);
      return null;
    }
  }

  function ensureRealEqualizer() {
    // Direct Audio mode skips Web Audio hijack so output matches downloaded file & PC/Realtek/APO EQ 1:1
    if (state.directAudio) return;
    if (eqConnected) {
      if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {});
      connectDeckToEq(audioA);
      connectDeckToEq(audioB);
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      analyser.connect(audioCtx.destination);
      connectDeckToEq(audioA);
      connectDeckToEq(audioB);
      eqData = new Uint8Array(analyser.frequencyBinCount);
      eqConnected = true;
    } catch (err) {
      console.warn('Web Audio EQ init skipped:', err.message);
    }
  }

  let volumeFadeTimer = null;
  function fadeDecksVolume(outgoing, incoming, fadeSec) {
    clearInterval(volumeFadeTimer);
    const targetVol = Number(outgoing.volume) || 0.85;
    incoming.volume = 0;
    const t0 = performance.now();
    const durMs = Math.max(120, fadeSec * 1000);
    volumeFadeTimer = setInterval(() => {
      const p = Math.min(1, (performance.now() - t0) / durMs);
      const angle = p * Math.PI * 0.5;
      try {
        outgoing.volume = Math.max(0, Math.min(1, targetVol * Math.cos(angle)));
        incoming.volume = Math.max(0, Math.min(1, targetVol * Math.sin(angle)));
      } catch {}
      if (p >= 1) {
        clearInterval(volumeFadeTimer);
        volumeFadeTimer = null;
        try { incoming.volume = targetVol; } catch {}
      }
    }, 30);
  }

  function resetDeckGains() {
    clearInterval(volumeFadeTimer);
    volumeFadeTimer = null;
    const now = audioCtx?.currentTime || 0;
    const activeNode = deckNodes.get(audio);
    const otherNode = deckNodes.get(standbyAudio);
    if (activeNode) {
      activeNode.gain.gain.cancelScheduledValues(now);
      activeNode.gain.gain.setValueAtTime(1, now);
    }
    if (otherNode) {
      otherNode.gain.gain.cancelScheduledValues(now);
      otherNode.gain.gain.setValueAtTime(0, now);
    }
  }

  function cancelPendingQualitySwitch() {
    qualitySwitchToken++;
    clearTimeout(qualitySwapTimer);
    qualitySwapTimer = null;
    clearTimeout(crossfadeCleanupTimer);
    crossfadeCleanupTimer = null;
    crossfadeActive = false;
    crossfadeForTrackId = null;
    try {
      standbyAudio.pause();
      standbyAudio.removeAttribute('src');
      standbyAudio.load();
    } catch {}
    resetDeckGains();
  }

  function resolveTrackStreamUrl(track) {
    if (!track) return '';
    return track.source === 'ytm' && track.videoId
      ? `/api/stream/ytm/${encodeURIComponent(track.videoId)}?quality=${encodeURIComponent(state.audioQuality)}`
      : track.streamUrl;
  }

  function makeEqualPowerCurve(direction, steps = 24) {
    const curve = new Float32Array(steps);
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      curve[i] = direction === 'in'
        ? Math.sin(t * Math.PI * 0.5)
        : Math.cos(t * Math.PI * 0.5);
    }
    return curve;
  }

  let eqPostTimer = 0;
  function sampleAndBroadcastEq() {
    if (state.activeEngine !== 'audio' || audio.paused || !analyser || !eqData) return;
    const now = Date.now();
    if (now - eqPostTimer < 120) return;
    eqPostTimer = now;

    analyser.getByteFrequencyData(eqData);
    const bars = [];
    const bandCount = 10;
    const step = Math.max(1, Math.floor(eqData.length / bandCount));
    for (let i = 0; i < bandCount; i++) {
      let sum = 0;
      for (let j = 0; j < step; j++) sum += eqData[i * step + j] || 0;
      bars.push(Math.round((sum / step / 255) * 100));
    }
    fetch('/api/eq', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bars }),
    }).catch(() => {});
  }
  setInterval(sampleAndBroadcastEq, 120);

  // ---- Sync state to server for OBS Overlay ----
  async function syncPlaybackState(force = false) {
    const now = Date.now();
    if (!force && now - state.lastSyncAt < 450) return;
    state.lastSyncAt = now;
    try {
      await fetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          track: state.currentTrack,
          isPlaying: isPlayingNow(),
          currentTime: getCurrentTime() + state.lyricOffset,
          duration: getDuration(),
          volume: audio.volume,
          lyrics: state.lyricsLines,
          eqSource: state.activeEngine === 'audio' && eqConnected ? 'real' : 'sim',
        }),
      });
    } catch {
      // ignore transient errors
    }
  }

  // Fast polling for snappy lyrics sync & YouTube IFrame progress
  setInterval(() => {
    if (state.activeEngine === 'yt' && state.currentTrack) {
      updateProgressUI();
      syncPlaybackState(false);
    }
    highlightActiveLyric();
  }, 80);

  function updateProgressUI() {
    const cur = getCurrentTime();
    const dur = getDuration();
    const pct = dur ? Math.min(100, (cur / dur) * 100) : 0;
    $('#progressFill').style.width = `${pct}%`;
    $('#progressThumb').style.left = `${pct}%`;
    $('#curTime').textContent = fmtTime(cur);
    $('#totTime').textContent = fmtTime(dur);
  }

  // ---- Synced Lyrics ----
  function parseLrc(lrc) {
    const lines = [];
    const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)/;
    for (const raw of String(lrc).split('\n')) {
      const m = regex.exec(raw);
      if (!m) continue;
      const min = Number(m[1]);
      const sec = Number(m[2]);
      const ms = m[3] ? Number(m[3].padEnd(3, '0')) : 0;
      const text = m[4].trim();
      lines.push({ time: min * 60 + sec + ms / 1000, text });
    }
    return lines;
  }

  function renderLoadedLyrics() {
    const box = $('#lyricsBox');
    const romBtn = $('#toggleRomanizeBtn');
    const langLabel = $('#lyricsLangLabel');
    const data = state.lyricsData;
    state.lyricsLines = [];

    if (!data) {
      romBtn?.classList.add('hidden');
      box.innerHTML = `<div class="empty-state">Putar lagu untuk memuat lirik tersinkronisasi.</div>`;
      return;
    }

    const canRom = Boolean(data.hasCjk && (data.romanizedSyncedLyrics || data.romanizedPlainLyrics));
    romBtn?.classList.toggle('hidden', !canRom);
    if (romBtn) romBtn.textContent = state.romanizeLyrics ? 'Latin: ON' : 'Asli';
    if (langLabel) {
      const srcTag = data.source ? ` · ${data.source}` : '';
      langLabel.textContent = (canRom ? (state.romanizeLyrics ? 'Lirik (Latin)' : 'Lirik (Asli)') : 'Lirik') + srcTag;
    }

    const useRom = canRom && state.romanizeLyrics;
    const syncedText = useRom ? (data.romanizedSyncedLyrics || data.syncedLyrics) : data.syncedLyrics;
    const plainText = useRom ? (data.romanizedPlainLyrics || data.plainLyrics) : data.plainLyrics;

    if (syncedText) {
      state.lyricsLines = parseLrc(syncedText).filter((l) => l.text);
      box.innerHTML = state.lyricsLines
        .map((l, i) => `<div class="lyric-line" data-lidx="${i}">${escapeHtml(l.text)}</div>`)
        .join('');
    } else if (plainText) {
      box.innerHTML = `<div class="lyric-plain">${escapeHtml(plainText)}</div>`;
    } else {
      box.innerHTML = `<div class="empty-state">Lirik tidak ditemukan untuk lagu ini.</div>`;
    }
    syncPlaybackState(true);
  }

  async function loadLyricsForTrack(track) {
    const box = $('#lyricsBox');
    state.lyricsData = null;
    state.lyricsLines = [];
    $('#toggleRomanizeBtn')?.classList.add('hidden');
    if (!track) {
      box.innerHTML = `<div class="empty-state">Putar lagu untuk memuat lirik tersinkronisasi.</div>`;
      return;
    }
    box.innerHTML = `<div class="empty-state">Mencari lirik...</div>`;
    try {
      const q = new URLSearchParams({
        artist: track.artist || '',
        title: track.title || '',
        videoId: track.videoId || '',
      });
      const res = await fetch(`/api/lyrics?${q}`);
      const data = await res.json();
      if (state.currentTrack?.id !== track.id) return;
      state.lyricsData = data;
      renderLoadedLyrics();
      renderNpLyrics();
    } catch {
      box.innerHTML = `<div class="empty-state">Gagal memuat lirik.</div>`;
    }
  }

  function getLyricOffsetKey(track) {
    return track?.id ? `valmusic:loff:${track.id}` : '';
  }

  function updateLyricOffsetUI() {
    const el = $('#lyricOffsetVal');
    if (el) el.textContent = `${state.lyricOffset > 0 ? '+' : ''}${state.lyricOffset.toFixed(1)}s`;
  }

  function scrollChildToCenter(container, el) {
    if (!container || !el) return;
    const target = el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
  }

  function highlightActiveLyric() {
    if (!state.lyricsLines.length) return;
    // Slight +0.18s lead so visual highlight lands right on the vocal beat
    const cur = getCurrentTime() + state.lyricOffset + 0.18;
    let idx = -1;
    for (let i = 0; i < state.lyricsLines.length; i++) {
      if (cur >= state.lyricsLines[i].time) idx = i;
      else break;
    }
    const drawerBox = $('#lyricsBox');
    const els = document.querySelectorAll('#lyricsBox .lyric-line');
    els.forEach((el, i) => {
      const active = i === idx;
      if (active && !el.classList.contains('active')) {
        el.classList.add('active');
        if ($('#pane-lyrics').classList.contains('active')) {
          scrollChildToCenter(drawerBox, el);
        }
      } else if (!active) {
        el.classList.remove('active');
      }
    });

    // Also highlight giant fullscreen Now Playing lyrics (never scrolls parent overlay!)
    const npBox = $('#npLyricsList');
    const npEls = document.querySelectorAll('#npLyricsList .np-lyric-line');
    npEls.forEach((el, i) => {
      const active = i === idx;
      if (active && !el.classList.contains('active')) {
        el.classList.add('active');
        if (!$('#nowPlayingOverlay').classList.contains('hidden') && $('#np-pane-lyrics').classList.contains('active')) {
          scrollChildToCenter(npBox, el);
        }
      } else if (!active) {
        el.classList.remove('active');
      }
    });
  }

  // ---- View & Drawer Switching ----
  function switchView(viewName) {
    state.view = viewName;
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = $(`#view-${viewName}`);
    if (target) target.classList.add('active');

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    document.querySelectorAll('.pl-item').forEach((btn) => {
      btn.classList.toggle('active', viewName === 'playlist' && btn.dataset.id === state.activePlaylistId);
    });

    if (viewName === 'home') loadPersonalizedHome();
    if (viewName === 'explore' && !state.explore.length) loadExplore();
    if (viewName === 'local') loadLocal(false);
    if (viewName === 'library') renderLibrary();

    // Lazy-load OBS overlay preview iframe only when Overlay tab is active (saves RAM & GPU)
    const previewFrame = $('#overlayPreviewFrame');
    if (viewName === 'overlay') {
      applyOverlayControlsFromState();
      if (previewFrame && previewFrame.getAttribute('src') === 'about:blank') {
        previewFrame.setAttribute('src', previewFrame.dataset.src || '/overlay');
      }
    } else if (previewFrame && previewFrame.getAttribute('src') !== 'about:blank') {
      previewFrame.setAttribute('src', 'about:blank');
    }
  }

  function switchDrawerTab(tabName) {
    document.querySelectorAll('.d-tab').forEach((b) => b.classList.toggle('active', b.dataset.dtab === tabName));
    document.querySelectorAll('.drawer-pane').forEach((p) => p.classList.toggle('active', p.id === `pane-${tabName}`));
    $('#queueDrawer').classList.add('open');
  }

  // ---- YouTube Music Real Radio / Up Next Algorithm ----
  async function loadYtmRadio(videoId, replaceQueue = false) {
    if (!videoId || state.radioLoading) return;
    state.radioLoading = true;
    try {
      const res = await fetch(`/api/ytm/upnext?videoId=${encodeURIComponent(videoId)}`);
      if (!res.ok) return;
      const data = await res.json();
      const recs = data.tracks || [];
      if (!recs.length) return;

      const existingIds = new Set(state.queue.map((t) => t.id));
      const fresh = recs.filter((t) => !existingIds.has(t.id) && t.videoId !== videoId);

      if (replaceQueue && state.currentTrack?.videoId === videoId) {
        state.queue = [state.currentTrack, ...recs.filter((t) => t.videoId !== videoId)];
        state.queueIndex = 0;
      } else if (fresh.length) {
        state.queue.push(...fresh.slice(0, 25));
      }
      renderQueue();
    } catch {
      // ignore transient radio fetch errors
    } finally {
      state.radioLoading = false;
    }
  }

  // ---- Playback ----
  function playTrack(track, queueList = null, opts = {}) {
    if (!track) return;
    if (track.source === 'ytm-playlist' && track.playlistId) {
      openAndImportYtmPlaylist(track.playlistId, false);
      return;
    }

    const fromSearchOrRadio =
      opts.useRadio !== undefined
        ? opts.useRadio
        : track.source === 'ytm' && (state.view === 'search' || state.view === 'home');

    if (fromSearchOrRadio && track.source === 'ytm' && track.videoId) {
      state.queue = [track];
      state.queueIndex = 0;
      loadYtmRadio(track.videoId, true);
    } else if (queueList && queueList.length) {
      state.queue = queueList.filter((t) => t.source !== 'ytm-playlist');
      state.queueIndex = state.queue.findIndex((t) => t.id === track.id);
    } else if (!state.queue.some((t) => t.id === track.id)) {
      state.queue.unshift(track);
      state.queueIndex = 0;
    } else {
      state.queueIndex = state.queue.findIndex((t) => t.id === track.id);
    }

    // Infinite YouTube Music Autoplay: extend queue when near the end
    if (
      state.autoplayRadio &&
      track.source === 'ytm' &&
      track.videoId &&
      !fromSearchOrRadio &&
      state.queue.length - state.queueIndex <= 3
    ) {
      loadYtmRadio(track.videoId, false);
    }

    state.currentTrack = track;
    const offKey = getLyricOffsetKey(track);
    state.lyricOffset = offKey ? (Number(localStorage.getItem(offKey)) || 0) : 0;
    updateLyricOffsetUI();

    // Stream all tracks (YouTube Music via yt-dlp proxy, Audius, Local) through HTML5 <audio>
    cancelPendingQualitySwitch();
    if (state.ytReady && state.ytPlayer?.stopVideo) {
      state.ytPlayer.stopVideo();
    }
    state.activeEngine = 'audio';
    ensureRealEqualizer();
    resetDeckGains();
    const resolvedStreamUrl = resolveTrackStreamUrl(track);
    audio.src = resolvedStreamUrl;
    setPlayButtonUI(true);
    audio.play().catch(() => {
      setPlayButtonUI(false);
      showToast('Gagal memutar lagu ini.');
    });

    updateNowPlayingUI();
    renderQueue();
    renderNowPlayingOverlay();
    loadLyricsForTrack(track);
    syncPlaybackState(true);

    fetch('/api/library/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ track }),
    }).then(() => {
      state.library.history = [track, ...state.library.history.filter((t) => t.id !== track.id)].slice(0, 50);
    }).catch(() => {});
  }

  // ---- MediaSession API (OS Media Keys & Lockscreen Controls) ----
  function updateMediaSession(track) {
    if (!('mediaSession' in navigator) || !track) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title || 'ValMusic',
        artist: track.artist || '',
        album: track.album || 'ValMusic',
        artwork: track.artwork ? [{ src: track.artwork, sizes: '480x480', type: 'image/jpeg' }] : [],
      });
      navigator.mediaSession.setActionHandler('play', () => { if (!isPlayingNow()) togglePlayPause(); });
      navigator.mediaSession.setActionHandler('pause', () => { if (isPlayingNow()) togglePlayPause(); });
      navigator.mediaSession.setActionHandler('previoustrack', playPrev);
      navigator.mediaSession.setActionHandler('nexttrack', playNext);
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') seekTo(details.seekTime);
      });
    } catch {
      // ignore unsupported handlers
    }
  }

  function updateNowPlayingUI() {
    const t = state.currentTrack;
    updateMediaSession(t);
    $('#nowTitle').textContent = t ? t.title : 'Pilih lagu untuk diputar';
    const artistEl = $('#nowArtist');
    artistEl.textContent = t ? t.artist : 'ValMusic · YouTube Music';
    artistEl.classList.toggle('artist-link', Boolean(t && t.source === 'ytm'));
    artistEl.onclick = t && t.source === 'ytm'
      ? () => openArtistPage(t.artistId || '', t.artist || '')
      : null;
    $('#nowThumb').innerHTML = t ? artHtml(t) : '♪';

    const qBadge = $('#nowQuality');
    if (t?.quality) {
      qBadge.textContent = t.quality;
      qBadge.classList.remove('hidden');
    } else {
      qBadge.classList.add('hidden');
    }

    const liked = t && isFav(t.id);
    const likeBtn = $('#likeBtn');
    likeBtn.classList.toggle('active', Boolean(liked));
    likeBtn.querySelector('svg').setAttribute('fill', liked ? 'currentColor' : 'none');

    document.querySelectorAll('[data-track-id]').forEach((el) => {
      el.classList.toggle('playing', t && el.dataset.trackId === t.id);
    });
    renderNowPlayingOverlay();
  }

  // ---- Fullscreen Now Playing Overlay (YTM + Apple Music Style) ----
  let npMode = 'song'; // 'song' | 'video'

  function openNowPlaying() {
    const ov = $('#nowPlayingOverlay');
    if (!ov) return;
    ov.classList.remove('hidden');
    ov.scrollTop = 0;
    renderNowPlayingOverlay();
    renderNpLyrics();
  }

  function closeNowPlaying() {
    // Return YouTube video container back to drawer if moved
    if (npMode === 'video') setNpMode('song');
    $('#nowPlayingOverlay')?.classList.add('hidden');
  }

  function setNpMode(mode) {
    npMode = mode;
    document.querySelectorAll('#npModeSwitch .np-mode-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.npmode === mode);
    });
    const artFrame = $('#npArtFrame');
    const videoSlot = $('#npVideoSlot');
    const ytBox = $('#ytVideoContainer');
    const paneVideo = $('#pane-video');

    if (mode === 'video' && state.currentTrack?.source === 'ytm') {
      artFrame.classList.add('hidden');
      videoSlot.classList.remove('hidden');
      if (ytBox && ytBox.parentElement !== videoSlot) videoSlot.appendChild(ytBox);
    } else {
      artFrame.classList.remove('hidden');
      videoSlot.classList.add('hidden');
      if (ytBox && paneVideo && ytBox.parentElement !== paneVideo) {
        paneVideo.insertBefore(ytBox, paneVideo.firstChild);
      }
    }
  }

  function renderNowPlayingOverlay() {
    const ov = $('#nowPlayingOverlay');
    if (!ov || ov.classList.contains('hidden')) return;
    const t = state.currentTrack;

    $('#npTitle').textContent = t ? t.title : 'Pilih lagu untuk diputar';
    const npArtist = $('#npArtist');
    npArtist.textContent = t ? t.artist : 'ValMusic';
    npArtist.onclick = t && t.source === 'ytm'
      ? () => { closeNowPlaying(); openArtistPage(t.artistId || '', t.artist || ''); }
      : null;
    $('#npAlbum').textContent = t?.album ? `· ${t.album}` : '';

    const amb = $('#npAmbient');
    const frame = $('#npArtFrame');
    const img = $('#npCoverImg');
    if (t?.artwork) {
      amb.style.backgroundImage = `url("${t.artwork}")`;
      if (img.getAttribute('src') !== t.artwork) img.src = t.artwork;
      frame.classList.add('has-img');
    } else {
      amb.style.backgroundImage = 'none';
      frame.classList.remove('has-img');
    }

    const liked = t && isFav(t.id);
    $('#npLikeBtn').classList.toggle('active', Boolean(liked));
    $('#npLikeBtn').textContent = liked ? '♥ Disukai' : '♡ Sukai';

    $('#npQueueSource').textContent = t?.source === 'ytm'
      ? `Mix ${t.title}`
      : (t ? t.artist : 'Radio ValMusic');

    const qList = $('#npQueueList');
    qList.innerHTML = state.queue.map((q, i) => `
      <div class="np-q-row ${i === state.queueIndex ? 'playing' : ''}" data-npq="${i}" data-track-id="${escapeHtml(q.id)}">
        <div class="np-q-thumb">${artHtml(q)}</div>
        <div class="np-q-meta">
          <div class="np-q-title">${escapeHtml(q.title)}</div>
          <div class="np-q-artist">${escapeHtml(q.artist)}</div>
        </div>
        <div class="np-q-dur">${q.duration ? fmtTime(q.duration) : ''}</div>
      </div>
    `).join('');
    qList.querySelectorAll('[data-npq]').forEach((el) => {
      el.addEventListener('click', () => playTrack(state.queue[Number(el.dataset.npq)], null, { useRadio: false }));
    });

    const relList = $('#npRelatedList');
    const rel = state.queue.filter((_, i) => i !== state.queueIndex).slice(0, 18);
    relList.innerHTML = rel.length
      ? rel.map((r) => `
          <div class="np-q-row" data-nprel="${escapeHtml(r.id)}" data-track-id="${escapeHtml(r.id)}">
            <div class="np-q-thumb">${artHtml(r)}</div>
            <div class="np-q-meta">
              <div class="np-q-title">${escapeHtml(r.title)}</div>
              <div class="np-q-artist">${escapeHtml(r.artist)}</div>
            </div>
            <div class="np-q-dur">${r.duration ? fmtTime(r.duration) : ''}</div>
          </div>
        `).join('')
      : `<div class="empty-state">Putar lagu YouTube Music untuk melihat rekomendasi terkait.</div>`;
    relList.querySelectorAll('[data-nprel]').forEach((el) => {
      el.addEventListener('click', () => {
        const found = rel.find((x) => x.id === el.dataset.nprel);
        if (found) playTrack(found, [found], { useRadio: true });
      });
    });
  }

  function renderNpLyrics() {
    const list = $('#npLyricsList');
    const romBtn = $('#npRomanizeBtn');
    const data = state.lyricsData;
    if (!list) return;

    const canRom = Boolean(data?.hasCjk && (data.romanizedSyncedLyrics || data.romanizedPlainLyrics));
    if (romBtn) {
      romBtn.classList.toggle('hidden', !canRom);
      romBtn.textContent = state.romanizeLyrics ? 'Latin: ON' : 'Asli';
    }

    if (state.lyricsLines.length) {
      list.innerHTML = state.lyricsLines
        .map((l, i) => `<div class="np-lyric-line" data-npl-time="${l.time}" data-lidx="${i}">${escapeHtml(l.text)}</div>`)
        .join('');
      list.querySelectorAll('[data-npl-time]').forEach((el) => {
        el.addEventListener('click', () => seekTo(Number(el.dataset.nplTime)));
      });
    } else if (data?.plainLyrics) {
      const txt = canRom && state.romanizeLyrics ? (data.romanizedPlainLyrics || data.plainLyrics) : data.plainLyrics;
      list.innerHTML = `<div class="lyric-plain" style="font-size:1.05rem;line-height:1.9;">${escapeHtml(txt)}</div>`;
    } else {
      list.innerHTML = `<div class="empty-state">Lirik belum tersedia untuk lagu ini.</div>`;
    }
  }

  function togglePlayPause() {
    if (!state.currentTrack) {
      if (state.trending.length) playTrack(state.trending[0], state.trending);
      return;
    }
    if (state.activeEngine === 'yt' && state.ytReady && state.ytPlayer) {
      if (isPlayingNow()) state.ytPlayer.pauseVideo();
      else state.ytPlayer.playVideo();
    } else {
      if (audio.paused) audio.play().catch(() => {});
      else audio.pause();
    }
  }

  function playNext() {
    if (!state.queue.length) return;
    if (state.shuffle) {
      state.queueIndex = Math.floor(Math.random() * state.queue.length);
    } else {
      state.queueIndex = (state.queueIndex + 1) % state.queue.length;
    }
    playTrack(state.queue[state.queueIndex], null, { useRadio: false });
  }

  function playPrev() {
    if (!state.queue.length) return;
    if (getCurrentTime() > 3) {
      seekTo(0);
      return;
    }
    state.queueIndex = (state.queueIndex - 1 + state.queue.length) % state.queue.length;
    playTrack(state.queue[state.queueIndex], null, { useRadio: false });
  }

  function seekTo(sec) {
    if (state.activeEngine === 'yt' && state.ytReady && state.ytPlayer?.seekTo) {
      state.ytPlayer.seekTo(sec, true);
    } else {
      audio.currentTime = sec;
    }
    updateProgressUI();
    syncPlaybackState(true);
  }

  // ---- Audio Events (bound to both decks; only active deck drives UI/state) ----
  function bindAudioEvents(el) {
    el.addEventListener('play', () => {
      if (el !== audio) return;
      if (state.activeEngine === 'audio') {
        setPlayButtonUI(true);
        syncPlaybackState(true);
      }
    });
    el.addEventListener('pause', () => {
      if (el !== audio) return;
      if (state.activeEngine === 'audio') {
        setPlayButtonUI(false);
        syncPlaybackState(true);
      }
    });
    el.addEventListener('timeupdate', () => {
      if (el !== audio) return;
      if (state.activeEngine === 'audio') {
        updateProgressUI();
        syncPlaybackState(false);
        maybeStartTrackCrossfade();
      }
    });
    el.addEventListener('ended', () => {
      if (el !== audio) return;
      if (state.activeEngine !== 'audio') return;
      if (crossfadeActive) return;
      if (state.repeat) {
        audio.currentTime = 0;
        audio.play().catch(() => {});
      } else {
        playNext();
      }
    });
    el.addEventListener('error', () => {
      if (el !== audio) return;
      if (state.activeEngine !== 'audio' || !audio.getAttribute('src')) return;
      // Auto-retry once with stable medium M4A if high quality fails transiently
      const src = audio.getAttribute('src') || '';
      if (
        state.currentTrack?.source === 'ytm' &&
        state.currentTrack.videoId &&
        src.includes('/api/stream/ytm/') &&
        !src.includes('fallback=1')
      ) {
        const resumeAt = Number(audio.currentTime) || 0;
        const retryUrl = `/api/stream/ytm/${encodeURIComponent(state.currentTrack.videoId)}?quality=medium&fallback=1`;
        audio.src = retryUrl;
        audio.addEventListener(
          'loadedmetadata',
          () => {
            if (resumeAt > 0.5) {
              try { audio.currentTime = resumeAt; } catch {}
            }
            audio.play().catch(() => {});
          },
          { once: true }
        );
        return;
      }
      setPlayButtonUI(false);
      showToast('Stream audio gagal dimuat.');
    });
  }
  bindAudioEvents(audioA);
  bindAudioEvents(audioB);

  function getNextQueueIndex() {
    if (state.queue.length <= 1) return -1;
    if (state.shuffle) {
      let idx = Math.floor(Math.random() * state.queue.length);
      if (idx === state.queueIndex) idx = (idx + 1) % state.queue.length;
      return idx;
    }
    return (state.queueIndex + 1) % state.queue.length;
  }

  async function startTrackCrossfade(nextIdx) {
    const nextTrack = state.queue[nextIdx];
    if (!nextTrack || nextTrack.source === 'ytm-playlist') return;

    const outgoing = audio;
    const incoming = standbyAudio;
    const outTrackId = state.currentTrack?.id;
    const token = ++qualitySwitchToken;
    crossfadeForTrackId = outTrackId;

    ensureRealEqualizer();
    const inNode = connectDeckToEq(incoming);
    const outNode = connectDeckToEq(outgoing);

    try {
      incoming.pause();
      incoming.removeAttribute('src');
      incoming.volume = outgoing.volume;
      incoming.muted = outgoing.muted;
      incoming.playbackRate = outgoing.playbackRate;
      if (inNode && audioCtx) {
        const now = audioCtx.currentTime;
        inNode.gain.gain.cancelScheduledValues(now);
        inNode.gain.gain.setValueAtTime(0, now);
      }

      incoming.src = resolveTrackStreamUrl(nextTrack);
      incoming.load();

      if (incoming.readyState < 3) {
        await waitForDeckEvent(incoming, 'canplay', token, 15000);
      }
      if (
        token !== qualitySwitchToken ||
        state.currentTrack?.id !== outTrackId ||
        outgoing.paused
      ) {
        throw new Error('cancelled');
      }

      // Wait until we actually hit the exact crossfade window (so yt-dlp preload finishes ahead of time)
      while (
        token === qualitySwitchToken &&
        state.currentTrack?.id === outTrackId &&
        !outgoing.paused
      ) {
        const d = Number(outgoing.duration) || 0;
        const c = Number(outgoing.currentTime) || 0;
        const rem = d > 0 ? d - c : 0;
        if (rem <= state.crossfadeSec + 0.15) break;
        await new Promise((r) => setTimeout(r, 150));
      }
      if (
        token !== qualitySwitchToken ||
        state.currentTrack?.id !== outTrackId ||
        outgoing.paused
      ) {
        throw new Error('cancelled');
      }

      const dur = Number(outgoing.duration) || 0;
      const cur = Number(outgoing.currentTime) || 0;
      const remaining = dur > 0 ? Math.max(0.8, dur - cur - 0.1) : state.crossfadeSec;
      const fadeSec = Math.max(0.8, Math.min(state.crossfadeSec, remaining));

      await incoming.play();
      if (token !== qualitySwitchToken || state.currentTrack?.id !== outTrackId) {
        incoming.pause();
        throw new Error('cancelled');
      }

      crossfadeActive = true;

      // Swap active deck pointers so UI/progress/lyrics immediately follow incoming track
      audio = incoming;
      standbyAudio = outgoing;
      state.queueIndex = nextIdx;
      state.currentTrack = nextTrack;
      const offKey = getLyricOffsetKey(nextTrack);
      state.lyricOffset = offKey ? (Number(localStorage.getItem(offKey)) || 0) : 0;
      updateLyricOffsetUI();

      if (
        state.autoplayRadio &&
        nextTrack.source === 'ytm' &&
        nextTrack.videoId &&
        state.queue.length - state.queueIndex <= 3
      ) {
        loadYtmRadio(nextTrack.videoId, false);
      }

      if (inNode && outNode && audioCtx) {
        const t0 = audioCtx.currentTime;
        outNode.gain.gain.cancelScheduledValues(t0);
        inNode.gain.gain.cancelScheduledValues(t0);
        outNode.gain.gain.setValueCurveAtTime(makeEqualPowerCurve('out'), t0, fadeSec);
        inNode.gain.gain.setValueCurveAtTime(makeEqualPowerCurve('in'), t0, fadeSec);
      } else {
        fadeDecksVolume(outgoing, incoming, fadeSec);
      }

      updateNowPlayingUI();
      renderQueue();
      renderNowPlayingOverlay();
      loadLyricsForTrack(nextTrack);
      syncPlaybackState(true);

      fetch('/api/library/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ track: nextTrack }),
      }).then(() => {
        state.library.history = [nextTrack, ...state.library.history.filter((t) => t.id !== nextTrack.id)].slice(0, 50);
      }).catch(() => {});

      clearTimeout(crossfadeCleanupTimer);
      crossfadeCleanupTimer = setTimeout(() => {
        if (standbyAudio === outgoing) {
          try {
            outgoing.pause();
            outgoing.removeAttribute('src');
            outgoing.load();
          } catch {}
        }
        crossfadeActive = false;
        crossfadeForTrackId = null;
      }, Math.round(fadeSec * 1000) + 120);
    } catch (err) {
      if (token === qualitySwitchToken) {
        crossfadeActive = false;
        crossfadeForTrackId = null;
        try {
          incoming.pause();
          incoming.removeAttribute('src');
          incoming.load();
        } catch {}
      }
    }
  }

  function maybeStartTrackCrossfade() {
    if (state.crossfadeSec <= 0) return;
    if (state.repeat || crossfadeActive) return;
    if (audio.paused || !state.currentTrack) return;
    if (crossfadeForTrackId === state.currentTrack.id) return;
    const dur = Number(audio.duration) || 0;
    const cur = Number(audio.currentTime) || 0;
    if (!Number.isFinite(dur) || dur <= state.crossfadeSec + 3) return;
    const remaining = dur - cur;
    // Start preloading ~5s ahead of the crossfade window so yt-dlp finishes before fade begins
    const preloadAt = state.crossfadeSec + 5;
    if (remaining > preloadAt || remaining < 0.8) return;
    const nextIdx = getNextQueueIndex();
    if (nextIdx < 0) return;
    startTrackCrossfade(nextIdx);
  }

  function waitForDeckEvent(el, eventName, token, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      if (token !== qualitySwitchToken) return reject(new Error('cancelled'));
      let done = false;
      const cleanup = () => {
        clearTimeout(timer);
        el.removeEventListener(eventName, onOk);
        el.removeEventListener('error', onErr);
      };
      const onOk = () => {
        if (done) return;
        done = true;
        cleanup();
        resolve();
      };
      const onErr = () => {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error('deck_error'));
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error('timeout'));
      }, timeoutMs);
      el.addEventListener(eventName, onOk, { once: true });
      el.addEventListener('error', onErr, { once: true });
    });
  }

  async function switchYtmQualitySeamless(track, qualityKey, desc) {
    const token = ++qualitySwitchToken;
    clearTimeout(qualitySwapTimer);
    qualitySwapTimer = null;

    const incoming = standbyAudio;
    const outgoing = audio;
    const trackId = track.id;

    ensureRealEqualizer();
    const inNode = connectDeckToEq(incoming);
    const outNode = connectDeckToEq(outgoing);

    try {
      incoming.pause();
      incoming.removeAttribute('src');
      incoming.volume = outgoing.volume;
      incoming.muted = outgoing.muted;
      incoming.playbackRate = outgoing.playbackRate;
      if (inNode) {
        const now = audioCtx.currentTime;
        inNode.gain.gain.cancelScheduledValues(now);
        inNode.gain.gain.setValueAtTime(0, now);
      }

      const newUrl = `/api/stream/ytm/${encodeURIComponent(track.videoId)}?quality=${encodeURIComponent(qualityKey)}`;
      incoming.src = newUrl;
      incoming.load();

      await waitForDeckEvent(incoming, 'loadedmetadata', token);
      if (token !== qualitySwitchToken || state.currentTrack?.id !== trackId) return;

      const targetPos = Math.max(0, Number(outgoing.currentTime) || 0);
      if (targetPos > 0.25) {
        const seekPromise = waitForDeckEvent(incoming, 'seeked', token);
        incoming.currentTime = targetPos;
        await seekPromise;
        if (token !== qualitySwitchToken || state.currentTrack?.id !== trackId) return;
      }

      if (incoming.readyState < 3) {
        await waitForDeckEvent(incoming, 'canplay', token);
        if (token !== qualitySwitchToken || state.currentTrack?.id !== trackId) return;
      }

      const wasPlaying = !outgoing.paused;
      if (wasPlaying) {
        const drift = (Number(outgoing.currentTime) || 0) - (Number(incoming.currentTime) || 0);
        if (Math.abs(drift) > 0.2) {
          try { incoming.currentTime = Math.max(0, Number(outgoing.currentTime) || 0); } catch {}
        }
        await incoming.play();
        if (token !== qualitySwitchToken || state.currentTrack?.id !== trackId) {
          incoming.pause();
          return;
        }
      }

      audio = incoming;
      standbyAudio = outgoing;

      if (wasPlaying && inNode && outNode && audioCtx) {
        const fadeSec = 0.14;
        const t0 = audioCtx.currentTime;
        outNode.gain.gain.cancelScheduledValues(t0);
        inNode.gain.gain.cancelScheduledValues(t0);
        outNode.gain.gain.setValueAtTime(outNode.gain.gain.value, t0);
        inNode.gain.gain.setValueAtTime(0, t0);
        outNode.gain.gain.linearRampToValueAtTime(0, t0 + fadeSec);
        inNode.gain.gain.linearRampToValueAtTime(1, t0 + fadeSec);
        qualitySwapTimer = setTimeout(() => {
          if (standbyAudio === outgoing) {
            outgoing.pause();
            outgoing.removeAttribute('src');
            outgoing.load();
          }
        }, 180);
      } else if (wasPlaying) {
        fadeDecksVolume(outgoing, incoming, 0.14);
        qualitySwapTimer = setTimeout(() => {
          if (standbyAudio === outgoing) {
            outgoing.pause();
            outgoing.removeAttribute('src');
            outgoing.load();
          }
        }, 180);
      } else {
        resetDeckGains();
        outgoing.pause();
        outgoing.removeAttribute('src');
        outgoing.load();
      }

      setPlayButtonUI(wasPlaying);
      showToast(`Kualitas audio: ${desc}`);
    } catch (err) {
      if (token !== qualitySwitchToken || err.message === 'cancelled') return;
      try {
        incoming.pause();
        incoming.removeAttribute('src');
        incoming.load();
      } catch {}
      showToast('Gagal memuat kualitas baru, tetap di kualitas sebelumnya.');
    }
  }

  // ---- Rendering ----
  function renderYtmHomeSections() {
    const wrap = $('#ytmHomeSections');
    if (!state.ytmSections.length) {
      wrap.innerHTML = '';
      return;
    }
    wrap.innerHTML = state.ytmSections.slice(0, 3).map((sec, sIdx) => {
      const rowId = `row-ytm-${sIdx}`;
      return `
        <div class="ytm-shelf">
          <div class="shelf-head">
            <div>
              <div class="shelf-eyebrow">YOUTUBE MUSIC</div>
              <h2 class="shelf-title">${escapeHtml(sec.title)}</h2>
            </div>
            <div class="shelf-controls">
              <button class="nav-circle" data-scroll-row="${rowId}" data-dir="-1">‹</button>
              <button class="nav-circle" data-scroll-row="${rowId}" data-dir="1">›</button>
            </div>
          </div>
          <div class="ytm-row" id="${rowId}">
            ${sec.items.slice(0, 12).map((t, tIdx) => `
              <div class="ytm-card ${state.currentTrack?.id === t.id ? 'playing' : ''}" data-sec="${sIdx}" data-idx="${tIdx}" data-track-id="${escapeHtml(t.id)}">
                <div class="ytm-art">
                  ${artHtml(t)}
                  <div class="ytm-center-play"><svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg></div>
                </div>
                <div class="ytm-card-title">${escapeHtml(t.title)}</div>
                <div class="ytm-card-sub">${t.source === 'ytm-playlist' ? 'Playlist' : 'Lagu'} · ${escapeHtml(t.artist)}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }).join('');

    wrap.querySelectorAll('.ytm-card').forEach((el) => {
      el.addEventListener('click', () => {
        const s = state.ytmSections[Number(el.dataset.sec)];
        const item = s.items[Number(el.dataset.idx)];
        playTrack(item, s.items);
      });
    });
    wrap.querySelectorAll('[data-scroll-row]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const row = document.getElementById(btn.dataset.scrollRow);
        if (row) row.scrollBy({ left: Number(btn.dataset.dir) * 620, behavior: 'smooth' });
      });
    });
  }

  function renderQuickPicks(tracks) {
    const grid = $('#quickPicksGrid');
    const slice = tracks.slice(0, 12);
    if (!slice.length) {
      grid.innerHTML = `<div class="empty-state">Tidak ada lagu ditemukan.</div>`;
      return;
    }
    grid.innerHTML = slice.map((t) => `
      <div class="ytm-mix-item ${state.currentTrack?.id === t.id ? 'playing' : ''}" data-track-id="${escapeHtml(t.id)}">
        <div class="ytm-mix-thumb">
          ${artHtml(t)}
          <div class="ytm-mix-play">▶</div>
        </div>
        <div class="ytm-mix-meta">
          <div class="ytm-mix-title">${escapeHtml(t.title)}</div>
          <div class="ytm-mix-sub">${escapeHtml(t.artist)} · 0 Iklan</div>
        </div>
      </div>
    `).join('');

    grid.querySelectorAll('.ytm-mix-item').forEach((el, idx) => {
      el.addEventListener('click', () => playTrack(slice[idx], tracks));
    });
  }

  function renderCards(container, tracks) {
    if (!tracks.length) {
      container.innerHTML = `<div class="empty-state">Belum ada lagu di sini.</div>`;
      return;
    }
    container.innerHTML = tracks.map((t) => `
      <article class="music-card ${state.currentTrack?.id === t.id ? 'playing' : ''}" data-track-id="${escapeHtml(t.id)}">
        <div class="card-art">
          ${artHtml(t)}
          <span class="card-hq ${t.source === 'ytm' ? 'ytm' : ''}">${escapeHtml(t.quality || 'HQ')}</span>
          <div class="card-play">▶</div>
        </div>
        <div class="card-title">${escapeHtml(t.title)}</div>
        <div class="card-sub">${escapeHtml(t.artist)}</div>
      </article>
    `).join('');

    container.querySelectorAll('.music-card').forEach((el, idx) => {
      el.addEventListener('click', () => playTrack(tracks[idx], tracks));
    });
  }

  function renderTrackTable(container, tracks, opts = {}) {
    if (!tracks.length) {
      container.innerHTML = `<div class="empty-state">${escapeHtml(opts.emptyText || 'Belum ada lagu.')}</div>`;
      return;
    }
    container.innerHTML = tracks.map((t) => {
      const liked = isFav(t.id);
      return `
        <div class="track-row ${state.currentTrack?.id === t.id ? 'playing' : ''}" data-track-id="${escapeHtml(t.id)}">
          <div class="row-art">${artHtml(t)}</div>
          <div class="row-info">
            <div class="row-title">${escapeHtml(t.title)}</div>
            <div class="row-artist">${t.source === 'ytm'
              ? `<span class="artist-link" data-open-artist="${escapeHtml(t.artistId || '')}" data-artist-name="${escapeHtml(t.artist)}">${escapeHtml(t.artist)}</span>`
              : escapeHtml(t.artist)}</div>
          </div>
          <div class="row-q">${escapeHtml(t.quality || 'HQ')}</div>
          <div class="row-dur">${t.duration ? fmtTime(t.duration) : '--:--'}</div>
          <div class="row-btns">
            ${t.source === 'ytm' && t.videoId ? `<button class="icon-btn btn-radio" data-action="radio" title="Mulai Radio YT Music dari lagu ini">Radio</button>` : ''}
            ${t.source === 'ytm' && t.videoId ? `<button class="icon-btn" data-action="download" title="Download lagu (pilih kualitas)">↓</button>` : ''}
            <button class="icon-btn btn-fav ${liked ? 'active' : ''}" data-action="fav" title="Sukai">♥</button>
            ${opts.playlistId ? `<button class="icon-btn" data-action="remove" title="Hapus dari playlist">×</button>` : `<button class="icon-btn" data-action="add" title="Tambah ke playlist">+</button>`}
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('.track-row').forEach((row, idx) => {
      const track = tracks[idx];
      row.addEventListener('click', (e) => {
        const artistLink = e.target.closest('[data-open-artist]');
        if (artistLink) {
          e.stopPropagation();
          openArtistPage(artistLink.dataset.openArtist, artistLink.dataset.artistName);
          return;
        }
        const actionBtn = e.target.closest('button');
        if (!actionBtn) {
          playTrack(track, tracks);
          return;
        }
        const action = actionBtn.dataset.action;
        if (action === 'radio') {
          playTrack(track, [track], { useRadio: true });
          switchDrawerTab('queue');
          showToast(`Memulai Radio dari "${track.title}"`);
        }
        if (action === 'fav') toggleFavorite(track);
        if (action === 'download') openDownloadModal({ mode: 'single', label: `${track.artist} — ${track.title}`, track });
        if (action === 'add') openAddToPlaylistModal(track);
        if (action === 'remove') removeFromPlaylist(opts.playlistId, track.id);
      });
    });
  }

  function renderQueue() {
    const list = $('#queueList');
    const countLabel = $('#queueCountLabel');
    if (countLabel) countLabel.textContent = `${state.queue.length} lagu`;
    if (!state.queue.length) {
      list.innerHTML = `<div class="empty-state">Antrean kosong.</div>`;
      return;
    }
    const header = state.currentTrack?.source === 'ytm'
      ? `<div class="muted" style="padding:4px 10px 8px;font-size:0.74rem;font-weight:700;letter-spacing:0.05em;">RADIO · ALGORITMA YOUTUBE MUSIC</div>`
      : '';
    list.innerHTML = header + state.queue.map((t, i) => `
      <div class="quick-item ${i === state.queueIndex ? 'playing' : ''}" data-q-idx="${i}" data-track-id="${escapeHtml(t.id)}" draggable="true">
        <div class="q-thumb">${artHtml(t)}</div>
        <div class="q-meta">
          <div class="q-title">${escapeHtml(t.title)}</div>
          <div class="q-artist">${escapeHtml(t.artist)}</div>
        </div>
        <button class="icon-btn q-remove-btn" data-q-remove="${i}" title="Hapus dari antrean">×</button>
      </div>
    `).join('');

    let dragFromIdx = null;
    list.querySelectorAll('.quick-item').forEach((el) => {
      const idx = Number(el.dataset.qIdx);
      el.addEventListener('click', (e) => {
        const rm = e.target.closest('[data-q-remove]');
        if (rm) {
          e.stopPropagation();
          const rmIdx = Number(rm.dataset.qRemove);
          state.queue.splice(rmIdx, 1);
          if (rmIdx < state.queueIndex) state.queueIndex--;
          else if (rmIdx === state.queueIndex) state.queueIndex = Math.min(state.queueIndex, state.queue.length - 1);
          renderQueue();
          return;
        }
        playTrack(state.queue[idx], null, { useRadio: false });
      });

      el.addEventListener('dragstart', () => {
        dragFromIdx = idx;
        el.classList.add('dragging');
      });
      el.addEventListener('dragend', () => el.classList.remove('dragging'));
      el.addEventListener('dragover', (e) => {
        e.preventDefault();
        el.classList.add('drag-over');
      });
      el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.classList.remove('drag-over');
        if (dragFromIdx === null || dragFromIdx === idx) return;
        const [moved] = state.queue.splice(dragFromIdx, 1);
        state.queue.splice(idx, 0, moved);
        if (state.currentTrack) {
          state.queueIndex = state.queue.findIndex((x) => x.id === state.currentTrack.id);
        }
        dragFromIdx = null;
        renderQueue();
      });
    });
  }

  function renderSidebarPlaylists() {
    const el = $('#sidebarPlaylists');
    el.innerHTML = state.library.playlists.map((pl) => `
      <button class="pl-item ${state.view === 'playlist' && state.activePlaylistId === pl.id ? 'active' : ''}" data-id="${escapeHtml(pl.id)}">
        ${escapeHtml(pl.name)}
      </button>
    `).join('');
    el.querySelectorAll('.pl-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activePlaylistId = btn.dataset.id;
        renderPlaylistView();
        switchView('playlist');
      });
    });
  }

  function renderLibrary() {
    document.querySelectorAll('#libraryTabs .sub-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.lib === state.libTab);
    });
    const q = ($('#libFilterInput')?.value || '').trim().toLowerCase();
    const sortBy = $('#libSortSelect')?.value || 'default';
    $('#libraryStats').textContent = `${state.library.favorites.length} disukai · ${state.library.playlists.length} playlist`;

    const container = $('#libraryList');
    if (state.libTab === 'playlists') {
      let pls = [...(state.library.playlists || [])];
      if (q) {
        pls = pls.filter((p) => String(p.name || '').toLowerCase().includes(q));
      }
      if (sortBy === 'title' || sortBy === 'artist') {
        pls.sort((a, b) => String(a.name).localeCompare(String(b.name)));
      }
      if (!pls.length) {
        container.innerHTML = `<div class="empty-state">${q ? 'Tidak ada playlist cocok dengan filter.' : 'Belum ada playlist.'}</div>`;
        return;
      }
      container.innerHTML = `
        <div class="lib-playlist-grid">
          ${pls.map((p) => {
            const firstArt = p.tracks?.find((t) => t?.artwork)?.artwork || '';
            const count = p.tracks?.length || 0;
            return `
              <button type="button" class="lib-playlist-card" data-open-pl="${escapeHtml(p.id)}">
                <div class="lib-pl-cover">
                  ${firstArt ? `<img src="${escapeHtml(firstArt)}" alt="" loading="lazy" />` : `<div class="lib-pl-fallback">♫</div>`}
                </div>
                <div class="lib-pl-name">${escapeHtml(p.name || 'Playlist')}</div>
                <div class="lib-pl-sub">${count} lagu</div>
              </button>
            `;
          }).join('')}
        </div>
      `;
      container.querySelectorAll('[data-open-pl]').forEach((card) => {
        card.addEventListener('click', () => {
          state.activePlaylistId = card.dataset.openPl;
          switchView('playlist');
          renderPlaylistView();
        });
      });
      return;
    }

    let list = [...(state.libTab === 'favorites' ? state.library.favorites : state.library.history)];
    if (q) {
      list = list.filter((t) =>
        String(t.title || '').toLowerCase().includes(q) ||
        String(t.artist || '').toLowerCase().includes(q) ||
        String(t.album || '').toLowerCase().includes(q)
      );
    }
    if (sortBy === 'title') list.sort((a, b) => String(a.title).localeCompare(String(b.title)));
    if (sortBy === 'artist') list.sort((a, b) => String(a.artist).localeCompare(String(b.artist)));

    renderTrackTable(container, list, {
      emptyText: q ? 'Tidak ada lagu cocok dengan filter.' : (state.libTab === 'favorites' ? 'Belum ada lagu yang disukai.' : 'Belum ada riwayat putar.')
    });
  }

  function renderPlaylistView() {
    const pl = state.library.playlists.find((p) => p.id === state.activePlaylistId);
    if (!pl) return;
    $('#playlistTitle').textContent = pl.name;
    $('#playlistMeta').textContent = `${pl.tracks.length} lagu`;
    renderTrackTable($('#playlistTracks'), pl.tracks, {
      playlistId: pl.id,
      emptyText: 'Playlist ini masih kosong. Klik ikon + pada lagu untuk menambahkannya.'
    });
  }

  // ---- Data Fetching ----
  async function loadLibrary() {
    const res = await fetch('/api/library');
    state.library = await res.json();
    renderSidebarPlaylists();
    applyOverlayControlsFromState();
  }

  function renderPersonalizedSections() {
    const wrap = $('#personalizedSections');
    const p = state.personalized;
    const recentItems = p?.recent?.length ? p.recent : [];
    const mixSection = p?.sections?.[0] || null;
    const extraSections = p?.sections?.slice(1) || [];

    const allBlocks = [];
    let html = '';

    // 1. "Dengarkan lagi" — Frameless horizontal carousel matching real YT Music
    if (recentItems.length) {
      const bIdx = allBlocks.length;
      allBlocks.push({ items: recentItems });
      const tasteLabel = (p?.topArtists || []).slice(0, 3).join(' · ') || 'VALMUSIC';
      html += `
        <div class="ytm-shelf">
          <div class="shelf-head">
            <div class="shelf-head-left">
              <div class="shelf-avatar">V</div>
              <div>
                <div class="shelf-eyebrow">${escapeHtml(tasteLabel)}</div>
                <h2 class="shelf-title">Dengarkan lagi</h2>
              </div>
            </div>
            <div class="shelf-controls">
              <button class="pill-outline" data-open-lib="history">Selengkapnya</button>
              <button class="nav-circle" data-scroll-row="row-recent" data-dir="-1">‹</button>
              <button class="nav-circle" data-scroll-row="row-recent" data-dir="1">›</button>
            </div>
          </div>
          <div class="ytm-row" id="row-recent">
            ${recentItems.slice(0, 12).map((t, tIdx) => `
              <div class="ytm-card ${state.currentTrack?.id === t.id ? 'playing' : ''}" data-psec="${bIdx}" data-pidx="${tIdx}" data-track-id="${escapeHtml(t.id)}">
                <div class="ytm-art">
                  ${artHtml(t)}
                  <div class="ytm-center-play"><svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg></div>
                </div>
                <div class="ytm-card-title">${escapeHtml(t.title)}</div>
                <div class="ytm-card-sub">Lagu · ${escapeHtml(t.artist)}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    // 2. "Mix lagu" — Exact 3-column x 4-row dense list matching real YT Music
    if (mixSection?.items?.length) {
      const bIdx = allBlocks.length;
      allBlocks.push(mixSection);
      html += `
        <div class="ytm-shelf">
          <div class="shelf-head">
            <div>
              <h2 class="shelf-title">Mix lagu</h2>
            </div>
            <div class="shelf-controls">
              <button class="pill-outline" data-play-block="${bIdx}">Putar semua</button>
            </div>
          </div>
          <div class="ytm-mix-grid">
            ${mixSection.items.slice(0, 12).map((t, tIdx) => {
              const liked = isFav(t.id);
              return `
              <div class="ytm-mix-item ${state.currentTrack?.id === t.id ? 'playing' : ''}" data-psec="${bIdx}" data-pidx="${tIdx}" data-track-id="${escapeHtml(t.id)}">
                <div class="ytm-mix-thumb">
                  ${artHtml(t)}
                  <div class="ytm-mix-play">▶</div>
                </div>
                <div class="ytm-mix-meta">
                  <div class="ytm-mix-title">${escapeHtml(t.title)}</div>
                  <div class="ytm-mix-sub">${t.source === 'ytm'
                    ? `<span class="artist-link" data-open-artist="${escapeHtml(t.artistId || '')}" data-artist-name="${escapeHtml(t.artist)}">${escapeHtml(t.artist)}</span>`
                    : escapeHtml(t.artist)}${t.album ? ` · ${escapeHtml(t.album)}` : ''}</div>
                </div>
                <div class="ytm-mix-actions">
                  <button class="icon-btn ${liked ? 'active' : ''}" data-mact="fav" title="Sukai">♥</button>
                  <button class="icon-btn" data-mact="add" title="Tambah ke playlist">+</button>
                </div>
              </div>
            `;
            }).join('')}
          </div>
        </div>
      `;
    }

    // 3. Additional personalized artist shelves (frameless horizontal carousels)
    extraSections.forEach((sec, i) => {
      const bIdx = allBlocks.length;
      allBlocks.push(sec);
      const rowId = `row-extra-${i}`;
      html += `
        <div class="ytm-shelf">
          <div class="shelf-head">
            <div>
              <div class="shelf-eyebrow">${escapeHtml(sec.reason || 'ADAPTASI SELERA')}</div>
              <h2 class="shelf-title">${escapeHtml(sec.title)}</h2>
            </div>
            <div class="shelf-controls">
              <button class="nav-circle" data-scroll-row="${rowId}" data-dir="-1">‹</button>
              <button class="nav-circle" data-scroll-row="${rowId}" data-dir="1">›</button>
            </div>
          </div>
          <div class="ytm-row" id="${rowId}">
            ${sec.items.slice(0, 12).map((t, tIdx) => `
              <div class="ytm-card ${state.currentTrack?.id === t.id ? 'playing' : ''}" data-psec="${bIdx}" data-pidx="${tIdx}" data-track-id="${escapeHtml(t.id)}">
                <div class="ytm-art">
                  ${artHtml(t)}
                  <div class="ytm-center-play"><svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg></div>
                </div>
                <div class="ytm-card-title">${escapeHtml(t.title)}</div>
                <div class="ytm-card-sub">Lagu · ${escapeHtml(t.artist)}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    });

    wrap.innerHTML = html;

    wrap.querySelectorAll('[data-psec]').forEach((el) => {
      el.addEventListener('click', (e) => {
        const artistLink = e.target.closest('[data-open-artist]');
        if (artistLink) {
          e.stopPropagation();
          openArtistPage(artistLink.dataset.openArtist, artistLink.dataset.artistName);
          return;
        }
        const sec = allBlocks[Number(el.dataset.psec)];
        const item = sec.items[Number(el.dataset.pidx)];
        const mbtn = e.target.closest('[data-mact]');
        if (mbtn) {
          e.stopPropagation();
          if (mbtn.dataset.mact === 'fav') toggleFavorite(item);
          if (mbtn.dataset.mact === 'add') openAddToPlaylistModal(item);
          return;
        }
        playTrack(item, sec.items);
      });
    });
    wrap.querySelectorAll('[data-play-block]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sec = allBlocks[Number(btn.dataset.playBlock)];
        if (sec?.items?.length) playTrack(sec.items[0], sec.items);
      });
    });
    wrap.querySelectorAll('[data-open-lib]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.libTab = btn.dataset.openLib;
        switchView('library');
      });
    });
    wrap.querySelectorAll('[data-scroll-row]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const row = document.getElementById(btn.dataset.scrollRow);
        if (row) row.scrollBy({ left: Number(btn.dataset.dir) * 620, behavior: 'smooth' });
      });
    });
  }

  function renderSkeletonRow(count = 6) {
    return `<div class="skeleton-row">${Array.from({ length: count }).map(() => `
      <div class="skeleton-card">
        <div class="skeleton sk-art"></div>
        <div class="skeleton sk-line"></div>
        <div class="skeleton sk-line sm"></div>
      </div>
    `).join('')}</div>`;
  }

  async function loadPersonalizedHome() {
    const wrap = $('#personalizedSections');
    if (!state.personalized) {
      wrap.innerHTML = renderSkeletonRow(6);
    }
    try {
      const res = await fetch('/api/ytm/personalized');
      state.personalized = await res.json();
      renderPersonalizedSections();
    } catch {
      if (!state.personalized) wrap.innerHTML = '';
    }
  }

  async function loadYtmHome() {
    try {
      const res = await fetch('/api/ytm/home');
      const data = await res.json();
      state.ytmSections = data.sections || [];
      renderYtmHomeSections();
    } catch {
      console.warn('YTM home unavailable');
    }
  }

  async function loadTrending() {
    // Audius removed — ValMusic is now full YouTube Music + Local Lossless
  }

  async function loadExplore() {
    const grid = $('#exploreGrid');
    if (!grid) return;
    grid.innerHTML = renderSkeletonRow(6);
    try {
      if (!state.ytmSections.length) {
        const res = await fetch('/api/ytm/home');
        const data = await res.json();
        state.ytmSections = data.sections || [];
      }
      const exploreSections = state.ytmSections.slice(1);
      if (!exploreSections.length) {
        grid.innerHTML = `<div class="empty-state">Tidak ada section eksplorasi ditemukan.</div>`;
        return;
      }
      grid.innerHTML = exploreSections.map((sec, sIdx) => {
        const rowId = `row-exp-${sIdx}`;
        return `
          <div class="ytm-shelf">
            <div class="shelf-head">
              <div>
                <div class="shelf-eyebrow">YOUTUBE MUSIC</div>
                <h2 class="shelf-title" style="font-size:1.55rem;">${escapeHtml(sec.title)}</h2>
              </div>
              <div class="shelf-controls">
                <button class="nav-circle" data-scroll-row="${rowId}" data-dir="-1">‹</button>
                <button class="nav-circle" data-scroll-row="${rowId}" data-dir="1">›</button>
              </div>
            </div>
            <div class="ytm-row" id="${rowId}">
              ${sec.items.slice(0, 14).map((t, tIdx) => `
                <div class="ytm-card" data-esec="${sIdx}" data-eidx="${tIdx}" data-track-id="${escapeHtml(t.id)}">
                  <div class="ytm-art">
                    ${artHtml(t)}
                    <div class="ytm-center-play"><svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg></div>
                  </div>
                  <div class="ytm-card-title">${escapeHtml(t.title)}</div>
                  <div class="ytm-card-sub">${t.source === 'ytm-playlist' ? 'Playlist' : 'Lagu'} · ${escapeHtml(t.artist)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
      }).join('');

      grid.querySelectorAll('.ytm-card').forEach((el) => {
        el.addEventListener('click', () => {
          const sec = exploreSections[Number(el.dataset.esec)];
          const item = sec.items[Number(el.dataset.eidx)];
          playTrack(item, sec.items);
        });
      });
    } catch {
      grid.innerHTML = `<div class="empty-state">Gagal memuat halaman Eksplorasi.</div>`;
    }
  }

  async function loadLocal(rescan = false) {
    try {
      const res = await fetch(`/api/local${rescan ? '?rescan=1' : ''}`);
      const data = await res.json();
      state.local = data.tracks || [];
      $('#localFolderPath').textContent = `Folder: ${data.folder}`;
      renderTrackTable($('#localTracksList'), state.local, {
        emptyText: 'Belum ada file musik di folder e:\\valmusic\\music.'
      });
      if (rescan) showToast(`Ditemukan ${state.local.length} file musik lokal`);
    } catch {
      showToast('Gagal membaca folder lokal');
    }
  }

  // ---- Search History & Smooth YouTube Music-style Suggestions ----
  const SEARCH_HIST_KEY = 'valmusic:searchHistory';
  let suggIndex = -1;

  function getSearchHistory() {
    try {
      const arr = JSON.parse(localStorage.getItem(SEARCH_HIST_KEY) || '[]');
      return Array.isArray(arr) ? arr.slice(0, 8) : [];
    } catch {
      return [];
    }
  }

  function saveSearchHistory(query) {
    const q = String(query || '').trim();
    if (!q) return;
    const next = [q, ...getSearchHistory().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
    localStorage.setItem(SEARCH_HIST_KEY, JSON.stringify(next));
  }

  function removeSearchHistory(query) {
    const next = getSearchHistory().filter((x) => x !== query);
    localStorage.setItem(SEARCH_HIST_KEY, JSON.stringify(next));
  }

  function closeSuggestions() {
    $('#searchSuggestions')?.classList.add('hidden');
    document.querySelector('.search-wrap')?.classList.remove('is-open');
    suggIndex = -1;
  }

  const SUGG_ICON_HISTORY = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/></svg>`;
  const SUGG_ICON_SEARCH = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>`;
  const SUGG_ICON_TRASH = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>`;

  function renderRichSuggestions({ history = [], suggestions = [], songs = [], artists = [], playlists = [] }) {
    const box = $('#searchSuggestions');
    const wrap = document.querySelector('.search-wrap');
    if (!history.length && !suggestions.length && !songs.length && !artists.length && !playlists.length) {
      closeSuggestions();
      return;
    }
    suggIndex = -1;

    const historyHtml = history.map((s) => `
      <div class="sugg-item" data-kind="query" data-q="${escapeHtml(s)}" role="option">
        ${SUGG_ICON_HISTORY}
        <span>${escapeHtml(s)}</span>
        <button class="sugg-del" data-del="${escapeHtml(s)}" title="Hapus dari riwayat">${SUGG_ICON_TRASH}</button>
      </div>
    `).join('');

    const textHtml = suggestions.map((s) => `
      <div class="sugg-item" data-kind="query" data-q="${escapeHtml(s)}" role="option">
        ${SUGG_ICON_SEARCH}
        <span>${escapeHtml(s)}</span>
      </div>
    `).join('');

    // Interleave songs, artist profiles & community playlists like YouTube Music
    const entityItems = [];
    const maxLen = Math.max(songs.length, artists.length, playlists.length);
    for (let i = 0; i < maxLen; i++) {
      if (songs[i]) entityItems.push({ kind: 'song', item: songs[i], idx: i });
      if (artists[i]) entityItems.push({ kind: 'artist', item: artists[i], idx: i });
      if (playlists[i]) entityItems.push({ kind: 'playlist', item: playlists[i], idx: i });
    }

    const entitiesHtml = entityItems.map(({ kind, item, idx }) => {
      if (kind === 'artist') {
        return `
          <div class="sugg-item sugg-entity" data-kind="artist" data-artist-id="${escapeHtml(item.artistId || '')}" data-artist-name="${escapeHtml(item.name || '')}" role="option">
            ${item.thumbnail ? `<img class="sugg-thumb is-artist" src="${escapeHtml(item.thumbnail)}" alt="" loading="lazy" />` : `<div class="sugg-thumb is-artist"></div>`}
            <div class="sugg-meta">
              <div class="sugg-title">${escapeHtml(item.name || 'Artist')}</div>
              <div class="sugg-sub">Artis</div>
            </div>
          </div>
        `;
      }
      if (kind === 'playlist') {
        return `
          <div class="sugg-item sugg-entity" data-kind="playlist" data-pl-id="${escapeHtml(item.playlistId || '')}" role="option">
            ${item.artwork ? `<img class="sugg-thumb" src="${escapeHtml(item.artwork)}" alt="" loading="lazy" />` : `<div class="sugg-thumb"></div>`}
            <div class="sugg-meta">
              <div class="sugg-title">${escapeHtml(item.name || 'Playlist')}</div>
              <div class="sugg-sub">${escapeHtml(`Playlist · ${item.artist || 'YouTube Music'}`)}</div>
            </div>
          </div>
        `;
      }
      const subParts = ['Lagu', item.artist, item.album].filter(Boolean);
      return `
        <div class="sugg-item sugg-entity" data-kind="song" data-song-idx="${idx}" role="option">
          ${item.artwork ? `<img class="sugg-thumb" src="${escapeHtml(item.artwork)}" alt="" loading="lazy" />` : `<div class="sugg-thumb"></div>`}
          <div class="sugg-meta">
            <div class="sugg-title">${escapeHtml(item.title || 'Untitled')}</div>
            <div class="sugg-sub">${escapeHtml(subParts.join(' · '))}</div>
          </div>
        </div>
      `;
    }).join('');

    box.innerHTML = historyHtml + textHtml + entitiesHtml;

    box.querySelectorAll('.sugg-item').forEach((row) => {
      row.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-del]');
        if (delBtn) {
          e.stopPropagation();
          removeSearchHistory(delBtn.dataset.del);
          fetchSuggestions($('#searchInput').value);
          return;
        }
        const kind = row.dataset.kind;
        if (kind === 'artist') {
          closeSuggestions();
          openArtistPage(row.dataset.artistId, row.dataset.artistName);
          return;
        }
        if (kind === 'playlist') {
          closeSuggestions();
          openAndImportYtmPlaylist(row.dataset.plId, false);
          return;
        }
        if (kind === 'song') {
          const track = songs[Number(row.dataset.songIdx)];
          if (track) {
            saveSearchHistory(track.title);
            closeSuggestions();
            playTrack(track, songs, { useRadio: true });
          }
          return;
        }
        const q = row.dataset.q;
        $('#searchInput').value = q;
        $('#clearSearchBtn').classList.toggle('hidden', !q);
        performSearch(q);
      });
    });

    box.classList.remove('hidden');
    wrap?.classList.add('is-open');
  }

  function renderSuggestionsList(items, isHistory = false) {
    renderRichSuggestions(isHistory ? { history: items } : { suggestions: items });
  }

  async function performSearch(query) {
    const q = query.trim();
    state.lastQuery = q;
    closeSuggestions();
    if (!q) {
      switchView('home');
      return;
    }
    saveSearchHistory(q);
    switchView('search');
    $('#searchTitle').textContent = `Hasil untuk "${q}"`;
    $('#searchCount').textContent = 'Mencari...';
    const plSection = $('#searchPlaylistsSection');
    if (plSection) {
      plSection.innerHTML = '';
      plSection.classList.add('hidden');
    }
    try {
      const url = `/api/ytm/search?q=${encodeURIComponent(q)}&type=${encodeURIComponent(state.searchType)}`;
      const res = await fetch(url);
      const data = await res.json();
      const tracks = data.tracks || [];
      const playlists = data.playlists || [];
      state.lastSearchResults = tracks;
      $('#searchCount').textContent = playlists.length
        ? `${tracks.length} lagu · ${playlists.length} playlist ditemukan`
        : `${tracks.length} lagu ditemukan`;

      if (plSection && playlists.length) {
        plSection.innerHTML = `
          <h2 style="font-size:1.15rem;margin-bottom:12px;">Playlist Rekomendasi</h2>
          <div class="lib-playlist-grid">
            ${playlists.slice(0, 6).map((p) => `
              <div class="lib-playlist-card" data-play-pl="${escapeHtml(p.playlistId)}" style="cursor:pointer;">
                <div class="lib-pl-cover">
                  ${p.artwork ? `<img src="${escapeHtml(p.artwork)}" alt="" loading="lazy" />` : `<div class="lib-pl-fallback">♫</div>`}
                </div>
                <div class="lib-pl-name">${escapeHtml(p.name)}</div>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                  <div class="lib-pl-sub" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.artist)}</div>
                  <div style="display:flex;gap:4px;flex-shrink:0;">
                    <button type="button" class="pill-outline" data-dl-pl="${escapeHtml(p.playlistId)}" style="padding:3px 8px;font-size:0.72rem;" title="Download playlist ke Musik Lokal">↓</button>
                    <button type="button" class="pill-outline" data-save-pl="${escapeHtml(p.playlistId)}" style="padding:3px 9px;font-size:0.72rem;" title="Impor ke Koleksi">+ Simpan</button>
                  </div>
                </div>
              </div>
            `).join('')}
          </div>
        `;
        plSection.querySelectorAll('[data-play-pl]').forEach((card) => {
          card.addEventListener('click', (e) => {
            const saveBtn = e.target.closest('[data-save-pl]');
            if (saveBtn) {
              e.stopPropagation();
              openAndImportYtmPlaylist(saveBtn.dataset.savePl, true);
              return;
            }
            const dlBtn = e.target.closest('[data-dl-pl]');
            if (dlBtn) {
              e.stopPropagation();
              fetch(`/api/ytm/playlist?id=${encodeURIComponent(dlBtn.dataset.dlPl)}`)
                .then((r) => r.json())
                .then((plData) => {
                  if (!plData?.tracks?.length) {
                    showToast('Playlist kosong atau privat.');
                    return;
                  }
                  openDownloadModal({
                    mode: 'batch',
                    label: `Playlist "${plData.name}" (${plData.tracks.length} lagu) → Musik Lokal`,
                    name: plData.name,
                    tracks: plData.tracks,
                  });
                })
                .catch(() => showToast('Gagal memuat playlist untuk download.'));
              return;
            }
            openAndImportYtmPlaylist(card.dataset.playPl, false);
          });
        });
        plSection.classList.remove('hidden');
      }

      renderTrackTable($('#searchResults'), tracks, { emptyText: 'Tidak ada hasil yang cocok.' });
    } catch {
      $('#searchCount').textContent = 'Pencarian gagal';
    }
  }

  async function fetchSuggestions(q) {
    const trimmed = q.trim();
    if (!trimmed) {
      renderRichSuggestions({ history: getSearchHistory() });
      return;
    }
    if (state.source !== 'ytm') {
      closeSuggestions();
      return;
    }
    const lower = trimmed.toLowerCase();
    const matchedHistory = getSearchHistory()
      .filter((h) => h.toLowerCase().includes(lower))
      .slice(0, 3);
    try {
      const res = await fetch(`/api/ytm/suggestions?q=${encodeURIComponent(trimmed)}`);
      const data = await res.json();
      if ($('#searchInput').value.trim().toLowerCase() !== lower) return;
      renderRichSuggestions({
        history: matchedHistory,
        suggestions: (data.suggestions || []).slice(0, 3),
        songs: (data.songs || []).slice(0, 3),
        artists: (data.artists || []).slice(0, 2),
        playlists: (data.playlists || []).slice(0, 2),
      });
    } catch {
      closeSuggestions();
    }
  }

  async function openAndImportSpotifyPlaylist(input) {
    showToast('Mengambil playlist Spotify & mencocokkan ke YT Music...');
    try {
      const res = await fetch(`/api/spotify/playlist?url=${encodeURIComponent(input)}`);
      const data = await res.json();
      if (!res.ok || !data.tracks?.length) {
        showToast(data.error || 'Playlist Spotify kosong atau bersifat privat.');
        return;
      }
      const plRes = await fetch('/api/playlists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: data.name }),
      });
      const plData = await plRes.json();
      const newPl = plData.playlist;
      for (const track of data.tracks.slice(0, 100)) {
        await fetch(`/api/playlists/${encodeURIComponent(newPl.id)}/tracks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ track }),
        });
      }
      await loadLibrary();
      state.activePlaylistId = newPl.id;
      switchView('playlist');
      renderPlaylistView();
      showToast(`Impor Spotify selesai: "${data.name}" (${data.tracks.length} lagu)`);
    } catch {
      showToast('Gagal mengimpor playlist Spotify.');
    }
  }

  async function openAndImportYtmPlaylist(input, saveAsNew = true) {
    showToast('Mengambil daftar lagu dari YouTube Music...');
    try {
      const res = await fetch(`/api/ytm/playlist?id=${encodeURIComponent(input)}`);
      const data = await res.json();
      if (!res.ok || !data.tracks?.length) {
        showToast(data.error || 'Playlist kosong atau bersifat privat.');
        return;
      }
      if (!saveAsNew) {
        playTrack(data.tracks[0], data.tracks);
        showToast(`Memutar "${data.name}" (${data.tracks.length} lagu)`);
        return;
      }
      const plRes = await fetch('/api/playlists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: data.name }),
      });
      const plData = await plRes.json();
      const newPl = plData.playlist;
      for (const track of data.tracks.slice(0, 100)) {
        await fetch(`/api/playlists/${encodeURIComponent(newPl.id)}/tracks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ track }),
        });
      }
      await loadLibrary();
      state.activePlaylistId = newPl.id;
      renderPlaylistView();
      switchView('playlist');
      showToast(`Berhasil impor "${data.name}" (${data.tracks.length} lagu)`);
    } catch {
      showToast('Gagal mengimpor playlist YouTube Music');
    }
  }

  let loadedProfilePlaylists = [];

  function openImportModal() {
    $('#importModal').classList.remove('hidden');
    $('#importInput').focus();
  }

  function closeImportModal() {
    $('#importModal').classList.add('hidden');
  }

  async function handleImportLookup() {
    const raw = $('#importInput').value.trim();
    if (!raw) return;

    const listEl = $('#importResultList');
    const profileEl = $('#importProfileHeader');
    const importBtn = $('#importSelectedBtn');
    profileEl.classList.add('hidden');
    importBtn.classList.add('hidden');

    // If user pasted a public Spotify playlist URL/URI
    const isSpotifyPlaylist = /open\.spotify\.com\/(?:intl-[a-z]+\/)?playlist\/|spotify:playlist:/i.test(raw);
    if (isSpotifyPlaylist) {
      closeImportModal();
      await openAndImportSpotifyPlaylist(raw);
      return;
    }

    // If user pasted a direct YT Music playlist URL (?list=...)
    const isPlaylistUrl = /[?&]list=/.test(raw) || /^(PL|OLAK|RDCLAK)[A-Za-z0-9_-]{8,}$/.test(raw);
    if (isPlaylistUrl) {
      closeImportModal();
      await openAndImportYtmPlaylist(raw, true);
      return;
    }

    listEl.innerHTML = `<div class="empty-state">Mengambil daftar playlist dari profil YouTube Music...</div>`;
    try {
      const res = await fetch(`/api/ytm/profile?input=${encodeURIComponent(raw)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gagal memuat profil');

      loadedProfilePlaylists = data.playlists || [];
      profileEl.innerHTML = `
        ${data.avatar ? `<img src="${escapeHtml(data.avatar)}" alt="" />` : ''}
        <div>
          <div style="font-weight:700;font-size:0.95rem;">${escapeHtml(data.name)}</div>
          <div class="muted">${loadedProfilePlaylists.length} playlist publik ditemukan</div>
        </div>
      `;
      profileEl.classList.remove('hidden');

      if (!loadedProfilePlaylists.length) {
        listEl.innerHTML = `<div class="empty-state">Tidak ada playlist publik di profil ini. Pastikan privasi playlist diset ke <strong>Publik</strong> di YouTube Music.</div>`;
        return;
      }

      listEl.innerHTML = loadedProfilePlaylists.map((pl, idx) => `
        <label class="import-pl-item">
          <input type="checkbox" data-pidx="${idx}" checked />
          ${pl.artwork ? `<img src="${escapeHtml(pl.artwork)}" alt="" />` : `<div style="width:40px;height:40px;border-radius:6px;background:#27272a;display:grid;place-items:center;flex-shrink:0;">♪</div>`}
          <div class="import-pl-meta">
            <div class="import-pl-title">${escapeHtml(pl.title)}</div>
            <div class="import-pl-sub">${escapeHtml(pl.subtitle || pl.playlistId)}</div>
          </div>
        </label>
      `).join('');
      importBtn.classList.remove('hidden');
    } catch (err) {
      listEl.innerHTML = `<div class="empty-state">${escapeHtml(err.message || 'Gagal memuat profil.')}</div>`;
    }
  }

  async function importSelectedProfilePlaylists() {
    const checked = [...document.querySelectorAll('#importResultList input[type="checkbox"]:checked')];
    if (!checked.length) {
      showToast('Pilih minimal 1 playlist untuk diimpor.');
      return;
    }
    const btn = $('#importSelectedBtn');
    btn.disabled = true;
    btn.textContent = 'Mengimpor...';

    let importedCount = 0;
    for (const cb of checked) {
      const item = loadedProfilePlaylists[Number(cb.dataset.pidx)];
      if (!item?.playlistId) continue;
      try {
        const res = await fetch(`/api/ytm/playlist?id=${encodeURIComponent(item.playlistId)}`);
        const data = await res.json();
        if (!res.ok || !data.tracks?.length) continue;

        const plRes = await fetch('/api/playlists', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: item.title || data.name }),
        });
        const plData = await plRes.json();
        const newPl = plData.playlist;
        for (const track of data.tracks.slice(0, 100)) {
          await fetch(`/api/playlists/${encodeURIComponent(newPl.id)}/tracks`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ track }),
          });
        }
        importedCount++;
      } catch {
        // continue importing remaining playlists
      }
    }

    btn.disabled = false;
    btn.textContent = 'Impor Terpilih';
    await loadLibrary();
    closeImportModal();
    showToast(`Berhasil mengimpor ${importedCount} playlist ke ValMusic!`);
  }

  // ---- Favorites & Playlists ----
  async function toggleFavorite(track) {
    if (!track) return;
    const res = await fetch('/api/library/favorite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ track }),
    });
    const data = await res.json();
    state.library.favorites = data.favorites;
    updateNowPlayingUI();
    if (state.view === 'library') renderLibrary();
    showToast(data.favorited ? 'Ditambahkan ke Disukai' : 'Dihapus dari Disukai');
  }

  let pendingDownloadPayload = null;
  function openDownloadModal(payload) {
    if (!payload) return;
    pendingDownloadPayload = payload;
    const modal = $('#downloadModal');
    const label = $('#downloadModalLabel');
    if (label) label.textContent = payload.label || '';
    if (modal) modal.classList.remove('hidden');
  }

  async function executeDownload(quality) {
    const payload = pendingDownloadPayload;
    pendingDownloadPayload = null;
    $('#downloadModal')?.classList.add('hidden');
    if (!payload) return;

    if (payload.mode === 'single' && payload.track?.videoId) {
      const t = payload.track;
      const url = `/api/download/ytm/${encodeURIComponent(t.videoId)}?quality=${encodeURIComponent(quality)}&title=${encodeURIComponent(t.title || '')}&artist=${encodeURIComponent(t.artist || '')}`;
      const a = document.createElement('a');
      a.href = url;
      a.download = '';
      document.body.appendChild(a);
      a.click();
      a.remove();
      showToast(`Mengunduh (${quality.toUpperCase()}): ${t.title}`);
      return;
    }

    if (payload.mode === 'batch' && payload.tracks?.length) {
      showToast(`Mengunduh ${payload.tracks.length} lagu (${quality.toUpperCase()}) ke Musik Lokal...`);
      try {
        const res = await fetch('/api/download/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: payload.name || 'Downloads',
            quality,
            tracks: payload.tracks,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Gagal mengunduh');
        showToast(`Selesai: ${data.downloaded} diunduh, ${data.skipped} dilewati, ${data.failed} gagal`);
        if (state.view === 'local') loadLocalLibrary(false);
      } catch (err) {
        showToast(err.message || 'Gagal mengunduh playlist/album.');
      }
    }
  }

  function openAddToPlaylistModal(track) {
    if (!track) return;
    const modal = $('#playlistModal');
    $('#modalTitle').textContent = `Tambahkan "${track.title}"`;
    const list = $('#modalList');
    list.innerHTML = state.library.playlists.map((pl) => `
      <button class="modal-item" data-pl-id="${escapeHtml(pl.id)}">${escapeHtml(pl.name)} (${pl.tracks.length})</button>
    `).join('') || `<p class="muted">Belum ada playlist.</p>`;
    list.querySelectorAll('.modal-item').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await fetch(`/api/playlists/${encodeURIComponent(btn.dataset.plId)}/tracks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ track }),
        });
        const data = await res.json();
        state.library.playlists = data.playlists;
        modal.classList.add('hidden');
        showToast('Ditambahkan ke playlist');
      });
    });
    modal.classList.remove('hidden');
  }

  async function removeFromPlaylist(plId, trackId) {
    const res = await fetch(`/api/playlists/${encodeURIComponent(plId)}/tracks/${encodeURIComponent(trackId)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    state.library.playlists = data.playlists;
    renderPlaylistView();
    showToast('Lagu dihapus dari playlist');
  }

  // ---- Overlay Studio ----
  function applyOverlayControlsFromState() {
    const ov = state.library.overlay || {};
    $('#overlayUrlInput').value = `${location.origin}/overlay`;
    if ($('#lyricsUrlInput')) $('#lyricsUrlInput').value = `${location.origin}/lyrics`;
    document.querySelectorAll('#overlayThemePicker .theme-opt').forEach((b) => {
      b.classList.toggle('active', b.dataset.theme === (ov.theme || 'glass'));
    });
    document.querySelectorAll('#overlayPosPicker .theme-opt').forEach((b) => {
      b.classList.toggle('active', b.dataset.pos === (ov.position || 'bottom-left'));
    });
    if (ov.accent) $('#overlayAccentInput').value = ov.accent;
    if (ov.scale) {
      $('#overlayScaleInput').value = ov.scale;
      $('#overlayScaleVal').textContent = `${Number(ov.scale).toFixed(2).replace(/\.00$/, '.0')}×`;
    }
    $('#optVisualizer').checked = ov.showVisualizer !== false;
    $('#optProgress').checked = ov.showProgress !== false;
    $('#optQuality').checked = ov.showQuality !== false;
    if ($('#optLyricsOverlay')) $('#optLyricsOverlay').checked = ov.showLyricsInOverlay !== false;
    $('#optHidePaused').checked = Boolean(ov.hideWhenPaused);

    // Lyrics Overlay settings sync
    document.querySelectorAll('#lyricsPosPicker .theme-opt').forEach((b) => {
      b.classList.toggle('active', b.dataset.lpos === (ov.lyricsPosition || 'bottom'));
    });
    document.querySelectorAll('#lyricsAlignPicker .theme-opt').forEach((b) => {
      b.classList.toggle('active', b.dataset.lalign === (ov.lyricsAlign || 'center'));
    });
    const lfs = Number(ov.lyricsFontSize || 30);
    if ($('#lyricsFontSizeInput')) {
      $('#lyricsFontSizeInput').value = lfs;
      $('#lyricsFontSizeVal').textContent = `${lfs}px`;
    }
    const lw = Number(ov.lyricsWidth || 860);
    if ($('#lyricsWidthInput')) {
      $('#lyricsWidthInput').value = lw;
      $('#lyricsWidthVal').textContent = `${lw}px`;
    }
    const lbg = Math.round((ov.lyricsBgOpacity !== undefined ? Number(ov.lyricsBgOpacity) : 0.56) * 100);
    if ($('#lyricsBgOpacityInput')) {
      $('#lyricsBgOpacityInput').value = lbg;
      $('#lyricsBgOpacityVal').textContent = `${lbg}%`;
    }
    if ($('#optLyricsAutoFit')) $('#optLyricsAutoFit').checked = ov.lyricsAutoFit !== false;
    if ($('#optLyricsContext')) $('#optLyricsContext').checked = ov.lyricsShowContext !== false;
    if ($('#optLyricsTag')) $('#optLyricsTag').checked = ov.lyricsShowTag !== false;
    if ($('#optLyricsGlow')) $('#optLyricsGlow').checked = ov.lyricsGlow !== false;
  }

  async function updateOverlaySetting(patch) {
    const res = await fetch('/api/overlay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    state.library.overlay = await res.json();
    applyOverlayControlsFromState();
  }

  // ---- Right-Click Context Menu (Spotify / YT Music Style) ----
  let ctxTrack = null;

  function findTrackById(id) {
    if (!id) return null;
    if (state.currentTrack?.id === id) return state.currentTrack;
    const pools = [
      state.queue,
      state.lastSearchResults || [],
      state.trending,
      state.explore,
      state.local,
      state.library.favorites,
      state.library.history,
      state.personalized?.recent || [],
      ...(state.personalized?.sections || []).map((s) => s.items || []),
      ...(state.ytmSections || []).map((s) => s.items || []),
      ...(state.library.playlists || []).map((p) => p.tracks || []),
    ];
    for (const pool of pools) {
      const found = pool.find((t) => t && t.id === id);
      if (found) return found;
    }
    return null;
  }

  function closeContextMenu() {
    $('#ctxMenu')?.classList.add('hidden');
    ctxTrack = null;
  }

  function openContextMenu(e, track) {
    if (!track || track.source === 'ytm-playlist') return;
    e.preventDefault();
    ctxTrack = track;

    const menu = $('#ctxMenu');
    $('#ctxHeader').innerHTML = `${escapeHtml(track.title)}<span>${escapeHtml(track.artist)}</span>`;
    const isYtm = track.source === 'ytm' && Boolean(track.videoId);
    $('#ctxRadioBtn').classList.toggle('hidden', !isYtm);
    $('#ctxYtmSep').classList.toggle('hidden', !isYtm);
    $('#ctxCopyBtn').classList.toggle('hidden', !isYtm);
    $('#ctxOpenBtn').classList.toggle('hidden', !isYtm);
    $('#ctxFavBtn').innerHTML = isFav(track.id)
      ? '♥ &nbsp;Hapus dari Disukai'
      : '♡ &nbsp;Sukai lagu';

    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 250;
    const mh = menu.offsetHeight || 300;
    const x = Math.min(e.clientX, window.innerWidth - mw - 10);
    const y = Math.min(e.clientY, window.innerHeight - mh - 10);
    menu.style.left = `${Math.max(8, x)}px`;
    menu.style.top = `${Math.max(8, y)}px`;
  }

  function initContextMenu() {
    document.addEventListener('contextmenu', (e) => {
      const trackEl = e.target.closest('[data-track-id]');
      if (trackEl) {
        const track = findTrackById(trackEl.dataset.trackId);
        if (track) return openContextMenu(e, track);
      }
      if (e.target.closest('.player-center') && state.currentTrack) {
        return openContextMenu(e, state.currentTrack);
      }
      closeContextMenu();
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('#ctxMenu')) closeContextMenu();
      const scrollBtn = e.target.closest('[data-scroll-row]');
      if (scrollBtn && !scrollBtn.closest('#personalizedSections') && !scrollBtn.closest('#ytmHomeSections')) {
        const row = document.getElementById(scrollBtn.dataset.scrollRow);
        if (row) row.scrollBy({ left: Number(scrollBtn.dataset.dir) * 620, behavior: 'smooth' });
      }
    });
    window.addEventListener('scroll', closeContextMenu, true);

    $('#ctxMenu')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-ctx]');
      if (!btn || !ctxTrack) return;
      const t = ctxTrack;
      const act = btn.dataset.ctx;
      closeContextMenu();

      if (act === 'play') {
        playTrack(t, null, { useRadio: t.source === 'ytm' });
      } else if (act === 'playNext') {
        const insertAt = Math.max(0, state.queueIndex + 1);
        state.queue.splice(insertAt, 0, t);
        renderQueue();
        showToast(`"${t.title}" diputar berikutnya`);
      } else if (act === 'addQueue') {
        state.queue.push(t);
        renderQueue();
        showToast(`"${t.title}" ditambahkan ke antrean`);
      } else if (act === 'radio') {
        playTrack(t, [t], { useRadio: true });
        switchDrawerTab('queue');
        showToast(`Radio dimulai dari "${t.title}"`);
      } else if (act === 'fav') {
        toggleFavorite(t);
      } else if (act === 'playlist') {
        openAddToPlaylistModal(t);
      } else if (act === 'searchArtist') {
        openArtistPage(t.artistId || '', t.artist || '');
      } else if (act === 'copyLink' && t.videoId) {
        const link = `https://music.youtube.com/watch?v=${t.videoId}`;
        await navigator.clipboard.writeText(link).catch(() => {});
        showToast('Link YouTube Music disalin!');
      } else if (act === 'openYtm' && t.videoId) {
        window.open(`https://music.youtube.com/watch?v=${encodeURIComponent(t.videoId)}`, '_blank', 'noopener');
      }
    });
  }

  // ---- Clickable Artist & Album Pages (Spotify Style) ----
  async function openArtistPage(artistId = '', artistName = '') {
    const cleanName = String(artistName || '').split(',')[0].trim();
    if (!artistId && !cleanName) return;
    switchView('artist');
    $('#artistHero').innerHTML = `<div class="muted">Memuat profil artis...</div>`;
    $('#artistTopSongs').innerHTML = '';
    $('#artistAlbumsRow').innerHTML = '';
    $('#artistSimilarRow').innerHTML = '';

    try {
      const q = new URLSearchParams();
      if (artistId) q.set('id', artistId);
      if (cleanName) q.set('name', cleanName);
      const res = await fetch(`/api/ytm/artist?${q}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Artis tidak ditemukan');

      $('#artistHero').innerHTML = `
        <div class="entity-art round">${data.avatar ? `<img src="${escapeHtml(data.avatar)}" referrerpolicy="no-referrer" alt="" />` : '♪'}</div>
        <div class="entity-meta">
          <span class="eyebrow">ARTIS · YOUTUBE MUSIC</span>
          <h1>${escapeHtml(data.name)}</h1>
          <p class="muted">${data.topSongs.length} lagu populer · ${data.albums.length + data.singles.length} rilis</p>
          <div class="entity-actions">
            <button class="btn-primary" id="artistPlayAllBtn">▶ Putar Populer</button>
            <button class="pill-outline" id="artistRadioBtn">Mulai Radio Artis</button>
          </div>
        </div>
      `;

      $('#artistPlayAllBtn')?.addEventListener('click', () => {
        if (data.topSongs.length) playTrack(data.topSongs[0], data.topSongs, { useRadio: false });
      });
      $('#artistRadioBtn')?.addEventListener('click', () => {
        if (data.topSongs.length) {
          playTrack(data.topSongs[0], [data.topSongs[0]], { useRadio: true });
          switchDrawerTab('queue');
        }
      });

      renderTrackTable($('#artistTopSongs'), data.topSongs, { emptyText: 'Tidak ada lagu populer.' });

      const releases = [...(data.albums || []), ...(data.singles || [])];
      $('#artistAlbumsWrap').classList.toggle('hidden', !releases.length);
      const albumsRow = $('#artistAlbumsRow');
      albumsRow.classList.remove('is-expanded');
      const toggleBtn = $('#toggleAllAlbumsBtn');
      if (toggleBtn) {
        toggleBtn.textContent = 'Lihat semua';
        toggleBtn.onclick = () => {
          const expanded = albumsRow.classList.toggle('is-expanded');
          toggleBtn.textContent = expanded ? 'Ringkas' : 'Lihat semua';
        };
      }
      albumsRow.innerHTML = releases.map((al) => `
        <div class="ytm-card" data-album-id="${escapeHtml(al.albumId)}">
          <div class="ytm-art">
            ${al.artwork ? `<img src="${escapeHtml(al.artwork)}" referrerpolicy="no-referrer" loading="lazy" alt="" />` : '♪'}
            <div class="ytm-center-play"><svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg></div>
          </div>
          <div class="ytm-card-title">${escapeHtml(al.name)}</div>
          <div class="ytm-card-sub">${escapeHtml(al.year ? `Rilis · ${al.year}` : 'Album / Single')}</div>
        </div>
      `).join('');
      $('#artistAlbumsRow').querySelectorAll('[data-album-id]').forEach((el) => {
        el.addEventListener('click', () => openAlbumPage(el.dataset.albumId));
      });

      const sim = data.similarArtists || [];
      $('#artistSimilarWrap').classList.toggle('hidden', !sim.length);
      $('#artistSimilarRow').innerHTML = sim.map((s) => `
        <div class="similar-artist-card" data-sim-id="${escapeHtml(s.artistId)}" data-sim-name="${escapeHtml(s.name)}">
          <div class="similar-artist-avatar">
            ${s.avatar ? `<img src="${escapeHtml(s.avatar)}" referrerpolicy="no-referrer" loading="lazy" alt="" />` : '♪'}
          </div>
          <div class="similar-artist-name">${escapeHtml(s.name)}</div>
        </div>
      `).join('');
      $('#artistSimilarRow').querySelectorAll('[data-sim-id]').forEach((el) => {
        el.addEventListener('click', () => openArtistPage(el.dataset.simId, el.dataset.simName));
      });
    } catch (err) {
      $('#artistHero').innerHTML = `<div class="muted">${escapeHtml(err.message)}</div>`;
    }
  }

  async function openAlbumPage(albumId) {
    if (!albumId) return;
    switchView('album');
    $('#albumHero').innerHTML = `<div class="muted">Memuat album...</div>`;
    $('#albumTracksList').innerHTML = '';

    try {
      const res = await fetch(`/api/ytm/album?id=${encodeURIComponent(albumId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Album tidak ditemukan');

      $('#albumHero').innerHTML = `
        <div class="entity-art">${data.artwork ? `<img src="${escapeHtml(data.artwork)}" referrerpolicy="no-referrer" alt="" />` : '♪'}</div>
        <div class="entity-meta">
          <span class="eyebrow">ALBUM${data.year ? ` · ${escapeHtml(data.year)}` : ''}</span>
          <h1>${escapeHtml(data.name)}</h1>
          <p class="muted"><span class="artist-link" id="albumArtistLink" data-artist-id="${escapeHtml(data.artistId || '')}" data-artist-name="${escapeHtml(data.artist)}">${escapeHtml(data.artist)}</span> · ${data.tracks.length} lagu</p>
          <div class="entity-actions">
            <button class="btn-primary" id="albumPlayAllBtn">▶ Putar Album</button>
            <button class="pill-outline" id="albumDownloadBtn">↓ Download Album</button>
          </div>
        </div>
      `;
      $('#albumArtistLink')?.addEventListener('click', () => openArtistPage(data.artistId, data.artist));
      $('#albumPlayAllBtn')?.addEventListener('click', () => {
        if (data.tracks.length) playTrack(data.tracks[0], data.tracks, { useRadio: false });
      });
      $('#albumDownloadBtn')?.addEventListener('click', () => {
        if (!data.tracks.length) return;
        openDownloadModal({
          mode: 'batch',
          label: `Album "${data.name}" (${data.tracks.length} lagu) → Musik Lokal`,
          name: `${data.artist} - ${data.name}`,
          tracks: data.tracks,
        });
      });

      renderTrackTable($('#albumTracksList'), data.tracks, { emptyText: 'Album ini kosong.' });
    } catch (err) {
      $('#albumHero').innerHTML = `<div class="muted">${escapeHtml(err.message)}</div>`;
    }
  }

  // ---- Wire Events ----
  function initUI() {
    const hour = new Date().getHours();
    $('#greetingTitle').textContent =
      hour < 11 ? 'Selamat pagi' :
      hour < 15 ? 'Selamat siang' :
      hour < 18 ? 'Selamat sore' : 'Selamat malam';

    const chipWrap = $('#genreChips');
    chipWrap.innerHTML = GENRES.map((g) => `<button class="chip ${g === state.genre ? 'active' : ''}" data-genre="${escapeHtml(g)}">${escapeHtml(g)}</button>`).join('');
    chipWrap.querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mood = btn.dataset.genre;
        state.genre = mood;
        chipWrap.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === btn));
        const q = MOOD_QUERY[mood] || mood;
        $('#searchInput').value = mood;
        performSearch(q);
      });
    });

    $('#pinnedLikesBtn')?.addEventListener('click', () => {
      state.libTab = 'favorites';
      switchView('library');
    });

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // Search Filter Group
    document.querySelectorAll('#searchFilterGroup .seg').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.searchType = btn.dataset.stype;
        document.querySelectorAll('#searchFilterGroup .seg').forEach((b) => b.classList.toggle('active', b === btn));
        if (state.lastQuery) performSearch(state.lastQuery);
      });
    });

    // Search input + suggestions + keyboard arrow nav
    let suggDebounce;
    const searchInput = $('#searchInput');
    const clearBtn = $('#clearSearchBtn');
    searchInput.addEventListener('focus', () => {
      if (!searchInput.value.trim()) {
        renderSuggestionsList(getSearchHistory(), true);
      } else {
        fetchSuggestions(searchInput.value);
      }
    });
    searchInput.addEventListener('input', () => {
      const val = searchInput.value;
      clearBtn.classList.toggle('hidden', !val);
      clearTimeout(suggDebounce);
      suggDebounce = setTimeout(() => fetchSuggestions(val), 180);
    });
    searchInput.addEventListener('keydown', (e) => {
      const rows = [...document.querySelectorAll('#searchSuggestions .sugg-item')];
      const open = !$('#searchSuggestions').classList.contains('hidden') && rows.length > 0;
      if (e.key === 'ArrowDown' && open) {
        e.preventDefault();
        suggIndex = (suggIndex + 1) % rows.length;
        rows.forEach((r, i) => r.classList.toggle('active', i === suggIndex));
        searchInput.value = rows[suggIndex].dataset.q;
        return;
      }
      if (e.key === 'ArrowUp' && open) {
        e.preventDefault();
        suggIndex = (suggIndex - 1 + rows.length) % rows.length;
        rows.forEach((r, i) => r.classList.toggle('active', i === suggIndex));
        searchInput.value = rows[suggIndex].dataset.q;
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        performSearch(searchInput.value);
      } else if (e.key === 'Escape') {
        closeSuggestions();
        searchInput.blur();
      }
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.search-wrap')) closeSuggestions();
    });
    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      clearBtn.classList.add('hidden');
      closeSuggestions();
      switchView('home');
    });

    // Drawer Tabs
    document.querySelectorAll('.d-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchDrawerTab(btn.dataset.dtab));
    });

    // Explore refresh
    $('#refreshExploreBtn')?.addEventListener('click', () => {
      state.ytmSections = [];
      loadYtmHome().then(loadExplore);
    });

    // Library tabs
    document.querySelectorAll('#libraryTabs .sub-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.libTab = btn.dataset.lib;
        document.querySelectorAll('#libraryTabs .sub-tab').forEach((b) => b.classList.toggle('active', b === btn));
        renderLibrary();
      });
    });

    $('#playAllTrendingBtn')?.addEventListener('click', () => {
      const firstSec = state.ytmSections[0]?.items?.filter((x) => x.videoId);
      if (firstSec?.length) playTrack(firstSec[0], firstSec);
    });
    $('#refreshTrendingBtn')?.addEventListener('click', loadYtmHome);
    $('#rescanLocalBtn').addEventListener('click', () => loadLocal(true));

    $('#importYtPlaylistBtn').addEventListener('click', openImportModal);
    $('#closeImportModalBtn').addEventListener('click', closeImportModal);
    $('#importFetchBtn').addEventListener('click', handleImportLookup);
    $('#importSelectedBtn').addEventListener('click', importSelectedProfilePlaylists);
    $('#importInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleImportLookup();
      }
    });

    $('#newPlaylistBtn').addEventListener('click', async () => {
      const name = prompt('Nama playlist baru:');
      if (!name?.trim()) return;
      const res = await fetch('/api/playlists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      });
      const data = await res.json();
      state.library.playlists = data.playlists;
      renderSidebarPlaylists();
      showToast(`Playlist "${name.trim()}" dibuat`);
    });

    $('#playPlaylistBtn').addEventListener('click', () => {
      const pl = state.library.playlists.find((p) => p.id === state.activePlaylistId);
      if (pl?.tracks.length) playTrack(pl.tracks[0], pl.tracks);
    });
    $('#downloadPlaylistBtn')?.addEventListener('click', () => {
      const pl = state.library.playlists.find((p) => p.id === state.activePlaylistId);
      if (!pl?.tracks?.length) {
        showToast('Playlist kosong.');
        return;
      }
      openDownloadModal({
        mode: 'batch',
        label: `Playlist "${pl.name}" (${pl.tracks.length} lagu) → Musik Lokal`,
        name: pl.name,
        tracks: pl.tracks,
      });
    });
    $('#closeDownloadModalBtn')?.addEventListener('click', () => {
      pendingDownloadPayload = null;
      $('#downloadModal')?.classList.add('hidden');
    });
    document.querySelectorAll('#downloadModal [data-dl-q]').forEach((btn) => {
      btn.addEventListener('click', () => executeDownload(btn.dataset.dlQ));
    });
    $('#renamePlaylistBtn')?.addEventListener('click', async () => {
      const pl = state.library.playlists.find((p) => p.id === state.activePlaylistId);
      if (!pl) return;
      const newName = prompt('Nama playlist baru:', pl.name);
      if (!newName?.trim() || newName.trim() === pl.name) return;
      const res = await fetch(`/api/playlists/${encodeURIComponent(pl.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName.trim() }),
      });
      const data = await res.json();
      state.library.playlists = data.playlists;
      renderSidebarPlaylists();
      renderPlaylistView();
      showToast('Nama playlist diperbarui');
    });
    $('#deletePlaylistBtn').addEventListener('click', async () => {
      const pl = state.library.playlists.find((p) => p.id === state.activePlaylistId);
      if (!pl || !confirm(`Hapus playlist "${pl.name}"?`)) return;
      const res = await fetch(`/api/playlists/${encodeURIComponent(pl.id)}`, { method: 'DELETE' });
      const data = await res.json();
      state.library.playlists = data.playlists;
      renderSidebarPlaylists();
      switchView('home');
      showToast('Playlist dihapus');
    });

    // Player Controls
    $('#playPauseBtn').addEventListener('click', togglePlayPause);
    $('#nextBtn').addEventListener('click', playNext);
    $('#prevBtn').addEventListener('click', playPrev);
    $('#likeBtn').addEventListener('click', () => toggleFavorite(state.currentTrack));
    $('#addToPlBtn').addEventListener('click', () => openAddToPlaylistModal(state.currentTrack));
    $('#closeModalBtn').addEventListener('click', () => $('#playlistModal').classList.add('hidden'));

    $('#shuffleBtn').addEventListener('click', () => {
      state.shuffle = !state.shuffle;
      $('#shuffleBtn').classList.toggle('active', state.shuffle);
      showToast(state.shuffle ? 'Acak aktif' : 'Acak nonaktif');
    });
    $('#repeatBtn').addEventListener('click', () => {
      state.repeat = !state.repeat;
      $('#repeatBtn').classList.toggle('active', state.repeat);
      showToast(state.repeat ? 'Ulangi 1 lagu aktif' : 'Ulangi nonaktif');
    });

    const volSlider = $('#volumeSlider');
    const savedVol = localStorage.getItem('valmusic:vol');
    if (savedVol !== null) volSlider.value = savedVol;
    audio.volume = Number(volSlider.value);
    volSlider.addEventListener('input', () => {
      audio.volume = Number(volSlider.value);
      audio.muted = audio.volume === 0;
      localStorage.setItem('valmusic:vol', String(audio.volume));
      if (state.ytReady && state.ytPlayer?.setVolume) {
        state.ytPlayer.setVolume(Math.round(audio.volume * 100));
      }
    });
    $('#muteBtn').addEventListener('click', () => {
      audio.muted = !audio.muted;
      if (state.ytReady && state.ytPlayer) {
        if (audio.muted) state.ytPlayer.mute();
        else state.ytPlayer.unMute();
      }
      $('#muteBtn').classList.toggle('active', audio.muted);
    });

    // Sidebar collapse toggle (persisted)
    const appShell = document.querySelector('.app-shell');
    if (localStorage.getItem('valmusic:sidebar') === 'collapsed') {
      appShell?.classList.add('sidebar-collapsed');
    }
    $('#sidebarToggleBtn')?.addEventListener('click', () => {
      const collapsed = appShell?.classList.toggle('sidebar-collapsed');
      localStorage.setItem('valmusic:sidebar', collapsed ? 'collapsed' : 'open');
    });

    // Library filter & sort
    $('#libFilterInput')?.addEventListener('input', renderLibrary);
    $('#libSortSelect')?.addEventListener('change', renderLibrary);

    // Per-song lyric sync offset controls
    const adjustLyricOffset = (delta) => {
      state.lyricOffset = Math.round((state.lyricOffset + delta) * 10) / 10;
      const key = getLyricOffsetKey(state.currentTrack);
      if (key) localStorage.setItem(key, String(state.lyricOffset));
      updateLyricOffsetUI();
      highlightActiveLyric();
      syncPlaybackState(true);
      showToast(`Sync lirik: ${state.lyricOffset > 0 ? '+' : ''}${state.lyricOffset.toFixed(1)}s`);
    };
    $('#lyricOffsetMinus')?.addEventListener('click', () => adjustLyricOffset(0.5));
    $('#lyricOffsetPlus')?.addEventListener('click', () => adjustLyricOffset(-0.5));

    // Toggle CJK -> Latin romanized lyrics
    $('#toggleRomanizeBtn')?.addEventListener('click', () => {
      state.romanizeLyrics = !state.romanizeLyrics;
      localStorage.setItem('valmusic:romanize', state.romanizeLyrics ? '1' : '0');
      renderLoadedLyrics();
      renderNpLyrics();
      showToast(state.romanizeLyrics ? 'Lirik diubah ke Latin' : 'Menampilkan aksara asli');
    });

    // Fullscreen Now Playing View triggers & actions
    $('#expandNpBtn')?.addEventListener('click', openNowPlaying);
    $('#nowThumb')?.addEventListener('click', openNowPlaying);
    $('#closeNpBtn')?.addEventListener('click', closeNowPlaying);
    document.querySelectorAll('#npModeSwitch .np-mode-btn').forEach((b) => {
      b.addEventListener('click', () => setNpMode(b.dataset.npmode));
    });
    document.querySelectorAll('#npTabs .np-tab').forEach((b) => {
      b.addEventListener('click', () => {
        document.querySelectorAll('#npTabs .np-tab').forEach((x) => x.classList.toggle('active', x === b));
        document.querySelectorAll('#nowPlayingOverlay .np-pane').forEach((p) => p.classList.toggle('active', p.id === `np-pane-${b.dataset.nptab}`));
        if (b.dataset.nptab === 'lyrics') renderNpLyrics();
      });
    });
    $('#npLikeBtn')?.addEventListener('click', () => toggleFavorite(state.currentTrack));
    $('#npSaveBtn')?.addEventListener('click', () => openAddToPlaylistModal(state.currentTrack));
    $('#npRadioBtn')?.addEventListener('click', () => {
      if (state.currentTrack?.source === 'ytm') {
        playTrack(state.currentTrack, [state.currentTrack], { useRadio: true });
        showToast('Radio diperbarui!');
      }
    });
    $('#npRomanizeBtn')?.addEventListener('click', () => {
      state.romanizeLyrics = !state.romanizeLyrics;
      localStorage.setItem('valmusic:romanize', state.romanizeLyrics ? '1' : '0');
      renderLoadedLyrics();
      renderNpLyrics();
    });
    $('#npSaveQueueBtn')?.addEventListener('click', async () => {
      if (!state.queue.length) return;
      const defaultName = state.currentTrack ? `Mix ${state.currentTrack.title}` : 'Mix ValMusic';
      const name = prompt('Simpan antrean ini sebagai playlist:', defaultName);
      if (!name?.trim()) return;
      const plRes = await fetch('/api/playlists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      });
      const plData = await plRes.json();
      const newPl = plData.playlist;
      for (const track of state.queue.slice(0, 60)) {
        await fetch(`/api/playlists/${encodeURIComponent(newPl.id)}/tracks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ track }),
        });
      }
      await loadLibrary();
      showToast(`Antrean disimpan ke "${name.trim()}"!`);
    });

    // Clear queue
    $('#clearQueueBtn')?.addEventListener('click', () => {
      state.queue = state.currentTrack ? [state.currentTrack] : [];
      state.queueIndex = state.currentTrack ? 0 : -1;
      renderQueue();
      showToast('Antrean dibersihkan');
    });

    // Seamless Audio Quality Control (dual-deck crossfade, cancels rapid clicks)
    const QUALITIES = [
      { key: 'high', label: 'HIGH', desc: 'Tinggi (Opus/Terbaik)' },
      { key: 'medium', label: 'STD', desc: 'Standar (M4A ~128k)' },
      { key: 'low', label: 'LOW', desc: 'Hemat (~48–64k)' },
    ];
    const updateAudioQualityBtn = () => {
      const btn = $('#audioQualityBtn');
      if (!btn) return;
      const q = QUALITIES.find((x) => x.key === state.audioQuality) || QUALITIES[0];
      btn.textContent = q.label;
      btn.title = `Kualitas Audio YT Music: ${q.desc}`;
    };

    updateAudioQualityBtn();
    $('#audioQualityBtn')?.addEventListener('click', () => {
      const curIdx = QUALITIES.findIndex((x) => x.key === state.audioQuality);
      const next = QUALITIES[(curIdx + 1) % QUALITIES.length];
      state.audioQuality = next.key;
      localStorage.setItem('valmusic:audioQuality', next.key);
      updateAudioQualityBtn();

      if (state.currentTrack?.source === 'ytm' && state.currentTrack.videoId) {
        switchYtmQualitySeamless(state.currentTrack, next.key, next.desc);
      } else {
        showToast(`Kualitas audio: ${next.desc}`);
      }
    });

    // Spotify-style Equal-Power Crossfade between tracks (0s -> 3s -> 6s -> 9s -> 12s)
    const CROSSFADES = [0, 3, 6, 9, 12];
    const updateCrossfadeBtn = () => {
      const btn = $('#crossfadeBtn');
      if (!btn) return;
      const sec = state.crossfadeSec;
      btn.textContent = sec > 0 ? `CF ${sec}s` : 'CF';
      btn.classList.toggle('active', sec > 0);
      btn.title = sec > 0 ? `Crossfade Antar Lagu: ${sec} detik` : 'Crossfade Antar Lagu: Mati';
    };
    updateCrossfadeBtn();
    $('#crossfadeBtn')?.addEventListener('click', () => {
      const curIdx = CROSSFADES.indexOf(state.crossfadeSec);
      const nextSec = CROSSFADES[(curIdx + 1) % CROSSFADES.length];
      state.crossfadeSec = nextSec;
      localStorage.setItem('valmusic:crossfadeSec', String(nextSec));
      updateCrossfadeBtn();
      showToast(nextSec > 0 ? `Crossfade aktif: ${nextSec} detik` : 'Crossfade dimatikan');
    });

    // ---- Discord Rich Presence Customization ----
    const loadDiscordSettings = async () => {
      try {
        const res = await fetch('/api/discord');
        const cfg = await res.json();
        const badge = $('#discordStatusBadge');
        if (badge) badge.textContent = cfg.connected ? '· Terhubung' : '· Menunggu Discord';
        if ($('#optDiscordEnabled')) $('#optDiscordEnabled').checked = Boolean(cfg.enabled);
        if ($('#optDiscordCover')) $('#optDiscordCover').checked = cfg.showCover !== false;
        if ($('#optDiscordButtons')) $('#optDiscordButtons').checked = cfg.showButtons !== false;
        if ($('#discordDisplaySelect')) $('#discordDisplaySelect').value = String(cfg.statusDisplayType ?? 1);
        if ($('#discordBtnLabelInput')) $('#discordBtnLabelInput').value = cfg.buttonLabel || 'Listen on YT Music';
      } catch {
        // ignore
      }
    };
    const saveDiscordSettings = async (patch) => {
      try {
        const res = await fetch('/api/discord', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const cfg = await res.json();
        const badge = $('#discordStatusBadge');
        if (badge) badge.textContent = cfg.connected ? '· Terhubung' : '· Menunggu Discord';
        showToast('Pengaturan Discord RPC disimpan');
      } catch {
        showToast('Gagal menyimpan pengaturan Discord RPC');
      }
    };
    $('#optDiscordEnabled')?.addEventListener('change', (e) => saveDiscordSettings({ enabled: e.target.checked }));
    $('#optDiscordCover')?.addEventListener('change', (e) => saveDiscordSettings({ showCover: e.target.checked }));
    $('#optDiscordButtons')?.addEventListener('change', (e) => saveDiscordSettings({ showButtons: e.target.checked }));
    $('#discordDisplaySelect')?.addEventListener('change', (e) => saveDiscordSettings({ statusDisplayType: Number(e.target.value) }));
    $('#discordBtnLabelInput')?.addEventListener('change', (e) => saveDiscordSettings({ buttonLabel: e.target.value.trim() || 'Listen on YT Music' }));
    loadDiscordSettings();

    // ---- Christmas Snow Effect (ultra-light 30fps canvas, auto-on in December) ----
    (() => {
      const canvas = $('#snowCanvas');
      const btn = $('#snowToggleBtn');
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const saved = localStorage.getItem('valmusic:snow');
      let enabled = saved !== null ? saved === '1' : new Date().getMonth() === 11;
      let rafId = 0;
      let lastDraw = 0;
      let flakes = [];
      let w = 0;
      let h = 0;

      const resize = () => {
        w = window.innerWidth;
        h = window.innerHeight;
        canvas.width = w;
        canvas.height = h;
      };

      const initFlakes = () => {
        const count = Math.min(55, Math.max(24, Math.floor((w * h) / 26000)));
        flakes = Array.from({ length: count }, () => ({
          x: Math.random() * w,
          y: Math.random() * h,
          r: 1.2 + Math.random() * 2.6,
          vy: 0.45 + Math.random() * 1.15,
          vx: (Math.random() - 0.5) * 0.45,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.28 + Math.random() * 0.52,
        }));
      };

      const draw = (ts) => {
        if (!enabled) return;
        rafId = requestAnimationFrame(draw);
        if (document.hidden || ts - lastDraw < 33) return;
        lastDraw = ts;

        ctx.clearRect(0, 0, w, h);
        for (const f of flakes) {
          f.phase += 0.018;
          f.y += f.vy;
          f.x += f.vx + Math.sin(f.phase) * 0.35;
          if (f.y > h + 6) {
            f.y = -6;
            f.x = Math.random() * w;
          }
          if (f.x > w + 6) f.x = -6;
          else if (f.x < -6) f.x = w + 6;

          ctx.fillStyle = `rgba(255, 255, 255, ${f.alpha})`;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
      };

      const applyState = () => {
        canvas.classList.toggle('hidden', !enabled);
        btn?.classList.toggle('active', enabled);
        if (btn) btn.title = enabled ? 'Efek Salju Natal: Aktif' : 'Efek Salju Natal: Mati';
        cancelAnimationFrame(rafId);
        if (enabled) {
          resize();
          if (!flakes.length) initFlakes();
          lastDraw = 0;
          rafId = requestAnimationFrame(draw);
        } else {
          ctx.clearRect(0, 0, w, h);
        }
      };

      window.addEventListener('resize', () => {
        if (!enabled) return;
        resize();
        initFlakes();
      });

      btn?.addEventListener('click', () => {
        enabled = !enabled;
        localStorage.setItem('valmusic:snow', enabled ? '1' : '0');
        applyState();
        showToast(enabled ? 'Efek salju Natal diaktifkan ❄' : 'Efek salju dimatikan');
      });

      applyState();
    })();

    // Playback Speed Control (0.5x -> 2x)
    const SPEEDS = [1, 1.25, 1.5, 2, 0.5, 0.75];
    let speedIdx = 0;
    $('#speedBtn')?.addEventListener('click', () => {
      speedIdx = (speedIdx + 1) % SPEEDS.length;
      const rate = SPEEDS[speedIdx];
      audio.playbackRate = rate;
      if (state.ytReady && state.ytPlayer?.setPlaybackRate) {
        state.ytPlayer.setPlaybackRate(rate);
      }
      $('#speedBtn').textContent = `${rate}×`;
      showToast(`Kecepatan putar: ${rate}×`);
    });

    // Sleep Timer (Off -> 15m -> 30m -> 45m -> 60m)
    const SLEEP_MINS = [0, 15, 30, 45, 60];
    let sleepIdx = 0;
    let sleepTimerId = null;
    $('#sleepTimerBtn')?.addEventListener('click', () => {
      sleepIdx = (sleepIdx + 1) % SLEEP_MINS.length;
      const mins = SLEEP_MINS[sleepIdx];
      clearTimeout(sleepTimerId);
      const btn = $('#sleepTimerBtn');
      if (mins === 0) {
        btn.classList.remove('sleep-active');
        btn.title = 'Sleep Timer';
        showToast('Sleep timer dimatikan');
      } else {
        btn.classList.add('sleep-active');
        btn.title = `Sleep Timer: ${mins} menit`;
        sleepTimerId = setTimeout(() => {
          if (isPlayingNow()) togglePlayPause();
          btn.classList.remove('sleep-active');
          sleepIdx = 0;
          showToast('Sleep timer selesai — musik dijeda');
        }, mins * 60 * 1000);
        showToast(`Sleep timer aktif: musik berhenti dalam ${mins} menit`);
      }
    });

    // Floating Miniplayer Popup (Spotify-style)
    $('#miniplayerBtn')?.addEventListener('click', () => {
      const w = 470, h = 190;
      const left = Math.max(0, screen.width - w - 30);
      const top = Math.max(0, screen.height - h - 80);
      window.open(
        '/overlay?theme=glass&pos=bottom-left',
        'ValMusicMiniplayer',
        `width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no`
      );
      showToast('Miniplayer dibuka!');
    });

    // Quick drawer & shortcuts buttons
    $('#lyricsQuickBtn')?.addEventListener('click', () => switchDrawerTab('lyrics'));
    $('#videoQuickBtn')?.addEventListener('click', () => switchDrawerTab('video'));
    $('#queueToggleBtn').addEventListener('click', () => $('#queueDrawer').classList.toggle('open'));
    $('#closeQueueBtn').addEventListener('click', () => $('#queueDrawer').classList.remove('open'));
    $('#shortcutsBtn')?.addEventListener('click', () => $('#shortcutsModal').classList.remove('hidden'));
    $('#closeShortcutsBtn')?.addEventListener('click', () => $('#shortcutsModal').classList.add('hidden'));

    // Backup & Restore Library JSON
    $('#exportLibraryBtn')?.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state.library, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `valmusic-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Backup koleksi berhasil diunduh!');
    });
    $('#importLibraryBtn')?.addEventListener('click', () => $('#importLibraryFile')?.click());
    $('#importLibraryFile')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        let restored = 0;
        if (Array.isArray(parsed.favorites)) {
          for (const t of parsed.favorites.slice(0, 100)) {
            if (!isFav(t.id)) {
              await fetch('/api/library/favorite', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: t }) });
              restored++;
            }
          }
        }
        await loadLibrary();
        renderLibrary();
        showToast(`Backup dipulihkan (+${restored} favorit baru)`);
      } catch {
        showToast('File backup JSON tidak valid.');
      }
      e.target.value = '';
    });

    const rail = $('#progressRail');
    rail.addEventListener('click', (e) => {
      const dur = getDuration();
      if (!dur) return;
      const rect = rail.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      seekTo(ratio * dur);
    });

    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
        if (e.key === 'Escape') document.activeElement.blur();
        return;
      }
      if (e.code === 'Space') { e.preventDefault(); togglePlayPause(); }
      else if (e.key === 'n' || e.key === 'N' || (e.shiftKey && e.key === 'ArrowRight')) { playNext(); }
      else if (e.key === 'p' || e.key === 'P' || (e.shiftKey && e.key === 'ArrowLeft')) { playPrev(); }
      else if (e.key === 'm' || e.key === 'M') { $('#muteBtn').click(); }
      else if (e.key === 'l' || e.key === 'L') { switchDrawerTab('lyrics'); }
      else if (e.key === 'v' || e.key === 'V') { switchDrawerTab('video'); }
      else if (e.key === 'q' || e.key === 'Q') { switchDrawerTab('queue'); }
      else if (e.key === '/') { e.preventDefault(); $('#searchInput').focus(); }
      else if (e.key === '?') { $('#shortcutsModal').classList.toggle('hidden'); }
      else if (e.key === 'f' || e.key === 'F') {
        if ($('#nowPlayingOverlay').classList.contains('hidden')) openNowPlaying();
        else closeNowPlaying();
      }
      else if (e.key === 'Escape') {
        closeContextMenu();
        closeNowPlaying();
        $('#shortcutsModal')?.classList.add('hidden');
        $('#playlistModal')?.classList.add('hidden');
        $('#importModal')?.classList.add('hidden');
      }
    });

    // Overlay studio controls
    $('#copyOverlayUrlBtn').addEventListener('click', async () => {
      const url = $('#overlayUrlInput').value;
      await navigator.clipboard.writeText(url).catch(() => {});
      showToast('URL Overlay disalin! Tempel di Browser Source OBS.');
    });
    $('#copyLyricsUrlBtn')?.addEventListener('click', async () => {
      const url = $('#lyricsUrlInput').value;
      await navigator.clipboard.writeText(url).catch(() => {});
      showToast('URL Overlay Lirik disalin! Tempel di Browser Source OBS.');
    });
    document.querySelectorAll('#overlayThemePicker .theme-opt').forEach((btn) => {
      btn.addEventListener('click', () => updateOverlaySetting({ theme: btn.dataset.theme }));
    });
    document.querySelectorAll('#overlayPosPicker .theme-opt').forEach((btn) => {
      btn.addEventListener('click', () => updateOverlaySetting({ position: btn.dataset.pos }));
    });
    $('#overlayAccentInput').addEventListener('input', (e) => updateOverlaySetting({ accent: e.target.value }));
    $('#overlayScaleInput').addEventListener('input', (e) => {
      const scale = Number(e.target.value);
      $('#overlayScaleVal').textContent = `${scale.toFixed(2).replace(/\.00$/, '.0')}×`;
      updateOverlaySetting({ scale });
    });
    $('#optVisualizer').addEventListener('change', (e) => updateOverlaySetting({ showVisualizer: e.target.checked }));
    $('#optProgress').addEventListener('change', (e) => updateOverlaySetting({ showProgress: e.target.checked }));
    $('#optQuality').addEventListener('change', (e) => updateOverlaySetting({ showQuality: e.target.checked }));
    $('#optLyricsOverlay')?.addEventListener('change', (e) => updateOverlaySetting({ showLyricsInOverlay: e.target.checked }));
    $('#optHidePaused').addEventListener('change', (e) => updateOverlaySetting({ hideWhenPaused: e.target.checked }));

    // Preview iframe mode switcher (Overlay Utama <-> Overlay Lirik)
    document.querySelectorAll('#previewModeGroup .seg').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#previewModeGroup .seg').forEach((b) => b.classList.toggle('active', b === btn));
        const frame = $('#overlayPreviewFrame');
        if (frame) {
          frame.dataset.src = btn.dataset.pmode;
          frame.setAttribute('src', btn.dataset.pmode);
        }
      });
    });

    // Dedicated Lyrics Overlay (/lyrics) controls
    document.querySelectorAll('#lyricsPosPicker .theme-opt').forEach((btn) => {
      btn.addEventListener('click', () => updateOverlaySetting({ lyricsPosition: btn.dataset.lpos }));
    });
    document.querySelectorAll('#lyricsAlignPicker .theme-opt').forEach((btn) => {
      btn.addEventListener('click', () => updateOverlaySetting({ lyricsAlign: btn.dataset.lalign }));
    });
    $('#lyricsFontSizeInput')?.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      $('#lyricsFontSizeVal').textContent = `${val}px`;
      updateOverlaySetting({ lyricsFontSize: val });
    });
    $('#lyricsWidthInput')?.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      $('#lyricsWidthVal').textContent = `${val}px`;
      updateOverlaySetting({ lyricsWidth: val });
    });
    $('#lyricsBgOpacityInput')?.addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      $('#lyricsBgOpacityVal').textContent = `${pct}%`;
      updateOverlaySetting({ lyricsBgOpacity: pct / 100 });
    });
    $('#optLyricsAutoFit')?.addEventListener('change', (e) => updateOverlaySetting({ lyricsAutoFit: e.target.checked }));
    $('#optLyricsContext')?.addEventListener('change', (e) => updateOverlaySetting({ lyricsShowContext: e.target.checked }));
    $('#optLyricsTag')?.addEventListener('change', (e) => updateOverlaySetting({ lyricsShowTag: e.target.checked }));
    $('#optLyricsGlow')?.addEventListener('change', (e) => updateOverlaySetting({ lyricsGlow: e.target.checked }));
  }

  // Boot
  initUI();
  initContextMenu();
  loadLibrary();
  loadPersonalizedHome();
  loadYtmHome();
  loadTrending();
})();
