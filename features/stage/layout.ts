import { stageConfig, type Density, type LayoutLeaf, type LayoutNode, type StageConfig, type ViewName } from './config';
import { PLATE_ORDER, carrierKey, type CarrierKind, type PlateId, type StageState } from './state';

export type Rect = { x: number; y: number; w: number; h: number };
export type Size = { w: number; h: number };
export type PlateMode = Density | 'hidden';
/**
 * A carrier is a sub-plate of its owner plate: a cell of a summary, a row (or card) of the open list,
 * a line of an index, or folded away. The open detail is a plate of its own that grows out of it.
 */
export type ItemMode = 'cell' | 'row' | 'index' | 'folded';

/** The plate each kind of carrier belongs to. */
export const ITEM_OWNER: Record<CarrierKind, PlateId> = { event: 'events', artist: 'artists' };

/** The view a state shows, or null off the stage. */
export function viewName(state: StageState): ViewName | null {
  switch (state.view) {
    case 'home':
      return 'home';
    case 'session':
      return 'session';
    case 'artist':
      return 'artist';
    case 'plate':
      // The next-session and Instagram plates have no view of their own: they are only ever seen from the home.
      return state.plate === 'next' || state.plate === 'instagram' ? 'home' : state.plate;
    default:
      return null;
  }
}

/** Sizes in px. The fluid ones follow the same clamps as the CSS tokens of the same role. */
export interface StageMetrics {
  gap: number;
  pad: number;
  /** Default head heights by density, used until the real heads have been measured. */
  head: Record<'hero' | 'panel' | 'index', number>;
  pagerH: number;
  /** The leading row of a list (the next session in the directory) at its tallest. */
  leadRowH: number;
  rowH: number;
  /** A row narrower than `narrowRowW` lays out on three lines and needs this height instead. */
  rowHNarrow: number;
  narrowRowW: number;
  rowGap: number;
  cellMinW: number;
  cellH: number;
  panelCellH: number;
  indexRowH: number;
  /** Most cells a summary plate shows, and in how many columns, per kind. */
  panelCells: Record<CarrierKind, { max: number; columns: number; fill: boolean }>;
  /** Distance a list row travels while paging in or out. */
  pageShift: number;
  /**
   * On a narrow stage, how tall a plate of each density (and the back card) is on a sheet that is
   * not the view's main one: such a sheet is only as tall as its plates, not a whole window.
   */
  natural: Record<'chip' | 'nextChip' | 'tile' | 'panel' | 'index' | 'back' | 'signal' | 'log' | 'about' | 'merch', number>;
  /** Most index lines a narrow stage's index sheet is sized for. */
  naturalIndexLines: number;
}

const clamp = (min: number, value: number, max: number) => Math.min(max, Math.max(min, value));

export function stageMetrics(viewportW: number): StageMetrics {
  return {
    gap: clamp(8, viewportW * 0.007, 12), // --gap
    pad: clamp(16, viewportW * 0.015, 28), // --pad
    head: { hero: 120, panel: 96, index: 72 },
    pagerH: 56,
    leadRowH: 300,
    rowH: viewportW < 1280 ? 84 : 92,
    rowHNarrow: 124,
    narrowRowW: 760,
    // Sub-plates sit flush against each other and the plate's edges; plates keep their gap.
    rowGap: 0,
    cellMinW: 200,
    // A phone's roster is a column of two-line cards.
    cellH: viewportW < 500 ? 56 : 108,
    panelCellH: 52,
    indexRowH: 44,
    // A summary's few session cells fill their plate whole, however tall (`fill`).
    panelCells: { event: { max: 4, columns: 1, fill: true }, artist: { max: 10, columns: 2, fill: false } },
    pageShift: 12,
    // back: a phone's back bar, one low line;
    // nextChip: the wordmark bar over the session line (stacked, above the chip's side-by-side height);
    // signal: name, line and tags; log: its band and three node rows (LogPlate's NODE_ROW); about and merch: band and a line.
    natural: { chip: 72, nextChip: 124, tile: 220, panel: 360, index: 320, back: 44, signal: 180, log: 248, about: 180, merch: 180 },
    naturalIndexLines: 8,
  };
}

/** A kind's carriers in list order, and the list page the address asks for. */
export interface ItemList {
  order: readonly string[];
  page?: number;
  /** The first item leads its list: on a wide first page it takes a tall row of its own. */
  lead?: boolean;
}

