# berke-journey

Berke Muftuoglu's personal site: one scroll-told night flight from Istanbul to London and on to Dubai, with his education and work attached to the places they happened.

## Stack

- Next.js (App Router, static export), React, TypeScript
- three.js for the Earth, the routes and the camera (`src/scene`)
- Tailwind CSS v4 for tokens, plain CSS for the layout
- No animation library: one `requestAnimationFrame` loop in `src/ui/scroll-loop.ts`

## How it fits together

- `src/content/journey.ts` holds the chapters, their coordinates and their slices of scroll progress. The DOM sizes its sections from it and the scene times the camera from it.
- `src/ui/journey-stage.tsx` owns a progress ref (0 to 1) that the scroll loop writes every frame and the scene reads, with no React re-renders.
- A small inline script (`src/ui/motion-gate.ts`) turns on the flown layout only when the visitor accepts motion and WebGL is available. Otherwise the page is a plain, fully visible document.
- `DESIGN.md` records the concept, palette, type and the contract between the DOM and the scene.

## Commands

```sh
pnpm install
pnpm dev      # http://localhost:3300
pnpm check    # type-check, lint (zero warnings), format check
pnpm build    # static export to out/
pnpm serve    # serve out/ on http://localhost:3300
```

## Deploy

Pushes to `main` run CI (`.github/workflows/ci.yml`) and then publish `out/` to GitHub Pages (`deploy.yml`). Pull requests run the same checks and attach the built site as an artifact. Dependabot opens grouped update PRs weekly.

## Credits

Typeface: B612 (SIL Open Font License), self-hosted through `next/font`. Technology marks from Devicon and Simple Icons, in their brand colours. Flags from flag-icons (MIT). Company and university logos belong to their owners.
