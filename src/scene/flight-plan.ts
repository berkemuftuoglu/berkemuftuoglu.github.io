import { Vector3 } from 'three';

import type { Span, TimedChapter } from '@/content/journey';
import {
  easeInOutSine,
  getBearing,
  inverseLerp,
  lerp,
  shortestAngle,
  smoothstep,
  toUnitVector,
  writeTangentFrame,
} from '@/scene/geo';

/**
 * A camera described relative to the ground it is looking at, so every shot can be blended
 * with every other one: it sits `distance` behind the focus along `bearing`, `pitch` above
 * the local horizon, then pitches up by `tilt`.
 */
export interface CameraPose {
  /** Unit vector to the point on the surface below the subject. */
  focus: Vector3;
  /** Height of the subject above the surface, in earth radii. */
  lift: number;
  bearing: number;
  distance: number;
  pitch: number;
  tilt: number;
}

export interface LegPath {
  writeGround: ({ t, target }: { t: number; target: Vector3 }) => void;
  getAltitude: (t: number) => number;
  /** 0 on the runway to 1 at cruising height. */
  getClimb: (t: number) => number;
  getBearing: (t: number) => number;
}

/** One flight between two different places. */
export interface Leg {
  path: LegPath;
  span: Span;
  /** Indices into the plan's `places`. */
  fromPlace: number;
  toPlace: number;
}

export interface FlightState {
  pose: CameraPose;
  /** Flown fraction of each leg, 0..1, in `legs` order. */
  legProgress: number[];
  /** Index of the leg in the air, or -1 on the ground. */
  activeLeg: number;
  aircraftPresence: number;
  /** 0..1: how much of the origin's and the destination's beacon is drawn during a flight. */
  departureBeacon: number;
  arrivalBeacon: number;
  /** 1 while the camera is at the hero orbit. */
  heroWeight: number;
  /** 1 while the camera is flying with the aircraft, alongside or overhead. */
  overheadWeight: number;
  /** 1 while the camera holds the wide cruise view. */
  wideWeight: number;
  /** 1 while the camera holds the top-down map of the whole journey. */
  recapWeight: number;
  /** 0..1: the drawn routes fade out and back while the recap winds them back to redraw. */
  routeOpacity: number;
  /** 1 once the camera has climbed off the Earth into space. */
  spaceWeight: number;
  /** 1 once the camera has settled on the closing horizon. */
  contactWeight: number;
}

/** The scroll spans after the last place: the recap map, the climb, the skills and contact. */
export interface TailSpans {
  recap: Span;
  outro: Span;
  skills: Span;
  contact: Span;
}

export interface FlightPlan {
  places: readonly Vector3[];
  placeOfChapter: readonly number[];
  legs: readonly Leg[];
  createState: () => FlightState;
  sample: ({ progress, state }: { progress: number; state: FlightState }) => void;
}

interface Shot {
  distance: number;
  pitch: number;
  tilt: number;
}

interface Station {
  place: Vector3;
  arriveBearing: number;
  departBearing: number;
  /** Index into `legs` of the flight that lands here, or -1 when there is none. */
  legIndex: number;
}

const HERO_FOCUS = toUnitVector({ latitude: 33, longitude: 24 });
const HERO_SHOT: Shot = { distance: 1.72, pitch: 1.25, tilt: 0 };
const GROUND_SHOT: Shot = { distance: 0.34, pitch: 0.3, tilt: 0.03 };
/** Air-to-air: off the wing and close enough to read the windows, with the horizon behind. */
const ALONGSIDE_SHOT: Shot = { distance: 0.062, pitch: 0.24, tilt: 0.02 };
/**
 * The cruise: high and well back, looking down past the aircraft across a wide stretch of the
 * Earth to the curve of the horizon.
 */
const WIDE_SHOT: Shot = { distance: 0.62, pitch: 0.7, tilt: 0.03 };
/** Straight down on the middle of the journey from high enough to hold every city in frame. */
const RECAP_SHOT: Shot = { distance: 1.2, pitch: 1.5, tilt: 0 };
/**
 * Fractions of the recap span, agreed with the page: the camera is still from the first, and
 * the legs have redrawn by the second. The page's labels rely on nothing moving after the rise.
 */
const RECAP_RISE = 0.2;
const RECAP_REDRAWN = 0.58;
/** High over the journey and pitched up, so the Earth is an arc along the bottom of a starry sky. */
const SPACE_SHOT: Shot = { distance: 1.7, pitch: 1.5, tilt: 0.43 };
const CONTACT_SHOT: Shot = { distance: 1.45, pitch: 1.5, tilt: 0.455 };

