// The pieces of the sign-up forms, drawn like the vendor app's Add driver and Register vehicle forms (vendor
// components/fleet): a card for each part, a row for each file (Upload or Scan), front and back side by side, and boxes
// with their label inside.
import React, { createContext, useContext, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, View, type TextInputProps } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Text, TextInput } from '../nx/Text';
import { choosePhotoSource } from '../photoSource';
import { describeUploadError, pickImage, uploadDriverImage } from '../../services/storageService';
import type { LocalFile } from '../../services/docScan';
import { displayDate } from '../forms';
import { ScanNote } from './ScanResult';
import { colors } from './look';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** While one file is being saved or read, no other can be started. */
export const ScanLock = createContext(false);

/** `camera`: a selfie or a paper to scan, the camera only. `choose`: a photo, from the camera or the gallery. */
export type Capture = 'camera' | 'choose';

interface FileSlot {
  /** The file's name in the driver's storage folder. */
  name: string;
  value: string;
  onChange: (url: string) => void;
  /** The picture just taken, to be read while it is saved. */
  onFile?: (file: LocalFile) => void;
  error?: string;
}

function useUpload(label: string, folder: string, capture: Capture, slot: FileSlot, onBusyChange: (busy: boolean) => void) {
  const [progress, setProgress] = useState<number | null>(null);
  const [failed, setFailed] = useState('');
  const pick = async () => {
    if (progress != null) return;
    const source = capture === 'camera' ? 'camera' : await choosePhotoSource(label);
    if (!source) return;
    setFailed('');
    try {
      const asset = await pickImage(source);
      if (!asset) return;
      setProgress(0);
      onBusyChange(true);
      slot.onFile?.({ uri: asset.uri, name: asset.fileName ?? `${slot.name}.jpg`, mimeType: asset.mimeType ?? 'image/jpeg', size: asset.fileSize ?? 0 });
      try {
        slot.onChange(await uploadDriverImage(asset, folder, slot.name, setProgress));
      } finally {
        onBusyChange(false);
      }
    } catch (e) {
      setFailed(describeUploadError(e));
    } finally {
      setProgress(null);
    }
  };
  return { progress, failed, pick };
}

