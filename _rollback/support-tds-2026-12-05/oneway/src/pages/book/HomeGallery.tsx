// The phone look of the sections under the booking form: a clean gallery (photo grid, one-card lists, even tiles).
// HomeSections.tsx shows these under 768px and keeps its own layout on wider screens. Every tile does what its desktop
// card does: fill the booking form, or open a real page.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { COMPANY_NAME, SUPPORT_PHONE, SUPPORT_PHONE_DISPLAY } from '@core/config/constants';
import { Icon } from '@/components/Icon';
import { msg, useT, type Translate } from '@/i18n';
import { CORRIDORS, DESTINATIONS, FAQS, IMG, MORE_CORRIDORS, SERVICES, STEPS, type Corridor, type Destination, type Service } from './content';
import './homeGallery.css';

/** Services shown before "All" is tapped, in the order they fill the grid: one tall tile, two beside it, one wide. */
const LEAD = ['one-way', 'round-trip', 'airport', 'local-rental'];

function Head({ id, title, action }: { id: string; title: string; action?: React.ReactNode }) {
  const t = useT();
  return (
    <header className="hg__head">
      <h2 id={id}>{t(title)}</h2>
      {action}
    </header>
  );
}

function Toggle({ open, label, onClick }: { open: boolean; label: string; onClick: () => void }) {
  const t = useT();
  return (
    <button type="button" className="hg__act" aria-expanded={open} onClick={onClick}>
      {open ? t('Show less') : label} <span aria-hidden="true">{open ? '−' : '›'}</span>
    </button>
  );
}

export function ServicesGallery({ onPick, pages }: { onPick: (s: Service) => void; pages: Record<string, string> }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const lead = LEAD.map((id) => SERVICES.find((s) => s.id === id)).filter((s): s is Service => !!s);
  const rest = SERVICES.filter((s) => !LEAD.includes(s.id));
  return (
    <section className="hg" aria-labelledby="sec-services" id="sec-services-band">
      <Head id="sec-services" title={msg('Ways to travel')} action={<Toggle open={all} label={t('All {n}', { n: SERVICES.length })} onClick={() => setAll(!all)} />} />
      <ul className="hg-svc" id="services">
        {[...lead, ...rest].map((s, i) => (
          <li key={s.id} id={s.id} className={i === 0 ? 'is-tall' : i === 3 ? 'is-wide' : undefined} hidden={!all && i >= lead.length}>
            <button type="button" onClick={() => onPick(s)}>
              <img src={IMG(s.image)} alt={`${COMPANY_NAME} - ${t(s.title)}`} width={724} height={543} loading="lazy" />
              <span className="hg-svc__text">
                <strong>{t(s.title)}</strong>
              </span>
            </button>
            {pages[s.id] ? (
              <Link to={`/services/${pages[s.id]}`} className="hg-svc__tariff" aria-label={`${t(s.title)} — ${t('Service details & tariff')}`}>
                {t('Tariff')} ›
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
      {all ? (
        <a className="hg-call" href={`tel:${SUPPORT_PHONE}`}>
          <span>
            <strong>{t('Multi-day tours, weddings, corporate fleets')}</strong>
            <small className="num">{SUPPORT_PHONE_DISPLAY}</small>
          </span>
          <Icon name="phone" size={20} />
        </a>
      ) : null}
    </section>
  );
}

export function RoutesGallery({ onRoute, guideHref, duration }: { onRoute: (c: Corridor) => void; guideHref: (id: string) => string; duration: (t: Translate, s: string) => string }) {
  const t = useT();
  const [more, setMore] = useState(false);
  return (
    <section className="hg" aria-labelledby="sec-routes">
      <Head id="sec-routes" title={msg('Popular routes')} action={<Toggle open={more} label={t('More')} onClick={() => setMore(!more)} />} />
      <ul className="hg-list" id="routes">
        {[...CORRIDORS, ...MORE_CORRIDORS].map((c, i) => (
          <li key={c.id} id={c.id} hidden={!more && i >= CORRIDORS.length}>
            <button type="button" className="hg-list__plan" onClick={() => onRoute(c)} aria-label={t('Plan {from} to {to}, about {km}', { from: c.origin, to: c.destination, km: c.km })}>
              {c.image ? (
                <img src={IMG(c.image)} alt="" width={768} height={512} loading="lazy" />
              ) : (
                <span className="hg-list__mark" aria-hidden="true"><Icon name="route" size={20} /></span>
              )}
              <span className="hg-list__text">
                <strong>{c.origin} → {c.destination}</strong>
                <small>{c.km} · ~{duration(t, c.duration)}</small>
              </span>
              <span className="hg-list__go" aria-hidden="true">›</span>
            </button>
            <Link to={guideHref(c.id)} className="hg-list__guide">{t('Route guide & tariff')}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DestinationsGallery({ onPick }: { onPick: (d: Destination) => void }) {
  return (
    <section className="hg" aria-labelledby="sec-destinations" id="sec-destinations-band">
      <Head id="sec-destinations" title={msg('Where will you go next?')} />
      <ul className="hg-places" id="destinations">
        {DESTINATIONS.map((d) => (
          <li key={d.id} id={`destination-${d.id}`}>
            <button type="button" onClick={() => onPick(d)}>
              <img src={IMG(d.image)} alt={`${d.name} outstation taxi destination - ${d.tagline}`} width={768} height={512} loading="lazy" />
              <strong>{d.name}</strong>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export interface GalleryVehicle {
  id: string;
  name: string;
  image: string;
  seats?: number;
}

export function FleetGallery({ vehicles, onPick }: { vehicles: GalleryVehicle[]; onPick: () => void }) {
  const t = useT();
  return (
    <section className="hg" aria-labelledby="sec-fleet-title">
      <Head
        id="sec-fleet-title"
        title={msg('Our fleet')}
        action={<button type="button" className="hg__act" onClick={onPick}>{t('Get fares')} <span aria-hidden="true">›</span></button>}
      />
      <ul className="hg-fleet" id="sec-fleet">
        {vehicles.map((v) => (
          <li key={v.id} id={`vehicle-${v.id}`}>
            <img src={v.image} alt={`${COMPANY_NAME} ${v.name}`} width={320} height={210} loading="lazy" />
            <span>
              <strong>{v.name}</strong>
              {v.seats ? <small>{t('{n} seats', { n: v.seats })}</small> : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HowGallery() {
  const t = useT();
  return (
    <section className="hg" aria-labelledby="sec-how" id="sec-how-band">
      <Head id="sec-how" title={msg('How it works')} />
      <ol className="hg-how">
        {STEPS.map((s, i) => (
          <li key={s.title}>
            <b aria-hidden="true">{String(i + 1).padStart(2, '0')}</b>
            {t(s.title)}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function FaqGallery() {
  const t = useT();
  return (
    <section className="hg hg--last" aria-labelledby="sec-faq" id="sec-faq-band">
      <Head id="sec-faq" title={msg('Questions, answered')} />
      <div className="hg-faq" id="faq">
        {FAQS.map((f) => (
          <details key={f.q}>
            <summary>
              <span>{t(f.q)}</span>
              <i aria-hidden="true" />
            </summary>
            <p>{t(f.a)}</p>
          </details>
        ))}
      </div>
      <Link className="hg-faq__help" to="/support">
        <Icon name="support" size={18} /> {t('Help & support')}
      </Link>
    </section>
  );
}
