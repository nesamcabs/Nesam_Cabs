// The reference's building blocks (panel, badge, buttons, pills, fields, rows, notes, empty states, route stack, metric
// cards, ledger rows, switch). Values follow docs/Nesam_Driver.html; on the web every pressable also gets a hover state.
import React from 'react';
import { ActivityIndicator, Platform, Pressable, PressableStateCallbackType, ScrollView, StyleProp, StyleSheet, TextInputProps, TextStyle, View, ViewStyle } from 'react-native';
import { Text, TextInput } from './Text';
import { nx, nxRadius, nxShadow } from '../../theme/nx';
import { NxIcon, NxIconName } from './Icon';
import { NxStrip } from './NxStrip';

/** Pressable state including the web-only `hovered` flag that react-native-web reports. */
export const isHovered = (s: PressableStateCallbackType) => Platform.OS === 'web' && !!(s as PressableStateCallbackType & { hovered?: boolean }).hovered;

// ── Text ────────────────────────────────────────────────────────────────────

export const nxText = StyleSheet.create({
  heading: { fontSize: 18, fontWeight: '700', letterSpacing: -0.4, lineHeight: 25, color: nx.tripInk },
  routeTitle: { fontSize: 23, fontWeight: '700', letterSpacing: -0.65, lineHeight: 30, color: nx.tripInk },
  copy: { fontSize: 12.5, lineHeight: 21, color: nx.tripMuted },
  note: { fontSize: 11.5, lineHeight: 19, color: nx.tripMuted, marginTop: 12 },
  small: { fontSize: 11.5, lineHeight: 17, color: nx.muted },
  eyebrow: { fontSize: 10, fontWeight: '700', letterSpacing: 1.3, color: nx.muted, textTransform: 'uppercase' },
  section: { fontSize: 16, fontWeight: '700', letterSpacing: -0.3, color: nx.ink },
  amount: { fontSize: 20, fontWeight: '700', letterSpacing: -0.5, color: nx.ink },
});

// ── Panel ───────────────────────────────────────────────────────────────────

/**
 * True inside a card. Badges, label rows and routes there are drawn as ticket pieces; popups have no panel, so theirs (the
 * duty popups among them) stay as they are.
 */
const InPanel = React.createContext(false);

export function NxPanel({ children, style, accent, plain }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; accent?: boolean; /** The quiet card without the strip (empty states). */ plain?: boolean }) {
  if (plain) return <View style={[styles.panelPlain, accent && styles.panelAccent, style]}>{children}</View>;
  return (
    <View style={[styles.panel, style]}>
      {/* The red-to-blue strip along the top, clipped to the card's rounded corners. An accented card has a deeper one. */}
      <View style={styles.panelTop} pointerEvents="none"><NxStrip height={accent ? 4 : 3} /></View>
      <InPanel.Provider value>{children}</InPanel.Provider>
    </View>
  );
}

// ── Plain sheet ─────────────────────────────────────────────────────────────

/** True inside a plain sheet (the vendor app's page look): the heading is red text and rows are split by thin lines. */
const InSheet = React.createContext(false);

/** A white card with a red heading, text and thin lines: no top strip and no boxed rows. */
export function NxSheet({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.sheet, style]}>
      <InSheet.Provider value>
        <InPanel.Provider value={false}>{children}</InPanel.Provider>
      </InSheet.Provider>
    </View>
  );
}

/** The small red label pill that names a card or a menu. */
export function NxEyebrow({ children }: { children: string }) {
  return (
    <View style={styles.eyebrowTag}>
      <View style={styles.eyebrowDot} />
      <Text style={styles.eyebrowText} accessibilityRole="header">{children}</Text>
    </View>
  );
}

// ── Badge ───────────────────────────────────────────────────────────────────

export type NxTone = 'green' | 'red' | 'amber' | 'neutral';
const BADGE: Record<NxTone, { bg: string; fg: string }> = {
  green: { bg: nx.greenSoft, fg: nx.green },
  red: { bg: nx.redSoft, fg: nx.red },
  amber: { bg: nx.amberSoft, fg: nx.amber },
  neutral: { bg: nx.page, fg: nx.muted },
};

const TAG_LINE: Record<NxTone, string> = { green: '#BFE9D0', red: '#FAD0D7', amber: '#F4DB9B', neutral: '#DDE2E8' };

