'use client';
import Link from '@/features/ui/RouteLink';
import { merchFor } from '@/features/merch/content';
import { type ReactNode } from 'react';
import type { Artist, TerminalEvent } from '@/lib/events/types';
import { Action, ActionDeck, Arrow, BrandText, Facts, ui } from '@/features/ui/Ui';
import { CALENDAR_BLOCKED, useCalendarOpen, useSubscribeHref } from './useCalendarKey';
import { SITE_ORIGIN } from './metadata';
import { useShareLink, type ShareState } from '@/features/ui/share';
import {
  buildArtistArchive,
  profileForAppearance,
  artistHref,
} from '@/features/artists/model';
import { accessAvailability, eventHref, isSlotOn, runningOrder, startClock, venueMapHref } from './model';
import styles from './events.module.css';

export function EventFacts({
  event,
  modular = false,
}: {
  event: TerminalEvent;
  modular?: boolean;
}) {
  const groups = [
    {
      label: 'DATE / TIME',
      rows: [
        ['날짜', event.date],
        ...(startClock(event) ? [['시작 / KST', startClock(event)]] : []),
      ],
    },
    {
      label: 'VENUE',
      rows: [
        ['장소', event.venue],
        ['지역', event.district],
        ['좌표', event.coords],
      ],
    },
  ];
  if (modular)
    return (
      <>
        <div className={styles.factModules}>
          {groups.map((group) => (
            <div key={group.label}>
              <p className={ui.band} lang="en">
                {group.label}
              </p>
              <Facts rows={group.rows.map(([label, value]) => [label, value])} />
            </div>
          ))}
        </div>
      </>
    );
  return (
    <Facts
      rows={[
        ['일시 / KST', [event.date, startClock(event)].filter(Boolean).join(' · ')],
        ['장소', event.venue],
        ['지역', event.district],
        ['좌표', event.coords],
      ]}
    />
  );
}
function KeyFace({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className={styles.keyText}>
      <small lang="en">{label}</small>
      <span>{children}</span>
    </span>
  );
}

/**
 * What a guest does with the date and the place: labelled keys under the facts they act on,
 * filled like every key so they never read as one more fact line. The calendar key subscribes to
 * the whole TERMINAL feed (later changes reach the subscriber); a past session has no map key.
 */
