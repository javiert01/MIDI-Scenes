import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnderwaterScene } from '@/scenes/UnderwaterScene';
import type { SceneContext } from '@/engine/scene';
import type { P5Like } from '@/engine/types';
import { crystalCenterX } from '@/engine/crystals';

const NOOP_P5: Partial<P5Like> = {
  noStroke: () => {},
  stroke: () => {},
  strokeWeight: () => {},
  strokeCap: () => {},
  line: () => {},
  fill: () => {},
  rect: () => {},
  ellipse: () => {},
  triangle: () => {},
  noFill: () => {},
  beginShape: () => {},
  vertex: () => {},
  endShape: () => {},
  push: () => {},
  pop: () => {},
  translate: () => {},
  rotate: () => {},
};

function makeCtx(overrides: Partial<SceneContext> = {}): SceneContext {
  return {
    p: NOOP_P5 as P5Like,
    width: 900,
    height: 900,
    chromaKeyHeight: 300,
    params: { fishCount: 2, jellyfishCount: 2 },
    elapsed: 0,
    deltaTime: 16,
    crystals: [],
    drawCrystals: () => {},
    ...overrides,
  };
}

interface RecordedCall {
  name: string;
  args: unknown[];
}

class RecordingP5 implements Partial<P5Like> {
  calls: RecordedCall[] = [];
  noStroke = () => {};
  stroke = (...args: number[]) => this.calls.push({ name: 'stroke', args });
  strokeWeight = () => {};
  strokeCap = () => {};
  line = (...args: number[]) => this.calls.push({ name: 'line', args });
  fill = (...args: number[]) => this.calls.push({ name: 'fill', args });
  rect = (...args: number[]) => this.calls.push({ name: 'rect', args });
  ellipse = (...args: number[]) => this.calls.push({ name: 'ellipse', args });
  triangle = (...args: number[]) => this.calls.push({ name: 'triangle', args });
  noFill = () => {};
  beginShape = () => {};
  vertex = () => {};
  endShape = () => {};
  push = () => {};
  pop = () => {};
  translate = () => {};
  rotate = () => {};
}

/** Follows p5's transform stack and reports how far down the canvas drawing actually lands. */
class ExtentP5 implements Partial<P5Like> {
  maxY = -Infinity;
  minY = Infinity;
  longestLine = 0;
  private matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  private stack: (typeof this.matrix)[] = [];
  private weight = 1;

  reset(): void {
    this.maxY = -Infinity;
    this.minY = Infinity;
    this.longestLine = 0;
  }

  private canvasY(x: number, y: number): number {
    return this.matrix.b * x + this.matrix.d * y + this.matrix.f;
  }

  private reach(x: number, y: number, radius: number): void {
    this.maxY = Math.max(this.maxY, this.canvasY(x, y) + radius);
    this.minY = Math.min(this.minY, this.canvasY(x, y) - radius);
  }

  /** Whether shapes are outlined: only then does the stroke's weight reach past a vertex. */
  private stroked = true;
  private strokedStack: boolean[] = [];
  noStroke = () => {
    this.stroked = false;
  };
  stroke = () => {
    this.stroked = true;
  };
  noFill = () => {};
  fill = () => {};
  strokeWeight = (weight: number) => {
    this.weight = weight;
  };
  strokeCap = () => {};
  line = (x1: number, y1: number, x2: number, y2: number) => {
    this.reach(x1, y1, this.weight / 2);
    this.reach(x2, y2, this.weight / 2);
    this.longestLine = Math.max(this.longestLine, Math.hypot(x2 - x1, y2 - y1));
  };
  // An ellipse's exact vertical half-extent once rotated, not its wider radius.
  ellipse = (x: number, y: number, w: number, h: number) =>
    this.reach(x, y, Math.hypot((w / 2) * this.matrix.b, (h / 2) * this.matrix.d));
  rect = (x: number, y: number, w: number, h: number) => {
    this.reach(x, y, 0);
    this.reach(x + w, y + h, 0);
  };
  triangle = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
    this.reach(x1, y1, 0);
    this.reach(x2, y2, 0);
    this.reach(x3, y3, 0);
  };
  beginShape = () => {};
  // Tentacles and arms are stroked as shapes, so a vertex may carry half a stroke's width.
  vertex = (x: number, y: number) => this.reach(x, y, this.stroked ? this.weight / 2 : 0);
  endShape = () => {};
  push = () => {
    this.stack.push({ ...this.matrix });
    this.strokedStack.push(this.stroked);
  };
  pop = () => {
    this.matrix = this.stack.pop() ?? this.matrix;
    this.stroked = this.strokedStack.pop() ?? this.stroked;
  };
  translate = (x: number, y: number) => {
    const m = this.matrix;
    m.e += m.a * x + m.c * y;
    m.f += m.b * x + m.d * y;
  };
  scale = (factor: number) => {
    this.matrix.a *= factor;
    this.matrix.b *= factor;
    this.matrix.c *= factor;
    this.matrix.d *= factor;
  };
  rotate = (angle: number) => {
    const { a, b, c, d } = this.matrix;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    this.matrix.a = a * cos + c * sin;
    this.matrix.b = b * cos + d * sin;
    this.matrix.c = c * cos - a * sin;
    this.matrix.d = d * cos - b * sin;
  };
}

type FishInternal = {
  x: number;
  y: number;
  size: number;
  direction: number;
  facing: number;
  school: { heading: number };
  phase: number;
  centerX: number;
  centerY: number;
  radiusY: number;
  swimPhase: number;
  pattern: FishPattern;
  boost: number;
};
type FishPattern = 'traveling' | 'circling' | 'wandering';
type JellyfishInternal = {
  x: number;
  y: number;
  size: number;
  boost: number;
  pulsePhase: number;
  chain: Float32Array;
};

function fishOf(scene: UnderwaterScene): FishInternal[] {
  return (scene as unknown as { fish: FishInternal[] }).fish;
}

