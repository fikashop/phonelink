import type { Metadata } from 'next';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';

export const metadata: Metadata = {
  title: 'Pricing',
  description:
    'PhoneLink uses quote-based enterprise pricing tailored to your fleet size and requirements. Talk to sales for a quote. There are no public subscription tiers.',
};

const FACTORS = [
  {
    title: 'Number of Android devices',
    text: 'The size of the fleet you plan to enrol and operate from the console.',
  },
  {
    title: 'Organisation size',
    text: 'How many administrator accounts and teams will operate the fleet.',
  },
  {
    title: 'Deployment requirements',
    text: 'Where your relay server runs and how it is integrated into your environment.',
  },
  {
    title: 'Management requirements',
    text: 'Which console, mobile, CLI, and API capabilities your workflow depends on.',
  },
  {
    title: 'Support requirements',
    text: 'The level of operational support your team expects alongside the platform.',
  },
  {
    title: 'Integration needs',
    text: 'API and system integrations: scoped keys, command endpoints, and data flows.',
  },
];

export default function PricingPage() {
  return (
    <div className="mkt-page">
      <section className="mkt-hero mkt-hero--page mkt-hero--center">
        <div className="mkt-wrap mkt-hero-center">
          <h1>Enterprise device management, tailored to your organization.</h1>
          <p className="mkt-lede">
            PhoneLink is priced by quote rather than public subscription tiers, because a fleet
            of ten phones and a fleet of ten thousand are different deployments.
          </p>
          <div className="mkt-actions mkt-actions--center">
            <Link className="mkt-btn mkt-btn--primary" href="/request-demo">
              Talk to Sales <PortalIcon name="arrow-right" />
            </Link>
            <Link className="mkt-btn mkt-btn--quiet" href="/request-demo">Book a fleet walkthrough</Link>
          </div>
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="pricing-factors-heading">
        <div className="mkt-wrap">
          <div className="mkt-section-head">
            <h2 id="pricing-factors-heading">What your quote depends on</h2>
            <p>Tell sales about these factors and you’ll receive a tailored quote for your fleet.</p>
          </div>
          <div className="mkt-card-grid mkt-card-grid--3">
            {FACTORS.map((f) => (
              <article className="mkt-card" key={f.title}>
                <h3>{f.title}</h3>
                <p>{f.text}</p>
              </article>
            ))}
          </div>

          <div className="mkt-pricing-note">
            <h2>Start with a conversation</h2>
            <p>
              A short walkthrough request (fleet size, industry, and what you need to manage) is enough
              for us to scope the deployment and come back with a quote. There are no public
              per-seat list prices to compare against, and no obligation attached to asking.
            </p>
            <div className="mkt-actions">
              <Link className="mkt-btn mkt-btn--primary" href="/request-demo">
                Talk to Sales <PortalIcon name="arrow-right" />
              </Link>
              <Link className="mkt-btn mkt-btn--quiet" href="/platform">Explore the Platform</Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
