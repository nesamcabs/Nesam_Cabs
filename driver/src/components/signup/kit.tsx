// The pieces of the sign-up forms, drawn like the vendor app's Add driver and Register vehicle forms (vendor
// components/fleet): a card for each part, a row for each file (Upload or Scan), front and back side by side, and boxes
// with their label inside.
import React, { createContext, useContext, useState } from 'react';
import { Platform, ActivityIndicator, Linking, Pressable, StyleSheet, View, type TextInputProps } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Text, TextInput } from '../nx/Text';
import { choosePhotoSource } from '../photoSource';
import { describeUploadError, pickImage, pickPdf, uploadDriverImage, uploadDriverPdf } from '../../services/storageService';
import type { LocalFile } from '../../services/docScan';
import { displayDate } from '../forms';
import { ScanNote } from './ScanResult';
import { colors } from './look';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** While one file is being saved or read, no other can be started. */
export const ScanLock = createContext(false);

/** `camera`: a selfie, the camera only. `choose`: a paper or a photo, from the camera or the gallery. */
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
  /** `pdf`: a PDF file is chosen, whatever the row otherwise takes. */
  const pick = async (pdf?: 'pdf') => {
    if (progress != null) return;
    const source = pdf ? null : capture === 'camera' ? 'camera' : Platform.OS === 'web' ? 'library' : await choosePhotoSource(label);
    if (!pdf && !source) return;
    setFailed('');
    try {
      const document = pdf ? await pickPdf() : null;
      const asset = source ? await pickImage(source) : null;
      if (!document && !asset) return;
      setProgress(0);
      onBusyChange(true);
      slot.onFile?.(document ?? { uri: asset!.uri, name: asset!.fileName ?? `${slot.name}.jpg`, mimeType: asset!.mimeType ?? 'image/jpeg', size: asset!.fileSize ?? 0 });
      try {
        slot.onChange(document ? await uploadDriverPdf(document, folder, slot.name, setProgress) : await uploadDriverImage(asset!, folder, slot.name, setProgress));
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

/** `list`: file rows only, divided by lines, as on the vendor app's vehicle form. */
export function Section({ list, children }: { list?: boolean; children: React.ReactNode }) {
  return (
    <View style={[styles.card, list && styles.cardList]}>
      {list ? <View style={styles.listBody}>{children}</View> : children}
    </View>
  );
}

/** One file: its name, where it stands, and the button that takes it. */
export function DocRow({ icon, title, folder, capture, scan, pdf, optional, onBusyChange, note, flat, children, ...slot }: FileSlot & {
  icon: IconName;
  title: string;
  folder: string;
  capture: Capture;
  /** A paper that is scanned rather than a photo. */
  scan?: boolean;
  /** The paper may also come as a PDF (web only for now). */
  pdf?: boolean;
  optional?: boolean;
  onBusyChange: (busy: boolean) => void;
  note?: string;
  /** A row of a `list` card, as the vendor form draws it: no state line or View link, a line above it, and a soft red ground while something is wrong. */
  flat?: boolean;
  children?: React.ReactNode;
}) {
  const { progress, failed, pick } = useUpload(title, folder, scan ? 'choose' : capture, slot, onBusyChange);
  const locked = useContext(ScanLock);
  const uploading = progress != null;
  const shown = failed || slot.error;
  const saved = !!slot.value && !uploading;
  const action = scan ? (saved ? 'Photo' : 'Scan') : capture === 'camera' ? (saved ? 'Retake' : 'Camera') : saved ? 'Replace' : 'Upload';
  return (
    <View style={[styles.doc, flat && styles.docFlat, flat && !!shown && styles.docFlatError]}>
      <View style={styles.docHead}>
        <View style={[styles.docIcon, saved && !flat && styles.docIconSaved]}>
          <Ionicons name={saved && !flat ? 'checkmark' : icon} size={16} color={saved && !flat ? colors.success : colors.primary} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.docTitle} numberOfLines={2}>{title}</Text>
          {flat && !uploading ? null : <Text style={[styles.docState, saved && { color: colors.success }]}>{uploading ? `Saving ${progress}%` : saved ? 'Saved' : optional ? 'Optional' : 'Required'}</Text>}
        </View>
        {saved && !flat ? <Text style={styles.view} onPress={() => void Linking.openURL(slot.value)} accessibilityRole="link" accessibilityLabel={`View ${title}`}>View</Text> : null}
        {pdf && Platform.OS === 'web' && !uploading ? (
          <Pressable onPress={() => void pick('pdf')} disabled={locked} hitSlop={6} style={[styles.button, styles.buttonAgain, styles.buttonPdf, locked && styles.locked]} accessibilityRole="button" accessibilityLabel={`Choose a PDF for ${title}`}>
            <Text style={[styles.buttonText, { color: colors.ink }]}>PDF</Text>
          </Pressable>
        ) : null}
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
  const { progress, failed, pick } = useUpload(full, folder, 'choose', side, onBusyChange);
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

/** A paper with two sides: its name, then Front and Back, each from the camera or the gallery. */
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

/** Asks for a date still to come. */
function pickFutureDate(value: string, onChange: (iso: string) => void) {
  const tomorrow = new Date(Date.now() + 86_400_000);
  DateTimePickerAndroid.open({
    value: dateOf(value) ?? tomorrow,
    mode: 'date',
    minimumDate: tomorrow,
    onChange: (event, date) => {
      if (event.type === 'set' && date) onChange(isoOf(date));
    },
  });
}

/** "Valid till" inside a document's own row: the words on the left, the date button on the right. */
export function InlineDate({ label, value, onChange, error }: { label: string; value: string; onChange: (iso: string) => void; error?: string }) {
  return (
    <View style={styles.until}>
      <View style={styles.untilRow}>
        <Text style={styles.untilLabel}>Valid till<Text style={{ color: colors.primary }}> *</Text></Text>
        <Pressable onPress={() => pickFutureDate(value, onChange)} style={[styles.untilBox, !!error && styles.boxError]} accessibilityRole="button" accessibilityLabel={label}>
          <Ionicons name="calendar-outline" size={14} color={colors.primary} />
          <Text style={[styles.untilText, !value && { color: colors.faint }]}>{value ? displayDate(value) : 'Select date'}</Text>
          <Ionicons name="chevron-down" size={12} color={colors.muted} />
        </Pressable>
      </View>
      {error ? <Text style={[styles.error, { textAlign: 'right' }]}>{error}</Text> : null}
    </View>
  );
}

/** A date box in the same shape as a text box. Only a date still to come can be chosen. */
export function BoxDate({ label, required, value, onChange, error }: { label: string; required?: boolean; value: string; onChange: (iso: string) => void; error?: string }) {
  const open = () => pickFutureDate(value, onChange);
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
  card: { marginTop: 8, marginBottom: 4, paddingTop: 8, paddingHorizontal: 10, paddingBottom: 1, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  cardList: { paddingTop: 0, paddingBottom: 0, paddingHorizontal: 0, overflow: 'hidden' },
  // Pulled up by one point, so the first row's line does not double the card's top edge.
  listBody: { marginTop: -1 },
  docFlat: { marginBottom: 0, paddingVertical: 8, paddingHorizontal: 10, borderTopWidth: 1, borderTopColor: colors.border },
  docFlatError: { backgroundColor: colors.primarySoft },
  until: { marginTop: 6 },
  untilRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingLeft: 38 },
  untilLabel: { flexShrink: 1, fontSize: 11.5, fontWeight: '600', color: colors.ink },
  untilBox: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 32, minWidth: 148, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderColor: colors.field, backgroundColor: colors.white },
  untilText: { flex: 1, fontSize: 12, color: colors.ink },
  doc: { marginBottom: 7 },
  docHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  docIcon: { width: 28, height: 28, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  docIconSaved: { backgroundColor: colors.successSoft },
  docTitle: { flexShrink: 1, fontSize: 12, lineHeight: 16, fontWeight: '700', color: colors.ink },
  docState: { fontSize: 10, fontWeight: '600', color: colors.muted, marginTop: 1 },
  docNote: { marginTop: 8, fontSize: 11.5, lineHeight: 16, fontWeight: '600', color: colors.ink },
  view: { fontSize: 11.5, fontWeight: '700', color: colors.primary, paddingVertical: 8 },
  button: { minWidth: 60, height: 26, paddingHorizontal: 12, borderRadius: 999, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.primary },
  buttonAgain: { borderColor: colors.border },
  buttonPdf: { minWidth: 44, paddingHorizontal: 9 },
  buttonText: { fontSize: 11, fontWeight: '700', color: colors.primary },
  locked: { opacity: 0.4 },
  pairBox: { marginBottom: 7 },
  pairHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginBottom: 4 },
  sides: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  side: { flex: 1, minWidth: 0, borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.white, paddingHorizontal: 8, paddingTop: 3, paddingBottom: 5 },
  sideSaved: { backgroundColor: colors.successSoft, borderColor: colors.successBorder },
  sideError: { borderColor: colors.primary },
  sideHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  sideName: { fontSize: 11.5, lineHeight: 15, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  sideView: { position: 'absolute', right: 0, top: 0, fontSize: 11, lineHeight: 17, fontWeight: '700', color: colors.primary },
  sideState: { fontSize: 10, lineHeight: 13, fontWeight: '600', color: colors.muted, textAlign: 'center', marginBottom: 3 },
  sideButton: { height: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 999, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.white },
  sideErrorText: { fontSize: 10.5, lineHeight: 15, color: colors.primaryDark, textAlign: 'center', marginTop: 5 },
  field: { marginBottom: 7 },
  box: { minHeight: 43, justifyContent: 'center', borderWidth: 1, borderColor: colors.field, borderRadius: 12, backgroundColor: colors.white, paddingHorizontal: 12 },
  boxError: { borderColor: colors.primary },
  boxOff: { backgroundColor: colors.bg, borderColor: colors.border },
  boxLabelSlot: { position: 'absolute', top: 3, left: 12, right: 12 },
  boxLabel: { fontSize: 10, lineHeight: 13, fontWeight: '600', color: colors.ink, textAlign: 'center' },
  input: { width: '100%', textAlign: 'center', paddingHorizontal: 0, paddingTop: 16, paddingBottom: 3, fontSize: 13, color: colors.ink },
  dateText: { textAlign: 'center', paddingTop: 18, paddingBottom: 4, fontSize: 13, color: colors.ink },
  error: { fontSize: 11.5, lineHeight: 16, color: colors.primaryDark, textAlign: 'center', marginTop: 5 },
  hint: { fontSize: 11, lineHeight: 16, color: colors.muted, textAlign: 'center', marginTop: 5 },
});
