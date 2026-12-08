// Profile — everything about the partner on one page: who is signed in with Notifications and Call support, the wallet, the
// account menu (business, bank, documents, agreements), support and sign out, then the wallet's transaction history.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Alert, Animated, Easing, Image, Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useVendorData } from '../../context/VendorData';
import { useInbox } from '../../context/Inbox';
import { useSignOut } from '../../navigation/signOut';
import { Page } from '../../components/shell/Page';
import { Sheet, TextField } from '../../components/ui';
import { Btn, Feedback, Small } from '../../components/kit/core';
import { NesamStrip } from '../../components/kit/NesamStrip';
import { ApprovalNote, CurrentAccount, LiveCheque } from './BankCheque';
import { DriverBiddingCard } from './DriverBiddingCard';
import { DriverDutiesCard } from './DriverDutiesCard';
import { NesamStarCard } from './NesamStarCard';
import { LoginDevicesSheet } from '../../components/LoginDevicesSheet';
import { WalletActivity, WalletOverview } from '../money/WalletScreen';
import type { RootStackParamList } from '../../navigation/types';
import { flash } from '../../components/kit/flash';
import { requestAccountDeletion, requestBankChange } from '../../services/partnerOps';
import { SUPPORT_EMAIL, SUPPORT } from '../../config/constants';
import { colors, fontFamily } from '../../theme';
import { useLayout } from '../../theme/responsive';

/** Runs 0 to 1 over and over while `on`. It is null when off, and for people who have turned off animations. */
function useRingBeat(on?: boolean) {
  const [beat] = useState(() => new Animated.Value(0));
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    let alive = true;
    if (on) AccessibilityInfo.isReduceMotionEnabled().then((reduce) => { if (alive) setAllowed(!reduce); }).catch(() => undefined);
    return () => { alive = false; };
  }, [on]);

  useEffect(() => {
    if (!on || !allowed) return undefined;
    const loop = Animated.loop(Animated.timing(beat, { toValue: 1, duration: 1800, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' }));
    loop.start();
    return () => { loop.stop(); beat.setValue(0); };
  }, [on, allowed, beat]);

  return on && allowed ? beat : null;
}

/** A sleek NESAM-themed action pill inside the identity card; `ringing` adds subtle pulsing rings around the icon badge. */
function HeaderButton({
  icon,
  label,
  count,
  ringing,
  accent,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  count?: number;
  ringing?: boolean;
  accent?: boolean;
  onPress: () => void;
}) {
  const beat = useRingBeat(ringing);
  // The icon shakes like a ringing phone and then rests, while a soft ring spreads out and fades.
  const shake = beat && {
    transform: [{ rotate: beat.interpolate({ inputRange: [0, 0.08, 0.16, 0.24, 0.32, 0.4, 0.5, 1], outputRange: ['0deg', '-18deg', '16deg', '-12deg', '9deg', '-4deg', '0deg', '0deg'] }) }],
  };
  const wave = beat && {
    opacity: beat.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.85, 0, 0] }),
    transform: [{ scale: beat.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 1.42, 1.42] }) }],
  };
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={count ? `${label}, ${count} awaiting action` : label}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.headerButton,
        accent && styles.headerButtonAccent,
        (pressed || hovered) && (accent ? styles.headerButtonAccentOn : styles.headerButtonOn),
        pressed && { transform: [{ scale: 0.985 }] },
      ]}
    >
      <View style={[styles.heroIconWrap, count ? styles.heroIconWrapBadged : null]} pointerEvents="none">
        {ringing ? <View style={styles.heroIconHalo} /> : null}
        {wave ? <Animated.View style={[styles.heroIconHalo, wave]} /> : null}
        <View style={[styles.heroIconBadge, accent && styles.heroIconBadgeAccent]}>
          <Animated.View style={shake}>
            <Ionicons name={icon} size={14} color={colors.white} />
          </Animated.View>
        </View>
        {count ? (
          <View style={styles.headerCount}>
            <Text style={styles.headerCountText} maxFontSizeMultiplier={1}>
              {count > 9 ? '9+' : count}
            </Text>
          </View>
        ) : null}
      </View>
      <Text style={[styles.headerButtonText, accent && styles.headerButtonTextAccent]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Five stars filled to the nearest half, then the average and how many customer ratings stand behind it. */
function StarRating({ rating, count }: { rating: number; count: number }) {
  const halves = Math.round(rating * 2);
  const total = `${count} ${count === 1 ? 'rating' : 'ratings'}`;
  return (
    <View style={styles.rating} accessible accessibilityLabel={count ? `Rated ${rating.toFixed(1)} out of 5 from ${total}` : 'No ratings yet'}>
      <View style={styles.stars}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Ionicons key={n} name={halves >= n * 2 ? 'star' : halves === n * 2 - 1 ? 'star-half' : 'star-outline'} size={13} color={colors.primary} />
        ))}
      </View>
      {count ? <Text style={styles.ratingValue} maxFontSizeMultiplier={1.15}>{rating.toFixed(1)}</Text> : null}
      <Text style={styles.ratingCount} maxFontSizeMultiplier={1.15}>{count ? `(${total})` : 'No ratings yet'}</Text>
    </View>
  );
}

