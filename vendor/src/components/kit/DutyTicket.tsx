// The open-duty card, "Payout Hero" design:
//   ┌ pale pink ──────────────────────────────────────────────────────────┐
//   │ [ONE WAY]                                      [◷ in 17 min] │  trip type, and the time left to pickup
//   │                        YOUR PAYOUT                            │  NESAM OFFER on a bidding duty
//   │                        ₹3,385.84                              │  (a fleet driver is shown neither)
//   │   ┌ Coimbatore ─────── 255 km - - TN ─────── Trichy ┐         │  the route, on a white card over the red
//   └───┴───────────────────────────────────────────────────┴───────┘
//     [02:50 AM / date]  [Wagon R / or similar]  [Diesel]           never "/ Petrol" here
//     ⌖ Pickup location ~130 km                         [➤ Map]
//        [Driver Bata Included]  [Toll, Parking & State Tax Extra]
//     [                        Accept duty                     ]     or [Place bid] [Accept]
// Tapping the card opens the duty; the buttons in its foot act on it. The same card as the driver app's
// (driver components/nx/DutyTicket.tsx): change the two together.
import React from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { colors } from '../../theme';

type IconName = React.ComponentProps<typeof Ionicons>['name'];
type Hover = { pressed: boolean; hovered?: boolean };

const BLUE = '#2F5BD3';

/** A button in the card's foot: taking the duty (green), bidding for it (blue) or a quiet one (view a request). */
export interface TicketAction {
  label: string;
  onPress: () => void;
  icon?: IconName;
  tone?: 'accept' | 'bid' | 'quiet';
  /** The amount Accept takes the duty at (a bidding duty); the head shows it, and it is read out with the button. */
  amount?: string;
}

export interface DutyTicketProps {
  /** The two ends, by district. */
  from: string;
  to: string;
  /** The office's booking number, shown under the payout. */
  bookingId?: string;
  /** "TN → KL", "TN", or '' when the addresses do not say. */
  region?: string;
  /** "in 1 hr 15 min". */
  eta?: string;
  /** The same wait in milliseconds: it sets the colour of `eta` (black; yellow within 12 hours; red within 2 hours or past). */
  etaMs?: number;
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
  pointAction?: { label: string; accessibilityLabel: string; onPress: () => void };
  /** The drop place; it and `point` are written small under their districts. */
  dropPoint?: string;
  /** How far the partner is from the pickup ("~3 km"). */
  away?: { distance: string; accessibilityLabel: string };
  /** Offered while the distance needs the partner's go-ahead to read their location. */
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

/** A map's plus code ("XFCR+8R7"): not a name anyone knows a place by. */
const PLUS_CODE = /\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}\b/gi;
const readable = (place: string) => place.split(',').map((part) => part.replace(PLUS_CODE, '').trim()).filter(Boolean).join(', ');

function Term({ text, tone }: { text: string; tone: 'green' | 'amber' }) {
  const t = tone === 'green' ? TERM.green : TERM.amber;
  return (
    <View style={[k.term, { backgroundColor: t.bg, borderColor: t.line }]}>
      <Text style={[k.termText, { color: t.fg }]}>{text}</Text>
    </View>
  );
}

const TERM = {
  green: { bg: '#ECFBF2', line: '#BFE9D0', fg: '#15803D' },
  amber: { bg: '#FFF8E6', line: '#F4DB9B', fg: '#A15C07' },
} as const;

/** One of the three boxes under the route: a value over its small caption. */
function Box({ value, caption, tone }: { value: string; caption: string; tone?: 'cng' | 'diesel' }) {
  const t = tone ? FUEL[tone] : null;
  return (
    <View style={[k.box, t && { backgroundColor: t.bg }]}>
      <Text style={[k.boxValue, t && { color: t.fg }]} numberOfLines={2}>{value}</Text>
      {caption ? <Text style={[k.boxCaption, t && { color: t.fg }]} numberOfLines={1}>{caption}</Text> : null}
    </View>
  );
}

/** The fuel the customer booked, in its own colour: CNG green, diesel / petrol orange. */
const FUEL = {
  cng: { bg: '#ECFDF3', fg: '#047857' },
  diesel: { bg: '#FFF7ED', fg: '#B45309' },
} as const;

const FOOT = {
  accept: { box: 'accept', hover: 'acceptHover', fg: colors.white },
  bid: { box: 'bid', hover: 'bidHover', fg: BLUE },
  quiet: { box: 'quiet', hover: 'quietHover', fg: colors.ink },
} as const;

