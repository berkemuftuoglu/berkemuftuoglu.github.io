import { PerspectiveCamera, Scene, Vector2, Vector3, WebGLRenderer } from 'three';
import type { Object3D } from 'three';
import type { RefObject } from 'react';

import { CONTACT_SPAN, OUTRO_SPAN, RECAP_SPAN, SKILLS_SPAN } from '@/content/journey';
import type { TimedChapter } from '@/content/journey';
import { disposeEarthTextures, loadCityLights, loadEarthTextures, loadStars } from '@/scene/assets';
import type { CityLight, EarthTextures, Star } from '@/scene/assets';
import { createBeacons } from '@/scene/beacons';
import { createCityLights } from '@/scene/city-lights';
import { createClouds } from '@/scene/clouds';
import type { CityLights } from '@/scene/city-lights';
import { createEarth } from '@/scene/earth';
import type { Earth } from '@/scene/earth';
import { createFlightPlan } from '@/scene/flight-plan';
import {
  clamp01,
  damping,
  getSubsolarPoint,
  lerp,
  smoothstep,
  toUnitVector,
  writeTangentFrame,
} from '@/scene/geo';
import { readPalette, updatePalette } from '@/scene/palette';
import { createQualityGovernor } from '@/scene/quality';
import { createRecapMarks } from '@/scene/recap-marks';
import { createRoutes } from '@/scene/routes';
import { createStars } from '@/scene/stars';
import type { Stars } from '@/scene/stars';
import { createTextShade } from '@/scene/text-shade';
import { createGlobeThrow } from '@/scene/throw';

export interface Engine {
  setActiveChapter: (index: number) => void;
  dispose: () => void;
}

interface Framing {
  /** Where the subject sits, as a shift of the optical centre in viewport fractions (x right, y up). */
  journey: Vector2;
  hero: Vector2;
  /** Bird's-eye flights: the city name fills the bottom left, so the aircraft goes up and right. */
  overhead: Vector2;
  /** The map of the whole journey: centred, and pulled back by this factor to fit the width. */
  recap: Vector2;
  recapDistance: number;
  /** In space: pushes the Earth's limb down, clear of the skills and contact blocks. */
  space: Vector2;
  /** Screen direction pointing away from the text, for the dimming under it. */
  shadeAxis: Vector2;
}

/** Matches the layout rules in DESIGN.md: text left on wide viewports, text below on narrow ones. */
const WIDE_VIEWPORT = 900;
const WIDE_FRAMING: Framing = {
  journey: new Vector2(0.2, 0.02),
  hero: new Vector2(0.21, 0.13),
  overhead: new Vector2(0.17, 0.14),
  recap: new Vector2(0, 0),
  recapDistance: 1,
  space: new Vector2(0, 0),
  shadeAxis: new Vector2(1, 0),
};
const NARROW_FRAMING: Framing = {
  journey: new Vector2(0, 0.2),
  hero: new Vector2(0.16, 0.2),
  overhead: new Vector2(0, 0.2),
  recap: new Vector2(0, 0),
  recapDistance: 2.6,
  space: new Vector2(0, -0.1),
  shadeAxis: new Vector2(0, 1),
};

/** Fired on `window` by the page after it changes any of the palette's custom properties. */
const PALETTE_EVENT = 'journey:palette';

const WIDE_FIELD_OF_VIEW = 36;
const TALL_FIELD_OF_VIEW = 52;
/** How much the lens opens for the cruise, on top of the usual field of view. */
const WIDE_VIEW_EXTRA_DEGREES = 16;
const PROGRESS_RATE = 6.5;
const POINTER_RATE = 3.5;
/** Sideways camera travel at full pointer deflection, as a fraction of the distance to the subject. */
const POINTER_PARALLAX = 0.075;
const INTRO_SECONDS = 1.9;
const INTRO_EXTRA_DISTANCE = 2.8;
const INTRO_TWIST = 0.85;
const SUN_REFRESH_SECONDS = 60;
const MAX_DELTA_SECONDS = 0.1;
const MAX_BUFFER_PIXELS = 3_300_000;
/** Fractions of a flight during which the take-off and landing rings play. */
const TAKE_OFF_PULSE = 0.2;
const LANDING_PULSE = 0.2;
/** Pillars and pad rings are built to be seen from afar; beside the aircraft they are turned down. */
const BEACON_DIM_IN_FLIGHT = 0.8;
const THROW_HERO_WEIGHT = 0.6;
const THROW_CONTACT_WEIGHT = 0.9;
/** Viewport height the star sizes were tuned at. */
const STAR_REFERENCE_HEIGHT = 900;

