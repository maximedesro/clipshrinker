import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { chromium, firefox, webkit } from 'playwright';
import { makeScreens } from './screens.mjs';
import { makeSparseMp4 } from './large-file.mjs';

const work = await mkdtemp(join(tmpdir(), 'clipshrinker-browser-'));
const servers = [];
const serverRequests = new Map();
const smoke = process.env.FOLD_SMOKE === '1';
const browserName = process.env.FOLD_BROWSER || 'chrome';
const launchers = { chrome: chromium, msedge: chromium, chromium, firefox, webkit };
let browser;
const fixture = name => join(work, 'private-fixture-' + name);
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...args]);
const ffprobe = path => JSON.parse(execFileSync('ffprobe',
  ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path], { encoding: 'utf8' }));
const started = performance.now();
const elapsed = since => (performance.now() - since) / 1000;
const timeout = Number(process.env.FOLD_TEST_TIMEOUT || 45_000);

async function server(single = false) {
  const child = spawn(process.execPath, ['scripts/serve.mjs'], {
    env: { ...process.env, PORT: '0', FOLD_TEST_AUDIT: '1', FOLD_SINGLE_THREAD: single ? '1' : '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  servers.push(child);
  const lines = createInterface({ input: child.stdout });
  const requests = [];
  const origin = await Promise.race([
    once(lines, 'line').then(([line]) => line.match(/http:\/\/\S+/)[0]),
    once(child, 'exit').then(([status]) => { throw new Error('Server exited with ' + status); }),
  ]);
  serverRequests.set(origin, requests);
  lines.on('line', line => requests.push(JSON.parse(line)));
  return origin;
}

function makeFixtures() {
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=12:duration=4',
    '-itsoffset', '0.25', '-f', 'lavfi', '-i', 'sine=frequency=550:sample_rate=48000:duration=3.5',
    '-c:v', 'libx264', '-c:a', 'aac', fixture('av.mp4'));
  if (smoke) return;
  for (const [name, denominator] of [['below', 179999], ['exact', 180000], ['above', 180001]]) {
    ffmpeg('-f', 'lavfi', '-i', `color=blue:size=96x64:rate=180000/${denominator}`,
      '-frames:v', '180', '-c:v', 'libx264', '-video_track_timescale', '180000', fixture(name + '.mp4'));
    assert.equal(Number(ffprobe(fixture(name + '.mp4')).format.duration), denominator / 1000);
  }
  ffmpeg('-display_rotation', '90', '-i', fixture('av.mp4'), '-c', 'copy', fixture('portrait.mov'));
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=160x96:rate=9:duration=2',
    '-c:v', 'libvpx', '-live', '1', fixture('live.webm'));
  assert.equal(ffprobe(fixture('live.webm')).format.duration, undefined);
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=160x96:rate=8:duration=2',
    '-c:v', 'mpeg4', fixture('legacy.avi'));
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=160x96:rate=5:duration=2',
    '-vf', "setpts='(N+floor(N/3))/5/TB'", '-fps_mode', 'vfr', '-c:v', 'libx264', fixture('vfr.mp4'));
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=300:duration=1', fixture('audio-only.wav'));
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=160x96:rate=12:duration=2',
    '-vf', 'format=yuv420p10le,setparams=range=limited:color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc',
    '-c:v', 'libx265', '-x265-params', 'colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:log-level=error',
    '-tag:v', 'hvc1', '-movflags', '+write_colr', fixture('hdr.mp4'));
  assert.equal(ffprobe(fixture('hdr.mp4')).streams[0].color_transfer, 'smpte2084');
}

function watchNetwork(context, origin) {
  const requests = [];
  context.on('request', request => requests.push({
    url: request.url(), method: request.method(), body: request.postData(),
  }));
  return {
    requests,
    verify() {
      for (const request of requests) {
        assert.equal(request.method, 'GET');
        assert.equal(request.body, null);
        const url = new URL(request.url);
        if (url.protocol === 'blob:') continue;
        assert.equal(url.origin, origin);
        assert.equal(url.search, '');
        assert.match(url.pathname, /^\/(?:$|(?:app|engine|encoder-worker|settings|media)\.js$|style\.css$|film\.svg$|favicon\.ico$|fonts\/bricolage-grotesque-latin-v10\.woff2$|engine\/)/);
        assert.ok(!request.url.includes('private-fixture'));
      }
    },
  };
}

async function openPage(url, options = {}) {
  const context = await browser.newContext({ acceptDownloads: true, ...options });
  const net = watchNetwork(context, new URL(url).origin);
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  page.on('pageerror', error => console.error('PAGE ERROR:', error.message));
  page.on('console', message => {
    if (message.type() === 'error' || process.env.FOLD_TRACE) console.error('CONSOLE:', message.text());
  });
  if (process.env.FOLD_TRACE) {
    await page.addInitScript(() => window.addEventListener('DOMContentLoaded', () => {
      new MutationObserver(() => console.info(document.querySelector('#stage').textContent))
        .observe(document.querySelector('#stage'), { childList: true });
    }));
  }
  await page.goto(url);
  return { context, net, page };
}

