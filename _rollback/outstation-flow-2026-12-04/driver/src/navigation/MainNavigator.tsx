// The approved driver's workspace: the responsive frame (sidebar / rail / bottom bar) around one stack whose first page
// holds the workspace pages. Trip, camera, notification and document pages open above it, inside the same frame.
import React, { useEffect, useRef, useState } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import type { RootStackParamList, TabParamList } from './types';
import { navigationRef } from './navigationRef';
import { SignOutCtx } from './signOut';
import { useDriverData } from '../context/DriverData';
import { HomeScreen } from '../screens/HomeScreen';
import MarketplaceScreen from '../screens/MarketplaceScreen';
import { TripsScreen } from '../screens/TripsScreen';
import { DriveHome } from '../components/nx/DriveHome';
import { TripFlowScreen } from '../screens/TripFlowScreen';
import { EarningsScreen } from '../screens/EarningsScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { ProfileSectionScreen, PROFILE_SECTION_TITLES } from '../screens/ProfileSectionScreen';
import { PreTripScreen } from '../screens/PreTripScreen';
import { NotificationsScreen } from '../screens/NotificationsScreen';
import { UpdateDocumentsScreen } from '../screens/UpdateDocumentsScreen';
import { useTripLocationSharing } from '../hooks/useTripLocationSharing';
import { useTripMeter } from '../hooks/useTripMeter';
import { NO_REQUESTS, NotificationPopups, type RideRequests } from '../components/NotificationPopups';
import { PenaltyAckModal } from '../components/PenaltyAckModal';
import { IncomingRequest } from '../components/IncomingRequest';
import { markNotificationRead } from '../services/driverService';
import { onPushOpened } from '../services/notificationService';
import { openNotificationTarget } from './openNotification';
import { goTab, setAutoOrBikeNav } from './navItems';
import { useNow } from '../hooks/useNow';
import { arrivalWindow, tripIsActive } from '../components/nx/tripFormat';
import type { DriverNotification } from '../types/driver';
import { nx } from '../theme/nx';
import { POPPINS } from '../theme/fonts';
import { ShellProvider } from '../components/nx/Shell';
import { AppFrame } from '../components/nx/AppFrame';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

export { useSignOut } from './signOut';

/** The workspace pages. Their navigation is drawn by AppFrame, so the tab navigator's own bar is hidden. */
function Pages() {
  const { account, autoOrBike } = useDriverData();
  useEffect(() => {
    setAutoOrBikeNav(autoOrBike);
    // The vehicle is read after sign-in: Bookings opened before it arrived is left for Drive.
    if (autoOrBike && navigationRef.isReady() && navigationRef.getCurrentRoute()?.name === 'Marketplace') goTab('Local');
    return () => setAutoOrBikeNav(false);
  }, [autoOrBike]);
  // A vendor's employee drives assigned trips only: no commission, wallet or payout pages. It still
  // gets Marketplace — its one direct request there is an Outstation Round Trip.
  const fleet = !!account.driver.vendorId;
  return (
    <Tab.Navigator initialRouteName="Local" backBehavior="history" screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: nx.page } }} tabBar={() => null}>
      {/* Always the map: local duty runs behind the On Duty switch. The old duty page (screens/LocalTaxiScreen) is not shown. */}
      <Tab.Screen name="Local" component={DriveHome} />
      <Tab.Screen name="Marketplace" component={MarketplaceScreen} />
      <Tab.Screen name="Trip" component={TripsScreen} />
      {fleet ? null : <Tab.Screen name="Earnings" component={EarningsScreen} />}
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="Profile" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

/** State restoration: a driver with a started trip, or one whose start window has opened, lands on it. */
function TripAutoFocus() {
  const { nextTrip, rules } = useDriverData();
  const now = useNow();
  // A duty booked further ahead leaves the driver where they are until its start window opens.
  const due = !!nextTrip && (tripIsActive(nextTrip) || (!!rules && arrivalWindow(nextTrip, rules, now).open));
  const tripId = due ? nextTrip.id : null;
  useEffect(() => {
    if (!tripId) return undefined;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = () => {
      if (!navigationRef.isReady()) {
        if (tries++ < 20) timer = setTimeout(attempt, 100);
        return;
      }
      const current = navigationRef.getCurrentRoute()?.name;
      if (current === 'TripFlow' || current === 'PreTrip') return;
      navigationRef.navigate('TripFlow', { bookingId: tripId });
    };
    timer = setTimeout(attempt, 0);
    return () => clearTimeout(timer);
  }, [tripId]);
  return null;
}