/**
 * How the current view escaped content that did not fit, grown step by step from measurements:
 * the open plate first gets the first sheet to itself (`alone`), other plates that spill move to a
 * sheet of their own (`moved`), and a plate alone on a sheet that still spills makes that sheet
 * taller (`grow`, extra px). Keyed by leaf: a plate id, or `detail`.
 */
export interface Spill {
  alone: boolean;
  moved: PlateId[];
  grow: Partial<Record<PlateId | 'detail', number>>;
}
export const NO_SPILL: Spill = { alone: false, moved: [], grow: {} };

export interface LayoutInput {
  items?: Partial<Record<CarrierKind, ItemList>>;
  spill?: Spill;
  /** Space between sheets (the frame padding above and below each), px. */
  sheetGap?: number;
  /** Measured head heights (px from the plate's top to where its carriers may start). */
  heads?: Partial<Record<PlateId, number>>;
  /** Defaults to the stage width; fluid gaps follow the viewport like the CSS does. */
  viewportW?: number;
  /** The back card leads home: a narrow back bar then needs no home key beside it. */
  backsHome?: boolean;
  metrics?: Partial<StageMetrics>;
  config?: StageConfig;
}

export interface PlacedItem {
  /** On the stage. */
  rect: Rect;
  /** Inside its owner plate: sub-plates ride with the plate and only re-tile within it. */
  rel: Rect;
  mode: ItemMode;
  visible: boolean;
  /** Position among the shown items of its kind, for staggered arrival. */
  order: number;
  /** The line of the detail that is open (an index keeps it, marked current). */
  current?: boolean;
  /** The tall first row of a list whose first item leads (see ItemList.lead). */
  lead?: boolean;
}

export interface ListInfo {
  perPage: number;
  pages: number;
  /** The requested page, clamped to the pages there are. */
  page: number;
}

export interface StageLayout {
  view: ViewName | null;
  /** Screens the view spans, top to bottom; the page snaps from one to the next. */
  sheets: { y: number; h: number }[];
  /** Which sheet each leaf landed on (plate id, `detail` or `back`). */
  sheetOf: Partial<Record<PlateId | 'detail' | 'back' | 'home', number>>;
  plates: Record<PlateId, { mode: PlateMode; rect: Rect }>;
  detail: Rect | null;
  /** The card back to the previous view; null on the home. */
  back: Rect | null;
  /** The key straight home, at the right end of the band (or a phone's back bar); null on the home. */
  home: Rect | null;
  /** Keyed by carrier key (`event:TRM-02`). */
  items: Record<string, PlacedItem>;
  /** Paging of the open list, when a list is open. */
  list: (ListInfo & { kind: CarrierKind; pager: Rect }) | null;
  /** The detail that is open, if any, and which carrier it belongs to. */
  open: { kind: CarrierKind; id: string } | null;
  /** False when a shown element would leave the stage. The stage does not read it (content that
   * spills escalates instead, see Stage); the layout tests check every tiling with it. */
  fits: boolean;
}

// Rects are built from rounded edges, so neighbours share an exact edge and never overlap by a
// sub-pixel.
const edges = (x0: number, y0: number, x1: number, y1: number): Rect => {
  const x = Math.round(x0);
  const y = Math.round(y0);
  return { x, y, w: Math.round(x1) - x, h: Math.round(y1) - y };
};
const shift = (rect: Rect, dy: number): Rect => ({ ...rect, y: rect.y + dy });

/**
 * Splits `length` into parts by weight, with `gap` between them. Returns [start, end] pairs. A
 * negative weight is a fixed size in px (the band's height, the back card's width); the positive
 * weights share what is left.
 */
function split(start: number, length: number, weights: readonly number[], gap: number): [number, number][] {
  const fixed = weights.reduce((sum, weight) => sum + (weight < 0 ? -weight : 0), 0);
  const free = Math.max(0, length - gap * (weights.length - 1) - fixed);
  const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0) || 1;
  const out: [number, number][] = [];
  let cursor = start;
  weights.forEach((weight, index) => {
    const size = weight < 0 ? -weight : (free * weight) / total;
    const end = index === weights.length - 1 ? start + length : cursor + size;
    out.push([cursor, end]);
    cursor = end + gap;
  });
  return out;
}

const isLeaf = (node: LayoutNode | LayoutLeaf): node is LayoutLeaf => !('dir' in node);

