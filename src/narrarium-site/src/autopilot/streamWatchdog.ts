import { onPageEvent, type PageEvent } from "@/autopilot/pageLife";

/** The personal server sends a `heartbeat` every 15 seconds: a page that comes back and finds nothing newer than this has a connection that is not alive. */
export const WAKE_SILENCE_MS = 20_000;

/**
 * Whether the page's connection, which last delivered something at `last`, must be given up for what the page just did. The connection is dead, though
 * the browser was not told, when the page was suspended (a phone that slept, a laptop that was closed: nothing could arrive meanwhile, and the network
 * drops what is not used), frozen or restored from the cache, when the network went away or came back (it may have changed), or when more than a heartbeat
 * has gone by in silence. A page that was only hidden and heard the server meanwhile has a connection that is fine, and is left alone.
 */
export function connectionLooksDead(event: PageEvent, last: number, now = Date.now()): boolean {
  if (event.reason === "online" || event.reason === "offline" || event.reason === "resume" || event.persisted) return true;
  return event.suspendedFor > 0 || now - last > WAKE_SILENCE_MS;
}

/**
 * Notices a live connection that went quiet. The personal server sends a `heartbeat` every 15 seconds, so a connection
 * that delivers nothing for `limit` ms is dead even though the browser was not told (a phone that changed network, a
 * proxy that dropped it): `trip` is called once, to close it and open another.
 *
 * Messages are only counted (`touch`), not timed one by one, so a long, busy run costs nothing. The check is by the
 * clock, not by counting timer ticks: a timer that a background tab delays is no excuse for noticing late. And the page
 * does not wait for the limit when it comes back from being away (`connectionLooksDead`): the connection is checked then.
 */
export class StreamWatchdog {
  /** The connection was given up as dead. */
  tripped = false;
  private last = Date.now();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly unsubscribe: () => void;

  /** The limit now: `openLimit` until the connection delivers its first message, `limit` after. */
  private current: number;

  constructor(private readonly limit: number, private readonly trip: () => void, openLimit = limit) {
    this.current = openLimit;
    this.arm(openLimit);
    this.unsubscribe = onPageEvent(this.onPage);
  }

  /** Something arrived. */
  touch(): void {
    this.last = Date.now();
    this.current = this.limit;
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.unsubscribe();
  }

  private arm(delay: number): void {
    this.timer = setTimeout(this.onTimer, Math.max(0, delay));
  }

  private readonly onTimer = () => {
    this.timer = null;
    if (!this.expire()) this.arm(this.current - (Date.now() - this.last));
  };

  private readonly onPage = (event: PageEvent) => {
    if (connectionLooksDead(event, this.last)) this.giveUp();
    else this.expire();
  };

  private expire(): boolean {
    if (this.tripped) return true;
    if (Date.now() - this.last < this.current) return false;
    this.giveUp();
    return true;
  }

  private giveUp(): void {
    if (this.tripped) return;
    this.tripped = true;
    this.stop();
    this.trip();
  }
}