async function removeVideo(page) {
  if (await page.locator('body.comparing').count()) await page.locator('#back').click();
  await page.locator('#remove').click();
}

async function importVideo(page, name, count) {
  const start = performance.now();
  await page.locator('#file').setInputFiles(fixture(name));
  await page.waitForFunction(() => !document.querySelector('#compress').disabled ||
    !document.querySelector('#retry').hidden);
  assert.equal(await page.locator('#retry').isVisible(), false, await page.locator('#meta').textContent());
  const metadata = await page.locator('#meta').textContent();
  assert.match(metadata, new RegExp(`${count} outputs?$`));
  console.log(`Probe ${name} (${elapsed(start).toFixed(2)}s): ${metadata}`);
  return metadata;
}

async function startEncode(page, count) {
  const start = performance.now();
  await page.locator('#compress').click();
  await page.waitForFunction(() => !document.querySelector('#results').hidden ||
    Boolean(document.querySelector('#error').textContent));
  assert.equal(await page.locator('#results').isVisible(), true, await page.locator('#error').textContent());
  assert.equal(await page.locator('#versions button').count(), count + 1);
  console.log(`Encode ${count} output(s) in ${elapsed(start).toFixed(2)}s`);
}

function verifyMedia(path, expected) {
  const probe = ffprobe(path);
  const video = probe.streams.filter(stream => stream.codec_type === 'video');
  const audio = probe.streams.filter(stream => stream.codec_type === 'audio');
  assert.equal(video.length, 1);
  assert.equal(video[0].codec_name, 'h264');
  assert.equal(video[0].pix_fmt, 'yuv420p');
  assert.equal(video[0].width, expected.width);
  assert.equal(video[0].height, expected.height);
  assert.equal(video[0].sample_aspect_ratio, '1:1');
  assert.equal(video[0].side_data_list?.find(item => item.rotation), undefined);
  assert.equal(audio.length, expected.audio ? 1 : 0);
  if (expected.audio) {
    assert.equal(audio[0].codec_name, 'aac');
    assert.equal(audio[0].profile, 'LC');
    assert.ok(Math.abs(Number(audio[0].start_time) - expected.audioStart) < 0.06, audio[0].start_time);
    assert.ok(Math.abs(Number(audio[0].duration) - Number(ffprobe(fixture('av.mp4')).streams[1].duration)) < 0.06, audio[0].duration);
  }
  const duration = Number(video[0].duration);
  assert.ok(Math.abs(duration - expected.duration) <= (expected.tolerance ?? 0.1), String(duration));
  const [n, d] = video[0].avg_frame_rate.split('/').map(Number);
  assert.ok(n / d <= expected.fps + Math.max(0.11, 1 / duration), video[0].avg_frame_rate);
  if (expected.frames) assert.equal(Number(video[0].nb_frames), expected.frames);
  ffmpeg('-xerror', '-i', path, '-fps_mode', 'passthrough', '-enc_time_base', '1:90000', '-f', 'null', '-');
  if (expected.packetCap || expected.sameTimestamps) {
    const pts = media => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_packets', '-show_entries', 'packet=pts_time', '-of', 'json', media], { encoding: 'utf8' }))
      .packets.map(packet => Number(packet.pts_time)).sort((a, b) => a - b);
    const timeline = pts(path);
    if (expected.packetCap) {
      for (let index = 1; index < timeline.length; index++) {
        assert.ok(timeline[index] - timeline[index - 1] >= 1 / expected.packetCap - 1 / 90000);
      }
    }
    if (expected.sameTimestamps) {
      const original = pts(expected.sameTimestamps);
      assert.equal(timeline.length, original.length, 'VFR frame count');
      for (let index = 0; index < timeline.length; index++) {
        assert.ok(Math.abs(timeline[index] - original[index]) <= 1 / 90000, 'VFR presentation timestamp');
      }
    }
  }
  return probe;
}

