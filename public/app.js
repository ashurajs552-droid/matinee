import { icons } from './icons.js?v=12';
import { SyncPlayer, formatTime, formatBytes } from './player.js?v=12';
import { VoiceChat } from './voice.js?v=12';

const NAME_KEY = 'matinee.name';
const RECENT_KEY = 'matinee.recentRooms';
const CLIENT_ID_KEY = 'matinee.clientId';

function getClientId() {
  try {
    let id = sessionStorage.getItem(CLIENT_ID_KEY);
    if (!id) {
      id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem(CLIENT_ID_KEY, id);
    }
    return id;
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

const state = {
  code: null,
  clientId: getClientId(),
  hasJoinedOnce: false,
  youId: null,
  hostId: null,
  settings: { hostOnly: false },
  video: null,
  queue: [],
  users: [],
  messages: [],
  activeTab: 'chat',
  unreadChat: false,
  ws: null,
  reconnectAttempt: 0,
  reconnectTimer: null,
  pingTimer: null,
  connected: false,
};

// --- DOM refs ---
const $ = (id) => document.getElementById(id);

const els = {
  landingView: $('landing-view'),
  roomView: $('room-view'),
  displayNameInput: $('display-name-input'),
  createRoomBtn: $('create-room-btn'),
  joinRoomForm: $('join-room-form'),
  joinRoomBtn: $('join-room-btn'),
  codeInputs: Array.from(document.querySelectorAll('.code-digit')),
  landingError: $('landing-error'),
  recentRooms: $('recent-rooms'),
  recentRoomsList: $('recent-rooms-list'),

  leaveHomeBtn: $('leave-home-btn'),
  topbar: $('topbar'),
  searchShell: $('search-shell'),
  searchIconSlot: $('search-icon-slot'),
  searchInput: $('yt-search-input'),
  searchClearBtn: $('search-clear-btn'),
  searchLocalBtn: $('search-local-btn'),
  localFileInput: $('local-file-input'),
  localSubInput: $('local-sub-input'),
  mobileSearchBtn: $('mobile-search-btn'),
  mobileSearchCancel: $('mobile-search-cancel'),
  searchDropdown: $('search-dropdown'),
  searchSuggestions: $('search-suggestions'),
  searchStatus: $('search-status'),
  searchResults: $('search-results'),

  copyCodeBtn: $('copy-code-btn'),
  copyCodeIcon: $('copy-code-icon'),
  topbarCode: $('topbar-code'),
  copyLinkBtn: $('copy-link-btn'),
  voiceTopbarBtn: $('voice-topbar-btn'),
  voiceStatusText: $('voice-status-text'),
  voiceMuteBtn: $('voice-mute-btn'),
  voiceToggleBtn: $('voice-toggle-btn'),
  avatarStackBtn: $('avatar-stack-btn'),
  settingsBtn: $('settings-btn'),
  settingsPopover: $('settings-popover'),
  popoverNameInput: $('popover-name-input'),
  popoverNameSave: $('popover-name-save'),
  hostOnlyRow: $('host-only-row'),
  hostOnlyToggle: $('host-only-toggle'),
  hostOnlySub: $('host-only-sub'),
  shortcutsBtn: $('shortcuts-btn'),
  leaveRoomBtn: $('leave-room-btn'),

  emptyCodeBtn: $('empty-code-btn'),
  emptyStarters: $('empty-starters'),
  emptyLocalBtn: $('empty-local-btn'),
  localPickBtn: $('local-pick-btn'),
  localSubBtn: $('local-sub-btn'),
  localSwapBtn: $('local-swap-btn'),
  uploadBar: $('upload-bar'),
  uploadBarText: $('upload-bar-text'),
  uploadFill: $('upload-fill'),
  uploadCancelBtn: $('upload-cancel-btn'),
  reactionsLayer: $('reactions-layer'),

  nowTitle: $('now-title'),
  nowChannel: $('now-channel'),
  nowDot: $('now-dot'),
  nowAddedBy: $('now-added-by'),
  nowLiveDot: $('now-live-dot'),
  nowYtLink: $('now-yt-link'),
  syncStatusBtn: $('sync-status-btn'),
  syncDot: $('sync-dot'),
  syncText: $('sync-text'),

  tabs: Array.from(document.querySelectorAll('.tab')),
  chatUnreadDot: $('chat-unread-dot'),
  queueCount: $('queue-count'),
  peopleCount: $('people-count'),
  chatMessages: $('chat-messages'),
  chatForm: $('chat-form'),
  chatInput: $('chat-input'),
  queueClearBtn: $('queue-clear-btn'),
  queueList: $('queue-list'),
  sidebarCode: $('sidebar-code'),
  sidebarCopyCode: $('sidebar-copy-code'),
  sidebarCopyLink: $('sidebar-copy-link'),
  peopleList: $('people-list'),

  shortcutsModal: $('shortcuts-modal'),
  shortcutsClose: $('shortcuts-close'),
  sheetBackdrop: $('sheet-backdrop'),
  toastRoot: $('toast-root'),
};

// Mount static icons
els.searchIconSlot.innerHTML = icons.search(15);
els.searchLocalBtn.innerHTML = icons.folder(15);
els.mobileSearchBtn.innerHTML = icons.search(16);
els.voiceTopbarBtn.innerHTML = icons.mic(15);
els.searchClearBtn.innerHTML = icons.x(14);
els.copyCodeIcon.innerHTML = icons.copy(13);
els.copyLinkBtn.innerHTML = icons.link(15);
els.settingsBtn.innerHTML = icons.settings(16);
els.shortcutsClose.innerHTML = icons.x(15);

// Keep --vvh synced to visualViewport so iOS Safari keyboard doesn't break layout
function syncViewportHeight() {
  const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  document.documentElement.style.setProperty('--vvh', `${Math.round(vh)}px`);
}
syncViewportHeight();
window.visualViewport?.addEventListener('resize', syncViewportHeight);
window.visualViewport?.addEventListener('scroll', () => {
  if (window.matchMedia('(max-width: 960px)').matches && document.activeElement?.tagName === 'INPUT') {
    window.scrollTo(0, 0);
  }
});
window.addEventListener('orientationchange', () => setTimeout(syncViewportHeight, 120));

// --- Sync Player instance ---
const player = new SyncPlayer({
  onPlay: (time) => sendWS({ type: 'playback:play', time }),
  onPause: (time) => sendWS({ type: 'playback:pause', time }),
  onSeek: (time, delta) => sendWS({ type: 'playback:seek', time, delta }),
  onRate: (rate) => sendWS({ type: 'playback:rate', rate }),
  onLoop: (loop) => sendWS({ type: 'playback:loop', loop }),
  onNext: () => sendWS({ type: 'playback:next' }),
  onPrev: () => sendWS({ type: 'playback:previous' }),
  onEnded: (seq) => sendWS({ type: 'playback:ended', seq }),
  onBuffering: (buffering) => sendWS({ type: 'playback:buffering', buffering }),
  onDuration: (videoId, duration) => sendWS({ type: 'playback:duration', videoId, duration }),
});

// --- WebRTC Voice Chat instance ---
let speakingIds = new Set();

function updateVoiceUI({ active, muted }) {
  els.voiceTopbarBtn.classList.toggle('active', active && !muted);
  els.voiceTopbarBtn.classList.toggle('muted', active && muted);
  els.voiceTopbarBtn.innerHTML = active && muted ? icons.micOff(15) : icons.mic(15);
  els.voiceTopbarBtn.title = !active
    ? 'Join voice chat'
    : muted
      ? 'Unmute mic (V)'
      : 'Mute mic (V)';

  els.voiceStatusText.textContent = !active
    ? 'Not connected'
    : muted
      ? 'Connected · Mic muted'
      : 'Connected · Mic live';
  els.voiceStatusText.classList.toggle('live', active && !muted);

  els.voiceMuteBtn.hidden = !active;
  els.voiceMuteBtn.textContent = muted ? 'Unmute' : 'Mute';
  els.voiceToggleBtn.textContent = active ? 'Leave' : 'Join voice';
  els.voiceToggleBtn.classList.toggle('btn-primary', !active);
  els.voiceToggleBtn.classList.toggle('btn-danger', active);
}

const voice = new VoiceChat({
  send: (payload) => sendWS(payload),
  onStateChange: updateVoiceUI,
  onSpeakingChange: (ids) => {
    speakingIds = ids;
    renderSpeakingRings();
  },
  onToast: (text, level) => toast(text, level),
});

els.voiceTopbarBtn.addEventListener('click', () => {
  if (!voice.active) voice.join();
  else voice.toggleMute();
});

els.voiceToggleBtn.addEventListener('click', () => {
  if (!voice.active) voice.join();
  else voice.leave(true);
});

els.voiceMuteBtn.addEventListener('click', () => voice.toggleMute());

function renderSpeakingRings() {
  document.querySelectorAll('[data-uid-avatar]').forEach((el) => {
    const uid = el.dataset.uidAvatar;
    const isSpeaking = speakingIds.has(uid) || (uid === state.youId && speakingIds.has('__self__'));
    el.classList.toggle('speaking', isSpeaking);
  });
}

window.addEventListener('beforeunload', () => voice.leave(false));

// --- Helpers ---
function formatCode(code) {
  if (!code || code.length !== 6) return '000 000';
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function initial(name) {
  return (String(name || '?').trim()[0] || '?').toUpperCase();
}

function toast(text, level = 'ok') {
  const el = document.createElement('div');
  el.className = `toast${level === 'error' ? ' error' : ''}`;
  el.textContent = text;
  els.toastRoot.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 180ms ease';
    setTimeout(() => el.remove(), 200);
  }, 2400);
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    toast(label);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast(label);
  }
}

