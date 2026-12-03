// Shown when the drop chosen on Local Pickup & Drop is outside the city: the journey, its distance, Local beside the
// recommended Outstation, and the choice to move to an Outstation booking or stay on Local.
import { Button, Dialog } from '@/components/ui';
import './outstationDialog.css';
import { richText, useT } from '@/i18n';

export function OutstationDialog({
  from,
  to,
  km,
  onStay,
  onSwitch,
}: {
  from: string;
  to: string;
  km: number;
  onStay: () => void;
  onSwitch: () => void;
}) {
  const t = useT();
  return (
    <Dialog
      className="ostn"
      title={
        <>
          <span className="ostn__eyebrow">{t('Service advisory')}</span>
          {t('Outstation service required')}
        </>
      }
      onClose={onStay}
      footer={
        <>
          <Button variant="secondary" onClick={onStay}>{t('Remain on Local')}</Button>
          <Button onClick={onSwitch}>{t('Continue with Outstation')}</Button>
        </>
      }
    >
      <div className="ostn__trip">
        <div className="ostn__place">
          <small>{t('Pickup')}</small>
          <strong>{from}</strong>
        </div>
        <b className="ostn__km">≈ {km} km</b>
        <div className="ostn__place ostn__place--end">
          <small>{t('Drop')}</small>
          <strong>{to}</strong>
        </div>
      </div>

      <div className="ostn__swap">
        <div className="ostn__opt">
          <svg viewBox="0 0 44 30" aria-hidden="true">
            <path d="M4 28V12h12v16M16 28V4h14v24M30 28V15h10v13M2 28h40M21 10h4M21 16h4" />
          </svg>
          <strong>{t('Local')}</strong>
          <span>{t('Within one city')}</span>
        </div>
        <i className="ostn__arrow" aria-hidden="true">→</i>
        <div className="ostn__opt ostn__opt--yes">
          <svg viewBox="0 0 44 30" aria-hidden="true">
            <path d="M2 28 18 4M42 28 26 4M22 6v4M22 15v4M22 24v4" />
          </svg>
          <strong>{t('Outstation')}</strong>
          <span>{t('Recommended')}</span>
        </div>
      </div>

      <p className="ostn__text">
        {richText(t('{local} covers travel within one city. We recommend booking this journey as an {outstation} trip.'), { local: <b key="l">{t('Local Pickup & Drop')}</b>, outstation: <b key="o">{t('Outstation')}</b> })}
      </p>
    </Dialog>
  );
}