async function getDownloads(page, prefix, crfs, expected) {
  const bytes = [];
  for (const [index, crf] of crfs.entries()) {
    await page.locator('#versions button').nth(index + 1).click();
    const version = (await page.locator('#versions button').nth(index + 1).evaluate(button => button.firstChild.textContent));
    await page.locator(`video[controls][data-preview="${version}"]`).waitFor();
    const playback = await page.locator('video[controls]').evaluate(async video => {
      video.muted = true;
      if (video.currentTime !== 0) {
        await new Promise(resolve => {
          video.addEventListener('seeked', resolve, { once: true });
          video.currentTime = 0;
        });
      }
      await video.play().catch(error => {
        // Chromium can reach the end immediately for a single-frame video.
        if (!video.ended) throw error;
      });
      await new Promise((resolve, reject) => {
        const check = setInterval(() => {
          if (video.currentTime <= 0.02) return;
          clearInterval(check);
          clearTimeout(deadline);
          resolve();
        }, 30);
        const deadline = setTimeout(() => {
          clearInterval(check);
          reject(new Error('Playback did not advance'));
        }, 6000);
      });
      video.pause();
      return video.currentTime > 0;
    });
    assert.ok(playback);
    const pending = page.waitForEvent('download');
    await page.locator('#download').click();
    const download = await pending;
    assert.ok(download.suggestedFilename().endsWith(`-crf${crf}.mp4`), download.suggestedFilename());
    const path = join(work, `${prefix}-${crf}.mp4`);
    await download.saveAs(path);
    verifyMedia(path, expected);
    const data = await readFile(path);
    assert.ok(data.indexOf('moov') > 0 && data.indexOf('moov') < data.indexOf('mdat'), 'faststart');
    bytes.push((await stat(path)).size);
  }
  console.log(prefix, 'downloaded bytes:', bytes.join(', '));
  return bytes;
}

