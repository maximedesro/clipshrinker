import { CUTOFF, labels, outputDimensions, outputLevels, priorities, processingPlan } from './settings.js';
import { deviceInfo, MediaJob } from './engine.js';

const $ = id => document.getElementById(id);
const paths = {
 lock:'M6 10h12q2 0 2 2v8H4v-8q0-2 2-2Zm1 0V7a5 5 0 0 1 10 0v3m-5 4v2',
 help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3l-1 1v1m0 3h.01',
 folder:'M3 19V5h7l2 3h9v3M3 19h16l3-8H6Z',
 x:'M5 5l14 14M5 19 19 5',
 reset:'M3 4v6h6M3 10a9 9 0 1 1 2 8',
 diamond:'M2 9l5-6h10l5 6-10 12Zm0 0h20M10 3 7 9l5 12 5-12-3-6',
 sliders:'M3 7h5m4 0h9M3 17h10m4 0h4M8 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m5 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
 shrink:'M3 3l6 6m0-6v6H3m18-6-6 6m0-6v6h6M3 21l6-6m-6 0h6v6m12 0-6-6m6 0h-6v6',
 audio:'M3 9h4l5-5v16l-5-5H3ZM16 8q4 4 0 8m3-11q7 7 0 14',
 arrow:'M3 12h17m-7-7 7 7-7 7',
 film:'M3 3h18v18H3ZM7 3v18M17 3v18M3 8h4m10 0h4M3 16h4m10 0h4M7 12h10'
};
for(const icon of document.querySelectorAll('[data-icon]')){
 icon.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="'+paths[icon.dataset.icon]+'"/></svg>';
}
const form = $('settings');
const player = document.querySelector('video');
const progress = document.querySelector('progress');
const slider = $('quality');
const device = deviceInfo();
const priority = () => priorities[Number(form.elements.goal.value)];
let source;
let info;
let job;
let original;
let active;
let results = [];
let restore;
let comparisonEdit;
let comparison;
let trimEndTimer;
let saved = false;
try { saved = localStorage.getItem('keepAudio') === 'true'; } catch {}
$('sound').checked = saved;
$('sound').onchange = () => {
  saved = $('sound').checked;
  try { localStorage.setItem('keepAudio', String(saved)); } catch {}
};

slider.min = Math.min(...priorities.flatMap(goal => goal.levels));
slider.max = Math.max(...priorities.flatMap(goal => goal.levels));
function updateStrength() {
  const text = 'CRF ' + slider.value;
  $('crf').value = text;
  slider.setAttribute('aria-valuetext', text);
  $('override').textContent = slider.valueAsNumber === priority().levels[1] ? '' : text;
}
function choosePriority() {
  $('hint').textContent = priority().hint;
  slider.value = priority().levels[1];
  updateStrength();
}
slider.oninput = updateStrength;
for (const radio of form.elements.goal) radio.onchange = choosePriority;
choosePriority();

const help = document.querySelector('dialog');
$('help').onclick = () => help.showModal();
$('close').onclick = () => help.close();

function dimensions() {
  const chosen = parseInt($('resolution').value, 10);
  const cap = chosen === -1 ? $('pixels').valueAsNumber : chosen || Infinity;
  return outputDimensions(info, cap);
}

function editSettings() {
  const start = $('trimIn').valueAsNumber;
  const end = $('trimOut').valueAsNumber;
  return { start, end, speed: $('customSpeed').valueAsNumber };
}

function settings() {
  const rate = $('rate').value;
  return {
    ...dimensions(),
    fps: rate === '-1' ? $('fps').valueAsNumber : parseInt(rate, 10) || null,
    audio: $('sound').checked && !$('sound').disabled,
    edit: editSettings(),
  };
}

