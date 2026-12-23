import React from 'react';

export type PortalIconName = 'arrow-right' | 'external' | 'play' | 'check' | 'search' | 'menu' | 'chevron' | 'refresh';

export default function PortalIcon({ name, className }: { name: PortalIconName; className?: string }) {
  const props = {
    className: `portal-icon${className ? ` ${className}` : ''}`,
    viewBox: '0 0 20 20',
    width: 14,
    height: 14,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
    focusable: false as const,
  };

  if (name === 'arrow-right') {
    return <svg {...props}><path d="M3.5 10h12" /><path d="m10.5 5 5 5-5 5" /></svg>;
  }
  if (name === 'external') {
    return <svg {...props}><path d="M11 3.5h5.5V9" /><path d="m16.2 3.8-7 7" /><path d="M15 11v4.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h4.5" /></svg>;
  }
  if (name === 'play') {
    return <svg {...props} fill="currentColor" stroke="none"><path d="M6.5 4.5a.8.8 0 0 1 1.2-.7l8.4 5.3a1 1 0 0 1 0 1.7l-8.4 5.3a.8.8 0 0 1-1.2-.7z" /></svg>;
  }
  if (name === 'check') {
    return <svg {...props}><path d="m4 10.5 4 4L16 6.5" /></svg>;
  }
  if (name === 'search') {
    return <svg {...props}><circle cx="8.5" cy="8.5" r="5.25" /><path d="m12.5 12.5 4 4" /></svg>;
  }
  if (name === 'chevron') {
    return <svg {...props}><path d="m7 4.5 5.5 5.5L7 15.5" /></svg>;
  }
  if (name === 'refresh') {
    return <svg {...props}><path d="M16.4 8a6.5 6.5 0 0 0-11.2-2L3.5 7.5" /><path d="M3.5 3.7v3.8h3.8" /><path d="M3.6 12a6.5 6.5 0 0 0 11.2 2l1.7-1.6" /><path d="M16.5 16.3v-3.8h-3.8" /></svg>;
  }
  return <svg {...props}><path d="M3.5 5.5h13" /><path d="M3.5 10h13" /><path d="M3.5 14.5h13" /></svg>;
}
