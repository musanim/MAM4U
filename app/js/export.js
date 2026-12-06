// export.js -- renders frames offline and encodes an MP4 with WebCodecs + mp4-muxer.
// Nothing here is real-time: each frame is drawn at an exact song time and the audio
// comes from the same buffer used for playback, so sync is exact by construction.

import { Muxer, ArrayBufferTarget } from '../vendor/mp4-muxer.js';

const VIDEO_CODECS = [   // [WebCodecs codec string, mp4-muxer name]
  ['avc1.640028', 'avc'], ['avc1.4d0028', 'avc'], ['avc1.42001f', 'avc'],
  ['vp09.00.40.08', 'vp9'], ['av01.0.08M.08', 'av1'],
];
const AUDIO_CODECS = [['mp4a.40.2', 'aac'], ['opus', 'opus']];

export function exportSupported() {
  return typeof VideoEncoder !== 'undefined' && typeof AudioEncoder !== 'undefined';
}

async function pickVideo(width, height, fps, bitrate) {
  for (const [codec, muxName] of VIDEO_CODECS) {
    const config = { codec, width, height, bitrate, framerate: fps };
    if (codec.startsWith('avc')) config.avc = { format: 'avc' };
    try { if ((await VideoEncoder.isConfigSupported(config)).supported) return { config, muxName }; } catch {}
  }
  throw new Error(`This browser cannot encode ${width} × ${height} video at ${fps} fps (tried H.264, VP9, AV1). Try a smaller size or lower frame rate.`);
}
async function pickAudio(sampleRate) {
  for (const [codec, muxName] of AUDIO_CODECS) {
    const config = { codec, sampleRate, numberOfChannels: 2, bitrate: 192000 };
    try { if ((await AudioEncoder.isConfigSupported(config)).supported) return { config, muxName }; } catch {}
  }
  throw new Error('This browser cannot encode audio (no AAC or Opus encoder).');
}

// opts: { width, height, fps, start, end, draw(ctx, W, H, t), audio: {left, right, sampleRate, offset},
//         onProgress(fraction, label), signal }
// audio.offset: audio-buffer time = song time + offset
export async function exportMp4(opts) {
  const { width, height, fps, start, end, draw, audio, onProgress, signal } = opts;
  const bitrate = Math.round(width * height * fps * 0.12);   // ~3.3 Mbps at 720p30
  const v = await pickVideo(width, height, fps, bitrate);
  let a = null;
  if (audio) {
    // Opus only takes 48 kHz; AAC takes 44.1 or 48
    a = await pickAudio(audio.sampleRate);
    if (a.muxName === 'opus' && audio.sampleRate !== 48000) throw new Error('Opus export needs 48 kHz audio');
  }

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: v.muxName, width, height, frameRate: fps },
    audio: a ? { codec: a.muxName, numberOfChannels: 2, sampleRate: audio.sampleRate } : undefined,
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let failure = null;
  const venc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => failure = e });
  venc.configure(v.config);
  let aenc = null;
  if (a) {
    aenc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: e => failure = e });
    aenc.configure(a.config);
  }

  const duration = end - start;
  const nFrames = Math.max(1, Math.round(duration * fps));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false });

  // audio first (fast), in 1-second chunks
  if (aenc) {
    const sr = audio.sampleRate;
    const total = Math.round(duration * sr);
    const CH = sr;
    for (let i = 0; i < total; i += CH) {
      const n = Math.min(CH, total - i);
      const data = new Float32Array(n * 2);
      const src0 = Math.round((start + audio.offset) * sr) + i;
      for (let k = 0; k < n; ++k) {
        const s = src0 + k;
        if (s >= 0 && s < audio.left.length) { data[k] = audio.left[s]; data[n + k] = audio.right[s]; }
      }
      const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: 2,
                                 timestamp: Math.round(i / sr * 1e6), data });
      aenc.encode(ad);
      ad.close();
    }
  }

  for (let f = 0; f < nFrames; ++f) {
    if (signal && signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
    if (failure) throw failure;
    const t = start + f / fps;
    draw(ctx, width, height, t);
    const frame = new VideoFrame(canvas, { timestamp: Math.round(f * 1e6 / fps), duration: Math.round(1e6 / fps) });
    venc.encode(frame, { keyFrame: f % (fps * 2) === 0 });
    frame.close();
    while (venc.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 1));
    if (f % 15 === 0) { onProgress && onProgress(f / nFrames, `frame ${f} of ${nFrames}`); await new Promise(r => setTimeout(r, 0)); }
  }
  await venc.flush();
  if (aenc) await aenc.flush();
  if (failure) throw failure;
  muxer.finalize();
  onProgress && onProgress(1, 'done');
  return { blob: new Blob([target.buffer], { type: 'video/mp4' }), videoCodec: v.config.codec, audioCodec: a ? a.config.codec : null };
}
