import type { NoteEvent, ParamSpec, Scene, SceneContext } from '@/engine/scene';
import type { P5Like } from '@/engine/types';
import { crystalCenterX } from '@/engine/crystals';

type FishPattern = 'traveling' | 'circling' | 'wandering';
type RgbColor = readonly [number, number, number];

/** The visualization area a Scene's elements move and wrap within — never the Chroma Key band. */
interface Bounds {
  width: number;
  visHeight: number;
}

/** The canvas the scene is laid out for; see sceneScale. */
const REFERENCE_WIDTH = 1600;
const REFERENCE_HEIGHT = 800;

const DEFAULT_FISH_COUNT = 20;
const DEFAULT_JELLYFISH_COUNT = 10;
const DEFAULT_CREATURE_SPEED = 1;
const DEFAULT_WATER_COLOR = '#145573';
/** Alpha of the water gradient; see drawWaterBackground. */
const WATER_OPACITY = 191;

const PI = Math.PI;
const TWO_PI = Math.PI * 2;

const FISH_COLORS: Record<FishPattern, RgbColor> = {
  traveling: [50, 190, 210],
  circling: [50, 120, 220],
  wandering: [60, 200, 150],
};
/**
 * What each fish does, dealt out in turn by its place in the population, so whatever the
 * Fish Count two thirds swim in equal schools and the rest circle or wander alone.
 */
const FISH_ROLES: { pattern: FishPattern; school: number }[] = [
  { pattern: 'traveling', school: 0 },
  { pattern: 'traveling', school: 1 },
  { pattern: 'circling', school: 0 },
  { pattern: 'traveling', school: 0 },
  { pattern: 'traveling', school: 1 },
  { pattern: 'wandering', school: 0 },
];

const JELLYFISH_COLORS: RgbColor[] = [
  [130, 200, 235],
  [215, 135, 225],
  [130, 225, 190],
];

/** Extra pace at full boost; it follows the boost squared, so a dart is over before the glow. */
const FISH_DART_SPEED_SCALE = 4;
/** Fastest a fish swings its body round to a new heading, radians per frame. */
const FISH_TURN_RATE = 0.45;
/** How far either side of a key's column its note startles fish, as a share of the width. */
const FISH_STARTLE_REACH = 0.07;
/** Boost of a startled fish right at the column, as a share of the note's velocity. */
const FISH_STARTLE_STRENGTH = 0.7;
/** A fish boosted beyond this is already fleeing, so another note does not turn it again. */
const FISH_FLEEING_BOOST = 0.3;
const FISH_BOOST_SIZE_SCALE = 0.25;
/** How far a fish's outline reaches from its centre at any heading, in fish sizes, before boost. */
const FISH_REACH = 2;
/** Band above the floor and below the ceiling in which a wandering fish starts turning back, px. */
const FISH_WALL_ZONE = 70;
/** Steepest a wandering fish pitches when turning back from a wall, radians. */
const FISH_WALL_PITCH = 0.9;
const FISH_WALL_TURN = 0.05;
/** Per-frame easing of a wandering fish's pitch back toward level: fish do not swim vertically. */
const FISH_LEVELING = 0.008;

const FISH_MIN_SIZE = 8;
const FISH_MAX_SIZE = 23;
/** Below this nearness a creature is too small to show its fine detail, so none is drawn. */
const DETAIL_NEARNESS = 0.35;
/** How much of the water's color the farthest creature takes on. */
const FAR_HAZE = 0.4;

/** Size of the fish in each school: one near, one far off. */
const SCHOOL_SIZES = [15.5, 10.5];
const SCHOOL_SIZE_VARIANCE = 1.5;
const SCHOOL_SPREAD_X = 130;
const SCHOOL_SPREAD_Y = 45;
/** Closest two fish in a school come before steering apart, in fish sizes. */
const SCHOOL_SPACING = 3.2;
/** Distance from the school's centre at which its pull on a fish is full, px. */
const SCHOOL_PULL_RANGE = 110;
const SCHOOL_LENGTH = 85;
const SCHOOL_TURN = 0.04;
/** Steepest a school climbs or dives as it roams, as a slope. */
const SCHOOL_SLOPE = 0.22;

/** Fastest a fish's pace can drive its tail, so a boosted fast fish doesn't strobe. */
const FISH_MAX_BEAT_PACE = 3;
const FISH_HALF_LENGTH = 0.85; // in fish sizes
const FISH_TAIL_LENGTH = 0.8; // in fish sizes
const FISH_TAIL_SPREAD = 0.55; // in fish sizes
const FISH_WAG = 0.2; // in fish sizes, at the tail end of the body
const FISH_BODY_SEGMENTS = 12;
const FISH_GLOW = [3.2, 2.6, 2.1];
const FISH_TAIL_RAYS = [-0.75, -0.3, 0.3, 0.75];
// Body points the dorsal and anal fins run along, nose = 0.
const FISH_DORSAL = { from: 3, to: 9, height: 0.7 };
const FISH_ANAL = { from: 7, to: 10, height: 0.45 };

// Body half-depth from nose to the narrow base of the tail: a blunt head, deepest
// at the shoulder, then a long taper.
const FISH_PROFILE = Array.from({ length: FISH_BODY_SEGMENTS + 1 }, (_, i) => {
  const t = i / FISH_BODY_SEGMENTS;
  return Math.max(Math.pow(Math.sin(PI * Math.pow(t, 0.62)), 0.8), 0.14 * t);
});
// The swimming bend of the fish being drawn, reused so drawing allocates nothing.
const fishSpine = new Float32Array(FISH_BODY_SEGMENTS + 1);

const JELLYFISH_MIN_SIZE = 14;
const JELLYFISH_MAX_SIZE = 40;
const JELLYFISH_BOOST_PULSE_SCALE = 3;
const JELLYFISH_BOOST_SIZE_SCALE = 0.2;
const JELLYFISH_BOOST_THRUST_SCALE = 3;
/** Share of a pulse spent contracting: a quick squeeze, then a long, slow relaxation. */
const JELLYFISH_CONTRACTION_SHARE = 0.3;
const JELLYFISH_DRAG = 0.97;
const JELLYFISH_SINK = 0.006;
/** Distance above its target depth at which a jellyfish has fully rolled over to sink, px. */
const JELLYFISH_SINK_ZONE = 80;
const JELLYFISH_ROLL = 1.1;
const JELLYFISH_ROLL_EASING = 0.012;

const TENTACLE_LENGTH = 4.2; // in bell radii
const TENTACLE_POINTS = 8;
const TENTACLE_HANG = 0.4;
const TENTACLE_SWAY = 0.45;
const ARM_COUNT = 4;
const ARM_LENGTH = 2.2; // in bell radii
const ARM_POINTS = 8;
const ARM_FRILL = 0.11; // in bell radii
const ARM_SPREAD = 0.34; // anchor half-width, in bell radii

const JELLYFISH_GLOW = [3.4, 3, 2.6, 2.2, 1.9];

const BELL_SEGMENTS = 18;
const BELL_MARGIN_SEGMENTS = 16;
const BELL_MARGIN_ARCH = 0.2;
const BELL_SCALLOP = 0.05;
const BELL_SCALLOPS = 8;
const RADIAL_CANALS = [-0.8, -0.48, -0.16, 0.16, 0.48, 0.8];
const RADIAL_CANAL_SEGMENTS = 4;
const GONADS = [-0.45, -0.15, 0.15, 0.45];

// Unit dome from the right margin over the apex to the left, shared by every bell layer.
const DOME_COS = Array.from({ length: BELL_SEGMENTS + 1 }, (_, i) =>
  Math.cos((PI * i) / BELL_SEGMENTS),
);
const DOME_SIN = Array.from({ length: BELL_SEGMENTS + 1 }, (_, i) =>
  Math.sin((PI * i) / BELL_SEGMENTS),
);
const DOME_LIFT = DOME_SIN.map((s) => Math.pow(s, 0.85));

const BOOST_DECAY = 0.97;
/** How far a full boost carries a creature's color toward white. */
const BOOST_WHITEN = 0.4;
/** How much farther away, in canvas widths, a fully boosted creature counts as: notes spread out. */
const BOOST_SPREAD = 0.15;
const WHITE: RgbColor = [255, 255, 255];

const DEFAULT_BUBBLE_COUNT = 30;
const BUBBLE_MIN_SIZE = 2;
const BUBBLE_MAX_SIZE = 6;
/**
 * Pooled bubbles, so playing allocates nothing. Puffs and the wake have a pool each, so
 * the submarine never uses up a note's bubbles. Puffs live PUFF_MAX_LIFE at most, which
 * lets this many cover ten hard notes a second; past that, a note takes over the oldest.
 */
const PUFF_POOL_SIZE = 270;
const WAKE_POOL_SIZE = 100;
const PUFF_MIN_BUBBLES = 2;
const PUFF_MAX_BUBBLES = 6;
/** Frames a puff bubble rises before it is gone, shrinking away over the last of them. */
const PUFF_MIN_LIFE = 200;
const PUFF_MAX_LIFE = 260;
const PUFF_SHRINK_FRAMES = 30;
/** Puffs rise this much faster than ambient bubbles, after a burst off the floor. */
const PUFF_RISE_SCALE = 1.6;
const PUFF_MIN_KICK = 1.5; // px per frame
const PUFF_MAX_KICK = 5; // px per frame
const PUFF_KICK_DECAY = 0.94;
const PUFF_SPREAD = 9; // px either side of the Crystal's centre

const SUB_LENGTH = 150;
const SUB_HEIGHT = 40;
const SUB_BOB = 5;
const SUB_MIN_SPEED = 0.7;
const SUB_MAX_SPEED = 1.1;
/** Frames before the first crossing, and the pause offscreen between crossings. */
const SUB_FIRST_WAIT = 60;
const SUB_MIN_WAIT = 300;
const SUB_MAX_WAIT = 720;
/** A softened yellow, hazed toward the water so the submarine sits in it rather than on it. */
const SUB_COLOR: RgbColor = [232, 186, 76];
const SUB_HAZE = 0.15;
/** The warm light behind its portholes, the one warm color in the water. */
const SUB_LIGHT: RgbColor = [255, 196, 110];
const SUB_GLOW = [1.5, 1.25];
const SUB_PORTHOLES = [-0.2, 0.02, 0.24]; // along the hull, in lengths from centre
const SUB_BEAM_REACH = 1.5; // in lengths
/** Half the beam's height at its far end, in hull heights; stays within submarineReachBelow. */
const SUB_BEAM_FLARE = 1.1;
const SUB_BEAM_SLICES = 10;
const SUB_BEAM_SPREADS = [1, 0.6, 0.3]; // nested cones, so its edges are soft too
/** Where it cruises among the creatures: farther ones pass behind it, nearer ones in front. */
const SUB_NEARNESS = 0.25;
const SUB_NOSE_SEGMENTS = 10;

const RAY_COUNT = 5;
const RAY_SLICES = 10;
const RAY_SPREADS = [1, 0.66, 0.33]; // nested shafts, brightest down the middle
const RAY_ALPHA = 11;
const RAY_COLOR: RgbColor = [170, 225, 235];
/** How far a ray leans sideways over its whole length, as a share of the area's height. */
const RAY_LEAN = 0.42;

const DUNE_SEGMENTS = 32;
const KELP_COUNT = 11;
const KELP_SEGMENTS = 8;
const GRASS_TUFTS = 12;
const GRASS_BLADES = 5;
const ROCK_COUNT = 5;
const ROCK_POINTS = 9;
const SAND_COLOR: RgbColor = [150, 140, 110];
const KELP_COLOR: RgbColor = [40, 120, 80];

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/**
 * Canvas pixels per scene unit. Everything is sized and moved in scene units, pixels at
 * 1600x800, so a bigger canvas shows the same picture larger rather than smaller creatures.
 */
