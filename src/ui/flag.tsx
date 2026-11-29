import type { ReactNode } from 'react';

import type { CountryCode } from '@/content/journey';

/** A small national flag. Decorative: the country name always sits next to it as text. */
export const Flag = ({ code }: { code: CountryCode }): ReactNode => (
  // A plain <img>: next/image adds nothing for a 500-byte SVG in a static export.
  // eslint-disable-next-line @next/next/no-img-element
  <img className="flag" src={`/flags/${code}.svg`} alt="" decoding="async" width={40} height={30} />
);
