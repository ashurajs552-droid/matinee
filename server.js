const http = require('http');
const path = require('path');
const express = require('express');
const { WebSocketServer } = require('ws');
const {
  RoomManager,
  ALLOWED_RATES,
  ALLOWED_LOOP_MODES,
  sanitizeName,
  formatCode,
  formatTime,
} = require('./lib/rooms');
const {
  extractVideoId,
  searchYouTube,
  getSuggestions,
  getVideoMeta,
} = require('./lib/youtube');
const { UploadStore, MAX_UPLOAD_MB } = require('./lib/uploads');

const PORT = Number(process.env.PORT) || 3000;
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const rooms = new RoomManager();
const uploads = new UploadStore();

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(express.json({ limit: '64kb' }));
app.use(
  express.static(path.join(__dirname, 'public'), {
    maxAge: 0,
    etag: true,
    setHeaders: (res, filePath) => {
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
      if (/\.(html|js|css)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
    },
  })
);

// --- REST API ---

app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  next();
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, rooms: rooms.rooms.size, maxUploadMB: MAX_UPLOAD_MB });
});

app.post('/api/rooms', (req, res) => {
  try {
    const name = sanitizeName(req.body?.name);
    const room = rooms.createRoom(name);
    res.status(201).json({
      code: room.code,
      formattedCode: formatCode(room.code),
    });
  } catch (err) {
    res.status(500).json({ error: 'Could not create room' });
  }
});

app.get('/api/rooms/:code', (req, res) => {
  const code = rooms.normalizeCode(req.params.code);
  if (!code) {
    return res.status(400).json({ exists: false, error: 'Room code must be 6 digits' });
  }
  const room = rooms.getRoom(code);
  if (!room) {
    return res.status(404).json({ exists: false, error: 'Room not found' });
  }
  res.json({
    exists: true,
    code: room.code,
    userCount: room.users.size,
    videoTitle: room.video?.title || null,
  });
});

app.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ query: q, results: [], isDirectUrl: false });
  const isDirectUrl = Boolean(extractVideoId(q));
  try {
    const results = await searchYouTube(q, 18);
    res.json({ query: q, results, isDirectUrl });
  } catch (err) {
    console.error('[search error]', err.message);
    res.status(502).json({ query: q, results: [], error: 'Could not reach YouTube right now' });
  }
});

app.get('/api/suggest', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ suggestions: [] });
  const suggestions = await getSuggestions(q);
  res.json({ suggestions });
});

app.get('/api/video', async (req, res) => {
  const input = String(req.query.url || req.query.id || '').trim();
  const id = extractVideoId(input);
  if (!id) return res.status(400).json({ error: 'Invalid YouTube link or video ID' });
  const meta = await getVideoMeta(id);
  res.json({ video: meta });
});

// Stream raw binary video straight to temp disk so other viewers watch without having the file
app.post('/api/rooms/:code/upload', async (req, res) => {
  const room = rooms.getRoom(req.params.code);
  if (!room) return res.status(404).json({ error: 'Room not found' });

  try {
    const entry = await uploads.saveVideoStream(req, {
      roomCode: room.code,
      fileName: String(req.query.name || 'video.mp4'),
      contentType: String(req.headers['content-type'] || req.query.type || ''),
    });
    res.status(201).json({
      id: entry.id,
      url: `/api/media/${entry.id}`,
      fileName: entry.fileName,
      size: entry.size,
      mimeType: entry.mimeType,
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Upload failed' });
  }
});

// Upload and convert .srt/.vtt subtitle file so everyone in the room gets it automatically
app.post('/api/rooms/:code/subtitle', express.text({ type: '*/*', limit: '5mb' }), (req, res) => {
  const room = rooms.getRoom(req.params.code);
  if (!room) return res.status(404).json({ error: 'Room not found' });

  try {
    const entry = uploads.saveSubtitleText({
      roomCode: room.code,
      fileName: String(req.query.name || 'subtitles.vtt'),
      text: typeof req.body === 'string' ? req.body : '',
    });
    const url = `/api/media/${entry.id}`;
    if (room.video && (room.video.source === 'shared' || room.video.source === 'local')) {
      room.video.subtitleUrl = url;
      room.video.subtitleName = entry.fileName;
      rooms.broadcast(room, { type: 'video:meta', video: room.video });
      rooms.schedulePersist();
    }
    res.status(201).json({ id: entry.id, url, fileName: entry.fileName });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message || 'Subtitle upload failed' });
  }
});