function sceneScale(ctx: SceneContext): number {
  return Math.max(1, Math.min(ctx.width / REFERENCE_WIDTH, ctx.height / REFERENCE_HEIGHT));
}

/** The visualization area, in scene units. */
function boundsOf(ctx: SceneContext): Bounds {
  const scale = sceneScale(ctx);
  return { width: ctx.width / scale, visHeight: (ctx.height - ctx.chromaKeyHeight) / scale };
}

/** Runs `draw` with the canvas scaled to scene units. */
function inSceneUnits(p: P5Like, scale: number, draw: () => void): void {
  p.push();
  if (scale !== 1) p.scale(scale);
  draw();
  p.pop();
}

/** How near a creature of this size reads, 0 the farthest to 1 the nearest: smaller is farther. */
function nearnessOf(size: number, min: number, max: number): number {
  return Math.min(Math.max((size - min) / (max - min), 0), 1);
}

/** A size between the two, small ones more common: most of the water is far away. */
function randomSize(min: number, max: number): number {
  return min + (max - min) * Math.pow(Math.random(), 1.4);
}

/**
 * How far a creature is from a key's column, whatever its depth. One already boosted
 * counts as farther, so a chord reaches several creatures; one offscreen never answers.
 */
function distanceFromColumn(
  creature: { x: number; boost: number },
  x: number,
  width: number,
): number {
  if (creature.x < 0 || creature.x > width) return Infinity;
  return Math.abs(creature.x - x) + creature.boost * width * BOOST_SPREAD;
}

/** The creature that best answers a note at column `x`, or null when none is onscreen. */
function findResponder(
  x: number,
  width: number,
  fish: Fish[],
  jellyfish: Jellyfish[],
): Fish | Jellyfish | null {
  let responder: Fish | Jellyfish | null = null;
  let nearest = Infinity;
  for (const items of [fish, jellyfish]) {
    for (const item of items) {
      const distance = distanceFromColumn(item, x, width);
      if (distance < nearest) {
        nearest = distance;
        responder = item;
      }
    }
  }
  return responder;
}

/** Raises a boost to `strength`; a softer note never dims a louder one still fading. */
function raiseBoost(item: { boost: number }, strength: number): void {
  item.boost = Math.max(item.boost, strength);
}

/** Fish that travel together, after Nature of Code's flocking (see steerWithSchool). */
interface School {
  /** Which way it crosses the canvas: 1 rightward, -1 leftward. */
  heading: number;
  size: number;
  /** Where its fish first appear. */
  x: number;
  y: number;
  /** Position within its slow climb and dive. */
  phase: number;
}

function spawnSchools({ width, visHeight }: Bounds): School[] {
  const heading = Math.random() < 0.5 ? 1 : -1;
  return SCHOOL_SIZES.map((size, i) => ({
    heading: i % 2 === 0 ? heading : -heading,
    size,
    x: randomRange(0.15, 0.85) * width,
    y: randomRange(0.2, 0.7) * visHeight,
    phase: randomRange(0, TWO_PI),
  }));
}

/** Wraps a horizontal position that has drifted past the canvas edge back to the opposite edge. */
function wrapHorizontal(x: number, margin: number, width: number): number {
  if (x < -margin) return width + margin;
  if (x > width + margin) return -margin;
  return x;
}

/**
 * Holds a creature's centre where its whole body clears the ceiling and the floor
 * (the band's top edge). On a canvas too short for that, it centres the creature.
 */
function clampVertical(y: number, above: number, below: number, visHeight: number): number {
  const min = above;
  const max = visHeight - below;
  if (min > max) return (min + max) / 2;
  return Math.min(Math.max(y, min), max);
}

interface Fish {
  x: number;
  y: number;
  size: number;
  speed: number;
  direction: number;
  /** The angle its body is drawn at: `direction`, but swinging round to it over a few frames. */
  facing: number;
  /** The school a traveling fish belongs to; the other patterns ignore it. */
  school: School;
  /** Where along its school it likes to swim, px from the centre, so a school is not a column. */
  station: number;
  /** Which way round a circling fish swims its orbit: 1 or -1. */
  orbit: number;
  frequency: number;
  pattern: FishPattern;
  color: RgbColor;
  centerX: number;
  centerY: number;
  radiusX: number;
  radiusY: number;
  /** Position along a circling fish's orbit. */
  phase: number;
  /** A wandering fish's current change of direction, radians per frame. */
  turnRate: number;
  /** Staggers when each wandering fish picks a new turn, so they don't all turn at once. */
  turnOffset: number;
  /** Position within the tail's beat, radians. */
  swimPhase: number;
  /** Radians of tail beat per frame at normal pace. */
  beatRate: number;
  /** Body half-depth, in fish sizes. */
  bodyDepth: number;
  /** Normalized velocity boost from a nearby note-on; decays toward 0 each frame. */
  boost: number;
}

/** The farthest a fish can paint from its centre at any heading, at full boost. */
function fishReach(size: number): number {
  return size * FISH_REACH * (1 + FISH_BOOST_SIZE_SCALE);
}

function spawnFish({ width, visHeight }: Bounds, schools: School[], index: number): Fish {
  const role = FISH_ROLES[index % FISH_ROLES.length];
  const { pattern } = role;
  const school = schools[role.school];
  const schooled = pattern === 'traveling';
  const size = schooled
    ? school.size + randomRange(-SCHOOL_SIZE_VARIANCE, SCHOOL_SIZE_VARIANCE)
    : randomSize(FISH_MIN_SIZE, FISH_MAX_SIZE);
  const reach = fishReach(size);
  const x = schooled
    ? school.x + randomRange(-SCHOOL_SPREAD_X, SCHOOL_SPREAD_X)
    : randomRange(0, width);
  const depth = schooled
    ? school.y + randomRange(-SCHOOL_SPREAD_Y, SCHOOL_SPREAD_Y)
    : randomRange(0, visHeight);
  const y = clampVertical(depth, reach, reach, visHeight);
  const direction = schooled ? Math.atan2(0, school.heading) : randomRange(0, TWO_PI);
  return {
    x,
    y,
    size,
    // A school's fish differ little in speed, or it would never hold together.
    speed: schooled ? randomRange(1.4, 1.7) : randomRange(1, 2.5),
    direction,
    facing: direction,
    school,
    station: randomRange(-SCHOOL_LENGTH, SCHOOL_LENGTH),
    orbit: 1,
    frequency: randomRange(0.5, 1.5),
    pattern,
    color: FISH_COLORS[pattern],
    centerX: x,
    centerY: y,
    radiusX: randomRange(100, 250),
    radiusY: randomRange(80, 200),
    phase: randomRange(0, TWO_PI),
    turnRate: 0,
    turnOffset: Math.floor(randomRange(0, 180)),
    swimPhase: randomRange(0, TWO_PI),
    beatRate: randomRange(0.16, 0.26),
    bodyDepth: randomRange(0.3, 0.4),
    boost: 0,
  };
}

/**
 * Wall avoidance after Nature of Code's steering behaviors: within FISH_WALL_ZONE
 * of the ceiling or floor the fish pitches away, so it turns back rather than
 * reaching the band. Otherwise its pitch eases back toward level. Steers the pitch
 * rather than the heading vector, so a fish diving straight at a wall still turns.
 */
function steerFromWalls(fish: Fish, reach: number, visHeight: number): void {
  const ceiling = reach + FISH_WALL_ZONE;
  const floor = visHeight - reach - FISH_WALL_ZONE;
  let push = 0;
  if (fish.y < ceiling) push = (ceiling - fish.y) / FISH_WALL_ZONE;
  else if (fish.y > floor) push = (floor - fish.y) / FISH_WALL_ZONE;

  const cos = Math.cos(fish.direction);
  const pitch = Math.atan2(Math.sin(fish.direction), Math.abs(cos));
  const nextPitch =
    push === 0
      ? pitch * (1 - FISH_LEVELING)
      : pitch + (push * FISH_WALL_PITCH - pitch) * FISH_WALL_TURN;
  fish.direction = Math.atan2(Math.sin(nextPitch), Math.cos(nextPitch) * (cos < 0 ? -1 : 1));
}

/** Turns `angle` toward `goal` the short way round, by at most `step`. */
function turnToward(angle: number, goal: number, step: number): number {
  const difference = Math.atan2(Math.sin(goal - angle), Math.cos(goal - angle));
  return angle + Math.min(Math.max(difference, -step), step);
}

/** Boosts a fish, and turns it away if it was swimming toward the column at `x`. */
function startleFish(fish: Fish, x: number, strength: number): void {
  const fleeing = fish.boost > FISH_FLEEING_BOOST;
  raiseBoost(fish, strength);
  if (fleeing) return;
  const away = fish.x < x ? -1 : 1;
  switch (fish.pattern) {
    case 'circling':
      if (-Math.sin(fish.phase) * fish.orbit * away < 0) fish.orbit = -fish.orbit;
      break;
    case 'traveling':
    case 'wandering':
      fish.direction = Math.atan2(
        Math.sin(fish.direction),
        Math.abs(Math.cos(fish.direction)) * away,
      );
      break;
  }
}

function updateFish(
  fish: Fish,
  all: Fish[],
  frame: number,
  bounds: Bounds,
  speedScale: number,
): void {
  swimFish(fish, all, frame, bounds, speedScale);
  fish.facing = turnToward(fish.facing, fish.direction, FISH_TURN_RATE);
}

/** Sideways room outside each edge that every schooling fish wraps at, so a school wraps as one. */
const SCHOOL_MARGIN = fishReach(FISH_MAX_SIZE);

/**
 * Nature of Code's flocking: a fish turns toward a blend of its school's course, its
 * mates' average heading (alignment) and centre (cohesion), and away from any mate too
 * close (separation). Distances wrap with the canvas, so a school crossing an edge stays
 * whole. Returns how much to scale its speed by, so stragglers catch up.
 */
function steerWithSchool(fish: Fish, all: Fish[], width: number, speedScale: number): number {
  const { school } = fish;
  const period = width + 2 * SCHOOL_MARGIN;
  const spacing = fish.size * SCHOOL_SPACING;
  let mates = 0;
  // Measured from where the fish's own station puts it, not from the fish itself.
  let centreX = 0;
  let centreY = 0;
  let alignX = 0;
  let alignY = 0;
  let apartX = 0;
  let apartY = 0;
  for (const mate of all) {
    if (mate === fish || mate.pattern !== 'traveling' || mate.school !== school) continue;
    let dx = mate.x - fish.x;
    dx -= period * Math.round(dx / period);
    const dy = mate.y - fish.y;
    mates++;
    centreX += dx - mate.station + fish.station;
    centreY += dy;
    alignX += Math.cos(mate.direction);
    alignY += Math.sin(mate.direction);
    const d = Math.hypot(dx, dy) || 1;
    if (d < spacing) {
      const push = 1 - d / spacing;
      apartX -= (dx / d) * push;
      apartY -= (dy / d) * push;
    }
  }

  let goalX = school.heading;
  let goalY = Math.sin(school.phase) * SCHOOL_SLOPE;
  let pull = 0;
  if (mates > 0) {
    pull = Math.min(Math.max(centreX / mates / SCHOOL_PULL_RANGE, -1), 1);
    const pullY = Math.min(Math.max(centreY / mates / SCHOOL_PULL_RANGE, -1), 1);
    goalX += (alignX / mates) * 0.4 + pull * 0.3 + apartX * 0.6;
    goalY += (alignY / mates) * 0.4 + pullY * 0.8 + apartY * 1.4;
  }
  fish.direction = turnToward(fish.direction, Math.atan2(goalY, goalX), SCHOOL_TURN * speedScale);
  return 1 + pull * school.heading * 0.35;
}