function fields() {
  for (const [select, input] of [['resolution', 'pixels'], ['rate', 'fps']]) {
    const custom = $(select).value === '-1';
    $(input).disabled = !custom;
    $(input).parentElement.hidden = !custom;
  }
  $('compress').disabled = !info || !form.checkValidity();
  $('outputSize').textContent = '';
  $('resourceHint').textContent = '';
  if (!info || $('compress').disabled) return;
  const selected = settings();
  if (selected.width < 2 || selected.height < 2) {
    $('outputSize').textContent = 'Choose a resolution that leaves at least 2 pixels on each side.';
    $('compress').disabled = true;
    return;
  }
  $('outputSize').textContent = `${selected.width} × ${selected.height}`;
  if (processingPlan(info, selected, device, info.duration > CUTOFF ? 1 : 3).warn) {
    $('resourceHint').textContent = 'This video may take a while or exceed your browser’s memory. Try a smaller resolution or frame rate if it stops.';
  }
}
$('resolution').onchange = $('rate').onchange = fields;
$('pixels').oninput = $('fps').oninput = fields;

function defaults() {
  $('tune').open = false;
  const side = info ? Math.min(info.width, info.height) : Infinity;
  for (const option of $('resolution').options) option.disabled = parseInt(option.value, 10) > side;
  $('resolution').value = side <= 1080 ? '0' : '1080p';
  $('pixels').max = info ? String(Math.floor(side)) : '';
  $('pixels').value = $('fps').value = '';
  $('rate').value = '30 fps';
  form.elements.goal.value = '1';
  choosePriority();
  if (info) resetEditor();
  fields();
}
fields();
$('reset').onclick = () => {
  defaults();
  $('error').textContent = '';
};

function panel(id, compare = false) {
  for (const name of ['settings', 'working', 'results']) $(name).hidden = name !== id;
  document.body.classList.toggle('comparing', compare);
  $('editor').hidden = id !== 'settings' || !info;
}

function stopJob() {
  const current = job;
  job = undefined;
  current?.stop();
}

function releaseResults() {
  for (const result of results) {
    if (result.url) URL.revokeObjectURL(result.url);
  }
  results = [];
}

function clearSource() {
  stopJob();
  clearTimeout(trimEndTimer);
  closeComparison();
  panel('settings');
  player.removeAttribute('src');
  player.load();
  if (original?.url) URL.revokeObjectURL(original.url);
  releaseResults();
  source = info = original = active = restore = undefined;
  comparisonEdit = undefined;
  $('editor').hidden = true;
  $('editor').open = false;
  $('customSpeed').value = '1';
  $('versions').replaceChildren();
  $('view').textContent = $('error').textContent = '';
  $('retry').hidden = true;
  $('drop').hidden = false;
  $('media').hidden = $('tune').hidden = true;
  $('sound').disabled = false;
  $('sound').checked = saved;
  $('soundText').textContent = 'Keep audio';
  defaults();
}

$('remove').onclick = () => {
  clearSource();
  $('choose').focus();
};
$('choose').onclick = () => $('file').click();
$('file').onchange = () => {
  loadFile($('file').files[0]);
  $('file').value = '';
};
window.addEventListener('dragover', event => event.preventDefault());
$('drop').ondragover = () => $('drop').classList.add('drag');
$('drop').ondragleave = () => $('drop').classList.remove('drag');
window.addEventListener('drop', event => {
  event.preventDefault();
  $('drop').classList.remove('drag');
  loadFile(event.dataTransfer.files[0]);
});

function size(bytes) {
  if (bytes >= 1e9) return (bytes / 1e9).toFixed(2) + ' GB';
  if (bytes >= 1e6) return (bytes / 1e6).toFixed(1) + ' MB';
  if (bytes >= 1e3) return (bytes / 1e3).toFixed(1) + ' KB';
  return bytes + ' B';
}

function loadFile(file) {
  if (!file) return;
  clearSource();
  source = file;
  original = { url: URL.createObjectURL(file), label: 'Original', bytes: file.size };
  $('filename').textContent = file.name;
  $('drop').hidden = true;
  $('media').hidden = false;
  active = original;
  previewStatus('Loading preview…');
  player.src = original.url;
  inspect();
}