/** Solves a tiling into leaf rects. */
export function tile(node: LayoutNode, area: Rect, gap: number, out: [LayoutLeaf, Rect][] = []): [LayoutLeaf, Rect][] {
  const along = node.dir === 'row' ? area.w : area.h;
  const spans = split(node.dir === 'row' ? area.x : area.y, along, node.parts.map(([weight]) => weight), node.gap ?? gap);
  node.parts.forEach(([, child], index) => {
    const [a, b] = spans[index];
    const rect = node.dir === 'row' ? edges(a, area.y, b, area.y + area.h) : edges(area.x, a, area.x + area.w, b);
    if (isLeaf(child)) out.push([child, rect]);
    else tile(child, rect, gap, out);
  });
  return out;
}

/** A list row's height: taller in a plate narrow enough for the row to stack its lines. */
export const rowHeight = (areaW: number, m: StageMetrics) => (areaW < m.narrowRowW ? m.rowHNarrow : m.rowH);

/** Rows fill the plate below its head; how many fit decides the page size (at least one). */
export function listRowsPerPage(areaH: number, head: number, m: StageMetrics, areaW = Infinity): number {
  return Math.max(1, Math.floor((areaH - head - m.pagerH + m.rowGap) / (rowHeight(areaW, m) + m.rowGap)));
}

/**
 * How tall flush sub-plates are, so they fill their plate instead of leaving a strip under them:
 * `fit` rows fit at the `base` height in `avail`. A full run shares out what is left below the
 * last whole row (the page size does not change); a run of only `used` rows (a short single-page
 * list, a summary with few cells) grows to fill the plate, but to twice its own height at most.
 */
export function fillHeight(avail: number, base: number, fit: number, used = fit): number {
  if (fit <= 0) return base;
  const even = avail / fit;
  if (used <= 0 || used >= fit) return even;
  return Math.max(even, Math.min(avail / used, base * 2));
}

/**
 * Rects of `count` sub-plates in `cols` columns from `top`, each `h` tall and flush; a last row
 * that is not full widens its cells to the plate's width, so no hole is left at its end.
 */
function gridRects(x: number, w: number, top: number, cols: number, h: number, count: number, shown = count): Rect[] {
  const columns = split(x, w, Array.from({ length: cols }, () => 1), 0);
  const lastRow = Math.floor((Math.max(1, shown) - 1) / cols);
  const inLast = shown - lastRow * cols;
  const lastColumns = inLast > 0 && inLast < cols ? split(x, w, Array.from({ length: inLast }, () => 1), 0) : columns;
  return Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / cols);
    const [x0, x1] = (row === lastRow ? lastColumns : columns)[index % cols] ?? columns[index % cols];
    const y = top + row * h;
    return edges(x0, y, x1, y + h);
  });
}

/**
 * Slot rects of one list page, flush from edge to edge: rows for events, a grid of cards for
 * artists. `shown` is how many sit on this page; `single` says the list has one page only, so a
 * short list may stretch (see `fillHeight`).
 */
function listSlots(kind: CarrierKind, area: Rect, head: number, m: StageMetrics, shown = Infinity, single = false, lead = false): Rect[] {
  const top = area.y + head;
  const avail = area.h - head - m.pagerH;
  if (kind === 'event' && lead) {
    // The leading session's row: near half the list, 300px at most, the other rows under it.
    const rowH = rowHeight(area.w, m);
    const leadH = Math.min(m.leadRowH, Math.max(rowH * 1.6, avail * 0.46));
    const rest = avail - leadH;
    const fit = Math.max(0, Math.floor(rest / rowH));
    const h = fillHeight(rest, rowH, fit, single ? Math.min(shown - 1, fit) : fit);
    return [edges(area.x, top, area.x + area.w, top + leadH), ...gridRects(area.x, area.w, top + leadH, 1, h, fit)];
  }
  if (kind === 'event') {
    const fit = listRowsPerPage(area.h, head, m, area.w);
    const h = fillHeight(avail, rowHeight(area.w, m), fit, single ? Math.min(shown, fit) : fit);
    return gridRects(area.x, area.w, top, 1, h, fit);
  }
  const fitCols = Math.max(1, Math.floor(area.w / m.cellMinW));
  // A roster on one page has no pager: its cells run to the plate's foot.
  const room = single && shown <= fitCols * Math.max(1, Math.floor((avail + m.pagerH) / m.cellH)) ? avail + m.pagerH : avail;
  const rows = Math.max(1, Math.floor(room / m.cellH));
  // A roster on one page takes no more columns than it needs to fill the rows it has (four at
  // least, as many as fit at most), so a short roster fills the plate instead of leaving a gap.
  const cols = single ? Math.min(fitCols, Math.max(4, Math.ceil(shown / rows))) : fitCols;
  const onPage = Math.min(shown, cols * rows);
  const used = single ? Math.ceil(onPage / cols) : rows;
  // Three rows or more of one page share the whole plate; fewer grow to twice their height at most.
  const h = single && used >= 3 ? room / used : fillHeight(room, m.cellH, rows, used);
  return gridRects(area.x, area.w, top, cols, h, cols * rows, onPage);
}

