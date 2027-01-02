import Image from 'next/image';
import type { MockVariant } from '@/lib/marketing';

// Real PhoneLink console screenshots, captured from a live demo console
// (demo account + sample devices, seeded locally — see public/marketing/).
// The component name is retained from the CSS-mock era so existing call
// sites are unchanged; there is no fabricated browser chrome anymore.
const SHOTS: Record<MockVariant, { src: string; alt: string }> = {
  devices: {
    src: '/marketing/devices.webp',
    alt: 'PhoneLink Devices console showing the managed fleet with status, battery, network, and last-seen times',
  },
  enrollment: {
    src: '/marketing/enrollment.webp',
    alt: 'PhoneLink Enrollment page with Link by QR, Link by token, and QR code provisioning options for linking Android devices',
  },
  command: {
    src: '/marketing/activity.webp',
    alt: 'PhoneLink device Activity page showing recorded commands and their results',
  },
  screen: {
    src: '/marketing/mirror.webp',
    alt: 'PhoneLink Screen Mirror session panel showing E2E negotiation, stream settings, navigation, and audio controls beside the live-screen stage',
  },
  policies: {
    src: '/marketing/security.webp',
    alt: 'PhoneLink device Security and Policies tab showing reported posture grants and grouped screen lock and Device Owner controls',
  },
  apps: {
    src: '/marketing/apps.webp',
    alt: 'PhoneLink Apps and Packages page with relay information and the fleet client table',
  },
  monitoring: {
    src: '/marketing/dashboard.webp',
    alt: 'PhoneLink Command Center dashboard with fleet totals and security attention items',
  },
  location: {
    src: '/marketing/location.webp',
    alt: 'PhoneLink Location page showing saved device locations on a map',
  },
  audit: {
    src: '/marketing/audit.webp',
    alt: 'PhoneLink Reports page showing fleet and per-device report downloads',
  },
};

export default function ProductMock({
  variant,
  priority = false,
}: {
  variant: MockVariant;
  priority?: boolean;
}) {
  const shot = SHOTS[variant];
  return (
    <figure className="product-shot">
      <Image
        className="product-shot-img"
        src={shot.src}
        alt={shot.alt}
        width={1440}
        height={856}
        sizes="(max-width: 900px) 100vw, 560px"
        priority={priority}
      />
    </figure>
  );
}