function swimFish(
  fish: Fish,
  all: Fish[],
  frame: number,
  { width, visHeight }: Bounds,
  speedScale: number,
): void {
  fish.boost *= BOOST_DECAY;
  const pace = speedScale * (1 + fish.boost * fish.boost * FISH_DART_SPEED_SCALE);
  fish.swimPhase += fish.beatRate * Math.min(pace, FISH_MAX_BEAT_PACE);
  const speed = fish.speed * pace;
  const reach = fishReach(fish.size);

  switch (fish.pattern) {
    case 'traveling': {
      // A startled fish scatters on its own; it finds its school again as it calms.
      const fleeing = fish.boost > FISH_FLEEING_BOOST;
      const catchUp = fleeing ? 1 : steerWithSchool(fish, all, width, speedScale);
      steerFromWalls(fish, reach, visHeight);
      fish.x += speed * catchUp * Math.cos(fish.direction);
      fish.y = clampVertical(
        fish.y + speed * catchUp * Math.sin(fish.direction),
        reach,
        reach,
        visHeight,
      );
      fish.x = wrapHorizontal(fish.x, SCHOOL_MARGIN, width);
      return;
    }
    case 'circling': {
      // The orbit is fitted to the area each frame, so it survives a resolution change.
      const radiusY = Math.min(fish.radiusY, Math.max(0, visHeight / 2 - reach));
      const margin = reach + radiusY;
      fish.phase += 0.015 * fish.frequency * pace * fish.orbit;
      fish.centerY = clampVertical(fish.centerY, margin, margin, visHeight);
      fish.x = fish.centerX + Math.cos(fish.phase) * fish.radiusX;
      fish.y = fish.centerY + Math.sin(fish.phase) * radiusY;
      fish.direction = Math.atan2(
        Math.cos(fish.phase) * radiusY * fish.orbit,
        -Math.sin(fish.phase) * fish.radiusX * fish.orbit,
      );
      return;
    }
    case 'wandering': {
      if ((frame + fish.turnOffset) % 180 === 0) {
        fish.turnRate = randomRange(-PI / 4, PI / 4) / 180;
      }
      fish.direction += fish.turnRate * speedScale;
      steerFromWalls(fish, reach, visHeight);
      fish.x += speed * Math.cos(fish.direction);
      fish.y = clampVertical(fish.y + speed * Math.sin(fish.direction), reach, reach, visHeight);
      break;
    }
  }

  fish.x = wrapHorizontal(fish.x, reach, width);
}

/** x along the body at a segment, nose forward. */
function fishBodyX(i: number, halfLength: number): number {
  return halfLength * (1 - (2 * i) / FISH_BODY_SEGMENTS);
}

/**
 * Traces a strip of the bent body, between two fractions of its depth: -1 to 1 is
 * the whole body, narrower strips are its shading.
 */
function traceFishStrip(
  p: P5Like,
  halfLength: number,
  halfDepth: number,
  from: number,
  to: number,
  step: number,
): void {
  p.beginShape();
  for (let i = 0; i <= FISH_BODY_SEGMENTS; i += step) {
    p.vertex(fishBodyX(i, halfLength), fishSpine[i] + FISH_PROFILE[i] * halfDepth * from);
  }
  for (let i = FISH_BODY_SEGMENTS; i >= 0; i -= step) {
    p.vertex(fishBodyX(i, halfLength), fishSpine[i] + FISH_PROFILE[i] * halfDepth * to);
  }
  p.endShape('close');
}

/** Traces a fin along the body's edge; `side` is -1 for the back and 1 for the belly. */
function traceFishFin(
  p: P5Like,
  fin: { from: number; to: number; height: number },
  halfLength: number,
  halfDepth: number,
  side: number,
): void {
  const span = fin.to - fin.from;
  p.beginShape();
  for (let i = fin.from; i <= fin.to; i++) {
    const base = fishSpine[i] + FISH_PROFILE[i] * halfDepth * side * 0.8;
    p.vertex(fishBodyX(i, halfLength), base);
  }
  for (let i = fin.to; i >= fin.from; i--) {
    const rise = Math.sin((PI * (i - fin.from)) / span) * fin.height * halfDepth;
    const edge = fishSpine[i] + (FISH_PROFILE[i] * halfDepth + rise) * side;
    p.vertex(fishBodyX(i, halfLength), edge);
  }
  p.endShape('close');
}

function drawFishTail(
  p: P5Like,
  size: number,
  halfLength: number,
  swimPhase: number,
  pale: RgbColor,
  detailed: boolean,
): void {
  const baseX = -halfLength * 0.96;
  const baseY = fishSpine[FISH_BODY_SEGMENTS];
  const tipX = baseX - size * FISH_TAIL_LENGTH;
  // The tail lags the body's bend, so the beat reads as passing down the fish.
  const sway = Math.sin(swimPhase - 4.4) * size * FISH_WAG * 1.3;
  const spread = size * FISH_TAIL_SPREAD;

  p.beginShape();
  p.vertex(baseX, baseY);
  p.vertex(baseX - size * FISH_TAIL_LENGTH * 0.6, baseY + sway * 0.6 - spread * 0.62);
  p.vertex(tipX, baseY + sway - spread);
  p.vertex(baseX - size * FISH_TAIL_LENGTH * 0.62, baseY + sway * 0.6);
  p.vertex(tipX, baseY + sway + spread);
  p.vertex(baseX - size * FISH_TAIL_LENGTH * 0.6, baseY + sway * 0.6 + spread * 0.62);
  p.endShape('close');
  if (!detailed) return;

  p.noFill();
  p.stroke(pale[0], pale[1], pale[2], 70);
  p.strokeWeight(Math.max(0.4, size * 0.025));
  p.beginShape();
  for (const ray of FISH_TAIL_RAYS) {
    const lobe = 0.62 + Math.abs(ray) * 0.34;
    p.vertex(baseX, baseY, true);
    p.vertex(baseX - size * FISH_TAIL_LENGTH * lobe, baseY + sway * lobe + ray * spread * lobe);
  }
  p.endShape();
}

/** Lateral line and gill cover, one shape of three strokes. */
function drawFishLines(
  p: P5Like,
  size: number,
  halfLength: number,
  halfDepth: number,
  pale: RgbColor,
  depth: number,
): void {
  p.stroke(pale[0], pale[1], pale[2], 75 * depth);
  p.strokeWeight(Math.max(0.4, size * 0.025));
  p.beginShape();
  for (let i = 3; i <= FISH_BODY_SEGMENTS; i++) p.vertex(fishBodyX(i, halfLength), fishSpine[i]);
  const gillX = fishBodyX(3, halfLength);
  const gillY = halfDepth * FISH_PROFILE[3] * 0.62;
  p.vertex(gillX + size * 0.05, fishSpine[3] - gillY, true);
  p.vertex(gillX - size * 0.06, fishSpine[3]);
  p.vertex(gillX - size * 0.06, fishSpine[3], true);
  p.vertex(gillX + size * 0.05, fishSpine[3] + gillY);
  p.endShape();
}

/**
 * Drawn back to front in the jellyfish's manner: a faint glow, translucent fins with
 * rays, then a body with a dark back, pale belly and pale rim, its details on top.
 * The swimming bend is a travelling wave down the spine that grows toward the tail,
 * after Nature of Code's oscillation chapter.
 */
function drawFish(p: P5Like, fish: Fish, water: RgbColor): void {
  const near = nearnessOf(fish.size, FISH_MIN_SIZE, FISH_MAX_SIZE);
  const detailed = near >= DETAIL_NEARNESS;
  const step = detailed ? 1 : 2;
  const hazed = mixRgb(fish.color, water, (1 - near) * FAR_HAZE);
  const [r, g, b] = mixRgb(hazed, WHITE, fish.boost * BOOST_WHITEN);
  const size = fish.size * (1 + fish.boost * FISH_BOOST_SIZE_SCALE);
  const halfLength = size * FISH_HALF_LENGTH;
  const halfDepth = size * fish.bodyDepth;
  // Heading leftward rotates the body past vertical; this keeps its back on top, easing
  // through zero when the fish points straight up or down, as if seen from behind.
  const roll = Math.max(Math.min(Math.cos(fish.facing) * 3, 1), -1);
  // As with the jellyfish, smaller reads as farther away: fainter, and lost in the water.
  const depth = 0.55 + 0.45 * near;
  const pale: RgbColor = [r + (255 - r) * 0.55, g + (255 - g) * 0.55, b + (255 - b) * 0.55];
  const backSide = roll < 0 ? 1 : -1;

  for (let i = 0; i <= FISH_BODY_SEGMENTS; i++) {
    const t = i / FISH_BODY_SEGMENTS;
    fishSpine[i] = size * FISH_WAG * t * t * Math.sin(fish.swimPhase - t * 3.5);
  }

  p.push();
  p.translate(fish.x, fish.y);
  p.rotate(fish.facing);

  p.noStroke();
  p.fill(r, g, b, (4 + 36 * fish.boost) * depth);
  for (const spread of FISH_GLOW) {
    p.ellipse(-size * 0.1, 0, size * spread, size * spread * 0.6);
  }

  p.fill(r, g, b, 105 * depth);
  drawFishTail(p, size, halfLength, fish.swimPhase, pale, detailed);

  p.fill(r, g, b, 95 * depth);
  p.stroke(pale[0], pale[1], pale[2], 110 * depth);
  p.strokeWeight(Math.max(0.4, size * 0.03));
  traceFishFin(p, FISH_DORSAL, halfLength, halfDepth, backSide);
  traceFishFin(p, FISH_ANAL, halfLength, halfDepth, -backSide);

  p.noStroke();
  p.fill(r, g, b, 225 * depth);
  traceFishStrip(p, halfLength, halfDepth, -1, 1, step);
  p.fill(r * 0.5, g * 0.55, b * 0.7, 175 * depth);
  traceFishStrip(p, halfLength, halfDepth, -roll, -roll * 0.15, step);
  p.fill(pale[0], pale[1], pale[2], 135 * depth);
  traceFishStrip(p, halfLength, halfDepth, roll, roll * 0.3, step);

  p.noFill();
  p.stroke(pale[0], pale[1], pale[2], 150 * depth);
  p.strokeWeight(Math.max(0.5, size * 0.045));
  traceFishStrip(p, halfLength, halfDepth, -1, 1, step);

  if (detailed) drawFishLines(p, size, halfLength, halfDepth, pale, depth);

  // Pectoral fin, flapping at half the tail's beat.
  const finX = fishBodyX(4, halfLength);
  const finY = fishSpine[4] + halfDepth * 0.22 * roll;
  const flap = 0.5 + 0.5 * Math.sin(fish.swimPhase * 0.5);
  p.noStroke();
  p.fill(pale[0], pale[1], pale[2], 95 * depth);
  p.triangle(
    finX,
    finY - size * 0.05,
    finX - size * 0.42,
    finY + (size * 0.1 + size * 0.2 * flap) * roll,
    finX - size * 0.08,
    finY + size * 0.1 * roll,
  );

  // A top-lit sheen, as on the bell.
  p.fill(255, 255, 255, 38 * depth);
  p.ellipse(halfLength * 0.2, -halfDepth * 0.45 * roll, halfLength * 0.8, halfDepth * 0.4);

  const eyeX = fishBodyX(1, halfLength) - size * 0.04;
  const eyeY = fishSpine[1] - halfDepth * 0.2 * roll;
  const eye = size * 0.2;
  p.fill(pale[0], pale[1], pale[2], 235 * depth);
  p.ellipse(eyeX, eyeY, eye, eye);
  p.fill(8, 18, 28, 245);
  p.ellipse(eyeX, eyeY, eye * 0.62, eye * 0.62);
  p.fill(255, 255, 255, 220);
  p.ellipse(eyeX + eye * 0.14, eyeY - eye * 0.14 * roll, eye * 0.2, eye * 0.2);

  p.pop();
}

