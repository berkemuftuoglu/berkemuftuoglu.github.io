import type { ReactNode } from 'react';

import { INTRO_SPAN } from '@/content/journey';
import { PROFILE } from '@/content/profile';
import { DubaiClock } from '@/ui/dubai-clock';
import { Logo } from '@/ui/logo';
import { Pane } from '@/ui/pane';

export const Hero = (): ReactNode => (
  <Pane span={INTRO_SPAN} fadeIn={null} className="pane-hero">
    <DubaiClock />
    <header className="hero">
      <h1 className="display hero-name">
        <span className="hero-line">
          <span>{PROFILE.givenName}</span>
        </span>
        <span className="hero-line">
          <span>{PROFILE.familyName}</span>
        </span>
      </h1>
      <p className="hero-positioning">{PROFILE.positioning}</p>
      <p className="hero-now label">
        <span>Now at</span>
        <Logo src={PROFILE.current.logo} aspect={PROFILE.current.logoAspect} scale={0.6} />
        <strong>
          {PROFILE.current.employer}, {PROFILE.current.city}
        </strong>
      </p>
    </header>
    <p className="scroll-hint label" aria-hidden="true">
      Scroll to fly
    </p>
  </Pane>
);
