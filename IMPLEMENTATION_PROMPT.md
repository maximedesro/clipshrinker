# Build the working ClipShrinker video compressor

Work directly in this repository. Implement the real browser compressor end to end, run it, test it and fix issues you find. The existing UI is a working prototype. Preserve its layout, styling, accessibility and responsive behavior. Deliver working code, tests and run instructions.

## Start here

Read AGENTS.md, REQUIREMENTS.md and APPROACH.md, then inspect public/index.html, public/app.js, public/style.css and public/film.svg. Follow the requirements and agent instructions. Treat technical proposals as starting points to verify. Preserve unrelated work. Make routine engineering decisions yourself and document material deviations.

## Replace the simulation

1. Prove a real local file can be probed, encoded, previewed and downloaded in a browser. Use FFmpeg.wasm and libx264 exclusively in a worker. Pin and self-host the engine, load it on demand and cache its assets. No media, filenames, metadata or logs may leave the device. No server conversion or WebCodecs fallback.
2. Replace the browser metadata gate with a local stream probe. Accept as many formats as the build supports, including files the original player cannot display. Handle rotation, variable frame rate, missing duration, silent inputs and inaccessible tracks. Enforce the specified resolution and frame rate caps, custom values and remembered audio choice. Never upscale, increase fps or silently drop requested audio.
3. Use one shared priority table. For unrounded durations up to and including 180 seconds, generate exactly three H.264 MP4s from the selected row in Best quality, Balanced, Smallest order. Quality uses CRF 22/25/28, Balanced uses 26/29/32 and File size uses 30/33/36. Default to Balanced. Share decoding and filters where possible. Use sequential processing on constrained devices. Preserve all three outputs.
4. Above 180 seconds, produce one file at CRF 25, 29 or 33 respectively. Keep Advanced settings collapsed by default. Respect a manual override from 22 to 36 even after collapse. Changing priority resets the override. Use CRF variable bitrate and test the source adaptation proposal in APPROACH.md, especially scrolling text and static screen recordings. Preserve manual choices. Report evidence for any tuning.
5. Replace simulated progress, sizes and player switching with real worker events, validated MP4s and actual byte counts. Preserve playback position across versions. Download the selected MP4. Handle cancellation, retry, cleanup and memory pressure. Avoid arbitrary file limits. Remove demo messaging once the real flow works.
6. Prepare Cloudflare Workers Static Assets configuration, isolation headers, single-thread fallback and a delivery plan for any oversized engine binaries. Check licenses and document build, local development and deployment. Keep the Markdown documents out of the public assets. Do not publish or provision paid services without authorization.

## Verify before finishing

Run automated checks and real browser conversions with generated or authorized fixtures. Cover 179.999, 180 and 180.001 seconds, all priorities, slider overrides, both processing paths, audio on/off, portrait and screen footage, unsupported preview, cancellation and retry. Inspect downloaded files independently for codecs, dimensions, timing, sync, audio presence and playback. Verify no media or metadata leaves the browser. Follow the device matrix in REQUIREMENTS.md. Distinguish actual device tests from viewport simulations.

Finish with a concise summary of changed files, how to run the app, tests and measured results, known limitations, and any remaining deployment or device checks. Be explicit about anything you could not verify. Continue through implementation and verification without stopping at a plan.