async function inspect() {
  $('retry').hidden = true;
  const run = new MediaJob(({ stage }) => {
    if (job === run) $('meta').textContent = stage;
  }, device);
  job = run;
  try {
    const metadata = await run.probe(source);
    if (job !== run) return;
    info = metadata;
    $('editor').hidden = false;
    const long = info.duration > CUTOFF;
    $('tune').hidden = !long;
    $('sound').disabled = info.audioIndex === null;
    $('sound').checked = !$('sound').disabled && saved;
    $('soundText').textContent = $('sound').disabled ? 'No audio track' : 'Keep audio';
    const seconds = Math.floor(info.duration);
    const duration = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    const width = Math.round(info.width);
    const height = Math.round(info.height);
    $('meta').textContent = [size(source.size), `${width} × ${height}`, duration,
      info.fps ? `${Number(info.fps.toFixed(2))} fps` : 'Frame rate unavailable',
      long ? '1 output' : '3 outputs'].join(' · ');
    defaults();
  } catch (error) {
    if (job !== run) return;
    $('meta').textContent = error instanceof Error ? error.message : 'The video could not be read.';
    $('retry').hidden = false;
  } finally {
    if (job === run) stopJob();
  }
}
$('retry').onclick = inspect;

function resetEditor() {
  for (const id of ['trimIn', 'trimOut', 'startTime', 'endTime']) $(id).max = info.duration;
  $('trimIn').value = '0';
  $('trimOut').value = info.duration;
  $('customSpeed').value = '1';
  updateEditor();
}

function updateEditor() {
  const { start, end, speed } = editSettings();
  $('startTime').value = Number(start.toFixed(3));
  $('endTime').value = Number(end.toFixed(3));
  const timeline = $('trimTimeline').style;
  timeline.setProperty('--trim-start', `${100 * start / info.duration}%`);
  timeline.setProperty('--trim-end', `${100 * end / info.duration}%`);
  $('trimIn').setAttribute('aria-valuetext', `${start.toFixed(2)} seconds`);
  $('trimOut').setAttribute('aria-valuetext', `${end.toFixed(2)} seconds`);
  const valid = $('customSpeed').validity.valid;
  const duration = (end - start) / speed;
  $('editDuration').value = valid ? `${duration < 0.01 ? '<0.01' : Number(duration.toFixed(2))} s output` : 'Check speed';
  if (valid) $('speed').value = Math.max(0.5, Math.min(3, speed));
  $('speed').setAttribute('aria-valuetext', `${Number($('speed').value)}×`);
  const rate = applyPreviewSpeed();
  $('editHint').textContent = !valid ? 'Enter a speed from 0.1× to 100×.' :
    rate !== speed ? `Preview speed ${rate}× · Export speed ${speed}×` : '';
}

function setTrim(startHandle, value) {
  const { start, end } = editSettings();
  const gap = Math.min(0.01, info.duration);
  if (Number.isFinite(value)) {
    const limit = startHandle ? Math.max(0, Math.min(end - gap, value)) :
      Math.min(info.duration, Math.max(start + gap, value));
    $(startHandle ? 'trimIn' : 'trimOut').value = limit;
    if (active === original && player.readyState) {
      player.pause();
      const edit = editSettings();
      player.currentTime = startHandle ? edit.start : Math.max(edit.start, edit.end - 0.001);
    }
  }
  updateEditor();
}

for (const [range, number, isStart] of [['trimIn', 'startTime', true], ['trimOut', 'endTime', false]]) {
  $(range).oninput = () => setTrim(isStart, $(range).valueAsNumber);
  $(number).onchange = () => setTrim(isStart, $(number).valueAsNumber);
}
$('trimTimeline').onpointerdown = event => {
  if (event.target instanceof HTMLInputElement || !player.readyState || active !== original) return;
  const rect = $('trimTimeline').getBoundingClientRect();
  const { start, end } = editSettings();
  player.currentTime = Math.max(start, Math.min(end, info.duration * (event.clientX - rect.left) / rect.width));
};
$('speed').oninput = () => {
  $('customSpeed').value = Number($('speed').value).toFixed(2);
  updateEditor();
  fields();
};
$('customSpeed').oninput = () => { updateEditor(); fields(); };

