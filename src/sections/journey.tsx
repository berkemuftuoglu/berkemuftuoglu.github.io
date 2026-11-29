import type { CSSProperties, ReactNode } from 'react';

import type { Coordinates, Span, Stop, TimedChapter } from '@/content/journey';
import { JOURNEY, JOURNEY_LENGTH, SCROLL_LENGTHS } from '@/content/journey';
import { Flag } from '@/ui/flag';
import { JOURNEY_ELEMENT_ID } from '@/ui/journey-element';
import { KineticWord } from '@/ui/kinetic-word';
import { Logo } from '@/ui/logo';
import { Pane } from '@/ui/pane';

const KIND_LABEL = { work: 'Work', education: 'Education' } as const satisfies Record<
  Stop['kind'],
  string
>;

/** Path data on a 16-unit grid: a briefcase for work, a mortarboard for education. */
const KIND_ICON_PATH = {
  work: 'M6 2h4a1 1 0 0 1 1 1v1h3a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3V3a1 1 0 0 1 1-1Zm.5 2h3V3.5h-3V4Z',
  education:
    'M8 2 0 6l8 4 6-3v4h1.5V6L8 2ZM3.5 9.6V12c0 1 2 2 4.500 2s4.500-1 4.500-2V9.600L8 11.900 3.500 9.600Z',
} as const satisfies Record<Stop['kind'], string>;

const KindIcon = ({ kind }: { kind: Stop['kind'] }): ReactNode => (
  <svg aria-hidden="true" className="entry-kind-icon" viewBox="0 0 16 16">
    <path fillRule="evenodd" d={KIND_ICON_PATH[kind]} />
  </svg>
);

const formatCoordinates = ({ latitude, longitude }: Coordinates): string => {
  const northSouth = latitude >= 0 ? 'N' : 'S';
  const eastWest = longitude >= 0 ? 'E' : 'W';
  return `${Math.abs(latitude).toFixed(2)}° ${northSouth}  ${Math.abs(longitude).toFixed(2)}° ${eastWest}`;
};

/**
 * Place names fade faster than other panes: half-faded display type over a busy flight shot
 * reads as washed out, so it is fully in early and leaves late.
 */
const PLACE_FADE_IN = { from: 0.03, to: 0.15 };
const PLACE_FADE_OUT = { from: 0.92, to: 1 };

const Place = ({ chapter }: { chapter: TimedChapter }): ReactNode => (
  <Pane
    span={chapter.travel}
    fadeIn={PLACE_FADE_IN}
    fadeOut={PLACE_FADE_OUT}
    className="pane-place"
  >
    <div className="place">
      <p className="place-meta label">
        <span>{chapter.years}</span>
        <span>{formatCoordinates(chapter.coordinates)}</span>
      </p>
      <h2 className="place-heading" style={{ '--letters': chapter.city.length } as CSSProperties}>
        <span className="display place-country">
          <Flag code={chapter.countryCode} />
          {chapter.country}
        </span>
        <span className="display place-name">
          <KineticWord text={chapter.city} />
        </span>
      </h2>
    </div>
  </Pane>
);

const Entry = ({ stop, span }: { stop: Stop; span: Span }): ReactNode => (
  <Pane span={span} className="pane-entry">
    <article className="entry">
      <div className="entry-logos">
        {stop.organisations.map((organisation) => (
          <Logo key={organisation.name} src={organisation.logo} aspect={organisation.logoAspect} />
        ))}
      </div>
      <p className="entry-kind label" data-kind={stop.kind}>
        <KindIcon kind={stop.kind} />
        {KIND_LABEL[stop.kind]}
      </p>
      <h3 className="display entry-title">{stop.title}</h3>
      <p className="sr-only">
        {stop.organisations.map((organisation) => organisation.name).join(' · ')}
      </p>
      <p className="entry-meta label">
        <span>{stop.dates}</span>
        <span>{stop.place}</span>
      </p>
      {stop.lines.length > 0 && (
        <ul className="entry-lines">
          {stop.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </article>
  </Pane>
);

/** The scroll-told part of the page: the hero, then each place and what happened there. */
export const Journey = ({
  hero,
  recap,
  children,
}: {
  hero: ReactNode;
  /** The top-down summary shown once the last place is reached. */
  recap: ReactNode;
  /** The panes that follow the last place. */
  children: ReactNode;
}): ReactNode => (
  <div
    id={JOURNEY_ELEMENT_ID}
    className="journey"
    style={{ '--journey-length': JOURNEY_LENGTH } as CSSProperties}
  >
    {hero}
    {JOURNEY.map((chapter) => (
      <section
        key={chapter.id}
        aria-label={`${chapter.city}, ${chapter.years}`}
        className="contents"
      >
        <Place chapter={chapter} />
        {chapter.stops.map((stop, index) => {
          const span = chapter.stopSpans[index];
          return span === undefined ? null : <Entry key={stop.id} stop={stop} span={span} />;
        })}
      </section>
    ))}
    {recap}
    {/* Empty scroll while the camera climbs from the recap view into space. */}
    <div
      aria-hidden="true"
      className="journey-climb"
      style={{ '--length': SCROLL_LENGTHS.outro } as CSSProperties}
    />
    {children}
  </div>
);
