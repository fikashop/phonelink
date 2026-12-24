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
    alt: 'PhoneLink Enrollment page for linking Android devices by invite or pairing claim',
  },
  command: {
    src: '/marketing/activity.webp',
    alt: 'PhoneLink device Activity page showing recorded commands and their results',
  },
  screen: {
    src: '/marketing/mirror.webp',
    alt: 'PhoneLink Screen Mirror showing a live encrypted phone screen in the console',
  },
  policies: {
    src: '/marketing/security.webp',
    alt: 'PhoneLink device Security and Policies tab showing permissions reported by the device',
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
    alt: 'PhoneLink Reports page showing per-device activity records',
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