function originalEdit() {
  return comparisonEdit ?? (info ? editSettings() : null);
}

function applyPreviewSpeed() {
  const speed = active && active === original ? originalEdit()?.speed : 1;
  const rate = Number.isFinite(speed) ? Math.max(0.5, Math.min(3, speed)) : 1;
  try { player.playbackRate = rate; } catch { player.playbackRate = 1; }
  return player.playbackRate;
}

function showingOriginal() {
  return info && (comparison ? comparison.shown : active) === original;
}

function cueTrimStart(start) {
  // Rewind while paused so the next native Play never starts at the trim end.
  player.pause();
  player.currentTime = start;
}

function checkTrimEnd() {
  clearTimeout(trimEndTimer);
  if (!showingOriginal() || player.paused || player.seeking) return;
  const { start, end } = originalEdit();
  if (end >= Math.min(info.duration, player.duration)) return;
  const remaining = end - player.currentTime;
  if (remaining <= 0) {
    cueTrimStart(start);
  } else if (player.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
    // Native timeupdate events can miss the end of short, sped-up selections.
    trimEndTimer = setTimeout(checkTrimEnd, Math.max(8, remaining * 1000 / player.playbackRate));
  }
}

player.addEventListener('timeupdate', () => {
  if (!showingOriginal()) return;
  $('trimTimeline').style.setProperty('--trim-position', `${100 * player.currentTime / info.duration}%`);
  checkTrimEnd();
});
player.addEventListener('play', () => {
  if (!showingOriginal()) return;
  const { start, end } = originalEdit();
  // Dragging the end handle cues the picture just inside the boundary. Treat
  // that cue like the endpoint so Play never spends one tick at the end first.
  const endCue = end - Math.min(0.002, (end - start) / 2);
  if (player.currentTime < start || player.currentTime >= endCue) player.currentTime = start;
  checkTrimEnd();
});
player.addEventListener('seeked', () => {
  if (showingOriginal() && !player.paused && player.currentTime < originalEdit().start - 0.002) {
    player.currentTime = originalEdit().start;
  }
  checkTrimEnd();
});
player.addEventListener('ended', () => {
  if (!showingOriginal()) return;
  const { start, end } = originalEdit();
  if (start > 0 || end < info.duration) cueTrimStart(start);
});
for (const event of ['playing', 'ratechange']) player.addEventListener(event, checkTrimEnd);
for (const event of ['pause', 'seeking', 'waiting', 'ended']) {
  player.addEventListener(event, () => clearTimeout(trimEndTimer));
}

function previewStatus(message) {
  player.hidden = Boolean(message);
  $('loading').hidden = !message;
  $('loading').textContent = message || '';
}

player.onerror = () => {
  if (comparison) return;
  if (!active || player.currentSrc !== active.url) return;
  active.unavailable = true;
  previewStatus('Original preview unavailable in this browser');
};
player.onloadedmetadata = () => {
  if (comparison) return;
  if (!active || player.currentSrc !== active.url || !player.videoWidth) return;
  previewStatus('');
  applyPreviewSpeed();
  const position = restore;
  restore = undefined;
  if (position?.time) player.currentTime = Math.min(position.time, player.duration || Infinity);
  if (position?.playing) player.play().catch(() => {});
};

function frameAt(frames, time, timestamp) {
  let first = 0;
  let end = frames.length;
  while (first < end) {
    const middle = (first + end) >>> 1;
    if (timestamp(frames[middle]) <= time + 0.000001) first = middle + 1;
    else end = middle;
  }
  return Math.max(0, first - 1);
}

