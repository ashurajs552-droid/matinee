const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MEMBER_COLORS = [
  '#d96b43', // terracotta
  '#6da36d', // sage
  '#5d8aa8', // slate blue
  '#c9973b', // ochre
  '#a66c8e', // dusty plum
  '#4e9a92', // muted teal
  '#b56e57', // clay
  '#7c88a6', // dusk
];

const EMPTY_ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const STORE_PATH = path.join(os.tmpdir(), 'matinee-rooms.json');
const MAX_MESSAGES = 120;
const MAX_QUEUE = 100;
const ALLOWED_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const ALLOWED_LOOP_MODES = ['off', 'one', 'all'];

class RoomManager {
  constructor() {
    this.rooms = new Map();
    this.persistTimer = null;
    this.loadPersisted();
    this.cleanupTimer = setInterval(() => this.cleanup(), 60 * 1000);
    if (this.cleanupTimer.unref) this.cleanupTimer.unref();
  }

  schedulePersist() {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      try {
        const snapshot = [];
        for (const room of this.rooms.values()) {
          snapshot.push({
            code: room.code,
            createdAt: room.createdAt,
            lastActivityAt: room.lastActivityAt,
            seq: room.seq,
            settings: room.settings,
            video: room.video,
            queue: room.queue,
            history: room.history,
            playback: room.playback,
            messages: room.messages.slice(-60),
            colorIdx: room.colorIdx,
          });
        }
        const tmp = `${STORE_PATH}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(snapshot));
        fs.renameSync(tmp, STORE_PATH);
      } catch {}
    }, 1500);
    if (this.persistTimer.unref) this.persistTimer.unref();
  }

  loadPersisted() {
    try {
      if (!fs.existsSync(STORE_PATH)) return;
      const list = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      if (!Array.isArray(list)) return;
      const now = Date.now();
      for (const r of list) {
        const code = this.normalizeCode(r?.code);
        if (!code || this.rooms.has(code)) continue;
        if (now - (r.lastActivityAt || 0) > EMPTY_ROOM_TTL_MS) continue;
        this.rooms.set(code, {
          code,
          createdAt: r.createdAt || now,
          lastActivityAt: r.lastActivityAt || now,
          emptySince: now,
          hostId: null,
          seq: Number.isFinite(r.seq) ? r.seq : 1,
          settings: { hostOnly: Boolean(r.settings?.hostOnly) },
          video: r.video ? sanitizeVideo(r.video) : null,
          queue: Array.isArray(r.queue) ? r.queue.slice(0, MAX_QUEUE) : [],
          history: Array.isArray(r.history) ? r.history.slice(-25) : [],
          playback: {
            playing: Boolean(r.playback?.playing),
            time: Number.isFinite(r.playback?.time) ? Math.max(0, r.playback.time) : 0,
            rate: ALLOWED_RATES.includes(r.playback?.rate) ? r.playback.rate : 1,
            loop: ALLOWED_LOOP_MODES.includes(r.playback?.loop) ? r.playback.loop : 'off',
            updatedAt: Number.isFinite(r.playback?.updatedAt) ? r.playback.updatedAt : now,
          },
          users: new Map(),
          messages: Array.isArray(r.messages) ? r.messages.slice(-MAX_MESSAGES) : [],
          colorIdx: Number.isFinite(r.colorIdx) ? r.colorIdx : 0,
        });
      }
    } catch {}
  }

  generateCode() {
    let attempts = 0;
    while (attempts < 1000) {
      const code = String(crypto.randomInt(100000, 1000000));
      if (!this.rooms.has(code)) return code;
      attempts++;
    }
    throw new Error('Could not allocate room code');
  }

  normalizeCode(input) {
    const digits = String(input || '').replace(/\D/g, '');
    return digits.length === 6 ? digits : null;
  }

  createRoom(creatorName = 'Host') {
    const code = this.generateCode();
    const room = this.createRoomWithCode(code);
    this.addSystemMessage(room, `Room ${formatCode(code)} created${creatorName ? ` by ${creatorName}` : ''}`);
    this.schedulePersist();
    return room;
  }

  createRoomWithCode(rawCode, restore = null) {
    const code = this.normalizeCode(rawCode);
    if (!code) throw new Error('Room code must be 6 digits');
    const existing = this.rooms.get(code);
    if (existing) return existing;

    const now = Date.now();
    const room = {
      code,
      createdAt: now,
      lastActivityAt: now,
      emptySince: now,
      hostId: null,
      seq: 1,
      settings: {
        hostOnly: Boolean(restore?.settings?.hostOnly),
      },
      video: restore?.video?.id ? sanitizeVideo(restore.video) : null,
      queue: Array.isArray(restore?.queue)
        ? restore.queue.slice(0, MAX_QUEUE).map((v) => ({
            ...sanitizeVideo(v),
            queueId: v.queueId ? String(v.queueId).slice(0, 16) : crypto.randomBytes(5).toString('hex'),
          }))
        : [],
      history: [],
      playback: {
        playing: Boolean(restore?.playback?.playing),
        time: Number.isFinite(Number(restore?.playback?.time)) ? Math.max(0, Number(restore.playback.time)) : 0,
        rate: ALLOWED_RATES.includes(Number(restore?.playback?.rate)) ? Number(restore.playback.rate) : 1,
        loop: ALLOWED_LOOP_MODES.includes(restore?.playback?.loop) ? restore.playback.loop : 'off',
        updatedAt: now,
      },
      users: new Map(), // userId -> { id, clientId, name, color, joinedAt, buffering, inVoice, muted, ws }
      messages: [],
      colorIdx: 0,
    };
    this.rooms.set(code, room);
    this.schedulePersist();
    return room;
  }

  getRoom(code) {
    const norm = this.normalizeCode(code);
    if (!norm) return null;
    return this.rooms.get(norm) || null;
  }

  getCurrentTime(room, now = Date.now()) {
    const p = room.playback;
    if (!room.video) return 0;
    if (!p.playing) return Math.max(0, p.time);
    const elapsed = Math.max(0, (now - p.updatedAt) / 1000);
    const projected = p.time + elapsed * p.rate;
    if (room.video.durationSec > 0 && p.loop !== 'one') {
      return Math.min(projected, room.video.durationSec);
    }
    return Math.max(0, projected);
  }

  addUser(room, ws, rawName, clientId = null) {
    const cleanClientId = clientId ? String(clientId).slice(0, 32) : null;
    // If same tab/client reconnects before its old zombie socket closes, swap cleanly
    if (cleanClientId) {
      for (const existing of room.users.values()) {
        if (existing.clientId === cleanClientId) {
          const oldWs = existing.ws;
          existing.ws = ws;
          existing.name = sanitizeName(rawName) || existing.name;
          existing.buffering = false;
          room.emptySince = null;
          room.lastActivityAt = Date.now();
          if (oldWs && oldWs !== ws) {
            try {
              oldWs.isReplaced = true;
              oldWs.terminate();
            } catch {}
          }
          return { user: existing, resumed: true };
        }
      }
    }

    const id = crypto.randomBytes(6).toString('hex');
    const cleanName = sanitizeName(rawName) || `Guest ${room.users.size + 1}`;
    const color = MEMBER_COLORS[room.colorIdx % MEMBER_COLORS.length];
    room.colorIdx++;

    const user = {
      id,
      clientId: cleanClientId,
      name: cleanName,
      color,
      joinedAt: Date.now(),
      buffering: false,
      inVoice: false,
      muted: false,
      ws,
    };

    room.users.set(id, user);
    room.emptySince = null;
    room.lastActivityAt = Date.now();
    if (!room.hostId || !room.users.has(room.hostId)) {
      room.hostId = id;
    }

    return { user, resumed: false };
  }

  removeUser(room, userId) {
    const user = room.users.get(userId);
    if (!user) return null;
    room.users.delete(userId);
    room.lastActivityAt = Date.now();

    let newHost = null;
    if (room.hostId === userId) {
      const next = room.users.values().next().value;
      room.hostId = next ? next.id : null;
      newHost = next || null;
    }

    if (room.users.size === 0) {
      room.emptySince = Date.now();
      // Pause quietly when everyone leaves so returning later picks up where they left off
      if (room.playback.playing) {
        room.playback.time = this.getCurrentTime(room);
        room.playback.playing = false;
        room.playback.updatedAt = Date.now();
        room.seq++;
      }
    }

    return { user, newHost };
  }

  canControl(room, userId) {
    if (!room.settings.hostOnly) return true;
    return room.hostId === userId;
  }

  addSystemMessage(room, text) {
    const msg = {
      id: crypto.randomBytes(5).toString('hex'),
      kind: 'system',
      text: String(text).slice(0, 220),
      at: Date.now(),
    };
    room.messages.push(msg);
    if (room.messages.length > MAX_MESSAGES) {
      room.messages.splice(0, room.messages.length - MAX_MESSAGES);
    }
    return msg;
  }

  addChatMessage(room, user, text) {
    const clean = String(text || '').trim().slice(0, 500);
    if (!clean) return null;
    const msg = {
      id: crypto.randomBytes(5).toString('hex'),
      kind: 'chat',
      userId: user.id,
      userName: user.name,
      color: user.color,
      text: clean,
      videoTime: room.video ? Math.floor(this.getCurrentTime(room)) : null,
      at: Date.now(),
    };
    room.messages.push(msg);
    if (room.messages.length > MAX_MESSAGES) {
      room.messages.splice(0, room.messages.length - MAX_MESSAGES);
    }
    room.lastActivityAt = Date.now();
    return msg;
  }

  setVideo(room, video, autoplay = true) {
    if (room.video && room.video.id !== video.id) {
      room.history.push(room.video);
      if (room.history.length > 25) room.history.shift();
    }
    const now = Date.now();
    room.video = sanitizeVideo(video);
    room.playback = {
      ...room.playback,
      playing: Boolean(autoplay),
      time: 0,
      updatedAt: now,
    };
    room.seq++;
    room.lastActivityAt = now;
  }

  addToQueue(room, video, position = 'end') {
    if (room.queue.length >= MAX_QUEUE) return false;
    const clean = sanitizeVideo(video);
    clean.queueId = crypto.randomBytes(5).toString('hex');
    if (position === 'next') {
      room.queue.unshift(clean);
    } else {
      room.queue.push(clean);
    }
    room.lastActivityAt = Date.now();
    return clean;
  }

  removeFromQueue(room, queueId) {
    const idx = room.queue.findIndex((item) => item.queueId === queueId);
    if (idx === -1) return null;
    const [removed] = room.queue.splice(idx, 1);
    room.lastActivityAt = Date.now();
    return removed;
  }

  moveInQueue(room, queueId, directionOrIndex) {
    const idx = room.queue.findIndex((item) => item.queueId === queueId);
    if (idx === -1) return false;
    let target;
    if (directionOrIndex === 'up') target = idx - 1;
    else if (directionOrIndex === 'down') target = idx + 1;
    else if (typeof directionOrIndex === 'number') target = directionOrIndex;
    else return false;

    if (target < 0 || target >= room.queue.length || target === idx) return false;
    const [item] = room.queue.splice(idx, 1);
    room.queue.splice(target, 0, item);
    room.lastActivityAt = Date.now();
    return true;
  }

  playNext(room, fromEnded = false) {
    const now = Date.now();
    if (fromEnded && room.playback.loop === 'one' && room.video) {
      room.playback.time = 0;
      room.playback.playing = true;
      room.playback.updatedAt = now;
      room.seq++;
      return { action: 'replayed', video: room.video };
    }

    if (room.queue.length > 0) {
      const next = room.queue.shift();
      if (room.playback.loop === 'all' && room.video) {
        room.queue.push({
          ...room.video,
          queueId: crypto.randomBytes(5).toString('hex'),
        });
      }
      this.setVideo(room, next, true);
      return { action: 'next', video: room.video };
    }

    if (fromEnded && room.playback.loop === 'all' && room.video) {
      room.playback.time = 0;
      room.playback.playing = true;
      room.playback.updatedAt = now;
      room.seq++;
      return { action: 'replayed', video: room.video };
    }

    if (fromEnded && room.video) {
      room.playback.playing = false;
      room.playback.time = room.video.durationSec > 0 ? room.video.durationSec : this.getCurrentTime(room, now);
      room.playback.updatedAt = now;
      room.seq++;
      return { action: 'ended', video: room.video };
    }

    return null;
  }

  playPrevious(room) {
    const current = this.getCurrentTime(room);
    if (current > 4 || room.history.length === 0) {
      room.playback.time = 0;
      room.playback.updatedAt = Date.now();
      room.seq++;
      return { action: 'restarted', video: room.video };
    }
    const prev = room.history.pop();
    if (room.video) {
      room.queue.unshift({
        ...room.video,
        queueId: crypto.randomBytes(5).toString('hex'),
      });
    }
    const now = Date.now();
    room.video = prev;
    room.playback.playing = true;
    room.playback.time = 0;
    room.playback.updatedAt = now;
    room.seq++;
    return { action: 'previous', video: prev };
  }

  serializeUsers(room) {
    return Array.from(room.users.values()).map((u) => ({
      id: u.id,
      name: u.name,
      color: u.color,
      buffering: Boolean(u.buffering),
      inVoice: Boolean(u.inVoice),
      muted: Boolean(u.muted),
      isHost: room.hostId === u.id,
    }));
  }

  serializePlayback(room) {
    return {
      playing: room.playback.playing,
      time: room.playback.time,
      rate: room.playback.rate,
      loop: room.playback.loop,
      updatedAt: room.playback.updatedAt,
      seq: room.seq,
    };
  }

  serializeSnapshot(room, youId) {
    return {
      code: room.code,
      hostId: room.hostId,
      youId,
      settings: { ...room.settings },
      video: room.video,
      queue: room.queue,
      playback: this.serializePlayback(room),
      users: this.serializeUsers(room),
      messages: room.messages,
      hasPrevious: room.history.length > 0,
      serverTime: Date.now(),
    };
  }

  broadcast(room, payload, excludeUserId = null) {
    const raw = JSON.stringify(payload);
    for (const user of room.users.values()) {
      if (excludeUserId && user.id === excludeUserId) continue;
      if (user.ws.readyState === 1) {
        user.ws.send(raw);
      }
    }
  }

  cleanup() {
    const now = Date.now();
    let changed = false;
    for (const [code, room] of this.rooms) {
      if (room.emptySince && now - room.emptySince > EMPTY_ROOM_TTL_MS) {
        this.rooms.delete(code);
        changed = true;
      }
    }
    if (changed) this.schedulePersist();
  }
}

function sanitizeName(name) {
  return String(name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

function sanitizeMediaUrl(url) {
  const s = String(url || '').trim();
  return /^\/api\/media\/[a-f0-9]{20}$/.test(s) ? s : '';
}

function sanitizeVideo(v) {
  const source = v.source === 'shared' ? 'shared' : v.source === 'local' ? 'local' : 'youtube';
  const id = String(v.id || '').slice(0, 64);
  const isFile = source === 'local' || source === 'shared';
  const fileName = isFile ? String(v.fileName || v.title || 'Local video').slice(0, 180) : '';
  const fileSize = isFile && Number.isFinite(Number(v.fileSize)) ? Math.max(0, Number(v.fileSize)) : 0;
  return {
    source,
    id,
    localId: source === 'shared' && v.localId ? String(v.localId).slice(0, 64) : '',
    streamUrl: source === 'shared' ? sanitizeMediaUrl(v.streamUrl) : '',
    subtitleUrl: source === 'shared' ? sanitizeMediaUrl(v.subtitleUrl) : '',
    subtitleName: source === 'shared' && v.subtitleName ? String(v.subtitleName).slice(0, 80) : '',
    title: String(v.title || (isFile ? fileName : 'YouTube Video')).slice(0, 180),
    channel: String(
      v.channel || (source === 'shared' ? 'Shared from device' : source === 'local' ? 'Local file' : 'YouTube')
    ).slice(0, 100),
    duration: String(v.duration || '').slice(0, 16),
    durationSec: Number.isFinite(Number(v.durationSec)) ? Math.max(0, Number(v.durationSec)) : 0,
    views: String(v.views || '').slice(0, 24),
    published: String(v.published || '').slice(0, 32),
    thumbnail: isFile
      ? ''
      : String(v.thumbnail || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`).slice(0, 300),
    isLive: isFile ? false : Boolean(v.isLive),
    addedBy: v.addedBy ? String(v.addedBy).slice(0, 24) : '',
    fileName,
    fileSize,
  };
}

function formatCode(code) {
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}

module.exports = {
  RoomManager,
  ALLOWED_RATES,
  ALLOWED_LOOP_MODES,
  sanitizeName,
  formatCode,
  formatTime,
};