/** How far the camera swings round a city when there is no next flight to line up with. */
const IDLE_SWING = 0.8;
/** From space north stays up, so the map of the journey reads the way an atlas would show it. */
const SPACE_BEARING = 0;
const SPACE_DRIFT = 0.05;
/**
 * How far south of the middle of the journey the space camera hangs, in radians. The view is
 * pitched up at the stars, so the cities have to sit between the camera and the northern limb.
 */
const SPACE_SOUTHING = 0.62;
/** Close above and behind the fin, low enough that the hull leads the eye to the horizon ahead. */
const TAIL_SHOT: Shot = { distance: 0.058, pitch: 0.36, tilt: 0.05 };
/** How far round to the side the camera comes for the close pass, in radians off the tail. */
const ALONGSIDE_YAW = 1.15;
/** Turns the wide view so the aircraft flies towards the upper right, clear of the text. */
const WIDE_YAW = 0.45;
/** The page ends partway through the contact span, so the last move finishes early in it. */
const CONTACT_SETTLE = 0.3;
const CRUISE_ALTITUDE_BASE = 0.012;
const CRUISE_ALTITUDE_PER_RADIAN = 0.05;
/** Sideways bulge of a route, so the flight out and the flight back do not overlap. */
const BOW_PER_RADIAN = 0.16;
const REPEAT_WIDENING = 0.55;
const BEARING_STEP = 0.004;
/** Fractions of a leg at which each phase of the flight begins or ends. */
const TAKE_OFF_ROLL = 0.05;
const TOP_OF_CLIMB = 0.32;
const TOP_OF_DESCENT = 0.66;
const TOUCHDOWN = 0.97;
/** Gentle rise and fall in cruise, as a fraction of cruising height. */
const CRUISE_SWELL = 0.07;

const createLegPath = ({
  from,
  to,
  repeat,
}: {
  from: Vector3;
  to: Vector3;
  /** How many earlier legs flew this same direction; each repeat swings wider and higher. */
  repeat: number;
}): LegPath => {
  const angle = from.angleTo(to);
  const axis = new Vector3().crossVectors(from, to).normalize();
  const widening = 1 + REPEAT_WIDENING * repeat;
  const peakAltitude = (CRUISE_ALTITUDE_BASE + CRUISE_ALTITUDE_PER_RADIAN * angle) * widening;
  const bow = BOW_PER_RADIAN * angle * widening;
  const point = new Vector3();
  const ahead = new Vector3();

  const writeGround = ({ t, target }: { t: number; target: Vector3 }): void => {
    // The great circle, pushed to the right of the direction of travel (which is -axis).
    target
      .copy(from)
      .applyAxisAngle(axis, angle * t)
      .addScaledVector(axis, -bow * Math.sin(Math.PI * t))
      .normalize();
  };

  // A roll along the runway, a climb-out, a long level cruise, then the descent to touchdown.
  const getClimb = (t: number): number =>
    smoothstep({ from: TAKE_OFF_ROLL, to: TOP_OF_CLIMB, value: t }) *
    (1 - smoothstep({ from: TOP_OF_DESCENT, to: TOUCHDOWN, value: t }));

  return {
    writeGround,
    getAltitude: (t) =>
      peakAltitude * getClimb(t) * (1 - CRUISE_SWELL * Math.sin(3 * Math.PI * t) ** 2),
    getClimb,
    getBearing: (t) => {
      const start = Math.min(t, 1 - BEARING_STEP);
      writeGround({ t: start, target: point });
      writeGround({ t: start + BEARING_STEP, target: ahead });
      return getBearing({ point, direction: ahead.sub(point) });
    },
  };
};

const isSamePlace = ({ a, b }: { a: TimedChapter; b: TimedChapter }): boolean =>
  a.coordinates.latitude === b.coordinates.latitude &&
  a.coordinates.longitude === b.coordinates.longitude;

const writeShot = ({
  pose,
  from,
  to,
  t,
}: {
  pose: CameraPose;
  from: Shot;
  to: Shot;
  t: number;
}): void => {
  pose.distance = lerp({ from: from.distance, to: to.distance, t });
  pose.pitch = lerp({ from: from.pitch, to: to.pitch, t });
  pose.tilt = lerp({ from: from.tilt, to: to.tilt, t });
};

