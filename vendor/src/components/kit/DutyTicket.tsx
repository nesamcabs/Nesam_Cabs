// The duty card of the Duties list, drawn as a ticket (the NESAM duty-card design):
//   ┌ NESAM strip, red to blue ─────────────────────────────────────┐
//   │ ● Theni ─────────────────────────────── [● ROUND TRIP] [TN → KL] │  the route: trip type and states,
//   │ ● Kanyakumari                               [295 km] [⌛ 2 Days] │  distance and how long it is booked for
//   │ [▦] 11:00 AM • 28 Nov 2026                  [◷ in 1 hr 15 min] │  pickup, and the time left to it
//   │ [▣] Innova Crysta SUV                        [⛽ Diesel / Petrol] │
//   │ [⌖] [Pickup location │ ~3 km]                        [➤ Map]   │  how far the pickup is, and the map
//   │ [● Driver Bata Included]  [● Toll, Parking & State Tax Extra]  │  what the payout covers
//   ├ - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -┤
//   │ [● VENDOR PAYOUT  ₹5,420]                     [✓ Accept duty]  │  or [Place bid] [✓ Accept ₹1,650]
//   └────────────────────────────────────────────────────────────────┘
// Tapping the ticket opens the duty; the buttons in its foot act on it.
import React from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Text } from './Text';
import { NesamStrip } from './NesamStrip';
import { colors } from '../../theme';

type IconName = React.ComponentProps<typeof Ionicons>['name'];
type Hover = { pressed: boolean; hovered?: boolean };

/** A button in the ticket's foot: taking the duty (green) or bidding for it (blue). */
export interface TicketAction {
  label: string;
  onPress: () => void;
  icon?: IconName;
  tone?: 'accept' | 'bid';
  /** On Accept, the payout in a white tag (a bidding duty, whose foot has no payout box). */
  amount?: string;
}

export interface DutyTicketProps {
  from: string;
  to: string;
  /** "TN → KL", "TN", or '' when the addresses do not say. */
  region?: string;
  /** "in 1 hr 15 min". */
  eta?: string;
  time: string;
  date: string;
  /** "One Way", "Round Trip" … */
  service: string;
  /** Round Trip, as booked: "8 Hours", "2 Days". */
  duration?: string;
  /** "295 km". */
  distance?: string;
  vehicle: string;
  /** "Diesel / Petrol" or "CNG". */
  fuel?: string;
  /** The pickup point, and its button (the map). */
  point: string;
  pointAction?: { label: string; onPress: () => void };
  /** How far the vendor is from the pickup ("~3 km"). */
  away?: { distance: string; accessibilityLabel: string };
  /** Offered while the distance needs the vendor's go-ahead to read their location. */
  onShowAway?: () => void;
  /** "Driver Bata Included" and "Toll, Parking & State Tax Extra". */
  included?: string;
  extras?: string;
  payout: string;
  payoutLabel: string;
  actions: TicketAction[];
  onPress?: () => void;
  accessibilityLabel?: string;
  /** Short status lines (via, opening time, bidding closed). */
  children?: React.ReactNode;
}

const TONES = {
  red: { bg: '#FFF1F3', line: '#FAD0D7', fg: '#C81E33' },
  green: { bg: '#ECFBF2', line: '#BFE9D0', fg: '#15803D' },
  blue: { bg: '#EFF4FF', line: '#C9D7FA', fg: '#2F5BD3' },
  violet: { bg: '#F5F1FF', line: '#DCD0FA', fg: '#6D3FD8' },
  amber: { bg: '#FFF8E6', line: '#F4DB9B', fg: '#A15C07' },
  grey: { bg: '#F8FAFC', line: '#DDE2E8', fg: '#475569' },
} as const;
type Tone = keyof typeof TONES;

/** Each trip type keeps one colour on every card. */
const typeTone = (service: string): Tone =>
  /round/i.test(service) ? 'green' : /airport/i.test(service) ? 'blue' : /rental|local|hour/i.test(service) ? 'violet' : /multi/i.test(service) ? 'amber' : 'red';