/**
 * Stars stay hidden while the camera is still inside the atmosphere, come up as it clears it,
 * and arrive a little brighter than they settle, so the moment they appear is noticed.
 */
const getStarVisibility = (spaceWeight: number): number =>
  smoothstep({ from: 0.25, to: 0.8, value: spaceWeight }) *
  (1 + 0.4 * Math.sin(Math.PI * smoothstep({ from: 0.55, to: 1, value: spaceWeight })));

const getFieldOfView = (aspect: number): number =>
  lerp({
    from: TALL_FIELD_OF_VIEW,
    to: WIDE_FIELD_OF_VIEW,
    t: clamp01((aspect - 0.6) / 0.8),
  });

/**
 * Owns the renderer and the frame loop. Everything per-frame is read from `progressRef` and
 * written straight to three.js objects; nothing here touches React state.
 */
export const createEngine = ({
  container,
  chapters,
  progressRef,
  onError,
}: {
  container: HTMLElement;
  chapters: readonly TimedChapter[];
  progressRef: RefObject<number>;
  onError: () => void;
}): Engine => {
  const canvas = document.createElement('canvas');
  canvas.style.cssText =
    'display:block;width:100%;height:100%;opacity:0;transition:opacity 700ms ease-out';

  const palette = readPalette(container);
  // Created before the canvas joins the page, so a refused context throws with nothing to undo.
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  container.append(canvas);
  renderer.setClearColor(palette.ink);

  const scene = new Scene();
  const camera = new PerspectiveCamera(WIDE_FIELD_OF_VIEW, 1, 0.02, 80);
  const plan = createFlightPlan({
    chapters,
    tail: { recap: RECAP_SPAN, outro: OUTRO_SPAN, skills: SKILLS_SPAN, contact: CONTACT_SPAN },
  });
  const state = plan.createState();
  const sunDirection = toUnitVector(getSubsolarPoint(new Date()));
  const quality = createQualityGovernor();
  const globeThrow = createGlobeThrow({ camera });

  const textShade = createTextShade();
  const routes = createRoutes({ legs: plan.legs, palette, sunDirection, textShade });
  const beacons = createBeacons({ places: plan.places, palette, textShade });
  const clouds = createClouds({ palette, sunDirection, textShade });
  scene.add(routes.object, beacons.object, clouds.object);

  let earth: Earth | null = null;
  let earthTextures: EarthTextures | null = null;
  let cityLights: CityLights | null = null;
  let stars: Stars | null = null;
  let framing = WIDE_FRAMING;
  let activePlace = -1;
  let isDisposed = false;
  let isVisible = true;
  let frameRequest = 0;
  let lastFrameTime = 0;
  let elapsedSeconds = 0;
  let introStartSeconds = Number.NaN;
  let sunAgeSeconds = 0;
  let smoothedProgress = progressRef.current;

  const recapMarks = createRecapMarks({ places: plan.places, container });
  const pulses = plan.places.map(() => 0);
  const shown = plan.places.map(() => 1);
  const pointerTarget = new Vector2();
  const pointer = new Vector2();
  const shift = new Vector2();
  const appliedShift = new Vector2(Number.NaN, Number.NaN);
  const north = new Vector3();
  const east = new Vector3();
  const forward = new Vector3();
  const target = new Vector3();
  const right = new Vector3();
  const up = new Vector3();

  const resize = (): void => {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    // Integrated GPUs are fill-rate bound, so a large or high-density window is capped by area too.
    const budgetRatio = Math.sqrt(MAX_BUFFER_PIXELS / (width * height));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality.getPixelRatio(), budgetRatio));
    renderer.setSize(width, height, false);

    camera.aspect = width / height;
    appliedShift.set(Number.NaN, Number.NaN);
    framing = width >= WIDE_VIEWPORT ? WIDE_FRAMING : NARROW_FRAMING;
    applyFieldOfView(true);
    const bufferHeight = renderer.domElement.height;
    stars?.setPixelScale(bufferHeight / STAR_REFERENCE_HEIGHT);
    textShade.setBufferSize({ width: renderer.domElement.width, height: bufferHeight });
    textShade.setAxis(framing.shadeAxis);
  };

  /** Opens the lens for the cruise, and keeps everything sized in pixels in step with it. */
  const applyFieldOfView = (isForced = false): void => {
    const fieldOfView = getFieldOfView(camera.aspect) + WIDE_VIEW_EXTRA_DEGREES * state.wideWeight;
    if (!isForced && Math.abs(fieldOfView - camera.fov) < 0.02) {
      return;
    }
    camera.fov = fieldOfView;
    camera.updateProjectionMatrix();
    const bufferHeight = renderer.domElement.height;
    const fieldOfViewRadians = (fieldOfView * Math.PI) / 180;
    routes.setRadiansPerPixel(fieldOfViewRadians / bufferHeight);
    cityLights?.setPixelsPerRadian(bufferHeight / fieldOfViewRadians);
  };

  const applyFraming = (): void => {
    const journeyWeight =
      1 - state.heroWeight - state.overheadWeight - state.recapWeight - state.spaceWeight;
    shift
      .copy(framing.journey)
      .multiplyScalar(journeyWeight)
      .addScaledVector(framing.hero, state.heroWeight)
      .addScaledVector(framing.overhead, state.overheadWeight)
      .addScaledVector(framing.recap, state.recapWeight)
      .addScaledVector(framing.space, state.spaceWeight);
    if (shift.distanceToSquared(appliedShift) < 1e-8) {
      return;
    }
    appliedShift.copy(shift);
    const width = container.clientWidth;
    const height = container.clientHeight;
    // An off-axis frustum moves the subject out from under the text without rotating the camera.
    camera.setViewOffset(width, height, -shift.x * width, shift.y * height, width, height);
  };

  const applyCamera = (): void => {
    const { pose } = state;
    const introRemaining = Number.isNaN(introStartSeconds)
      ? 1
      : (1 - clamp01((elapsedSeconds - introStartSeconds) / INTRO_SECONDS)) ** 4;
    // The opening fall only exists at the hero orbit, so scrolling away skips it.
    const intro = introRemaining * state.heroWeight;
    // The recap map has to fit across the viewport, so a narrow one sees it from further out.
    const recapScale = 1 + (framing.recapDistance - 1) * state.recapWeight;
    const distance = pose.distance * (1 + INTRO_EXTRA_DISTANCE * intro) * recapScale;
    const bearing = pose.bearing - INTRO_TWIST * intro;

    writeTangentFrame({ point: pose.focus, north, east });
    forward.copy(north).multiplyScalar(Math.cos(bearing)).addScaledVector(east, Math.sin(bearing));
    target.copy(pose.focus).multiplyScalar(1 + pose.lift);
    camera.position
      .copy(target)
      .addScaledVector(pose.focus, distance * Math.sin(pose.pitch))
      .addScaledVector(forward, -distance * Math.cos(pose.pitch));
    camera.up
      .copy(pose.focus)
      .multiplyScalar(Math.cos(pose.pitch))
      .addScaledVector(forward, Math.sin(pose.pitch));
    camera.lookAt(target);

    // Pointer parallax: slide the camera sideways and keep looking at the subject.
    right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    camera.position
      .addScaledVector(right, pointer.x * POINTER_PARALLAX * distance)
      .addScaledVector(up, pointer.y * POINTER_PARALLAX * distance);
    camera.lookAt(target);
    camera.rotateX(pose.tilt);

    camera.position.applyQuaternion(globeThrow.spin);
    camera.quaternion.premultiply(globeThrow.spin);
    camera.updateMatrixWorld();
  };

  /**
   * A ring leaves the origin's pad as the aircraft takes off and closes on the destination's as
   * it lands. While the aircraft is standing in a city's pillar, that pillar steps aside.
   */
  const writeBeaconCues = (): void => {
    pulses.fill(0);
    shown.fill(1);
    const leg = plan.legs[state.activeLeg];
    if (leg === undefined) {
      return;
    }
    const t = state.legProgress[state.activeLeg] ?? 0;
    pulses[leg.fromPlace] = smoothstep({ from: 0, to: TAKE_OFF_PULSE, value: t });
    pulses[leg.toPlace] = 1 - smoothstep({ from: 1 - LANDING_PULSE, to: 1, value: t });
    shown[leg.fromPlace] = state.departureBeacon;
    shown[leg.toPlace] = state.arrivalBeacon;
  };

  const refreshSun = (deltaSeconds: number): void => {
    sunAgeSeconds += deltaSeconds;
    if (sunAgeSeconds < SUN_REFRESH_SECONDS) {
      return;
    }
    sunAgeSeconds = 0;
    sunDirection.copy(toUnitVector(getSubsolarPoint(new Date())));
  };

  const renderFrame = (time: number): void => {
    frameRequest = requestAnimationFrame(renderFrame);
    const deltaSeconds =
      lastFrameTime === 0 ? 1 / 60 : Math.min(MAX_DELTA_SECONDS, (time - lastFrameTime) / 1000);
    lastFrameTime = time;
    elapsedSeconds += deltaSeconds;
    if (quality.record(deltaSeconds)) {
      resize();
    }

    smoothedProgress +=
      (progressRef.current - smoothedProgress) * damping({ rate: PROGRESS_RATE, deltaSeconds });
    plan.sample({ progress: smoothedProgress, state });
    pointer.lerp(pointerTarget, damping({ rate: POINTER_RATE, deltaSeconds }));
    globeThrow.update({
      deltaSeconds,
      isEnabled: state.heroWeight > THROW_HERO_WEIGHT || state.contactWeight > THROW_CONTACT_WEIGHT,
    });
    refreshSun(deltaSeconds);

    textShade.setNameWeight(state.aircraftPresence);
    textShade.setStrength(1 - state.recapWeight);
    applyFieldOfView();
    applyFraming();
    applyCamera();
    // The sun's reflection is a low-altitude effect; from orbit it reads as a smudge on the disc.
    earth?.update({
      camera,
      glint: 1 - Math.max(state.heroWeight, state.recapWeight, state.spaceWeight),
    });
    // Weather belongs to the low views; from orbit it would only hide the map of the journey.
    clouds.update({
      amount: quality.hasFullDetail()
        ? 1 - Math.max(state.heroWeight, state.recapWeight, state.spaceWeight)
        : 0,
      elapsedSeconds,
    });
    stars?.update({
      visibility: getStarVisibility(state.spaceWeight),
      pointer,
      camera,
      deltaSeconds,
      elapsedSeconds,
    });
    routes.update({ state, elapsedSeconds });
    writeBeaconCues();
    beacons.update({
      activePlace,
      everyPlace: state.recapWeight,
      level: 1 - BEACON_DIM_IN_FLIGHT * state.overheadWeight,
      pulses,
      shown,
      deltaSeconds,
      elapsedSeconds,
    });
    recapMarks.update({ camera, weight: state.recapWeight });
    renderer.render(scene, camera);
  };

  const syncLoop = (): void => {
    const shouldRun = !isDisposed && earth !== null && isVisible && !document.hidden;
    if (shouldRun && frameRequest === 0) {
      lastFrameTime = 0;
      quality.reset();
      frameRequest = requestAnimationFrame(renderFrame);
    } else if (!shouldRun && frameRequest !== 0) {
      cancelAnimationFrame(frameRequest);
      frameRequest = 0;
    }
  };

  const handlePointerMove = (event: PointerEvent): void => {
    pointerTarget.set(
      (event.clientX / window.innerWidth) * 2 - 1,
      1 - (event.clientY / window.innerHeight) * 2,
    );
  };

  const handlePaletteChange = (): void => {
    updatePalette({ palette, next: readPalette(container) });
    renderer.setClearColor(palette.ink);
  };

  const handleContextLost = (event: Event): void => {
    // Without this the browser never offers the context back.
    event.preventDefault();
    isVisible = false;
    syncLoop();
  };

  const handleContextRestored = (): void => {
    isVisible = true;
    syncLoop();
  };

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  const intersectionObserver = new IntersectionObserver((entries) => {
    isVisible = entries.at(-1)?.isIntersecting ?? true;
    syncLoop();
  });
  intersectionObserver.observe(container);
  document.addEventListener('visibilitychange', syncLoop);
  window.addEventListener('pointermove', handlePointerMove, { passive: true });
  window.addEventListener(PALETTE_EVENT, handlePaletteChange);
  canvas.addEventListener('webglcontextlost', handleContextLost);
  canvas.addEventListener('webglcontextrestored', handleContextRestored);
  resize();

  /**
   * Compiles every shader now, including those of objects that are hidden until later (the
   * aircraft, the clouds, the stars), so the first frame that shows them does not stall.
   */
  const warmUp = (): void => {
    const hidden: Object3D[] = [];
    scene.traverse((object) => {
      if (!object.visible) {
        hidden.push(object);
        object.visible = true;
      }
    });
    renderer.compile(scene, camera);
    renderer.initTexture(clouds.uniforms.uCloudNoise.value);
    hidden.forEach((object) => {
      object.visible = false;
    });
  };

  const startEarth = (textures: EarthTextures): void => {
    if (isDisposed) {
      disposeEarthTextures(textures);
      return;
    }
    earthTextures = textures;
    earth = createEarth({
      textures,
      palette,
      sunDirection,
      textShade,
      cloudUniforms: clouds.uniforms,
    });
    scene.add(earth.object);
    resize();
    warmUp();
    introStartSeconds = elapsedSeconds;
    canvas.style.opacity = '1';
    syncLoop();
  };

  const startCityLights = (lights: CityLight[]): void => {
    if (isDisposed) {
      return;
    }
    cityLights = createCityLights({ lights, palette, sunDirection, textShade });
    scene.add(cityLights.object);
    resize();
    warmUp();
  };

  const startStars = (catalogue: Star[]): void => {
    if (isDisposed) {
      return;
    }
    stars = createStars({ stars: catalogue, date: new Date() });
    scene.add(stars.object);
    resize();
    warmUp();
  };

  const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  loadEarthTextures({ anisotropy }).then(startEarth, onError);
  // Lights and stars are decoration; the scene is complete without them, so a failure of
  // either is not surfaced.
  loadCityLights().then(startCityLights, () => undefined);
  loadStars().then(startStars, () => undefined);

  return {
    setActiveChapter: (index) => {
      activePlace = plan.placeOfChapter[index] ?? -1;
    },
    dispose: () => {
      isDisposed = true;
      syncLoop();
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      document.removeEventListener('visibilitychange', syncLoop);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener(PALETTE_EVENT, handlePaletteChange);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      globeThrow.dispose();
      recapMarks.dispose();
      earth?.dispose();
      cityLights?.dispose();
      stars?.dispose();
      routes.dispose();
      beacons.dispose();
      clouds.dispose();
      if (earthTextures !== null) {
        disposeEarthTextures(earthTextures);
      }
      renderer.dispose();
      // Each mount creates its own canvas, so the context can be released straight away.
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
};
