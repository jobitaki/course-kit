// Where the dots, arrows and names of a small graph go. The same graph always
// gets the same picture, so nothing here is random or measured on the page.
// Pure geometry, in pixels at natural size, no React.
//
// A graph is taken apart into its connected pieces. A piece that runs along
// one path is a line, one without cycles stands in layers from top to bottom,
// and anything else goes round a circle. Then each arrow takes the straightest
// way that keeps clear of the other dots, each loop the emptiest side of its
// dot, and each name the first place beside its dot where nothing is drawn.

export type Edge = readonly [from: string, to: string];
export interface Point {
  x: number;
  y: number;
}
export interface Box extends Point {
  w: number;
  h: number;
}
export interface PlacedNode extends Point {
  name: string;
  /** Where the name stands: the middle of its box. */
  label: Box;
}
export interface PlacedEdge {
  from: string;
  to: string;
  /** The line as an SVG path; it ends where the head begins. */
  path: string;
  /** The three corners of the arrowhead, the tip first. */
  head: [Point, Point, Point];
  /** Points along the line, for keeping names off it and for the tests. */
  along: Point[];
}
export interface GraphLayout {
  width: number;
  height: number;
  nodes: PlacedNode[];
  edges: PlacedEdge[];
}

/** The radius of a dot, and the size and line height of its name. */
export const DOT = 7;
export const LABEL_SIZE = 16;
const LABEL_HEIGHT = 20;
/** Room for one letter. Wider than the font's average, so that a box is never too small for its name. */
const LETTER = 9;
const TRIM = DOT + 5;
const HEAD = 10;
const LOOP = 13;
const STEP = 76;
const LAYER = 70;
/** A line wider than this is drawn from top to bottom, so that it fits a phone without getting small. */
const WIDEST = 300;
const PAD = 8;

const widthOf = (name: string): number => Math.max(1, [...name].length) * LETTER;
const add = (a: Point, b: Point, k = 1): Point => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const n1 = (x: number): number => Math.round(x * 10) / 10;
const at = (p: Point): string => `${n1(p.x)} ${n1(p.y)}`;

type Shape = "line" | "column" | "layers" | "circle";

// ---- where the dots go

/** An order in which every node has an arrow to the next, and no other arrow leads back by more than one. */
function pathOrder(nodes: string[], out: ReadonlyMap<string, ReadonlySet<string>>): string[] | null {
  if (nodes.length > 8) return null;
  const go = (path: string[]): string[] | null => {
    if (path.length === nodes.length) return path.every((a, i) => path.every((b, j) => j >= i - 1 || !out.get(a)!.has(b))) ? path : null;
    for (const next of nodes) {
      if (path.includes(next) || (path.length && !out.get(path.at(-1)!)!.has(next))) continue;
      const found = go([...path, next]);
      if (found) return found;
    }
    return null;
  };
  return go([]);
}

/** The layer of each node: one more than the last of those with an arrow to it. Null when there is a cycle. */
function layersOf(nodes: string[], out: ReadonlyMap<string, ReadonlySet<string>>): string[][] | null {
  const level = new Map(nodes.map((x) => [x, 0]));
  for (let round = 0; round <= nodes.length; round++) {
    let moved = false;
    for (const a of nodes)
      for (const b of out.get(a)!)
        if (level.get(b)! <= level.get(a)!) {
          level.set(b, level.get(a)! + 1);
          moved = true;
        }
    if (!moved) return Array.from({ length: Math.max(...level.values()) + 1 }, (_, i) => nodes.filter((x) => level.get(x) === i));
  }
  return null;
}

