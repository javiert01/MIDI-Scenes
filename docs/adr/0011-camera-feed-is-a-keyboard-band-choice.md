---
status: accepted
---

# The Camera Feed is a Keyboard band choice

Extends ADR-0006. The live picture of the pianist's hands (the **Camera Feed**, drawn
from the one **Camera**; see `CONTEXT.md`) is a fourth value of the Keyboard band, not
an Overlay of its own: `none | piano | camera | chroma`, picked from the same sidebar
selector. The Piano Preview was always a stand-in for this footage, so the real thing
takes the stand-in's slot. That keeps the band's mutual exclusivity, so a "camera and
preview both on" state can't be represented. A Camera Feed with its own toggle and
placement was the flexible alternative. It would have brought back the contradictory
states ADR-0006 removed, and recording needs the footage in exactly that band anyway.

## Consequences

- **Live whenever chosen**, not only during a Take. Recording captures what is on
  screen, so a pianist sees their framing before pressing record. The camera stays
  open while the Camera Feed is the band choice.
- **Alone in the band.** No Piano Preview or held-key highlight is drawn over the
  footage: the real hands pressing keys are the lit key. The Virtual Input's click
  surface exists only on the Piano Preview.
- **The band's top edge stays the Crystal floor.** Crystals and Dust are unchanged.
  Calibration places the footage so the filmed keys' back edge sits on that line and
  each real key sits under its Crystal's column. Crystals never fall into the footage.
- **Same render slot** as the Piano Preview and the green: drawn last, filling the
  band over any Scene bleed. Delaying the visuals to match camera lag changes when
  frames are drawn, not their order.
- **No picture, no fallback.** When the Camera gives no picture (permission not yet
  granted, unplugged, in use elsewhere), the band stays the Camera Feed and says why.
  It never quietly switches to the Piano Preview, which could otherwise end up in a
  Take unnoticed.
- The band stays the bottom third. Its height is a question for the key range and
  vertical-frame work, not this decision.