/** Popups with tones for new events, the penalty acknowledgement that cannot be skipped, and push taps. */
function WorkspaceOverlays({ requests }: { requests: RideRequests }) {
  const { notifications, penalties, nextTrip, account } = useDriverData();
  const fleet = !!account.driver.vendorId;
  const [doneIds, setDoneIds] = useState<string[]>([]);
  const pending = penalties.find((p) => p.status === 'Pending' && !p.acknowledged && !doneIds.includes(p.id));
  // The push listener is registered once; it reads the trip to open (and the driver kind) from refs.
  const tripRef = useRef<string | undefined>(undefined);
  const fleetRef = useRef(fleet);
  const nextTripId = nextTrip?.id;
  useEffect(() => {
    tripRef.current = nextTripId;
    fleetRef.current = fleet;
  }, [nextTripId, fleet]);
  // The trip the notification is about; the next trip only when it names none.
  useEffect(() => onPushOpened((d) => openNotificationTarget(d.page, { tripId: d.bookingId || tripRef.current, fleet: fleetRef.current })), []);
  return (
    <>
      <NotificationPopups
        notifications={notifications}
        requests={requests}
        onOpen={(n: DriverNotification) => openNotificationTarget(n.ctaPage, { tripId: n.bookingId || nextTrip?.id, fleet })}
        onRead={(n) => {
          if (!n.read) markNotificationRead(n.id).catch(() => undefined);
        }}
      />
      {pending ? <PenaltyAckModal key={pending.id} penalty={pending} onDone={() => setDoneIds((ids) => [...ids, pending.id])} /> : null}
    </>
  );
}

/** A live local or rental request rings over whichever page is open; the popups leave the screen to it. */
function Alerts() {
  const [requests, setRequests] = useState(NO_REQUESTS);
  return (
    <>
      <WorkspaceOverlays requests={requests} />
      <IncomingRequest onRequests={setRequests} />
    </>
  );
}

/** Shares the driver's live position with the customer during a trip. */
function LocationSharing() {
  const { activeTrip, bookingsLoaded } = useDriverData();
  useTripLocationSharing(activeTrip);
  // A Local or Rental trip records its own distance.
  useTripMeter(activeTrip, bookingsLoaded);
  return null;
}

export function MainNavigator({ onSignOut }: { onSignOut: () => void }) {
  return (
    <SignOutCtx.Provider value={onSignOut}>
      <ShellProvider>
        <AppFrame>
          <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: nx.page }, animation: 'fade_from_bottom' }}>
            <Stack.Screen name="Tabs" component={Pages} />
            <Stack.Screen name="TripFlow" component={TripFlowScreen} />
            <Stack.Screen name="PreTrip" component={PreTripScreen} />
            <Stack.Screen name="Notifications" component={NotificationsScreen} />
            <Stack.Screen
              name="ProfileSection"
              component={ProfileSectionScreen}
              options={({ route }) => ({
                // The NESAM Score page draws its own heading (name and NESAM mark).
                headerShown: route.params.section !== 'score',
                title: PROFILE_SECTION_TITLES[route.params.section],
                headerTintColor: nx.ink,
                headerShadowVisible: false,
                headerStyle: { backgroundColor: nx.white },
                headerTitleStyle: { fontFamily: POPPINS.bold, fontSize: 17 },
              })}
            />
            <Stack.Screen
              name="UpdateDocuments"
              component={UpdateDocumentsScreen}
              options={{
                headerShown: true,
                title: 'Update documents',
                headerTintColor: nx.ink,
                headerShadowVisible: false,
                headerStyle: { backgroundColor: nx.white },
                headerTitleStyle: { fontFamily: POPPINS.bold, fontSize: 17 },
              }}
            />
          </Stack.Navigator>
        </AppFrame>
        <TripAutoFocus />
        <LocationSharing />
        <Alerts />
      </ShellProvider>
    </SignOutCtx.Provider>
  );
}
