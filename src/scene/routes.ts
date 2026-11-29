import {
  AdditiveBlending,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  ShaderMaterial,
  Uniform,
  Vector3,
} from 'three';

import { createAircraft } from '@/scene/aircraft';
import type { FlightState, Leg, LegPath } from '@/scene/flight-plan';
import { inverseLerp } from '@/scene/geo';
import type { Palette } from '@/scene/palette';
import { TEXT_SHADE_GLSL } from '@/scene/text-shade';
import type { TextShade } from '@/scene/text-shade';

export interface Routes {
  object: Group;
  /** `radiansPerPixel` is the vertical field of view divided by the buffer height. */
  setRadiansPerPixel: (radiansPerPixel: number) => void;
  update: ({ state, elapsedSeconds }: { state: FlightState; elapsedSeconds: number }) => void;
  dispose: () => void;
}

const PATH_SEGMENTS = 160;
const RING_SIDES = 6;
/** Routes float slightly above the ground even at their ends so they never z-fight with it. */
const GROUND_CLEARANCE = 0.0025;
const TRAIL_HALF_WIDTH_PIXELS = 1.9;
const TANGENT_STEP = 0.002;
const BANK_STEP = 0.02;
const BANK_PER_CURVATURE = 0.16;
/** How far ahead on the leg the roll is read, as a fraction of the leg. */
const BANK_LEAD = 0.04;
/** How much larger the aircraft is drawn in the wide cruise view, where it would otherwise be a speck. */
const WIDE_VIEW_GROWTH = 1.5;
const ROTATION_PITCH = 0.1;
const FLARE_PITCH = 0.07;
const MAX_BANK = 0.6;

const TRAIL_VERTEX = /* glsl */ `
  attribute float aAlong;
  attribute float aLeg;

  uniform float uLegProgress[LEG_COUNT];
  uniform float uRadiansPerPixel;

  varying float vAlong;
  varying float vHead;
  varying float vCore;

  void main() {
    // "position" is the centre line and "normal" the direction out to the tube wall; the wall
    // is pushed out in proportion to distance so the trail keeps a constant width on screen.
    float distanceToCamera = length(cameraPosition - position);
    float radius = ${TRAIL_HALF_WIDTH_PIXELS.toFixed(1)} * uRadiansPerPixel * distanceToCamera;
    vec3 world = position + normal * radius;
    vec3 view = normalize(cameraPosition - world);

    vAlong = aAlong;
    vHead = uLegProgress[int(aLeg)];
    vCore = abs(dot(normal, view));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
  }
`;

const TRAIL_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  ${TEXT_SHADE_GLSL}

  varying float vAlong;
  varying float vHead;
  varying float vCore;

  void main() {
    if (vAlong > vHead) {
      discard;
    }
    // Bright just behind the aircraft, settling to a steady line once the flight has landed.
    float inFlight = 1.0 - smoothstep(0.96, 1.0, vHead);
    float wake = exp(-(vHead - vAlong) * 9.0) * inFlight;
    float intensity = (0.3 + 1.1 * wake) * vCore * vCore;
    // White-hot at the engines, cooling to the accent colour along the wake.
    vec3 color = mix(uColor, vec3(1.0), wake * wake * 0.3);
    gl_FragColor = vec4(color * intensity * uOpacity * wakeShade(), 1.0);
    #include <colorspace_fragment>
  }
