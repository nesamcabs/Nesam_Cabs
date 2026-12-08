import React, { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './kit/Text';
import { Ionicons } from '@expo/vector-icons';
import { chooseFileSource } from './FileUploadField';
import { PickerError, describePickerError, pickPdfFile, pickScanOrGallery, pickUploadFile, uploadVehicleDocument, type LocalFile } from '../services/storageService';
import { describeDataError } from '../utils/retry';
import { colors, radius, space, type } from '../theme';

function isoToDate(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
function dateToIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function displayDate(iso: string): string {
  const d = isoToDate(iso);
  return d ? d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
}
export function todayIso(): string {
  return dateToIso(new Date());
}

/** Pick a file and upload it as one vehicle document; `onChange` receives its download URL. */
export function useDocUpload({ label, vehicleId, kind, onChange, onBusyChange, folder, camera, onFile, save }: {
  label: string;
  vehicleId: string;
  kind: string;
  onChange: (url: string) => void;
  onBusyChange?: (busy: boolean) => void;
  folder?: 'vehicles' | 'drivers';
  /** A picture only (camera or gallery), not any file. */
  camera?: boolean;
  /** The picture just taken, to be read while it is saved. */
  onFile?: (file: LocalFile) => void;
  /** Keeps the file somewhere else (onboarding papers) and returns what the row holds for it. */
  save?: (file: LocalFile, onProgress: (pct: number) => void) => Promise<string>;
}) {
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState('');

  /** `pdf`: a PDF file is chosen, whatever the row otherwise takes. */
  const pick = async (pdf?: 'pdf') => {
    if (progress != null) return;
    setUploadError('');
    try {
      const file = pdf ? await pickPdfFile() : camera ? await pickScanOrGallery(label) : await pickUploadFile(() => chooseFileSource(label));
      if (!file) return;
      setProgress(0);
      onBusyChange?.(true);
      onFile?.(file);
      onChange(save ? await save(file, setProgress) : await uploadVehicleDocument(vehicleId, kind, file, setProgress, folder));
    } catch (e) {
      setUploadError(e instanceof PickerError ? e.message : (e as { code?: string })?.code ? describeDataError(e) : describePickerError(e));
    } finally {
      setProgress(null);
      onBusyChange?.(false);
    }
  };

  return { progress, uploadError, pick };
}

/** One vehicle document (RC / insurance / permit / FC) uploaded to Storage; value is its download URL. */
export function SingleDocField({
  label,
  vehicleId,
  kind,
  value,
  onChange,
  required,
  error,
  onBusyChange,
  folder,
  centered,
}: {
  label: string;
  vehicleId: string;
  kind: string;
  value: string;
  onChange: (url: string) => void;
  required?: boolean;
  /** Label and box content in the middle, for short popups. */
  centered?: boolean;
  error?: string;
  onBusyChange?: (busy: boolean) => void;
  /** Where in the vendor's storage it goes; vehicle documents by default. */
  folder?: 'vehicles' | 'drivers';
}) {
  const { progress, uploadError, pick } = useDocUpload({ label, vehicleId, kind, onChange, onBusyChange, folder });

  const shown = uploadError || error;
  return (
    <View style={{ marginBottom: space.md }}>
      <Text style={[type.label, { marginBottom: 6 }, centered && styles.middleText]}>
        {label}
        {required ? <Text style={{ color: colors.primary }}> *</Text> : null}
      </Text>
      <Pressable onPress={() => void pick()} style={[styles.field, centered && styles.middle, !!shown && { borderColor: colors.primary }]} accessibilityRole="button" accessibilityLabel={`${value ? 'Replace' : 'Upload'} ${label}`}>
        {progress != null ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Ionicons name={value ? 'checkmark-circle' : 'cloud-upload-outline'} size={20} color={value ? colors.success : colors.muted} />
        )}
        <Text style={[type.body, !centered && { flex: 1 }]}>{progress != null ? `Uploading… ${progress}%` : value ? 'Uploaded' : 'Upload'}</Text>
        {value && progress == null ? (
          <Text style={styles.view} onPress={() => void Linking.openURL(value)} accessibilityRole="link">
            View
          </Text>
        ) : null}      </Pressable>
      {shown ? <Text style={[styles.err, centered && styles.middleText]}>{shown}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    minHeight: 48,
    backgroundColor: colors.card,
  },
  middle: { justifyContent: 'center' },
  middleText: { textAlign: 'center' },
  err: { color: colors.primaryDark,fontSize: 12, marginTop: 4 },
  view: { color: colors.primary, fontWeight: '800' },
});
