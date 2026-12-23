'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useConsole } from '@/lib/console';
import { Spinner } from './ui';

interface NavItem { href: string; label: string; icon: string; count?: string; }

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { ready, user, isTopAdmin, devices, connected, logout } = useConsole();
  const [query, setQuery] = useState('');
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => { setNavOpen(false); }, [pathname]);

  const isLogin = pathname === '/login';
  const isPublicRoute = isLogin || ['/docs', '/developers', '/api'].includes(pathname);

  useEffect(() => {
    if (ready && !user && !isPublicRoute) router.replace('/login');
    if (ready && user && isLogin) router.replace('/dashboard');
  }, [ready, user, isLogin, isPublicRoute, router]);

  if (isPublicRoute) return <>{children}</>;
  if (!ready) return <Spinner label="Connecting to PhoneLink…" />;
  if (!user) return <Spinner label="Redirecting to sign in…" />;

  const onlineCount = devices.filter((d) => d.isOnline).length;

  const sections: { title: string; items: NavItem[] }[] = [
    {
      title: 'Command',
      items: [
        { href: '/dashboard', label: 'Dashboard', icon: '▣' },
        { href: '/devices', label: 'Devices', icon: '▤', count: `${onlineCount}/${devices.length}` },
      ],
    },
    {
      title: 'Fleet',
      items: [
        { href: '/enroll', label: 'Enrollment', icon: '＋' },
        { href: '/policies', label: 'Policies & Compliance', icon: '⛨' },
        { href: '/apps', label: 'Apps', icon: '▦' },
        { href: '/content', label: 'Content & Files', icon: '▥' },
      ],
    },
    {
      title: 'Operations',
      items: [
        { href: '/location', label: 'Location', icon: '◎' },
        { href: '/reports', label: 'Reports', icon: '☰' },
        { href: '/audit', label: 'Audit Log', icon: '≣' },
      ],
    },
    {
      title: 'Administration',
      items: [
        ...(isTopAdmin ? [{ href: '/users', label: 'Administrators', icon: '⚿' } as NavItem] : []),
        ...(isTopAdmin ? [{ href: '/top-admin', label: 'Top Admin Monitor', icon: '★' } as NavItem] : []),
        { href: '/settings', label: 'Settings', icon: '⚙' },
      ],
    },
  ];

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = query.trim().toLowerCase();
    if (!q) return;
    const hit = devices.find(
      (d) => d.id.toLowerCase().startsWith(q)
        || String(d.alias || d.model || d.name || '').toLowerCase().includes(q),
    );
    if (hit) router.push(`/devices/${hit.id}`);
    else {
      try { window.localStorage.setItem('phonelink_device_query', query.trim()); } catch { /* ignore */ }
      router.push('/devices');
    }
    setQuery('');
  };

  return (
    <div className="shell">
      {navOpen ? (
        <div className="nav-backdrop" onClick={() => setNavOpen(false)} aria-hidden="true" />
      ) : null}
      <aside className={`sidebar${navOpen ? ' open' : ''}`}>
        <div className="brand">Phone<span>Link</span></div>
        {sections.map((sec) => (
          <div key={sec.title}>
            <div className="nav-section">{sec.title}</div>
            {sec.items.map((item) => {
              const active = item.href === '/devices'
                ? pathname === '/devices' || pathname.startsWith('/devices/')
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link key={item.href} href={item.href} className={`nav-item${active ? ' active' : ''}`}>
                  <span className="nav-ico">{item.icon}</span>
                  <span>{item.label}</span>
                  {item.count ? <span className="nav-count">{item.count}</span> : null}
                </Link>
              );
            })}
          </div>
        ))}
        <div className="sidebar-footer dim">
          Central security management<br />
          <span>{onlineCount} / {devices.length} devices online</span>
        </div>
      </aside>

      <div className="maincol">
        <header className="topbar">
          <button
            className="ghost menu-btn"
            onClick={() => setNavOpen((v) => !v)}
            aria-label="Toggle navigation menu"
            aria-expanded={navOpen}
          >
            ☰
          </button>
          <form className="topbar-search" onSubmit={submitSearch}>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search devices by name, model or ID…"
              aria-label="Search devices"
            />
          </form>
          <span className="spacer" />
          <span className="fleet-status" title="Admin websocket connection">
            <span className={`dot ${connected ? 'online' : 'offline'}`} />
            {connected ? 'Connected' : 'Reconnecting…'}
          </span>
          <span className="user-email">{user.email}</span>
          {isTopAdmin ? <span className="badge top">Top Admin</span> : null}
          <button
            className="ghost"
            onClick={() => { logout(); router.replace('/login'); }}
          >
            Logout
          </button>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
