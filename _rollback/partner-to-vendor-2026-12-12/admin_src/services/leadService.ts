/** Customer Leads calls. Every right is checked by the server (functions/src/leadAdmin.ts). */
import { callFunction } from "./callables";

export type LeadView = "overview" | "live" | "fare" | "incomplete" | "callbacks" | "payments" | "followups" | "converted";

export interface LeadRights {
  master: boolean; view: boolean; edit: boolean; send: boolean; export: boolean;
  viewActivity: boolean; revealContact: boolean; assign: boolean; createBooking: boolean; manageSettings: boolean; viewAudit: boolean;
}

export interface LeadStaff { uid: string; name: string }

export interface LeadRow {
  id: string; code: string; name: string; customerId: string; phoneMasked: string; brand: string; platform: string; tripType: string;
  pickup: string; drop: string; pickupAt: string; vehicle: string; fare: number | null; stage: string; stageLabel: string;
  searchingLong: boolean; active: boolean; lastActivityMs: number; createdMs: number; workStatus: string; open: boolean; signedIn: boolean;
  nextFollowUpMs: number | null; overdue: boolean; assigneeId: string; assigneeName: string; assistance: boolean; callbackMs: number | null;
  consent: boolean; dnc: boolean; attempts: number; abandoned: boolean; bookingId: string; bookingCode: string; convertedMs: number | null;
  recoveredBy: string; version: number;
}

export interface LiveRow {
  id: string; code: string; brand: string; signedIn: boolean; leadId: string; tripType: string; pickup: string; drop: string;
  stage: string; stageLabel: string; searchingLong: boolean; lastActivityMs: number;
}

export interface PaymentRow {
  bookingId: string; bookingCode: string; name: string; phoneMasked: string; brand: string; tripType: string; pickup: string; drop: string;
  amount: number; state: "not_started" | "pending" | "failed"; sinceMs: number;
}

export interface LeadMetrics {
  active: number; activeGuests: number; guests: number; signedIn: number; fareEnquiries: number; incomplete: number; abandoned: number;
  callbacks: number; followups: number; converted: number; conversionRate: number; statsFrom: string; statsTo: string;
}

export interface LeadBoard {
  view: LeadView; now: number; rights: LeadRights; enabled: boolean; activeMinutes: number; staff: LeadStaff[];
  rows?: LeadRow[]; more?: boolean; metrics?: LeadMetrics; sessions?: LiveRow[]; payments?: PaymentRow[];
  aiTickets?: { id: string; name: string; phoneMasked: string; brand: string; question: string; atMs: number }[];
  enquiries?: { id: string; name: string; pickup: string; drop: string; dueMs: number; status: string }[];
}

export interface LeadFilters {
  brand?: string; trip?: string; stage?: string; workStatus?: string; assigneeId?: string; consent?: string; customer?: string; from?: number; to?: number;
}

export interface LeadDetail {
  lead: LeadRow & { customerCode: string; callbackNote: string; consentAtMs: number | null; consentText: string; closedReason: string; errorCount: number; reached: Record<string, number> };
  activities: { id: string; type: string; text: string; byName: string; atMs: number }[];
  events: { t: string; at: number }[];
  bookings: { id: string; code: string; status: string; pickup: string; drop: string; awaitingPayment: boolean }[];
  contact: { call: string; whatsapp: string };
  rights: LeadRights;
  staff: LeadStaff[];
}

export interface LeadAnalytics {
  from: number; to: number; funnel: Record<string, number>; byBrand: Record<string, Record<string, number>>; byTrip: Record<string, Record<string, number>>;
  conversionRate: number; abandoned: number; recoveredCount: number; selfReturned: number; recoveryRate: number; callbacks: number; callbackConversion: number;
  recoveredRevenue: number; potentialRevenue: number; staff: { name: string; assigned: number; contacted: number; converted: number; overdue: number }[]; capped: boolean;
}

export type SettingsValue = Record<string, any>;

export interface LeadSettingsInfo {
  settings: SettingsValue; defaults: SettingsValue; version: number; updatedByName: string; updatedAtMs: number | null;
  limits: Record<string, { min: number; max: number; unit: string }>; sensitive: string[];
  retention: { anonymousDays: number; incompleteDays: number; closedDays: number; followupDays: number };
  consent: { en: string; ta: string }; staff: LeadStaff[]; rights: LeadRights;
}

export interface SettingsHistoryRow { version: number; changes: { key: string; from: unknown; to: unknown }[]; reason: string; byName: string; atMs: number }

export const getLeadBoard = (view: LeadView, filters: LeadFilters) => callFunction<LeadFilters & { view: LeadView }, LeadBoard>("getLeadBoard", { view, ...filters });
export const getLeadDetail = (leadId: string) => callFunction<{ leadId: string }, LeadDetail>("getLeadDetail", { leadId });
export const updateLead = (data: { leadId: string; action: "note" | "status" | "schedule" | "close" | "dnc" | "assign"; note?: string; status?: string; atMs?: number; on?: boolean; staffUid?: string }) =>
  callFunction<typeof data, { ok: boolean }>("updateLead", data);
export const contactLead = (leadId: string, channel: "call" | "whatsapp") => callFunction<{ leadId: string; channel: string }, { phone: string }>("contactLead", { leadId, channel });
export const getLeadAnalytics = (filters: LeadFilters) => callFunction<LeadFilters, LeadAnalytics>("getLeadAnalytics", filters);
export const exportLeadReport = (filters: LeadFilters) => callFunction<LeadFilters, { rows: LeadRow[] }>("exportLeadReport", filters);
export const getLeadSettings = () => callFunction<Record<string, never>, LeadSettingsInfo>("getLeadSettings", {});
export const saveLeadSettings = (settings: SettingsValue, expectedVersion: number, reason: string) =>
  callFunction<{ settings: SettingsValue; expectedVersion: number; reason: string }, { version: number }>("saveLeadSettings", { settings, expectedVersion, reason });
export const getLeadSettingsHistory = () => callFunction<Record<string, never>, { rows: SettingsHistoryRow[] }>("getLeadSettingsHistory", {});
export const restoreLeadSettings = (version: number, reason: string) => callFunction<{ version: number; reason: string }, { version: number }>("restoreLeadSettings", { version, reason });
