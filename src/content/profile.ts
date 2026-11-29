/** Everything the page says outside the journey. Facts come from Berke's CV and LinkedIn. */

export interface Skill {
  name: string;
  /** Path under `public/`, in the technology's own brand colours. */
  logo: string;
}

export interface ContactLink {
  label: string;
  href: string;
}

export const PROFILE = {
  name: 'Berke Muftuoglu',
  givenName: 'Berke',
  familyName: 'Muftuoglu',
  positioning: 'Product-oriented engineer',
  current: {
    employer: 'Emirates',
    title: 'Technology Associate',
    city: 'Dubai',
    logo: '/logos/companies/emirates.svg',
    logoAspect: 1.45,
  },
  timeZone: 'Asia/Dubai',
  /** Where the site is published; metadata, robots.txt and the sitemap all point here. */
  siteUrl: 'https://berkemuftuoglu.com',
  email: 'berkemuftuoglu1@gmail.com',
} as const;

export const SKILLS: readonly Skill[] = [
  { name: 'TypeScript', logo: '/logos/tech/typescript.svg' },
  { name: 'Python', logo: '/logos/tech/python.svg' },
  { name: '.NET', logo: '/logos/tech/dotnet.svg' },
  { name: 'React', logo: '/logos/tech/react.svg' },
  { name: 'Next.js', logo: '/logos/tech/nextdotjs.svg' },
  { name: 'NestJS', logo: '/logos/tech/nestjs.svg' },
  { name: 'PostgreSQL', logo: '/logos/tech/postgresql.svg' },
  { name: 'AWS', logo: '/logos/tech/aws.svg' },
  { name: 'RabbitMQ', logo: '/logos/tech/rabbitmq.svg' },
  { name: 'Datadog', logo: '/logos/tech/datadog.svg' },
  { name: 'GitHub Actions', logo: '/logos/tech/githubactions.svg' },
  { name: 'Claude API', logo: '/logos/tech/claude.svg' },
];

export const CONTACT_LINKS: readonly ContactLink[] = [
  { label: 'LinkedIn', href: 'https://www.linkedin.com/in/berkemuftuoglu' },
  { label: 'GitHub', href: 'https://github.com/berkemuftuoglu' },
];
