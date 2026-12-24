'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import { apiBase } from '@/lib/api';

const INDUSTRIES = [
  'Enterprise / IT',
  'Retail',
  'Logistics',
  'Field operations',
  'Other',
];

const DEVICE_COUNTS = ['1–10', '11–50', '51–200', '201–1,000', 'More than 1,000'];

type Status = 'idle' | 'sending' | 'sent' | 'error';

export default function DemoRequestForm() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [industry, setIndustry] = useState(INDUSTRIES[0]);
  const [deviceCount, setDeviceCount] = useState(DEVICE_COUNTS[1]);
  const [manage, setManage] = useState('');
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState(''); // honeypot — must stay empty
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  const [referenceId, setReferenceId] = useState<number | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanCompany = company.trim();
    const cleanManage = manage.trim();
    if (cleanName.length < 2) {
      setStatus('error');
      setError('Please enter your full name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setStatus('error');
      setError('Please enter a valid business email address.');
      return;
    }
    if (!consent) {
      setStatus('error');
      setError('Please confirm you agree to be contacted about PhoneLink.');
      return;
    }

    const message = [
      'Demo request from the PhoneLink website.',
      '',
      `Company: ${cleanCompany || '(not provided)'}`,
      `Job title: ${jobTitle.trim() || '(not provided)'}`,
      `Industry: ${industry}`,
      `Android devices: ${deviceCount}`,
      '',
      'What would you like to manage?',
      cleanManage,
      '',
      'Consent: the submitter agreed to be contacted about PhoneLink (see Privacy Policy).',
    ].join('\n').slice(0, 3900);

    setStatus('sending');
    try {
      const res = await fetch(`${apiBase()}/api/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          email: cleanEmail,
          subject: `Walkthrough request — ${cleanCompany || cleanName} (${industry})`.slice(0, 140),
          message,
          source: 'demo-request',
          website,
        }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) {
        setStatus('error');
        setError(
          res.status === 429
            ? 'Too many recent requests from this network. Please try again shortly.'
            : ((data as any).error || 'We could not send your request. Please try again.'),
        );
        return;
      }
      setReferenceId(typeof data?.id === 'number' ? data.id : null);
      setStatus('sent');
    } catch {
      setStatus('error');
      setError('We could not reach the server. Please check your connection and try again.');
    }
  }

  if (status === 'sent') {
    return (
      <div className="mkt-form-panel mkt-form-sent" role="status">
        <span className="mkt-form-sent-icon" aria-hidden="true">
          <PortalIcon name="check" />
        </span>
        <h2>Thank you — your walkthrough request was received.</h2>
        <p>
          We’ll reply to <strong>{email.trim().toLowerCase()}</strong> about scheduling a
          PhoneLink walkthrough for your fleet.
          {referenceId != null ? (
            <> Your reference number is <strong>#{referenceId}</strong>.</>
          ) : null}
        </p>
        <p className="mkt-form-note">
          Prefer to look around first? <Link href="/platform">Explore the platform</Link> or{' '}
          <Link href="/docs">read the API documentation</Link>.
        </p>
      </div>
    );
  }

  return (
    <form className="mkt-form-panel" onSubmit={onSubmit} noValidate={false}>
      <div className="mkt-form-grid">
        <div className="mkt-field">
          <label htmlFor="demo-name">Full name *</label>
          <input
            id="demo-name" name="name" type="text" autoComplete="name" required
            value={name} onChange={(e) => setName(e.target.value)} placeholder="Jane Smith"
          />
        </div>
        <div className="mkt-field">
          <label htmlFor="demo-email">Business email *</label>
          <input
            id="demo-email" name="email" type="email" autoComplete="email" required
            value={email} onChange={(e) => setEmail(e.target.value)} placeholder="jane@company.com"
          />
        </div>
        <div className="mkt-field">
          <label htmlFor="demo-company">Company name</label>
          <input
            id="demo-company" name="company" type="text" autoComplete="organization"
            value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Company Ltd"
          />
        </div>
        <div className="mkt-field">
          <label htmlFor="demo-title">Job title</label>
          <input
            id="demo-title" name="jobTitle" type="text" autoComplete="organization-title"
            value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} placeholder="IT Administrator"
          />
        </div>
        <div className="mkt-field">
          <label htmlFor="demo-industry">Industry</label>
          <select id="demo-industry" name="industry" value={industry} onChange={(e) => setIndustry(e.target.value)}>
            {INDUSTRIES.map((i) => (<option key={i} value={i}>{i}</option>))}
          </select>
        </div>
        <div className="mkt-field">
          <label htmlFor="demo-devices">Number of Android devices</label>
          <select id="demo-devices" name="deviceCount" value={deviceCount} onChange={(e) => setDeviceCount(e.target.value)}>
            {DEVICE_COUNTS.map((c) => (<option key={c} value={c}>{c}</option>))}
          </select>
        </div>
      </div>

      <div className="mkt-field">
        <label htmlFor="demo-manage">What would you like to manage? *</label>
        <textarea
          id="demo-manage" name="message" rows={5} required
          value={manage} onChange={(e) => setManage(e.target.value)}
          placeholder="Tell us about your devices and the problems you are trying to solve — for example, shared phones across locations, battery and status visibility, or controlling who can run commands."
        />
      </div>

      {/* Honeypot: real users never see or fill this field. */}
      <div className="mkt-honeypot" aria-hidden="true">
        <label>
          Website
          <input
            type="text" name="website" tabIndex={-1} autoComplete="off"
            value={website} onChange={(e) => setWebsite(e.target.value)}
          />
        </label>
      </div>

      <label className="mkt-consent">
        <input
          type="checkbox" checked={consent} required
          onChange={(e) => setConsent(e.target.checked)}
        />
        <span>
          I agree to be contacted about PhoneLink and have read the{' '}
          <Link href="/privacy">Privacy Policy</Link>.
        </span>
      </label>

      {status === 'error' && error ? (
        <p className="mkt-form-error" role="alert">{error}</p>
      ) : null}

      <button type="submit" className="mkt-btn mkt-btn--primary mkt-btn--lg" disabled={status === 'sending'}>
        {status === 'sending' ? 'Sending…' : 'Book my walkthrough'} <PortalIcon name="arrow-right" />
      </button>
      <p className="mkt-form-note">
        Submissions are delivered to the PhoneLink server you are visiting. We only use your
        details to respond to this request.
      </p>
    </form>
  );
}
