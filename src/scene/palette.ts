import { Color } from 'three';

export interface Palette {
  ink: Color;
  ocean: Color;
  land: Color;
  bone: Color;
  beacon: Color;
  cityLight: Color;
  limb: Color;
  /** Sunlit surfaces. Scene-only: the same slate hues as the night side, raised by the sun. */
  oceanLit: Color;
  landLit: Color;
  coast: Color;
  /** Low sunlight on land and the sun's own halo. Fixed: it is the sun's colour, not the accent. */
  dusk: Color;
}

/** Mirrors the palette in DESIGN.md, used when a custom property is missing from the page. */
const FALLBACK = {
  '--ink': '#06080b',
  '--night': '#0d1218',
  '--land': '#1a222c',
  '--bone': '#ece7db',
  '--beacon': '#ff6a2b',
  '--citylight': '#ffc98a',
  '--limb': '#7fb4ff',
} as const;

const OCEAN_LIT = '#11253d';
const LAND_LIT = '#5f5d59';
const COAST = '#4a5d73';
const DUSK = '#e0a868';

/**
 * Copies `next` into `palette` colour by colour. Every material holds the same Color objects,
 * so this recolours the whole scene in place without rebuilding anything.
 */
export const updatePalette = ({ palette, next }: { palette: Palette; next: Palette }): void => {
  (Object.keys(palette) as (keyof Palette)[]).forEach((key) => {
    palette[key].copy(next[key]);
  });
};

/** Reads the page palette from CSS custom properties so the scene and the DOM share one source. */
export const readPalette = (element: Element): Palette => {
  const style = getComputedStyle(element);
  const read = (name: keyof typeof FALLBACK): Color => {
    const value = style.getPropertyValue(name).trim();
    return new Color(value === '' ? FALLBACK[name] : value);
  };
  return {
    ink: read('--ink'),
    ocean: read('--night'),
    land: read('--land'),
    bone: read('--bone'),
    beacon: read('--beacon'),
    cityLight: read('--citylight'),
    limb: read('--limb'),
    oceanLit: new Color(OCEAN_LIT),
    landLit: new Color(LAND_LIT),
    coast: new Color(COAST),
    dusk: new Color(DUSK),
  };
};
