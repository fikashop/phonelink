import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import MarketingNav from '@/components/marketing/MarketingNav';
import MarketingFooter from '@/components/marketing/MarketingFooter';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});

export const metadata: Metadata = {
  title: {
    default: 'PhoneLink — Android Device Management',
    template: '%s | PhoneLink',
  },
  description:
    'PhoneLink is an enterprise Android device management platform to manage, secure and monitor your business devices from one console.',
};

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${inter.variable} mkt-shell`}>
      <a className="mkt-skip" href="#mkt-content">Skip to content</a>
      <MarketingNav />
      <main id="mkt-content">{children}</main>
      <MarketingFooter />
    </div>
  );
}