async function exercise() {
  const url = process.env.FOLD_URL || await server(process.env.FOLD_ISOLATION === '0');
  const mobile = process.env.FOLD_MOBILE === '1';
  const { context, page, net } = await openPage(url, mobile ? {
    isMobile: true, viewport: { width: 390, height: 844 }, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/159.0 Mobile Safari/537.36',
  } : {});
  assert.equal(await page.evaluate(() => crossOriginIsolated), process.env.FOLD_ISOLATION !== '0');
  assert.equal(net.requests.some(request => request.url.includes('/engine/')), false);
  await importVideo(page, 'av.mp4', 3);
  await page.locator('#sound').check();
  await startEncode(page, 3);
  await getDownloads(page, 'balanced', [26, 29, 32], {
    width: 320, height: 180, fps: 12, duration: 4, audio: true, audioStart: 0.25,
  });
  await page.locator('#versions button').nth(0).click();
  assert.equal(await page.locator('#download').isDisabled(), true);
  await page.locator('video[controls][data-preview="Original"]').waitFor();
  await page.locator('video[controls]').evaluate(video => new Promise(resolve => {
    video.addEventListener('seeked', resolve, { once: true });
    video.currentTime = 1.3;
  }));
  await page.waitForFunction(() => [...document.querySelectorAll('.screen video')].every(video =>
    video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - 1.3) < 0.1));
  const held = await page.evaluate(() => {
    const target = document.querySelector('video[data-preview="Best quality"]');
    Object.defineProperty(target, 'readyState', { configurable: true, value: 1 });
    document.querySelector('#versions button:nth-child(2)').click();
    return {
      visible: document.querySelector('video[controls]').dataset.preview,
      loadingHidden: document.querySelector('#loading').hidden,
    };
  });
  assert.deepEqual(held, { visible: 'Original', loadingHidden: true });
  await page.locator('#versions button').nth(1).click();
  await page.locator('#versions button').nth(3).click();
  await page.evaluate(() => {
    const target = document.querySelector('video[data-preview="Best quality"]');
    delete target.readyState;
    target.dispatchEvent(new Event('canplay'));
  });
  await page.waitForFunction(() => {
    const video = document.querySelector('video[controls][data-preview="Smallest"]');
    return video && Math.abs(video.currentTime - 1.3) < 0.1;
  });
  if (smoke) {
    if (mobile) {
      const wasm = net.requests.filter(request => request.url.endsWith('.wasm.gz'));
      assert.ok(wasm.length && wasm.every(request => request.url.includes('/core-0.12.10/')));
    }
    net.verify();
    return;
  }

  await page.reload();
  assert.equal(await page.locator('#sound').isChecked(), true);
  await importVideo(page, 'below.mp4', 3);
  assert.equal(await page.locator('#sound').isDisabled(), true);
  await page.locator('input[name=goal][value="0"]').check();
  await startEncode(page, 3);
  await getDownloads(page, 'quality-boundary', [22, 25, 28], {
    width: 96, height: 64, fps: 1, duration: 179.999, tolerance: 1.1, audio: false,
  });
  await removeVideo(page);
  await importVideo(page, 'exact.mp4', 3);
  assert.equal(await page.locator('#tune').isVisible(), false);
  await page.locator('input[name=goal][value="2"]').check();
  await startEncode(page, 3);
  await getDownloads(page, 'size-boundary', [30, 33, 36], {
    width: 96, height: 64, fps: 1, duration: 180, tolerance: 1.1, audio: false,
  });
  await removeVideo(page);
  await importVideo(page, 'above.mp4', 1);
  assert.equal(await page.locator('#tune').evaluate(details => details.open), false);
  await page.locator('#tune summary').click();
  await page.locator('#quality').fill('24.7');
  await page.locator('#tune summary').click();
  assert.equal(await page.locator('#override').textContent(), 'CRF 24.7');
  await page.locator('input[name=goal][value="2"]').check();
  assert.equal(await page.locator('#quality').inputValue(), '33');
  await page.locator('#tune summary').click();
  await page.locator('#quality').fill('24.7');
  await page.locator('#tune summary').click();
  await startEncode(page, 1);
  await getDownloads(page, 'long-override', [24.7], {
    width: 96, height: 64, fps: 1, duration: 180.001, tolerance: 1.1, audio: false,
  });
  await removeVideo(page);
  await importVideo(page, 'portrait.mov', 3);
  assert.equal(await page.locator('#sound').isChecked(), true);
  await page.locator('#sound').uncheck();
  await page.locator('#resolution').selectOption('-1');
  await page.locator('#pixels').fill('100');
  await page.locator('#rate').selectOption('-1');
  await page.locator('#fps').fill('6.5');
  assert.equal(await page.locator('#outputSize').textContent(), '100 × 178');
  await page.locator('#compress').click();
  await page.waitForFunction(() => document.querySelector('#stage').textContent.includes('Compressing'));
  await page.locator('#cancel').click();
  assert.equal(await page.locator('#error').textContent(), 'Compression canceled.');
  await startEncode(page, 3);
  await getDownloads(page, 'portrait-custom', [26, 29, 32], {
    width: 100, height: 178, fps: 6.5, packetCap: 6.5, duration: 4, tolerance: 0.3, audio: false,
  });
  await page.locator('#back').click();
  await page.locator('#fps').fill('0.01');
  await startEncode(page, 3);
  await getDownloads(page, 'portrait-single-frame', [26], {
    width: 100, height: 178, fps: 0.01, frames: 1, duration: 4, audio: false,
  });
  await page.reload();
  assert.equal(await page.locator('#sound').isChecked(), false);
  await importVideo(page, 'live.webm', 3);
  await startEncode(page, 3);
  await getDownloads(page, 'missing-duration', [26, 29, 32], {
    width: 160, height: 96, fps: 9, duration: 2, audio: false,
  });
  await removeVideo(page);
  await importVideo(page, 'legacy.avi', 3);
  await page.waitForFunction(() => document.querySelector('#loading').textContent.includes('unavailable'));
  await startEncode(page, 3);
  await getDownloads(page, 'legacy', [26], { width: 160, height: 96, fps: 8, duration: 2, audio: false });
  await removeVideo(page);
  await importVideo(page, 'vfr.mp4', 3);
  await startEncode(page, 3);
  await getDownloads(page, 'vfr', [26], {
    width: 160, height: 96, fps: 5, sameTimestamps: fixture('vfr.mp4'),
    duration: Number(ffprobe(fixture('vfr.mp4')).format.duration), audio: false,
  });
  await removeVideo(page);
  await importVideo(page, 'hdr.mp4', 3);
  await startEncode(page, 3);
  await getDownloads(page, 'hdr-to-sdr', [26], { width: 160, height: 96, fps: 12, duration: 2, audio: false });
  assert.equal(ffprobe(join(work, 'hdr-to-sdr-26.mp4')).streams[0].color_transfer, 'bt709');
  await removeVideo(page);
  await page.locator('#file').setInputFiles(fixture('audio-only.wav'));
  await page.locator('#retry').waitFor();
  assert.match(await page.locator('#meta').textContent(), /video track/i);
  net.verify();
  const wire = serverRequests.get(url);
  if (wire) {
    const wasm = wire.filter(([, path]) => path.endsWith('.wasm.gz'));
    console.log('WASM requests that reached the server:', wasm.length);
    assert.ok(wasm.length > 0);
    for (const [method, path] of wire) {
      assert.equal(method, 'GET');
      assert.ok(!path.includes('?') && !path.includes('private-fixture'));
    }
    if (browserName === 'chrome') assert.equal(wasm.length, 1, 'warm engine should use the asset cache');
    assert.ok(wasm.length <= 3, 'at most one fetch per page load when storage is unavailable');
  }
  if (process.env.FOLD_EDITS === '1') {
    await checkEdits(page, net);
    await checkComparisonFrames(page, net);
  }
  if (process.env.FOLD_SCREENS === '1') await checkScreens(page, net);
  if (process.env.FOLD_LARGE === '1') await checkLarge(page, net);
  if (process.env.FOLD_FORMATS === '1') await checkFormats(page, net);
  await context.close();

  if (!process.env.FOLD_URL) {
    const narrow = await openPage(await server(true), { viewport: { width: 390, height: 844 } });
    assert.equal(await narrow.page.evaluate(() => crossOriginIsolated), false);
    await importVideo(narrow.page, 'av.mp4', 3);
    const stages = narrow.page.waitForFunction(() => document.querySelector('#stage').textContent.includes('version 1 of 3'));
    await startEncode(narrow.page, 3);
    await stages;
    await getDownloads(narrow.page, 'single-thread', [26, 29, 32], {
      width: 320, height: 180, fps: 12, duration: 4, audio: false,
    });
    if (process.env.FOLD_EDITS === '1') {
      await checkEdits(narrow.page, narrow.net, true);
      await checkComparisonFrames(narrow.page, narrow.net);
    }
    narrow.net.verify();
    await narrow.context.close();
    if (browserName === 'chrome') await checkRecovery(url);
  }
}

