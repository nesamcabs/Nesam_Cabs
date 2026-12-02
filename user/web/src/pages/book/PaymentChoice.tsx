// "Payment method": book now and pay later, pay a part now (the office sets the percentage), or pay everything now.
// Which of them appear is the office's decision per pickup district and date (Service & Fare Settings › Payment options); the server
// sends the list and checks the choice again when the booking is made.
import type { CSSProperties } from 'react';
import { choiceText, type PayChoice, type PayChoiceId } from '@core/services/paymentService';
import { formatINR } from '@core/utils/format';
import { useT } from '@/i18n';
import './paymentChoice.css';

export function PaymentChoice({ choices, value, onChange, total, disabled }: { choices: PayChoice[]; value: PayChoiceId; onChange: (id: PayChoiceId) => void; total: number; disabled?: boolean }) {
  const tr = useT();
  const at = Math.max(0, choices.findIndex((c) => c.id === value));
  const chosen = choices[at];
  return (
    <section className="rxpay" aria-labelledby="rxpay-title">
      <h2 id="rxpay-title" className="cb__h2">{tr('Payment method')}</h2>
      {/* The ways to pay side by side, each led by what is paid now. */}
      <div className="rxpay__list" role="radiogroup" aria-labelledby="rxpay-title" aria-describedby="rxpay-note">
        {choices.map((c) => {
          const t = choiceText(c, total);
          const on = c.id === value;
          return (
            <label key={c.id} className={`rxpay__opt${on ? ' is-on' : ''}${disabled ? ' is-disabled' : ''}`}>
              <input className="rxpay__input" type="radio" name="payment-choice" value={c.id} checked={on} disabled={disabled} onChange={() => onChange(c.id)} />
              {c.recommended ? <em className="rxpay__badge"><span aria-hidden="true">★ </span>{tr('Recommended')}</em> : null}
              <span className="rxpay__amt num">{formatINR(c.id === 'later' ? 0 : t.amount)}</span>
              <strong>{c.id === 'part' ? tr('Pay {n}% Now', { n: c.percent }) : tr(t.title)}</strong>
              <span className="rxpay__mark" aria-hidden="true" />
            </label>
          );
        })}
      </div>
      {chosen ? (
        <p id="rxpay-note" className="rxpay__note" aria-live="polite" style={{ '--at': at, '--of': choices.length } as CSSProperties}>
          {tr(choiceText(chosen, total).subtitle)}
        </p>
      ) : null}
    </section>
  );
}