function getInviteUrl(code = state.code) {
  return `${window.location.origin}/?room=${code}`;
}

function getSavedName() {
  return (localStorage.getItem(NAME_KEY) || '').trim();
}

function saveName(name) {
  const clean = String(name || '').trim().slice(0, 24);
  if (clean) localStorage.setItem(NAME_KEY, clean);
  return clean;
}

function getRecentRooms() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(list) ? list.filter((c) => /^\d{6}$/.test(c)).slice(0, 4) : [];
  } catch {
    return [];
  }
}

function pushRecentRoom(code) {
  const list = [code, ...getRecentRooms().filter((c) => c !== code)].slice(0, 4);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
}

function renderRecentRooms() {
  const list = getRecentRooms();
  if (list.length === 0) {
    els.recentRooms.hidden = true;
    return;
  }
  els.recentRooms.hidden = false;
  els.recentRoomsList.innerHTML = list
    .map(
      (c) => `<button type="button" class="recent-chip" data-code="${c}">${formatCode(c)}</button>`
    )
    .join('');
}

function showLandingError(msg, subtle = false) {
  els.landingError.textContent = msg || '';
  els.landingError.style.color = subtle ? 'var(--text-2)' : '';
  els.landingError.hidden = !msg;
}

// --- 6-digit Code Input UX ---
function getEnteredCode() {
  return els.codeInputs.map((i) => i.value.replace(/\D/g, '')).join('');
}

function fillCodeInputs(raw) {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 6);
  els.codeInputs.forEach((input, idx) => {
    input.value = digits[idx] || '';
    input.classList.toggle('filled', Boolean(digits[idx]));
  });
  els.joinRoomBtn.disabled = digits.length !== 6;
  showLandingError('');
}

els.codeInputs.forEach((input, idx) => {
  input.addEventListener('input', () => {
    const digit = input.value.replace(/\D/g, '').slice(-1);
    input.value = digit;
    input.classList.toggle('filled', Boolean(digit));
    if (digit && idx < 5) {
      els.codeInputs[idx + 1].focus();
    }
    els.joinRoomBtn.disabled = getEnteredCode().length !== 6;
    showLandingError('');
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Backspace' && !input.value && idx > 0) {
      els.codeInputs[idx - 1].focus();
      els.codeInputs[idx - 1].value = '';
      els.codeInputs[idx - 1].classList.remove('filled');
      els.joinRoomBtn.disabled = true;
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      els.codeInputs[idx - 1].focus();
    } else if (e.key === 'ArrowRight' && idx < 5) {
      els.codeInputs[idx + 1].focus();
    }
  });

  input.addEventListener('paste', (e) => {
    e.preventDefault();
    const pasted = (e.clipboardData || window.clipboardData).getData('text');
    // Also handle pasted full invite URLs like http://localhost:3000/?room=482913
    const match = pasted.match(/(\d{3}\s?[-–]?\s?\d{3})/);
    fillCodeInputs(match ? match[1] : pasted);
    const len = getEnteredCode().length;
    els.codeInputs[Math.min(5, len)].focus();
  });

  input.addEventListener('focus', () => input.select());
});

