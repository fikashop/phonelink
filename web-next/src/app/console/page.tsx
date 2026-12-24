'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { getToken } from '@/lib/api';
import { Spinner } from '@/components/ui';

export default function ConsoleIndexPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace(getToken() ? '/console/dashboard' : '/console/login');
  }, [router]);
  return <Spinner label="PhoneLink…" />;
}