/** A crisp grouped row inside the Profile menu cards with a tinted icon tile and indented divider. */
function ProfileMenuRow({
  icon,
  title,
  sub,
  iconBg,
  iconColor,
  onPress,
  danger,
  last,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  sub?: string;
  iconBg: string;
  iconColor: string;
  onPress: () => void;
  danger?: boolean;
  last?: boolean;
}) {
  return (
    <View>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={title}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
          styles.menuRow,
          (pressed || hovered) && (danger ? styles.menuRowDangerOn : styles.menuRowOn),
        ]}
      >
        <View style={[styles.menuTile, { backgroundColor: iconBg }]}>
          <Ionicons name={icon} size={17} color={iconColor} />
        </View>
        <View style={styles.menuBody}>
          <Text style={[styles.menuTitle, danger && { color: colors.danger }]} numberOfLines={1}>
            {title}
          </Text>
          {sub ? (
            <Text style={styles.menuSub} numberOfLines={2}>
              {sub}
            </Text>
          ) : null}
        </View>
        <View style={[styles.menuChevron, danger && styles.menuChevronDanger]}>
          <Ionicons name="chevron-forward" size={14} color={danger ? colors.danger : '#64748B'} />
        </View>
      </Pressable>
      {!last ? <View style={styles.menuDivider} /> : null}
    </View>
  );
}

