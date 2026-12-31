import { writeFile } from 'node:fs/promises';

// Use the browser's text renderer so the fixtures contain actual glyph edges and antialiasing.
export async function makeScreens(page, fixture, ffmpeg) {
  const pictures = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    function begin(height, color) {
      canvas.width = 640;
      canvas.height = height;
      context.fillStyle = color;
      context.fillRect(0, 0, 640, height);
    }
    function text(value, x, y, color, font) {
      context.fillStyle = color;
      context.font = font;
      context.fillText(value, x, y);
    }
    begin(360, '#f9fafc');
    text('Rendering text for the web', 35, 65, '#142039', 'bold 32px sans-serif');
    text('Test slide · 12 pixels', 36, 97, '#38445c', '12px sans-serif');
    for (let row = 0; row < 9; row++) {
      context.fillStyle = row % 2 ? '#e5ebf8' : '#eef3fc';
      context.fillRect(35, 118 + 23 * row, 565, 23);
      text(`Row ${row + 1}    Compare fine lines, punctuation and small numerals (0.1, 1.3, 8.7).`,
        46, 134 + 23 * row, '#0a2444', '13px sans-serif');
    }
    const slide = canvas.toDataURL();

    begin(360, '#141720');
    context.fillStyle = '#27344a';
    context.fillRect(0, 0, 640, 28);
    text('player.js    ·    Fold test workspace', 14, 19, '#f5f7ff', '13px monospace');
    const lines = [
      'export function seekTo(video, requestedTime) {',
      '  const duration = video.duration;',
      '  const bounded = Math.max(0, requestedTime);',
      '  if (Number.isFinite(duration)) {',
      '    video.currentTime = Math.min(duration, bounded);',
      '  } else {',
      '    video.currentTime = bounded;',
      '  }',
      '  return video.currentTime;',
      '}',
      '',
      'const options = { muted: true, loop: false };',
      'const results = [22, 25, 28].map(crf => ({ crf }));',
      'console.log("Preview ready", options, results);',
      '',
      '// Check x264 output, duration and audio sync.',
    ];
    lines.forEach((line, row) => {
      text(String(row + 1).padStart(2), 12, 48 + 18 * row, '#9ca4b4', '13px monospace');
      text(line, 48, 48 + 18 * row, ['#d4ddf2', '#baf6c9', '#fac6a6'][row % 3], '13px monospace');
    });
    const editor = canvas.toDataURL();

    begin(1000, '#fff');
    for (let block = 0; block < 10; block++) {
      text(`Release notes · section ${block + 1}`, 28, 30 + block * 97, '#142438', 'bold 22px sans-serif');
      for (let row = 0; row < 4; row++) {
        text('The quick brown fox jumps over the lazy dog. Compare punctuation, braces { } and 012345.',
          30, 50 + row * 13 + block * 97, '#1b3045', '13px sans-serif');
      }
      context.fillStyle = '#9cb4cf';
      context.fillRect(28, 94 + block * 97, 580, 1);
    }
    return { slide, editor, scroll: canvas.toDataURL() };
  });

  for (const [name, picture] of Object.entries(pictures)) {
    await writeFile(fixture(name + '.png'), Buffer.from(picture.split(',')[1], 'base64'));
    const scroll = name === 'scroll' ? ['-vf', 'crop=640:360:0:120*t'] : [];
    ffmpeg('-loop', '1', '-framerate', '12', '-i', fixture(name + '.png'), ...scroll,
      '-t', '4', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '0',
      fixture(name + '.mp4'));
  }

  ffmpeg('-i', fixture('scroll.mp4'), '-f', 'lavfi', '-i', 'testsrc2=size=144x90:rate=12:duration=4',
    '-filter_complex', '[0:v][1:v]overlay=480:252', '-c:v', 'libx264', '-preset', 'ultrafast',
    '-crf', '0', fixture('overlay.mp4'));
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=12:duration=4',
    '-vf', 'noise=alls=8:allf=t', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '0',
    fixture('motion.mp4'));
}
