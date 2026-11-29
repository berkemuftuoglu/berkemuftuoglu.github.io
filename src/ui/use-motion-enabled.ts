import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const readMotionFlag = (): boolean => document.documentElement.dataset.motion === 'on';
const readMotionFlagOnServer = (): boolean => false;

/** True once the gate script has decided the flown layout and the 3D scene should run. */
export const useMotionEnabled = (): boolean =>
  useSyncExternalStore(subscribe, readMotionFlag, readMotionFlagOnServer);

/** Drops the page back to its static layout, for when the scene finds it cannot render after all. */
export const disableMotion = (): void => {
  delete document.documentElement.dataset.motion;
  listeners.forEach((listener) => {
    listener();
  });
};