async function checkComparisonFrames(page, net) {
  // Every source frame has a unique brightness, with long gaps in the presentation timeline.
  const fixtures = [[12288, 0], [12, 0], [12288, 0.25]];
  for (const [timeBase, offset] of fixtures) {
    ffmpeg('-f', 'lavfi', '-i', 'color=gray:size=96x64:rate=12', '-frames:v', '18',
      '-vf', "geq=lum='25+10*N':cb=128:cr=128,setpts='(N+4*gte(N,4)+6*gte(N,11))/12/TB'",
      '-fps_mode', 'vfr', '-c:v', 'libx264', '-crf', '10',
      '-output_ts_offset', String(offset), '-video_track_timescale', String(timeBase),
      fixture(`frame-markers-${timeBase}-${offset}.mp4`));
  }
  const buttons = page.locator('#versions button');
  const labels = ['Original', 'Best quality', 'Balanced', 'Smallest'];
  const visible = page.locator('video[controls][data-preview]');
  const readFrame = (first = false) => visible.evaluate(async (video, first) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    const deadline = performance.now() + 1000;
    let marker;
    do {
      await new Promise(requestAnimationFrame);
      context.drawImage(video, 0, 0, 1, 1);
      marker = context.getImageData(0, 0, 1, 1).data[0];
    } while (first && (marker < 53 || marker > 69) && performance.now() < deadline);
    return marker;
  }, first);
  const seek = (time, relative = false) => visible.evaluate((video, { time, relative }) =>
    new Promise((resolve, reject) => {
      let decoded = false;
      let sought = false;
      let settle;
      const finish = () => {
        clearTimeout(settle);
        clearTimeout(timer);
        video.cancelVideoFrameCallback(callback);
        resolve();
      };
      const timer = setTimeout(() => reject(new Error('The comparison video did not finish seeking')), 5000);
      const callback = video.requestVideoFrameCallback(() => {
        decoded = true;
        if (sought) finish();
      });
      video.addEventListener('seeked', () => {
        sought = true;
        if (decoded) finish();
        // Seeking within the same sample need not present a new video frame.
        else settle = setTimeout(finish, 300);
      }, { once: true });
      video.currentTime = relative ? video.duration * time : time;
    }), { time, relative });
  const select = async index => {
    await buttons.nth(index).click();
    await page.waitForFunction(label => {
      const video = document.querySelector('video[controls][data-preview]');
      return video?.dataset.preview === label && !video.seeking && video.readyState >= 2 && video.paused;
    }, labels[index]).catch(async error => {
      const states = await page.locator('video[data-preview]').evaluateAll(videos => videos.map(video =>
        [video.dataset.preview, video.controls, video.currentTime, video.readyState, video.seeking, video.paused]));
      throw new Error(`Could not select ${labels[index]}: ${JSON.stringify(states)}`, { cause: error });
    });
  };
  for (const [timeBase, start, offset] of [[12288, 0.48, 0], [12288, 0.61, 0], [12, 0.61, 0], [12288, 0.61, 0.25]]) {
    await removeVideo(page);
    await importVideo(page, `frame-markers-${timeBase}-${offset}.mp4`, 3);
    await page.locator('#editor summary').click();
    for (const [id, value] of [['startTime', start], ['endTime', offset ? 1.9 : 2.26]]) {
      await page.locator('#' + id).fill(String(value));
      await page.locator('#' + id).press('Tab');
    }
    await page.locator('#customSpeed').fill('2');
    await startEncode(page, 3);
    await select(0);
    await seek(0.68 + offset);
    const firstMarker = await readFrame(true);
    assert.ok(firstMarker >= 53 && firstMarker <= 69,
      `Expected the first source marker at time base 1/${timeBase}, trim ${start}, offset ${offset}: got ${firstMarker}`);
    await select(2);
    assert.ok(Math.abs(await readFrame(true) - firstMarker) <= 4, 'Expected the same first frame in Balanced');
    for (const fraction of [0.23, 0.51, 0.98, 0.51]) {
      await seek(fraction, true);
      const expected = await readFrame();
      assert.ok(expected > 25, `Expected a visible marker at ${start}, ${fraction}: ${expected}`);
      for (const choice of [0, 1, 3, 2]) {
        await select(choice);
        const actual = await readFrame();
        assert.ok(Math.abs(actual - expected) <= 4,
          `Time base 1/${timeBase}, trim ${start}, playback fraction ${fraction}, ${labels[choice]}: got ${actual}, expected ${expected}`);
      }
    }
    await select(0);
    await seek(0.77 + offset);
    assert.ok(Math.abs(await readFrame() - firstMarker) > 4, 'Expected a frame discarded by the export');
    for (const choice of [2, 0]) {
      await select(choice);
      const actual = await readFrame();
      assert.ok(Math.abs(actual - firstMarker) <= 4,
        `Expected the nearest retained frame in ${labels[choice]} at time base 1/${timeBase}, trim ${start}: got ${actual}, expected ${firstMarker}`);
    }
    await page.locator('#back').click();
  }
  net.verify();
  console.log('Frame markers matched across Original and all three trimmed versions');
}

