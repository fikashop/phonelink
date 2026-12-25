import type { Metadata } from 'next';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';

export const metadata: Metadata = {
  title: 'Contact',
  description:
    'Contact PhoneLink: request a demo for sales conversations, or use the documentation and developer resources for technical questions.',
  robots: { index: false, follow: true },
};

export default function ContactPage() {
  return (
    <div className="mkt-page">
      <section className="mkt-hero mkt-hero--page mkt-hero--center">
        <div className="mkt-wrap mkt-hero-center">
          <h1>Talk to us</h1>
          <p className="mkt-lede">
            Sales conversations start with the walkthrough form — it reaches the same
            team whatever the topic, and gets your fleet details in front of the right person.
          </p>
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="contact-cards-heading">
        <div className="mkt-wrap">
          <div className="mkt-draft-banner" role="note">
            <strong>Draft:</strong> a public contact email will be published here once confirmed
            by the owner. Until then, the form below routes are the monitored channels.
          </div>
          <h2 id="contact-cards-heading" className="mkt-sr-only">Ways to reach us</h2>
          <div className="mkt-card-grid mkt-card-grid--3">
            <article className="mkt-card">
              <h3>Book a walkthrough</h3>
              <p>Sales, quotes, and deployment scoping. Tell us your fleet size and what you need to manage.</p>
              <Link href="/request-demo" className="mkt-text-link">Open the walkthrough form <PortalIcon name="arrow-right" /></Link>
            </article>
            <article className="mkt-card">
              <h3>Technical questions</h3>
              <p>Start with the API reference and developer overview — they describe the current endpoint surface exactly.</p>
              <Link href="/docs" className="mkt-text-link">Open documentation <PortalIcon name="arrow-right" /></Link>
            </article>
            <article className="mkt-card">
              <h3>Existing customers</h3>
              <p>Sign in to the console you already use. Fleet, keys, and audit tools live there.</p>
              <Link href="/console" className="mkt-text-link">Console login <PortalIcon name="arrow-right" /></Link>
            </article>
          </div>
        </div>
      </section>
    </div>
  );
}
