import { useState } from "react";
import { useCan } from "../components/AccessContext";
import { Icon } from "../components/ui";
import MessagesPanel from "../components/communication/Messages";
import NotificationsPage from "./NotificationsPage";
import "../styles/communicationLook.css";

type Tab = "Messages" | "Inbox";
const SECTIONS = [
  { id: "Messages", icon: "messages-square", title: "Messages & notices" },
  { id: "Inbox", icon: "inbox", title: "Staff inbox & outbox" },
] as const;

/** Communication owns messages, notices and the staff inbox; coupons have their own workspace. */
export default function Communication({ onNavigate, initialTab }: { onNavigate: (page: string) => void; initialTab?: string }) {
  const [tab, setTab] = useState<Tab>(initialTab === "Inbox" ? initialTab : "Messages");
  const canSend = useCan("engagement");
  return (
    <div className="ds-page-body com">
      {/* The two halves of Communication: send to people, or read what reached the office. */}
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
      </div>
    </div>
  );
}
