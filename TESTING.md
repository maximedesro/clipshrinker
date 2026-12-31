# Verification

Tests ran on an Apple M1 Mac mini with eight cores and 8 GB RAM, macOS 27.2.1. The app used FFmpeg.wasm wrapper 0.12.15 and cores 0.12.10. Native FFmpeg and FFprobe 9.0.2 generated fixtures, examined the downloaded MP4s and independently decoded their streams.

## Browser and hosting matrix

| Target | Result |
| --- | --- |
| Google Chrome 159.0.8154.113, macOS | Passed both duration paths, concurrent encoding, single-thread sequential encoding, download and playback. Also ran the screen, 4K and sparse-input tests. |
| Playwright WebKit 27.2, macOS | Passed both duration paths, local preview, playback, seek, downloads and sequential fallback. |
| Playwright Firefox, macOS | Browser startup blocked verification. Firefox 146.0.1 reported a sandbox extension failure for its plugin process. Firefox 162.0.1 rejected even an explicitly created temporary profile. |
| Microsoft Edge desktop | Untested. |
| Safari desktop | Playwright exercised the WebKit engine. Native Safari remains untested. |
| Chrome on Android and Safari on iOS | Untested on physical devices. Chrome and WebKit exercised a 390 × 844 desktop viewport with isolation disabled. |
| Cloudflare | Wrangler 4.169.1 dry run passed. Local Workers preview served the isolation and cache headers and passed Chrome conversions, playback and downloads with the multithread variant and the single-thread variant under an Android user-agent and viewport simulation. Both engine variants also passed live Chrome smoke tests on the production site. |

## Functional coverage

- Exact input durations of 179.999, 180.000 and 180.001 seconds produced 3, 3 and 1 results respectively. The long-output slider started collapsed, retained CRF 24.7 after closing, and reset when the priority changed. The three priorities produced all nine agreed CRFs.
- A 320 × 180, 12 fps H.264 MP4 with delayed AAC audio exported three H.264/AAC-LC MP4s at 118,068, 103,721 and 94,391 bytes. The smallest was about 18% smaller than the source. Best quality was about 2% larger. Verified source-relative audio start and duration within 60 ms, silent sources, audio disabled and both remembered choices after reload.
- A 90°-rotated MOV exported in portrait as 100 × 178 with a custom cap of 6.5 fps. Native FFprobe checked the output timestamps against the cap. A 0.01 fps export kept one frame for the full four-second duration. Chrome can advance a single-frame preview directly to the end. The VFR fixture preserved its presentation timestamps within one 90 kHz MP4 tick.
- A VP8 WebM without a container duration was scanned locally. MPEG-4 Part 2 AVI compressed and played as MP4 while the browser marked its original preview unavailable. The synthetic HEVC PQ fixture exported to H.264 with Rec. 709 color signaling. Audio-only input was rejected with a video-track message. ProRes MOV, VP9 Matroska, H.264 MPEG-TS, WMV2 ASF, Sorenson Spark FLV and MPEG-2 program streams also converted in Chrome. The AV1 Matroska fixture was recognized and correctly reported that the video track could not be decoded.
- Canceling active compression returned to settings and allowed a real retry. The harness interrupted both engine downloads, then restored access and retried the same file. An injected multithread allocation failure exercised fallback to three real single-thread outputs. Rapid source switches preserved the seek position. Downloads were checked for the selected CRF, H.264, 8-bit 4:2:0, expected dimensions and aspect, stream duration, audio policy and a faststart MP4 layout. Native FFmpeg decoded the downloads with errors treated as fatal.
- The 4K fixture used 1080p by default without increasing its 3 fps frame rate. Chrome successfully probed and encoded sparse MP4s with their media data and chunk offsets beyond 2 and 4 GiB. The coded payload was only about 116 kB, so those tests verify large offsets, seeking and streaming reads. Dense gigabyte inputs, large output buffers and phone memory limits still need coverage.
- Browser network events and the local server recorded only same-origin asset GETs and browser-local blob URLs during import, failed jobs, processing, preview and download. No fixture name, query data or request body reached the server. Chrome made one WASM request across repeated probes, encodes and reloads in a browser session. The tested WebKit context made one request per page load and reused the compressed bytes for subsequent jobs within that page.

## Screen and motion measurements

Every cell lists the three actual output sizes in bytes for the selected priority. Chrome played each of the 45 outputs. Native FFprobe and FFmpeg inspected and decoded each downloaded file. The detector recognized the slide, editor, scrolling page and synthetic camera overlay. It left the noisy motion clip on normal settings.

| Four-second 640 × 360 fixture | Quality 22 / 25 / 28 | Balanced 26 / 29 / 32 | File size 30 / 33 / 36 |
| --- | --- | --- | --- |
| Static slide | 41,064 / 35,219 / 30,495 | 33,506 / 29,159 / 25,252 | 27,899 / 24,158 / 20,800 |
| Static code editor | 32,488 / 28,485 / 24,726 | 27,192 / 23,608 / 20,454 | 23,009 / 19,377 / 16,674 |
| Scrolling webpage | 100,862 / 87,651 / 74,591 | 83,032 / 70,422 / 58,760 | 65,814 / 55,099 / 44,845 |
| Scrolling page with moving overlay | 162,400 / 137,542 / 114,841 | 130,056 / 108,199 / 89,901 | 101,914 / 82,916 / 66,785 |
| Noisy synthetic motion | 2,082,899 / 649,055 / 188,726 | 342,129 / 161,242 / 102,389 | 136,930 / 92,040 / 70,709 |

