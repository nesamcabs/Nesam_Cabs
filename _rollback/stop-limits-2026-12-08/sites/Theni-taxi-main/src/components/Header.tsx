import { useState, type CSSProperties } from 'react';
import { NavLink, Link } from 'react-router-dom';
import { SUPPORT_PHONE_DISPLAY } from '@core/config/constants';
import { telHref } from '@/lib/contact';
import { Logo } from '@/components/Logo';
import { useAuth } from '@/components/AuthProvider';
import localIcon from '@/assets/icons/local-rental.svg';
import outstationIcon from '@/assets/icons/outstation.svg';
import airportIcon from '@/assets/icons/luggage.svg';
import tourIcon from '@/assets/icons/tour-package.svg';
import fareIcon from '@/assets/icons/receipt.svg';
import aboutIcon from '@/assets/icons/information.svg';
import contactIcon from '@/assets/icons/support.svg';

const NAV_LINKS = [
  { to: '/local-taxi', label: 'Local Taxi', icon: localIcon },
  { to: '/outstation-taxi', label: 'Outstation', icon: outstationIcon },
  { to: '/airport-taxi', label: 'Airport', icon: airportIcon },
  { to: '/tour-packages', label: 'Tour Packages', icon: tourIcon },
  { to: '/fare-tariff', label: 'Fare & Tariff', icon: fareIcon },
  { to: '/about', label: 'About', icon: aboutIcon },
  { to: '/contact', label: 'Contact', icon: contactIcon },
];

const svg = (body: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'>${body}</svg>`)}`;
const profileIcon = svg("<circle cx='12' cy='8' r='4'/><path d='M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7'/>");
const bookingsIcon = svg("<rect x='4' y='3' width='16' height='18' rx='2'/><path d='M8 8h8M8 12h8M8 16h5'/>");
const loginIcon = svg("<path d='M15 4h4a1 1 0 011 1v14a1 1 0 01-1 1h-4'/><path d='M10 8l4 4-4 4M14 12H4'/>");

function Chevron() {
  return (
    <svg className="mobile-nav__chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

export function Header() {
  const [open, setOpen] = useState(false);
  const { profile, initializing, requireProfile } = useAuth();
  const login = () => {
    setOpen(false);
    void requireProfile().catch(() => undefined);
  };

  return (
    <header className="site-header">
      <div className="wrap site-header__bar">
        <Link to="/" className="brand-mark" onClick={() => setOpen(false)}>
          <Logo className="brand-mark__logo" />
        </Link>

        <nav className="main-nav" aria-label="Primary">
          {NAV_LINKS.map((l) => (
            <NavLink key={l.to} to={l.to} className={({ isActive }) => (isActive ? 'is-active' : '')}>
              {l.label}
            </NavLink>
          ))}
        </nav>

        <div className="header-actions">
          {initializing ? null : profile ? (
            <>
              <Link className="header-account" to="/my-bookings">My Bookings</Link>
              <Link className="header-account header-account--solid" to="/profile">Profile</Link>
            </>
          ) : (
            <button type="button" className="header-account header-account--solid" onClick={login}>Login</button>
          )}
          <a className="header-call" href={telHref()}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.7 3.6.8.6 0 1 .5 1 1V20c0 .6-.4 1-1 1-9.4 0-17-7.6-17-17 0-.6.4-1 1-1h3.2c.5 0 1 .4 1 1 .1 1.3.4 2.5.8 3.6.1.4 0 .8-.2 1L6.6 10.8z" />
            </svg>
            <span>{SUPPORT_PHONE_DISPLAY}</span>
          </a>
          <button
            type="button"
            className="nav-toggle"
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
              </svg>
            )}
          </button>
        </div>
      </div>

      <div className={`mobile-nav ${open ? 'is-open' : ''}`}>
        <ul className="mobile-nav__list">
          {initializing ? null : profile ? (
            <>
              <li>
                <NavLink to="/profile" onClick={() => setOpen(false)}>
                  <i className="mobile-nav__icon" aria-hidden="true" style={{ '--icon': `url("${profileIcon}")` } as CSSProperties} />
                  <span>Profile</span>
                  <Chevron />
                </NavLink>
              </li>
              <li className="mobile-nav__split">
                <NavLink to="/my-bookings" onClick={() => setOpen(false)}>
                  <i className="mobile-nav__icon" aria-hidden="true" style={{ '--icon': `url("${bookingsIcon}")` } as CSSProperties} />
                  <span>My Bookings</span>
                  <Chevron />
                </NavLink>
              </li>
            </>
          ) : (
            <li className="mobile-nav__split">
              <button type="button" onClick={login}>
                <i className="mobile-nav__icon" aria-hidden="true" style={{ '--icon': `url("${loginIcon}")` } as CSSProperties} />
                <span>Login</span>
                <Chevron />
              </button>
            </li>
          )}
          {NAV_LINKS.map((l) => (
            <li key={l.to}>
              <NavLink to={l.to} onClick={() => setOpen(false)}>
                <i className="mobile-nav__icon" aria-hidden="true" style={{ '--icon': `url("${l.icon}")` } as CSSProperties} />
                <span>{l.label}</span>
                <svg className="mobile-nav__chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9 6l6 6-6 6" />
                </svg>
              </NavLink>
            </li>
          ))}
        </ul>
        <div className="mobile-nav__cta">
          <Link to="/book" className="btn btn--block mobile-nav__book" onClick={() => setOpen(false)}>
            Book a taxi
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </Link>
          <a className="btn btn--secondary" href={telHref()}>
            Call
          </a>
        </div>
      </div>
    </header>
  );
}
