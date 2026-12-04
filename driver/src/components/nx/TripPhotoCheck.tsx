// The trip's photo check, done right on the trip page: take each photo from its row, type the odometer, submit.
// The server's capture session starts with the first "Take photo", and a new one replaces it once it has expired.
import React, { useEffect, useState } from 'react';
import { Image, Modal, Pressable, StyleSheet, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text, TextInput } from './Text';
import { NxIcon } from './Icon';
import { NxButton, NxFormError, isHovered } from './primitives';
import { useShell } from './Shell';
import { CaptureModal } from '../../screens/PreTripScreen';
import { ActionError } from '../../services/callables';
import { canReadOdometer, scanOdometer } from '../../services/odometerScan';
import { acknowledgeAssignment } from '../../services/partnerRequests';
import { SLOTS, createCaptureSession, finalizeVehicleVerification, finalizeVehicleVerificationTest, getTripCheckPlan, type CaptureSession, type Slot } from '../../services/verificationService';
import { useDriverData } from '../../context/DriverData';
import { describeError } from '../../utils/retry';
import { nx } from '../../theme/nx';

// The odometer "Take photo" (scan) button is switched off while the photo check is being tested (2 Dec). Set true to bring it back.
const SHOW_ODOMETER_SCAN = false;

const expired = (s: CaptureSession) => s.expiresAtMs <= Date.now();
const message = (e: unknown, fallback: string) => (e instanceof ActionError ? e.message : describeError(e, fallback));