els.recentRoomsList.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-code]');
  if (!chip) return;
  fillCodeInputs(chip.dataset.code);
  tryJoinRoom(chip.dataset.code);
});

// --- Landing Actions ---
els.createRoomBtn.addEventListener('click', async () => {
  showLandingError('');
  const name = saveName(els.displayNameInput.value) || 'Host';
  els.createRoomBtn.disabled = true;
  els.createRoomBtn.textContent = 'Creating room...';
  try {
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    if (!res.ok) throw new Error('Failed to create room');
    const data = await res.json();
    enterRoom(data.code, name);
  } catch {
    showLandingError('Could not start a room right now. Please try again.');
  } finally {
    els.createRoomBtn.disabled = false;
    els.createRoomBtn.textContent = 'Start a new room';
  }
});

els.joinRoomForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = getEnteredCode();
  if (code.length !== 6) return;
  tryJoinRoom(code);
});

async function tryJoinRoom(code) {
  showLandingError('');
  const name = saveName(els.displayNameInput.value) || 'Guest';
  els.joinRoomBtn.disabled = true;
  try {
    const res = await fetch(`/api/rooms/${code}`, { cache: 'no-store' });
    if (!res.ok) {
      showLandingError('No active room found with that code.');
      els.joinRoomBtn.disabled = false;
      return;
    }
    enterRoom(code, name);
  } catch {
    showLandingError('Could not reach the server. Check your connection.');
    els.joinRoomBtn.disabled = false;
  }
}

// --- Room Entry / Exit ---
function enterRoom(code, name) {
  state.code = code;
  state.hasJoinedOnce = false;
  pushRecentRoom(code);
  window.history.replaceState({}, '', `/?room=${code}`);

  els.landingView.hidden = true;
  els.roomView.hidden = false;

  const formatted = formatCode(code);
  els.topbarCode.textContent = formatted;
  els.sidebarCode.textContent = formatted;
  els.emptyCodeBtn.textContent = formatted;
  els.popoverNameInput.value = name;
  document.title = `${formatted} · matinee`;

  connectWS(code, name);
}

function leaveRoom() {
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }
  if (state.pingTimer) {
    clearInterval(state.pingTimer);
    state.pingTimer = null;
  }
  if (state.ws) {
    const old = state.ws;
    state.ws = null;
    old.onclose = null;
    old.close();
  }
  voice.leave(false);
  state.code = null;
  state.hasJoinedOnce = false;
  state.connected = false;
  state.video = null;
  state.queue = [];
  state.users = [];
  state.messages = [];
  player.applySnapshot(null, { playing: false, time: 0, rate: 1, loop: 'off', updatedAt: Date.now(), seq: 0 });
  els.settingsPopover.hidden = true;
  els.searchDropdown.hidden = true;
  els.roomView.hidden = true;
  els.landingView.hidden = false;
  els.joinRoomBtn.disabled = getEnteredCode().length !== 6;
  window.history.replaceState({}, '', '/');
  document.title = 'matinee — watch together';
  renderRecentRooms();
}

els.leaveHomeBtn.addEventListener('click', leaveRoom);
els.leaveRoomBtn.addEventListener('click', leaveRoom);

// --- WebSocket Connection & Sync ---
function wsUrl() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

function sendWS(payload) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(payload));
    return true;
  }
  return false;
}

function updateSyncIndicator(mode, text) {
  els.syncDot.className = `sync-dot${mode ? ` ${mode}` : ''}`;
  els.syncText.textContent = text;
}

function buildRoomJoinPayload(code, name) {
  const payload = {
    type: 'room:join',
    code,
    name,
    clientId: state.clientId,
  };
  if (state.hasJoinedOnce) {
    payload.recreate = true;
    payload.restore = {
      settings: state.settings,
      video: state.video,
      queue: state.queue,
      playback: {
        playing: player.playback.playing,
        time: player.getTargetTime(),
        rate: player.playback.rate,
        loop: player.playback.loop,
      },
    };
  }
  return payload;
}

function connectWS(code, name) {
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }
  if (state.ws) {
    const old = state.ws;
    state.ws = null;
    old.onclose = null;
    old.onerror = null;
    try {
      old.close();
    } catch {}
  }
  updateSyncIndicator('warn', 'Connecting');

  const ws = new WebSocket(wsUrl());
  state.ws = ws;

  ws.onopen = () => {
    if (state.ws !== ws || !state.code) return;
    state.connected = true;
    state.reconnectAttempt = 0;
    sendWS({ type: 'sync:ping', t0: Date.now() });
    sendWS(buildRoomJoinPayload(state.code, getSavedName() || name));

    if (state.pingTimer) clearInterval(state.pingTimer);
    state.pingTimer = setInterval(() => {
      if (state.ws && state.ws.readyState === WebSocket.OPEN) {
        sendWS({ type: 'sync:ping', t0: Date.now() });
      }
    }, 12000);
  };

  ws.onmessage = (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    handleServerMessage(msg);
  };

  ws.onclose = () => {
    if (state.ws !== ws) return;
    state.connected = false;
    if (state.pingTimer) {
      clearInterval(state.pingTimer);
      state.pingTimer = null;
    }
    if (!state.code) return;
    updateSyncIndicator('warn', 'Reconnecting');
    const delay = Math.min(5000, 450 * Math.pow(1.5, state.reconnectAttempt++));
    state.reconnectTimer = setTimeout(() => {
      if (state.code) connectWS(state.code, getSavedName() || name);
    }, delay);
  };

  ws.onerror = () => {
    if (state.ws !== ws) return;
    updateSyncIndicator('warn', 'Reconnecting');
  };
}

// Instant recovery when mobile Safari/Chrome wakes from background or regains network
function recoverConnection() {
  if (!state.code) return;
  const open = state.ws && state.ws.readyState === WebSocket.OPEN;
  const connecting = state.ws && state.ws.readyState === WebSocket.CONNECTING;
  if (!open && !connecting) {
    state.reconnectAttempt = 0;
    connectWS(state.code, getSavedName() || 'Guest');
  } else if (open) {
    sendWS({ type: 'sync:ping', t0: Date.now() });
    sendWS({ type: 'playback:sync-request' });
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') recoverConnection();
});
window.addEventListener('online', recoverConnection);
window.addEventListener('pageshow', recoverConnection);

