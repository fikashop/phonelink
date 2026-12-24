import type { Metadata } from 'next';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import { GUIDES } from '@/lib/marketing';

export const metadata: Metadata = {
  title: 'Guides',
  description:
    'Short PhoneLink guides: creating scoped API keys, enrolling devices, and the core API operations for listing devices and sending commands.',
};

export default function GuidesPage() {
  return (
    <div className="mkt-page">
      <section className="mkt-hero mkt-hero--page">
        <div className="mkt-wrap mkt-hero-center">
          <h1>Guides</h1>
          <p className="mkt-lede">
            Short, task-oriented starting points. Each guide links to the exact console page or
            API operation it describes — nothing here explains features the product doesn’t have.
          </p>
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="guides-list-heading">
        <div className="mkt-wrap">
          <h2 id="guides-list-heading" className="mkt-sr-only">Available guides</h2>
          <div className="mkt-card-grid mkt-card-grid--3">
            {GUIDES.map((g) => (
              <article className="mkt-card" key={g.title}>
                <p className="mkt-card-kicker">{g.tag}</p>
                <h3>{g.title}</h3>
                <p>{g.text}</p>
                <Link href={g.href} className="mkt-text-link">{g.linkLabel} <PortalIcon name="arrow-right" /></Link>
              </article>
            ))}
          </div>
          <p className="mkt-section-footnote">
            Need endpoint detail beyond these starting points?{' '}
            <Link href="/docs" className="mkt-text-link">Open the full API reference <PortalIcon name="arrow-right" /></Link>
          </p>
        </div>
      </section>
    </div>
  );
}