/** Moves a pose that already holds one shot part of the way to another. */
const writeShotOver = ({ pose, to, t }: { pose: CameraPose; to: Shot; t: number }): void => {
  pose.distance = lerp({ from: pose.distance, to: to.distance, t });
  pose.pitch = lerp({ from: pose.pitch, to: to.pitch, t });
  pose.tilt = lerp({ from: pose.tilt, to: to.tilt, t });
};

/**
 * Turns the timeline into a camera path: an orbit for the hero, a dive to the first city, a slow
 * swing round each city while its stops are read, a bird's-eye flight for every change of place,
 * then a climb into space for the skills and a last settle over the horizon.
 */
export const createFlightPlan = ({
  chapters,
  tail,
}: {
  chapters: readonly TimedChapter[];
  tail: TailSpans;
}): FlightPlan => {
  const places: Vector3[] = [];
  const placeOfChapter: number[] = [];
  // Ordered accumulation: a revisited city reuses the index of its first visit.
  chapters.forEach((chapter, index) => {
    const firstVisit = chapters.findIndex((other) => isSamePlace({ a: other, b: chapter }));
    const known = firstVisit < index ? placeOfChapter[firstVisit] : undefined;
    if (known !== undefined) {
      placeOfChapter.push(known);
      return;
    }
    places.push(toUnitVector(chapter.coordinates));
    placeOfChapter.push(places.length - 1);
  });

  const legs: Leg[] = [];
  const legIntoChapter = chapters.map((chapter, index) => {
    const previous = chapters[index - 1];
    if (previous === undefined || isSamePlace({ a: previous, b: chapter })) {
      return -1;
    }
    const repeat = chapters.filter(
      (other, otherIndex) =>
        otherIndex > 0 &&
        otherIndex < index &&
        isSamePlace({ a: other, b: chapter }) &&
        isSamePlace({ a: chapters[otherIndex - 1] ?? other, b: previous }),
    ).length;
    legs.push({
      path: createLegPath({
        from: toUnitVector(previous.coordinates),
        to: toUnitVector(chapter.coordinates),
        repeat,
      }),
      span: chapter.travel,
      fromPlace: placeOfChapter[index - 1] ?? 0,
      toPlace: placeOfChapter[index] ?? 0,
    });
    return legs.length - 1;
  });

  const stations: Station[] = [];
  // Ordered accumulation: a city with no flight in inherits the previous city's heading.
  chapters.forEach((chapter, index) => {
    const legIn = legs[legIntoChapter[index] ?? -1];
    const legOut = legs[legIntoChapter[index + 1] ?? -1];
    const departure = legOut?.path.getBearing(0);
    const previous = stations[index - 1];
    const arriveBearing =
      legIn?.path.getBearing(1) ?? previous?.departBearing ?? (departure ?? 0) - IDLE_SWING;
    stations.push({
      place: toUnitVector(chapter.coordinates),
      arriveBearing,
      departBearing: departure ?? arriveBearing + IDLE_SWING,
      legIndex: legIntoChapter[index] ?? -1,
    });
  });

  const writeHero = (state: FlightState): void => {
    state.pose.focus.copy(HERO_FOCUS);
    state.pose.lift = 0;
    state.pose.bearing = 0;
    writeShot({ pose: state.pose, from: HERO_SHOT, to: HERO_SHOT, t: 0 });
    state.heroWeight = 1;
  };

  const writeDescent = ({
    state,
    station,
    t,
  }: {
    state: FlightState;
    station: Station;
    t: number;
  }): void => {
    const eased = easeInOutSine(t);
    state.pose.focus.copy(HERO_FOCUS).lerp(station.place, eased).normalize();
    state.pose.lift = 0;
    state.pose.bearing = shortestAngle({ from: 0, to: station.arriveBearing }) * eased;
    writeShot({ pose: state.pose, from: HERO_SHOT, to: GROUND_SHOT, t: eased });
    state.heroWeight = 1 - eased;
  };

  const writeFlight = ({
    state,
    station,
    t,
  }: {
    state: FlightState;
    station: Station;
    t: number;
  }): void => {
    const leg = legs[station.legIndex];
    if (leg === undefined) {
      state.pose.focus.copy(station.place);
      state.pose.lift = 0;
      state.pose.bearing = station.arriveBearing;
      writeShot({ pose: state.pose, from: GROUND_SHOT, to: GROUND_SHOT, t: 0 });
      return;
    }
    const eased = easeInOutSine(t);
    // Five shots, each handed to the next as the leg is scrolled through:
    // alongside for the take-off and climb-out, a wide establishing view for the cruise, in
    // close above the tail looking along the hull at the way ahead, the other side of the
    // aircraft on short finals, then down to the city.
    const takeOff =
      smoothstep({ from: 0.008, to: 0.06, value: eased }) *
      (1 - smoothstep({ from: 0.21, to: 0.33, value: eased }));
    const wide =
      smoothstep({ from: 0.22, to: 0.36, value: eased }) *
      (1 - smoothstep({ from: 0.5, to: 0.62, value: eased }));
    const overTail =
      smoothstep({ from: 0.5, to: 0.62, value: eased }) *
      (1 - smoothstep({ from: 0.72, to: 0.84, value: eased }));
    const finals =
      smoothstep({ from: 0.74, to: 0.86, value: eased }) *
      (1 - smoothstep({ from: 0.93, to: 0.995, value: eased }));
    leg.path.writeGround({ t: eased, target: state.pose.focus });
    state.pose.lift = leg.path.getAltitude(eased);
    state.pose.bearing =
      leg.path.getBearing(eased) -
      ALONGSIDE_YAW * takeOff -
      WIDE_YAW * wide +
      ALONGSIDE_YAW * finals;
    writeShot({ pose: state.pose, from: GROUND_SHOT, to: ALONGSIDE_SHOT, t: takeOff });
    writeShotOver({ pose: state.pose, to: WIDE_SHOT, t: wide });
    writeShotOver({ pose: state.pose, to: TAIL_SHOT, t: overTail });
    writeShotOver({ pose: state.pose, to: ALONGSIDE_SHOT, t: finals });
    state.overheadWeight = Math.max(takeOff, wide, overTail, finals);
    state.wideWeight = wide;
    state.activeLeg = station.legIndex;
    // The city's pillar steps aside first, then the aircraft appears where it stood; on arrival
    // the aircraft goes before the pillar returns. They are never drawn through each other.
    state.aircraftPresence =
      smoothstep({ from: 0.012, to: 0.035, value: t }) *
      (1 - smoothstep({ from: 0.965, to: 0.988, value: t }));
    state.departureBeacon =
      1 -
      smoothstep({ from: 0, to: 0.012, value: t }) +
      smoothstep({ from: 0.3, to: 0.42, value: t });
    state.arrivalBeacon =
      1 -
      smoothstep({ from: 0.84, to: 0.92, value: t }) +
      smoothstep({ from: 0.988, to: 1, value: t });
  };

  const writeDwell = ({
    state,
    station,
    t,
  }: {
    state: FlightState;
    station: Station;
    t: number;
  }): void => {
    const swing = shortestAngle({ from: station.arriveBearing, to: station.departBearing });
    state.pose.focus.copy(station.place);
    state.pose.lift = 0;
    state.pose.bearing = station.arriveBearing + swing * easeInOutSine(t);
    writeShot({ pose: state.pose, from: GROUND_SHOT, to: GROUND_SHOT, t: 0 });
  };

  const spaceFocus = places.reduce((sum, place) => sum.add(place), new Vector3()).normalize();
  if (spaceFocus.lengthSq() === 0) {
    spaceFocus.copy(HERO_FOCUS);
  }
  const spaceNorth = new Vector3();
  writeTangentFrame({ point: spaceFocus, north: spaceNorth, east: new Vector3() });
  spaceFocus
    .multiplyScalar(Math.cos(SPACE_SOUTHING))
    .addScaledVector(spaceNorth, -Math.sin(SPACE_SOUTHING));

  /** The climb leaves the last city for a point from which the whole journey is in view. */
  const recapFocus = places.reduce((sum, place) => sum.add(place), new Vector3()).normalize();
  if (recapFocus.lengthSq() === 0) {
    recapFocus.copy(HERO_FOCUS);
  }

  /**
   * The recap: rise from the last city to a north-up map of the whole journey while the drawn
   * routes fade away, then draw each leg again in order and hold.
   */
  const writeRecap = ({
    state,
    station,
    progress,
  }: {
    state: FlightState;
    station: Station;
    progress: number;
  }): void => {
    const t = inverseLerp({ from: tail.recap.start, to: tail.recap.end, value: progress });
    const rise = easeInOutSine(inverseLerp({ from: 0, to: RECAP_RISE, value: t }));
    state.pose.focus.copy(station.place).lerp(recapFocus, rise).normalize();
    state.pose.lift = 0;
    state.pose.bearing =
      station.departBearing + shortestAngle({ from: station.departBearing, to: 0 }) * rise;
    writeShot({ pose: state.pose, from: GROUND_SHOT, to: RECAP_SHOT, t: rise });
    state.recapWeight = rise;

    // The old lines fade out, are wound back while invisible, and come back as they redraw.
    const rewind = RECAP_RISE * 0.85;
    state.routeOpacity =
      t < rewind
        ? 1 - smoothstep({ from: RECAP_RISE * 0.3, to: rewind, value: t })
        : smoothstep({ from: rewind, to: RECAP_RISE, value: t });
    if (t >= rewind) {
      const perLeg = (RECAP_REDRAWN - RECAP_RISE) / Math.max(1, legs.length);
      legs.forEach((_leg, index) => {
        const from = RECAP_RISE + index * perLeg;
        state.legProgress[index] = easeInOutSine(
          inverseLerp({ from, to: from + perLeg, value: t }),
        );
      });
    }
  };

  /** The climb, the skills and the contact pane: up from the recap map into space. */
  const writeTail = ({ state, progress }: { state: FlightState; progress: number }): void => {
    const climb = easeInOutSine(
      inverseLerp({ from: tail.outro.start, to: tail.outro.end, value: progress }),
    );
    const drift = inverseLerp({ from: tail.outro.end, to: tail.contact.end, value: progress });
    const settle = easeInOutSine(
      inverseLerp({
        from: tail.contact.start,
        to: lerp({ from: tail.contact.start, to: tail.contact.end, t: CONTACT_SETTLE }),
        value: progress,
      }),
    );
    state.pose.focus.copy(recapFocus).lerp(spaceFocus, climb).normalize();
    state.pose.lift = 0;
    state.pose.bearing = SPACE_BEARING + SPACE_DRIFT * drift;
    if (settle > 0) {
      writeShot({ pose: state.pose, from: SPACE_SHOT, to: CONTACT_SHOT, t: settle });
    } else {
      writeShot({ pose: state.pose, from: RECAP_SHOT, to: SPACE_SHOT, t: climb });
    }
    state.recapWeight = 1 - climb;
    state.spaceWeight = climb;
    state.contactWeight = settle;
  };

  const sample = ({ progress, state }: { progress: number; state: FlightState }): void => {
    legs.forEach((leg, index) => {
      state.legProgress[index] = easeInOutSine(
        inverseLerp({ from: leg.span.start, to: leg.span.end, value: progress }),
      );
    });
    state.activeLeg = -1;
    state.aircraftPresence = 0;
    state.departureBeacon = 1;
    state.arrivalBeacon = 1;
    state.heroWeight = 0;
    state.overheadWeight = 0;
    state.wideWeight = 0;
    state.recapWeight = 0;
    state.routeOpacity = 1;
    state.spaceWeight = 0;
    state.contactWeight = 0;

    const first = chapters[0];
    const firstStation = stations[0];
    const lastStation = stations.at(-1);
    if (first === undefined || firstStation === undefined || lastStation === undefined) {
      writeHero(state);
      return;
    }
    if (progress < first.travel.start) {
      writeHero(state);
      return;
    }

    const index = chapters.findIndex((chapter) => progress < chapter.dwell.end);
    const chapter = chapters[index];
    const station = stations[index];
    if (chapter === undefined || station === undefined) {
      if (progress < tail.recap.end) {
        writeRecap({ state, station: lastStation, progress });
      } else {
        writeTail({ state, progress });
      }
      return;
    }
    if (progress < chapter.travel.end) {
      const t = inverseLerp({
        from: chapter.travel.start,
        to: chapter.travel.end,
        value: progress,
      });
      if (index === 0) {
        writeDescent({ state, station, t });
      } else {
        writeFlight({ state, station, t });
      }
      return;
    }
    writeDwell({
      state,
      station,
      t: inverseLerp({ from: chapter.dwell.start, to: chapter.dwell.end, value: progress }),
    });
  };

  return {
    places,
    placeOfChapter,
    legs,
    createState: () => ({
      pose: { focus: HERO_FOCUS.clone(), lift: 0, bearing: 0, ...HERO_SHOT },
      legProgress: legs.map(() => 0),
      activeLeg: -1,
      aircraftPresence: 0,
      departureBeacon: 1,
      arrivalBeacon: 1,
      heroWeight: 1,
      overheadWeight: 0,
      wideWeight: 0,
      recapWeight: 0,
      routeOpacity: 1,
      spaceWeight: 0,
      contactWeight: 0,
    }),
    sample,
  };
};
