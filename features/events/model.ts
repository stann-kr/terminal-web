import type { Artist, TerminalEvent } from '@/lib/events/types';
import { getArchivedOrElapsedEvents, getEventDateTime, getEventDay, getFutureUpcomingEvent, getLiveEvents, getRequestWindowState, getSlotTimes, isDateTba, isPublicArtist, isTimeTba, withEffectiveEventStatus } from '@/lib/events/lifecycle';
import { accessCloseMinutes, accessWindowDays } from '@/lib/gate/requestPolicy';
import aboutContent from '@/features/about/content.json';

export const publicArtists = (event: TerminalEvent) => event.artists.filter(isPublicArtist);
/** The published lineup in running order: by slot start, slots without times (TBA) last, then by id. */
export function runningOrder(event: TerminalEvent): Artist[] {
  const start = (artist: Artist) => getSlotTimes(event, artist.time)?.start.getTime() ?? Infinity;
  return publicArtists(event)
    .map((artist) => ({ artist, at: start(artist) }))
    .sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? -1 : 1) || a.artist.id.localeCompare(b.artist.id))
    .map(({ artist }) => artist);
}
/**
 * While the session runs, whether the published timetable is on this slot. It is the timetable, not
 * what is playing; a slot without times (TBA) is never on.
 */
export function isSlotOn(event: TerminalEvent, artist: Artist, now?: Date) {
  if (event.status !== 'LIVE' || !now) return false;
  const slot = getSlotTimes(event, artist.time);
  return !!slot && slot.start <= now && now < slot.end;
}
export const eventHref = (id: string) => `/events/${encodeURIComponent(id)}`;
/** `TERMINAL [03] : Interstellar Junction` → `TERMINAL [03]`: the name narrow slots (chips, index lines, cells, BACK) print in full. */
export const sessionShort = (session: string) => session.split(/\s+:\s+/)[0].trim() || session;
/**
 * A session's own subtitle: the part of its name after ` : ` (`Interstellar Junction`). The stored
 * `subtitle` is used only for a name without one, and never when it is TERMINAL's own tagline,
 * which belongs to the brand (About), not to a session.
 */
