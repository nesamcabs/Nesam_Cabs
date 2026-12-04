import { useEffect, useState } from "react";
import { callFunction } from "./callables";
import { subscribeToDocument } from "./adminFirestoreService";
import { reasonsOf, type UnallocationReason } from "../domain/unallocationReasons";

export interface UnallocationQuote { party: "driver" | "vendor"; partyName: string; amount: number; ruleLabel: string }

/** What taking this duty back for this reason would charge right now. */
export const previewUnallocation = (bookingId: string, reasonId: string) =>
  callFunction<{ bookingId: string; reasonId: string }, UnallocationQuote>("previewUnallocation", { bookingId, reasonId });

export const saveUnallocationReasons = (reasons: UnallocationReason[]) =>
  callFunction<{ reasons: UnallocationReason[] }, { ok: boolean }>("saveUnallocationReasons", { reasons });

/** The reason list in force; null until the settings document is read. */
export function useUnallocationReasons(): UnallocationReason[] | null {
  const [list, setList] = useState<UnallocationReason[] | null>(null);
  useEffect(
    () => subscribeToDocument<Record<string, unknown>>("settings/operations", (d) => setList(reasonsOf(d)), () => setList(reasonsOf(null))),
    [],
  );
  return list;
}
