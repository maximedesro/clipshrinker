import { describe, packetDuration, ratio, screenSample, SAMPLE_WIDTH, SAMPLE_HEIGHT } from './media.js';
import { editSegment, frameRateCap, processingPlan } from './settings.js';

const wrapper = './engine/ffmpeg-0.12.15/index.js';
const input = '/source/video';
const report = '/probe.json';
const sample = '/sample.gray';
const localInput = ['-protocol_whitelist', 'file'];
const memoryFailure = /memory|allocation|array buffer|pthread|thread.*(?:create|resource)|aborted|unreachable/i;
const frameLog = /\[showinfo@(source|output) .*?\]\s+n:\s*(\d+)\s+pts:\s*(-?\d+)/;

const pageCache = new Map();

function inflateCore(body, signal) {
  const stream = body.pipeThrough(new DecompressionStream('gzip'), { signal });
  return new Response(stream, { headers: { 'Content-Type': 'application/wasm' } }).blob();
}

async function unpackCore(url, signal) {
  const inMemory = pageCache.get(url);
  if (inMemory) return inflateCore(inMemory.stream(), signal);

  const storage = await globalThis.caches?.open('clipshrinker-engine-v1').catch(() => null);
  const saved = await storage?.match(url).catch(() => null);
  if (saved?.body) {
    try {
      const compressed = await saved.blob();
      const wasm = await inflateCore(compressed.stream(), signal);
      signal.throwIfAborted();
      pageCache.set(url, compressed);
      return wasm;
    } catch {
      signal.throwIfAborted();
      await storage.delete(url).catch(() => {});
    }
  }

  const response = await fetch(url, { signal, redirect: 'error', cache: saved ? 'reload' : 'force-cache' });
  if (!response.ok || !response.body) throw new Error('Engine asset unavailable');
  const compressed = await response.blob();
  const wasm = await inflateCore(compressed.stream(), signal);
  signal.throwIfAborted();
  pageCache.set(url, compressed);
  if (storage) {
    try {
      await storage.put(url, new Response(compressed, {
        headers: { 'Content-Type': 'application/octet-stream' },
      }));
    } catch {
      // Private sessions and quota pressure can make persistent storage unavailable.
    }
  }
  return wasm;
}

class JobError extends Error {
  constructor(message, recoverable = false) {
    super(message);
    this.recoverable = recoverable;
  }
}

export function deviceInfo() {
  const mobile = navigator.userAgentData?.mobile ||
    /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const memory = navigator.deviceMemory;
  const cores = navigator.hardwareConcurrency || 2;
  return {
    mobile, memory, cores,
    threaded: crossOriginIsolated && typeof SharedArrayBuffer === 'function' && !mobile &&
      cores >= 4 && (!memory || memory >= 8),
  };
}

export class MediaJob {
  #abort = new AbortController();
  #engine;
  #wasmUrl;
  #logs = '';
  #update;
  #device;

  constructor(update, device = deviceInfo()) {
    this.#update = update;
    this.#device = device;
  }

  stop() {
    this.#abort.abort();
    this.#dropEngine();
  }

  #dropEngine() {
    this.#engine?.terminate();
    this.#engine = undefined;
    if (this.#wasmUrl) URL.revokeObjectURL(this.#wasmUrl);
    this.#wasmUrl = undefined;
  }