export function SessionKeys({ event }: { event: TerminalEvent }) {
  const subscribe = useSubscribeHref();
  const map = event.status === 'ARCHIVED' ? null : venueMapHref(event);
  const { state: shared, share: shareLink } = useShareLink();
  // The public address, whichever address this page was opened at.
  const share = () => shareLink(new URL(eventHref(event.id), SITE_ORIGIN).href, event.session);
  const [calendar, openCalendar] = useCalendarOpen(subscribe);
  return (
    <>
      <ActionDeck className={styles.sessionKeys} surface="paper">
        <a
          className={`${ui.action} ${ui.primary}`}
          href={subscribe}
          {...(subscribe.startsWith('https:') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          data-pending={calendar === 'opening' ? '' : undefined}
          onClick={openCalendar}
        >
          <KeyFace label="CALENDAR">
            {calendar === 'blocked' ? CALENDAR_BLOCKED : <>일정 구독<span className={ui.srOnly}> (<BrandText text="TERMINAL" /> 전체 일정)</span></>}
          </KeyFace>
        </a>
        {map && (
          <Action primary external href={map}>
            <KeyFace label="MAP">
              지도<span className={ui.srOnly}>에서 보기 (구글 지도, 새 탭)</span>
            </KeyFace>
          </Action>
        )}
        <button type="button" className={`${ui.button} ${ui.primary}`} onClick={() => void share()}>
          <KeyFace label="SHARE">{SHARE_TEXT[shared]}</KeyFace>
        </button>
      </ActionDeck>
      <span className={ui.srOnly} role="status">{shared === 'idle' ? (calendar === 'blocked' ? CALENDAR_BLOCKED : '') : SHARE_TEXT[shared]}</span>
    </>
  );
}

/** Short, so the key keeps its size when its text changes. */
const SHARE_TEXT: Record<ShareState, string> = { idle: '링크 공유', copied: '링크 복사됨', failed: '복사 실패' };

/** The access state in a word, printed in the access panel's head (a lamp when requests are open). */
export function AccessStatus({ event, events, now }: { event: TerminalEvent; events: TerminalEvent[]; now: Date }) {
  const access = accessAvailability(event, events, now);
  return (
    <span data-open={access.canRequest} className={styles.protocolLabel} lang="en">
      {access.canRequest ? 'ACCESS OPEN' : event.status === 'ARCHIVED' ? 'ARCHIVE RECORD' : 'ACCESS INFO'}
    </span>
  );
}

/**
 * What a guest can do now: the state in a line, then the guest request and the session's merch
 * side by side. A session with no request open sends the visitor to the news signup instead.
 */
export function EventActions({
  event,
  events,
  now,
}: {
  event: TerminalEvent;
  events: TerminalEvent[];
  now: Date;
}) {
  const access = accessAvailability(event, events, now);
  return (
    <>
      <p className={styles.accessMessage}>{access.message}</p>
      <ActionDeck className={styles.accessDeck}>
        {access.canRequest && (
          <Action primary href={`${eventHref(event.id)}/request`} carrier={`event:${event.id}`}>
            게스트 신청
          </Action>
        )}
        {merchFor(event.id).map(item => (
          <Action key={item.id} href="/merch">MERCH · {item.name}</Action>
        ))}
        {!access.canRequest && <Action href="/signal">다음 이벤트 소식 신청</Action>}
      </ActionDeck>
    </>
  );
}
export function Lineup({
  event,
  events,
  stages = false,
  now,
}: {
  event: TerminalEvent;
  events: TerminalEvent[];
  stages?: boolean;
  now?: Date;
}) {
  const profiles = buildArtistArchive(events);
  const visible = runningOrder(event);
  // The dock band says the mark is the timetable's, not what is playing.
  const onNow = (artist: Artist) => isSlotOn(event, artist, now);
  function identity(artist: Artist) {
    const profile = profileForAppearance(profiles, event.id, artist.id);
    return (
      <>
        {profile ? (
          <Link href={artistHref(profile.key)} data-carrier={`artist:${profile.key}`} scroll={false}>{artist.name}<Arrow /></Link>
        ) : (
          artist.name
        )}
        <small>{artist.origin}</small>
      </>
    );
  }
  const identityLinked = (artist: Artist) => !!profileForAppearance(profiles, event.id, artist.id);
  if (!visible.length) return null;
  return (
    <>
      {stages ? (
        <div>
          {[...new Set(visible.map((artist) => artist.dock || 'TBA'))].map(
            (dock) => (
              <section
                key={dock}
                aria-label={`무대 ${dock}`}
              >
                <h3 className={ui.band}>
                  <span>DOCK {dock}</span>
                  <span>
                    {visible.some((artist) => (artist.dock || 'TBA') === dock && onNow(artist))
                      ? '시간표 기준 지금 순서'
                      : '공개 공연표'}
                  </span>
                </h3>
                <ul className={styles.stageSlots}>
                  {visible
                    .filter((artist) => (artist.dock || 'TBA') === dock)
                    .map((artist) => (
                      <li key={artist.id} data-origin="" data-now={onNow(artist) || undefined}>
                        <div className={styles.slotCode}>
                          {artist.id}
                          <span>
                            {onNow(artist) ? (
                              <>
                                NOW
                                <span className={ui.srOnly}> (시간표 기준 지금 순서)</span>
                              </>
                            ) : artist.status === 'ARCHIVED'
                              ? 'ARCHIVE'
                              : 'CONFIRMED'}
                          </span>
                        </div>
                        <div className={styles.slotArtist} data-linked={identityLinked(artist) || undefined}>
                          {identity(artist)}
                        </div>
                        <p className={styles.slotTime}>
                          <span className={ui.srOnly}>시간 </span>
                          {artist.time}
                        </p>
                      </li>
                    ))}
                </ul>
              </section>
            ),
          )}
        </div>
      ) : (
        <ul className={styles.lineup}>
          {visible.map((artist) => (
            <li key={artist.id} data-origin="">
              <span className={styles.dock}>{artist.dock}</span>
              <div>{identity(artist)}</div>
              <time>{artist.time}</time>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