async function checkEdits(page, net, sequential = false) {
  await removeVideo(page);
  await importVideo(page, 'av.mp4', 3);
  await page.locator('#editor summary').click();
  await page.locator('#sound').check();
  async function editAndDownload(speed, start, end, audible = true) {
    for (const [id, value] of [['startTime', start], ['endTime', end]]) {
      await page.locator('#' + id).fill(String(value));
      await page.locator('#' + id).press('Tab');
    }
    await page.locator('#customSpeed').fill(String(speed));
    assert.equal(Number(await page.locator('#speed').inputValue()), Math.max(0.5, Math.min(3, speed)));
    if (speed === 2 && audible) {
      const preview = page.locator('video[controls]');
      for (let replay = 0; replay < 2; replay++) {
        await preview.evaluate(video => {
          video.muted = true;
          return video.play();
        });
        await page.waitForFunction(time => {
          const video = document.querySelector('video[controls]');
          return video.paused && !video.seeking && Math.abs(video.currentTime - time) < 0.01;
        }, start);
      }
    }
    await startEncode(page, 3);
    await page.locator('#versions button').nth(0).click();
    assert.equal(await page.locator('#download').isDisabled(), true);
    if (speed === 2 && audible) {
      await page.locator('video[controls][data-preview="Original"]').waitFor();
      await page.locator('video[controls]').evaluate((video, time) => new Promise(resolve => {
        video.addEventListener('seeked', resolve, { once: true });
        video.currentTime = time;
      }), start + 1);
    }
    await page.locator('#versions button').nth(2).click();
    if (speed === 2 && audible) await page.waitForFunction(() => {
      const video = document.querySelector('video[controls][data-preview="Balanced"]');
      return video && video.playbackRate === 1 && Math.abs(video.currentTime - 0.5) < 0.07;
    });
    const download = page.waitForEvent('download');
    await page.locator('#download').click();
    const path = join(work, `edited-${speed}.mp4`);
    await (await download).saveAs(path);
    const probe = ffprobe(path);
    const [video, audio] = probe.streams;
    const duration = (end - start) / speed;
    assert.equal(video.codec_name, 'h264');
    assert.equal(audio.codec_name, 'aac');
    assert.ok(Math.abs(Number(probe.format.duration) - duration) < 0.035, probe.format.duration);
    assert.ok(Number(video.nb_frames) <= Math.ceil(12 * duration) + 1, video.nb_frames);
    ffmpeg('-xerror', '-i', path, '-map', '0:v:0', '-f', 'null', '-');
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', path, '-map', '0:a:0',
      '-f', 's16le', '-ac', '1', '-ar', '8000', '-']);
    let peak = 0;
    for (let index = 0; index < pcm.length; index += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(index)));
    assert.equal(peak > 200, audible, `AAC peak at ${speed}×: ${peak}`);
    console.log(`Edited ${speed}×, ${start}–${end}s: ${probe.format.duration}s with ${video.nb_frames} frames and ${audible ? 'audible' : 'silent'} AAC`);
    await page.locator('#back').click();
    return pcm;
  }
  if (sequential) {
    await editAndDownload(100, 0.1, 3.1);
    net.verify();
    return;
  }
  const pcm = await editAndDownload(2, 0.1, 3.1);
  let onset = 0;
  while (onset < pcm.length && Math.abs(pcm.readInt16LE(onset)) < 500) onset += 2;
  assert.ok(Math.abs(onset / 16000 - 0.075) < 0.07, `Audio onset: ${onset / 16000}s`);
  let crossings = 0;
  for (let index = 3202; index < 11202; index += 2) {
    if (pcm.readInt16LE(index - 2) <= 0 && pcm.readInt16LE(index) > 0) crossings++;
  }
  assert.ok(Math.abs(crossings * 2 - 550) < 35, `Audio frequency: ${crossings * 2}Hz`);
  await editAndDownload(0.1, 0.1, 3.1);
  await editAndDownload(100, 0.1, 3.1);
  await editAndDownload(2, 0, 0.1, false);
  net.verify();
}

