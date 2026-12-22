import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { TerminalEvent } from '../lib/events/types';
import { Shell } from '../features/shell/Shell';
import { EventCountdown } from '../features/events/EventCountdown';
import { useViewport } from '../features/stage/data';
import { useTransmitRange } from '../features/transmit/useTransmit';
import { stageOrigin } from '../features/stage/state';
import { NodeActivity } from '../features/transmit/NodeActivity';
import siteContent from '../features/about/content.json';
import NotFound from '../app/not-found';
import { ROUTE_HOLD_MS } from '../features/ui/useRouteHold';
import { TextPages } from '../features/stage/TextPages';
import { StageModeContext } from '../features/stage/usePaging';
import type { Measurer } from '../features/stage/text';

const navigation = vi.hoisted(() => ({ search: new URLSearchParams(), pathname: '/' }));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => navigation.search, usePathname: () => navigation.pathname, useRouter: () => router }));
// jsdom cannot measure text: a test that needs pages hands TextPages a measurer of its own.
const measuring = vi.hoisted(() => ({ fake: null as Measurer | null }));
vi.mock('../features/stage/text', async importOriginal => {
  const actual = await importOriginal<typeof import('../features/stage/text')>();
  return { ...actual, defaultMeasurer: () => measuring.fake ?? actual.defaultMeasurer() };
});

const artist = (id: string, name: string, extra: Partial<TerminalEvent['artists'][number]> = {}): TerminalEvent['artists'][number] => ({ id, name, origin: 'KR', dock: '1', time: 'TBA', status: 'ARCHIVED', ...extra });
const past: TerminalEvent = { id: 'OLD', session: 'Past event', subtitle: 'A past night', date: '2025-03-07', time: '23:00', venue: 'FAUST', district: 'SEOUL', coords: '', capacity: '', sound: '', status: 'ARCHIVED', artists: [artist('PUBLIC', 'VISIBLE ARTIST'), artist('PRIVATE', 'PRIVATE NAME', { status: 'CLASSIFIED' })] };
const upcoming: TerminalEvent = { ...past, id: 'TRM-03', session: 'TERMINAL [03]', date: '2099-11-28', time: '23:00 KST', status: 'UPCOMING', artists: [artist('03-A', 'NEXT ARTIST', { status: 'CONFIRMED' })] };

