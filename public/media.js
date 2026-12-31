export function ratio(value, units = 1) {
  if (!value) return 0;
  const [numerator, denominator = 1] = String(value).split(/[/:]/).map(Number);
  return denominator ? (numerator * units) / denominator : 0;
}

export function describe(probe) {
  const streams = probe.streams ?? [];
  const video = preferred(streams.filter(stream =>
    stream.codec_type === 'video' && !stream.disposition?.attached_pic));
  if (!video?.width || !video.height) {
    throw new Error('No usable video track was found in this file.');
  }
  const audio = preferred(streams.filter(stream => stream.codec_type === 'audio'));
  const rotation = Number(video.side_data_list?.find(side => side.rotation != null)?.rotation ??
    video.tags?.rotate ?? 0);
  const sideways = Math.abs(Math.round(rotation / 90)) % 2 === 1 &&
    Math.abs(rotation - 90 * Math.round(rotation / 90)) < 1;
  const sar = ratio(video.sample_aspect_ratio) || 1;
  const width = video.width * Math.min(1, sar);
  const height = video.height * Math.min(1, 1 / sar);
  const start = Number(probe.format?.start_time) || 0;
  const videoStart = Number(video.start_time) || 0;
  const videoDuration = ratio(video.time_base, Number(video.duration_ts)) || Number(video.duration);
  const videoEnd = videoDuration > 0 ? Math.max(0, videoStart - start) + videoDuration : null;
  let duration = Number(probe.format?.duration) || 0;
  for (const stream of [video, audio].filter(Boolean)) {
    const exact = ratio(stream.time_base, Number(stream.duration_ts));
    if (duration && exact > 0) {
      const streamStart = Number(stream.start_time);
      duration = Math.max(duration, exact + (Number.isFinite(streamStart) ? streamStart - start : 0));
    }
  }
  return {
    width: sideways ? height : width,
    height: sideways ? width : height,
    codedWidth: video.width,
    codedHeight: video.height,
    videoIndex: video.index,
    audioIndex: audio?.index ?? null,
    audioChannels: audio?.channels ?? null,
    fps: ratio(video.avg_frame_rate) || ratio(video.r_frame_rate),
    startTime: start,
    format: probe.format?.format_name ?? '',
    duration,
    videoEnd,
    hdr: ['smpte2084', 'arib-std-b67'].includes(video.color_transfer),
    timeBases: Object.fromEntries(streams.map(stream => [stream.index, ratio(stream.time_base)])),
  };
}

function preferred(streams) {
  return streams.find(stream => stream.disposition?.default) ?? streams[0];
}

export function packetDuration(report, source) {
  const tracks = new Map();
  const pattern = /stream_index=(\d+)\|pts=([^|\n]+)\|dts=([^|\n]+)\|duration=([^|\n\r]+)/g;
  for (const [, index, pts, dts, ticks] of report.matchAll(pattern)) {
    if (+index !== source.videoIndex && +index !== source.audioIndex) continue;
    const timestamp = Number.isFinite(Number(pts)) ? Number(pts) : Number(dts);
    if (!Number.isFinite(timestamp)) continue;
    const track = tracks.get(index) ?? { start: Infinity, end: -Infinity, latest: -Infinity, before: -Infinity };
    track.start = Math.min(track.start, timestamp);
    if (timestamp > track.latest) {
      track.before = track.latest;
      track.latest = timestamp;
      track.lastDuration = Number(ticks) || 0;
    } else if (timestamp < track.latest) {
      track.before = Math.max(track.before, timestamp);
    }
    track.end = Math.max(track.end, timestamp + (Number(ticks) || 0));
    tracks.set(index, track);
  }
  if (!tracks.has(String(source.videoIndex))) return 0;
  let start = Infinity;
  let end = -Infinity;
  for (const [index, track] of tracks) {
    const base = source.timeBases[index];
    if (!base) continue;
    // Some muxers omit packet duration. Infer the last interval from presentation timestamps.
    const tail = track.lastDuration || track.latest - track.before;
    const lastEnd = Number.isFinite(tail) ? track.latest + tail : track.end;
    start = Math.min(start, track.start * base);
    end = Math.max(end, Math.max(lastEnd, track.end) * base);
  }
  return end - start;
}

export const SAMPLE_WIDTH = 256;
export const SAMPLE_HEIGHT = 144;
const SAMPLE_SIZE = SAMPLE_WIDTH * SAMPLE_HEIGHT;

export function screenSample(bytes) {
  if (bytes.length < SAMPLE_SIZE * 3) return null;
  let screenFrames = 0, fixedFrames = 0;
  const frameCount = Math.floor(bytes.length / SAMPLE_SIZE);
  for (let frame = 0; frame < frameCount; frame++) {
    const offset = frame * SAMPLE_SIZE;
    let flat = 0, edges = 0, axisEdges = 0, strokes = 0, staticPixels = 0, count = 0;
    for (let y = 4; y < SAMPLE_HEIGHT - 5; y++) {
      for (let x = 4; x < SAMPLE_WIDTH - 5; x++) {
        const i = offset + y * SAMPLE_WIDTH + x;
        const dx = bytes[i + 1] - bytes[i];
        const dy = bytes[i + SAMPLE_WIDTH] - bytes[i];
        const horizontal = Math.abs(dx);
        const vertical = Math.abs(dy);
        if (horizontal + vertical <= 3) flat++;
        if (Math.max(horizontal, vertical) >= 22) {
          edges++;
          if (Math.min(horizontal, vertical) <= 15) axisEdges++;
          // A strong edge followed by an opposite edge is characteristic of a thin glyph or UI rule.
          const stride = horizontal >= vertical ? 1 : SAMPLE_WIDTH;
          const direction = Math.sign(horizontal >= vertical ? dx : dy);
          for (let step = 1; step <= 4; step++) {
            const j = i + step * stride;
            if ((bytes[j + stride] - bytes[j]) * direction <= -16) {
              strokes++;
              break;
            }
          }
        }
        if (frame && Math.abs(bytes[i] - bytes[i - SAMPLE_SIZE]) <= 3) staticPixels++;
        count++;
      }
    }
    const fixed = frame > 0 && staticPixels / count >= 0.7;
    if (fixed) fixedFrames++;
    if (flat / count >= (fixed ? 0.44 : 0.35) && edges / count >= 0.025 &&
        axisEdges / edges >= 0.36 && strokes / edges >= (fixed ? 0.46 : 0.62)) screenFrames++;
  }
  if (screenFrames < Math.ceil(frameCount * 0.75)) return null;
  return fixedFrames >= Math.ceil((frameCount - 1) * 0.75) ? 'static' : 'moving';
}