export function eventSubtitle(event: Pick<TerminalEvent, 'session' | 'subtitle'>) {
  const named = event.session.split(/\s+:\s+/).slice(1).join(' : ').trim();
  if (named) return named;
  const stored = event.subtitle.trim();
  return stored && stored !== aboutContent.tagline ? stored : '';
}
export const statusLabel = (status: TerminalEvent['status']) => ({ LIVE: '진행 중', UPCOMING: '예정', ARCHIVED: '기록' })[status];
export function orderEventDirectory(events: readonly TerminalEvent[], now = new Date()) {
  const effective = events.map(event => withEffectiveEventStatus(event,now));
  const upcoming = effective.filter(event => event.status === 'UPCOMING').sort((a,b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`) || a.id.localeCompare(b.id));
  return [...getLiveEvents(effective,now),...upcoming,...getArchivedOrElapsedEvents(effective,now)];
}
export function paragraphs(value: unknown, language: 'ko'|'en'): string[] {
  if (typeof value === 'string') return value.trim() ? value.split(/\n\s*\n/).filter(Boolean) : [];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string' && !!item.trim());
  if (value && typeof value === 'object') {
    const record = value as Record<string,unknown>;
    return paragraphs(record[language],language);
  }
  return [];
}
/** Whether any of these texts is written in both languages (only then is there a language to switch). */
export const bilingual = (...values: unknown[]) =>
  values.some(value => !!value && typeof value === 'object' && !Array.isArray(value)
    && paragraphs(value, 'ko').length > 0 && paragraphs(value, 'en').length > 0);
/** A line drawn only of box or rule characters (a text-art frame): it is decoration, and its width breaks. */
export const isRuleLine = (line: string) => line.trim().length >= 3 && /^[\s\u2500-\u257f\-=_+|~]+$/.test(line);
export function accessAvailability(event: TerminalEvent, events: TerminalEvent[], now: Date) {
  const target = getFutureUpcomingEvent(events,now);
  if (event.status !== 'UPCOMING') return { canRequest: false, message: event.status === 'ARCHIVED' ? '이 이벤트의 접수는 종료되었습니다.' : '진행 중인 이벤트는 접수할 수 없습니다.' };
  if (target?.id !== event.id) return { canRequest: false, message: '현재는 가장 가까운 예정 이벤트만 접수합니다.' };
  if (isDateTba(event)) return { canRequest: false, message: '날짜가 정해지면 게스트 신청을 받습니다.' };
  if (isTimeTba(event)) return { canRequest: false, message: '시작 시간이 정해지면 게스트 신청을 받습니다.' };
  const days = accessWindowDays(event);
  const closeMinutes = accessCloseMinutes(event);
  const window = getRequestWindowState(event, days, now, closeMinutes);
  if (window.isClosed) return { canRequest: false, message: `게스트 신청은 ${closeClock(event, closeMinutes)}에 마감되었습니다.` };
  if (!window.isActive) return { canRequest: false, message: `이벤트 시작 ${days}일 전부터 신청할 수 있습니다. ${window.opensInDays ?? 0}일 후 열립니다.` };
  // Requests run on invite codes: an event none of whose artists has one yet stays closed.
  if (event.guestAccess !== true) return { canRequest: false, message: '초대 코드가 준비되면 게스트 신청을 받습니다.' };
  return { canRequest: true, message: '게스트 신청을 접수하고 있습니다.' };
}
/** The KST clock time requests closed at (`22:00`), `closeMinutes` before the start. */
function closeClock(event: TerminalEvent, closeMinutes: number) {
  const close = new Date(getEventDateTime(event).getTime() - closeMinutes * 60_000 + KST_OFFSET);
  return close.toISOString().slice(11, 16);
}
const KST_OFFSET = 9 * 3_600_000;
export function pageNumber(value: string | null, max = 1000) { return value && /^[1-9]\d*$/.test(value) && Number(value) <= max ? Number(value) : 1; }

const KST_OFFSET_MS = 9 * 3_600_000;
const kstDay = (time: number) => Math.floor((time + KST_OFFSET_MS) / 86_400_000);
/** `D-12` by KST calendar days (a session tonight is `D-DAY`), or the state once it has started. */
export function dayMark(event: TerminalEvent, now: Date) {
  if (event.status === 'LIVE') return 'LIVE';
  if (event.status === 'ARCHIVED') return 'ARCHIVE';
  const start = (isTimeTba(event) ? getEventDay(event) : getEventDateTime(event)).getTime();
  if (!Number.isFinite(start)) return 'TBA';
  const days = kstDay(start) - kstDay(now.getTime());
  return days <= 0 ? 'D-DAY' : `D-${days}`;
}

/**
 * A Google Maps search for the venue by name and district. The stored coordinates are approximate,
 * so the place listing (its pin, its entrance) is found by name; an undisclosed venue gets no link.
 */
export function venueMapHref(event: Pick<TerminalEvent, 'venue' | 'district'>) {
  const venue = event.venue.trim();
  if (!venue || /^(TBA|TBD|CLASSIFIED|SECRET|미정|비공개)\b/i.test(venue)) return null;
  const query = [venue, event.district.replace(/\/+/g, ' ')].join(' ').replace(/\s+/g, ' ').trim();
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** The start time as the clock reads it (`23:00`), or nothing while it is TBA: an unset time is left out, not printed. */
export const startClock = (event: Pick<TerminalEvent, 'time'>) => event.time === 'TBA' ? '' : event.time.replace(' KST', '');
/** `2026-11-28 (토)`: how a session's day is printed, at every width. A date not set yet prints as it is. */
export function dayLabel({ date }: Pick<TerminalEvent, 'date'>) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  return `${date} (${WEEKDAYS[new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay()]})`;
}
/** `2026-11-28 (토) 23:00 KST`, or the day alone while the time is TBA. */
export const fullWhen = (event: Pick<TerminalEvent, 'date' | 'time'>, separator = ' ') =>
  [dayLabel(event), startClock(event) && `${startClock(event)} KST`].filter(Boolean).join(separator);
/** The same under a label that already says KST: `2026-11-28 (토) 23:00`. */
export const shortWhen = (event: Pick<TerminalEvent, 'date' | 'time'>) =>
  [dayLabel(event), startClock(event)].filter(Boolean).join(' ');