export function NxBadge({ label, tone = 'neutral', icon, style }: { label: string; tone?: NxTone; icon?: NxIconName; style?: StyleProp<ViewStyle> }) {
  const t = BADGE[tone];
  const boxed = React.useContext(InPanel);
  return (
    <View style={[styles.badge, { backgroundColor: t.bg }, boxed && [styles.badgeBoxed, { borderColor: TAG_LINE[tone] }], style]}>
      {icon ? <NxIcon name={icon} size={12} color={t.fg} /> : boxed ? <View style={[styles.badgeDot, { backgroundColor: t.fg }]} /> : null}
      <Text style={[styles.badgeText, { color: t.fg }]} numberOfLines={2}>
        {label}
      </Text>
    </View>
  );
}

// ── Buttons ─────────────────────────────────────────────────────────────────

export type NxButtonVariant = 'primary' | 'secondary' | 'soft' | 'ghost' | 'dark';

const BUTTON: Record<NxButtonVariant, { bg: string; hover: string; fg: string; border: string }> = {
  primary: { bg: nx.tripRed, hover: nx.redDark, fg: nx.white, border: nx.tripRed },
  secondary: { bg: nx.white, hover: nx.page, fg: nx.ink, border: nx.line },
  soft: { bg: nx.redSoft, hover: nx.redFill, fg: nx.red, border: nx.redSoft },
  ghost: { bg: 'transparent', hover: nx.page, fg: nx.red, border: 'transparent' },
  dark: { bg: nx.ink, hover: '#2A2F3B', fg: nx.white, border: nx.ink },
};

export function NxButton({
  title,
  onPress,
  variant = 'primary',
  icon,
  trailingIcon,
  loading,
  disabled,
  style,
  compact,
  large,
  accessibilityLabel,
}: {
  title: string;
  onPress: () => void;
  variant?: NxButtonVariant;
  icon?: NxIconName;
  trailingIcon?: NxIconName;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
  /** Bigger lettering and icon. */
  large?: boolean;
  accessibilityLabel?: string;
}) {
  const inactive = disabled || loading;
  const v = BUTTON[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      onPress={inactive ? undefined : onPress}
      style={(s) => [
        styles.button,
        compact && styles.buttonCompact,
        { backgroundColor: !inactive && isHovered(s) ? v.hover : v.bg, borderColor: variant === 'primary' && !inactive && isHovered(s) ? v.hover : v.border },
        inactive && { opacity: 0.48 },
        s.pressed && !inactive && { opacity: 0.88, transform: [{ translateY: 1 }] },
        style,
      ]}
    >
      {loading ? <ActivityIndicator size="small" color={v.fg} /> : icon ? <NxIcon name={icon} size={large ? 20 : 17} color={v.fg} /> : null}
      <Text style={[styles.buttonText, compact && { fontSize: 11.5 }, large && { fontSize: 15 }, { color: v.fg }]} numberOfLines={1}>
        {title}
      </Text>
      {trailingIcon && !loading ? <NxIcon name={trailingIcon} size={17} color={v.fg} /> : null}
    </Pressable>
  );
}

/** The reference's "text-button": red, bold, no chrome. */
export function NxTextButton({ title, onPress, icon, trailingIcon, color = nx.red, disabled }: { title: string; onPress: () => void; icon?: NxIconName; trailingIcon?: NxIconName; color?: string; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!disabled }}
      onPress={disabled ? undefined : onPress}
      hitSlop={8}
      style={(s) => [styles.textButton, disabled && { opacity: 0.5 }, isHovered(s) && { opacity: 0.75 }]}
    >
      {icon ? <NxIcon name={icon} size={14} color={color} /> : null}
      <Text style={[styles.textButtonText, { color }]}>{title}</Text>
      {trailingIcon ? <NxIcon name={trailingIcon} size={14} color={color} /> : null}
    </Pressable>
  );
}