function handleServerMessage(msg) {
  switch (msg.type) {
    case 'sys:keepalive': {
      // Server-sent JSON keepalive keeps reverse proxies from idling out mobile sockets
      break;
    }

    case 'room:rejoin-needed': {
      if (state.code) {
        sendWS(buildRoomJoinPayload(state.code, getSavedName() || 'Guest'));
      }
      break;
    }

    case 'sync:pong': {
      const rtt = player.recordClockSample(msg.t0, msg.serverTime);
      const label = rtt < 150 ? `Synced · ${rtt}ms` : `${rtt}ms`;
      updateSyncIndicator(rtt < 250 ? 'ok' : 'warn', label);
      break;
    }

    case 'room:error': {
      // Only return to landing if the user had NOT already joined this room
      if (!state.hasJoinedOnce) {
        leaveRoom();
        showLandingError(msg.text || 'Could not join room');
      } else {
        sendWS({ ...buildRoomJoinPayload(state.code, getSavedName() || 'Guest'), recreate: true });
      }
      break;
    }

    case 'room:snapshot': {
      const s = msg.snapshot;
      state.hasJoinedOnce = true;
      state.youId = s.youId;
      state.hostId = s.hostId;
      state.settings = s.settings;
      state.video = s.video;
      state.queue = s.queue || [];
      state.users = s.users || [];
      state.messages = s.messages || [];

      if (s.serverTime) player.recordClockSample(Date.now() - 10, s.serverTime);
      renderNowPlaying();
      renderUsers();
      renderQueue();
      renderMessages(true);
      updateSettingsUI();
      player.applySnapshot(state.video, s.playback);

      // Re-register voice presence after reconnect if the user's mic was already active
      if (voice.active) {
        sendWS({ type: 'voice:join', muted: voice.muted });
      }
      break;
    }

    case 'room:users': {
      state.users = msg.users || [];
      state.hostId = msg.hostId;
      renderUsers();
      updateSettingsUI();
      break;
    }

    case 'room:settings': {
      state.settings = msg.settings;
      updateSettingsUI();
      break;
    }

    case 'video:state': {
      state.video = msg.video;
      state.queue = msg.queue || [];
      renderNowPlaying();
      renderQueue();
      player.applySnapshot(state.video, msg.playback);
      if (msg.actor && msg.reason === 'load') {
        player.showActorPill(`${msg.actor.name} started a video`);
      }
      break;
    }

    case 'video:meta': {
      if (state.video && msg.video?.id === state.video.id) {
        state.video = msg.video;
        renderNowPlaying();
        if (msg.video.subtitleUrl) {
          player.applySubtitleUrl(msg.video.subtitleUrl, msg.video.subtitleName || 'Subtitles');
        }
      }
      break;
    }

    case 'playback:state': {
      player.applyPlayback(msg.playback, msg.reason || '', msg.actor || null);
      break;
    }

    case 'queue:state': {
      state.queue = msg.queue || [];
      renderQueue();
      break;
    }

    case 'chat:message': {
      state.messages.push(msg.message);
      if (state.messages.length > 150) state.messages.shift();
      appendMessage(msg.message);
      if (state.activeTab !== 'chat' && msg.message.kind === 'chat') {
        state.unreadChat = true;
        els.chatUnreadDot.hidden = false;
      }
      break;
    }

    case 'reaction:show': {
      spawnReaction(msg.emoji);
      break;
    }

    case 'voice:peer-joined': {
      voice.handlePeerJoined(msg.peerId);
      break;
    }

    case 'voice:peer-left': {
      voice.handlePeerLeft(msg.peerId);
      break;
    }

    case 'voice:signal': {
      voice.handleSignal(msg.fromId, msg.signal);
      break;
    }

    case 'toast': {
      toast(msg.text, msg.level === 'error' ? 'error' : 'ok');
      break;
    }

    default:
      break;
  }
}

// --- Local Device Video & Subtitles (auto-shared to room via HTTP Range streaming) ---
let localPickMode = 'broadcast'; // 'broadcast' | 'match'
let activeUploadXhr = null;

function openLocalFilePicker(mode = 'broadcast') {
  localPickMode = mode;
  els.localFileInput.value = '';
  els.localFileInput.click();
}

function hideUploadBar() {
  activeUploadXhr = null;
  if (els.uploadBar) els.uploadBar.hidden = true;
  if (els.uploadFill) els.uploadFill.style.width = '0%';
}

function uploadVideoToRoom(file, localId) {
  if (!state.code) return;
  if (activeUploadXhr) {
    try {
      activeUploadXhr.abort();
    } catch {}
  }

  const xhr = new XMLHttpRequest();
  activeUploadXhr = xhr;
  const url = `/api/rooms/${encodeURIComponent(state.code)}/upload?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type || 'video/mp4')}`;

  els.uploadBar.hidden = false;
  els.uploadFill.style.width = '0%';
  els.uploadBarText.textContent = `Sharing "${file.name}" to room… 0%`;

  xhr.upload.onprogress = (e) => {
    if (!e.lengthComputable || activeUploadXhr !== xhr) return;
    const pct = Math.min(99, Math.round((e.loaded / e.total) * 100));
    els.uploadFill.style.width = `${pct}%`;
    els.uploadBarText.textContent = `Sharing "${file.name}"… ${pct}% (${formatBytes(e.loaded)} / ${formatBytes(e.total)})`;
  };

  xhr.onload = () => {
    if (activeUploadXhr !== xhr) return;
    hideUploadBar();
    if (xhr.status >= 200 && xhr.status < 300) {
      try {
        const data = JSON.parse(xhr.responseText);
        const sharedVideo = {
          source: 'shared',
          id: data.id,
          localId,
          streamUrl: data.url,
          title: file.name,
          fileName: data.fileName || file.name,
          fileSize: data.size || file.size,
          channel: 'Shared from device',
          duration: state.video?.duration || '',
          durationSec: player.getDuration() || state.video?.durationSec || 0,
          thumbnail: '',
          isLive: false,
        };
        // Promote seamlessly without reloading the uploader's local player
        const currentTime = player.safeCurrentTime();
        const wasPlaying = player.playback.playing;
        sendWS({ type: 'video:load', video: sharedVideo, autoplay: wasPlaying });
        if (currentTime > 1) {
          setTimeout(() => sendWS({ type: 'playback:seek', time: currentTime, playing: wasPlaying }), 120);
        }
        toast('Video ready — everyone in the room can watch now');
      } catch {}
    } else {
      let msg = 'Could not upload video — others can pick the same file locally';
      try {
        const errData = JSON.parse(xhr.responseText);
        if (errData?.error) msg = `${errData.error} — others can pick the same file locally`;
      } catch {}
      toast(msg, 'error');
    }
  };

  xhr.onerror = () => {
    if (activeUploadXhr !== xhr) return;
    hideUploadBar();
    toast('Upload failed — others can pick the same file locally', 'error');
  };

  xhr.onabort = () => {
    if (activeUploadXhr === xhr) hideUploadBar();
  };

  xhr.open('POST', url, true);
  xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');
  xhr.send(file);
}