`;

/** Rises from 0 to 1 and back to 0 across the range. */
const getBump = ({ from, to, value }: { from: number; to: number; value: number }): number =>
  Math.sin(Math.PI * inverseLerp({ from, to, value }));

const writeAirPosition = ({
  path,
  t,
  target,
}: {
  path: LegPath;
  t: number;
  target: Vector3;
}): void => {
  path.writeGround({ t, target });
  target.multiplyScalar(1 + GROUND_CLEARANCE + path.getAltitude(t));
};

/** A tube around each leg, stored as centre line plus wall direction (see TRAIL_VERTEX). */
const buildTrailGeometry = (legs: readonly Leg[]): BufferGeometry => {
  const centres: number[] = [];
  const walls: number[] = [];
  const along: number[] = [];
  const legIndices: number[] = [];
  const indices: number[] = [];

  const centre = new Vector3();
  const ahead = new Vector3();
  const tangent = new Vector3();
  const side = new Vector3();
  const up = new Vector3();
  const wall = new Vector3();

  legs.forEach((leg, legIndex) => {
    const firstVertex = centres.length / 3;
    // Index loops: every ring needs the one after it to stitch the tube wall.
    for (let segment = 0; segment <= PATH_SEGMENTS; segment += 1) {
      const t = segment / PATH_SEGMENTS;
      const start = Math.min(t, 1 - TANGENT_STEP);
      writeAirPosition({ path: leg.path, t: start, target: centre });
      writeAirPosition({ path: leg.path, t: start + TANGENT_STEP, target: ahead });
      tangent.subVectors(ahead, centre).normalize();
      writeAirPosition({ path: leg.path, t, target: centre });
      side.crossVectors(tangent, centre).normalize();
      up.crossVectors(side, tangent);

      for (let corner = 0; corner < RING_SIDES; corner += 1) {
        const angle = (corner / RING_SIDES) * Math.PI * 2;
        wall.copy(side).multiplyScalar(Math.cos(angle)).addScaledVector(up, Math.sin(angle));
        centres.push(centre.x, centre.y, centre.z);
        walls.push(wall.x, wall.y, wall.z);
        along.push(t);
        legIndices.push(legIndex);
      }
    }
    for (let segment = 0; segment < PATH_SEGMENTS; segment += 1) {
      for (let corner = 0; corner < RING_SIDES; corner += 1) {
        const nextCorner = (corner + 1) % RING_SIDES;
        const a = firstVertex + segment * RING_SIDES + corner;
        const b = firstVertex + segment * RING_SIDES + nextCorner;
        const c = firstVertex + (segment + 1) * RING_SIDES + corner;
        const d = firstVertex + (segment + 1) * RING_SIDES + nextCorner;
        indices.push(a, b, c, b, d, c);
      }
    }
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(centres, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(walls, 3));
  geometry.setAttribute('aAlong', new Float32BufferAttribute(along, 1));
  geometry.setAttribute('aLeg', new Float32BufferAttribute(legIndices, 1));
  geometry.setIndex(indices);
  return geometry;
};

/** The flown routes, drawn as light trails, and the aircraft at the head of the active one. */
export const createRoutes = ({
  legs,
  palette,
  sunDirection,
  textShade,
}: {
  legs: readonly Leg[];
  palette: Palette;
  sunDirection: Vector3;
  textShade: TextShade;
}): Routes => {
  const legProgress = new Uniform(legs.map(() => 0));
  const radiansPerPixel = new Uniform(0.001);
  const opacity = new Uniform(1);

  const trailGeometry = buildTrailGeometry(legs);
  const trailMaterial = new ShaderMaterial({
    vertexShader: TRAIL_VERTEX,
    fragmentShader: TRAIL_FRAGMENT,
    defines: { LEG_COUNT: Math.max(1, legs.length) },
    uniforms: {
      uLegProgress: legProgress,
      uRadiansPerPixel: radiansPerPixel,
      uColor: new Uniform(palette.beacon),
      uOpacity: opacity,
      ...textShade.uniforms,
    },
    // Both walls are drawn so the trail does not depend on triangle winding.
    side: DoubleSide,
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const trails = new Mesh(trailGeometry, trailMaterial);
  // The tube wall is displaced in the shader, so the bounds of the centre line are not reliable.
  trails.frustumCulled = false;
  trails.renderOrder = 4;

  const aircraft = createAircraft({ palette, sunDirection, textShade });

  const object = new Group();
  object.add(trails, aircraft.object);

  const position = new Vector3();
  const ahead = new Vector3();
  const behind = new Vector3();
  const turn = new Vector3();
  const forward = new Vector3();
  const port = new Vector3();
  const up = new Vector3();

  /** Signed sideways curvature of the path at `t`: positive when it is turning to port (left). */
  const getTurn = ({ path, t }: { path: LegPath; t: number }): number => {
    const middle = Math.min(Math.max(t, BANK_STEP), 1 - BANK_STEP);
    writeAirPosition({ path, t: middle - BANK_STEP, target: behind });
    writeAirPosition({ path, t: middle, target: position });
    writeAirPosition({ path, t: middle + BANK_STEP, target: ahead });
    forward.subVectors(ahead, behind);
    const halfChord = forward.length() / 2;
    port.crossVectors(position, forward).normalize();
    turn.copy(behind).add(ahead).addScaledVector(position, -2);
    return turn.dot(port) / (halfChord * halfChord);
  };

  const update = ({
    state,
    elapsedSeconds,
  }: {
    state: FlightState;
    elapsedSeconds: number;
  }): void => {
    state.legProgress.forEach((value, index) => {
      legProgress.value[index] = value;
    });
    opacity.value = state.routeOpacity;

    const leg = legs[state.activeLeg];
    if (leg === undefined) {
      aircraft.update({
        position,
        forward,
        up,
        bank: 0,
        altitude: 0,
        cruise: 0,
        scale: 1,
        presence: 0,
        elapsedSeconds,
      });
      return;
    }
    const t = state.legProgress[state.activeLeg] ?? 0;
    // The roll is read a little ahead on the path, so the aircraft banks before it turns.
    const bank = Math.min(
      MAX_BANK,
      Math.max(-MAX_BANK, getTurn({ path: leg.path, t: t + BANK_LEAD }) * BANK_PER_CURVATURE),
    );

    const start = Math.min(Math.max(t, TANGENT_STEP), 1 - TANGENT_STEP);
    writeAirPosition({ path: leg.path, t: start - TANGENT_STEP, target: behind });
    writeAirPosition({ path: leg.path, t: start + TANGENT_STEP, target: ahead });
    writeAirPosition({ path: leg.path, t, target: position });
    forward.subVectors(ahead, behind).normalize();
    port.crossVectors(position, forward).normalize();
    up.crossVectors(forward, port);
    // Nose up as the wheels leave the runway, and again in the flare just before they return.
    const noseUp =
      ROTATION_PITCH * getBump({ from: 0.04, to: 0.12, value: t }) +
      FLARE_PITCH * getBump({ from: 0.9, to: 1, value: t });
    forward.multiplyScalar(Math.cos(noseUp)).addScaledVector(up, Math.sin(noseUp));
    up.crossVectors(forward, port);

    aircraft.update({
      position,
      forward,
      up,
      bank,
      altitude: leg.path.getAltitude(t),
      cruise: leg.path.getClimb(t),
      scale: 1 + WIDE_VIEW_GROWTH * state.wideWeight,
      presence: state.aircraftPresence,
      elapsedSeconds,
    });
  };

  return {
    object,
    setRadiansPerPixel: (value) => {
      radiansPerPixel.value = value;
      aircraft.setPixelsPerRadian(1 / value);
    },
    update,
    dispose: () => {
      trailGeometry.dispose();
      trailMaterial.dispose();
      aircraft.dispose();
    },
  };
};
