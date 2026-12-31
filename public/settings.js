export const CUTOFF = 180;
export const priorities = [
  { name: 'Quality', levels: [22, 25, 28], hint: 'Retain more detail in larger files.' },
  { name: 'Balanced', levels: [26, 29, 32], hint: 'Balance visual detail and file size.' },
  { name: 'File size', levels: [30, 33, 36], hint: 'Reduce file size with stronger compression.' },
];
export const labels = ['Best quality', 'Balanced', 'Smallest'];

export function outputLevels(duration, priority, override) {
  const row = priorities[priority].levels;
  return duration > CUTOFF ? [override ?? row[1]] : row;
}

export function editSegment(source, settings) {
  const { start, end, speed } = settings.edit ?? { start: 0, end: source.duration, speed: 1 };
  const length = end - start;
  return { start, end, speed, length, duration: length / speed,
    edited: start > 0 || end < source.duration || speed !== 1 };
}

export function frameRateCap(source, settings) {
  const speed = settings.edit?.speed ?? 1;
  const rate = Math.min(settings.fps || Infinity, speed > 1 ? source.fps || Infinity : Infinity);
  return Number.isFinite(rate) ? rate : null;
}

export function outputDimensions(source, limit = Infinity) {
  // Fit square pixels inside the rotated source raster and the selected display-size cap.
  const scale = Math.min(1, limit / Math.min(source.width, source.height));
  const down = value => Math.floor((value + 1e-7) / 2) * 2;
  const nearest = value => Math.round(value / 2) * 2;
  const maxWidth = down(source.width);
  const maxHeight = down(source.height);
  if (source.width >= source.height) {
    const height = down(source.height * scale);
    return { width: Math.min(maxWidth, nearest(height * source.width / source.height)), height };
  }
  const width = down(source.width * scale);
  return { width, height: Math.min(maxHeight, nearest(width * source.height / source.width)) };
}

export function processingPlan(source, settings, device, outputCount) {
  const { width, height } = settings;
  const { length, duration, speed } = editSegment(source, settings);
  const frames = Math.min((source.fps || 60) * speed, frameRateCap(source, settings) || Infinity);
  const heavy = source.codedWidth * source.codedHeight > 3840 * 2160 ||
    width * height * frames > 1920 * 1080 * 45 ||
    outputCount * width * height > 3 * 1920 * 1080;
  const constrained = device.mobile || (device.memory && device.memory < 8) || device.cores < 6;
  return {
    parallel: outputCount === 3 && device.threaded && !constrained && !heavy,
    analyze: !constrained && length >= 1,
    warn: heavy || width * height * Math.max(duration * frames, length * (source.fps || 60)) > 1920 * 1080 * 180 * 30,
  };
}
