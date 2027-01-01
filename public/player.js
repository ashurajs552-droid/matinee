import { icons } from './icons.js';

export const ALLOWED_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

const QUALITY_ORDER = [
  'highres',
  'hd2160',
  'hd1440',
  'hd1080',
  'hd720',
  'large',
  'medium',
  'small',
  'tiny',
  'auto',
];

const QUALITY_LABELS = {
  highres: '4K+',
  hd2160: '2160p',
  hd1440: '1440p',
  hd1080: '1080p',
  hd720: '720p',
  large: '480p',
  medium: '360p',
  small: '240p',
  tiny: '144p',
  auto: 'Auto',
};

const QUALITY_BADGES = {
  highres: '4K',
  hd2160: '4K',
  hd1440: '2K',
  hd1080: 'HD',
  hd720: 'HD',
};

const DEFAULT_QUALITIES = ['hd1080', 'hd720', 'large', 'medium', 'small', 'tiny', 'auto'];

export function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} KB`;
  return n > 0 ? `${n} B` : '';
}

export function makeLocalId(file) {
  const raw = `${file.name}:${file.size}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `local:${(h >>> 0).toString(36)}-${file.size.toString(36)}`;
}

function srtToVtt(text) {
  const cleaned = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (/^WEBVTT\b/i.test(cleaned.trim())) return cleaned;
  return 'WEBVTT\n\n' + cleaned.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
}

let ytApiPromise = null;
function loadYouTubeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prev === 'function') prev();
      resolve();
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    document.head.appendChild(tag);
  });
  return ytApiPromise;
}

export class SyncPlayer {
  constructor(callbacks) {
    this.cb = callbacks; // onPlay, onPause, onSeek, onRate, onLoop, onNext, onPrev, onEnded, onBuffering, onDuration, onControlDenied
    this.player = null;
    this.ready = false;
    this.loadedVideoId = null;
    this.video = null;
    this.playback = {
      playing: false,
      time: 0,
      rate: 1,
      loop: 'off',
      updatedAt: Date.now(),
      seq: 0,
    };

    // Clock sync offset: serverNow() = Date.now() + this.clockOffset
    this.clockSamples = [];
    this.clockOffset = 0;
    this.rtt = null;

    // Local preferences
    this.volume = Number(localStorage.getItem('matinee.volume') ?? 100);
    if (!Number.isFinite(this.volume) || this.volume < 0 || this.volume > 100) this.volume = 100;
    this.muted = localStorage.getItem('matinee.muted') === '1';
    this.captionsOn = false;
    this.theater = false;
    this.preferredQuality = localStorage.getItem('matinee.quality') || 'auto';
    this.activeQuality = '';
    this.availableQualities = [];

    // Control & echo guards
    this.nudging = false;
    this.lastBuffering = false;
    this.reportedDurationFor = null;
    this.autoplayTimer = null;
    this.readyWatchdog = null;
    this.controlsIdleTimer = null;
    this.isDraggingScrub = false;
    this.dragRatio = 0;
    this.hasUserGesture = false;
    this.embedError = false;
    this.triedNoCookieFor = null;
    this.useNoCookie = false;
    this.lastHardSeekAt = 0;
    this.lastAutoSeekAt = 0;
    this.driftStrikeCount = 0;
    this.appliedQualityFor = null;
    this.suppressNativeUntil = 0;
    this.lastNativeSample = null;
    // On iPhone/iPod, only YouTube's native player controls can open iOS AVPlayer fullscreen
    // (hiding Safari's URL bar and tab bar completely).
    this.useNativeControls = /iPhone|iPod/.test(navigator.userAgent);
    this.localFiles = new Map(); // localId -> { file, url }
    this.loadedLocalId = null;
    this.localHasFile = false;
    this.subTrackUrl = null;

    this.els = {
      frame: document.getElementById('player-frame'),
      roomBody: document.getElementById('room-body'),
      localVideo: document.getElementById('local-video'),
      localPickPrompt: document.getElementById('local-pick-prompt'),
      localPickTitle: document.getElementById('local-pick-title'),
      localPickSub: document.getElementById('local-pick-sub'),
      shield: document.getElementById('player-shield'),
      emptyStage: document.getElementById('empty-stage'),
      controlsBar: document.getElementById('controls-bar'),
      autoplayPrompt: document.getElementById('autoplay-prompt'),
      autoplayIcon: document.getElementById('autoplay-icon'),
      autoplayLabel: document.getElementById('autoplay-label'),
      embedError: document.getElementById('embed-error'),
      embedErrorTitle: document.getElementById('embed-error-title'),
      embedErrorSub: document.getElementById('embed-error-sub'),
      embedRetryBtn: document.getElementById('embed-retry-btn'),
      embedOpenLink: document.getElementById('embed-open-link'),
      embedSkipBtn: document.getElementById('embed-skip-btn'),
      centerFlash: document.getElementById('center-flash'),
      actorPill: document.getElementById('actor-pill'),
      fsExitBtn: document.getElementById('fs-exit-btn'),
      iosRoomBar: document.getElementById('ios-room-bar'),
      iosPrev: document.getElementById('ios-prev'),
      iosBack10: document.getElementById('ios-back10'),
      iosFwd10: document.getElementById('ios-fwd10'),
      iosNext: document.getElementById('ios-next'),
      iosLoop: document.getElementById('ios-loop'),

      scrubWrap: document.getElementById('scrub-wrap'),
      scrubProgress: document.getElementById('scrub-progress'),
      scrubBuffer: document.getElementById('scrub-buffer'),
      scrubTooltip: document.getElementById('scrub-tooltip'),

      btnPrev: document.getElementById('ctrl-prev'),
      btnBack10: document.getElementById('ctrl-back10'),
      btnPlay: document.getElementById('ctrl-play'),
      btnFwd10: document.getElementById('ctrl-fwd10'),
      btnNext: document.getElementById('ctrl-next'),
      btnMute: document.getElementById('ctrl-mute'),
      volSlider: document.getElementById('ctrl-volume'),
      timeCurrent: document.getElementById('time-current'),
      timeDuration: document.getElementById('time-duration'),
      btnQuality: document.getElementById('ctrl-quality'),
      qualityPopover: document.getElementById('quality-popover'),
      btnSpeed: document.getElementById('ctrl-speed'),
      speedPopover: document.getElementById('speed-popover'),
      btnLoop: document.getElementById('ctrl-loop'),
      btnCC: document.getElementById('ctrl-cc'),
      btnTheater: document.getElementById('ctrl-theater'),
      btnFullscreen: document.getElementById('ctrl-fullscreen'),
      sheetBackdrop: document.getElementById('sheet-backdrop'),
    };

    this.initUI();
    this.startLoops();
  }

