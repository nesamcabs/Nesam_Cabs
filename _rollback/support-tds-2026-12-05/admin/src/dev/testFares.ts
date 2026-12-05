// Test fares (this computer only): fills Service & Fare Settings with sample prices so the customer apps can be tried, and
// takes them out again. Opened at http://localhost:8443/test-fares.html while the admin runs with `npm run dev`. It is not
// part of the admin website: nothing imports it and the production build does not include its page. It saves through the
// same server functions as the fare pages, with the signed-in staff member's own permission, so the server checks, versions
// and audits every change. The amounts and the undo are in testFarePlans.ts.
import { onAuthStateChanged } from "firebase/auth";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { auth, db } from "../services/firebase";
import { saveNightAllowance, saveTariffSection } from "../services/bookingOpsService";
import { saveLocalFares } from "../services/localFareService";
import { signInAdmin } from "../services/authService";
import { DISTRICTS_BY_STATE } from "../domain/pincodeDistricts";
import { districtKey, faresDoc, parseFares } from "../domain/localPricing";
import type { Tariff } from "../services/tariffService";
import type { VehicleCategory } from "../types";
import { STATE, planFares, undoFares, type FareIO, type NightSaved, type Plan, type Undo } from "./testFarePlans";

const io: FareIO = {
  tariff: async () => { const s = await getDoc(doc(db, "business_config/tariff_v2")); return s.exists() ? (s.data() as Tariff) : null; },
  categories: async () => (await getDocs(collection(db, "vehicle_categories"))).docs.map((d) => ({ ...d.data(), id: d.id }) as VehicleCategory),
  localFares: async (district) => {
    const s = await getDoc(doc(db, faresDoc(districtKey(STATE, district), "common")));
    return { fares: parseFares(s.data()), version: Number(s.data()?.version) || 0 };
  },
  night: async () => (await getDoc(doc(db, "business_config/night_allowance"))).data() as NightSaved | undefined,
  saveTariffSection, saveLocalFares, saveNightAllowance,
};

// What to take back is kept in this browser, newest last, so it survives a reload.
const UNDO_KEY = "nesam-test-fares-undo";
const readUndo = (): Undo[] => { try { return JSON.parse(localStorage.getItem(UNDO_KEY) ?? "[]") as Undo[]; } catch { return []; } };
const writeUndo = (list: Undo[]) => (list.length ? localStorage.setItem(UNDO_KEY, JSON.stringify(list)) : localStorage.removeItem(UNDO_KEY));

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ticked = (id: string) => $<HTMLInputElement>(id).checked;
let plans: Plan[] = [];
let working = false;

function log(text: string, kind: "ok" | "bad" | "" = "") {
  const line = document.createElement("div");
  line.textContent = text;
  if (kind) line.className = kind;
  $("log").append(line);
  line.scrollIntoView({ block: "nearest" });
}
const fail = (what: string, err: unknown) => log(`${what}: ${err instanceof Error ? err.message : String(err)}`, "bad");

function paint() {
  const undo = readUndo().length;
  const signed = !!auth.currentUser;
  $<HTMLButtonElement>("check").disabled = working || !signed;
  $<HTMLButtonElement>("save").disabled = working || !signed || !plans.length;
  $<HTMLButtonElement>("undo").disabled = working || !signed || !undo;
  $("undo").textContent = undo ? `3. Remove test fares (${undo})` : "3. Remove test fares";
  $("who").textContent = signed ? `Signed in as ${auth.currentUser?.email?.replace(/@staff\.nesam\.invalid$/, "") || "admin"}. Ready.` : "Sign in with your admin account.";
  $("signin").hidden = signed;
}

// Signing in here is the admin's own sign-in (the same account and checks); the password goes only to Firebase.
$("signin").addEventListener("submit", (e) => {
  e.preventDefault();
  void run(async () => {
    $("signError").textContent = "";
    try {
      await signInAdmin($<HTMLInputElement>("login").value, $<HTMLInputElement>("password").value);
      $<HTMLInputElement>("password").value = "";
    } catch (err) {
      const code = (err as { code?: string }).code ?? "";
      $("signError").textContent = /invalid-credential|wrong-password|user-not-found|invalid-email/.test(code) ? "Wrong email / Staff ID or password."
        : code === "auth/too-many-requests" ? "Too many tries. Wait a few minutes and try again."
        : code === "auth/network-request-failed" ? "No internet connection." : "Could not sign in. Try again.";
    }
  });
});
async function run(job: () => Promise<void>) {
  if (working) return;
  working = true;
  paint();
  try { await job(); } finally { working = false; paint(); }
}

async function check() {
  $("log").replaceChildren();
  plans = [];
  try {
    const out = await planFares(io, {
      outstation: ticked("outstation"), time: ticked("time"), local: ticked("local"), night: ticked("night"), replace: ticked("replace"),
      districts: ticked("allDistricts") ? DISTRICTS_BY_STATE[STATE] ?? [] : ["Theni"],
    });
    if (!out.vehicles.length) return log("No active vehicle category was found.", "bad");
    log(`Vehicles: ${out.vehicles.join(", ")}`);
    plans = out.plans;
    for (const p of plans) log(`${p.label}: ${p.count} boxes`);
    log(plans.length ? `${plans.length} saves, ${plans.reduce((n, p) => n + p.count, 0)} boxes. Nothing is saved yet.` : "Every fare is already set. Nothing to fill.", "ok");
  } catch (err) {
    fail("Could not read the fares", err);
  }
}

async function save() {
  const what = ticked("replace") ? "This REPLACES the fares you already have for All brands." : "Only empty fares are filled.";
  if (!window.confirm(`${what}\n\nThese prices are LIVE: customers of every brand see them until you press "Remove test fares".\n\nSave now?`)) return;
  let done = 0;
  for (const p of plans) {
    try {
      const undo = await p.save();
      if (undo) writeUndo([...readUndo(), undo]);
      done++;
      log(undo ? `Saved: ${p.label}` : `Skipped: ${p.label} (the Round Trip rates are not set)`, undo ? "ok" : "");
    } catch (err) {
      fail(`Not saved: ${p.label}`, err);
    }
  }
  log(`${done} of ${plans.length} done. Test the customer app now, then press 3.`, done === plans.length ? "ok" : "bad");
  plans = [];
}

async function undoAll() {
  if (!window.confirm("Remove the test fares and put back what was there before?\n\nA fare you changed by hand in the same box after filling is put back too.")) return;
  // Newest first: the packages go before the rates they need.
  const list = readUndo();
  const kept: Undo[] = [];
  let done = 0;
  while (list.length) {
    const u = list.pop()!;
    try { await undoOne(u); done++; } catch (err) { kept.unshift(u); fail("Not put back yet", err); }
    writeUndo([...list, ...kept]);
  }
  plans = [];
  log(kept.length ? `${done} put back, ${kept.length} left. Press 3 again.` : `All ${done} put back.`, kept.length ? "bad" : "ok");
}
const undoOne = (u: Undo) => undoFares(io, u);

$("check").addEventListener("click", () => void run(check));
$("save").addEventListener("click", () => void run(save));
$("undo").addEventListener("click", () => void run(undoAll));
for (const id of ["outstation", "time", "night", "local", "allDistricts", "replace"]) $(id).addEventListener("change", () => { plans = []; paint(); });
onAuthStateChanged(auth, paint);
paint();
