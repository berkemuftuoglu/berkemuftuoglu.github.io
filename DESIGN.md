# Design

## Concept: Night flight

1. The page is one night flight. A dark, lit, solid Earth fills the viewport in real three.js 3D and stays fixed behind everything.
2. Scrolling flies the camera low over the surface along great-circle routes, one way: descent into Istanbul where he went to school, the move to London, then the long leg to Dubai. Each route stays drawn behind you as a glowing arc.
3. On the ground the camera slows and the page shows one thing at a time: a logo, a title, dates, a place, at most one short line.
4. Between places the only DOM is the next city's name, set enormous, bending with scroll speed.
5. After Dubai the camera rises to a top-down view of the whole route and the legs redraw, each city labelled on its point. Then it climbs into space; the skill logos sit among the stars with the Earth below, then contact over the horizon.

Feel: cockpit at night. Almost black, one warm light, big quiet type, brand-colour logos on light plates, each country named with its flag above the city. No boards, no signage, no cards, no boxes.

## Distinguishing features (beyond the 3D journey)

1. **Real sun.** The scene's sun sits at the true subsolar point for the visitor's current moment, so the day/night terminator on the globe is real. The DOM shows the live time in Dubai, his current city. (scene: light; director: clock)
2. **Velocity type.** City names are huge display type that shears and stretches with scroll velocity and settles with a spring. Transform only. (director)
3. **Throwable Earth.** In the hero and the outro the visitor can grab the globe, throw it, and watch it spin with inertia before it eases back on course. (scene)
4. **Descent intro.** On load the camera falls from high orbit towards Istanbul while the name resolves; under two seconds, skippable by scrolling. (scene: camera; director: type)

## Palette

```css
--ink: #06080b; /* page and space */
--night: #0d1218; /* ocean, raised surfaces */
--land: #1a222c; /* land on the night side */
--bone: #ece7db; /* text */
--haze: #8b929c; /* secondary text */
--line: #232b35; /* hairlines */
--beacon: #ff6a2b; /* the one accent: routes, the aircraft, active marks */
--citylight: #ffc98a; /* city lights and place beacons, scene only */
--limb: #7fb4ff; /* atmosphere rim, scene only, thin */
```

One accent only: `--color-beacon` (aliased to `--beacon` for the scene) is the single place to change it. Logos keep their real brand colours and sit on a light plate (`--color-plate`), because brand palettes assume a light ground and several marks are near-black.

## Type (self-hosted through `next/font`)

- **B612**, the family designed for Airbus cockpit displays, is the only typeface. Bold capitals for the name, countries and cities; bold mixed case for titles; regular for text.
- Dates, years, coordinates and labels are B612 bold in small letterspaced capitals with tabular figures; year ranges are set a step larger than other labels.

CSS variable: `--font-b612`. `--letter-width` is the average advance of a bold capital; sizes that must fit the viewport derive from it.

## Layout rules shared by DOM and scene

- The canvas is `position: fixed`, full viewport, behind the DOM. The DOM never paints an opaque background over it.
- Wide viewports (≥ 900px): DOM content sits in the left 40%. The scene keeps its subject (city beacon, aircraft) in the right 60%.
- Narrow viewports: DOM content sits in the bottom 45%. The scene keeps its subject in the top 55%.
- Hero: name bottom-left, Earth large and cropped by the right/top edge.
- Skills and contact: content sits in the top 45% of the viewport; the Earth stays below it.
- Progress 0..1 covers the whole page, tail included. It follows the viewport centre, so it runs from about 0.03 to about 0.97.

## Chapters

`src/content/journey.ts` is the source of truth (`JOURNEY`, with `travel`, `dwell` and `stopSpans` in 0..1 progress).

| #   | id              | Place              | Lat, Lon         | Years       | Content                                                           |
| --- | --------------- | ------------------ | ---------------- | ----------- | ----------------------------------------------------------------- |
| –   | intro           | high orbit         | –                | –           | Hero: name, "Product-oriented engineer", "Now at Emirates, Dubai" |
| 0   | `istanbul-2016` | Istanbul, Türkiye  | 41.0082, 28.9784 | 2016 – 2020 | The Koç School (education)                                        |
| 1   | `london-2020`   | London, UK         | 51.5074, -0.1278 | 2020 – 2026 | KCL BSc · Getir · Teaching · UCL MSc · NetraScale · Nossa Data    |
| 2   | `dubai-2026`    | Dubai, UAE         | 25.2048, 55.2708 | 2026 – now  | Emirates, Technology Associate                                    |
| –   | recap           | top-down, north up | –                | –           | `RECAP_SPAN`: the three cities labelled on their points           |
| –   | outro           | climbing           | –                | –           | No DOM (`OUTRO_SPAN`): the camera rises from Dubai into space     |
| –   | skills          | space, Earth below | –                | –           | `SKILLS_SPAN`: skill logos against stars                          |
| –   | contact         | horizon            | –                | –           | `CONTACT_SPAN`: email, LinkedIn, GitHub, Dubai time               |

## Scene contract

```ts
// src/scene/index.ts
export const JourneyScene: (props: {
  chapters: readonly TimedChapter[]; // JOURNEY
  progressRef: RefObject<number>; // 0..1, written every frame by the DOM scroll loop, no re-renders
  activeChapter: number; // index into chapters, -1 in the intro; changes rarely
}) => ReactNode;
```

- Mounted by `src/ui/scene-mount.tsx` via `next/dynamic` with `ssr: false`, inside a fixed full-viewport wrapper.
- The scene must not render at all when `prefers-reduced-motion` is set or WebGL is missing; the mount handles that and shows a static fallback, so the scene can assume both are fine.
- Budget: 60fps on Intel Iris Xe. DPR ≤ 1.5, no post-processing stack, pause when the tab is hidden.
