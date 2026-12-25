import type { Metadata } from 'next';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';

export const metadata: Metadata = {
  title: 'About',
  description:
    'PhoneLink provides Android device administration through a relay server, browser console, mobile admin app, CLI, and a documented API.',
  robots: { index: false, follow: true },
};

export default function AboutPage() {
  return (
    <div className="mkt-page">
      <section className="mkt-hero mkt-hero--page mkt-hero--center">
        <div className="mkt-wrap mkt-hero-center">
          <h1>Device administration organisations run themselves.</h1>
          <p className="mkt-lede">
            PhoneLink provides Android device administration through a relay, a browser console,
            a mobile administrator app, and a CLI — with an HTTP API for authorised integrations.
          </p>
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="about-body-heading">
        <div className="mkt-wrap mkt-prose">
          <div className="mkt-draft-banner" role="note">
            <strong>Draft:</strong> company details on this page are placeholders pending owner
            confirmation (legal entity name, location, and public contact details).
          </div>
          <h2 id="about-body-heading">What PhoneLink is</h2>
          <p>
            PhoneLink connects Android devices to a relay server operated by the organisation
            that manages them. Administrators pair devices to their account, then operate the
            fleet from the web console, the mobile admin app, or the CLI.
          </p>
          <p>
            Developer access is tied to the administrator who owns the managed devices: API keys
            carry explicit read or command scopes and inherit their owner’s device access. The
            public documentation describes only implemented behaviour.
          </p>
          <h2>How we work</h2>
          <p>
            We build the console, the relay, the Android client, and the API as one product, and
            we document what exists rather than what is planned. Capabilities that are not yet
            available are labelled as such inside the product itself.
          </p>
          <h2>Talk to us</h2>
          <p>
            The fastest route is a walkthrough request — tell us about your fleet and we’ll reply with
            next steps and a tailored quote.
          </p>
          <div className="mkt-actions">
            <Link className="mkt-btn mkt-btn--primary" href="/request-demo">
              Book a fleet walkthrough <PortalIcon name="arrow-right" />
            </Link>
            <Link className="mkt-btn mkt-btn--quiet" href="/platform">Explore the Platform</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