function Pill({ text, tone = 'grey', dot, caps, icon, tag }: { text: string; tone?: Tone; dot?: boolean; caps?: boolean; icon?: IconName; tag?: boolean }) {
  const t = TONES[tone];
  return (
    <View style={[k.pill, tag && k.pillTag, { backgroundColor: t.bg, borderColor: t.line }]}>
      {dot ? <View style={[k.pillDot, { backgroundColor: t.fg }]} /> : null}
      {icon ? <Ionicons name={icon} size={10} color={t.fg} /> : null}
      <Text style={[k.pillText, caps && k.pillCaps, tag && k.pillTagText, { color: t.fg }]} numberOfLines={tag ? 2 : 1}>{caps ? text.toUpperCase() : text}</Text>
    </View>
  );
}

const FUEL = {
  cng: { bg: '#ECFDF3', line: '#6EE7B7', fg: '#047857' },
  diesel: { bg: '#FFF7ED', line: '#FDBA74', fg: '#B45309' },
} as const;

/** The fuel the customer booked, in its own colour: CNG green with a leaf, diesel / petrol orange with a fuel pump. */
function FuelBadge({ fuel }: { fuel: string }) {
  const cng = /cng/i.test(fuel);
  const t = cng ? FUEL.cng : FUEL.diesel;
  return (
    <View style={[k.fuel, { backgroundColor: t.bg, borderColor: t.line }]}>
      {cng ? <Ionicons name="leaf-outline" size={11} color={t.fg} /> : <MaterialCommunityIcons name="gas-station-outline" size={12} color={t.fg} />}
      <Text style={[k.fuelText, { color: t.fg }]} numberOfLines={1}>{fuel}</Text>
    </View>
  );
}

function Tile({ icon, tone }: { icon: IconName; tone: 'blue' | 'grey' }) {
  return (
    <View style={[k.tile, tone === 'blue' ? k.tileBlue : k.tileGrey]}>
      <Ionicons name={icon} size={11} color={tone === 'blue' ? colors.info : '#334155'} />
    </View>
  );
}

function FootButton({ a, bare, width }: { a: TicketAction; bare: boolean; /** Set beside a payout box; without it the buttons share the foot. */ width?: number }) {
  const bid = a.tone === 'bid';
  return (
    <Pressable onPress={a.onPress} hitSlop={{ top: 6, bottom: 6 }} accessibilityRole="button" accessibilityLabel={a.amount ? `${a.label} ${a.amount}` : a.label}
      style={({ pressed, hovered }: Hover) => [k.btn, width ? [k.btnHalf, { width }] : k.btnPair, a.amount ? k.btnWide : null, bid ? k.bid : k.accept, hovered && (bid ? k.bidHover : k.acceptHover), pressed && k.pressed]}>
      {a.icon && !bare ? <Ionicons name={a.icon} size={11} color={bid ? colors.info : colors.white} /> : null}
      <Text style={[k.btnText, { color: bid ? colors.info : colors.white }]} numberOfLines={1}>{a.label}</Text>
      {a.amount ? <View style={k.btnAmount}><Text style={k.btnAmountText} numberOfLines={1}>{a.amount}</Text></View> : null}
    </Pressable>
  );
}

/**
 * How the date row fits on one line at a card's width. Wide cards use the normal setting; narrower ones set it tighter, then
 * leave the year off the date, and on the smallest phones drop the calendar tile too. Widths are estimates of the set text.
 */
function fitDateRow(cardWidth: number, p: DutyTicketProps) {
  const full = p.date || '—';
  if (cardWidth >= 470) return { compact: false, tile: true, date: full };
  const short = full.replace(/ [0-9]{4}$/, '');
  const eta = p.eta ? p.eta.length * 6.4 + 34 : 0;
  const needs = (date: string, tile: boolean) => 36 + (tile ? 22 : 0) + (date === full ? 138 : 106) + eta;
  if (needs(full, true) <= cardWidth) return { compact: true, tile: true, date: full };
  if (needs(short, true) <= cardWidth) return { compact: true, tile: true, date: short };
  return { compact: true, tile: false, date: short };
}