export function Section({ children }: { children: React.ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

/** One file: its name, where it stands, and the button that takes it. */
export function DocRow({ icon, title, folder, capture, scan, optional, onBusyChange, note, children, ...slot }: FileSlot & {
  icon: IconName;
  title: string;
  folder: string;
  capture: Capture;
  /** A paper that is scanned rather than a photo. */
  scan?: boolean;
  optional?: boolean;
  onBusyChange: (busy: boolean) => void;
  note?: string;
  children?: React.ReactNode;
}) {
  const { progress, failed, pick } = useUpload(title, folder, capture, slot, onBusyChange);
  const locked = useContext(ScanLock);
  const uploading = progress != null;
  const shown = failed || slot.error;
  const saved = !!slot.value && !uploading;
  const action = scan ? (saved ? 'Photo' : 'Scan') : capture === 'camera' ? (saved ? 'Retake' : 'Camera') : saved ? 'Replace' : 'Upload';
  return (
    <View style={styles.doc}>
      <View style={styles.docHead}>
        <View style={[styles.docIcon, saved && styles.docIconSaved]}>
          <Ionicons name={saved ? 'checkmark' : icon} size={16} color={saved ? colors.success : colors.primary} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.docTitle} numberOfLines={2}>{title}</Text>
          <Text style={[styles.docState, saved && { color: colors.success }]}>{uploading ? `Saving ${progress}%` : saved ? 'Saved' : optional ? 'Optional' : 'Required'}</Text>
        </View>
        {saved ? <Text style={styles.view} onPress={() => void Linking.openURL(slot.value)} accessibilityRole="link" accessibilityLabel={`View ${title}`}>View</Text> : null}
        <Pressable onPress={() => void pick()} disabled={locked} hitSlop={6} style={[styles.button, saved && styles.buttonAgain, locked && !uploading && styles.locked]} accessibilityRole="button" accessibilityLabel={`${action} ${title}`}>
          {uploading ? <ActivityIndicator size="small" color={colors.primary} /> : <Text style={[styles.buttonText, saved && { color: colors.ink }]}>{action}</Text>}
        </Pressable>
      </View>
      {note ? <Text style={styles.docNote} accessibilityLiveRegion="polite">{note}</Text> : null}
      {children}
      {shown ? <Text style={styles.error}>{shown}</Text> : null}
    </View>
  );
}

function Side({ side, title, folder, onBusyChange }: { side: FileSlot & { label: string }; title: string; folder: string; onBusyChange: (busy: boolean) => void }) {
  const full = `${title} ${side.label.toLowerCase()}`;
  const { progress, failed, pick } = useUpload(full, folder, 'camera', side, onBusyChange);
  const locked = useContext(ScanLock);
  const uploading = progress != null;
  const shown = failed || side.error;
  const saved = !!side.value && !uploading;
  const action = side.value ? 'Photo' : 'Scan';
  return (
    <View style={[styles.side, saved && styles.sideSaved, !!shown && styles.sideError]}>
      <View style={styles.sideHead}>
        <Text style={styles.sideName}>{side.label}</Text>
        {saved ? <Text style={styles.sideView} onPress={() => void Linking.openURL(side.value)} accessibilityRole="link" accessibilityLabel={`View ${full}`}>View</Text> : null}
      </View>
      <Text style={[styles.sideState, saved && { color: colors.success }]}>{uploading ? `Saving ${progress}%` : saved ? 'Saved' : 'Not scanned'}</Text>
      <Pressable onPress={() => void pick()} disabled={locked} hitSlop={6} style={[styles.sideButton, saved && styles.buttonAgain, locked && !uploading && styles.locked]} accessibilityRole="button" accessibilityLabel={`${action} ${full}`}>
        {uploading ? <ActivityIndicator size="small" color={colors.primary} /> : (
          <>
            <Ionicons name="camera-outline" size={13} color={saved ? colors.ink : colors.primary} />
            <Text style={[styles.buttonText, saved && { color: colors.ink }]}>{action}</Text>
          </>
        )}
      </Pressable>
      {shown ? <Text style={styles.sideErrorText}>{shown}</Text> : null}
    </View>
  );
}

/** A paper with two sides: its name, then Front and Back, each scanned with the camera. */
export function FrontBackRow({ icon, title, folder, sides, note, onBusyChange }: {
  icon: IconName;
  title: string;
  folder: string;
  sides: [FileSlot & { label: 'Front' | 'Back' }, FileSlot & { label: 'Front' | 'Back' }];
  note?: string;
  onBusyChange: (busy: boolean) => void;
}) {
  return (
    <View style={styles.pairBox}>
      <View style={styles.pairHead}>
        <Ionicons name={icon} size={15} color={colors.primary} />
        <Text style={styles.docTitle}>{title}</Text>
      </View>
      <View style={styles.sides}>
        {sides.map((side) => <Side key={side.name} side={side} title={title} folder={folder} onBusyChange={onBusyChange} />)}
      </View>
      {note ? <ScanNote note={note} /> : null}
    </View>
  );
}

function BoxLabel({ label, required }: { label: string; required?: boolean }) {
  return (
    <View style={styles.boxLabelSlot} pointerEvents="none">
      <Text style={styles.boxLabel} numberOfLines={1}>{label}{required ? <Text style={{ color: colors.primary }}> *</Text> : null}</Text>
    </View>
  );
}

/** A text box with its label inside, above what is typed. */
export function BoxInput({ label, required, error, hint, ...input }: TextInputProps & { label: string; required?: boolean; error?: string; hint?: string }) {
  return (
    <View style={styles.field}>
      <View style={[styles.box, !!error && styles.boxError, input.editable === false && styles.boxOff]}>
        <TextInput placeholderTextColor={colors.faint} style={styles.input} accessibilityLabel={label} {...input} />
        <BoxLabel label={label} required={required} />
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

const dateOf = (iso: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** A date box in the same shape as a text box. Only a date still to come can be chosen. */
export function BoxDate({ label, required, value, onChange, error }: { label: string; required?: boolean; value: string; onChange: (iso: string) => void; error?: string }) {
  const open = () => {
    const tomorrow = new Date(Date.now() + 86_400_000);
    DateTimePickerAndroid.open({
      value: dateOf(value) ?? tomorrow,
      mode: 'date',
      minimumDate: tomorrow,
      onChange: (event, date) => {
        if (event.type === 'set' && date) onChange(isoOf(date));
      },
    });
  };
  return (
    <View style={styles.field}>
      <Pressable onPress={open} style={[styles.box, !!error && styles.boxError]} accessibilityRole="button" accessibilityLabel={label}>
        <Text style={[styles.dateText, !value && { color: colors.faint }]}>{value ? displayDate(value) : 'Choose date'}</Text>
        <BoxLabel label={label} required={required} />
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: 10, marginBottom: 4, paddingTop: 11, paddingHorizontal: 12, paddingBottom: 1, borderRadius: 16, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: colors.white },
  doc: { marginBottom: 10 },
  docHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  docIcon: { width: 33, height: 33, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  docIconSaved: { backgroundColor: colors.successSoft },
  docTitle: { flexShrink: 1, fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: colors.ink },
  docState: { fontSize: 11, fontWeight: '600', color: colors.muted, marginTop: 1 },
  docNote: { marginTop: 8, fontSize: 11.5, lineHeight: 16, fontWeight: '600', color: colors.ink },
  view: { fontSize: 11.5, fontWeight: '700', color: colors.primary, paddingVertical: 8 },
  button: { minWidth: 68, height: 30, paddingHorizontal: 12, borderRadius: 999, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.primary },
  buttonAgain: { borderColor: colors.border },
  buttonText: { fontSize: 11.5, fontWeight: '700', color: colors.primary },
  locked: { opacity: 0.4 },
  pairBox: { marginBottom: 9 },
  pairHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginBottom: 6 },
  sides: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  side: { flex: 1, minWidth: 0, borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.white, paddingHorizontal: 8, paddingTop: 5, paddingBottom: 7 },
  sideSaved: { backgroundColor: colors.successSoft, borderColor: colors.successBorder },
  sideError: { borderColor: colors.primary },
  sideHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  sideName: { fontSize: 12, lineHeight: 17, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  sideView: { position: 'absolute', right: 0, top: 0, fontSize: 11, lineHeight: 17, fontWeight: '700', color: colors.primary },
  sideState: { fontSize: 10, lineHeight: 15, fontWeight: '600', color: colors.muted, textAlign: 'center', marginBottom: 5 },
  sideButton: { height: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 999, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.white },
  sideErrorText: { fontSize: 10.5, lineHeight: 15, color: colors.primaryDark, textAlign: 'center', marginTop: 5 },
  field: { marginBottom: 9 },
  box: { minHeight: 54, justifyContent: 'center', borderWidth: 1, borderColor: colors.field, borderRadius: 12, backgroundColor: colors.white, paddingHorizontal: 12 },
  boxError: { borderColor: colors.primary },
  boxOff: { backgroundColor: colors.bg, borderColor: colors.border },
  boxLabelSlot: { position: 'absolute', top: 6, left: 12, right: 12 },
  boxLabel: { fontSize: 10.5, lineHeight: 15, fontWeight: '600', color: colors.ink, textAlign: 'center' },
  input: { width: '100%', textAlign: 'center', paddingHorizontal: 0, paddingTop: 21, paddingBottom: 5, fontSize: 14, color: colors.ink },
  dateText: { textAlign: 'center', paddingTop: 23, paddingBottom: 7, fontSize: 14, color: colors.ink },
  error: { fontSize: 11.5, lineHeight: 16, color: colors.primaryDark, textAlign: 'center', marginTop: 5 },
  hint: { fontSize: 11, lineHeight: 16, color: colors.muted, textAlign: 'center', marginTop: 5 },
});