/** The order round the circle in which the fewest arrows cross; the given one when no other is better. */
function fewestCrossings(round: string[], edges: readonly Edge[]): string[] {
  if (round.length < 4 || round.length > 6) return round;
  const crossings = (order: string[]): number => {
    const ends = edges.map(([a, b]) => [order.indexOf(a), order.indexOf(b)].sort((x, y) => x - y) as [number, number]);
    return ends.reduce((n, [a, b], i) => n + ends.slice(i + 1).filter(([c, d]) => (a < c && c < b && b < d) || (c < a && a < d && d < b)).length, 0);
  };
  let [best, least] = [round, crossings(round)];
  const go = (order: string[], left: string[]): void => {
    if (!left.length) {
      const n = crossings(order);
      if (n < least) [best, least] = [order, n];
    } else for (const x of left) go([...order, x], left.filter((y) => y !== x));
  };
  // The first stays at the top: turning the circle changes nothing.
  if (least) go([round[0]!], round.slice(1));
  return best;
}

function place(nodes: string[], edges: readonly Edge[]): { spots: Map<string, Point>; shape: Shape } {
  const out = new Map(nodes.map((a) => [a, new Set(edges.filter(([x, y]) => x === a && y !== a).map(([, y]) => y))]));
  const line = pathOrder(nodes, out);
  if (line) {
    const gap = Math.max(STEP, ...line.slice(1).map((x, i) => (widthOf(x) + widthOf(line[i]!)) / 2 + 14));
    const wide = gap * (line.length - 1) + (widthOf(line[0]!) + widthOf(line.at(-1)!)) / 2;
    return wide <= WIDEST
      ? { spots: new Map(line.map((x, i) => [x, { x: i * gap, y: 0 }])), shape: "line" }
      : { spots: new Map(line.map((x, i) => [x, { x: 0, y: i * LAYER }])), shape: "column" };
  }
  const layers = layersOf(nodes, out);
  if (layers) {
    const spots = new Map<string, Point>();
    for (const [i, layer] of layers.entries()) {
      // Under the middle of what leads here, pushed apart where that is one place for several.
      const wish = layer.map((name, j) => {
        const from = nodes.filter((a) => out.get(a)!.has(name)).map((a) => spots.get(a)!.x);
        return { name, x: from.length ? from.reduce((s, x) => s + x, 0) / from.length : j * STEP };
      });
      wish.sort((a, b) => a.x - b.x || layer.indexOf(a.name) - layer.indexOf(b.name));
      const middle = wish.reduce((s, w) => s + w.x, 0) / wish.length;
      const xs = wish.map((w) => w.x);
      for (let j = 1; j < xs.length; j++) xs[j] = Math.max(xs[j]!, xs[j - 1]! + STEP);
      const shift = middle - xs.reduce((s, x) => s + x, 0) / xs.length;
      wish.forEach((w, j) => spots.set(w.name, { x: xs[j]! + shift, y: i * LAYER }));
    }
    return { spots, shape: "layers" };
  }
  // Round a circle, following the arrows as far as they lead, so that a ring is drawn as one.
  const round: string[] = [];
  for (let next: string | undefined = nodes[0]; next !== undefined; ) {
    round.push(next);
    next = [...out.get(next)!].find((x) => !round.includes(x)) ?? nodes.find((x) => !round.includes(x));
  }
  const best = fewestCrossings(round, edges);
  const r = Math.max(52, (STEP + 14) / (2 * Math.sin(Math.PI / round.length)));
  return { spots: new Map(best.map((x, i) => [x, { x: r * Math.sin((2 * Math.PI * i) / round.length), y: -r * Math.cos((2 * Math.PI * i) / round.length) }])), shape: "circle" };
}

// ---- how the arrows go

type Curve = [Point, Point, Point];
const curveAt = ([a, c, b]: Curve, t: number): Point => ({ x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * c.x + t * t * b.x, y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * c.y + t * t * b.y });
const samples = (f: (t: number) => Point, from = 0, to = 1, n = 24): Point[] => Array.from({ length: n + 1 }, (_, i) => f(from + ((to - from) * i) / n));

/** A head with its tip at the first point, coming from the second. */
function headAt(tip: Point, from: Point): [Point, Point, Point] {
  const len = dist(tip, from) || 1;
  const d = { x: (tip.x - from.x) / len, y: (tip.y - from.y) / len };
  const base = add(tip, d, -HEAD);
  const side = { x: -d.y, y: d.x };
  return [tip, add(base, side, HEAD * 0.45), add(base, side, -HEAD * 0.45)];
}