const clients: QueryClient[] = [];
function shell(events: TerminalEvent[] = [past]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  clients.push(client);
  client.setQueryData(['events'], events);
  client.setQueryData(['transmit', 1], { logs: [], total: 0, page: 1, totalPages: 0 });
  const tree = () => <QueryClientProvider client={client}><Shell><input aria-label="초안" defaultValue="keep this" /></Shell></QueryClientProvider>;
  const result = render(tree());
  const go = (pathname: string, search = '') => {
    navigation.pathname = pathname;
    navigation.search = new URLSearchParams(search);
    result.rerender(tree());
  };
  return { ...result, client, go };
}
const item = (container: HTMLElement, key: string) => container.querySelector<HTMLElement>(`[data-item="${key}"]`)!;
const detail = (container: HTMLElement, key: string) => container.querySelector<HTMLElement>(`[data-detail="${key}"]`)!;
const plate = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-plate="${id}"]`)!;
const shown = (element: HTMLElement) => element.getAttribute('data-visible') === 'true';

function viewport(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });
}
beforeEach(() => viewport(1440, 900));
afterEach(() => {
  cleanup();
  clients.splice(0).forEach(client => client.clear());
  navigation.search = new URLSearchParams();
  navigation.pathname = '/';
  router.push.mockReset();
  router.replace.mockReset();
  router.prefetch.mockReset();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete document.documentElement.dataset.stageMode;
});

describe('stage shell', () => {
  it('keeps hover off after a change of view until the pointer moves once the boxes have landed', () => {
    vi.useFakeTimers();
    const { container, go } = shell();
    const stage = () => container.querySelector('#stage')!;
    go('/signal');
    expect(stage()).toHaveAttribute('data-moving');
    // Moving while the boxes travel, or simply waiting, does not bring hover back.
    act(() => void fireEvent.pointerMove(window));
    act(() => void vi.advanceTimersByTime(1000));
    expect(stage()).toHaveAttribute('data-moving');
    // The first movement after landing does: the browser now re-finds what is under the pointer.
    act(() => void fireEvent.pointerMove(window));
    expect(stage()).not.toHaveAttribute('data-moving');
  });

  it('has no header, footer or menu: the wordmark rides on the next plate and the plates are the menu', () => {
    const { container, go } = shell();
    expect(screen.queryByRole('banner')).not.toBeInTheDocument();
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: '주 메뉴' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '화면 효과' })).not.toBeInTheDocument();
    const next = plate(container, 'next');
    expect(within(next).getAllByText('TERMINAL').some(word => !word.closest('a'))).toBe(true);
    // The language switch is not a site-wide control: it sits only in the heads of bilingual texts.
    expect(within(next).queryByRole('group', { name: '소개글 언어' })).not.toBeInTheDocument();
    // The account is a plate of its own: one link out of the site, in a new tab, a tile on the home and a chip elsewhere.
    const follow = () => within(plate(container, 'instagram')).getByRole('link', { name: /@terminal\.signal 팔로우, 새 탭에서 열기/ });
    expect(plate(container, 'instagram')).toHaveAttribute('data-mode', 'tile');
    expect(follow()).toHaveAttribute('href', 'https://www.instagram.com/terminal.signal/');
    expect(follow()).toHaveAttribute('target', '_blank');
    go('/events');
    expect(plate(container, 'events')).toHaveAttribute('data-mode', 'hero');
    expect(within(plate(container, 'events')).getByRole('heading', { level: 1, name: /이벤트/ })).toBeInTheDocument();
    // The other plates are still there, re-fitted, as real links.
    expect(within(plate(container, 'log')).getByRole('link')).toHaveAttribute('href', '/transmit');
    expect(within(plate(container, 'artists')).getByRole('link', { name: /아티스트/ })).toHaveAttribute('href', '/artists');
    expect(within(plate(container, 'next')).getAllByText('TERMINAL').length).toBeGreaterThan(0);
    expect(plate(container, 'instagram')).toHaveAttribute('data-mode', 'chip');
    expect(follow()).toHaveAttribute('href', 'https://www.instagram.com/terminal.signal/');
  });

  it('gives every view but the home a back card to the view before it, and a home key at the band’s end', () => {
    const { container, go } = shell([past, upcoming]);
    const back = () => container.querySelector<HTMLElement>('[data-back]')!;
    const home = () => container.querySelector<HTMLElement>('[data-home]')!;
    expect(back()).toHaveAttribute('data-visible', 'false');
    expect(home()).toHaveAttribute('data-visible', 'false');
    go('/events');
    expect(within(back()).getByRole('link', { name: '이전 화면으로: 홈' })).toHaveAttribute('href', '/');
    expect(within(back()).queryByRole('link', { name: '홈으로' })).not.toBeInTheDocument();
    expect(home()).toHaveAttribute('data-visible', 'true');
    expect(within(home()).getByRole('link', { name: '홈으로' })).toHaveAttribute('href', '/');
    go('/events/OLD');
    go('/artists/appearance:OLD:PUBLIC');
    expect(within(back()).getByRole('link', { name: '이전 화면으로: Past event' })).toHaveAttribute('href', '/events/OLD');
    expect(within(home()).getByRole('link', { name: '홈으로' })).toHaveAttribute('href', '/');
    go('/events/OLD');
    expect(within(back()).getByRole('link', { name: '이전 화면으로: 이벤트' })).toHaveAttribute('href', '/events');
    // Home is the root: from there the trail starts over.
    go('/');
    go('/signal');
    expect(within(back()).getByRole('link', { name: '이전 화면으로: 홈' })).toHaveAttribute('href', '/');
  });

  it('reads a query with the path it belongs to: back from a list page left, and a page opened directly backs up home', () => {
    const events = Array.from({ length: 40 }, (_, index) => ({ ...past, id: `EVENT ${String(index).padStart(2, '0')}`, session: `EVENT ${index}` }));
    const back = (container: HTMLElement) => within(container.querySelector<HTMLElement>('[data-back]')!);
    const moved = shell(events);
    moved.go('/events', 'page=2');
    moved.go('/artists');
    expect(back(moved.container).getByRole('link', { name: '이전 화면으로: 이벤트' })).toHaveAttribute('href', '/events?page=2');
    cleanup();
    // Opened at a list page, the first view is that page: back leads up to the home, and nothing moves.
    navigation.pathname = '/events';
    navigation.search = new URLSearchParams('page=2');
    const direct = shell(events);
    expect(back(direct.container).getByRole('link', { name: '이전 화면으로: 홈' })).toHaveAttribute('href', '/');
    expect(direct.container.querySelector('#stage')).not.toHaveAttribute('data-moving');
  });

  it('ends at the home when a file was opened directly: BACK never leads back down, nor to an address with no record', () => {
    const back = (container: HTMLElement) => within(container.querySelector<HTMLElement>('[data-back]')!).getByRole('link').getAttribute('href');
    for (const [start, way] of [
      ['/events/OLD', ['/events', '/']],
      ['/events/TRM-03/request', ['/events/TRM-03', '/events', '/']],
      ['/artists/appearance:OLD:PUBLIC', ['/artists', '/']],
      ['/events/NOPE', ['/']],
      ['/artists/nobody', ['/']],
    ] as const) {
      navigation.pathname = start;
      const { container, go } = shell([past, upcoming]);
      const walked: (string | null)[] = [];
      while (walked.length < 6 && walked.at(-1) !== '/') {
        walked.push(back(container));
        if (walked.at(-1) !== '/') go(walked.at(-1)!);
      }
      expect(walked, start).toEqual(way);
      cleanup();
    }
  });

  it('puts the reader back where they were on BACK, and at the top on any other way in', () => {
    const { container, go } = shell([past, upcoming]);
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(((to: ScrollToOptions) => { Object.defineProperty(window, 'scrollY', { configurable: true, value: to.top }); }) as typeof window.scrollTo);
    const press = (scope: string, name: RegExp | string) => fireEvent.click(within(container.querySelector<HTMLElement>(scope)!).getByRole('link', { name }));
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 640 });
    press('[data-plate=events]', /TERMINAL \[03\]/);
    go('/events/TRM-03');
    expect(window.scrollY).toBe(0);
    press('[data-back]', '이전 화면으로: 홈');
    go('/');
    expect(window.scrollY).toBe(640);
    press('[data-plate=events]', /TERMINAL \[03\]/);
    go('/events/TRM-03');
    press('[data-home]', '홈으로');
    go('/');
    expect(window.scrollY).toBe(0);
    scroll.mockRestore();
  });

  it('makes every plate but the open one a single link, with its cells as cards of their own', () => {
    const { container, go } = shell([past, upcoming]);
    const face = (id: string) => plate(container, id).querySelector(':scope > [data-layer=current] > *');
    expect(face('events')).toHaveAttribute('href', '/events');
    expect(face('artists')).toHaveAttribute('href', '/artists');
    expect(face('log')).toHaveAttribute('href', '/transmit');
    expect(within(plate(container, 'next')).getByRole('link', { name: /다음 이벤트 TERMINAL \[03\] A past night 상세 보기/ })).toHaveAttribute('href', '/events/TRM-03');
    expect(within(item(container, 'event:TRM-03')).getByRole('link')).toHaveAttribute('href', '/events/TRM-03');
    go('/events');
    expect(face('events')?.tagName).not.toBe('A');
    // In the band the next session is a chip: one link to its file.
    expect(within(plate(container, 'next')).getByRole('link', { name: /다음 이벤트\s*TERMINAL \[03\]/ })).toHaveAttribute('href', '/events/TRM-03');
  });

  it('keeps layout children and typed drafts mounted across views', () => {
    const { go } = shell();
    const draft = screen.getByRole('textbox', { name: '초안' });
    fireEvent.change(draft, { target: { value: 'typed' } });
    go('/artists');
    expect(screen.getByRole('textbox', { name: '초안' })).toBe(draft);
    expect(draft).toHaveValue('typed');
  });

  it('asks a short desktop window to grow, and lets the visitor go on anyway', () => {
    viewport(1440, 520);
    const { container } = shell();
    expect(screen.getByRole('heading', { level: 1, name: '창을 조금 더 키워 주십시오' })).toBeInTheDocument();
    expect(container.querySelector('#stage')).toHaveAttribute('data-short');
    fireEvent.click(screen.getByRole('button', { name: '이대로 보기' }));
    expect(screen.queryByRole('heading', { name: '창을 조금 더 키워 주십시오' })).not.toBeInTheDocument();
    expect(container.querySelector('#stage')).not.toHaveAttribute('data-short');
    cleanup();
    // A narrow (phone) window is never asked: it gets sheets.
    viewport(390, 520);
    shell();
    expect(screen.queryByRole('heading', { name: '창을 조금 더 키워 주십시오' })).not.toBeInTheDocument();
  });

  it('never switches to a scrolling page: a narrow window gets sheets to snap between', () => {
    const { container } = shell();
    expect(container.querySelector('#stage')).toHaveAttribute('data-stage', 'stage');
    expect(document.documentElement.dataset.stageMode).toBe('stage');
    expect(document.documentElement.dataset.sheets).toBe('1');
    cleanup();
    viewport(390, 844);
    const small = shell();
    expect(small.container.querySelector('#stage')).toHaveAttribute('data-stage', 'stage');
    expect(Number(document.documentElement.dataset.sheets)).toBeGreaterThan(1);
  });
});

describe('stage views', () => {
  it('keeps the row as a sub-plate of the directory and opens the session as a plate of its own', async () => {
    const { container, go } = shell([past, upcoming]);
    go('/events');
    const row = item(container, 'event:OLD');
    expect(row).toHaveAttribute('data-mode', 'row');
    // Sub-plates live inside their plate: they ride along with it.
    expect(plate(container, 'events').contains(row)).toBe(true);
    expect(within(row).getByRole('link', { name: /Past event/ })).toHaveAttribute('href', '/events/OLD');
    go('/events/OLD');
    expect(item(container, 'event:OLD')).toBe(row);
    // The list is a chip in the file's band: its rows fold away (kept mounted, to grow back).
    expect(row).toHaveAttribute('data-mode', 'folded');
    const file = detail(container, 'event:OLD');
    expect(file).toHaveAttribute('data-mode', 'open');
    const title = await within(file).findByRole('heading', { level: 1, name: 'Past event' });
    await waitFor(() => expect(title).toHaveFocus());
    expect(plate(container, 'events')).toHaveAttribute('data-mode', 'chip');
    go('/events');
    expect(item(container, 'event:OLD')).toBe(row);
    expect(row).toHaveAttribute('data-mode', 'row');
    // Closing, the file keeps what it showed: nothing is drawn afresh in a box on its way out.
    expect(title.isConnected).toBe(true);
    expect(title.closest('[data-layer]')).toHaveAttribute('data-layer', 'current');
    expect(detail(container, 'event:OLD')).toHaveAttribute('data-mode', 'closed');
    expect(detail(container, 'event:OLD')).toHaveAttribute('data-visible', 'false');
  });

  it('goes back on Escape like the back card, with its loading cover, but not while typing', () => {
    vi.useFakeTimers();
    const { go } = shell();
    go('/events');
    go('/events/OLD');
    fireEvent.keyDown(screen.getByRole('textbox', { name: '초안' }), { key: 'Escape' });
    act(() => { vi.advanceTimersByTime(ROUTE_HOLD_MS); });
    expect(router.push).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    const back = screen.getByRole('link', { name: /이전 화면으로/ });
    expect(back).toHaveAttribute('data-pending');
    expect(router.push).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(ROUTE_HOLD_MS); });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    act(() => { vi.advanceTimersByTime(ROUTE_HOLD_MS); });
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/events', { scroll: false });
    go('/events');
    expect(back).not.toHaveAttribute('data-pending');
  });

  it('turns a list page by arrow key with the loading cover on the pager key it stands for', () => {
    vi.useFakeTimers();
    const events = Array.from({ length: 40 }, (_, index) => ({ ...past, id: `EVENT ${String(index).padStart(2, '0')}`, session: `EVENT ${index}` }));
    const { container, go } = shell(events);
    go('/events', 'page=2');
    const pager = within(screen.getByRole('navigation', { name: '목록 쪽 이동' }));
    const prev = pager.getByRole('link', { name: 'PREV' });
    container.querySelector<HTMLElement>('#stage')!.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(prev).toHaveAttribute('data-pending');
    expect(router.push).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(ROUTE_HOLD_MS); });
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    act(() => { vi.advanceTimersByTime(ROUTE_HOLD_MS); });
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/events', { scroll: false });
  });

  it('groups the public running order by stage without private names, and closes past requests', () => {
    const { container, go } = shell([{ ...past, artists: [...past.artists, artist('SECOND', 'SECOND ARTIST', { dock: '2', time: '02:00–03:00' })] }]);
    go('/events/OLD');
    const file = detail(container, 'event:OLD');
    expect(within(within(file).getByRole('region', { name: '무대 1' })).getByRole('link', { name: /VISIBLE ARTIST/ })).toHaveAttribute('href', '/artists/appearance%3AOLD%3APUBLIC');
    expect(within(file).getByRole('region', { name: '무대 2' })).toHaveTextContent('02:00–03:00');
    expect(container).not.toHaveTextContent('PRIVATE NAME');
    expect(within(file).queryByRole('link', { name: /게스트 신청/ })).not.toBeInTheDocument();
  });

  it('hands the session link on: a phone share sheet, otherwise a copy, said in the key itself', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const shareSheet = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    Object.defineProperty(navigator, 'share', { configurable: true, value: shareSheet });
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    try {
      const { container, go } = shell();
      go('/events/OLD');
      const file = detail(container, 'event:OLD');
      const key = within(file).getByRole('button', { name: /SHARE/ });
      expect(key).toHaveTextContent('링크 공유');
      // A desktop pointer copies the address, even where a share sheet exists.
      fireEvent.click(key);
      await waitFor(() => expect(key).toHaveTextContent('링크 복사됨'));
      // The public address, whatever address the page was opened at.
      expect(writeText).toHaveBeenCalledWith('https://terminal.stann.kr/events/OLD');
      expect(shareSheet).not.toHaveBeenCalled();
      expect(within(file).getByText('링크 복사됨', { selector: '[role="status"]' })).toBeInTheDocument();
      // A phone opens its share sheet with the session's name and address.
      Object.defineProperty(window, 'matchMedia', { configurable: true, value: (query: string) => ({ matches: query === '(pointer: coarse)' }) });
      fireEvent.click(key);
      await waitFor(() => expect(shareSheet).toHaveBeenCalledWith({ title: 'Past event', url: 'https://terminal.stann.kr/events/OLD' }));
      expect(writeText).toHaveBeenCalledTimes(1);
    } finally {
      delete (navigator as { clipboard?: unknown }).clipboard;
      delete (navigator as { share?: unknown }).share;
      delete (window as { matchMedia?: unknown }).matchMedia;
      delete (window as { isSecureContext?: unknown }).isSecureContext;
    }
  });

  it('opens the briefing on the session log line under its full name, in the chosen language', () => {
    const named = { ...upcoming, session: 'TERMINAL [03] : Vulpecula Junction', log: { ko: '헬리오포즈 돌파 후 204일. 미확인 신호 수신.', en: '204 days past the heliopause. Unidentified signal received.' }, description: { ko: '한국어 소개', en: 'English briefing' } };
    const { container, go } = shell([named]);
    go('/events/TRM-03');
    const briefing = within(detail(container, 'event:TRM-03')).getByRole('group', { name: '이벤트 소개' });
    const lines = () => Array.from(briefing.querySelectorAll('p'), p => p.textContent);
    expect(lines()[0]).toBe('TERMINAL [03]: Vulpecula Junction\n헬리오포즈 돌파 후 204일. 미확인 신호 수신.');
    expect(lines()[1]).toBe('한국어 소개');
    fireEvent.click(within(detail(container, 'event:TRM-03')).getByRole('button', { name: 'EN' }));
    expect(lines()[0]).toBe('TERMINAL [03]: Vulpecula Junction\n204 days past the heliopause. Unidentified signal received.');
    fireEvent.click(within(detail(container, 'event:TRM-03')).getByRole('button', { name: 'KO' }));
    window.localStorage.removeItem('terminal:language');
  });

  it('puts the timetable image under the running order, one link out to the full image, and drops it when it fails', () => {
    const src = 'https://media.stann.kr/terminal/TRM-03-timetable.test.jpg';
    const { container, go } = shell([{ ...upcoming, timetableUrl: src }]);
    go('/events/TRM-03');
    const order = within(detail(container, 'event:TRM-03')).getByRole('region', { name: '공연표' });
    const link = within(order).getByRole('link', { name: /타임테이블 — 새 탭에서 확대/ });
    expect(link).toHaveAttribute('href', src);
    expect(link).toHaveAttribute('target', '_blank');
    expect(order).toHaveTextContent('NEXT ARTIST');
    fireEvent.error(within(link).getByRole('img'));
    expect(within(order).queryByRole('link', { name: /타임테이블/ })).not.toBeInTheDocument();
  });

  it('holds the running order’s place with the teaser: the poster is a picture, the video plays from its key alone', () => {
    const teaser = { posterUrl: 'https://media.stann.kr/terminal/poster.jpg', teaserUrl: 'https://media.stann.kr/terminal/teaser.mp4' };
    const { container, go } = shell([{ ...upcoming, ...teaser, time: 'TBA', artists: [] }]);
    go('/events/TRM-03');
    const session = detail(container, 'event:TRM-03');
    const slot = within(within(session).getByRole('region', { name: '티저' }));
    expect(session).not.toHaveTextContent('TBA');
    expect(slot.getByRole('img', { name: /티저 포스터/ }).closest('a, button')).toBeNull();
    fireEvent.click(slot.getByRole('button', { name: '티저 영상 보기' }));
    const video = slot.getByLabelText(/티저 영상/);
    expect(video).toHaveAttribute('src', teaser.teaserUrl);
    fireEvent.error(video);
    expect(slot.getByRole('alert')).toBeInTheDocument();
    expect(slot.getByRole('img', { name: /티저 포스터/ })).toBeInTheDocument();
  });

  it('offers the language only where a text comes in two, and reads the browser’s language first', () => {
    const bilingualEvent = { ...past, subtitle: 'A Voyage to the Unknown Sector.', stage: { ko: '방향', en: 'Bearing' }, description: { ko: '한국어 소개\n둘째 줄\n\n다음 문단', en: 'English briefing\nSecond line\n\nNext paragraph' } };
    const { container, go } = shell([bilingualEvent]);
    go('/events/OLD');
    const file = detail(container, 'event:OLD');
    expect(file).toHaveTextContent('한국어 소개');
    const briefing = within(file).getByRole('group', { name: '이벤트 소개' });
    expect(Array.from(briefing.querySelectorAll('p'), p => p.textContent)).toEqual(['한국어 소개\n둘째 줄', '다음 문단']);
    expect(file).not.toHaveTextContent('방향');
    expect(file).not.toHaveTextContent(bilingualEvent.subtitle);
    const toggle = within(file).getByRole('group', { name: '소개글 언어' });
    fireEvent.click(within(toggle).getByRole('button', { name: 'EN' }));
    expect(file).toHaveTextContent('English briefing');
    expect(Array.from(briefing.querySelectorAll('p'), p => p.textContent)).toEqual(['English briefing\nSecond line', 'Next paragraph']);
    expect(file).not.toHaveTextContent('Bearing');
    expect(file).not.toHaveTextContent(bilingualEvent.subtitle);
    expect(window.localStorage.getItem('terminal:language')).toBe('en');
    fireEvent.click(within(toggle).getByRole('button', { name: 'KO' }));
    window.localStorage.removeItem('terminal:language');
  });

  it('reads the complete manifesto in either language, its section labels as headings and its paragraphs intact', () => {
    const { container, go } = shell();
    go('/about');
    const about = plate(container, 'about');
    const copy = within(about).getByRole('group', { name: 'TERMINAL 소개' });
    const toggle = within(about).getByRole('group', { name: '소개글 언어' });
    for (const language of ['ko', 'en'] as const) {
      fireEvent.click(within(toggle).getByRole('button', { name: language.toUpperCase() }));
      const paragraphs = siteContent.manifesto[language].split('\n\n');
      const label = /^\[ (.+?) \]\n/;
      expect(Array.from(copy.querySelectorAll('p'), p => p.textContent)).toEqual([
        siteContent.tagline,
        ...paragraphs.map(text => text.replace(label, '')),
        'Terminal Architect : STANN LUMO',
      ]);
      expect(within(copy).getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(
        paragraphs.flatMap(text => text.match(label)?.[1] ?? []),
      );
    }
    fireEvent.click(within(toggle).getByRole('button', { name: 'KO' }));
    window.localStorage.removeItem('terminal:language');
  });

  it('opens the merch with on-site sale first, a picture chooser, and the DM as an outside link', () => {
    const { container, go } = shell();
    go('/merch');
    const merch = plate(container, 'merch');
    expect(within(merch).getByRole('heading', { level: 1 })).toHaveTextContent('Signal Tee');
    const sizes = merch.querySelector('dl[aria-label="사이즈"]')!;
    expect(Array.from(sizes.querySelectorAll('dt'), dt => dt.textContent)).toEqual(['L', 'XL']);
    const ways = within(merch).getAllByRole('listitem').map(item => item.textContent);
    expect(ways[0]).toMatch(/FAUST 상시 판매.*FAUST SEOUL 인포/);
    expect(ways[1]).toMatch(/인스타그램 DM/);
    // The sale goes on after the night it was made for: no date that passes.
    expect(ways.join()).not.toMatch(/\d+월 \d+일/);
    const lead = within(merch).getByRole('link', { name: /Signal Tee 뒷면 펄스 프린트 클로즈업/ });
    const chooser = within(merch).getByRole('group', { name: '사진 고르기' });
    fireEvent.click(within(chooser).getByRole('button', { name: /앞면/ }));
    expect(lead).toHaveAccessibleName(/Signal Tee 앞면/);
    expect(within(chooser).getByRole('button', { name: /앞면/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(merch).getByRole('link', { name: /DM으로 문의\s*@terminal\.signal/ })).toHaveAttribute('target', '_blank');
    expect(merch).not.toHaveTextContent(/계좌번호/);
  });

  it('notes the latest session on the card of an artist with no set to come', () => {
    const later = { ...past, id: 'LATER', date: '2025-09-05', artists: [artist('AGAIN', 'STANN LUMO')] };
    const { container, go } = shell([{ ...past, id: 'TRM-01', artists: [artist('01-A', 'STANN LUMO')] }, { ...later, id: 'TRM-02', artists: [artist('02-A', 'STANN LUMO')] }]);
    go('/artists');
    expect(container.querySelector('[data-item^="artist:"]')).toHaveTextContent('최근 TRM-02');
  });

  it('shows no language switch for a text in one language', () => {
    const { container, go } = shell([{ ...past, description: { ko: '한국어만', en: '' } }]);
    go('/events/OLD');
    expect(within(detail(container, 'event:OLD')).queryByRole('group', { name: '소개글 언어' })).not.toBeInTheDocument();
  });

  it('drops the text-art frame lines of an invitation but keeps its title', () => {
    const framed = { ...past, invitationLines: { ko: ['인사말', '┌──────────┐', ' TERMINAL [01] : BOOT', '└──────────┘', '[ NOTICE ]'], en: [] } } as TerminalEvent;
    const { container, go } = shell([framed]);
    go('/events/OLD');
    const file = detail(container, 'event:OLD');
    expect(file).toHaveTextContent('TERMINAL [01] : BOOT');
    expect(file).toHaveTextContent('[ NOTICE ]');
    expect(file.textContent).not.toMatch(/[┌└─]/);
  });

  it('opens the guest form inside the session file on /request', () => {
    const { container, go } = shell([past, upcoming]);
    go('/events/TRM-03/request');
    const file = detail(container, 'event:TRM-03');
    expect(within(file).getByRole('heading', { name: '게스트 신청서' })).toBeInTheDocument();
    expect(within(file).getByRole('link', { name: '신청 닫기' })).toHaveAttribute('href', '/events/TRM-03');
    expect(within(file).queryByRole('group', { name: '이벤트 소개' })).not.toBeInTheDocument();
  });

  it('restores a guest draft after leaving the session, with the code awaiting verification again', async () => {
    const openEvent = { ...upcoming, date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10), guestAccess: true };
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(
      url.startsWith('/api/transmit') ? { logs: [], total: 0, page: 1, totalPages: 0 }
        : url === '/api/events' ? [openEvent] : { name: 'INVITER' },
    )))));
    const { container, go } = shell([openEvent]);
    const form = () => within(detail(container, 'event:TRM-03').querySelector<HTMLElement>(':scope > [data-layer=current]')!);
    go('/events/TRM-03/request');
    fireEvent.change(form().getByLabelText(/초대 코드/), { target: { value: 'CODE' } });
    fireEvent.click(form().getByRole('button', { name: '코드 확인' }));
    await waitFor(() => expect(form().getByLabelText(/^이름/)).toBeEnabled());
    fireEvent.change(form().getByLabelText(/^이름/), { target: { value: 'Example' } });
    fireEvent.change(form().getByRole('textbox', { name: /인스타그램 ID/ }), { target: { value: 'example' } });
    go('/about');
    // Let the closed file rest (DETAIL_REST_MS): it releases the actual form instance.
    await act(() => new Promise(resolve => setTimeout(resolve, 950)));
    go('/events/TRM-03/request');
    expect(form().getByLabelText(/초대 코드/)).toHaveValue('CODE');
    expect(form().getByLabelText(/^이름/)).toHaveValue('Example');
    expect(form().getByRole('textbox', { name: /인스타그램 ID/ })).toHaveValue('@example');
    expect(form().getByLabelText(/^이름/)).toBeDisabled();
    expect(form().getByRole('button', { name: '게스트 신청 저장' })).toBeDisabled();
    vi.unstubAllGlobals();
  });

  it('shows the coming set on an artist file and leaves the guest request to the event file', () => {
    // A session three days out with invite codes ready: its guest request is open.
    const soon = new Date(Date.now() + 3 * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10);
    const { container, go } = shell([past, { ...upcoming, date: soon, guestAccess: true }]);
    // The fixture's TRM-03 row is mapped to a canonical artist key.
    go('/artists/stann-lumo');
    const file = detail(container, 'artist:stann-lumo');
    expect(within(file).getByRole('region', { name: '다음 무대' })).toHaveTextContent('TRM-03');
    expect(file.querySelector('a[href$="/request"]')).toBeNull();
  });

  it('reads the mobile artist file as records, biography, then shared lineup in document order', () => {
    viewport(390, 844);
    const event = { ...past, artists: [...past.artists, artist('SECOND', 'SECOND ARTIST')] };
    const { container, go } = shell([event]);
    go('/artists/appearance:OLD:PUBLIC');
    const file = detail(container, 'artist:appearance:OLD:PUBLIC');
    const records = within(file).getByRole('heading', { name: '출연 기록' });
    const biography = within(file).getByRole('region', { name: '소개' });
    const shared = within(file).getByRole('heading', { name: '같은 세션 출연진' });
    expect(records.compareDocumentPosition(biography) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(biography.compareDocumentPosition(shared) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(file).getByRole('link', { name: 'SECOND ARTIST' })).toHaveAttribute('href', '/artists/appearance%3AOLD%3ASECOND');
    expect(file).not.toHaveTextContent('PRIVATE NAME');
  });

  it('leaves a missing session or artist to the stage, and gives other unknown addresses the not-found page', () => {
    navigation.pathname = '/events/NOPE';
    const { container, rerender } = render(<NotFound />);
    expect(container).toBeEmptyDOMElement();
    navigation.pathname = '/artists/nobody';
    rerender(<NotFound />);
    expect(container).toBeEmptyDOMElement();
    navigation.pathname = '/not-a-terminal-page';
    rerender(<NotFound />);
    expect(screen.getByRole('heading', { name: '이 주소의 기록을 찾을 수 없습니다' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '홈으로' })).toHaveAttribute('href', '/');
  });

  it('shows an unknown session as an error inside the open directory', () => {
    const { container, go } = shell();
    go('/events/NOPE');
    expect(plate(container, 'events')).toHaveAttribute('data-mode', 'hero');
    expect(screen.getByRole('alert')).toHaveTextContent('NOPE');
  });

  it('orders live, upcoming, then past sessions in the directory and hides private names', () => {
    const live = { ...past, id: 'LIVE', session: 'Live event', date: '2000-01-01', status: 'LIVE' as const };
    const { container, go } = shell([past, upcoming, live]);
    go('/events');
    const rows = [...container.querySelectorAll<HTMLElement>('[data-item^="event:"][data-mode=row]')];
    expect(rows.map(row => row.dataset.item)).toEqual(['event:LIVE', 'event:TRM-03', 'event:OLD']);
    expect(container).not.toHaveTextContent('PRIVATE NAME');
  });

  it('pages the directory by the rows that fit and links pages without removed filters', () => {
    const events = Array.from({ length: 40 }, (_, index) => ({ ...past, id: `EVENT ${String(index).padStart(2, '0')}`, session: `EVENT ${index}` }));
    const { container, go } = shell(events);
    go('/events');
    const perPage = [...container.querySelectorAll<HTMLElement>('[data-item^="event:"]')].filter(shown).length;
    expect(perPage).toBeGreaterThan(2);
    go('/events', 'page=2&q=absent&year=1900');
    const rows = [...container.querySelectorAll<HTMLElement>('[data-item^="event:"]')].filter(shown);
    expect(rows[0]).toHaveAttribute('data-item', `event:EVENT ${String(perPage).padStart(2, '0')}`);
    const pager = screen.getByRole('navigation', { name: '목록 쪽 이동' });
    expect(within(pager).getByRole('link', { name: 'PREV' })).toHaveAttribute('href', '/events');
    expect(screen.queryByRole('textbox', { name: /검색/ })).not.toBeInTheDocument();
  });

  it('shows an address past the last list page as the last page, and leaves the address as it is', async () => {
    const events = Array.from({ length: 40 }, (_, index) => ({ ...past, id: `EVENT ${String(index).padStart(2, '0')}`, session: `EVENT ${index}` }));
    const { container, go } = shell(events);
    go('/events');
    const pager = () => within(screen.getByRole('navigation', { name: '목록 쪽 이동' }));
    const last = pager().getByText(/^\d+ \/ \d+$/).textContent!.split('/')[1].trim();
    go('/events', 'page=9');
    expect(pager().getByText(`${last} / ${last}`)).toBeInTheDocument();
    // The number of pages follows the window: a wider one must not rewrite where a narrower one was.
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('links repeated confirmed appearances to one canonical artist and highlights only STANN LUMO', () => {
    const lumo = { ...past.artists[0], name: 'STANN LUMO' };
    const { container, go } = shell([
      { ...past, id: 'TRM-01', artists: [{ ...lumo, id: '01-A' }] },
      { ...past, id: 'TRM-02', artists: [{ ...lumo, id: '02-A' }] },
      { ...past, id: 'OTHER', artists: [{ ...lumo, id: 'X', name: 'OTHER ARTIST' }] },
    ]);
    go('/artists');
    const canonical = item(container, 'artist:stann-lumo');
    expect(within(canonical).getByRole('link')).toHaveAttribute('data-featured', 'true');
    expect(within(canonical).getByRole('heading', { name: 'STANN LUMO' })).toBeInTheDocument();
    const other = item(container, 'artist:appearance:OTHER:X');
    expect(within(other).getByRole('link')).not.toHaveAttribute('data-featured');
    expect(container).not.toHaveTextContent('참여 이벤트');
    expect(container).not.toHaveTextContent('최근 출연');
  });

  it('keeps the artist biography and source events without attendance or recency summaries', () => {
    const { container, go } = shell([{ ...past, artists: [{ ...past.artists[0], description: 'Artist biography' }] }]);
    go('/artists/appearance:OLD:PUBLIC');
    const file = detail(container, 'artist:appearance:OLD:PUBLIC');
    expect(within(file).getByRole('heading', { level: 1, name: 'VISIBLE ARTIST' })).toBeInTheDocument();
    expect(within(file).getAllByRole('link', { name: /Past event/ })[0]).toHaveAttribute('href', '/events/OLD');
    expect(within(file).getByText('Artist biography')).toBeInTheDocument();
    expect(container).not.toHaveTextContent('APPEARANCES');
  });
});

describe('home plates', () => {
  it('counts down to the next session and keeps useful links when there are none', async () => {
    const { container, client } = shell([past, upcoming]);
    const next = within(plate(container, 'next')).getByRole('region', { name: '대표 이벤트' });
    expect(within(next).getByRole('heading', { name: 'TERMINAL [03]' })).toBeInTheDocument();
    expect(within(next).getByRole('timer', { name: '이벤트 시작까지 남은 시간' })).toBeInTheDocument();
    act(() => client.setQueryData(['events'], []));
    expect(await within(plate(container, 'next')).findByText('공개된 이벤트가 아직 없습니다')).toBeInTheDocument();
    expect(within(plate(container, 'next')).getByRole('link', { name: /소식 신청/ })).toHaveAttribute('href', '/signal');
  });

  it('shows node activity without times, visitor handles or messages', async () => {
    const { container, client } = shell();
    act(() => client.setQueryData(['transmit', 1], { logs: [
      { id: 'log-1', ts: '2026.05.09 / 00:10', handle: 'SECRET_HANDLE', message: 'free text', createdAt: '2026-05-08T15:10:00.000Z' },
      { id: 'log-2', ts: '2026.05.09 / 00:20', handle: 'NODE-K7Q2M', message: 'node text', createdAt: '2026-05-08T15:20:00.000Z' },
    ], total: 2, page: 1, totalPages: 1 }));
    // The home log is short: its first row is enough to show a free handle printed as a node tag.
    await waitFor(() => expect(plate(container, 'log').querySelector('li b')).not.toBeNull());
    expect(plate(container, 'log').querySelector('li b')?.textContent).toMatch(/^NODE-[A-HJ-NP-Z2-9]{5}$/);
    expect(container).not.toHaveTextContent('05.09');
    expect(container).not.toHaveTextContent('SECRET_HANDLE');
    expect(container).not.toHaveTextContent('free text');
  });

  it('lists as many nodes as the plate asks for, joining server pages and keeping rows while one loads', async () => {
    const node = (n: number) => ({ id: `log-${n}`, ts: '', handle: `NODE-${'ABCDEFGHJK'[n % 10]}2345`, message: '', createdAt: '' });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData(['transmit', 1], { logs: [0, 1, 2, 3, 4].map(node), total: 8, page: 1, totalPages: 2 });
    let resolve!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise<Response>(r => { resolve = r; })));
    const { container } = render(<QueryClientProvider client={client}><NodeActivity limit={8} quiet /></QueryClientProvider>);
    // The second page is still on its way: the first five stay on screen.
    expect(container.querySelectorAll('li')).toHaveLength(5);
    await act(async () => resolve(new Response(JSON.stringify({ logs: [5, 6, 7].map(node), total: 8, page: 2, totalPages: 2 }), { headers: { 'Content-Type': 'application/json' } })));
    await waitFor(() => expect(container.querySelectorAll('li')).toHaveLength(8));
    vi.unstubAllGlobals();
  });

  it('grows a file out of the pressed line once, then trades sessions in place without folding it down', () => {
    const { container, go } = shell([past, upcoming]);
    go('/events');
    const pressed = { x: 5, y: 5, w: 33, h: 11 };
    const styles = (box: HTMLElement, step: () => void) => {
      const seen: string[] = [];
      const observer = new MutationObserver(records => records.forEach(record => seen.push(record.oldValue ?? '')));
      observer.observe(box, { attributes: true, attributeFilter: ['style'], attributeOldValue: true });
      step();
      observer.takeRecords().forEach(record => seen.push(record.oldValue ?? ''));
      observer.disconnect();
      return seen.join(' | ');
    };
    // Opened from the directory, the file sets out from the pressed line.
    stageOrigin.record({ kind: 'event', id: 'TRM-03', rect: pressed });
    go('/events/TRM-03');
    const box = detail(container, 'event:TRM-03');
    stageOrigin.record({ kind: 'event', id: 'TRM-03', rect: pressed });
    go('/events');
    stageOrigin.record({ kind: 'event', id: 'TRM-03', rect: pressed });
    expect(styles(box, () => go('/events/TRM-03'))).toContain('width: 33px');
    expect(box.querySelector('[data-layer=current]')).not.toHaveAttribute('data-swap');
    // From an open session to another: the same box stays put and only trades its content.
    stageOrigin.record({ kind: 'event', id: 'OLD', rect: pressed });
    expect(styles(box, () => go('/events/OLD'))).not.toContain('width: 33px');
    expect(box).toHaveAttribute('data-detail', 'event:OLD');
    // Its content is traded part by part in place (no rise, which would read as the box twitching),
    // the old session leaving the same way.
    expect(box.querySelector('[data-layer=current]')).toHaveAttribute('data-swap', 'still');
    expect([...box.querySelectorAll('[data-layer=leaving]')].at(-1)).toHaveAttribute('data-swap', 'still');
  });

  it('draws the session cells as the sessions’ own elements, which become the directory rows', () => {
    const { container, go } = shell([past, upcoming]);
    const cell = item(container, 'event:TRM-03');
    expect(cell).toHaveAttribute('data-mode', 'cell');
    expect(within(plate(container, 'events')).queryAllByRole('listitem')).toHaveLength(0);
    go('/events');
    expect(item(container, 'event:TRM-03')).toBe(cell);
    expect(cell).toHaveAttribute('data-mode', 'row');
  });
});

describe('visitor log plate', () => {
  it('tracks initial load, refresh, failure and retry without discarding the last public logs', async () => {
    let resolve!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(done => { resolve = done; })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    clients.push(client);
    client.setQueryData(['events'], [past]);
    navigation.pathname = '/transmit';
    const { container } = render(<QueryClientProvider client={client}><Shell>{null}</Shell></QueryClientProvider>);
    const indicator = () => plate(container, 'log').querySelector('[aria-hidden=true][data-state]')!;
    const result = { logs: [{ id: '1', handle: 'PUBLIC', message: '보존할 로그', ts: '2026.09.24', createdAt: '2026-09-24T00:00:00Z' }], page: 1, total: 1, totalPages: 1 };
    await waitFor(() => expect(indicator()).toHaveAttribute('data-state', 'loading'));
    await act(async () => { resolve(new Response(JSON.stringify(result))); });
    await waitFor(() => expect(indicator()).toHaveAttribute('data-state', 'ready'));
    act(() => { void client.invalidateQueries({ queryKey: ['transmit'] }); });
    await waitFor(() => expect(indicator()).toHaveAttribute('data-state', 'loading'));
    expect(screen.getByText('보존할 로그')).toBeInTheDocument();
    await act(async () => { resolve(new Response(JSON.stringify({ error: 'UNAVAILABLE' }), { status: 503 })); });
    await waitFor(() => expect(indicator()).toHaveAttribute('data-state', 'error'));
    expect(screen.getByText('보존할 로그')).toBeInTheDocument();
    fireEvent.click(within(plate(container, 'log')).getByRole('button', { name: '다시 불러오기' }));
    await waitFor(() => expect(indicator()).toHaveAttribute('data-state', 'loading'));
    await act(async () => { resolve(new Response(JSON.stringify(result))); });
    await waitFor(() => expect(indicator()).toHaveAttribute('data-state', 'ready'));
    vi.unstubAllGlobals();
  });
});

describe('directory and roster contracts', () => {
  const stage = (container: HTMLElement) => container.querySelector<HTMLElement>('#stage')!;

  it('keeps past events reachable in the unified list when nothing is upcoming', () => {
    const { container, go } = shell();
    go('/events');
    expect(within(item(container, 'event:OLD')).getByRole('link', { name: /Past event/ })).toHaveAttribute('href', '/events/OLD');
    expect(within(plate(container, 'events')).getByText('기록 1')).toBeInTheDocument();
    // No upcoming session: no zero count for it.
    expect(within(plate(container, 'events')).queryByText(/^예정/)).not.toBeInTheDocument();
    expect(within(stage(container)).queryByRole('link', { name: /게스트 신청/ })).not.toBeInTheDocument();
  });

  it('shows every public artist and every record without reviving removed search or filters', () => {
    const { container, go } = shell([past, upcoming]);
    go('/artists', 'q=PRIVATE&origin=US&sort=count');
    expect(within(stage(container)).getByRole('heading', { name: 'VISIBLE ARTIST' })).toBeInTheDocument();
    expect(container).not.toHaveTextContent('PRIVATE NAME');
    go('/events', 'q=absent&year=2024&venue=OTHER');
    expect(within(stage(container)).getByRole('heading', { name: /^Past event/ })).toBeInTheDocument();
    expect(within(stage(container)).getAllByRole('heading', { name: 'TERMINAL [03]' }).length).toBeGreaterThan(0);
    expect(within(stage(container)).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(stage(container)).queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('pages the roster grid by the cells that fit', () => {
    const events = [{ ...past, artists: Array.from({ length: 60 }, (_, index) => artist(`A${index}`, `ARTIST ${String(index).padStart(2, '0')}`)) }];
    const { container, go } = shell(events);
    go('/artists');
    const perPage = [...container.querySelectorAll<HTMLElement>('[data-item^="artist:"]')].filter(shown).length;
    go('/artists', 'page=2');
    const cells = [...container.querySelectorAll<HTMLElement>('[data-item^="artist:"]')].filter(shown);
    expect(within(cells[0]).getByRole('heading', { name: `ARTIST ${String(perPage).padStart(2, '0')}` })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: '목록 쪽 이동' })).getByRole('link', { name: 'PREV' })).toHaveAttribute('href', '/artists');
  });

  it('orders upcoming sessions by start time and moves one to the past at its start boundary', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T22:59:59+09:00'));
    const later = { ...past, id: 'LATER', session: 'Later event', date: '2026-11-28', time: '23:30', status: 'UPCOMING' as const };
    const next = { ...past, id: 'NEXT', session: 'Next event', date: '2026-11-28', time: '23:00', status: 'UPCOMING' as const };
    const { container, go } = shell([past, later, next]);
    go('/events');
    const order = () => [...container.querySelectorAll<HTMLElement>('[data-item^="event:"][data-mode=row]')].map(row => row.dataset.item);
    expect(order()).toEqual(['event:NEXT', 'event:LATER', 'event:OLD']);
    // The next session leads the list: its row opens the session file, with no second key to it.
    const row = () => within(item(container, 'event:NEXT')).getByRole('link', { name: /Next event/ });
    expect(row()).toHaveAttribute('data-event-state', 'UPCOMING');
    expect(row()).toHaveAttribute('href', '/events/NEXT');
    expect(within(item(container, 'event:NEXT')).queryByRole('link', { name: /세션 파일 열기/ })).toBeNull();
    expect(item(container, 'event:NEXT').querySelector('a[href$="/request"]')).toBeNull();
    act(() => vi.advanceTimersByTime(1000));
    expect(row()).toHaveAttribute('data-event-state', 'ARCHIVED');
    expect(order()).toEqual(['event:LATER', 'event:NEXT', 'event:OLD']);
  });

  it('runs a session with an end live, marks the timetable slot on now, and archives it at the end', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T22:59:59+09:00'));
    const night = { ...upcoming, date: '2026-11-28', time: '23:00 KST', endTime: '05:00', artists: [
      artist('03-A', 'FIRST ARTIST', { status: 'CONFIRMED', time: '23:00 - 01:00' }),
      artist('03-B', 'SECOND ARTIST', { status: 'CONFIRMED', time: '01:00 - 05:00' }),
    ] };
    const { container, go } = shell([past, night]);
    const at = (time: string) => act(() => {
      vi.setSystemTime(new Date(`${time}+09:00`));
      vi.advanceTimersByTime(60_000);
    });
    expect(within(plate(container, 'next')).getByRole('link', { name: /^다음 이벤트 TERMINAL \[03\]/ })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1000));
    expect(within(plate(container, 'next')).getByRole('link', { name: /^진행 중인 이벤트 TERMINAL \[03\]/ })).toBeInTheDocument();
    go('/events/TRM-03');
    const dock = () => within(detail(container, 'event:TRM-03')).getByRole('region', { name: '무대 1' });
    const line = (name: string) => within(dock()).getByText(name).closest('li');
    expect(dock()).toHaveTextContent('시간표 기준 지금 순서');
    expect(line('FIRST ARTIST')).toHaveAttribute('data-now');
    expect(line('FIRST ARTIST')).toHaveTextContent('NOW');
    expect(line('SECOND ARTIST')).not.toHaveAttribute('data-now');
    at('2026-11-29T01:30:00');
    expect(line('FIRST ARTIST')).not.toHaveAttribute('data-now');
    expect(line('SECOND ARTIST')).toHaveAttribute('data-now');
    at('2026-11-29T05:00:00');
    expect(dock()).toHaveTextContent('공개 공연표');
    expect(container.querySelector('[data-now]')).toBeNull();
    expect(within(detail(container, 'event:TRM-03')).getByText('기록', { selector: '[data-event-state]' })).toHaveAttribute('data-event-state', 'ARCHIVED');
  });

  it('lists the running order on the home plate in a column per dock, by slot start, and marks the slots on now', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T00:30:00+09:00'));
    const night = { ...upcoming, date: '2026-11-28', time: '23:00 KST', endTime: '05:00', artists: [
      artist('03-A', 'LATE ARTIST', { status: 'CONFIRMED', dock: '1', time: '01:00 - 05:00' }),
      artist('03-B', 'OPENING ARTIST', { status: 'CONFIRMED', dock: '1', time: '23:00 - 01:00' }),
      artist('03-C', 'SECOND DOCK', { status: 'CONFIRMED', dock: '2', time: '00:00 - 02:00' }),
      artist('03-D', 'UNTIMED ARTIST', { status: 'CONFIRMED', dock: '2', time: 'TBA' }),
    ] };
    const { container, go } = shell([past, night]);
    const home = plate(container, 'next');
    expect(within(home).getByRole('link', { name: /시간표 기준 지금 순서 OPENING ARTIST, SECOND DOCK/ })).toBeInTheDocument();
    // A column per dock, in the order the docks first play; each lists its slots by start.
    const columns = [...home.querySelectorAll('ol')];
    expect(columns).toHaveLength(2);
    const names = (list: Element) => [...list.querySelectorAll('li')].map((cell) => cell.querySelector('b')?.textContent);
    expect(columns.map(names)).toEqual([['OPENING ARTIST', 'LATE ARTIST'], ['SECOND DOCK', 'UNTIMED ARTIST']]);
    expect(columns.map((list) => list.previousElementSibling?.textContent)).toEqual(['DOCK 123:00 – 05:00', 'DOCK 200:00 – 02:00']);
    const cells = columns.flatMap((list) => [...list.querySelectorAll('li')]);
    expect(cells.map((cell) => [...cell.querySelectorAll('small')].map((small) => small.textContent))).toEqual([
      ['23:00', 'NOW'],
      ['01:00'],
      ['00:00', 'NOW'],
      ['TBA'],
    ]);
    expect(cells.map((cell) => cell.hasAttribute('data-now'))).toEqual([true, false, true, false]);
    // The plate's keys stand beside its link, never inside it.
    expect(home.querySelector('a a')).toBeNull();
    // The plate's block opens the session file; no second key goes to the same place.
    expect(within(home).queryByRole('link', { name: '세션 파일 열기' })).toBeNull();
    expect([...home.querySelectorAll('a[href="/events/TRM-03"]')]).toHaveLength(1);
    // The guest request is made from the session file alone, not from the home plate.
    expect(home.querySelector('a[href$="/request"]')).toBeNull();
    go('/events/TRM-03');
    const dock = within(detail(container, 'event:TRM-03')).getByRole('region', { name: '무대 1' });
    expect([...dock.querySelectorAll('li')].map((line) => line.querySelector('a, div:nth-child(2)')?.textContent)).toEqual([
      expect.stringContaining('OPENING ARTIST'),
      expect.stringContaining('LATE ARTIST'),
    ]);
  });

  it('keeps the home clock after a session starts, leads with it while it runs, then counts down to the next one', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T22:59:59+09:00'));
    const soon = { ...upcoming, date: '2026-11-28', time: '23:00 KST' };
    const { container, client } = shell([past, soon]);
    const next = () => within(plate(container, 'next'));
    expect(next().getByRole('timer', { name: '이벤트 시작까지 남은 시간' })).toHaveTextContent('T- COUNTDOWN');
    act(() => vi.advanceTimersByTime(1000));
    expect(next().getByRole('timer', { name: '이벤트 시작 후 경과 시간' })).toHaveTextContent('T+ ELAPSED');
    act(() => vi.advanceTimersByTime(2000));
    expect(within(next().getByRole('timer')).getByText('초').nextElementSibling).toHaveTextContent('02');
    const registered = { ...soon, id: 'TRM-04', session: 'TERMINAL [04]', date: '2026-12-28' };
    act(() => {
      client.setQueryData(['events'], [past, { ...soon, status: 'LIVE', endTime: '05:00' }, registered]);
      vi.advanceTimersByTime(1);
    });
    // While it runs, the live session leads the home even with the next one announced.
    expect(next().getByRole('heading', { name: 'TERMINAL [03]' })).toBeInTheDocument();
    expect(next().getByRole('link', { name: /^진행 중인 이벤트 TERMINAL \[03\]/ })).toBeInTheDocument();
    // Once it ends, the plate counts down to the next one.
    act(() => {
      vi.setSystemTime(new Date('2026-11-29T05:00:00+09:00'));
      vi.advanceTimersByTime(60_000);
    });
    expect(next().getByRole('heading', { name: 'TERMINAL [04]' })).toBeInTheDocument();
    expect(next().getByRole('timer', { name: '이벤트 시작까지 남은 시간' })).toHaveTextContent('T- COUNTDOWN');
  });

  it('never presents a failed event query as zero records', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 500 })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(client);
    const { container } = render(<QueryClientProvider client={client}><Shell>{null}</Shell></QueryClientProvider>);
    await waitFor(() => expect(within(plate(container, 'next')).getByRole('alert')).toHaveTextContent('기록을 불러오지 못했습니다'));
    expect(container).not.toHaveTextContent('공개된 이벤트가 아직 없습니다');
    vi.unstubAllGlobals();
  });

  it('keeps a failed file in its place with a retry, and prints no zero counts meanwhile', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 500 })));
    navigation.pathname = '/artists/nobody';
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(client);
    const { container } = render(<QueryClientProvider client={client}><Shell>{null}</Shell></QueryClientProvider>);
    const file = () => container.querySelector<HTMLElement>('[data-detail=pending]');
    await waitFor(() => expect(file()).not.toBeNull());
    await waitFor(() => expect(within(file()!).getByRole('alert')).toHaveTextContent('아티스트 기록을 불러오지 못했습니다'));
    expect(within(file()!).getByRole('button', { name: '다시 불러오기' })).toBeInTheDocument();
    // The small plates state the failure in one line and never claim zero records.
    expect(within(plate(container, 'next')).getByRole('status')).toHaveTextContent('기록을 불러오지 못했습니다');
    expect(container).not.toHaveTextContent(/000 (FILES|REC)/);
    vi.unstubAllGlobals();
  });
});

describe('event countdown', () => {
  it('resynchronizes the KST timer after a hidden tab and omits invalid start times', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T13:59:59.500Z'));
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const { rerender } = render(<EventCountdown event={{ date: '2026-11-28', time: '23:00 KST' }} />);
    expect(within(screen.getByRole('timer')).getByText('초').nextElementSibling).toHaveTextContent('01');
    visibility.mockReturnValue('hidden');
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    act(() => vi.advanceTimersByTime(6500));
    expect(screen.getByRole('timer')).toHaveTextContent('T- COUNTDOWN');
    visibility.mockReturnValue('visible');
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(screen.getByRole('timer', { name: '이벤트 시작 후 경과 시간' })).toHaveTextContent('T+ ELAPSED');
    expect(within(screen.getByRole('timer')).getByText('초').nextElementSibling).toHaveTextContent('06');
    rerender(<EventCountdown event={{ date: '2026-11-28', time: 'TBA' }} />);
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  });
});

describe('boot screen', () => {
  it('shows while the console gets ready and steps aside once it is', async () => {
    const { container } = shell();
    const boot = () => container.ownerDocument.querySelector<HTMLElement>('[role=status][class*=bootLine]')?.parentElement;
    expect(boot()).toBeTruthy();
    await waitFor(() => expect(boot()).toHaveAttribute('data-done'));
    expect(boot()).toHaveAttribute('aria-hidden', 'true');
  });

  it('holds for at least a second from the page load, however fast the console is ready', async () => {
    // 0.2s into the page load: the screen has 0.8s still to hold.
    vi.spyOn(performance, 'now').mockReturnValue(200);
    const { container } = shell();
    const boot = () => container.ownerDocument.querySelector<HTMLElement>('[role=status][class*=bootLine]')?.parentElement;
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(boot()).not.toHaveAttribute('data-done');
    await waitFor(() => expect(boot()).toHaveAttribute('data-done'), { timeout: 2000 });
  });
});

describe('stage scroll', () => {
  it('keeps the scroll when a list page turns, and starts a new scene at its top', () => {
    const { go } = shell();
    go('/artists');
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    go('/artists', 'page=2');
    go('/transmit');
    go('/transmit', 'page=2');
    expect(scrollTo).toHaveBeenCalledTimes(1);
    // The jump to a new scene is instant: a smooth one is cut short on a phone.
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
    scrollTo.mockRestore();
  });
});

describe('public log window', () => {
  it('puts a page of any size together from the server pages of five, in order', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    clients.push(client);
    const log = (n: number) => ({ id: `L${n}`, handle: `h${n}`, message: 'm', ts: '09.30 12:00', createdAt: '2026-09-30T03:00:00.000Z' });
    for (const page of [1, 2, 3]) {
      client.setQueryData(['transmit', page], { logs: [1, 2, 3, 4, 5].map(i => log((page - 1) * 5 + i)), total: 14, page, totalPages: 3 });
    }
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    // Entries 8 to 13 (the second page of six) span server pages 2 and 3.
    const { result } = renderHook(() => useTransmitRange(7, 6), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data!.logs.map(entry => entry.id)).toEqual(['L8', 'L9', 'L10', 'L11', 'L12', 'L13']);
    expect(result.current.data!.total).toBe(14);
  });
});

describe('visitor log pager', () => {
  const log = (n: number) => ({ id: `L${n}`, handle: `h${n}`, message: 'm', ts: '09.30 12:00', createdAt: '2026-09-30T03:00:00.000Z' });
  function logShell(search: string) {
    const { client, go } = shell();
    for (const page of [1, 2, 3]) {
      client.setQueryData(['transmit', page], { logs: [1, 2, 3, 4, 5].map(i => log((page - 1) * 5 + i)), total: 14, page, totalPages: 3 });
    }
    go('/transmit', search);
    return within(screen.getByRole('navigation', { name: '로그 쪽 이동' }));
  }

  it('covers the pressed PREV/NEXT key until the page arrives and moves once however often it is pressed', () => {
    vi.useFakeTimers();
    const pager = logShell('page=2');
    const next = pager.getByRole('button', { name: '이전 기록' });
    next.focus();
    fireEvent.click(next);
    fireEvent.click(next);
    expect(next).toHaveAttribute('data-pending');
    expect(next).toHaveFocus();
    expect(router.push).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(ROUTE_HOLD_MS); });
    fireEvent.click(next);
    act(() => { vi.advanceTimersByTime(ROUTE_HOLD_MS); });
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/transmit?page=3', { scroll: false });
  });

  it('keeps keyboard focus on the older-entries key when it reaches the last sub-page, where it turns nothing', () => {
    const real = window.getComputedStyle.bind(window);
    // Beside the write form (two columns), each entry taller than half the list: one entry per sub-page.
    vi.spyOn(window, 'getComputedStyle').mockImplementation((node, pseudo) =>
      (node as Element).className?.includes?.('logGrid') ? ({ gridTemplateColumns: '1fr 1fr' } as CSSStyleDeclaration) : real(node, pseudo));
    vi.spyOn(HTMLOListElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
    vi.spyOn(HTMLLIElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 60));
    const pager = logShell('page=3');
    const next = pager.getByRole('button', { name: '이전 기록' });
    next.focus();
    const subPages = pager.getByText(/나눈 쪽 \d+쪽 중 1쪽/).textContent!.match(/나눈 쪽 (\d+)쪽/)![1];
    expect(Number(subPages)).toBeGreaterThan(1);
    // The readout counts the entries on screen from the newest: page 3 of fives starts at the 11th.
    expect(pager.getByText('11 – 11 / 14')).toBeInTheDocument();
    for (let step = 2; step <= Number(subPages); step += 1) {
      fireEvent.click(next);
      expect(pager.getByText(new RegExp(`나눈 쪽 ${subPages}쪽 중 ${step}쪽`))).toBeInTheDocument();
    }
    expect(next).toHaveFocus();
    expect(next).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(next);
    fireEvent.keyDown(next, { key: 'ArrowRight' });
    expect(pager.getByText(new RegExp(`나눈 쪽 ${subPages}쪽 중 ${subPages}쪽`))).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
    expect(next).toHaveFocus();
  });

  it('shows an arrow key’s turn on the PREV/NEXT key it stands for', () => {
    vi.useFakeTimers();
    const pager = logShell('page=2');
    const next = pager.getByRole('button', { name: '이전 기록' });
    const prev = pager.getByRole('button', { name: '더 최근' });
    next.focus();
    fireEvent.keyDown(next, { key: 'ArrowLeft' });
    expect(prev).toHaveAttribute('data-pending');
    expect(next).not.toHaveAttribute('data-pending');
    expect(next).toHaveFocus();
    act(() => { vi.advanceTimersByTime(ROUTE_HOLD_MS); });
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/transmit', { scroll: false });
  });
});

describe('text pages', () => {
  it('keeps keyboard focus on a page key at the end of the text, where it turns nothing', async () => {
    const user = userEvent.setup();
    measuring.fake = { wrap: text => [{ text, width: 10 }] };
    // One line of room per page: each paragraph is a page.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(40);
    try {
      render(<StageModeContext.Provider value="stage"><TextPages paragraphs={['first', 'second']} label="소개" /></StageModeContext.Provider>);
      const prev = screen.getByRole('button', { name: 'PREV' });
      const next = screen.getByRole('button', { name: 'NEXT' });
      expect(prev).toHaveAttribute('aria-disabled', 'true');
      expect(next).toHaveAttribute('aria-disabled', 'false');
      next.focus();
      await user.keyboard('{Enter}');
      expect(screen.getByText('second')).toBeInTheDocument();
      expect(next).toHaveFocus();
      expect(next).toHaveAttribute('aria-disabled', 'true');
      await user.keyboard('{Enter}');
      expect(screen.getByText('second')).toBeInTheDocument();
      expect(next).toHaveFocus();
      expect(prev).toHaveAttribute('aria-disabled', 'false');
    } finally {
      measuring.fake = null;
    }
  });
});

describe('stage viewport', () => {
  it('ignores a touch browser sliding its toolbar while the page scrolls, but follows a turn of the phone', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('coarse'), media: query, addEventListener() {}, removeEventListener() {} }));
    viewport(390, 700);
    const { result } = renderHook(() => useViewport());
    expect(result.current).toMatchObject({ w: 390, h: 700 });
    const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 200)));
    viewport(390, 780);
    act(() => void window.dispatchEvent(new Event('resize')));
    await settle();
    expect(result.current).toMatchObject({ w: 390, h: 700, resizing: false });
    viewport(844, 390);
    act(() => void window.dispatchEvent(new Event('resize')));
    await settle();
    expect(result.current).toMatchObject({ w: 844, h: 390, resizing: false });
    vi.unstubAllGlobals();
  });

  it('hands the frame the height the stage holds, not the live window height', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('coarse'), media: query, addEventListener() {}, removeEventListener() {} }));
    viewport(390, 724);
    shell();
    const held = () => document.documentElement.style.getPropertyValue('--viewport-h');
    await waitFor(() => expect(held()).toBe('724px'));
    // A bar hides: the window is taller, the page keeps its height.
    viewport(390, 780);
    act(() => void window.dispatchEvent(new Event('resize')));
    await act(() => new Promise(resolve => setTimeout(resolve, 200)));
    expect(held()).toBe('724px');
    vi.unstubAllGlobals();
  });

  it('re-tiles once when a browser bar first shows, never while bars come and go or a keyboard opens', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('coarse'), media: query, addEventListener() {}, removeEventListener() {} }));
    viewport(390, 780);
    const { result } = renderHook(() => useViewport());
    const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 200)));
    const height = async (h: number) => {
      viewport(390, h);
      act(() => void window.dispatchEvent(new Event('resize')));
      await settle();
      return result.current?.h;
    };
    // The bar shows: the page is shorter, and the stage follows once.
    expect(await height(724)).toBe(724);
    // The bars hide and show again while scrolling, by however much: the stage stays as it is.
    expect(await height(780)).toBe(724);
    expect(await height(724)).toBe(724);
    expect(await height(924)).toBe(724);
    // Typing in a field, the keyboard takes height: the stage stays, and is not left short after.
    const field = document.createElement('input');
    document.body.appendChild(field);
    field.focus();
    expect(await height(420)).toBe(724);
    field.blur();
    field.remove();
    // A window that really is shorter is followed.
    expect(await height(600)).toBe(600);
    vi.unstubAllGlobals();
  });
});