export function AccountScreen() {
  const navigation = useNavigation();
  const asked = useRoute<RouteProp<RootStackParamList, 'Account'>>().params?.tab;
  const signOut = useSignOut();
  const { profile, record, requests } = useVendorData();
  const { unreadCount, unacknowledged } = useInbox();
  const { sideBySide } = useLayout();
  const [bank, setBank] = useState(false);
  const [phones, setPhones] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const alerts = Math.max(unreadCount, unacknowledged.length);
  const name = profile.companyName || 'Fleet partner';
  const vendorId = `NSM-VN-${profile.id.slice(0, 6).toUpperCase()}`;
  const bankPending = requests.find((r) => r.type === 'bank_change' && r.status === 'Pending');

  const confirmSignOut = () => Alert.alert('Log out?', 'You will need to verify your phone number again to log back in.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Log out', style: 'destructive', onPress: signOut },
  ]);
  const confirmDeletion = () => Alert.alert('Delete your account?', 'NESAM will verify the request, settle anything still open (duties, dues, wallet and recharge) and then delete your account and personal data. Records required by law, such as invoices and settlements, are retained.', [
    { text: 'Keep my account', style: 'cancel' },
    {
      text: 'Request deletion', style: 'destructive', onPress: () => {
        if (deleting) return;
        setDeleting(true);
        requestAccountDeletion('vendor')
          .then((r) => flash(`${r.alreadyOpen ? 'Your request is already with the office.' : 'Request received.'} Reference ${r.reference}. NESAM will confirm by phone or email.`))
          .catch((e: unknown) => flash(e instanceof Error ? e.message : 'The request was not sent. Please try again.', 'error'))
          .finally(() => setDeleting(false));
      },
    },
  ]);

  // NESAM Cabs Identity Card: signature red-to-blue strip, logo seal, rating, verified ID and quick actions.
  const identity = (
    <View style={styles.heroCard}>
      <NesamStrip height={3} />
      <View style={styles.heroGlowRed} pointerEvents="none" />
      <View style={styles.heroGlowBlue} pointerEvents="none" />
      <View style={styles.heroInner}>
        <View style={styles.head}>
          <View style={styles.sealOuter}>
            <View style={styles.seal}>
              <Image source={require('../../../assets/brand/nesam-n-logo.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="NESAM" accessibilityIgnoresInvertColors />
            </View>
            <View style={styles.sealTick}>
              <Ionicons name="checkmark-circle" size={16} color={colors.success} />
            </View>
          </View>
          <View style={styles.details}>
            <Text style={styles.name} numberOfLines={2}>{name}</Text>
            <StarRating rating={profile.rating} count={profile.ratingCount} />
            <View style={styles.metaRow}>
              <View style={styles.idPill}>
                <Text style={styles.idText} maxFontSizeMultiplier={1.15}>{vendorId}</Text>
              </View>
              <View style={styles.verifiedBadge}>
                <View style={styles.verifiedDot} />
                <Text style={styles.verifiedText} maxFontSizeMultiplier={1.15}>Verified</Text>
              </View>
            </View>
          </View>
        </View>
        <View style={styles.quick}>
          <HeaderButton icon="notifications" label="Notifications" count={alerts || undefined} onPress={() => navigation.navigate('Alerts')} />
          <HeaderButton icon="call" label="Call support" ringing accent onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} />
        </View>
      </View>
    </View>
  );

  const menu = (
    <View style={{ gap: 16 }}>
      {/* Right under the Profile card: whether this partner's drivers see duties, and whether they may bid. */}
      <DriverDutiesCard enabled={record.fleetDuties !== false} />
      <DriverBiddingCard enabled={record.fleetBidding === true} />
      <NesamStarCard />
      <View style={styles.menuGroup}>
        <View style={styles.sectionHeader}>
          <View style={styles.sectionMark}>
            <View style={styles.sectionMarkTop} />
            <View style={styles.sectionMarkEnd} />
          </View>
          <Text style={styles.sectionLabel}>ACCOUNT</Text>
        </View>
        <View style={styles.menuCard}>
          <ProfileMenuRow
            icon="business-outline"
            title="Business details"
            iconBg="#FFF1F3"
            iconColor={colors.primary}
            onPress={() => navigation.navigate('Business')}
          />
          <ProfileMenuRow
            icon="card-outline"
            title="Bank details"
            sub={record.payoutSummary?.bankLast4 ? `Account ending ${record.payoutSummary.bankLast4}${bankPending ? ' · Change under review' : ''}` : 'Not added'}
            iconBg={bankPending ? colors.warningSoft : record.payoutSummary?.bankLast4 ? colors.successSoft : '#FFF1F3'}
            iconColor={bankPending ? colors.warning : record.payoutSummary?.bankLast4 ? colors.success : colors.primary}
            onPress={() => setBank(true)}
          />
          <ProfileMenuRow
            icon="shield-checkmark-outline"
            title="Documents & verification"
            iconBg="#FFF1F3"
            iconColor={colors.primary}
            onPress={() => navigation.navigate('Documents')}
          />
          <ProfileMenuRow
            icon="document-text-outline"
            title="Agreements"
            iconBg="#EEF3FF"
            iconColor={colors.info}
            onPress={() => navigation.navigate('Agreements')}
            last
          />
        </View>
      </View>

      <View style={styles.menuGroup}>
        <View style={styles.sectionHeader}>
          <View style={styles.sectionMark}>
            <View style={styles.sectionMarkTop} />
            <View style={styles.sectionMarkEnd} />
          </View>
          <Text style={styles.sectionLabel}>SUPPORT & SECURITY</Text>
        </View>
        <View style={styles.menuCard}>
          <ProfileMenuRow
            icon="mail-outline"
            title="Email support"
            sub={SUPPORT_EMAIL}
            iconBg="#EEF3FF"
            iconColor={colors.info}
            onPress={() => void Linking.openURL(`mailto:${SUPPORT_EMAIL}`)}
          />
          <ProfileMenuRow
            icon="phone-portrait-outline"
            title="Login devices"
            iconBg="#EEF3FF"
            iconColor={colors.info}
            onPress={() => setPhones(true)}
          />
          <ProfileMenuRow
            icon="trash-outline"
            title={deleting ? 'Sending request…' : 'Delete account'}
            iconBg="#FFF1F3"
            iconColor={colors.primaryDark}
            onPress={confirmDeletion}
          />
          <ProfileMenuRow
            icon="log-out-outline"
            title="Log out"
            iconBg={colors.primarySoft}
            iconColor={colors.primary}
            danger
            last
            onPress={confirmSignOut}
          />
        </View>
      </View>
    </View>
  );

  // A link or notification that asks for a wallet tab shows the activity straight under the balance.
  const activity = <WalletActivity asked={asked} />;
  const money = <><WalletOverview />{asked ? activity : null}</>;
  const account = <>{menu}{asked ? null : activity}</>;

  return (
    <Page title="Profile">
      {sideBySide ? (
        <View style={{ flexDirection: 'row', gap: 22, alignItems: 'flex-start' }}>
          <View style={styles.column}>{identity}{money}</View>
          <View style={styles.column}>{account}</View>
        </View>
      ) : <View style={{ gap: 16 }}>{identity}{money}{account}</View>}
      {phones ? <LoginDevicesSheet role="vendor" accountId={profile.id} onClose={() => setPhones(false)} /> : null}
      {bank ? <BankSheet onClose={() => setBank(false)} pending={bankPending?.accountLast4 ?? ''} summary={record.payoutSummary} /> : null}
    </Page>
  );
}