function comparisonPosition(deck) {
  const video = deck.players.get(deck.shown);
  if (!video) return deck.position;
  const playing = !video.paused;
  if (deck.frameMap) {
    const { frames, sourceTimes } = deck.frameMap;
    const time = deck.presented.get(video) ?? video.currentTime;
    if (deck.shown !== original) {
      const index = frameAt(frames, time, frame => frame.output);
      return { index, time: frames[index].source, playing };
    }
    const sourceTime = sourceTimes[frameAt(sourceTimes, time, timestamp => timestamp)];
    let index = frameAt(frames, sourceTime, frame => frame.source);
    // Speed and frame-rate caps can drop source frames. Use the nearest one that survived.
    if (index + 1 < frames.length && frames[index + 1].source - sourceTime < sourceTime - frames[index].source) index++;
    return { index, time: video.currentTime, playing };
  }
  const time = deck.shown === original ? video.currentTime :
    comparisonEdit.start + video.currentTime * comparisonEdit.speed;
  return { time, playing };
}

function showComparisonFrame(deck, version) {
  for (const [option, video] of deck.players) {
    const visible = option === version;
    video.controls = visible;
    video.classList.toggle('preview-standby', !visible);
    if (visible) video.removeAttribute('aria-hidden');
    else video.setAttribute('aria-hidden', 'true');
  }
  deck.shown = version;
}

function prepareComparisonFrame(deck, version) {
  const video = deck.players.get(version);
  const request = deck.request?.version === version ? deck.request : null;
  if (version.unavailable || video.error) {
    version.unavailable = true;
    if (version === original) {
      const button = $('versions').firstElementChild;
      if (button) button.title = 'Original preview unavailable in this browser';
    }
    if (request) {
      deck.request = null;
      showComparisonFrame(deck, null);
      $('loading').hidden = false;
      $('loading').textContent = version === original ? 'Original preview unavailable in this browser' :
        'Preview unavailable in this browser. The MP4 can still be downloaded.';
    }
    return;
  }
  if (!request && (version === deck.shown || !deck.warmPosition)) return;
  if (video.readyState < 1 || video.seeking) return;
  const position = request ?? deck.warmPosition;
  const { start, end, speed } = comparisonEdit;
  const sourceTime = Math.max(start, Math.min(end, position.time));
  let time = version === original ? sourceTime : (sourceTime - start) / speed;
  const { frames, duration } = deck.frameMap ?? {};
  if (frames) {
    const index = position.index ?? 0;
    const frame = frames[index];
    const first = version === original ? frame.source : frame.output;
    const last = version === original ? frame.sourceEnd : frames[index + 1]?.output ?? duration;
    // Seek inside the sample's interval so timestamp rounding cannot land on the preceding frame.
    time = first + Math.min(0.004, Math.max(0, (last - first) / 2));
  }
  const target = Math.max(0, Math.min(time, (video.duration || Infinity) - 0.000001));
  if (deck.seekTargets.get(video) !== target && Math.abs(video.currentTime - target) > (frames ? 0.000001 : 0.001)) {
    deck.seekTargets.set(video, target);
    deck.presented.delete(video);
    video.currentTime = target;
    return;
  }
  if (!request || video.readyState < 2) return;
  const previous = deck.players.get(deck.shown);
  if (previous && previous !== video) {
    previous.pause();
    video.muted = previous.muted;
    video.volume = previous.volume;
  }
  deck.request = null;
  showComparisonFrame(deck, version);
  if (version === original) applyPreviewSpeed();
  $('loading').hidden = true;
  if (request.playing) video.play().catch(() => {});
}

