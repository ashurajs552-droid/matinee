const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const UPLOAD_DIR = path.join(os.tmpdir(), 'matinee-uploads');
const MAX_UPLOAD_MB = Math.max(10, Number(process.env.MAX_UPLOAD_MB) || 500);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;
const UPLOAD_TTL_MS = 6 * 60 * 60 * 1000;

const VIDEO_MIME_MAP = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
};

function srtToVtt(text) {
  const cleaned = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (/^WEBVTT\b/i.test(cleaned.trim())) return cleaned;
  return 'WEBVTT\n\n' + cleaned.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
}

function guessVideoMime(fileName, headerType) {
  const ext = path.extname(String(fileName || '')).toLowerCase();
  if (VIDEO_MIME_MAP[ext]) return VIDEO_MIME_MAP[ext];
  if (headerType && /^video\/[a-z0-9.+-]+$/i.test(headerType)) return headerType;
  return 'video/mp4';
}

function safeFileName(name, fallback = 'video.mp4') {
  const base = path.basename(String(name || fallback)).replace(/[^\w.\- ()\[\]]+/g, '_').trim();
  return (base || fallback).slice(0, 140);
}

class UploadStore {
  constructor() {
    this.items = new Map(); // id -> metadata
    try {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    } catch {}
    this.timer = setInterval(() => this.cleanup(), 15 * 60 * 1000);
    if (this.timer.unref) this.timer.unref();
  }

  saveVideoStream(req, { roomCode, fileName, contentType }) {
    return new Promise((resolve, reject) => {
      const id = crypto.randomBytes(10).toString('hex');
      const cleanName = safeFileName(fileName, 'video.mp4');
      const ext = path.extname(cleanName).toLowerCase();
      const safeExt = VIDEO_MIME_MAP[ext] ? ext : '.mp4';
      const filePath = path.join(UPLOAD_DIR, `${id}${safeExt}`);
      const mimeType = guessVideoMime(cleanName, contentType);

      const contentLen = Number(req.headers['content-length'] || 0);
      if (contentLen > MAX_UPLOAD_BYTES) {
        req.resume();
        const err = new Error(`File is too large (max ${MAX_UPLOAD_MB} MB)`);
        err.status = 413;
        return reject(err);
      }

      const out = fs.createWriteStream(filePath);
      let written = 0;
      let aborted = false;

      const fail = (err) => {
        if (aborted) return;
        aborted = true;
        out.destroy();
        fs.unlink(filePath, () => {});
        reject(err);
      };

      req.on('data', (chunk) => {
        if (aborted) return;
        written += chunk.length;
        if (written > MAX_UPLOAD_BYTES) {
          const err = new Error(`File is too large (max ${MAX_UPLOAD_MB} MB)`);
          err.status = 413;
          req.unpipe(out);
          req.resume();
          fail(err);
        }
      });

      req.on('aborted', () => fail(new Error('Upload cancelled')));
      req.on('error', (err) => fail(err));
      out.on('error', (err) => fail(err));

      out.on('finish', () => {
        if (aborted) return;
        if (written === 0) {
          fs.unlink(filePath, () => {});
          const err = new Error('Empty file');
          err.status = 400;
          return reject(err);
        }
        const entry = {
          id,
          roomCode,
          filePath,
          fileName: cleanName,
          mimeType,
          size: written,
          kind: 'video',
          createdAt: Date.now(),
        };
        this.items.set(id, entry);
        resolve(entry);
      });

      req.pipe(out);
    });
  }

  saveSubtitleText({ roomCode, fileName, text }) {
    const raw = String(text || '');
    const bytes = Buffer.byteLength(raw, 'utf8');
    if (!bytes || bytes > MAX_SUBTITLE_BYTES) {
      const err = new Error('Subtitle file must be under 5 MB');
      err.status = 400;
      throw err;
    }
    const id = crypto.randomBytes(10).toString('hex');
    const cleanName = safeFileName(fileName, 'subtitles.vtt');
    const vtt = srtToVtt(raw);
    const filePath = path.join(UPLOAD_DIR, `${id}.vtt`);
    fs.writeFileSync(filePath, vtt, 'utf8');
    const entry = {
      id,
      roomCode,
      filePath,
      fileName: cleanName,
      mimeType: 'text/vtt; charset=utf-8',
      size: Buffer.byteLength(vtt, 'utf8'),
      kind: 'subtitle',
      createdAt: Date.now(),
    };
    this.items.set(id, entry);
    return entry;
  }

  get(id) {
    if (!id || !/^[a-f0-9]{20}$/.test(id)) return null;
    const entry = this.items.get(id);
    if (!entry) return null;
    if (!fs.existsSync(entry.filePath)) {
      this.items.delete(id);
      return null;
    }
    return entry;
  }

  serve(req, res, entry) {
    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Accept-Ranges', 'bytes');

    if (entry.kind === 'subtitle') {
      res.setHeader('Content-Length', entry.size);
      fs.createReadStream(entry.filePath).pipe(res);
      return;
    }

    const total = entry.size;
    const range = req.headers.range;

    if (!range) {
      res.status(200);
      res.setHeader('Content-Length', total);
      fs.createReadStream(entry.filePath).pipe(res);
      return;
    }

    const match = range.match(/bytes=(\d*)-(\d*)/);
    if (!match) {
      res.status(416);
      res.setHeader('Content-Range', `bytes */${total}`);
      res.end();
      return;
    }

    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;

    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
      res.status(416);
      res.setHeader('Content-Range', `bytes */${total}`);
      res.end();
      return;
    }

    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', chunkSize);
    fs.createReadStream(entry.filePath, { start, end }).pipe(res);
  }

  removeForRoom(roomCode) {
    for (const [id, entry] of this.items) {
      if (entry.roomCode === roomCode) {
        fs.unlink(entry.filePath, () => {});
        this.items.delete(id);
      }
    }
  }

  cleanup() {
    const now = Date.now();
    for (const [id, entry] of this.items) {
      if (now - entry.createdAt > UPLOAD_TTL_MS || !fs.existsSync(entry.filePath)) {
        fs.unlink(entry.filePath, () => {});
        this.items.delete(id);
      }
    }
  }
}

module.exports = {
  UploadStore,
  MAX_UPLOAD_MB,
  MAX_UPLOAD_BYTES,
};
