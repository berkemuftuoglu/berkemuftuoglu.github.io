import type { ReactNode } from 'react';

import { Contact } from '@/sections/contact';
import { Hero } from '@/sections/hero';
import { Journey } from '@/sections/journey';
import { Recap } from '@/sections/recap';
import { Skills } from '@/sections/skills';
import { JourneyStage } from '@/ui/journey-stage';

const Page = (): ReactNode => (
  <JourneyStage>
    <a className="skip-link label" href="#contact">
      Skip to contact
    </a>
    <main>
      <Journey hero={<Hero />} recap={<Recap />}>
        <Skills />
        <Contact />
      </Journey>
    </main>
  </JourneyStage>
);

export default Page;
