import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const target = fileURLToPath(new URL('../public/licenses/ffmpeg-source/', import.meta.url));
const sources = JSON.parse(await readFile(new URL('source-archives.json', import.meta.url), 'utf8'));
const partSize = 24 * 1024 * 1024;
const scratch = await mkdtemp(join(tmpdir(), 'clipshrinker-sources-'));
const hash = buffer => createHash('sha256').update(buffer).digest('hex');

function filenames({ name, bytes }) {
  if (bytes <= 25 * 1024 * 1024) return [name + '.tar.gz'];
  return Array.from({ length: Math.ceil(bytes / partSize) }, (_, i) => `${name}.tar.gz.part${i + 1}`);
}

async function stage(source) {
  const files = filenames(source);
  const existing = await Promise.all(files.map(file => readFile(join(target, file)))).catch(() => null);
  if (existing && hash(Buffer.concat(existing)) === source.sha256) return;
  const archive = source.name + '.tar.gz';
  const cache = process.env.CLIPSHRINKER_SOURCE_CACHE;
  const path = join(cache || scratch, archive);
  let data = await readFile(path).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!data) {
    const output = join(scratch, archive);
    const link = `https://codeload.github.com/${source.repo}/tar.gz/${source.revision}`;
    await run('curl', ['--fail', '--silent', '--show-error', '--location', '--retry', '2', '--output', output, link]);
    data = await readFile(output);
  }
  if (data.length !== source.bytes || hash(data) !== source.sha256) {
    throw new Error(`Source archive checksum mismatch for ${source.name}`);
  }
  await Promise.all(files.map((file, index) => writeFile(join(target, file), files.length === 1 ? data :
    data.subarray(index * partSize, (index + 1) * partSize))));
}

try {
  await mkdir(target, { recursive: true });
  for (let index = 0; index < sources.length; index += 4) {
    await Promise.all(sources.slice(index, index + 4).map(stage));
  }
  await writeFile(join(target, 'manifest.json'), JSON.stringify(sources, null, 2) + '\n');
  const rows = sources.map(source => {
    const files = filenames(source);
    const links = files.map((file, i) => `<a href="${file}">${files.length === 1 ? 'Download' : 'Part ' + (i + 1)}</a>`).join(' · ');
    return `<li>${source.name} <code>${source.revision.slice(0, 12)}</code> · ${links}</li>`;
  });
  await writeFile(join(target, 'index.html'), `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>FFmpeg source code | ClipShrinker</title>
<link rel="stylesheet" href="/style.css">
<main>
<h1>FFmpeg source code</h1>
<p class="lead">Source archives for the FFmpeg.wasm binaries distributed by ClipShrinker.</p>
<p>The wrapper and core archives include the upstream build scripts and binding code. Dependency archives include their original license notices. See the <a href="../">license page</a> and <a href="manifest.json">full revisions and SHA-256 checksums</a>.</p>
<ul>
${rows.join('\n')}
</ul>
<p>To reconstruct the HarfBuzz archive, download both parts and run <code>cat harfbuzz.tar.gz.part1 harfbuzz.tar.gz.part2 &gt; harfbuzz.tar.gz</code>. Verify the resulting file against the manifest.</p>
</main>
</html>
`);
  console.log(`Verified ${sources.length} source archives for distribution.`);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
