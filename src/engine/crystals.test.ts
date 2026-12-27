import { afterEach, describe, expect, it, vi } from 'vitest';
import { CRYSTAL_COLORS, CrystalField, crystalCenterX, rimColor } from '@/engine/crystals';
import { keyColumnX } from '@/engine/keyboardGeometry';
import type { P5Like } from '@/engine/types';

const WIDTH = 900;
const VIS_HEIGHT = 600;

interface RecordedCall {
  name: string;
  args: number[];
}

class RecordingP5 implements Partial<P5Like> {
  calls: RecordedCall[] = [];
  noStroke = () => this.calls.push({ name: 'noStroke', args: [] });
  stroke = (...args: number[]) => this.calls.push({ name: 'stroke', args });
  strokeWeight = (...args: number[]) => this.calls.push({ name: 'strokeWeight', args });
  fill = (...args: number[]) => this.calls.push({ name: 'fill', args });
  rect = (...args: number[]) => this.calls.push({ name: 'rect', args });
  ellipse = (...args: number[]) => this.calls.push({ name: 'ellipse', args });
}

function activeCrystals(field: CrystalField) {
  return field.all.filter((c) => c.active);
}

function rects(p: RecordingP5): number[][] {
  return p.calls.filter((c) => c.name === 'rect').map((c) => c.args);
}

/** Every call that sets a colour — the fills of each layer plus the rim's stroke. */
function colorCalls(p: RecordingP5): RecordedCall[] {
  return p.calls.filter((c) => c.name === 'fill' || c.name === 'stroke');
}

/** A grown, held shaft in a canvas `width` wide, drawn once. */
function grownShaft(width = WIDTH, opacity?: number) {
  const field = new CrystalField();
  field.noteOn(36, width); // C2 -> column 0
  for (let i = 0; i < 10; i++) field.update(VIS_HEIGHT);
  const crystal = activeCrystals(field)[0];
  const p = new RecordingP5();
  field.draw(p as unknown as P5Like, VIS_HEIGHT, opacity);
  return { field, crystal, p };
}