interface Jellyfish {
  /** Centre of the bell's margin, the point the bell tilts about. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Relaxed bell radius. */
  size: number;
  /** Thrust per frame of contraction. */
  speed: number;
  /** Bell's lean from upright, radians; thrust drives along it. */
  tilt: number;
  /** The lean this jellyfish drifts around while it isn't sinking. */
  wander: number;
  /** Depth it is heading for; picking a new one is what keeps them spread through the water. */
  targetY: number;
  retargetIn: number;
  /** Position within one pulse: 0 starts the contraction, 1 ends the relaxation. */
  pulsePhase: number;
  pulseRate: number;
  swayPhase: number;
  tentacleCount: number;
  /** Tentacle points then oral arm points, as interleaved canvas-space x, y. */
  chain: Float32Array;
  color: RgbColor;
  /** Normalized velocity boost from a nearby note-on; decays toward 0 each frame. */
  boost: number;
}

/** How far a jellyfish can paint above its margin's centre: the bell tilted upright. */
function jellyfishReachAbove(size: number): number {
  return size * (1 + JELLYFISH_BOOST_SIZE_SCALE);
}

/** How far it can paint below: the widest bell tilted over, then a tentacle hanging straight. */
function jellyfishReachBelow(size: number): number {
  return size * (1 + JELLYFISH_BOOST_SIZE_SCALE) * 1.1 + size * TENTACLE_LENGTH;
}

function spawnJellyfish({ width, visHeight }: Bounds): Jellyfish {
  const size = randomSize(JELLYFISH_MIN_SIZE, JELLYFISH_MAX_SIZE);
  const near = nearnessOf(size, JELLYFISH_MIN_SIZE, JELLYFISH_MAX_SIZE);
  const above = jellyfishReachAbove(size);
  const below = jellyfishReachBelow(size);
  const x = randomRange(0, width);
  const y = clampVertical(randomRange(0, visHeight), above, below, visHeight);
  // Fewer on a far one, where they would only blur together.
  const tentacleCount = Math.round(8 + 8 * near + randomRange(-1, 1));
  const jelly: Jellyfish = {
    x,
    y,
    vx: 0,
    vy: 0,
    size,
    speed: randomRange(0.05, 0.09),
    tilt: randomRange(-0.4, 0.4),
    wander: randomRange(-0.55, 0.55),
    targetY: clampVertical(randomRange(0, visHeight), above, below, visHeight),
    retargetIn: randomRange(300, 900),
    pulsePhase: Math.random(),
    pulseRate: randomRange(1 / 240, 1 / 150),
    swayPhase: randomRange(0, TWO_PI),
    tentacleCount,
    chain: new Float32Array((tentacleCount * TENTACLE_POINTS + ARM_COUNT * ARM_POINTS) * 2),
    color: JELLYFISH_COLORS[Math.floor(Math.random() * JELLYFISH_COLORS.length)],
    boost: 0,
  };
  // Start every chain hanging below the bell; the first update anchors them to the rim.
  for (let i = 0; i < jelly.chain.length; i += 2) {
    jelly.chain[i] = x;
    jelly.chain[i + 1] = y + i;
  }
  updateChains(jelly);
  return jelly;
}

/** 0 relaxed to 1 fully contracted, eased: a fast squeeze and then a slow release. */
function contractionOf(pulsePhase: number): number {
  const t =
    pulsePhase < JELLYFISH_CONTRACTION_SHARE
      ? pulsePhase / JELLYFISH_CONTRACTION_SHARE
      : (1 - pulsePhase) / (1 - JELLYFISH_CONTRACTION_SHARE);
  return t * t * (3 - 2 * t);
}

/**
 * Boosts a jellyfish and starts it squeezing at once. It joins the contraction at the
 * point where the bell is as closed as it already was, so its shape never jumps.
 */
function startleJellyfish(jelly: Jellyfish, strength: number): void {
  raiseBoost(jelly, strength);
  if (jelly.pulsePhase < JELLYFISH_CONTRACTION_SHARE) return;
  const closed = (1 - jelly.pulsePhase) / (1 - JELLYFISH_CONTRACTION_SHARE);
  jelly.pulsePhase = closed * JELLYFISH_CONTRACTION_SHARE;
}

// The bell's silhouette through a pulse: a wide saucer relaxed, a tall narrow dome
// contracted, its margin tucking inward as it squeezes water out.
function bellRadius(jelly: Jellyfish, contraction: number): number {
  return jelly.size * (1 + jelly.boost * JELLYFISH_BOOST_SIZE_SCALE) * (1 - 0.22 * contraction);
}

function bellHeight(jelly: Jellyfish, contraction: number): number {
  return jelly.size * (1 + jelly.boost * JELLYFISH_BOOST_SIZE_SCALE) * (0.72 + 0.28 * contraction);
}

function bellTuck(contraction: number): number {
  return 0.1 + 0.28 * contraction;
}

/**
 * Follow-the-leader rope (no close match in the p5 examples or Nature of Code; the
 * nearest is its spring chains, without the per-point velocity): the first point is
 * pinned to the bell and each later one is pulled to a fixed distance from the point
 * ahead of it, so a chain trails the bell's motion, can never stretch, and hangs when
 * still. Its total length is therefore a hard limit on how far it reaches.
 */
function updateChain(
  chain: Float32Array,
  start: number,
  points: number,
  anchorX: number,
  anchorY: number,
  segment: number,
  sway: number,
): void {
  let px = anchorX;
  let py = anchorY;
  chain[start] = px;
  chain[start + 1] = py;
  for (let j = 1; j < points; j++) {
    const i = start + j * 2;
    const drift = (Math.sin(sway - j * 0.55) * TENTACLE_SWAY * j) / (points - 1);
    const dx = chain[i] + drift - px;
    const dy = chain[i + 1] + TENTACLE_HANG - py;
    const d = Math.hypot(dx, dy) || 1;
    px += (dx / d) * segment;
    py += (dy / d) * segment;
    chain[i] = px;
    chain[i + 1] = py;
  }
}

function updateChains(jelly: Jellyfish): void {
  const contraction = contractionOf(jelly.pulsePhase);
  const radius = bellRadius(jelly, contraction);
  const rim = radius * (1 - bellTuck(contraction));
  const cos = Math.cos(jelly.tilt);
  const sin = Math.sin(jelly.tilt);
  const { chain, size, swayPhase, tentacleCount, x, y } = jelly;

  // Tentacles fringe the whole margin, seen edge-on as a spread across the bell's width.
  const tentacleSegment = (size * TENTACLE_LENGTH) / (TENTACLE_POINTS - 1);
  for (let k = 0; k < tentacleCount; k++) {
    const across = (k / (tentacleCount - 1)) * 2 - 1;
    const anchorX = x + across * rim * cos;
    const anchorY = y + across * rim * sin;
    const start = k * TENTACLE_POINTS * 2;
    updateChain(chain, start, TENTACLE_POINTS, anchorX, anchorY, tentacleSegment, swayPhase + k);
  }

  // Oral arms leave from inside the bell, near its centre.
  const armSegment = (size * ARM_LENGTH) / (ARM_POINTS - 1);
  const armRise = -bellHeight(jelly, contraction) * 0.25;
  const armsStart = tentacleCount * TENTACLE_POINTS * 2;
  for (let a = 0; a < ARM_COUNT; a++) {
    const across = ((a / (ARM_COUNT - 1)) * 2 - 1) * radius * ARM_SPREAD;
    const anchorX = x + across * cos - armRise * sin;
    const anchorY = y + across * sin + armRise * cos;
    const start = armsStart + a * ARM_POINTS * 2;
    updateChain(chain, start, ARM_POINTS, anchorX, anchorY, armSegment, swayPhase * 0.7 + a * 2);
  }
}

/**
 * Pulse-driven swimming: thrust only during the contraction, along the bell's lean,
 * with drag and a slight sink between pulses. A jellyfish above its target depth
 * rolls onto its side and pulses weakly, so it sinks; below it, it rights itself
 * and climbs. Oscillation after Nature of Code's oscillation chapter, reshaped into
 * an asymmetric pulse.
 */
function updateJellyfish(jelly: Jellyfish, { width, visHeight }: Bounds, speedScale: number): void {
  jelly.boost *= BOOST_DECAY;
  const above = jellyfishReachAbove(jelly.size);
  const below = jellyfishReachBelow(jelly.size);

  jelly.pulsePhase +=
    jelly.pulseRate * speedScale * (1 + jelly.boost * JELLYFISH_BOOST_PULSE_SCALE);
  jelly.pulsePhase %= 1;
  jelly.swayPhase += 0.035 * speedScale;

  jelly.retargetIn -= speedScale;
  if (jelly.retargetIn <= 0) {
    jelly.retargetIn = randomRange(300, 900);
    jelly.wander = randomRange(-0.55, 0.55);
    jelly.targetY = randomRange(0, visHeight);
  }
  jelly.targetY = clampVertical(jelly.targetY, above, below, visHeight);

  const sinking = Math.min(Math.max((jelly.targetY - jelly.y) / JELLYFISH_SINK_ZONE, 0), 1);
  const rollSide = jelly.wander < 0 ? -1 : 1;
  const tiltGoal = jelly.wander + rollSide * sinking * JELLYFISH_ROLL;
  jelly.tilt += (tiltGoal - jelly.tilt) * JELLYFISH_ROLL_EASING * speedScale;

  if (jelly.pulsePhase < JELLYFISH_CONTRACTION_SHARE) {
    const thrust =
      jelly.speed *
      speedScale *
      (1 + jelly.boost * JELLYFISH_BOOST_THRUST_SCALE) *
      (1 - 0.5 * sinking);
    jelly.vx += Math.sin(jelly.tilt) * thrust;
    jelly.vy -= Math.cos(jelly.tilt) * thrust;
  }
  jelly.vy += JELLYFISH_SINK * speedScale;
  jelly.vx *= JELLYFISH_DRAG;
  jelly.vy *= JELLYFISH_DRAG;

  const movedX = jelly.x + jelly.vx;
  const movedY = jelly.y + jelly.vy;
  jelly.y = clampVertical(movedY, above, below, visHeight);
  if (jelly.y !== movedY) jelly.vy = 0;

  // The tentacles are in canvas space: a wrap must carry them, or they'd whip across the canvas.
  jelly.x = wrapHorizontal(movedX, below, width);
  const wrapped = jelly.x - movedX;
  if (wrapped !== 0) {
    for (let i = 0; i < jelly.chain.length; i += 2) jelly.chain[i] += wrapped;
  }

  updateChains(jelly);
}

