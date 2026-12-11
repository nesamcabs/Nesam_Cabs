import { useState, useEffect, useMemo } from "react";
import { CATEGORIES, CATEGORY_LABEL, categoryOf } from "../services/notificationModel";
import DeliveryLog from "../components/DeliveryLog";
import { useNotifications } from "../components/NotificationHost";
import { NotificationRecord } from "../types";
import {
  subscribeOutboundNotifications,
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
  dismissAdminNotification,
  sendAdminNotification,
  subscribeCustomers,
  subscribeDrivers,
  subscribeVendors,
} from "../services/adminFirestoreService";
import { displayName } from "../utils/displayFormat";
import { maskEmail, maskMobile } from "../utils/maskContact";
import InfoTip from "../components/ui/InfoTip";

interface NotificationsPageProps {
  onNavigate?: (page: string) => void;
}

const typeIcon: Record<string, { label: string; color: string; bg: string }> = {
  booking: { label: "Booking", color: "#059669", bg: "#ECFDF5" },
  payment: { label: "Finance", color: "#16A34A", bg: "#F0FDF4" },
  payout: { label: "Payout", color: "#16A34A", bg: "#F0FDF4" },
  trip: { label: "Trip", color: "#d6162a", bg: "#FEF2F2" },
  alert: { label: "Alert", color: "#DC2626", bg: "#FEF2F2" },
  vendor: { label: "Nesam Partner", color: "#7C3AED", bg: "#F5F3FF" },
  driver: { label: "Driver", color: "#2563EB", bg: "#EFF6FF" },
  penalty: { label: "Penalty", color: "#D97706", bg: "#FFFBEB" },
  marketplace: { label: "Marketplace", color: "#D97706", bg: "#FFFBEB" },
  system: { label: "System", color: "#4B5563", bg: "#F3F4F6" },
};

const TEMPLATES = [
  {
    name: "KYC Reminder",
    target: "all_drivers" as const,
    channel: "In-App" as const,
    type: "driver",
    title: "Document Verification Required",
    message: "Please ensure your Driving License, RC, and Insurance documents are up to date to maintain online trip dispatch.",
  },
  {
    name: "Surge / Holiday Alert",
    target: "all_drivers" as const,
    channel: "Push Notification" as const,
    type: "alert",
    title: "High Demand Expected This Weekend!",
    message: "Festive season demand is active across Chennai, Coimbatore & Madurai routes. Go online to maximize your trip earnings.",
  },
  {
    name: "Customer Booking Offer",
    target: "all_customers" as const,
    channel: "WhatsApp" as const,
    type: "booking",
    title: "Flat ₹200 OFF on Outstation Cabs",
    message: "Planning a weekend getaway? Use promo code NESAM200 on your next outstation booking. Valid till Sunday midnight.",
  },
  {
    name: "System Maintenance Notice",
    target: "admin" as const,
    channel: "In-App" as const,
    type: "system",
    title: "Scheduled Maintenance Window",
    message: "Server maintenance scheduled for tonight from 02:00 AM to 03:00 AM IST. Offline dispatch procedures will be in effect.",
  },
];

