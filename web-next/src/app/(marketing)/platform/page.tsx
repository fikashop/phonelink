import type { Metadata } from 'next';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import ProductMock from '@/components/marketing/ProductMock';
import { PLATFORM_PAGES } from '@/lib/marketing';

export const metadata: Metadata = {
  title: 'Platform Overview',
  description:
    'Manage, secure and monitor your Android fleet with PhoneLink: enrollment, device management, remote operations, monitoring, and scoped API access.',
};

export default function PlatformOverviewPage() {
  return (
    <div className="mkt-page">
      <section className="mkt-hero mkt-hero--page">
        <div className="mkt-wrap mkt-hero-grid">
          <div className="mkt-hero-copy">
            <h1>More than device monitoring. Complete device operations.</h1>
            <p className="mkt-lede">
              Enrollment, administration, remote commands, monitoring, and integrations, in one
              platform around the phones your organisation already runs.
            </p>
            <div className="mkt-actions">
              <Link className="mkt-btn mkt-btn--primary" href="/platform/device-management">
                Explore Device Management <PortalIcon name="arrow-right" />
              </Link>
              <Link className="mkt-btn mkt-btn--quiet" href="/request-demo">Book a fleet walkthrough</Link>
            </div>
          </div>
          <ProductMock variant="devices" />
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="platform-cards-heading">
        <div className="mkt-wrap">
          <div className="mkt-section-head">
            <h2 id="platform-cards-heading">The platform, area by area</h2>
            <p>Each area below is a working part of the current PhoneLink console and API. Open one to see exactly what it does today.</p>
          </div>
          <div className="mkt-card-grid mkt-card-grid--3">
            {PLATFORM_PAGES.map((p) => (
              <article className="mkt-card" key={p.path}>
                <h3>{p.navLabel}</h3>
                <p>{p.metaDescription}</p>
                <Link href={p.path} className="mkt-text-link">
                  {p.navLabel} <PortalIcon name="arrow-right" />
                </Link>
              </article>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
