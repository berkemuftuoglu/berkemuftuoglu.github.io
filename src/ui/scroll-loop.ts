import type { RefObject } from 'react';

import { getActiveChapter } from '@/content/journey';
import type { FadeRange } from '@/ui/pane';

interface Pane {
  element: HTMLElement;
  start: number;
  end: number;
  fadeIn: FadeRange | null;
  fadeOut: FadeRange;
  lastReveal: number;
}

interface KineticWord {
  pane: Pane | undefined;
  letters: HTMLElement[];
  /** One follower per letter; each chases the one before it, which makes the wave. */
  followers: number[];
}

/** Scroll speed, in viewport heights per second, that bends the type fully. */
const FULL_BEND_SPEED = 3.5;
const HEAD_STIFFNESS = 0.16;
const CHAIN_STIFFNESS = 0.34;
const SETTLED = 0.001;
const MAX_SKEW_DEGREES = 14;
const MAX_STRETCH = 0.22;

/** Past the end of any span, for a pane that carries no fade-out. */
const NEVER: FadeRange = { from: 2, to: 3 };

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

const smoothstep = ({ from, to, value }: { from: number; to: number; value: number }): number => {
  const t = clamp01((value - from) / (to - from));
  return t * t * (3 - 2 * t);
};

/** The `Pane` component writes each range as "from to"; a pane with no fade-in writes "none". */
const parseFadeRange = (value: string | undefined): FadeRange | null => {
  const [from, to] = (value ?? '').split(' ').map(Number);
  const isRange = from !== undefined && to !== undefined && !Number.isNaN(from + to);
  return isRange ? { from, to } : null;
};

const readPanes = (root: HTMLElement): Pane[] =>
  Array.from(root.querySelectorAll<HTMLElement>('[data-span-start]')).map((element) => ({
    element,
    start: Number(element.dataset.spanStart),
    end: Number(element.dataset.spanEnd),
    fadeIn: parseFadeRange(element.dataset.fadeIn),
    fadeOut: parseFadeRange(element.dataset.fadeOut) ?? NEVER,
    lastReveal: -1,
  }));

const readKineticWords = ({ root, panes }: { root: HTMLElement; panes: Pane[] }): KineticWord[] =>
  Array.from(root.querySelectorAll<HTMLElement>('[data-kinetic]')).map((word) => {
    const letters = Array.from(word.querySelectorAll<HTMLElement>('[data-letter]'));
    return {
      pane: panes.find((pane) => pane.element.contains(word)),
      letters,
      followers: letters.map(() => 0),
    };
  });

const writeReveal = ({ pane, progress }: { pane: Pane; progress: number }): void => {
  const local = (progress - pane.start) / (pane.end - pane.start);
  const fadeIn = pane.fadeIn === null ? 1 : smoothstep({ ...pane.fadeIn, value: local });
  const reveal = fadeIn * (1 - smoothstep({ ...pane.fadeOut, value: local }));
  const rounded = Math.round(reveal * 1000) / 1000;
  if (rounded === pane.lastReveal) {
    return;
  }
  pane.lastReveal = rounded;
  pane.element.style.setProperty('--reveal', String(rounded));
  // Rising when it arrives, still rising when it leaves.
  pane.element.style.setProperty('--drift', String(local < 0.5 ? 1 - rounded : rounded - 1));
  pane.element.toggleAttribute('data-hidden', rounded === 0);
};

const writeKineticWord = ({ word, bend }: { word: KineticWord; bend: number }): boolean => {
  let isMoving = false;
  let lead = bend;
  word.letters.forEach((letter, index) => {
    const previous = word.followers[index] ?? 0;
    const stiffness = index === 0 ? HEAD_STIFFNESS : CHAIN_STIFFNESS;
    const next = previous + (lead - previous) * stiffness;
    word.followers[index] = next;
    lead = next;
    if (Math.abs(next) > SETTLED || Math.abs(bend) > SETTLED) {
      isMoving = true;
    }
    const isVisible = (word.pane?.lastReveal ?? 1) > 0;
    if (isVisible) {
      const skew = (-next * MAX_SKEW_DEGREES).toFixed(2);
      const stretch = (1 + Math.abs(next) * MAX_STRETCH).toFixed(3);
      letter.style.transform = `skewX(${skew}deg) scaleY(${stretch})`;
    }
  });
  return isMoving;
};