function openComparison(versions, frameMap) {
  const controller = new AbortController();
  const deck = { players: new Map(), controller, frameMap, presented: new Map(), seekTargets: new Map(),
    shown: original, position: { time: 0, playing: false } };
  comparison = deck;
  for (const version of versions) {
    const video = version === original ? player : document.createElement('video');
    deck.players.set(version, video);
    video.dataset.preview = version.label;
    video.preload = 'auto';
    video.playsInline = true;
    video.hidden = false;
    if (frameMap && video.requestVideoFrameCallback) {
      let callback;
      const observe = (_, { mediaTime }) => {
        if (!video.seeking) deck.presented.set(video, mediaTime);
        callback = video.requestVideoFrameCallback(observe);
      };
      callback = video.requestVideoFrameCallback(observe);
      controller.signal.addEventListener('abort', () => video.cancelVideoFrameCallback(callback), { once: true });
    }
    video.addEventListener('seeking', () => {
      deck.presented.delete(video);
      if (deck.shown === version && !deck.request) deck.seekTargets.delete(video);
    }, { signal: controller.signal });
    video.addEventListener('play', () => deck.seekTargets.delete(video), { signal: controller.signal });
    for (const event of ['loadedmetadata', 'loadeddata', 'canplay', 'seeked', 'error']) {
      video.addEventListener(event, () => prepareComparisonFrame(deck, version), { signal: controller.signal });
    }
    for (const event of ['pause', 'seeked']) {
      video.addEventListener(event, () => {
        if (deck.request || deck.shown !== version || !video.paused) return;
        clearTimeout(deck.timer);
        deck.timer = setTimeout(() => {
          if (deck.request || deck.shown !== version || !video.paused || video.seeking) return;
          deck.warmPosition = comparisonPosition(deck);
          for (const option of deck.players.keys()) prepareComparisonFrame(deck, option);
        }, 80);
      }, { signal: controller.signal });
    }
    if (version !== original) {
      video.src = version.url;
      player.before(video);
    }
  }
  showComparisonFrame(deck, original.unavailable ? null : original);
  if (original.unavailable) deck.position = { time: comparisonEdit.start, playing: false };
  else $('loading').hidden = true;
  restore = undefined;
}

function selectComparisonVersion(version) {
  const deck = comparison;
  if (deck.request?.version === version || (!deck.request && deck.shown === version)) return;
  deck.position = deck.request ?? comparisonPosition(deck);
  deck.request = { ...deck.position, version };
  deck.warmPosition = deck.request.playing ? null : deck.request;
  deck.players.get(deck.shown)?.pause();
  for (const option of deck.players.keys()) prepareComparisonFrame(deck, option);
}

function closeComparison(restoreOriginal = false) {
  if (!comparison) return;
  const deck = comparison;
  const position = deck.request ?? comparisonPosition(deck);
  const shown = deck.players.get(deck.shown);
  if (restoreOriginal && shown && shown !== player) {
    player.muted = shown.muted;
    player.volume = shown.volume;
  }
  deck.controller.abort();
  clearTimeout(deck.timer);
  for (const video of deck.players.values()) {
    if (video === player) continue;
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
  }
  comparison = undefined;
  player.preload = 'metadata';
  player.controls = true;
  player.classList.remove('preview-standby');
  player.removeAttribute('aria-hidden');
  delete player.dataset.preview;
  if (!restoreOriginal) return;
  active = original;
  previewStatus(original.unavailable ? 'Original preview unavailable in this browser' :
    player.readyState ? '' : 'Loading preview…');
  applyPreviewSpeed();
  if (!original.unavailable) {
    if (player.readyState) {
      player.currentTime = Math.min(position.time, player.duration || Infinity);
      if (position.playing) player.play().catch(() => {});
    } else {
      restore = position;
    }
  }
}

form.onsubmit = async event => {
  event.preventDefault();
  if (!info || job || $('compress').disabled) return;
  const goal = Number(form.elements.goal.value);
  const levels = outputLevels(info.duration, goal, slider.valueAsNumber);
  const selected = settings();
  $('error').textContent = '';
  $('view').textContent = '';
  panel('working');
  progress.removeAttribute('value');
  $('working').scrollIntoView({ block: 'nearest' });
  $('cancel').focus({ preventScroll: true });
  const run = new MediaJob(({ stage, progress: percent }) => {
    if (job !== run) return;
    if ($('stage').textContent !== stage) $('stage').textContent = stage;
    if (percent == null) progress.removeAttribute('value');
    else progress.value = percent;
  }, device);
  job = run;
  try {
    const { outputs, screen, frameMap } = await run.encode(source, info, selected, levels);
    if (job !== run) return;
    comparisonEdit = selected.edit;
    showResults(goal, outputs, screen, frameMap);
  } catch (error) {
    if (job !== run) return;
    panel('settings');
    $('error').textContent = error instanceof Error ? error.message : 'Compression failed. Try smaller settings.';
    $('compress').focus();
  } finally {
    if (job === run) stopJob();
  }
};