function FootButton({ a }: { a: TicketAction }) {
  const look = FOOT[a.tone ?? 'accept'];
  return (
    <Pressable onPress={a.onPress} hitSlop={{ top: 4, bottom: 4 }} accessibilityRole="button" accessibilityLabel={a.amount ? `${a.label} ${a.amount}` : a.label}
      style={(s) => [k.btn, k[look.box], (s as Hover).hovered && k[look.hover], s.pressed && k.pressed]}>
      {a.icon && (a.tone ?? 'accept') !== 'accept' ? <Ionicons name={a.icon} size={13} color={look.fg} /> : null}
      <Text style={[k.btnText, { color: look.fg }]} numberOfLines={1}>{a.label}</Text>
    </Pressable>
  );
}

export function DutyTicket(p: DutyTicketProps) {
  const { width } = useWindowDimensions();
  // A long one-word town (Thiruvananthapuram) is set a little smaller on phones, so it is not broken in two.
  const placeSize = (name: string) => (width < 400 && name.split(' ').some((word) => word.length >= 11) ? k.placeLong : null);
  // A bidding duty's amount is NESAM's offer, not yet the driver's pay.
  const bidding = p.actions.some((a) => a.tone === 'bid');
  const car = (p.vehicle || 'Any vehicle').match(/^(.*?)\s+(or similar)$/i);
  const cng = /cng/i.test(p.fuel ?? '');
  // The nearer the pickup, the louder the time: black, then yellow inside 12 hours, then red inside 2 hours (or once it is due).
  const etaTone = p.etaMs === undefined ? null : p.etaMs <= 2 * HOUR ? k.etaNow : p.etaMs <= 12 * HOUR ? k.etaSoon : null;
  // The place under each district, without the district's own name again; nothing when that is all it says.
  const placeUnder = (place: string, district: string) => readable(place).split(', ').filter((part) => part.toLowerCase() !== district.toLowerCase()).join(', ');
  const pickupPlace = placeUnder(p.point, p.from);
  const dropPlace = placeUnder(p.dropPoint ?? '', p.to);
  return (
    <View style={k.card}>
      <Pressable onPress={p.onPress} disabled={!p.onPress} accessibilityRole={p.onPress ? 'button' : undefined} accessibilityLabel={p.accessibilityLabel}>
        <View style={k.hero}>
          {/* The golden glow: light at the top, deeper at the bottom (thin bands, so it looks the same on every phone). */}
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            {GLOW.map((c) => <View key={c} style={{ flex: 1, backgroundColor: c }} />)}
          </View>
          {/* Three columns: Booking ID over the time to pickup on the left, the payout in the middle, the trip type on the right.
              The boxes are one size, white. A fleet driver is not shown the payout: the middle is then empty. */}
          <View style={k.heroTop}>
            <View style={k.colSide}>
              {p.bookingId ? (
                <View style={k.idBox} accessible accessibilityLabel={`Booking ID ${p.bookingId}`}>
                  <Text style={k.idCap}>BOOKING ID</Text>
                  <Text style={k.idNum} numberOfLines={1}>{p.bookingId}</Text>
                </View>
              ) : null}
              {p.eta ? (
                <View style={[k.chip, etaTone && k.etaBox]}>
                  <Text style={[k.chipText, etaTone]} numberOfLines={1}>{p.eta}</Text>
                </View>
              ) : null}
            </View>
            <View style={k.colMid}>
              {p.payout ? (
                <View accessible accessibilityLabel={`${bidding ? 'Nesam offer' : 'Vendor amount'} ${p.payout}`}>
                  <Text style={k.payLabel}>{bidding ? 'NESAM OFFER' : 'VENDOR AMOUNT'}</Text>
                  <Text style={k.payText} numberOfLines={1} adjustsFontSizeToFit>{p.payout}</Text>
                </View>
              ) : null}
            </View>
            <View style={[k.colSide, k.colTop]}>
              <View style={k.service}>
                <View style={k.chip}><Text style={k.chipText} numberOfLines={1}>{p.service.toUpperCase()}</Text></View>
                {/* The booked length hangs under the trip type, without making the head taller. */}
                {p.duration ? (
                  <View style={k.hang}>
                    <View style={k.hangLine} />
                    <View style={k.hangTag}><Text style={k.hangText} numberOfLines={1}>{p.duration}</Text></View>
                  </View>
                ) : null}
              </View>
            </View>
          </View>
          {/* Without the payout the hanging tag would run into the route card. */}
          {p.duration && !p.payout ? <View style={k.hangRoom} /> : null}
        </View>

        <View style={k.route}>
          <View style={k.end}>
            <Text style={[k.place, placeSize(p.from)]} numberOfLines={2}>{p.from}</Text>
            {pickupPlace ? <Text style={k.endPlace} numberOfLines={3}>{pickupPlace}</Text> : null}
            <Text style={k.endCaption}>Pickup</Text>
          </View>
          <View style={k.mid}>
            {p.distance ? <Text style={k.midText} numberOfLines={1}>{p.distance}</Text> : null}
            <View style={k.dashes}>{Array.from({ length: 7 }, (_, i) => <View key={i} style={k.dash} />)}</View>
            {p.region ? <Text style={k.midText} numberOfLines={2}>{p.region}</Text> : null}
          </View>
          <View style={k.end}>
            <Text style={[k.place, placeSize(p.to)]} numberOfLines={2}>{p.to || '—'}</Text>
            {dropPlace ? <Text style={k.endPlace} numberOfLines={3}>{dropPlace}</Text> : null}
            <Text style={k.endCaption}>Drop</Text>
          </View>
        </View>

        <View style={k.body}>
          <View style={k.boxes}>
            <Box value={p.time || '—'} caption={p.date || '—'} />
            <Box value={car ? car[1] : p.vehicle || 'Any vehicle'} caption={car ? 'or similar' : 'Car'} />
            {p.fuel ? <Box value={cng ? 'CNG' : 'Diesel'} caption={cng ? 'Fuel' : ''} tone={cng ? 'cng' : 'diesel'} /> : null}
          </View>

          <View style={k.pickRow}>
            <Ionicons name="location-outline" size={12} color={colors.ink} />
            <View style={k.pickWords} accessible accessibilityLabel={p.away?.accessibilityLabel}>
              <Text style={k.pickText}>Pickup location</Text>
              {p.away ? <Text style={[k.pickText, k.pickKm]}>{p.away.distance}</Text>
                : p.onShowAway ? <Text style={[k.pickText, k.pickKm]} onPress={p.onShowAway} accessibilityRole="button">Show distance</Text> : null}
            </View>
            {p.pointAction ? (
              <Pressable onPress={p.pointAction.onPress} accessibilityRole="link" accessibilityLabel={`${p.pointAction.accessibilityLabel}: ${p.point}`} hitSlop={8}
                style={(s) => [k.mapBtn, (s as Hover).hovered && { backgroundColor: '#EEF3FF' }]}>
                <Ionicons name="navigate" size={10} color={BLUE} />
                <Text style={k.mapText}>{p.pointAction.label}</Text>
              </Pressable>
            ) : null}
          </View>

          {p.included || p.extras ? (
            <View style={k.terms}>
              {p.included ? <Term text={p.included} tone="green" /> : null}
              {p.extras ? <Term text={p.extras} tone="amber" /> : null}
            </View>
          ) : null}
          {p.children}
        </View>
      </Pressable>

      <View style={[k.foot, p.actions.length === 1 && k.footOne]}>
        {p.actions.map((a) => <FootButton key={a.label} a={a} />)}
      </View>
    </View>
  );
}

