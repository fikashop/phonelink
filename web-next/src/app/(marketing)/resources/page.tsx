import type { Metadata } from 'next';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import { GUIDES } from '@/lib/marketing';

export const metadata: Metadata = {
  title: 'Resources',
  description:
    'PhoneLink guides, frequently asked questions, and links to the API documentation and developer overview.',
};

export default function ResourcesPage() {
  return (
    <div className="mkt-page">
      <section className="mkt-hero mkt-hero--page mkt-hero--center">
        <div className="mkt-wrap mkt-hero-center">
          <h1>Guides, answers, and documentation.</h1>
          <p className="mkt-lede">
            Start with the short guides for everyday console and API tasks, check the FAQ for
            common questions, and drop into the full reference when you need endpoint detail.
          </p>
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="resources-cards-heading">
        <div className="mkt-wrap">
          <div className="mkt-card-grid mkt-card-grid--2">
            <article className="mkt-card">
              <h3>Guides</h3>
              <p>Task-oriented walkthroughs for API keys, enrollment, and the core API operations.</p>
              <Link href="/resources/guides" className="mkt-text-link">Browse guides <PortalIcon name="arrow-right" /></Link>
            </article>
            <article className="mkt-card">
              <h3>PhoneLink CLI</h3>
              <p>Every terminal command with copy-ready examples, from login to factory reset.</p>
              <Link href="/docs?item=cli" className="mkt-text-link">Open CLI documentation <PortalIcon name="arrow-right" /></Link>
            </article>
            <article className="mkt-card">
              <h3>FAQ</h3>
              <p>Straight answers on enrollment, visibility, hosting, integrations, and pricing.</p>
              <Link href="/resources/faq" className="mkt-text-link">Read the FAQ <PortalIcon name="arrow-right" /></Link>
            </article>
            <article className="mkt-card">
              <h3>API Documentation</h3>
              <p>The interactive reference for the current public API, with implemented endpoints only.</p>
              <Link href="/docs" className="mkt-text-link">Open documentation <PortalIcon name="arrow-right" /></Link>
            </article>
          </div>
        </div>
      </section>

      <section className="mkt-section mkt-section--pale" aria-labelledby="resources-popular-heading">
        <div className="mkt-wrap">
          <div className="mkt-section-head">
            <h2 id="resources-popular-heading">Popular first steps</h2>
          </div>
          <div className="mkt-card-grid mkt-card-grid--3">
            {GUIDES.slice(0, 3).map((g) => (
              <article className="mkt-card" key={g.title}>
                <p className="mkt-card-kicker">{g.tag}</p>
                <h3>{g.title}</h3>
                <p>{g.text}</p>
                <Link href={g.href} className="mkt-text-link">{g.linkLabel} <PortalIcon name="arrow-right" /></Link>
              </article>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