Recorded three-output times on Chrome were roughly 1.3–2.3 seconds for the screen clips and 3.7–7.1 seconds for the noisy clip. They include loading the cached engine and validating the results. The four-second 320 × 180 audio fixture took 2.4 seconds with three encoders on one pass. A silent sequential run of the same source took about 1.6 seconds. The different audio policies and job sizes make these latency observations rather than a controlled threading comparison.

`FOLD_SCREENS=1` reproduces the screen measurements and VMAF NEG comparisons. Timing and exact sizes can vary by browser, system font and thread count. Peak memory, low-light footage, real talking faces, physical-device thermal behavior and actual tab eviction under pressure were outside the measured matrix.

## Expanded comparison and editing

Simulated comparison results verified the UI in Chrome 159 and Playwright WebKit 27.2 at 1440 × 900, 390 × 844, 320 × 568 and 844 × 390. The player occupied the full viewport width and the remaining height above a 90 px control bar in each case. The checks exercised dragging the trim start, switching to Original, carrying playback time across versions, downloading the selected file and returning to settings. The mobile sizes were viewport simulations.

Real FFmpeg.wasm exports in those browsers used the 0.1–3.1 second interval from a 12 fps H.264/AAC fixture. At 0.1×, 2× and 100× the outputs were 30, 1.5 and 0.03 seconds respectively, with 36, 18 and 1 video frames. Native inspection verified audible AAC at each speed. The 2× test checked delayed audio onset and the original sine frequency. A selection entirely before the audio starts kept a silent AAC track. Switching between the original and the 2× result retained the corresponding position in the footage. A mix-based padding graph stalled at 100× with the pinned engine. Direct audio padding passed at the same speed. Chrome also passed the 100× edit on the single-thread sequential path. With the fixture’s advertised frame-rate values masked in a test harness, the worker counted decoded frames and completed the real 100× export.

## Preloaded comparison previews

Chrome 159 and Playwright WebKit 27.2 used simulated exports backed by local video fixtures at desktop and narrow portrait and landscape viewport sizes. Once warmed, the selected paused frame appeared in the click handler. With readiness deliberately delayed, the prior frame stayed visible and the loading message stayed hidden. Original shared the quality row and disabled the download action. The controls occupied 90 px on desktop and about 93 px at 320 and 390 px viewport widths. An edited preview mapped 1.5 seconds in the original to 0.5 seconds in the 2× result and restored the original position when leaving comparison. Returning to settings released the extra video elements.

## Trim playback controls

Chrome 159 and Playwright WebKit 27.2 used a generated local video with simulated import and export states. Tested playback from the end-handle cue, from inside and outside the trim range, and repeated playback of a 0.12-second selection at 3×. Each playback request produced one play and one pause at the selected end. The disabled Compress and Download buttons computed a `not-allowed` cursor.

The trim restart follow-up used mouse clicks on the native Play buttons in Chrome 159 and Playwright WebKit 27.2. Both reused a generated local clip with simulated import and export states. Repeated playback after a trim stop, after a 0.12-second selection at 3×, and after reaching the natural end of a trimmed video each produced one play and one pause. The trim start was already cued before each restart, and no seek occurred between Play and Pause.

## Edited preview frame matching

`FOLD_EDITS=1` generates variable-frame-rate fixtures with a unique brightness on each frame and encodes them with the production FFmpeg.wasm cores. In Chrome 159 and Playwright WebKit 27.2 on macOS arm64, the test reads the paused frames from the browser and compares all three compressed versions with Original near the start, in the middle, at the end and after a backward seek. It covers a first frame moved to time zero, a delayed first frame after a timestamp gap, a coarse 1/12-second input time base, an MP4 with a 250 ms empty edit at the beginning and the nearest-frame behavior when Original pauses on a discarded frame. The test reproduced the Original mismatch on the previous code.

## Production release

The Cloudflare Worker `clipshrinker` serves [clipshrinker.com](https://clipshrinker.com/) as a custom domain. The deployed Worker version is `b6c70586-02ac-40f2-9c80-79c6a64d0d2e`. The release passed the Chrome regression suite locally, including playback, comparison, downloads and trim and speed exports.

Two live Chrome smoke tests generated, played and downloaded three H.264/AAC MP4s from a local synthetic fixture. The desktop test used the multithread engine. The Android user-agent and viewport simulation used the single-thread engine. Requests during the live tests were limited to same-origin assets and browser-local blob URLs. Cloudflare initially injected its default analytics tag, which the site's content security policy blocked. The final deployment prevented injection through the HTML cache-control policy. Live HTTPS responses included the isolation headers, the source manifest matched the local archive manifest and project Markdown returned a 404.

Cloudflare's authoritative DNS servers and public resolver returned the new address. Some other recursive resolvers retained a pre-deployment empty answer, so live browser tests used the authoritative address while retaining the public hostname and validating its TLS certificate.
