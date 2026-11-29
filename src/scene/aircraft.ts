import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  Uniform,
  Vector3,
} from 'three';

import {
  AIRCRAFT,
  PART,
  buildAirframeGeometry,
  buildContrailGeometry,
  buildGearGeometry,
} from '@/scene/aircraft-model';
import { getMoonDirection, smoothstep } from '@/scene/geo';
import type { Palette } from '@/scene/palette';
import { TEXT_SHADE_GLSL } from '@/scene/text-shade';
import type { TextShade } from '@/scene/text-shade';

export interface Aircraft {
  object: Group;
  /** `pixelsPerRadian` is the buffer height divided by the vertical field of view. */
  setPixelsPerRadian: (pixelsPerRadian: number) => void;
  /** `position` is in world space; `forward` and `up` are unit vectors before any roll. */
  update: ({
    position,
    forward,
    up,
    bank,
    altitude,
    cruise,
    scale,
    presence,
    elapsedSeconds,
  }: {
    position: Vector3;
    forward: Vector3;
    up: Vector3;
    /** Roll into the turn, radians; positive lowers the port (left) wing. */
    bank: number;
    /** Height above the ground in earth radii; sets how far the shadow falls from the hull. */
    altitude: number;
    /** 0 on the ground to 1 at cruising height; the contrails only form up there. */
    cruise: number;
    /** Enlarges the aircraft, its lights and its shadow so it still reads from the wide view. */
    scale: number;
    presence: number;
    elapsedSeconds: number;
  }) => void;
  dispose: () => void;
}

/** Nose to tail, in earth radii. Far larger than life so it reads from a chase camera. */
const LENGTH = 0.024;
const CONTRAIL_LENGTH = 3.4;
const SHADOW_SIZE = LENGTH * 1.7;
const SHADOW_ALTITUDE = 1.0009;
/** The shadow never strays further than this many altitudes, however low the light is. */
const MAX_SHADOW_REACH = 1.5;
const MIN_LIGHT_HEIGHT = 0.08;
/** Angular size of a navigation light's glow, in hull lengths. */
const LIGHT_SIZE = 0.06;
/** Fractions of cruising height between which the flaps and slats retract. */
const FLAPS_UP_FROM = 0.2;
const FLAPS_UP_BY = 0.65;
/** How far the wingtip rises at cruise, in hull lengths. */
const WING_FLEX = 0.028;
const POOL_SIZE = LENGTH * 1.8;
/** Height above the ground, in earth radii, by which the landing lights no longer reach it. */
const POOL_CEILING = 0.012;
/** Fractions of cruising height between which the undercarriage retracts. */
const GEAR_UP_FROM = 0.1;
const GEAR_UP_BY = 0.4;
const PORT_RED = new Color('#ff3b30');
const STARBOARD_GREEN = new Color('#3dff8a');
const WHITE = new Color('#ffffff');

/** Numbers from the model that the painted detail is laid out against (see aircraft-model.ts). */
const MODEL_GLSL = /* glsl */ `
  const vec2 ENGINE_AXIS = vec2(${AIRCRAFT.engine.x.toFixed(4)}, ${AIRCRAFT.engine.y.toFixed(4)});
  const float PART_WING = ${PART.wing.toFixed(1)};
  const float PART_FIN = ${PART.fin.toFixed(1)};
  const float PART_NACELLE = ${PART.nacelle.toFixed(1)};
  const float PART_FAIRING = ${PART.fairing.toFixed(1)};
  const float PART_STRUT = ${PART.strut.toFixed(1)};
  const float WING_FLEX = ${WING_FLEX.toFixed(3)};
  const vec3 BEACON_TOP = vec3(0.0, ${AIRCRAFT.beacon.top.toFixed(3)}, ${AIRCRAFT.beacon.z.toFixed(3)});
  const vec3 BEACON_BOTTOM = vec3(0.0, ${AIRCRAFT.beacon.bottom.toFixed(3)}, ${AIRCRAFT.beacon.z.toFixed(3)});
`;

