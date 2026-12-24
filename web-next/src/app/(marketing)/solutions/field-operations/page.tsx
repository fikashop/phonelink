import type { Metadata } from 'next';
import FeaturePage from '@/components/marketing/FeaturePage';
import { SOLUTION_PAGES } from '@/lib/marketing';

const data = SOLUTION_PAGES.find((p) => p.path === '/solutions/field-operations')!;
export const metadata: Metadata = { title: data.metaTitle, description: data.metaDescription };
export default function Page() { return <FeaturePage data={data} />; }