/** Cells under a summary plate's head, flush, as many as fit up to the kind's max, filling the plate. */
function panelSlots(kind: CarrierKind, plate: Rect, head: number, m: StageMetrics, total: number): Rect[] {
  const { max, columns, fill } = m.panelCells[kind];
  const avail = plate.h - head;
  const rows = Math.max(0, Math.floor(avail / m.panelCellH));
  const count = Math.min(max, rows * columns, total);
  if (!count) return [];
  const used = Math.ceil(count / columns);
  const h = fill ? avail / used : fillHeight(avail, m.panelCellH, rows, used);
  return gridRects(plate.x, plate.w, plate.y + head, columns, h, count);
}

/** Lines of an index under its head, flush, filling the plate (see `fillHeight`). */
function indexSlots(plate: Rect, head: number, m: StageMetrics, total: number): Rect[] {
  const avail = plate.h - head;
  const fit = Math.max(0, Math.floor(avail / m.indexRowH));
  const h = fillHeight(avail, m.indexRowH, fit, Math.min(total, fit));
  return gridRects(plate.x, plate.w, plate.y + head, 1, h, fit);
}

type LeafKey = PlateId | 'detail' | 'back' | 'home';
const leafKey = (leaf: LayoutLeaf): LeafKey => ('plate' in leaf ? leaf.plate : leaf.slot);

/** The tree without the leaves `drop` names; empty splits disappear. */
function prune(node: LayoutNode, drop: (key: LeafKey) => boolean): LayoutNode | null {
  const parts = node.parts
    .map(([weight, child]) => [weight, isLeaf(child) ? (drop(leafKey(child)) ? null : child) : prune(child, drop)] as const)
    .filter((part): part is readonly [number, LayoutNode | LayoutLeaf] => part[1] !== null)
    .map(([weight, child]) => [weight, child] as [number, LayoutNode | LayoutLeaf]);
  return parts.length ? { ...node, parts } : null;
}
const leavesOf = (node: LayoutNode): LayoutLeaf[] => node.parts.flatMap(([, child]) => (isLeaf(child) ? [child] : leavesOf(child)));
/** The same leaves stacked top to bottom, for narrow screens. */
const stacked = (node: LayoutNode): LayoutNode => ({ dir: 'col', parts: leavesOf(node).map(leaf => [1, leaf] as [number, LayoutLeaf]) });
const wrap = (node: LayoutNode | LayoutLeaf): LayoutNode => (isLeaf(node) ? { dir: 'col', parts: [[1, node]] } : node);
/** The view's main leaf: the open detail, else the hero plate. */
function primaryOf(tree: LayoutNode): LeafKey | null {
  const leaves = leavesOf(tree);
  const detail = leaves.find(leaf => 'slot' in leaf && leaf.slot === 'detail');
  if (detail) return 'detail';
  const hero = leaves.find(leaf => 'plate' in leaf && leaf.density === 'hero');
  return hero && 'plate' in hero ? hero.plate : null;
}

/**
 * Where a box sets out from when the page jumps between two views (a new scene starts at its top):
 * from where it was on screen; from just beyond the window's edge when it comes in from off screen;
 * from where it ends (so it does not cross the window) when it is off screen before and after.
 * Null when nothing changes. Rects and window tops are in stage coordinates.
 */
export function setOutRect(from: Rect, to: Rect, windowBefore: number, windowAfter: number, height: number): Rect | null {
  const seen = (rect: Rect, top: number) => rect.y + rect.h > top && rect.y < top + height;
  const shift = windowBefore - windowAfter;
  const seenBefore = seen(from, windowBefore);
  if (!seenBefore && !seen(to, windowAfter)) return to;
  if (!seenBefore) return { ...from, y: from.y - shift > windowAfter ? windowAfter + height + 8 : windowAfter - from.h - 8 };
  return shift ? { ...from, y: from.y - shift } : null;
}

