// My Profile: everything about the driver on one page. Who they are, with the duty switch, Notifications and Help (there is
// no header on phones); the owner-driver's wallet; then the menu of profile pages (details, contact & payout, documents,
// licence & ID, penalties) and the account actions.
import React, { useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, View } from 'react-native';
import Constants from 'expo-constants';
import { useNavigation } from '@react-navigation/native';
import { Text } from '../components/nx/Text';
import { useDriverData } from '../context/DriverData';
import { useSignOut } from '../navigation/signOut';
import type { ProfileSection } from '../navigation/types';
import { NxScreen, NxStatusPill, useShell } from '../components/nx/Shell';
import { WalletSections } from './EarningsScreen';
import { NxTwoPane, useLayout } from '../components/nx/layout';
import { Avatar } from '../components/nx/AppFrame';
import { PolicyDialog } from '../components/nx/Cancellation';
import { NxIcon, type NxIconName } from '../components/nx/Icon';
import { NxBadge, NxButton, NxPanel, isHovered } from '../components/nx/primitives';
import { requestAccountDeletion } from '../services/partnerRequests';
import { formatINR } from '../utils/format';
import { COPYRIGHT_HOLDER, SUPPORT_EMAIL } from '../config/constants';
import { nx } from '../theme/nx';
import { goTab } from '../navigation/navItems';

function ActionRow({ icon, title, sub, onPress, danger, last }: { icon: NxIconName; title: string; sub?: string; onPress: () => void; danger?: boolean; last?: boolean }) {
  return (
    <Pressable style={(s) => [styles.action, last && { marginBottom: 0 }, danger && styles.actionDanger, isHovered(s) && { borderColor: '#C9D7FA', backgroundColor: '#F5F8FF' }]} onPress={onPress} accessibilityRole="button" accessibilityLabel={title}>
      <View style={[styles.actionTile, danger && styles.actionTileDanger]}><NxIcon name={icon} size={17} color={danger ? nx.red : '#2F5BD3'} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.actionTitle, danger && { color: nx.red }]}>{title}</Text>
        {sub ? <Text style={styles.actionSub}>{sub}</Text> : null}
      </View>
      <View style={styles.actionGo}><NxIcon name="chevron" size={13} color={danger ? nx.red : '#64748B'} /></View>
    </Pressable>
  );
}

