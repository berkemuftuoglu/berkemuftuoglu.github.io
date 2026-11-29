'use client';

import { useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';

import { PROFILE } from '@/content/profile';

const TICK_MILLISECONDS = 15_000;

const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: PROFILE.timeZone,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const subscribeToClock = (onTick: () => void): (() => void) => {
  const interval = window.setInterval(onTick, TICK_MILLISECONDS);
  return () => {
    window.clearInterval(interval);
  };
};
const readTime = (): string => formatter.format(new Date());
// The static HTML cannot know the visitor's moment, so the clock appears after hydration.
const readTimeOnServer = (): null => null;

/** The current time in Berke's city; the scene lights the Earth for this same moment. */
export const DubaiClock = (): ReactNode => {
  const time = useSyncExternalStore<string | null>(subscribeToClock, readTime, readTimeOnServer);

  return (
    <p className="clock" data-ready={time !== null}>
      <span className="clock-dot" aria-hidden="true" />
      <span>{PROFILE.current.city}</span>
      <time>{time ?? '--:--'}</time>
    </p>
  );
};
