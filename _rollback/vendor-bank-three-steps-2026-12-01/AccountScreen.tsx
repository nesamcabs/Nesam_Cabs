// Profile — everything about the partner on one page: who is signed in with Notifications and Call support, the wallet, the
// account menu (business, bank, documents, agreements), support and sign out, then the wallet's transaction history.
import React, { useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useVendorData } from '../../context/VendorData';
import { useInbox } from '../../context/Inbox';
import { useSignOut } from '../../navigation/signOut';
import { Page } from '../../components/shell/Page';
import { Sheet, TextField } from '../../components/ui';
import { Btn,Eyebrow, Feedback, MenuItem, Panel, Small } from '../../components/kit/core';
import { ApprovalNote, BankCard, BankStep } from './BankSteps';
import { initials } from '../../components/kit/format';
import { WalletActivity, WalletOverview } from '../money/WalletScreen';
import type { RootStackParamList } from '../../navigation/types';
import { flash } from '../../components/kit/flash';
import { requestAccountDeletion, requestBankChange } from '../../services/partnerOps';
import { SUPPORT_EMAIL, SUPPORT_PHONE } from '../../config/constants';
import { colors, fontFamily } from '../../theme';
import { useLayout } from '../../theme/responsive';

/** A soft box under the partner's name with a red medallion sitting on its top edge; `ringing` adds signal arcs round it. */
function HeaderButton({ icon, label, count, ringing, onPress }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; count?: number; ringing?: boolean; onPress: () => void }) {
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
            <View style={styles.medalRing}>
              <View style={styles.medal}><Ionicons name={icon} size={18} color={colors.white} /></View>
            </View>
            {count ? <View style={styles.headerCount}><Text style={styles.headerCountText} maxFontSizeMultiplier={1}>{count > 9 ? '9+' : count}</Text></View> : null}
          </View>
        </>
      )}
    </Pressable>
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
    <Panel style={{ padding: 16 }}>
      {/* Centred: the initials in a seal with a tick, then the name, then one pill with the partner ID and the verified mark. */}
      <View style={styles.head}>
        <View style={styles.seal}>
          <View style={styles.avatar}><Text style={styles.avatarText} maxFontSizeMultiplier={1.1}>{initials(name)}</Text></View>
          <View style={styles.sealTick}><Ionicons name="checkmark-circle" size={22} color={colors.success} /></View>
        </View>
        <Text style={styles.name} numberOfLines={2}>{name}</Text>
        <View style={styles.idPill}>
          <Text style={styles.idText} maxFontSizeMultiplier={1.15}>{vendorId}</Text>
          <View style={styles.idDot} />
          <Text style={styles.verifiedText} maxFontSizeMultiplier={1.15}>Verified</Text>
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
      <View style={styles.section}>
        <View style={{ alignItems: 'center' }}><Eyebrow>ACCOUNT</Eyebrow></View>
        <Panel style={styles.menuPanel}>
          <MenuItem icon="business-outline" title="Business details" onPress={() => navigation.navigate('Business')} />
          <MenuItem icon="card-outline" title="Bank details" sub={record.payoutSummary?.bankLast4 ? `Account ending ${record.payoutSummary.bankLast4}${bankPending ? ' · Change under review' : ''}` : 'Not added'} onPress={() => setBank(true)} />
          <MenuItem icon="shield-checkmark-outline" title="Documents & verification" onPress={() => navigation.navigate('Documents')} />
          <MenuItem icon="document-text-outline" title="Agreements" onPress={() => navigation.navigate('Agreements')} last />
        </Panel>
      </View>
      <View style={styles.section}>
        <View style={{ alignItems: 'center' }}><Eyebrow>SUPPORT & SECURITY</Eyebrow></View>
        <Panel style={styles.menuPanel}>
          <MenuItem icon="mail-outline" title="Email support" sub={SUPPORT_EMAIL} onPress={() => void Linking.openURL(`mailto:${SUPPORT_EMAIL}`)} />
          <MenuItem icon="trash-outline" title={deleting ? 'Sending request…' : 'Delete account'} onPress={confirmDeletion} />
          <MenuItem icon="log-out-outline" title="Log out" danger last onPress={confirmSignOut} />
        </Panel>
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
  // For the step ticks only; `submit` above still does the checking.
  const accountDone = holder.trim().length >= 3 && /^\d{8,20}$/.test(account);
  const bankDone = /^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc) && bankName.trim().length >= 2 && branch.trim().length >= 2;
  const upiDone = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/.test(upi.trim());
  return (
    <Sheet visible onClose={onClose} title="Bank details" dismissible={!busy}>
      <BankCard last4={summary?.bankLast4 ?? ''} holder={summary?.accountHolderName ?? ''} ifsc={summary?.ifsc ?? ''}
        details={[summary?.bankName, summary?.branchName, summary?.upiId]} />
      {pending ? <Small style={{ marginTop: 14 }}>A change to the account ending {pending} is with the office.</Small> : (
        <View style={{ marginTop: 14 }}>
          <BankStep n={1} title="Account" state={accountDone ? 'done' : 'on'}>
            <TextField label="Account holder name" required value={holder} onChangeText={setHolder} autoCapitalize="words" />
            <TextField label="Account number" required value={account} onChangeText={(v) => setAccount(v.replace(/\D/g, '').slice(0, 20))} keyboardType="number-pad" placeholder="Enter 8 to 20 digits" />
          </BankStep>
          <BankStep n={2} title="Bank and branch" state={bankDone ? 'done' : accountDone ? 'on' : 'next'}>
            <TextField label="IFSC code" required value={ifsc} onChangeText={(v) => setIfsc(v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11))} autoCapitalize="characters" placeholder="HDFC0001234" />
            <View style={styles.pair}>
              <TextField style={styles.half} label="Bank name" required value={bankName} onChangeText={setBankName} autoCapitalize="words" placeholder="Bank" />
              <TextField style={styles.half} label="Branch name" required value={branch} onChangeText={setBranch} autoCapitalize="words" placeholder="Branch" />
            </View>
          </BankStep>
          <BankStep n={3} title="UPI · optional" state={upiDone ? 'done' : accountDone && bankDone ? 'on' : 'next'} last>
            <TextField label="UPI ID" value={upi} onChangeText={setUpi} autoCapitalize="none" autoCorrect={false} placeholder="name@bank" />
          </BankStep>
          <Feedback tone="error" message={error} />
          <ApprovalNote text="Bank changes take effect after office approval." />
          <Btn title="Request bank change" icon="send-outline" full busy={busy} onPress={() => void submit()} />
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  head: { alignItems: 'center', gap: 7, paddingTop: 2 },
  seal: { width: 76, height: 76, borderRadius: 38, borderWidth: 2, borderStyle: 'dashed', borderColor: '#E58B97', alignItems: 'center', justifyContent: 'center' },
  sealTick: { position: 'absolute', right: -3, bottom: -1, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  name: { alignSelf: 'stretch', textAlign: 'center', fontFamily, fontSize: 18, lineHeight: 23, fontWeight: '700', letterSpacing: -0.3, color: colors.ink, textTransform: 'capitalize' },
  idPill: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 9, rowGap: 2, maxWidth: '100%', paddingHorizontal: 14, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: '#FFF8F9' },
  idText: { fontFamily, fontSize: 11.5, lineHeight: 16, fontWeight: '600', letterSpacing: 0.7, color: colors.text },
  idDot: { width: 4, height: 4, borderRadius: 2, backgroundColor: '#E58B97' },
  verifiedText: { fontFamily, fontSize: 11.5, lineHeight: 16, fontWeight: '700', color: colors.success },
  avatar: { width: 62, height: 62, borderRadius: 31, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily, fontSize: 19, fontWeight: '700', color: colors.white, letterSpacing: 0.4 },
  quick: { flexDirection: 'row', gap: 10, marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  headerButton: { flex: 1, minWidth: 0, paddingTop: 20 },
  headerBox: { height: 58, justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: 6, paddingBottom: 9, borderRadius: 16, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: '#FFF8F9' },
  headerBoxOn: { backgroundColor: colors.primarySoft },
  headerButtonText: { fontFamily, fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: colors.ink },
  medalSlot: { position: 'absolute', top: 0, alignSelf: 'center', width: 44, height: 44 },
  medalArcs: { position: 'absolute', top: -8, left: -8, width: 60, height: 60, borderRadius: 30, borderWidth: 1.5, borderLeftColor: '#EE9AA5', borderRightColor: '#EE9AA5', borderTopColor: 'transparent', borderBottomColor: 'transparent' },
  medalRing: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: colors.white, shadowColor: colors.primary, shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  medal: { flex: 1, margin: 2, borderRadius: 19, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  // The count sits over the medallion's shadow, so it carries a higher elevation to stay on top on Android.
  headerCount: { position: 'absolute', top: -6, right: -10, minWidth: 20, height: 20, paddingHorizontal: 4, borderRadius: 10, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', elevation: 4 },
  headerCountText: { fontFamily, fontSize: 9.5, lineHeight: 13, fontWeight: '700', color: colors.primary },
  column: { flex: 1, minWidth: 0, gap: 16 },
  section: { gap: 8 },
  menuPanel: { paddingTop: 12, paddingBottom: 10, paddingHorizontal: 10 },
  pair: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  half: { flex: 1, minWidth: 0 },
});
