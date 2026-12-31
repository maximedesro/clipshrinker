# Instructions for the implementing agent

Read [REQUIREMENTS.md](REQUIREMENTS.md) for agreed behavior and [APPROACH.md](APPROACH.md) for design proposals and evidence. Keep proposals distinct from user decisions. Update the relevant document when behavior changes.

## Preserve these guarantees

- Process files inside the browser. Never send media, filenames, metadata or media logs to a server. Cloudflare serves application assets only.
- Use FFmpeg.wasm with libx264 for every H.264 MP4. Do not add WebCodecs or server encoding as a fallback.
- Test every priority against all three relative output levels. Keep content adaptation local and preserve manual overrides. Never treat CRF as a byte target.
- Compare the unrounded duration against 180 seconds. At or below the cutoff, deliver three levels. Above it, deliver one result at the middle CRF of the selected priority unless overridden in Advanced settings. Adapt scheduling without dropping results or changing user settings.
- Preserve aspect ratio, orientation and audio sync. Never upscale or increase frame rate. Respect the saved audio choice.
- Keep the UI responsive. Cancel active work and release worker resources, temporary files and object URLs when no longer needed. Never present an incomplete file as ready.

## Verify changes

- Test 179.999, 180 and 180.001 seconds, missing duration, portrait rotation, low frame rates, custom values, silent inputs and both audio settings. Verify the remembered choice after reload.
- Exercise concurrent and sequential paths, cancellation, retry, preview switching and downloading the selected file. Check actual exported streams and play the result in target browsers.
- Inspect network traffic during import, processing, preview and download. Test cold and warm engine loads. Record browser, device, engine version, failures and untested cases.
- Pin engine versions and document build flags, codec coverage and redistribution terms before shipping. Keep private test videos out of version control.
- For a UI-only task, use clearly identified simulated states. Leave encoding and deployment to the implementation phase.

## Running ClipShrinker

Follow [README.md](README.md) to stage the pinned engine assets and serve the app locally. Keep the project documents outside the public directory. [TESTING.md](TESTING.md) records the latest conversion checks and outstanding device testing. [ENGINE.md](ENGINE.md) records the build, asset sizes and redistribution steps.