/** The curve from one dot to another, bent sideways by `bend` at its middle (to the left of its direction when positive). */
function bent(a: Point, b: Point, bend: number): Curve {
  const len = dist(a, b);
  return [a, { x: (a.x + b.x) / 2 + (2 * bend * (b.y - a.y)) / len, y: (a.y + b.y) / 2 - (2 * bend * (b.x - a.x)) / len }, b];
}

function drawCurve(from: string, to: string, c: Curve): PlacedEdge {
  const near = (p: Point, far: number, back: boolean): number => {
    for (let i = 1; i < 200; i++) if (dist(curveAt(c, back ? 1 - i / 200 : i / 200), p) >= far) return back ? 1 - i / 200 : i / 200;
    return 0.5;
  };
  const start = near(c[0], TRIM - 2, false);
  const tip = near(c[2], TRIM - 1, true);
  const base = near(c[2], TRIM - 1 + HEAD - 1, true);
  // The part of the curve between two times is again such a curve.
  const [p, q] = [curveAt(c, start), curveAt(c, base)];
  const mix = (s: number, t: number, k: "x" | "y") => (1 - s) * (1 - t) * c[0][k] + ((1 - s) * t + s * (1 - t)) * c[1][k] + s * t * c[2][k];
  const mid = { x: mix(start, base, "x"), y: mix(start, base, "y") };
  return { from, to, path: `M ${at(p)} Q ${at(mid)} ${at(q)}`, head: headAt(curveAt(c, tip), q), along: samples((t) => curveAt(c, t), start, tip) };
}

function drawLoop(name: string, p: Point, dir: Point): PlacedEdge {
  const mid = add(p, dir, LOOP + 7);
  const turn = Math.atan2(-dir.y, -dir.x);
  const on = (angle: number): Point => ({ x: mid.x + LOOP * Math.cos(angle), y: mid.y + LOOP * Math.sin(angle) });
  // From where the ring leaves the dot, all the way round, to where it comes back.
  let open = 0;
  while (open < Math.PI && dist(on(turn + open), p) < TRIM - 1) open += 0.02;
  const [start, end] = [turn + open, turn - open + 2 * Math.PI];
  const base = end - (HEAD - 1) / LOOP;
  const [a, b] = [on(start), on(base)];
  return { from: name, to: name, path: `M ${at(a)} A ${LOOP} ${LOOP} 0 ${base - start > Math.PI ? 1 : 0} 1 ${at(b)}`, head: headAt(on(end), b), along: samples(on, start, end) };
}

const EIGHT: Point[] = [[0, -1], [0, 1], [1, 0], [-1, 0], [1, -1], [-1, -1], [1, 1], [-1, 1]].map(([x, y]) => ({ x: x! / Math.hypot(x!, y!), y: y! / Math.hypot(x!, y!) }));