/** Traces the bell: over the dome, then back along an arched, scalloped margin. */
function traceBell(
  p: P5Like,
  radius: number,
  height: number,
  tuck: number,
  scallop: number,
  step: number,
): void {
  p.beginShape();
  for (let i = 0; i <= BELL_SEGMENTS; i += step) {
    const shoulder = 1 - DOME_SIN[i];
    p.vertex(radius * DOME_COS[i] * (1 - tuck * shoulder * shoulder), -height * DOME_LIFT[i]);
  }
  const rim = radius * (1 - tuck);
  for (let i = 1; i < BELL_MARGIN_SEGMENTS; i += step) {
    const across = (i / BELL_MARGIN_SEGMENTS) * 2 - 1;
    const arch = -height * BELL_MARGIN_ARCH * (1 - across * across);
    const lobe = Math.abs(Math.sin(((across + 1) / 2) * PI * BELL_SCALLOPS));
    p.vertex(rim * across, arch + lobe * scallop);
  }
  p.endShape('close');
}

/**
 * Each tentacle fades and thins toward its tip, so segments are drawn a ring at a
 * time: the j-th segment of every tentacle shares one style, and is stroked as one
 * shape of separate sub-paths rather than a line call each. On a far jellyfish each
 * ring is two segments long.
 */
function drawTentacles(
  p: P5Like,
  jelly: Jellyfish,
  depth: number,
  pale: RgbColor,
  detailed: boolean,
): void {
  const { chain, size, tentacleCount } = jelly;
  const ring = detailed ? 1 : 2;
  p.noFill();
  for (let j = 0; j < TENTACLE_POINTS - 1; j += ring) {
    const fade = 1 - j / (TENTACLE_POINTS - 1);
    p.stroke(pale[0], pale[1], pale[2], 110 * depth * fade);
    p.strokeWeight(Math.max(0.5, size * 0.035 * fade));
    p.beginShape();
    for (let k = 0; k < tentacleCount; k++) {
      const end = Math.min(j + ring, TENTACLE_POINTS - 1);
      for (let point = j; point <= end; point++) {
        const i = (k * TENTACLE_POINTS + point) * 2;
        p.vertex(chain[i], chain[i + 1], point === j);
      }
    }
    p.endShape();
  }
}

/**
 * Oral arms: a pair of ruffled edges either side of each chain, like a frilled
 * ribbon. As with the tentacles, the j-th segment of every edge shares a style and
 * is stroked in one shape.
 */
function drawArms(
  p: P5Like,
  jelly: Jellyfish,
  depth: number,
  pale: RgbColor,
  detailed: boolean,
): void {
  const { chain, size, swayPhase, tentacleCount } = jelly;
  const armsStart = tentacleCount * TENTACLE_POINTS * 2;
  const frill = size * ARM_FRILL;
  p.noFill();
  for (let j = 0; j < ARM_POINTS - 1; j++) {
    const taper = 1 - j / (ARM_POINTS - 1);
    p.stroke(pale[0], pale[1], pale[2], (55 + 95 * taper) * depth);
    p.strokeWeight(Math.max(0.6, size * 0.06 * taper));
    // An arm's two edges overlap, and overlaps within one shape do not build up, so
    // each edge is its own shape: that keeps the doubled brightness of the ruffles.
    // Far off, the ruffles are too fine to see and one edge stands for the arm.
    for (let edge = detailed ? -1 : 1; edge <= 1; edge += 2) {
      p.beginShape();
      for (let a = 0; a < ARM_COUNT; a++) {
        const i = armsStart + a * ARM_POINTS * 2 + j * 2;
        const dx = chain[i + 2] - chain[i];
        const dy = chain[i + 3] - chain[i + 1];
        const d = Math.hypot(dx, dy) || 1;
        const nx = -dy / d;
        const ny = dx / d;
        const ruffleA = edge * frill * taper * (0.6 + 0.4 * Math.sin(j * 2.3 + swayPhase * 2 + a));
        const ruffleB =
          edge *
          frill *
          (taper - 1 / (ARM_POINTS - 1)) *
          (0.6 + 0.4 * Math.sin((j + 1) * 2.3 + swayPhase * 2 + a));
        p.vertex(chain[i] + nx * ruffleA, chain[i + 1] + ny * ruffleA, true);
        p.vertex(chain[i + 2] + nx * ruffleB, chain[i + 3] + ny * ruffleB);
      }
      p.endShape();
    }
  }
}

/** Lines from the apex to the margin, following the dome: the veins seen through the bell. */
function drawRadialCanals(p: P5Like, radius: number, height: number, tuck: number): void {
  p.beginShape();
  for (const across of RADIAL_CANALS) {
    for (let i = 0; i <= RADIAL_CANAL_SEGMENTS; i++) {
      const t = (i / RADIAL_CANAL_SEGMENTS) * (PI / 2);
      const down = i / RADIAL_CANAL_SEGMENTS;
      p.vertex(
        across * radius * Math.sin(t) * (1 - tuck * down * down),
        -height *
          Math.pow(Math.cos(t), 0.85) *
          (1 - BELL_MARGIN_ARCH * (1 - across * across) * down),
        i === 0,
      );
    }
  }
  p.endShape();
}

/**
 * Modelled on a moon jelly seen side-on, drawn back to front: tentacles and oral arms,
 * the glow around the bell, the bell's translucent body, the darker cavity inside it,
 * the gonad rings and radial canals showing through, and a highlight on top.
 */
function drawJellyfish(p: P5Like, jelly: Jellyfish, water: RgbColor): void {
  const near = nearnessOf(jelly.size, JELLYFISH_MIN_SIZE, JELLYFISH_MAX_SIZE);
  const detailed = near >= DETAIL_NEARNESS;
  const hazed = mixRgb(jelly.color, water, (1 - near) * FAR_HAZE);
  const [r, g, b] = mixRgb(hazed, WHITE, jelly.boost * BOOST_WHITEN);
  const contraction = contractionOf(jelly.pulsePhase);
  const radius = bellRadius(jelly, contraction);
  const height = bellHeight(jelly, contraction);
  const tuck = bellTuck(contraction);
  // The smaller a jellyfish, the farther away it reads: fainter, and lost in the water.
  const depth = 0.5 + 0.5 * near;
  const pale: RgbColor = [r + (255 - r) * 0.55, g + (255 - g) * 0.55, b + (255 - b) * 0.55];

  p.push();
  // Square-ended segments cost less to rasterise than round ones, and at these
  // widths the caps are lost where segments meet.
  p.strokeCap('butt');
  drawTentacles(p, jelly, depth, pale, detailed);
  drawArms(p, jelly, depth, pale, detailed);
  p.strokeCap('round');

  p.translate(jelly.x, jelly.y);
  p.rotate(jelly.tilt);

  p.noStroke();
  // Stacked faint discs read as a soft glow without a costly blur; a note brightens it.
  p.fill(r, g, b, (6 + 20 * jelly.boost) * depth);
  for (const spread of JELLYFISH_GLOW) {
    p.ellipse(0, -height * 0.45, radius * spread, height * spread);
  }

  p.fill(r, g, b, (78 + 60 * jelly.boost) * depth);
  p.stroke(pale[0], pale[1], pale[2], 165 * depth);
  p.strokeWeight(Math.max(0.8, jelly.size * 0.04));
  traceBell(p, radius, height, tuck, jelly.size * BELL_SCALLOP, detailed ? 1 : 2);

  p.noStroke();
  p.fill(r * 0.45, g * 0.5, b * 0.65, 70 * depth);
  traceBell(p, radius * 0.76, height * 0.74, tuck, 0, 2);

  p.noFill();
  p.stroke(pale[0], pale[1], pale[2], 125 * depth);
  p.strokeWeight(Math.max(0.8, jelly.size * 0.05));
  for (const across of GONADS) {
    const foreshortened = 1 - Math.abs(across) * 0.7;
    p.ellipse(across * radius, -height * 0.58, radius * 0.34 * foreshortened, height * 0.3);
  }

  if (detailed) {
    p.stroke(pale[0], pale[1], pale[2], 60 * depth);
    p.strokeWeight(Math.max(0.5, jelly.size * 0.02));
    drawRadialCanals(p, radius, height, tuck);
  }

  p.noStroke();
  p.fill(255, 255, 255, 34 * depth);
  p.ellipse(-radius * 0.32, -height * 0.72, radius * 0.7, height * 0.3);

  p.pop();
}

function isJellyfish(creature: Fish | Jellyfish): creature is Jellyfish {
  return 'chain' in creature;
}

function creatureNearness(creature: Fish | Jellyfish): number {
  return isJellyfish(creature)
    ? nearnessOf(creature.size, JELLYFISH_MIN_SIZE, JELLYFISH_MAX_SIZE)
    : nearnessOf(creature.size, FISH_MIN_SIZE, FISH_MAX_SIZE);
}

interface Bubble {
  x: number;
  y: number;
  /** Diameter, px. */
  size: number;
  /** Upward speed, px per frame. */
  rise: number;
  wobblePhase: number;
  wobbleRate: number;
  /** Sideways wobble per frame, px. */
  wobble: number;
  /** Extra upward speed from a puff's burst, px per frame; fades within a second. */
  kick: number;
  /** Frames left before it shrinks away; Infinity for one that rises all the way out. */
  life: number;
  /** A pooled puff bubble is drawn and moved only while active; ambient bubbles always are. */
  active: boolean;
}

function newBubble(): Bubble {
  return {
    x: 0,
    y: 0,
    size: 0,
    rise: 0,
    wobblePhase: 0,
    wobbleRate: 0,
    wobble: 0,
    kick: 0,
    life: Infinity,
    active: false,
  };
}

/** Starts a bubble at (x, y): small ones rise slowly, bigger ones faster, as real bubbles do. */
function launchBubble(
  bubble: Bubble,
  x: number,
  y: number,
  minSize: number,
  maxSize: number,
): void {
  bubble.x = x;
  bubble.y = y;
  bubble.size = randomRange(minSize, maxSize);
  bubble.rise = 0.35 + bubble.size * randomRange(0.1, 0.16);
  bubble.wobblePhase = randomRange(0, TWO_PI);
  bubble.wobbleRate = randomRange(0.04, 0.09);
  bubble.wobble = randomRange(0.15, 0.4);
  bubble.kick = 0;
  bubble.life = Infinity;
  bubble.active = true;
}

/** Bursts a bubble off the floor by a key's column: fast at first, then a steady rise. */
function launchPuff(bubble: Bubble, x: number, floor: number): void {
  launchBubble(bubble, x + randomRange(-PUFF_SPREAD, PUFF_SPREAD), floor, 2.5, 7);
  bubble.rise *= PUFF_RISE_SCALE;
  bubble.kick = randomRange(PUFF_MIN_KICK, PUFF_MAX_KICK);
  bubble.life = randomRange(PUFF_MIN_LIFE, PUFF_MAX_LIFE);
}

/** An ambient bubble anywhere in the water, or (`fromFloor`) just below the floor. */
function spawnAmbientBubble(bounds: Bounds, fromFloor: boolean): Bubble {
  const bubble = newBubble();
  launchAmbientBubble(bubble, bounds, fromFloor);
  return bubble;
}

function launchAmbientBubble(
  bubble: Bubble,
  { width, visHeight }: Bounds,
  fromFloor: boolean,
): void {
  const y = fromFloor ? visHeight + BUBBLE_MAX_SIZE : randomRange(0, visHeight);
  launchBubble(bubble, randomRange(0, width), y, BUBBLE_MIN_SIZE, BUBBLE_MAX_SIZE);
}