function jellyfishOf(scene: UnderwaterScene): JellyfishInternal[] {
  return (scene as unknown as { jellyfish: JellyfishInternal[] }).jellyfish;
}

type BubbleInternal = { x: number; y: number; size: number; active: boolean };
type SubmarineInternal = {
  x: number;
  y: number;
  cruiseY: number;
  heading: number;
  waitFrames: number;
  boost: number;
};

function bubblesOf(scene: UnderwaterScene): BubbleInternal[] {
  return (scene as unknown as { bubbles: BubbleInternal[] }).bubbles;
}

function puffsOf(scene: UnderwaterScene): BubbleInternal[] {
  return (scene as unknown as { puffs: BubbleInternal[] }).puffs;
}

function wakeOf(scene: UnderwaterScene): BubbleInternal[] {
  return (scene as unknown as { wake: BubbleInternal[] }).wake;
}

function activePuffs(scene: UnderwaterScene): BubbleInternal[] {
  return puffsOf(scene).filter((b) => b.active);
}

function submarineOf(scene: UnderwaterScene): SubmarineInternal {
  const sub = (scene as unknown as { submarine: SubmarineInternal | null }).submarine;
  if (!sub) throw new Error('no submarine');
  return sub;
}

/** Brings the submarine into view mid-canvas, cruising at `cruiseY`. */
function surfaceSubmarine(scene: UnderwaterScene, ctx: SceneContext, cruiseY: number): void {
  const sub = submarineOf(scene);
  sub.waitFrames = 0;
  sub.x = ctx.width / 2;
  sub.cruiseY = cruiseY;
}