export function BankSheet({ onClose, pending, summary }: { onClose: () => void; pending: string; summary: { accountHolderName: string; bankLast4: string; ifsc: string; upiId?: string; bankName?: string; branchName?: string } | null }) {
  const [holder, setHolder] = useState(summary?.accountHolderName ?? '');
  const [account, setAccount] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [bankName, setBankName] = useState('');
  const [branch, setBranch] = useState('');
  const [upi, setUpi] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    if (holder.trim().length < 3) { setError('Enter the account holder name.'); return; }
    if (!/^\d{8,20}$/.test(account)) { setError('Enter the full account number (8 to 20 digits).'); return; }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc.toUpperCase())) { setError('Enter a valid IFSC code (for example HDFC0001234).'); return; }
    if (bankName.trim().length < 2) { setError('Enter the bank name.'); return; }
    if (branch.trim().length < 2) { setError('Enter the branch name.'); return; }
    if (upi.trim() && !/^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/.test(upi.trim())) { setError('Enter a valid UPI ID (for example name@bank) or leave it empty.'); return; }
    setBusy(true); setError('');
    try { await requestBankChange({ accountHolder: holder, accountNumber: account, ifsc, bankName, branchName: branch, upiId: upi }); flash('Bank change requested. It takes effect after office approval.'); onClose(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet visible onClose={onClose} title="Bank details" dismissible={!busy}>
      <CurrentAccount last4={summary?.bankLast4 ?? ''} ifsc={summary?.ifsc ?? ''}
        details={[summary?.accountHolderName, summary?.bankName, summary?.branchName, summary?.upiId]} />
      {pending ? <Small style={{ marginTop: 14 }}>A change to the account ending {pending} is with the office.</Small> : (
        <View style={{ marginTop: 11 }}>
          <LiveCheque holder={holder} account={account} ifsc={ifsc} bankName={bankName} branch={branch} />
          <TextField label="Account holder name" required value={holder} onChangeText={setHolder} autoCapitalize="words" />
          <TextField label="Account number" required value={account} onChangeText={(v) => setAccount(v.replace(/\D/g, '').slice(0, 20))} keyboardType="number-pad" placeholder="8 to 20 digits" />
          {/* Short fields sit two to a row; each keeps its own half even on a small phone. */}
          <View style={styles.pair}>
            <TextField style={styles.half} label="IFSC code" required value={ifsc} onChangeText={(v) => setIfsc(v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11))} autoCapitalize="characters" placeholder="HDFC0001234" />
            <TextField style={styles.half} label="Bank name" required value={bankName} onChangeText={setBankName} autoCapitalize="words" placeholder="Bank" />
          </View>
          <View style={styles.pair}>
            <TextField style={styles.half} label="Branch name" required value={branch} onChangeText={setBranch} autoCapitalize="words" placeholder="Branch" />
            <TextField style={styles.half} label="UPI ID · optional" value={upi} onChangeText={setUpi} autoCapitalize="none" autoCorrect={false} placeholder="name@bank" />
          </View>
          <Feedback tone="error" message={error} />
          <ApprovalNote text="Bank changes take effect after office approval." />
          <Btn title="Request bank change" icon="send-outline" full busy={busy} onPress={() => void submit()} />
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    overflow: 'hidden',
    borderRadius: 18,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    shadowColor: '#162033',
    shadowOpacity: 0.07,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 2,
  },
  heroGlowRed: {
    position: 'absolute',
    top: -54,
    right: -38,
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: 'rgba(216, 32, 53, 0.055)',
  },
  heroGlowBlue: {
    position: 'absolute',
    bottom: -64,
    left: -34,
    width: 136,
    height: 136,
    borderRadius: 68,
    backgroundColor: 'rgba(47, 91, 211, 0.045)',
  },
  heroInner: { paddingTop: 15, paddingBottom: 13, paddingHorizontal: 14 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  sealOuter: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#FFF5F6',
    borderWidth: 1,
    borderColor: '#FAD0D7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  seal: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sealTick: {
    position: 'absolute',
    right: -2,
    bottom: -1,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: '#DDEFE4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: { width: 46, height: 46 },
  details: { flex: 1, minWidth: 0, alignItems: 'flex-start', gap: 4 },
  name: {
    textAlign: 'left',
    fontFamily,
    fontSize: 16.5,
    lineHeight: 21,
    fontWeight: '700',
    letterSpacing: -0.3,
    color: colors.ink,
    textTransform: 'capitalize',
  },
  rating: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 5, rowGap: 2, maxWidth: '100%' },
  stars: { flexDirection: 'row', gap: 2 },
  ratingValue: { fontFamily, fontSize: 12, lineHeight: 16, fontWeight: '700', color: colors.ink },
  ratingCount: { fontFamily, fontSize: 11, lineHeight: 15, fontWeight: '500', color: colors.muted },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 2, maxWidth: '100%' },
  idPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    backgroundColor: '#F6F7F9',
    borderWidth: 1,
    borderColor: '#E4E7EC',
  },
  idText: { fontFamily, fontSize: 10.5, lineHeight: 14, fontWeight: '600', letterSpacing: 0.5, color: colors.text },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    backgroundColor: colors.successSoft,
    borderWidth: 1,
    borderColor: '#BFE9D0',
  },
  verifiedDot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: colors.success },
  verifiedText: { fontFamily, fontSize: 10.5, lineHeight: 14, fontWeight: '700', color: colors.success },
  quick: {
    flexDirection: 'row',
    gap: 9,
    marginTop: 13,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  headerButton: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#F2DCE0',
    backgroundColor: '#FFF9FA',
  },
  headerButtonOn: { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
  headerButtonAccent: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primaryBorder,
  },
  headerButtonAccentOn: {
    backgroundColor: '#FFE4E8',
    borderColor: '#F2B8C1',
  },
  heroIconWrap: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center' },
  heroIconWrapBadged: { marginRight: 4 },
  heroIconHalo: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: '#EE9AA5',
  },
  heroIconBadge: {
    width: 26,
    height: 26,
    borderRadius: 9,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroIconBadgeAccent: {
    borderRadius: 13,
    backgroundColor: colors.primary,
  },
  headerButtonText: { flexShrink: 1, fontFamily, fontSize: 11.5, lineHeight: 15, fontWeight: '700', color: colors.ink },
  headerButtonTextAccent: { color: colors.primaryDark },
  headerCount: {
    position: 'absolute',
    top: -5,
    right: -7,
    minWidth: 17,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: colors.white,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCountText: { fontFamily, fontSize: 9, lineHeight: 11, fontWeight: '700', color: colors.white },
  column: { flex: 1, minWidth: 0, gap: 16 },
  menuGroup: { gap: 8 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 },
  sectionMark: { width: 4, height: 14, borderRadius: 2, overflow: 'hidden' },
  sectionMarkTop: { flex: 1, backgroundColor: colors.primary },
  sectionMarkEnd: { flex: 1, backgroundColor: colors.info },
  sectionLabel: { fontFamily, fontSize: 11, lineHeight: 15, fontWeight: '700', letterSpacing: 1, color: colors.muted },
  menuCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    paddingVertical: 5,
    paddingHorizontal: 6,
    shadowColor: '#162033',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 54,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  menuRowOn: { backgroundColor: '#FFF9FA' },
  menuRowDangerOn: { backgroundColor: colors.primarySoft },
  menuTile: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  menuBody: { flex: 1, minWidth: 0 },
  menuTitle: { fontFamily, fontSize: 13.5, lineHeight: 18, fontWeight: '600', color: colors.ink },
  menuSub: { fontFamily, fontSize: 11.5, lineHeight: 16, color: colors.muted, marginTop: 1 },
  menuChevron: { width: 26, height: 26, borderRadius: 8, backgroundColor: '#F6F7F9', alignItems: 'center', justifyContent: 'center' },
  menuChevronDanger: { backgroundColor: colors.primarySoft },
  menuDivider: { height: 1, backgroundColor: colors.divider, marginLeft: 56, marginRight: 8 },
  pair: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  half: { flex: 1, minWidth: 0 },
});
