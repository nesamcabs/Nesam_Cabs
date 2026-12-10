import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  getMultiFactorResolver,
  multiFactor,
  TotpMultiFactorGenerator,
  TotpSecret,
  type MultiFactorError,
  type MultiFactorResolver,
  type User,
} from "firebase/auth";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db } from "./firebase";
import { closeSharedBookings } from "./adminFirestoreService";
import { NO_ACCESS, accessFromAdminDoc, type AdminAccess } from "../config/permissions";

export const ADMINS_COLLECTION = "admins";

export interface AdminSession {
  user: User;
  role: string | null;
  status: string | null;
  /** Staff role and permissions (meaningful only for an active admin). */
  access: AdminAccess;
  /** Why a sign-up request was declined, when it was. */
  rejectionReason: string;
}

export function subscribeToAdminSession(
  callback: (session: AdminSession | null) => void,
) {
  let unsubscribeDoc: (() => void) | null = null;

  const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
    // Tear down any previous admins/{uid} listener.
    if (unsubscribeDoc) {
      unsubscribeDoc();
      unsubscribeDoc = null;
    }

    if (!user) {
      callback(null);
      return;
    }

    // Only check the Firestore admins/{uid} record
    unsubscribeDoc = onSnapshot(
      doc(db, ADMINS_COLLECTION, user.uid),
      (snap) => {
        const data = snap.data();
        callback({
          user,
          role: (data?.role as string | undefined) ?? null,
          status: (data?.status as string | undefined) ?? null,
          access: accessFromAdminDoc(data),
          rejectionReason: typeof data?.rejectionReason === "string" ? data.rejectionReason : "",
        });
      },
      () => {
        // Permission denied means not an admin
        callback({ user, role: null, status: null, access: NO_ACCESS, rejectionReason: "" });
      },
    );
  });

  return () => {
    if (unsubscribeDoc) unsubscribeDoc();
    unsubscribeAuth();
  };
}

/** SEC-01: the password was right and the account has an authenticator; the six-digit code finishes the sign-in. */
export class SecondFactorNeeded extends Error {
  constructor(public resolver: MultiFactorResolver) { super("Enter the 6-digit code from your authenticator app."); }
}

export async function signInAdmin(
  email: string,
  password: string,
): Promise<void> {
  const login = email.trim().toLowerCase();
  try {
    await signInWithEmailAndPassword(auth, login.includes("@") ? login : `${login}@staff.nesam.invalid`, password);
  } catch (err) {
    if ((err as { code?: string })?.code === "auth/multi-factor-auth-required") throw new SecondFactorNeeded(getMultiFactorResolver(auth, err as MultiFactorError));
    throw err;
  }
}

/** Second step of the sign-in: the authenticator code for the account's TOTP factor. */
export async function finishSecondFactor(resolver: MultiFactorResolver, code: string): Promise<void> {
  const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
  if (!hint) throw new Error("This account's second step is not an authenticator app. Ask the Master account.");
  await resolver.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code.trim()));
}

/** Setting up an authenticator for the signed-in staff member: the secret to add to the app, then the code it shows. */
export async function startAuthenticatorSetup(): Promise<{ secret: TotpSecret; key: string; uri: string }> {
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in first.");
  const secret = await TotpMultiFactorGenerator.generateSecret(await multiFactor(user).getSession());
  return { secret, key: secret.secretKey, uri: secret.generateQrCodeUrl(user.email || "NESAM staff", "NESAM Admin") };
}
export async function finishAuthenticatorSetup(secret: TotpSecret, code: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in first.");
  await multiFactor(user).enroll(TotpMultiFactorGenerator.assertionForEnrollment(secret, code.trim()), "Authenticator app");
}
export const enrolledFactors = (): number => (auth.currentUser ? multiFactor(auth.currentUser).enrolledFactors.length : 0);

export async function signUpAdmin(
  name: string,
  email: string,
  password: string,
): Promise<void> {
  const { user } = await createUserWithEmailAndPassword(auth, email, password);
  const displayName = name.trim();
  if (displayName) {
    await updateProfile(user, { displayName });
  }
  // Store the account in the `admins` collection as a pending request; a
  // super admin approves it (with a role) from Staff & Access.
  await setDoc(doc(db, ADMINS_COLLECTION, user.uid), {
    uid: user.uid,
    name: displayName,
    email: email.trim(),
    role: "pending",
    status: "pending",
    createdAt: serverTimestamp(),
  });
}

export async function signOutAdmin(): Promise<void> {
  closeSharedBookings();
  await firebaseSignOut(auth);
}

export function describeAuthError(error: unknown): string {
  const code = (error as { code?: string })?.code ?? "";
  switch (code) {
    case "auth/invalid-email":
      return "Enter a valid email address.";
    case "auth/user-not-found":
    case "auth/invalid-credential":
    case "auth/wrong-password":
      return "Incorrect username/email or password.";
    case "auth/email-already-in-use":
      return "An account with this email already exists. Try signing in instead.";
    case "auth/weak-password":
      return "Password is too weak. Use at least 6 characters.";
    case "auth/operation-not-allowed":
      return "Email/password sign-up is disabled for this project.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment and try again.";
    case "auth/invalid-verification-code":
      return "That code is not right. Check the authenticator app and try again.";
    case "auth/requires-recent-login":
      return "Sign out and sign in again, then set up the authenticator.";
    case "auth/network-request-failed":
      return "Network error. Check your connection and try again.";
    default:
      return "Unable to sign in right now. Please try again.";
  }
}