/** "‹ My Trips" style back link at the top of a page (the reference's `.trip-back`). */
export function NxBackLink({ label, onPress, small }: { label: string; onPress: () => void; /** The shorter pill that shares a toolbar row. */ small?: boolean }) {
  return (
    <Pressable onPress={onPress} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Back to ${label}`} style={(s) => [styles.back, isHovered(s) && { opacity: 0.7 }, small && styles.backSmall]}>
      <NxIcon name="back" size={small ? 13 : 15} color={nx.red} />
      <Text style={[styles.backText, small && styles.backTextSmall]}>{label}</Text>
    </Pressable>
  );
}

/** Square icon button with a hairline border (top-bar bell / help). */
export function NxIconButton({ icon, onPress, label, color = nx.ink, dot, size = 42 }: { icon: NxIconName; onPress: () => void; label: string; color?: string; dot?: boolean; size?: number }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={(s) => [styles.iconButton, { width: size, height: size }, isHovered(s) && { backgroundColor: nx.page }, s.pressed && { opacity: 0.8 }]}
    >
      <NxIcon name={icon} size={20} color={color} />
      {dot ? <View style={styles.iconDot} /> : null}
    </Pressable>
  );
}

// ── Switch ──────────────────────────────────────────────────────────────────

/** The reference's 47×27 switch (green when on). */
export function NxSwitch({ value, onChange, label, disabled }: { value: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <Pressable
      onPress={disabled ? undefined : () => onChange(!value)}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      hitSlop={6}
      style={[styles.switch, { backgroundColor: value ? nx.green : '#9EA3AD', alignItems: value ? 'flex-end' : 'flex-start' }, disabled && { opacity: 0.5 }]}
    >
      <View style={styles.switchKnob} />
    </Pressable>
  );
}

// ── Pill tabs ───────────────────────────────────────────────────────────────

/**
 * `scroll` keeps every pill on one line in a horizontally scrolling row instead of wrapping.
 * `fill` splits the row into equal-width tabs that always fit the screen (phones), up to a comfortable width on desktop.
 */
export function NxPills<T extends string>({ options, value, onChange, label, scroll = false, fill = false, style }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string; scroll?: boolean; fill?: boolean; style?: StyleProp<ViewStyle> }) {
  const pills = options.map((o) => {
    const on = o.value === value;
    return (
      <Pressable
        key={o.value}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        onPress={() => onChange(o.value)}
        style={(s) => [styles.pill, scroll && styles.pillNoShrink, fill && styles.pillFill, on ? styles.pillOn : isHovered(s) && { backgroundColor: nx.page }]}
      >
        <Text style={[styles.pillText, fill && styles.pillTextFill, on && { color: nx.white }]} numberOfLines={1} adjustsFontSizeToFit={fill} minimumFontScale={0.8}>
          {o.label}
        </Text>
      </Pressable>
    );
  });
  if (fill) {
    return (
      <View style={[styles.pills, styles.pillsFill, style]} accessibilityRole="tablist" accessibilityLabel={label}>
        {pills}
      </View>
    );
  }
  if (scroll) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={[styles.pillsScroll, style]}
        contentContainerStyle={styles.pillsRow}
        keyboardShouldPersistTaps="handled"
        accessibilityRole="tablist"
        accessibilityLabel={label}
      >
        {pills}
      </ScrollView>
    );
  }
  return (
    <View style={[styles.pills, style]} accessibilityRole="tablist" accessibilityLabel={label}>
      {pills}
    </View>
  );
}

/** A compact select-like button (the reference's date filter). */
export function NxSelectButton({ label, onPress, disabled, icon = 'calendar', accessibilityLabel }: { label: string; onPress: () => void; disabled?: boolean; icon?: NxIconName; accessibilityLabel?: string }) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      style={(s) => [styles.select, disabled && { opacity: 0.5 }, isHovered(s) && !disabled && { backgroundColor: nx.page }]}
    >
      <NxIcon name={icon} size={13} color={nx.muted} />
      <Text style={styles.selectText} numberOfLines={1}>
        {label}
      </Text>
      <NxIcon name="chevron" size={12} color={nx.muted} />
    </Pressable>
  );
}

// ── Fields ──────────────────────────────────────────────────────────────────

/** Labelled text field in the reference's dialog/form style (1px #D8DFE9 border, 10px radius, 46px high). */
export function NxField({ label, hint, suffix, style, compact, ...input }: TextInputProps & { label: string; hint?: string; suffix?: string; /** A shorter field for a small dialog. */ compact?: boolean }) {
  return (
    <View style={[{ marginTop: compact ? 10 : 16 }, style as StyleProp<ViewStyle>]}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={[styles.fieldWrap, compact && styles.fieldWrapCompact, input.multiline && { alignItems: 'flex-start', minHeight: 96 }]}>
        <TextInput placeholderTextColor="#8A909B" accessibilityLabel={label} style={[styles.fieldInput, compact && styles.fieldInputCompact, input.multiline && { minHeight: 80, textAlignVertical: 'top' }]} {...input} />
        {suffix ? <Text style={styles.fieldSuffix}>{suffix}</Text> : null}
      </View>
      {hint ? <Text style={[nxText.small, { marginTop: 6 }]}>{hint}</Text> : null}
    </View>
  );
}

export function NxFormError({ message }: { message: string }) {
  if (!message) return null;
  return (
    <View accessibilityRole="alert" style={styles.formErrorBox}>
      <Text style={styles.formError}>{message}</Text>
    </View>
  );
}

// ── Rows & notes ────────────────────────────────────────────────────────────

/** Label / value line (the reference's `detail-line` / `nx-row`). */
export function NxRow({ label, value, strong, valueStyle, last }: { label: string; value: React.ReactNode; strong?: boolean; valueStyle?: StyleProp<TextStyle>; last?: boolean }) {
  const boxed = React.useContext(InPanel);
  return (
    <View style={[styles.row, last && { borderBottomWidth: 0 }, boxed && styles.rowBoxed]}>
      <Text style={styles.rowLabel} numberOfLines={3}>
        {label}
      </Text>
      <Text style={[styles.rowValue, strong && { fontSize: 15 }, valueStyle]} numberOfLines={3}>
        {value}
      </Text>
    </View>
  );
}

/** Grey / amber / red note with an info icon (the reference's `info-note`). */
export function NxInfo({ children, tone = 'neutral', style, icon = 'info' }: { children: React.ReactNode; tone?: 'neutral' | 'amber' | 'red' | 'green'; style?: StyleProp<ViewStyle>; icon?: NxIconName }) {
  const bg = tone === 'amber' ? nx.amberSoft : tone === 'red' ? nx.redSoft : tone === 'green' ? nx.greenSoft : nx.page;
  const fg = tone === 'amber' ? nx.amber : tone === 'red' ? nx.red : tone === 'green' ? nx.green : nx.muted;
  const warn = tone === 'red' || tone === 'amber';
  return (
    <View style={[styles.info, warn && styles.infoWarn, { backgroundColor: bg }, style]} accessibilityRole={warn ? 'alert' : undefined}>
      <NxIcon name={icon} size={warn ? 18 : 15} color={tone === 'neutral' ? '#828B98' : fg} />
      <Text style={[styles.infoText, warn && styles.infoTextWarn, { color: fg }]}>{children}</Text>
    </View>
  );
}

/** A quiet line under a list (the reference's `list-note`). */
export function NxNote({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.note, style]}>
      <NxIcon name="info" size={13} color={nx.muted} />
      <Text style={styles.noteText}>{children}</Text>
    </View>
  );
}

/** Status strip (green "Customer on board" / amber "Under review"). */
export function NxStatusLine({ children, tone = 'green', icon = 'check' }: { children: React.ReactNode; tone?: 'green' | 'amber'; icon?: NxIconName }) {
  const green = tone === 'green';
  return (
    <View style={[styles.statusLine, { backgroundColor: green ? nx.greenSoft : nx.amberSoft, borderColor: green ? '#BFE9D0' : '#F4DB9B', borderLeftColor: green ? nx.green : nx.amber }]}>
      <NxIcon name={icon} size={15} color={green ? nx.green : nx.amber} />
      <Text style={[styles.statusText, { color: green ? nx.green : nx.amber }]}>{children}</Text>
    </View>
  );
}

/** Rounded square holding an icon. */
export function NxIconTile({ icon, tone = 'neutral', size = 38 }: { icon: NxIconName; tone?: 'neutral' | 'red' | 'green'; size?: number }) {
  const bg = tone === 'red' ? nx.redSoft : tone === 'green' ? nx.greenSoft : '#E8EFFF';
  const fg = tone === 'red' ? nx.red : tone === 'green' ? nx.green : '#2F5BD3';
  return (
    <View style={[styles.tile, { width: size, height: size, borderRadius: Math.round(size * 0.3), backgroundColor: bg }]}>
      <NxIcon name={icon} size={Math.round(size * 0.47)} color={fg} />
    </View>
  );
}

export function NxEmpty({ icon, title, message, action }: { icon: NxIconName; title: string; message?: string; action?: React.ReactNode }) {
  return (
    <NxPanel plain style={styles.empty}>
      <View style={styles.emptyIcon}>
        <NxIcon name={icon} size={25} color={nx.faint} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      {message ? <Text style={styles.emptyText}>{message}</Text> : null}
      {action ? <View style={styles.emptyAction}>{action}</View> : null}
    </NxPanel>
  );
}

const Mark = () => (
  <View style={styles.mark}><View style={styles.markTop} /><View style={styles.markEnd} /></View>
);

export function NxSectionHeading({ title, caption, right, badge, style }: { title: string; caption?: string; right?: React.ReactNode; badge?: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.sectionHead, style]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={styles.sectionTitleRow}>
          <Mark />
          <Text style={nxText.section} accessibilityRole="header">
            {title}
          </Text>
          {badge}
        </View>
        {caption ? <Text style={[nxText.small, { marginTop: 3 }]}>{caption}</Text> : null}
      </View>
      {right}
    </View>
  );
}

/** Card heading (title + caption on the left, a badge or icon on the right). */
export function NxCardHeading({ title, caption, right }: { title: string; caption?: string; right?: React.ReactNode }) {
  const sheet = React.useContext(InSheet);
  if (sheet) {
    return (
      <View style={styles.sheetHead}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.sheetTitle} accessibilityRole="header">{title}</Text>
          {caption ? <Text style={styles.sheetCaption}>{caption}</Text> : null}
        </View>
        {right}
      </View>
    );
  }
  return (
    <View style={styles.cardHead}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={styles.sectionTitleRow}>
          <Mark />
          <Text style={styles.cardTitle} accessibilityRole="header">
            {title}
          </Text>
        </View>
        {caption ? <Text style={[nxText.small, { marginTop: 4 }]}>{caption}</Text> : null}
      </View>
      {right}
    </View>
  );
}

// ── Metric card & ledger row ────────────────────────────────────────────────

export function NxMetric({ label, value, foot, icon, onPress, accent, small }: { label: string; value: string; foot: string; icon: NxIconName; onPress?: () => void; accent?: boolean; small?: boolean }) {
  return (
    <Pressable
      style={(s) => [styles.metric, onPress && isHovered(s) && styles.metricHover]}
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${label}: ${value}. ${foot}`}
    >
      <View style={styles.metricStrip} pointerEvents="none"><NxStrip /></View>
      <View style={styles.metricTop}>
        <Text style={styles.metricLabel} numberOfLines={2}>
          {label}
        </Text>
        <View style={styles.metricTile}><NxIcon name={icon} size={14} color="#2F5BD3" /></View>
      </View>
      <Text style={[styles.metricValue, accent && { color: nx.red }, small && { fontSize: 16, letterSpacing: -0.3 }]} numberOfLines={2} adjustsFontSizeToFit>
        {value}
      </Text>
      <View style={styles.metricFootRow}>
        <Text style={styles.metricFoot} numberOfLines={2}>
          {foot}
        </Text>
        {onPress ? <NxIcon name="chevron" size={11} color="#838894" /> : null}
      </View>
    </Pressable>
  );
}

