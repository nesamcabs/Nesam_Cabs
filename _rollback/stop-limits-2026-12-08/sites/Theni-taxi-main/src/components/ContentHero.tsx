import { BackButton } from '@/components/BackButton';
import type { ReactNode } from 'react';

export function ContentHero({ eyebrow, title, intro, breadcrumb, children }: { eyebrow: string; title: string; intro: string; breadcrumb: string; children?: ReactNode }) {
  return (
    <section className="content-hero">
      <div className="wrap">
        <BackButton onDark />
        <span className="eyebrow" aria-label={breadcrumb}>{eyebrow}</span>
        <h1>{title}</h1>
        <p>{intro}</p>
        {children}
      </div>
    </section>
  );
}