const HULL_VERTEX = /* glsl */ `
  ${MODEL_GLSL}

  attribute float aPart;
  attribute vec2 aInfo;

  uniform float uFlaps;
  uniform float uFlex;

  varying vec3 vNormal;
  varying vec3 vWorld;
  varying vec3 vModel;
  varying float vPart;
  varying vec2 vInfo;

  void main() {
    vec3 shaped = position;
    if (abs(aPart - PART_WING) < 0.5) {
      float span = aInfo.x;
      float chord = aInfo.y;
      // High-lift devices: the flaps slide back and droop, the slats creep forward and down.
      float flap = smoothstep(0.72, 1.0, chord) * step(0.1, span) * step(span, 0.8);
      float slat = (1.0 - smoothstep(0.0, 0.11, chord)) * step(0.12, span) * step(span, 0.92);
      shaped.y -= uFlaps * (flap * 0.03 + slat * 0.007);
      shaped.z += uFlaps * (slat * 0.008 - flap * 0.012);
      // The wing bends upward under load, most at the tip.
      shaped.y += uFlex * span * span * WING_FLEX;
    }
    vec4 world = modelMatrix * vec4(shaped, 1.0);
    vWorld = world.xyz;
    vModel = position;
    vPart = aPart;
    vInfo = aInfo;
    // The model matrix only rotates and scales uniformly, so it can carry normals as it is.
    vNormal = mat3(modelMatrix) * normal;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const HULL_FRAGMENT = /* glsl */ `
  ${MODEL_GLSL}

  uniform vec3 uSunDirection;
  uniform vec3 uBody;
  uniform float uTime;

  varying vec3 vNormal;
  varying vec3 vWorld;
  varying vec3 vModel;
  varying float vPart;
  varying vec2 vInfo;

  // 1 inside the band of half-width "halfWidth" around "centre", with a soft edge.
  float band(float value, float centre, float halfWidth, float softness) {
    return 1.0 - smoothstep(halfWidth, halfWidth + softness, abs(value - centre));
  }

  // Paint for the hull: returns how dark the surface is at this point, 0..1.
  float fuselagePaint(out float gloss) {
    float radius = max(vInfo.y, 0.0001);
    float height = (vModel.y - vInfo.x) / radius;
    float across = abs(vModel.x) / radius;
    float station = vModel.z;
    gloss = 0.0;

    // Four doors a side: a thin outline, and a gap in the window row.
    float nearestDoor = min(
      min(abs(station - 0.385), abs(station - 0.2)),
      min(abs(station + 0.05), abs(station + 0.29))
    );
    float doorBody = step(nearestDoor, 0.0085) * step(-0.38, height) * step(height, 0.5);
    float doorInside = step(nearestDoor, 0.0068) * step(-0.33, height) * step(height, 0.45);
    float doors = (doorBody - doorInside) * step(0.5, across);

    float cabin = step(-0.315, station) * step(station, 0.378);
    float windowCell = fract(station * 88.0);
    float windows =
      cabin * band(height, 0.2, 0.045, 0.02) * band(windowCell, 0.5, 0.2, 0.08) * (1.0 - doorBody);

    // Windscreen: six panes wrapped round the nose, split by a centre post and two side posts.
    float windscreen =
      band(station, 0.449, 0.019, 0.004) *
      band(height, 0.47, 0.25, 0.04) *
      step(0.05, across) *
      (1.0 - band(across, 0.5, 0.025, 0.01)) *
      (1.0 - band(across, 0.8, 0.02, 0.01));
    gloss = windscreen * 3.0 + windows * 1.5;

    // Skin joints every few frames, a seam along the belly fairing, and grime: darker
    // towards the belly with faint streaks running aft.
    float joints = band(fract(station * 17.0), 0.5, 0.01, 0.01) * 0.1 + band(height, -0.32, 0.012, 0.01) * 0.08;
    float grime =
      smoothstep(-0.25, -1.0, height) * 0.14 +
      (0.5 + 0.5 * sin(station * 93.0 + height * 9.0)) * (0.5 + 0.5 * sin(station * 41.0)) * 0.05;

    return max(max(windscreen * 0.94, windows * 0.9), max(doors * 0.55, joints + grime));
  }

  // Control-surface lines on the wings and tail: aInfo is (fraction of span, fraction of chord).
  float wingPaint() {
    float span = vInfo.x;
    float chord = vInfo.y;
    bool isFin = abs(vPart - PART_FIN) < 0.5;
    bool isMainWing = abs(vPart - PART_WING) < 0.5;
    float inboard = step(0.1, span) * step(span, 0.9);

    float hinge = band(chord, isFin ? 0.66 : 0.72, 0.004, 0.004) * inboard;
    float behindHinge = step(isFin ? 0.66 : 0.72, chord);
    float splits = isMainWing
      ? max(band(span, 0.3, 0.003, 0.003), max(band(span, 0.56, 0.003, 0.003), band(span, 0.78, 0.003, 0.003)))
      : band(span, 0.5, 0.004, 0.004);
    float slats = isMainWing ? band(chord, 0.11, 0.003, 0.003) * inboard : 0.0;
    float spoilers =
      isMainWing ? step(0.58, chord) * step(chord, 0.715) * step(0.16, span) * step(span, 0.52) : 0.0;

    // Ribs show faintly through the skin, and soot trails back from behind each engine.
    float ribs = band(fract(span * 11.0), 0.5, 0.012, 0.01) * 0.06;
    float soot = isMainWing ? band(span, 0.335, 0.03, 0.03) * smoothstep(0.3, 0.9, chord) * 0.12 : 0.0;

    return max(max(hinge, splits * behindHinge * inboard), slats) * 0.5 + spoilers * 0.1 + ribs + soot;
  }

  void main() {
    vec3 view = normalize(cameraPosition - vWorld);
    vec3 normal = normalize(vNormal);
    // The lofted parts are not wound consistently; whichever face is seen is the outside.
    normal *= sign(dot(normal, view));
    vec3 zenith = normalize(vWorld);

    vec3 albedo = uBody;
    float dark = 0.0;
    float gloss = 0.0;
    float metal = 0.0;
    if (vPart < 0.5) {
      dark = fuselagePaint(gloss);
    } else if (vPart < PART_FIN + 0.5) {
      dark = wingPaint();
      // Wings and tail a shade greyer than the white hull, as on an unpainted airliner.
      albedo *= 0.8;
      // Bare leading edges.
      metal = (1.0 - smoothstep(0.02, 0.045, vInfo.y)) * 0.8;
    } else if (vPart < PART_NACELLE + 0.5) {
      float along = vInfo.x * 11.0;
      vec2 fromAxis = vec2(abs(vModel.x), vModel.y) - ENGINE_AXIS;
      if (along < 2.4) {
        // Fan face and spinner, seen down the intake.
        // Twenty-two swept blades, turning; half smeared, as a fan at speed is.
        float blades =
          0.5 + 0.5 * sin(atan(fromAxis.y, fromAxis.x) * 22.0 + length(fromAxis) * 260.0 - uTime * 16.0);
        albedo = vec3(mix(0.03, 0.2, mix(blades, 0.5, 0.45) * step(1.0, along)));
      } else if (along < 5.3) {
        metal = 1.0;
        albedo = vec3(0.72);
      } else if (along > 8.0) {
        albedo = vec3(0.14);
        metal = 0.5;
      }
    } else if (vPart < PART_FAIRING + 0.5) {
      albedo *= 0.86;
    } else if (vPart < PART_STRUT + 0.5) {
      albedo = vec3(0.4);
      metal = 0.6;
    } else {
      albedo = vec3(0.03);
    }
    albedo *= 1.0 - dark;

    float sunHeight = dot(uSunDirection, zenith);
    float daylight = smoothstep(-0.1, 0.25, sunHeight);
    float sunLight = max(dot(normal, uSunDirection), 0.0) * daylight;
    float skyUp = dot(normal, zenith);
    // Sky from above, a little bounce from the Earth below, and less of both under the wings.
    // The night level is lifted well above what moonlight would give: a white hull has to
    // read as white against dark ground, not as gunmetal.
    float skyLight = 0.5 + 0.5 * skyUp;
    float occlusion = mix(0.45, 1.0, smoothstep(-0.95, 0.1, skyUp));
    vec3 ambient =
      mix(vec3(0.34, 0.39, 0.5), vec3(0.46, 0.52, 0.62), daylight) * skyLight * skyLight +
      mix(vec3(0.03, 0.04, 0.06), vec3(0.1, 0.11, 0.12), daylight) * max(-skyUp, 0.0);

    // One light does the highlights: the sun by day, the sky straight above by night.
    vec3 keyLight = sunHeight > 0.0 ? uSunDirection : zenith;
    float facing = max(dot(normal, view), 0.0);
    float fresnel = 0.04 + 0.96 * pow(1.0 - facing, 5.0);
    float highlight = max(dot(normal, normalize(keyLight + view)), 0.0);
    float specular = pow(highlight, 90.0) * 1.1 + pow(highlight, 14.0) * 0.16;
    // What a glossy hull mirrors: dark ground, a bright band at the horizon, sky above it.
    float mirrored = dot(reflect(-view, normal), zenith);
    vec3 reflection =
      mix(vec3(0.02, 0.03, 0.05), vec3(0.3, 0.4, 0.55), smoothstep(-0.25, 0.5, mirrored)) *
      mix(0.35, 1.0, daylight) +
      vec3(0.25) * band(mirrored, 0.0, 0.05, 0.12) * mix(0.3, 1.0, daylight);

    float shine = 1.0 + gloss + metal * 2.0;
    vec3 color =
      albedo * (ambient * occlusion + vec3(1.0, 0.96, 0.9) * sunLight * 0.75) * (1.0 - metal * 0.5) +
      reflection * fresnel * shine * occlusion +
      vec3(1.0, 0.97, 0.92) * specular * shine * mix(0.45, 1.0, daylight);

    // The anti-collision lights wash the skin around them: red beacons above and below the
    // hull, white strobes out at the wingtips.
    float beat = fract(uTime / 1.4);
    float beacon = smoothstep(0.0, 0.08, beat) * (1.0 - smoothstep(0.08, 0.3, beat));
    float strobe = step(beat, 0.05) + step(0.13, beat) * step(beat, 0.18);
    vec3 fromTop = vModel - BEACON_TOP;
    vec3 fromBottom = vModel - BEACON_BOTTOM;
    float nearBeacon = exp(-dot(fromTop, fromTop) * 700.0) + exp(-dot(fromBottom, fromBottom) * 700.0);
    float nearStrobe = vPart > 0.5 && vPart < PART_WING + 0.5 ? smoothstep(0.82, 1.0, vInfo.x) : 0.0;
    color += albedo * (vec3(1.0, 0.1, 0.06) * beacon * nearBeacon * 1.2 + vec3(0.8) * strobe * nearStrobe);

    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

const POOL_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const POOL_FRAGMENT = /* glsl */ `
  uniform float uStrength;

  varying vec2 vUv;

  void main() {
    // A soft oval thrown ahead of the aircraft, gone well before the edge of its card.
    float pool = max(1.0 - length(vUv - 0.5) * 2.0, 0.0);
    gl_FragColor = vec4(vec3(1.0, 0.97, 0.9) * pool * pool * pool * uStrength, 1.0);
    #include <colorspace_fragment>
  }
`;

const LIGHT_VERTEX = /* glsl */ `
  ${MODEL_GLSL}

  attribute vec3 color;
  attribute float aMode;
  attribute float aTip;

  uniform float uPixelsPerRadian;
  uniform float uSize;
  uniform float uTime;
  uniform float uPresence;
  uniform float uGear;
  uniform float uFlex;

  varying vec3 vColor;

  void main() {
    // Wingtip lights ride up with the wing as it flexes.
    vec3 placed = position + vec3(0.0, uFlex * WING_FLEX * aTip, 0.0);
    vec4 viewPosition = modelViewMatrix * vec4(placed, 1.0);
    gl_Position = projectionMatrix * viewPosition;

    // Mode 0 burns steadily; 1 is a strobe (double flash); 2 a beacon (slow single pulse);
    // 3 a landing light, lit only while the undercarriage is down.
    float beat = fract(uTime / 1.4);
    float strobe = step(beat, 0.05) + step(0.13, beat) * step(beat, 0.18);
    float beacon = smoothstep(0.0, 0.08, beat) * (1.0 - smoothstep(0.08, 0.3, beat));
    float level = 1.0;
    float size = uSize;
    if (aMode > 2.5) {
      level = uGear * 1.6;
      size *= 1.4;
    } else if (aMode > 1.5) {
      level = beacon * 1.3;
    } else if (aMode > 0.5) {
      level = strobe * 1.6;
    }
    gl_PointSize = clamp(size * uPixelsPerRadian / -viewPosition.z, 2.0, 26.0);
    vColor = color * level * uPresence;
  }
`;

const LIGHT_FRAGMENT = /* glsl */ `
  varying vec3 vColor;

  void main() {
    float falloff = max(1.0 - length(gl_PointCoord - 0.5) * 2.0, 0.0);
    float glow = pow(falloff, 4.0) + smoothstep(0.75, 0.95, falloff);
    gl_FragColor = vec4(vColor * glow, 1.0);
    #include <colorspace_fragment>
  }
`;

const CONTRAIL_VERTEX = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CONTRAIL_FRAGMENT = /* glsl */ `
  uniform float uStrength;
  ${TEXT_SHADE_GLSL}

  varying vec2 vUv;

  void main() {
    float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
    // Forms a little behind the engine, then thins out and breaks up along its length.
    float along = smoothstep(0.0, 0.05, vUv.y) * pow(1.0 - vUv.y, 1.6);
    float wisps = 0.75 + 0.25 * sin(vUv.y * 46.0 + vUv.x * 5.0);
    vec3 color = vec3(0.82, 0.88, 1.0) * across * across * across * along * wisps * uStrength * wakeShade();
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

const SHADOW_VERTEX = /* glsl */ `
  varying vec2 vPlan;

  void main() {
    // Plan view of the aircraft in units of 0.85 hull lengths: x across the wings, y to the nose.
    vPlan = vec2(uv.x - 0.5, uv.y - 0.5) * 2.0;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SHADOW_FRAGMENT = /* glsl */ `
  uniform float uStrength;
  uniform float uSoftness;

  varying vec2 vPlan;

  float segmentDistance(vec2 point, vec2 from, vec2 to) {
    vec2 along = to - from;
    float t = clamp(dot(point - from, along) / dot(along, along), 0.0, 1.0);
    return length(point - from - along * t);
  }

  void main() {
    // The silhouette is symmetric, so one wing and one tailplane are drawn and mirrored.
    vec2 point = vec2(abs(vPlan.x), vPlan.y);
    float hull = segmentDistance(point, vec2(0.0, -0.56), vec2(0.0, 0.56)) - 0.05;
    float wing = segmentDistance(point, vec2(0.0, 0.1), vec2(0.57, -0.26)) - 0.05;
    float tail = segmentDistance(point, vec2(0.0, -0.46), vec2(0.2, -0.56)) - 0.03;
    float outline = min(hull, min(wing, tail));
    float shade = 1.0 - smoothstep(-uSoftness, uSoftness, outline);
    gl_FragColor = vec4(0.0, 0.0, 0.0, shade * uStrength);
  }
`;

type LightMode = 'steady' | 'strobe' | 'beacon' | 'landing';

const LIGHT_MODE_ID: Record<LightMode, number> = { steady: 0, strobe: 1, beacon: 2, landing: 3 };

/**
 * Navigation lights (red to port, green to starboard, white at the tail), white strobes at the
 * wingtips, red beacons above and below the hull, and landing lights in the wing roots.
 */
const buildLightGeometry = (): BufferGeometry => {
  const { wingtip, tail, beacon, landingLight } = AIRCRAFT;
  // The model's +X is the port wing: its basis is (up x forward, up, forward).
  const lights: { position: number[]; color: Color; mode: LightMode; isTip?: boolean }[] = [
    { position: [wingtip.x, wingtip.y, wingtip.z], color: PORT_RED, mode: 'steady', isTip: true },
    {
      position: [-wingtip.x, wingtip.y, wingtip.z],
      color: STARBOARD_GREEN,
      mode: 'steady',
      isTip: true,
    },
    { position: [0, tail.y, tail.z], color: WHITE, mode: 'steady' },
    {
      position: [wingtip.x, wingtip.y, wingtip.z - 0.012],
      color: WHITE,
      mode: 'strobe',
      isTip: true,
    },
    {
      position: [-wingtip.x, wingtip.y, wingtip.z - 0.012],
      color: WHITE,
      mode: 'strobe',
      isTip: true,
    },
    { position: [0, beacon.top, beacon.z], color: PORT_RED, mode: 'beacon' },
    { position: [0, beacon.bottom, beacon.z], color: PORT_RED, mode: 'beacon' },
    { position: [landingLight.x, landingLight.y, landingLight.z], color: WHITE, mode: 'landing' },
    { position: [-landingLight.x, landingLight.y, landingLight.z], color: WHITE, mode: 'landing' },
  ];
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute(
      lights.flatMap((light) => light.position),
      3,
    ),
  );
  geometry.setAttribute(
    'color',
    new Float32BufferAttribute(
      lights.flatMap((light) => light.color.toArray()),
      3,
    ),
  );
  geometry.setAttribute(
    'aTip',
    new Float32BufferAttribute(
      lights.map((light) => (light.isTip === true ? 1 : 0)),
      1,
    ),
  );
  geometry.setAttribute(
    'aMode',
    new Float32BufferAttribute(
      lights.map((light) => LIGHT_MODE_ID[light.mode]),
      1,
    ),
  );
  return geometry;
};

/**
 * The aircraft at the head of the active route: a lit hull with navigation lights, contrails
 * that form at height, and a shadow that leaves it as it climbs.
 */
export const createAircraft = ({
  palette,
  sunDirection,
  textShade,
}: {
  palette: Palette;
  sunDirection: Vector3;
  textShade: TextShade;
}): Aircraft => {
  const presenceUniform = new Uniform(0);
  const timeUniform = new Uniform(0);
  const pixelsPerRadian = new Uniform(1000);
  const contrailStrength = new Uniform(0);
  const shadowStrength = new Uniform(0);
  const shadowSoftness = new Uniform(0.05);

  const gearUniform = new Uniform(1);
  const lightSize = new Uniform(LENGTH * LIGHT_SIZE);
  const flapsUniform = new Uniform(1);
  const flexUniform = new Uniform(0);
  const poolStrength = new Uniform(0);
  const hullGeometry = buildAirframeGeometry();
  const hullMaterial = new ShaderMaterial({
    vertexShader: HULL_VERTEX,
    fragmentShader: HULL_FRAGMENT,
    uniforms: {
      uSunDirection: new Uniform(sunDirection),
      uBody: new Uniform(palette.bone),
      uTime: timeUniform,
      uFlaps: flapsUniform,
      uFlex: flexUniform,
    },
    // See the note on winding in the fragment shader.
    side: DoubleSide,
  });
  const hull = new Mesh(hullGeometry, hullMaterial);

  // Shares the hull's material; a mesh of its own so it can fold away after take-off.
  const gearGeometry = buildGearGeometry();
  const gear = new Mesh(gearGeometry, hullMaterial);

  const lightGeometry = buildLightGeometry();
  const lightMaterial = new ShaderMaterial({
    vertexShader: LIGHT_VERTEX,
    fragmentShader: LIGHT_FRAGMENT,
    uniforms: {
      uPixelsPerRadian: pixelsPerRadian,
      uSize: lightSize,
      uTime: timeUniform,
      uPresence: presenceUniform,
      uGear: gearUniform,
      uFlex: flexUniform,
    },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const lights = new Points(lightGeometry, lightMaterial);
  lights.renderOrder = 6;

  const contrailGeometry = buildContrailGeometry({ length: CONTRAIL_LENGTH });
  const contrailMaterial = new ShaderMaterial({
    vertexShader: CONTRAIL_VERTEX,
    fragmentShader: CONTRAIL_FRAGMENT,
    uniforms: { uStrength: contrailStrength, ...textShade.uniforms },
    side: DoubleSide,
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const contrails = new Mesh(contrailGeometry, contrailMaterial);
  contrails.renderOrder = 5;

  // Everything that rides with the hull shares one matrix, written once per frame.
  const airframe = new Group();
  airframe.matrixAutoUpdate = false;
  airframe.add(hull, gear, lights, contrails);

  const shadowGeometry = new PlaneGeometry(1, 1);
  // Flat on the local ground plane, with the texture's +V towards the nose (+Z).
  shadowGeometry.rotateX(Math.PI / 2);
  const shadowMaterial = new ShaderMaterial({
    vertexShader: SHADOW_VERTEX,
    fragmentShader: SHADOW_FRAGMENT,
    uniforms: { uStrength: shadowStrength, uSoftness: shadowSoftness },
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
  });
  const shadow = new Mesh(shadowGeometry, shadowMaterial);
  shadow.matrixAutoUpdate = false;
  // After the atmosphere, before the city lights, so lights are not darkened by it.
  shadow.renderOrder = 2;

  const poolGeometry = new PlaneGeometry(1, 1);
  poolGeometry.rotateX(Math.PI / 2);
  const poolMaterial = new ShaderMaterial({
    vertexShader: POOL_VERTEX,
    fragmentShader: POOL_FRAGMENT,
    uniforms: { uStrength: poolStrength },
    side: DoubleSide,
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const pool = new Mesh(poolGeometry, poolMaterial);
  pool.matrixAutoUpdate = false;
  pool.renderOrder = 2;

  const object = new Group();
  object.add(airframe, shadow, pool);
  object.visible = false;

  const moonDirection = getMoonDirection(sunDirection);
  const port = new Vector3();
  const rolledUp = new Vector3();
  const size = new Vector3();
  const ground = new Vector3();
  const light = new Vector3();
  const reach = new Vector3();
  const groundForward = new Vector3();
  const groundRight = new Vector3();

  /** Drops the shadow on the ground, pushed away from whichever light is above the horizon. */
  const placeShadow = ({
    position,
    forward,
    altitude,
    size: shadowScale,
  }: {
    position: Vector3;
    forward: Vector3;
    altitude: number;
    /** The aircraft's scale times its presence. */
    size: number;
  }): void => {
    ground.copy(position).normalize();
    const isDay = sunDirection.dot(ground) > MIN_LIGHT_HEIGHT;
    light.copy(isDay ? sunDirection : moonDirection);
    if (light.dot(ground) < 0) {
      light.negate();
    }
    const lightHeight = light.dot(ground);
    reach
      .copy(light)
      .addScaledVector(ground, -lightHeight)
      .multiplyScalar(-altitude / Math.max(lightHeight, 1 / MAX_SHADOW_REACH))
      .clampLength(0, altitude * MAX_SHADOW_REACH);

    groundRight.crossVectors(ground, forward).normalize();
    groundForward.crossVectors(groundRight, ground);
    size.setScalar(SHADOW_SIZE * shadowScale);
    shadow.matrix
      .makeBasis(groundRight, ground, groundForward)
      .scale(size)
      .setPosition(reach.add(ground).normalize().multiplyScalar(SHADOW_ALTITUDE));
    shadow.matrixWorldNeedsUpdate = true;

    // Higher means a softer, fainter shadow, as a real one spreads out.
    const spread = altitude / (altitude + 0.03);
    shadowSoftness.value = 0.04 + 0.2 * spread;
    shadowStrength.value = Math.min(1, shadowScale) * (isDay ? 0.55 : 0.42) * (1 - 0.55 * spread);
  };

  return {
    object,
    setPixelsPerRadian: (value) => {
      pixelsPerRadian.value = value;
    },
    update: ({
      position,
      forward,
      up,
      bank,
      altitude,
      cruise,
      scale,
      presence,
      elapsedSeconds,
    }) => {
      object.visible = presence > 0;
      if (!object.visible) {
        return;
      }
      placeShadow({ position, forward, altitude, size: scale * presence });
      lightSize.value = LENGTH * LIGHT_SIZE * scale;

      port.crossVectors(up, forward);
      rolledUp.copy(up).multiplyScalar(Math.cos(bank)).addScaledVector(port, Math.sin(bank));
      port.crossVectors(rolledUp, forward);
      size.setScalar(LENGTH * scale * presence);
      airframe.matrix.makeBasis(port, rolledUp, forward).scale(size).setPosition(position);
      airframe.matrixWorldNeedsUpdate = true;

      presenceUniform.value = presence;
      timeUniform.value = elapsedSeconds;
      contrailStrength.value = presence * cruise * 0.38;

      // Wheels down on the runway and on short finals, folding into the belly in between.
      const gearDown = 1 - smoothstep({ from: GEAR_UP_FROM, to: GEAR_UP_BY, value: cruise });
      gearUniform.value = gearDown;
      gear.visible = gearDown > 0.01;
      gear.scale.y = gearDown;
      gear.position.y = AIRCRAFT.gearPivotY * (1 - gearDown);

      flapsUniform.value = 1 - smoothstep({ from: FLAPS_UP_FROM, to: FLAPS_UP_BY, value: cruise });
      flexUniform.value = cruise;

      // The landing lights' pool on the ground: only with the wheels down and close to it.
      const nearGround = 1 - smoothstep({ from: 0, to: POOL_CEILING, value: altitude });
      poolStrength.value = presence * gearDown * nearGround * 0.16;
      pool.visible = poolStrength.value > 0.01;
      // Longer than it is wide: the beams rake forward along the ground.
      size.set(POOL_SIZE * scale * 0.6, 1, POOL_SIZE * scale);
      pool.matrix
        .makeBasis(groundRight, ground, groundForward)
        .scale(size)
        .setPosition(
          reach
            .copy(ground)
            .addScaledVector(groundForward, POOL_SIZE * scale * 0.55)
            .normalize()
            .multiplyScalar(SHADOW_ALTITUDE),
        );
      pool.matrixWorldNeedsUpdate = true;
    },
    dispose: () => {
      hullGeometry.dispose();
      gearGeometry.dispose();
      hullMaterial.dispose();
      lightGeometry.dispose();
      lightMaterial.dispose();
      contrailGeometry.dispose();
      contrailMaterial.dispose();
      poolGeometry.dispose();
      poolMaterial.dispose();
      shadowGeometry.dispose();
      shadowMaterial.dispose();
    },
  };
};
