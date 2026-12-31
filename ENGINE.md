# Engine build and redistribution

| Package | Pinned version | Delivery |
| --- | --- | --- |
| `@ffmpeg/ffmpeg` | 0.12.15 | ES modules and dedicated browser worker |
| `@ffmpeg/core` | 0.12.10 | 32,232,419 bytes of WASM, served as a 10,257,774-byte gzip asset |
| `@ffmpeg/core-mt` | 0.12.10 | 32,718,323 bytes of WASM, served as a 10,312,618-byte gzip asset and a pthread worker script |

The npm lockfile pins the package tarballs and integrity hashes. The asset script uses each package's `dist/esm` build and wraps its unchanged WASM bytes in gzip. The app decompresses the selected asset and passes a local blob URL to the worker. The gzip file is delivered as a regular asset so the browser handles decompression explicitly. Each engine asset fits under Cloudflare's 25 MiB ceiling. If a future compressed binary exceeds the ceiling, serve the versioned gzip object via a same-origin R2 route with the same isolation and cache headers, or use a versioned multipart static download. [Cloudflare limits](https://developers.cloudflare.com/workers/platform/limits/), [Workers asset headers](https://developers.cloudflare.com/workers/static-assets/headers/)

## Build and codec inventory

Chrome queried `-version`, `-formats`, `-decoders` and `-filters` inside both shipped WASM builds. Both report FFmpeg 5.1.4, Emscripten 3.1.40 and x264 core 164. Each lists 335 input format entries, 479 decoders and 465 filters. Entries include aliases and specialist formats. A listed decoder can still depend on an unavailable hardware acceleration path.

Both cores reported these common build flags.

```text
--target-os=none --arch=x86_32 --enable-cross-compile --disable-asm
--disable-stripping --disable-programs --disable-doc --disable-debug
--disable-runtime-cpudetect --disable-autodetect --nm=emnm --ar=emar
--ranlib=emranlib --cc=emcc --cxx=em++ --objcc=emcc --dep-cc=emcc
--enable-gpl --enable-libx264 --enable-libx265 --enable-libvpx
--enable-libmp3lame --enable-libtheora --enable-libvorbis --enable-libopus
--enable-zlib --enable-libwebp --enable-libfreetype --enable-libfribidi
--enable-libass --enable-libzimg
```

The single-thread build uses `-I/opt/include -O3 -msimd128` for C and C++ and passes `--disable-pthreads --disable-w32threads --disable-os2threads`. The multithread build also uses `-sUSE_PTHREADS -pthread`. Its generated glue initializes a 32-worker pthread pool with 1 GiB of initial shared address space. ClipShrinker bounds FFmpeg encoder, decoder and filter thread counts to stay within that pool.

The inventory includes QuickTime/MP4, Matroska/WebM, AVI, ASF, FLV, MPEG-TS and MPEG-PS demuxers. Relevant decoders include H.264, HEVC, VP8, VP9, ProRes, MPEG-2, MPEG-4 Part 2, WMV, Sorenson Spark, AAC, PCM, Opus and Vorbis. Filters include `select`, `scale`, `split`, `asplit`, `zscale` and `tonemap`. ClipShrinker permits only the local FFmpeg `file` input protocol and mounts user files through WORKERFS. Runtime validation and the test matrix record actual coverage. The core lists AV1 but lacks a bundled software decoder such as libdav1d. The generated AV1 fixture could be probed and failed the decode check.

## Redistribution

The wrapper is MIT and both GPL-enabled cores are GPL-2.0-or-later. License copies are served from [public/licenses](public/licenses/). The codecs and libraries incorporated into the core have their own notices and source terms. Review H.264 patent licensing for the intended distribution. [FFmpeg legal page](https://ffmpeg.org/legal.html), [FFmpeg.wasm license FAQ](https://ffmpegwasm.netlify.app/docs/faq/#what-is-the-license-of-ffmpegwasm)

Before distributing the binaries publicly, make the full corresponding source and notices available alongside them. Include the FFmpeg sources, ffmpeg.wasm patches and binding sources, the bundled dependency sources, and the scripts and configuration used to build each binary. Record checksums for the shipped binaries and source archives. Both the wrapper's source and the cores' applicable notices should travel with the release. [GPL version 2](https://www.gnu.org/licenses/old-licenses/gpl-2.0.html)

The single-thread core comes from the upstream `v12.15` release tagged at `71aa99d37c02a7b4c435275ca9ef50e612f6efa1`. The multithread tarball records npm `gitHead` `63ea4ccb6c58e127cc1767f88c508371936178c2`. The wrapper source is the `0.12.15` release commit `f78aed147c4185484da8eba1d97c51354a5e3352`. The two core Dockerfiles identify the same dependency refs. The pinned source list records their revisions at the respective package publication dates. [Single-thread release](https://github.com/ffmpegwasm/ffmpeg.wasm/releases/tag/v12.15), [multithread build recipe](https://github.com/ffmpegwasm/ffmpeg.wasm/blob/63ea4ccb6c58e127cc1767f88c508371936178c2/Dockerfile)

`npm run prepare:sources` verifies all archives against [the source manifest](scripts/source-archives.json) and stages them under `public/licenses/ffmpeg-source/`. ClipShrinker exposes the source index through the app's engine license link. HarfBuzz is delivered in two parts to fit the static asset limit. The index includes the reconstruction command. The upstream core and wrapper archives include build scripts and original license notices. The ffmpeg.wasm media test fixtures and zimg's unit-test submodule are outside the shipped build.

The SHA-256 digests for the exact, uncompressed npm engine binaries are below. These checks establish which artifacts ClipShrinker serves and the upstream release source it provides. The deployment did not rebuild the vendor binaries locally.

- `@ffmpeg/core@0.12.10` · `9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7`
- `@ffmpeg/core-mt@0.12.10` · `be2c97605366b78f3f13e21b52e81a55a79e1f29c133b03a68ec187b1a2ec41a`
