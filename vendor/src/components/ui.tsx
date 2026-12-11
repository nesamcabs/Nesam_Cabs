// Shared UI primitives for the NESAM Vendor app.
import React from 'react';
import { ActivityIndicator, Image, Modal, Platform, Pressable, ScrollView, StyleProp, StyleSheet, TextInputProps, View, ViewStyle } from 'react-native';
import { Text, TextInput } from './kit/Text';
import { SafeAreaView, Edge } from 'react-native-safe-area-context';
import { KeyboardAvoid } from './KeyboardAvoid';
import { useWindowWidth } from '../theme/responsive';
import { Ionicons } from '@expo/vector-icons';
import { breakpoints, colors, fontFamily, radius, space, type } from '../theme';
import { initials } from '../utils/format';
import { PartnerLockup } from './shell/PartnerLockup';

// ── Layout ──────────────────────────────────────────────────────────────────

export function Screen({
  children,
  scroll = true,
  edges = ['top'],
  padded = true,
  footer,
  flushFooter = false,
  refreshControl,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  edges?: Edge[];
  padded?: boolean;
  footer?: React.ReactNode;
  /** The footer sits edge to edge with no padding (a tab bar). */
  flushFooter?: boolean;
  refreshControl?: React.ComponentProps<typeof ScrollView>['refreshControl'];
}) {
  const body = scroll ? (
    <ScrollView
      contentContainerStyle={[padded && styles.padded, { paddingBottom: space.xxl }]}
      keyboardShouldPersistTaps="handled"
      refreshControl={refreshControl}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1 }, padded && styles.padded]}>{children}</View>
  );
  return (
    <SafeAreaView style={styles.screen} edges={edges}>
      <KeyboardAvoid>
        {body}
        {footer ? <View style={flushFooter ? styles.footerFlush : styles.footer}>{footer}</View> : null}
      </KeyboardAvoid>
    </SafeAreaView>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionTitle}>{children}</Text>
      {right}
    </View>
  );
}

export function Row({ label, value, bold }: { label: string; value: React.ReactNode; bold?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={[styles.rowLabel, bold && styles.bold]} numberOfLines={2}>
        {label}
      </Text>
      <Text style={[styles.rowValue, bold && styles.bold]} numberOfLines={3}>
        {value}
      </Text>
    </View>
  );
}

export function Divider() {
  return <View style={styles.divider} />;
}

// ── Buttons ─────────────────────────────────────────────────────────────────

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'dark' | 'success';

