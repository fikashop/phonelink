import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'PhoneLink Privacy Policy (draft).',
  robots: { index: false, follow: true },
};

const SECTIONS = [
  {
    title: 'Information we collect',
    text: 'Draft — to be completed by the owner. This section will describe the information submitted through this website (such as demo-request form details stored on the PhoneLink server) and information generated when the product is used (accounts, devices, and activity records).',
  },
  {
    title: 'How information is used',
    text: 'Draft — to be completed by the owner. This section will describe the purposes for which information is used, including responding to enquiries and operating the service.',
  },
  {
    title: 'Device and fleet data',
    text: 'Draft — to be completed by the owner. This section will describe, for organisations operating PhoneLink, the device-reported data processed by the relay (status, saved locations, activity logs, and screen frames when sharing is enabled) and the controls available to administrators.',
  },
  {
    title: 'Sharing and retention',
    text: 'Draft — to be completed by the owner. This section will describe when information is shared, how long it is retained, and the choices available to individuals and organisations.',
  },
  {
    title: 'Your rights and contact',
    text: 'Draft — to be completed by the owner, including the public contact channel for privacy requests once confirmed.',
  },
];

export default function PrivacyPage() {
  return (
    <div className="mkt-page">
      <section className="mkt-section" aria-labelledby="privacy-heading">
        <div className="mkt-wrap mkt-prose">
          <h1 id="privacy-heading">Privacy Policy</h1>
          <div className="mkt-draft-banner" role="note">
            <strong>Draft placeholder:</strong> this page is a structure only and is not yet a
            finalized privacy policy. Owner review and confirmation of the company’s actual data
            practices are required before publication.
          </div>
          {SECTIONS.map((s) => (
            <section key={s.title}>
              <h2>{s.title}</h2>
              <p>{s.text}</p>
            </section>
          ))}
        </div>
      </section>
    </div>
  );
}
