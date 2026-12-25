'use client';

import React, { useState } from 'react';

export default function CodeExample({
  code,
  title = 'Terminal',
  variant = 'io',
}: {
  code: string;
  title?: string;
  variant?: 'io' | 'output';
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = code;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch { /* clipboard unavailable */ }
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <figure className={`mkt-codeblock${variant === 'output' ? ' mkt-codeblock--output' : ''}`}>
      <div className="mkt-codeblock-head">
        <span className="mkt-codeblock-title">{title}</span>
        {variant === 'io' ? (
          <button
            type="button"
            className="mkt-codeblock-copy"
            onClick={copy}
            aria-live="polite"
            aria-label={`Copy ${title.toLowerCase()} example`}
          >
            {copied ? 'Copied ✓' : 'Copy'}
          </button>
        ) : null}
      </div>
      <pre><code>{code}</code></pre>
    </figure>
  );
}
