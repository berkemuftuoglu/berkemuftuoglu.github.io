import {
  AdditiveBlending,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  PlaneGeometry,
  Points,
  Quaternion,
  ShaderMaterial,
  Uniform,
  Vector3,
} from 'three';
import type { Camera, Vector2 } from 'three';

import type { Star } from '@/scene/assets';
import { createRandom, getSiderealAngle, toUnitVector } from '@/scene/geo';

export interface Stars {
  object: Group;
  /** `pixelScale` is the buffer height relative to a 900px-tall reference viewport. */
  setPixelScale: (pixelScale: number) => void;
  /** `pointer` is the smoothed pointer position, each axis in -1..1. */
  update: ({
    visibility,
    pointer,
    camera,
    deltaSeconds,
    elapsedSeconds,
  }: {
    visibility: number;
    pointer: Vector2;
    camera: Camera;
    deltaSeconds: number;
    elapsedSeconds: number;
  }) => void;
  dispose: () => void;
}

interface Meteor {
  /** Seconds until the next one starts, or how long the current one has been falling. */
  wait: number;
  age: number;
  /** Start point and travel in the camera's frame, at unit distance. */
  from: Vector3;
  travel: Vector3;
}

/** Well inside the far plane and far enough out that camera travel causes no parallax. */
const SKY_RADIUS = 60;
/** Radians of sky rotation at full pointer deflection. */
const POINTER_LEAN = 0.035;
/** Radians per second; a full turn would take about an hour and a half. */
const DRIFT_RATE = 0.0012;

/** The galactic pole and centre in equatorial coordinates (J2000), in degrees. */
const GALACTIC_POLE = { rightAscension: 192.859, declination: 27.128 };
const GALACTIC_CENTRE = { rightAscension: 266.405, declination: -28.936 };
const MILKY_WAY_POINTS = 9000;
/** Standard deviation of the band about the galactic plane, in radians. */
const MILKY_WAY_THICKNESS = 0.11;
const MILKY_WAY_MAGNITUDES = { brightest: 6.4, faintest: 8.2 };

const METEOR_SECONDS = 0.75;
const METEOR_GAP_SECONDS = { shortest: 5, longest: 11 };
const METEOR_DISTANCE = 40;
const METEOR_LENGTH = 4.2;
const METEOR_WIDTH = 0.085;

const VERTEX = /* glsl */ `
  attribute float aMagnitude;
  attribute float aColour;

  uniform float uPixelScale;
  uniform float uTime;

  varying vec3 vColor;

  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(9.0 - aMagnitude * 1.2, 2.0, 10.0) * uPixelScale;

    // Magnitudes are logarithmic; this keeps Sirius bright without losing the faint dust.
    float brightness = pow(clamp(1.1 - aMagnitude * 0.125, 0.05, 1.0), 1.25) * 1.5;
    // Only the bright stars visibly twinkle; the faint ones would just shimmer as noise.
    float phase = fract(sin(dot(position.xy, vec2(12.9898, 78.233))) * 43758.5453);
    float twinkle = mix(0.36, 0.06, smoothstep(1.0, 4.5, aMagnitude));
    brightness *= 1.0 + twinkle * sin(uTime * (1.4 + phase * 2.4) + phase * 40.0);

    // B-V colour index: negative is blue-white, around 0.6 is sun-like, above 1.4 is orange.
    vec3 cool = vec3(0.72, 0.82, 1.0);
    vec3 neutral = vec3(1.0, 0.97, 0.92);
    vec3 warm = vec3(1.0, 0.76, 0.56);
    vec3 tint = aColour < 0.6
      ? mix(cool, neutral, smoothstep(-0.3, 0.6, aColour))
      : mix(neutral, warm, smoothstep(0.6, 1.7, aColour));
    vColor = tint * brightness;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform float uVisibility;

  varying vec3 vColor;

  void main() {
    float falloff = max(1.0 - length(gl_PointCoord - 0.5) * 2.0, 0.0);
    // A hard core inside a soft skirt, so the big bright stars stay sharp rather than blurry.
    float glow = falloff * falloff * 0.6 + smoothstep(0.55, 0.9, falloff) * 0.8;
    gl_FragColor = vec4(vColor * glow * uVisibility, 1.0);
    #include <colorspace_fragment>
  }
`;

