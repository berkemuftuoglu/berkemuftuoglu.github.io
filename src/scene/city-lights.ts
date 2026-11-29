import {
  AdditiveBlending,
  BufferGeometry,
  Float32BufferAttribute,
  Points,
  ShaderMaterial,
  Uniform,
} from 'three';
import type { Vector3 } from 'three';

import type { CityLight } from '@/scene/assets';
import { toUnitVector } from '@/scene/geo';
import type { Palette } from '@/scene/palette';
import { TEXT_SHADE_GLSL } from '@/scene/text-shade';
import type { TextShade } from '@/scene/text-shade';

export interface CityLights {
  object: Points;
  /** `pixelsPerRadian` is the buffer height divided by the vertical field of view. */
  setPixelsPerRadian: (pixelsPerRadian: number) => void;
  dispose: () => void;
}

/** Just above the surface so the lights are never depth-fought away. */
const ALTITUDE = 1.0012;
/** Angular size of the brightest light as seen from one earth radius away, in radians. */
const BASE_SIZE = 0.003;

const VERTEX = /* glsl */ `
  attribute float aWeight;

  uniform vec3 uSunDirection;
  uniform float uPixelsPerRadian;

  varying float vBrightness;

  void main() {
    vec3 normal = normalize(position);
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewPosition;

    float size = aWeight * ${BASE_SIZE.toFixed(4)} * uPixelsPerRadian / -viewPosition.z;
    gl_PointSize = clamp(size, 1.5, 14.0);

    float night = smoothstep(0.1, -0.14, dot(normal, uSunDirection));
    float facing = smoothstep(0.02, 0.22, dot(normal, normalize(cameraPosition - position)));
    // A light smaller than the minimum point size dims instead of flickering between pixels.
    float coverage = min(1.0, size / 1.5);
    vBrightness = night * facing * coverage * (0.35 + 0.65 * aWeight);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  ${TEXT_SHADE_GLSL}

  varying float vBrightness;

  void main() {
    float radius = length(gl_PointCoord - 0.5) * 2.0;
    float falloff = max(1.0 - radius, 0.0);
    gl_FragColor = vec4(uColor * falloff * falloff * vBrightness * accentShade(), 1.0);
    #include <colorspace_fragment>
  }
`;

/** Real cities as points of light that only burn on the night side of the terminator. */
export const createCityLights = ({
  lights,
  palette,
  sunDirection,
  textShade,
}: {
  lights: readonly CityLight[];
  palette: Palette;
  sunDirection: Vector3;
  textShade: TextShade;
}): CityLights => {
  const positions = lights.flatMap((light) =>
    toUnitVector(light).multiplyScalar(ALTITUDE).toArray(),
  );
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute(
    'aWeight',
    new Float32BufferAttribute(
      lights.map((light) => light.weight),
      1,
    ),
  );

  const pixelsPerRadian = new Uniform(1000);
  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uSunDirection: new Uniform(sunDirection),
      uPixelsPerRadian: pixelsPerRadian,
      uColor: new Uniform(palette.cityLight),
      ...textShade.uniforms,
    },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });

  const object = new Points(geometry, material);
  object.renderOrder = 3;

  return {
    object,
    setPixelsPerRadian: (value) => {
      pixelsPerRadian.value = value;
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
};
