import { Link } from 'react-router-dom';
import { SUPPORT_EMAIL, SUPPORT_PHONE_DISPLAY } from '@core/config/constants';
import { telHref, whatsappHref } from '@/lib/contact';
import { ROUTES } from '@/data/routesData';
import { Logo } from '@/components/Logo';

/** The company line, worded as on the NESAM Cabs footer. */
const FOOTER_COMPANY = { name: 'Nesam Tours & Travels Private Limited', address: '77/B, Goundar Street, Koduvilarpatti, Theni, Tamil Nadu 625534' } as const;

export function Footer() {
  const year = new Date().getFullYear();
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div className="footer-road">
          <div className="footer-road__ends">
            <div><small>From</small><strong>Theni</strong></div>
            <div><small>To</small><strong>Anywhere you like</strong></div>
          </div>
          <div className="footer-road__line" aria-hidden="true">
            <i />
            <span />
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l1.5-4.5A2 2 0 0 1 8.4 7h7.2a2 2 0 0 1 1.9 1.5L19 13m-14 0v5h2v-2h10v2h2v-5m-14 0h14M7.5 14.5h.01M16.5 14.5h.01" /></svg>
            <span />
            <i />
          </div>
          <Link to="/book" className="footer-road__go">Book a taxi</Link>
          <p>No prepayment</p>
        </div>
      </div>

      <div className="wrap site-footer__top">
        <div className="footer-brand">
          <Link to="/" className="footer-mark">
            <Logo />
          </Link>
          <p>Local and outstation taxi booking for Theni district and nearby towns.</p>
        </div>

        <div>
          <h4>Services</h4>
          <ul>
            <li><Link to="/local-taxi">Local Taxi</Link></li>
            <li><Link to="/outstation-taxi">Outstation Taxi</Link></li>
            <li><Link to="/airport-taxi">Airport Taxi</Link></li>
            <li><Link to="/tour-packages">Tour Packages</Link></li>
            <li><Link to="/fare-tariff">Fare &amp; Tariff</Link></li>
          </ul>
        </div>

        <div className="footer-routes">
          <h4>Popular routes</h4>
          <ul>
            {ROUTES.slice(0, 6).map((r) => (
              <li key={r.slug}><Link to={`/theni-to/${r.slug}`}>Theni to {r.destination}</Link></li>
            ))}
          </ul>
        </div>

        <div>
          <h4>Company</h4>
          <ul>
            <li><Link to="/about">About us</Link></li>
            <li><Link to="/contact">Contact</Link></li>
            <li><Link to="/faq">FAQ</Link></li>
            <li><Link to="/book">Book a taxi</Link></li>
            <li><a href={whatsappHref()} target="_blank" rel="noopener noreferrer">WhatsApp us</a></li>
            <li><a href={`mailto:${SUPPORT_EMAIL}`}>Email us</a></li>
          </ul>
        </div>
      </div>

      <div className="wrap">
        <p className="footer-company">
          <strong>Theni Taxi</strong> is a brand of <strong>{FOOTER_COMPANY.name}</strong>
          <i aria-hidden="true" />{FOOTER_COMPANY.address}
          <i aria-hidden="true" />Phone: <a href={telHref()}>{SUPPORT_PHONE_DISPLAY}</a>
        </p>
        <div className="site-footer__bottom">
          <span>© {year} Theni Taxi · A Unit of {FOOTER_COMPANY.name}</span>
          <span>Cash or UPI to your driver · nothing is charged when you book</span>
        </div>
      </div>
    </footer>
  );
}