const METEOR_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const METEOR_FRAGMENT = /* glsl */ `
  uniform float uLife;
  uniform float uVisibility;

  varying vec2 vUv;

  void main() {
    // The head is at u = 1; the streak grows, then burns out from the tail.
    float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
    float head = smoothstep(0.0, 1.0, vUv.x);
    float burn = sin(3.1416 * uLife);
    float intensity = across * across * head * head * head * burn * uVisibility;
    gl_FragColor = vec4(vec3(0.9, 0.95, 1.0) * intensity, 1.0);
    #include <colorspace_fragment>
  }
`;

/**
 * Faint unresolved stars along the real galactic plane, denser towards the galactic centre.
 * Decorative: the positions are drawn at random, only the band they follow is real.
 */
const buildMilkyWay = (): Star[] => {
  const random = createRandom(20_261_129);
  const toSky = ({
    rightAscension,
    declination,
  }: {
    rightAscension: number;
    declination: number;
  }): Vector3 => toUnitVector({ latitude: declination, longitude: rightAscension });
  const pole = toSky(GALACTIC_POLE);
  const centre = toSky(GALACTIC_CENTRE);
  const side = new Vector3().crossVectors(pole, centre);
  const direction = new Vector3();

  const dust: Star[] = [];
  // Rejection sampling: keep drawing until enough points have survived the density test.
  while (dust.length < MILKY_WAY_POINTS) {
    const longitude = random() * 2 * Math.PI;
    const density = 0.3 + 0.7 * Math.cos(longitude / 2) ** 2;
    // Sum of uniforms: close enough to a bell curve for a band of haze.
    const bell = random() + random() + random() - 1.5;
    const latitude = bell * 2 * MILKY_WAY_THICKNESS * (0.6 + 0.4 * density);
    const magnitude =
      MILKY_WAY_MAGNITUDES.brightest +
      (MILKY_WAY_MAGNITUDES.faintest - MILKY_WAY_MAGNITUDES.brightest) * Math.sqrt(random());
    if (random() <= density) {
      direction
        .copy(centre)
        .multiplyScalar(Math.cos(latitude) * Math.cos(longitude))
        .addScaledVector(side, Math.cos(latitude) * Math.sin(longitude))
        .addScaledVector(pole, Math.sin(latitude));
      dust.push({
        rightAscension: (Math.atan2(-direction.z, direction.x) * 180) / Math.PI,
        declination: (Math.asin(direction.y) * 180) / Math.PI,
        magnitude,
        colourIndex: 0.2 + random() * 0.7,
      });
    }
  }
  return dust;
};

/**
 * The night sky: the naked-eye stars of the Yale Bright Star Catalogue where they really stand
 * over the Earth at `date`, the haze of the Milky Way along the galactic plane, and now and
 * then a shooting star. Only shown once the camera has climbed into space.
 */
