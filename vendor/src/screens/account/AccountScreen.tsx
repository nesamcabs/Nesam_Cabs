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
import { Btn,Eyebrow, Feedback, MenuItem, Panel, Small } from '../../components/kit/core';
import { ApprovalNote, CurrentAccount, LiveCheque } from './BankCheque';
import { WalletActivity, WalletOverview } from '../money/WalletScreen';
import type { RootStackParamList } from '../../navigation/types';
import { flash } from '../../components/kit/flash';
import { requestAccountDeletion, requestBankChange } from '../../services/partnerOps';
import { SUPPORT_EMAIL, SUPPORT_PHONE } from '../../config/constants';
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

/** A soft box under the partner's name with a red medallion sitting on its top edge; `ringing` adds signal arcs round it. */
function HeaderButton({ icon, label, count, ringing, onPress }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; count?: number; ringing?: boolean; onPress: () => void }) {
  const beat = useRingBeat(ringing);
  // The icon shakes like a ringing phone and then rests, while a second pair of arcs spreads out and fades.
  const shake = beat && {
    transform: [{ rotate: beat.interpolate({ inputRange: [0, 0.08, 0.16, 0.24, 0.32, 0.4, 0.5, 1], outputRange: ['0deg', '-18deg', '16deg', '-12deg', '9deg', '-4deg', '0deg', '0deg'] }) }],
  };
  const wave = beat && {
    opacity: beat.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.9, 0, 0] }),
    transform: [{ scale: beat.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 1.38, 1.38] }) }],
  };
  return (
    // The press area includes the medallion: Android ignores touches outside a parent's bounds.
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={count ? `${label}, ${count} awaiting action` : label} style={styles.headerButton}>
      {({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => (
        <>
          <View style={[styles.headerBox, (pressed || hovered) && styles.headerBoxOn]}>
            <Text style={styles.headerButtonText} numberOfLines={1} maxFontSizeMultiplier={1.15}>{label}</Text>
          </View>
          <View style={styles.medalSlot} pointerEvents="none">
            {ringing ? <View style={styles.medalArcs} /> : null}
            {wave ? <Animated.View style={[styles.medalArcs, wave]} /> : null}
            <View style={styles.medalRing}>
              <View style={styles.medal}><Animated.View style={shake}><Ionicons name={icon} size={13} color={colors.white} /></Animated.View></View>
            </View>
            {count ? <View style={styles.headerCount}><Text style={styles.headerCountText} maxFontSizeMultiplier={1}>{count > 9 ? '9+' : count}</Text></View> : null}
          </View>
        </>
      )}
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

export function AccountScreen() {
  const navigation = useNavigation();
  const asked = useRoute<RouteProp<RootStackParamList, 'Account'>>().params?.tab;
  const signOut = useSignOut();
  const { profile, record, requests } = useVendorData();
  const { unreadCount, unacknowledged } = useInbox();
  const { sideBySide } = useLayout();
  const [bank, setBank] = useState(false);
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

  // What the header used to hold: who is signed in, Notifications and the office call.
  const identity = (
    <Panel style={{ padding: 10 }}>
      {/* Logo on the left in its seal with a tick; the name, stars and one ID pill sit to the right. */}
      <View style={styles.head}>
        <View style={styles.seal}>
          <Image source={require('../../../assets/brand/nesam-n-logo.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="NESAM" accessibilityIgnoresInvertColors />
          <View style={styles.sealTick}><Ionicons name="checkmark-circle" size={15} color={colors.success} /></View>
        </View>
        <View style={styles.details}>
          <Text style={styles.name} numberOfLines={2}>{name}</Text>
          <StarRating rating={profile.rating} count={profile.ratingCount} />
          <View style={styles.idPill}>
            <Text style={styles.idText} maxFontSizeMultiplier={1.15}>{vendorId}</Text>
            <View style={styles.idDot} />
            <Text style={styles.verifiedText} maxFontSizeMultiplier={1.15}>Verified</Text>
          </View>
        </View>
      </View>
      <View style={styles.quick}>
        <HeaderButton icon="notifications" label="Notifications" count={alerts || undefined} onPress={() => navigation.navigate('Alerts')} />
        <HeaderButton icon="call" label="Call support" ringing onPress={() => void Linking.openURL(`tel:${SUPPORT_PHONE}`)} />
      </View>
    </Panel>
  );

  const menu = (
    <View style={{ gap: 16 }}>
      <Panel style={styles.menuPanel}>
        <View style={styles.menuHead}><Eyebrow>ACCOUNT</Eyebrow></View>
        <MenuItem icon="business-outline" title="Business details" onPress={() => navigation.navigate('Business')} />
        <MenuItem icon="card-outline" title="Bank details" sub={record.payoutSummary?.bankLast4 ? `Account ending ${record.payoutSummary.bankLast4}${bankPending ? ' · Change under review' : ''}` : 'Not added'} onPress={() => setBank(true)} />
        <MenuItem icon="shield-checkmark-outline" title="Documents & verification" onPress={() => navigation.navigate('Documents')} />
        <MenuItem icon="document-text-outline" title="Agreements" onPress={() => navigation.navigate('Agreements')} last />
      </Panel>
      <Panel style={styles.menuPanel}>
        <View style={styles.menuHead}><Eyebrow>SUPPORT & SECURITY</Eyebrow></View>
        <MenuItem icon="mail-outline" title="Email support" sub={SUPPORT_EMAIL} onPress={() => void Linking.openURL(`mailto:${SUPPORT_EMAIL}`)} />
        <MenuItem icon="trash-outline" title={deleting ? 'Sending request…' : 'Delete account'} onPress={confirmDeletion} />
        <MenuItem icon="log-out-outline" title="Log out" danger last onPress={confirmSignOut} />
      </Panel>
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
  head: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 4 },
  details: { flex: 1, minWidth: 0, alignItems: 'flex-start', gap: 3 },
  seal: { width: 56, height: 56, borderRadius: 28, borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#E58B97', alignItems: 'center', justifyContent: 'center' },
  sealTick: { position: 'absolute', right: -3, bottom: -1, width: 17, height: 17, borderRadius: 9, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  name: { alignSelf: 'stretch', textAlign: 'left', fontFamily, fontSize: 15, lineHeight: 19, fontWeight: '700', letterSpacing: -0.2, color: colors.ink, textTransform: 'capitalize' },
  rating: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-start', columnGap: 5, maxWidth: '100%' },
  stars: { flexDirection: 'row', gap: 1.5 },
  ratingValue: { fontFamily, fontSize: 12, lineHeight: 16, fontWeight: '700', color: colors.ink },
  ratingCount: { fontFamily, fontSize: 10.5, lineHeight: 14, fontWeight: '600', color: colors.text },
  idPill: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-start', alignSelf: 'flex-start', columnGap: 7, rowGap: 2, maxWidth: '100%', paddingHorizontal: 10, paddingVertical: 2, borderRadius: 999, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: '#FFF8F9' },
  idText: { fontFamily, fontSize: 10.5, lineHeight: 14, fontWeight: '600', letterSpacing: 0.5, color: colors.text },
  idDot: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: '#E58B97' },
  verifiedText: { fontFamily, fontSize: 10.5, lineHeight: 14, fontWeight: '700', color: colors.success },
  // Clear space all round, so the dashed ring never touches the logo's own ring.
  logo: { width: 34, height: 34 },
  quick: { flexDirection: 'row', gap: 8, marginTop: 8, paddingTop: 7, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  headerButton: { flex: 1, minWidth: 0, paddingTop: 14 },
  headerBox: { height: 42, justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: 6, paddingBottom: 5, borderRadius: 12, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: '#FFF8F9' },
  headerBoxOn: { backgroundColor: colors.primarySoft },
  headerButtonText: { fontFamily, fontSize: 11.5, lineHeight: 15, fontWeight: '700', color: colors.ink },
  medalSlot: { position: 'absolute', top: 0, alignSelf: 'center', width: 30, height: 30 },
  medalArcs: { position: 'absolute', top: -5, left: -5, width: 40, height: 40, borderRadius: 20, borderWidth: 1.5, borderLeftColor: '#EE9AA5', borderRightColor: '#EE9AA5', borderTopColor: 'transparent', borderBottomColor: 'transparent' },
  medalRing: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: colors.white, shadowColor: colors.primary, shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  medal: { flex: 1, margin: 2, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  // The count sits over the medallion's shadow, so it carries a higher elevation to stay on top on Android.
  headerCount: { position: 'absolute', top: -5, right: -10, minWidth: 16, height: 16, paddingHorizontal: 3, borderRadius: 8, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', elevation: 4 },
  headerCountText: { fontFamily, fontSize: 8.5, lineHeight: 11, fontWeight: '700', color: colors.primary },
  column: { flex: 1, minWidth: 0, gap: 16 },
  menuPanel: { paddingTop: 12, paddingBottom: 10, paddingHorizontal: 10 },
  menuHead: { alignItems: 'center', marginBottom: 4 },
  pair: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  half: { flex: 1, minWidth: 0 },
});