export function TripPhotoCheck({ tripId }: { tripId: string }) {
  const { notify } = useShell();
  const { account } = useDriverData();
  const testAccount = account.driver.photoCheckTest === true;
  const [session, setSession] = useState<CaptureSession | null>(null);
  const [photos, setPhotos] = useState<Partial<Record<Slot, string>>>({});
  const [reading, setReading] = useState('');
  const [capturing, setCapturing] = useState<Slot | null>(null);
  const [opening, setOpening] = useState<Slot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState('');
  // The ⓘ beside a photo's name shows what the photo must look like.
  const [tip, setTip] = useState<Slot | null>(null);

  // The office decides whether this duty asks for a selfie (Admin → Driver verification); until told, it does.
  const [needed, setNeeded] = useState<Slot[] | null>(null);
  const applySlots = (list?: { slot: Slot }[]) => {
    if (list?.length) setNeeded(list.map((x) => x.slot));
  };
  useEffect(() => {
    let alive = true;
    // A server without the setting answers with both photos; a failure keeps both.
    Promise.resolve()
      .then(() => getTripCheckPlan(tripId))
      .then((plan) => alive && applySlots(plan?.slots))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [tripId]);

  const steps = needed ? SLOTS.filter((s) => needed.includes(s.slot)) : SLOTS;
  const readingNum = Number(reading);
  const allTaken = steps.every((s) => photos[s.slot]);
  // In order: the selfie, then the vehicle front, then the odometer. A test account may type it without photos.
  const odometerOpen = allTaken || testAccount;

  const take = async (slot: Slot) => {
    if (opening || busy) return;
    setError('');
    if (session && !expired(session)) return setCapturing(slot);
    setOpening(slot);
    try {
      acknowledgeAssignment(tripId, 'acknowledged');
      const next = await createCaptureSession(tripId);
      // Photos of an earlier session no longer count.
      setPhotos({});
      setSession(next);
      applySlots(next.slots);
      // The setting may have changed since the steps were shown: open only a photo this check asks for.
      if (!next.slots || next.slots.some((x) => x.slot === slot)) setCapturing(slot);
    } catch (e) {
      setError(message(e, 'Could not start the photo check.'));
    } finally {
      setOpening(null);
    }
    return undefined;
  };

  const submit = async () => {
    if (!session || !allTaken || !(readingNum > 0)) return;
    setError('');
    setBusy(true);
    try {
      await finalizeVehicleVerification(session.sessionId, readingNum);
      notify('ok', 'Photo check submitted.');
    } catch (e) {
      setError(message(e, 'Could not submit the photos.'));
      if (expired(session)) {
        setSession(null);
        setPhotos({});
      }
      setBusy(false);
    }
  };

  // Test accounts only: finish the check without photos (the server checks the same flag).
  const submitTest = async () => {
    if (!(readingNum > 0) || opening || busy) return;
    setError('');
    setBusy(true);
    try {
      let current = session && !expired(session) ? session : null;
      if (!current) {
        acknowledgeAssignment(tripId, 'acknowledged');
        current = await createCaptureSession(tripId);
        setSession(current);
      }
      await finalizeVehicleVerificationTest(current.sessionId, readingNum);
      notify('ok', 'Photo check submitted (test mode).');
    } catch (e) {
      setError(message(e, 'Could not submit the test check.'));
      setBusy(false);
    }
  };

  return (
    <>
      {steps.map((s, i) => {
        const taken = photos[s.slot];
        // The selfie comes first: the vehicle photo opens once it is taken.
        const waiting = i > 0 && !photos[steps[0]!.slot];
        return (
          <View key={s.slot} style={styles.row}>
            <View style={styles.mark}>
              {taken ? <Image source={{ uri: taken }} style={styles.thumb} accessibilityLabel={`${s.label} photo`} /> : <Text style={styles.markText}>{i + 1}</Text>}
            </View>
            <View style={styles.body}>
              <View style={styles.titleLine}>
                <Text style={styles.title}>{s.label}</Text>
                <Pressable
                  onPress={() => setTip((t) => (t === s.slot ? null : s.slot))}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: tip === s.slot }}
                  accessibilityLabel={`How to take the ${s.label} photo`}
                >
                  <NxIcon name="info" size={14} color={tip === s.slot ? nx.tripRed : nx.tripMuted} />
                </Pressable>
              </View>
              {taken ? <Text style={[styles.hint, { color: nx.green }]}>Captured live</Text> : null}
              {tip === s.slot ? <Text style={styles.tip}>{s.hint}</Text> : null}
            </View>
            <Pressable
              style={(st) => [styles.take, isHovered(st) && !waiting && { backgroundColor: nx.redFill }, (busy || waiting) && { opacity: 0.4 }]}
              disabled={busy || !!opening || waiting}
              onPress={() => void take(s.slot)}
              accessibilityRole="button"
              accessibilityLabel={`${taken ? 'Retake' : 'Take'} ${s.label} photo`}
              hitSlop={7}
            >
              <NxIcon name={taken ? 'refresh' : 'camera'} size={12} color={nx.tripRed} />
              <Text style={styles.takeText}>{opening === s.slot ? 'Opening…' : taken ? 'Retake' : 'Take photo'}</Text>
            </Pressable>
          </View>
        );
      })}
      <View style={styles.odo}>
        <View style={styles.odoLine}>
        <View style={styles.odoBox}>
          <View style={styles.odoField}>
          <Text style={styles.odoLabel} numberOfLines={1}>Starting odometer reading</Text>
          <TextInput
            value={reading}
            onChangeText={(t) => {
              setReading(t.replace(/\D/g, '').slice(0, 7));
              setScanNote('');
            }}
            keyboardType="number-pad"
            placeholder={odometerOpen ? 'e.g. 48210' : 'Take the photos first'}
            editable={odometerOpen}
            placeholderTextColor="#8A909B"
            accessibilityLabel="Starting odometer reading"
            style={styles.odoInput}
          />
          </View>
          <View style={styles.odoUnitWrap}>
            <Text style={styles.odoUnit}>km</Text>
          </View>
        </View>
        {SHOW_ODOMETER_SCAN && canReadOdometer ? (
          <Pressable
            style={(st) => [styles.take, styles.scan, isHovered(st) && { backgroundColor: nx.redFill }, busy && { opacity: 0.4 }]}
            disabled={busy}
            onPress={() => setScanning(true)}
            accessibilityRole="button"
            accessibilityLabel="Take a photo of the odometer to read it"
            hitSlop={7}
          >
            <NxIcon name="camera" size={12} color={nx.tripRed} />
            <Text style={styles.takeText}>Take photo</Text>
          </Pressable>
        ) : null}
        </View>
        {scanNote ? <Text style={styles.scanNote}>{scanNote}</Text> : null}
      </View>
      <View style={styles.cameraOnly}>
        <NxIcon name="shield" size={13} color={nx.muted} />
        <Text style={styles.hint}>Live camera only · Gallery upload unavailable</Text>
      </View>
      <NxFormError message={error} />
      <NxButton title={busy ? 'Submitting…' : 'Submit verification'} trailingIcon="check" loading={busy} disabled={!allTaken || !(readingNum > 0)} onPress={() => void submit()} style={{ marginTop: 12 }} />
      {testAccount ? (
        <NxButton title="Test mode · Submit without photos" variant="secondary" disabled={busy || !(readingNum > 0)} onPress={() => void submitTest()} style={{ marginTop: 8 }} />
      ) : null}

      {scanning ? (
        <OdometerCamera
          onClose={() => setScanning(false)}
          onRead={(km, labelled) => {
            setReading(km);
            setScanNote(labelled ? 'Read from the photo. Check it matches the dashboard.' : 'Read from the photo. Please check it carefully.');
            setScanning(false);
          }}
        />
      ) : null}

      {session && capturing ? (
        <CaptureModal
          key={capturing}
          session={session}
          slot={capturing}
          simple={false}
          onClose={() => setCapturing(null)}
          onDone={(slot, uri) => {
            setPhotos((p) => ({ ...p, [slot]: uri }));
            setCapturing(null);
          }}
        />
      ) : null}
    </>
  );
}

