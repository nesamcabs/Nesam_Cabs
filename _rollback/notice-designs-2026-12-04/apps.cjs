const fs = require('fs');
const edit = require('./edit.cjs');
const BK = 'Nesam_Cabs/_rollback/notice-designs-2026-12-04/';
const save = (p) => { const dst = BK + p; fs.mkdirSync(require('path').dirname(dst), { recursive: true }); if (!fs.existsSync(dst)) fs.copyFileSync(p, dst); };
const sub = (p, re, to, want = 1) => {
  save(p);
  let s = fs.readFileSync(p, 'utf8');
  const n = (s.match(re) || []).length;
  if (n !== want) throw new Error(`${p}: ${re} found ${n}`);
  fs.writeFileSync(p, s.replace(re, to)); console.log('ok', p);
};
const DOC = '/** Picture sent with an office notice (a ready design or an uploaded image); empty for none. */';

// types
for (const [p, iface] of [
  ['Nesam_Cabs/user/app/src/types/notifications.ts', 'PartnerNotification'], ['Nesam_Cabs/vendor/src/types/notifications.ts', 'PartnerNotification'],
  ['Nesam_Cabs/driver/src/types/driver.ts', 'DriverNotification'], ['People_Taxi-main/src/core/types/notifications.ts', 'PartnerNotification'],
  ['One_Way_Car_Rentals-main/src/core/types/notifications.ts', 'PartnerNotification'],
]) sub(p, new RegExp(`(export interface ${iface} \{[^}]*?\n  message: string;)(\r?\n)`, 'g'), (m, a, nl) => `${a}${nl}  ${DOC}${nl}  imageUrl?: string;${nl}`);

// mappers: the notification one is the bookingCode line followed by brand or the call-to-action spread
for (const p of ['Nesam_Cabs/user/app/src/services/partnerNotifications.ts', 'Nesam_Cabs/vendor/src/services/partnerNotifications.ts', 'Nesam_Cabs/driver/src/services/driverService.ts', 'People_Taxi-main/src/core/services/partnerNotifications.ts', 'One_Way_Car_Rentals-main/src/core/services/partnerNotifications.ts'])
  sub(p, /(\r?\n)( +)bookingCode: str\(data\.bookingCode\),(?=\r?\n +(brand:|\.\.\.ctaOf))/g, (m, nl, pad) => `${m}${nl}${pad}imageUrl: str(data.imageUrl),`);

// websites
for (const base of ['Nesam_Cabs/user/web/src/pages/', 'People_Taxi-main/src/pages/', 'One_Way_Car_Rentals-main/src/pages/']) {
  const p = base + 'NotificationsPage.tsx'; save(p);
  const s = fs.readFileSync(p, 'utf8'); const nl = s.includes('\r\n') ? '\r\n' : '\n';
  sub(p, /\r?\n\r?\n( +)\{booking \? \(\r?\n +<>\r?\n +<span className="nc-route">/g, (m, pad) => `${nl}${nl}${pad}{n.imageUrl ? <img className="nc-card__pic" src={n.imageUrl} alt="" loading="lazy" /> : null}${m.replace(/^\r?\n/, '')}`);
  const c = base + 'notifications.css'; save(c);
  const css = fs.readFileSync(c, 'utf8'); const cn = css.includes('\r\n') ? '\r\n' : '\n';
  fs.writeFileSync(c, css.replace(/\s*$/, '') + `${cn}${cn}/* Picture sent with an office notice. */${cn}html body .nc-card__pic { display: block; width: 100%; height: auto; max-height: 300px; object-fit: contain; border-radius: 12px; }${cn}`);
}

// driver app
const dn = 'Nesam_Cabs/driver/src/screens/NotificationsScreen.tsx'; save(dn);
edit(dn, [
  ["import { Pressable, StyleSheet, View } from 'react-native';", "import { Image, Pressable, StyleSheet, View } from 'react-native';"],
  ["      {first ? null : <View style={styles.rule} />}\n", "      {first ? null : <View style={styles.rule} />}\n      {n.imageUrl ? <Pressable onPress={press} accessible={false}><Image source={{ uri: n.imageUrl }} style={styles.picture} resizeMode=\"contain\" /></Pressable> : null}\n"],
  ["  ref: { fontSize: 10, lineHeight: 16, color: nx.faint },\n", "  ref: { fontSize: 10, lineHeight: 16, color: nx.faint },\n  picture: { alignSelf: 'stretch', aspectRatio: 2, marginHorizontal: 12, marginTop: 12, borderRadius: 12 },\n"],
]);
// partner app
const vn = 'Nesam_Cabs/vendor/src/screens/account/AlertsScreen.tsx'; save(vn);
edit(vn, [
  ["import { Pressable, StyleSheet, View } from 'react-native';", "import { Image, Pressable, StyleSheet, View } from 'react-native';"],
  ["      {first ? null : <View style={styles.rule} />}\n", "      {first ? null : <View style={styles.rule} />}\n      {n.imageUrl ? <Pressable onPress={open} accessible={false}><Image source={{ uri: n.imageUrl }} style={styles.picture} resizeMode=\"contain\" /></Pressable> : null}\n"],
  ["  rule: { height: 1, marginLeft: 59, backgroundColor: '#EEF0F4' },\n", "  rule: { height: 1, marginLeft: 59, backgroundColor: '#EEF0F4' },\n  picture: { alignSelf: 'stretch', aspectRatio: 2, marginHorizontal: 12, marginTop: 12, borderRadius: 12 },\n"],
]);
// customer app
const un = 'Nesam_Cabs/user/app/src/screens/NotificationsScreen.tsx'; save(un);
edit(un, [
  ["import { Pressable, StyleSheet, Text, View } from 'react-native';", "import { Image, Pressable, StyleSheet, Text, View } from 'react-native';"],
  ["                  <Text style={styles.itemMessage}>{n.message}</Text>\n", "                  {n.imageUrl ? <Image source={{ uri: n.imageUrl }} style={styles.picture} resizeMode=\"contain\" /> : null}\n                  <Text style={styles.itemMessage}>{n.message}</Text>\n"],
  ["  itemMessage: {", "  picture: { alignSelf: 'stretch', aspectRatio: 2, marginTop: 8, borderRadius: 10 },\n  itemMessage: {"],
]);