function route(spots: ReadonlyMap<string, Point>, edges: readonly Edge[], shape: Shape): PlacedEdge[] {
  const has = (a: string, b: string) => edges.some(([x, y]) => x === a && y === b);
  const clear = (points: readonly Point[], except: readonly string[]): number =>
    Math.min(99, ...[...spots].filter(([x]) => !except.includes(x)).flatMap(([, p]) => points.map((q) => dist(p, q))));
  const drawn = new Map<Edge, PlacedEdge>();
  for (const e of edges) {
    const [from, to] = e;
    if (from === to) continue;
    const [a, b] = [spots.get(from)!, spots.get(to)!];
    const len = dist(a, b);
    if (has(to, from)) {
      // There and back are two arrows: each keeps to its own left.
      drawn.set(e, drawCurve(from, to, bent(a, b, Math.max(12, len * 0.14))));
      continue;
    }
    // Straight if nothing is in the way, else round it: above a line, and left of a column.
    const up = shape === "column" ? (b.y > a.y ? -1 : 1) : b.x >= a.x ? 1 : -1;
    const ways = [0, ...[0.2, 0.28, 0.38, 0.5].flatMap((k) => [k * len * up, -k * len * up])].map((bend) => drawCurve(from, to, bent(a, b, bend)));
    const room = ways.map((w) => clear(w.along, [from, to]));
    drawn.set(e, ways[room.findIndex((r) => r >= DOT + 12)] ?? ways[room.indexOf(Math.max(...room))]!);
  }
  const lines = [...drawn.values()].flatMap((d) => d.along);
  const middle = [...spots.values()].reduce((s, p) => add(s, p, 1 / spots.size), { x: 0, y: 0 });
  for (const e of edges) {
    const [name, to] = e;
    if (name !== to) continue;
    const p = spots.get(name)!;
    const away = dist(p, middle);
    const outward: Point[] = shape === "circle" && away > 1 ? [{ x: (p.x - middle.x) / away, y: (p.y - middle.y) / away }] : [];
    const ways = [...outward, ...EIGHT].map((d) => drawLoop(name, p, d));
    const room = ways.map((w) => Math.min(clear(w.along, [name]), ...lines.flatMap((q) => w.along.map((s) => dist(s, q)))));
    drawn.set(e, ways[room.findIndex((r) => r >= 6)] ?? ways[room.indexOf(Math.max(...room))]!);
  }
  return edges.map((e) => drawn.get(e)!);
}

// ---- where the names go

const boxesMeet = (a: Box, b: Box): boolean => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;
const boxHolds = (b: Box, p: Point, more = 0): boolean => Math.abs(p.x - b.x) <= b.w / 2 + more && Math.abs(p.y - b.y) <= b.h / 2 + more;

function nameAll(spots: ReadonlyMap<string, Point>, edges: readonly PlacedEdge[], shape: Shape): PlacedNode[] {
  const ink = edges.flatMap((e) => [...e.along, ...e.head]);
  const middle = [...spots.values()].reduce((s, p) => add(s, p, 1 / spots.size), { x: 0, y: 0 });
  // The names of a line stand in one row, as near below it as its arrows allow.
  if (shape === "line")
    for (const far of [0, 5, 10, 15, 20, 26, 32]) {
      const row = [...spots].map(([name, p]): PlacedNode => ({ name, ...p, label: { x: p.x, y: p.y + LABEL_HEIGHT / 2 + DOT + 3 + far, w: widthOf(name), h: LABEL_HEIGHT } }));
      if (!row.some((n) => ink.some((q) => boxHolds(n.label, q, 1)))) return row;
    }
  const out: PlacedNode[] = [];
  for (const [name, p] of spots) {
    const [w, h] = [widthOf(name), LABEL_HEIGHT];
    const beside = (dx: number, dy: number, far = 0): Box => ({ x: p.x + dx * (w / 2 + DOT + 5 + far), y: p.y + dy * (h / 2 + DOT + 3 + far), w, h });
    const side = p.x < middle.x - 1 ? -1 : 1;
    const below = p.y >= middle.y - 1 ? 1 : -1;
    const first: [number, number][] =
      shape === "line" ? [[0, 1], [0, -1]] : shape === "column" ? [[1, 0], [-1, 0]] : shape === "circle" ? [[0, below], [side, 0]] : [[side, 0], [-side, 0], [0, below]];
    const near: [number, number][] = [...first, [0, 1], [0, -1], [side, 0], [-side, 0], [side, below], [side, -below], [-side, below], [-side, -below]];
    // Farther out, past a loop, when all the near places are taken.
    const places = [0, 12, 26].flatMap((far) => near.map(([x, y]) => beside(x, y, far)));
    const trouble = (b: Box): number =>
      ink.filter((q) => boxHolds(b, q, 2)).length + 50 * [...spots.values()].filter((q) => boxHolds(b, q, DOT + 2)).length + 50 * out.filter((o) => boxesMeet(b, o.label)).length;
    const found = places.map(trouble);
    out.push({ name, ...p, label: places[found.indexOf(Math.min(...found))]! });
  }
  return out;
}

