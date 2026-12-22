'use client';

import React, { use } from 'react';
import LocationPanel from '@/components/LocationPanel';

export default function DeviceLocationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <LocationPanel deviceId={id} />;
}
