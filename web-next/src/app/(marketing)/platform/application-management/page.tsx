import type { Metadata } from 'next';
import FeaturePage from '@/components/marketing/FeaturePage';
import { PLATFORM_PAGES } from '@/lib/marketing';

const data = PLATFORM_PAGES.find((p) => p.path === '/platform/application-management')!;
export const metadata: Metadata = { title: data.metaTitle, description: data.metaDescription };
export default function Page() { return <FeaturePage data={data} />; }
