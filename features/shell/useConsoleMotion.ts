'use client';
import { useEffect } from 'react';

/**
 * Hover light-up sweeps in from the side the pointer came from: each control (and the row it
 * sits in) gets `--sweep`, a signed width the fill travels.
 */
export function useSweepDirection() {
  useEffect(() => {
    const mark = (event: PointerEvent) => {
      const control = (event.target as Element | null)?.closest?.('a, button');
      if (!control || control.contains(event.relatedTarget as Node | null)) return;
      for (const host of new Set([control, control.closest('li'), control.parentElement])) {
        if (!(host instanceof HTMLElement)) continue;
        const rect = host.getBoundingClientRect();
        const fromLeft = event.clientX < rect.left + rect.width / 2;
        host.style.setProperty('--sweep', `${(fromLeft ? 1 : -1) * Math.ceil(rect.width)}px`);
      }
    };
    document.addEventListener('pointerover', mark);
    return () => document.removeEventListener('pointerover', mark);
  }, []);
}

/** A finger resting this long on a link, without sliding, is pressing it rather than scrolling. */
export const PRESS_DELAY_MS = 80;
/** A finger that travels farther than this is scrolling: the press is let go. */
export const PRESS_SLOP_PX = 10;
/** A pressed link stays lit while the view changes, about as long as the boxes take to land. */
export const PRESS_HOLD_MS = 900;
/** By now the loading cover (globals.css pendingCover, 200ms) is opaque over a link that got one. */
export const PRESS_COVERED_MS = 260;

/**
 * A touch screen has no hover, so a press shows instead: the link under a resting finger gets
 * `data-pressed` (and its row `--rise`, the height the fill climbs from the bottom edge). It
 * is not taken back when the finger lifts, which would read as a blink before the view changes;
 * it stays lit through the change and goes out once the boxes have landed. Under a loading cover it
 * goes out as soon as the cover hides it, or the cover would lift off a still lit link and flash. A finger that slides
 * or is taken over by scrolling lets the press go at once. Mouse pointers keep hover and `:active`.
 */
export function useTouchPress() {
  useEffect(() => {
    let pressed: HTMLElement | null = null;
    let start = { x: 0, y: 0 };
    let delay = 0;
    let hold = 0;
    const light = (link: HTMLElement) => {
      for (const host of new Set([link, link.closest('li'), link.parentElement])) {
        if (host instanceof HTMLElement) host.style.setProperty('--rise', `${-Math.ceil(host.getBoundingClientRect().height)}px`);
      }
      link.setAttribute('data-pressed', '');
    };
    /** Lets the press go at once, without its way out: nobody sees it under the cover. */
    const drop = (link: HTMLElement) => {
      const hosts = [link, link.closest('li'), link.parentElement].filter(host => host instanceof HTMLElement);
      hosts.forEach(host => { host.style.transition = 'none'; });
      release();
      void link.offsetWidth;
      hosts.forEach(host => { host.style.transition = ''; });
    };
    const release = () => {
      window.clearTimeout(delay);
      window.clearTimeout(hold);
      delay = 0;
      hold = 0;
      pressed?.removeAttribute('data-pressed');
      pressed = null;
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' || !event.isPrimary) return;
      release();
      const link = (event.target as Element | null)?.closest?.('a[href]');
      if (!(link instanceof HTMLElement)) return;
      pressed = link;
      start = { x: event.clientX, y: event.clientY };
      delay = window.setTimeout(() => light(link), PRESS_DELAY_MS);
    };
    const move = (event: PointerEvent) => {
      if (!pressed || hold || !event.isPrimary) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > PRESS_SLOP_PX) release();
    };
    // A link on its way has its cover on (useNavigationPending), however slow the line.
    const covered = () => {
      if (pressed?.hasAttribute('data-pending')) drop(pressed);
      else hold = window.setTimeout(release, PRESS_HOLD_MS - PRESS_COVERED_MS);
    };
    const up = (event: PointerEvent) => {
      if (!pressed || hold || !event.isPrimary) return;
      window.clearTimeout(delay);
      light(pressed);
      hold = window.setTimeout(covered, PRESS_COVERED_MS);
    };
    document.addEventListener('pointerdown', down, { passive: true });
    document.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('pointerup', up, { passive: true });
    document.addEventListener('pointercancel', release, { passive: true });
    return () => {
      release();
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', release);
    };
  }, []);
}

