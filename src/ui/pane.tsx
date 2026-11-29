import type { CSSProperties, ReactNode } from 'react';

import type { Span } from '@/content/journey';
import { JOURNEY_LENGTH } from '@/content/journey';

export interface FadeRange {
  from: number;
  to: number;
}

const DEFAULT_FADE_IN: FadeRange = { from: 0.05, to: 0.2 };
const DEFAULT_FADE_OUT: FadeRange = { from: 0.8, to: 0.94 };

/**
 * One slice of the journey scroll. In the flown layout it holds a full-viewport sticky frame for
 * exactly its span of progress and the scroll loop fades it; in the static layout it is a plain block.
 */
export const Pane = ({
  span,
  fadeIn = DEFAULT_FADE_IN,
  fadeOut = DEFAULT_FADE_OUT,
  className = '',
  children,
}: {
  span: Span;
  /** Where in the span the pane fades in, 0..1; `null` when it is on screen from the start. */
  fadeIn?: FadeRange | null;
  fadeOut?: FadeRange;
  className?: string;
  children: ReactNode;
}): ReactNode => {
  const style = { '--length': (span.end - span.start) * JOURNEY_LENGTH } as CSSProperties;

  return (
    <div
      className={`pane ${className}`}
      style={style}
      data-span-start={span.start}
      data-span-end={span.end}
      data-fade-in={fadeIn === null ? 'none' : `${fadeIn.from} ${fadeIn.to}`}
      data-fade-out={`${fadeOut.from} ${fadeOut.to}`}
    >
      <div className="pane-frame">{children}</div>
    </div>
  );
};