export function ProfileScreen() {
  const navigation = useNavigation();
  const signOut = useSignOut();
  const { openSupport } = useShell();
  const { wide, narrow } = useLayout();
  const { account, cancelPolicy, penalties, unreadCount, upcomingTrips, autoOrBike } = useDriverData();
  const { driver } = account;
  const fleet = !!driver.vendorId;
  const [policyOpen, setPolicyOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const open = (section: ProfileSection) => navigation.navigate('ProfileSection', { section });

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'You’ll need to verify your phone number again to sign back in.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: signOut },
    ]);

  const confirmDeletion = () =>
    Alert.alert(
      'Delete your account?',
      'NESAM will verify the request, settle anything still open (duties, dues, wallet and deposit) and then delete your account and personal data. Records we must keep by law, such as trip and settlement records, are retained.',
      [
        { text: 'Keep my account', style: 'cancel' },
        {
          text: 'Request deletion',
          style: 'destructive',
          onPress: () => {
            if (deleting) return;
            setDeleting(true);
            requestAccountDeletion('driver')
              .then((r) => Alert.alert(r.alreadyOpen ? 'Already requested' : 'Request received', `Reference ${r.reference}. NESAM will confirm by phone or email.`))
              .catch((e: unknown) => Alert.alert('Request not sent', e instanceof Error ? e.message : 'Please try again.'))
              .finally(() => setDeleting(false));
          },
        },
      ],
    );

  const owed = penalties.filter((p) => p.status === 'Pending' || p.status === 'Acknowledged' || p.status === 'Disputed').reduce((s, p) => s + p.amount, 0);
  const docSub = driver.docStatus === 'Approved' ? 'All documents approved' : driver.docStatus === 'Rejected' ? 'Action needed: upload again' : 'Under review by NESAM';

  const left = (
    <>
      <NxPanel style={styles.overview}>
        <View style={styles.who}>
          <Avatar name={driver.name} photoUrl={driver.photoUrl} size={46} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.name} numberOfLines={1}>{driver.name}</Text>
            <Text style={styles.role} numberOfLines={2}>{fleet ? `Fleet driver · ${driver.vendorName || 'Fleet operator'}` : 'Single vehicle owner / driver'}</Text>
          </View>
          <NxBadge label={driver.approvalStatus === 'Approved' ? 'Verified driver' : driver.approvalStatus} tone="green" icon="shield" />
        </View>
        <View style={styles.duty}>
          <Text style={styles.dutyLabel}>Duty status</Text>
          <NxStatusPill labelled />
        </View>
        <View style={styles.quick}>
          <NxButton title={`${narrow ? 'Alerts' : 'Notifications'}${unreadCount ? ` (${unreadCount > 99 ? '99+' : unreadCount})` : ''}`} icon="bell" variant="secondary" compact onPress={() => navigation.navigate('Notifications')} style={styles.quickButton} />
          <NxButton title="Help & SOS" icon="phone" variant="secondary" compact onPress={() => openSupport()} style={styles.quickButton} />
        </View>
      </NxPanel>
      <WalletSections />
    </>
  );

  const right = (
    <>
      <Text style={styles.group}>My profile</Text>
      <NxPanel style={styles.menu}>
        {/* An auto or bike has no My Trips button in the bar: the page is opened from here. */}
        {autoOrBike ? <ActionRow icon="routePins" title="My Trips" sub={upcomingTrips.length ? `${upcomingTrips.length} upcoming · and your completed rides` : 'Your upcoming and completed rides'} onPress={() => goTab('Trip')} /> : null}
        <ActionRow icon="user" title="Personal & vehicle" sub="Mobile, vehicle, registration, rating" onPress={() => open('details')} />
        <ActionRow icon="bank" title="Contact & payout account" sub="Email, address, emergency contact, bank, UPI" onPress={() => open('contact')} />
        <ActionRow icon="document" title="Document verification" sub={docSub} onPress={() => open('documents')} />
        <ActionRow icon="shield" title="Licence & ID" sub="Licence, Aadhaar and PAN details" onPress={() => open('licence')} />
        <ActionRow icon="alert" title="Penalties" sub={owed > 0 ? `${formatINR(owed)} open` : 'You have no open penalties'} onPress={() => open('penalties')} last />
      </NxPanel>

      <Text style={styles.group}>Help & account</Text>
      <NxPanel style={styles.menu}>
        {fleet ? null : <ActionRow icon="shield" title="Cancellation policy" sub="Charges and waivers for duty cancellations" onPress={() => setPolicyOpen(true)} />}
        <ActionRow icon="document" title="Email NESAM" sub={SUPPORT_EMAIL} onPress={() => void Linking.openURL(`mailto:${SUPPORT_EMAIL}`)} />
        <ActionRow icon="trash" title={deleting ? 'Sending request…' : 'Delete my account'} sub="NESAM verifies and settles before deleting" onPress={confirmDeletion} />
        <ActionRow icon="logout" title="Sign out" onPress={confirmSignOut} danger last />
      </NxPanel>
      <Text style={styles.version}>
        NESAM Driver v{Constants.expoConfig?.version ?? '1.0.0'} · © {new Date().getFullYear()} {COPYRIGHT_HOLDER}
      </Text>
    </>
  );

  return (
    <NxScreen>
      <NxTwoPane left={left} right={right} leftFlex={0.8} rightFlex={1.2} when={wide} />
      <PolicyDialog visible={policyOpen} onClose={() => setPolicyOpen(false)} policy={cancelPolicy} />
    </NxScreen>
  );
}

const styles = StyleSheet.create({
  overview: { padding: 16, marginBottom: 18 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontSize: 17, fontWeight: '700', letterSpacing: -0.4, color: nx.ink },
  role: { fontSize: 11.5, color: nx.muted, marginTop: 2 },
  duty: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 14, paddingVertical: 9, paddingHorizontal: 11, borderRadius: 11, borderWidth: 1, borderColor: '#E9ECF1', backgroundColor: '#FBFCFD' },
  dutyLabel: { fontSize: 12.5, fontWeight: '600', color: nx.ink },
  quick: { flexDirection: 'row', gap: 10, marginTop: 12 },
  quickButton: { flex: 1 },
  group: { fontSize: 12, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase', color: nx.ink, marginTop: 4, marginBottom: 9, marginLeft: 2, paddingLeft: 9, borderLeftWidth: 4, borderLeftColor: nx.red },
  menu: { paddingTop: 12, paddingBottom: 10, paddingHorizontal: 10, marginBottom: 16 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 56, marginBottom: 7, paddingVertical: 9, paddingHorizontal: 10, borderRadius: 12, borderWidth: 1, borderColor: '#E9ECF1', backgroundColor: '#FBFCFD' },
  actionDanger: { borderColor: '#FAD0D7', backgroundColor: '#FFF7F8' },
  actionTile: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E8EFFF' },
  actionTileDanger: { backgroundColor: '#FFE4E8' },
  actionGo: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#DDE2E8', backgroundColor: nx.white },
  actionTitle: { fontSize: 13.5, fontWeight: '700', color: nx.ink },
  actionSub: { fontSize: 11.5, color: nx.muted, marginTop: 2 },
  version: { fontSize: 11, lineHeight: 17, color: nx.muted, marginTop: 2, textAlign: 'center' },
});
