import type { Metadata, Viewport } from 'next';
import { B612 } from 'next/font/google';
import type { ReactNode } from 'react';

import { CONTACT_LINKS, PROFILE } from '@/content/profile';
import { MOTION_GATE_SCRIPT } from '@/ui/motion-gate';

import '@/styles/globals.css';

const b612 = B612({
  subsets: ['latin'],
  weight: ['400', '700'],
  variable: '--font-b612',
  display: 'swap',
});

const title = `${PROFILE.name} · ${PROFILE.positioning}`;
const description = `${PROFILE.positioning}. Now at ${PROFILE.current.employer}, ${PROFILE.current.city}.`;

export const metadata: Metadata = {
  metadataBase: new URL(PROFILE.siteUrl),
  title,
  description,
  alternates: { canonical: '/' },
  openGraph: {
    type: 'profile',
    url: '/',
    siteName: PROFILE.name,
    title,
    description,
    firstName: PROFILE.givenName,
    lastName: PROFILE.familyName,
  },
  twitter: { card: 'summary_large_image', title, description },
};

/** schema.org description of the person, so search engines can tie the site to his profiles. */
const PERSON_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'Person',
  name: PROFILE.name,
  jobTitle: PROFILE.current.title,
  worksFor: { '@type': 'Organization', name: PROFILE.current.employer },
  url: PROFILE.siteUrl,
  sameAs: CONTACT_LINKS.map((link) => link.href),
});

export const viewport: Viewport = {
  themeColor: '#06080b',
  colorScheme: 'dark',
};

const RootLayout = ({ children }: { children: ReactNode }): ReactNode => (
  // The gate script sets data-motion on <html> before hydration, so the attribute legitimately differs.
  <html lang="en" className={b612.variable} suppressHydrationWarning>
    <head>
      <script dangerouslySetInnerHTML={{ __html: MOTION_GATE_SCRIPT }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: PERSON_JSON_LD }} />
    </head>
    <body>{children}</body>
  </html>
);

export default RootLayout;
