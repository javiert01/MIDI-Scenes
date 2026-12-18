---
status: accepted
---

# Recording ships in the web app

Recording a Take (camera footage in the Keyboard band, the Tone Player and/or a mic
or interface, one button to a 1080p MP4) ships in the existing Chromium web app, not
a desktop app. The bar was "web first, desktop only for a hard blocker", and research
into MP4 recording, audio capture, the camera feed and camera latency found none.
Electron runs the same Chromium capture, encoding and camera code, so it would remove
only two limits, and neither one matters enough to justify an installer. ADR-0001
stands.

ADR-0001 said to revisit Electron "if wide distribution is wanted", and the audience
is now other pianists. That clause was weighed and it favours the web: for pianists
who already run a Chromium browser, a link to the hosted app reaches further than a
~150 MB installer that needs code signing, notarization and an update channel.

## Considered Options

- **Web app (chosen).** WebCodecs and Mediabunny write a fast-start MP4 to the origin
  private file system with flat memory over 15 minutes. Web Audio mixes the sources
  into one track. The camera draws into the Keyboard band for about 3–4 ms a frame.
  Camera lag is corrected with a user-set delay.
- **Electron.** Would let Safari and Firefox users record, and could keep drawing
  while the window is hidden. Everything else is the same Chromium, so the cost
  (download size, signing, notarization, updates) buys only those two things.
- **A fully native app** (AVFoundation or Media Foundation). The only route to
  interface inputs beyond one stereo pair, Desk View and control of macOS video
  effects. That is a different product: out of scope.

## Consequences

Limits accepted with the web app, which Electron would remove:

- **Chromium only** (Chrome, Edge, Opera). Safari and Firefox users can't record.
- **The app must stay on screen during a Take.** A hidden tab or fully covered window
  stops the draw loop, so the video freezes while the audio carries on. The app warns
  rather than works around it, and the pianist is watching the screen anyway.

Limits of recording itself, which no Electron build removes:

- **One stereo pair at 16-bit from an audio interface**, and on macOS the page can't
  choose which pair. Pianists on inputs 3 and up re-route in the interface's mixer.
- **No Desk View camera**: Chrome does not list it.
- **Center Stage, Reactions and Portrait are switched off by hand**: the page can't
  control them.
- **Camera lag is corrected by a user-set delay**, not measured: the browser can't
  see sensor, readout or USB time, and a native app couldn't either.
- **Windows encoding is unmeasured.** A machine without hardware H.264 is marginal at
  1080p30. The app checks the encoder before a Take and warns if it falls behind,
  which makes this a hardware requirement, not a reason for desktop.

## Revisit triggers

Revisit a desktop (Electron) build if any of these happen:

1. Pianists who use only Safari or Firefox ask for recording in numbers that make
   Chromium-only the real barrier.
2. Chromium removes or breaks something recording depends on (Web MIDI, WebCodecs,
   the origin private file system, canvas capture) with no web workaround, and a
   pinned Chromium would keep it working.
3. Recording with the app hidden or covered becomes a real need, for example a
   streaming setup that puts another window on top.

Not triggers: more inputs than one stereo pair, Desk View or video-effect control
(they need a native app, not Electron), and slow encoding on Windows (Electron uses
the same encoders).