els.uploadCancelBtn?.addEventListener('click', () => {
  if (activeUploadXhr) {
    activeUploadXhr.abort();
    toast('Upload cancelled — playing locally');
  }
});

async function uploadAndApplySubtitle(file) {
  await player.loadSubtitleFile(file);
  if (state.code && (state.video?.source === 'shared' || state.video?.source === 'local')) {
    try {
      const text = await file.text();
      await fetch(`/api/rooms/${encodeURIComponent(state.code)}/subtitle?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: text,
      });
      toast(`Shared subtitles: ${file.name}`);
      return;
    } catch {}
  }
  toast(`Subtitles loaded: ${file.name}`);
}

function handleSelectedVideoFile(file) {
  if (!file) return;
  if (localPickMode === 'match' && state.video?.source === 'local') {
    player.attachLocalFile(file);
    toast(`Loaded "${file.name}"`);
    return;
  }
  const reg = player.registerLocalFile(file);
  const video = {
    source: 'local',
    id: reg.id,
    title: file.name,
    fileName: file.name,
    fileSize: file.size,
    channel: 'Local file',
    duration: '',
    durationSec: 0,
    thumbnail: '',
    isLive: false,
  };
  // Start playing immediately on uploader's device while streaming upload runs in background
  sendWS({ type: 'video:load', video, autoplay: true });
  closeMobileSearch();
  uploadVideoToRoom(file, reg.id);
}

els.searchLocalBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  openLocalFilePicker('broadcast');
});
els.emptyLocalBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  openLocalFilePicker('broadcast');
});
els.localPickBtn.addEventListener('click', () => openLocalFilePicker('match'));
els.localSwapBtn.addEventListener('click', () => openLocalFilePicker('broadcast'));
els.localSubBtn.addEventListener('click', () => {
  els.localSubInput.value = '';
  els.localSubInput.click();
});

els.localFileInput.addEventListener('change', () => {
  const file = els.localFileInput.files?.[0];
  if (file) handleSelectedVideoFile(file);
});

els.localSubInput.addEventListener('change', async () => {
  const file = els.localSubInput.files?.[0];
  if (!file) return;
  await uploadAndApplySubtitle(file);
});

// Drag & drop local video or subtitle directly onto the player
const frameEl = document.getElementById('player-frame');
if (frameEl) {
  frameEl.addEventListener('dragover', (e) => {
    if (!state.code) return;
    e.preventDefault();
    frameEl.classList.add('drag-over');
  });
  frameEl.addEventListener('dragleave', () => frameEl.classList.remove('drag-over'));
  frameEl.addEventListener('drop', async (e) => {
    e.preventDefault();
    frameEl.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (/\.(srt|vtt)$/i.test(file.name)) {
      await uploadAndApplySubtitle(file);
    } else if (file.type.startsWith('video/') || /\.(mp4|mkv|webm|mov|m4v)$/i.test(file.name)) {
      localPickMode = state.video?.source === 'local' && !player.localHasFile ? 'match' : 'broadcast';
      handleSelectedVideoFile(file);
    }
  });
}

// --- Rendering ---
function renderNowPlaying() {
  const v = state.video;
  if (!v) {
    els.nowTitle.textContent = 'Ready when you are';
    els.nowChannel.textContent = 'Search YouTube or play a video from your device';
    els.nowDot.hidden = true;
    els.nowAddedBy.hidden = true;
    els.nowLiveDot.hidden = true;
    els.nowYtLink.hidden = true;
    els.localSubBtn.hidden = true;
    els.localSwapBtn.hidden = true;
    return;
  }

  const isFile = v.source === 'local' || v.source === 'shared';
  els.nowTitle.textContent = v.title;
  els.nowChannel.textContent = isFile
    ? `${v.source === 'shared' ? 'Shared video' : 'Local file'}${v.fileSize ? ` · ${formatBytes(v.fileSize)}` : ''}`
    : v.channel || 'YouTube';
  if (v.addedBy) {
    els.nowDot.hidden = false;
    els.nowAddedBy.hidden = false;
    els.nowAddedBy.textContent = `queued by ${v.addedBy}`;
  } else {
    els.nowDot.hidden = true;
    els.nowAddedBy.hidden = true;
  }
  els.nowLiveDot.hidden = false;
  if (isFile) {
    els.nowYtLink.hidden = true;
    els.localSubBtn.hidden = false;
    els.localSwapBtn.hidden = false;
  } else {
    els.nowYtLink.hidden = false;
    els.nowYtLink.href = `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`;
    els.localSubBtn.hidden = true;
    els.localSwapBtn.hidden = true;
  }
}

function renderUsers() {
  els.peopleCount.textContent = String(state.users.length);

  // Topbar avatar stack
  const shown = state.users.slice(0, 4);
  const extra = state.users.length - shown.length;
  els.avatarStackBtn.innerHTML =
    shown
      .map(
        (u) =>
          `<span class="avatar-dot" data-uid-avatar="${escapeHtml(u.id)}" style="background:${escapeHtml(u.color)}" title="${escapeHtml(u.name)}">${escapeHtml(initial(u.name))}</span>`
      )
      .join('') +
    (extra > 0 ? `<span class="avatar-dot avatar-extra">+${extra}</span>` : '');

  // People tab list
  els.peopleList.innerHTML = state.users
    .map((u) => {
      const isYou = u.id === state.youId;
      const showVol = u.inVoice && !isYou && voice.active;
      const volPct = Math.round(voice.getPeerVolume(u.id) * 100);
      return `
        <div class="person-row">
          <div class="person-main">
            <span class="person-avatar" data-uid-avatar="${escapeHtml(u.id)}" style="background:${escapeHtml(u.color)}">${escapeHtml(initial(u.name))}</span>
            <span class="person-name">${escapeHtml(u.name)}${isYou ? '<span class="person-you">(you)</span>' : ''}</span>
          </div>
          <div class="person-badges">
            ${u.inVoice ? `<span class="person-voice-pill${u.muted ? ' muted' : ''}">${u.muted ? 'Muted' : 'Voice'}</span>` : ''}
            ${u.buffering ? '<span class="person-buffering">Buffering</span>' : ''}
            ${u.isHost ? '<span class="person-role">Host</span>' : ''}
          </div>
          ${showVol ? `<div class="peer-vol-row"><span>Vol</span><input type="range" min="0" max="100" value="${volPct}" class="peer-vol-slider" data-peer-vol="${escapeHtml(u.id)}" aria-label="Volume for ${escapeHtml(u.name)}" /></div>` : ''}
        </div>
      `;
    })
    .join('');

  renderSpeakingRings();
}

els.peopleList.addEventListener('input', (e) => {
  const slider = e.target.closest('[data-peer-vol]');
  if (!slider) return;
  voice.setPeerVolume(slider.dataset.peerVol, Number(slider.value) / 100);
});

function updateSettingsUI() {
  const isHost = state.youId && state.hostId === state.youId;
  els.hostOnlyToggle.checked = Boolean(state.settings.hostOnly);
  els.hostOnlyToggle.disabled = !isHost;
  els.hostOnlyRow.classList.toggle('disabled', !isHost);
  els.hostOnlySub.textContent = state.settings.hostOnly
    ? isHost
      ? 'Only you can control playback'
      : 'Locked by the host'
    : 'Everyone can control playback';
}

function renderQueue() {
  els.queueCount.textContent = String(state.queue.length);
  els.queueClearBtn.hidden = state.queue.length === 0;

  if (state.queue.length === 0) {
    els.queueList.innerHTML =
      '<div class="queue-empty">Queue is empty.<br/>Search YouTube above to add videos.</div>';
    return;
  }

  els.queueList.innerHTML = state.queue
    .map(
      (item, idx) => `
      <div class="queue-item" data-qid="${escapeHtml(item.queueId)}">
        <div class="queue-thumb${item.source === 'local' || item.source === 'shared' ? ' queue-local-thumb' : ''}" data-action="play">
          ${item.source === 'local' || item.source === 'shared' ? icons.folder(18) : `<img src="${escapeHtml(item.thumbnail)}" alt="" loading="lazy" />`}
          ${item.duration ? `<span class="thumb-dur${item.isLive ? ' live' : ''}">${escapeHtml(item.duration)}</span>` : ''}
        </div>
        <div class="queue-meta">
          <div class="queue-title" data-action="play">${escapeHtml(item.title)}</div>
          <div class="queue-sub">${escapeHtml(item.channel)}${item.addedBy ? ` · ${escapeHtml(item.addedBy)}` : ''}</div>
          <div class="queue-actions">
            <button type="button" class="q-btn q-btn-play" data-action="play">Play</button>
            <button type="button" class="q-btn" data-action="up" title="Move up" ${idx === 0 ? 'disabled' : ''}>${icons.up(13)}</button>
            <button type="button" class="q-btn" data-action="down" title="Move down" ${idx === state.queue.length - 1 ? 'disabled' : ''}>${icons.down(13)}</button>
            <button type="button" class="q-btn" data-action="remove" title="Remove">${icons.trash(12)}</button>
          </div>
        </div>
      </div>
    `
    )
    .join('');
}

els.queueList.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const row = btn.closest('.queue-item');
  if (!row) return;
  const queueId = row.dataset.qid;
  const action = btn.dataset.action;

  if (action === 'play') sendWS({ type: 'queue:play', queueId });
  else if (action === 'up') sendWS({ type: 'queue:move', queueId, direction: 'up' });
  else if (action === 'down') sendWS({ type: 'queue:move', queueId, direction: 'down' });
  else if (action === 'remove') sendWS({ type: 'queue:remove', queueId });
});

els.queueClearBtn.addEventListener('click', () => {
  sendWS({ type: 'queue:clear' });
});

function renderMessages(scrollToBottom = false) {
  els.chatMessages.innerHTML = '';
  for (const m of state.messages) appendMessage(m, false);
  if (scrollToBottom) {
    els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
  }
}

function appendMessage(m, autoScroll = true) {
  const el = document.createElement('div');
  if (m.kind === 'system') {
    el.className = 'chat-sys';
    el.textContent = m.text;
  } else {
    el.className = 'chat-msg';
    const timeBadge =
      m.videoTime !== null && m.videoTime !== undefined
        ? `<span class="chat-time chat-time-seek" data-seek="${m.videoTime}" title="Jump room to ${formatTime(m.videoTime)}">${formatTime(m.videoTime)}</span>`
        : '';
    el.innerHTML = `
      <span class="chat-avatar" style="background:${escapeHtml(m.color || '#d96b43')}">${escapeHtml(initial(m.userName))}</span>
      <div>
        <div class="chat-msg-head">
          <span class="chat-author">${escapeHtml(m.userName)}</span>
          ${timeBadge}
        </div>
        <div class="chat-text">${escapeHtml(m.text)}</div>
      </div>
    `;
  }
  const nearBottom =
    els.chatMessages.scrollHeight - els.chatMessages.scrollTop - els.chatMessages.clientHeight < 90;
  els.chatMessages.appendChild(el);
  if (autoScroll && nearBottom) {
    els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
  }
}

els.chatMessages.addEventListener('click', (e) => {
  const seekEl = e.target.closest('[data-seek]');
  if (!seekEl) return;
  const sec = Number(seekEl.dataset.seek);
  if (Number.isFinite(sec)) sendWS({ type: 'playback:seek', time: sec });
});

els.chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = els.chatInput.value.trim();
  if (!text) return;
  sendWS({ type: 'chat:send', text });
  els.chatInput.value = '';
});

// Floating reactions
function spawnReaction(emoji) {
  const el = document.createElement('div');
  el.className = 'float-reaction';
  el.textContent = emoji;
  const offset = 12 + Math.random() * 76;
  el.style.right = `${offset}px`;
  els.reactionsLayer.appendChild(el);
  setTimeout(() => el.remove(), 2200);
}

document.querySelectorAll('.react-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    sendWS({ type: 'reaction:send', emoji: btn.dataset.emoji });
  });
});

// Tabs
function switchTab(name) {
  state.activeTab = name;
  for (const tab of els.tabs) {
    const active = tab.dataset.tab === name;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  $('panel-chat').hidden = name !== 'chat';
  $('panel-queue').hidden = name !== 'queue';
  $('panel-people').hidden = name !== 'people';
  if (name === 'chat') {
    state.unreadChat = false;
    els.chatUnreadDot.hidden = true;
    els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
  }
}

els.tabs.forEach((tab) => {
  tab.addEventListener('click', () => switchTab(tab.dataset.tab));
});

els.avatarStackBtn.addEventListener('click', () => switchTab('people'));

// Invite copy buttons
const copyCode = () => state.code && copyText(state.code, `Copied code ${formatCode(state.code)}`);
const copyLink = () => state.code && copyText(getInviteUrl(), 'Copied invite link');

els.copyCodeBtn.addEventListener('click', copyCode);
els.emptyCodeBtn.addEventListener('click', copyCode);
els.sidebarCopyCode.addEventListener('click', copyCode);
els.copyLinkBtn.addEventListener('click', copyLink);
els.sidebarCopyLink.addEventListener('click', copyLink);

els.syncStatusBtn.addEventListener('click', () => {
  sendWS({ type: 'sync:ping', t0: Date.now() });
  sendWS({ type: 'playback:sync-request' });
  toast('Synced with room');
});

function isMobileTopbar() {
  return window.matchMedia('(max-width: 720px)').matches;
}

function openSettings() {
  closeMobileSearch();
  player.closeMenus();
  els.settingsPopover.hidden = false;
  els.topbar.classList.add('settings-open');
  if (isMobileTopbar() && els.sheetBackdrop) els.sheetBackdrop.hidden = false;
  const me = state.users.find((u) => u.id === state.youId);
  if (me) els.popoverNameInput.value = me.name;
}

function closeSettings() {
  els.settingsPopover.hidden = true;
  els.topbar.classList.remove('settings-open');
  if (els.sheetBackdrop && !player.hasOpenMenu()) els.sheetBackdrop.hidden = true;
}

function openMobileSearch() {
  closeSettings();
  player.closeMenus();
  els.topbar.classList.add('search-open');
  requestAnimationFrame(() => els.searchInput.focus());
}

function closeMobileSearch() {
  els.topbar.classList.remove('search-open');
  closeSearchDropdown();
}

// Settings popover
els.settingsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (els.settingsPopover.hidden) openSettings();
  else closeSettings();
});

els.sheetBackdrop?.addEventListener('click', () => {
  closeSettings();
  player.closeMenus();
});

els.mobileSearchBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  openMobileSearch();
});

els.mobileSearchCancel.addEventListener('click', () => {
  els.searchInput.blur();
  closeMobileSearch();
});

els.popoverNameSave.addEventListener('click', () => {
  const next = saveName(els.popoverNameInput.value);
  if (!next) return;
  sendWS({ type: 'room:rename', name: next });
  closeSettings();
});

els.popoverNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    els.popoverNameSave.click();
  }
});

els.hostOnlyToggle.addEventListener('change', () => {
  sendWS({ type: 'room:settings', hostOnly: els.hostOnlyToggle.checked });
});

els.shortcutsBtn.addEventListener('click', () => {
  closeSettings();
  els.shortcutsModal.hidden = false;
});

els.shortcutsClose.addEventListener('click', () => {
  els.shortcutsModal.hidden = true;
});

els.shortcutsModal.addEventListener('click', (e) => {
  if (e.target === els.shortcutsModal) els.shortcutsModal.hidden = true;
});

// --- Real-Time YouTube Search & Autocomplete ---
let searchDebounce = null;
let suggestDebounce = null;
let searchAbort = null;
let suggestAbort = null;
let currentResults = [];
let activeResultIdx = -1;

function openSearchDropdown() {
  if (els.searchInput.value.trim().length > 0 || currentResults.length > 0) {
    els.searchDropdown.hidden = false;
  }
}

function closeSearchDropdown() {
  els.searchDropdown.hidden = true;
  activeResultIdx = -1;
}

function setSearchStatus(text) {
  els.searchStatus.textContent = text || '';
  els.searchStatus.hidden = !text;
}

function renderSuggestions(list) {
  if (!list || list.length === 0) {
    els.searchSuggestions.hidden = true;
    els.searchSuggestions.innerHTML = '';
    return;
  }
  els.searchSuggestions.hidden = false;
  els.searchSuggestions.innerHTML = list
    .map(
      (s) =>
        `<button type="button" class="suggestion-chip" data-suggest="${escapeHtml(s)}">${escapeHtml(s)}</button>`
    )
    .join('');
}

function renderSearchResults(results) {
  currentResults = results || [];
  activeResultIdx = -1;
  els.searchResults.innerHTML = currentResults
    .map((v, idx) => {
      const subParts = [v.channel, v.views ? `${v.views} views` : '', v.published].filter(Boolean);
      return `
        <div class="search-row" data-idx="${idx}">
          <div class="search-thumb" data-action="play">
            <img src="${escapeHtml(v.thumbnail)}" alt="" loading="lazy" />
            ${v.duration ? `<span class="thumb-dur${v.isLive ? ' live' : ''}">${escapeHtml(v.duration)}</span>` : ''}
          </div>
          <div class="search-meta" data-action="play">
            <div class="search-title">${escapeHtml(v.title)}</div>
            <div class="search-sub">${escapeHtml(subParts.join(' · '))}</div>
          </div>
          <div class="search-row-actions">
            <button type="button" class="row-btn" data-action="queue" title="Add to queue">${icons.plus(13)} Queue</button>
            <button type="button" class="row-btn row-btn-play" data-action="play">${icons.play(11)} Play</button>
          </div>
        </div>
      `;
    })
    .join('');
}

async function runSuggestions(query) {
  if (suggestAbort) suggestAbort.abort();
  if (query.length < 2) {
    renderSuggestions([]);
    return;
  }
  suggestAbort = new AbortController();
  try {
    const res = await fetch(`/api/suggest?q=${encodeURIComponent(query)}`, {
      signal: suggestAbort.signal,
    });
    if (!res.ok) return;
    const data = await res.json();
    renderSuggestions(data.suggestions || []);
  } catch {}
}

async function runSearch(query) {
  if (searchAbort) searchAbort.abort();
  const clean = query.trim();
  if (!clean) {
    renderSearchResults([]);
    renderSuggestions([]);
    setSearchStatus('');
    closeSearchDropdown();
    return;
  }

  searchAbort = new AbortController();
  els.searchDropdown.hidden = false;
  if (currentResults.length === 0) setSearchStatus('Searching YouTube...');

  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(clean)}`, {
      signal: searchAbort.signal,
    });
    if (!res.ok) throw new Error('Search failed');
    const data = await res.json();
    const results = data.results || [];
    if (results.length === 0) {
      renderSearchResults([]);
      setSearchStatus(`No results for "${clean}"`);
    } else {
      setSearchStatus(data.isDirectUrl ? 'Direct YouTube video detected' : '');
      renderSearchResults(results);
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
    setSearchStatus('Could not load YouTube results right now.');
  }
}

els.searchInput.addEventListener('input', () => {
  const q = els.searchInput.value;
  els.searchClearBtn.hidden = !q;

  clearTimeout(suggestDebounce);
  clearTimeout(searchDebounce);

  if (!q.trim()) {
    renderSearchResults([]);
    renderSuggestions([]);
    setSearchStatus('');
    closeSearchDropdown();
    return;
  }

  els.searchDropdown.hidden = false;
  suggestDebounce = setTimeout(() => runSuggestions(q.trim()), 140);
  searchDebounce = setTimeout(() => runSearch(q), 320);
});

els.searchInput.addEventListener('focus', () => {
  openSearchDropdown();
});

els.searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeSearchDropdown();
    els.searchInput.blur();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (activeResultIdx >= 0 && currentResults[activeResultIdx]) {
      playSearchResult(currentResults[activeResultIdx]);
    } else {
      clearTimeout(searchDebounce);
      runSearch(els.searchInput.value);
    }
  } else if (e.key === 'ArrowDown' && currentResults.length > 0) {
    e.preventDefault();
    activeResultIdx = (activeResultIdx + 1) % currentResults.length;
    highlightActiveResult();
  } else if (e.key === 'ArrowUp' && currentResults.length > 0) {
    e.preventDefault();
    activeResultIdx = (activeResultIdx - 1 + currentResults.length) % currentResults.length;
    highlightActiveResult();
  }
});

