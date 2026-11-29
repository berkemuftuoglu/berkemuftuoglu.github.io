'use client';

import { useEffect, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';

import type { TimedChapter } from '@/content/journey';
import { createEngine } from '@/scene/engine';
import type { Engine } from '@/scene/engine';

const FILL_PARENT = { width: '100%', height: '100%' } as const;

/**
 * The 3D journey. Fills its parent, flies the camera along `chapters` as `progressRef` moves
 * from 0 to 1, and never re-renders for a frame: React only mounts and unmounts the engine.
 * `onUnavailable` fires if WebGL or the earth textures cannot be had, so the page can fall back.
 */
export const JourneyScene = ({
  chapters,
  progressRef,
  activeChapter,
  onUnavailable,
}: {
  chapters: readonly TimedChapter[];
  progressRef: RefObject<number>;
  activeChapter: number;
  onUnavailable?: () => void;
}): ReactNode => {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const onUnavailableRef = useRef(onUnavailable);

  useEffect(() => {
    onUnavailableRef.current = onUnavailable;
  }, [onUnavailable]);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) {
      return undefined;
    }
    const handleError = (): void => {
      onUnavailableRef.current?.();
    };
    try {
      engineRef.current = createEngine({ container, chapters, progressRef, onError: handleError });
    } catch {
      // three throws when the browser refuses a WebGL context.
      handleError();
      return undefined;
    }
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [chapters, progressRef]);

  useEffect(() => {
    engineRef.current?.setActiveChapter(activeChapter);
  }, [activeChapter, chapters, progressRef]);

  return <div ref={containerRef} style={FILL_PARENT} />;
};
