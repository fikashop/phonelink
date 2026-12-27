import type { Metadata } from 'next';
import Script from 'next/script';
import React from 'react';
import { ConsoleProvider } from '@/lib/console';
import AppShell from '@/components/AppShell';
import './globals.css';

export const metadata: Metadata = {
  title: 'PhoneLink — Central Security Management',
  description: 'PhoneLink central security management console: devices, policies, compliance, enrollment, reports.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <Script id="phonelink-theme-init" strategy="beforeInteractive">
          {`(function(){try{if(location.pathname.indexOf('/console')===0&&localStorage.getItem('phonelink_theme')==='light'){document.documentElement.dataset.theme='light';}}catch(e){}})();`}
        </Script>
        <ConsoleProvider>
          <AppShell>{children}</AppShell>
        </ConsoleProvider>
      </body>
    </html>
  );
}
