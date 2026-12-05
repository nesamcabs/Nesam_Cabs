// Gatekeeper for the Vendor app (native port of vendor/web/src/App.tsx):
// Firebase Auth user → vendors/{uid} snapshot → screen for its status. When an
// admin approves the application the snapshot fires and the dashboard mounts.
import React, { useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DefaultTheme, NavigationContainer } from '@react-navigation/native';
import type { User } from 'firebase/auth';
import { RecaptchaProvider } from './src/components/RecaptchaVerifier';
import { NetworkBanner } from './src/components/NetworkBanner';
import { FullScreenLoader } from './src/components/ui';
import { AuthScreen } from './src/screens/auth/AuthScreen';
import { AccountStatusScreen, LoadErrorScreen } from './src/screens/auth/AccountStatusScreen';
import { OnboardingWizard } from './src/screens/onboarding/OnboardingWizard';
import { RegistrationGate } from './src/screens/onboarding/RegistrationGate';
import { MainNavigator } from './src/navigation/MainNavigator';
import { UpdateGate } from './src/components/UpdateGate';
import { navigationRef } from './src/navigation/navigationRef';
import { VendorDataProvider } from './src/context/VendorData';
import { InboxProvider } from './src/context/Inbox';
import { LegalGate } from './src/components/LegalGate';
import { signOutUser, subscribeToAuthUser } from './src/services/authService';
import { useDeviceSession } from './src/services/deviceSession';
import { restoreSupportNumbers, watchSupportNumbers } from './src/services/supportNumbers';
import { agentLinkToken, isAgentMode, leaveAgentMode, restoreAgentMode } from './src/services/agentService';
import { AgentArea } from './src/screens/agent/AgentScreens';
import { needsDocuments, subscribeToVendor, type VendorSnapshot } from './src/services/onboardingService';
import { DocumentsRequiredScreen } from './src/screens/auth/DocumentsRequiredScreen';
import { describeDataError } from './src/utils/retry';
import { colors } from './src/theme';
import { POPPINS_FILES, setPoppinsReady } from './src/theme/fonts';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);
void restoreSupportNumbers();

const navTheme = {
  ...DefaultTheme,
  colors: { ...DefaultTheme.colors, primary: colors.primary, background: colors.bg, card: colors.card, text: colors.ink, border: colors.border },
};

interface VendorState {
  key: string;
  vendor?: VendorSnapshot | null;
  error: string;
}

/** Poppins is bundled; if loading ever fails or stalls, the app continues in the system font instead of blocking. */
function useBrandFonts(): boolean {
  const [loaded, error] = useFonts(POPPINS_FILES);
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setGaveUp(true), 5000);
    return () => clearTimeout(t);
  }, []);
  setPoppinsReady(loaded && !error);
  return loaded || !!error || gaveUp;
}

function Root() {
  const fontsSettled = useBrandFonts();
  const [authUser, setAuthUser] = useState<User | null | undefined>(undefined);
  const [state, setState] = useState<VendorState>({ key: '', error: '' });
  const [attempt, setAttempt] = useState(0);
  const [reapplying, setReapplying] = useState(false);

  useEffect(() => subscribeToAuthUser(setAuthUser), []);
  const [agentRestored, setAgentRestored] = useState(false);
  useEffect(() => void restoreAgentMode().finally(() => setAgentRestored(true)), []);
  const agent = isAgentMode();

  const uid = authUser?.uid;
  useEffect(() => (uid ? watchSupportNumbers() : undefined), [uid]);
  const key = uid ? `${uid}#${attempt}` : '';
  useEffect(() => {
    if (!uid) return undefined;
    const k = `${uid}#${attempt}`;
    return subscribeToVendor(
      uid,
      (vendor) => setState({ key: k, vendor, error: '' }),
      (e) => setState({ key: k, error: describeDataError(e) }),
    );
  }, [uid, attempt]);

  const current = state.key === key ? state : null;
  const vendor = current?.vendor;
  const vendorError = current?.error ?? '';
  const status = vendor?.record.status;
  useDeviceSession(vendor && !agent ? uid : undefined, 'vendor', () => void signOutUser());

  const resolved = authUser !== undefined && (!authUser || vendor !== undefined || !!vendorError);
  const ready = resolved && fontsSettled;
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);

  const signOut = () => {
    setReapplying(false);
    void signOutUser();
  };

  if (!fontsSettled) return null;
  if (authUser === undefined || !agentRestored) return <FullScreenLoader />;
  if (!authUser) return <AuthScreen agentLink={!!agentLinkToken()} />;
  // Agents are a separate account: none of the fleet screens below.
  if (agent) return <AgentArea key={authUser.uid} user={authUser} onSignOut={() => { leaveAgentMode(); signOut(); }} />;
  if (vendor === undefined && vendorError) return <LoadErrorScreen message={vendorError} onRetry={() => setAttempt((a) => a + 1)} onSignOut={signOut} />;
  if (vendor === undefined) return <FullScreenLoader label="Loading your account…" />;

  const phone = authUser.phoneNumber || vendor?.record.phone || '';
  // No vendor account yet → show self-registration entry screen.
  if (!vendor) return <RegistrationGate key={authUser.uid} phone={phone} onSignOut={signOut} />;
  // Submitted without documents: upload them before review. (An approved partner without documents sees the
  // workspace view-only instead — see `locked` below.)
  if (needsDocuments(vendor.record) && status !== 'APPROVED') return <DocumentsRequiredScreen key={authUser.uid} record={vendor.record} onSignOut={signOut} />;
  if (status === 'INCOMPLETE' || status === 'CHANGES_REQUESTED' || (status === 'REJECTED' && reapplying)) {
    return <OnboardingWizard key={authUser.uid} record={vendor.record} phone={phone} onSignOut={signOut} />;
  }
  if (status !== 'APPROVED') {
    return <AccountStatusScreen record={vendor.record} onSignOut={signOut} onReapply={status === 'REJECTED' ? () => setReapplying(true) : undefined} />;
  }

  return (
    <LegalGate key={vendor.profile.id} role="vendor">
      <InboxProvider userId={vendor.profile.id} role="vendor" penaltyField="vendorId">
        <VendorDataProvider profile={vendor.profile} record={vendor.record}>
          {/* Approved but documents missing: the panel is shown view-only until they are uploaded and verified. */}
          <MainNavigator onSignOut={signOut} locked={needsDocuments(vendor.record) ? vendor.record : null} />
          <UpdateGate />
        </VendorDataProvider>
      </InboxProvider>
    </LegalGate>
  );
}

// Browser tab title. React Navigation's default reads the current screen, which is undefined until navigation is
// ready (sign-in, loading) — Chrome then showed "undefined".
const documentTitle = {
  formatter: (options: { title?: unknown } | undefined) =>
    typeof options?.title === 'string' && options.title ? `${options.title} · NESAM Vendor` : 'NESAM Vendor',
};

export default function App() {
  return (
    <SafeAreaProvider>
      <RecaptchaProvider>
        <NavigationContainer ref={navigationRef} theme={navTheme} documentTitle={documentTitle}>
          <StatusBar style="dark" />
          <Root />
          <NetworkBanner />
        </NavigationContainer>
      </RecaptchaProvider>
    </SafeAreaProvider>
  );
}
