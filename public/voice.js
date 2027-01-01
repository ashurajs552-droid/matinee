const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

export class VoiceChat {
  constructor({ send, onStateChange, onSpeakingChange, onToast }) {
    this.send = send;
    this.onStateChange = onStateChange;
    this.onSpeakingChange = onSpeakingChange;
    this.onToast = onToast;

    this.active = false;
    this.muted = false;
    this.localStream = null;
    this.peers = new Map(); // peerId -> { pc, audioEl, pendingCandidates, analyser, source, speaking, volume }
    this.audioCtx = null;
    this.localAnalyser = null;
    this.localSpeaking = false;
    this.meterTimer = null;
    this.peerVolumes = new Map();

    // Hidden container for remote <audio> tags (playsinline required on iOS Safari)
    this.audioSink = document.createElement('div');
    this.audioSink.id = 'voice-audio-sink';
    this.audioSink.style.display = 'none';
    document.body.appendChild(this.audioSink);
  }

  ensureAudioCtx() {
    if (!this.audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) this.audioCtx = new Ctx();
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  async join() {
    if (this.active) return true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.onToast?.('Voice chat requires HTTPS or a supported browser', 'error');
      return false;
    }

    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch {
      this.onToast?.('Microphone permission denied', 'error');
      return false;
    }

    this.active = true;
    this.muted = false;

    try {
      const ctx = this.ensureAudioCtx();
      if (ctx) {
        const src = ctx.createMediaStreamSource(this.localStream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        this.localAnalyser = { analyser, data: new Uint8Array(analyser.frequencyBinCount) };
      }
    } catch {}

    this.startMeter();
    this.send({ type: 'voice:join', muted: false });
    this.onStateChange?.({ active: true, muted: false });
    return true;
  }

  leave(notifyServer = true) {
    if (!this.active && !this.localStream) return;
    if (this.meterTimer) {
      clearInterval(this.meterTimer);
      this.meterTimer = null;
    }

    for (const peerId of Array.from(this.peers.keys())) {
      this.removePeer(peerId);
    }

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) track.stop();
      this.localStream = null;
    }

    this.localAnalyser = null;
    this.localSpeaking = false;
    this.active = false;
    this.muted = false;

    if (notifyServer) {
      this.send({ type: 'voice:leave' });
    }
    this.onStateChange?.({ active: false, muted: false });
    this.onSpeakingChange?.(this.getSpeakingIds());
  }

  toggleMute() {
    if (!this.active || !this.localStream) return;
    this.muted = !this.muted;
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = !this.muted;
    }
    if (this.muted && this.localSpeaking) {
      this.localSpeaking = false;
      this.onSpeakingChange?.(this.getSpeakingIds());
    }
    this.send({ type: 'voice:mute', muted: this.muted });
    this.onStateChange?.({ active: true, muted: this.muted });
  }

  setPeerVolume(peerId, vol) {
    const clamped = Math.max(0, Math.min(1, Number(vol)));
    this.peerVolumes.set(peerId, clamped);
    const peer = this.peers.get(peerId);
    if (peer?.audioEl) peer.audioEl.volume = clamped;
  }

  getPeerVolume(peerId) {
    return this.peerVolumes.has(peerId) ? this.peerVolumes.get(peerId) : 1;
  }

  getSpeakingIds() {
    const ids = new Set();
    if (this.localSpeaking) ids.add('__self__');
    for (const [id, p] of this.peers) {
      if (p.speaking) ids.add(id);
    }
    return ids;
  }

  createPeer(peerId) {
    if (this.peers.has(peerId)) return this.peers.get(peerId);

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.volume = this.getPeerVolume(peerId);
    this.audioSink.appendChild(audioEl);

    const entry = {
      pc,
      audioEl,
      pendingCandidates: [],
      analyser: null,
      speaking: false,
    };
    this.peers.set(peerId, entry);

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.send({
          type: 'voice:signal',
          targetId: peerId,
          signal: { type: 'ice', candidate: e.candidate },
        });
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams?.[0] || new MediaStream([e.track]);
      audioEl.srcObject = stream;
      audioEl.play().catch(() => {});
      try {
        const ctx = this.ensureAudioCtx();
        if (ctx) {
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          entry.analyser = { analyser, data: new Uint8Array(analyser.frequencyBinCount) };
        }
      } catch {}
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.removePeer(peerId);
      }
    };

    return entry;
  }

  removePeer(peerId) {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    try {
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close();
    } catch {}
    entry.audioEl.srcObject = null;
    entry.audioEl.remove();
    this.peers.delete(peerId);
    this.onSpeakingChange?.(this.getSpeakingIds());
  }

  // Existing peers receive peer-joined and initiate the WebRTC offer (prevents glare)
  async handlePeerJoined(peerId) {
    if (!this.active || !peerId) return;
    const entry = this.createPeer(peerId);
    try {
      const offer = await entry.pc.createOffer();
      await entry.pc.setLocalDescription(offer);
      this.send({
        type: 'voice:signal',
        targetId: peerId,
        signal: { type: 'offer', sdp: entry.pc.localDescription },
      });
    } catch (err) {
      console.warn('[voice] offer error:', err);
    }
  }

  handlePeerLeft(peerId) {
    this.removePeer(peerId);
  }

  async handleSignal(fromId, signal) {
    if (!this.active || !fromId || !signal) return;
    const entry = this.createPeer(fromId);
    const { pc } = entry;

    try {
      if (signal.type === 'offer') {
        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        for (const c of entry.pendingCandidates) {
          await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        entry.pendingCandidates = [];
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.send({
          type: 'voice:signal',
          targetId: fromId,
          signal: { type: 'answer', sdp: pc.localDescription },
        });
      } else if (signal.type === 'answer') {
        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        for (const c of entry.pendingCandidates) {
          await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
        }
        entry.pendingCandidates = [];
      } else if (signal.type === 'ice' && signal.candidate) {
        if (pc.remoteDescription && pc.remoteDescription.type) {
          await pc.addIceCandidate(new RTCIceCandidate(signal.candidate)).catch(() => {});
        } else {
          entry.pendingCandidates.push(signal.candidate);
        }
      }
    } catch (err) {
      console.warn('[voice] signal error:', err);
    }
  }

  computeEnergy(obj) {
    if (!obj) return 0;
    obj.analyser.getByteFrequencyData(obj.data);
    let sum = 0;
    for (let i = 0; i < obj.data.length; i++) sum += obj.data[i];
    return sum / obj.data.length;
  }

  startMeter() {
    if (this.meterTimer) clearInterval(this.meterTimer);
    this.meterTimer = setInterval(() => {
      if (!this.active) return;
      let changed = false;

      if (this.localAnalyser && !this.muted) {
        const speaking = this.computeEnergy(this.localAnalyser) > 16;
        if (speaking !== this.localSpeaking) {
          this.localSpeaking = speaking;
          changed = true;
        }
      } else if (this.localSpeaking) {
        this.localSpeaking = false;
        changed = true;
      }

      for (const entry of this.peers.values()) {
        if (!entry.analyser) continue;
        const speaking = this.computeEnergy(entry.analyser) > 14;
        if (speaking !== entry.speaking) {
          entry.speaking = speaking;
          changed = true;
        }
      }

      if (changed) this.onSpeakingChange?.(this.getSpeakingIds());
    }, 150);
  }
}
