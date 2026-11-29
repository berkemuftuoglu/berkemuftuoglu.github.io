export interface QualityGovernor {
  getPixelRatio: () => number;
  /** False once the scene has had to shed its optional layers (the clouds) to hold the frame rate. */
  hasFullDetail: () => boolean;
  /** Feeds one frame time in; returns true when quality has just been stepped down. */
  record: (deltaSeconds: number) => boolean;
  /** Forgets the current sample window, for use after a pause or a resize. */
  reset: () => void;
}

/**
 * What to give up, in order, best first. Optional detail goes before much resolution does:
 * fragment cost scales with the square of the pixel ratio, but soft pixels are noticed sooner.
 */
const STEPS = [
  { pixelRatio: 1.5, hasFullDetail: true },
  { pixelRatio: 1.25, hasFullDetail: true },
  { pixelRatio: 1.25, hasFullDetail: false },
  { pixelRatio: 1, hasFullDetail: false },
  { pixelRatio: 0.8, hasFullDetail: false },
] as const;
const WINDOW_FRAMES = 50;
/** Frames ignored after a reset: shader compilation and texture upload stall the first few. */
const WARM_UP_FRAMES = 30;
/** Mean frame time above which the scene is judged to be missing 60fps. */
const SLOW_FRAME_SECONDS = 1 / 54;

/**
 * Sheds detail, then resolution, when the GPU cannot hold the frame rate. It never steps
 * back up, so quality cannot oscillate; a reload starts again from the top.
 */
export const createQualityGovernor = (): QualityGovernor => {
  let step = 0;
  let framesToSkip = WARM_UP_FRAMES;
  let frames = 0;
  let totalSeconds = 0;

  const reset = (): void => {
    framesToSkip = WARM_UP_FRAMES;
    frames = 0;
    totalSeconds = 0;
  };

  return {
    getPixelRatio: () => STEPS[step]?.pixelRatio ?? 1,
    hasFullDetail: () => STEPS[step]?.hasFullDetail ?? false,
    record: (deltaSeconds) => {
      if (framesToSkip > 0) {
        framesToSkip -= 1;
        return false;
      }
      frames += 1;
      totalSeconds += deltaSeconds;
      if (frames < WINDOW_FRAMES) {
        return false;
      }
      const isSlow = totalSeconds / frames > SLOW_FRAME_SECONDS;
      reset();
      if (!isSlow || step >= STEPS.length - 1) {
        return false;
      }
      step += 1;
      return true;
    },
    reset,
  };
};
