import { Uniform, Vector2, Vector4 } from 'three';

/**
 * The page sets its text over the canvas, so everything drawn there is dimmed: the surface a
 * little, the bright accents (routes, beacons, city lights) a lot. Shared by every material.
 */
export interface TextShade {
  uniforms: {
    uSurfaceShade: Uniform<Vector4>;
    uAccentShade: Uniform<Vector4>;
    uNameShade: Uniform<number>;
    uShadeStrength: Uniform<number>;
    uInverseBufferSize: Uniform<Vector2>;
  };
  /** `axis` is the screen direction (x right, y up) pointing away from the text. */
  setAxis: (axis: Vector2) => void;
  /** 0..1: how strongly routes and contrails are dimmed along the bottom, where the city name is set in flight. */
  setNameWeight: (weight: number) => void;
  /** 0 switches the text-side dimming off, for views where the page sets no column of text. */
  setStrength: (strength: number) => void;
  setBufferSize: ({ width, height }: { width: number; height: number }) => void;
}

/** Fractions of the viewport along the axis: fully dimmed before `start`, untouched after `end`. */
const SURFACE_RANGE = { start: 0.16, end: 0.58 };
const ACCENT_RANGE = { start: 0.38, end: 0.62 };

/**
 * GLSL for fragment shaders: `surfaceShade()`, `accentShade()` and `wakeShade()` each return a
 * brightness factor for the current fragment.
 */
export const TEXT_SHADE_GLSL = /* glsl */ `
  uniform vec4 uSurfaceShade;
  uniform vec4 uAccentShade;
  uniform float uNameShade;
  uniform float uShadeStrength;
  uniform vec2 uInverseBufferSize;

  // During a flight the flag line and the giant city name fill the frame below this height
  // (measured up from the bottom edge); accents are gone by here and whole a little above it.
  const float NAME_TOP = 0.44;

  float shadeAlong(vec4 shade, float dimmed) {
    float along = dot(gl_FragCoord.xy * uInverseBufferSize, shade.xy);
    return mix(mix(1.0, dimmed, uShadeStrength), 1.0, smoothstep(shade.z, shade.w, along));
  }

  float surfaceShade() {
    return shadeAlong(uSurfaceShade, 0.42);
  }

  float accentShade() {
    return shadeAlong(uAccentShade, 0.05);
  }

  // For the lines an aircraft leaves behind it, which would otherwise run through the city name.
  float wakeShade() {
    float height = gl_FragCoord.y * uInverseBufferSize.y;
    float underName = mix(1.0, smoothstep(NAME_TOP, NAME_TOP + 0.09, height), uNameShade);
    return accentShade() * underName;
  }
`;

export const createTextShade = (): TextShade => {
  const surface = new Uniform(new Vector4(1, 0, SURFACE_RANGE.start, SURFACE_RANGE.end));
  const accent = new Uniform(new Vector4(1, 0, ACCENT_RANGE.start, ACCENT_RANGE.end));
  const inverseBufferSize = new Uniform(new Vector2(1, 1));
  const nameShade = new Uniform(0);
  const shadeStrength = new Uniform(1);
  return {
    uniforms: {
      uSurfaceShade: surface,
      uAccentShade: accent,
      uNameShade: nameShade,
      uShadeStrength: shadeStrength,
      uInverseBufferSize: inverseBufferSize,
    },
    setAxis: (axis) => {
      surface.value.set(axis.x, axis.y, SURFACE_RANGE.start, SURFACE_RANGE.end);
      accent.value.set(axis.x, axis.y, ACCENT_RANGE.start, ACCENT_RANGE.end);
    },
    setStrength: (strength) => {
      shadeStrength.value = strength;
    },
    setNameWeight: (weight) => {
      nameShade.value = weight;
    },
    setBufferSize: ({ width, height }) => {
      inverseBufferSize.value.set(1 / width, 1 / height);
    },
  };
};