/** Icon tile + title / caption + right-aligned value (the reference's `ledger-item`). */
export function NxListItem({
  icon,
  title,
  caption,
  value,
  valueCaption,
  valueColor = nx.green,
  right,
  onPress,
  tone,
  last,
  strike,
}: {
  icon: NxIconName;
  title: string;
  caption?: string;
  value?: string;
  valueCaption?: string;
  valueColor?: string;
  right?: React.ReactNode;
  onPress?: () => void;
  tone?: 'neutral' | 'red' | 'green';
  last?: boolean;
  strike?: boolean;
}) {
  const sheet = React.useContext(InSheet);
  const body = (
    <>
      <NxIconTile icon={icon} tone={tone} size={sheet ? 32 : undefined} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.itemTitle} numberOfLines={2}>
          {title}
        </Text>
        {caption ? (
          <Text style={styles.itemCaption} numberOfLines={3}>
            {caption}
          </Text>
        ) : null}
      </View>
      {value !== undefined ? (
        <View style={{ alignItems: 'flex-end', flexShrink: 0, maxWidth: '45%' }}>
          <Text style={[styles.itemValue, { color: valueColor }, strike && { textDecorationLine: 'line-through', opacity: 0.6 }]} numberOfLines={1}>
            {value}
          </Text>
          {valueCaption ? <Text style={[styles.itemCaption, { textAlign: 'right' }]}>{valueCaption}</Text> : null}
        </View>
      ) : null}
      {right}
    </>
  );
  if (!onPress) return <View style={[styles.item, sheet && styles.itemPlain, last && (sheet ? styles.itemPlainLast : { marginBottom: 0 })]}>{body}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={(s) => [styles.item, sheet && styles.itemPlain, last && (sheet ? styles.itemPlainLast : { marginBottom: 0 }), isHovered(s) && { borderColor: '#C9D7FA', backgroundColor: '#F5F8FF' }]}>
      {body}
    </Pressable>
  );
}

