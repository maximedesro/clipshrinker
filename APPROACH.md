# Proposed approach for browser video compression

## Encoder choice

**Decision.** Use FFmpeg.wasm with libx264 for every encode. FFmpeg handles reading, filtering and packaging media. The encoder and its settings largely determine how much detail survives at a given size.

[One published comparison](https://pixohub.com/blog/webcodecs-vs-ffmpeg-wasm) tested five short clips in Chrome on an M2 Mac at 720p and a target of 2 Mbps. Median VMAF, a perceptual quality score, was 86.0 for x264 veryfast and 76.1 for hardware WebCodecs. Multithreaded FFmpeg.wasm took about five times as long. Actual sizes varied. This supports starting with x264 but leaves other devices and settings untested.

[WebCodecs](https://www.w3.org/TR/webcodecs/) leaves encoder implementation to the browser. Adding a Rust container reader cannot guarantee comparable H.264 encoding quality. The project will use the same encoder on every device.

## Proposed quality settings

Use [x264 constant rate factor (CRF)](https://slhck.info/video/2017/02/24/crf-guide.html) for variable bitrate. Simple frames can use fewer bits while detailed scenes can use more. Higher CRF favors smaller files. Check fine text and motion especially at CRF 32–36. The following numbers are starting points for testing.

| User priority | Best quality | Balanced | Smallest |
| --- | ---: | ---: | ---: |
| Prioritize quality | 22 | 25 | 28 |
| Balanced (default) | 26 | 29 | 32 |
| Prioritize file size | 30 | 33 | 36 |

Choose one row per job. For longer clips, initialize the slider to the middle value of the chosen row. Inside Advanced settings, collapsed by default, show the current CRF and allow adjustment from 22 (better quality) to 36 (smaller file). Collapsing retains a manual override and shows its value in the summary. Changing the priority resets the slider. Manual adjustment takes precedence until then. Keep a single source of truth for these settings. Do not promise fixed savings or add padding to enforce an order.

### Adaptation to the source

Start with CRF on every file. During a bounded local probe, sample short windows across the timeline at low resolution. Measure static regions, persistent sharp edges and frame differences. Include scrolling and scene changes. Reuse probe results across outputs. Skip extra analysis on constrained devices or unreliable seeks. Fall back to ordinary CRF for mixed or uncertain material.

For likely screen content, benchmark a small shared adjustment toward detail (initial trial minus 1 CRF) against unmodified CRF. Keep the adjustment only if small text reads better at an acceptable size cost. Static sections should already need few bits. Avoid blurring text, forcing a bitrate floor or reducing resolution or frame rate beyond user choices. Keep the spacing and ordering of all levels. Preserve manual slider values. Treat camera noise and motion as distinct test cases. Avoid automatic denoising without evidence it preserves fine detail.

Test all nine combinations on a slide deck, a code editor, scrolling webpages, webcam overlays and moving footage. Compare actual sizes, legibility at native scale and seek accuracy. Record probe overhead, misclassifications and cases where re-encoding enlarges a file. Show actual savings only after encoding. If short sampling is later used for size estimates, label ranges as approximate and include audio.

Compare x264 medium and veryfast using the test below before settling on a speed preset. Target 8-bit 4:2:0 H.264 with even dimensions. Verify color and orientation on phone footage. For HDR, test conversion to SDR and report unsupported conversions if the build cannot preserve a usable picture. When keeping audio, propose AAC-LC at 128 kbps using the default audio track or the first if none is marked. When removing audio, omit all audio streams.

Compare several actual output sizes using the same dimensions, frame timing and audio. Include faces, low light, fast motion, phone footage and small screen text. Inspect matched frames and playback alongside [VMAF NEG](https://github.com/Netflix/vmaf/blob/master/resource/doc/models_v0.md). Record elapsed time, peak memory where measurable and failures. These are planned tests.

## Input coverage

After file selection, fetch only the appropriate threading variant of the full engine. Use versioned URLs and browser caching. Verify repeat visits with a warm cache and recovery from interrupted downloads. Cache engine assets only. Keep the selected file local.

Allow the file picker to show all files. Probe the actual streams even when the browser reports an unknown file type. Distinguish an unsupported container from an unsupported video or audio codec. If audio decoding fails and Keep audio is on, offer to retry without audio. Never silently discard requested sound.

Record the container readers, decoders and filters in each pinned build. Test these representative combinations through download and playback. They are test targets, not verified support claims.

| Source | Examples to test |
| --- | --- |
| Phones | MP4 and MOV with H.264 or HEVC, rotation, variable frame rates and HDR |
| Screen recordings | MKV and WebM with H.264, VP8, VP9 or AV1, multiple audio tracks and missing duration |
| Editing and cameras | ProRes MOV with PCM, MPEG-TS, MTS and M2TS |
| Legacy video | AVI with MPEG-4 Part 2, ASF with WMV, FLV and MPEG program streams |
| Failure cases | Corrupt, encrypted, audio-only and mislabeled files |

If duration is unknown, scan local timestamps before selecting the output count. If the scan fails, explain why the duration could not be established. Publish compatibility by tested container and codec combination.

## Adaptive processing

For a 180-second video, run one job. Decode once, apply shared rotation, scaling and frame rate limits, then [split the frames](https://ffmpeg.org/ffmpeg-filters.html#split_002c-asplit) and [map each branch](https://ffmpeg.org/ffmpeg.html#Complex-filtergraphs) to its own x264 encoder and MP4. Apply the same audio policy and [faststart](https://ffmpeg.org/ffmpeg-formats.html) to each output for progressive playback.

All three files advance in one pass. Actual CPU parallelism depends on threading. Show one overall progress indicator and a finalization stage. [Cancellation stops the whole worker](https://ffmpegwasm.netlify.app/docs/api/ffmpeg/classes/ffmpeg/). Validate each result before offering it for download.

Use the [read-only WORKERFS mount](https://ffmpegwasm.netlify.app/docs/faq/) to avoid copying the whole input into memory. Budget separately for decoded frames, three encoders and stored outputs. Release temporary files as results transfer out. Test on actual phones before setting thresholds for sequential processing. If a recoverable allocation failure occurs, release the job and retry sequentially once. Explain the switch. If that fails, offer a smaller resolution without changing settings silently.

For a video just over 180 seconds, use only one encoder at the slider setting. Compare the unrounded duration to the cutoff.

## Large files

Check the source dimensions, duration, frame rate, requested output dimensions and output count before starting. Use measured device limits to warn about memory pressure. A file size alone cannot predict peak memory. Only block a job when a concrete limitation is known. Explain which limit applies and suggest a viable change, such as reducing output dimensions or using a device with more memory.

Test a short high-resolution source alongside a long low-resolution source, including inputs above 2 GiB and 4 GiB where available. Check seeking near the end, full duration, audio sync, finalization and download. Record failures separately for reading, encoding and saving. A successful input mount does not establish that the finished MP4 will fit in memory. A browser may terminate a tab before the app can report an error.

## Hosting

Use [Cloudflare Workers Static Assets](https://developers.cloudflare.com/workers/best-practices/) to serve the app. Keep all media local. Measure each compiled asset against the [25 MiB limit](https://developers.cloudflare.com/workers/platform/limits/). Serve oversized versioned binaries from R2 through a same-origin Worker route if needed.

Set [static response headers](https://developers.cloudflare.com/workers/static-assets/headers/) for cross-origin isolation using COOP same-origin and COEP require-corp. Check crossOriginIsolated and SharedArrayBuffer before loading the multithreaded core. Provide a single-thread build. Verify that no network request carries media or file metadata.

## Implementation sequence

1. **Prove the engine works on mobile.** Pin the wrapper and cores, inventory their capabilities and verify distribution terms. On an iPhone, an Android phone and a desktop, test a rotated phone clip with one output and three outputs. Check time, memory behavior, cancellation and playback. Use these results to choose thread budgets, quality settings and when to use sequential processing.
2. **Separate the interface from the encoder.** Let a worker own probe and encode operations. The UI owns settings, the active job identifier, preview position and selection. Ignore events from superseded jobs. A simulated worker can exercise the UI before integration. Verify keyboard access, visible focus, narrow layouts and touch controls.
3. **Connect import and settings.** Accept a dropped or selected file. Show engine loading separately from media inspection. Display duration, dimensions, frame rate and audio availability. Validate custom values and explain the expected output count. Verify duration boundaries and rotation before starting an encode.
4. **Connect processing.** Pass a snapshot of the settings to the worker. Report progress, finalization, cancellation and errors. Test both scheduling paths against the same clip. Confirm identical requested settings, correct track counts and playable MP4s. Test cancellation followed by a new job.
5. **Connect comparison and download.** Switch the player to the selected result, restore time after metadata loads and preserve pause state. Calculate savings from actual byte counts. Download only the selected MP4 with a distinct filename. Verify the correct file after rapid switching. Release old resources on replacement or reset.
6. **Verify hosting and compatibility.** Test a Cloudflare preview with both threading variants and an empty cache. Run the [launch checks](REQUIREMENTS.md#launch-checks) and input matrix. Check privacy in the network inspector, including failed jobs. Report measured results, unsupported combinations and any tests still pending before release.

## Implemented approach and evidence

ClipShrinker mounts the selected file read-only in FFmpeg's browser worker. FFprobe reads its streams and, when the container omits the duration, scans packet timestamps for the selected video and audio tracks. A one-frame decode establishes that the video is readable. Original preview is a separate browser capability. ClipShrinker checks export duration, codec, dimensions and audio track presence before it offers the MP4. Independent tests also decode the downloaded file from beginning to end.

The priority table supplies the exact x264 CRF values, including the long-video override. The x264 preset is `medium`. The cap drops frames that arrive too soon after the previous retained presentation timestamp and preserves the retained timestamps. A requested rate can therefore produce fewer frames on some inputs. When the cap is below 1 fps and the video endpoint is known, the last retained sample covers the end of the source. The filter graph rotates and scales the decoded image to even, square-pixel output dimensions and never enlarges the source raster. Tagged PQ and HLG inputs use a local zscale and tone-mapping path to Rec. 709 SDR. AAC-LC is limited to two channels, with mono preserved.

The screen detector samples up to three small grayscale windows and looks for flat areas, opposing edges characteristic of thin strokes, and frame differences. Static screens use slightly weaker deblocking and lower spatial adaptive quantization strength. Moving screen captures use variance-based adaptive quantization. The detector leaves ambiguous and camera-like footage on ordinary CRF. It skips analysis on constrained devices. Tested screen treatment changes x264 parameters while preserving the selected CRFs, resolution and frame rate.

On a generated 640 × 360 code editor at CRF 29, the static treatment moved VMAF NEG from 93.80 to 94.02 and file size from 23,022 to 23,608 bytes. Fine glyphs remained sharp in the inspected frame. On a scrolling webpage, the moving treatment reduced 79,140 to 70,422 bytes and scored 99.74 versus 99.80. The CRF-minus-one trial added 6.5–6.8% on the two screens, with gains of 0.38 and 0.01 VMAF NEG. The scoped x264 parameters backed by these measurements kept the agreed CRFs. `veryfast` took less time, scored 3.66 points lower on the editor and produced a larger scrolling file. These measurements use short generated footage. Real camera, phone and broader screen content still need perceptual testing.

On suitable isolated desktop browsers, a single pass decodes and filters the input, then uses video and audio split filters to feed three encoders. The initial three-output audio test stalled when automatic filter threads used up the fixed pthread pool. Explicit filter and codec thread counts resolved it. Constrained devices use sequential encoding, and a resource failure on the multithread engine can trigger one local retry on the single-thread engine. The worker and its filesystem are released after each probe or encode.

Versioned cores fit Cloudflare Static Assets as gzip files. The app fetches only the chosen compressed binary, uses browser Cache Storage where available and keeps a compressed copy for the current page. [ENGINE.md](ENGINE.md) records the exact engine sizes, flags and source requirements. [TESTING.md](TESTING.md) contains the browser and format verification results.

Short-clip comparison uses the dynamic viewport height and a bottom control grid. It displays one contained video at a time. For edited exports, the first encoding pass records decoded video timestamps on either side of retiming and frame selection. All levels share the same frame selection. The preview uses this local frame map and the presented frame timestamp when available. It seeks into the matching frame's display interval, including when the encoder moved the first retained frame to time zero. The results view preloads one local video element per version and seeks standby versions after a pause or seek, so a ready frame can replace the current one immediately. The current frame stays visible while a cold seek finishes. Leaving the results view unloads the standby elements. The editor appears after a successful file probe and starts with the full range at 1×.

When trim playback reaches its endpoint, the player pauses and seeks to the trim start. The next native Play press starts from the cued position without a seek during playback. Manual pauses inside the selection keep their position.

FFmpeg seeks to the trim start, bounds both streams to the selected range and retimes video before dropping frames for the output cap. Edited encodes use presentation-order video packets so the final sample can hold through the requested endpoint. Audio changes tempo through a chain of pitch-preserving filters. Resampling aligns audio with the trim start and the track is padded with silence if the selection extends beyond the available audio. Content sampling and progress estimates use the selected range. The original duration still sets the result count and priority behavior.