describe('CrystalField', () => {
  it('spawns a held crystal at the pressed key column on note-on', () => {
    const field = new CrystalField();

    field.noteOn(36, WIDTH); // C2 -> column 0

    const crystals = activeCrystals(field);
    expect(crystals).toHaveLength(1);
    expect(crystals[0].x).toBeCloseTo(keyColumnX(36, WIDTH));
    expect(crystals[0].held).toBe(true);
    expect(crystals[0].y).toBe(0);
  });

  it('sizes the shaft as a fraction of the key column, so it scales with the canvas width', () => {
    const field = new CrystalField();

    field.noteOn(36, WIDTH);
    field.noteOn(38, WIDTH * 2);

    const [narrow, wide] = activeCrystals(field);
    expect(narrow.width).toBeGreaterThan(6); // wider than the old fixed 6px shaft
    expect(wide.width).toBeCloseTo(narrow.width * 2); // proportional to canvas width
  });

  it('reports the centre of the shaft a note spawns, for white and black keys alike', () => {
    for (const note of [36, 61, 95]) {
      const field = new CrystalField();
      field.noteOn(note, WIDTH);
      const crystal = activeCrystals(field)[0];
      expect(crystalCenterX(note, WIDTH)).toBeCloseTo(crystal.x + crystal.width / 2);
    }
  });

  it('colours crystals purple on the left half and orange-red on the right half', () => {
    const field = new CrystalField();

    field.noteOn(36, WIDTH); // far left
    field.noteOn(95, WIDTH); // far right

    const [left, right] = activeCrystals(field);
    expect(left.color).toEqual(CRYSTAL_COLORS.left);
    expect(right.color).toEqual(CRYSTAL_COLORS.right);
  });

  it('keeps growing a held crystal each update — a longer hold yields a taller shaft', () => {
    const field = new CrystalField();
    field.noteOn(36, WIDTH);
    const crystal = activeCrystals(field)[0];

    field.update(VIS_HEIGHT);
    const afterShortHold = crystal.length;
    for (let i = 0; i < 5; i++) field.update(VIS_HEIGHT);
    const afterLongerHold = crystal.length;

    expect(afterShortHold).toBeGreaterThan(0.5);
    expect(afterLongerHold).toBeGreaterThan(afterShortHold);
    // It stays held and in place (does not start falling on its own).
    expect(crystal.held).toBe(true);
    expect(crystal.y).toBe(0);
  });

  it('bounds a held crystal at the visualization height so it never grows past what is drawable', () => {
    const field = new CrystalField();
    field.noteOn(36, WIDTH);
    const crystal = activeCrystals(field)[0];

    for (let i = 0; i < 1000; i++) field.update(VIS_HEIGHT);

    expect(crystal.length).toBe(VIS_HEIGHT);
    expect(crystal.held).toBe(true);
  });

  it('falls a released crystal down the visualization area and deactivates it at the band top edge', () => {
    const field = new CrystalField();
    field.noteOn(36, WIDTH);
    const crystal = activeCrystals(field)[0];
    field.noteOff(36);

    field.update(VIS_HEIGHT);
    const yAfterOneFall = crystal.y;
    expect(yAfterOneFall).toBeGreaterThan(0);

    // Keep falling until it reaches the band's top edge, where it deactivates.
    for (let i = 0; i < 1000 && crystal.active; i++) field.update(VIS_HEIGHT);
    expect(crystal.active).toBe(false);
    expect(crystal.y).toBeGreaterThanOrEqual(VIS_HEIGHT);
  });

  it('never lets a held crystal grow into an earlier falling one on the same note — the first stays ahead', () => {
    const field = new CrystalField();
    // First note: a quick tap, released so it starts falling.
    field.noteOn(60, WIDTH);
    field.noteOff(60);
    field.update(VIS_HEIGHT);
    // Same note again, held long this time.
    field.noteOn(60, WIDTH);

    const falling = field.all.find((c) => c.active && !c.held)!;
    const held = field.all.find((c) => c.active && c.held)!;
    expect(falling).toBeDefined();
    expect(held).toBeDefined();

    // Across the whole fall, the held shaft's bottom must stay above the falling one's top.
    for (let i = 0; i < 500 && falling.active; i++) {
      field.update(VIS_HEIGHT);
      if (held.active && falling.active) {
        expect(held.y + held.length).toBeLessThanOrEqual(falling.y);
      }
    }
  });

  it('note-off releases the held crystal without deactivating it', () => {
    const field = new CrystalField();
    field.noteOn(36, WIDTH);

    field.noteOff(36);

    const crystal = activeCrystals(field)[0];
    expect(crystal).toBeDefined();
    expect(crystal.held).toBe(false);
    expect(crystal.active).toBe(true);
  });

  it('note-off for an unknown note is a no-op', () => {
    const field = new CrystalField();
    expect(() => field.noteOff(60)).not.toThrow();
  });

  it('renders a shaft as a glass tube: halo, mid glow, and body, outermost first', () => {
    const { crystal, p } = grownShaft();

    const [halo, glow, body] = rects(p);
    expect(rects(p)).toHaveLength(3);
    // Each layer sits outside the next, centred on the same shaft.
    expect(halo[2]).toBeGreaterThan(glow[2]);
    expect(glow[2]).toBeGreaterThan(body[2]);
    expect(body[0]).toBeCloseTo(crystal.x);
    expect(body[2]).toBeCloseTo(crystal.width);
    expect(halo[0] + halo[2] / 2).toBeCloseTo(crystal.x + crystal.width / 2);
    expect(glow[0] + glow[2] / 2).toBeCloseTo(crystal.x + crystal.width / 2);
  });

  it('keeps the crystal colour in every layer, brightening inward rather than washing out to white', () => {
    const { crystal, p } = grownShaft();

    const fills = p.calls.filter((c) => c.name === 'fill');
    expect(fills).toHaveLength(3);
    for (const fill of fills) {
      expect(fill.args.slice(0, 3)).toEqual([...crystal.color]);
    }
    const [haloAlpha, glowAlpha, bodyAlpha] = fills.map((f) => f.args[3]);
    expect(haloAlpha).toBeGreaterThan(0);
    expect(haloAlpha).toBeLessThan(glowAlpha);
    expect(glowAlpha).toBeLessThan(bodyAlpha);
  });

  it('dims the body below its old flat alpha so the Scene shows through a shaft', () => {
    const { p } = grownShaft();

    const bodyAlpha = p.calls.filter((c) => c.name === 'fill')[2].args[3];
    expect(bodyAlpha).toBeGreaterThan(0);
    expect(bodyAlpha).toBeLessThan(150); // the old opaque-ish constant
  });

  it('traces a hot near-white rim on the body, stroked at a weight scaled to the shaft', () => {
    const { crystal, p } = grownShaft();

    const stroke = p.calls.find((c) => c.name === 'stroke')!;
    expect(stroke.args.slice(0, 3)).toEqual([...rimColor(crystal.color)]);
    const bodyAlpha = p.calls.filter((c) => c.name === 'fill')[2].args[3];
    expect(stroke.args[3]).toBeGreaterThan(bodyAlpha); // the rim is the hottest layer
    const weight = p.calls.find((c) => c.name === 'strokeWeight')!.args[0];
    expect(weight).toBeGreaterThan(0);
    expect(weight).toBeLessThan(crystal.width / 2);
    // The rim belongs to the body: the stroke is set before the body rect, after the glow.
    const strokeAt = p.calls.indexOf(stroke);
    const rectAt = p.calls.map((c) => c.name).lastIndexOf('rect');
    expect(strokeAt).toBeLessThan(rectAt);
  });

  it('lerps the rim roughly halfway from the crystal colour toward white', () => {
    const [r, g, b] = CRYSTAL_COLORS.left;
    const rim = rimColor(CRYSTAL_COLORS.left);

    expect(rim[0]).toBeCloseTo(r + (255 - r) * 0.5, 0);
    expect(rim[1]).toBeCloseTo(g + (255 - g) * 0.5, 0);
    expect(rim[2]).toBeCloseTo(b + (255 - b) * 0.5, 0);
    // Bright, but not white — the crystal's hue still reads along the edge.
    expect(Math.min(...rim)).toBeLessThan(255);
    expect(rim[0] + rim[1] + rim[2]).toBeGreaterThan(r + g + b);
    expect(rim[2]).toBeGreaterThan(rim[0]); // purple's channel ordering survives
    expect(rim[0]).toBeGreaterThan(rim[1]);
  });

  it('rounds both ends of every layer, with the radius scaling with shaft width', () => {
    const narrow = grownShaft(WIDTH);
    const wide = grownShaft(WIDTH * 2);

    const narrowBody = rects(narrow.p)[2];
    const wideBody = rects(wide.p)[2];
    expect(narrowBody[4]).toBeGreaterThan(0);
    expect(wideBody[4]).toBeCloseTo(narrowBody[4] * 2);
    for (const rect of [...rects(narrow.p), ...rects(wide.p)]) {
      expect(rect[4]).toBeGreaterThan(0); // every layer, not just the body
    }
  });

  it('clamps the corner radius against shaft length so a short shaft never becomes a circle', () => {
    const field = new CrystalField();
    field.noteOn(36, WIDTH);
    const crystal = activeCrystals(field)[0];
    crystal.length = crystal.width * 0.6; // shorter than it is wide

    const p = new RecordingP5();
    field.draw(p as unknown as P5Like, VIS_HEIGHT);

    for (const [, , w, h, radius] of rects(p)) {
      expect(radius * 2).toBeLessThan(h);
      expect(radius * 2).toBeLessThanOrEqual(w + 1e-9);
    }
  });

  it('squares off the end the floor cuts, leaving the free end rounded', () => {
    const field = new CrystalField();
    field.noteOn(36, WIDTH);
    const crystal = activeCrystals(field)[0];
    for (let i = 0; i < 20; i++) field.update(VIS_HEIGHT);
    crystal.y = VIS_HEIGHT - 20; // the shaft's lower half is under the floor

    const p = new RecordingP5();
    field.draw(p as unknown as P5Like, VIS_HEIGHT);

    for (const [, , , , topLeft, topRight, bottomRight, bottomLeft] of rects(p)) {
      expect(topLeft).toBeGreaterThan(0);
      expect(topRight).toBe(topLeft);
      expect(bottomRight).toBe(0); // the floor is a cut, not an end
      expect(bottomLeft).toBe(0);
    }
  });

  it('keeps the free end rounded at a steady radius while the floor consumes a falling shaft', () => {
    const field = new CrystalField();
    field.noteOn(36, WIDTH);
    for (let i = 0; i < 20; i++) field.update(VIS_HEIGHT);
    field.noteOff(36);
    const crystal = activeCrystals(field)[0];
    crystal.y = VIS_HEIGHT - crystal.length; // its tip has just reached the floor

    const radii: number[] = [];
    while (crystal.active) {
      const p = new RecordingP5();
      field.draw(p as unknown as P5Like, VIS_HEIGHT);
      const body = rects(p)[2];
      if (body) radii.push(body[4]);
      field.update(VIS_HEIGHT);
    }

    // The radius follows the shaft's own length, not what survives the clip, so
    // the top corners never un-round as the shaft slides under the floor.
    expect(radii.length).toBeGreaterThan(3);
    for (const radius of radii) expect(radius).toBeCloseTo(radii[0]);
  });

  it('floors the rim stroke weight so the edge still reads on a small canvas', () => {
    const tiny = grownShaft(200); // a shaft only ~2.9px wide

    const weight = tiny.p.calls.find((c) => c.name === 'strokeWeight')!.args[0];
    expect(weight).toBeGreaterThanOrEqual(1.5);
  });

  it('clips every drawn layer at the visualization floor (never into the Chroma Key band)', () => {
    const field = new CrystalField();
    field.noteOn(36, WIDTH);
    const crystal = activeCrystals(field)[0];
    // Grow to full, then park it straddling the band top edge.
    for (let i = 0; i < 50; i++) field.update(VIS_HEIGHT);
    crystal.y = VIS_HEIGHT - 10; // 10px of a 200px shaft is above the edge

    const p = new RecordingP5();
    field.draw(p as unknown as P5Like, VIS_HEIGHT);

    expect(rects(p).length).toBeGreaterThan(0);
    for (const [, y, , h] of rects(p)) {
      expect(y + h).toBeLessThanOrEqual(VIS_HEIGHT + 1e-9);
    }
  });

  it('scales every layer alpha by the opacity multiplier — halo and rim included', () => {
    const full = grownShaft(WIDTH, 1);
    const half = grownShaft(WIDTH, 0.5);

    const fullAlphas = colorCalls(full.p).map((c) => c.args[3]);
    const halfAlphas = colorCalls(half.p).map((c) => c.args[3]);
    expect(fullAlphas).toHaveLength(4); // halo, mid glow, body, rim
    expect(halfAlphas).toHaveLength(fullAlphas.length);
    halfAlphas.forEach((alpha, i) => expect(alpha).toBeCloseTo(fullAlphas[i] * 0.5));
  });

  it('defaults to full opacity when draw is called without a multiplier', () => {
    const withDefault = grownShaft(WIDTH, undefined);
    const withExplicitFull = grownShaft(WIDTH, 1);

    expect(colorCalls(withDefault.p).map((c) => c.args[3])).toEqual(
      colorCalls(withExplicitFull.p).map((c) => c.args[3]),
    );
  });

  it('draws nothing at all when no crystal is active', () => {
    const field = new CrystalField();
    const p = new RecordingP5();

    field.draw(p as unknown as P5Like, VIS_HEIGHT);

    expect(p.calls).toHaveLength(0);
  });

  it('grows the pool past its initial size instead of stealing a still-active crystal', () => {
    const field = new CrystalField();
    const initialPoolSize = field.all.length;

    field.noteOn(36, WIDTH);
    const firstCrystal = field.all[0];
    // Exhaust the rest of the pool, then one more note-on — the pool should
    // grow rather than recycle firstCrystal out from under its held note.
    for (let i = 0; i < initialPoolSize; i++) field.noteOn(37 + i, WIDTH);

    expect(field.all.length).toBeGreaterThan(initialPoolSize);
    expect(firstCrystal.held).toBe(true);
    // The note-off for 36 still legitimately reaches its own crystal.
    field.noteOff(36);
    expect(firstCrystal.held).toBe(false);
  });

  it('clears all crystals and held-note tracking on reset', () => {
    const field = new CrystalField();
    field.noteOn(36, WIDTH);

    field.reset();

    expect(activeCrystals(field)).toHaveLength(0);
  });
});

