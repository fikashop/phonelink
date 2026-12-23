import type { Metadata } from 'next';
import React from 'react';

export const metadata: Metadata = {
  title: 'PhoneLink API Reference',
  description: 'Interactive reference for the implemented PhoneLink Developer API.',
};

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
