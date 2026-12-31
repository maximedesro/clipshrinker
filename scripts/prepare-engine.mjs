import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const maxAssetSize = 25 * 1024 * 1024;
async function stage(packageName, files, gzipWasm = false) {
  const root = new URL(`../node_modules/@ffmpeg/${packageName}/`, import.meta.url);
  const { version } = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
  const target = new URL(`../public/engine/${packageName}-${version}/`, import.meta.url);
  await mkdir(target, { recursive: true });
  const source = new URL('dist/esm/', root);
  for (const file of files) await copyFile(new URL(file, source), new URL(file, target));
  if (!gzipWasm) return;
  const wasm = await readFile(new URL('ffmpeg-core.wasm', source));
  const compressed = gzipSync(wasm, { level: 9 });
  if (compressed.length > maxAssetSize) throw new Error(`${packageName} exceeds Cloudflare's asset limit`);
  const asset = new URL('ffmpeg-core.wasm.gz', target);
  if ((await stat(asset).catch(() => null))?.size !== compressed.length ||
      !(await readFile(asset)).equals(compressed)) {
    await writeFile(asset, compressed);
  }
  console.log(`${packageName} ${version}: ${wasm.length} bytes → ${compressed.length} bytes`);
}

await Promise.all([
  stage('ffmpeg', ['index.js', 'classes.js', 'const.js', 'errors.js', 'types.js', 'utils.js', 'worker.js']),
  stage('core', ['ffmpeg-core.js'], true),
  stage('core-mt', ['ffmpeg-core.js', 'ffmpeg-core.worker.js'], true),
]);