function showResults(goal, outputs, screen, frameMap) {
  const compare = outputs.length === 3;
  results = outputs.map(({ blob, crf }, index) => ({
    url: URL.createObjectURL(blob),
    bytes: blob.size,
    label: outputs.length === 1 ? 'Compressed' : labels[index],
    filename: (source.name.replace(/\.[^.]+$/, '') || 'video') +
      `-clipshrinker-${outputs.length === 1 ? 'compressed' : labels[index].toLowerCase().replace(' ', '-')}-crf${crf}.mp4`,
  }));
  const versions = [original, ...results];
  const container = $('versions');
  container.replaceChildren();
  $('summary').textContent = priorities[goal].name + ' priority' + (screen ? ' · Screen recording settings' : '');
  for (const version of versions) {
    const button = document.createElement('button');
    const detail = document.createElement('small');
    const change = 100 * (version.bytes / source.size - 1);
    let savings = 'Same size';
    if (change !== 0) {
      const difference = Math.abs(change);
      const percent = difference < 0.1 ? 'Less than 0.1%' : `${difference.toFixed(1)}%`;
      savings = `${percent} ${change < 0 ? 'smaller' : 'larger'}`;
    }
    if (compare && version !== original) {
      const sizeText = document.createElement('span');
      sizeText.className = 'compare-size';
      sizeText.textContent = size(version.bytes);
      const full = document.createElement('span');
      full.className = 'full-savings';
      full.textContent = ' · ' + savings;
      const compact = document.createElement('span');
      compact.className = 'compact-savings';
      const difference = Math.abs(change);
      compact.textContent = change === 0 ? 'Same size' :
        (change < 0 ? '−' : '+') + (difference < 0.1 ? '<0.1' : difference.toFixed(1)) + '%';
      compact.setAttribute('aria-label', savings);
      detail.append(sizeText, full, compact);
    } else {
      detail.textContent = size(version.bytes) + (version === original ? '' : ' · ' + savings);
    }
    button.append(version.label, detail);
    button.onclick = () => {
      for (const option of container.children) option.setAttribute('aria-pressed', String(option === button));
      $('view').textContent = version.label + ' · ' + size(version.bytes);
      $('download').disabled = version === original;
      active = version;
      selectComparisonVersion(version);
    };
    container.append(button);
  }
  panel('results', compare);
  openComparison(versions, frameMap);
  const selected = container.children[compare ? 2 : 1];
  selected.click();
  if (!compare) $('results').scrollIntoView({ block: 'nearest' });
  selected.focus({ preventScroll: true });
}

$('download').onclick = () => {
  if (!active?.filename || $('download').disabled) return;
  const anchor = document.createElement('a');
  anchor.href = active.url;
  anchor.download = active.filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
};
$('cancel').onclick = () => {
  stopJob();
  panel('settings');
  $('error').textContent = 'Compression canceled.';
  $('compress').focus();
};
$('back').onclick = () => {
  closeComparison(true);
  comparisonEdit = undefined;
  releaseResults();
  $('versions').replaceChildren();
  $('view').textContent = '';
  $('download').disabled = true;
  panel('settings');
  $('compress').focus();
};
window.addEventListener('pagehide', event => {
  if (!event.persisted) clearSource();
  else if (job) {
    stopJob();
    panel('settings');
    $('error').textContent = 'Processing stopped when you left the page.';
    if (!info) $('retry').hidden = false;
  }
});
