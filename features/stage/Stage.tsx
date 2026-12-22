'use client';
import Link from '@/features/ui/RouteLink';
import { useRouter } from 'next/navigation';
import { useRouteHold } from '@/features/ui/useRouteHold';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Arrow, Loading, StateNotice, type Surface } from '@/features/ui/Ui';
import { stageConfig } from './config';
import { stageSizeFor, useStageData, useViewport } from './data';
import { Box } from './Box';
import { BootScreen } from './BootScreen';
import { Rings } from './Rings';
import { ScrollHint } from './ScrollHint';
import { HOME_KEY_W, NO_SPILL, computeFlowLayout, computeLayout, setOutRect, stageMetrics, type PlacedItem, type PlateMode, type Rect, type Spill, type StageLayout } from './layout';
import {
  PLATE_ORDER,
  carrierKey,
  nextTrail,
  parseCarrierMark,
  resolveMissing,
  stageOrigin,
  stageParentHref,
  stageStateFromUrl,
  stateHref,
  sceneKey, stateKey,
  type CarrierKind,
  type PlateId,
  type StageState,
} from './state';
import { StageModeContext, pageAnnouncement, pageKey, pageReadout, useWheelPaging, type StageRenderMode } from './usePaging';
import { PlateContent, plateSurface } from './plates/Plates';
import { BackCard, HomeKey } from './plates/BackCard';
import { EventItem, SessionFile, sessionSurface, type ItemShape } from './plates/EventItem';
import { accessAvailability } from '@/features/events/model';
import { ArtistFile, ArtistItem, artistSurface } from './plates/ArtistItem';
import styles from './stage.module.css';

/** The widest delay of the arrival wave: the box farthest from where you pressed leaves this late (ms). */
const WAVE_MS = 110;
/** Carriers of one plate follow each other this far apart, up to a limit (ms). */
const ITEM_STAGGER = 16;
const ITEM_STAGGER_MAX = 160;
/** How long after a change of view the boxes are still travelling (pointer light-up rests meanwhile). */
const MOVING_MS = 900;
/** Longest a first visit waits behind the boot screen before the stage shows as it is (ms). */
const BOOT_MAX_MS = 5000;
/** Shortest time the boot screen stays, counted from the page load, so it reads as a moment (ms). */
const BOOT_MIN_MS = 1000;
/** How long a closing detail keeps its full content, past its own wave delay (ms): its hold and its
 * fade (--close-hold + --dur-land), and a couple of frames. Out of sight it is let go at once, or
 * another file opened then would fade the closed one out again. */
const DETAIL_REST_MS = 660;
/** Plates whose heads the carriers sit under; their real head heights feed the layout. */
const HEADED: PlateId[] = ['events', 'artists'];

type SpillState = { key: string; scope: string; w: number; h: number; spill: Spill };
type Origin = { item: string; token: number; rect: Rect };
type Heads = Partial<Record<PlateId, { mode: PlateMode; px: number }>>;

const listHref = (kind: CarrierKind, page: number) => `${kind === 'event' ? '/events' : '/artists'}${page > 1 ? `?page=${page}` : ''}`;

function typing(target: EventTarget | null) {
  return !!(target as Element | null)?.closest?.('input, textarea, select, [contenteditable=true]');
}

/** The first title of the current view that is not on its way out. */
function viewTitle(root: HTMLElement): HTMLElement | null {
  return [...root.querySelectorAll<HTMLElement>('[data-stage-title]')].find(node => !node.closest('[inert]')) ?? null;
}

/**
 * The first plate or detail whose shown content spills out of the rect it was given, with how many
 * px it is short. Carriers in lists and cells have fixed shapes and are not counted.
 */
function spillOf(root: HTMLElement): { leaf: PlateId | 'detail'; short: number; node: HTMLElement } | null {
  for (const node of root.querySelectorAll<HTMLElement>('[data-fit]')) {
    // Sub-plates have fixed shapes chosen by the layout; what is inside them is not the plate's spill.
    if (node.closest('[inert]') || node.closest('[data-item]')) continue;
    const short = node.scrollHeight - node.clientHeight;
    if (short <= 1) continue;
    const plate = node.closest<HTMLElement>('[data-plate]')?.dataset.plate as PlateId | undefined;
    const detail = node.closest<HTMLElement>('[data-detail][data-mode=open]');
    if (plate) return { leaf: plate, short, node };
    if (detail) return { leaf: 'detail', short, node };
  }
  return null;
}

/** The next step for a leaf that spills: the open leaf first gets a sheet to itself, others move to their own sheet, then a sheet grows. */
function escalate(spill: Spill, leaf: PlateId | 'detail', short: number, primary: PlateId | 'detail' | null): Spill {
  const grow = (px: number) => ({ ...spill, grow: { ...spill.grow, [leaf]: (spill.grow[leaf] ?? 0) + px } });
  if (leaf === primary) return spill.alone ? grow(short + 8) : { ...spill, alone: true };
  if (leaf !== 'detail' && !spill.moved.includes(leaf)) return { ...spill, moved: [...spill.moved, leaf] };
  return grow(short + 8);
}

