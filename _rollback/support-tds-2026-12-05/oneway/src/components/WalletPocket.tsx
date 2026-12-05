// The wallet as a thing: a taxi-yellow card sticking out of a stitched blue pocket, with the balance on the pocket and a
// snap button on its flap. The same pocket sits in the profile (as a link to the wallet) and at the top of the wallet page.
import { Link } from 'react-router-dom';
import { COMPANY_NAME } from '@core/config/constants';
import { formatINR } from '@core/utils/format';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n';
import './walletPocket.css';

export function WalletPocket({ balance, holder, to, onOpen }: { balance: number; holder: string; to?: string; onOpen?: () => void }) {
  const t = useT();
  const art = (
    <>
      <span className="pocket__card" aria-hidden="true">
        <span className="pocket__chip" />
        <span className="pocket__holder">{holder}</span>
        <span className="pocket__brand">{COMPANY_NAME}</span>
      </span>
      <span className="pocket__body">
        <span className="pocket__text">
          <span className="pocket__label">{t('Wallet balance')}</span>
          <strong className="pocket__amount num">{formatINR(balance)}</strong>
        </span>
        {to ? (
          <span className="pocket__go">
            {t('Open wallet')}
            <Icon name="chevron-right" size={14} />
          </span>
        ) : null}
        <span className="pocket__snap" aria-hidden="true" />
      </span>
    </>
  );
  return to ? (
    <Link className="pocket pocket--link" to={to} onClick={onOpen} aria-label={`${t('Wallet balance')} ${formatINR(balance)}. ${t('Open wallet')}`}>
      {art}
    </Link>
  ) : (
    <section className="pocket" aria-label={t('Wallet balance')}>
      {art}
    </section>
  );
}