export const createStars = ({ stars, date }: { stars: readonly Star[]; date: Date }): Stars => {
  const siderealAngle = getSiderealAngle(date);
  const sky = [...stars, ...buildMilkyWay()];
  const positions = sky.flatMap((star) =>
    toUnitVector({ latitude: star.declination, longitude: star.rightAscension - siderealAngle })
      .multiplyScalar(SKY_RADIUS)
      .toArray(),
  );
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute(
    'aMagnitude',
    new Float32BufferAttribute(
      sky.map((star) => star.magnitude),
      1,
    ),
  );
  geometry.setAttribute(
    'aColour',
    new Float32BufferAttribute(
      sky.map((star) => star.colourIndex),
      1,
    ),
  );

  const visibility = new Uniform(0);
  const time = new Uniform(0);
  const pixelScale = new Uniform(1);
  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { uVisibility: visibility, uTime: time, uPixelScale: pixelScale },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const field = new Points(geometry, material);

  const meteorLife = new Uniform(0);
  const meteorGeometry = new PlaneGeometry(METEOR_LENGTH, METEOR_WIDTH);
  const meteorMaterial = new ShaderMaterial({
    vertexShader: METEOR_VERTEX,
    fragmentShader: METEOR_FRAGMENT,
    uniforms: { uLife: meteorLife, uVisibility: visibility },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const streak = new Mesh(meteorGeometry, meteorMaterial);
  streak.visible = false;
  streak.frustumCulled = false;

  const object = new Group();
  object.add(field, streak);
  object.visible = false;

  const meteor: Meteor = {
    wait: METEOR_GAP_SECONDS.shortest,
    age: -1,
    from: new Vector3(),
    travel: new Vector3(),
  };
  const roll = new Quaternion();
  const viewAxis = new Vector3(0, 0, 1);
  const offset = new Vector3();

  const startMeteor = (): void => {
    // Somewhere in the upper half of the view, falling across and slightly down.
    const heading = Math.random() < 0.5 ? -1 : 1;
    meteor.from.set((Math.random() - 0.5) * 0.7, 0.08 + Math.random() * 0.2, -1);
    meteor.travel.set(heading * (0.16 + Math.random() * 0.1), -0.05 - Math.random() * 0.07, 0);
    meteor.age = 0;
  };

  const updateMeteor = ({
    camera,
    deltaSeconds,
    isSkyOpen,
  }: {
    camera: Camera;
    deltaSeconds: number;
    isSkyOpen: boolean;
  }): void => {
    if (meteor.age < 0) {
      meteor.wait -= isSkyOpen ? deltaSeconds : 0;
      if (meteor.wait <= 0) {
        startMeteor();
      }
      return;
    }
    meteor.age += deltaSeconds;
    const life = meteor.age / METEOR_SECONDS;
    if (life >= 1) {
      meteor.age = -1;
      meteor.wait =
        METEOR_GAP_SECONDS.shortest +
        Math.random() * (METEOR_GAP_SECONDS.longest - METEOR_GAP_SECONDS.shortest);
      streak.visible = false;
      return;
    }
    // Placed in the camera's frame so it always crosses the visible sky, head leading.
    offset
      .copy(meteor.from)
      .addScaledVector(meteor.travel, life)
      .multiplyScalar(METEOR_DISTANCE)
      .applyQuaternion(camera.quaternion);
    streak.position.copy(camera.position).add(offset);
    roll.setFromAxisAngle(viewAxis, Math.atan2(meteor.travel.y, meteor.travel.x));
    streak.quaternion.copy(camera.quaternion).multiply(roll);
    meteorLife.value = life;
    streak.visible = true;
  };

  return {
    object,
    setPixelScale: (value) => {
      pixelScale.value = value;
    },
    update: ({ visibility: nextVisibility, pointer, camera, deltaSeconds, elapsedSeconds }) => {
      object.visible = nextVisibility > 0.001;
      if (!object.visible) {
        return;
      }
      // The sky wheels very slowly and leans with the pointer, so it sits behind the Earth
      // rather than on the glass.
      field.rotation.set(
        pointer.y * POINTER_LEAN,
        elapsedSeconds * DRIFT_RATE - pointer.x * POINTER_LEAN,
        0,
      );
      visibility.value = nextVisibility;
      time.value = elapsedSeconds;
      updateMeteor({ camera, deltaSeconds, isSkyOpen: nextVisibility > 0.9 });
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
      meteorGeometry.dispose();
      meteorMaterial.dispose();
    },
  };
};
