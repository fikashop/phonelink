'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BarChart3, Crown, FolderOpen, History, LayoutDashboard, LayoutGrid, LogOut, MapPin, Menu, Moon,
  QrCode, Rocket, Search, Settings, ShieldCheck, Smartphone, Sun, Users, Warehouse,
  type LucideIcon,
} from 'lucide-react';
import { useConsole } from '@/lib/console';
import { Spinner } from './ui';

interface NavItem { href: string; label: string; icon: LucideIcon; count?: string; }

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { ready, user, isTopAdmin, devices, connected, logout } = useConsole();
  const [query, setQuery] = useState('');
  const [navOpen, setNavOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  useEffect(() => { setNavOpen(false); }, [pathname]);

  // Console theme ("white mode"): persisted preference, applied to <html>
  // only on /console routes (including login) so public pages stay put.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('phonelink_theme');
      if (saved === 'light' || saved === 'dark') setTheme(saved);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    if (pathname.startsWith('/console') && theme === 'light') root.dataset.theme = 'light';
    else delete root.dataset.theme;
  }, [pathname, theme]);
  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    try { window.localStorage.setItem('phonelink_theme', next); } catch { /* ignore */ }
  };

  const isLogin = pathname === '/console/login';
  // Everything outside /console is public (marketing site, docs, developer
  // portal); only console pages get the authenticated shell.
  const isPublicRoute = isLogin || !pathname.startsWith('/console');

  useEffect(() => {
    if (ready && !user && !isPublicRoute) router.replace('/console/login');
    if (ready && user && isLogin) router.replace('/console/dashboard');
  }, [ready, user, isLogin, isPublicRoute, router]);

  if (isPublicRoute) return <>{children}</>;
  if (!ready) return <Spinner label="Connecting to PhoneLink…" />;
  if (!user) return <Spinner label="Redirecting to sign in…" />;

  const onlineCount = devices.filter((d) => d.isOnline).length;

  const sections: { title: string; items: NavItem[] }[] = [
    {
      title: 'Command',
      items: [
        { href: '/console/dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { href: '/console/devices', label: 'Devices', icon: Smartphone, count: `${onlineCount}/${devices.length}` },
      ],
    },
    {
      title: 'Fleet',
      items: [
        { href: '/console/enroll', label: 'Enrollment', icon: QrCode },
        { href: '/console/policies', label: 'Policies & Compliance', icon: ShieldCheck },
        { href: '/console/apps', label: 'Apps', icon: LayoutGrid },
        { href: '/console/deployments', label: 'Deployments', icon: Rocket },
        { href: '/console/content', label: 'Content & Files', icon: FolderOpen },
      ],
    },
    {
      title: 'Operations',
      items: [
        { href: '/console/location', label: 'Location', icon: MapPin },
        { href: '/console/reports', label: 'Reports', icon: BarChart3 },
        { href: '/console/audit', label: 'Audit Log', icon: History },
        { href: '/console/apk-hangar', label: 'APK Hangar', icon: Warehouse },
      ],
    },
    {
      title: 'Administration',
      items: [
        ...(isTopAdmin ? [{ href: '/console/users', label: 'Administrators', icon: Users } as NavItem] : []),
        ...(isTopAdmin ? [{ href: '/console/top-admin', label: 'Top Admin Monitor', icon: Crown } as NavItem] : []),
        { href: '/console/settings', label: 'Settings', icon: Settings },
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
    if (hit) router.push(`/console/devices/${hit.id}`);
    else {
      try { window.localStorage.setItem('phonelink_device_query', query.trim()); } catch { /* ignore */ }
      router.push('/console/devices');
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
              const active = item.href === '/console/devices'
                ? pathname === '/console/devices' || pathname.startsWith('/console/devices/')
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
              const Icon = item.icon;
              return (
                <Link key={item.href} href={item.href} className={`nav-item${active ? ' active' : ''}`}>
                  <span className="nav-ico"><Icon size={17} strokeWidth={2} aria-hidden /></span>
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
            <Menu size={18} aria-hidden />
          </button>
          <form className="topbar-search" onSubmit={submitSearch}>
            <Search size={15} aria-hidden className="topbar-search-ico" />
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
            type="button"
            className="ghost theme-toggle"
            onClick={toggleTheme}
            aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
            title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          >
            {theme === 'light' ? <Moon size={16} aria-hidden /> : <Sun size={16} aria-hidden />}
            <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
          </button>
          <button
            className="ghost"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            onClick={() => { logout(); router.replace('/console/login'); }}
          >
            <LogOut size={15} aria-hidden /> Logout
          </button>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