const shadow = Platform.select({ web: { boxShadow: '0 8px 24px rgba(22,32,51,0.09)' } as object, default: { shadowColor: '#162033', shadowOpacity: 0.09, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 2 } });
const floatShadow = Platform.select({ web: { boxShadow: '0 5px 16px rgba(22,32,51,0.13)' } as object, default: { shadowColor: '#162033', shadowOpacity: 0.13, shadowRadius: 9, shadowOffset: { width: 0, height: 4 }, elevation: 3 } });

/** The card fills a phone's width; on a tablet or wide window it stops here, centred. */
const CARD_MAX_WIDTH = 440;
const HOUR = 3600000;
/** The head's golden glow, #FFF6D6 at the top to #FFE08A at the bottom, in 14 steps. */
const GLOW = Array.from({ length: 14 }, (_, i) => {
  const t = i / 13;
  const mix = (a: number, b: number) => Math.round(a + (b - a) * t).toString(16).padStart(2, '0').toUpperCase();
  return `#${mix(0xff, 0xff)}${mix(0xf6, 0xe0)}${mix(0xd6, 0x8a)}`;
});
/** How far the route card rides up over the red head. */
const OVERLAP = 10;
/** The space between the card's border and its contents. */
const EDGE = 8;

const k = StyleSheet.create({
  card: { width: '100%', maxWidth: CARD_MAX_WIDTH, alignSelf: 'center', backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: '#E6E8EE', overflow: 'hidden', ...shadow },
  // head
  hero: { backgroundColor: '#FFEDB0', paddingTop: 5, paddingHorizontal: 6, paddingBottom: OVERLAP + 3, gap: 0 },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 24, paddingHorizontal: 6, borderTopLeftRadius: 7, borderTopRightRadius: 7, borderBottomLeftRadius: 7, borderBottomRightRadius: 7, backgroundColor: 'transparent', flexShrink: 1 },
  chipText: { fontSize: 10.5, fontWeight: '800', color: '#000000', flexShrink: 1 },
  colSide: { flex: 1, minWidth: 0, gap: 4, justifyContent: 'center' },
  // The trip type sits level with the Booking ID, at the top.
  colTop: { alignSelf: 'stretch', justifyContent: 'flex-start' },
  // Yellow or red writing needs a white box under it to read clearly on the orange head.
  etaBox: { backgroundColor: '#FFFFFF' },
  etaSoon: { color: '#B97A00' },
  etaNow: { color: '#E31E26' },
  colMid: { flex: 1.3, minWidth: 0, alignItems: 'center', justifyContent: 'center' },
  service: { flexShrink: 1 },
  hang: { position: 'absolute', top: '100%', left: -12, right: -12, alignItems: 'center' },
  hangLine: { width: 1.5, height: 5, backgroundColor: colors.white },
  hangTag: { paddingHorizontal: 8, paddingVertical: 1, borderRadius: 8, backgroundColor: colors.white },
  hangText: { fontSize: 10, lineHeight: 13, fontWeight: '800', color: '#000000' },
  hangRoom: { height: 22 },
  idBox: { height: 24, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, borderTopLeftRadius: 7, borderTopRightRadius: 7, borderBottomLeftRadius: 7, borderBottomRightRadius: 7, backgroundColor: 'transparent' },
  idCap: { fontSize: 6, lineHeight: 7, fontWeight: '700', letterSpacing: 1, color: '#000000' },
  idNum: { fontSize: 10, lineHeight: 11, fontWeight: '800', color: '#000000' },
  payLabel: { fontSize: 7.5, fontWeight: '700', letterSpacing: 1.8, color: '#000000', textAlign: 'center' },
  payText: { fontSize: 17, lineHeight: 22, fontWeight: '800', color: '#000000', textAlign: 'center' },
  // route
  route: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: -OVERLAP, marginHorizontal: EDGE, paddingVertical: 4, paddingHorizontal: 6, borderRadius: 10, backgroundColor: colors.white, ...floatShadow },
  end: { flex: 1, minWidth: 0, alignItems: 'center' },
  place: { fontSize: 10, lineHeight: 13, fontWeight: '700', color: colors.ink, textAlign: 'center', letterSpacing: -0.2 },
  placeLong: { fontSize: 9, lineHeight: 12, letterSpacing: -0.4 },
  endPlace: { fontSize: 8, lineHeight: 11, fontWeight: '500', color: '#4B5565', textAlign: 'center' },
  endCaption: { fontSize: 7.5, fontWeight: '600', color: '#6F7785' },
  mid: { width: 52, alignItems: 'center', gap: 1 },
  midText: { fontSize: 8.5, fontWeight: '700', color: '#000000', textAlign: 'center' },
  dashes: { flexDirection: 'row', gap: 3 },
  dash: { width: 5, height: 2, borderRadius: 1, backgroundColor: '#E31E26' },
  // body
  body: { paddingHorizontal: EDGE, paddingTop: 5, gap: 4 },
  boxes: { flexDirection: 'row', alignItems: 'stretch', gap: 5 },
  box: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', paddingVertical: 2, paddingHorizontal: 3, borderRadius: 7, backgroundColor: '#F7F8FA' },
  boxValue: { fontSize: 9, lineHeight: 12, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  boxCaption: { fontSize: 7.5, fontWeight: '600', color: '#6F7785', textAlign: 'center' },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 17, paddingHorizontal: 6 },
  pickWords: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6 },
  pickText: { fontSize: 9, fontWeight: '700', color: colors.ink },
  pickKm: { color: colors.primaryDark },
  mapBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, height: 18, paddingHorizontal: 7, borderRadius: 20, borderWidth: 1, borderColor: '#BFD1F8', backgroundColor: colors.white, flexShrink: 0 },
  mapText: { fontSize: 9, fontWeight: '700', color: BLUE },
  terms: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 5 },
  term: { paddingVertical: 1, paddingHorizontal: 8, borderRadius: 20, borderWidth: 1, maxWidth: '100%' },
  termText: { fontSize: 8.5, fontWeight: '600', textAlign: 'center' },
  // foot
  foot: { flexDirection: 'row', gap: 6, paddingHorizontal: EDGE, paddingTop: 5, paddingBottom: EDGE },
  // A lone button is inset from both sides; a pair keeps the full width for its words.
  footOne: { paddingHorizontal: 48 },
  btn: { flex: 1, minWidth: 0, height: 26, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 6, borderRadius: 10, borderWidth: 1.5 },
  accept: { backgroundColor: '#0E8540', borderColor: '#0E8540' },
  acceptHover: { backgroundColor: '#0B6E35', borderColor: '#0B6E35' },
  bid: { backgroundColor: '#EFF5FF', borderColor: '#C6D6FA' },
  bidHover: { backgroundColor: '#E3EDFF' },
  quiet: { backgroundColor: colors.white, borderColor: '#D8DFE9' },
  quietHover: { backgroundColor: '#F6F7F9' },
  pressed: { opacity: 0.92, transform: [{ scale: 0.985 }] },
  btnText: { fontSize: 10, fontWeight: '700', flexShrink: 1 },
});