export function Button({
  title,
  onPress,
  variant = 'primary',
  loading,
  disabled,
  style,
  small,
  accessibilityLabel,
}: {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
  accessibilityLabel?: string;
}) {
  const v = BUTTON_VARIANTS[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      onPress={inactive ? undefined : onPress}
      style={({ pressed }) => [
        styles.btn,
        small && styles.btnSmall,
        { backgroundColor: v.bg, borderColor: v.border },
        inactive && styles.btnDisabled,
        pressed && !inactive && styles.btnPressed,
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={v.fg} style={{ marginRight: 8 }} /> : null}
      <Text style={[styles.btnText, small && styles.btnTextSmall, { color: v.fg }]} numberOfLines={2}>
        {title}
      </Text>
    </Pressable>
  );
}

const BUTTON_VARIANTS: Record<ButtonVariant, { bg: string; fg: string; border: string }> = {
  primary: { bg: colors.primary, fg: colors.white, border: colors.primary },
  secondary: { bg: colors.white, fg: colors.ink, border: colors.border },
  danger: { bg: colors.danger, fg: colors.white, border: colors.danger },
  ghost: { bg: 'transparent', fg: colors.primary, border: 'transparent' },
  dark: { bg: colors.ink, fg: colors.white, border: colors.ink },
  success: { bg: colors.success, fg: colors.white, border: colors.success },
};

export function LinkText({ children, onPress }: { children: React.ReactNode; onPress: () => void }) {
  return (
    <Text accessibilityRole="link" style={styles.link} onPress={onPress}>
      {children}
    </Text>
  );
}

// ── Inputs ──────────────────────────────────────────────────────────────────

export function TextField({
  label,
  error,
  hint,
  prefix,
  required,
  style,
  centeredLabel,
  boxed,
  ...input
}: TextInputProps & { label?: string; error?: string; hint?: string; prefix?: string; required?: boolean; /** The heading in the middle, dark like a picker's. */ centeredLabel?: boolean; /** The label sits inside the box, above what is typed. */ boxed?: boolean }) {
  const heading = label ? (
    <Text style={boxed ? [styles.boxedLabel, centeredLabel && styles.boxedMiddle] : [styles.fieldLabel, centeredLabel && styles.fieldLabelMiddle]} numberOfLines={boxed ? 1 : undefined}>
      {label}
      {required ? <Text style={{ color: colors.primary }}> *</Text> : null}
    </Text>
  ) : null;
  return (
    <View style={[{ marginBottom: space.md }, style as StyleProp<ViewStyle>]}>
      {boxed ? null : heading}
      <View style={[styles.inputWrap, boxed && styles.inputWrapBoxed, !!error && styles.inputError, input.editable === false && styles.inputDisabled]}>
        {prefix ? <Text style={styles.prefix}>{prefix}</Text> : null}
        <TextInput placeholderTextColor={colors.faint} style={[styles.input, boxed && styles.inputBoxed, boxed && centeredLabel && styles.boxedMiddle]} accessibilityLabel={label} {...input} />
        {/* Laid over the top of the input and lets taps through, so the whole box starts the typing. */}
        {boxed ? <View style={styles.boxedLabelSlot} pointerEvents="none">{heading}</View> : null}
      </View>
      {error ? <Text style={styles.errorText}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={styles.segment} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            style={[styles.segmentItem, on && styles.segmentOn]}
          >
            <Text style={[styles.segmentText, on && styles.segmentTextOn]} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Chip({ label, active, onPress }: { label: string; active?: boolean; onPress?: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!active }}
      style={[styles.chip, active && styles.chipOn]}
    >
      <Text style={[styles.chipText, active && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

// ── Feedback ────────────────────────────────────────────────────────────────

type NoticeTone = 'error' | 'info' | 'success' | 'warning';
const NOTICE: Record<NoticeTone, { bg: string; border: string; fg: string }> = {
  error: { bg: colors.primarySoft, border: colors.primaryBorder, fg: colors.primaryDark },
  info: { bg: colors.infoSoft, border: '#E7EAF0', fg: colors.info },
  success: { bg: colors.successSoft, border: colors.successBorder, fg: colors.success },
  warning: { bg: colors.warningSoft, border: colors.warningBorder, fg: colors.warning },
};

export function Notice({
  message,
  tone = 'error',
  onRetry,
  style,
}: {
  message: string;
  tone?: NoticeTone;
  onRetry?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  if (!message) return null;
  const t = NOTICE[tone];
  return (
    <View
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
      style={[styles.notice, { backgroundColor: t.bg, borderColor: t.border }, style]}
    >
      <Text style={[styles.noticeText, { color: t.fg }]}>{message}</Text>
      {onRetry ? (
        <Text style={[styles.noticeRetry, { color: t.fg }]} onPress={onRetry} accessibilityRole="button">
          Retry
        </Text>
      ) : null}
    </View>
  );
}

export function FullScreenLoader({ label }: { label?: string }) {
  return (
    <View style={styles.center}>
      <View style={{ width: '100%', alignItems: 'center', paddingHorizontal: space.xl, marginBottom: space.xl }}>
        <PartnerLockup maxWidth={320} />
      </View>
      <ActivityIndicator size="large" color={colors.primary} />
      {label ? <Text style={[type.small, { marginTop: space.md }]}>{label}</Text> : null}
    </View>
  );
}

export function EmptyState({ title, message, action }: { title: string; message?: string; action?: React.ReactNode }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {message ? <Text style={styles.emptyMsg}>{message}</Text> : null}
      {action ? <View style={{ marginTop: space.md, alignSelf: 'stretch' }}>{action}</View> : null}
    </View>
  );
}

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'brand' }) {
  const map = {
    neutral: { bg: '#F1F2F5', fg: '#6F7785' },
    success: { bg: colors.successSoft, fg: colors.success },
    warning: { bg: colors.warningSoft, fg: colors.warning },
    danger: { bg: colors.primarySoft, fg: colors.danger },
    info: { bg: colors.infoSoft, fg: colors.info },
    brand: { bg: colors.primarySoft, fg: colors.primary },
  }[tone];
  return (
    <View style={[styles.badge, { backgroundColor: map.bg }]}>
      <Text style={[styles.badgeText, { color: map.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function Avatar({ name, photoUrl, size = 48 }: { name: string; photoUrl?: string; size?: number }) {
  if (photoUrl) {
    return <Image source={{ uri: photoUrl }} style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: colors.border }} />;
  }
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size * 0.3 }]}>
      <Text style={[styles.avatarText, { fontSize: size * 0.36 }]}>{initials(name)}</Text>
    </View>
  );
}

// ── Sheet (bottom modal) ────────────────────────────────────────────────────

export function Sheet({
  visible,
  onClose,
  title,
  children,
  dismissible = true,
  fullScreen = false,
  centeredTitle = false,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  dismissible?: boolean;
  /** A whole page (long forms such as registering a vehicle) instead of a bottom sheet or a dialog. */
  fullScreen?: boolean;
  /** A slim heading with the title in the middle over a short red bar, and a small round close button. */
  centeredTitle?: boolean;
}) {
  // Edge-to-edge Android does not resize the window for the keyboard, so the sheet is lifted by the keyboard height
  // (reported above the navigation bar, which the sheet's bottom safe-area padding already clears). The sheet and its
  // scroll body may shrink, so the focused field and the actions stay reachable by scrolling. iOS keeps KeyboardAvoidingView.
  // Wide screens (tablet, desktop browser) get a centred dialog; phones a bottom sheet — as in the reference.
  const width = useWindowWidth();
  const dialog = width >= breakpoints.wide;
  const header = (
    <View style={[styles.sheetHeader, centeredTitle && styles.slimHeader]}>
      <Text style={[styles.sheetTitle, centeredTitle && styles.slimTitle]} numberOfLines={2} accessibilityRole="header">
        {title}
      </Text>
      {centeredTitle ? <View style={styles.slimBar} /> : null}
      {dismissible ? (
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} style={[styles.sheetClose, centeredTitle && styles.slimClose]}>
          <Ionicons name="close" size={centeredTitle ? 15 : 18} color={centeredTitle ? colors.primary : '#8B919C'} />
        </Pressable>
      ) : null}
    </View>
  );
  if (fullScreen) {
    return (
      <Modal supportedOrientations={['portrait', 'landscape']} visible={visible} animationType="slide" statusBarTranslucent onRequestClose={dismissible ? onClose : () => undefined}>
        <SafeAreaView edges={['top', 'bottom']} style={styles.fullPage}>
          <KeyboardAvoid keyboardOnly>
            {header}
            <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.sheetBody, styles.fullPageBody]}>
              {children}
            </ScrollView>
          </KeyboardAvoid>
        </SafeAreaView>
      </Modal>
    );
  }
  return (
    <Modal supportedOrientations={['portrait', 'landscape']} visible={visible} transparent animationType={dialog ? 'fade' : 'slide'} statusBarTranslucent onRequestClose={dismissible ? onClose : () => undefined}>
      <KeyboardAvoid style={styles.sheetBackdrop} innerStyle={dialog ? styles.dialogBackdrop : undefined} keyboardOnly={!dialog}>
        <Pressable style={StyleSheet.absoluteFill} onPress={dismissible ? onClose : undefined} accessibilityLabel="Close" />
        {!dialog ? <View style={{ flex: 1 }} pointerEvents="none" /> : null}
        <View style={[styles.sheetShrink, dialog ? styles.dialogWrap : styles.sheetCap]}>
          <SafeAreaView edges={dialog ? [] : ['bottom']} style={[styles.sheet, styles.sheetShrink, dialog && styles.dialog]}>
            {!dialog ? <View style={styles.sheetHandle} /> : null}
            {header}
            <ScrollView style={styles.sheetShrink} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.sheetBody, centeredTitle && styles.slimBody]}>
              {children}
            </ScrollView>
          </SafeAreaView>
        </View>
      </KeyboardAvoid>
    </Modal>
  );
}

