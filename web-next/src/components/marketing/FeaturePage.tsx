import Link from 'next/link';
import PortalIcon from '@/components/PortalIcon';
import ProductMock from './ProductMock';
import type { FeaturePageData } from '@/lib/marketing';

export default function FeaturePage({ data }: { data: FeaturePageData }) {
  const isPlatform = data.path.startsWith('/platform/');
  return (
    <div className="mkt-page">
      <section className="mkt-hero mkt-hero--page">
        <div className="mkt-wrap mkt-hero-grid">
          <div className="mkt-hero-copy">
            <h1>{data.headline}</h1>
            <p className="mkt-lede">{data.lede}</p>
            <div className="mkt-actions">
              <Link className="mkt-btn mkt-btn--primary" href="/console">
                Open the console <PortalIcon name="arrow-right" />
              </Link>
              <Link className="mkt-btn mkt-btn--quiet" href={isPlatform ? '/platform' : '/solutions'}>
                {isPlatform ? 'Platform overview' : 'Solutions overview'}
              </Link>
            </div>
          </div>
          <ProductMock variant={data.mock} />
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="feature-intro-heading">
        <div className="mkt-wrap">
          <div className="mkt-prose">
            <h2 id="feature-intro-heading">{data.navLabel} in PhoneLink</h2>
            {data.intro.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>

          <div className="mkt-cap-grid">
            {data.capabilities.map((c) => (
              <article className="mkt-cap-card" key={c.title}>
                <span className="mkt-cap-icon" aria-hidden="true">
                  <PortalIcon name="check" />
                </span>
                <h3>{c.title}</h3>
                <p>{c.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="mkt-section mkt-section--pale" aria-labelledby="feature-usecase-heading">
        <div className="mkt-wrap mkt-two-col">
          <div className="mkt-prose">
            <p className="mkt-eyebrow">In practice</p>
            <h2 id="feature-usecase-heading">{data.useCaseTitle}</h2>
            <p>{data.useCase}</p>
          </div>
          <aside className="mkt-related" aria-label="Related pages">
            <h3>Related</h3>
            <ul>
              {data.related.map((r) => (
                <li key={r.href + r.label}>
                  <Link href={r.href}>
                    {r.label} <PortalIcon name="arrow-right" />
                  </Link>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </section>
    </div>
  );
}