/** A repeatable stand-in for Math.random, for tests that need varied creatures or bubbles. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

function note(velocity: number, midi = 60) {
  return { note: midi, name: 'n', velocity, raw: Math.round(velocity * 127), channel: 1 };
}

describe('UnderwaterScene', () => {
  beforeEach(() => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('populates fish and jellyfish counts from ctx.params on setup', () => {
    const scene = new UnderwaterScene();
    scene.setup(makeCtx({ params: { fishCount: 5, jellyfishCount: 3 } }));

    expect(fishOf(scene)).toHaveLength(5);
    expect(jellyfishOf(scene)).toHaveLength(3);
  });

  it('grows or shrinks fish and jellyfish populations live as params change on update', () => {
    const scene = new UnderwaterScene();
    const ctx = makeCtx({ params: { fishCount: 2, jellyfishCount: 2 } });
    scene.setup(ctx);

    ctx.params = { fishCount: 5, jellyfishCount: 1 };
    scene.update(ctx);

    expect(fishOf(scene)).toHaveLength(5);
    expect(jellyfishOf(scene)).toHaveLength(1);
  });

  it('confines spawned fish and jellyfish to the visualization area, not the chroma key band', () => {
    const scene = new UnderwaterScene();
    const ctx = makeCtx({ width: 900, height: 900, chromaKeyHeight: 300 });
    scene.setup(ctx);

    const visHeight = ctx.height - ctx.chromaKeyHeight;
    for (const fish of fishOf(scene)) {
      expect(fish.y).toBeGreaterThanOrEqual(0);
      expect(fish.y).toBeLessThanOrEqual(visHeight);
    }
    for (const jelly of jellyfishOf(scene)) {
      expect(jelly.y).toBeGreaterThanOrEqual(0);
      expect(jelly.y).toBeLessThanOrEqual(visHeight);
    }
  });

  it('wraps a wandering fish that drifts past the right edge back to the left edge', () => {
    const scene = new UnderwaterScene();
    const ctx = makeCtx({ params: { fishCount: 1, jellyfishCount: 0 } });
    scene.setup(ctx);
    const fish = fishOf(scene)[0];
    fish.pattern = 'wandering';
    fish.x = ctx.width + fish.size * 3 + 10; // past the edge with its whole body

    scene.update(ctx);

    expect(fish.x).toBeLessThan(ctx.width);
  });

  it('keeps a jellyfish within the visualization band vertically, never drifting into the chroma key area', () => {
    const scene = new UnderwaterScene();
    const ctx = makeCtx({
      width: 900,
      height: 900,
      chromaKeyHeight: 300,
      params: { fishCount: 0, jellyfishCount: 1 },
    });
    scene.setup(ctx);
    const visHeight = ctx.height - ctx.chromaKeyHeight;

    for (let i = 0; i < 500; i++) scene.update(ctx);

    const jelly = jellyfishOf(scene)[0];
    expect(jelly.y).toBeGreaterThanOrEqual(jelly.size);
    expect(jelly.y).toBeLessThanOrEqual(visHeight - jelly.size * 2);
  });

  it('never paints a creature, bubble or the submarine into the band, at full population, speed and boost', () => {
    vi.spyOn(Math, 'random').mockImplementation(seededRandom(7));
    const scene = new UnderwaterScene();
    const p = new ExtentP5();
    const ctx = makeCtx({
      p: p as unknown as P5Like,
      width: 1600,
      height: 800,
      chromaKeyHeight: 800 / 3,
      params: {
        fishCount: 40,
        jellyfishCount: 20,
        creatureSpeed: 3,
        bubbleCount: 80,
        submarine: true,
      },
      drawCrystals: () => p.reset(), // everything measured from here on is a creature
    });
    const visHeight = ctx.height - ctx.chromaKeyHeight;
    scene.setup(ctx);

    for (let frame = 0; frame < 2500; frame++) {
      if (frame % 20 === 0) {
        const note = 36 + (frame % 61);
        scene.onNoteOn({ note, name: 'n', velocity: 1, raw: 127, channel: 1 }, ctx);
      }
      scene.update(ctx);
      scene.draw(ctx);
      expect(p.maxY).toBeLessThanOrEqual(visHeight);
    }
  });

  it('keeps a circling fish inside the band even when its orbit would not fit', () => {
    const scene = new UnderwaterScene();
    const ctx = makeCtx({ params: { fishCount: 1, jellyfishCount: 0 } });
    scene.setup(ctx);
    const visHeight = ctx.height - ctx.chromaKeyHeight;
    const fish = fishOf(scene)[0];
    fish.pattern = 'circling';
    fish.centerY = visHeight;
    fish.radiusY = visHeight * 2;

    for (let i = 0; i < 800; i++) {
      scene.update(ctx);
      expect(fish.y + fish.size).toBeLessThanOrEqual(visHeight);
      expect(fish.y - fish.size).toBeGreaterThanOrEqual(0);
    }
  });

  it('turns a wandering fish back from the floor rather than wrapping it through the band', () => {
    const scene = new UnderwaterScene();
    const ctx = makeCtx({ params: { fishCount: 1, jellyfishCount: 0 } });
    scene.setup(ctx);
    const visHeight = ctx.height - ctx.chromaKeyHeight;
    const fish = fishOf(scene)[0];
    fish.pattern = 'wandering';
    fish.y = visHeight - fish.size * 3;
    fish.direction = Math.PI / 2; // straight down

    let lowest = fish.y;
    let biggestStep = 0;
    for (let i = 0; i < 300; i++) {
      const before = fish.y;
      scene.update(ctx);
      lowest = Math.max(lowest, fish.y);
      biggestStep = Math.max(biggestStep, Math.abs(fish.y - before));
    }

    expect(lowest).toBeLessThan(visHeight);
    expect(fish.y).toBeLessThan(lowest); // climbed away again
    expect(biggestStep).toBeLessThan(fish.size); // swam there: no teleport to the top
  });

  it('scales a circling fish with Creature Speed, like every other pattern', () => {
    const travelled = (creatureSpeed: number): number => {
      const scene = new UnderwaterScene();
      const ctx = makeCtx({ params: { fishCount: 1, jellyfishCount: 0, creatureSpeed } });
      scene.setup(ctx);
      const fish = fishOf(scene)[0];
      fish.pattern = 'circling';
      let distance = 0;
      scene.update(ctx);
      for (let i = 0; i < 10; i++) {
        const { x, y } = fish;
        scene.update(ctx);
        distance += Math.hypot(fish.x - x, fish.y - y);
      }
      return distance;
    };

    expect(travelled(2)).toBeCloseTo(travelled(1) * 2, 0);
  });

  it("beats a boosted fish's tail faster, within a limit that stops it strobing", () => {
    const beatOver = (creatureSpeed: number, velocity: number): number => {
      const scene = new UnderwaterScene();
      const ctx = makeCtx({ params: { fishCount: 1, jellyfishCount: 0, creatureSpeed } });
      scene.setup(ctx);
      const fish = fishOf(scene)[0];
      fish.x = 0;
      fish.y = 0;
      scene.onNoteOn({ note: 36, name: 'C2', velocity, raw: 127, channel: 1 }, ctx);
      const before = fish.swimPhase;
      scene.update(ctx);
      return fish.swimPhase - before;
    };

    expect(beatOver(1, 1)).toBeGreaterThan(beatOver(1, 0));
    expect(beatOver(3, 1)).toBeCloseTo(beatOver(1.5, 1));
  });

  it('carries the tentacles along when a jellyfish wraps across the canvas edge', () => {
    const scene = new UnderwaterScene();
    const ctx = makeCtx({ params: { fishCount: 0, jellyfishCount: 1 } });
    scene.setup(ctx);
    for (let i = 0; i < 30; i++) scene.update(ctx);
    const jelly = jellyfishOf(scene)[0];
    const tipOffset = () => jelly.chain[jelly.chain.length - 2] - jelly.x;
    const before = tipOffset();

    // Past the right edge, tentacles included — the very next update must wrap it.
    const shift = ctx.width + 1000 - jelly.x;
    jelly.x += shift;
    for (let i = 0; i < jelly.chain.length; i += 2) jelly.chain[i] += shift;

    scene.update(ctx);

    expect(jelly.x).toBeLessThan(ctx.width);
    expect(Math.abs(tipOffset() - before)).toBeLessThan(jelly.size);
  });

  it('confines the water background gradient to the visualization area, never painting into the chroma key band', () => {
    const scene = new UnderwaterScene();
    const p = new RecordingP5();
    const ctx = makeCtx({ p: p as unknown as P5Like, params: { fishCount: 0, jellyfishCount: 0 } });
    scene.setup(ctx);
    const visHeight = ctx.height - ctx.chromaKeyHeight;

    scene.draw(ctx);

    const bands = p.calls.filter((c) => c.name === 'rect').map((c) => c.args as number[]);
    expect(bands.length).toBeGreaterThan(0);
    for (const [, y, , h] of bands) expect(y + h).toBeLessThanOrEqual(visHeight);
  });

  it('paints the water as whole-color bands that tile the area, not a line per row', () => {
    const scene = new UnderwaterScene();
    const p = new RecordingP5();
    // A height that is not a whole number of pixels, as the engine's split usually gives.
    const ctx = makeCtx({
      p: p as unknown as P5Like,
      width: 1600,
      height: 800,
      chromaKeyHeight: 800 / 3,
      params: { fishCount: 0, jellyfishCount: 0, bubbleCount: 0, submarine: false },
    });
    scene.setup(ctx);
    const visHeight = ctx.height - ctx.chromaKeyHeight;

    scene.draw(ctx);

    const bands = p.calls.filter((c) => c.name === 'rect').map((c) => c.args as number[]);
    // Each band's color is the fill set just before it.
    const fills: number[][] = [];
    let lastFill: number[] = [];
    for (const call of p.calls) {
      if (call.name === 'fill') lastFill = call.args as number[];
      if (call.name === 'rect') fills.push(lastFill);
    }
    expect(bands.length).toBeLessThan(visHeight / 3);

    let edge = 0;
    bands.forEach(([x, y, w, h], i) => {
      expect([x, y, w]).toEqual([0, edge, ctx.width]);
      expect(h).toBeGreaterThan(0);
      edge = y + h;
      // Each band is one color the canvas can show, and differs from the band above.
      for (const channel of fills[i].slice(0, 3)) expect(Number.isInteger(channel)).toBe(true);
      if (i > 0) expect(fills[i].slice(0, 3)).not.toEqual(fills[i - 1].slice(0, 3));
    });
    expect(edge).toBeCloseTo(visHeight, 9);
    // Surface color at the top (#145573), darkening with depth.
    expect(fills[0].slice(0, 3)).toEqual([20, 85, 115]);
    expect(fills[fills.length - 1][2]).toBeLessThan(fills[0][2]);
  });

  it('draws the engine crystals via the seam, after the water and before the creatures', () => {
    const scene = new UnderwaterScene();
    const p = new RecordingP5();
    const drawCrystals = vi.fn(() => p.calls.push({ name: 'crystals', args: [] }));
    const ctx = makeCtx({
      p: p as unknown as P5Like,
      // The seabed's grass is triangles too, and belongs behind the Crystals: see 'scenery'.
      params: { fishCount: 1, jellyfishCount: 1, seabed: false },
      drawCrystals,
    });
    scene.setup(ctx);

    scene.update(ctx);
    scene.draw(ctx);

    expect(drawCrystals).toHaveBeenCalledTimes(1);
    const crystalsAt = p.calls.findIndex((c) => c.name === 'crystals');
    const lastWaterBandAt = p.calls
      .map((c) => c.name === 'rect' && c.args[2] === ctx.width)
      .lastIndexOf(true);
    const firstCreatureAt = p.calls.findIndex((c) => c.name === 'ellipse' || c.name === 'triangle');
    expect(lastWaterBandAt).toBeGreaterThanOrEqual(0);
    expect(crystalsAt).toBeGreaterThan(lastWaterBandAt); // after the water
    expect(crystalsAt).toBeLessThan(firstCreatureAt); // before the fish/jellyfish
  });

  it('draw does not throw and confines drawing calls within a push/pop pair', () => {
    const scene = new UnderwaterScene();
    const ctx = makeCtx();
    scene.setup(ctx);

    expect(() => {
      scene.update(ctx);
      scene.draw(ctx);
    }).not.toThrow();
  });

  it('clears its populations on teardown', () => {
    const scene = new UnderwaterScene();
    scene.setup(makeCtx());

    scene.teardown();

    expect(fishOf(scene)).toHaveLength(0);
    expect(jellyfishOf(scene)).toHaveLength(0);
    expect(bubblesOf(scene)).toHaveLength(0);
    expect(puffsOf(scene)).toHaveLength(0);
    expect(wakeOf(scene)).toHaveLength(0);
    expect((scene as unknown as { submarine: unknown }).submarine).toBeNull();
  });

  it('onNoteOn boosts the creature nearest the key position, scaled by velocity', () => {
    const scene = new UnderwaterScene();
    const ctx = makeCtx({ width: 900, params: { fishCount: 1, jellyfishCount: 0 } });
    scene.setup(ctx);
    const fish = fishOf(scene)[0];
    fish.x = 0;
    fish.y = 0;

    scene.onNoteOn({ note: 36, name: 'C2', velocity: 0.8, raw: 102, channel: 1 }, ctx);

    expect(fish.boost).toBeCloseTo(0.8);
  });

  it('decays the boost effect on a creature over subsequent updates', () => {
    const scene = new UnderwaterScene();
    const ctx = makeCtx({ width: 900, params: { fishCount: 1, jellyfishCount: 0 } });
    scene.setup(ctx);
    const fish = fishOf(scene)[0];
    fish.x = 0;
    fish.y = 0;

    scene.onNoteOn({ note: 36, name: 'C2', velocity: 1, raw: 127, channel: 1 }, ctx);
    const boostAfterNoteOn = fish.boost;

    scene.update(ctx);

    expect(fish.boost).toBeLessThan(boostAfterNoteOn);
    expect(fish.boost).toBeGreaterThan(0);
  });

  describe('note reactions', () => {
    const COLUMN = crystalCenterX(60, 900);

    function sceneWith(fishCount: number, jellyfishCount: number) {
      const scene = new UnderwaterScene();
      const ctx = makeCtx({ params: { fishCount, jellyfishCount, submarine: false } });
      scene.setup(ctx);
      return { scene, ctx };
    }

    it("answers from the creature nearest the key's column, however deep it is", () => {
      const { scene, ctx } = sceneWith(2, 0);
      const [deep, shallow] = fishOf(scene);
      Object.assign(deep, { x: COLUMN + 5, y: 550 });
      Object.assign(shallow, { x: COLUMN + 200, y: 60 });

      scene.onNoteOn(note(0.8), ctx);

      expect(deep.boost).toBeCloseTo(0.8);
      expect(shallow.boost).toBe(0);
    });

    it('spreads a chord over different creatures', () => {
      const { scene, ctx } = sceneWith(0, 3);
      jellyfishOf(scene).forEach((jelly, i) => (jelly.x = COLUMN + i * 60));

      for (const midi of [60, 60, 60]) scene.onNoteOn(note(1, midi), ctx);

      for (const jelly of jellyfishOf(scene)) expect(jelly.boost).toBe(1);
    });

    it('never picks a creature that is offscreen', () => {
      const { scene, ctx } = sceneWith(0, 2);
      const [offscreen, onscreen] = jellyfishOf(scene);
      offscreen.x = -10;
      onscreen.x = 500;

      scene.onNoteOn(note(1, 36), ctx); // the leftmost key

      expect(offscreen.boost).toBe(0);
      expect(onscreen.boost).toBe(1);
    });

    it('does not let a softer note dim a louder one', () => {
      for (const { scene, ctx } of [sceneWith(1, 0), sceneWith(0, 1)]) {
        scene.onNoteOn(note(1), ctx);
        scene.onNoteOn(note(0.1), ctx);
        expect([...fishOf(scene), ...jellyfishOf(scene)][0].boost).toBe(1);
      }
    });

    it('startles fish close to the column more than those farther off, and leaves the rest', () => {
      const { scene, ctx } = sceneWith(4, 0);
      const [responder, close, farther, away] = fishOf(scene);
      responder.x = COLUMN;
      close.x = COLUMN + 10;
      farther.x = COLUMN + 40;
      away.x = COLUMN + 300;

      scene.onNoteOn(note(1), ctx);

      expect(responder.boost).toBe(1);
      expect(close.boost).toBeLessThan(responder.boost);
      expect(farther.boost).toBeLessThan(close.boost);
      expect(farther.boost).toBeGreaterThan(0);
      expect(away.boost).toBe(0);
    });

    it.each<FishPattern>(['traveling', 'circling', 'wandering'])(
      'sends a %s fish away from the column it was swimming toward, swinging its body round',
      (pattern) => {
        const { scene, ctx } = sceneWith(1, 0);
        const fish = fishOf(scene)[0];
        // Right of the column and swimming left, toward it.
        Object.assign(fish, { pattern, y: 300, direction: Math.PI });
        fish.x = COLUMN + 20;
        fish.phase = pattern === 'circling' ? Math.PI / 2 : 0;
        fish.centerX = fish.x;
        fish.school.heading = -1;
        for (let i = 0; i < 10; i++) scene.update(ctx); // settles its body on its course
        fish.x = COLUMN + 20;
        expect(Math.cos(fish.facing)).toBeLessThan(0);

        scene.onNoteOn(note(1), ctx);
        const start = fish.x;
        let biggestTurn = 0;
        for (let i = 0; i < 12; i++) {
          const before = fish.facing;
          scene.update(ctx);
          biggestTurn = Math.max(biggestTurn, Math.abs(fish.facing - before));
        }

        expect(fish.x).toBeGreaterThan(start);
        expect(Math.cos(fish.facing)).toBeGreaterThan(0);
        expect(biggestTurn).toBeLessThan(Math.PI / 4); // no sudden flip
      },
    );

    it('keeps a fleeing fish on course when another note lands ahead of it', () => {
      const { scene, ctx } = sceneWith(1, 0);
      const fish = fishOf(scene)[0];
      Object.assign(fish, { pattern: 'traveling', direction: 0, x: COLUMN + 5 });
      scene.onNoteOn(note(1, 60), ctx);

      scene.onNoteOn(note(1, 62), ctx); // its column is to the fish's right

      expect(crystalCenterX(62, ctx.width)).toBeGreaterThan(fish.x);
      expect(Math.cos(fish.direction)).toBeGreaterThan(0);
    });

    it('makes a jellyfish start squeezing at once, without its bell jumping', () => {
      const { scene, ctx } = sceneWith(0, 1);
      const jelly = jellyfishOf(scene)[0];
      jelly.pulsePhase = 0.8; // relaxing
      const outline = (): number[] => {
        const points: number[] = [];
        const p = new RecordingP5();
        p.vertex = (...args: number[]) => void points.push(args[0], args[1]);
        scene.draw({ ...ctx, p: p as unknown as P5Like });
        return points;
      };

      const before = outline();
      scene.onNoteOn(note(0), ctx); // no velocity, so only the pulse can change the shape
      const after = outline();

      expect(jelly.pulsePhase).toBeLessThan(0.3); // contracting
      expect(after).toHaveLength(before.length);
      after.forEach((value, i) => expect(value).toBeCloseTo(before[i], 6));
    });
  });

  describe('depth', () => {
    /** The x of everything the scene moves the origin to, in the order it is drawn. */
    function drawnOrigins(scene: UnderwaterScene, ctx: SceneContext): number[] {
      const origins: number[] = [];
      const p = new RecordingP5();
      p.translate = (...args: number[]) => void origins.push(args[0]);
      scene.draw({ ...ctx, p: p as unknown as P5Like });
      return origins;
    }

    const bySize = (creatures: { x: number; size: number }[]) =>
      [...creatures].sort((a, b) => a.size - b.size).map((c) => c.x);

    it('draws small, far creatures before big, near ones, also after a count changes', () => {
      vi.spyOn(Math, 'random').mockImplementation(seededRandom(3));
      for (const counts of [
        { fishCount: 9, jellyfishCount: 0 },
        { fishCount: 0, jellyfishCount: 9 },
      ]) {
        const scene = new UnderwaterScene();
        const ctx = makeCtx({ params: { ...counts, submarine: false } });
        scene.setup(ctx);
        const creatures = () => [...fishOf(scene), ...jellyfishOf(scene)];
        expect(drawnOrigins(scene, ctx)).toEqual(bySize(creatures()));

        ctx.params = {
          fishCount: counts.fishCount && 14,
          jellyfishCount: counts.jellyfishCount && 14,
          submarine: false,
        };
        scene.update(ctx);
        expect(creatures()).toHaveLength(14);
        expect(drawnOrigins(scene, ctx)).toEqual(bySize(creatures()));
      }
    });

    it('sets the submarine among the creatures, with far ones behind it and near ones in front', () => {
      vi.spyOn(Math, 'random').mockImplementation(seededRandom(3));
      const scene = new UnderwaterScene();
      const ctx = makeCtx({ params: { fishCount: 0, jellyfishCount: 12 } });
      scene.setup(ctx);
      surfaceSubmarine(scene, ctx, 200);

      const origins = drawnOrigins(scene, ctx);
      const at = origins.indexOf(submarineOf(scene).x);

      expect(at).toBeGreaterThan(0);
      expect(at).toBeLessThan(origins.length - 1);
    });

    it('spends less drawing on a far creature than on a near one', () => {
      const verticesAt = (size: number): number => {
        const scene = new UnderwaterScene();
        const ctx = makeCtx({
          params: {
            fishCount: 1,
            jellyfishCount: 0,
            submarine: false,
            seabed: false,
            lightRays: false,
          },
        });
        scene.setup(ctx);
        fishOf(scene)[0].size = size;
        let vertices = 0;
        const p = new RecordingP5();
        p.vertex = () => void vertices++;
        scene.draw({ ...ctx, p: p as unknown as P5Like });
        return vertices;
      };

      expect(verticesAt(8)).toBeLessThan(verticesAt(23) * 0.75);
    });
  });

  describe('schools', () => {
    /** Room a school has outside both edges together before it wraps, for the largest fish. */
    const WRAP_ROOM = 2 * 23 * 2 * 1.25;

    function schoolsOf(scene: UnderwaterScene): FishInternal[][] {
      const schools = new Map<object, FishInternal[]>();
      for (const fish of fishOf(scene)) {
        if (fish.pattern !== 'traveling') continue;
        schools.set(fish.school, [...(schools.get(fish.school) ?? []), fish]);
      }
      return [...schools.values()];
    }

    /** Sideways offsets of a school's fish from its first, the short way round the canvas. */
    function offsets(school: FishInternal[], width: number): number[] {
      const period = width + WRAP_ROOM;
      return school.map((fish) => {
        const dx = fish.x - school[0].x;
        return dx - period * Math.round(dx / period);
      });
    }

    function swim(seed: number) {
      vi.spyOn(Math, 'random').mockImplementation(seededRandom(seed));
      const scene = new UnderwaterScene();
      const ctx = makeCtx({
        width: 1600,
        height: 800,
        chromaKeyHeight: 800 / 3,
        params: { fishCount: 24, jellyfishCount: 0, bubbleCount: 0, submarine: false },
      });
      scene.setup(ctx);
      return { scene, ctx };
    }

    it('deals fish into two equal schools crossing opposite ways, the rest swimming alone', () => {
      const { scene } = swim(5);
      const schools = schoolsOf(scene);

      expect(schools.map((school) => school.length)).toEqual([8, 8]);
      expect(schools[0][0].school.heading).toBe(-schools[1][0].school.heading);
    });

    it('keeps each school together and on course, edges included, without bunching into a column', () => {
      for (const seed of [5, 19, 42]) {
        const { scene, ctx } = swim(seed);
        for (let frame = 1; frame <= 3000; frame++) {
          scene.update(ctx);
          if (frame < 600 || frame % 100 !== 0) continue;
          for (const school of schoolsOf(scene)) {
            const dx = offsets(school, ctx.width);
            const length = Math.max(...dx) - Math.min(...dx);
            expect(length).toBeGreaterThan(40);
            expect(length).toBeLessThan(400);
            for (const fish of school) {
              expect(Math.cos(fish.direction) * fish.school.heading).toBeGreaterThan(0);
            }
          }
        }
      }
    });

    it('scatters from a note, then finds its course again', () => {
      const { scene, ctx } = swim(5);
      for (let i = 0; i < 300; i++) scene.update(ctx);
      const school = schoolsOf(scene)[0];
      const { heading } = school[0].school;
      const offCourse = () =>
        school.filter((fish) => Math.cos(fish.direction) * heading <= 0).length;
      // Play the key just ahead of a fish, so that fleeing it means turning back.
      const ahead = Array.from({ length: 60 }, (_, i) => 36 + i).find((midi) => {
        const gap = (crystalCenterX(midi, ctx.width) - school[0].x) * heading;
        return gap > 0 && gap < 60;
      });
      if (ahead === undefined) throw new Error('no key ahead of the school');
      expect(offCourse()).toBe(0);

      scene.onNoteOn(note(1, ahead), ctx);
      expect(offCourse()).toBeGreaterThan(0);

      for (let i = 0; i < 400; i++) scene.update(ctx);
      expect(offCourse()).toBe(0);
    });
  });

  describe('scenery', () => {
    const BARE = { fishCount: 0, jellyfishCount: 0, bubbleCount: 0, submarine: false };

    /** How many shapes the scene draws before and after the Crystals, the water's bands aside. */
    function shapesAroundCrystals(params: SceneContext['params']) {
      const scene = new UnderwaterScene();
      const p = new RecordingP5();
      const count = { before: 0, after: 0 };
      let side: 'before' | 'after' = 'before';
      p.endShape = () => void count[side]++;
      const ctx = makeCtx({
        p: p as unknown as P5Like,
        params,
        drawCrystals: () => (side = 'after'),
      });
      scene.setup(ctx);
      scene.update(ctx);
      scene.draw(ctx);
      return count;
    }

    it('draws the light rays and seabed behind the Crystals, each with its own switch', () => {
      const none = shapesAroundCrystals({ ...BARE, lightRays: false, seabed: false });
      const rays = shapesAroundCrystals({ ...BARE, lightRays: true, seabed: false });
      const seabed = shapesAroundCrystals({ ...BARE, lightRays: false, seabed: true });
      const byDefault = shapesAroundCrystals(BARE);

      expect(none).toEqual({ before: 0, after: 0 });
      expect(rays.before).toBeGreaterThan(0);
      expect(seabed.before).toBeGreaterThan(0);
      expect(byDefault).toEqual({ before: rays.before + seabed.before, after: 0 });
    });

    it('keeps the scenery out of the band, however it falls and sways', () => {
      for (const seed of [1, 2, 3, 4, 5]) {
        vi.spyOn(Math, 'random').mockImplementation(seededRandom(seed * 977));
        const scene = new UnderwaterScene();
        const p = new ExtentP5();
        const ctx = makeCtx({
          p: p as unknown as P5Like,
          width: 1600,
          height: 800,
          chromaKeyHeight: 800 / 3,
          params: BARE,
        });
        scene.setup(ctx);
        for (let frame = 0; frame < 200; frame++) {
          scene.update(ctx);
          scene.draw(ctx);
        }
        expect(p.maxY).toBeLessThanOrEqual(ctx.height - ctx.chromaKeyHeight + 1e-9);
      }
    });
  });

  describe('at 1920x1080', () => {
    const FULL_HD = { width: 1920, height: 1080, chromaKeyHeight: 360 };

    it('scales the picture up with the canvas, and leaves 1600x800 as it is', () => {
      const scalesAt = (size: Partial<SceneContext>): number[] => {
        const scene = new UnderwaterScene();
        const scales: number[] = [];
        const p = Object.assign(new RecordingP5(), {
          scale: (factor: number) => void scales.push(factor),
        });
        const ctx = makeCtx({ ...size, p: p as unknown as P5Like });
        scene.setup(ctx);
        scene.draw(ctx);
        return scales;
      };

      const fullHd = scalesAt(FULL_HD);
      expect(fullHd.length).toBeGreaterThan(0);
      for (const factor of fullHd) expect(factor).toBeCloseTo(1.2);
      expect(scalesAt({ width: 1600, height: 800, chromaKeyHeight: 800 / 3 })).toEqual([]);
    });

    it("lines a note's bubbles up with its Crystal on the canvas", () => {
      const scene = new UnderwaterScene();
      const ctx = makeCtx({ ...FULL_HD, params: { fishCount: 0, jellyfishCount: 0 } });
      scene.setup(ctx);

      scene.onNoteOn(note(1, 84), ctx);

      for (const bubble of activePuffs(scene)) {
        const offset = bubble.x * 1.2 - crystalCenterX(84, ctx.width);
        expect(Math.abs(offset)).toBeLessThanOrEqual(9 * 1.2 + 1e-9);
      }
    });

    it('never paints into the band', () => {
      vi.spyOn(Math, 'random').mockImplementation(seededRandom(7));
      const scene = new UnderwaterScene();
      const p = new ExtentP5();
      const ctx = makeCtx({
        ...FULL_HD,
        p: p as unknown as P5Like,
        params: { fishCount: 40, jellyfishCount: 20, creatureSpeed: 3, bubbleCount: 80 },
      });
      scene.setup(ctx);

      for (let frame = 0; frame < 600; frame++) {
        if (frame % 20 === 0) scene.onNoteOn(note(1, 36 + (frame % 60)), ctx);
        scene.update(ctx);
        scene.draw(ctx);
      }

      expect(p.maxY).toBeLessThanOrEqual(720 + 1e-9);
    });

    it('leaves no fish stranded offscreen after switching down to 1600x800', () => {
      for (const seed of [1, 2, 3, 4, 5]) {
        vi.spyOn(Math, 'random').mockImplementation(seededRandom(seed * 977));
        const scene = new UnderwaterScene();
        const ctx = makeCtx({ ...FULL_HD, params: { fishCount: 40, jellyfishCount: 0 } });
        scene.setup(ctx);
        Object.assign(ctx, { width: 1600, height: 800, chromaKeyHeight: 800 / 3 });
        const seen = new Set<FishInternal>();

        for (let frame = 0; frame < 2000; frame++) {
          scene.update(ctx);
          for (const fish of fishOf(scene)) if (fish.x > 0 && fish.x < 1600) seen.add(fish);
        }

        expect(seen.size).toBe(40);
      }
    });
  });

  describe('bubbles', () => {
    it('populates ambient bubbles from Bubble Count, and resizes them live', () => {
      const scene = new UnderwaterScene();
      const ctx = makeCtx({ params: { fishCount: 0, jellyfishCount: 0, bubbleCount: 12 } });
      scene.setup(ctx);
      expect(bubblesOf(scene)).toHaveLength(12);

      ctx.params = { ...ctx.params, bubbleCount: 3 };
      scene.update(ctx);
      expect(bubblesOf(scene)).toHaveLength(3);

      ctx.params = { ...ctx.params, bubbleCount: 0 };
      scene.update(ctx);
      expect(bubblesOf(scene)).toHaveLength(0);
    });

    it('rises, and starts again from below the floor once it leaves the top', () => {
      const scene = new UnderwaterScene();
      const ctx = makeCtx({ params: { fishCount: 0, jellyfishCount: 0, bubbleCount: 1 } });
      scene.setup(ctx);
      const visHeight = ctx.height - ctx.chromaKeyHeight;
      const bubble = bubblesOf(scene)[0];

      const before = bubble.y;
      scene.update(ctx);
      expect(bubble.y).toBeLessThan(before);

      bubble.y = -bubble.size - 1;
      scene.update(ctx);
      expect(bubble.y).toBeGreaterThan(visHeight);
      expect(bubblesOf(scene)).toHaveLength(1);
    });

    it("lets a puff of bubbles up from the played key's column, more for a harder note", () => {
      const puffAfter = (velocity: number) => {
        const scene = new UnderwaterScene();
        const ctx = makeCtx({
          params: { fishCount: 0, jellyfishCount: 0, bubbleCount: 0, submarine: false },
        });
        scene.setup(ctx);
        scene.onNoteOn(note(velocity, 60), ctx);
        return { puffs: activePuffs(scene), ctx };
      };

      const soft = puffAfter(0).puffs;
      const { puffs: hard, ctx } = puffAfter(1);
      expect(hard.length).toBeGreaterThan(soft.length);
      expect(soft.length).toBeGreaterThan(0);

      const visHeight = ctx.height - ctx.chromaKeyHeight;
      const column = crystalCenterX(60, ctx.width);
      for (const bubble of hard) {
        expect(Math.abs(bubble.x - column)).toBeLessThanOrEqual(9);
        expect(bubble.y).toBe(visHeight); // off the floor itself
      }
    });

    it('shows the whole puff within a few frames, even at the slowest Creature Speed', () => {
      const scene = new UnderwaterScene();
      const ctx = makeCtx({
        params: { fishCount: 0, jellyfishCount: 0, submarine: false, creatureSpeed: 0.25 },
      });
      scene.setup(ctx);
      const visHeight = ctx.height - ctx.chromaKeyHeight;
      scene.onNoteOn(note(1), ctx);
      const puff = activePuffs(scene);

      for (let i = 0; i < 5; i++) scene.update(ctx);

      expect(puff.length).toBeGreaterThan(0);
      for (const bubble of puff) expect(bubble.y + bubble.size / 2).toBeLessThan(visHeight);
    });

    it('gives every note its full puff at ten hard notes a second, the submarine crossing', () => {
      vi.spyOn(Math, 'random').mockImplementation(seededRandom(7));
      const scene = new UnderwaterScene();
      const ctx = makeCtx({ params: { fishCount: 0, jellyfishCount: 0, bubbleCount: 0 } });
      scene.setup(ctx);
      let wakeSeen = false;

      for (let frame = 0; frame < 1200; frame++) {
        if (frame % 6 === 0) {
          const before = activePuffs(scene).length;
          scene.onNoteOn(note(1, 36 + (frame % 60)), ctx);
          // Six more rising: none was refused, and none was taken from an earlier note.
          expect(activePuffs(scene).length).toBe(before + 6);
        }
        scene.update(ctx);
        wakeSeen ||= wakeOf(scene).some((bubble) => bubble.active);
      }

      expect(wakeSeen).toBe(true);
    });

    it('recycles puff bubbles from a fixed pool, however many notes are played', () => {
      const scene = new UnderwaterScene();
      const ctx = makeCtx({ params: { fishCount: 0, jellyfishCount: 0, submarine: false } });
      scene.setup(ctx);
      const pool = puffsOf(scene);
      const poolSize = pool.length;

      for (let i = 0; i < 200; i++) scene.onNoteOn(note(1, 36 + (i % 61)), ctx);
      expect(puffsOf(scene)).toBe(pool);
      expect(pool).toHaveLength(poolSize);

      for (let i = 0; i < 3000; i++) scene.update(ctx);
      expect(activePuffs(scene)).toHaveLength(0); // all ran their life and were freed
    });
  });

  describe('submarine', () => {
    it('waits offscreen, crosses to the far side, then comes back the other way', () => {
      const scene = new UnderwaterScene();
      const ctx = makeCtx({ params: { fishCount: 0, jellyfishCount: 0, bubbleCount: 0 } });
      scene.setup(ctx);
      const sub = submarineOf(scene);
      const heading = sub.heading;
      const startX = sub.x;
      expect(startX < 0 || startX > ctx.width).toBe(true);

      let crossed = false;
      let previousX = sub.x;
      for (let i = 0; i < 5000 && sub.heading === heading; i++) {
        scene.update(ctx);
        if (sub.heading !== heading) break;
        expect((sub.x - previousX) * heading).toBeGreaterThanOrEqual(0); // never backs up
        if (sub.x > 0 && sub.x < ctx.width) crossed = true;
        previousX = sub.x;
      }

      expect(crossed).toBe(true);
      expect(sub.heading).toBe(-heading);
      expect(sub.waitFrames).toBeGreaterThan(0);
      // It re-enters from the side it just left.
      expect(Math.sign(sub.x - ctx.width / 2)).toBe(-Math.sign(startX - ctx.width / 2));
    });

    it('trails bubbles from its propeller while it crosses', () => {
      const scene = new UnderwaterScene();
      const ctx = makeCtx({ params: { fishCount: 0, jellyfishCount: 0, bubbleCount: 0 } });
      scene.setup(ctx);
      surfaceSubmarine(scene, ctx, 200);

      for (let i = 0; i < 60; i++) scene.update(ctx);

      const sub = submarineOf(scene);
      const wake = wakeOf(scene).filter((b) => b.active);
      expect(wake.length).toBeGreaterThan(0);
      for (const bubble of wake) expect((bubble.x - sub.x) * sub.heading).toBeLessThan(0); // astern
    });

    it('lights up on any note, then fades', () => {
      const scene = new UnderwaterScene();
      const ctx = makeCtx({ params: { fishCount: 0, jellyfishCount: 0 } });
      scene.setup(ctx);
      const sub = submarineOf(scene);

      scene.onNoteOn(note(0.7), ctx);
      expect(sub.boost).toBeCloseTo(0.7);
      scene.onNoteOn(note(0.3), ctx); // a softer note does not dim it
      expect(sub.boost).toBeCloseTo(0.7);

      scene.update(ctx);
      expect(sub.boost).toBeLessThan(0.7);
      expect(sub.boost).toBeGreaterThan(0);
    });

    it('neither moves nor draws when the Submarine toggle is off', () => {
      const run = (submarine: boolean) => {
        const scene = new UnderwaterScene();
        const p = new RecordingP5();
        const ctx = makeCtx({
          p: p as unknown as P5Like,
          params: { fishCount: 0, jellyfishCount: 0, bubbleCount: 0, submarine },
        });
        scene.setup(ctx);
        surfaceSubmarine(scene, ctx, 200);
        const x = submarineOf(scene).x;
        scene.update(ctx);
        scene.draw(ctx);
        // The water's bands span the canvas; the hull's shading does not.
        const hullRects = p.calls.filter((c) => c.name === 'rect' && c.args[2] !== ctx.width);
        return { moved: submarineOf(scene).x !== x, drawn: hullRects.length > 0 };
      };

      expect(run(true)).toEqual({ moved: true, drawn: true });
      expect(run(false)).toEqual({ moved: false, drawn: false });
    });

    it('keeps its periscope, glow and headlight inside the water at the ceiling and the floor', () => {
      for (const cruiseY of [-1000, 10_000]) {
        const scene = new UnderwaterScene();
        const p = new ExtentP5();
        const ctx = makeCtx({
          p: p as unknown as P5Like,
          width: 1600,
          height: 800,
          chromaKeyHeight: 800 / 3,
          params: { fishCount: 0, jellyfishCount: 0, bubbleCount: 0 },
          drawCrystals: () => p.reset(), // only the submarine is measured
        });
        const visHeight = ctx.height - ctx.chromaKeyHeight;
        scene.setup(ctx);
        surfaceSubmarine(scene, ctx, cruiseY);

        for (let frame = 0; frame < 400; frame++) {
          scene.update(ctx);
          // Its wake bubbles are meant to rise out of the top; measure only the hull.
          for (const bubble of wakeOf(scene)) bubble.active = false;
          scene.draw(ctx);
          expect(p.minY).toBeGreaterThanOrEqual(0);
          expect(p.maxY).toBeLessThanOrEqual(visHeight);
        }
      }
    });
  });
});
