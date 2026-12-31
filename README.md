# ClipShrinker

Compress, trim, and compare videos in your browser. Export an H.264 MP4 for the web while keeping your video on your device.

**[Open ClipShrinker](https://clipshrinker.com/)** · [Run locally](#run-locally) · [Deploy your own instance](#deploy-your-own-instance)

## How to use it

1. Drop a video onto the page or choose one from your device.
2. Pick a compression priority, resolution, and frame-rate cap. Turn on **Keep audio** if you want sound in the export.
3. Optionally open **Trim and speed** to set the start and end points and change the playback speed.
4. Select **Compress video**. Switch between the original and the results at the same point in the footage, then download the version you want.

Clips up to and including three minutes produce **Best quality**, **Balanced**, and **Smallest** results. Longer clips produce one result, with a manual quality setting under **Advanced settings**. The original clip duration determines the number of outputs. ClipShrinker shows the actual file size and change for each export, including any increase.

## What runs in the browser

FFmpeg.wasm probes and encodes the video in a browser worker. Every export uses libx264 for H.264 video, with AAC audio when enabled. ClipShrinker preserves orientation and aspect ratio, and the resolution and frame-rate controls apply caps without upscaling or inserting extra frames. Where the device has room for it, ClipShrinker samples the source and tunes compression for screen recordings.

The hosted site serves the app and the pinned encoder assets. ClipShrinker downloads the engine after you choose a file and caches it where the browser permits. Videos, filenames, and media metadata stay on your device. Isolated browsers on suitable devices can use the multithread engine, with a single-thread fallback.

Input support depends on the codecs in the pinned build. For example, the current build could not decode the tested AV1 input. Browser memory and device performance can also limit demanding jobs. See [tested browsers and formats](TESTING.md) and [engine details](ENGINE.md).

## Run locally

Use Node.js 22 or newer.

```sh
git clone https://github.com/maximedesro/clipshrinker.git
cd clipshrinker
npm ci
npm run dev
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). The development command stages the pinned encoder assets and starts a local static server. The app uses native JavaScript modules, so there is no application bundling step.

## Test

```sh
npm test
npm run test:browser
```

The browser suite uses an installed Google Chrome plus native `ffmpeg` and `ffprobe` to generate fixtures and inspect downloads. Run the editing suite or the extended screen, large-file, and format checks separately.

```sh
FOLD_EDITS=1 npm run test:browser
FOLD_SCREENS=1 FOLD_LARGE=1 FOLD_FORMATS=1 npm run test:browser
```

The screen benchmark also requires an FFmpeg build with `libvmaf`. To run against Playwright Firefox or WebKit, or an installed Microsoft Edge:

```sh
npx playwright install firefox webkit
FOLD_BROWSER=firefox npm run test:browser
FOLD_BROWSER=webkit npm run test:browser
FOLD_BROWSER=msedge npm run test:browser
```

See [TESTING.md](TESTING.md) for the verification matrix and observed limitations. Use generated or public test fixtures and keep private media out of the repository.

## Deploy your own instance

ClipShrinker uses Cloudflare Workers Static Assets. Set your Worker name and custom domain in [`wrangler.toml`](wrangler.toml) before deploying. The custom domain needs an active zone in the Cloudflare account you use for deployment.

```sh
npm run deploy:check
npx wrangler login
npm run deploy
```

The dry run validates the static asset configuration. The deploy command stages the browser binaries and verifies the pinned corresponding-source archives before uploading. The Worker serves `public/`. Its response headers enable cross-origin isolation and cache the versioned engine assets.

Use `npx wrangler dev` after the dry run to preview the Cloudflare configuration locally. To point the Chrome suite at that preview, run `FOLD_URL=http://127.0.0.1:8787/ npm run test:browser`.

The production zone uses Always Use HTTPS. The HTML response headers prevent Cloudflare’s default analytics script from being injected. [Cloudflare HTTPS settings](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/always-use-https/) · [Cloudflare analytics injection reference](https://developers.cloudflare.com/web-analytics/get-started/)

## Project notes

- [Product behavior](REQUIREMENTS.md)
- [Encoder choices and implementation](APPROACH.md)
- [Engine builds, source archives, and redistribution](ENGINE.md)

## License

ClipShrinker’s original code, documentation, and artwork are available under the [MIT License](LICENSE). FFmpeg.wasm and its bundled dependencies retain their own licenses. The FFmpeg.wasm wrapper is MIT and the encoder builds are GPL-2.0-or-later. The self-hosted Bricolage Grotesque webfont uses the [SIL Open Font License 1.1](public/licenses/Bricolage-Grotesque-OFL.txt). See the [third-party notices](public/licenses/NOTICE.txt) and the [published corresponding source](https://clipshrinker.com/licenses/ffmpeg-source/).