/** Whether a stop's tags fit beside its place name; when they do not, they go on their own line under it. */
function tagsFit(cardWidth: number, name: string, tags: { text?: string; extra: number }[]) {
  const width = tags.reduce((sum, t) => (t.text ? sum + t.text.length * 6.5 + t.extra + 4 : sum), 0);
  // The card less its borders, padding, the route dot and the gap before the tags.
  return name.length * (name.length >= 15 ? 6.4 : 7.2) <= cardWidth - 56 - width;
}

export function DutyTicket(p: DutyTicketProps) {
  const { width } = useWindowDimensions();
  // The date row is always one line: time and date, then the time left to pickup. The card's own width sets how tight it is.
  const [measured, setMeasured] = React.useState(0);
  const cardWidth = measured || Math.min(width - 28, CARD_MAX_WIDTH);
  const dateRow = fitDateRow(cardWidth, p);
  // Narrow phones drop the button icons so every label stays whole.
  const bare = width < 380;
  // A long one-word town (Thiruvananthapuram) is set a little smaller on phones, so it is not broken in two.
  const placeSize = (name: string) => (width < 380 && name.split(' ').some((word) => word.length >= 15) ? k.placeLong : null);
  const payBox = !p.actions.some((a) => a.amount);
  // The card less its borders, the foot's padding and the gap, halved: the two controls reach the same edges as the rows above.
  const footWidth = Math.floor((cardWidth - 2 - 2 * EDGE - FOOT_GAP) / 2);
  const topBelow = !tagsFit(cardWidth, p.from, [{ text: p.service, extra: 20 }, { text: p.region, extra: 12 }]);
  const endBelow = !tagsFit(cardWidth, p.to || '—', [{ text: p.distance, extra: 12 }, { text: p.duration, extra: 24 }]);
  // Top of the route: the trip type with the states to its right. Bottom: the distance and how long the duty is booked for.
  const topTags = (
    <>
      <Pill text={p.service} tone={typeTone(p.service)} dot caps />
      {p.region ? <Pill text={p.region} caps /> : null}
    </>
  );
  const endTags = p.distance || p.duration ? (
    <>
      {p.distance ? <Pill text={p.distance} /> : null}
      {p.duration ? <Pill text={p.duration} tone="violet" icon="hourglass-outline" /> : null}
    </>
  ) : null;
  return (
    <View style={k.card} onLayout={(e) => setMeasured(e.nativeEvent.layout.width)}>
      <NesamStrip />

      <Pressable onPress={p.onPress} disabled={!p.onPress} accessibilityRole={p.onPress ? 'button' : undefined} accessibilityLabel={p.accessibilityLabel}
        style={({ hovered }: Hover) => [k.top, hovered && { backgroundColor: '#FCFCFD' }]}>
        {/* The route: pickup and drop on a line from green to red, the states and the time to pickup beside them. */}
        <View style={k.route}>
          {/* The line ends at the drop's dot, also when the drop's tags sit under it. */}
          <View style={[k.routeLine, endBelow && endTags ? { bottom: 28 } : null]} />
          <View style={k.stop}>
            <View style={[k.dot, k.dotFrom]} />
            <Text style={[k.place, placeSize(p.from)]} numberOfLines={2}>{p.from}</Text>
            {topBelow ? null : topTags}
          </View>
          {topBelow ? <View style={k.routeTags}>{topTags}</View> : null}
          <View style={k.routeRule} />
          <View style={k.stop}>
            <View style={[k.dot, k.dotTo]} />
            <Text style={[k.place, placeSize(p.to)]} numberOfLines={2}>{p.to || '—'}</Text>
            {endBelow ? null : endTags}
          </View>
          {endBelow && endTags ? <View style={k.routeTags}>{endTags}</View> : null}
        </View>

        <View style={[k.box, k.wrap, dateRow.compact && k.dateBox]}>
          <View style={[k.lead, dateRow.compact && k.leadCompact]}>
            {dateRow.tile ? <Tile icon="calendar-outline" tone="blue" /> : null}
            <Text style={k.whenText} numberOfLines={1}>
              <Text style={[k.strong, dateRow.compact && k.whenCompact]}>{p.time || '—'}</Text>
              <Text style={k.muted}>{dateRow.compact ? ' • ' : '  •  '}</Text>
              <Text style={[k.strong, dateRow.compact && k.whenCompact]}>{dateRow.date}</Text>
            </Text>
          </View>
          {p.eta ? (
            <View style={[k.pills, dateRow.compact && k.pillsCompact]}>
              <Pill text={p.eta} tone="amber" icon="time-outline" />
            </View>
          ) : null}
        </View>

        <View style={k.box}>
          <Tile icon="car-outline" tone="grey" />
          <Text style={[k.strong, k.grow]} numberOfLines={2}>{p.vehicle || 'Any vehicle'}</Text>
          {p.fuel ? <FuelBadge fuel={p.fuel} /> : null}
        </View>

        {/* The pickup: its pin, then its label and how far it is, joined as one control that shares the room between them,
            then the map. On narrow cards the icons inside the controls are left out so the words stay whole; the pin stays. */}
        <View style={[k.box, k.boxBlue, k.pickBox]}>
          <Tile icon="location-outline" tone="blue" />
          <View style={k.pick}>
            <View style={[k.pickHalf, k.pickName]}>
              <Text style={k.pickLabel} numberOfLines={1}>Pickup location</Text>
            </View>
            {p.away ? (
              <View style={[k.pickHalf, k.pickKm]} accessible accessibilityLabel={p.away.accessibilityLabel}>
                <Text style={k.pickKmText} numberOfLines={1}>{p.away.distance}</Text>
              </View>
            ) : p.onShowAway ? (
              <Pressable onPress={p.onShowAway} accessibilityRole="link" accessibilityLabel="Show how far the pickup is from you" hitSlop={6}
                style={({ hovered }: Hover) => [k.pickHalf, k.pickKm, hovered && { opacity: 0.88 }]}>
                {cardWidth < 300 ? null : <Ionicons name="locate-outline" size={11} color={colors.white} />}
                <Text style={k.pickKmText} numberOfLines={1}>Show km</Text>
              </Pressable>
            ) : null}
          </View>
          {p.pointAction ? (
            <Pressable onPress={p.pointAction.onPress} accessibilityRole="link" accessibilityLabel={`Pickup on the map: ${p.point}`} hitSlop={6}
              style={({ hovered }: Hover) => [k.mapBtn, hovered && { backgroundColor: colors.infoSoft }]}>
              {cardWidth < 300 ? null : <Ionicons name="navigate" size={11} color={colors.info} />}
              <Text style={k.mapText}>{p.pointAction.label}</Text>
            </Pressable>
          ) : null}
        </View>

        {p.included || p.extras ? (
          <View style={k.tags}>
            {p.included ? <View style={k.tag}><Pill text={p.included} tone="green" dot tag /></View> : null}
            {p.extras ? <View style={k.tag}><Pill text={p.extras} tone="amber" dot tag /></View> : null}
          </View>
        ) : null}
        {p.children}
      </Pressable>

      {/* The tear line, with a notch cut into each side. */}
      <View style={k.tear}>
        <View style={k.dashes}>{Array.from({ length: 60 }, (_, i) => <View key={i} style={k.dash} />)}</View>
        <View style={[k.notch, { left: -4 }]} />
        <View style={[k.notch, { right: -4 }]} />
      </View>

      <View style={[k.foot, payBox && k.footCentre]}>
        {/* The payout and the button beside it share one width whatever the amount; on the narrowest cards the payout's label sits above it. */}
        {payBox ? (
          <View style={[k.pay, { width: footWidth }, footWidth < 106 && k.payStacked]} accessible accessibilityLabel={`${p.payoutLabel} ${p.payout}`}>
            <View style={[k.payHead, footWidth < 106 && k.payHeadStacked]}>
              <Text style={k.payLabel} numberOfLines={1}>{p.payoutLabel.toUpperCase()}</Text>
            </View>
            <View style={k.payAmount}><Text style={k.payText} numberOfLines={1}>{p.payout}</Text></View>
          </View>
        ) : null}
        {p.actions.map((a) => <FootButton key={a.label} a={a} bare={bare} width={payBox ? footWidth : undefined} />)}
      </View>
    </View>
  );
}

