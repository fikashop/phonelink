import Link from 'next/link';
import PortalIcon from './PortalIcon';

type PublicRoute = 'developers' | 'docs' | 'api';

export default function DeveloperNav({ active }: { active: PublicRoute }) {
  return (
    <header className="portal-nav">
      <Link href="/developers" className="portal-wordmark" aria-label="PhoneLink Developers home">
        <span>Phone<span className="portal-brand-accent">Link</span></span>
        <span className="portal-nav-divider" aria-hidden="true" />
        <span className="portal-wordmark-sub">Developers</span>
      </Link>
      <nav className="portal-nav-links" aria-label="Developer navigation">
        <Link href="/developers" className={active === 'developers' ? 'active' : undefined} aria-current={active === 'developers' ? 'page' : undefined}>
          Overview
        </Link>
        <Link href="/docs" className={active === 'docs' ? 'active' : undefined} aria-current={active === 'docs' ? 'page' : undefined}>
          API reference
        </Link>
        <Link href="/api" className={active === 'api' ? 'active' : undefined} aria-current={active === 'api' ? 'page' : undefined}>
          API
        </Link>
      </nav>
      <Link href="/dashboard" className="portal-nav-action">Open console <PortalIcon name="external" /></Link>
    </header>
  );
}