function highlightActiveResult() {
  els.searchResults.querySelectorAll('.search-row').forEach((row, i) => {
    row.classList.toggle('active', i === activeResultIdx);
    if (i === activeResultIdx) row.scrollIntoView({ block: 'nearest' });
  });
}

function playSearchResult(video) {
  sendWS({ type: 'video:load', video, autoplay: true });
  closeMobileSearch();
  els.searchInput.blur();
}

els.searchClearBtn.addEventListener('click', () => {
  els.searchInput.value = '';
  els.searchClearBtn.hidden = true;
  renderSearchResults([]);
  renderSuggestions([]);
  setSearchStatus('');
  closeSearchDropdown();
  els.searchInput.focus();
});

els.searchSuggestions.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-suggest]');
  if (!chip) return;
  const q = chip.dataset.suggest;
  els.searchInput.value = q;
  els.searchClearBtn.hidden = false;
  runSearch(q);
});

els.searchResults.addEventListener('click', (e) => {
  const actionEl = e.target.closest('[data-action]');
  if (!actionEl) return;
  const row = actionEl.closest('.search-row');
  if (!row) return;
  const video = currentResults[Number(row.dataset.idx)];
  if (!video) return;

  if (actionEl.dataset.action === 'queue') {
    sendWS({ type: 'queue:add', video });
  } else {
    playSearchResult(video);
  }
});

