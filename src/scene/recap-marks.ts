import { Vector3 } from 'three';
import type { Camera } from 'three';

/** The id of the page's recap section, set in `src/sections/recap.tsx`. */
const RECAP_ELEMENT_ID = 'journey-recap';

export interface RecapMarks {
  update: ({ camera, weight }: { camera: Camera; weight: number }) => void;
  dispose: () => void;
}

/**
 * Tells the page where each city is on screen during the recap, so its labels can sit on the
 * points at any viewport size. While the map is in view the page's recap section (or the root
 * element, if that is missing) carries `--journey-place-N-x` / `-y` in CSS pixels from the
 * viewport's top left, N counting places in the order the journey first reaches them.
 */
export const createRecapMarks = ({
  places,
  container,
}: {
  places: readonly Vector3[];
  container: HTMLElement;
}): RecapMarks => {
  const root = document.documentElement;
  let target: HTMLElement = root;
  const projected = new Vector3();
  const written = places.map(() => ({ x: Number.NaN, y: Number.NaN }));
  let isOn = false;

  const clear = (): void => {
    if (!isOn) {
      return;
    }
    isOn = false;
    written.forEach((mark, index) => {
      mark.x = Number.NaN;
      mark.y = Number.NaN;
      target.style.removeProperty(`--journey-place-${index}-x`);
      target.style.removeProperty(`--journey-place-${index}-y`);
    });
  };

  return {
    update: ({ camera, weight }) => {
      if (weight <= 0) {
        clear();
        return;
      }
      if (!isOn) {
        isOn = true;
        // Written on the section that holds the labels, so a move restyles that and no more.
        target = document.getElementById(RECAP_ELEMENT_ID) ?? root;
      }
      const bounds = container.getBoundingClientRect();
      places.forEach((place, index) => {
        const mark = written[index];
        if (mark === undefined) {
          return;
        }
        projected.copy(place).project(camera);
        const x = Math.round(bounds.left + (projected.x * 0.5 + 0.5) * bounds.width);
        const y = Math.round(bounds.top + (0.5 - projected.y * 0.5) * bounds.height);
        // Each write restyles the labels, so only moves of a whole pixel are written.
        if (x !== mark.x) {
          mark.x = x;
          target.style.setProperty(`--journey-place-${index}-x`, `${x}px`);
        }
        if (y !== mark.y) {
          mark.y = y;
          target.style.setProperty(`--journey-place-${index}-y`, `${y}px`);
        }
      });
    },
    dispose: clear,
  };
};