// ---- the whole picture

/** The pieces of the graph that arrows hold together, each in the order of `nodes`. */
function pieces(nodes: readonly string[], edges: readonly Edge[]): string[][] {
  const of = new Map(nodes.map((x, i) => [x, i]));
  for (let again = true; again; ) {
    again = false;
    for (const [a, b] of edges) {
      const low = Math.min(of.get(a)!, of.get(b)!);
      if (of.get(a) !== low || of.get(b) !== low) again = true;
      of.set(a, low).set(b, low);
    }
  }
  return nodes.flatMap((x, i) => (of.get(x) === i ? [nodes.filter((y) => of.get(y) === i)] : []));
}

const moved = (e: PlacedEdge, d: Point): PlacedEdge => ({
  ...e,
  // Every pair of numbers that is a place moves; the arc's own numbers (its size and flags) stay.
  path: e.path.replace(/A \S+ \S+ \S+ \S+ \S+ |([-\d.]+) ([-\d.]+)/g, (all: string, x?: string, y?: string) => (x === undefined ? all : `${n1(Number(x) + d.x)} ${n1(Number(y) + d.y)}`)),
  head: [add(e.head[0], d), add(e.head[1], d), add(e.head[2], d)],
  along: e.along.map((p) => add(p, d)),
});

/** Lays a graph out. Arrows to or from something that is no node are left out, and so is a second arrow with the same ends. */
export function layoutGraph(names: readonly string[], arrows: readonly Edge[]): GraphLayout {
  const nodes = [...new Set(names)];
  const edges = arrows.filter(([a, b], i) => nodes.includes(a) && nodes.includes(b) && arrows.findIndex(([x, y]) => x === a && y === b) === i);
  const out: { nodes: PlacedNode[]; edges: PlacedEdge[] } = { nodes: [], edges: [] };
  let [right, bottom, x, y] = [0, 0, PAD, PAD];
  for (const piece of pieces(nodes, edges)) {
    const mine = edges.filter(([a]) => piece.includes(a));
    const { spots, shape } = place(piece, mine);
    const lines = route(spots, mine, shape);
    const dots = nameAll(spots, lines, shape);
    const ink = [...lines.flatMap((e) => [...e.along, ...e.head]), ...dots.flatMap((d) => [{ x: d.x - DOT - 5, y: d.y - DOT - 5 }, { x: d.x + DOT + 5, y: d.y + DOT + 5 }, { x: d.label.x - d.label.w / 2, y: d.label.y - d.label.h / 2 }, { x: d.label.x + d.label.w / 2, y: d.label.y + d.label.h / 2 }])];
    const [left, top] = [Math.min(...ink.map((p) => p.x)), Math.min(...ink.map((p) => p.y))];
    const [w, h] = [Math.max(...ink.map((p) => p.x)) - left, Math.max(...ink.map((p) => p.y)) - top];
    // Pieces stand side by side, and start a new row when that gets too wide.
    if (x > PAD && x + w > WIDEST + 2 * PAD) [x, y] = [PAD, bottom + 18];
    const d = { x: x - left, y: y - top };
    out.nodes.push(...dots.map((n) => ({ ...n, ...add(n, d), label: { ...n.label, ...add(n.label, d) } })));
    out.edges.push(...lines.map((e) => moved(e, d)));
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
    x += w + 40;
  }
  // As the caller gave them, whatever order they were placed in.
  out.nodes.sort((a, b) => nodes.indexOf(a.name) - nodes.indexOf(b.name));
  out.edges.sort((a, b) => edges.findIndex(([x, y]) => x === a.from && y === a.to) - edges.findIndex(([x, y]) => x === b.from && y === b.to));
  return { width: Math.ceil(right + PAD), height: Math.ceil(bottom + PAD), ...out };
}

/** How the picture is laid out when every arrow there could be is there. What is drawn of it can then change without anything moving. */
export const layoutForAll = (names: readonly string[]): GraphLayout => layoutGraph(names, names.flatMap((a) => names.map((b): Edge => [a, b])));
