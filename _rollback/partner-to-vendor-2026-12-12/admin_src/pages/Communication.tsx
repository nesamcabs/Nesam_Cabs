import { useState } from "react";
import { useCan } from "../components/AccessContext";
import { Icon } from "../components/ui";
import MessagesPanel from "../components/communication/Messages";
import NotificationsPage from "./NotificationsPage";
import SmsHub from "../components/communication/SmsHub";
import "../styles/communicationLook.css";

type Tab = "Messages" | "Inbox" | "SMS";
const SECTIONS = [
  { id: "Messages", icon: "messages-square", title: "Messages & notices" },
  { id: "Inbox", icon: "inbox", title: "Staff inbox & outbox" },
  // Phase 0 (COM-01 / COM-02 / COM-04): DLT details, templates, limits and SMS use.
  { id: "SMS", icon: "shield-check", title: "SMS & DLT" },
] as const;

/** Communication owns messages, notices and the staff inbox; coupons have their own workspace. */
export default function Communication({ onNavigate, initialTab }: { onNavigate: (page: string) => void; initialTab?: string }) {
  const [tab, setTab] = useState<Tab>(initialTab === "Inbox" || initialTab === "SMS" ? initialTab : "Messages");
  const canSend = useCan("engagement");
  return (
    <div className="ds-page-body com">
      {/* Communication: send to people, read what reached the office, and the SMS rules (DLT). */}
      <div className="com-switch" role="tablist" aria-label="Communication">
        {SECTIONS.map((section) => (
          <button key={section.id} type="button" role="tab" aria-selected={tab === section.id} className="com-switch__card" onClick={() => setTab(section.id)}>
            <Icon name={section.icon} size={15} />
            <span>{section.title}</span>
          </button>
        ))}
      </div>
      <div className="mt-4">
        {tab === "Messages" && <MessagesPanel canSend={canSend} />}
        {tab === "Inbox" && <NotificationsPage onNavigate={onNavigate} />}
        {tab === "SMS" && <SmsHub />}
      </div>
    </div>
  );
}