async function checkRecovery(url) {
  const { context, page, net } = await openPage(url);
  const pattern = '**/engine/**/ffmpeg-core.wasm.gz';
  await context.route(pattern, route => route.abort('failed'));
  await page.locator('#file').setInputFiles(fixture('av.mp4'));
  await page.locator('#retry').waitFor();
  assert.match(await page.locator('#meta').textContent(), /engine could not start/i);
  await context.unroute(pattern);
  await page.locator('#retry').click();
  await page.waitForFunction(() => !document.querySelector('#compress').disabled);

  // Inject an engine resource failure in the harness. The fallback and its three outputs are real.
  await page.evaluate(() => {
    const send = Worker.prototype.postMessage;
    let injected = false;
    Worker.prototype.postMessage = function (message, ...options) {
      if (!injected && message.type === 'EXEC' && message.data.args.some(arg => arg.includes('split=3'))) {
        injected = true;
        queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
          data: { type: 'ERROR', id: message.id, data: 'test: encoder memory allocation failed' },
        })));
        return;
      }
      return send.call(this, message, ...options);
    };
    window.didRetrySequentially = false;
    const stage = document.querySelector('#stage');
    new MutationObserver(() => {
      if (stage.textContent.includes('version 1 of 3')) window.didRetrySequentially = true;
    }).observe(stage, { childList: true });
  });
  await startEncode(page, 3);
  assert.equal(await page.evaluate(() => window.didRetrySequentially), true);
  await getDownloads(page, 'engine-recovery', [26, 29, 32], {
    width: 320, height: 180, fps: 12, duration: 4, audio: false,
  });
  net.verify();
  await context.close();
}

async function checkFormats(page, net) {
  const variants = [
    ['prores.mov', ['-c:v', 'prores_ks']],
    ['vp9.mkv', ['-c:v', 'libvpx-vp9']],
    ['h264.ts', ['-c:v', 'libx264']],
    ['wmv.asf', ['-c:v', 'wmv2']],
    ['spark.flv', ['-c:v', 'flv']],
    ['mpeg2.mpg', ['-c:v', 'mpeg2video', '-f', 'mpeg']],
  ];
  for (const [name, args] of variants) {
    await removeVideo(page);
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=160x96:rate=24:duration=2', ...args, fixture(name));
    await importVideo(page, name, 3);
    await startEncode(page, 3);
    await getDownloads(page, name, [26], { width: 160, height: 96, fps: 24, duration: 2, audio: false });
  }
  await removeVideo(page);
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=160x96:rate=8:duration=1',
    '-c:v', 'libsvtav1', '-preset', '11', '-svtav1-params', 'log-level=0', fixture('av1.mkv'));
  await page.locator('#file').setInputFiles(fixture('av1.mkv'));
  await page.waitForFunction(() => !document.querySelector('#compress').disabled ||
    !document.querySelector('#retry').hidden);
  if (await page.locator('#retry').isVisible()) {
    console.log('AV1 probe:', await page.locator('#meta').textContent());
  } else {
    await startEncode(page, 3);
    await getDownloads(page, 'av1', [26], { width: 160, height: 96, fps: 8, duration: 1, audio: false });
  }
  net.verify();
}

async function checkLarge(page, net) {
  for (const gib of [2, 4]) {
    await removeVideo(page);
    const name = `sparse-${gib}.mp4`;
    const path = fixture(name);
    await makeSparseMp4(fixture('av.mp4'), path, gib * 1024 ** 3 + 4096);
    const file = await stat(path);
    assert.ok(file.size > gib * 1024 ** 3);
    assert.ok(file.blocks * 512 < 1024 ** 2, 'fixture must be sparse');
    ffmpeg('-xerror', '-ss', '3', '-i', path, '-frames:v', '1', '-f', 'null', '-');
    await importVideo(page, name, 3);
    await startEncode(page, 3);
    await getDownloads(page, `large-${gib}`, [26], {
      width: 320, height: 180, fps: 12, duration: 4, audio: false,
    });
  }
  await removeVideo(page);
  const name = '4k.mp4';
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=3840x2160:rate=3:duration=1',
    '-c:v', 'libx264', '-preset', 'ultrafast', fixture(name));
  await importVideo(page, name, 3);
  assert.equal(await page.locator('#outputSize').textContent(), '1920 × 1080');
  await startEncode(page, 3);
  await getDownloads(page, '4k', [26], { width: 1920, height: 1080, fps: 3, duration: 1, audio: false });
  net.verify();
}

