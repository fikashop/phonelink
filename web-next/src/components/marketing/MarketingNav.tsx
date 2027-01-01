'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import PortalIcon from '@/components/PortalIcon';
import { PLATFORM_PAGES, SOLUTION_PAGES } from '@/lib/marketing';

interface MenuItem {
  href: string;
  label: string;
}

interface Menu {
  id: string;
  label: string;
  href: string;
  items: MenuItem[];
}

const MENUS: Menu[] = [
  {
    id: 'platform',
    label: 'Platform',
    href: '/platform',
    items: PLATFORM_PAGES.map((p) => ({ href: p.path, label: p.navLabel })),
  },
  {
    id: 'solutions',
    label: 'Solutions',
    href: '/solutions',
    items: SOLUTION_PAGES.map((p) => ({ href: p.path, label: p.navLabel })),
  },
  {
    id: 'resources',
    label: 'Resources',
    href: '/resources',
    items: [
      { href: '/resources/guides', label: 'Guides' },
      { href: '/resources/faq', label: 'FAQ' },
      { href: '/docs', label: 'Documentation' },
      { href: '/docs', label: 'API Documentation' },
    ],
  },
];

export default function MarketingNav() {
  const pathname = usePathname() || '/';
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelClose = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  // Hover intent: closing is delayed briefly so crossing the gap between
  // trigger and panel (or a slight diagonal detour) doesn't slam the menu.
  const scheduleClose = (id: string) => {
    cancelClose();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setOpenMenu((cur) => (cur === id ? null : cur));
    }, 250);
  };

  useEffect(() => {
    setMobileOpen(false);
    setOpenMenu(null);
    cancelClose();
  }, [pathname]);

  useEffect(() => cancelClose, []);

  const closeAll = () => {
    cancelClose();
    setOpenMenu(null);
    setMobileOpen(false);
  };

  return (
    <header className="mkt-nav">
      <div className="mkt-wrap mkt-nav-in">
        <Link href="/" className="mkt-wordmark" aria-label="PhoneLink home" onClick={closeAll}>
          Phone<span>Link</span>
        </Link>

        <nav className="mkt-nav-links" aria-label="Primary">
          {MENUS.map((menu) => (
            <div
              key={menu.id}
              className="mkt-nav-menu"
              onMouseEnter={() => { cancelClose(); setOpenMenu(menu.id); }}
              onMouseLeave={() => scheduleClose(menu.id)}
            >
              <button
                type="button"
                className="mkt-nav-menu-btn"
                aria-expanded={openMenu === menu.id}
                aria-haspopup="true"
                onClick={() => { cancelClose(); setOpenMenu((cur) => (cur === menu.id ? null : menu.id)); }}
              >
                {menu.label}
                <PortalIcon name="chevron" className={openMenu === menu.id ? 'mkt-chev-open' : undefined} />
              </button>
              {openMenu === menu.id ? (
                <div className="mkt-nav-panel">
                  <Link href={menu.href} className="mkt-nav-panel-top" onClick={closeAll}>
                    {menu.label} overview <PortalIcon name="arrow-right" />
                  </Link>
                  {menu.items.map((item) => (
                    <Link
                      key={item.href + item.label}
                      href={item.href}
                      className={pathname === item.href ? 'active' : undefined}
                      aria-current={pathname === item.href ? 'page' : undefined}
                      onClick={closeAll}
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
          <Link href="/pricing" className={pathname.startsWith('/pricing') ? 'active' : undefined}>
            Pricing
          </Link>
          <Link href="/security" className={pathname.startsWith('/security') ? 'active' : undefined}>
            Security
          </Link>
        </nav>

        <div className="mkt-nav-actions">
          <Link href="/console" className="mkt-nav-login">Login</Link>
          <Link href="/request-demo" className="mkt-btn mkt-btn--primary mkt-btn--sm">
            Book a walkthrough
          </Link>
          <button
            type="button"
            className="mkt-nav-mobile-btn"
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMobileOpen((v) => !v)}
          >
            <PortalIcon name="menu" />
          </button>
        </div>
      </div>

      {mobileOpen ? (
        <div className="mkt-nav-mobile-panel">
          <div className="mkt-wrap">
            {MENUS.map((menu) => (
              <div className="mkt-mobile-group" key={menu.id}>
                <Link href={menu.href} onClick={closeAll}>{menu.label}</Link>
                {menu.items.map((item) => (
                  <Link
                    key={item.href + item.label}
                    href={item.href}
                    className="mkt-mobile-sub"
                    onClick={closeAll}
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            ))}
            <Link href="/pricing" onClick={closeAll}>Pricing</Link>
            <Link href="/security" onClick={closeAll}>Security</Link>
            <div className="mkt-mobile-actions">
              <Link href="/console" className="mkt-btn mkt-btn--quiet" onClick={closeAll}>Login</Link>
              <Link href="/request-demo" className="mkt-btn mkt-btn--primary" onClick={closeAll}>
                Book a walkthrough
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </header>
  );
}