/**
 * Logos and flags sit in panes that start fully transparent, so the browser would otherwise
 * decode each one in the frame its pane first appears, which costs a dropped frame mid-scroll.
 */
const decodeImagesAhead = (root: HTMLElement): void => {
  root.querySelectorAll('img').forEach((image) => {
    // A failed decode only means the image is decoded later, on paint, as it would have been.
    image.decode().catch(() => undefined);
  });
};

/**
 * Drives everything scroll-linked from one requestAnimationFrame loop without touching React state:
 * the shared progress ref the 3D scene reads, each pane's reveal, and the velocity-bent type.
 * The loop sleeps when the page is still. Returns a cleanup function.
 */
export const startScrollLoop = ({
  journey,
  progressRef,
  onActiveChapterChange,
}: {
  journey: HTMLElement;
  progressRef: RefObject<number>;
  onActiveChapterChange: (index: number) => void;
}): (() => void) => {
  // Panes continue past the journey section (skills, projects, contact), so read the whole page.
  const panes = readPanes(document.body);
  const kineticWords = readKineticWords({ root: journey, panes });

  let journeyTop = 0;
  let journeyHeight = 1;
  let viewportHeight = 1;
  let frame = 0;
  let lastScrollY = window.scrollY;
  let lastTime = 0;
  let bend = 0;
  let activeChapter = Number.NaN;

  const measure = (): void => {
    journeyTop = journey.getBoundingClientRect().top + window.scrollY;
    journeyHeight = Math.max(1, journey.offsetHeight);
    viewportHeight = Math.max(1, window.innerHeight);
  };

  const tick = (time: number): void => {
    frame = 0;
    const scrollY = window.scrollY;
    const elapsed = lastTime === 0 ? 16 : Math.min(64, Math.max(1, time - lastTime));
    lastTime = time;

    // Progress follows the centre of the viewport through the journey section.
    // It is left unclamped for the panes after the journey, whose spans run past 1.
    const pageProgress = (scrollY - journeyTop + viewportHeight / 2) / journeyHeight;
    const progress = clamp01(pageProgress);
    progressRef.current = progress;

    const nextActiveChapter = getActiveChapter(progress);
    if (nextActiveChapter !== activeChapter) {
      activeChapter = nextActiveChapter;
      onActiveChapterChange(nextActiveChapter);
    }

    panes.forEach((pane) => {
      writeReveal({ pane, progress: pageProgress });
    });

    const viewportsPerSecond = ((scrollY - lastScrollY) / viewportHeight / elapsed) * 1000;
    lastScrollY = scrollY;
    bend = Math.min(1, Math.max(-1, viewportsPerSecond / FULL_BEND_SPEED));
    const isMoving = kineticWords
      .map((word) => writeKineticWord({ word, bend }))
      .some((moving) => moving);

    if (isMoving) {
      frame = requestAnimationFrame(tick);
    } else {
      lastTime = 0;
    }
  };

  const wake = (): void => {
    if (frame === 0) {
      frame = requestAnimationFrame(tick);
    }
  };

  // Keyboard focus can land in a pane that is still faded out; bring that pane to its held position.
  const handleFocusIn = (event: FocusEvent): void => {
    const pane = panes.find(
      ({ element }) => event.target instanceof Node && element.contains(event.target),
    );
    if (pane === undefined || pane.lastReveal === 1) {
      return;
    }
    const middle = (pane.start + pane.end) / 2;
    window.scrollTo({ top: journeyTop + middle * journeyHeight - viewportHeight / 2 });
  };

  const handleResize = (): void => {
    measure();
    wake();
  };

  const resizeObserver = new ResizeObserver(handleResize);
  resizeObserver.observe(journey);
  window.addEventListener('scroll', wake, { passive: true });
  window.addEventListener('resize', handleResize);
  document.addEventListener('focusin', handleFocusIn);
  measure();
  wake();
  decodeImagesAhead(document.body);

  return () => {
    cancelAnimationFrame(frame);
    resizeObserver.disconnect();
    window.removeEventListener('scroll', wake);
    window.removeEventListener('resize', handleResize);
    document.removeEventListener('focusin', handleFocusIn);
    panes.forEach((pane) => {
      pane.element.style.removeProperty('--reveal');
      pane.element.style.removeProperty('--drift');
      pane.element.removeAttribute('data-hidden');
    });
    kineticWords.forEach((word) => {
      word.letters.forEach((letter) => {
        letter.style.removeProperty('transform');
      });
    });
  };
};
