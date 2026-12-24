'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useConsole } from '@/lib/console';

export default function LoginPage() {
  const { login } = useConsole();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await login(email.trim(), password);
      router.replace('/console/dashboard');
    } catch (err: any) {
      setError(err?.message || 'Sign in failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={submit}>
        <div className="brand">Phone<span>Link</span></div>
        <h2>Administrator Sign In</h2>
        <div className="field">
          <label htmlFor="login-email">Email</label>
          <input
            id="login-email" type="email" required autoComplete="email"
            value={email} onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="login-password">Password</label>
          <input
            id="login-password" type="password" required autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <button type="submit" className="primary full-width" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign In'}
        </button>
        <p className="form-error">{error}</p>
        <p className="small dim" style={{ textAlign: 'center', marginTop: 8 }}>
          Registered administrators manage their own device fleet here.
        </p>
      </form>
    </div>
  );
}
