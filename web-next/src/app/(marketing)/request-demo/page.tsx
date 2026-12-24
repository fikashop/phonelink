import type { Metadata } from 'next';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import DemoRequestForm from '@/components/marketing/DemoRequestForm';

export const metadata: Metadata = {
  title: 'Book a Walkthrough',
  description:
    'See what PhoneLink can do for your business. Book a fleet walkthrough tailored to your devices and requirements.',
};

const NEXT_STEPS = [
  {
    title: 'We reply to your business email',
    text: 'Your request is stored on this server and routed to the team. Expect a reply at the address you provide.',
  },
  {
    title: 'A walkthrough scoped to your fleet',
    text: 'Enrollment, console operation, policies and keys, and the API — shown against the device counts and industries you describe.',
  },
  {
    title: 'A tailored quote',
    text: 'Pricing depends on fleet size and requirements, so the walkthrough conversation doubles as scoping for your quote.',
  },
];

export default function RequestDemoPage() {
  return (
    <div className="mkt-page">
      <section className="mkt-hero mkt-hero--page">
        <div className="mkt-wrap mkt-hero-grid mkt-hero-grid--form">
          <div className="mkt-hero-copy">
            <h1>See what PhoneLink can do for your business.</h1>
            <p className="mkt-lede">
              Tell us about your fleet and what you need to manage. We’ll arrange a demonstration
              around your devices — not a generic slide deck.
            </p>
            <div className="mkt-next-steps">
              {NEXT_STEPS.map((s, i) => (
                <div className="mkt-next-step" key={s.title}>
                  <span className="mkt-step-num">0{i + 1}</span>
                  <div>
                    <h2>{s.title}</h2>
                    <p>{s.text}</p>
                  </div>
                </div>
              ))}
            </div>
            <p className="mkt-hero-note">
              Prefer to explore first?{' '}
              <Link href="/platform" className="mkt-text-link">Explore the platform <PortalIcon name="arrow-right" /></Link>
            </p>
          </div>
          <DemoRequestForm />
        </div>
      </section>
    </div>
  );
}
