'use client';

import React, { use, useCallback, useEffect, useRef, useState } from 'react';
import { Lock, Volume1, Volume2 } from 'lucide-react';
import { useConsole } from '@/lib/console';
import { b64ToBytes, createE2eSession, decryptChunk, decryptChunkBytes, deriveSessionKey, type E2eSession } from '@/lib/screenCrypto';

interface NalUnit { type: number; data: Uint8Array; }

function parseNals(bytes: Uint8Array): NalUnit[] {
  const units: NalUnit[] = [];
  const starts: { index: number; length: number }[] = [];
  let i = 0;
  while (i + 3 < bytes.length) {
    if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 0 && bytes[i + 3] === 1) {
      starts.push({ index: i, length: 4 });
      i += 4;
    } else if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1) {
      starts.push({ index: i, length: 3 });
      i += 3;
    } else {
      i += 1;
    }
  }
  for (let s = 0; s < starts.length; s += 1) {
    const { index, length } = starts[s];
    const end = s + 1 < starts.length ? starts[s + 1].index : bytes.length;
    const data = bytes.subarray(index + length, end);
    if (data.length) units.push({ type: data[0] & 0x1f, data });
  }
  return units;
}

function extractSpsPps(bytes: Uint8Array): { sps?: Uint8Array; pps?: Uint8Array } {
  let sps: Uint8Array | undefined;
  let pps: Uint8Array | undefined;
  for (const nal of parseNals(bytes)) {
    if (nal.type === 7 && !sps) sps = nal.data;
    if (nal.type === 8 && !pps) pps = nal.data;
  }
  return { sps, pps };
}

function buildAvcC(sps: Uint8Array, pps: Uint8Array): Uint8Array {
  // avcC layout: 8-byte header (incl. SPS length) + SPS + 3-byte PPS header + PPS.
  const out = new Uint8Array(8 + sps.length + 3 + pps.length);
  out[0] = 1;
  out[1] = sps[1] ?? 0x42;
  out[2] = sps[2] ?? 0;
  out[3] = sps[3] ?? 0x1f;
  out[4] = 0xff;
  out[5] = 0xe1;
  out[6] = (sps.length >> 8) & 0xff;
  out[7] = sps.length & 0xff;
  out.set(sps, 8);
  const ppsAt = 8 + sps.length;
  out[ppsAt] = 1;
  out[ppsAt + 1] = (pps.length >> 8) & 0xff;
  out[ppsAt + 2] = pps.length & 0xff;
  out.set(pps, ppsAt + 3);
  return out;
}

/** Annex-B (start-code) NAL units -> AVCC (length-prefixed) sample payload. */
function annexbToAvcc(bytes: Uint8Array): Uint8Array {
  const units = parseNals(bytes).filter((n) => n.type !== 7 && n.type !== 8 && n.type !== 9);
  const total = units.reduce((sum, n) => sum + 4 + n.data.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const unit of units) {
    out[offset] = (unit.data.length >> 24) & 0xff;
    out[offset + 1] = (unit.data.length >> 16) & 0xff;
    out[offset + 2] = (unit.data.length >> 8) & 0xff;
    out[offset + 3] = unit.data.length & 0xff;
    out.set(unit.data, offset + 4);
    offset += 4 + unit.data.length;
  }
  return out;
}

function codecStringFromSps(sps: Uint8Array): string {
  const hex = (b: number) => b.toString(16).padStart(2, '0');
  return `avc1.${hex(sps[1] ?? 0x42)}${hex(sps[2] ?? 0)}${hex(sps[3] ?? 0x1f)}`;
}

const webCodecsSupported = () => typeof VideoDecoder !== 'undefined';

function normalizedPoint(img: HTMLElement, clientX: number, clientY: number) {
  const rect = img.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
  };
}

