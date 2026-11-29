import type { ReactNode } from 'react';

import { CONTACT_SPAN } from '@/content/journey';
import { CONTACT_LINKS, PROFILE } from '@/content/profile';
import { DubaiClock } from '@/ui/dubai-clock';
import { Pane } from '@/ui/pane';

export const Contact = (): ReactNode => (
  <Pane span={CONTACT_SPAN} className="pane-tail">
    <section id="contact" className="outro" aria-labelledby="contact-label">
      <h2 id="contact-label" className="outro-label label">
        Contact
      </h2>
      <a className="display contact-email" href={`mailto:${PROFILE.email}`}>
        {PROFILE.email}
      </a>
      <ul className="contact-links label">
        {CONTACT_LINKS.map((link) => (
          <li key={link.label}>
            <a href={link.href} target="_blank" rel="noreferrer">
              {link.label}
            </a>
          </li>
        ))}
      </ul>
      <DubaiClock />
    </section>
  </Pane>
);
