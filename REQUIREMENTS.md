# Browser video compressor

Help people make smaller videos for web playback while keeping as much visual detail as possible. The browser processes the video locally so the file stays on the user’s device.

## In scope

- Serve the app through Cloudflare Workers or Pages.
- Support as many video containers and codecs as technically feasible, including uncommon and legacy formats. Accept a larger engine download. Load it on demand and cache it locally for future visits when the browser permits.
- Do not impose a fixed input size limit. Warn about demanding jobs and explain known device or browser limits. When possible, let users retry with less demanding settings. Some files may exceed available resources.
- Always produce MP4 files with H.264 video.
- Start with Keep audio off on first use. Remember the user's last explicit choice locally in this browser and apply it to all outputs for the next video. Removing audio means omitting the audio track entirely. If a source has no audio, disable the control without changing the saved preference.
- Offer Original, 60 fps, 30 fps, 24 fps and Custom. Default to a 30 fps cap. Never raise the source frame rate, even for custom settings. A 25 fps source stays at 25 fps by default.
- Offer Original, 1440p, 1080p, 720p, 480p and Custom for both duration ranges. Default to 1080p for larger sources and Original otherwise. Preserve aspect ratio and never upscale, including for custom dimensions.
- Before compression, offer Prioritize quality, Balanced and Prioritize file size. Adapt encoding to content, including static screens, scrolling text and moving footage. These priorities express relative preferences without guaranteeing a byte count.
- For videos up to and including 3 minutes, generate Best quality, Balanced and Smallest at the same resolution around the selected priority. Generate only that set of three. Let users compare the results and download their choice.
- Support modern Chrome, Edge, Firefox and Safari on desktop, Chrome on Android and Safari on iOS.
- Generate all three results simultaneously when possible. On constrained devices, generate them sequentially with the same settings and output count.
- For videos longer than 3 minutes, produce one result using the selected priority. Place the optional continuous CRF slider in Advanced settings, collapsed by default. Hide this section for shorter clips and clips exactly 3 minutes long.
- Use one large player to switch between the original and available compressed results. Keep the playback position when switching. Show the actual file size and percentage saved for each result. Clearly indicate any increase in size.
- Use FFmpeg.wasm with libx264 exclusively. Prioritize visual quality at a given file size over speed.

See the [technical approach](APPROACH.md) and [implementation instructions](AGENTS.md).

## Priority behavior

Default to Balanced. For example, choosing file size on a two-minute screen recording produces three size-oriented versions, including a sharper alternative and a smaller alternative. For longer videos, use the priority to initialize the quality slider and let the user override it.

## Resolution behavior

Use the shorter side of the displayed video for each preset. Account for camera rotation before calculating dimensions. Show the resulting width and height. Disable presets that would enlarge the picture. Allow even-dimension rounding for web-compatible H.264 output.

| Source | Default output | 1440p |
| --- | --- | --- |
| 3840 × 2160 | 1920 × 1080 | 2560 × 1440 |
| 2160 × 3840 | 1080 × 1920 | 1440 × 2560 |
| 1280 × 720 | 1280 × 720 | Unavailable |

## Preview behavior

For clips up to and including 3 minutes, use the full viewport width for the comparison player and reserve roughly 90 px at the bottom for controls. Fit the whole frame inside the player. Put Original and all three quality choices in one row. Keep Download MP4 visible and disable it when Original is selected.

Preload local comparison versions and prepare the corresponding frames when playback pauses or a seek finishes. Keep the displayed frame visible until the selected version has a frame ready at the matching position.

If the browser cannot play the original but the local compressor can read it, explain why Original is unavailable and continue compression. Keep the compressed previews and downloads available.

## Homepage typography and guide

Self-host Bricolage Grotesque for the brand and H1 and H2 headings. Keep the guide to web video compression below the output format row on the homepage. Include sources for guidance on playback, transfer costs, and replacing animated GIFs with video. Keep the guide out of the full-screen comparison view.

Publish the canonical homepage in the XML sitemap and advertise the sitemap in robots.txt. Keep the FAQ readable in the initial HTML and mark up the visible questions and answers. Describe the site and free browser app in structured data using the same facts visitors see on the page.

## Trim and speed

After import, provide a visual trim timeline with draggable start and end handles, a playhead and editable times. Default to the full clip at 1× speed. Offer a speed slider from 0.5× to 3× and a numeric field from 0.1× to 100×. Show the expected edited duration. Preview the edit within the supported inline speed range and indicate when the export will use a different speed.

Trim playback stops at the selected end and cues the trim start for the next Play press. Pressing Play from outside the selection starts at the trim start. Pressing Play from within the selection resumes from that position.

Apply the edit to every export. Keep audio synchronized and preserve pitch when speeding up or slowing down. Apply the frame-rate cap after changing speed, with speed-ups discarding frames as needed to avoid exceeding the source rate. The unrounded source duration still chooses how many versions to generate. When switching edited previews, show the same source frame in each version, including Original. If the paused Original frame was dropped by the export, use the nearest retained frame for comparison.

## Launch checks

On each supported browser, verify both duration paths through selection, compression, comparison and download. Check the downloaded file in a separate player. Test on real mobile devices. Record exceptions by device, browser version and input format.

See the [implementation sequence and verification steps](APPROACH.md#implementation-sequence).
