/** The subset of a p5 instance the engine needs. Lets tests inject a stub. */
export interface P5Like {
  width: number;
  height: number;
  setup?: () => void;
  draw?: () => void;
  /** Cursor position in sketch/buffer coordinates (p5 already un-scales CSS sizing). */
  mouseX: number;
  mouseY: number;
  /** Assignable pointer callbacks p5 invokes; the engine wires the Virtual Input's click surface. */
  mousePressed?: () => void;
  mouseDragged?: () => void;
  createCanvas(w: number, h: number): void;
  resizeCanvas(w: number, h: number): void;
  noStroke(): void;
  stroke(...args: number[]): void;
  strokeWeight(weight: number): void;
  /** p5's `strokeCap`: pass p5's `ROUND` (`'round'`), `SQUARE` (`'butt'`) or `PROJECT` (`'square'`). */
  strokeCap(cap: 'round' | 'butt' | 'square'): void;
  background(...args: number[]): void;
  fill(...args: number[]): void;
  noFill(): void;
  /** p5's `rect`, including its optional corner radii (one for every corner, or one per corner). */
  rect(x: number, y: number, w: number, h: number, ...radii: number[]): void;
  line(x1: number, y1: number, x2: number, y2: number): void;
  ellipse(x: number, y: number, w: number, h: number): void;
  triangle(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void;
  beginShape(): void;
  /**
   * p5's `vertex`. With `moveTo` true it starts a new, unconnected sub-path, so one
   * shape can stroke many separate segments that share a style in a single pass.
   */
  vertex(x: number, y: number, moveTo?: boolean): void;
  /** p5's `endShape`; pass p5's `CLOSE` constant (`'close'`) to join the last vertex to the first. */
  endShape(mode?: string): void;
  text(str: string, x: number, y: number): void;
  textAlign(horizAlign: string, vertAlign?: string): void;
  textSize(size: number): void;
  push(): void;
  pop(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  scale(factor: number): void;
  millis(): number;
  remove(): void;
}

export type P5Sketch = (p: P5Like) => void;

export type P5Factory = (sketch: P5Sketch, node: HTMLElement) => P5Like;
