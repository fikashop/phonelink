import type { Metadata } from 'next';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import ProductMock from '@/components/marketing/ProductMock';
import { SOLUTION_PAGES } from '@/lib/marketing';

export const metadata: Metadata = {
  title: 'Solutions',
  description:
    'How organisations use PhoneLink Android device management: enterprise IT, retail, logistics, and field operations.',
};

export default function SolutionsOverviewPage() {
  return (
    <div className="mkt-page">
      <section className="mkt-hero mkt-hero--page">
        <div className="mkt-wrap mkt-hero-grid">
          <div className="mkt-hero-copy">
            <h1>Built for the devices that power your business.</h1>
            <p className="mkt-lede">
              Different operations put the same fleet problems in different places — a central
              console, enrolled per device, solves them the same way everywhere.
            </p>
            <div className="mkt-actions">
              <Link className="mkt-btn mkt-btn--primary" href="/platform">
                Explore the Platform <PortalIcon name="arrow-right" />
              </Link>
              <Link className="mkt-btn mkt-btn--quiet" href="/request-demo">Book a fleet walkthrough</Link>
            </div>
          </div>
          <ProductMock variant="monitoring" />
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="solutions-cards-heading">
        <div className="mkt-wrap">
          <div className="mkt-section-head">
            <h2 id="solutions-cards-heading">Where PhoneLink fits</h2>
          </div>
          <div className="mkt-card-grid mkt-card-grid--2">
            {SOLUTION_PAGES.map((p) => (
              <article className="mkt-card" key={p.path}>
                <h3>{p.navLabel}</h3>
                <p>{p.lede}</p>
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
