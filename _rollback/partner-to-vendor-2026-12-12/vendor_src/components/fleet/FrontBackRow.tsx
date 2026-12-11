// A paper with two sides, in one small box: its name, then Front and Back side by side, each scanned with the camera.
// A side takes the colour and words of its state, as in DocRow: yellow until the office decides, green only once approved,
// red when rejected.
import React, { useContext } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../kit/Text';
import { useDocUpload } from '../fields';
import { REVIEW, ScanLock, type DocReview } from './FlowKit';
import { ScanNote } from './ScanResult';
import type { LocalFile } from '../../services/storageService';
import { colors } from '../../theme';

export interface PaperSide {
  label: 'Front' | 'Back';
  /** The file's name in storage. */
  kind: string;
  value: string;
  onChange: (url: string) => void;
  /** The picture just taken, to be read while it is saved. */
  onFile?: (file: LocalFile) => void;
  /** See useDocUpload. */
  save?: (file: LocalFile, onProgress: (pct: number) => void) => Promise<string>;
  /** What the office decided on this side. */
  review?: DocReview;
  /** What the form still needs from this side. */
  error?: string;
}

interface Shared {
  title: string;
  vehicleId: string;
  folder?: 'vehicles' | 'drivers';
  onBusyChange: (busy: boolean) => void;
  /** The values are not web addresses, so there is nothing to open. */
  noView?: boolean;
}

function Side({ side, title, vehicleId, folder, onBusyChange, noView }: Shared & { side: PaperSide }) {
  const name = `${title} ${side.label.toLowerCase()}`;
  const { progress, uploadError, pick } = useDocUpload({ label: name, vehicleId, kind: side.kind, onChange: side.onChange, onBusyChange, folder, camera: true, onFile: side.onFile, save: side.save });
  const uploading = progress != null;
  const locked = useContext(ScanLock);
  const shown = uploadError || side.error;
  const state = side.value && !uploading ? side.review?.state ?? 'uploaded' : null;
  const status = state ? REVIEW[state] : null;
  const rejected = state === 'rejected';
  // An approved side needs nothing more.
  const done = state === 'approved' && !shown;
  const action = side.value ? 'Photo' : 'Scan';
  const tint = rejected ? colors.white : side.value ? colors.ink : colors.primary;
  return (
    <View style={[styles.side, status && { backgroundColor: status.bg, borderColor: status.line }, !!shown && styles.sideError]}>
      <View style={styles.sideHead}>
        <Text style={styles.sideName} numberOfLines={1}>{side.label}</Text>
        {side.value && !uploading && !noView ? (
          <Text style={styles.view} onPress={() => void Linking.openURL(side.value)} accessibilityRole="link" accessibilityLabel={`View ${name}`}>View</Text>
        ) : null}
      </View>
      <Text style={[styles.state, status && { color: status.color }]} numberOfLines={2}>{uploading ? `Saving ${progress}%` : status ? status.text : 'Not scanned'}</Text>
      {rejected && side.review?.why ? <Text style={styles.why}>{side.review.why}</Text> : null}
      {done ? null : (
        <Pressable onPress={() => void pick()} disabled={locked} hitSlop={6} style={[styles.button, !!side.value && styles.buttonAgain, rejected && styles.buttonRejected, locked && !uploading && styles.locked]} accessibilityRole="button" accessibilityLabel={`${action} ${name}`}>
          {uploading ? <ActivityIndicator size="small" color={colors.primary} /> : (
            <>
              <Ionicons name="camera-outline" size={13} color={tint} />
              <Text style={[styles.buttonText, { color: tint }]}>{action}</Text>
            </>
          )}
        </Pressable>
      )}
      {shown ? <Text style={styles.errorText}>{shown}</Text> : null}
    </View>
  );
}

export function FrontBackRow({ icon, sides, note, ...shared }: Shared & {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  sides: [PaperSide, PaperSide];
  /** What came of reading the scans. */
  note?: string;
}) {
  return (
    <View style={styles.box}>
      <View style={styles.head}>
        <Ionicons name={icon} size={15} color={colors.primary} />
        <Text style={styles.title} numberOfLines={1}>{shared.title}</Text>
      </View>
      <View style={styles.sides}>
        {sides.map((side) => <Side key={side.kind} side={side} {...shared} />)}
      </View>
      {note ? <ScanNote note={note} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginBottom: 9 },
  // The icon and the name sit together in the middle, above the two sides.
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginBottom: 6 },
  title: { flexShrink: 1, minWidth: 0, fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: colors.ink },
  sides: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  side: { flex: 1, minWidth: 0, borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.white, paddingHorizontal: 8, paddingTop: 5, paddingBottom: 7 },
  sideError: { borderColor: colors.primary },
  sideHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  sideName: { fontSize: 12, lineHeight: 17, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  // Held at the right edge, out of the flow, so the side's name stays in the true middle.
  view: { position: 'absolute', right: 0, top: 0, fontSize: 11, lineHeight: 17, fontWeight: '700', color: colors.primary },
  state: { fontSize: 10, lineHeight: 15, fontWeight: '600', color: colors.muted, textAlign: 'center', marginBottom: 5 },
  why: { fontSize: 10.5, lineHeight: 14, fontWeight: '600', color: colors.primary, textAlign: 'center', marginBottom: 5 },
  buttonRejected: { borderColor: colors.primary, backgroundColor: colors.primary },
  button: { height: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 999, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.white },
  buttonAgain: { borderColor: colors.border },
  locked: { opacity: 0.4 },
  buttonText: { fontSize: 11.5, fontWeight: '700', color: colors.primary },
  errorText: { fontSize: 10.5, lineHeight: 15, color: colors.primaryDark, textAlign: 'center', marginTop: 5 },
});
