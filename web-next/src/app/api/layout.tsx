import type { Metadata } from 'next';
import React from 'react';

export const metadata: Metadata = {
  title: 'PhoneLink API',
  description: 'PhoneLink API base URL, authentication, and reference links.',
};

export default function ApiEntryLayout({ children }: { children: React.ReactNode }) {
  return children;
}
