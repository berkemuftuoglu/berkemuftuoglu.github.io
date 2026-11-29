import { Vector3 } from 'three';

import type { Coordinates } from '@/content/journey';

const RADIANS_PER_DEGREE = Math.PI / 180;
const MILLISECONDS_PER_DAY = 86_400_000;
const WORLD_NORTH = new Vector3(0, 1, 0);

export const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

export const lerp = ({ from, to, t }: { from: number; to: number; t: number }): number =>
  from + (to - from) * t;

export const inverseLerp = ({
  from,
  to,
  value,
}: {
  from: number;
  to: number;
  value: number;
}): number => clamp01((value - from) / (to - from));

export const smoothstep = ({
  from,
  to,
  value,
}: {
  from: number;
  to: number;
  value: number;
}): number => {
  const t = inverseLerp({ from, to, value });
  return t * t * (3 - 2 * t);
};

export const easeInOutSine = (t: number): number => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(t));

/** Frame-rate independent exponential approach factor for `value += (target - value) * factor`. */
export const damping = ({ rate, deltaSeconds }: { rate: number; deltaSeconds: number }): number =>
  1 - Math.exp(-rate * deltaSeconds);

/** Signed shortest rotation from one bearing to another, in (-PI, PI]. */
export const shortestAngle = ({ from, to }: { from: number; to: number }): number => {
  const turn = (to - from) % (2 * Math.PI);
  if (turn > Math.PI) {
    return turn - 2 * Math.PI;
  }
  return turn <= -Math.PI ? turn + 2 * Math.PI : turn;
};

/**
 * Unit vector on a sphere whose equirectangular texture has longitude 0 in the middle, matching
 * the UV layout of three's SphereGeometry: +Y is the north pole, +X is 0°E and east runs to -Z.
 */
export const toUnitVector = ({ latitude, longitude }: Coordinates): Vector3 => {
  const lat = latitude * RADIANS_PER_DEGREE;
  const lon = longitude * RADIANS_PER_DEGREE;
  return new Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon));
};

/** Writes the local north and east tangents at a unit `point`. */
export const writeTangentFrame = ({
  point,
  north,
  east,
}: {
  point: Vector3;
  north: Vector3;
  east: Vector3;
}): void => {
  north.copy(WORLD_NORTH).addScaledVector(point, -WORLD_NORTH.dot(point)).normalize();
  east.crossVectors(north, point);
};

const scratchNorth = new Vector3();
const scratchEast = new Vector3();

/** Compass bearing (0 = north, clockwise, radians) of a tangent `direction` at a unit `point`. */
export const getBearing = ({
  point,
  direction,
}: {
  point: Vector3;
  direction: Vector3;
}): number => {
  writeTangentFrame({ point, north: scratchNorth, east: scratchEast });
  return Math.atan2(direction.dot(scratchEast), direction.dot(scratchNorth));
};

/**
 * Where the sun is directly overhead at `date`, from the NOAA low-accuracy solar equations
 * (declination and equation of time as short Fourier series; good to a fraction of a degree).
 */
export const getSubsolarPoint = (date: Date): Coordinates => {
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 1);
  const dayOfYear = (date.getTime() - startOfYear) / MILLISECONDS_PER_DAY;
  const utcHours = (date.getTime() % MILLISECONDS_PER_DAY) / 3_600_000;
  const yearAngle = ((2 * Math.PI) / 365) * dayOfYear;

  const declination =
    0.006918 -
    0.399912 * Math.cos(yearAngle) +
    0.070257 * Math.sin(yearAngle) -
    0.006758 * Math.cos(2 * yearAngle) +
    0.000907 * Math.sin(2 * yearAngle) -
    0.002697 * Math.cos(3 * yearAngle) +
    0.00148 * Math.sin(3 * yearAngle);
  const equationOfTimeMinutes =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(yearAngle) -
      0.032077 * Math.sin(yearAngle) -
      0.014615 * Math.cos(2 * yearAngle) -
      0.040849 * Math.sin(2 * yearAngle));

  const longitude = -15 * (utcHours - 12 + equationOfTimeMinutes / 60);
  return {
    latitude: declination / RADIANS_PER_DEGREE,
    longitude: ((((longitude + 180) % 360) + 360) % 360) - 180,
  };
};

/** Greenwich mean sidereal time at `date`, in degrees: the right ascension overhead at 0°E. */
export const getSiderealAngle = (date: Date): number => {
  const daysSinceJ2000 = date.getTime() / MILLISECONDS_PER_DAY - 10_957.5;
  return (((280.460_618_37 + 360.985_647_366_29 * daysSinceJ2000) % 360) + 360) % 360;
};

/**
 * A second light for the side the sun cannot reach. It sits perpendicular to the sun so it
 * rakes across the whole night hemisphere and never lights it flat.
 */
export const getMoonDirection = (sunDirection: Vector3): Vector3 =>
  new Vector3(0, 1, 0)
    .cross(sunDirection)
    .normalize()
    .multiplyScalar(0.9)
    .addScaledVector(sunDirection, -0.35)
    .normalize();

/** Small deterministic generator (mulberry32), so generated detail is the same on every visit. */
export const createRandom = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};