// ── Partner (NESAM Partner design) building blocks ─────────────────────────

/** A number with a caption, for the stat strip at the top of a screen. */
export function Stat({ value, label, tone, onPress }: { value: string; label: string; tone?: 'accent' | 'good'; onPress?: () => void }) {
  const color = tone === 'accent' ? colors.primary : tone === 'good' ? colors.success : colors.ink;
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={`${label}: ${value}`} style={styles.stat}>
      <Text style={[styles.statValue, { color }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={styles.statLabel} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Horizontally scrolling pill tabs with optional counts. */
export function PillTabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; count?: number; hot?: boolean }[]; value: T; onChange: (id: T) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pillRow} accessibilityRole="tablist">
      {tabs.map((t) => {
        const on = t.id === value;
        return (
          <Pressable key={t.id} onPress={() => onChange(t.id)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[styles.pill, on && styles.pillOn]}>
            <Text style={[styles.pillText, on && { color: colors.white }]}>{t.label}</Text>
            {t.count ? (
              <View style={[styles.pillCount, t.hot && !on && { backgroundColor: colors.primary }, on && { backgroundColor: 'rgba(255,255,255,0.22)' }]}>
                <Text style={[styles.pillCountText, (t.hot || on) && { color: colors.white }]}>{t.count}</Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** Route with a pickup and a drop, as in the NESAM Driver app. */
export function RouteStack({ pickup, drop }: { pickup: string; drop: string }) {
  const name = (a: string) => a.split(',')[0]?.trim() || a || '—';
  const detail = (a: string) => {
    const i = a.indexOf(',');
    return i > 0 ? a.slice(i + 1).trim() : '';
  };
  return (
    <View style={styles.route}>
      <View style={styles.routeStop}>
        <View style={[styles.routeDot, { borderRadius: 6 }]} />
        <View style={{ flex: 1 }}>
          <Text style={styles.routeName} numberOfLines={1}>
            {name(pickup)}
          </Text>
          {detail(pickup) ? (
            <Text style={type.tiny} numberOfLines={1}>
              {detail(pickup)}
            </Text>
          ) : null}
        </View>
      </View>
      <View style={styles.routeLine} />
      <View style={styles.routeStop}>
        <View style={[styles.routeDot, { borderColor: colors.primary, borderRadius: 3 }]} />
        <View style={{ flex: 1 }}>
          <Text style={styles.routeName} numberOfLines={1}>
            {name(drop)}
          </Text>
          {detail(drop) ? (
            <Text style={type.tiny} numberOfLines={1}>
              {detail(drop)}
            </Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}

/** A tappable row with an icon tile, used for account menus. */
export function MenuRow({ icon, label, value, onPress, danger }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; value?: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.menuRow, pressed && { backgroundColor: colors.bg }]}>
      <View style={[styles.menuIcon, danger && { backgroundColor: colors.primarySoft }]}>
        <Ionicons name={icon} size={20} color={danger ? colors.danger : '#424B5A'} />
      </View>
      <Text style={[styles.menuLabel, danger && { color: colors.danger }]} numberOfLines={1}>
        {label}
      </Text>
      {value ? (
        <Text style={type.small} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      <Ionicons name="chevron-forward" size={18} color={colors.faint} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  padded: { padding: space.lg },
  footer: {
    padding: space.lg,
    backgroundColor: colors.card,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  footerFlush: {
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: '#E7E9EE',
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    marginBottom: space.md,
  },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.sm, marginTop: space.sm },
  sectionTitle: { fontSize: 12, fontWeight: '700', color: colors.muted, letterSpacing: 0.6, textTransform: 'uppercase' },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, gap: space.md },
  rowLabel: { flex: 1, fontSize: 13, color: colors.muted },
  rowValue: { flexShrink: 1, fontSize: 13, color: colors.ink, fontWeight: '600', textAlign: 'right' },
  bold: { fontWeight: '800', color: colors.ink, fontSize: 15 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginVertical: space.sm },
  btn: {
    minHeight: 48,
    paddingHorizontal: space.lg,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  btnSmall: { minHeight: 36, paddingHorizontal: space.md, borderRadius: radius.sm },
  btnDisabled: { opacity: 0.5 },
  btnPressed: { opacity: 0.85 },
  btnText: { flexShrink: 1, textAlign: 'center', fontSize: 14, fontWeight: '600', fontFamily },
  btnTextSmall: { fontSize: 13 },
  link: { color: colors.primary, fontWeight: '700', fontSize: 13 },
  fieldLabel: { fontSize: 12, fontWeight: '500', color: '#6F7785', marginBottom: 7, fontFamily },
  fieldLabelMiddle: { textAlign: 'center', fontWeight: '600', color: colors.ink },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: '#E7EAF0',
    borderRadius: 10,
    paddingHorizontal: space.md,
    minHeight: 48,
  },
  // As tall as a boxed picker, so the two line up side by side.
  inputWrapBoxed: { minHeight: 54 },
  inputBoxed: { alignSelf: 'stretch', paddingTop: 21, paddingBottom: 5 },
  boxedLabelSlot: { position: 'absolute', top: 6, left: space.md, right: space.md },
  boxedLabel: { fontSize: 10.5, lineHeight: 15, fontWeight: '600', color: colors.ink, fontFamily },
  boxedMiddle: { textAlign: 'center' },
  inputError: { borderColor: colors.primary },
  inputDisabled: { backgroundColor: '#F6F7F9' },
  prefix: { color: colors.primary, fontWeight: '800', marginRight: space.sm, fontSize: 15 },
  input: { flex: 1, minWidth: 0, fontSize: 14, color: '#424B5A', paddingVertical: 11, fontFamily },
  errorText: { color: colors.primaryDark, fontSize: 12, marginTop: 4 },
  hint: { color: colors.muted, fontSize: 12, marginTop: 4 },
  segment: { flexDirection: 'row', backgroundColor: '#F1F2F5', borderRadius: 10, padding: 3 },
  segmentItem: { flex: 1, paddingVertical: 9, alignItems: 'center', borderRadius: radius.sm },
  segmentOn: { backgroundColor: colors.card, elevation: 1 },
  segmentText: { fontSize: 13, fontWeight: '700', color: colors.muted },
  segmentTextOn: { color: colors.ink },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: '#F6F7F9',
    borderWidth: 1,
    borderColor: '#F6F7F9',
    marginRight: space.sm,
    marginBottom: space.sm,
  },
  chipOn: { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
  chipText: { fontSize: 13, fontWeight: '600', color: colors.text },
  chipTextOn: { color: colors.primary, fontWeight: '800' },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    padding: 13,
    marginBottom: space.md,
    gap: space.sm,
  },
  noticeText: { flex: 1, fontSize: 12.5, fontWeight: '500', lineHeight: 19, fontFamily },
  noticeRetry: { fontSize: 13, fontWeight: '800', textDecorationLine: 'underline' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg, padding: space.xl },
  empty: {
    alignItems: 'center',
    padding: space.xl,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  emptyTitle: { ...type.h3, textAlign: 'center' },
  emptyMsg: { ...type.small, textAlign: 'center', marginTop: 4 },
  badge: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 7, alignSelf: 'flex-start' },
  badgeText: { fontSize: 11.5, fontWeight: '700' },
  avatar: { backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.primary, fontWeight: '800' },
  // The page behind is dimmed and (on the web) blurred; native has no backdrop blur without an extra module.
  sheetBackdrop: { flex: 1, backgroundColor: colors.overlay, paddingTop: 24, ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(5px)', WebkitBackdropFilter: 'blur(5px)' } as object) : null) },
  // A phone sheet never opens full-screen: the page stays visible above it.
  sheetCap: { maxHeight: '86%' },
  dialogBackdrop: { alignItems: 'center', justifyContent: 'center', padding: 25 },
  dialogWrap: { width: '100%', maxWidth: 570, maxHeight: '90%', alignItems: 'stretch' },
  sheetShrink: { flexShrink: 1 },
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  dialog: { borderRadius: radius.xl, maxHeight: '100%', shadowColor: '#424B5A', shadowOpacity: 0.16, shadowRadius: 40, shadowOffset: { width: 0, height: 25 }, elevation: 12 },
  sheetHandle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginTop: space.sm },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 17, paddingHorizontal: 22, gap: space.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  sheetTitle: { flex: 1, fontSize: 18, fontWeight: '600', color: colors.ink, letterSpacing: -0.35, fontFamily },
  sheetClose: { width: 32, height: 32, borderRadius: 9, backgroundColor: '#F6F7F9', alignItems: 'center', justifyContent: 'center' },
  sheetBody: { paddingHorizontal: 22, paddingTop: 20, paddingBottom: 24 },
  // The centred heading: equal room on both sides, so the title is in the true middle beside the close button.
  slimHeader: { flexDirection: 'column', justifyContent: 'center', gap: 4, paddingTop: 7, paddingBottom: 7, paddingHorizontal: 46 },
  slimTitle: { flex: 0, textAlign: 'center', fontSize: 14, fontWeight: '700', letterSpacing: -0.1 },
  slimBar: { width: 26, height: 3, borderRadius: 2, backgroundColor: colors.primary },
  slimClose: { position: 'absolute', right: 14, top: '50%', marginTop: -13, width: 26, height: 26, borderRadius: 13, backgroundColor: '#FFEDEF' },
  slimBody: { paddingTop: 12, paddingBottom: 16 },
  fullPage: { flex: 1, backgroundColor: colors.white },
  fullPageBody: { width: '100%', maxWidth: 720, alignSelf: 'center', flexGrow: 1 },
  stat: { flexGrow: 1, flexBasis: '46%', backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, paddingVertical: 12, paddingHorizontal: 14 },
  statValue: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3 },
  statLabel: { fontSize: 12, color: colors.muted, marginTop: 2 },
  pillRow: { gap: 8, paddingHorizontal: space.lg, paddingVertical: space.sm },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 40, paddingHorizontal: 15, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  pillOn: { backgroundColor: '#171B24', borderColor: '#171B24' },
  pillText: { fontSize: 13, fontWeight: '600', color: '#6F7785' },
  pillCount: { minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: '#F1F2F5', alignItems: 'center', justifyContent: 'center' },
  pillCountText: { fontSize: 11, fontWeight: '700', color: '#6F7785' },
  route: { marginVertical: space.sm, paddingLeft: 4 },
  routeStop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  routeDot: { width: 12, height: 12, borderWidth: 2, borderColor: '#6F7785', backgroundColor: colors.card, marginTop: 4 },
  routeLine: { width: 0, height: 14, marginLeft: 5, borderLeftWidth: 1, borderLeftColor: '#D8DFE9', borderStyle: 'dashed' },
  routeName: { fontSize: 15, fontWeight: '600', color: colors.ink },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, minHeight: 58, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  menuIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  menuLabel: { flex: 1, fontSize: 15, fontWeight: '500', color: colors.ink },
});
