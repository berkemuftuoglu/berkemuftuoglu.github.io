import type { CSSProperties, ReactNode } from 'react';

import { JOURNEY, RECAP_SPAN } from '@/content/journey';
import { Flag } from '@/ui/flag';
import { Pane } from '@/ui/pane';

/** The id the 3D scene looks up to publish each city's screen position as custom properties. */
const RECAP_ELEMENT_ID = 'journey-recap';

/** Until the scene has published a position, a label stays outside the viewport. */
const UNPLACED = '-200vw';

/**
 * The scene holds the map still from a fifth of the way in and has both legs redrawn by 58%;
 * the labels arrive with the legs and leave just before the camera climbs away.
 */
const FADE_IN = { from: 0.2, to: 0.6 };
const FADE_OUT = { from: 0.94, to: 1 };

const getPlaceStyle = (index: number): CSSProperties =>
  ({
    '--i': index,
    '--x': `var(--journey-place-${index}-x, ${UNPLACED})`,
    '--y': `var(--journey-place-${index}-y, 0px)`,
  }) as CSSProperties;

/** The whole route seen from above: each city named on its point. A plain list without the scene. */
export const Recap = (): ReactNode => (
  <Pane span={RECAP_SPAN} fadeIn={FADE_IN} fadeOut={FADE_OUT} className="pane-recap">
    <section id={RECAP_ELEMENT_ID} className="recap" aria-labelledby="recap-label">
      <h2 id="recap-label" className="recap-label label">
        The route so far
      </h2>
      <ol className="recap-places">
        {JOURNEY.map((chapter, index) => (
          <li key={chapter.id} className="recap-place" style={getPlaceStyle(index)}>
            <span className="display recap-city">
              <Flag code={chapter.countryCode} />
              {chapter.city}
            </span>
            <span className="label">{chapter.country}</span>
            <span className="label recap-years">{chapter.years}</span>
          </li>
        ))}
      </ol>
    </section>
  </Pane>
);
