// Read-only check (this computer only): which "City fares" (Local → City fares) are saved, and which districts have district
// fares. Opened at http://localhost:8443/check-city-fares.html with the admin signed in. Nothing here writes.
import { onAuthStateChanged } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../services/firebase";
import { signInAdmin } from "../services/authService";
import { LOCAL_INDEX_DOC, parseIndex } from "../domain/localPricing";
import { CLASS_LABEL, validLocalFare, type Tariff, type TariffClass } from "../services/tariffService";

const out = document.getElementById("out")!;

function add(tag: string, text: string, className = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  out.append(el);
  return el;
}
function list(title: string, lines: string[]) {
  add("h2", `${title} (${lines.length})`);
  if (!lines.length) return add("p", "None.");
  const ul = add("ul", "");
  for (const line of lines) ul.append(Object.assign(document.createElement("li"), { textContent: line }));
}

async function check() {
  const [tariffSnap, indexSnap] = await Promise.all([getDoc(doc(db, "business_config/tariff_v2")), getDoc(doc(db, LOCAL_INDEX_DOC))]);
  const cities = Object.values((tariffSnap.data() as Tariff | undefined)?.localPickupDrop ?? {});
  const on: string[] = [];
  const off: string[] = [];
  for (const city of cities) {
    for (const [cls, fare] of Object.entries(city.classes ?? {})) {
      if (!validLocalFare(fare)) continue;
      const line = `${city.cityName} · ${CLASS_LABEL[cls as TariffClass] ?? cls}: ₹${fare.customerRate}/km, minimum ${fare.minKm} km`;
      (fare.enabled ? on : off).push(line);
    }
  }
  const districts = Object.values(parseIndex(indexSnap.data()).districts).map((d) => `${d.district} (${d.brands.join(", ")})`);

  out.replaceChildren();
  add("div", on.length
    ? `${on.length} city fare(s) are ON. Customers can be charged these where there is no district rate, so keep the City fares page.`
    : "No city fare is ON. The City fares page is not pricing any trip now.", "verdict");
  list("City fares switched ON", on.sort());
  list("City fares saved but OFF", off.sort());
  list("Districts with district fares or coverage saved", districts.sort());
}

// The admin's own sign-in (the same account and checks); the password goes only to Firebase.
const form = document.getElementById("signin") as HTMLFormElement;
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
form.addEventListener("submit", (e) => {
  e.preventDefault();
  const error = document.getElementById("signError")!;
  error.textContent = "";
  signInAdmin(field("login").value, field("password").value)
    .then(() => { field("password").value = ""; })
    .catch((err) => {
      const code = (err as { code?: string }).code ?? "";
      error.textContent = /invalid-credential|wrong-password|user-not-found|invalid-email/.test(code) ? "Wrong email / Staff ID or password."
        : code === "auth/too-many-requests" ? "Too many tries. Wait a few minutes and try again."
        : code === "auth/network-request-failed" ? "No internet connection." : "Could not sign in. Try again.";
    });
});

onAuthStateChanged(auth, (user) => {
  form.hidden = !!user;
  if (!user) { out.textContent = "Sign in with your admin account."; return; }
  out.textContent = "Reading saved fares…";
  check().catch((err) => { out.textContent = `Could not read the fares: ${err instanceof Error ? err.message : String(err)}`; });
});
