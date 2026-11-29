import type { CSSProperties, ReactNode } from 'react';

import { SKILLS_SPAN } from '@/content/journey';
import { SKILLS } from '@/content/profile';
import { Logo } from '@/ui/logo';
import { Pane } from '@/ui/pane';

export const Skills = (): ReactNode => (
  <Pane span={SKILLS_SPAN} className="pane-tail">
    <section className="outro" aria-labelledby="skills-label">
      <h2 id="skills-label" className="outro-label label">
        Works with
      </h2>
      <ul className="skills">
        {SKILLS.map((skill, index) => (
          <li key={skill.name} className="skill" style={{ '--i': index } as CSSProperties}>
            <Logo src={skill.logo} aspect={1} scale={0.85} />
            <span className="skill-name label">{skill.name}</span>
          </li>
        ))}
      </ul>
    </section>
  </Pane>
);
