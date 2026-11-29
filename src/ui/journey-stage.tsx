'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { JOURNEY } from '@/content/journey';
import { JOURNEY_ELEMENT_ID } from '@/ui/journey-element';
import { disableMotion, useMotionEnabled } from '@/ui/use-motion-enabled';
import { startScrollLoop } from '@/ui/scroll-loop';

const JourneyScene = dynamic(
  async () => {
    const scene = await import('@/scene');
    return scene.JourneyScene;
  },
  { ssr: false },
);

/** Owns the scroll progress shared by the DOM and the 3D scene, and mounts the scene behind the page. */
export const JourneyStage = ({ children }: { children: ReactNode }): ReactNode => {
  const progressRef = useRef(0);
  const [activeChapter, setActiveChapter] = useState(-1);
  const isMotionEnabled = useMotionEnabled();

  useEffect(() => {
    const journey = document.getElementById(JOURNEY_ELEMENT_ID);
    if (!isMotionEnabled || journey === null) {
      return undefined;
    }
    return startScrollLoop({ journey, progressRef, onActiveChapterChange: setActiveChapter });
  }, [isMotionEnabled]);

  return (
    <>
      <div className="stage" aria-hidden="true">
        {isMotionEnabled && (
          <JourneyScene
            chapters={JOURNEY}
            progressRef={progressRef}
            activeChapter={activeChapter}
            onUnavailable={disableMotion}
          />
        )}
      </div>
      {children}
    </>
  );
};