const shadow = Platform.select({ web: { boxShadow: '0 8px 24px rgba(22,32,51,0.07)' } as object, default: { shadowColor: '#162033', shadowOpacity: 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 2 } });

/** The ticket stays this narrow, centred in a wider column. */
const CARD_MAX_WIDTH = 320;
const PICK_HEIGHT = 22;
// The foot's controls: one height, width, border and corner, so the payout and the button beside it look alike.
const FOOT_HEIGHT = 25;
/** The space between the card's border and its rows, the same on every row and the foot. */
const EDGE = 5;
const FOOT_GAP = 6;

const k = StyleSheet.create({
  card: { width: '100%', maxWidth: CARD_MAX_WIDTH, alignSelf: 'center', backgroundColor: colors.white, borderRadius: 13, borderWidth: 1, borderColor: '#E4E7EC', overflow: 'hidden', ...shadow },
  top: { paddingHorizontal: EDGE, paddingTop: 4, paddingBottom: 0, gap: 2 },
  // route
  route: { paddingVertical: 2, paddingHorizontal: 7, borderRadius: 8, borderWidth: 1, borderColor: '#E9ECF1', backgroundColor: colors.white },
  routeTags: { flexDirection: 'row', justifyContent: 'flex-end', gap: 4, marginTop: 3 },
  routeLine: { position: 'absolute', left: 11, top: 10, bottom: 10, width: 2, borderRadius: 1, backgroundColor: '#F2B8C1' },
  stop: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 16 },
  dot: { width: 9, height: 9, borderRadius: 5, borderWidth: 2 },
  dotFrom: { backgroundColor: '#16A34A', borderColor: '#D3F5E0' },
  dotTo: { backgroundColor: colors.primary, borderColor: '#FDDDE2' },
  place: { flex: 1, minWidth: 0, fontSize: 11, fontWeight: '700', color: colors.ink, letterSpacing: -0.2 },
  placeLong: { fontSize: 10, letterSpacing: -0.4 },
  routeRule: { height: 1, backgroundColor: '#EEF0F4', marginLeft: 16, marginVertical: 0 },
  // rows
  box: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 24, paddingVertical: 1, paddingHorizontal: 5, borderRadius: 8, borderWidth: 1, borderColor: '#E9ECF1', backgroundColor: '#FBFCFD' },
  boxBlue: { backgroundColor: '#F5F8FF', borderColor: '#DBE4FA' },
  // The date row wraps its tags under the time on a narrow phone instead of squeezing them.
  wrap: { flexWrap: 'wrap', rowGap: 2 },
  lead: { flexDirection: 'row', alignItems: 'center', gap: 8, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 5, marginLeft: 'auto', flexShrink: 1 },
  grow: { flex: 1, minWidth: 0 },
  tile: { width: 18, height: 18, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  tileBlue: { backgroundColor: '#E8EFFF' },
  tileGrey: { backgroundColor: '#EEF1F5' },
  whenText: { flexShrink: 1, fontSize: 10 },
  dateBox: { gap: 4, paddingHorizontal: 6 },
  leadCompact: { gap: 6 },
  pillsCompact: { gap: 4, flexWrap: 'nowrap', flexShrink: 0 },
  whenCompact: { fontSize: 10 },
  strong: { fontSize: 10, fontWeight: '700', color: colors.ink },
  muted: { fontSize: 10, fontWeight: '500', color: colors.muted },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 15, paddingHorizontal: 4, borderRadius: 5, borderWidth: 1, flexShrink: 0 },
  pillDot: { width: 5, height: 5, borderRadius: 3 },
  pillText: { fontSize: 9.5, fontWeight: '600' },
  pillCaps: { fontSize: 9.5, fontWeight: '700', letterSpacing: 0.3 },
  pillTag: { flexGrow: 1, justifyContent: 'center', gap: 4, paddingHorizontal: 3, minHeight: 15, borderRadius: 5 },
  pillTagText: { fontSize: 9.5, flexShrink: 1, textAlign: 'center' },
  fuel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minWidth: 72, minHeight: 18, paddingHorizontal: 6, borderRadius: 6, borderWidth: 1.5, flexShrink: 0 },
  fuelText: { fontSize: 10, fontWeight: '700' },
  // The pickup chip and the Map button share one height and one text size.
  pickBox: { gap: 5 },
  pick: { flex: 1, minWidth: 0, flexDirection: 'row', height: PICK_HEIGHT, borderRadius: 7, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.white, overflow: 'hidden' },
  pickHalf: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 6 },
  pickName: { flexShrink: 0 },
  pickLabel: { flexShrink: 1, fontSize: 10, fontWeight: '700', color: colors.ink },
  pickKm: { backgroundColor: colors.primary },
  pickKmText: { flexShrink: 1, fontSize: 10, fontWeight: '700', color: colors.white },
  mapBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, height: PICK_HEIGHT, paddingHorizontal: 8, borderRadius: 7, borderWidth: 1.5, borderColor: '#BFD1F8', backgroundColor: colors.white, flexShrink: 0 },
  mapText: { fontSize: 10, fontWeight: '700', color: colors.info },
  tags: { flexDirection: 'row', alignItems: 'stretch', gap: 4 },
  tag: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0 },
  // tear
  tear: { height: 7, justifyContent: 'center', marginTop: 1 },
  dashes: { flexDirection: 'row', gap: 5, marginHorizontal: 14, height: 2, overflow: 'hidden' },
  dash: { width: 7, height: 2, borderRadius: 1, backgroundColor: '#D9DEE5', flexShrink: 0 },
  notch: { position: 'absolute', top: 0, width: 7, height: 7, borderRadius: 4, backgroundColor: colors.bg, borderWidth: 1, borderColor: '#E4E7EC' },
  // foot
  foot: { flexDirection: 'row', alignItems: 'stretch', gap: FOOT_GAP, paddingHorizontal: EDGE, paddingTop: 1, paddingBottom: EDGE },
  footCentre: { justifyContent: 'center' },
  pay: { flexDirection: 'row', height: FOOT_HEIGHT, borderRadius: 7, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.white, overflow: 'hidden' },
  payStacked: { flexDirection: 'column' },
  payHead: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5, flexShrink: 0 },
  payHeadStacked: { height: 11 },
  payLabel: { fontSize: 9.5, fontWeight: '700', letterSpacing: 0.2, color: colors.ink },
  payAmount: { flex: 1, alignSelf: 'stretch', minWidth: 0, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2, backgroundColor: colors.primary },
  payText: { fontSize: 10.5, fontWeight: '700', color: colors.white, letterSpacing: -0.3 },
  btn: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 134, height: FOOT_HEIGHT, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 5, borderRadius: 7, borderWidth: 1.5 },
  btnHalf: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', minWidth: 0 },
  btnWide: { flexGrow: 1.4 },
  btnPair: { minWidth: 0 },
  accept: { backgroundColor: '#0E8540', borderColor: '#0E8540' },
  acceptHover: { backgroundColor: '#0B6E35', borderColor: '#0B6E35' },
  bid: { backgroundColor: '#EFF5FF', borderColor: '#C6D6FA' },
  bidHover: { backgroundColor: '#E3EDFF' },
  pressed: { opacity: 0.92, transform: [{ scale: 0.985 }] },
  btnText: { fontSize: 10.5, fontWeight: '700', flexShrink: 1 },
  btnAmount: { paddingHorizontal: 6, paddingVertical: 0, borderRadius: 6, backgroundColor: colors.white, flexShrink: 0 },
  btnAmountText: { fontSize: 10, fontWeight: '700', color: colors.primaryDark },
});