// Serve uploaded videos with HTTP 206 byte-range support (required by Safari & smooth scrubbing)
app.get('/api/media/:id', (req, res) => {
  const entry = uploads.get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Media not found or expired' });
  uploads.serve(req, res, entry);
});

// Direct room URL support: /482913 or /room/482913
app.get(['/:code(\\d{6})', '/room/:code(\\d{6})'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// --- WebSocket Real-Time Sync ---

function send(ws, payload) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function sendNotice(room, text) {
  const msg = rooms.addSystemMessage(room, text);
  rooms.broadcast(room, { type: 'chat:message', message: msg });
}

function emitPlayback(room, actor = null, reason = '') {
  rooms.schedulePersist();
  rooms.broadcast(room, {
    type: 'playback:state',
    playback: rooms.serializePlayback(room),
    actor: actor ? { id: actor.id, name: actor.name, color: actor.color } : null,
    reason,
    serverTime: Date.now(),
  });
}

function emitQueue(room) {
  rooms.schedulePersist();
  rooms.broadcast(room, {
    type: 'queue:state',
    queue: room.queue,
    hasPrevious: room.history.length > 0,
  });
}

function emitVideo(room, actor = null, reason = '') {
  rooms.schedulePersist();
  rooms.broadcast(room, {
    type: 'video:state',
    video: room.video,
    playback: rooms.serializePlayback(room),
    queue: room.queue,
    hasPrevious: room.history.length > 0,
    actor: actor ? { id: actor.id, name: actor.name, color: actor.color } : null,
    reason,
    serverTime: Date.now(),
  });
}

function denyControl(ws, message = 'Only the host can control playback right now') {
  send(ws, { type: 'toast', level: 'info', text: message });
}

const ALLOWED_REACTIONS = new Set(['👍', '❤️', '😂', '😮', '👏']);

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.missedPongs = 0;
  ws.isReplaced = false;
  ws.on('pong', () => {
    ws.isAlive = true;
    ws.missedPongs = 0;
  });

  let currentRoom = null;
  let currentUser = null;
  let lastReactionAt = 0;
  let lastChatAt = 0;
  let lastEndedSeq = -1;

  ws.on('message', async (raw) => {
    ws.isAlive = true;
    ws.missedPongs = 0;

    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    // 1. Ultra-fast NTP clock sync ping
    if (msg.type === 'sync:ping') {
      send(ws, {
        type: 'sync:pong',
        t0: msg.t0,
        serverTime: Date.now(),
      });
      return;
    }

    // 2. Join room (supports seamless resume via clientId and auto-restore on server restart)
    if (msg.type === 'room:join') {
      const code = rooms.normalizeCode(msg.code);
      if (!code) {
        send(ws, { type: 'room:error', code: 'INVALID_CODE', text: 'Room code must be 6 digits.' });
        return;
      }

      let room = rooms.getRoom(code);
      if (!room && msg.recreate === true) {
        room = rooms.createRoomWithCode(code, msg.restore || null);
      }
      if (!room) {
        send(ws, { type: 'room:error', code: 'NOT_FOUND', text: 'No active room with that 6-digit code.' });
        return;
      }

      // Leave previous room cleanly if switching
      if (currentRoom && currentUser && currentRoom.code !== room.code) {
        const res = rooms.removeUser(currentRoom, currentUser.id);
        if (res) {
          rooms.broadcast(currentRoom, {
            type: 'room:users',
            users: rooms.serializeUsers(currentRoom),
            hostId: currentRoom.hostId,
          });
        }
      }

      const { user, resumed } = rooms.addUser(room, ws, msg.name, msg.clientId);
      currentRoom = room;
      currentUser = user;

      send(ws, {
        type: 'room:snapshot',
        snapshot: rooms.serializeSnapshot(room, currentUser.id),
      });

      rooms.broadcast(
        room,
        {
          type: 'room:users',
          users: rooms.serializeUsers(room),
          hostId: room.hostId,
        },
        currentUser.id
      );

      if (!resumed) {
        sendNotice(room, `${currentUser.name} joined`);
      }
      return;
    }

    // All remaining actions require an active room membership
    if (!currentRoom || !currentUser) {
      send(ws, { type: 'room:rejoin-needed' });
      return;
    }
    const room = currentRoom;
    const user = currentUser;

    switch (msg.type) {
      case 'room:rename': {
        const nextName = sanitizeName(msg.name);
        if (!nextName || nextName === user.name) return;
        const oldName = user.name;
        user.name = nextName;
        rooms.broadcast(room, {
          type: 'room:users',
          users: rooms.serializeUsers(room),
          hostId: room.hostId,
        });
        sendNotice(room, `${oldName} is now ${nextName}`);
        break;
      }

      case 'room:settings': {
        if (room.hostId !== user.id) {
          denyControl(ws, 'Only the host can change room settings');
          return;
        }
        if (typeof msg.hostOnly === 'boolean') {
          room.settings.hostOnly = msg.hostOnly;
          rooms.broadcast(room, {
            type: 'room:settings',
            settings: { ...room.settings },
          });
          sendNotice(
            room,
            msg.hostOnly
              ? `${user.name} locked controls to host only`
              : `${user.name} allowed everyone to control playback`
          );
        }
        break;
      }

      case 'playback:sync-request': {
        send(ws, {
          type: 'playback:state',
          playback: rooms.serializePlayback(room),
          actor: null,
          reason: 'sync',
          serverTime: Date.now(),
        });
        break;
      }

      case 'playback:play': {
        if (!rooms.canControl(room, user.id)) return denyControl(ws);
        if (!room.video) return;
        const now = Date.now();
        const requestedTime = Number(msg.time);
        const time = Number.isFinite(requestedTime) && requestedTime >= 0
          ? requestedTime
          : rooms.getCurrentTime(room, now);
        room.playback.playing = true;
        room.playback.time = time;
        room.playback.updatedAt = now;
        room.seq++;
        room.lastActivityAt = now;
        emitPlayback(room, user, 'play');
        break;
      }

      case 'playback:pause': {
        if (!rooms.canControl(room, user.id)) return denyControl(ws);
        if (!room.video) return;
        const now = Date.now();
        const requestedTime = Number(msg.time);
        const time = Number.isFinite(requestedTime) && requestedTime >= 0
          ? requestedTime
          : rooms.getCurrentTime(room, now);
        room.playback.playing = false;
        room.playback.time = time;
        room.playback.updatedAt = now;
        room.seq++;
        room.lastActivityAt = now;
        emitPlayback(room, user, 'pause');
        break;
      }

      case 'playback:seek': {
        if (!rooms.canControl(room, user.id)) return denyControl(ws);
        if (!room.video) return;
        const rawTime = Number(msg.time);
        if (!Number.isFinite(rawTime)) return;
        const now = Date.now();
        const maxDur = room.video.durationSec > 0 ? room.video.durationSec : Infinity;
        room.playback.time = Math.max(0, Math.min(rawTime, maxDur));
        room.playback.updatedAt = now;
        if (typeof msg.playing === 'boolean') {
          room.playback.playing = msg.playing;
        }
        room.seq++;
        room.lastActivityAt = now;
        emitPlayback(room, user, msg.delta ? `skip:${msg.delta}` : 'seek');
        break;
      }

      case 'playback:rate': {
        if (!rooms.canControl(room, user.id)) return denyControl(ws);
        const rate = Number(msg.rate);
        if (!ALLOWED_RATES.includes(rate)) return;
        const now = Date.now();
        room.playback.time = rooms.getCurrentTime(room, now);
        room.playback.rate = rate;
        room.playback.updatedAt = now;
        room.seq++;
        room.lastActivityAt = now;
        emitPlayback(room, user, 'rate');
        sendNotice(room, `${user.name} set speed to ${rate}×`);
        break;
      }

      case 'playback:loop': {
        if (!rooms.canControl(room, user.id)) return denyControl(ws);
        const mode = ALLOWED_LOOP_MODES.includes(msg.loop) ? msg.loop : null;
        if (!mode) return;
        room.playback.loop = mode;
        room.seq++;
        room.lastActivityAt = Date.now();
        emitPlayback(room, user, 'loop');
        break;
      }

      case 'playback:buffering': {
        const buffering = Boolean(msg.buffering);
        if (user.buffering !== buffering) {
          user.buffering = buffering;
          rooms.broadcast(room, {
            type: 'room:users',
            users: rooms.serializeUsers(room),
            hostId: room.hostId,
          });
        }
        break;
      }

      case 'playback:duration': {
        // Fill in exact video duration from YouTube IFrame API when oEmbed didn't include it
        if (!room.video || msg.videoId !== room.video.id) return;
        const dur = Math.floor(Number(msg.duration) || 0);
        if (dur > 0 && Math.abs((room.video.durationSec || 0) - dur) > 2) {
          room.video.durationSec = dur;
          room.video.duration = formatTime(dur);
          rooms.broadcast(room, {
            type: 'video:meta',
            video: room.video,
          });
        }
        break;
      }

      case 'playback:ended': {
        if (!room.video) return;
        // Deduplicate ended signals sent by multiple viewers at the same moment
        if (msg.seq !== room.seq || lastEndedSeq === room.seq) return;
        lastEndedSeq = room.seq;

        const outcome = rooms.playNext(room, true);
        if (!outcome) return;
        if (outcome.action === 'next' || outcome.action === 'replayed') {
          emitVideo(room, null, outcome.action);
        } else {
          emitPlayback(room, null, 'ended');
        }
        break;
      }

      case 'video:load': {
        if (!rooms.canControl(room, user.id)) return denyControl(ws);
        let video = msg.video;
        if (!video?.id) {
          const id = extractVideoId(msg.url || '');
          if (!id) return send(ws, { type: 'toast', level: 'error', text: 'Invalid YouTube link' });
          video = await getVideoMeta(id);
        }
        if (!video) return;
        video = { ...video, addedBy: user.name };
        rooms.setVideo(room, video, msg.autoplay !== false);
        emitVideo(room, user, 'load');
        sendNotice(room, `${user.name} played "${video.title.slice(0, 60)}"`);
        break;
      }

      case 'playback:next': {
        if (!rooms.canControl(room, user.id)) return denyControl(ws);
        const outcome = rooms.playNext(room, false);
        if (!outcome) return send(ws, { type: 'toast', level: 'info', text: 'Queue is empty' });
        emitVideo(room, user, 'next');
        break;
      }

      case 'playback:previous': {
        if (!rooms.canControl(room, user.id)) return denyControl(ws);
        if (!room.video) return;
        const outcome = rooms.playPrevious(room);
        if (outcome.action === 'restarted') {
          emitPlayback(room, user, 'restart');
        } else {
          emitVideo(room, user, 'previous');
        }
        break;
      }

      case 'queue:add': {
        if (!rooms.canControl(room, user.id)) return denyControl(ws);
        let video = msg.video;
        if (!video?.id) return;
        video = { ...video, addedBy: user.name };
        if (!room.video) {
          rooms.setVideo(room, video, true);
          emitVideo(room, user, 'load');
          sendNotice(room, `${user.name} played "${video.title.slice(0, 60)}"`);
        } else {
          const item = rooms.addToQueue(room, video, msg.position === 'next' ? 'next' : 'end');
          if (!item) return send(ws, { type: 'toast', level: 'error', text: 'Queue is full (100 videos max)' });
          emitQueue(room);
          sendNotice(room, `${user.name} queued "${video.title.slice(0, 56)}"`);
          send(ws, { type: 'toast', level: 'ok', text: `Added to queue` });
        }
        break;
      }

      case 'queue:remove': {
        if (!rooms.canControl(room, user.id)) return denyControl(ws);
        const removed = rooms.removeFromQueue(room, msg.queueId);
        if (removed) emitQueue(room);
        break;
      }

      case 'queue:move': {
        if (!rooms.canControl(room, user.id)) return denyControl(ws);
        const moved = rooms.moveInQueue(room, msg.queueId, msg.direction ?? msg.index);
        if (moved) emitQueue(room);
        break;
      }

      case 'queue:play': {
        if (!rooms.canControl(room, user.id)) return denyControl(ws);
        const item = rooms.removeFromQueue(room, msg.queueId);
        if (!item) return;
        rooms.setVideo(room, item, true);
        emitVideo(room, user, 'load');
        sendNotice(room, `${user.name} played "${item.title.slice(0, 60)}"`);
        break;
      }

      case 'queue:clear': {
        if (!rooms.canControl(room, user.id)) return denyControl(ws);
        if (room.queue.length === 0) return;
        room.queue = [];
        emitQueue(room);
        sendNotice(room, `${user.name} cleared the queue`);
        break;
      }

      case 'chat:send': {
        const now = Date.now();
        if (now - lastChatAt < 250) return;
        lastChatAt = now;
        const message = rooms.addChatMessage(room, user, msg.text);
        if (!message) return;
        rooms.broadcast(room, { type: 'chat:message', message });
        break;
      }

      case 'reaction:send': {
        const now = Date.now();
        if (now - lastReactionAt < 300) return;
        if (!ALLOWED_REACTIONS.has(msg.emoji)) return;
        lastReactionAt = now;
        rooms.broadcast(room, {
          type: 'reaction:show',
          emoji: msg.emoji,
          userId: user.id,
          userName: user.name,
        });
        break;
      }

      case 'voice:join': {
        if (user.inVoice) return;
        user.inVoice = true;
        user.muted = Boolean(msg.muted);
        const existingPeers = Array.from(room.users.values())
          .filter((u) => u.inVoice && u.id !== user.id)
          .map((u) => ({ id: u.id, name: u.name }));
        send(ws, { type: 'voice:peers', peers: existingPeers });
        rooms.broadcast(room, {
          type: 'room:users',
          users: rooms.serializeUsers(room),
          hostId: room.hostId,
        });
        rooms.broadcast(
          room,
          { type: 'voice:peer-joined', peerId: user.id, name: user.name },
          user.id
        );
        sendNotice(room, `${user.name} joined voice`);
        break;
      }

      case 'voice:leave': {
        if (!user.inVoice) return;
        user.inVoice = false;
        user.muted = false;
        rooms.broadcast(room, {
          type: 'room:users',
          users: rooms.serializeUsers(room),
          hostId: room.hostId,
        });
        rooms.broadcast(room, { type: 'voice:peer-left', peerId: user.id }, user.id);
        break;
      }

      case 'voice:mute': {
        if (!user.inVoice) return;
        const muted = Boolean(msg.muted);
        if (user.muted !== muted) {
          user.muted = muted;
          rooms.broadcast(room, {
            type: 'room:users',
            users: rooms.serializeUsers(room),
            hostId: room.hostId,
          });
        }
        break;
      }

      case 'voice:signal': {
        if (!user.inVoice || typeof msg.targetId !== 'string' || !msg.signal) return;
        const target = room.users.get(msg.targetId);
        if (!target || !target.inVoice || target.id === user.id) return;
        send(target.ws, {
          type: 'voice:signal',
          fromId: user.id,
          signal: msg.signal,
        });
        break;
      }

      default:
        break;
    }
  });

  ws.on('close', () => {
    if (ws.isReplaced) return;
    if (!currentRoom || !currentUser) return;
    const room = currentRoom;
    const wasInVoice = Boolean(currentUser.inVoice);
    const outcome = rooms.removeUser(room, currentUser.id);
    currentRoom = null;
    currentUser = null;
    if (!outcome) return;

    if (room.users.size > 0) {
      if (wasInVoice) {
        rooms.broadcast(room, { type: 'voice:peer-left', peerId: outcome.user.id });
      }
      rooms.broadcast(room, {
        type: 'room:users',
        users: rooms.serializeUsers(room),
        hostId: room.hostId,
      });
      sendNotice(room, `${outcome.user.name} left`);
      if (outcome.newHost) {
        sendNotice(room, `${outcome.newHost.name} is now host`);
      }
    }
  });
});

// Generous keep-alive sweep: tolerates brief mobile backgrounding / 5G drops (~70s)
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.missedPongs = (ws.missedPongs || 0) + 1;
      if (ws.missedPongs >= 2) {
        ws.terminate();
        continue;
      }
    } else {
      ws.missedPongs = 0;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {}
  }
}, 35000);

// Application-level JSON keepalive every 20s so reverse proxies (Render/Cloudflare/nginx)
// never close idle WebSocket connections when mobile browsers throttle background timers.
const jsonKeepalive = setInterval(() => {
  const payload = JSON.stringify({ type: 'sys:keepalive', serverTime: Date.now() });
  for (const ws of wss.clients) {
    if (ws.readyState === 1) {
      try {
        ws.send(payload);
      } catch {}
    }
  }
}, 20000);

wss.on('close', () => {
  clearInterval(heartbeat);
  clearInterval(jsonKeepalive);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`matinee running at http://localhost:${PORT}`);
});