/** Heights from each headed plate's top to the end of its head (its carriers start below). */
function measureHeads(root: HTMLElement, plates: StageLayout['plates'], gap: number): Heads {
  const heads: Heads = {};
  for (const id of HEADED) {
    const layer = root.querySelector<HTMLElement>(`[data-plate="${id}"] > [data-layer=current]`);
    const head = layer?.querySelector<HTMLElement>('[data-head]');
    if (!layer || !head) continue;
    let top = 0;
    for (let node: HTMLElement | null = head; node && node !== layer; node = node.offsetParent as HTMLElement | null) top += node.offsetTop;
    heads[id] = { mode: plates[id].mode, px: Math.ceil(top + head.offsetHeight + gap) };
  }
  return heads;
}
const sameHeads = (a: Heads, b: Heads) => HEADED.every(id => a[id]?.mode === b[id]?.mode && Math.abs((a[id]?.px ?? 0) - (b[id]?.px ?? 0)) < 1);

/**
 * The stage: the plates, a back card, and one element per event and artist, all living here for
 * the whole visit. The address decides the state, the state picks the view's tiling, and every
 * element travels to its new rect with its content redrawn for the size it gets. Content that
 * does not fit spreads the view over sheets (a narrow window gets one per column); the server's
 * first markup, and a page without script, lay the same elements out in document order (flow).
 */
