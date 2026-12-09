// The wallet as a taxi roof light: a yellow sign on a little stand over a blue roof, with the balance on the sign. The same sign
// sits in the profile (as a link to the wallet, with an "Open wallet" button) and at the top of the wallet page.
import { Link } from 'react-router-dom';
import { formatINR } from '@core/utils/format';
import { Icon } from '@/components/Icon';
import { useT } from '@/i18n';
import './walletPocket.css';

export function WalletPocket({ balance, to, onOpen }: { balance: number; holder?: string; to?: string; onOpen?: () => void }) {
  const t = useT();
  const art = (
    <>
      <span className="pocket__sign">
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
      </span>
      <span className="pocket__base" aria-hidden="true" />
      <span className="pocket__roof" aria-hidden="true" />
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
