import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';

export default function CtaBand({
  heading = 'Ready to take control of your device fleet?',
  text = 'Discover how PhoneLink can simplify Android device management across your organisation.',
}: {
  heading?: string;
  text?: string;
}) {
  return (
    <section className="mkt-cta-band" aria-labelledby="mkt-cta-heading">
      <div className="mkt-wrap mkt-cta-inner">
        <h2 id="mkt-cta-heading">{heading}</h2>
        <p>{text}</p>
        <div className="mkt-actions mkt-actions--center">
          <Link className="mkt-btn mkt-btn--primary" href="/request-demo">
            Book a fleet walkthrough <PortalIcon name="arrow-right" />
          </Link>
          <Link className="mkt-btn mkt-btn--ghost-light" href="/platform">
            Explore the Platform
          </Link>
        </div>
      </div>
    </section>
  );
}