async function checkScreens(page, net) {
  await makeScreens(page, fixture, ffmpeg);
  for (const name of ['slide', 'editor', 'scroll', 'overlay', 'motion']) {
    await removeVideo(page);
    await importVideo(page, name + '.mp4', 3);
    for (const [index, levels] of [[22, 25, 28], [26, 29, 32], [30, 33, 36]].entries()) {
      if (index) await page.locator('#back').click();
      await page.locator(`input[name=goal][value="${index}"]`).check();
      await startEncode(page, 3);
      const adaptation = await page.locator('#summary').textContent();
      assert.equal(adaptation.includes('Screen recording settings'), name !== 'motion', name);
      console.log('Adaptation', name, adaptation);
      await getDownloads(page, name, levels, {
        width: 640, height: 360, fps: 12, duration: 4, audio: false,
      });
    }
  }
  await benchmarkScreens(page);
  net.verify();
}

async function benchmarkScreens(page) {
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.id = 'benchmark';
    input.hidden = true;
    document.body.append(input);
  });
  for (const name of ['editor', 'scroll', 'motion']) {
    await page.locator('#benchmark').setInputFiles(fixture(name + '.mp4'));
    const result = await page.evaluate(async () => {
      const { FFmpeg } = await import('/engine/ffmpeg-0.12.15/index.js');
      const { encodeArgs } = await import('/engine.js');
      const base = location.origin + '/engine/core-0.12.10/';
      const response = await fetch(base + 'ffmpeg-core.wasm.gz');
      const blob = await new Response(response.body.pipeThrough(new DecompressionStream('gzip')),
        { headers: { 'Content-Type': 'application/wasm' } }).blob();
      const wasmURL = URL.createObjectURL(blob);
      const engine = new FFmpeg();
      const rows = [];
      try {
        await engine.load({ coreURL: base + 'ffmpeg-core.js', wasmURL });
        await engine.createDir('/source');
        await engine.mount('WORKERFS', {
          blobs: [{ name: 'video', data: document.querySelector('#benchmark').files[0] }],
        }, '/source');
        for (const [label, preset, crf, screen] of [
          ['base', 'medium', 29, null], ['drop-crf', 'medium', 28, null],
          ['static', 'medium', 29, 'static'], ['moving', 'medium', 29, 'moving'],
          ['veryfast', 'veryfast', 29, null],
        ]) {
          const output = '/benchmark.mp4';
          const args = encodeArgs({ videoIndex: 0 }, { width: 640, height: 360 },
            [crf], [output], screen, false, preset);
          const start = performance.now();
          const status = await engine.exec(args);
          if (status !== 0) throw new Error('Benchmark encoding failed: ' + label);
          const milliseconds = Math.round(performance.now() - start);
          const data = await engine.readFile(output);
          const bytes = await new Promise(resolve => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(',')[1]);
            reader.readAsDataURL(new Blob([data]));
          });
          rows.push({ label, milliseconds, bytes });
          await engine.deleteFile(output);
        }
      } finally {
        engine.terminate();
        URL.revokeObjectURL(wasmURL);
      }
      return rows;
    });
    for (const { label, milliseconds, bytes } of result) {
      const path = join(work, `bench-${name}-${label}.mp4`);
      const data = Buffer.from(bytes, 'base64');
      await writeFile(path, data);
      const stats = join(work, 'vmaf.json');
      ffmpeg('-i', path, '-i', fixture(name + '.mp4'), '-lavfi',
        `[0:v]settb=AVTB,setpts=PTS-STARTPTS[v0];[1:v]settb=AVTB,setpts=PTS-STARTPTS[v1];[v0][v1]libvmaf=model=version=vmaf_v0.6.1neg:log_fmt=json:log_path=${stats}`,
        '-f', 'null', '-');
      const vmaf = JSON.parse(await readFile(stats, 'utf8')).pooled_metrics.vmaf.mean;
      console.log('Benchmark', name, label, data.length, milliseconds + ' ms', vmaf.toFixed(2) + ' VMAF NEG');
      if (process.env.FOLD_FRAME_DIR && ['editor', 'scroll'].includes(name)) {
        ffmpeg('-ss', '1', '-i', path, '-frames:v', '1', join(process.env.FOLD_FRAME_DIR, `${name}-${label}.png`));
      }
    }
  }
}

try {
  makeFixtures();
  browser = await launchers[browserName].launch({
    timeout: 45_000,
    ...(['chrome', 'msedge'].includes(browserName) && { channel: browserName }),
  });
  console.log(browserName, browser.version(), process.platform, process.arch);
  if (process.env.FOLD_BENCH_ONLY === '1') {
    const { context, page, net } = await openPage(await server());
    await makeScreens(page, fixture, ffmpeg);
    await benchmarkScreens(page);
    net.verify();
    await context.close();
  } else {
    await exercise();
  }
  console.log(`Browser checks passed in ${elapsed(started).toFixed(1)}s`);
} finally {
  await browser?.close();
  for (const child of servers) child.kill();
  await rm(work, { recursive: true, force: true });
}
