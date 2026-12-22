import type { Metadata } from 'next';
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
    <html lang="en">
      <body>
        <ConsoleProvider>
          <AppShell>{children}</AppShell>
        </ConsoleProvider>
      </body>
    </html>
  );
}
