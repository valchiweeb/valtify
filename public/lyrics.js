(() => {
  const params = new URLSearchParams(location.search);
  const stage = document.getElementById('stage');
  const card = document.getElementById('lyricsCard');
  const prevClip = document.getElementById('prevClip');
  const activeClip = document.getElementById('activeClip');
  const nextClip = document.getElementById('nextClip');
  const prevEl = document.getElementById('lyricPrev');
  const activeEl = document.getElementById('lyricActive');
  const nextEl = document.getElementById('lyricNext');
  const tagEl = document.getElementById('trackTag');

  let latest = null;
  let lastLineIdx = -99;
  let cfg = {
    fontSize: 30,
    autoFit: true,
    showContext: true,
    showTag: true,
    glow: true,
  };

  // Auto-shrink font size cleanly until 100% of text fits inside its container (zero cutoff, zero scrolling)
  function fitTextToContainer(clip, el, maxPx, minPx = 11) {
    if (!clip || !el) return;
    if (!cfg.autoFit) {
      el.style.fontSize = `${maxPx}px`;
      return;
    }
    el.style.fontSize = `${maxPx}px`;
    const available = clip.clientWidth - 4;
    if (available <= 0 || !el.textContent) return;

    let size = maxPx;
    // Fast shrink step when text overflows horizontally
    while (el.scrollWidth > available && size > minPx) {
      const ratio = available / el.scrollWidth;
      const next = Math.floor(size * Math.min(0.95, ratio));
      size = next < size ? Math.max(minPx, next) : size - 1;
      el.style.fontSize = `${size}px`;
    }
  }

  function refitAll() {
    fitTextToContainer(prevClip, prevEl, Math.max(12, Math.round(cfg.fontSize * 0.54)), 10);
    fitTextToContainer(activeClip, activeEl, cfg.fontSize, 12);
    fitTextToContainer(nextClip, nextEl, Math.max(12, Math.round(cfg.fontSize * 0.54)), 10);
  }

  window.addEventListener('resize', refitAll);

  function applyState(state) {
    latest = state;
    const ov = state.overlay || {};

    const pos = params.get('pos') || ov.lyricsPosition || 'bottom';
    const align = params.get('align') || ov.lyricsAlign || 'center';
    const accent = params.get('accent') || ov.accent || '#ff3b5c';
    const scale = Number(params.get('scale') || ov.scale || 1);
    const fontSize = Number(params.get('fontSize') || ov.lyricsFontSize || 30);
    const width = Number(params.get('width') || ov.lyricsWidth || 860);
    const bgOpacity = ov.lyricsBgOpacity !== undefined ? Number(ov.lyricsBgOpacity) : 0.56;

    cfg = {
      fontSize,
      autoFit: ov.lyricsAutoFit !== false,
      showContext: ov.lyricsShowContext !== false,
      showTag: ov.lyricsShowTag !== false,
      glow: ov.lyricsGlow !== false,
    };

    document.documentElement.style.setProperty('--accent', accent);
    document.documentElement.style.setProperty('--scale', String(scale));
    document.documentElement.style.setProperty('--lyrics-font', `${fontSize}px`);
    document.documentElement.style.setProperty('--lyrics-width', `${width}px`);
    document.documentElement.style.setProperty('--lyrics-bg-opacity', String(bgOpacity));

    stage.className = 'stage';
    if (pos === 'top' || pos === 'center') stage.classList.add(`pos-${pos}`);
    if (align === 'left' || align === 'right') stage.classList.add(`align-${align}`);

    card.classList.toggle('no-bg', bgOpacity <= 0.01);
    card.classList.toggle('no-glow', !cfg.glow);
    prevClip.classList.toggle('hidden', !cfg.showContext);
    nextClip.classList.toggle('hidden', !cfg.showContext);
    tagEl.classList.toggle('hidden', !cfg.showTag);

    if (state.track) {
      tagEl.textContent = `${state.track.title} — ${state.track.artist}`;
    }
    renderLyric();
    requestAnimationFrame(refitAll);
  }

  function renderLyric() {
    if (!latest) return;
    const lines = Array.isArray(latest.lyrics) ? latest.lyrics : [];
    const show = Boolean(latest.track) && lines.length > 0 && latest.isPlaying;
    card.classList.toggle('is-hidden', !show);
    if (!show) return;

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

    if (idx === lastLineIdx) return;
    const isInitial = lastLineIdx === -99;
    lastLineIdx = idx;

    const clips = [prevClip, activeClip, nextClip];
    const applyText = () => {
      prevEl.textContent = idx > 0 ? lines[idx - 1].text : '';
      activeEl.textContent = idx >= 0 ? lines[idx].text : '♪ ♪ ♪';
      nextEl.textContent = idx + 1 < lines.length ? lines[idx + 1].text : '';
      refitAll();
    };

    if (isInitial) {
      applyText();
      return;
    }

    clips.forEach((c) => c.classList.add('is-leaving'));
    clearTimeout(window.__lyricSwapTimer);
    window.__lyricSwapTimer = setTimeout(() => {
      applyText();
      clips.forEach((c) => {
        c.classList.remove('is-leaving');
        c.classList.add('is-entering');
      });
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          clips.forEach((c) => c.classList.remove('is-entering'));
        });
      });
    }, 110);
  }

  setInterval(renderLyric, 60);

  function connectSSE() {
    const es = new EventSource('/api/events');
    es.addEventListener('state', (e) => {
      try {
        applyState(JSON.parse(e.data));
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
