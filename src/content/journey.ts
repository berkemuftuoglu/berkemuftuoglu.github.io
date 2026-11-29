/**
 * The journey both layers read: the DOM renders the stops, the 3D scene flies between the places.
 * Every fact here comes from Berke's CV or LinkedIn.
 */

export type StopKind = 'work' | 'education';

export interface Organisation {
  name: string;
  /** Path under `public/`, in the organisation's own colours. */
  logo: string;
  /** Width over height of the logo artwork, used to size the mark inside its plate. */
  logoAspect: number;
}

export interface Stop {
  id: string;
  kind: StopKind;
  title: string;
  organisations: readonly Organisation[];
  dates: string;
  place: string;
  /** Short, concrete lines. Education and the current role carry at most one. */
  lines: readonly string[];
}

export interface Coordinates {
  latitude: number;
  longitude: number;
}

/** ISO 3166-1 alpha-2, lower case; matches the file names in `public/flags/`. */
export type CountryCode = 'tr' | 'gb' | 'ae';

export interface Chapter {
  id: string;
  city: string;
  country: string;
  countryCode: CountryCode;
  coordinates: Coordinates;
  years: string;
  stops: readonly Stop[];
}

/** A slice of the 0..1 scroll progress. */
export interface Span {
  start: number;
  end: number;
}

export interface TimedChapter extends Chapter {
  /** The flight into this place. For the first chapter it is the descent from orbit. */
  travel: Span;
  /** Time on the ground here; the union of `stopSpans`. */
  dwell: Span;
  /** One span per entry of `stops`, in the same order. */
  stopSpans: readonly Span[];
}

const KCL: Organisation = {
  name: "King's College London",
  logo: '/logos/companies/kcl.svg',
  logoAspect: 1.31,
};

const UCL: Organisation = {
  name: 'University College London',
  logo: '/logos/companies/ucl.svg',
  logoAspect: 3.56,
};

export const CHAPTERS: readonly Chapter[] = [
  {
    id: 'istanbul-2016',
    city: 'Istanbul',
    country: 'Türkiye',
    countryCode: 'tr',
    coordinates: { latitude: 41.0082, longitude: 28.9784 },
    years: '2016 – 2020',
    stops: [
      {
        id: 'koc-school',
        kind: 'education',
        title: 'IB and Turkish dual diploma',
        organisations: [
          { name: 'The Koç School', logo: '/logos/companies/koc.png', logoAspect: 4.22 },
        ],
        dates: '2016 – 2020',
        place: 'Istanbul',
        lines: [],
      },
    ],
  },
  {
    id: 'london-2020',
    city: 'London',
    country: 'United Kingdom',
    countryCode: 'gb',
    coordinates: { latitude: 51.5074, longitude: -0.1278 },
    years: '2020 – 2026',
    stops: [
      {
        id: 'kcl-bsc',
        kind: 'education',
        title: 'BSc Computer Science',
        organisations: [KCL],
        dates: 'Sep 2020 – May 2023',
        place: 'London',
        lines: ['First Class Honours.'],
      },
      {
        id: 'getir',
        kind: 'work',
        title: 'Software Engineer Intern',
        organisations: [{ name: 'Getir', logo: '/logos/companies/getir.svg', logoAspect: 2.27 }],
        dates: 'May – Jul 2022',
        place: 'London',
        lines: [
          'Production code for a .NET 6 microservices migration.',
          'RabbitMQ messaging between services.',
          'SQL Server query tuning, daily pair programming.',
        ],
      },
      {
        id: 'teaching',
        kind: 'work',
        title: 'Teaching Assistant',
        organisations: [KCL, UCL],
        dates: 'Sep 2022 – Apr 2024',
        place: 'London',
        lines: [
          "Haskell at King's; OOP, data structures and algorithms at UCL.",
          'Ran labs and gave code-level feedback.',
        ],
      },
      {
        id: 'ucl-msc',
        kind: 'education',
        title: 'MSc Emerging Digital Technologies',
        organisations: [UCL],
        dates: 'Sep 2023 – Nov 2024',
        place: 'London',
        lines: ['Merit.'],
      },
      {
        id: 'netrascale',
        kind: 'work',
        title: 'Student Researcher',
        organisations: [
          { name: 'NetraScale', logo: '/logos/companies/netrascale.svg', logoAspect: 14.08 },
        ],
        dates: 'Mar – Oct 2024',
        place: 'London',
        lines: [
          'Federated learning inside a Zero Trust framework.',
          'Built the Python system linking client nodes to a central aggregator.',
        ],
      },
      {
        id: 'nossa-data',
        kind: 'work',
        title: 'Data Automation Engineer',
        organisations: [
          { name: 'Nossa Data', logo: '/logos/companies/nossadata.svg', logoAspect: 6.47 },
        ],
        dates: 'Apr 2025 – Sep 2026',
        place: 'London',
        lines: [
          'Second engineer in a team of four.',
          'NestJS services, Next.js front ends and the AWS they run on.',
          'LLM workflows on the Claude and OpenAI APIs: manual document processing down over 80%.',
          'PostgreSQL on RDS; on call with Datadog.',
        ],
      },
    ],
  },
  {
    id: 'dubai-2026',
    city: 'Dubai',
    country: 'United Arab Emirates',
    countryCode: 'ae',
    coordinates: { latitude: 25.2048, longitude: 55.2708 },
    years: '2026 – now',
    stops: [
      {
        id: 'emirates',
        kind: 'work',
        title: 'Technology Associate',
        organisations: [
          { name: 'Emirates', logo: '/logos/companies/emirates.svg', logoAspect: 1.45 },
        ],
        dates: 'Sep 2026 – Present',
        place: 'Dubai, UAE',
        lines: [],
      },
    ],
  },
];