// Starter chips on empty stage
els.emptyStarters.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-q]');
  if (!chip) return;
  const q = chip.dataset.q;
  els.searchInput.value = q;
  els.searchClearBtn.hidden = false;
  if (isMobileTopbar()) openMobileSearch();
  else els.searchInput.focus();
  runSearch(q);
});

// Outside click closes popovers & search dropdown
document.addEventListener('click', (e) => {
  if (!e.target.closest('#search-shell') && !e.target.closest('#mobile-search-btn')) {
    closeSearchDropdown();
  }
  if (!e.target.closest('.settings-wrap')) {
    closeSettings();
  }
});

// --- Global Keyboard Shortcuts ---
document.addEventListener('keydown', (e) => {
  if (!state.code) return;
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea' || e.target.isContentEditable;

  if (e.key === 'Escape') {
    els.shortcutsModal.hidden = true;
    closeSettings();
    player.closeMenus();
    player.exitPseudoFullscreen();
    closeMobileSearch();
    return;
  }

  if (typing) return;

  if (e.key === '/') {
    e.preventDefault();
    els.searchInput.focus();
    els.searchInput.select();
  } else if (e.key === '?') {
    e.preventDefault();
    els.shortcutsModal.hidden = !els.shortcutsModal.hidden;
  } else if (e.key === ' ' || e.key.toLowerCase() === 'k') {
    if (state.video) {
      e.preventDefault();
      player.togglePlay();
    }
  } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
    if (state.video) {
      e.preventDefault();
      player.skipBy(-10);
    }
  } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
    if (state.video) {
      e.preventDefault();
      player.skipBy(10);
    }
  } else if (e.key.toLowerCase() === 'm') {
    player.toggleMute();
  } else if (e.key.toLowerCase() === 'v') {
    if (voice.active) voice.toggleMute();
  } else if (e.key.toLowerCase() === 'f') {
    if (state.video) player.toggleFullscreen();
  } else if (e.key.toLowerCase() === 't') {
    player.toggleTheater();
  } else if (e.key.toLowerCase() === 'n') {
    if (state.queue.length > 0) sendWS({ type: 'playback:next' });
  }
});

// --- Bootstrap ---
(function init() {
  const savedName = getSavedName();
  if (savedName) els.displayNameInput.value = savedName;
  renderRecentRooms();

  // Check URL for ?room=482913 or /482913 or /room/482913
  const params = new URLSearchParams(window.location.search);
  const pathMatch = window.location.pathname.match(/^\/(?:room\/)?(\d{6})\/?$/);
  const urlCode = (params.get('room') || pathMatch?.[1] || '').replace(/\D/g, '');

  if (urlCode.length === 6) {
    fillCodeInputs(urlCode);
    // Auto-join if user already has a saved name, otherwise let them enter one quickly
    if (savedName) {
      tryJoinRoom(urlCode);
    } else {
      els.displayNameInput.focus();
      showLandingError(`Enter your name and click Join room to enter ${formatCode(urlCode)}.`, true);
    }
  }
})();