/** Below this stage width the tiling does not fit side by side; its columns become sheets. */
export const NARROW_W = 900;
/** Width of the home key at the end of a narrow stage's back bar, px. */
export const HOME_KEY_W = 84;

/**
 * The sheets a view spans. The first sheet holds the view's tiling; on a narrow stage the
 * tiling's columns each become a sheet, the main one first. Spilled plates follow on sheets of
 * their own.
 */
/** A sheet's tiling; `h` is set for a narrow stage's secondary sheet, as tall as its plates. */
/** `joined`: a sheet that carries on the column above it, a plate's gap apart rather than a sheet's. */
type SheetTree = { tree: LayoutNode; h?: number; joined?: boolean };

/** What a narrow stage's secondary sheets need to know to be as tall as their plates. */
type NaturalInput = { counts: Partial<Record<CarrierKind, number>>; heads: Partial<Record<PlateId, number>> };

/**
 * How tall a plate is on a narrow stage's secondary sheet: a directory summary or index is its head
 * and the cells or lines it really has; the others take their density's (or their own) height.
 */
function naturalHeight(leaf: LayoutLeaf, stage: Size, m: StageMetrics, input: NaturalInput): number {
  if ('slot' in leaf) return leaf.slot === 'back' ? m.natural.back : leaf.slot === 'home' ? 0 : stage.h;
  const { plate, density } = leaf;
  if (density === 'hero') return stage.h;
  if (density === 'chip') return plate === 'next' ? m.natural.nextChip : m.natural.chip;
  const kind = plate === 'events' ? 'event' : plate === 'artists' ? 'artist' : null;
  const count = kind ? input.counts[kind] : undefined;
  if (kind && count !== undefined && (density === 'panel' || density === 'index')) {
    if (density === 'index') return (input.heads[plate] ?? m.head.index) + Math.max(1, Math.min(count, m.naturalIndexLines)) * m.indexRowH;
    const { max, columns } = m.panelCells[kind];
    return (input.heads[plate] ?? m.head.panel) + Math.max(1, Math.ceil(Math.min(count, max) / columns)) * m.panelCellH;
  }
  if (plate === 'signal' || plate === 'log' || plate === 'about' || plate === 'merch') return m.natural[plate];
  return m.natural[density];
}

function sheetTrees(tree: LayoutNode, stage: Size, spill: Spill, m: StageMetrics, input: NaturalInput): SheetTree[] {
  const primary = primaryOf(tree);
  const moved = new Set<LeafKey>(spill.moved.filter(id => id !== primary));
  const own = [...moved].map(key => ({ tree: wrap(leavesOf(tree).find(leaf => leafKey(leaf) === key)!) }));
  // On a narrow stage the band is a back bar alone (computeLayout takes the home key out of it).
  const rest = prune(tree, key => moved.has(key) || (stage.w < NARROW_W && key === 'home'));
  if (!rest) return own;
  const hasBack = leavesOf(rest).some(leaf => leafKey(leaf) === 'back');
  const primaryLeaf = leavesOf(rest).find(leaf => leafKey(leaf) === primary);
  const alone = (node: LayoutLeaf): LayoutNode => (hasBack ? { dir: 'col', parts: [[10, { slot: 'back' }], [90, node]] } : wrap(node));
  if (stage.w < NARROW_W) {
    // Each top-level part becomes a sheet (stacked), the one with the main leaf first. The main sheet
    // is a window tall under a back card of its natural height; the others are as tall as their
    // plates at their natural heights, so a column of chips is not stretched over a whole window.
    const naturalOf = (leaf: LayoutLeaf) => naturalHeight(leaf, stage, m, input);
    const natural = (node: LayoutNode): SheetTree => {
      const leaves = leavesOf(node);
      const heights = leaves.map(naturalOf);
      return { tree: { dir: 'col', parts: leaves.map((leaf, index) => [heights[index], leaf]) }, h: heights.reduce((sum, h) => sum + h, 0) + m.gap * (leaves.length - 1) };
    };
    const main = (node: LayoutLeaf): SheetTree =>
      hasBack ? { tree: { dir: 'col', parts: [[m.natural.back, { slot: 'back' }], [stage.h - m.natural.back - m.gap, node]] } } : { tree: wrap(node) };
    const others = prune(rest, key => key === primary || key === 'back');
    const parts = others && others.dir === 'row' ? others.parts.map(([, child]) => natural(isLeaf(child) ? wrap(child) : stacked(child))) : others ? [natural(stacked(others))] : [];
    // The sheets under the main one read as one column of plates: each after the first follows the
    // one above it a plate's gap apart, not a sheet's.
    return [...(primaryLeaf ? [main(primaryLeaf)] : []), ...parts.map((part, index) => (index ? { ...part, joined: true } : part)), ...own];
  }
  // A band keeps its chips: the open leaf grows under it instead (see computeLayout).
  if (spill.alone && primaryLeaf && !bandOf(rest)) {
    const others = prune(rest, key => key === primary || key === 'back');
    return [{ tree: alone(primaryLeaf) }, ...(others ? [{ tree: others }] : []), ...own];
  }
  return [{ tree: rest }, ...own];
}