/**
 * Scroll lengths in viewport heights. The DOM sizes its sections from these and the scene
 * derives camera timing from the resulting spans, so the two layers cannot drift apart.
 */
export const SCROLL_LENGTHS = {
  intro: 1,
  travel: 0.8,
  stop: 0.9,
  recap: 1.5,
  outro: 0.8,
  skills: 1.1,
  contact: 0.9,
} as const;

const chaptersLength =
  CHAPTERS.length * SCROLL_LENGTHS.travel +
  CHAPTERS.flatMap((chapter) => chapter.stops).length * SCROLL_LENGTHS.stop;

const journeyLength =
  SCROLL_LENGTHS.intro +
  chaptersLength +
  SCROLL_LENGTHS.recap +
  SCROLL_LENGTHS.outro +
  SCROLL_LENGTHS.skills +
  SCROLL_LENGTHS.contact;

/** Height of the whole scroll-told page in viewport heights; progress 0..1 spans exactly this. */
export const JOURNEY_LENGTH = journeyLength;

const toSpan = ({ from, length }: { from: number; length: number }): Span => ({
  start: from / journeyLength,
  end: (from + length) / journeyLength,
});

const buildTimeline = (): readonly TimedChapter[] => {
  const timed: TimedChapter[] = [];
  let cursor = SCROLL_LENGTHS.intro;
  // Ordered accumulation: each chapter starts where the previous one ended.
  for (const chapter of CHAPTERS) {
    const travel = toSpan({ from: cursor, length: SCROLL_LENGTHS.travel });
    const dwellStart = cursor + SCROLL_LENGTHS.travel;
    const stopSpans = chapter.stops.map((_stop, index) =>
      toSpan({ from: dwellStart + index * SCROLL_LENGTHS.stop, length: SCROLL_LENGTHS.stop }),
    );
    cursor = dwellStart + chapter.stops.length * SCROLL_LENGTHS.stop;
    timed.push({
      ...chapter,
      travel,
      dwell: { start: travel.end, end: cursor / journeyLength },
      stopSpans,
    });
  }
  return timed;
};

/** Chapters with their scroll spans, between `INTRO_SPAN` and `RECAP_SPAN`. */
export const JOURNEY: readonly TimedChapter[] = buildTimeline();

/** The hero: from the top of the page to the first take-off. */
export const INTRO_SPAN: Span = toSpan({ from: 0, length: SCROLL_LENGTHS.intro });

const recapStart = SCROLL_LENGTHS.intro + chaptersLength;

/**
 * After the last place: the camera rises to a top-down view of the whole route and the legs
 * redraw. The DOM labels the three cities on their points for the held second half.
 */
export const RECAP_SPAN: Span = toSpan({ from: recapStart, length: SCROLL_LENGTHS.recap });

const outroStart = recapStart + SCROLL_LENGTHS.recap;

/** No DOM: the camera climbs from the recap view into space. */
export const OUTRO_SPAN: Span = toSpan({ from: outroStart, length: SCROLL_LENGTHS.outro });

/** Skills, shown against space with the Earth below. */
export const SKILLS_SPAN: Span = toSpan({
  from: outroStart + SCROLL_LENGTHS.outro,
  length: SCROLL_LENGTHS.skills,
});

/** Contact, the last pane; the page ends halfway through it, so it never fades out. */
export const CONTACT_SPAN: Span = toSpan({
  from: outroStart + SCROLL_LENGTHS.outro + SCROLL_LENGTHS.skills,
  length: SCROLL_LENGTHS.contact,
});

/** Index into `JOURNEY` of the chapter being flown to or dwelt in; -1 during the intro. */
export const getActiveChapter = (progress: number): number =>
  JOURNEY.findLastIndex((chapter) => progress >= chapter.travel.start);
