(() => {
  const params = new URLSearchParams(location.search);
  const stage = document.getElementById('stage');
  const widget = document.getElementById('widget');
  const ambientBg = document.getElementById('ambientBg');
  const artWrap = document.getElementById('artWrap');
  const coverImg = document.getElementById('coverImg');
  const titleClip = document.getElementById('titleClip');
  const artistClip = document.getElementById('artistClip');
  const titleEl = document.getElementById('trackTitle');
  const artistEl = document.getElementById('trackArtist');
  const statusText = document.getElementById('statusText');
  const hqPill = document.getElementById('hqPill');
  const progressWrap = document.getElementById('progressWrap');
  const progressFill = document.getElementById('progressFill');
  const timeCur = document.getElementById('timeCur');
  const timeTot = document.getElementById('timeTot');
  const viz = document.getElementById('viz');
  const vizBars = [...viz.querySelectorAll('span')];
  const inlineLyricWrap = document.getElementById('inlineLyricWrap');
  const inlineLyricEl = document.getElementById('inlineLyric');

  let latest = null;
  let lastTrackId = null;
  let lastInlineText = null;
  let lastEqAt = 0;

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function updateMarquee(clip, el) {
    clip.classList.remove('is-overflowing');
    clip.style.removeProperty('--mq-dist');
    clip.style.removeProperty('--mq-dur');
    requestAnimationFrame(() => {
      const overflow = el.scrollWidth - clip.clientWidth;
      if (overflow > 8) {
        clip.style.setProperty('--mq-dist', `-${overflow + 16}px`);
        clip.style.setProperty('--mq-dur', `${Math.max(7, Math.min(18, overflow / 16 + 5))}s`);
        clip.classList.add('is-overflowing');
      }
    });
  }

  function applyState(state) {
    latest = state;
    const ov = state.overlay || {};

    const theme = params.get('theme') || ov.theme || 'glass';
    const pos = params.get('pos') || ov.position || 'bottom-left';
    const accent = params.get('accent') || ov.accent || '#ff3b5c';
    const scale = Number(params.get('scale') || ov.scale || 1);

    document.documentElement.style.setProperty('--accent', accent);
    document.documentElement.style.setProperty('--scale', String(scale));

    const hasArt = Boolean(state.track?.artwork);
    const hasRealEq = state.eqSource === 'real' && state.isPlaying;
    stage.className = `stage pos-${pos}`;
    widget.className = `widget theme-${theme}${state.isPlaying ? ' is-playing' : ''}${hasArt ? ' has-art' : ''}${hasRealEq ? ' real-eq' : ''}`;

    const shouldHide = Boolean(ov.hideWhenPaused) && (!state.isPlaying || !state.track);
    widget.classList.toggle('is-hidden', shouldHide);

    viz.classList.toggle('hidden', ov.showVisualizer === false);
    progressWrap.classList.toggle('hidden', ov.showProgress === false);
    hqPill.classList.toggle('hidden', ov.showQuality === false);
    renderInlineLyric();

    if (state.track) {
      const newId = state.track.id || state.track.title;
      if (lastTrackId && lastTrackId !== newId) {
        widget.classList.remove('track-switch');
        void widget.offsetWidth; // trigger reflow for pop animation
        widget.classList.add('track-switch');
      }
      lastTrackId = newId;

      titleEl.textContent = state.track.title || 'Untitled';
      artistEl.textContent = state.track.artist || 'Unknown Artist';
      hqPill.textContent = (state.track.quality || 'HQ').toUpperCase();
      statusText.textContent = state.isPlaying ? 'NOW PLAYING' : 'PAUSED';

      if (hasArt) {
        if (coverImg.getAttribute('src') !== state.track.artwork) {
          coverImg.src = state.track.artwork;
        }
        ambientBg.style.backgroundImage = `url("${state.track.artwork}")`;
        artWrap.classList.add('has-img');
      } else {
        ambientBg.style.backgroundImage = 'none';
        artWrap.classList.remove('has-img');
      }
    } else {
      lastTrackId = null;
      titleEl.textContent = 'ValMusic Ready';
      artistEl.textContent = 'Putar lagu dari ValMusic';
      statusText.textContent = 'STANDBY';
      hqPill.textContent = 'HQ';
      ambientBg.style.backgroundImage = 'none';
      artWrap.classList.remove('has-img');
    }

    updateMarquee(titleClip, titleEl);
    updateMarquee(artistClip, artistEl);
    renderProgress();
  }

  function renderProgress() {
    if (!latest) return;
    const dur = Number(latest.duration) || Number(latest.track?.duration) || 0;
    let cur = Number(latest.currentTime) || 0;
    if (latest.isPlaying && latest.updatedAt) {
      cur += (Date.now() - latest.updatedAt) / 1000;
    }
    if (dur > 0) cur = Math.min(cur, dur);
    const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
    progressFill.style.width = `${pct}%`;
    timeCur.textContent = fmtTime(cur);
    timeTot.textContent = fmtTime(dur);
  }

  function autoFitInlineLyric() {
    if (!inlineLyricWrap || !inlineLyricEl) return;
    inlineLyricEl.style.fontSize = '13px';
    const available = inlineLyricWrap.clientWidth - 6;
    if (available <= 0 || !inlineLyricEl.textContent) return;
    let size = 13;
    while (inlineLyricEl.scrollWidth > available && size > 8.5) {
      size -= 0.5;
      inlineLyricEl.style.fontSize = `${size}px`;
    }
  }

  function renderInlineLyric() {
    if (!latest) return;
    const ov = latest.overlay || {};
    const lines = Array.isArray(latest.lyrics) ? latest.lyrics : [];
    const wantLyric = ov.showLyricsInOverlay !== false && lines.length > 0 && latest.isPlaying;
    inlineLyricWrap.classList.toggle('hidden', !wantLyric);
    widget.classList.toggle('has-inline-lyric', wantLyric);
    if (!wantLyric) {
      lastInlineText = null;
      return;
    }

    let cur = Number(latest.currentTime) || 0;
    if (latest.isPlaying && latest.updatedAt) {
      cur += (Date.now() - latest.updatedAt) / 1000;
    }
    cur += 0.2;
    let idx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (cur >= lines[i].time) idx = i;
      else break;
    }
    const text = idx >= 0 ? `♪ ${lines[idx].text}` : '♪ …';
    if (text !== lastInlineText) {
      const first = lastInlineText === null;
      lastInlineText = text;
      if (first) {
        inlineLyricEl.textContent = text;
        requestAnimationFrame(autoFitInlineLyric);
      } else {
        inlineLyricEl.classList.add('is-swapping');
        clearTimeout(window.__inlineLyricTimer);
        window.__inlineLyricTimer = setTimeout(() => {
          inlineLyricEl.textContent = text;
          autoFitInlineLyric();
          requestAnimationFrame(() => inlineLyricEl.classList.remove('is-swapping'));
        }, 100);
      }
    }
  }

  setInterval(() => {
    renderProgress();
    renderInlineLyric();
    if (latest?.eqSource === 'real' && Date.now() - lastEqAt > 800) {
      widget.classList.remove('real-eq');
    }
  }, 200);

  function applyRealEq(bars) {
    lastEqAt = Date.now();
    widget.classList.add('real-eq');
    for (let i = 0; i < vizBars.length; i++) {
      const val = Number(bars[i] ?? bars[i % bars.length] ?? 0);
      const px = Math.max(4, Math.min(28, 4 + (val / 100) * 24));
      vizBars[i].style.height = `${px}px`;
    }
  }

  function connectSSE() {
    const es = new EventSource('/api/events');
    es.addEventListener('state', (e) => {
      try {
        applyState(JSON.parse(e.data));
      } catch {
        // ignore parse error
      }
    });
    es.addEventListener('eq', (e) => {
      try {
        const payload = JSON.parse(e.data);
        if (Array.isArray(payload.bars)) applyRealEq(payload.bars);
      } catch {
        // ignore parse error
      }
    });
    es.onerror = () => {
      es.close();
      setTimeout(connectSSE, 2000);
    };
  }

  connectSSE();
})();