// ── Route stack ─────────────────────────────────────────────────────────────

/** Pickup → drop stack with the reference's hollow/solid dots joined by a dashed line. */
export function NxRouteStack({ pickup, drop, via, compact }: { pickup: string; drop: string; /** A tour's places between pickup and drop. */ via?: string[]; compact?: boolean }) {
  const boxed = React.useContext(InPanel);
  return (
    <View style={[styles.route, compact && { paddingTop: 4 }, boxed && styles.routeBoxed]}>
      <Stop address={pickup} first />
      {(via ?? []).map((place, i) => <Stop key={`${i}-${place}`} address={place} mid />)}
      <Stop address={drop} />
    </View>
  );
}

function Stop({ address, first, mid }: { address: string; first?: boolean; mid?: boolean }) {
  const name = placeName(address);
  const detail = placeDetail(address);
  const boxed = React.useContext(InPanel);
  return (
    <View style={styles.stop}>
      <View style={styles.dotCol}>
        <View style={[styles.dot, first ? styles.dotHollow : mid ? styles.dotMid : styles.dotSolid, boxed && !mid && (first ? styles.dotStart : styles.dotEnd)]} />
        {first || mid ? <View style={[styles.dotLine, boxed && styles.dotLineBoxed]} /> : null}
      </View>
      <View style={{ flex: 1, minWidth: 0, paddingBottom: first || mid ? 14 : 0 }}>
        <Text style={styles.stopName} numberOfLines={2}>
          {name}
        </Text>
        {detail ? (
          <Text style={styles.stopDetail} numberOfLines={2}>
            {detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** A map plus code ("XF9R+JXV"): not a name anyone knows a place by. */
const PLUS_CODE = /\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}\b/gi;
const addressParts = (address: string | undefined): string[] =>
  (address ?? '').split(',').map((p) => p.replace(PLUS_CODE, '').trim()).filter(Boolean);

/** "Koyambedu Bus Terminus, Chennai, TN" → "Koyambedu Bus Terminus"; a plus code in front is skipped. */
export function placeName(address: string | undefined): string {
  return addressParts(address)[0] || (address ?? '').trim() || '—';
}

/** The parts after the name; empty when there are none. */
export function placeDetail(address: string | undefined): string {
  return addressParts(address).slice(1).join(', ');
}

const ticketShadow = Platform.select({ web: { boxShadow: '0 8px 24px rgba(22,32,51,0.07)' } as object, default: { shadowColor: '#162033', shadowOpacity: 0.07, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 1 } });

const styles = StyleSheet.create({
  sheet: { backgroundColor: nx.white, borderWidth: 1, borderColor: '#E7EAF0', borderRadius: 16, paddingHorizontal: 16, paddingVertical: 14, marginBottom: 12, minWidth: 0 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 6 },
  sheetTitle: { fontSize: 13.5, lineHeight: 20, fontWeight: '700', color: nx.red },
  sheetCaption: { fontSize: 11, lineHeight: 16, color: nx.muted },
  eyebrowTag: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1, alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 2, borderRadius: 999, borderWidth: 1, borderColor: '#FAD0D7', backgroundColor: nx.redSoft },
  eyebrowDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: nx.red },
  eyebrowText: { flexShrink: 1, fontSize: 9.5, lineHeight: 14, fontWeight: '700', letterSpacing: 0.8, color: nx.red },
  itemPlain: { gap: 10, marginBottom: 0, paddingVertical: 9, paddingHorizontal: 0, borderWidth: 0, borderBottomWidth: 1, borderRadius: 0, borderColor: '#EEF0F3', backgroundColor: 'transparent' },
  itemPlainLast: { borderBottomWidth: 0, paddingBottom: 2 },
  panel: { backgroundColor: nx.white, borderWidth: 1, borderColor: '#E4E7EC', borderRadius: nxRadius.panel, padding: 18, marginBottom: 14, ...ticketShadow },
  panelPlain: { backgroundColor: nx.white, borderWidth: 1, borderColor: nx.line, borderRadius: nxRadius.panel, padding: 20, marginBottom: 16, ...nxShadow },
  panelTop: { position: 'absolute', top: -1, left: -1, right: -1, height: 18, borderTopLeftRadius: nxRadius.panel, borderTopRightRadius: nxRadius.panel, overflow: 'hidden' },
  badgeBoxed: { borderWidth: 1, borderRadius: 7, paddingVertical: 4 },
  badgeDot: { width: 5, height: 5, borderRadius: 3 },
  mark: { width: 4, height: 17, borderRadius: 2, overflow: 'hidden' },
  markTop: { flex: 1, backgroundColor: nx.red },
  markEnd: { flex: 1, backgroundColor: '#2F5BD3' },
  rowBoxed: { paddingVertical: 9, paddingHorizontal: 11, marginBottom: 6, borderRadius: 10, borderWidth: 1, borderBottomWidth: 1, borderColor: '#E9ECF1', backgroundColor: '#FBFCFD' },
  routeBoxed: { marginTop: 12, marginBottom: 8, paddingTop: 10, paddingBottom: 10, paddingHorizontal: 11, borderRadius: 11, borderWidth: 1, borderColor: '#E9ECF1', backgroundColor: '#FBFCFD' },
  dotStart: { width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: '#D3F5E0', backgroundColor: '#16A34A' },
  dotEnd: { width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: '#FDDDE2', backgroundColor: nx.red },
  dotLineBoxed: { width: 2, borderLeftWidth: 0, borderRadius: 1, backgroundColor: '#F2B8C1' },
  panelAccent: { borderTopWidth: 2, borderTopColor: nx.red },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', borderRadius: nxRadius.badge, paddingVertical: 5, paddingHorizontal: 8, maxWidth: 220 },
  badgeText: { fontSize: 10.5, fontWeight: '700', flexShrink: 1 },
  button: { minHeight: 46, borderRadius: nxRadius.button, borderWidth: 1, paddingVertical: 12, paddingHorizontal: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9 },
  buttonCompact: { minHeight: 40, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 9, gap: 7 },
  buttonText: { fontSize: 12.5, fontWeight: '700', flexShrink: 1 },
  textButton: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
  textButtonText: { fontSize: 12, fontWeight: '700' },
  back: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 38, marginBottom: 10, paddingLeft: 11, paddingRight: 15, borderRadius: 19, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: nx.white, alignSelf: 'flex-start' },
  backText: { fontSize: 12.5, fontWeight: '700', color: nx.ink },
  // hitSlop keeps the small pill easy to tap.
  backSmall: { minHeight: 30, marginBottom: 0, gap: 4, paddingLeft: 8, paddingRight: 11, borderRadius: 15 },
  backTextSmall: { fontSize: 11 },
  iconButton: { borderRadius: 12, backgroundColor: nx.white, borderWidth: 1, borderColor: nx.line, alignItems: 'center', justifyContent: 'center' },
  iconDot: { position: 'absolute', top: 9, right: 10, width: 9, height: 9, borderRadius: 5, backgroundColor: nx.red, borderWidth: 2, borderColor: nx.white },
  switch: { width: 47, height: 27, borderRadius: 14, padding: 4, justifyContent: 'center' },
  switchKnob: { width: 19, height: 19, borderRadius: 10, backgroundColor: nx.white, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginBottom: 18, padding: 4, borderRadius: 15, backgroundColor: '#EAEEF4' },
  pillsScroll: { flexGrow: 0, marginBottom: 18, borderRadius: 15, backgroundColor: '#EAEEF4' },
  pillsRow: { flexGrow: 1, flexDirection: 'row', gap: 4, padding: 4 },
  pillNoShrink: { flexShrink: 0 },
  pillsFill: { flexWrap: 'nowrap', width: '100%', maxWidth: 520 },
  // Shared rows: a longer label gets more of the row, so none is cut short.
  pillFill: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0, paddingHorizontal: 4 },
  pillTextFill: { textAlign: 'center', fontSize: 11.5 },
  pill: { flexGrow: 1, minHeight: 38, paddingVertical: 8, paddingHorizontal: 14, borderWidth: 1, borderColor: nx.white, borderRadius: 11, backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center' },
  pillOn: { backgroundColor: nx.red, borderColor: nx.red },
  pillText: { fontSize: 12, fontWeight: '700', color: nx.ink },
  select: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, maxWidth: 160, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: nx.line, backgroundColor: nx.white },
  selectText: { fontSize: 11.5, color: '#626875', flexShrink: 1 },
  fieldLabel: { fontSize: 12, fontWeight: '600', color: nx.tripInk },
  fieldWrap: { flexDirection: 'row', alignItems: 'center', minHeight: 46, marginTop: 7, borderWidth: 1, borderColor: nx.fieldLine, borderRadius: 10, backgroundColor: nx.white, paddingHorizontal: 12 },
  fieldInput: { flex: 1, minWidth: 0, fontSize: 15, color: nx.ink, paddingVertical: 10 },
  fieldWrapCompact: { minHeight: 38, marginTop: 4, borderRadius: 9, paddingHorizontal: 10 },
  fieldInputCompact: { fontSize: 13, paddingVertical: 7 },
  fieldSuffix: { fontSize: 14, color: nx.muted, marginLeft: 8 },
  formErrorBox: { marginTop: 10, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: '#F7CDD3', backgroundColor: nx.redSoft },
  formError: { fontSize: 11.5, lineHeight: 17, fontWeight: '600', color: nx.redDark, textAlign: 'center' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 15, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: nx.line },
  rowLabel: { flex: 1, fontSize: 12, lineHeight: 18, color: nx.tripMuted },
  rowValue: { flexShrink: 1, maxWidth: '62%', fontSize: 12.5, fontWeight: '600', color: nx.tripInk, textAlign: 'right' },
  info: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 13, marginTop: 14 },
  infoText: { flex: 1, fontSize: 11.5, lineHeight: 19 },
  // Warnings (amber / red): icon on top, text centred, softer corners.
  infoWarn: { flexDirection: 'column', alignItems: 'center', gap: 5, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 16 },
  infoTextWarn: { flex: 0, alignSelf: 'stretch', textAlign: 'center', fontSize: 12.5, lineHeight: 18 },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, marginTop: 12, paddingVertical: 9, paddingHorizontal: 11, borderRadius: 11, borderWidth: 1, borderColor: '#E9ECF1', backgroundColor: '#FBFCFD' },
  noteText: { flex: 1, fontSize: 11.5, lineHeight: 19, color: nx.muted },
  statusLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderRadius: 11, borderWidth: 1, borderLeftWidth: 4, paddingVertical: 10, paddingHorizontal: 12 },
  statusText: { flex: 1, fontSize: 11.5, lineHeight: 19, fontWeight: '600' },
  tile: { alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  empty: { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 22 },
  emptyIcon: { width: 52, height: 52, borderRadius: 16, backgroundColor: nx.page, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: nx.ink, textAlign: 'center', marginBottom: 6 },
  emptyText: { fontSize: 12, lineHeight: 18, color: nx.muted, textAlign: 'center', maxWidth: 280 },
  emptyAction: { marginTop: 20, alignSelf: 'stretch', alignItems: 'center' },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 15, marginBottom: 18 },
  cardTitle: { fontSize: 16, fontWeight: '700', letterSpacing: -0.4, color: nx.ink },
  metric: { flex: 1, minWidth: 0, overflow: 'hidden', backgroundColor: nx.white, borderWidth: 1, borderColor: '#E4E7EC', borderRadius: nxRadius.metric, paddingVertical: 14, paddingHorizontal: 14, ...ticketShadow },
  metricHover: { borderColor: '#C9D7FA', transform: [{ translateY: -2 }] },
  metricStrip: { position: 'absolute', top: 0, left: 0, right: 0 },
  metricTile: { width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E8EFFF' },
  metricTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 7, marginBottom: 8 },
  metricLabel: { flex: 1, fontSize: 11.5, fontWeight: '700', color: nx.text },
  metricValue: { fontSize: 25, fontWeight: '700', letterSpacing: -0.8, color: nx.ink },
  metricFootRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 7 },
  metricFoot: { flexShrink: 1, fontSize: 11, color: '#838894' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 11, marginBottom: 7, paddingVertical: 10, paddingHorizontal: 10, borderRadius: 12, borderWidth: 1, borderColor: '#E9ECF1', backgroundColor: '#FBFCFD' },
  itemTitle: { fontSize: 12.5, fontWeight: '700', color: nx.ink },
  itemCaption: { fontSize: 11, lineHeight: 16, color: nx.muted, marginTop: 3 },
  itemValue: { fontSize: 13.5, fontWeight: '700' },
  route: { paddingTop: 18, paddingBottom: 6 },
  stop: { flexDirection: 'row', gap: 13 },
  dotCol: { width: 10, alignItems: 'center', paddingTop: 6 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  dotHollow: { borderWidth: 2, borderColor: nx.red, backgroundColor: nx.white },
  dotMid: { width: 8, height: 8, borderRadius: 4, backgroundColor: nx.white, borderWidth: 2, borderColor: '#9BA1AA' },
  dotSolid: { backgroundColor: nx.ink, borderRadius: 2, width: 8, height: 8 },
  dotLine: { flex: 1, width: 0, borderLeftWidth: 1, borderStyle: 'dashed', borderColor: '#C9CDD5', marginTop: 3 },
  stopName: { fontSize: 15.5, fontWeight: '700', letterSpacing: -0.25, color: nx.ink },
  stopDetail: { fontSize: 11.5, lineHeight: 18, color: nx.muted, marginTop: 2 },
});