// Page links open through the notification context (NotificationHost), which knows the booking to open.
export default function NotificationsPage(_props: NotificationsPageProps) {
  const [activeTab, setActiveTab] = useState<"inbox" | "outbox" | "send" | "delivery">("inbox");
  const [filterType, setFilterType] = useState("All");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // The office inbox and live operational alerts: the one subscription the whole console shares.
  const { notifications: adminNotifs, open: openNotification } = useNotifications();

  // Outbound Notifications (Sent to drivers, customers, vendors)
  const [outboundNotifs, setOutboundNotifs] = useState<NotificationRecord[]>([]);
  const [outboundFilter, setOutboundFilter] = useState<"all" | "driver" | "customer" | "vendor">("all");

  // User lists for recipient selection
  const [users, setUsers] = useState<{ id: string; name: string; type: "customer" | "driver" | "vendor" }[]>([]);

  // Compose State
  const [sendTarget, setSendTarget] = useState<"admin" | "all_drivers" | "all_customers" | "all_vendors" | "single_user">("admin");
  const [selectedUserId, setSelectedUserId] = useState("");
  const [sendBrand, setSendBrand] = useState<"all" | "nesam" | "people_taxi" | "onewaycarrentals">("all");
  const [sendChannel, setSendChannel] = useState<"In-App" | "SMS" | "WhatsApp" | "Email" | "Push Notification">("In-App");
  const [sendCategory, setSendCategory] = useState("alert");
  const [sendTitle, setSendTitle] = useState("");
  const [sendMessage, setSendMessage] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [sendSuccessMessage, setSendSuccessMessage] = useState("");
  const [sendError, setSendError] = useState("");

  useEffect(() => {
    // 2. Subscribe to outbound platform notifications
    const unsubOutbound = subscribeOutboundNotifications(setOutboundNotifs);

    // 3. Subscribe to users (customers, drivers, vendors)
    const unsubCust = subscribeCustomers((custs) =>
      setUsers((prev) => [
        ...prev.filter((u) => u.type !== "customer"),
        ...custs.map((c) => ({
          id: c.id,
          name: `${c.name || "Customer"} (${maskMobile(c.phone || c.phoneMasked) || maskEmail(c.email) || "No contact"})`,
          type: "customer" as const,
        })),
      ]),
    );

    const unsubDrv = subscribeDrivers((drvs) =>
      setUsers((prev) => [
        ...prev.filter((u) => u.type !== "driver"),
        ...drvs.map((d) => ({
          id: d.id,
          name: `${d.name || "Driver"} (${d.phone || (d as any).vehicle || (d as any).vehicleNumber || "Driver"})`,
          type: "driver" as const,
        })),
      ]),
    );

    const unsubVend = subscribeVendors((vends) =>
      setUsers((prev) => [
        ...prev.filter((u) => u.type !== "vendor"),
        ...vends.map((v) => ({
          id: v.id,
          name: `${v.companyName || v.name || "Nesam Partner"} (${v.phone || "Nesam Partner"})`,
          type: "vendor" as const,
        })),
      ]),
    );

    return () => {
      unsubOutbound();
      unsubCust();
      unsubDrv();
      unsubVend();
    };
  }, []);

  const displayAdminNotifs = adminNotifs;
  const unreadCount = displayAdminNotifs.filter((n) => !n.read).length;

  // Filtered Admin Inbox Alerts
  const filteredAdminNotifs = useMemo(() => {
    return displayAdminNotifs
      .filter((n) => filterType === "All" || categoryOf(n) === filterType)
      .filter((n) => (!unreadOnly ? true : !n.read))
      .filter((n) => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return (
          n.title?.toLowerCase().includes(q) ||
          n.message?.toLowerCase().includes(q) ||
          n.type?.toLowerCase().includes(q)
        );
      });
  }, [displayAdminNotifs, filterType, unreadOnly, searchQuery]);

  // Filtered Outbound Notifications
  const filteredOutboundNotifs = useMemo(() => {
    return outboundNotifs
      .filter((n) => {
        if (outboundFilter === "all") return true;
        return n.recipientType === outboundFilter;
      })
      .filter((n) => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return (
          n.title?.toLowerCase().includes(q) ||
          n.message?.toLowerCase().includes(q) ||
          n.recipientName?.toLowerCase().includes(q) ||
          n.recipientType?.toLowerCase().includes(q)
        );
      });
  }, [outboundNotifs, outboundFilter, searchQuery]);

  // Same destination as the header bell and the popups: the notification's own target, with its booking opened.
  const handleAction = (n: NotificationRecord) => openNotification(n);

  const handleSend = async () => {
    setSendError("");
    if (!sendTitle.trim() || !sendMessage.trim()) {
      setSendError("Enter both a title and a message.");
      return;
    }

    setIsSending(true);
    const selectedUser = users.find((u) => u.id === selectedUserId);

    const res = await sendAdminNotification({
      target: sendTarget,
      recipientId: selectedUserId,
      recipientName: selectedUser?.name,
      recipientType: selectedUser?.type,
      channel: sendChannel,
      type: sendCategory,
      title: sendTitle.trim(),
      message: sendMessage.trim(),
      ...(sendTarget === "all_customers" || sendTarget === "single_user" ? { brand: sendBrand } : {}),
    });

    setIsSending(false);
    if (res.success) {
      const detail = Object.entries(res.channels ?? {})
        .filter(([c]) => c !== "in_app")
        .map(([c, t]) => `${c}: ${t.sent} sent${t.failed ? `, ${t.failed} failed` : ""}${t.notConfigured ? `, ${t.notConfigured} not set up on the server` : ""}`)
        .join(" · ");
      setSendSuccessMessage(
        sendTarget === "admin"
          ? "Alert posted to the admin inbox."
          : `Sent to ${res.count} recipient${res.count === 1 ? "" : "s"}.${detail ? ` ${detail}.` : ""}`,
      );
      setSendTitle("");
      setSendMessage("");
      setTimeout(() => setSendSuccessMessage(""), 4000);
    } else {
      setSendError(res.error || "The notification was not sent. Check your connection and permissions, then try again.");
    }
  };

  const applyTemplate = (t: (typeof TEMPLATES)[0]) => {
    setSendTarget(t.target);
    setSendChannel(t.channel);
    setSendCategory(t.type);
    setSendTitle(t.title);
    setSendMessage(t.message);
  };

  const typesList: string[] = ["All", ...CATEGORIES];

  return (
    <div className="ntf">
      {/* The menu and the section switch already name this page: the heading stays for screen readers. */}
      <h1 className="sr-only">Notifications &amp; alert center</h1>

      <div className="ntf-tabs">
        {(
          [
            ["inbox", "Admin alerts", unreadCount],
            ["outbox", "Sent notices", outboundNotifs.length],
            ["delivery", "Delivery log", 0],
            ["send", "Compose & send", 0],
          ] as const
        ).map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            aria-pressed={activeTab === id}
            onClick={() => { setActiveTab(id); setSearchQuery(""); }}
          >
            <span>{label}</span>
            {count > 0 && <em>{count}</em>}
          </button>
        ))}
      </div>

      {activeTab === "delivery" && <DeliveryLog />}

      {/* TAB 1: ADMIN ALERTS INBOX */}
      {activeTab === "inbox" && (
        <>
          <div className="ntf-bar">
            <div role="group" aria-label="Alert category">
              {typesList.map((t) => {
                const count = t === "All" ? displayAdminNotifs.length : displayAdminNotifs.filter((n) => categoryOf(n) === t).length;
                // An empty category is left out, unless it is the one being shown.
                if (count === 0 && t !== "All" && filterType !== t) return null;
                return (
                  <button key={t} type="button" className="ntf-chip" aria-pressed={filterType === t} onClick={() => setFilterType(t)}>
                    {t === "All" ? "All" : CATEGORY_LABEL[t as keyof typeof CATEGORY_LABEL]}
                    <em>{count}</em>
                  </button>
                );
              })}
            </div>

            <div>
              <button type="button" className="ntf-btn" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(!unreadOnly)}>
                Unread only
              </button>
              {unreadCount > 0 && (
                <button type="button" className="ntf-btn ntf-btn--red" onClick={() => markAllAdminNotificationsRead(displayAdminNotifs)}>
                  Mark all read
                </button>
              )}
            </div>
          </div>

          {filteredAdminNotifs.length === 0 ? (
            <div className="ntf-empty">
              {unreadOnly ? "No unread alerts." : "No alerts in this category."}
            </div>
          ) : (
            <div>
              {filteredAdminNotifs.map((n) => {
                const badge = typeIcon[n.type] || typeIcon.system;
                return (
                  <article key={n.id} className={`ntf-row${n.read ? "" : " ntf-row--new"}`}>
                    <span className="ntf-dot" aria-hidden="true" />
                    <div className="ntf-text">
                      <h3>
                        {n.title}
                        {n.priority === "urgent" && <span className="ntf-tag ntf-tag--urgent">Urgent</span>}
                        {/* "System" names no subject, so only the real subjects get a tag. */}
                        {badge !== typeIcon.system && (
                          <span className="ntf-tag" style={{ color: badge.color, backgroundColor: badge.bg }}>{badge.label}</span>
                        )}
                      </h3>
                      <p>{n.message}</p>
                    </div>
                    <span className="ntf-time">{n.time}</span>
                    <div className="ntf-acts">
                      <button type="button" className="ntf-btn ntf-btn--red" onClick={() => handleAction(n)}>
                        Take action
                      </button>
                      <button type="button" className="ntf-btn ntf-mark" onClick={() => markAdminNotificationRead({ ...n, read: !n.read })}>
                        {n.read ? "Mark unread" : "Mark read"}
                      </button>
                      <button
                        type="button"
                        className="ntf-x"
                        onClick={() => dismissAdminNotification(n)}
                        title="Dismiss notification"
                        aria-label="Dismiss notification"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* TAB 2: SENT NOTIFICATIONS / OUTBOX AUDIT LOG */}
      {activeTab === "outbox" && (
        <>
          <div className="ntf-bar">
            <div role="group" aria-label="Recipient">
              {(["all", "driver", "customer", "vendor"] as const).map((r) => (
                <button key={r} type="button" className="ntf-chip" aria-pressed={outboundFilter === r} onClick={() => setOutboundFilter(r)}>
                  {r === "all" ? "All" : r === "vendor" ? "Nesam Partners" : `${r}s`}
                </button>
              ))}
            </div>
            <div>
              <input
                type="search"
                className="ntf-search"
                placeholder="Search sent notices"
                aria-label="Search sent notices"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          </div>

          {filteredOutboundNotifs.length === 0 ? (
            <div className="ntf-empty">No sent notices match.</div>
          ) : (
            <div>
              {filteredOutboundNotifs.map((n) => {
                const role = n.recipientType === "vendor" ? "Nesam Partner" : n.recipientType ? displayName(n.recipientType) : "Everyone";
                return (
                  <article key={n.id} className="ntf-row ntf-row--sent">
                    <div className="ntf-text">
                      <h3>{n.title}</h3>
                      <p>{n.message}</p>
                      <small title={n.recipientId ? `Recipient ID: ${n.recipientId}` : undefined}>
                        To {role}
                        {n.recipientName ? ` · ${displayName(n.recipientName)}` : ""}
                        {n.channel ? ` · ${n.channel}` : ""}
                      </small>
                    </div>
                    <span className="ntf-time">{n.time}</span>
                    <span className={`ntf-state${n.read ? " ntf-state--read" : ""}`}>{n.read ? "Read" : "Not opened"}</span>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* TAB 3: COMPOSE & SEND — the notice is written on a phone, the choices sit either side of it. */}
      {activeTab === "send" && (
        <div className="ntf-compose">
          <div className="ntf-col">
            <section className="ntf-box">
              <h3 className="ntf-label">Send to</h3>
              <div className="ntf-choices" role="group" aria-label="Send to">
                {(
                  [
                    ["admin", "Super Admin"],
                    ["all_drivers", "All Drivers"],
                    ["all_customers", "All Customers"],
                    ["all_vendors", "All Nesam Partners"],
                    ["single_user", "One person"],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} type="button" className="ntf-btn" aria-pressed={sendTarget === id} onClick={() => setSendTarget(id)}>
                    {label}
                  </button>
                ))}
              </div>

              {sendTarget === "single_user" && (
                <select className="ntf-input" aria-label="Person" value={selectedUserId} onChange={(e) => setSelectedUserId(e.target.value)}>
                  <option value="">Choose recipient</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      [{u.type.toUpperCase()}] {displayName(u.name)}
                    </option>
                  ))}
                </select>
              )}

              {(sendTarget === "all_customers" || sendTarget === "single_user") && (
                <select className="ntf-input" aria-label="Show this to riders of" value={sendBrand} onChange={(e) => setSendBrand(e.target.value as typeof sendBrand)}>
                  <option value="all">All sites (NESAM, People Taxi, One Way Car Rentals)</option>
                  <option value="nesam">NESAM Cabs only</option>
                  <option value="people_taxi">People Taxi only</option>
                  <option value="onewaycarrentals">One Way Car Rentals only</option>
                </select>
              )}
            </section>

            <section className="ntf-box">
              <h3 className="ntf-label">Channel</h3>
              <div className="ntf-choices" role="group" aria-label="Channel">
                {(["In-App", "SMS", "WhatsApp", "Email", "Push Notification"] as const).map((ch) => (
                  <button key={ch} type="button" className="ntf-btn" aria-pressed={sendChannel === ch} onClick={() => setSendChannel(ch)}>
                    {ch}
                  </button>
                ))}
              </div>
            </section>
          </div>

          <div className="ntf-phone">
            <span className="ntf-phone__ear" aria-hidden="true" />
            <div className="ntf-phone__clock" aria-hidden="true">
              <strong>{new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).replace(/\s*[ap]\.?m\.?/i, "")}</strong>
              <span>{new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" })}</span>
            </div>

            <div className="ntf-toast">
              <div className="ntf-toast__head">
                <span>NESAM · {sendChannel}</span>
                <InfoTip title="Message" how="Write the title and message here. Plain text, sent as written to the channel you pick." />
              </div>
              <input
                type="text"
                className="ntf-toast__title"
                aria-label="Title"
                value={sendTitle}
                onChange={(e) => setSendTitle(e.target.value)}
                placeholder="Tap to write the title"
              />
              <textarea
                rows={5}
                aria-label="Message"
                value={sendMessage}
                onChange={(e) => setSendMessage(e.target.value)}
                placeholder="Tap to write the message"
              />
              <div className="ntf-count">{sendMessage.length} characters</div>
            </div>

            <div className="ntf-phone__foot">
              {sendSuccessMessage && <div role="status" className="ntf-ok">{sendSuccessMessage}</div>}
              {sendError && <div role="alert" className="ds-error">{sendError}</div>}
              <button type="button" className="ntf-btn ntf-btn--red ntf-send" disabled={isSending} onClick={handleSend}>
                {isSending ? "Sending..." : "Send notification"}
              </button>
            </div>
          </div>

          <div className="ntf-col">
            <section className="ntf-box">
              <h3 className="ntf-label">Category</h3>
              <div className="ntf-choices" role="group" aria-label="Category">
                {(
                  [
                    ["alert", "General alert"],
                    ["driver", "Driver compliance"],
                    ["booking", "Booking & trip"],
                    ["vendor", "Nesam Partner"],
                    ["payment", "Payment & wallet"],
                    ["system", "Maintenance"],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} type="button" className="ntf-btn" aria-pressed={sendCategory === id} onClick={() => setSendCategory(id)}>
                    {label}
                  </button>
                ))}
              </div>
            </section>

            <section className="ntf-box">
              <h3 className="ntf-label">Ready messages</h3>
              <div className="ntf-choices" role="group" aria-label="Ready messages">
                {TEMPLATES.map((tmpl) => (
                  <button key={tmpl.name} type="button" className="ntf-btn" title={tmpl.title} onClick={() => applyTemplate(tmpl)}>
                    {displayName(tmpl.name)}
                  </button>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