const inside = (rect: Rect, w: number) => rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= w;

/**
 * A band tiling: the way back with the other plates as chips over the open leaf alone (every open
 * view on a wide stage). Its leaf grows below the band instead of leaving the chips for a sheet.
 */
function bandOf(tree: LayoutNode): LayoutLeaf | null {
  const [first, second] = tree.parts;
  if (tree.dir !== 'col' || tree.parts.length !== 2 || isLeaf(first[1]) || !isLeaf(second[1])) return null;
  return leavesOf(first[1]).some(leaf => leafKey(leaf) === 'back') ? second[1] : null;
}

/**
 * A sheet that grows for a long plate keeps its back card (or band) at the height it had on the
 * sheet as tiled (the split is by weight, so the card would otherwise swell with the plate); the
 * plate under it takes all of the added height.
 */
function keepBack(tree: LayoutNode, base: number, h: number, gap: number): LayoutNode {
  const [first, second] = tree.parts;
  const backCard = isLeaf(first[1]) && leafKey(first[1]) === 'back';
  if (tree.dir !== 'col' || tree.parts.length !== 2 || !(backCard || bandOf(tree))) return tree;
  const back = first[0] < 0 ? -first[0] : ((base - gap) * first[0]) / (first[0] + Math.max(0, second[0]));
  return { dir: 'col', parts: [[-back, first[1]], [1, second[1]]] };
}

/**
 * Where every plate and carrier sits for a state. Pure and deterministic: it reads no DOM (head
 * heights and spills come in measured), so the same inputs always give the same rects.
 */