/** A plain back-camera shot of the dashboard. The number is read in the browser; the picture is not kept. */
function OdometerCamera({ onClose, onRead }: { onClose: () => void; onRead: (km: string, labelled: boolean) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const camera = React.useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const shoot = async () => {
    if (!camera.current || busy) return;
    setProblem('');
    setBusy(true);
    try {
      const pic = await camera.current.takePictureAsync({ quality: 0.8, skipProcessing: false, shutterSound: false, imageType: 'jpg' });
      const out = await scanOdometer(pic.uri);
      if (out.ok) onRead(out.reading.km, out.reading.labelled);
      else setProblem(out.message);
    } catch (e) {
      setProblem(message(e, 'Could not take the photo.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible animationType="slide" onRequestClose={() => !busy && onClose()}>
      <SafeAreaView style={styles.camRoot}>
        <View style={styles.camBody}>
          <Pressable style={styles.camBack} onPress={onClose} disabled={busy} accessibilityRole="button" accessibilityLabel="Close camera">
            <NxIcon name="back" size={16} color={nx.muted} />
            <Text style={styles.camBackText}>Back</Text>
          </Pressable>
          <Text style={styles.camTitle}>Photo of the odometer</Text>
          {!permission ? null : !permission.granted ? (
            <View style={styles.camPermission}>
              <NxIcon name="camera" size={34} color={nx.muted} />
              <Text style={[styles.hint, { textAlign: 'center' }]}>NESAM Driver needs the camera to read the odometer.</Text>
              <NxButton title={permission.canAskAgain ? 'Allow camera' : 'Camera is blocked in Settings'} disabled={!permission.canAskAgain} onPress={() => void requestPermission()} />
            </View>
          ) : (
            <>
              <View style={styles.camFrame}>
                <CameraView ref={camera} style={StyleSheet.absoluteFill} facing="back" mode="picture" onCameraReady={() => setReady(true)} />
                <View style={styles.camGuide} pointerEvents="none" />
              </View>
              <Text style={styles.camHint}>Keep the kilometre number inside the box, steady and in good light.</Text>
              <NxFormError message={problem} />
              <NxButton title={busy ? 'Reading…' : 'Take photo'} icon="camera" loading={busy} disabled={!ready} onPress={() => void shoot()} style={{ marginTop: 12 }} />
            </>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scan: { minHeight: 42 },
  odoLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%' },
  scanNote: { marginTop: 6, fontSize: 10.5, lineHeight: 15, color: nx.tripMuted, textAlign: 'center' },
  camRoot: { flex: 1, backgroundColor: nx.page },
  camBody: { flex: 1, width: '100%', maxWidth: 600, alignSelf: 'center', paddingHorizontal: 17, paddingTop: 8, paddingBottom: 16 },
  camBack: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44, alignSelf: 'flex-start' },
  camBackText: { fontSize: 14, color: nx.muted },
  camTitle: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: nx.tripInk },
  camPermission: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 20 },
  camFrame: { width: '100%', aspectRatio: 4 / 3, backgroundColor: '#192025', borderRadius: 18, overflow: 'hidden', marginTop: 16, marginBottom: 10 },
  camGuide: { position: 'absolute', top: '32%', bottom: '32%', left: '10%', right: '10%', borderWidth: 2, borderColor: 'rgba(246,247,249,0.8)', borderRadius: 10 },
  camHint: { fontSize: 12, lineHeight: 18, color: nx.tripMuted, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: nx.line },
  mark: { width: 28, height: 28, borderRadius: 14, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  markText: { fontSize: 11.5, fontWeight: '700', color: nx.red },
  thumb: { width: '100%', height: '100%' },
  body: { flex: 1, minWidth: 0 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { fontSize: 12.5, fontWeight: '600', color: nx.tripInk },
  tip: { marginTop: 6, paddingVertical: 6, paddingHorizontal: 9, borderRadius: 8, backgroundColor: nx.page, fontSize: 10.5, lineHeight: 15, color: nx.tripMuted },
  hint: { fontSize: 10.5, lineHeight: 15, color: nx.muted },
  take: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 30, paddingHorizontal: 10, borderRadius: 8, backgroundColor: nx.redSoft },
  takeText: { fontSize: 11, fontWeight: '700', color: nx.tripRed },
  odo: { alignItems: 'stretch', marginTop: 14 },
  odoField: { flex: 1, minWidth: 0, alignItems: 'flex-start', paddingVertical: 4 },
  odoLabel: { fontSize: 10, fontWeight: '700', color: nx.tripMuted, textAlign: 'left', maxWidth: '100%' },
  odoBox: { flexDirection: 'row', alignItems: 'center', flex: 1, minHeight: 42, paddingLeft: 10, paddingRight: 8, borderWidth: 1, borderColor: nx.fieldLine, borderRadius: 9, backgroundColor: nx.white },
  odoInput: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: '600', color: nx.tripInk, textAlign: 'left', paddingTop: 0, paddingBottom: 0, width: '100%' },
  odoUnitWrap: { alignSelf: 'stretch', justifyContent: 'center', marginLeft: 8, paddingLeft: 8, borderLeftWidth: 1, borderLeftColor: nx.line },
  odoUnit: { fontSize: 11, fontWeight: '600', color: nx.tripMuted },
  cameraOnly: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 12 },
});