/** Rises with a sideways wobble (Nature of Code's oscillation, on a particle-system's pool). */
function moveBubble(bubble: Bubble, speedScale: number): void {
  bubble.wobblePhase += bubble.wobbleRate * speedScale;
  bubble.x += Math.sin(bubble.wobblePhase) * bubble.wobble * speedScale;
  bubble.y -= (bubble.rise + bubble.kick) * speedScale;
  bubble.kick *= PUFF_KICK_DECAY;
  bubble.life -= speedScale;
}

/** Moves a pool's rising bubbles, and frees each once it has left the water or run its life. */
function movePool(pool: Bubble[], speedScale: number): void {
  for (const bubble of pool) {
    if (!bubble.active) continue;
    moveBubble(bubble, speedScale);
    if (bubble.y < -bubble.size || bubble.life <= 0) bubble.active = false;
  }
}

/** The diameter to draw: its size, shrinking to nothing as its life ends. */
function bubbleDiameter(bubble: Bubble): number {
  return bubble.size * Math.min(1, bubble.life / PUFF_SHRINK_FRAMES);
}

/** Takes an idle bubble from the pool, or null when every bubble is already rising. */
function idleBubble(pool: Bubble[]): Bubble | null {
  for (const bubble of pool) if (!bubble.active) return bubble;
  return null;
}

/**
 * A pale rim and a glint, each pass sharing one style so a hundred bubbles cost
 * two style changes. Below the floor a bubble is clipped by the band, so it is skipped.
 */
function drawBubbles(p: P5Like, groups: readonly Bubble[][], visHeight: number): void {
  p.noFill();
  p.stroke(220, 240, 255, 120);
  p.strokeWeight(1);
  for (const bubbles of groups) drawBubbleRims(p, bubbles, visHeight);
  p.noStroke();
  p.fill(255, 255, 255, 170);
  for (const bubbles of groups) drawBubbleGlints(p, bubbles, visHeight);
}

function bubbleVisible(b: Bubble, visHeight: number): boolean {
  return b.active && b.y < visHeight - b.size / 2;
}

function drawBubbleRims(p: P5Like, bubbles: Bubble[], visHeight: number): void {
  for (const b of bubbles) {
    if (!bubbleVisible(b, visHeight)) continue;
    const size = bubbleDiameter(b);
    p.ellipse(b.x, b.y, size, size);
  }
}

function drawBubbleGlints(p: P5Like, bubbles: Bubble[], visHeight: number): void {
  for (const b of bubbles) {
    if (!bubbleVisible(b, visHeight)) continue;
    const size = bubbleDiameter(b);
    const glint = Math.min(size, Math.max(1, size * 0.3));
    p.ellipse(b.x - size * 0.2, b.y - size * 0.2, glint, glint);
  }
}

interface Submarine {
  x: number;
  y: number;
  /** The depth it cruises at; it bobs about this. */
  cruiseY: number;
  /** 1 crossing rightward, -1 leftward. */
  heading: number;
  speed: number;
  /** Frames left offscreen before the next crossing. */
  waitFrames: number;
  bobPhase: number;
  propPhase: number;
  /** Frames until the propeller's next bubble. */
  wakeIn: number;
  /** Normalized brightness of its lights from a note-on; decays toward 0 each frame. */
  boost: number;
}

/** How far it paints above its centre: the periscope's top, plus its bob. */
function submarineReachAbove(): number {
  return SUB_HEIGHT * 1.5 + SUB_BOB;
}

/** How far it paints below: its glow, the deepest part, plus its bob. */
function submarineReachBelow(): number {
  return SUB_HEIGHT * SUB_GLOW[0] * 0.8 + SUB_BOB;
}

/** Just outside the edge it enters from, at a fresh depth. */
function startCrossing(sub: Submarine, { width, visHeight }: Bounds): void {
  const margin = SUB_LENGTH;
  sub.x = sub.heading > 0 ? -margin : width + margin;
  sub.cruiseY = clampVertical(
    randomRange(visHeight * 0.15, visHeight * 0.6),
    submarineReachAbove(),
    submarineReachBelow(),
    visHeight,
  );
  sub.y = sub.cruiseY;
  sub.speed = randomRange(SUB_MIN_SPEED, SUB_MAX_SPEED);
}

function spawnSubmarine(bounds: Bounds): Submarine {
  const sub: Submarine = {
    x: 0,
    y: 0,
    cruiseY: 0,
    heading: Math.random() < 0.5 ? 1 : -1,
    speed: 0,
    waitFrames: SUB_FIRST_WAIT,
    bobPhase: randomRange(0, TWO_PI),
    propPhase: 0,
    wakeIn: 0,
    boost: 0,
  };
  startCrossing(sub, bounds);
  return sub;
}

/**
 * Crosses from one side to the other, then waits offscreen and comes back the other
 * way at a new depth. While crossing its propeller leaves a trail of bubbles.
 */
function updateSubmarine(sub: Submarine, bounds: Bounds, speedScale: number, wake: Bubble[]): void {
  sub.boost *= BOOST_DECAY;
  if (sub.waitFrames > 0) {
    sub.waitFrames -= speedScale;
    return;
  }

  sub.x += sub.heading * sub.speed * speedScale;
  sub.bobPhase += 0.02 * speedScale;
  sub.propPhase += 0.35 * speedScale;
  sub.cruiseY = clampVertical(
    sub.cruiseY,
    submarineReachAbove(),
    submarineReachBelow(),
    bounds.visHeight,
  );
  sub.y = sub.cruiseY + Math.sin(sub.bobPhase) * SUB_BOB;

  sub.wakeIn -= speedScale;
  if (sub.wakeIn <= 0) {
    sub.wakeIn = randomRange(5, 12);
    const bubble = idleBubble(wake);
    const propX = sub.x - sub.heading * SUB_LENGTH * 0.58;
    if (bubble) launchBubble(bubble, propX, sub.y + randomRange(-3, 3), 2, 4.5);
  }

  const gone = sub.heading > 0 ? sub.x > bounds.width + SUB_LENGTH : sub.x < -SUB_LENGTH;
  if (gone) {
    sub.heading = -sub.heading;
    sub.waitFrames = randomRange(SUB_MIN_WAIT, SUB_MAX_WAIT);
    startCrossing(sub, bounds);
  }
}

/** Mixes `color` a share `t` of the way toward `toward`. */
function mixRgb(color: RgbColor, toward: RgbColor, t: number): RgbColor {
  return [
    color[0] + (toward[0] - color[0]) * t,
    color[1] + (toward[1] - color[1]) * t,
    color[2] + (toward[2] - color[2]) * t,
  ];
}

/**
 * A round-nosed hull tapering to the propeller, with a sail, periscope, portholes and
 * a headlight; `f` mirrors every x so one outline serves both headings. Freehanded: no
 * close match in the p5 examples or Nature of Code for a vehicle drawing.
 *
 * Styled like the creatures so it belongs in the same water: a translucent body hazed
 * toward the water color, a dark back, a pale belly and a pale rim. Its only warm color
 * is the porthole light, which a note brightens.
 */
function drawSubmarine(p: P5Like, sub: Submarine, water: RgbColor): void {
  if (sub.waitFrames > 0) return;
  const f = sub.heading;
  const L = SUB_LENGTH;
  const H = SUB_HEIGHT;
  const half = H / 2;
  const glow = sub.boost;
  const [r, g, b] = mixRgb(SUB_COLOR, water, SUB_HAZE);
  const pale = mixRgb([r, g, b], [255, 255, 255], 0.55);
  const dark = mixRgb([r * 0.5, g * 0.48, b * 0.45], water, 0.25);
  const [lr, lg, lb] = SUB_LIGHT;

  p.push();
  p.translate(sub.x, sub.y);

  p.noStroke();
  drawHeadlight(p, f, glow);

  // A soft glow around the hull, as around the creatures.
  p.fill(r, g, b, 10 + 10 * glow);
  for (const spread of SUB_GLOW) p.ellipse(0, 0, L * spread, H * spread * 1.6);

  // Tail fins and propeller, behind the hull.
  const tailX = -L * 0.5;
  p.fill(r, g, b, 120);
  p.stroke(pale[0], pale[1], pale[2], 120);
  p.strokeWeight(Math.max(1, H * 0.04));
  p.triangle(
    f * (tailX + L * 0.05),
    -half * 0.4,
    f * (tailX - L * 0.04),
    -half * 1.15,
    f * (tailX + L * 0.16),
    -half * 0.5,
  );
  p.triangle(
    f * (tailX + L * 0.05),
    half * 0.4,
    f * (tailX - L * 0.04),
    half * 1.15,
    f * (tailX + L * 0.16),
    half * 0.5,
  );
  p.noStroke();
  const blade = H * 0.5 * Math.abs(Math.cos(sub.propPhase));
  p.fill(pale[0], pale[1], pale[2], 110);
  p.ellipse(f * (tailX - L * 0.07), 0, H * 0.12, Math.max(2, blade * 2));
  p.fill(dark[0], dark[1], dark[2], 230);
  p.ellipse(f * (tailX - L * 0.07), 0, H * 0.14, H * 0.14);

  // Sail and periscope.
  const sailBack = -L * 0.12;
  const sailFront = L * 0.12;
  p.stroke(pale[0], pale[1], pale[2], 150);
  p.strokeWeight(Math.max(1.5, H * 0.05));
  p.noFill();
  p.beginShape();
  p.vertex(f * L * 0.05, -half - H * 0.5);
  p.vertex(f * L * 0.05, -half - H * 0.95);
  p.vertex(f * L * 0.13, -half - H * 0.95);
  p.endShape();
  p.fill(dark[0], dark[1], dark[2], 215);
  p.strokeWeight(Math.max(1, H * 0.04));
  p.beginShape();
  p.vertex(f * sailBack, -half * 0.6);
  p.vertex(f * (sailBack + L * 0.04), -half - H * 0.5);
  p.vertex(f * (sailFront - L * 0.03), -half - H * 0.5);
  p.vertex(f * sailFront, -half * 0.6);
  p.endShape('close');

  // Hull, then a dark back, a pale belly and a top-lit sheen over it.
  p.noStroke();
  p.fill(r, g, b, 215);
  traceSubHull(p, f, L, half);
  p.fill(dark[0], dark[1], dark[2], 170);
  p.rect(-L * 0.4, -half * 0.92, L * 0.8, half * 0.7, half * 0.35);
  p.fill(pale[0], pale[1], pale[2], 95);
  p.rect(-L * 0.36, half * 0.3, L * 0.72, half * 0.5, half * 0.25);
  p.fill(255, 255, 255, 30);
  p.rect(-L * 0.28, -half * 0.8, L * 0.5, half * 0.25, half * 0.12);
  p.noFill();
  p.stroke(pale[0], pale[1], pale[2], 165);
  p.strokeWeight(Math.max(1, H * 0.045));
  traceSubHull(p, f, L, half);

  // Portholes: a dim warm light inside, glowing out into the water on a note.
  const port = H * 0.3;
  const portY = -half * 0.05;
  p.noStroke();
  p.fill(lr, lg, lb, 6 + 40 * glow);
  for (const along of SUB_PORTHOLES) {
    p.ellipse(f * L * along, portY, port * 2.6, port * 2.6);
    p.ellipse(f * L * along, portY, port * 1.7, port * 1.7);
  }
  p.stroke(pale[0], pale[1], pale[2], 200);
  p.strokeWeight(Math.max(1, H * 0.05));
  p.fill(lr, lg, lb, 90 + 150 * glow);
  for (const along of SUB_PORTHOLES) p.ellipse(f * L * along, portY, port, port);
  p.noStroke();
  p.fill(255, 255, 255, 90);
  for (const along of SUB_PORTHOLES) {
    p.ellipse(f * L * along - port * 0.18, portY - port * 0.18, port * 0.3, port * 0.3);
  }

  p.pop();
}