export function computeLayout(state: StageState, stage: Size, input: LayoutInput = {}): StageLayout {
  const config = input.config ?? stageConfig;
  const m = { ...stageMetrics(input.viewportW ?? stage.w), ...input.metrics };
  const spill = input.spill ?? NO_SPILL;
  const sheetGap = input.sheetGap ?? 20;
  const view = viewName(state);
  const plates = {} as StageLayout['plates'];
  const sheets: StageLayout['sheets'] = [];
  const sheetOf: StageLayout['sheetOf'] = {};
  let detail: Rect | null = null;
  let back: Rect | null = null;
  let home: Rect | null = null;
  let y = 0;
  const natural = {
    counts: { event: input.items?.event?.order.length, artist: input.items?.artist?.order.length },
    heads: input.heads ?? {},
  };
  const tiling = (stage.w < NARROW_W && config.narrow[view ?? 'home']) || config.layouts[view ?? 'home'];
  sheetTrees(tiling, stage, spill, m, natural).forEach(({ tree, h: natural, joined }, index) => {
    if (joined && index) y += m.gap - sheetGap;
    // A sheet with a single leaf (or a band over one) grows by what that leaf still needs.
    const only = leavesOf(tree).filter(leaf => leafKey(leaf) !== 'back');
    const grower = only.length === 1 ? only[0] : bandOf(tree);
    const grow = grower ? spill.grow[leafKey(grower) as PlateId | 'detail'] ?? 0 : 0;
    const h = (natural ?? stage.h) + grow;
    sheets.push({ y, h });
    for (const [leaf, rect] of tile(grow > 0 ? keepBack(tree, natural ?? stage.h, h, m.gap) : tree, { x: 0, y, w: stage.w, h }, m.gap)) {
      sheetOf[leafKey(leaf)] = index;
      if ('plate' in leaf) plates[leaf.plate] = { mode: view ? leaf.density : 'hidden', rect };
      else if (leaf.slot === 'detail') detail = rect;
      else if (leaf.slot === 'home') home = rect;
      else back = rect;
    }
    y += h + sheetGap;
  });
  // A plate a tiling forgot still exists; it waits folded where it would be on the home.
  const homeLeaves = tile(config.layouts.home, { x: 0, y: 0, w: stage.w, h: stage.h }, m.gap);
  for (const id of PLATE_ORDER) {
    if (plates[id]) continue;
    const fallback = homeLeaves.find(([leaf]) => 'plate' in leaf && leaf.plate === id)?.[1] ?? { x: 0, y: 0, w: 0, h: 0 };
    plates[id] = { mode: 'hidden', rect: fallback };
  }

  const items: Record<string, PlacedItem> = {};
  let list: StageLayout['list'] = null;
  const openId = (kind: CarrierKind) =>
    state.view === 'session' && kind === 'event' ? state.eventId : state.view === 'artist' && kind === 'artist' ? state.artistKey : null;

  for (const kind of ['event', 'artist'] as const) {
    const source = input.items?.[kind];
    if (!source) continue;
    const ownerId = ITEM_OWNER[kind];
    const owner = plates[ownerId];
    const open = openId(kind);
    const place = (id: string, placed: Omit<PlacedItem, 'order' | 'rel'>, order = 0) => {
      const { rect } = placed;
      items[carrierKey(kind, id)] = { ...placed, order, rel: { x: rect.x - owner.rect.x, y: rect.y - owner.rect.y, w: rect.w, h: rect.h } };
    };
    const folded = (id: string) => place(id, { rect: owner.rect, mode: 'folded', visible: false });

    if (owner.mode === 'hero') {
      const head = input.heads?.[ownerId] ?? m.head.hero;
      // A leading first item (the next session) shapes the first page only.
      const lead = !!source.lead && (source.page ?? 1) <= 1;
      const paged = listSlots(kind, owner.rect, head, m, Infinity, false, lead).length;
      // A list that fits whole once its pager's strip is given back is one page.
      const perPage = source.order.length > paged && listSlots(kind, owner.rect, head, m, source.order.length, true, lead).length >= source.order.length ? source.order.length : paged;
      const pages = Math.max(1, Math.ceil(source.order.length / perPage));
      const page = Math.min(Math.max(1, source.page ?? 1), pages);
      const shownOnPage = Math.min(perPage, source.order.length - (page - 1) * perPage);
      // This page's slots fill the plate; other pages wait beside the plain ones.
      const slots = listSlots(kind, owner.rect, head, m, shownOnPage, pages === 1, lead && page === 1);
      const parked = listSlots(kind, owner.rect, head, m, Infinity, false, lead && page === 1);
      // A one-page roster has no pager strip (its cells run to the foot); a directory keeps it for its signal strip.
      const pagerTop = owner.rect.y + owner.rect.h - (kind === 'artist' && pages === 1 ? 0 : m.pagerH);
      list = { kind, perPage, pages, page, pager: edges(owner.rect.x, pagerTop, owner.rect.x + owner.rect.w, owner.rect.y + owner.rect.h) };
      source.order.forEach((id, index) => {
        const onPage = Math.floor(index / perPage) + 1;
        // Rows of other pages wait in their own slot, just off it on the side they will come from.
        if (onPage === page) place(id, { rect: slots[index % perPage], mode: 'row', visible: true, lead: lead && page === 1 && index === 0 }, index % perPage);
        else place(id, { rect: shift(parked[index % perPage], onPage < page ? -m.pageShift : m.pageShift), mode: 'folded', visible: false });
      });
    } else if (owner.mode === 'panel') {
      const head = input.heads?.[ownerId] ?? m.head.panel;
      const slots = panelSlots(kind, owner.rect, head, m, source.order.length);
      source.order.forEach((id, index) => {
        if (index < slots.length) place(id, { rect: slots[index], mode: 'cell', visible: true }, index);
        else folded(id);
      });
    } else if (owner.mode === 'index') {
      const head = input.heads?.[ownerId] ?? m.head.index;
      const slots = indexSlots(owner.rect, head, m, source.order.length);
      // A window of the list that keeps the open line in view.
      const at = open ? source.order.indexOf(open) : 0;
      const start = Math.max(0, Math.min(at - Math.floor(slots.length / 2), source.order.length - slots.length));
      source.order.forEach((id, index) => {
        const slot = slots[index - start];
        if (slot) place(id, { rect: slot, mode: 'index', visible: true, current: id === open }, index - start);
        else folded(id);
      });
    } else {
      source.order.forEach(folded);
    }
  }

  const shown = [
    ...PLATE_ORDER.filter(id => plates[id].mode !== 'hidden').map(id => plates[id].rect),
    ...Object.values(items).filter(item => item.visible).map(item => item.rect),
    ...(list && list.pager.h > 0 ? [list.pager] : []),
  ];
  const fits = shown.every(rect => inside(rect, stage.w) && rect.w > 0 && rect.h > 0)
    && (!list || Object.values(items).every(item => item.mode !== 'row' || item.rect.y + item.rect.h <= list!.pager.y));

  const openKind: CarrierKind | null = state.view === 'session' ? 'event' : state.view === 'artist' ? 'artist' : null;
  const open = openKind && detail ? { kind: openKind, id: openId(openKind)! } : null;
  const inner = !!view && view !== 'home';
  const bar = back as Rect | null;
  if (inner && bar && stage.w < NARROW_W && !input.backsHome) {
    home = { x: bar.x + bar.w - HOME_KEY_W, y: bar.y, w: HOME_KEY_W, h: bar.h };
    back = { ...bar, w: bar.w - HOME_KEY_W - Math.round(m.gap) };
  }
  return { view, sheets, sheetOf, plates, detail, back: inner ? back : null, home: inner ? home : null, items, list, open, fits };
}