  async #open(file, threaded = this.#device.threaded) {
    const owner = this.#abort.signal;
    const attempt = new AbortController();
    const signal = AbortSignal.any([owner, attempt.signal]);
    this.#update({ stage: 'Loading the local video engine…' });
    const timeout = setTimeout(() => attempt.abort(), 120_000);
    const interrupted = new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    // The abort can arrive before the wrapper finishes loading.
    interrupted.catch(() => {});
    try {
      const { FFmpeg } = await import(wrapper);
      signal.throwIfAborted();
      const kind = threaded ? 'core-mt' : 'core';
      const base = new URL(`./engine/${kind}-0.12.10/`, import.meta.url);
      const wasm = await Promise.race([interrupted, unpackCore(new URL('ffmpeg-core.wasm.gz', base).href, signal)]);
      signal.throwIfAborted();
      this.#wasmUrl = URL.createObjectURL(wasm);
      this.#engine = new FFmpeg();
      const engine = this.#engine;
      engine.on('log', ({ message }) => {
        if (message !== 'Aborted()' && !message.startsWith('[showinfo@')) {
          this.#logs = (this.#logs + '\n' + message).slice(-16000);
        }
      });
      const coreURL = new URL('ffmpeg-core.js', base).href;
      await Promise.race([interrupted, engine.load({
        classWorkerURL: new URL('./encoder-worker.js', import.meta.url).href,
        coreURL,
        wasmURL: this.#wasmUrl,
        ...(threaded && { workerURL: new URL('ffmpeg-core.worker.js', base).href }),
      })]);
      signal.throwIfAborted();
      await engine.createDir('/source');
      const mounted = await engine.mount('WORKERFS', { blobs: [{ name: 'video', data: file }] }, '/source');
      if (!mounted) throw new Error('Local file mount unavailable');
      this.threaded = threaded;
    } catch (error) {
      this.#dropEngine();
      if (!owner.aborted && threaded) return this.#open(file, false);
      throw new Error('The local video engine could not start. Check the connection and retry.');
    } finally {
      clearTimeout(timeout);
    }
  }

  async #probeJSON(path, options = []) {
    const engine = this.#engine;
    try {
      this.#logs = '';
      const result = await engine.ffprobe([
        '-v', 'error', ...localInput, ...options, '-show_streams', '-show_format', '-of', 'json', path, '-o', report,
      ]);
      // Core 0.12.10 leaves ffprobe's return code at -1 even on success.
      const data = JSON.parse(await engine.readFile(report, 'utf8'));
      if (result > 0 || !data.format) throw new Error('Missing probe report');
      return data;
    } catch {
      this.#abort.signal.throwIfAborted();
      throw new JobError('This file could not be read. It may be damaged or use an unsupported format.');
    } finally {
      await engine.deleteFile(report).catch(() => {});
    }
  }

  async probe(file) {
    try {
      await this.#open(file);
      this.#update({ stage: 'Reading video tracks…' });
      const source = describe(await this.#probeJSON(input));
      if (!Number.isFinite(source.duration) || source.duration <= 0) {
        this.#update({ stage: 'Scanning local timestamps…' });
        const engine = this.#engine;
        const packets = '/packets.txt';
        this.#logs = '';
        const status = await engine.ffprobe([
          '-v', 'error', ...localInput, '-show_packets', '-show_entries',
          'packet=stream_index,pts,dts,duration', '-of', 'compact=p=0', input, '-o', packets,
        ]);
        if (status <= 0 && !this.#logs.trim()) {
          const timestamps = await engine.readFile(packets, 'utf8').catch(() => '');
          source.duration = packetDuration(timestamps, source);
        }
        await engine.deleteFile(packets).catch(() => {});
        if (!Number.isFinite(source.duration) || source.duration <= 0) {
          throw new Error('The video duration could not be established from the available timestamps.');
        }
      }
      if (source.audioIndex === null) source.videoEnd ??= source.duration;
      const status = await this.#engine.exec([
        '-v', 'error', '-xerror', '-filter_threads', '1', ...localInput, '-threads', '1', '-i', input,
        '-map', `0:${source.videoIndex}`, '-frames:v', '1', '-an', '-vf', 'scale=16:16,format=gray',
        '-threads:v', '1', '-f', 'rawvideo', sample,
      ]);
      const firstFrame = await this.#engine.readFile(sample).catch(() => null);
      if (status !== 0 || firstFrame?.byteLength !== 256) {
        throw new Error('The video track could not be decoded. It may be damaged or use an unsupported codec.');
      }
      return source;
    } finally {
      this.#dropEngine();
    }
  }

  async #analyze(source, segment) {
    const engine = this.#engine;
    const windows = segment.length >= 4 ? [0.08, 0.48, 0.85] : [0];
    let screens = 0, staticScreens = 0;
    for (const fraction of windows) {
      try {
        const status = await engine.exec([
          '-v', 'error', '-ss', String(segment.start + segment.length * fraction), ...localInput, '-threads', '1', '-i', input,
          '-map', `0:${source.videoIndex}`, '-an', '-filter_threads', '1',
          '-vf', `fps=6,scale=${SAMPLE_WIDTH}:${SAMPLE_HEIGHT}:flags=area,format=gray`,
          '-frames:v', '6', '-threads:v', '1', '-f', 'rawvideo', sample,
        ], 4000);
        const result = status === 0 && screenSample(await engine.readFile(sample));
        if (result) screens++;
        if (result === 'static') staticScreens++;
      } catch {
        this.#abort.signal.throwIfAborted();
      } finally {
        await engine.deleteFile(sample).catch(() => {});
      }
    }
    const quorum = Math.ceil(windows.length * 2 / 3);
    if (screens < quorum) return null;
    return staticScreens >= quorum ? 'static' : 'moving';
  }

  async encode(file, source, settings, levels) {
    try {
      await this.#open(file);
      if (settings.edit?.speed > 1 && !source.fps) {
        this.#update({ stage: 'Checking the source frame rate…' });
        const probe = await this.#probeJSON(input, ['-select_streams', String(source.videoIndex), '-count_frames']);
        const fps = Number(probe.streams?.[0]?.nb_read_frames) / (source.videoEnd || source.duration);
        if (!(Number.isFinite(fps) && fps > 0)) {
          throw new JobError('ClipShrinker could not establish the source frame rate. Try 1× speed or slower.');
        }
        source = { ...source, fps };
      }
      const plan = processingPlan(source, settings, { ...this.#device, threaded: this.threaded }, levels.length);
      let screen = null;
      if (plan.analyze) {
        this.#update({ stage: 'Sampling video for detail and motion…' });
        screen = await this.#analyze(source, editSegment(source, settings));
      }
      const parallel = plan.parallel;
      try {
        return await this.#encodeAll(source, settings, levels, screen, parallel);
      } catch (error) {
        if (this.#abort.signal.aborted || !this.threaded || !error.recoverable) throw error;
        this.#dropEngine();
        this.#update({ stage: parallel ? 'Retrying one version at a time…' :
          'Retrying with the single-thread engine…', progress: 0 });
        await this.#open(file, false);
        return await this.#encodeAll(source, settings, levels, screen, false);
      }
    } finally {
      this.#dropEngine();
    }
  }

  async #encodeAll(source, settings, levels, screen, parallel) {
    const engine = this.#engine;
    const groups = parallel ? [levels] : levels.map(crf => [crf]);
    const blobs = [];
    const segment = editSegment(source, settings);
    const sourceFrames = [];
    const outputFrames = [];
    const captureFrame = ({ message }) => {
      const frame = frameLog.exec(message);
      if (!frame) return;
      if (frame[1] === 'source') sourceFrames.push({ pts: Number(frame[3]), first: frame[2] === '0' });
      else outputFrames.push(Number(frame[3]));
    };
    for (const [groupIndex, group] of groups.entries()) {
      const offset = blobs.length;
      const files = group.map((_, index) => `/clipshrinker-${offset + index}.mp4`);
      const stage = levels.length === 1 ? 'Compressing video…' : parallel ?
        'Compressing three versions together…' : `Compressing version ${groupIndex + 1} of ${groups.length}…`;
      let last = 0;
      this.#update({ stage, progress: 95 * offset / levels.length });
      const onProgress = ({ time }) => {
        const value = Math.min(0.99, Math.max(last, time / 1e6 / segment.duration));
        if (value - last >= 0.003) {
          last = value;
          this.#update({ stage, progress: 95 * (offset + value * group.length) / levels.length });
        }
      };
      engine.on('progress', onProgress);
      const captureFrames = segment.edited && groupIndex === 0;
      if (captureFrames) engine.on('log', captureFrame);
      this.#logs = '';
      let status;
      let watchdog;
      let heartbeat;
      try {
        const command = engine.exec(encodeArgs(source, settings, group, files, screen, this.threaded,
          'medium', captureFrames));
        if (parallel) {
          const stalled = new Promise((_, reject) => {
            heartbeat = () => {
              clearTimeout(watchdog);
              watchdog = setTimeout(() => reject(new Error('Parallel encoder resources stalled')), 90_000);
            };
            heartbeat();
          });
          engine.on('progress', heartbeat);
          status = await Promise.race([command, stalled]);
        } else {
          status = await command;
        }
      } catch (error) {
        this.#abort.signal.throwIfAborted();
        throw new JobError('The browser could not finish this encode. Try a smaller resolution or frame rate.',
          memoryFailure.test(String(error) + this.#logs) || /resources/i.test(String(error)));
      } finally {
        clearTimeout(watchdog);
        if (heartbeat) engine.off('progress', heartbeat);
        engine.off('progress', onProgress);
        if (captureFrames) engine.off('log', captureFrame);
      }
      if (status !== 0) {
        if (memoryFailure.test(this.#logs)) {
          throw new JobError('The browser ran low on memory or encoder resources. Try smaller output settings.', true);
        }
        if (source.hdr && /zscale|tonemap/i.test(this.#logs)) {
          throw new JobError('ClipShrinker could not convert the color information in this HDR video to SDR.');
        }
        const audioHint = settings.audio ? ' If an audio track failed to decode, retry with Keep audio off.' : '';
        const editHint = segment.edited ? ' Try a wider trim range or a lower speed.' : '';
        throw new JobError('Compression failed while reading or encoding the video.' + editHint + audioHint);
      }
      this.#update({ stage: 'Validating and preparing the MP4 files…',
        progress: 95 * (offset + group.length) / levels.length });
      for (const [index, file] of files.entries()) {
        try {
          const probe = await this.#probeJSON(file);
          validate(probe, source, settings);
          const bytes = await engine.readFile(file);
          blobs.push({ blob: new Blob([bytes], { type: 'video/mp4' }), crf: group[index] });
        } catch (error) {
          if (memoryFailure.test(String(error) + this.#logs)) {
            throw new JobError('The browser could not hold the completed files. Try smaller output settings.', true);
          }
          throw error;
        } finally {
          await engine.deleteFile(file).catch(() => {});
        }
      }
    }
    return { outputs: blobs, screen, parallel, frameMap: editedFrameMap(source, segment, sourceFrames, outputFrames) };
  }
}

function editedFrameMap(source, segment, input, output) {
  if (!output.length) return;
  const firstInterval = 1 / (source.fps || 30) + 0.000001;
  const base = source.timeBases[source.videoIndex];
  const seek = source.startTime + segment.start;
  // FFmpeg subtracts the input seek offset in the stream's native time base.
  const offset = base ? Math.sign(seek) * Math.round(Math.abs(seek) / base) * base - source.startTime : segment.start;
  // An MP4 or MOV can start with an empty edit. The browser uses the movie clock across that gap.
  const movieStart = source.format.split(',').includes('mov') ? source.startTime : 0;
  const sourceTimes = input.map(frame => movieStart + offset + frame.pts / 1e6);
  const frames = [];
  let index = 0;
  for (const pts of output) {
    while (index < input.length) {
      const frame = input[index];
      const retimed = frame.first && frame.pts / 1e6 <= firstInterval ? 0 : Math.trunc(frame.pts / segment.speed);
      // The expression is evaluated in doubles by FFmpeg and truncated to AVTB ticks.
      if (Math.abs(retimed - pts) <= 1) break;
      index++;
    }
    if (index === input.length) return;
    frames.push({
      source: sourceTimes[index],
      sourceEnd: sourceTimes[index + 1] ?? movieStart + segment.end,
      output: Math.round(pts * 0.09) / 90_000,
    });
    index++;
  }
  return { frames, sourceTimes, duration: segment.duration };
}

export function encodeArgs(source, settings, levels, files, screen, threaded, preset = 'medium', captureFrames = false) {
  const { width, height, audio } = settings;
  const fps = frameRateCap(source, settings);
  const segment = editSegment(source, settings);
  const threads = threaded ? 2 : 1;
  const filter = [];
  if (segment.edited) {
    const firstInterval = 1 / (source.fps || 30) + 0.000001;
    const timestamps = `if(eq(N,0)*lte(PTS*TB,${firstInterval}),0,PTS/${segment.speed})`;
    filter.push(`trim=end=${segment.length}`, 'settb=AVTB');
    if (captureFrames) filter.push('showinfo@source=checksum=0');
    filter.push(`setpts='${timestamps}'`);
  }
  if (fps) {
    // Discard early frames while retaining presentation timestamps, including gaps in VFR media.
    const tolerance = segment.edited ? 0.000002 : 0.0000001;
    filter.push(`select='isnan(prev_selected_t)+gte(t-prev_selected_t,1/${fps}-${tolerance})'`);
  }
  if (captureFrames) filter.push('showinfo@output=checksum=0');
  if (source.hdr) {
    filter.push('zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709',
      'tonemap=mobius:desat=2', 'zscale=t=bt709:m=bt709:r=tv', 'format=yuv420p');
  }
  filter.push(`scale=${width}:${height}:flags=lanczos`, 'setsar=1', 'format=yuv420p');
  const branches = files.map((_, index) => `[v${index}]`);
  const withAudio = audio && source.audioIndex !== null;
  const audioBranches = files.map((_, index) => `[a${index}]`);
  let audioGraph = '';
  if (withAudio && segment.edited) {
    const channels = source.audioChannels === 1 ? 'mono' : 'stereo';
    const count = Math.ceil(Math.abs(Math.log2(segment.speed)));
    const tempo = count ? (`,atempo=${segment.speed ** (1 / count)}`).repeat(count) : '';
    audioGraph = `;[0:${source.audioIndex}]atrim=end=${segment.length},` +
      `aresample=48000:async=1:first_pts=0,aformat=channel_layouts=${channels}${tempo},` +
      `apad=whole_dur=${segment.duration},atrim=end=${segment.duration}` +
      (files.length > 1 ? `,asplit=${files.length}` : '') + audioBranches.join('');
  } else if (withAudio && files.length > 1) {
    audioGraph = `;[0:${source.audioIndex}]asplit=${files.length}${audioBranches.join('')}`;
  }
  const graph = `[0:${source.videoIndex}]${filter.join(',')}` +
    (files.length > 1 ? `,split=${files.length}` : '') + branches.join('') + audioGraph;
  const args = ['-v', captureFrames ? 'info' : 'warning', '-xerror', '-filter_threads', '1', '-filter_complex_threads', '1',
    ...localInput, '-threads', String(threads)];
  if (segment.start > 0) args.push('-ss', String(segment.start));
  args.push('-i', input, '-filter_complex', graph);
  for (const [index, file] of files.entries()) {
    args.push('-map', branches[index], '-map_metadata', '-1', '-map_chapters', '-1',
      '-c:v', 'libx264', '-threads:v', String(threads), '-preset', preset,
      '-crf', String(levels[index]), '-pix_fmt', 'yuv420p',
      '-fps_mode', 'passthrough', '-enc_time_base', '1:90000', '-video_track_timescale', '90000');
    if (segment.edited) {
      // An edited timeline can end between frames. In presentation order the muxer can
      // safely hold the final frame until the selected endpoint, even in one-frame clips.
      const hold = `if(eq(NEXT_DTS,NOPTS),max(1,round(${segment.duration}/TB-DTS)),DURATION)`;
      args.push('-bf', '0', '-bsf:v', `setts=duration='${hold}'`, '-movie_timescale', '90000');
    } else if (fps && fps < 1 && source.videoEnd && (!source.fps || fps < source.fps)) {
      // At very low caps the final sample can span seconds. Disable frame reordering
      // so its decode and presentation timestamps refer to the same frame.
      const hold = `if(eq(NEXT_DTS,NOPTS),max(DURATION,round(${source.videoEnd}/TB-DTS)),DURATION)`;
      args.push('-bf', '0', '-bsf:v', `setts=duration='${hold}'`);
    }
    if (screen === 'static') {
      args.push('-x264-params', 'aq-mode=1:aq-strength=0.85:deblock=-2,-2');
    } else if (screen === 'moving') {
      args.push('-x264-params', 'aq-mode=2:aq-strength=0.85:deblock=-1,-1');
    }
    if (source.hdr) args.push('-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709');
    if (withAudio) {
      const track = files.length > 1 || segment.edited ? audioBranches[index] : `0:${source.audioIndex}`;
      args.push('-map', track, '-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '128k',
        '-ac', String(Math.min(source.audioChannels || 2, 2)));
    } else {
      args.push('-an');
    }
    args.push('-movflags', '+faststart', file);
  }
  return args;
}

function validate(probe, source, settings) {
  const { streams = [], format } = probe;
  const video = streams.find(stream => stream.codec_type === 'video');
  const audio = streams.filter(stream => stream.codec_type === 'audio');
  const duration = Number(video?.duration);
  const expectedAudio = settings.audio && source.audioIndex !== null ? 1 : 0;
  const fps = ratio(video?.avg_frame_rate);
  const cap = frameRateCap(source, settings);
  const rateValid = !cap || fps <= cap + Math.max(0.1, 1 / duration);
  const segment = editSegment(source, settings);
  if (segment.edited && !video) {
    throw new JobError('This trim range contains no video frames. Choose a wider range.');
  }
  if (segment.edited && !(Math.abs(Number(format?.duration) - segment.duration) < 0.035)) {
    throw new JobError('The edited MP4 did not match the requested duration. Try a wider trim range or a lower speed.');
  }
  if (!format?.format_name?.split(',').includes('mp4') || Number(format.size) <= 0 ||
      !video || video.codec_name !== 'h264' || video.pix_fmt !== 'yuv420p' || !(Number(video.nb_frames) > 0) ||
      video.width !== settings.width || video.height !== settings.height ||
      !Number.isFinite(duration) || duration <= 0 || !rateValid ||
      audio.length !== expectedAudio || audio.some(track => track.codec_name !== 'aac' || Number(track.duration) <= 0)) {
    throw new JobError('A compressed file failed validation. Try different settings.');
  }
}
