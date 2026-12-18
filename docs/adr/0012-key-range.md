---
status: accepted
---

# The keyboard geometry follows a chosen Key Range

Extends ADR-0011. The shared keyboard geometry stops being a fixed C2–B6 board and
follows the **Key Range** (see `CONTEXT.md`): a lowest and a highest white key, from
two octaves up to a full piano (A0–C8). Real filmed keys must sit under the Crystals'
columns, and pianists film 61-, 76- and 88-key instruments, or only part of one. A
fixed C2–B6 board would make them crop their instrument to fit the app. Presets alone
(49, 61, 76, 88 keys) would rule out a close-up of part of the keyboard. So the range
is free, with those presets offered as starting points. C2–B6 stays the default, so
nothing changes for anyone who never sets one.

## Consequences

- **One range for everything placed by key.** The Crystals, the Piano Preview's keys,
  the Virtual Input and every Scene that places things by column all use it, whichever
  Keyboard band choice is showing. The Piano Preview stands in for the footage only if
  it shows the same keys. A Camera-only range would also move every column when the
  band choice changes.
- **Set from the sidebar or by calibration.** A Chroma Key pianist who films
  separately needs 88 keys too, without a Camera to calibrate. The Camera Feed's
  calibration writes the same saved setting.
- **The band's height follows the range.** The band is about as tall as a real white
  key at the range's key width (about 1 : 6.4), so a wider range means a shorter band
  and a taller visualization area. The calibration can nudge it between about 15% and
  40% of the canvas height, because the camera's angle changes how long the filmed keys
  look. This replaces the fixed bottom third. Scenes already draw into the height they
  are given; longer falls for wide ranges are the visible side effect.
- **A note outside the range grows no Crystal** and places nothing by its column; it
  still sounds and still drives Scene reactions that don't depend on position. Over
  real footage a Crystal must sit above the key actually pressed, so clamping notes to
  the edge column was rejected.
- **Landscape and vertical each keep their own Key Range.** A portrait frame always
  films fewer keys, so vertical starts narrower (about C3–B5).
- **Tones still only need to cover C2–B6.** A range wider than a Tone's samples leaves
  those keys silent, the way a real cello can't play C8. Grand Piano already covers
  all 88 keys.
