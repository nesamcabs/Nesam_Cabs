// Photo credits: who took each place photograph on the booking page and under which licence it is used (Wikimedia Commons).
// Linked from the footer; most of the licences ask for this credit.
import { PageHead } from '@/components/ui';
import { useSeo } from '@/lib/seo';
import { useT } from '@/i18n';
import { STORY_PLACES, storyPhoto } from './book/places';
import './photoCredits.css';

const SEO = {
  title: 'Photo credits',
  description: 'Who took the place photographs shown on our booking page, and the licence each one is used under.',
  canonical: '/photo-credits',
};

export function PhotoCreditsPage() {
  useSeo(SEO);
  const t = useT();
  const places = [...STORY_PLACES].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <PageHead title={t('Photo credits')} />
      <div className="page credits">
        <p className="credits__intro">{t('The place photographs on our booking page come from Wikimedia Commons. Thank you to the photographers below.')}</p>
        <ul className="credits__list">
          {places.map((p) => (
            <li key={p.id} className="credits__row">
              <img src={storyPhoto(p)} alt="" width={96} height={64} loading="lazy" style={{ objectPosition: `50% ${p.focus}%` }} />
              <div className="credits__text">
                <strong>{p.name}</strong>
                <span>
                  {t('Photo')}: {p.author}
                </span>
                <span>
                  {p.licenceUrl ? (
                    <a href={p.licenceUrl} target="_blank" rel="noopener noreferrer">{p.licence}</a>
                  ) : (
                    p.licence
                  )}
                  {' · '}
                  <a href={p.source} target="_blank" rel="noopener noreferrer">Wikimedia Commons</a>
                </span>
              </div>
            </li>
          ))}
        </ul>
        <p className="credits__note">{t('The photos are cropped to fit the page.')}</p>
      </div>
    </>
  );
}