/** Page sizes in flow mode, where lists are not cut to a height: the long-standing 4 and 12. */
const FLOW_PAGE_SIZE: Record<CarrierKind, number> = { event: 4, artist: 12 };
const NO_RECT: Rect = { x: 0, y: 0, w: 0, h: 0 };

/**
 * The same states for flow (document scroll) mode, without geometry. The open plate is a hero, the
 * home keeps its densities, every other plate is a chip; summary plates draw their own cells there.
 */
export function computeFlowLayout(state: StageState, input: Pick<LayoutInput, 'items' | 'config'> = {}): StageLayout {
  const config = input.config ?? stageConfig;
  const view = viewName(state);
  const plates = {} as StageLayout['plates'];
  const home = tile(config.layouts.home, { x: 0, y: 0, w: 1000, h: 1000 }, 0);
  for (const id of PLATE_ORDER) {
    const homeDensity = home.find(([leaf]) => 'plate' in leaf && leaf.plate === id)?.[0] as { density: Density } | undefined;
    const hero = view !== 'home' && view !== 'session' && view !== 'artist' && view === (id === 'log' ? 'log' : id);
    plates[id] = { mode: !view ? 'hidden' : view === 'home' ? homeDensity?.density ?? 'tile' : hero ? 'hero' : 'chip', rect: NO_RECT };
  }
  const items: Record<string, PlacedItem> = {};
  let list: StageLayout['list'] = null;
  for (const kind of ['event', 'artist'] as const) {
    const source = input.items?.[kind];
    if (!source) continue;
    const owner = plates[ITEM_OWNER[kind]];
    const open = state.view === 'session' && kind === 'event' ? state.eventId : state.view === 'artist' && kind === 'artist' ? state.artistKey : null;
    const folded = (id: string) => (items[carrierKey(kind, id)] = { rect: NO_RECT, rel: NO_RECT, mode: 'folded', visible: false, order: 0 });
    if (owner.mode === 'hero') {
      const perPage = FLOW_PAGE_SIZE[kind];
      const pages = Math.max(1, Math.ceil(source.order.length / perPage));
      const page = Math.min(Math.max(1, source.page ?? 1), pages);
      list = { kind, perPage, pages, page, pager: NO_RECT };
      source.order.forEach((id, index) => {
        if (Math.floor(index / perPage) + 1 === page) items[carrierKey(kind, id)] = { rect: NO_RECT, rel: NO_RECT, mode: 'row', visible: true, order: index % perPage };
        else folded(id);
      });
    } else {
      source.order.forEach(folded);
    }
  }
  const openKind: CarrierKind | null = state.view === 'session' ? 'event' : state.view === 'artist' ? 'artist' : null;
  const openFlow = openKind ? { kind: openKind, id: state.view === 'session' ? state.eventId : state.view === 'artist' ? state.artistKey : '' } : null;
  return { view, sheets: [], sheetOf: {}, plates, detail: null, back: view && view !== 'home' ? NO_RECT : null, home: null, items, list, open: openFlow, fits: true };
}
