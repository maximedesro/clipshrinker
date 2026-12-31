# ClipShrinker

ClipShrinker compresses video inside the browser and exports H.264 MP4 files. Cloudflare Workers serves the app and its encoder assets. ClipShrinker loads the encoder when you select a video. [Open ClipShrinker](https://clipshrinker.com/)

## Run locally

Use Node.js 22 or newer.

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). The setup copies the pinned FFmpeg.wasm builds into `public/engine/` and compresses their WASM files for delivery. The app uses native browser modules with no bundling step. Serve `public/` over HTTP on localhost or HTTPS.

## Test

```sh
npm test
npm run test:browser
FOLD_EDITS=1 npm run test:browser
FOLD_SCREENS=1 FOLD_LARGE=1 FOLD_FORMATS=1 npm run test:browser
```

The browser suite uses installed Google Chrome and native `ffmpeg` and `ffprobe` for generated fixtures and independent verification. The screen benchmark also requires an FFmpeg build with `libvmaf`. Tests create and remove temporary media outside the project. Use these commands to test another browser.

```sh
npx playwright install firefox webkit
FOLD_BROWSER=firefox npm run test:browser
FOLD_BROWSER=webkit npm run test:browser
FOLD_BROWSER=msedge npm run test:browser
```

See [TESTING.md](TESTING.md) for results and the release device matrix.

## Cloudflare Workers Static Assets

```sh
npm run deploy:check
npx wrangler dev
```

The dry run checks the static asset configuration without uploading. Wrangler's local preview applies the same response headers. To test it in Chrome:

```sh
FOLD_URL=http://127.0.0.1:8787/ npm run test:browser
```

The deploy command stages the engine binaries and the pinned corresponding-source archives before Wrangler uploads the static assets. Run it from the Cloudflare account that owns the active `clipshrinker.com` zone. The configuration attaches the apex domain as a Workers Custom Domain. See [ENGINE.md](ENGINE.md) for source provenance and [TESTING.md](TESTING.md) for coverage.

```sh
npm ci
npx wrangler login
npm run deploy
```

The Worker has a static asset directory and no bindings. Both encoder binaries fit the Workers asset limit as gzip files. The response headers enable cross-origin isolation, restrict external connections and cache versioned engine files. Devices without isolation can use the single-thread engine.

Production uses Cloudflare’s Always Use HTTPS setting on the ClipShrinker zone. The HTML response headers prevent Cloudflare from injecting its default analytics script. The encoder remains on the same origin. [Cloudflare HTTPS settings](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/always-use-https/), [Cloudflare analytics injection reference](https://developers.cloudflare.com/web-analytics/get-started/)

## License

ClipShrinker’s original code, documentation and artwork are licensed under the [MIT License](LICENSE). FFmpeg.wasm and its bundled dependencies retain their own licenses. See the [third-party notices](public/licenses/NOTICE.txt) and [engine source and redistribution details](ENGINE.md).
