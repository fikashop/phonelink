import Link from 'next/link';
import { PLATFORM_PAGES, SOLUTION_PAGES } from '@/lib/marketing';

export default function MarketingFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="mkt-footer">
      <div className="mkt-wrap mkt-footer-grid">
        <div className="mkt-footer-brand">
          <Link href="/" className="mkt-wordmark" aria-label="PhoneLink home">
            Phone<span>Link</span>
          </Link>
          <p>
            Android device management for organisations that operate their own
            fleet — enrolled, monitored, and administered from one console.
          </p>
        </div>

        <nav className="mkt-footer-col" aria-label="Platform">
          <h3>Platform</h3>
          <Link href="/platform">Platform overview</Link>
          {PLATFORM_PAGES.map((p) => (
            <Link key={p.path} href={p.path}>{p.navLabel}</Link>
          ))}
        </nav>

        <nav className="mkt-footer-col" aria-label="Solutions">
          <h3>Solutions</h3>
          <Link href="/solutions">Solutions overview</Link>
          {SOLUTION_PAGES.map((p) => (
            <Link key={p.path} href={p.path}>{p.navLabel}</Link>
          ))}
          <Link href="/security">Security</Link>
          <Link href="/pricing">Pricing</Link>
        </nav>

        <nav className="mkt-footer-col" aria-label="Resources">
          <h3>Resources</h3>
          <Link href="/resources">Resources</Link>
          <Link href="/resources/guides">Guides</Link>
          <Link href="/resources/faq">FAQ</Link>
          <Link href="/docs">Documentation</Link>
          <Link href="/docs">API Documentation</Link>
        </nav>

        <nav className="mkt-footer-col" aria-label="Company">
          <h3>Company</h3>
          <Link href="/company/about">About</Link>
          <Link href="/company/contact">Contact</Link>
          <Link href="/request-demo">Book a walkthrough</Link>
          <Link href="/privacy">Privacy Policy</Link>
          <Link href="/terms">Terms of Service</Link>
          <Link href="/console">Login</Link>
        </nav>
      </div>

      <div className="mkt-wrap mkt-footer-bottom">
        <span>© {year} PhoneLink. All rights reserved.</span>
        <span className="mkt-footer-bottom-links">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/console">Console login</Link>
        </span>
      </div>
    </footer>
  );
}
