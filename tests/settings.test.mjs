import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outputDimensions, outputLevels, processingPlan } from '../public/settings.js';
import { describe, packetDuration } from '../public/media.js';

test('all priorities observe the exact cutoff and long-video overrides', () => {
  const rows = [[22, 25, 28], [26, 29, 32], [30, 33, 36]];
  for (const [index, row] of rows.entries()) {
    for (const duration of [179.999, 180]) assert.deepEqual(outputLevels(duration, index, 36), row);
    assert.deepEqual(outputLevels(180.001, index), [row[1]]);
    assert.deepEqual(outputLevels(180.001, index, 22.7), [22.7]);
  }
});

test('dimensions respect rotation, anamorphic aspect and the short-side cap', () => {
  const stream = { index: 0, codec_type: 'video', width: 3840, height: 2160,
    side_data_list: [{ rotation: -90 }] };
  const source = describe({ streams: [stream], format: { duration: '180.001' } });
  assert.deepEqual(outputDimensions(source, 1440), { width: 1440, height: 2560 });
  assert.deepEqual(outputDimensions(source, 4000), { width: 2160, height: 3840 });
  assert.deepEqual(outputDimensions(describe({ streams: [
    { ...stream, width: 720, height: 576, sample_aspect_ratio: '16:15', side_data_list: [] },
  ] })), { width: 720, height: 540 });
});

test('uses selected streams and presentation timestamps for missing duration', () => {
  const video = { index: 2, codec_type: 'video', width: 128, height: 72, time_base: '1/1000' };
  const source = describe({ streams: [
    { ...video, index: 0, disposition: { attached_pic: 1 } },
    { index: 1, codec_type: 'audio' },
    video,
    { index: 3, codec_type: 'audio', time_base: '1/1000', disposition: { default: 1 } },
  ] });
  assert.equal(source.videoIndex, 2);
  assert.equal(source.audioIndex, 3);
  assert.equal(packetDuration([
    'stream_index=2|pts=0|dts=-500|duration=500',
    'stream_index=3|pts=180000|dts=180000|duration=1',
    'stream_index=2|pts=179500|dts=0|duration=500',
    'stream_index=2|pts=179000|dts=500|duration=500',
  ].join('\n'), source), 180.001);
});

test('compute budget changes scheduling without dropping levels', () => {
  const source = { codedWidth: 1920, codedHeight: 1080, duration: 180, fps: 30 };
  const settings = { width: 1920, height: 1080, fps: 30 };
  const device = { cores: 8, memory: 8, threaded: true, mobile: false };
  assert.equal(processingPlan(source, settings, device, 3).parallel, true);
  assert.equal(processingPlan(source, settings, { ...device, mobile: true }, 3).parallel, false);
  assert.equal(processingPlan(source, settings, { ...device, threaded: false }, 3).parallel, false);
  assert.equal(processingPlan(source, settings, device, 1).parallel, false);
});