/**
 * Whether the pending cover's LOADING line fits the box it covers: the link, or the row a static
 * link stretches its cover over. Read once the cover is on, from its own font; a box too small for
 * it shows the lamp alone (`data-pending=compact`) rather than a clipped word.
 */
export function loadingFits(link: HTMLElement) {
  const host = getComputedStyle(link).position === 'static' ? link.offsetParent : link;
  if (!(host instanceof HTMLElement)) return true;
  const label = getComputedStyle(link, '::after');
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return true;
  context.font = label.font;
  const text = label.content.replace(/^["']|["']$/g, '');
  const spacing = (parseFloat(label.letterSpacing) || 0) * text.length;
  const needed = context.measureText(text).width + spacing + (parseFloat(label.paddingLeft) || 0);
  return needed + 8 <= host.clientWidth;
}

/** A view that has not arrived by now will not: the link stops claiming it is on its way. */
export const PENDING_LIMIT_MS = 15000;

/**
 * The move on its way: the control showing it (if any is on screen), where it goes, and whether
 * the router has been given it already (markSent).
 */
let pending: { control: HTMLElement | null; href: string; sent?: boolean } | null = null;
let limit = 0;

/** Takes the marks of markPending away: the view arrived, or will not. */
export function clearPending() {
  window.clearTimeout(limit);
  pending?.control?.removeAttribute('data-pending');
  pending = null;
  document.documentElement.removeAttribute('data-navigating');
}

/** Where the move on its way goes (markPending), until the address changes or it is given up. */
export const navigatingTo = () => pending?.href ?? null;

/** The move on its way has been handed to the router (holdRoute): pressing for it again does nothing. */
export function markSent(href: string) {
  if (pending?.href === href) pending.sent = true;
}

/** Where the move handed to the router goes, until the address changes or it is given up. */
export const sentTo = () => (pending?.sent ? pending.href : null);

/**
 * Marks a move to `href` as on its way to another view: the page gets `data-navigating`, and
 * `control` (the link pressed, or a button or key's on-screen control, useRouteHold) `data-pending`,
 * until the address changes (useNavigationPending) or PENDING_LIMIT_MS passes. One move at a time:
 * a new mark takes over.
 */
export function markPending(control: HTMLElement | null, href: string) {
  // Marking the same move again (its link pressed once more) keeps it handed over.
  const sent = pending?.href === href && pending.sent;
  clearPending();
  pending = { control, href, sent };
  if (control) {
    control.setAttribute('data-pending', '');
    if (!loadingFits(control)) control.setAttribute('data-pending', 'compact');
  }
  document.documentElement.setAttribute('data-navigating', '');
  limit = window.setTimeout(clearPending, PENDING_LIMIT_MS);
}

/**
 * Until the address changes, a link the router took over to go somewhere else gets
 * `data-pending` (and the page `data-navigating`): on a slow line the view can take seconds
 * to change, and without this the press would read as having missed. `location` is the
 * current path and query; when it changes the view has arrived and the marks go, whichever
 * control set them (a link here, a button or key through markPending).
 */
export function useNavigationPending(location: string) {
  useEffect(() => {
    const click = (event: MouseEvent) => {
      // The router prevents the default of the clicks it handles itself; anything else is the
      // browser's own navigation (new tab, download, outside link), which shows its own progress.
      if (!event.defaultPrevented) return;
      const link = (event.target as Element | null)?.closest?.('a[href]');
      if (!(link instanceof HTMLAnchorElement) || (link.target && link.target !== '_self')) return;
      const to = new URL(link.href);
      if (to.origin !== window.location.origin) return;
      if (to.pathname + to.search === window.location.pathname + window.location.search) return;
      markPending(link, link.getAttribute('href') ?? to.pathname + to.search);
    };
    document.addEventListener('click', click);
    return () => {
      clearPending();
      document.removeEventListener('click', click);
    };
  }, [location]);
}