/**
 * Dust seen from its parent's seam: that the Crystal layer sheds it on
 * consumption and that it inherits the Overlay's visibility, opacity and reset.
 * The flecks' own physics is `crystalDust.test.ts`'s job, asserted nowhere here.
 */
describe('CrystalField shedding Dust', () => {
  /** Runs `frames` of the engine's update-then-draw cycle, returning the last frame's calls. */
  function run(field: CrystalField, frames: number, opacity?: number) {
    let p = new RecordingP5();
    for (let i = 0; i < frames; i++) {
      field.update(VIS_HEIGHT);
      p = new RecordingP5();
      field.draw(p as unknown as P5Like, VIS_HEIGHT, opacity);
    }
    return p;
  }

  /** A released shaft grown over `holdFrames`, parked with its tip just touching the floor. */
  function shaftAtFloor(holdFrames = 20) {
    const field = new CrystalField();
    field.noteOn(36, WIDTH);
    for (let i = 0; i < holdFrames; i++) field.update(VIS_HEIGHT);
    field.noteOff(36);
    const crystal = activeCrystals(field)[0];
    crystal.y = VIS_HEIGHT - crystal.length;
    return { field, crystal };
  }

  /** A still-held shaft, grown until its tip is pinned against the floor. */
  function heldShaftAtFloor() {
    const field = new CrystalField();
    field.noteOn(36, WIDTH);
    const crystal = activeCrystals(field)[0];
    while (crystal.length < VIS_HEIGHT) field.update(VIS_HEIGHT);
    return { field, crystal };
  }

  function ellipses(p: RecordingP5): number[][] {
    return p.calls.filter((c) => c.name === 'ellipse').map((c) => c.args);
  }

  /**
   * How many flecks are airborne after `frames` of the update-then-draw cycle.
   * With a pinned lifespan longer than the window, none has died yet, so this
   * counts every fleck shed over it — the emission rate, read at the draw seam.
   */
  function airborneAfter(field: CrystalField, frames: number): number {
    return ellipses(run(field, frames)).length;
  }

  /**
   * Every fleck the field sheds over a whole fall, counted as live-fleck-frames
   * — with a pinned lifespan that is a fixed multiple of the number born, so it
   * measures total emission without reaching inside the Dust module.
   */
  function totalDust(field: CrystalField): number {
    let total = 0;
    for (let i = 0; i < 600; i++) total += ellipses(run(field, 1)).length;
    return total;
  }

  afterEach(() => vi.restoreAllMocks());

  it('sheds Dust as the visualization floor consumes a released shaft', () => {
    const { field } = shaftAtFloor();

    const p = run(field, 5);

    expect(ellipses(p).length).toBeGreaterThan(0);
  });

  it('trickles Dust from a held shaft once its tip is pinned against the floor', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // one lifespan, longer than the window
    const { field } = heldShaftAtFloor();

    expect(airborneAfter(field, 20)).toBeGreaterThan(0);
  });

  it('sheds nothing from a held shaft whose tip has not yet reached the floor', () => {
    const field = new CrystalField();
    field.noteOn(36, WIDTH);

    const airborne = airborneAfter(field, 60);

    expect(activeCrystals(field)[0].length).toBeLessThan(VIS_HEIGHT); // still short of the floor
    expect(airborne).toBe(0);
  });

  it('trickles far more slowly than the floor consumes a released shaft, so a hold reads as a hold', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // one lifespan, longer than the window
    const held = heldShaftAtFloor().field;
    const released = shaftAtFloor(150).field; // grown full, so the floor eats it all window

    const trickled = airborneAfter(held, 20);
    const streamed = airborneAfter(released, 20);

    expect(trickled).toBeGreaterThan(0);
    expect(trickled).toBeLessThan(streamed / 5);
  });

  it('switches from the trickle to the full stream the moment the shaft is released', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const { field } = heldShaftAtFloor();
    const whileHeld = airborneAfter(field, 20);

    field.noteOff(36);
    const afterRelease = airborneAfter(field, 20) - whileHeld;

    expect(afterRelease).toBeGreaterThan(whileHeld * 3);
  });

  it('sheds Dust in proportion to the shaft consumed — a long note streams, a tap puffs', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // one lifespan for every fleck

    // Four times the hold is four times the shaft, so four times the Dust.
    const tap = totalDust(shaftAtFloor(5).field);
    const held = totalDust(shaftAtFloor(20).field);

    expect(tap).toBeGreaterThan(0);
    expect(held / tap).toBeGreaterThan(3);
    expect(held / tap).toBeLessThan(5);
  });

  it('keeps every fleck above the visualization floor, glow included, from the frame it is born', () => {
    const { field } = shaftAtFloor();

    for (let i = 0; i < 200; i++) {
      const p = run(field, 1);
      for (const [, y, , h] of ellipses(p)) {
        expect(y + h / 2).toBeLessThanOrEqual(VIS_HEIGHT + 1e-9);
      }
    }
  });

  it('scales Dust alpha by the same opacity multiplier the shafts take', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // two fields shedding identical flecks
    const full = shaftAtFloor().field;
    const half = shaftAtFloor().field;

    const fullAlphas = dustAlphas(run(full, 5, 1));
    const halfAlphas = dustAlphas(run(half, 5, 0.5));

    expect(fullAlphas.length).toBeGreaterThan(0);
    expect(halfAlphas).toHaveLength(fullAlphas.length);
    halfAlphas.forEach((alpha, i) => expect(alpha).toBeCloseTo(fullAlphas[i] * 0.5));
  });

  /** The alphas of the fill preceding each drawn fleck — Dust's share of a frame's colour calls. */
  function dustAlphas(p: RecordingP5): number[] {
    return p.calls
      .filter((c, i) => c.name === 'fill' && p.calls[i + 1]?.name === 'ellipse')
      .map((c) => c.args[3]);
  }

  it('clears airborne Dust the moment the Overlay is hidden, and sheds none while it stays hidden', () => {
    const { field } = shaftAtFloor();
    const airborne = ellipses(run(field, 5)).length; // a population built up over 5 frames
    expect(airborne).toBeGreaterThan(0);

    // One hidden frame is enough: the shaft keeps falling, the Dust does not.
    field.update(VIS_HEIGHT, false);
    const whileHidden = new RecordingP5();
    field.draw(whileHidden as unknown as P5Like, VIS_HEIGHT);
    expect(ellipses(whileHidden)).toHaveLength(0);

    // Shown again, it starts over rather than resuming that population.
    expect(ellipses(run(field, 1)).length).toBeLessThan(airborne);
  });

  it('keeps trickled flecks above the visualization floor, glow included, as it does shed ones', () => {
    const { field } = heldShaftAtFloor();
    let seen = 0;

    for (let i = 0; i < 200; i++) {
      for (const [, y, , h] of ellipses(run(field, 1))) {
        expect(y + h / 2).toBeLessThanOrEqual(VIS_HEIGHT + 1e-9);
        seen++;
      }
    }

    expect(seen).toBeGreaterThan(0);
  });

  it('scales trickled Dust by the same opacity multiplier the shafts take', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // two fields trickling identical flecks
    const full = heldShaftAtFloor().field;
    const half = heldShaftAtFloor().field;

    const fullAlphas = dustAlphas(run(full, 40, 1));
    const halfAlphas = dustAlphas(run(half, 40, 0.5));

    expect(fullAlphas.length).toBeGreaterThan(0);
    expect(halfAlphas).toHaveLength(fullAlphas.length);
    halfAlphas.forEach((alpha, i) => expect(alpha).toBeCloseTo(fullAlphas[i] * 0.5));
  });

  it('clears airborne trickled Dust the moment the Overlay is hidden', () => {
    const { field } = heldShaftAtFloor();
    const airborne = airborneAfter(field, 40);
    expect(airborne).toBeGreaterThan(0);

    // The shaft stays held and pinned at the floor; only its Dust stops.
    field.update(VIS_HEIGHT, false);
    const whileHidden = new RecordingP5();
    field.draw(whileHidden as unknown as P5Like, VIS_HEIGHT);
    expect(ellipses(whileHidden)).toHaveLength(0);

    // Shown again, the trickle builds up afresh rather than resuming that population.
    expect(airborneAfter(field, 1)).toBeLessThan(airborne);
  });

  /** `notes` keys held down together, grown until every tip rests on the floor. */
  function chordHeldAtFloor(notes: number): CrystalField {
    const field = new CrystalField();
    for (let i = 0; i < notes; i++) field.noteOn(36 + i, WIDTH);
    while (activeCrystals(field)[0].length < VIS_HEIGHT) field.update(VIS_HEIGHT);
    return field;
  }

  it('settles a held chord at a steady population rather than piling up without end', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // one lifespan, so the population settles
    const field = chordHeldAtFloor(4);

    // Unlike a falling shaft, a held one never ends — the trickle is the only
    // emitter that can run forever, so it is the one that could leak.
    const settled = airborneAfter(field, 120);
    const muchLater = airborneAfter(field, 600);

    expect(settled).toBeGreaterThan(0);
    expect(muchLater).toBeLessThanOrEqual(settled + 4);
  });

  it('caps trickled Dust however densely the keyboard is held, per the fixed fleck pool', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);

    const modest = airborneAfter(chordHeldAtFloor(20), 120);
    const dense = airborneAfter(chordHeldAtFloor(60), 120);

    expect(modest).toBeGreaterThan(0);
    // Three times the keys held, but nowhere near three times the Dust: past a
    // point the pool binds, which is what puts a ceiling on the draw cost.
    expect(dense).toBeLessThan(modest * 2);
  });

  it('clears trickled Dust on reset, and stops the trickle with the shaft it came from', () => {
    const { field } = heldShaftAtFloor();
    run(field, 40);

    field.reset();
    const p = run(field, 5); // the held shaft is gone, so nothing keeps boiling off

    expect(p.calls).toHaveLength(0);
  });

  it('clears in-flight Dust on reset, as it clears the shafts', () => {
    const { field } = shaftAtFloor();
    run(field, 5);

    field.reset();
    const p = new RecordingP5();
    field.draw(p as unknown as P5Like, VIS_HEIGHT);

    expect(p.calls).toHaveLength(0);
  });
});
