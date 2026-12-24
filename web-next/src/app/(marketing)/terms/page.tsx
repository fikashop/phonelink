import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Terms of Service',
  description: 'PhoneLink Terms of Service (draft).',
  robots: { index: false, follow: true },
};

const SECTIONS = [
  {
    title: 'Agreement and scope',
    text: 'Draft — to be completed by the owner. This section will define the scope of these terms for use of the PhoneLink website and services.',
  },
  {
    title: 'Accounts and access',
    text: 'Draft — to be completed by the owner. This section will cover administrator accounts, API keys and their scopes, and the responsibilities of account holders.',
  },
  {
    title: 'Acceptable use',
    text: 'Draft — to be completed by the owner. This section will describe permitted use of the platform and restrictions on misuse.',
  },
  {
    title: 'Device management responsibilities',
    text: 'Draft — to be completed by the owner. Organisations operating PhoneLink remain responsible for the devices they enrol, the commands they send, and notices or consents required for the people using those devices.',
  },
  {
    title: 'Availability and liability',
    text: 'Draft — to be completed by the owner. This section will address service availability, changes, and limitation of liability.',
  },
  {
    title: 'Contact',
    text: 'Draft — to be completed by the owner, including the public contact channel once confirmed.',
  },
];

export default function TermsPage() {
  return (
    <div className="mkt-page">
      <section className="mkt-section" aria-labelledby="terms-heading">
        <div className="mkt-wrap mkt-prose">
          <h1 id="terms-heading">Terms of Service</h1>
          <div className="mkt-draft-banner" role="note">
            <strong>Draft placeholder:</strong> this page is a structure only and is not yet
            finalized terms of service. Owner (and, where appropriate, legal) review is required
            before publication.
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