/**
 * The headlight: nested cones from the nose, cut into slices that each fade a little
 * more than the last, so neither its reach nor its sides end in an edge.
 */
function drawHeadlight(p: P5Like, f: number, glow: number): void {
  const noseX = SUB_LENGTH * 0.48;
  const reach = SUB_LENGTH * SUB_BEAM_REACH;
  for (let i = 0; i < SUB_BEAM_SLICES; i++) {
    const from = i / SUB_BEAM_SLICES;
    const to = (i + 1) / SUB_BEAM_SLICES;
    const fade = (1 - from) * (1 - from);
    p.fill(200, 235, 255, (11 + 24 * glow) * fade);
    for (const spread of SUB_BEAM_SPREADS) {
      const nearHalf = (3 + from * SUB_HEIGHT * SUB_BEAM_FLARE) * spread;
      const farHalf = (3 + to * SUB_HEIGHT * SUB_BEAM_FLARE) * spread;
      p.beginShape();
      p.vertex(f * (noseX + reach * from), -nearHalf);
      p.vertex(f * (noseX + reach * to), -farHalf);
      p.vertex(f * (noseX + reach * to), farHalf);
      p.vertex(f * (noseX + reach * from), nearHalf);
      p.endShape('close');
    }
  }
}

/** The hull's outline: a tapered tail, straight flanks, then a half-round nose. */
function traceSubHull(p: P5Like, f: number, L: number, half: number): void {
  const noseX = L * 0.5 - half;
  p.beginShape();
  p.vertex(f * -L * 0.5, -half * 0.45);
  p.vertex(f * -L * 0.3, -half);
  for (let i = 0; i <= SUB_NOSE_SEGMENTS; i++) {
    const a = -PI / 2 + (PI * i) / SUB_NOSE_SEGMENTS;
    p.vertex(f * (noseX + Math.cos(a) * half), Math.sin(a) * half);
  }
  p.vertex(f * -L * 0.3, half);
  p.vertex(f * -L * 0.5, half * 0.45);
  p.endShape('close');
}

/** Parses a `#RRGGBB` hex color; falls back to the default water color when malformed. */
function hexToRgb(hex: string): RgbColor {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) return hexToRgb(DEFAULT_WATER_COLOR);
  return [parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16)];
}

/** Grows or shrinks `items` in place to match `targetLength`, spawning new entries as needed. */
function resizePopulation<T>(items: T[], targetLength: number, spawn: () => T): void {
  while (items.length < targetLength) items.push(spawn());
  if (items.length > targetLength) items.length = targetLength;
}

/**
 * A vertical gradient from the surface color down to a deep tint. The canvas only
 * shows whole 8-bit colors, so consecutive rows that round to the same color are
 * painted as one band: about a hundred rects instead of a line per row.
 *
 * The water was once a 1px line per row. Each line straddled two pixel rows at half
 * coverage, so a quarter of the engine's dark background showed through everywhere.
 * WATER_OPACITY keeps that deeper look.
 */
function drawWaterBackground(p: P5Like, { width, visHeight }: Bounds, surface: RgbColor): void {
  const [r0, g0, b0] = surface;
  const [r1, g1, b1] = [r0 * 0.25, g0 * 0.41, b0 * 0.48];
  p.noStroke();
  let bandTop = 0;
  let bandColor = -1;
  const rows = Math.ceil(visHeight);
  for (let y = 0; y <= rows; y++) {
    let color = -1;
    if (y < rows) {
      const inter = y / visHeight;
      color =
        (Math.round(r0 + (r1 - r0) * inter) << 16) |
        (Math.round(g0 + (g1 - g0) * inter) << 8) |
        Math.round(b0 + (b1 - b0) * inter);
    }
    if (color === bandColor) continue;
    if (bandColor >= 0) {
      p.fill(bandColor >> 16, (bandColor >> 8) & 0xff, bandColor & 0xff, WATER_OPACITY);
      // The area's height is rarely whole: the last band stops at its edge.
      p.rect(0, bandTop, width, Math.min(y, visHeight) - bandTop);
    }
    bandTop = y;
    bandColor = color;
  }
}

interface LightRay {
  /** Where it enters the water, as a share of the width. */
  x: number;
  /** Its width at the surface; it widens as it goes down. */
  width: number;
  /** How far down it reaches, as a share of the area's height. */
  reach: number;
  phase: number;
  rate: number;
}

/** Spread evenly with some jitter, so the rays never bunch up. */
function spawnRays(): LightRay[] {
  return Array.from({ length: RAY_COUNT }, (_, i) => ({
    x: (i + randomRange(0.1, 0.9)) / RAY_COUNT - 0.08,
    width: randomRange(35, 85),
    reach: randomRange(0.6, 0.92),
    phase: randomRange(0, TWO_PI),
    rate: randomRange(0.004, 0.008),
  }));
}

/**
 * Sunlight slanting down from the surface. Each ray is nested shafts cut into slices
 * that fade with depth, like the headlight; it sways and brightens slowly on its own.
 */
function drawRays(p: P5Like, rays: LightRay[], { width, visHeight }: Bounds): void {
  p.noStroke();
  for (const ray of rays) {
    const x = ray.x * width + Math.sin(ray.phase * 0.7) * 18;
    const lean = visHeight * (RAY_LEAN + 0.03 * Math.sin(ray.phase * 0.5));
    const strength = RAY_ALPHA * (0.65 + 0.35 * Math.sin(ray.phase));
    for (let i = 0; i < RAY_SLICES; i++) {
      // Cut on whole pixels, or a faint seam would show between slices.
      const top = Math.round((i / RAY_SLICES) * ray.reach * visHeight);
      const bottom = Math.round(((i + 1) / RAY_SLICES) * ray.reach * visHeight);
      const from = top / visHeight;
      const to = bottom / visHeight;
      const fade = Math.pow(1 - (i + 0.5) / RAY_SLICES, 1.6);
      p.fill(RAY_COLOR[0], RAY_COLOR[1], RAY_COLOR[2], strength * fade);
      for (const spread of RAY_SPREADS) {
        const nearHalf = ray.width * (0.5 + from * 0.8) * spread;
        const farHalf = ray.width * (0.5 + to * 0.8) * spread;
        p.beginShape();
        p.vertex(x + lean * from - nearHalf, top);
        p.vertex(x + lean * from + nearHalf, top);
        p.vertex(x + lean * to + farHalf, bottom);
        p.vertex(x + lean * to - farHalf, bottom);
        p.endShape('close');
      }
    }
  }
}

/** A line of sand: its height above the floor is a few sines, so it can be read at any x. */
interface Dune {
  base: number;
  swell: number;
  phase: number;
}

interface Plant {
  /** Where it is rooted, as a share of the width. */
  x: number;
  height: number;
  phase: number;
  /** Rooted in the far dune, so paler and behind the near one. */
  far: boolean;
}

interface Rock {
  x: number;
  width: number;
  height: number;
  /** Each outline point's distance from the centre, 1 on average. */
  outline: number[];
}

interface Seabed {
  far: Dune;
  near: Dune;
  kelp: Plant[];
  grass: Plant[];
  rocks: Rock[];
  /** Advances the current that sways the plants. */
  sway: number;
}

function spawnPlants(count: number, minHeight: number, maxHeight: number): Plant[] {
  return Array.from({ length: count }, (_, i) => ({
    x: (i + randomRange(0.05, 0.95)) / count,
    height: randomRange(minHeight, maxHeight),
    phase: randomRange(0, TWO_PI),
    far: i % 2 === 0,
  }));
}

function spawnSeabed(): Seabed {
  return {
    far: { base: 42, swell: 15, phase: randomRange(0, TWO_PI) },
    near: { base: 20, swell: 10, phase: randomRange(0, TWO_PI) },
    kelp: spawnPlants(KELP_COUNT, 60, 135),
    grass: spawnPlants(GRASS_TUFTS, 14, 28),
    rocks: Array.from({ length: ROCK_COUNT }, (_, i) => ({
      x: (i + randomRange(0.1, 0.9)) / ROCK_COUNT,
      width: randomRange(26, 62),
      height: randomRange(14, 30),
      outline: Array.from({ length: ROCK_POINTS }, () => randomRange(0.86, 1.1)),
    })),
    sway: 0,
  };
}

/** Height of the sand above the floor at `along`, a share of the width. */
function duneHeight(dune: Dune, along: number): number {
  return (
    dune.base +
    dune.swell *
      (0.65 * Math.sin(along * 9 + dune.phase) + 0.35 * Math.sin(along * 21 - dune.phase))
  );
}

function drawDune(p: P5Like, dune: Dune, { width, visHeight }: Bounds): void {
  p.beginShape();
  p.vertex(0, visHeight);
  for (let i = 0; i <= DUNE_SEGMENTS; i++) {
    const along = i / DUNE_SEGMENTS;
    p.vertex(along * width, visHeight - duneHeight(dune, along));
  }
  p.vertex(width, visHeight);
  p.endShape('close');
}

/** How far a plant leans at `t` of the way up: rooted at the base, trailing the current above. */
function plantLean(plant: Plant, sway: number, t: number): number {
  return plant.height * 0.16 * t * (Math.sin(sway + plant.phase - t * 2.2) + 0.25);
}

/** A tapering stem with leaves up alternate sides, bending in a wave that climbs it. */
function drawKelp(p: P5Like, plant: Plant, x: number, rootY: number, sway: number): void {
  p.beginShape();
  for (let i = 0; i <= KELP_SEGMENTS; i++) {
    const t = i / KELP_SEGMENTS;
    p.vertex(x + plantLean(plant, sway, t) - 2.2 * (1 - t * 0.8), rootY - plant.height * t);
  }
  for (let i = KELP_SEGMENTS; i >= 0; i--) {
    const t = i / KELP_SEGMENTS;
    p.vertex(x + plantLean(plant, sway, t) + 2.2 * (1 - t * 0.8), rootY - plant.height * t);
  }
  p.endShape('close');
  for (let i = 1; i <= KELP_SEGMENTS; i++) {
    const t = i / KELP_SEGMENTS;
    const side = i % 2 === 0 ? 1 : -1;
    const stemX = x + plantLean(plant, sway, t);
    const stemY = rootY - plant.height * t;
    const length = plant.height * 0.2 * (1.15 - t * 0.55);
    const droop = Math.sin(sway * 1.3 + plant.phase + i) * 3;
    p.beginShape();
    p.vertex(stemX, stemY);
    p.vertex(stemX + side * length * 0.45, stemY - length * 0.6 + droop * 0.4);
    p.vertex(stemX + side * length, stemY - length * 0.75 + droop);
    p.vertex(stemX + side * length * 0.6, stemY - length * 0.22 + droop * 0.6);
    p.endShape('close');
  }
}

function drawGrass(p: P5Like, plant: Plant, x: number, rootY: number, sway: number): void {
  for (let i = 0; i < GRASS_BLADES; i++) {
    const fan = i / (GRASS_BLADES - 1) - 0.5;
    const height = plant.height * (1 - Math.abs(fan) * 0.7);
    const tipX = x + fan * plant.height * 1.1 + Math.sin(sway * 1.4 + plant.phase + i * 0.6) * 3;
    p.triangle(x + fan * 9 - 1.6, rootY, x + fan * 9 + 1.6, rootY, tipX, rootY - height);
  }
}

