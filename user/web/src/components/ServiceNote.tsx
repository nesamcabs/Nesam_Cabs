// The one-line note under a service's tabs (Customer UX 9.0) and its "Details" dialog: what the service includes, what it does not,
// and which charges are extra. The words live in `@/lib/serviceCopy`; no price is ever written here.
import { useEffect, useState } from 'react';
import { SERVICE_COPY, type ServiceNoteKind } from '@/lib/serviceCopy';
import { Icon } from '@/components/Icon';
import { Dialog } from '@/components/ui';
import { useT } from '@/i18n';
import './serviceNote.css';

export function ServiceNote({ kind, className = '' }: { kind: ServiceNoteKind; className?: string }) {
  const [open, setOpen] = useState(false);
  const t = useT();
  const base = SERVICE_COPY[kind];
  // The words are kept in English in @/lib/serviceCopy and translated here (the Tamil keeps the ' · ' separators).
  const copy = { ...base, title: t(base.title), sub: t(base.sub), intro: t(base.intro), heading: t(base.heading) };
  // The note is a "taxi lamp" box: the service name sits on a yellow roof lamp, and the points under it show one at a time,
  // each flipping up into place. A part of the title that only repeats the lamp ("Round trip") is left out. The English parts
  // run beside the translated ones, so a "No …" point gets a "not included" mark in either language.
  const english = [...base.title.split(' · '), ...base.sub.split(' · ')];
  const translated = [...copy.title.split(' · '), ...copy.sub.split(' · ')];
  const points = english
    .map((en, i) => ({ en: en.trim(), text: (translated[i] ?? '').trim() }))
    .filter((p) => p.text && p.en.toLowerCase() !== base.heading.toLowerCase());
  const count = points.length;
  const [step, setStep] = useState({ kind, at: 0 });
  // Another service starts from its first point.
  const active = step.kind === kind ? step.at % count : 0;
  useEffect(() => {
    if (open) return undefined;
    const timer = window.setTimeout(() => setStep({ kind, at: (active + 1) % count }), 2600);
    return () => window.clearTimeout(timer);
  }, [kind, active, count, open]);
  return (
    <>
      <button
        type="button"
        className={`svc-note svc-note--lamp svc-note--${kind} ${className}`}
        aria-haspopup="dialog"
        aria-label={t('{title}. {sub}. Tap for {service} service details', { title: copy.title, sub: copy.sub, service: copy.heading })}
        onClick={() => setOpen(true)}
      >
        <span className="svc-lamp__tag" aria-hidden="true">{copy.heading}</span>
        {/* All the points share one cell, so the box keeps the height of the longest one and never jumps. */}
        <span className="svc-lamp__view" aria-hidden="true">
          {points.map((p, i) => {
            const no = p.en.startsWith('No ');
            return (
              <span key={`${kind}-${i}`} className={`svc-lamp__point ${i === active ? 'is-on' : ''}`}>
                <svg className="svc-lamp__mark" viewBox="0 0 22 22" fill="none">
                  <circle cx="11" cy="11" r="10" />
                  <path d={no ? 'M7 11h8' : 'M6.5 11.5l3 3 6-7'} />
                </svg>
                <span>{p.text}</span>
              </span>
            );
          })}
        </span>
        <span className="svc-lamp__steps" aria-hidden="true">
          {points.map((_, i) => (
            <i key={i} className={i === active ? 'is-on' : undefined} />
          ))}
        </span>
        {/* A map pin (the one in the NESAM logo) with an "i" in it, standing on a ripple. */}
        <span className="svc-lamp__info" aria-hidden="true">
          <svg viewBox="0 0 24 30" fill="none">
            <ellipse className="svc-lamp__ripple" cx="12" cy="27.4" rx="6" ry="2" />
            <g className="svc-lamp__pin">
              <path className="svc-lamp__pin-body" d="M12 1C6.5 1 2.5 5 2.5 10.2c0 6.3 7.3 14.6 9 16.4.3.3.7.3 1 0 1.7-1.8 9-10.1 9-16.4C21.5 5 17.5 1 12 1z" />
              <circle cx="12" cy="7" r="1.6" fill="#fff" />
              <rect x="10.8" y="10" width="2.4" height="7" rx="1.2" fill="#fff" />
            </g>
          </svg>
        </span>
      </button>
      {open ? (
        <Dialog title={copy.heading} onClose={() => setOpen(false)} className="svc-dialog" footer={<button type="button" className="svc-dialog__ok" onClick={() => setOpen(false)}>{t('Understood')}</button>}>
          <div className="svc-dialog__intro">
            <small>{t('Trip summary')}</small>
            <p>{copy.intro}</p>
          </div>
          {/* A numbered terms sheet: each clause has a status tag; additional charges close it as a highlighted band */}
          <ol className="svc-dialog__list">
            {base.items.map(([label, text]) => {
              const band = label === 'Additional charges';
              const mark = label === 'Exclusions' ? 'no' : /additional|extra|waiting|time|morning/i.test(label) ? 'extra' : 'ok';
              const status = mark === 'no' ? 'Not covered' : mark === 'extra' ? 'Chargeable' : 'Covered';
              return (
                <li key={label} className={band ? 'is-band' : undefined}>
                  <div className="svc-dialog__row">
                    <strong>{t(label)}</strong>
                    {band ? null : <span className={`svc-dialog__mark is-${mark}`}>{t(status)}</span>}
                  </div>
                  <p>{t(text)}</p>
                </li>
              );
            })}
          </ol>
        </Dialog>
      ) : null}
    </>
  );
}
