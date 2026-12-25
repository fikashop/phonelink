import type { MetadataRoute } from 'next';
import { MARKETING_ROUTES } from '@/lib/marketing';

const BASE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://phonelink.fikashop.app').replace(/\/+$/, '');

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const paths = Array.from(
    new Set([
      ...MARKETING_ROUTES.filter(
        (p) => !['/privacy', '/terms', '/company/about', '/company/contact'].includes(p),
      ),
      '/docs',
    ]),
  );
  return paths.map((path) => ({
    url: `${BASE}${path === '/' ? '' : path}` || BASE,
    lastModified: now,
    changeFrequency: path === '/' ? 'weekly' : 'monthly',
    priority: path === '/' ? 1 : path.split('/').length <= 2 ? 0.8 : 0.6,
  }));
}
