import { Quaternion, Ray, Sphere, Vector2, Vector3 } from 'three';
import type { PerspectiveCamera } from 'three';

import { clamp01, damping, smoothstep } from '@/scene/geo';

export interface GlobeThrow {
  /** Rotation to apply to the whole camera rig about the Earth's centre. */
  spin: Quaternion;
  update: ({ deltaSeconds, isEnabled }: { deltaSeconds: number; isEnabled: boolean }) => void;
  dispose: () => void;
}

type GrabState = 'idle' | 'hover' | 'grabbing';

/** Radians of spin per viewport height of drag; roughly keeps the grabbed point under the cursor. */
const DRAG_GAIN = 2.3;
const SPIN_FRICTION = 1.3;
/** Below this speed (radians per second) the globe starts easing back on course. */
const RETURN_BELOW_SPEED = 0.5;
const RETURN_RATE = 1.2;
/** Seconds after letting go before the pull back to course reaches full strength. */
const RETURN_DELAY = { from: 0.4, to: 1.8 };
const DISABLED_RETURN_RATE = 5;
const VELOCITY_SMOOTHING = 0.35;
const INTERACTIVE_SELECTOR = 'a, button, input, select, textarea, summary, [data-no-grab]';
const GLOBE = new Sphere(new Vector3(), 1);
const IDENTITY = new Quaternion();

/**
 * Lets the visitor grab the globe, throw it and watch it spin down. The page text sits above
 * the canvas, so the pointer is tracked on the window and tested against the sphere by ray.
 * The current state is mirrored to `data-globe` on the root element for cursor styling.
 */
export const createGlobeThrow = ({ camera }: { camera: PerspectiveCamera }): GlobeThrow => {
  const spin = new Quaternion();
  const angularVelocity = new Vector3();
  const step = new Quaternion();
  const axis = new Vector3();
  const cameraUp = new Vector3();
  const cameraRight = new Vector3();
  const dragStep = new Vector3();
  const ray = new Ray();
  const pointer = new Vector2();

  let isEnabled = false;
  let activePointer: number | null = null;
  let lastX = 0;
  let lastY = 0;
  let lastMoveTime = 0;
  let grabState: GrabState = 'idle';
  let secondsSinceRelease = 0;

  const setGrabState = (next: GrabState): void => {
    if (next === grabState) {
      return;
    }
    grabState = next;
    if (next === 'idle') {
      delete document.documentElement.dataset.globe;
    } else {
      document.documentElement.dataset.globe = next;
    }
  };

  const isOverGlobe = (event: PointerEvent): boolean => {
    pointer.set(
      (event.clientX / window.innerWidth) * 2 - 1,
      1 - (event.clientY / window.innerHeight) * 2,
    );
    ray.origin.setFromMatrixPosition(camera.matrixWorld);
    ray.direction.set(pointer.x, pointer.y, 0.5).unproject(camera).sub(ray.origin).normalize();
    return ray.intersectsSphere(GLOBE);
  };

  const isOverControl = (event: PointerEvent): boolean =>
    event.target instanceof Element && event.target.closest(INTERACTIVE_SELECTOR) !== null;

  const handlePointerDown = (event: PointerEvent): void => {
    const isGrab = isEnabled && event.isPrimary && event.button === 0;
    if (!isGrab || isOverControl(event) || !isOverGlobe(event)) {
      return;
    }
    activePointer = event.pointerId;
    lastX = event.clientX;
    lastY = event.clientY;
    lastMoveTime = event.timeStamp;
    angularVelocity.set(0, 0, 0);
    setGrabState('grabbing');
  };

  const handlePointerMove = (event: PointerEvent): void => {
    if (activePointer !== event.pointerId) {
      if (activePointer === null) {
        setGrabState(isEnabled && !isOverControl(event) && isOverGlobe(event) ? 'hover' : 'idle');
      }
      return;
    }
    const gain = DRAG_GAIN / window.innerHeight;
    cameraRight.setFromMatrixColumn(camera.matrixWorld, 0);
    cameraUp.setFromMatrixColumn(camera.matrixWorld, 1);
    // Dragging right orbits the camera left, which carries the surface right with the cursor.
    // A finger moving up or down is the page scrolling, so touch only spins the globe sideways.
    const vertical = event.pointerType === 'touch' ? 0 : event.clientY - lastY;
    dragStep
      .copy(cameraUp)
      .multiplyScalar(-(event.clientX - lastX) * gain)
      .addScaledVector(cameraRight, -vertical * gain);
    const angle = dragStep.length();
    if (angle > 0) {
      spin.premultiply(step.setFromAxisAngle(axis.copy(dragStep).divideScalar(angle), angle));
    }

    const elapsedSeconds = Math.max(0.004, (event.timeStamp - lastMoveTime) / 1000);
    angularVelocity.lerp(dragStep.divideScalar(elapsedSeconds), VELOCITY_SMOOTHING);
    lastX = event.clientX;
    lastY = event.clientY;
    lastMoveTime = event.timeStamp;
  };

  const handlePointerUp = (event: PointerEvent): void => {
    if (activePointer !== event.pointerId) {
      return;
    }
    activePointer = null;
    // A touch drag that the browser turned into a scroll is not a throw.
    if (event.type === 'pointercancel' || event.timeStamp - lastMoveTime > 120) {
      angularVelocity.set(0, 0, 0);
    }
    setGrabState('idle');
  };

  const handleSelectStart = (event: Event): void => {
    if (activePointer !== null) {
      event.preventDefault();
    }
  };

  window.addEventListener('pointerdown', handlePointerDown);
  window.addEventListener('pointermove', handlePointerMove);
  window.addEventListener('pointerup', handlePointerUp);
  window.addEventListener('pointercancel', handlePointerUp);
  document.addEventListener('selectstart', handleSelectStart);

  return {
    spin,
    update: ({ deltaSeconds, isEnabled: nextIsEnabled }) => {
      isEnabled = nextIsEnabled;
      if (!isEnabled) {
        activePointer = null;
        angularVelocity.set(0, 0, 0);
        setGrabState('idle');
        spin.slerp(IDENTITY, damping({ rate: DISABLED_RETURN_RATE, deltaSeconds }));
        return;
      }
      if (activePointer !== null) {
        secondsSinceRelease = 0;
        return;
      }
      secondsSinceRelease += deltaSeconds;
      const speed = angularVelocity.length();
      if (speed > 0.001) {
        spin.premultiply(
          step.setFromAxisAngle(
            axis.copy(angularVelocity).divideScalar(speed),
            speed * deltaSeconds,
          ),
        );
        angularVelocity.multiplyScalar(Math.exp(-SPIN_FRICTION * deltaSeconds));
      }
      const returnRate =
        RETURN_RATE *
        (1 - clamp01(speed / RETURN_BELOW_SPEED)) *
        smoothstep({ ...RETURN_DELAY, value: secondsSinceRelease });
      spin.slerp(IDENTITY, damping({ rate: returnRate, deltaSeconds }));
    },
    dispose: () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      document.removeEventListener('selectstart', handleSelectStart);
      setGrabState('idle');
    },
  };
};
