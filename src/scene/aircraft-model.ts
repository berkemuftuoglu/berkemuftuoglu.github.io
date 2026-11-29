import {
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  LatheGeometry,
  SphereGeometry,
  Vector2,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * A generic wide-body twin, built in code with no livery. One unit long with the nose at
 * z = +0.5 and the tail at z = -0.5; wings along X, up along +Y. Proportions follow current
 * long-haul twins (span about 0.97 lengths, fuselage about 0.09 lengths across).
 *
 * Every vertex carries `aPart` (which component it belongs to) and `aInfo` (two numbers whose
 * meaning depends on the part), which the fragment shader uses to paint windows, doors,
 * control surfaces and engine detail.
 */
export const AIRCRAFT = {
  fuselageRadius: 0.0445,
  noseLength: 0.11,
  tailStart: -0.18,
  wing: { halfSpan: 0.485, rootZ: 0.165, y: -0.022 },
  /** Where the wingtips end up after dihedral and the winglet, for the navigation lights. */
  wingtip: { x: 0.499, y: 0.057, z: -0.245 },
  engine: { x: 0.162, y: -0.057, z: 0.085, radius: 0.027, length: 0.1 },
  tail: { y: 0.03, z: -0.5 },
  beacon: { top: 0.047, bottom: -0.05, z: 0.02 },
  landingLight: { x: 0.052, y: -0.02, z: 0.15 },
  /** The undercarriage folds up to this height when retracted. */
  gearPivotY: -0.04,
} as const;

/** Values of the `aPart` attribute. */
export const PART = {
  fuselage: 0,
  wing: 1,
  stabiliser: 2,
  fin: 3,
  nacelle: 4,
  fairing: 5,
  strut: 6,
  tyre: 7,
} as const;

type PartName = keyof typeof PART;

interface WingSection {
  /** Distance out from the centre line. */
  x: number;
  y: number;
  /** Station of the leading edge along the hull. */
  leadingEdge: number;
  chord: number;
  /** Thickness as a fraction of the chord. */
  thickness: number;
}

const FUSELAGE_RING_POINTS = 28;
const FUSELAGE_STATIONS = 44;
const AIRFOIL_POINTS = 11;
const CAMBER = 0.018;

const tag = ({ geometry, part }: { geometry: BufferGeometry; part: PartName }): BufferGeometry => {
  const count = geometry.getAttribute('position').count;
  geometry.setAttribute(
    'aPart',
    new Float32BufferAttribute(new Array<number>(count).fill(PART[part]), 1),
  );
  if (!geometry.hasAttribute('aInfo')) {
    geometry.setAttribute(
      'aInfo',
      new Float32BufferAttribute(new Array<number>(count * 2).fill(0), 2),
    );
  }
  geometry.deleteAttribute('uv');
  return geometry;
};

/**
 * Skins a surface over a row of rings that all have the same number of points. Each ring's
 * first point is repeated at its end, so a hard seam (a wing's trailing edge) stays sharp.
 */
const buildLoft = ({
  rings,
  info,
}: {
  rings: readonly (readonly (readonly [number, number, number])[])[];
  info: readonly (readonly (readonly [number, number])[])[];
}): BufferGeometry => {
  const ringSize = rings[0]?.length ?? 0;
  const indices: number[] = [];
  // Index loops: each quad needs the ring after it.
  for (let ring = 0; ring < rings.length - 1; ring += 1) {
    for (let point = 0; point < ringSize - 1; point += 1) {
      const a = ring * ringSize + point;
      const b = a + 1;
      const c = a + ringSize;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(rings.flat(2), 3));
  geometry.setAttribute('aInfo', new Float32BufferAttribute(info.flat(2), 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
};

/** Radius and centre-line height of the hull at station `z`: drooped nose, upswept tail cone. */
const getFuselageSection = (z: number): { radius: number; centreY: number } => {
  const { fuselageRadius, noseLength, tailStart } = AIRCRAFT;
  const noseStart = 0.5 - noseLength;
  if (z > noseStart) {
    const fromTip = (0.5 - z) / noseLength;
    return {
      radius: fuselageRadius * (1 - (1 - fromTip) ** 2.3) ** 0.62,
      centreY: -0.016 * (1 - fromTip) ** 2,
    };
  }
  if (z < tailStart) {
    const alongTail = (tailStart - z) / (tailStart + 0.5);
    return {
      radius: fuselageRadius * (1 - 0.9 * alongTail ** 1.55),
      centreY: 0.032 * alongTail ** 1.5,
    };
  }
  return { radius: fuselageRadius, centreY: 0 };
};

const buildFuselage = (): BufferGeometry => {
  const rings: [number, number, number][][] = [];
  const info: [number, number][][] = [];
  for (let station = 0; station <= FUSELAGE_STATIONS; station += 1) {
    // Cosine spacing packs stations into the nose and tail, where the shape changes fastest.
    const z = 0.5 * Math.cos((Math.PI * station) / FUSELAGE_STATIONS);
    const { radius, centreY } = getFuselageSection(z);
    const ring: [number, number, number][] = [];
    const ringInfo: [number, number][] = [];
    for (let point = 0; point <= FUSELAGE_RING_POINTS; point += 1) {
      // The seam runs along the belly, where nothing is painted.
      const angle = (point / FUSELAGE_RING_POINTS) * 2 * Math.PI - Math.PI / 2;
      ring.push([radius * Math.cos(angle), centreY + radius * Math.sin(angle), z]);
      ringInfo.push([centreY, radius]);
    }
    rings.push(ring);
    info.push(ringInfo);
  }
  return tag({ geometry: buildLoft({ rings, info }), part: 'fuselage' });
};

/** Half-thickness of a symmetric NACA four-digit section at chord fraction `c`, closed at the tail. */
const getAirfoilThickness = ({ c, thickness }: { c: number; thickness: number }): number =>
  5 *
  thickness *
  (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c ** 2 + 0.2843 * c ** 3 - 0.1036 * c ** 4);

/**
 * Lofts an airfoil through `sections`. `side` is +1 or -1 for the two wings. `aInfo` holds the
 * fraction along the span and along the chord, for the control-surface lines.
 */
const buildWing = ({
  sections,
  side,
  part,
}: {
  sections: readonly WingSection[];
  side: 1 | -1;
  part: PartName;
}): BufferGeometry => {
  const rings: [number, number, number][][] = [];
  const info: [number, number][][] = [];
  sections.forEach((section, index) => {
    const span = index / (sections.length - 1);
    const ring: [number, number, number][] = [];
    const ringInfo: [number, number][] = [];
    // Trailing edge, over the top to the leading edge, and back underneath.
    for (let point = 0; point <= 2 * (AIRFOIL_POINTS - 1); point += 1) {
      const isUpper = point < AIRFOIL_POINTS - 1;
      const step = isUpper ? point : 2 * (AIRFOIL_POINTS - 1) - point;
      const c = 0.5 + 0.5 * Math.cos((Math.PI * step) / (AIRFOIL_POINTS - 1));
      const camber = CAMBER * 4 * c * (1 - c);
      const half = getAirfoilThickness({ c, thickness: section.thickness });
      ring.push([
        side * section.x,
        section.y + (camber + (isUpper ? half : -half)) * section.chord,
        section.leadingEdge - c * section.chord,
      ]);
      ringInfo.push([span, c]);
    }
    rings.push(ring);
    info.push(ringInfo);
  });
  return tag({ geometry: buildLoft({ rings, info }), part });
};

const WING_SWEEP_PER_SPAN = 0.72;
const WING_DIHEDRAL_PER_SPAN = 0.105;
/** The fraction of the half-span where the trailing edge stops running straight across. */
const WING_KINK = 0.3;

/** Chord of the main wing at a fraction of its half-span: it shrinks fastest inboard of the kink. */
const getMainWingChord = (span: number): number =>
  span < WING_KINK
    ? 0.21 - (0.21 - 0.118) * (span / WING_KINK)
    : 0.118 - 0.07 * ((span - WING_KINK) / (0.94 - WING_KINK));

/** Root inside the hull, a kink where the trailing edge starts to sweep, then a blended winglet. */
const getMainWingSections = (): WingSection[] => {
  const { halfSpan, rootZ, y } = AIRCRAFT.wing;
  const inboard: WingSection[] = [0, 0.09, WING_KINK, 0.5, 0.7, 0.86, 0.94].map((span) => {
    const x = span * halfSpan;
    return {
      x,
      y: y + x * WING_DIHEDRAL_PER_SPAN,
      leadingEdge: rootZ - x * WING_SWEEP_PER_SPAN,
      chord: getMainWingChord(span),
      thickness: 0.13 - 0.04 * span,
    };
  });
  const base = inboard.at(-1);
  if (base === undefined) {
    return inboard;
  }
  // The winglet: the tip curls upward through about 60 degrees while raking back and thinning.
  const winglet: WingSection[] = [0.25, 0.5, 0.75, 1].map((turn) => {
    const angle = turn * 1.05;
    const radius = 0.05;
    return {
      x: base.x + radius * Math.sin(angle),
      y: base.y + radius * (1 - Math.cos(angle)) + 0.004 * turn,
      leadingEdge: base.leadingEdge - 0.075 * turn,
      chord: base.chord * (1 - 0.72 * turn),
      thickness: 0.085,
    };
  });
  return [...inboard, ...winglet];
};

const getStabiliserSections = (): WingSection[] =>
  [0, 0.25, 0.6, 1].map((span) => ({
    x: span * 0.155,
    y: 0.022 + span * 0.155 * 0.12,
    leadingEdge: -0.355 - span * 0.1,
    chord: 0.095 - 0.06 * span,
    thickness: 0.1,
  }));

/** Built as a wing lying on its side, then stood up along the centre line. */
const buildFin = (): BufferGeometry => {
  const sections: WingSection[] = [0, 0.3, 0.7, 1].map((span) => ({
    x: 0.02 + span * 0.175,
    y: 0,
    leadingEdge: -0.25 - span * 0.14,
    chord: 0.145 - 0.085 * span,
    thickness: 0.1,
  }));
  const fin = buildWing({ sections, side: 1, part: 'fin' });
  fin.rotateZ(Math.PI / 2);
  return fin;
};

/**
 * One engine, as a surface of revolution: spinner, fan face, intake lip, cowl, nozzle and
 * exhaust cone. `aInfo.x` is the fraction along that profile, which the shader uses to tell
 * the fan from the lip from the cowl.
 */
const buildNacelle = (x: number): BufferGeometry => {
  const { radius, length } = AIRCRAFT.engine;
  const profile: (readonly [number, number])[] = [
    [0, 0.42],
    [0.2, 0.32],
    [0.74, 0.28],
    [0.8, 0.4],
    [0.86, 0.5],
    [0.93, 0.47],
    [1, 0.2],
    [0.98, -0.1],
    [0.8, -0.38],
    [0.46, -0.4],
    [0.22, -0.56],
    [0, -0.64],
  ];
  const nacelle = new LatheGeometry(
    profile.map(([r, along]) => new Vector2(r * radius, along * length)),
    22,
  );
  const profileFraction = nacelle.getAttribute('uv');
  const info: number[] = [];
  for (let vertex = 0; vertex < profileFraction.count; vertex += 1) {
    info.push(profileFraction.getY(vertex), 0);
  }
  nacelle.setAttribute('aInfo', new Float32BufferAttribute(info, 2));
  nacelle.rotateX(Math.PI / 2);
  nacelle.translate(x, AIRCRAFT.engine.y, AIRCRAFT.engine.z);
  return tag({ geometry: nacelle, part: 'nacelle' });
};

/** Pylons, flap-track fairings under each wing and the belly fairing over the wing box. */
const buildFairings = (): BufferGeometry[] => {
  const { wing, engine } = AIRCRAFT;
  const sides = [1, -1] as const;

  const pylons = sides.map((side) => {
    const pylon = new BoxGeometry(0.007, 0.03, 0.085);
    pylon.translate(side * engine.x, engine.y + 0.03, engine.z - 0.02);
    return pylon;
  });

  const flapTracks = sides.flatMap((side) =>
    [0.2, 0.42, 0.64].map((span) => {
      const x = span * wing.halfSpan;
      const track = new CapsuleGeometry(0.0055, 0.06, 3, 8);
      track.rotateX(Math.PI / 2);
      track.translate(
        side * x,
        wing.y + x * WING_DIHEDRAL_PER_SPAN - 0.011,
        wing.rootZ - x * WING_SWEEP_PER_SPAN - getMainWingChord(span) * 0.86,
      );
      return track;
    }),
  );

  const belly = new SphereGeometry(1, 16, 10);
  belly.scale(0.05, 0.02, 0.15);
  belly.translate(0, -0.036, 0.05);

  return [...pylons, ...flapTracks, belly].map((geometry) => {
    const fairing = tag({ geometry: geometry.toNonIndexed(), part: 'fairing' });
    geometry.dispose();
    return fairing;
  });
};

const mergeAndDispose = (parts: BufferGeometry[]): BufferGeometry => {
  // Lofts are indexed and the primitives are not; merging needs them all alike.
  const flattened = parts.map((part) => (part.index === null ? part : part.toNonIndexed()));
  const merged = mergeGeometries(flattened);
  [...parts, ...flattened].forEach((part) => {
    part.dispose();
  });
  return merged;
};

export const buildAirframeGeometry = (): BufferGeometry => {
  const wingSections = getMainWingSections();
  const stabiliserSections = getStabiliserSections();
  return mergeAndDispose([
    buildFuselage(),
    buildWing({ sections: wingSections, side: 1, part: 'wing' }),
    buildWing({ sections: wingSections, side: -1, part: 'wing' }),
    buildWing({ sections: stabiliserSections, side: 1, part: 'stabiliser' }),
    buildWing({ sections: stabiliserSections, side: -1, part: 'stabiliser' }),
    buildFin(),
    buildNacelle(AIRCRAFT.engine.x),
    buildNacelle(-AIRCRAFT.engine.x),
    ...buildFairings(),
  ]);
};

/** A strut with wheels on axles across it. `axles` are stations along the hull, relative to the leg. */
const buildGearLeg = ({
  x,
  z,
  height,
  wheelRadius,
  axles,
}: {
  x: number;
  z: number;
  height: number;
  wheelRadius: number;
  axles: readonly number[];
}): BufferGeometry[] => {
  const top = AIRCRAFT.gearPivotY;
  const strut = new CylinderGeometry(0.0032, 0.0032, height, 8);
  strut.translate(x, top - height / 2, z);

  const wheels = axles.flatMap((axle) =>
    [-1, 1].map((side) => {
      const wheel = new CylinderGeometry(wheelRadius, wheelRadius, 0.0065, 14);
      wheel.rotateZ(Math.PI / 2);
      wheel.translate(x + side * 0.0075, top - height, z + axle);
      return wheel;
    }),
  );

  // A door hangs open either side of the leg while it is down.
  const doors = [-1, 1].map((side) => {
    const door = new BoxGeometry(0.0015, height * 0.5, 0.03);
    door.translate(x + side * 0.016, top - height * 0.25, z);
    return door;
  });

  return [
    tag({ geometry: strut, part: 'strut' }),
    ...wheels.map((wheel) => tag({ geometry: wheel, part: 'tyre' })),
    ...doors.map((door) => tag({ geometry: door, part: 'fairing' })),
  ];
};

/** Nose leg with two wheels and two main legs with four-wheel bogies. A separate mesh, so it can retract. */
export const buildGearGeometry = (): BufferGeometry =>
  mergeAndDispose([
    ...buildGearLeg({ x: 0, z: 0.385, height: 0.04, wheelRadius: 0.0095, axles: [0] }),
    ...buildGearLeg({
      x: 0.058,
      z: 0.03,
      height: 0.043,
      wheelRadius: 0.0115,
      axles: [-0.014, 0.014],
    }),
    ...buildGearLeg({
      x: -0.058,
      z: 0.03,
      height: 0.043,
      wheelRadius: 0.0115,
      axles: [-0.014, 0.014],
    }),
  ]);

/**
 * Two flat ribbons trailing from the engines in the aircraft's own frame, widening as they go.
 * `uv.x` runs across a ribbon and `uv.y` from 0 at the engine to 1 at the far end.
 */
export const buildContrailGeometry = ({ length }: { length: number }): BufferGeometry => {
  const start = AIRCRAFT.engine.z - AIRCRAFT.engine.length * 0.7;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  [-AIRCRAFT.engine.x, AIRCRAFT.engine.x].forEach((x, ribbon) => {
    const corners = [
      [x - 0.018, start, 0, 0],
      [x + 0.018, start, 1, 0],
      [x + 0.11, start - length, 1, 1],
      [x - 0.11, start - length, 0, 1],
    ] as const;
    corners.forEach(([cornerX, cornerZ, u, v]) => {
      positions.push(cornerX, AIRCRAFT.engine.y, cornerZ);
      uvs.push(u, v);
    });
    const first = ribbon * 4;
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
};
