import {
  AdditiveBlending,
  BackSide,
  Group,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
  Uniform,
  Vector3,
  Vector4,
} from 'three';
import type { Camera } from 'three';

import { REGION_UV } from '@/scene/assets';
import type { EarthTextures } from '@/scene/assets';
import { CLOUD_GLSL } from '@/scene/clouds';
import type { CloudUniforms } from '@/scene/clouds';
import { getMoonDirection } from '@/scene/geo';
import type { Palette } from '@/scene/palette';
import { TEXT_SHADE_GLSL } from '@/scene/text-shade';
import type { TextShade } from '@/scene/text-shade';

export interface Earth {
  object: Group;
  /** `glint` (0..1) scales the sun's reflection off open water. */
  update: ({ camera, glint }: { camera: Camera; glint: number }) => void;
  dispose: () => void;
}

const ATMOSPHERE_RADIUS = 1.04;
const SUN_DISTANCE = 40;
const SUN_SIZE = 16;

const SURFACE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorld;

  void main() {
    vUv = uv;
    vNormal = normal;
    vWorld = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SURFACE_FRAGMENT = /* glsl */ `
  uniform sampler2D uGlobeLand;
  uniform sampler2D uGlobeEast;
  uniform sampler2D uGlobeNorth;
  uniform sampler2D uRegionLand;
  uniform sampler2D uRegionEast;
  uniform sampler2D uRegionNorth;
  uniform vec4 uRegionRect;
  uniform vec3 uSunDirection;
  uniform vec3 uMoonDirection;
  uniform vec3 uOcean;
  uniform vec3 uLand;
  uniform vec3 uOceanLit;
  uniform vec3 uLandLit;
  uniform vec3 uCoast;
  uniform vec3 uLimb;
  uniform vec3 uDusk;
  uniform float uGlint;
  uniform vec3 uKeyDirection;
  ${CLOUD_GLSL}
  ${TEXT_SHADE_GLSL}

  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vWorld;

  const float RELIEF = 1.35;

  float decodeSlope(float texel) {
    return (texel * 255.0 - 128.0) / 127.0;
  }

  void main() {
    vec3 normal = normalize(vNormal);
    vec3 view = normalize(cameraPosition - vWorld);

    vec2 regionUv = (vUv - uRegionRect.xy) / uRegionRect.zw;
    vec2 margin = min(regionUv, 1.0 - regionUv);
    float inRegion = smoothstep(0.0, 0.03, min(margin.x, margin.y));
    vec2 regionSample = clamp(regionUv, 0.0, 1.0);

    float mask = mix(texture2D(uGlobeLand, vUv).r, texture2D(uRegionLand, regionSample).r, inRegion);
    vec2 slope = mix(
      vec2(decodeSlope(texture2D(uGlobeEast, vUv).r), decodeSlope(texture2D(uGlobeNorth, vUv).r)),
      vec2(
        decodeSlope(texture2D(uRegionEast, regionSample).r),
        decodeSlope(texture2D(uRegionNorth, regionSample).r)
      ),
      inRegion
    );

    // The land texture is a blurred ramp; thresholding it per pixel keeps coasts sharp at any zoom.
    float edge = max(fwidth(mask), 0.0001);
    float land = smoothstep(0.5 - edge, 0.5 + edge, mask);
    float coastline = 1.0 - smoothstep(0.3, 1.4, abs(mask - 0.5) / edge);
    float shelf = smoothstep(0.05, 0.5, mask) * (1.0 - land);

    vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), normal));
    vec3 north = cross(normal, east);
    vec3 relief = normalize(normal - RELIEF * land * (slope.x * east + slope.y * north));

    float sunHeight = dot(normal, uSunDirection);
    float day = smoothstep(-0.1, 0.28, sunHeight);
    float dusk = smoothstep(-0.16, 0.0, sunHeight) * (1.0 - smoothstep(0.0, 0.22, sunHeight));

    // Ground texture: the same tiling noise as the clouds, read much finer, mottles the land so
    // it does not turn to flat paint when the camera is low.
    float grain = texture2D(uCloudNoise, vUv * vec2(96.0, 48.0)).r - 0.5;

    // Night: moonlight only models the relief, it never lifts flat ground.
    float moonRelief = dot(relief, uMoonDirection) - dot(normal, uMoonDirection);
    vec3 nightColor = mix(uOcean + uCoast * shelf * 0.16, uLand * (1.0 + 0.35 * grain), land);
    nightColor += uCoast * land * (max(moonRelief, 0.0) * 0.55 - max(-moonRelief, 0.0) * 0.12);

    float sunLight = max(dot(relief, uSunDirection), 0.0);
    // The raking moon term is reused by day so relief still reads when the sun is overhead.
    vec3 dayColor =
      mix(uOceanLit, uLandLit * (1.0 + 0.5 * grain), land) *
      (0.3 + 0.8 * sunLight) *
      (1.0 + land * moonRelief * 2.0);
    // The clouds' shadow, found a little way towards the sun from here.
    vec3 towardsSun = normalize(normal + (uSunDirection - normal * sunHeight) * 0.006);
    dayColor *= 1.0 - 0.42 * cloudCover(towardsSun);
    vec3 halfVector = normalize(uSunDirection + view);
    // The sun's reflection off open water, kept tight and warm so it reads as light, not haze.
    float glint = pow(max(dot(normal, halfVector), 0.0), 420.0) * (1.0 - land);
    dayColor += vec3(1.0, 0.82, 0.6) * glint * 0.3 * uGlint;

    // A soft key light fixed to the camera, from the upper right: it rounds the sunlit globe so
    // a fully lit hemisphere still reads as a ball, and keeps the text side the darker one.
    dayColor *= 0.78 + 0.42 * dot(normal, uKeyDirection);

    vec3 color = mix(nightColor, dayColor, day);
    // First and last light warm the land a little.
    // A flat wash: tinting only the sun-facing slopes drew red streaks across the relief.
    color += uDusk * dusk * land * 0.012;
    color = mix(color, uCoast, coastline * mix(0.55, 0.2, day));

    float fresnel = pow(1.0 - max(dot(normal, view), 0.0), 3.2);
    // Aerial perspective: by day distant ground washes out into the air before the limb glows.
    color = mix(color, uLimb * 0.42, fresnel * 0.55 * day);
    color += uLimb * (0.07 + 0.42 * day) * fresnel;

    color *= surfaceShade();

    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

const ATMOSPHERE_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vWorld;

  void main() {
    vNormal = normal;
    vWorld = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ATMOSPHERE_FRAGMENT = /* glsl */ `
  uniform vec3 uSunDirection;
  uniform vec3 uLimb;
  uniform float uRimDepth;

  varying vec3 vNormal;
  varying vec3 vWorld;

  void main() {
    vec3 normal = normalize(vNormal);
    vec3 view = normalize(cameraPosition - vWorld);
    // Seen from outside, the shell's back faces run from 0 at its silhouette to uRimDepth
    // where the globe's limb cuts them off, so this ramps the glow up towards the surface.
    float depth = clamp(-dot(normal, view) / uRimDepth, 0.0, 1.0);
    float glow = depth * depth * depth;

    float sunHeight = dot(normal, uSunDirection);
    float day = smoothstep(-0.2, 0.35, sunHeight);
    // Blue only: warming the rim at the terminator turns the halo pink against the cool limb.
    vec3 color = uLimb * (0.1 + 0.6 * day);

    gl_FragColor = vec4(color * glow, 1.0);
    #include <colorspace_fragment>
  }
`;

const SUN_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SUN_FRAGMENT = /* glsl */ `
  uniform vec3 uDusk;
  ${TEXT_SHADE_GLSL}

  varying vec2 vUv;

  void main() {
    float radius = length(vUv - 0.5) * 2.0;
    float disc = smoothstep(0.05, 0.03, radius);
    float halo = pow(max(1.0 - radius, 0.0), 9.0);
    vec3 color = vec3(1.0, 0.96, 0.9) * disc + mix(uDusk, vec3(1.0), 0.7) * halo * 0.45;
    // Dimmed like the other bright accents, so the disc never rises behind the page's text.
    gl_FragColor = vec4(color * accentShade(), 1.0);
    #include <colorspace_fragment>
  }
`;

/**
 * The solid Earth: a relief-shaded surface lit by the real sun, an atmosphere shell that glows
 * at the limb, and the sun itself, which the globe occludes so it can rise over the horizon.
 */
export const createEarth = ({
  textures,
  palette,
  sunDirection,
  textShade,
  cloudUniforms,
}: {
  textures: EarthTextures;
  palette: Palette;
  sunDirection: Vector3;
  textShade: TextShade;
  cloudUniforms: CloudUniforms;
}): Earth => {
  const moonDirection = getMoonDirection(sunDirection);
  const glint = new Uniform(1);
  const keyDirection = new Vector3(0, 1, 0);
  const sun = new Uniform(sunDirection);

  const surfaceGeometry = new SphereGeometry(1, 256, 128);
  const surfaceMaterial = new ShaderMaterial({
    vertexShader: SURFACE_VERTEX,
    fragmentShader: SURFACE_FRAGMENT,
    uniforms: {
      uGlobeLand: new Uniform(textures.globe.land),
      uGlobeEast: new Uniform(textures.globe.slopeEast),
      uGlobeNorth: new Uniform(textures.globe.slopeNorth),
      uRegionLand: new Uniform(textures.region.land),
      uRegionEast: new Uniform(textures.region.slopeEast),
      uRegionNorth: new Uniform(textures.region.slopeNorth),
      uRegionRect: new Uniform(
        new Vector4(REGION_UV.u, REGION_UV.v, REGION_UV.width, REGION_UV.height),
      ),
      uSunDirection: sun,
      uMoonDirection: new Uniform(moonDirection),
      uOcean: new Uniform(palette.ocean),
      uLand: new Uniform(palette.land),
      uOceanLit: new Uniform(palette.oceanLit),
      uLandLit: new Uniform(palette.landLit),
      uCoast: new Uniform(palette.coast),
      uLimb: new Uniform(palette.limb),
      uDusk: new Uniform(palette.dusk),
      uGlint: glint,
      uKeyDirection: new Uniform(keyDirection),
      ...cloudUniforms,
      ...textShade.uniforms,
    },
  });
  const surface = new Mesh(surfaceGeometry, surfaceMaterial);

  const atmosphereGeometry = new SphereGeometry(ATMOSPHERE_RADIUS, 96, 48);
  const atmosphereMaterial = new ShaderMaterial({
    vertexShader: ATMOSPHERE_VERTEX,
    fragmentShader: ATMOSPHERE_FRAGMENT,
    uniforms: {
      uSunDirection: sun,
      uLimb: new Uniform(palette.limb),
      uRimDepth: new Uniform(Math.sqrt(1 - 1 / (ATMOSPHERE_RADIUS * ATMOSPHERE_RADIUS))),
    },
    side: BackSide,
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const atmosphere = new Mesh(atmosphereGeometry, atmosphereMaterial);
  atmosphere.renderOrder = 1;

  const sunGeometry = new PlaneGeometry(SUN_SIZE, SUN_SIZE);
  const sunMaterial = new ShaderMaterial({
    vertexShader: SUN_VERTEX,
    fragmentShader: SUN_FRAGMENT,
    uniforms: { uDusk: new Uniform(palette.dusk), ...textShade.uniforms },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const sunDisc = new Mesh(sunGeometry, sunMaterial);
  sunDisc.position.copy(sunDirection).multiplyScalar(SUN_DISTANCE);
  sunDisc.renderOrder = 2;

  const object = new Group();
  object.add(surface, atmosphere, sunDisc);

  return {
    object,
    update: ({ camera, glint: nextGlint }) => {
      glint.value = nextGlint;
      keyDirection.set(0.55, 0.5, 0.67).normalize().applyQuaternion(camera.quaternion);
      sunDisc.quaternion.copy(camera.quaternion);
    },
    dispose: () => {
      surfaceGeometry.dispose();
      surfaceMaterial.dispose();
      atmosphereGeometry.dispose();
      atmosphereMaterial.dispose();
      sunGeometry.dispose();
      sunMaterial.dispose();
    },
  };
};