/** The part of a rock above the sand; its foot is sunk below the dune's line. */
function drawRock(p: P5Like, rock: Rock, x: number, rootY: number): void {
  p.beginShape();
  for (let i = 0; i < ROCK_POINTS; i++) {
    const a = PI + (PI * i) / (ROCK_POINTS - 1);
    const reach = rock.outline[i];
    p.vertex(x + Math.cos(a) * rock.width * 0.5 * reach, rootY + Math.sin(a) * rock.height * reach);
  }
  p.endShape('close');
}

/**
 * Two dunes with rocks, kelp and grass, drawn far to near. Its colors are the water's
 * own at that depth, the far dune hazed paler and the near one darker, so it follows
 * the Water Color and never competes with the Crystals and creatures in front of it.
 */
function drawSeabed(p: P5Like, seabed: Seabed, bounds: Bounds, surface: RgbColor): void {
  const { width, visHeight } = bounds;
  const deep: RgbColor = [surface[0] * 0.25, surface[1] * 0.41, surface[2] * 0.48];
  const sand = mixRgb(deep, SAND_COLOR, 0.2);
  const farColor = mixRgb(sand, surface, 0.2);
  const nearColor = mixRgb(sand, deep, 0.75);
  p.noStroke();
  for (const far of [true, false]) {
    const dune = far ? seabed.far : seabed.near;
    const color = far ? farColor : nearColor;
    const leaf = mixRgb(color, KELP_COLOR, far ? 0.22 : 0.3);
    p.fill(leaf[0], leaf[1], leaf[2]);
    for (const plant of seabed.kelp) {
      if (plant.far !== far) continue;
      const rootY = visHeight - duneHeight(dune, plant.x) + 4;
      drawKelp(p, plant, plant.x * width, rootY, seabed.sway);
    }
    if (far) {
      const stone = mixRgb(color, [0, 0, 0], 0.22);
      p.fill(stone[0], stone[1], stone[2]);
      for (const rock of seabed.rocks) {
        drawRock(p, rock, rock.x * width, visHeight - duneHeight(dune, rock.x) + 5);
      }
    }
    p.fill(leaf[0], leaf[1], leaf[2]);
    for (const plant of seabed.grass) {
      if (plant.far !== far) continue;
      const rootY = visHeight - duneHeight(dune, plant.x) + 3;
      drawGrass(p, plant, plant.x * width, rootY, seabed.sway);
    }
    p.fill(color[0], color[1], color[2]);
    drawDune(p, dune, bounds);
  }
}

/**
 * Revived from fish.js/jellyfish.js/piano.js/key.js. Crystals are no longer this
 * Scene's — they are an engine-owned Overlay (ADR 0004); the Scene only chooses
 * where to render them, drawing them behind its creatures via ctx.drawCrystals().
 */
export class UnderwaterScene implements Scene {
  readonly id = 'underwater';
  readonly label = 'Underwater';
  readonly params: ParamSpec[] = [
    {
      key: 'fishCount',
      label: 'Fish Count',
      type: 'range',
      default: DEFAULT_FISH_COUNT,
      min: 5,
      max: 40,
      step: 1,
    },
    {
      key: 'jellyfishCount',
      label: 'Jellyfish Count',
      type: 'range',
      default: DEFAULT_JELLYFISH_COUNT,
      min: 2,
      max: 20,
      step: 1,
    },
    {
      key: 'creatureSpeed',
      label: 'Creature Speed',
      type: 'range',
      default: DEFAULT_CREATURE_SPEED,
      min: 0.25,
      max: 3,
      step: 0.25,
    },
    {
      key: 'bubbleCount',
      label: 'Bubble Count',
      type: 'range',
      default: DEFAULT_BUBBLE_COUNT,
      min: 0,
      max: 80,
      step: 1,
    },
    {
      key: 'submarine',
      label: 'Submarine',
      type: 'toggle',
      default: true,
    },
    {
      key: 'lightRays',
      label: 'Light Rays',
      type: 'toggle',
      default: true,
    },
    {
      key: 'seabed',
      label: 'Seabed',
      type: 'toggle',
      default: true,
    },
    {
      key: 'waterColor',
      label: 'Water Color',
      type: 'color',
      default: DEFAULT_WATER_COLOR,
    },
  ];

  private fish: Fish[] = [];
  private jellyfish: Jellyfish[] = [];
  private schools: School[] = [];
  /** Every creature, farthest first; rebuilt only when a population changes. */
  private drawOrder: (Fish | Jellyfish)[] = [];
  private rays: LightRay[] = [];
  private seabed: Seabed | null = null;
  private bubbles: Bubble[] = [];
  /** Notes' bubbles, taken in turn: `nextPuff` is always idle or the oldest still rising. */
  private puffs: Bubble[] = [];
  private nextPuff = 0;
  /** The submarine's trail. */
  private wake: Bubble[] = [];
  private submarine: Submarine | null = null;
  private frame = 0;

  setup(ctx: SceneContext): void {
    const bounds = boundsOf(ctx);
    const fishCount = Number(ctx.params.fishCount ?? DEFAULT_FISH_COUNT);
    const jellyfishCount = Number(ctx.params.jellyfishCount ?? DEFAULT_JELLYFISH_COUNT);
    const bubbleCount = Number(ctx.params.bubbleCount ?? DEFAULT_BUBBLE_COUNT);

    this.schools = spawnSchools(bounds);
    this.fish = Array.from({ length: fishCount }, (_, i) => spawnFish(bounds, this.schools, i));
    this.jellyfish = Array.from({ length: jellyfishCount }, () => spawnJellyfish(bounds));
    this.bubbles = Array.from({ length: bubbleCount }, () => spawnAmbientBubble(bounds, false));
    this.puffs = Array.from({ length: PUFF_POOL_SIZE }, newBubble);
    this.nextPuff = 0;
    this.wake = Array.from({ length: WAKE_POOL_SIZE }, newBubble);
    this.submarine = spawnSubmarine(bounds);
    this.rays = spawnRays();
    this.seabed = spawnSeabed();
    this.sortByDepth();
    this.frame = 0;
  }

  update(ctx: SceneContext): void {
    const bounds = boundsOf(ctx);
    const speedScale = Number(ctx.params.creatureSpeed ?? DEFAULT_CREATURE_SPEED);
    const fishCount = Number(ctx.params.fishCount ?? DEFAULT_FISH_COUNT);
    const jellyfishCount = Number(ctx.params.jellyfishCount ?? DEFAULT_JELLYFISH_COUNT);
    this.frame += 1;

    const resized = this.fish.length !== fishCount || this.jellyfish.length !== jellyfishCount;
    resizePopulation(this.fish, fishCount, () => spawnFish(bounds, this.schools, this.fish.length));
    resizePopulation(this.jellyfish, jellyfishCount, () => spawnJellyfish(bounds));

    if (resized) this.sortByDepth();

    for (const school of this.schools) school.phase += 0.006 * speedScale;
    for (const ray of this.rays) ray.phase += ray.rate;
    if (this.seabed) this.seabed.sway += 0.018;
    for (const fish of this.fish) updateFish(fish, this.fish, this.frame, bounds, speedScale);
    for (const jelly of this.jellyfish) updateJellyfish(jelly, bounds, speedScale);

    const bubbleCount = Number(ctx.params.bubbleCount ?? DEFAULT_BUBBLE_COUNT);
    resizePopulation(this.bubbles, bubbleCount, () => spawnAmbientBubble(bounds, true));
    for (const bubble of this.bubbles) {
      moveBubble(bubble, speedScale);
      if (bubble.y < -bubble.size) launchAmbientBubble(bubble, bounds, true);
    }
    movePool(this.wake, speedScale);
    // Puffs answer the player, so they keep their own pace whatever the Creature Speed.
    movePool(this.puffs, 1);

    if (this.submarine && ctx.params.submarine !== false) {
      updateSubmarine(this.submarine, bounds, speedScale, this.wake);
    }
  }

  /** Farthest first, so nearer creatures are drawn over farther ones. */
  private sortByDepth(): void {
    this.drawOrder = [...this.fish, ...this.jellyfish].sort(
      (a, b) => creatureNearness(a) - creatureNearness(b),
    );
  }

  draw(ctx: SceneContext): void {
    const { p } = ctx;
    const bounds = boundsOf(ctx);
    const waterColor = hexToRgb(String(ctx.params.waterColor ?? DEFAULT_WATER_COLOR));

    p.push();
    const scale = sceneScale(ctx);
    // Crystals and the water's bands are in canvas pixels; the rest is in scene units.
    const canvas = { width: ctx.width, visHeight: ctx.height - ctx.chromaKeyHeight };
    drawWaterBackground(p, canvas, waterColor);
    inSceneUnits(p, scale, () => {
      if (ctx.params.lightRays !== false) drawRays(p, this.rays, bounds);
      if (this.seabed && ctx.params.seabed !== false) {
        drawSeabed(p, this.seabed, bounds, waterColor);
      }
    });

    // Draw the engine's Crystals here — after the water, before the creatures — so
    // they read as behind the fish/jellyfish (their placement in the original Scene).
    ctx.drawCrystals();
    inSceneUnits(p, scale, () => {
      let submarine = ctx.params.submarine !== false ? this.submarine : null;
      for (const creature of this.drawOrder) {
        if (submarine && creatureNearness(creature) > SUB_NEARNESS) {
          drawSubmarine(p, submarine, waterColor);
          submarine = null;
        }
        if (isJellyfish(creature)) drawJellyfish(p, creature, waterColor);
        else drawFish(p, creature, waterColor);
      }
      if (submarine) drawSubmarine(p, submarine, waterColor);
      drawBubbles(p, [this.bubbles, this.wake, this.puffs], bounds.visHeight);
    });

    p.pop();
  }

  onNoteOn(event: NoteEvent, ctx: SceneContext): void {
    const { width, visHeight } = boundsOf(ctx);
    const x = crystalCenterX(event.note, width);
    // Crystals are spawned by the engine. Here one creature by the key's column answers
    // at the note's full velocity, fish close by dart away from it, and a puff of
    // bubbles bursts from the floor under the Crystal.
    const responder = findResponder(x, width, this.fish, this.jellyfish);
    const reach = width * FISH_STARTLE_REACH;
    for (const fish of this.fish) {
      const nearness = 1 - Math.abs(fish.x - x) / reach;
      if (fish === responder) startleFish(fish, x, event.velocity);
      else if (nearness > 0) {
        startleFish(fish, x, event.velocity * nearness * FISH_STARTLE_STRENGTH);
      }
    }
    for (const jelly of this.jellyfish) {
      if (jelly === responder) startleJellyfish(jelly, event.velocity);
    }

    const puffCount = Math.round(
      PUFF_MIN_BUBBLES + (PUFF_MAX_BUBBLES - PUFF_MIN_BUBBLES) * event.velocity,
    );
    for (let i = 0; i < puffCount; i++) {
      launchPuff(this.puffs[this.nextPuff], x, visHeight);
      this.nextPuff = (this.nextPuff + 1) % this.puffs.length;
    }

    // Any note lights the submarine's portholes and headlight.
    if (this.submarine) raiseBoost(this.submarine, event.velocity);
  }

  onNoteOff(): void {
    // Crystals fall on release inside the engine; the Scene has nothing to do.
  }

  teardown(): void {
    this.fish = [];
    this.jellyfish = [];
    this.schools = [];
    this.drawOrder = [];
    this.rays = [];
    this.seabed = null;
    this.bubbles = [];
    this.puffs = [];
    this.wake = [];
    this.submarine = null;
  }
}
