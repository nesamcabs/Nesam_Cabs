import { useRef, useState } from "react";
import { canAccessPage, type AdminAccess } from "../config/permissions";
import type { NavBadges } from "../hooks/useNavBadges";
import BrandBanner, { type BrandBannerHandle } from "./shell/BrandBanner";
import { NAV_GROUPS } from "./shell/navConfig";
import Icon from "./ui/Icon";

interface SidebarProps {
  activePage: string;
  onNavigate: (page: string) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  /** Mobile drawer state (below 1024px the sidebar slides over the page). */
  mobileOpen: boolean;
  onCloseMobile: () => void;
  userName?: string | null;
  userEmail?: string | null;
  access: AdminAccess;
  badges: NavBadges;
  /** First page this admin may open (the brand link). */
  homePage?: string;
}

/** Count shown beside a nav item; 0 means nothing to flag. */
function badgeFor(id: string, b: NavBadges): number {
  switch (id) {
    case "bookings": return b.newBookings;
    case "trips": return b.trips;
    case "marketplace": return b.marketplace;
    case "vendor-bids": return b.vendorBids;
    case "vendors": return b.vendors;
    case "drivers": return b.drivers;
    case "notifications": return b.notifications;
    case "support": return b.support;
    case "inbox": return b.support;
    case "customer-leads": return b.leads;
    case "partner-requests": return b.partnerRequests;
    default: return 0;
  }
}

/** Which groups the admin folded (kept per browser). First visit: only the groups marked startsClosed. */
const FOLD_KEY = "nesam.admin.nav.closed";
function loadFolded(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(FOLD_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed as Record<string, boolean>;
    }
  } catch {
    /* storage blocked or damaged: use the defaults */
  }
  return Object.fromEntries(NAV_GROUPS.filter((g) => g.startsClosed).map((g) => [g.label, true]));
}

export default function Sidebar({ activePage, onNavigate, collapsed, onToggleCollapse, mobileOpen, onCloseMobile, userName, userEmail, access, badges, homePage = "dashboard" }: SidebarProps) {
  const groups = NAV_GROUPS
    .map((g) => ({ ...g, items: g.items.filter((i) => !i.hidden && canAccessPage(access, i.id) && !(i.unlessAccess && canAccessPage(access, i.unlessAccess))) }))
    .filter((g) => g.items.length > 0);
  const [folded, setFolded] = useState<Record<string, boolean>>(loadFolded);
  const toggleGroup = (label: string) =>
    setFolded((prev) => {
      const next = { ...prev, [label]: !prev[label] };
      try {
        window.localStorage.setItem(FOLD_KEY, JSON.stringify(next));
      } catch {
        /* the fold still works for this visit */
      }
      return next;
    });
  const displayName = userName || userEmail?.split("@")[0] || "Admin";
  const brand = useRef<BrandBannerHandle>(null);

  return (
    <>
      {mobileOpen && <div className="ds-scrim" onClick={onCloseMobile} aria-hidden="true" />}
      <aside className="ds-sidebar" data-collapsed={collapsed} data-open={mobileOpen} aria-label="Primary">
        <div className="flex items-start">
          <a
            className="ds-brand"
            href="#dashboard"
            onClick={(e) => {
              e.preventDefault();
              onNavigate(homePage);
            }}
            aria-label={access.isSuper ? "NESAM Super Admin — dashboard" : "NESAM office workspace — home"}
            onMouseEnter={() => brand.current?.play()}
          >
            <BrandBanner ref={brand} />
            <img className="ds-brand__icon" src="/brand/nesam-cabs-emblem.webp" alt="" />
          </a>
        </div>
        <button
          type="button"
          className="ds-collapse"
          onClick={onToggleCollapse}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          <span className="ds-collapse__pill">
            <span className="ds-collapse__icon"><Icon name={collapsed ? "chevrons-right" : "chevrons-left"} size={14} /></span>
            {!collapsed && <span className="ds-collapse__text">Hide menu</span>}
          </span>
        </button>

        <nav className="ds-nav sidebar-scroll" aria-label="Master workspace">
          {groups.map((group) => {
            // The page being viewed keeps its group open; the icon-only sidebar never folds.
            const hasActive = group.items.some((i) => i.id === activePage);
            const isFolded = !!group.label && !collapsed && !!folded[group.label] && !hasActive;
            const foldedCount = isFolded ? group.items.reduce((n, i) => n + badgeFor(i.id, badges), 0) : 0;
            return (
            <div key={group.label || "top"} role="group" aria-label={group.label || "Dashboard"}>
              {group.label && collapsed && (
                <div className="ds-nav-group" aria-hidden="true">
                  <span>·</span>
                </div>
              )}
              {group.label && !collapsed && (
                <button
                  type="button"
                  className="ds-nav-group ds-nav-group--fold"
                  aria-expanded={!isFolded}
                  onClick={() => toggleGroup(group.label)}
                  title={isFolded ? `Open ${group.label}` : `Fold ${group.label}`}
                >
                  <span>{group.label}</span>
                  {foldedCount > 0 && <span className="ds-nav-count">{foldedCount > 99 ? "99+" : foldedCount}</span>}
                  <Icon name="chevron-down" size={14} className="ds-nav-group__chev" />
                </button>
              )}
              {!isFolded && group.items.map((item) => {
                const count = badgeFor(item.id, badges);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="ds-nav-item"
                    data-page={item.id}
                    aria-current={activePage === item.id ? "page" : undefined}
                    title={collapsed ? item.label : undefined}
                    aria-label={collapsed ? `${item.label}${count ? `, ${count} pending` : ""}` : undefined}
                    onClick={() => onNavigate(item.id)}
                  >
                    <Icon name={item.icon} />
                    {!collapsed && <span>{item.label}</span>}
                    {count > 0 && <span className="ds-nav-count">{count > 99 ? "99+" : count}</span>}
                  </button>
                );
              })}
            </div>
            );
          })}
        </nav>

        <div className="ds-master-tag">
          <Icon name="shield-check" />
          {!collapsed && (
            <span>
              <strong>{access.isSuper ? "Master account" : access.roleName}</strong>
              <small title={userEmail ?? undefined}>{userEmail || displayName}</small>
            </span>
          )}
        </div>
      </aside>
    </>
  );
}
