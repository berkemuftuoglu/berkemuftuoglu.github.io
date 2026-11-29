import {
  DataTexture,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  RedFormat,
  RepeatWrapping,
  ShaderMaterial,
  SphereGeometry,
  Uniform,
  UnsignedByteType,
} from 'three';
import type { Vector3 } from 'three';

import { createRandom } from '@/scene/geo';
import type { Palette } from '@/scene/palette';
import { TEXT_SHADE_GLSL } from '@/scene/text-shade';
import type { TextShade } from '@/scene/text-shade';

/** What the surface shader needs to drop the clouds' shadows on the ground. */
export interface CloudUniforms {
  uCloudNoise: Uniform<DataTexture>;
  uCloudDrift: Uniform<number>;
  uCloudAmount: Uniform<number>;
}

export interface Clouds {
  object: Mesh;
  uniforms: CloudUniforms;
  /** `amount` is 0..1: how much of the layer is shown. */
  update: ({ amount, elapsedSeconds }: { amount: number; elapsedSeconds: number }) => void;
  dispose: () => void;
}

/** Above the terrain and the city lights, below any cruising aircraft. */
const CLOUD_RADIUS = 1.0065;
const NOISE_SIZE = 256;
const NOISE_OCTAVES = 5;
/** Texture units per second; slow enough that the layer is only seen to move over a long look. */
const DRIFT_RATE = 0.0009;

/**
 * GLSL shared with the surface shader: how thick the cloud is over a point on the unit sphere.
 * Two flat projections of one tiling noise texture, which avoids any seam or pole pinch over
 * the latitudes the journey crosses and costs two texture reads.
 */
export const CLOUD_GLSL = /* glsl */ `
  uniform sampler2D uCloudNoise;
  uniform float uCloudDrift;
  uniform float uCloudAmount;

  float cloudCover(vec3 point) {
    float broad = texture2D(uCloudNoise, point.xz * 3.1 + vec2(uCloudDrift, point.y * 0.9)).r;
    float fine = texture2D(uCloudNoise, point.zy * 8.7 - vec2(uCloudDrift * 1.6, point.x)).r;
    float density = broad * 0.58 + fine * 0.42;
    return smoothstep(0.5, 0.66, density) * uCloudAmount;
  }
`;

const VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vWorld;

  void main() {
    vNormal = normal;
    vWorld = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  ${CLOUD_GLSL}
  ${TEXT_SHADE_GLSL}

  uniform vec3 uSunDirection;
  uniform vec3 uNight;
  uniform vec3 uLimb;

  varying vec3 vNormal;
  varying vec3 vWorld;

  void main() {
    vec3 normal = normalize(vNormal);
    vec3 view = normalize(cameraPosition - vWorld);
    float cover = cloudCover(normal);

    float sunHeight = dot(normal, uSunDirection);
    float day = smoothstep(-0.1, 0.28, sunHeight);
    // Sunlit tops by day; by night only a slate veil, a shade lighter than the land under it.
    vec3 lit = vec3(0.86, 0.88, 0.92) * (0.35 + 0.65 * max(sunHeight, 0.0));
    vec3 color = mix(uNight * 1.9 + uLimb * 0.03, lit, day);

    // Edge-on, a thin layer piles up: it thickens towards the horizon, as real haze does.
    float grazing = 1.0 - abs(dot(normal, view));
    float alpha = cover * mix(0.5, 0.8, grazing * grazing) * mix(0.55, 0.85, day);
    gl_FragColor = vec4(color * surfaceShade(), alpha);
    #include <colorspace_fragment>
  }
`;

/** One octave of value noise that wraps at the texture edge, so the texture tiles. */
const sampleLattice = ({
  lattice,
  period,
  x,
  y,
}: {
  lattice: Float32Array;
  period: number;
  x: number;
  y: number;
}): number => {
  const cellX = Math.floor(x);
  const cellY = Math.floor(y);
  const fadeX = (x - cellX) ** 2 * (3 - 2 * (x - cellX));
  const fadeY = (y - cellY) ** 2 * (3 - 2 * (y - cellY));
  const read = ({ column, row }: { column: number; row: number }): number =>
    lattice[(row % period) * period + (column % period)] ?? 0;
  const top =
    read({ column: cellX, row: cellY }) * (1 - fadeX) +
    read({ column: cellX + 1, row: cellY }) * fadeX;
  const bottom =
    read({ column: cellX, row: cellY + 1 }) * (1 - fadeX) +
    read({ column: cellX + 1, row: cellY + 1 }) * fadeX;
  return top * (1 - fadeY) + bottom * fadeY;
};

/** A tiling fractal noise texture, built once on the CPU: no image file, nothing to license. */
const buildNoiseTexture = (): DataTexture => {
  const random = createRandom(20_261_130);
  const data = new Uint8Array(NOISE_SIZE * NOISE_SIZE);
  const octaves = Array.from({ length: NOISE_OCTAVES }, (_unused, octave) => {
    const period = 4 * 2 ** octave;
    return {
      period,
      weight: 0.5 ** octave,
      lattice: Float32Array.from({ length: period * period }, () => random()),
    };
  });
  const totalWeight = octaves.reduce((sum, octave) => sum + octave.weight, 0);

  // Index loops: every texel is written once, row by row.
  for (let row = 0; row < NOISE_SIZE; row += 1) {
    for (let column = 0; column < NOISE_SIZE; column += 1) {
      const value = octaves.reduce(
        (sum, { period, weight, lattice }) =>
          sum +
          weight *
            sampleLattice({
              lattice,
              period,
              x: (column / NOISE_SIZE) * period,
              y: (row / NOISE_SIZE) * period,
            }),
        0,
      );
      data[row * NOISE_SIZE + column] = Math.round((value / totalWeight) * 255);
    }
  }

  const texture = new DataTexture(data, NOISE_SIZE, NOISE_SIZE, RedFormat, UnsignedByteType);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
};

/**
 * A thin, slowly drifting layer of broken cloud between the ground and the aircraft. The
 * surface shader reads the same noise to lay the layer's shadow on the land and sea below.
 */
export const createClouds = ({
  palette,
  sunDirection,
  textShade,
}: {
  palette: Palette;
  sunDirection: Vector3;
  textShade: TextShade;
}): Clouds => {
  const noise = buildNoiseTexture();
  const uniforms: CloudUniforms = {
    uCloudNoise: new Uniform(noise),
    uCloudDrift: new Uniform(0),
    uCloudAmount: new Uniform(0),
  };

  const geometry = new SphereGeometry(CLOUD_RADIUS, 128, 64);
  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      ...uniforms,
      ...textShade.uniforms,
      uSunDirection: new Uniform(sunDirection),
      uNight: new Uniform(palette.land),
      uLimb: new Uniform(palette.limb),
    },
    // The camera dips under the layer on take-off and landing, so both faces are drawn.
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
  });
  const object = new Mesh(geometry, material);
  // Over the surface, under the atmosphere's glow.
  object.renderOrder = 0.5;

  return {
    object,
    uniforms,
    update: ({ amount, elapsedSeconds }) => {
      object.visible = amount > 0.001;
      uniforms.uCloudAmount.value = amount;
      uniforms.uCloudDrift.value = elapsedSeconds * DRIFT_RATE;
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
      noise.dispose();
    },
  };
};
