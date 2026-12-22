export type EventStatus = "UPCOMING" | "LIVE" | "ARCHIVED";
export type ArtistStatus =
  | "CONFIRMED"
  | "CLASSIFIED"
  | "PENDING"
  | "ARCHIVED"
  | "AWAITING DECRYPTION";

export interface ArtistDescription {
  en: string | string[];
  ko: string | string[];
}

export interface Artist {
  id: string;
  name: string;
  origin: string;
  dock: string;
  time: string;
  status: ArtistStatus;
  description?: ArtistDescription | string | string[];
}

export interface TerminalEvent {
  id: string;
  session: string;
  subtitle: string;
  stage?: { en: string; ko: string };
  log?: { en: string; ko: string };
  date: string;
  time: string;
  /** When the night ends, `HH:MM` KST: the first such time after the start (`05:00` is the next morning). */
  endTime?: string;
  venue: string;
  district: string;
  coords: string;
  capacity: string;
  sound: string;
  status: EventStatus;
  /** Days before the start that guest requests open; the default window when absent. */
  accessWindowDays?: number;
  /** Minutes before the start that guest requests close; at the start when absent. */
  accessCloseMinutes?: number;
  /** Some artist row carries a guest code; only the boolean leaves the server, never a code. */
  guestAccess?: boolean;
  artists: Artist[];
  invitationLines?: {
    en: string[];
    ko: string[];
  };
  description?: {
    en: string;
    ko: string;
  };
  posterUrl?: string;
  /** The teaser video, played from under the poster until the running order is public. */
  teaserUrl?: string;
  /** The timetable image (landscape), opened full size from under the running order. */
  timetableUrl?: string;
}
