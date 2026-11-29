import {
  AdditiveBlending,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Uniform,
  Vector3,
} from 'three';
import type { BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { damping } from '@/scene/geo';
import type { Palette } from '@/scene/palette';
import { TEXT_SHADE_GLSL } from '@/scene/text-shade';
import type { TextShade } from '@/scene/text-shade';

export interface Beacons {
  object: Mesh;
  /** Eases the highlight towards `activePlace` (an index into the places, or -1 for none). */
  update: ({
    activePlace,
    everyPlace,
    level,
    pulses,
    shown,
    deltaSeconds,
    elapsedSeconds,
  }: {
    activePlace: number;
    /** 0..1: lights every city at once, for the map of the whole journey. */
    everyPlace: number;
    /** Overall brightness, 0..1: turned down while the camera flies close past a pillar. */
    level: number;
    /** Per place, 0..1: the radius of the take-off or landing ring; 0 and 1 both mean none. */
    pulses: readonly number[];
    /** Per place, 0..1: 0 hides that city's beacon, for when an aircraft is standing in it. */
    shown: readonly number[];
    deltaSeconds: number;
    elapsedSeconds: number;
  }) => void;
  dispose: () => void;
}

type BeaconPart = 'column' | 'pad';

const COLUMN_HEIGHT = 0.07;
const COLUMN_RADIUS = 0.0011;
const PAD_SIZE = 0.085;
const PAD_ALTITUDE = 1.002;
const HIGHLIGHT_RATE = 3;
const PART_ID: Record<BeaconPart, number> = { column: 0, pad: 1 };
const LOCAL_UP = new Vector3(0, 1, 0);

const VERTEX = /* glsl */ `
  attribute float aPlace;
  attribute float aPart;

  uniform float uHighlight[PLACE_COUNT];
  uniform float uPulse[PLACE_COUNT];
  uniform float uShow[PLACE_COUNT];

  varying vec2 vUv;
  varying float vPart;
  varying float vHighlight;
  varying float vPulse;
  varying float vShow;

  void main() {
    vPulse = uPulse[int(aPlace)];
    vShow = uShow[int(aPlace)];
    vUv = uv;
    vPart = aPart;
    vHighlight = uHighlight[int(aPlace)];
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 uResting;
  uniform vec3 uActive;
  uniform float uTime;
  uniform float uLevel;
  ${TEXT_SHADE_GLSL}

  varying vec2 vUv;
  varying float vPart;
  varying float vHighlight;
  varying float vPulse;
  varying float vShow;

  void main() {
    vec3 color = mix(uResting, uActive, vHighlight);
    float intensity;
    if (vPart < 0.5) {
      // Column: a shaft of light that thins out with height.
      float fade = 1.0 - vUv.y;
      intensity = fade * fade * (0.25 + 0.75 * vHighlight) * (1.0 + sin(vPulse * 3.1416));
    } else {
      // Pad: a core dot and one ring that keeps expanding from it.
      float radius = length(vUv - 0.5) * 2.0;
      float phase = fract(uTime * 0.3);
      float ring = (1.0 - smoothstep(0.0, 0.05, abs(radius - phase))) * (1.0 - phase);
      float core = 1.0 - smoothstep(0.03, 0.09, radius);
      float haze = pow(max(1.0 - radius, 0.0), 3.0) * 0.25;
      // Take-off and landing: one ring that leaves the pad with the aircraft or closes on it.
      float runway = (1.0 - smoothstep(0.0, 0.022, abs(radius - vPulse))) * sin(vPulse * 3.1416);
      intensity = core * (0.5 + 0.5 * vHighlight) + (ring * 0.7 + haze) * vHighlight + runway * 0.8;
    }
    gl_FragColor = vec4(color * intensity * uLevel * vShow * accentShade(), 1.0);
    #include <colorspace_fragment>
  }
`;

const tagGeometry = ({
  geometry,
  place,
  part,
}: {
  geometry: BufferGeometry;
  place: number;
  part: BeaconPart;
}): BufferGeometry => {
  const count = geometry.getAttribute('position').count;
  geometry.setAttribute(
    'aPlace',
    new Float32BufferAttribute(new Array<number>(count).fill(place), 1),
  );
  geometry.setAttribute(
    'aPart',
    new Float32BufferAttribute(new Array<number>(count).fill(PART_ID[part]), 1),
  );
  return geometry;
};

const buildBeaconGeometry = ({
  place,
  index,
}: {
  place: Vector3;
  index: number;
}): BufferGeometry[] => {
  const upright = new Quaternion().setFromUnitVectors(LOCAL_UP, place);

  const column = new CylinderGeometry(
    COLUMN_RADIUS * 0.3,
    COLUMN_RADIUS,
    COLUMN_HEIGHT,
    8,
    1,
    true,
  );
  column.translate(0, COLUMN_HEIGHT / 2, 0);
  column.applyQuaternion(upright);
  column.translate(place.x, place.y, place.z);

  const pad = new PlaneGeometry(PAD_SIZE, PAD_SIZE);
  pad.rotateX(-Math.PI / 2);
  pad.applyQuaternion(upright);
  pad.translate(place.x * PAD_ALTITUDE, place.y * PAD_ALTITUDE, place.z * PAD_ALTITUDE);

  return [
    tagGeometry({ geometry: column, place: index, part: 'column' }),
    tagGeometry({ geometry: pad, place: index, part: 'pad' }),
  ];
};

/** A light shaft and ground pulse at every city of the story, all in one draw call. */
export const createBeacons = ({
  places,
  palette,
  textShade,
}: {
  places: readonly Vector3[];
  palette: Palette;
  textShade: TextShade;
}): Beacons => {
  const parts = places.flatMap((place, index) => buildBeaconGeometry({ place, index }));
  const geometry = mergeGeometries(parts);
  parts.forEach((part) => {
    part.dispose();
  });

  const highlight = new Uniform(places.map(() => 0));
  const time = new Uniform(0);
  const levelUniform = new Uniform(1);
  const pulse = new Uniform(places.map(() => 0));
  const show = new Uniform(places.map(() => 1));
  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    defines: { PLACE_COUNT: Math.max(1, places.length) },
    uniforms: {
      uHighlight: highlight,
      uPulse: pulse,
      uShow: show,
      uTime: time,
      uLevel: levelUniform,
      uResting: new Uniform(palette.cityLight),
      uActive: new Uniform(palette.beacon),
      ...textShade.uniforms,
    },
    side: DoubleSide,
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });

  const object = new Mesh(geometry, material);
  object.renderOrder = 4;

  return {
    object,
    update: ({ activePlace, everyPlace, level, pulses, shown, deltaSeconds, elapsedSeconds }) => {
      time.value = elapsedSeconds;
      levelUniform.value = level;
      pulses.forEach((value, index) => {
        pulse.value[index] = value;
      });
      shown.forEach((value, index) => {
        show.value[index] = value;
      });
      const factor = damping({ rate: HIGHLIGHT_RATE, deltaSeconds });
      highlight.value.forEach((value, index) => {
        const target = Math.max(index === activePlace ? 1 : 0, everyPlace);
        highlight.value[index] = value + (target - value) * factor;
      });
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
};
