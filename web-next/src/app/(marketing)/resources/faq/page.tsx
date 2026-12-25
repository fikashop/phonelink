import type { Metadata } from 'next';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import { FAQS } from '@/lib/marketing';

export const metadata: Metadata = {
  title: 'FAQ',
  description:
    'Frequently asked questions about PhoneLink: enrollment, device visibility, hosting, API integrations, and pricing.',
};

export default function FaqPage() {
  return (
    <div className="mkt-page">
      <section className="mkt-hero mkt-hero--page mkt-hero--center">
        <div className="mkt-wrap mkt-hero-center">
          <h1>Frequently asked questions</h1>
          <p className="mkt-lede">Straight answers about how PhoneLink works today.</p>
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="faq-list-heading">
        <div className="mkt-wrap mkt-faq-wrap">
          <h2 id="faq-list-heading" className="mkt-sr-only">Questions and answers</h2>
          {FAQS.map((f) => (
            <details className="mkt-faq-item" key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
          <p className="mkt-section-footnote">
            Still have a question?{' '}
            <Link href="/request-demo" className="mkt-text-link">Book a walkthrough <PortalIcon name="arrow-right" /></Link>
          </p>
        </div>
      </section>
    </div>
  );
}