export function Stage({ state: address, addressKnown = true }: { state: StageState; addressKnown?: boolean }) {
  const router = useRouter();
  const go = useRouteHold();
  const root = useRef<HTMLDivElement>(null);
  const { data, query } = useStageData();
  const state = resolveMissing(address, data);
  const key = stateKey(state);
  const viewport = useViewport();

  // ── Where the back card leads: the view before this one, or one level up ─────────────────
  // Until the address is settled (its query arrives a commit after the first render, see Shell),
  // the view in place is the arrival itself: it is replaced, not stepped back to.
  const addressKey = stateKey(address);
  const [trail, setTrail] = useState<StageState[]>([address]);
  const [trailKnown, setTrailKnown] = useState(addressKnown);
  if (trailKnown !== addressKnown) setTrailKnown(addressKnown);
  const settledTrail = stateKey(trail[trail.length - 1]) === addressKey;
  const current = settledTrail ? trail : trailKnown ? nextTrail(trail, address) : [address];
  if (!settledTrail) setTrail(current);
  const parent = stageParentHref(state);
  const previous = current.length > 1 ? current[current.length - 2] : parent ? stageStateFromUrl(parent) : null;
  const backHref = previous && state.view !== 'home' && state.view !== 'none' ? stateHref(previous) : null;

  // ── Layout: the view's tiling, spread over as many sheets as its content needs ─────────
  const [spilled, setSpilled] = useState<SpillState | null>(null);
  const [heads, setHeads] = useState<Heads>({});
  const items = {
    event: { order: data.ordered.map(event => event.id), page: state.view === 'plate' && state.plate === 'events' ? state.page : 1, lead: !!data.ordered[0] && data.ordered[0].status !== 'ARCHIVED' },
    artist: { order: data.profiles.map(profile => profile.key), page: state.view === 'plate' && state.plate === 'artists' ? state.page : 1 },
  };
  // The stage is first shown with the web fonts in place, so nothing is laid out, measured or paged
  // against fallback faces and then shifts.
  const [fontsReady, setFontsReady] = useState(false);
  useLayoutEffect(() => {
    const fonts = document.fonts;
    if (!fonts || fonts.status === 'loaded') return setFontsReady(true);
    let live = true;
    fonts.ready.then(() => live && setFontsReady(true));
    return () => {
      live = false;
    };
  }, []);
  const size = viewport ? stageSizeFor(viewport) : null;
  // While the window is being dragged the last spill holds; once it settles, the view starts over
  // from no spill and escalates again for the new size. Going from file to file of one kind (session
  // to session, artist to artist) keeps the room the last file was given (its sheet to itself), so
  // the other plates do not re-tile each time one file needs a sheet alone and the next does not;
  // how much a sheet grew is measured again for each file.
  const spillScope = state.view === 'session' || state.view === 'artist' ? state.view : key;
  const sameWindow = !!spilled && !!viewport && (viewport.resizing || (spilled.w === viewport.w && spilled.h === viewport.h));
  const spill = spilled && sameWindow && spilled.scope === spillScope ? (spilled.key === key ? spilled.spill : { ...spilled.spill, grow: {} }) : NO_SPILL;
  const sheetGap = 2 * stageConfig.frameY;
  let staged: StageLayout | null = null;
  if (viewport && size && fontsReady && state.view !== 'none') {
    staged = computeLayout(state, size, { viewportW: viewport.w, items, spill, sheetGap, backsHome: backHref === '/' });
    // Measured heads apply to the density they were measured in.
    const draft = staged;
    const known = Object.fromEntries(HEADED.filter(id => heads[id]?.mode === draft.plates[id].mode).map(id => [id, heads[id]!.px]));
    if (Object.keys(known).length) staged = computeLayout(state, size, { viewportW: viewport.w, items, heads: known, spill, sheetGap, backsHome: backHref === '/' });
  }
  const mode: StageRenderMode = viewport && fontsReady ? 'stage' : 'boot';
  const layout: StageLayout = staged ?? computeFlowLayout(state, { items });
  const onStage = !!staged;
  // The last file opened of each kind stays mounted, so closing it can shrink it back into its line.
  const [details, setDetails] = useState<Record<CarrierKind, string | null>>({ event: null, artist: null });
  if (layout.open && details[layout.open.kind] !== layout.open.id) setDetails({ ...details, [layout.open.kind]: layout.open.id });
  const gap = viewport ? stageMetrics(viewport.w).gap : 0;
  const primary: PlateId | 'detail' | null = layout.detail ? 'detail' : PLATE_ORDER.find(id => layout.plates[id].mode === 'hero') ?? null;
  const sheetCount = layout.sheets.length;
  const ring = layout.view ? stageConfig.rings[layout.view] : undefined;

  useLayoutEffect(() => {
    const html = document.documentElement;
    if (mode === 'boot') return;
    html.dataset.stageMode = mode;
    return () => {
      delete html.dataset.stageMode;
    };
  }, [mode]);
  // The window height the stage is tiled for (held through a browser bar sliding, see useViewport),
  // for the frame around it: were the frame to follow the live `svh`, an in-app browser's bar would
  // grow and shrink the page under the reader's finger while the stage itself held still.
  const heldHeight = viewport?.h;
  useLayoutEffect(() => {
    if (!heldHeight) return;
    const html = document.documentElement;
    html.style.setProperty('--viewport-h', `${heldHeight}px`);
    return () => {
      html.style.removeProperty('--viewport-h');
    };
  }, [heldHeight]);
  // More than one sheet: the page snaps sheet by sheet (html scroll-snap), like turning pages.
  useLayoutEffect(() => {
    document.documentElement.dataset.sheets = String(sheetCount);
    return () => {
      delete document.documentElement.dataset.sheets;
    };
  }, [sheetCount]);
  // A new scene starts at its first sheet; turning a list or log page keeps where the reader is.
  // The back card (or Escape) returns to where the view was left; every other way in starts at the
  // top. The browser's own back restores its place itself.
  // The jump is instant (the plates already travel; the page's smooth scrolling would be cut short
  // on a phone by a finger's momentum or the sheets settling), and checked once more after the
  // layout has settled.
  const scene = sceneKey(state);
  // Where the reader was when the scene changed, for the boxes to set out from what was on screen.
  const leftAt = useRef<{ key: string; y: number } | null>(null);
  // Where each view was scrolled when a link was pressed in it, and whether the move is the way back.
  const scrolls = useRef(new Map<string, number>());
  const goingBack = useRef(false);
  useLayoutEffect(() => {
    leftAt.current = { key, y: window.scrollY };
    const start = goingBack.current ? scrolls.current.get(addressKey) ?? 0 : 0;
    goingBack.current = false;
    const jump = () => window.scrollTo({ top: start, behavior: 'instant' as ScrollBehavior });
    jump();
    const frame = requestAnimationFrame(() => {
      if (window.scrollY !== start) jump();
    });
    return () => cancelAnimationFrame(frame);
    // Only a new scene jumps; the keys are read for that commit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene]);

  // Heads are measured at the arrival size right after each change, before the frame paints.
  useLayoutEffect(() => {
    const element = root.current;
    if (!onStage || !element) return;
    const measured = measureHeads(element, layout.plates, gap);
    if (!sameHeads(measured, heads)) setHeads(measured);
  }, [onStage, layout.plates, gap, heads]);

  // Transitions start only once the first stage layout has painted, so nothing flies in from 0,0.
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    if (!onStage) {
      if (ready) setReady(false);
      return;
    }
    if (ready) return;
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, [onStage, ready]);

  // Content that spills out of its rect is never clipped: the view escalates (see `escalate`) until
  // it fits. Checked after every change inside the stage and when the fonts arrive, heads first.
  // A list address past its last page shows the last page (the count depends on the window, so
  // the address is left as it is: a wider window must not rewrite where a narrower one was). The
  // plates print the page that is shown, as the pager does.
  const shownState: StageState = layout.list && state.view === 'plate' && state.plate === (layout.list.kind === 'event' ? 'events' : 'artists') && state.page !== layout.list.page
    ? { ...state, page: layout.list.page }
    : state;
  const latest = useRef({ plates: layout.plates, spill, primary });
  // A layout effect, so a synchronous re-render inside the check loop is seen by the next step.
  useLayoutEffect(() => {
    latest.current = { plates: layout.plates, spill, primary };
  });
  useEffect(() => {
    const element = root.current;
    if (!onStage || !element || !viewport) return;
    let frame = 0;
    // Every step (heads, then one escalation) re-renders synchronously and is checked again inside
    // the same frame, so the settled layout is the first one painted. Bounded, so it cannot loop.
    const check = () => {
      frame = 0;
      if (viewport.resizing) return;
      for (let step = 0; step < 24; step += 1) {
        const measured = measureHeads(element, latest.current.plates, gap);
        let moved = false;
        flushSync(() => setHeads(previous => (sameHeads(measured, previous) ? previous : ((moved = true), measured))));
        if (moved) continue;
        const found = spillOf(element);
        if (!found) return;
        const next = escalate(latest.current.spill, found.leaf, found.short, latest.current.primary);
        flushSync(() => setSpilled({ key, scope: spillScope, w: viewport.w, h: viewport.h, spill: next }));
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    schedule();
    const mutations = new MutationObserver(schedule);
    mutations.observe(element, { childList: true, subtree: true, characterData: true });
    let live = true;
    document.fonts?.ready.then(() => live && schedule());
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      mutations.disconnect();
    };
  }, [onStage, key, spillScope, viewport, gap]);

  // ── Carrier origin: a detail opened from elsewhere sets out from where the click was ─────────
  const [origin, setOrigin] = useState<Origin | null>(null);
  // ── Plate origins: across a jump of the page, boxes set out from what was on screen ─────────
  const [plateOrigins, setPlateOrigins] = useState<Partial<Record<PlateId, Origin>>>({});
  const settledKey = useRef(key);
  const openBefore = useRef(layout.open);
  // Whether the address was settled in the commit before this one (kept current further down): the
  // view the settled address replaces is the arrival itself, not a change of view to answer.
  const knownBefore = useRef(addressKnown);
  useLayoutEffect(() => {
    if (settledKey.current === key) return;
    settledKey.current = key;
    if (!knownBefore.current) {
      openBefore.current = layout.open;
      return;
    }
    // A new scene puts the page back at its top at once. A box would then set out from where it
    // was on the page, not from where it was seen: from far below a phone's window, leaving the
    // window empty while it travels. So across the jump each box sets out from where it was on
    // screen; one that comes from off screen sets out from just beyond the window's edge; one that
    // was off screen and stays off screen does not cross the window at all.
    const element = root.current;
    const after = window.scrollY;
    const before = leftAt.current?.key === key ? leftAt.current.y : after;
    const shift = before - after;
    if (onStage && ready && element) {
      // Where each plate is now (its move has not begun, or is cut short mid-way), on the stage.
      const stageBox = element.getBoundingClientRect();
      const stageTop = stageBox.top + after;
      const now = (id: PlateId): Rect | null => {
        const box = element.querySelector<HTMLElement>(`:scope > [data-plate="${id}"]`)?.getBoundingClientRect();
        return box ? { x: box.left - stageBox.left, y: box.top - stageBox.top, w: box.width, h: box.height } : null;
      };
      const token = performance.now();
      const next: Partial<Record<PlateId, Origin>> = {};
      for (const id of PLATE_ORDER) {
        const from = now(id);
        if (!from || layout.plates[id].mode === 'hidden') continue;
        const start = setOutRect(from, layout.plates[id].rect, before - stageTop, after - stageTop, window.innerHeight);
        if (start) next[id] = { item: id, token, rect: start };
      }
      setPlateOrigins(next);
    }
    // A detail grows out of where it was opened: the pressed row or plate, else its own index line.
    // A file of the same kind already open (another session from a session, its request form) stays
    // where it is and only trades its content, as every other box does; growing it again out of
    // the pressed line would fold the open file down and back up for nothing.
    const carrier = stageOrigin.take(state);
    const openedBefore = openBefore.current;
    openBefore.current = layout.open;
    const opened = layout.open ? layout.items[carrierKey(layout.open.kind, layout.open.id)] : null;
    // The pressed row was where it was seen: across the page's jump it keeps that place.
    const pressed = carrier?.rect ? { ...carrier.rect, y: carrier.rect.y - shift } : null;
    const from = pressed ?? (opened?.visible ? opened.rect : null);
    const alreadyOpen = !!openedBefore && openedBefore.kind === layout.open?.kind;
    if (layout.open && from && !alreadyOpen) setOrigin({ item: `detail:${layout.open.kind}`, token: performance.now(), rect: from });
    // Focus follows the view: its title, or the stage when the title is not there yet.
    if (element) (viewTitle(element) ?? element).focus({ preventScroll: true });
    // Only a change of view does this; `state` is described by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const recordPoint = (event: PointerEvent<HTMLDivElement>) => {
    const element = root.current;
    if (!element || !onStage) return;
    const stage = element.getBoundingClientRect();
    setPoint({ x: event.clientX - stage.left, y: event.clientY - stage.top, scroll: window.scrollY });
  };

  const recordOrigin = (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if ((event.target as Element).closest('a[href^="/"]')) {
      scrolls.current.set(addressKey, window.scrollY);
      goingBack.current = !!(event.target as Element).closest('[data-back]');
    }
    const link = (event.target as Element).closest<HTMLElement>('a[data-carrier]');
    const mark = parseCarrierMark(link?.dataset.carrier);
    const element = root.current;
    if (!link || !mark || !element) return;
    if (!onStage) return stageOrigin.record({ ...mark, rect: null });
    const from = (link.closest<HTMLElement>('[data-item], [data-origin]') ?? link).getBoundingClientRect();
    const stage = element.getBoundingClientRect();
    stageOrigin.record({ ...mark, rect: { x: from.left - stage.left, y: from.top - stage.top, w: from.width, h: from.height } });
  };

  // ── Keys and wheel ──────────────────────────────────────────────────────────────────────
  const list = layout.list;
  const listTurns = {
    prev: list && list.page > 1 ? () => router.replace(listHref(list.kind, list.page - 1), { scroll: false }) : undefined,
    next: list && list.page < list.pages ? () => router.replace(listHref(list.kind, list.page + 1), { scroll: false }) : undefined,
  };
  useWheelPaging(root, listTurns, onStage && !!list, target => !!target.closest('[data-mode=hero][data-plate], [data-mode=row], [data-pager]'));

  const keysState = useRef({ list, backHref });
  useEffect(() => {
    keysState.current = { list, backHref };
  });
  useEffect(() => {
    // The on-screen key a keyboard move stands for: the link to the same place inside `scope`.
    const keyFor = (scope: string, href: string) =>
      [...(root.current?.querySelectorAll<HTMLAnchorElement>(`${scope} a[href]`) ?? [])].find(link => link.getAttribute('href') === href) ?? null;
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || typing(event.target)) return;
      const now = keysState.current;
      // Escape does what the back card does, and shows its loading cover on the card.
      if (event.key === 'Escape') {
        if (!now.backHref) return;
        event.preventDefault();
        goingBack.current = true;
        go(now.backHref, { control: keyFor('[data-back]', now.backHref), scroll: false });
        return;
      }
      const direction = pageKey(event);
      const inside = (event.target as Element | null)?.closest?.('[data-pages]');
      if (!direction || inside || !now.list || !root.current?.contains(document.activeElement)) return;
      const page = now.list.page + (direction === 'next' ? 1 : -1);
      if (page < 1 || page > now.list.pages) return;
      event.preventDefault();
      const href = listHref(now.list.kind, page);
      // The cover shows on the pager key the arrow stands for.
      go(href, { control: keyFor('[data-pager]', href), scroll: false });
    };
    document.addEventListener('keydown', keydown);
    return () => document.removeEventListener('keydown', keydown);
  }, [go]);

  const [goOn, setGoOn] = useState(false);

  // The arrival wave: boxes set out in order of distance from where you pressed (or from the view's
  // main plate), so a change reads as spreading from one point rather than everything at once.
  const [point, setPoint] = useState<{ x: number; y: number; scroll: number } | null>(null);
  // A new scene jumps the page: the press is then where it was on screen, so the wave
  // spreads from there, not from a spot far down the page (every box in the window would wait the
  // longest, and show its content last).
  useLayoutEffect(() => {
    const at = window.scrollY;
    setPoint(press => (press && press.scroll !== at ? { x: press.x, y: press.y - press.scroll + at, scroll: at } : press));
  }, [scene]);
  const primaryRect = primary === 'detail' ? layout.detail : primary ? layout.plates[primary].rect : null;
  const from = point ?? (primaryRect ? { x: primaryRect.x + primaryRect.w / 2, y: primaryRect.y + primaryRect.h / 2 } : null);
  const reach = size ? Math.hypot(size.w, size.h) : 1;
  const wave = (target: Rect) => (from ? Math.round(Math.min(1, Math.hypot(target.x + target.w / 2 - from.x, target.y + target.h / 2 - from.y) / reach) * WAVE_MS) : 0);

  // While the boxes travel, pointing lights nothing up: a box sliding under a still pointer does not
  // flash. Nor after they land, until the pointer moves: a browser re-hit-tests hover only on pointer
  // movement, so a card that travelled out from under a resting pointer would stay lit.
  const [moving, setMoving] = useState(false);
  const firstKey = useRef(key);
  useLayoutEffect(() => {
    if (firstKey.current === key) return;
    firstKey.current = key;
    if (!knownBefore.current) return;
    setMoving(true);
    let landed = false;
    const timer = window.setTimeout(() => {
      landed = true;
    }, MOVING_MS);
    const wake = () => {
      if (landed) setMoving(false);
    };
    window.addEventListener('pointermove', wake, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
    };
  }, [key]);
  // Declared after every effect that reads it, so those see the previous commit's value.
  useLayoutEffect(() => {
    knownBefore.current = addressKnown;
  });

  // ── Render ──────────────────────────────────────────────────────────────────────────────
  const last = layout.sheets[sheetCount - 1];
  // A desktop window too short for the tilings asks to be taller (unless the visitor goes on anyway).
  const { minDesktop } = stageConfig;
  const tooShort = !!viewport && viewport.w >= minDesktop.w && viewport.h < minDesktop.h && !goOn;

  // The boot screen holds until the first stage is tiled with its fonts and the first read of the
  // events has settled (read or failed), so the console opens complete. A page outside the stage, or
  // a window asked to grow, does not wait; nothing waits longer than BOOT_MAX_MS.
  const settled = !query.isPending;
  const [booted, setBooted] = useState(false);
  useEffect(() => {
    if (booted || !(state.view === 'none' || tooShort || (onStage && ready && settled))) return;
    // The console itself holds its loading screen for at least BOOT_MIN_MS from the page load, so a
    // fast start does not flash past; pages outside the stage and the enlarge card never wait.
    const hold = state.view === 'none' || tooShort ? 0 : Math.max(0, BOOT_MIN_MS - performance.now());
    let frame = 0;
    const timer = window.setTimeout(() => {
      frame = requestAnimationFrame(() => setBooted(true));
    }, hold);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [booted, state.view, tooShort, onStage, ready, settled]);
  useEffect(() => {
    const timer = window.setTimeout(() => setBooted(true), BOOT_MAX_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const vars = (size && onStage ? { '--stage-w': `${size.w}px`, '--stage-h': `${last ? last.y + last.h : size.h}px` } : {}) as CSSProperties;
  const rect = (value: Rect) => (onStage ? value : null);

  return (
    <StageModeContext.Provider value={mode}>
      <div
        ref={root}
        id="stage"
        tabIndex={-1}
        className={styles.stage}
        data-stage={mode}
        data-view={layout.view ?? 'none'}
        data-ready={(onStage && ready) || undefined}
        data-resizing={viewport?.resizing || undefined}
        data-moving={moving || undefined}
        data-short={tooShort || undefined}
        data-chips={stageConfig.flowChips}
        hidden={state.view === 'none'}
        style={vars}
        onClickCapture={recordOrigin}
        onPointerDownCapture={recordPoint}
      >
        {tooShort && viewport && (
          <section className={styles.enlarge} data-surface="feature" aria-labelledby="enlarge-title">
            <p className={styles.enlargeMark} aria-hidden="true">TERMINAL</p>
            <h1 id="enlarge-title" tabIndex={-1} data-stage-title="">창을 조금 더 키워 주십시오</h1>
            <p>
              이 화면은 높이 {minDesktop.h}px 이상인 창에 맞춰 판을 배치합니다. 지금 창은 {viewport.w}×{viewport.h}px입니다.
            </p>
            <button type="button" onClick={() => setGoOn(true)}>이대로 보기</button>
          </section>
        )}
        {state.view === 'home' && !tooShort && (
          <h1 className={styles.srOnly} tabIndex={-1} data-stage-title="">TERMINAL 홈</h1>
        )}
        {onStage && sheetCount > 1 && layout.sheets.map((sheet, index) => (
          <span key={index} className={styles.sheet} aria-hidden="true" style={{ top: sheet.y, height: sheet.h }} />
        ))}
        <Box
          rect={onStage && size ? layout.back ?? { x: 0, y: 0, w: Math.round(size.w * 0.2), h: 110 } : null}
          visible={!!layout.back && !!backHref}
          contentKey={backHref ?? 'none'}
          className={styles.backBox}
          surface="inset"
          delay={layout.back ? wave(layout.back) : 0}
          view={key}
          data={{ back: '' }}
        >
          {backHref && previous ? <BackCard href={backHref} target={previous} data={data} /> : null}
        </Box>
        <Box
          // Away, it waits at the right end, so it fades in there instead of crossing the bar.
          rect={onStage && size ? layout.home ?? { x: size.w - HOME_KEY_W, y: 0, w: HOME_KEY_W, h: layout.back?.h ?? 110 } : null}
          visible={onStage && !!layout.home}
          contentKey="home"
          className={styles.backBox}
          surface="feature"
          delay={layout.home ? wave(layout.home) : 0}
          view={key}
          data={{ home: '' }}
        >
          {layout.home ? <HomeKey /> : null}
        </Box>
        {PLATE_ORDER.map(id => {
          const placed = layout.plates[id];
          const delay = wave(placed.rect);
          const kind: CarrierKind | null = id === 'events' ? 'event' : id === 'artists' ? 'artist' : null;
          const pager = list && kind === list.kind && list.pages > 1 ? list : null;
          // Sub-plates (cells, rows, index lines, the pager) live inside their plate.
          const artistCols = kind === 'artist' ? columnsOf(layout.items, 'artist') : 1;
          const sessionsOldestFirst = [...data.ordered].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
          const subPlates = kind && (
            <>
              {kind === 'event'
                ? data.ordered.map(event => {
                    const itemKey = carrierKey('event', event.id);
                    const item = layout.items[itemKey];
                    return item && (
                      <SubPlate key={itemKey} itemKey={itemKey} placed={item} onStage={onStage} delay={delay + Math.min(ITEM_STAGGER_MAX, item.order * ITEM_STAGGER)} view={key} surface={shape => (shape === 'row' && event.status !== 'ARCHIVED' ? 'feature' : 'inset')}>
                        {shape => <EventItem event={event} shape={shape} current={item.current} lead={item.lead} now={data.now} apply={!!data.events && accessAvailability(event, data.events, data.now).canRequest} />}
                      </SubPlate>
                    );
                  })
                : data.profiles.map(profile => {
                    const itemKey = carrierKey('artist', profile.key);
                    const item = layout.items[itemKey];
                    return item && (
                      <SubPlate key={itemKey} itemKey={itemKey} placed={item} cols={artistCols} onStage={onStage} delay={delay + Math.min(ITEM_STAGGER_MAX, item.order * ITEM_STAGGER)} view={key} surface={shape => (shape === 'row' ? artistSurface(profile) : 'inset')}>
                        {shape => <ArtistItem profile={profile} shape={shape} current={item.current} sessions={sessionsOldestFirst} />}
                      </SubPlate>
                    );
                  })}
              {pager && (
                <Box
                  as="nav"
                  rect={onStage ? { ...pager.pager, x: pager.pager.x - placed.rect.x, y: pager.pager.y - placed.rect.y } : null}
                  visible
                  contentKey="pager"
                  className={styles.pagerBox}
                  label="목록 쪽 이동"
                  delay={delay}
                  data={{ pager: pager.kind }}
                >
                  <div className={styles.pager}>
                    {pager.page > 1 ? <Link href={listHref(pager.kind, pager.page - 1)} scroll={false}>PREV</Link> : <span>PREV</span>}
                    <span aria-hidden="true">{pageReadout(pager.page, pager.pages)}</span>
                    <span className={styles.srOnly} aria-live="polite">{pageAnnouncement(pager.page, pager.pages)}</span>
                    {pager.page < pager.pages ? <Link href={listHref(pager.kind, pager.page + 1)} scroll={false}>NEXT</Link> : <span>NEXT</span>}
                  </div>
                </Box>
              )}
              {/* A directory on one page keeps the pager's strip for the way to hear of the next one. */}
              {!pager && kind === 'event' && list?.kind === 'event' && (
                <Box
                  rect={onStage ? { ...list.pager, x: list.pager.x - placed.rect.x, y: list.pager.y - placed.rect.y } : null}
                  visible
                  contentKey="signal-strip"
                  className={styles.pagerBox}
                  surface="mark"
                  delay={delay}
                  data={{ strip: 'signal' }}
                >
                  <Link href="/signal" className={styles.signalStrip} scroll={false}>
                    <span className={styles.stripLong}>다음 이벤트 일정이 정해지면 SIGNAL로 먼저 알려 드립니다.</span>
                    <span className={styles.stripShort}>다음 이벤트 소식 받기</span>
                    <b><span className={styles.stripLong}>소식 받기</span><Arrow /></b>
                  </Link>
                </Box>
              )}
            </>
          );
          // The view's focal plate carries the rings (inside its card), once on the stage with room for them.
          const rings = onStage && ring?.plate === id && placed.mode !== 'chip' && placed.mode !== 'hidden' ? ring.at : undefined;
          return (
            <Box
              key={id}
              rect={rect(placed.rect)}
              visible={placed.mode !== 'hidden'}
              contentKey={placed.mode}
              surface={plateSurface(id, placed.mode, data)}
              delay={delay}
              origin={plateOrigins[id] ?? null}
              view={key}
              data={{ plate: id, mode: placed.mode }}
              overlay={subPlates}
            >
              <PlateContent id={id} mode={placed.mode} state={shownState} data={data} query={query} size={onStage ? placed.rect : null} rings={rings} />
            </Box>
          );
        })}
        {(['event', 'artist'] as const).map(kind => {
          const id = details[kind];
          if (!id) return null;
          const open = layout.open?.kind === kind && layout.open.id === id;
          const item = layout.items[carrierKey(kind, id)];
          const owner = layout.plates[kind === 'event' ? 'events' : 'artists'];
          // Closed, the file shrinks back into its line (or its plate) and fades.
          const target = open && layout.detail ? layout.detail : item?.visible ? item.rect : owner.rect;
          const event = kind === 'event' ? data.ordered.find(entry => entry.id === id) : undefined;
          const profile = kind === 'artist' ? data.profiles.find(entry => entry.key === id) : undefined;
          if (!event && !profile) return null;
          return (
            <DetailBox
              key={kind}
              kind={kind}
              id={id}
              open={open}
              rect={onStage ? target : null}
              origin={origin?.item === `detail:${kind}` ? origin : null}
              delay={open ? 0 : wave(target)}
              view={key}
              surface={event ? sessionSurface(event) : artistSurface(profile!, true)}
              decor={onStage && open && ring?.plate === 'detail' ? <Rings at={ring.at} /> : null}
            >
              {event ? <SessionFile event={event} state={state} data={data} /> : <ArtistFile profile={profile!} state={state} data={data} />}
            </DetailBox>
          );
        })}
        {/* A file whose records are not read yet (or failed) still has its place: it states why. */}
        {layout.open && layout.detail && !data.events && (
          <Box
            rect={onStage ? layout.detail : null}
            visible
            contentKey={`pending:${query.isError ? 'error' : 'loading'}`}
            className={styles.detail}
            surface="panel"
            view={key}
            data={{ detail: 'pending', mode: 'open' }}
          >
            <div className={styles.pendingFile}>
              {query.isError ? (
                <StateNotice
                  error
                  title={layout.open.kind === 'event' ? '기록을 불러오지 못했습니다' : '아티스트 기록을 불러오지 못했습니다'}
                  retry={() => void query.refetch()}
                >
                  잠시 후 다시 불러오거나 다른 판으로 이동해 주십시오.
                </StateNotice>
              ) : (
                <Loading />
              )}
            </div>
          </Box>
        )}
      </div>
      <ScrollHint key={scene} active={onStage && sheetCount > 1 && !tooShort} />
      <BootScreen done={booted} />
    </StageModeContext.Provider>
  );
}

/** A sub-plate inside its owner plate. Folded, it keeps the shape it last had while it fades. */
function SubPlate({ itemKey, placed, cols = 1, onStage, delay, view, surface, children }: {
  itemKey: string;
  placed: PlacedItem;
  /** Columns of the grid it stands in, for the turns of tone. */
  cols?: number;
  onStage: boolean;
  delay: number;
  view: string;
  surface: (shape: ItemShape) => Surface;
  children: (shape: ItemShape) => ReactNode;
}) {
  const [shape, setShape] = useState<ItemShape>(placed.mode === 'folded' ? 'row' : placed.mode);
  if (placed.mode !== 'folded' && placed.mode !== shape) setShape(placed.mode);
  return (
    <Box
      rect={onStage ? placed.rel : null}
      visible={placed.visible}
      contentKey={shape}
      className={styles.item}
      surface={surface(shape)}
      delay={delay}
      view={view}
      data={{ item: itemKey, mode: placed.mode, shape, current: placed.current ? '' : undefined, zebra: zebraOf(placed.order, cols) ? '' : undefined }}
    >
      {children(shape)}
    </Box>
  );
}

/**
 * An open file (a session or an artist). It grows out of what was pressed and, when closed, shrinks
 * back into its line and fades; a little later it lets its heavy content go.
 */
function DetailBox({ kind, id, open, rect, origin, delay, view, surface, decor, children }: {
  kind: CarrierKind;
  id: string;
  open: boolean;
  rect: Rect | null;
  origin: Origin | null;
  delay: number;
  view: string;
  surface: Surface;
  decor?: ReactNode;
  children: ReactNode;
}) {
  const [resting, setResting] = useState(false);
  // Opened again after it rested, its content arrives anew with nothing leaving; before that it is still whole, and only
  // opens up again.
  const [opening, setOpening] = useState(0);
  if (open && resting) {
    setResting(false);
    setOpening(opening + 1);
  }
  // Closing, it keeps what it last showed open: the view it returns to has nothing to say in it.
  const [kept, setKept] = useState({ children, decor });
  if (open && (kept.children !== children || kept.decor !== decor)) setKept({ children, decor });
  useEffect(() => {
    if (open) return;
    const timer = window.setTimeout(() => setResting(true), delay + DETAIL_REST_MS);
    return () => window.clearTimeout(timer);
  }, [open, delay]);
  return (
    <Box
      rect={rect}
      visible={open}
      contentKey={id}
      opening={opening}
      className={styles.detail}
      surface={surface}
      delay={delay}
      origin={origin}
      view={view}
      data={{ detail: `${kind}:${id}`, mode: open ? 'open' : 'closed' }}
      decor={resting ? null : kept.decor}
      keep
    >
      {resting ? null : kept.children}
    </Box>
  );
}

/**
 * Every other sub-plate is a shade lighter. A list's rows turn by their order; a grid of several
 * columns turns like a chequerboard by row and column, so neighbours across and down both differ (by
 * order alone, an even count of columns would only stripe the grid).
 */
function zebraOf(order: number, cols: number): boolean {
  return cols > 1 ? (Math.floor(order / cols) + (order % cols)) % 2 === 1 : order % 2 === 1;
}

/** How many of a kind's sub-plates stand in its first line (1 for a list of rows). */
function columnsOf(items: StageLayout['items'], kind: string): number {
  const shown = Object.entries(items).filter(([key, item]) => key.startsWith(`${kind}:`) && item.visible && item.mode !== 'folded');
  if (!shown.length) return 1;
  const top = Math.min(...shown.map(([, item]) => item.rel.y));
  return Math.max(1, shown.filter(([, item]) => Math.abs(item.rel.y - top) < 1).length);
}