export default function DeviceMirrorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { sendCommand, runCommand, sendRaw, subscribe, requestScreenFrame, toast, connected } = useConsole();

  const [resolution, setResolution] = useState(720);
  const [fps, setFps] = useState(30);
  const [quality, setQuality] = useState(70);
  const [audio, setAudio] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('phonelink_mirror_audio') === '1';
    } catch {
      return false;
    }
  });
  const [status, setStatus] = useState('screen sharing off — click Start Mirror and approve on phone');
  const [streaming, setStreaming] = useState(false);
  const [hasFrame, setHasFrame] = useState(false);
  const [text, setText] = useState('');
  const [volume, setVolume] = useState(0.8);
  const [muted, setMuted] = useState(false);
  const [e2eState, setE2eState] = useState<'off' | 'negotiating' | 'encrypted' | 'unsupported'>('off');

  const imgRef = useRef<HTMLImageElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const streamingRef = useRef(false);
  const sendRawRef = useRef(sendRaw);
  sendRawRef.current = sendRaw;
  const idRef = useRef(id);
  idRef.current = id;
  const e2eRef = useRef<E2eSession | null>(null);
  const decryptChainRef = useRef<Promise<void>>(Promise.resolve());
  const objectUrlRef = useRef<string | null>(null);
  const helloRetryRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const plainSeenRef = useRef(false);
  const e2eStartedAtRef = useRef(0);
  // Audio playback: the phone captures 48kHz stereo PCM16 and streams it
  // E2E-encrypted (kind 2). Decrypted chunks are scheduled sample-accurately
  // on the AudioContext timeline with a small jitter buffer.
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioNextTimeRef = useRef(0);
  const audioLastSeqRef = useRef(-1);
  const audioDecoderRef = useRef<AudioDecoder | null>(null);
  const audioDecKeyRef = useRef('');
  const audioTsRef = useRef(0);
  // Separate decrypt queue for audio so it never waits behind video
  // decrypts (and vice versa). Key derivation stays on the video chain;
  // audio callbacks await keyReadyRef, resolved once derivation finishes.
  const audioChainRef = useRef<Promise<void>>(Promise.resolve());
  const keyReadyRef = useRef<Promise<void> | null>(null);
  const keyResolveRef = useRef<(() => void) | null>(null);
  const decodeFailuresRef = useRef(0);
  // PTS tracking (microseconds, agent encoder clock): newest pts seen,
  // last timestamp handed to the decoder (must be strictly increasing),
  // decrypt/decode backlog depth, and count of shed stale delta frames.
  const latestPtsRef = useRef(0);
  const lastDecodedTsRef = useRef(0);
  const pendingVideoRef = useRef(0);
  const droppedVideoRef = useRef(0);
  // Stall detection: wall-clock arrival of the last video frame + last
  // on-demand keyframe request (throttled), for gap-triggered resync.
  const lastFrameAtRef = useRef(0);
  const keyframeReqAtRef = useRef(0);
  const decoderRef = useRef<VideoDecoder | null>(null);
  const decoderKeyRef = useRef<string | null>(null);
  // A/V sync anchors: latest video frame's (encoder pts, device wall at)
  // and the AudioContext time at which that frame was actually rendered.
  // Audio packets carry the same device wall clock, so their target pts
  // can be mapped onto the render timeline and scheduled sample-aligned
  // with the picture instead of free-running on a jitter clock.
  const videoAnchorRef = useRef({ ptsUs: 0, atMs: 0 });
  const videoOutputAnchorRef = useRef({ ptsUs: 0, ctxTime: 0 });
  const audioAtQueueRef = useRef<number[]>([]);
  const pendingSpsRef = useRef<{ sps?: Uint8Array; pps?: Uint8Array }>({});
  const h264ActiveRef = useRef(false);
  const [h264Active, setH264Active] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const statRef = useRef({ frames: 0, bytes: 0, windowStart: Date.now() });
  const [streamStats, setStreamStats] = useState<{ fps: number; kbps: number; decodeQueue: number; dropped: number } | null>(null);

  const noteFrame = useCallback((byteCount: number) => {
    const s = statRef.current;
    s.frames += 1;
    s.bytes += byteCount;
    const now = Date.now();
    const elapsed = now - s.windowStart;
    if (elapsed >= 1000) {
      let decodeQueue = 0;
      try {
        const dec = decoderRef.current;
        decodeQueue = dec && dec.state === 'configured' ? dec.decodeQueueSize : 0;
      } catch { /* ignore */ }
      setStreamStats({
        fps: Math.round((s.frames * 1000) / elapsed),
        kbps: Math.round(((s.bytes * 8) / elapsed) * 10) / 10,
        decodeQueue,
        dropped: droppedVideoRef.current,
      });
      s.frames = 0;
      s.bytes = 0;
      s.windowStart = now;
    }
  }, []);

  const drawBytes = useCallback(async (bytes: Uint8Array, width?: number, height?: number, encrypted = false) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/jpeg' }));
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.drawImage(bmp, 0, 0);
      bmp.close();
      canvas.classList.remove('hidden');
      setHasFrame(true);
      const size = width && height ? ` · ${width}×${height}` : '';
      setStatus(encrypted ? `streaming (E2E encrypted)${size}` : `streaming${size}`);
    } catch {
      // Fall back to <img> rendering for frame formats createImageBitmap rejects.
      const img = imgRef.current;
      if (!img) return;
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/jpeg' }));
      const old = objectUrlRef.current;
      objectUrlRef.current = url;
      img.src = url;
      img.classList.remove('hidden');
      canvas.classList.add('hidden');
      if (old) URL.revokeObjectURL(old);
      setHasFrame(true);
    }
  }, []);

  const renderFrame = useCallback((msg: any) => {
    if (!msg?.b64) return;
    noteFrame(msg.b64.length);
    void drawBytes(b64ToBytes(msg.b64), msg.width, msg.height, false);
  }, [drawBytes, noteFrame]);

  const renderDecrypted = useCallback((bytes: Uint8Array, width?: number, height?: number) => {
    noteFrame(bytes.byteLength);
    void drawBytes(bytes, width, height, true);
  }, [drawBytes, noteFrame]);

  const ensureAudioCtx = useCallback((): AudioContext | null => {
    try {
      if (!audioCtxRef.current) {
        const Ctor = window.AudioContext || (window as any).webkitAudioContext;
        if (!Ctor) return null;
        audioCtxRef.current = new Ctor({ latencyHint: 'playback' });
        audioNextTimeRef.current = 0;
        audioLastSeqRef.current = -1;
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
      return ctx;
    } catch {
      return null;
    }
  }, []);

  const closeAudio = useCallback(() => {
    try { void audioCtxRef.current?.close().catch(() => undefined); } catch { /* ignore */ }
    audioCtxRef.current = null;
    audioNextTimeRef.current = 0;
    audioLastSeqRef.current = -1;
    try {
      if (audioDecoderRef.current && audioDecoderRef.current.state !== 'closed') audioDecoderRef.current.close();
    } catch { /* ignore */ }
    audioDecoderRef.current = null;
    audioDecKeyRef.current = '';
    audioTsRef.current = 0;
    audioAtQueueRef.current = [];
  }, []);

  const scheduleAudioBuffer = useCallback((buffer: AudioBuffer, deviceAtMs = 0) => {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      let t = audioNextTimeRef.current;
      // A/V sync: map this chunk's device capture time onto the video pts
      // timeline, then onto the AudioContext clock via the last rendered
      // frame's anchor. Keeps audio locked to the picture instead of
      // drifting on an independent jitter clock. Falls back to plain
      // jitter buffering when no anchor exists yet or the mapping is off.
      let mapped: number | null = null;
      const vAt = videoAnchorRef.current;
      const vOut = videoOutputAnchorRef.current;
      if (deviceAtMs > 0 && vAt.atMs > 0 && vAt.ptsUs > 0 && vOut.ptsUs > 0) {
        const targetPtsUs = vAt.ptsUs + (deviceAtMs - vAt.atMs) * 1000;
        const m = vOut.ctxTime + (targetPtsUs - vOut.ptsUs) / 1e6;
        if (Number.isFinite(m) && m > now - 0.5 && m < now + 0.3) mapped = m;
      }
      if (mapped !== null) {
        if (!t) {
          t = Math.max(mapped, now + 0.03);
        } else if (mapped > t + 0.25) {
          t = mapped; // fallen behind the video clock: jump back into sync
        } else if (t > now + 0.3) {
          // Sequence ran ahead after bursty arrivals: pull back toward the
          // sync point (bounded small gap) instead of compounding latency.
          t = Math.max(mapped, now + 0.03);
        } else {
          t = Math.max(t, now + 0.01); // keep sequence, never schedule in the past
        }
      } else if (!t || t < now || t - now > 0.3) {
        // (Re)prime the jitter buffer when idle or badly behind/ahead.
        t = now + 0.08;
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.start(t);
      audioNextTimeRef.current = t + buffer.duration;
    } catch {
      // Playback hiccup: drop this chunk, the stream continues.
    }
  }, [ensureAudioCtx]);

  const playPcmChunk = useCallback((plain: Uint8Array, sampleRate = 48000, channels = 2, deviceAtMs = 0) => {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const ch = Math.max(1, Math.min(2, channels || 2));
    const frames = Math.floor(plain.byteLength / (2 * ch));
    if (frames <= 0) return;
    try {
      const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
      const buffer = ctx.createBuffer(ch, frames, sampleRate || 48000);
      for (let c = 0; c < ch; c += 1) {
        const out = buffer.getChannelData(c);
        for (let i = 0; i < frames; i += 1) {
          out[i] = view.getInt16((i * ch + c) * 2, true) / 32768;
        }
      }
      scheduleAudioBuffer(buffer, deviceAtMs);
    } catch {
      // Playback hiccup: drop this chunk, the stream continues.
    }
  }, [ensureAudioCtx, scheduleAudioBuffer]);

  // WebCodecs descriptions must be the bare 19-byte OpusHead. Some OMX
  // encoders send a longer csd-0 blob with the OpusHead embedded; extract
  // it, or synthesize a canonical head from the stream format.
  const sanitizeOpusHead = (raw: Uint8Array, sampleRate: number, channels: number): Uint8Array => {
    const magic = new TextEncoder().encode('OpusHead');
    let idx = -1;
    if (raw.length >= magic.length) {
      outer: for (let i = 0; i <= raw.length - magic.length; i += 1) {
        for (let j = 0; j < magic.length; j += 1) {
          if (raw[i + j] !== magic[j]) continue outer;
        }
        idx = i;
        break;
      }
    }
    if (idx >= 0 && raw.length - idx >= 19) return raw.slice(idx, idx + 19);
    if (raw.length === 19) return raw;
    const head = new Uint8Array(19);
    head.set(magic, 0);
    head[8] = 1;
    head[9] = channels;
    new DataView(head.buffer).setUint32(12, sampleRate, true);
    return head;
  };

  const ensureAudioDecoder = useCallback((meta: { sampleRate?: number; channels?: number; opusHead?: unknown }) => {
    if (typeof AudioDecoder === 'undefined') return null;
    const sampleRate = Number(meta.sampleRate) || 48000;
    const channels = Math.max(1, Math.min(2, Number(meta.channels) || 2));
    const headB64 = meta.opusHead ? String(meta.opusHead) : '';
    const key = `${sampleRate}|${channels}|${headB64}`;
    const existing = audioDecoderRef.current;
    if (existing && audioDecKeyRef.current === key && existing.state !== 'closed') return existing;
    try {
      if (existing && existing.state !== 'closed') existing.close();
    } catch { /* ignore */ }
    const dec = new AudioDecoder({
      output: (data) => {
        try {
          const ctx = ensureAudioCtx();
          if (!ctx) { data.close(); return; }
          const frames = data.numberOfFrames;
          const buffer = ctx.createBuffer(data.numberOfChannels, frames, data.sampleRate);
          for (let c = 0; c < data.numberOfChannels; c += 1) {
            const chData = buffer.getChannelData(c);
            try {
              const tmp = new Float32Array(frames);
              data.copyTo(tmp, { planeIndex: c, format: 'f32-planar' });
              chData.set(tmp);
            } catch {
              const tmp = new Int16Array(frames);
              data.copyTo(tmp, { planeIndex: c, format: 's16-planar' });
              for (let i = 0; i < frames; i += 1) chData[i] = tmp[i] / 32768;
            }
          }
          scheduleAudioBuffer(buffer, audioAtQueueRef.current.shift() || 0);
        } catch {
          // drop decoded chunk
        } finally {
          try { data.close(); } catch { /* ignore */ }
        }
      },
      error: () => {
        try { audioDecoderRef.current?.close(); } catch { /* ignore */ }
        audioDecoderRef.current = null;
        audioDecKeyRef.current = '';
      },
    });
    try {
      const config: AudioDecoderConfig = { codec: 'opus', sampleRate, numberOfChannels: channels };
      if (headB64) config.description = sanitizeOpusHead(b64ToBytes(headB64), sampleRate, channels);
      dec.configure(config);
    } catch {
      try { dec.close(); } catch { /* ignore */ }
      return null;
    }
    audioDecoderRef.current = dec;
    audioDecKeyRef.current = key;
    audioTsRef.current = 0;
    return dec;
  }, [ensureAudioCtx, scheduleAudioBuffer]);

  const playOpusChunk = useCallback((plain: Uint8Array, meta: { sampleRate?: number; channels?: number; opusHead?: unknown; at?: unknown }) => {
    const dec = ensureAudioDecoder(meta);
    if (!dec || dec.state !== 'configured') return;
    audioAtQueueRef.current.push(Number(meta.at) || 0);
    try {
      dec.decode(new EncodedAudioChunk({
        type: 'key',
        timestamp: audioTsRef.current,
        data: plain as BufferSource,
      }));
      audioTsRef.current += 20000; // 20ms capture chunks
    } catch {
      audioAtQueueRef.current.pop();
      // drop chunk
    }
  }, [ensureAudioDecoder]);

  const handleBinaryPacket = useCallback((buf: Uint8Array) => {
    if (buf.length < 3) return;
    const kind = buf[0];
    const headerLen = (buf[1] << 8) | buf[2];
    if (3 + headerLen > buf.length) return;
    let header: any;
    try {
      header = JSON.parse(new TextDecoder().decode(buf.subarray(3, 3 + headerLen)));
    } catch { return; }
    const cipher = buf.subarray(3 + headerLen);
    if (kind === 3) {
      // H.264 codec config (SPS/PPS), encrypted like frames.
      decryptChainRef.current = decryptChainRef.current.then(async () => {
        const sess = e2eRef.current;
        if (!sess || !sess.aesKey || header.sessionId !== sess.sessionId) return;
        try {
          const plain = await decryptChunkBytes(sess, 'h264cfg', 0, b64ToBytes(String(header.iv || '')), cipher);
          const { sps, pps } = extractSpsPps(plain);
          if (sps) pendingSpsRef.current.sps = sps;
          if (pps) pendingSpsRef.current.pps = pps;
          ensureDecoder(header, plain);
        } catch {
          setStatus('E2E decryption failed — stream key mismatch, restart mirror');
        }
      });
      return;
    }
    if (kind === 1) {
      const pts = Number(header.pts) || 0;
      const atMs = Number(header.at) || 0;
      if (pts) latestPtsRef.current = Math.max(latestPtsRef.current, pts);
      // Stall resync: a >700ms arrival gap means frames were lost/dropped
      // upstream — ask the phone for an immediate keyframe (throttled 2s)
      // instead of waiting out the GOP with a frozen picture.
      const nowMs = Date.now();
      const gapMs = lastFrameAtRef.current ? nowMs - lastFrameAtRef.current : 0;
      lastFrameAtRef.current = nowMs;
      if (header.h264 === true && gapMs > 700 && nowMs - keyframeReqAtRef.current > 2000) {
        keyframeReqAtRef.current = nowMs;
        sendRawRef.current({ t: 'control', deviceId: idRef.current, cmd: 'screen_keyframe', args: {} });
      }
      if (pts > 0 && atMs > 0) videoAnchorRef.current = { ptsUs: pts, atMs };
      // Backlog policy: shed stale delta frames when the decoder queue or
      // decrypt chain is deep instead of piling up latency (keyframe
      // resync is at most ~1s away, or on-demand via screen_keyframe).
      // Age-based shedding: a delta >250ms behind the newest frame is
      // worthless — drop it rather than decode stale pictures. Keyframes
      // always go through; a keyframe arriving behind a huge decoder
      // queue flushes the decoder so the fresh frame renders immediately.
      const decNow = decoderRef.current;
      let decodeQueue = 0;
      try { decodeQueue = decNow && decNow.state === 'configured' ? decNow.decodeQueueSize : 0; } catch { decodeQueue = 0; }
      if (header.h264 === true && header.key === true && decodeQueue > 16 && decNow) {
        try { decNow.close(); } catch { /* ignore */ }
        if (decoderRef.current === decNow) {
          decoderRef.current = null;
          decoderKeyRef.current = null;
        }
      } else if (
        header.h264 === true && header.key !== true && pts > 0 &&
        (decodeQueue > 4 || latestPtsRef.current - pts > 250_000)
      ) {
        droppedVideoRef.current += 1;
        return;
      }
      pendingVideoRef.current += 1;
      decryptChainRef.current = decryptChainRef.current.then(async () => {
        try {
          const sess = e2eRef.current;
          if (!sess || !sess.aesKey || header.sessionId !== sess.sessionId) return;
          const seq = Number(header.seq) || 0;
          if (seq <= sess.lastSeq) return;
          try {
            const plain = await decryptChunkBytes(sess, 'frame', seq, b64ToBytes(String(header.iv || '')), cipher);
            sess.lastSeq = seq;
            if (header.h264 === true) {
              noteFrame(plain.byteLength);
              if (!ensureDecoder(header, plain)) return; // waiting for SPS/PPS or keyframe setup
              const avcc = annexbToAvcc(plain);
              if (!avcc.length) return;
              try {
                const dec = decoderRef.current;
                // Some browsers throw when decoding on a closed/unconfigured
                // decoder (e.g. first chunk racing configure). Skip quietly
                // and let the next keyframe reconfigure instead of alarming.
                if (!dec || (dec as any).state !== 'configured') return;
                // Prefer the encoder PTS; WebCodecs requires strictly
                // increasing timestamps, so clamp against the last used.
                const rawTs = pts > 0 ? Math.round(pts) : Math.round(performance.now() * 1000);
                const ts = Math.max(rawTs, lastDecodedTsRef.current + 1);
                lastDecodedTsRef.current = ts;
                dec.decode(new EncodedVideoChunk({
                  type: header.key === true ? 'key' : 'delta',
                  timestamp: ts,
                  data: avcc as BufferSource,
                }));
              } catch {
                decodeFailuresRef.current += 1;
                try { decoderRef.current?.close(); } catch { /* ignore */ }
                decoderRef.current = null;
                decoderKeyRef.current = null;
                if (decodeFailuresRef.current >= 3) {
                  setStatus('H.264 decode failed — waiting for next keyframe');
                }
              }
              return;
            }
            renderDecrypted(plain, header.width, header.height);
          } catch {
            setStatus('E2E decryption failed — stream key mismatch, restart mirror');
          }
        } finally {
          pendingVideoRef.current = Math.max(0, pendingVideoRef.current - 1);
        }
      });
    }
    if (kind === 2) {
      // Audio: decrypt PCM16 and play it in sequence order (deduped by seq)
      // on its own queue — never blocked behind video decrypts.
      audioChainRef.current = audioChainRef.current.then(async () => {
        if (keyReadyRef.current) await keyReadyRef.current;
        const sess = e2eRef.current;
        if (!sess || !sess.aesKey || header.sessionId !== sess.sessionId) return;
        const seq = Number(header.seq) || 0;
        if (seq <= audioLastSeqRef.current) return;
        audioLastSeqRef.current = seq;
        try {
          const plain = await decryptChunkBytes(sess, 'audio', seq, b64ToBytes(String(header.iv || '')), cipher);
          if (header.codec === 'opus') {
            playOpusChunk(plain, header);
          } else {
            playPcmChunk(plain, Number(header.sampleRate) || 48000, Number(header.channels) || 2, Number(header.at) || 0);
          }
        } catch {
          // Audio decrypt hiccup: drop the chunk, video is unaffected.
        }
      });
    }
  }, [renderDecrypted, playPcmChunk]);

  const sendHello = useCallback(() => {
    const sess = e2eRef.current;
    if (!sess) return;
    sendRaw({
      t: 'screen_e2e_hello', deviceId: id, sessionId: sess.sessionId, pub: sess.pubB64,
      bin: true, h264: webCodecsSupported(),
    });
  }, [id, sendRaw]);

  const closeDecoder = useCallback(() => {
    try { decoderRef.current?.close(); } catch { /* ignore */ }
    decoderRef.current = null;
    decoderKeyRef.current = null;
    pendingSpsRef.current = {};
    h264ActiveRef.current = false;
    setH264Active(false);
  }, []);

  const ensureDecoder = useCallback((header: any, auBytes?: Uint8Array): boolean => {
    if (!webCodecsSupported()) return false;
    const width = Number(header.width) || 0;
    const height = Number(header.height) || 0;
    if (!width || !height) return false;
    const found = auBytes ? extractSpsPps(auBytes) : {};
    if (found.sps) pendingSpsRef.current.sps = found.sps;
    if (found.pps) pendingSpsRef.current.pps = found.pps;
    const { sps, pps } = pendingSpsRef.current;
    const key = `${width}x${height}`;
    if (decoderRef.current && decoderKeyRef.current === key) return true;
    if (!sps || !pps) return false;
    try { decoderRef.current?.close(); } catch { /* ignore */ }
    const decoder = new VideoDecoder({
      output: (frame) => {
        decodeFailuresRef.current = 0;
        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = frame.displayWidth || frame.codedWidth;
          canvas.height = frame.displayHeight || frame.codedHeight;
          const ctx = canvas.getContext('2d');
          if (ctx) ctx.drawImage(frame, 0, 0);
          canvas.classList.remove('hidden');
          const img = imgRef.current;
          if (img) img.classList.add('hidden');
          setHasFrame(true);
          setStatus('streaming (E2E encrypted · H.264)');
        }
        const actx = audioCtxRef.current;
        if (actx && frame.timestamp) {
          videoOutputAnchorRef.current = { ptsUs: frame.timestamp, ctxTime: actx.currentTime };
        }
        frame.close();
      },
      error: (err) => {
        decodeFailuresRef.current += 1;
        if (decodeFailuresRef.current >= 3) {
          setStatus(`H.264 decoder error (${err.message || 'decode failed'}) — waiting for next keyframe`);
        }
        try { decoderRef.current?.close(); } catch { /* ignore */ }
        decoderRef.current = null;
        decoderKeyRef.current = null;
      },
    });
    try {
      decoder.configure({
        codec: codecStringFromSps(sps),
        description: buildAvcC(sps, pps) as BufferSource,
        codedWidth: width,
        codedHeight: height,
        optimizeForLatency: true,
      });
    } catch (err) {
      setStatus(`H.264 decoder setup failed: ${err instanceof Error ? err.message : String(err)}`);
      try { decoder.close(); } catch { /* ignore */ }
      return false;
    }
    decoderRef.current = decoder;
    decoderKeyRef.current = key;
    h264ActiveRef.current = true;
    setH264Active(true);
    return true;
  }, []);

  const ensureE2E = useCallback(async () => {
    if (!e2eRef.current) {
      e2eRef.current = await createE2eSession();
      latestPtsRef.current = 0;
      lastDecodedTsRef.current = 0;
      pendingVideoRef.current = 0;
      droppedVideoRef.current = 0;
      audioTsRef.current = 0;
      audioDecKeyRef.current = '';
      videoAnchorRef.current = { ptsUs: 0, atMs: 0 };
      videoOutputAnchorRef.current = { ptsUs: 0, ctxTime: 0 };
      audioAtQueueRef.current = [];
      keyReadyRef.current = null;
      keyResolveRef.current = null;
      audioChainRef.current = Promise.resolve();
      e2eStartedAtRef.current = Date.now();
      setE2eState('negotiating');
      if (helloRetryRef.current) clearInterval(helloRetryRef.current);
      helloRetryRef.current = setInterval(() => {
        const sess = e2eRef.current;
        if (!sess || sess.aesKey) return;
        sendHello();
        if (plainSeenRef.current && Date.now() - e2eStartedAtRef.current > 10000) {
          setE2eState('unsupported');
        }
      }, 1200);
    }
    const sess = e2eRef.current;
    // Never re-hello a negotiated session: the phone rotates its keypair on
    // every fresh hello, which would strand this browser on the old key.
    if (!sess.aesKey) sendHello();
  }, [sendHello]);

  const handleEncryptedFrame = useCallback((msg: any) => {
    decryptChainRef.current = decryptChainRef.current.then(async () => {
      const sess = e2eRef.current;
      if (!sess || !sess.aesKey || msg.sessionId !== sess.sessionId) return;
      const seq = Number(msg.seq) || 0;
      if (seq <= sess.lastSeq) return;
      try {
        const plain = await decryptChunk(sess, 'frame', msg);
        sess.lastSeq = seq;
        renderDecrypted(plain, msg.width, msg.height);
      } catch {
        setStatus('E2E decryption failed — stream key mismatch, restart mirror');
      }
    });
  }, [renderDecrypted]);

  // Subscribe to frames for this device while mounted. Starts (or resumes)
  // the E2E handshake; plaintext frames are refused once a session exists.
  useEffect(() => {
    const off = subscribe((msg) => {
      if (msg.t === '__binary') { handleBinaryPacket(msg.buf); return; }
      if (msg.deviceId && msg.deviceId !== id) return;
      if (msg.t === 'screen_e2e_ack') {
        const sess = e2eRef.current;
        if (!sess || msg.sessionId !== sess.sessionId) return;
        const phonePub = String(msg.pub || '');
        if (sess.aesKey && sess.phonePubB64 === phonePub) return; // duplicate ack, same key epoch
        if (!keyReadyRef.current) {
          keyReadyRef.current = new Promise<void>((resolve) => { keyResolveRef.current = resolve; });
        }
        decryptChainRef.current = decryptChainRef.current.then(async () => {
          try {
            sess.aesKey = await deriveSessionKey(sess, phonePub);
            sess.phonePubB64 = phonePub;
            sess.lastSeq = -1;
            if (helloRetryRef.current) { clearInterval(helloRetryRef.current); helloRetryRef.current = null; }
            setE2eState('encrypted');
            setStatus('encrypted stream negotiated — waiting for first frame');
          } catch {
            setStatus('E2E handshake failed');
            setE2eState('negotiating');
          } finally {
            keyResolveRef.current?.();
          }
        });
      } else if (msg.t === 'screen_frame_enc') {
        handleEncryptedFrame(msg);
      } else if (msg.t === 'screen_audio_enc') {
        if (e2eRef.current?.aesKey) setE2eState('encrypted');
        // Text-path fallback (non-binary sessions): decrypt + play too.
        audioChainRef.current = audioChainRef.current.then(async () => {
          if (keyReadyRef.current) await keyReadyRef.current;
          const sess = e2eRef.current;
          if (!sess || !sess.aesKey || msg.sessionId !== sess.sessionId) return;
          const seq = Number(msg.seq) || 0;
          if (seq <= audioLastSeqRef.current) return;
          audioLastSeqRef.current = seq;
          try {
            const enc = msg as unknown as { seq?: number; iv?: string; data?: string; codec?: string; opusHead?: string; at?: number; sampleRate?: number; channels?: number };
            const plain = await decryptChunk(sess, 'audio', {
              seq: Number(enc.seq) || 0,
              iv: String(enc.iv || ''),
              data: String(enc.data || ''),
            });
            if (enc.codec === 'opus') {
              playOpusChunk(plain, enc);
            } else {
              playPcmChunk(plain, Number(enc.sampleRate) || 48000, Number(enc.channels) || 2, Number(enc.at) || 0);
            }
          } catch {
            // drop chunk
          }
        });
      } else if (msg.t === 'screen_frame') {
        if (e2eRef.current) {
          // E2E was requested: never render plaintext stream data.
          plainSeenRef.current = true;
          return;
        }
        renderFrame(msg);
      } else if (msg.t === 'screen_state') {
        streamingRef.current = Boolean(msg.streaming);
        setStreaming(Boolean(msg.streaming));
        if (!msg.streaming) closeAudio();
        setStatus(msg.streaming ? 'screen streaming active' : 'screen sharing off');
        if (msg.streaming && e2eRef.current && !e2eRef.current.aesKey) sendHello();
      } else if (msg.t === 'screen_audio_state' && msg.enabled) {
        setStatus(`screen streaming active · audio ${msg.sampleRate || 48000} Hz`);
      }
    });
    void ensureE2E();
    return () => {
      off();
      sendRaw({ t: 'subscribe_screen', deviceId: null });
      if (helloRetryRef.current) { clearInterval(helloRetryRef.current); helloRetryRef.current = null; }
      closeDecoder();
      closeAudio();
      e2eRef.current = null;
      if (objectUrlRef.current) { URL.revokeObjectURL(objectUrlRef.current); objectUrlRef.current = null; }
    };
  }, [id, subscribe, sendRaw, renderFrame, ensureE2E, handleEncryptedFrame, sendHello, handleBinaryPacket, closeDecoder]);

  // (Re)subscribe whenever the admin socket (re)connects: a subscribe sent
  // while the socket was still CONNECTING is dropped by sendRaw, which would
  // otherwise leave this page unsubscribed (no acks, no frames) forever.
  useEffect(() => {
    if (!connected) return;
    sendRaw({ t: 'subscribe_screen', deviceId: id });
    const sess = e2eRef.current;
    if (sess && !sess.aesKey) sendHello();
  }, [connected, id, sendRaw, sendHello]);

  // Pointer gestures (tap/swipe/scroll) directly on the mirror canvas/img.
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const img = (canvasRef.current || imgRef.current) as any;
    if (!img) return;
    let dragStart: { x: number; y: number } | null = null;
    let dragging = false;

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      try { img.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      dragStart = normalizedPoint(img, e.clientX, e.clientY);
      dragging = false;
    };
    const onMove = (e: PointerEvent) => {
      if (!dragStart) return;
      const p = normalizedPoint(img, e.clientX, e.clientY);
      if (Math.abs(p.x - dragStart.x) > 0.02 || Math.abs(p.y - dragStart.y) > 0.02) dragging = true;
    };
    const onUp = (e: PointerEvent) => {
      if (!dragStart) return;
      const p = normalizedPoint(img, e.clientX, e.clientY);
      const ctl = sendRawRef.current;
      if (dragging) {
        ctl({ t: 'control', deviceId: idRef.current, cmd: 'swipe', args: { x1: dragStart.x, y1: dragStart.y, x2: p.x, y2: p.y, normalized: true, durationMs: 250 } });
      } else {
        ctl({ t: 'control', deviceId: idRef.current, cmd: 'tap', args: { x: p.x, y: p.y, normalized: true } });
      }
      dragStart = null;
      dragging = false;
    };
    const onCancel = () => { dragStart = null; dragging = false; };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = normalizedPoint(img, e.clientX, e.clientY);
      sendRawRef.current({ t: 'control', deviceId: idRef.current, cmd: 'scroll', args: { x: p.x, y: p.y, normalized: true, direction: e.deltaY > 0 ? -1 : 1 } });
    };

    img.addEventListener('pointerdown', onDown);
    img.addEventListener('pointermove', onMove);
    img.addEventListener('pointerup', onUp);
    img.addEventListener('pointercancel', onCancel);
    img.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      img.removeEventListener('pointerdown', onDown);
      img.removeEventListener('pointermove', onMove);
      img.removeEventListener('pointerup', onUp);
      img.removeEventListener('pointercancel', onCancel);
      img.removeEventListener('wheel', onWheel);
    };
  }, [hasFrame]);

  // Keyboard shortcuts while on this page (Escape → back, Home → home).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const map: Record<string, string> = { Escape: 'back', Home: 'home' };
      if (map[e.key]) {
        e.preventDefault();
        sendRaw({ t: 'control', deviceId: id, cmd: 'key', args: { key: map[e.key] } });
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [id, sendRaw]);

  // Fast control channel: gestures/keys go straight over the admin
  // WebSocket to the device (no HTTP round trip, no command log).
  const control = (cmdName: string, args: Record<string, unknown>) => {
    sendRaw({ t: 'control', deviceId: id, cmd: cmdName, args });
  };

  const startMirror = async () => {
    // Create/resume the AudioContext inside the click gesture so browser
    // autoplay policies let scheduled audio playback start immediately.
    if (audio) ensureAudioCtx();
    else toast('Audio is OFF — no sound will play. Turn on Audio before Start to hear the device.', 'warn');
    await ensureE2E();
    const data = await runCommand(id, 'screen_start', { width: resolution, fps, quality, audio, h264: webCodecsSupported() }, { silent: true });
    if (!data) return;
    sendRaw({ t: 'subscribe_screen', deviceId: id });
    setStatus('screen_start sent — approve the capture prompt on the phone');
    toast('Screen start requested', 'ok');
  };

  const stopMirror = async () => {
    await runCommand(id, 'screen_stop', {}, { silent: true });
    sendRaw({ t: 'subscribe_screen', deviceId: null });
    streamingRef.current = false;
    setStreaming(false);
    // Keep the last frame on screen (frozen) instead of blanking: reopening
    // the mirror then shows a picture instantly while the new session
    // negotiates, instead of a black canvas until the first keyframe.
    if (objectUrlRef.current) { URL.revokeObjectURL(objectUrlRef.current); objectUrlRef.current = null; }
    closeDecoder();
    closeAudio();
    setStatus('screen sharing off');
    toast('Screen stopped', 'ok');
  };

  const applyOptions = async () => {
    if (!streamingRef.current) {
      toast('Options saved — they apply on next Start Mirror', 'info');
      return;
    }
    const data = await runCommand(id, 'screen_options', { width: resolution, fps, quality });
    if (data) toast(`Options applied: ${data.width}p @ ${data.fps}fps`, 'ok');
  };

  const takeScreenshot = async () => {
    if (h264ActiveRef.current) {
      const canvas = canvasRef.current;
      if (!canvas || !hasFrame) { toast('Screenshot failed: no H.264 frame yet', 'error'); return; }
      canvas.toBlob((blob) => {
        if (!blob) { toast('Screenshot failed: canvas empty', 'error'); return; }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `phonelink-${Date.now()}.jpg`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        toast('Screenshot saved (canvas snapshot)', 'ok');
      }, 'image/jpeg', 0.85);
      return;
    }
    const res = await requestScreenFrame(id);
    if (res.ok && res.frame?.enc === 'aes-gcm-p256') {
      const sess = e2eRef.current;
      if (!sess?.aesKey || res.frame.sessionId !== sess.sessionId) {
        toast('Screenshot failed: encrypted frame for a different session', 'error');
        return;
      }
      try {
        const plain = await decryptChunk(sess, 'frame', res.frame);
        renderDecrypted(plain, res.frame.width, res.frame.height);
        toast('Screenshot captured', 'ok');
      } catch {
        toast('Screenshot failed: E2E decryption failed', 'error');
      }
    } else if (res.ok && res.frame?.b64 && !e2eRef.current) {
      renderFrame(res.frame);
      toast('Screenshot captured', 'ok');
    } else {
      toast(`Screenshot failed: ${res.err || 'no frame'}`, 'error');
    }
  };

  const sendText = async () => {
    if (!text) return;
    const data = await runCommand(id, 'text', { text }, { silent: true });
    if (data?.ok) { setText(''); toast('Text sent', 'ok'); }
    else toast('Text not accepted by any field', 'warn');
  };

  return (
    <div className="mirror-workspace">
      <aside className="mirror-panel" aria-label="Remote controls">
        <section className="mirror-group">
          <h3>Session</h3>
          <div className="mirror-startstop">
            <button className="primary" onClick={startMirror}>Start Mirror</button>
            <button className="ghost" onClick={stopMirror}>Stop</button>
          </div>
          <div className="mirror-badges">
            {streaming ? <span className="badge ok">streaming</span> : null}
            {e2eState === 'encrypted' ? <span className="badge ok"><Lock size={12} aria-hidden style={{ verticalAlign: '-2px', marginRight: 4 }} />E2E encrypted</span> : null}
            {e2eState === 'negotiating' ? <span className="badge warn">negotiating E2E…</span> : null}
            {e2eState === 'unsupported' ? <span className="badge off">client app too old for E2E — update PhoneLink client</span> : null}
            {h264Active ? <span className="badge ok">H.264</span> : null}
          </div>
          <div className="small dim">
            {status}
            {streamStats ? ` · ${streamStats.fps} fps · ${streamStats.kbps} kbps · decode queue ${streamStats.decodeQueue} · dropped ${streamStats.dropped}` : ''}
          </div>
        </section>

        <section className="mirror-group">
          <h3>Stream settings</h3>
          <div className="mirror-field">
            <label className="mirror-field-label" htmlFor="screen-resolution">Size</label>
            <select id="screen-resolution" value={resolution} onChange={(e) => setResolution(Number(e.target.value))}>
              <option value={480}>480p</option>
              <option value={720}>720p</option>
              <option value={1080}>1080p</option>
            </select>
          </div>
          <div className="mirror-field">
            <label className="mirror-field-label" htmlFor="screen-fps">FPS</label>
            <select id="screen-fps" value={fps} onChange={(e) => setFps(Number(e.target.value))}>
              <option value={2}>2</option>
              <option value={5}>5</option>
              <option value={8}>8</option>
              <option value={15}>15</option>
              <option value={30}>30</option>
            </select>
          </div>
          <div className="mirror-field">
            <label className="mirror-field-label" htmlFor="screen-quality">Quality</label>
            <select id="screen-quality" value={quality} onChange={(e) => setQuality(Number(e.target.value))}>
              <option value={45}>Low</option>
              <option value={70}>Medium</option>
              <option value={90}>High</option>
            </select>
          </div>
          <div className="mirror-field">
            <span className="mirror-field-label">Audio</span>
            <button
              type="button"
              className={`mirror-switch${audio ? ' on' : ''}`}
              role="switch"
              aria-checked={audio}
              aria-label="Capture audio"
              onClick={() => {
                const next = !audio;
                setAudio(next);
                try { window.localStorage.setItem('phonelink_mirror_audio', next ? '1' : '0'); } catch { /* ignore */ }
                ensureAudioCtx();
                if (next && streamingRef.current) {
                  toast('Audio capture starts on the next Start Mirror', 'warn');
                }
              }}
            >
              <span className="mirror-switch-knob" />
            </button>
            <span className="small dim">{audio ? 'On' : 'Off'}</span>
          </div>
          <button className="ghost mirror-apply" onClick={applyOptions}>Apply settings</button>
        </section>

        <section className="mirror-group">
          <h3>Navigation</h3>
          <div className="mirror-navgrid">
            <button className="ghost" onClick={() => control('key', { key: 'back' })}>Back</button>
            <button className="ghost" onClick={() => control('key', { key: 'home' })}>Home</button>
            <button className="ghost" onClick={() => control('key', { key: 'recents' })}>Recents</button>
            <button className="ghost" onClick={() => control('key', { key: 'notifications' })}>Notifications</button>
          </div>
        </section>

        <section className="mirror-group">
          <h3>Audio</h3>
          <div className="mirror-audiorow">
            <button
              type="button"
              className={`ghost mirror-mute${muted ? ' is-muted' : ''}`}
              aria-pressed={muted}
              title="Toggle mute"
              onClick={() => {
                const next = !muted;
                setMuted(next);
                void runCommand(id, 'audio_mute', { mute: next }, { silent: true });
              }}
            >
              Mute
            </button>
            <button className="ghost" title="Volume down" aria-label="Volume down" onClick={() => void runCommand(id, 'audio_volume_step', { step: -1 }, { silent: true })}><Volume1 size={16} aria-hidden /></button>
            <input
              type="range" min={0} max={1} step={0.05} value={volume} aria-label="Audio volume"
              onChange={(e) => setVolume(Number(e.target.value))}
              onMouseUp={(e) => void runCommand(id, 'audio_volume', { volume: Number((e.target as HTMLInputElement).value) }, { silent: true })}
            />
            <button className="ghost" title="Volume up" aria-label="Volume up" onClick={() => void runCommand(id, 'audio_volume_step', { step: 1 }, { silent: true })}><Volume2 size={16} aria-hidden /></button>
          </div>
        </section>

        <section className="mirror-group">
          <h3>Input</h3>
          <div className="screen-controls" style={{ marginTop: 0 }}>
            <input
              type="text"
              placeholder="text to type on the phone"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void sendText(); }}
              style={{ flex: '1 1 180px', minWidth: 0 }}
            />
            <button className="primary" onClick={sendText}>Type</button>
            <button className="ghost" onClick={() => control('key_code', { code: 66 })}>Enter</button>
            <button className="ghost" onClick={() => control('key_code', { code: 67 })}>Backspace</button>
          </div>
        </section>

        <section className="mirror-group">
          <h3>Actions</h3>
          <div className="screen-controls" style={{ marginTop: 0 }}>
            <button className="ghost" onClick={takeScreenshot}>Screenshot</button>
            <button className="ghost" onClick={() => wrapRef.current?.requestFullscreen?.().catch(() => {})}>Fullscreen</button>
          </div>
          <p className="small dim" style={{ marginTop: 10 }}>
            Click = tap · drag = swipe · mouse wheel = scroll. Requires PhoneLink accessibility
            service enabled on phone. Screen frames and audio are encrypted end-to-end
            (between phone and browser) with AES-256-GCM; the relay only forwards ciphertext.
          </p>
        </section>
      </aside>

      <section className="mirror-stage-wrap" ref={wrapRef} aria-label="Live device screen">
        <div className="mirror-stage">
          <canvas ref={canvasRef} className="mirror-img hidden" aria-label="live phone screen" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img ref={imgRef} className="mirror-img hidden" alt="live phone screen" draggable={false} />
          {!hasFrame ? (
            <div className="mirror-empty">
              <span className={`mirror-empty-dot${streaming ? ' is-live' : ''}`} aria-hidden="true" />
              <strong>{streaming ? 'Connecting…' : 'No live screen — press Start Mirror'}</strong>
              <span className="mirror-empty-sub">
                {streaming ? 'Waiting for the first frame' : 'The live screen will appear here'}
              </span>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