  initUI() {
    this.els.btnPrev.innerHTML = icons.prev(15);
    this.els.btnBack10.innerHTML = icons.back10(17);
    this.els.btnPlay.innerHTML = icons.play(18);
    this.els.btnFwd10.innerHTML = icons.fwd10(17);
    this.els.btnNext.innerHTML = icons.next(15);
    this.els.btnCC.innerHTML = icons.cc(17);
    this.els.btnTheater.innerHTML = icons.theater(17);
    this.els.btnFullscreen.innerHTML = icons.maximize(16);
    this.els.autoplayIcon.innerHTML = icons.play(15);
    this.updateVolumeIcon();
    this.updateLoopIcon();
    this.els.volSlider.value = String(this.muted ? 0 : this.volume);

    // Build speed menu
    this.els.speedPopover.innerHTML =
      `<div class="menu-head">Playback speed</div>` +
      ALLOWED_RATES.map(
        (r) => `<button type="button" class="menu-opt speed-opt" data-rate="${r}"><span>${r}×</span></button>`
      ).join('');
    this.updateSpeedUI();
    this.renderQualityMenu();

    this.els.speedPopover.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rate]');
      if (!btn) return;
      const rate = Number(btn.dataset.rate);
      this.closeMenus();
      this.cb.onRate(rate);
    });

    this.els.qualityPopover.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-quality]');
      if (!btn) return;
      const q = btn.dataset.quality;
      this.closeMenus();
      this.setQuality(q);
    });

    this.els.btnSpeed.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = this.els.speedPopover.hidden;
      this.closeMenus();
      if (willOpen) this.openMenu(this.els.speedPopover);
    });

    this.els.btnQuality.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = this.els.qualityPopover.hidden;
      this.closeMenus();
      if (willOpen) {
        this.refreshQualities();
        this.openMenu(this.els.qualityPopover);
      }
    });

    this.els.sheetBackdrop?.addEventListener('click', () => this.closeMenus());

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.menu-wrap')) {
        this.closeMenus();
      }
    });

    // Transport buttons
    this.els.btnPlay.addEventListener('click', () => this.togglePlay());
    this.els.btnPrev.addEventListener('click', () => this.cb.onPrev());
    this.els.btnNext.addEventListener('click', () => this.cb.onNext());
    this.els.btnBack10.addEventListener('click', () => this.skipBy(-10));
    this.els.btnFwd10.addEventListener('click', () => this.skipBy(10));

    this.els.btnLoop.addEventListener('click', () => {
      const order = ['off', 'all', 'one'];
      const next = order[(order.indexOf(this.playback.loop) + 1) % order.length];
      this.cb.onLoop(next);
    });

    this.els.btnCC.addEventListener('click', () => this.toggleCaptions());
    this.els.btnTheater.addEventListener('click', () => this.toggleTheater());
    this.els.btnFullscreen.addEventListener('click', () => this.toggleFullscreen());
    if (this.els.fsExitBtn) {
      this.els.fsExitBtn.innerHTML = icons.x(18);
      this.els.fsExitBtn.addEventListener('click', () => this.exitPseudoFullscreen());
    }
    this.els.embedSkipBtn.addEventListener('click', () => this.cb.onNext());
    this.els.embedRetryBtn?.addEventListener('click', () => this.retryCurrentVideo());

    if (this.useNativeControls) {
      this.els.frame.classList.add('native-controls');
    }
    if (this.els.iosPrev) {
      this.els.iosPrev.innerHTML = icons.prev(16);
      this.els.iosPrev.addEventListener('click', () => this.cb.onPrev());
    }
    if (this.els.iosBack10) {
      this.els.iosBack10.innerHTML = icons.back10(17);
      this.els.iosBack10.addEventListener('click', () => this.skipBy(-10));
    }
    if (this.els.iosFwd10) {
      this.els.iosFwd10.innerHTML = icons.fwd10(17);
      this.els.iosFwd10.addEventListener('click', () => this.skipBy(10));
    }
    if (this.els.iosNext) {
      this.els.iosNext.innerHTML = icons.next(16);
      this.els.iosNext.addEventListener('click', () => this.cb.onNext());
    }
    if (this.els.iosLoop) {
      this.els.iosLoop.addEventListener('click', () => {
        const order = ['off', 'all', 'one'];
        const next = order[(order.indexOf(this.playback.loop) + 1) % order.length];
        this.cb.onLoop(next);
      });
    }

    this.initLocalVideo();

    // Volume (local)
    this.els.btnMute.addEventListener('click', () => this.toggleMute());
    this.els.volSlider.addEventListener('input', () => {
      const val = Number(this.els.volSlider.value);
      this.volume = val;
      this.muted = val === 0;
      localStorage.setItem('matinee.volume', String(this.volume));
      localStorage.setItem('matinee.muted', this.muted ? '1' : '0');
      this.applyLocalVolume();
      this.updateVolumeIcon();
    });

    // Shield tap/click: on touch, first tap reveals controls; double-tap left/right skips 10s
    let clickTimer = null;
    let lastTapSide = null;
    this.els.shield.addEventListener('click', (e) => {
      this.hasUserGesture = true;
      const isTouch = e.pointerType === 'touch' || window.matchMedia('(pointer: coarse)').matches;
      const rect = this.els.shield.getBoundingClientRect();
      const relX = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
      const side = relX < 0.34 ? 'left' : relX > 0.66 ? 'right' : 'center';

      if (clickTimer) {
        clearTimeout(clickTimer);
        clickTimer = null;
        if (isTouch && lastTapSide === side && side !== 'center') {
          this.skipBy(side === 'left' ? -10 : 10);
          this.revealControls();
          return;
        }
        this.toggleFullscreen();
        return;
      }

      lastTapSide = side;
      if (isTouch && this.els.frame.classList.contains('controls-hidden')) {
        this.revealControls();
        return;
      }

      this.revealControls();
      clickTimer = setTimeout(() => {
        clickTimer = null;
        this.togglePlay();
      }, 210);
    });

    // Autoplay unblock button
    this.els.autoplayPrompt.addEventListener('click', () => {
      this.hasUserGesture = true;
      this.els.autoplayPrompt.hidden = true;
      if (this.isLocal()) {
        this.applyLocalVolume();
        const vid = this.els.localVideo;
        if (vid && this.localHasFile) {
          const target = this.getTargetTime();
          if (Math.abs((vid.currentTime || 0) - target) > 0.6) {
            try {
              vid.currentTime = target;
            } catch {}
          }
          if (this.playback.playing) vid.play().catch(() => {});
        }
        return;
      }
      if (this.ready && this.player) {
        this.applyLocalVolume();
        const target = this.getTargetTime();
        if (Math.abs(this.safeCurrentTime() - target) > 0.6) {
          this.player.seekTo(target, true);
        }
        if (this.playback.playing) {
          this.player.playVideo();
        }
      }
    });

    // Mouse idle hides controls during playback
    this.els.frame.addEventListener('mousemove', () => this.revealControls());
    this.els.frame.addEventListener('mouseleave', () => {
      if (this.playback.playing && !this.isDraggingScrub && !this.hasOpenMenu()) {
        this.els.frame.classList.add('controls-hidden');
      }
    });

    const syncFsIcon = () => {
      const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      this.els.btnFullscreen.innerHTML = isFs ? icons.minimize(16) : icons.maximize(16);
    };
    document.addEventListener('fullscreenchange', syncFsIcon);
    document.addEventListener('webkitfullscreenchange', syncFsIcon);

    // Smooth scrub bar interaction
    const calcRatio = (clientX) => {
      const rect = this.els.scrubWrap.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    };

    const showHover = (clientX) => {
      const dur = this.getDuration();
      if (dur <= 0) {
        this.els.scrubTooltip.hidden = true;
        return;
      }
      const ratio = calcRatio(clientX);
      this.els.scrubTooltip.hidden = false;
      this.els.scrubTooltip.style.left = `${ratio * 100}%`;
      this.els.scrubTooltip.textContent = formatTime(ratio * dur);
    };

    this.els.scrubWrap.addEventListener('mousemove', (e) => showHover(e.clientX));
    this.els.scrubWrap.addEventListener('mouseleave', () => {
      if (!this.isDraggingScrub) this.els.scrubTooltip.hidden = true;
    });

    const onPointerMove = (e) => {
      if (!this.isDraggingScrub) return;
      this.dragRatio = calcRatio(e.clientX);
      this.els.scrubProgress.style.width = `${this.dragRatio * 100}%`;
      const dur = this.getDuration();
      if (dur > 0) {
        this.els.timeCurrent.textContent = formatTime(this.dragRatio * dur);
      }
      showHover(e.clientX);
    };

    const onPointerUp = () => {
      if (!this.isDraggingScrub) return;
      this.isDraggingScrub = false;
      this.els.scrubWrap.classList.remove('dragging');
      this.els.scrubTooltip.hidden = true;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      const dur = this.getDuration();
      if (dur > 0) {
        this.cb.onSeek(this.dragRatio * dur);
      }
    };

    this.els.scrubWrap.addEventListener('pointerdown', (e) => {
      if (!this.video || this.video.isLive) return;
      e.preventDefault();
      this.hasUserGesture = true;
      this.isDraggingScrub = true;
      this.els.scrubWrap.classList.add('dragging');
      this.dragRatio = calcRatio(e.clientX);
      this.els.scrubProgress.style.width = `${this.dragRatio * 100}%`;
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    });
  }

  clearReadyWatchdog() {
    if (this.readyWatchdog) {
      clearTimeout(this.readyWatchdog);
      this.readyWatchdog = null;
    }
  }

  startReadyWatchdog() {
    this.clearReadyWatchdog();
    this.readyWatchdog = setTimeout(() => {
      if (this.ready || !this.video || this.embedError) return;
      this.embedError = true;
      this.clearAutoplayCheck();
      this.els.autoplayPrompt.hidden = true;
      this.els.embedOpenLink.href = `https://www.youtube.com/watch?v=${encodeURIComponent(this.video.id)}`;
      if (this.els.embedErrorTitle) this.els.embedErrorTitle.textContent = "Video player didn't load";
      if (this.els.embedErrorSub) {
        this.els.embedErrorSub.textContent =
          'Your browser or network may be blocking YouTube embeds. Try retrying or open it on YouTube.';
      }
      if (this.els.embedRetryBtn) this.els.embedRetryBtn.hidden = false;
      this.els.embedError.hidden = false;
    }, 6000);
  }

  async ensurePlayer(forceRecreate = false) {
    if (this.player && !forceRecreate) return;
    await loadYouTubeApi();
    if (this.player && !forceRecreate) return;

    this.clearReadyWatchdog();
    if (this.player && forceRecreate) {
      try {
        this.player.destroy();
      } catch {}
      this.player = null;
      this.ready = false;
      this.loadedVideoId = null;
    }

    // Guarantee a clean <div> mount point inside #player-aspect
    let hostEl = document.getElementById('yt-player-host');
    if (hostEl && hostEl.tagName !== 'DIV') {
      const fresh = document.createElement('div');
      fresh.id = 'yt-player-host';
      hostEl.replaceWith(fresh);
      hostEl = fresh;
    } else if (!hostEl) {
      const aspect = document.getElementById('player-aspect');
      if (!aspect) return;
      hostEl = document.createElement('div');
      hostEl.id = 'yt-player-host';
      aspect.prepend(hostEl);
    }

    const initialVideoId = this.video?.id || '';
    const playerVars = {
      autoplay: 0,
      controls: this.useNativeControls ? 1 : 0,
      disablekb: this.useNativeControls ? 0 : 1,
      enablejsapi: 1,
      fs: this.useNativeControls ? 1 : 0,
      iv_load_policy: 3,
      modestbranding: 1,
      playsinline: 1,
      rel: 0,
    };
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      playerVars.origin = window.location.origin;
    }

    const config = {
      width: '100%',
      height: '100%',
      host: this.useNoCookie ? 'https://www.youtube-nocookie.com' : 'https://www.youtube.com',
      playerVars,
      events: {
        onReady: () => {
          this.clearReadyWatchdog();
          this.ready = true;
          this.applyLocalVolume();
          try {
            const iframe = this.player?.getIframe?.();
            if (iframe) {
              iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
            }
          } catch {}
          if (this.video) {
            this.syncVideoAndPlayback(true);
          }
        },
        onStateChange: (e) => this.handleYTState(e.data),
        onPlaybackQualityChange: (e) => {
          this.activeQuality = e.data || '';
          this.refreshQualities();
        },
        onError: (e) => this.handleYTError(e.data),
      },
    };

    if (initialVideoId) {
      config.videoId = initialVideoId;
      this.loadedVideoId = initialVideoId;
    }

    this.startReadyWatchdog();
    this.player = new window.YT.Player(hostEl, config);

    // Belt-and-suspenders: tag iframe immediately if already created
    try {
      const iframe = this.player?.getIframe?.();
      if (iframe) {
        iframe.id = 'yt-player-host';
        iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      }
    } catch {}
  }

  async retryCurrentVideo() {
    if (!this.video) return;
    this.embedError = false;
    this.els.embedError.hidden = true;
    await this.ensurePlayer(true);
  }

  // --- Clock Sync (NTP-style lowest-RTT median) ---
  recordClockSample(t0, serverTime) {
    const t1 = Date.now();
    const rtt = Math.max(0, t1 - t0);
    const offset = serverTime - (t0 + rtt / 2);

    this.clockSamples.push({ rtt, offset });
    if (this.clockSamples.length > 7) this.clockSamples.shift();

    // Sort by lowest RTT and take best half's median offset
    const sorted = [...this.clockSamples].sort((a, b) => a.rtt - b.rtt);
    const best = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2)));
    const offsets = best.map((s) => s.offset).sort((a, b) => a - b);
    this.clockOffset = offsets[Math.floor(offsets.length / 2)];
    this.rtt = sorted[0].rtt;
    return this.rtt;
  }

  serverNow() {
    return Date.now() + this.clockOffset;
  }

  getTargetTime() {
    if (!this.video) return 0;
    const p = this.playback;
    if (!p.playing) return Math.max(0, p.time);
    const elapsed = Math.max(0, (this.serverNow() - p.updatedAt) / 1000);
    const target = p.time + elapsed * p.rate;
    const dur = this.getDuration();
    if (dur > 0 && p.loop !== 'one' && !this.video.isLive) {
      return Math.min(target, dur);
    }
    return Math.max(0, target);
  }

  isLocal() {
    return this.video?.source === 'local' || this.video?.source === 'shared';
  }

  initLocalVideo() {
    const vid = this.els.localVideo;
    if (!vid) return;

    vid.addEventListener('loadedmetadata', () => {
      if (!this.isLocal() || !this.video) return;
      this.applyLocalVolume();
      const d = vid.duration;
      if (Number.isFinite(d) && d > 1 && this.reportedDurationFor !== this.video.id) {
        this.reportedDurationFor = this.video.id;
        this.cb.onDuration(this.video.id, d);
      }
      this.syncLocalPlayback(true);
    });

    vid.addEventListener('playing', () => {
      if (!this.isLocal() || !this.video) return;
      this.clearAutoplayCheck();
      this.els.autoplayPrompt.hidden = true;
      this.setBuffering(false);
      if (this.useNativeControls && Date.now() >= this.suppressNativeUntil && !this.playback.playing) {
        this.suppressNativeUntil = Date.now() + 800;
        this.cb.onPlay(vid.currentTime || 0);
      }
    });

    vid.addEventListener('pause', () => {
      if (!this.isLocal() || !this.video) return;
      this.setBuffering(false);
      if (this.useNativeControls && Date.now() >= this.suppressNativeUntil && this.playback.playing && !vid.ended) {
        this.suppressNativeUntil = Date.now() + 800;
        this.cb.onPause(vid.currentTime || 0);
      }
    });

    vid.addEventListener('waiting', () => {
      if (this.isLocal()) this.setBuffering(true);
    });

    vid.addEventListener('ended', () => {
      if (!this.isLocal() || !this.video) return;
      this.setBuffering(false);
      if (this.playback.playing) this.cb.onEnded(this.playback.seq);
    });

    vid.addEventListener('error', () => {
      if (!this.isLocal() || !this.localHasFile) return;
      this.els.embedOpenLink.hidden = true;
      if (this.els.embedErrorTitle) this.els.embedErrorTitle.textContent = "Couldn't play this file";
      if (this.els.embedErrorSub) {
        this.els.embedErrorSub.textContent = 'Try an MP4 (H.264/AAC) or WebM video supported by your browser.';
      }
      if (this.els.embedRetryBtn) this.els.embedRetryBtn.hidden = true;
      this.els.embedError.hidden = false;
    });
  }

  registerLocalFile(file, existingId = null) {
    const id = existingId || makeLocalId(file);
    let entry = this.localFiles.get(id);
    if (!entry || entry.file !== file) {
      if (entry?.url) {
        try {
          URL.revokeObjectURL(entry.url);
        } catch {}
      }
      entry = { file, url: URL.createObjectURL(file) };
      this.localFiles.set(id, entry);
    }
    return { id, url: entry.url, file };
  }

  attachLocalFile(file) {
    if (!file || !this.isLocal() || !this.video) return;
    this.registerLocalFile(file, this.video.id);
    this.loadedLocalId = null;
    this.localHasFile = true;
    this.els.localPickPrompt.hidden = true;
    this.els.embedError.hidden = true;
    this.syncLocalPlayback(true);
  }

  async loadSubtitleFile(file) {
    if (!file || !this.els.localVideo) return false;
    const text = await file.text();
    const vtt = srtToVtt(text);
    if (this.subTrackUrl) {
      try {
        URL.revokeObjectURL(this.subTrackUrl);
      } catch {}
    }
    this.subTrackUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
    this.els.localVideo.querySelectorAll('track').forEach((t) => t.remove());
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = file.name.slice(0, 24);
    track.srclang = 'en';
    track.src = this.subTrackUrl;
    track.default = true;
    this.els.localVideo.appendChild(track);
    this.captionsOn = true;
    this.els.btnCC.classList.add('active');
    setTimeout(() => {
      const tracks = this.els.localVideo.textTracks;
      if (tracks && tracks[0]) tracks[0].mode = 'showing';
    }, 60);
    return true;
  }

  applySubtitleUrl(url, label = 'Subtitles') {
    if (!url || !this.els.localVideo || this.appliedSubUrl === url) return;
    this.appliedSubUrl = url;
    this.els.localVideo.querySelectorAll('track').forEach((t) => t.remove());
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = String(label).slice(0, 24);
    track.srclang = 'en';
    track.src = url;
    track.default = true;
    this.els.localVideo.appendChild(track);
    this.captionsOn = true;
    this.els.btnCC.classList.add('active');
    setTimeout(() => {
      const tracks = this.els.localVideo.textTracks;
      if (tracks && tracks[0]) tracks[0].mode = 'showing';
    }, 60);
  }

  syncLocalPlayback(initial = false) {
    const vid = this.els.localVideo;
    if (!vid || !this.isLocal() || !this.video) return;

    const localKey = this.video.localId || this.video.id;
    const entry = this.localFiles.get(localKey) || this.localFiles.get(this.video.id);
    const streamSrc = entry?.url || (this.video.source === 'shared' ? this.video.streamUrl : '');

    if (!streamSrc) {
      this.localHasFile = false;
      this.loadedLocalId = null;
      vid.pause();
      vid.hidden = true;
      this.els.controlsBar.hidden = true;
      this.els.shield.hidden = true;
      if (this.els.iosRoomBar) this.els.iosRoomBar.hidden = true;
      const sizeText = this.video.fileSize ? ` (${formatBytes(this.video.fileSize)})` : '';
      if (this.els.localPickTitle) {
        this.els.localPickTitle.textContent = this.video.fileName || this.video.title;
      }
      if (this.els.localPickSub) {
        this.els.localPickSub.textContent = `Pick this local file${sizeText} from your device to watch in sync.`;
      }
      this.els.localPickPrompt.hidden = false;
      return;
    }

    this.localHasFile = true;
    this.els.localPickPrompt.hidden = true;
    vid.hidden = false;
    vid.controls = this.useNativeControls;
    this.els.controlsBar.hidden = this.useNativeControls;
    this.els.shield.hidden = this.useNativeControls;
    if (this.els.iosRoomBar) this.els.iosRoomBar.hidden = !this.useNativeControls;

    // Avoid reloading when the uploader promotes their already-playing local file to shared
    const sameStream = this.loadedLocalId === localKey || (this.loadedLocalId === this.video.id);
    if (!sameStream) {
      this.loadedLocalId = localKey;
      this.appliedSubUrl = null;
      this.reportedDurationFor = null;
      this.suppressNativeUntil = Date.now() + 1200;
      vid.src = streamSrc;
      vid.load();
      this.applyLocalVolume();
      if (this.video.subtitleUrl) {
        this.applySubtitleUrl(this.video.subtitleUrl, this.video.subtitleName || 'Subtitles');
      }
      this.revealControls();
      return;
    }

    if (this.video.subtitleUrl && this.appliedSubUrl !== this.video.subtitleUrl) {
      this.applySubtitleUrl(this.video.subtitleUrl, this.video.subtitleName || 'Subtitles');
    }

    const target = this.getTargetTime();
    this.suppressNativeUntil = Date.now() + 1100;
    if (vid.readyState >= 1 && (initial || Math.abs((vid.currentTime || 0) - target) > 1.0)) {
      try {
        vid.currentTime = Math.max(0, target);
      } catch {}
    }

    if (vid.playbackRate !== this.playback.rate) {
      vid.playbackRate = this.playback.rate;
    }

    this.applyLocalVolume();
    if (this.playback.playing) {
      vid.play().catch(() => {
        if (!this.useNativeControls) {
          this.els.autoplayLabel.textContent = 'Click to join live playback';
          this.els.autoplayPrompt.hidden = false;
        }
      });
    } else {
      vid.pause();
    }
  }

  safeCurrentTime() {
    if (this.isLocal()) {
      const t = this.els.localVideo?.currentTime;
      return Number.isFinite(t) ? t : 0;
    }
    if (!this.ready || !this.player || typeof this.player.getCurrentTime !== 'function') return 0;
    const t = this.player.getCurrentTime();
    return Number.isFinite(t) ? t : 0;
  }

  getDuration() {
    if (this.isLocal()) {
      const d = this.els.localVideo?.duration;
      if (Number.isFinite(d) && d > 0) return d;
      return this.video?.durationSec || 0;
    }
    if (this.ready && this.player && typeof this.player.getDuration === 'function') {
      const d = this.player.getDuration();
      if (Number.isFinite(d) && d > 0) return d;
    }
    return this.video?.durationSec || 0;
  }

  // --- Authoritative state application ---
  async applySnapshot(video, playback) {
    this.video = video || null;
    this.playback = { ...this.playback, ...playback };
    this.embedError = false;
    this.els.embedError.hidden = true;
    this.els.localPickPrompt.hidden = true;
    if (this.els.embedOpenLink) this.els.embedOpenLink.hidden = false;
    this.updateUIStates();

    if (!this.video) {
      this.loadedVideoId = null;
      this.loadedLocalId = null;
      this.localHasFile = false;
      this.lastNativeSample = null;
      this.clearReadyWatchdog();
      this.els.emptyStage.hidden = false;
      this.els.controlsBar.hidden = true;
      this.els.shield.hidden = true;
      this.els.autoplayPrompt.hidden = true;
      if (this.els.iosRoomBar) this.els.iosRoomBar.hidden = true;
      if (this.els.localVideo) {
        this.els.localVideo.pause();
        this.els.localVideo.hidden = true;
      }
      if (this.ready && this.player) {
        this.suppressNativeUntil = Date.now() + 900;
        try {
          this.player.stopVideo();
        } catch {}
      }
      return;
    }

    this.els.emptyStage.hidden = true;
    const ytEl = document.getElementById('yt-player-host');

    if (this.isLocal()) {
      // Switch player stage to local HTML5 <video> and silence YouTube
      this.clearReadyWatchdog();
      this.clearAutoplayCheck();
      this.els.autoplayPrompt.hidden = true;
      if (ytEl) ytEl.style.visibility = 'hidden';
      if (this.ready && this.player) {
        try {
          this.player.pauseVideo();
        } catch {}
      }
      this.syncLocalPlayback(true);
      return;
    }

    // Switch back to YouTube mode
    if (this.els.localVideo) {
      this.els.localVideo.pause();
      this.els.localVideo.hidden = true;
    }
    this.loadedLocalId = null;
    this.localHasFile = false;
    if (ytEl) ytEl.style.visibility = '';
    this.els.controlsBar.hidden = this.useNativeControls;
    this.els.shield.hidden = this.useNativeControls;
    if (this.els.iosRoomBar) this.els.iosRoomBar.hidden = !this.useNativeControls;

    await this.ensurePlayer();
    if (this.ready) {
      this.syncVideoAndPlayback(true);
    }
  }

  applyPlayback(playback, reason = '', actor = null) {
    const prevPlaying = this.playback.playing;
    const prevRate = this.playback.rate;
    this.playback = { ...this.playback, ...playback };
    this.updateUIStates();

    if (!this.video) return;

    if (this.isLocal()) {
      this.syncLocalPlayback(reason === 'seek' || reason === 'restart' || reason === 'sync' || reason.startsWith('skip:'));
      if (reason === 'play' && !prevPlaying) this.flash(icons.play(22));
      else if (reason === 'pause' && prevPlaying) this.flash(icons.pause(22));
      else if (reason.startsWith('skip:')) {
        const delta = Number(reason.split(':')[1]);
        this.flash(delta > 0 ? `+${delta}s` : `${delta}s`);
      }
      if (actor) {
        const t = this.getTargetTime();
        let verb = '';
        if (reason === 'play') verb = 'resumed';
        else if (reason === 'pause') verb = 'paused';
        else if (reason === 'seek') verb = `jumped to ${formatTime(t)}`;
        else if (reason.startsWith('skip:')) {
          const d = Number(reason.split(':')[1]);
          verb = d > 0 ? `skipped +${d}s` : `rewound ${Math.abs(d)}s`;
        } else if (reason === 'rate') verb = `set speed to ${this.playback.rate}×`;
        else if (reason === 'restart') verb = 'restarted';
        if (verb) this.showActorPill(`${actor.name} ${verb}`);
      }
      return;
    }

    if (!this.ready || !this.player) return;

    this.suppressNativeUntil = Date.now() + 1100;
    const target = this.getTargetTime();
    const forceSeek = reason === 'seek' || reason === 'restart' || reason === 'sync' || reason.startsWith('skip:');

    if (prevRate !== this.playback.rate) {
      this.nudging = false;
      try {
        this.player.setPlaybackRate(this.playback.rate);
      } catch {}
    }

    const drift = Math.abs(this.safeCurrentTime() - target);
    if (forceSeek || drift > 1.0) {
      this.hardSeek(target);
    }

    if (this.playback.playing) {
      try {
        this.player.playVideo();
      } catch {}
      this.scheduleAutoplayCheck();
    } else {
      this.clearAutoplayCheck();
      this.els.autoplayPrompt.hidden = true;
      this.nudging = false;
      try {
        this.player.pauseVideo();
        if (Math.abs(this.safeCurrentTime() - target) > 0.35) {
          this.player.seekTo(target, true);
        }
      } catch {}
    }

    // Visual flash feedback for play/pause/skip
    if (reason === 'play' && !prevPlaying) this.flash(icons.play(22));
    else if (reason === 'pause' && prevPlaying) this.flash(icons.pause(22));
    else if (reason.startsWith('skip:')) {
      const delta = Number(reason.split(':')[1]);
      this.flash(delta > 0 ? `+${delta}s` : `${delta}s`);
    }

    if (actor) {
      let verb = '';
      if (reason === 'play') verb = 'resumed';
      else if (reason === 'pause') verb = 'paused';
      else if (reason === 'seek') verb = `jumped to ${formatTime(target)}`;
      else if (reason.startsWith('skip:')) {
        const d = Number(reason.split(':')[1]);
        verb = d > 0 ? `skipped +${d}s` : `rewound ${Math.abs(d)}s`;
      } else if (reason === 'rate') verb = `set speed to ${this.playback.rate}×`;
      else if (reason === 'restart') verb = 'restarted';
      if (verb) this.showActorPill(`${actor.name} ${verb}`);
    }
  }

  syncVideoAndPlayback(initial = false) {
    if (!this.video || !this.ready || !this.player) return;

    const target = this.getTargetTime();
    const isNewVideo = this.loadedVideoId !== this.video.id;

    if (isNewVideo) {
      this.loadedVideoId = this.video.id;
      this.reportedDurationFor = null;
      this.availableQualities = [];
      this.activeQuality = '';
      this.appliedQualityFor = null;
      this.driftStrikeCount = 0;
      this.nudging = false;
      this.embedError = false;
      this.els.embedError.hidden = true;
      this.els.autoplayPrompt.hidden = true;
      this.renderQualityMenu();

      this.suppressNativeUntil = Date.now() + 1400;
      this.lastNativeSample = null;
      if (this.playback.playing) {
        this.player.loadVideoById({ videoId: this.video.id, startSeconds: Math.max(0, target) });
        this.scheduleAutoplayCheck();
      } else {
        this.player.cueVideoById({ videoId: this.video.id, startSeconds: Math.max(0, target) });
      }
      setTimeout(() => {
        try {
          this.player.setPlaybackRate(this.playback.rate);
          if (this.preferredQuality && this.preferredQuality !== 'auto' && this.appliedQualityFor !== this.video?.id) {
            this.appliedQualityFor = this.video?.id || null;
            this.applyPreferredQuality();
          }
          this.refreshQualities();
        } catch {}
      }, 450);
      this.revealControls();
      return;
    }

    this.suppressNativeUntil = Date.now() + 1100;
    if (initial || Math.abs(this.safeCurrentTime() - target) > 1.5) {
      this.hardSeek(target);
    }

    try {
      if (this.player.getPlaybackRate?.() !== this.playback.rate) {
        this.player.setPlaybackRate(this.playback.rate);
      }
    } catch {}

    if (this.playback.playing) {
      this.player.playVideo();
      this.scheduleAutoplayCheck();
    } else {
      this.player.pauseVideo();
    }
  }

  hardSeek(target) {
    if (!this.ready || !this.player) return;
    this.lastHardSeekAt = Date.now();
    this.suppressNativeUntil = Date.now() + 1200;
    this.lastNativeSample = null;
    this.driftStrikeCount = 0;
    this.nudging = false;
    try {
      this.player.seekTo(Math.max(0, target), true);
    } catch {}
  }

  handleYTState(state) {
    if (!window.YT || !this.video) return;
    const S = window.YT.PlayerState;
    const userDriven = this.useNativeControls && Date.now() >= this.suppressNativeUntil;

    if (state === S.PLAYING) {
      this.clearAutoplayCheck();
      this.els.autoplayPrompt.hidden = true;
      this.reportDurationIfNeeded();
      this.setBuffering(false);
      // Apply quality preference ONCE per video so resuming from buffer never resets the stream
      if (this.appliedQualityFor !== this.video.id) {
        this.appliedQualityFor = this.video.id;
        if (this.preferredQuality && this.preferredQuality !== 'auto') {
          this.applyPreferredQuality();
        }
        this.refreshQualities();
      }

      if (userDriven) {
        const cur = this.safeCurrentTime();
        if (!this.playback.playing) {
          this.suppressNativeUntil = Date.now() + 800;
          this.cb.onPlay(cur);
          return;
        }
        if (!this.video.isLive && Math.abs(cur - this.getTargetTime()) > 2.4) {
          this.suppressNativeUntil = Date.now() + 800;
          this.cb.onSeek(cur);
          return;
        }
      } else if (!this.playback.playing) {
        // If room is supposed to be paused, pause back immediately so we don't drift out
        try {
          this.player.pauseVideo();
        } catch {}
      }
    } else if (state === S.BUFFERING) {
      this.setBuffering(true);
    } else if (state === S.PAUSED) {
      this.setBuffering(false);
      if (userDriven && this.playback.playing) {
        const cur = this.safeCurrentTime();
        this.suppressNativeUntil = Date.now() + 800;
        this.cb.onPause(cur);
      }
    } else if (state === S.ENDED) {
      this.setBuffering(false);
      if (this.playback.playing) {
        this.cb.onEnded(this.playback.seq);
      }
    }
  }

  handleYTError(code) {
    this.clearReadyWatchdog();
    console.warn('[matinee] YouTube player error:', code, 'video:', this.video?.id);

    // Error 153 = YouTube couldn't verify referrer/origin header.
    // Auto-retry once using youtube-nocookie.com before showing an error card.
    if (code === 153 && this.video && this.triedNoCookieFor !== this.video.id) {
      this.triedNoCookieFor = this.video.id;
      this.useNoCookie = !this.useNoCookie;
      this.ensurePlayer(true);
      return;
    }

    if ([2, 5, 100, 101, 150, 153].includes(code)) {
      this.embedError = true;
      this.clearAutoplayCheck();
      this.els.autoplayPrompt.hidden = true;
      this.els.embedOpenLink.href = this.video
        ? `https://www.youtube.com/watch?v=${encodeURIComponent(this.video.id)}`
        : 'https://www.youtube.com';

      let title = "This video can't be embedded";
      let sub = 'The uploader turned off playback on other sites.';

      if (code === 153) {
        title = "Couldn't verify video player";
        sub = 'Your browser or an extension may be blocking the Referer header (Error 153).';
      } else if (code === 100) {
        title = 'Video unavailable';
        sub = 'This video was removed or set to private.';
      } else if (code === 101 || code === 150) {
        title = "This video can't be embedded";
        sub = `The uploader or region restricts embedded playback (Error ${code}).`;
      } else if (code === 2 || code === 5) {
        title = "Couldn't load this video";
        sub = `YouTube hit a temporary playback error (Error ${code}).`;
      }

      if (this.els.embedErrorTitle) this.els.embedErrorTitle.textContent = title;
      if (this.els.embedErrorSub) this.els.embedErrorSub.textContent = sub;
      if (this.els.embedRetryBtn) {
        this.els.embedRetryBtn.hidden = code === 100;
      }
      this.els.embedError.hidden = false;
    }
  }

  reportDurationIfNeeded() {
    if (!this.video || this.video.isLive) return;
    if (this.reportedDurationFor === this.video.id) return;
    const d = this.getDuration();
    if (d > 2) {
      this.reportedDurationFor = this.video.id;
      this.cb.onDuration(this.video.id, d);
    }
  }

  setBuffering(val) {
    if (this.lastBuffering !== val) {
      this.lastBuffering = val;
      this.cb.onBuffering(val);
    }
  }

  scheduleAutoplayCheck() {
    this.clearAutoplayCheck();
    if (this.useNativeControls) return;
    this.autoplayTimer = setTimeout(() => {
      if (!this.ready || !this.player || !this.playback.playing || this.embedError) return;
      const st = this.player.getPlayerState?.();
      if (st === -1 || st === 5 || st === 2) {
        this.els.autoplayLabel.textContent = this.hasUserGesture
          ? 'Tap to resume playback'
          : 'Click to join live playback';
        this.els.autoplayPrompt.hidden = false;
      }
    }, 1100);
  }

  clearAutoplayCheck() {
    if (this.autoplayTimer) {
      clearTimeout(this.autoplayTimer);
      this.autoplayTimer = null;
    }
  }

  // --- Smooth Progress & Drift Correction Loops ---
  startLoops() {
    // Lightweight UI scrub & clock display update (350ms reduces mobile postMessage overhead)
    let lastShownSec = -1;
    setInterval(() => {
      if (!this.video || this.isDraggingScrub || this.useNativeControls) return;
      const dur = this.getDuration();
      const cur = (this.isLocal() && this.localHasFile) || (this.ready && !this.embedError)
        ? this.safeCurrentTime()
        : this.getTargetTime();

      if (this.video.isLive) {
        if (lastShownSec !== -2) {
          lastShownSec = -2;
          this.els.timeCurrent.textContent = 'LIVE';
          this.els.timeDuration.textContent = '';
          this.els.scrubProgress.style.width = '100%';
        }
        return;
      }

      const secInt = Math.floor(cur);
      if (this.playback.playing || secInt !== lastShownSec) {
        lastShownSec = secInt;
        this.els.timeCurrent.textContent = formatTime(cur);
        this.els.timeDuration.textContent = formatTime(dur);

        if (dur > 0) {
          const pct = Math.max(0, Math.min(100, (cur / dur) * 100));
          this.els.scrubProgress.style.width = `${pct}%`;
          this.els.scrubWrap.setAttribute('aria-valuenow', String(Math.round(pct)));
        } else {
          this.els.scrubProgress.style.width = '0%';
        }
      }

      if (this.isLocal() && this.localHasFile && this.els.localVideo?.buffered?.length > 0 && dur > 0) {
        const end = this.els.localVideo.buffered.end(this.els.localVideo.buffered.length - 1);
        this.els.scrubBuffer.style.width = `${Math.max(0, Math.min(100, (end / dur) * 100))}%`;
      } else if (this.ready && this.player?.getVideoLoadedFraction) {
        const buf = Math.max(0, Math.min(100, this.player.getVideoLoadedFraction() * 100));
        this.els.scrubBuffer.style.width = `${buf}%`;
      }
    }, 350);

    // Smooth drift guard (every 1250ms):
    // YouTube only supports discrete speeds (0.25..2 by 0.25 steps), so we NEVER
    // hammer invalid 1.05x/0.95x rates that cause audio/video resets and freezes.
    setInterval(() => {
      if (!this.video || !this.playback.playing || this.embedError) return;
      if (this.video.isLive) return;
      const now = Date.now();
      if (now - this.lastHardSeekAt < 2500) return;

      if (this.isLocal()) {
        const vid = this.els.localVideo;
        if (!vid || !this.localHasFile || vid.paused || vid.readyState < 2) return;
        const diff = Math.abs(this.getTargetTime() - (vid.currentTime || 0));
        if (diff > 2.5 && now - this.lastAutoSeekAt > 5000) {
          this.lastAutoSeekAt = now;
          try {
            vid.currentTime = Math.max(0, this.getTargetTime());
          } catch {}
        }
        return;
      }

      if (!this.ready || !this.player) return;

      const st = this.player.getPlayerState?.();
      if (st !== window.YT?.PlayerState?.PLAYING) {
        this.driftStrikeCount = 0;
        return;
      }

      const target = this.getTargetTime();
      const actual = this.safeCurrentTime();

      if (this.useNativeControls && now >= this.suppressNativeUntil) {
        if (this.lastNativeSample) {
          const dt = (now - this.lastNativeSample.at) / 1000;
          const expectedDelta = dt * this.playback.rate;
          const actualDelta = actual - this.lastNativeSample.time;
          if (Math.abs(actualDelta - expectedDelta) > 3.5) {
            this.suppressNativeUntil = now + 900;
            this.lastNativeSample = { time: actual, at: now };
            this.driftStrikeCount = 0;
            this.cb.onSeek(actual);
            return;
          }
        }
        this.lastNativeSample = { time: actual, at: now };
      }

      const absDiff = Math.abs(target - actual);

      if (absDiff > 2.5) {
        this.driftStrikeCount++;
        // Require 2 consecutive checks > 2.5s AND a 5s cooldown so transient jitter never stops playback
        if (this.driftStrikeCount >= 2 && now - this.lastAutoSeekAt > 5000) {
          this.lastAutoSeekAt = now;
          this.driftStrikeCount = 0;
          this.hardSeek(target);
        }
      } else {
        this.driftStrikeCount = 0;
      }
    }, 1250);
  }

  // --- User Control Triggers ---
  togglePlay() {
    if (!this.video) return;
    this.hasUserGesture = true;
    const t = this.isLocal() || this.ready ? this.safeCurrentTime() : this.getTargetTime();
    if (this.playback.playing) {
      this.cb.onPause(t);
    } else {
      this.cb.onPlay(t);
    }
  }

  skipBy(deltaSec) {
    if (!this.video || this.video.isLive) return;
    this.hasUserGesture = true;
    const base = this.getTargetTime();
    const dur = this.getDuration() || Infinity;
    const next = Math.max(0, Math.min(base + deltaSec, dur));
    this.cb.onSeek(next, deltaSec);
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem('matinee.muted', this.muted ? '1' : '0');
    this.els.volSlider.value = String(this.muted ? 0 : this.volume);
    this.applyLocalVolume();
    this.updateVolumeIcon();
  }

  applyLocalVolume() {
    if (this.els.localVideo) {
      this.els.localVideo.muted = Boolean(this.muted || this.volume === 0);
      this.els.localVideo.volume = Math.max(0, Math.min(1, this.volume / 100));
    }
    if (!this.ready || !this.player) return;
    try {
      if (this.muted || this.volume === 0) {
        this.player.mute();
      } else {
        this.player.unMute();
        this.player.setVolume(this.volume);
      }
    } catch {}
  }

  toggleCaptions() {
    this.captionsOn = !this.captionsOn;
    this.els.btnCC.classList.toggle('active', this.captionsOn);
    if (this.isLocal() && this.els.localVideo?.textTracks) {
      const tracks = this.els.localVideo.textTracks;
      for (let i = 0; i < tracks.length; i++) {
        tracks[i].mode = this.captionsOn && i === 0 ? 'showing' : 'hidden';
      }
      return;
    }
    if (!this.ready || !this.player) return;
    try {
      if (this.captionsOn) {
        this.player.loadModule?.('captions');
        this.player.setOption?.('captions', 'track', { languageCode: 'en' });
      } else {
        this.player.unloadModule?.('captions');
      }
    } catch {}
  }

  toggleTheater() {
    this.theater = !this.theater;
    this.els.roomBody.classList.toggle('theater', this.theater);
    this.els.btnTheater.classList.toggle('active', this.theater);
  }

  isInFullscreen() {
    return Boolean(
      document.fullscreenElement ||
        document.webkitFullscreenElement ||
        this.els.frame.classList.contains('pseudo-fullscreen')
    );
  }

  enterPseudoFullscreen() {
    this.els.frame.classList.add('pseudo-fullscreen');
    document.body.classList.add('player-fs-lock');
    if (this.els.fsExitBtn) this.els.fsExitBtn.hidden = false;
    this.els.btnFullscreen.innerHTML = icons.minimize(16);
    this.els.btnFullscreen.setAttribute('aria-label', 'Exit fullscreen');
    this.revealControls();
  }

  exitPseudoFullscreen() {
    if (!this.els.frame.classList.contains('pseudo-fullscreen')) return;
    this.els.frame.classList.remove('pseudo-fullscreen');
    document.body.classList.remove('player-fs-lock');
    if (this.els.fsExitBtn) this.els.fsExitBtn.hidden = true;
    this.els.btnFullscreen.innerHTML = icons.maximize(16);
    this.els.btnFullscreen.setAttribute('aria-label', 'Fullscreen');
    try {
      screen.orientation?.unlock?.();
    } catch {}
  }

  toggleFullscreen() {
    if (this.isLocal() && this.useNativeControls && this.els.localVideo?.webkitEnterFullscreen) {
      try {
        this.els.localVideo.webkitEnterFullscreen();
        return;
      } catch {}
    }
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    const isPseudo = this.els.frame.classList.contains('pseudo-fullscreen');

    if (fsEl) {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
      try {
        screen.orientation?.unlock?.();
      } catch {}
      return;
    }

    if (isPseudo) {
      this.exitPseudoFullscreen();
      return;
    }

    // Try native Fullscreen API first; verify it actually activated after 250ms
    // (catches iOS Safari & WebKit cases that silently return undefined without throwing).
    const tryNative = this.els.frame.requestFullscreen || this.els.frame.webkitRequestFullscreen;
    if (typeof tryNative === 'function') {
      try {
        const res = tryNative.call(this.els.frame);
        if (res && typeof res.then === 'function') {
          res
            .then(() => {
              try {
                screen.orientation?.lock?.('landscape')?.catch?.(() => {});
              } catch {}
            })
            .catch(() => this.enterPseudoFullscreen());
        } else {
          setTimeout(() => {
            if (!document.fullscreenElement && !document.webkitFullscreenElement) {
              this.enterPseudoFullscreen();
            }
          }, 250);
        }
        return;
      } catch {
        this.enterPseudoFullscreen();
        return;
      }
    }

    this.enterPseudoFullscreen();
  }

  hasOpenMenu() {
    return !this.els.speedPopover.hidden || !this.els.qualityPopover.hidden;
  }

  openMenu(popoverEl) {
    popoverEl.hidden = false;
    this.els.controlsBar.classList.add('menu-open');
    const isSheet = window.matchMedia('(max-width: 680px)').matches;
    if (isSheet && this.els.sheetBackdrop) {
      this.els.sheetBackdrop.hidden = false;
    }
    this.els.frame.classList.remove('controls-hidden');
  }

  closeMenus() {
    this.els.speedPopover.hidden = true;
    this.els.qualityPopover.hidden = true;
    this.els.controlsBar.classList.remove('menu-open');
    if (this.els.sheetBackdrop) {
      this.els.sheetBackdrop.hidden = true;
    }
  }

  refreshQualities() {
    if (!this.ready || !this.player) return;
    try {
      const levels = this.player.getAvailableQualityLevels?.();
      if (Array.isArray(levels) && levels.length > 0) {
        const sorted = QUALITY_ORDER.filter((q) => levels.includes(q));
        if (!sorted.includes('auto')) sorted.push('auto');
        this.availableQualities = sorted;
      }
      const cur = this.player.getPlaybackQuality?.();
      if (cur && cur !== 'unknown') {
        this.activeQuality = cur;
      }
    } catch {}
    this.renderQualityMenu();
  }

  applyPreferredQuality() {
    if (!this.ready || !this.player) return;
    const q = this.preferredQuality || 'auto';
    try {
      if (q === 'auto') {
        this.player.setPlaybackQuality?.('default');
      } else {
        this.player.setPlaybackQuality?.(q);
        this.player.setPlaybackQualityRange?.(q, q);
      }
    } catch {}
  }

  setQuality(level) {
    if (!QUALITY_ORDER.includes(level)) return;
    this.preferredQuality = level;
    localStorage.setItem('matinee.quality', level);
    this.applyPreferredQuality();
    this.renderQualityMenu();
    setTimeout(() => this.refreshQualities(), 650);
  }

  renderQualityMenu() {
    const list = this.availableQualities.length > 0 ? this.availableQualities : DEFAULT_QUALITIES;
    const activeLabel = this.activeQuality && QUALITY_LABELS[this.activeQuality]
      ? QUALITY_LABELS[this.activeQuality]
      : '';

    const itemsHtml = list
      .map((q) => {
        const label = QUALITY_LABELS[q] || q;
        const badge = QUALITY_BADGES[q] || '';
        const isSelected = this.preferredQuality === q;
        const sub = q === 'auto' && activeLabel && activeLabel !== 'Auto' ? ` (${activeLabel})` : '';
        return `
          <button type="button" class="menu-opt quality-opt${isSelected ? ' active' : ''}" data-quality="${q}">
            <span>${label}${sub}</span>
            ${badge ? `<span class="q-badge">${badge}</span>` : ''}
          </button>
        `;
      })
      .join('');

    this.els.qualityPopover.innerHTML =
      `<div class="menu-head">Video quality</div>` +
      itemsHtml +
      `<div class="menu-note">YouTube may adjust based on screen &amp; speed</div>`;

    this.updateQualityUI();
  }

  updateQualityUI() {
    let label = 'Auto';
    if (this.preferredQuality !== 'auto' && QUALITY_LABELS[this.preferredQuality]) {
      label = QUALITY_LABELS[this.preferredQuality];
    } else if (this.activeQuality && QUALITY_LABELS[this.activeQuality] && this.activeQuality !== 'auto') {
      label = QUALITY_LABELS[this.activeQuality];
    }
    this.els.btnQuality.textContent = label;
    this.els.btnQuality.classList.toggle('active', this.preferredQuality !== 'auto');
  }

  revealControls() {
    this.els.frame.classList.remove('controls-hidden');
    if (this.controlsIdleTimer) clearTimeout(this.controlsIdleTimer);
    if (this.playback.playing && !this.isDraggingScrub && !this.hasOpenMenu()) {
      this.controlsIdleTimer = setTimeout(() => {
        if (this.playback.playing && !this.isDraggingScrub && !this.hasOpenMenu()) {
          this.els.frame.classList.add('controls-hidden');
        }
      }, 2800);
    }
  }

  updateUIStates() {
    const playing = this.playback.playing;
    this.els.btnPlay.innerHTML = playing ? icons.pause(18) : icons.play(18);
    this.els.btnPlay.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    if (!playing) {
      this.els.frame.classList.remove('controls-hidden');
    } else {
      this.revealControls();
    }
    this.updateSpeedUI();
    this.updateQualityUI();
    this.updateLoopIcon();
  }

  updateSpeedUI() {
    this.els.btnSpeed.textContent = `${this.playback.rate}×`;
    this.els.btnSpeed.classList.toggle('active', this.playback.rate !== 1);
    for (const opt of this.els.speedPopover.querySelectorAll('.speed-opt')) {
      opt.classList.toggle('active', Number(opt.dataset.rate) === this.playback.rate);
    }
  }

  updateLoopIcon() {
    const mode = this.playback.loop;
    const setLoop = (el) => {
      if (!el) return;
      if (mode === 'one') {
        el.innerHTML = icons.repeatOne(16);
        el.classList.add('active');
        el.title = 'Loop current video';
      } else if (mode === 'all') {
        el.innerHTML = icons.repeat(16);
        el.classList.add('active');
        el.title = 'Loop queue';
      } else {
        el.innerHTML = icons.repeat(16);
        el.classList.remove('active');
        el.title = 'Loop off';
      }
    };
    setLoop(this.els.btnLoop);
    setLoop(this.els.iosLoop);
  }

  updateVolumeIcon() {
    if (this.muted || this.volume === 0) this.els.btnMute.innerHTML = icons.mute(17);
    else if (this.volume < 50) this.els.btnMute.innerHTML = icons.volumeLow(17);
    else this.els.btnMute.innerHTML = icons.volume(17);
  }

  flash(content) {
    const el = this.els.centerFlash;
    el.innerHTML = content;
    el.classList.remove('show');
    // trigger reflow
    void el.offsetWidth;
    el.classList.add('show');
  }

  showActorPill(text) {
    const el = this.els.actorPill;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(this.actorPillTimer);
    this.actorPillTimer = setTimeout(() => {
      el.hidden = true;
    }, 2200);
  }
}
