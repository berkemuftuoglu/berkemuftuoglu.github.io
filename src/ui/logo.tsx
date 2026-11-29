import type { CSSProperties, ReactNode } from 'react';

/** Rem. Every plate has the same height; the mark fills it or stops at the width cap. */
const MARK_HEIGHT = 3.25;
const MARK_MAX_WIDTH = 11;

/**
 * A logo in its own brand colours on a light plate. Brand palettes assume a light ground and
 * several marks are near-black, so the plate is what lets every one of them keep its real colours
 * on the night background. Purely visual: the name is always in adjacent text.
 */
export const Logo = ({
  src,
  aspect,
  scale = 1,
}: {
  src: string;
  /** Width over height of the artwork. */
  aspect: number;
  scale?: number;
}): ReactNode => {
  const width = Math.min(MARK_HEIGHT * aspect, MARK_MAX_WIDTH) * scale;
  const plateStyle = { '--logo-scale': scale } as CSSProperties;
  const markStyle: CSSProperties = { width: `${width.toFixed(3)}rem`, aspectRatio: String(aspect) };

  return (
    <span className="logo" style={plateStyle}>
      {/* A plain <img>: next/image adds nothing for a small SVG in a static export. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" decoding="async" style={markStyle} />
    </span>
  );
};
