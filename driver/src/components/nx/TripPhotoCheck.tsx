// The trip's photo check, done right on the trip page, one step at a time: each photo the office asks for (selfie, vehicle
// front), the starting odometer (photo and reading), then a review that submits it. A step opens once the ones before it
// are done. On web the reading is filled from the odometer photo when it can be read. What is done is kept on the phone, so a
// refresh comes back to the same step.
// The server's capture session starts with the first photo, and a new one replaces it once it has expired.
import React, { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './Text';
import { NxIcon, type NxIconName } from './Icon';
import { NxButton, NxFormError } from './primitives';
import { useShell } from './Shell';
import { CaptureModal } from '../../screens/PreTripScreen';
import { ActionError } from '../../services/callables';
import { canReadOdometer, scanOdometer } from '../../services/odometerScan';
import { acknowledgeAssignment } from '../../services/partnerRequests';
import { clearTripCheck, keepablePhoto, loadTripCheck, saveTripCheck } from '../../services/tripCheckDraft';
import { SLOTS, createCaptureSession, finalizeVehicleVerification, finalizeVehicleVerificationTest, getTripCheckPlan, type CaptureSession, type Slot } from '../../services/verificationService';
import { useDriverData } from '../../context/DriverData';
import { describeError } from '../../utils/retry';
import { nx } from '../../theme/nx';

const expired = (s: CaptureSession) => s.expiresAtMs <= Date.now();
const message = (e: unknown, fallback: string) => (e instanceof ActionError ? e.message : describeError(e, fallback));

type StepKey = Slot | 'confirm';
const LOOK: Record<Slot, { short: string; title: string; about: string; ready: string; icon: NxIconName; button: string }> = {
  selfie: { short: 'Selfie', title: 'Driver Selfie', about: 'Ensure your face is clearly visible in good lighting', ready: 'Front camera ready', icon: 'user', button: 'Take Selfie Photo' },
  front: { short: 'Vehicle', title: 'Vehicle Front', about: 'Capture the front view with the number plate clearly visible', ready: 'Rear camera ready', icon: 'car', button: 'Take Vehicle Photo' },
  odometer: { short: 'Odometer', title: 'Starting Odometer', about: 'Capture the meter photo and confirm the starting km', ready: 'Rear camera ready', icon: 'camera', button: 'Tap to Take Odometer Photo' },
};

export function TripPhotoCheck({ tripId, submitLabel = 'Proceed to Pickup', onPhotoStep }: { tripId: string; submitLabel?: string; /** Given by a page that lets the selfie or vehicle photo fill the height left on screen. */ onPhotoStep?: (on: boolean) => void }) {
  const { notify } = useShell();
  const { account } = useDriverData();
  const testAccount = account.driver.photoCheckTest === true;
  const driverId = account.driver.id;
  const [session, setSession] = useState<CaptureSession | null>(null);
  const [photos, setPhotos] = useState<Partial<Record<Slot, string>>>({});
  const [reading, setReading] = useState('');
  const [capturing, setCapturing] = useState<Slot | null>(null);
  const [opening, setOpening] = useState<Slot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [scanNote, setScanNote] = useState('');
  const [wanted, setWanted] = useState(0);
  // The camera and the saving wait until what was kept for this trip has been read.
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    let alive = true;
    void loadTripCheck(driverId, tripId).then((draft) => {
      if (!alive) return;
      if (draft) {
        setSession(draft.session);
        setPhotos(draft.photos);
        setReading(draft.reading);
        setWanted(draft.step);
      }
      setRestored(true);
    });
    return () => {
      alive = false;
    };
  }, [driverId, tripId]);

  useEffect(() => {
    if (!restored || (!session && !reading && !wanted)) return;
    void saveTripCheck(driverId, tripId, { session, photos, reading, step: wanted });
  }, [restored, driverId, tripId, session, photos, reading, wanted]);

  // The server no longer takes this session's photos: they have to be taken again.
  const dropIfDead = (s: CaptureSession, e: unknown) => {
    const why = e instanceof ActionError ? (e.details as { reason?: string } | undefined)?.reason : undefined;
    if (!expired(s) && why !== 'session-closed' && why !== 'session-expired') return;
    setSession(null);
    setPhotos({});
  };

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
  // In order: the selfie, then the vehicle front, then the odometer photo and its reading. A test account may type it without photos.
  const odometerOpen = allTaken || testAccount;

  // The odometer step is always there: the reading is typed even when the check asks for no odometer photo.
  const odometerPhoto = steps.some((s) => s.slot === 'odometer');
  const keys: StepKey[] = [...steps.map((s) => s.slot).filter((k) => k !== 'odometer'), 'odometer', 'confirm'];
  const done = (k: StepKey) => {
    if (k === 'confirm') return false;
    if (k === 'odometer') return (!odometerPhoto || !!photos.odometer || testAccount) && readingNum > 0;
    return !!photos[k] || testAccount;
  };
  // The driver cannot pass an unfinished step; photos lost with an expired session bring the page back to the first missing one.
  const firstOpen = keys.findIndex((k) => !done(k));
  const furthest = firstOpen < 0 ? keys.length - 1 : firstOpen;
  const index = Math.min(wanted, furthest);
  const current = keys[index]!;
  const photoStep = current === 'selfie' || current === 'front';
  useEffect(() => onPhotoStep?.(photoStep), [onPhotoStep, photoStep]);
  // The photo takes what the screen has left, so the buttons stay in view without scrolling.
  const photoSize = onPhotoStep ? styles.fill : styles.fixed;
  const goTo = (k: StepKey) => {
    setError('');
    setWanted(keys.indexOf(k));
  };

  const take = async (slot: Slot) => {
    if (!restored || opening || busy) return;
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

  // Web only: only a number the reader found beside "km" is filled, so the date printed on the photo is never taken for it.
  const readFrom = async (uri: string) => {
    if (!canReadOdometer) return;
    const out = await scanOdometer(uri).catch(() => null);
    if (!out?.ok || !out.reading.labelled) return;
    setReading((typed) => typed || out.reading.km);
    setScanNote('Read from the photo. Check it matches the dashboard.');
  };

  const submit = async () => {
    if (!session || !allTaken || !(readingNum > 0)) return;
    setError('');
    setBusy(true);
    try {
      await finalizeVehicleVerification(session.sessionId, readingNum);
      void clearTripCheck(driverId, tripId);
      notify('ok', 'Photo check submitted.');
    } catch (e) {
      setError(message(e, 'Could not submit the photos.'));
      dropIfDead(session, e);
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
      void clearTripCheck(driverId, tripId);
      notify('ok', 'Photo check submitted (test mode).');
    } catch (e) {
      setError(message(e, 'Could not submit the test check.'));
      setBusy(false);
    }
  };

  const slotOf = (k: Slot) => SLOTS.find((x) => x.slot === k)!;
  const takeLabel = (k: Slot) => `${photos[k] ? 'Retake' : 'Take'} ${slotOf(k).label} photo`;
  const nextKey = keys[index + 1];
  const nextTitle = nextKey === 'confirm' ? 'Next: Review' : nextKey ? nextKey === 'front' ? 'Next' : `Next: ${LOOK[nextKey].short}` : '';
  // Once a selfie or vehicle photo is taken, only Retake and Next are offered.
  const shot = (current === 'selfie' || current === 'front') && !!photos[current];

  const preview = (k: Slot, short?: boolean) => (
    <View style={[styles.preview, short ? { height: 100 } : photoSize]}>
      <Image source={{ uri: photos[k] }} style={styles.previewImage} resizeMode="cover" accessibilityLabel={`${slotOf(k).label} photo`} />
      <View style={styles.liveChip}>
        <View style={styles.liveDot} />
        <Text style={styles.liveText}>Captured live</Text>
      </View>
    </View>
  );

  const retake = (k: Slot, over?: boolean) => (
    <Pressable style={[styles.retake, over && styles.retakeOver]} disabled={busy || !!opening} onPress={() => void take(k)} accessibilityRole="button" accessibilityLabel={takeLabel(k)}>
      <NxIcon name="refresh" size={13} color={nx.tripInk} />
      <Text style={styles.retakeText}>Retake</Text>
    </Pressable>
  );

  const heading = (title: string, about: string) => (
    <>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.about}>{about}</Text>
    </>
  );

  return (
    <>
      {current === 'selfie' || current === 'front' ? (
        <>
          {heading(LOOK[current].title, LOOK[current].about)}
          {photos[current] ? (
            preview(current)
          ) : (
            <View style={[styles.empty, photoSize]}>
              <View style={styles.emptyIcon}>
                <NxIcon name={LOOK[current].icon} size={20} color={nx.red} />
              </View>
              <Text style={styles.emptyTitle}>{LOOK[current].ready}</Text>
              <Text style={styles.emptyText}>{slotOf(current).hint}</Text>
            </View>
          )}
        </>
      ) : null}

      {current === 'odometer' ? (
        <>
          {heading(LOOK.odometer.title, odometerPhoto ? LOOK.odometer.about : 'Confirm the starting km on the meter')}
          {!odometerPhoto ? null : photos.odometer ? (
            <View>
              {preview('odometer', true)}
              {retake('odometer', true)}
            </View>
          ) : (
            <Pressable style={[styles.empty, styles.emptyShort]} disabled={busy || !!opening} onPress={() => void take('odometer')} accessibilityRole="button" accessibilityLabel={takeLabel('odometer')}>
              <View style={styles.emptyIcon}>
                <NxIcon name="camera" size={18} color={nx.red} />
              </View>
              <Text style={styles.emptyAction}>{opening === 'odometer' ? 'Opening…' : LOOK.odometer.button}</Text>
            </Pressable>
          )}
          <Text style={styles.odoLabel}>Starting odometer reading</Text>
          <View style={styles.odoBox}>
            <TextInput
              value={reading}
              onChangeText={(t) => {
                setReading(t.replace(/\D/g, '').slice(0, 7));
                setScanNote('');
                // Typing keeps the driver on this step until they press Next.
                setWanted(index);
              }}
              keyboardType="number-pad"
              placeholder={odometerOpen ? 'e.g. 48210' : 'Take the photo first'}
              editable={odometerOpen}
              placeholderTextColor="#8A909B"
              accessibilityLabel="Starting odometer reading"
              style={styles.odoInput}
            />
            <View style={styles.odoUnitWrap}>
              <Text style={styles.odoUnit}>km</Text>
            </View>
          </View>
          {scanNote ? <Text style={styles.scanNote}>{scanNote}</Text> : null}
        </>
      ) : null}

      {current === 'confirm' ? (
        <>
          {heading('Review & Start Procedure', 'Tap any item to edit before you continue')}
          <View style={styles.tiles}>
            {keys.map((k) =>
              k === 'confirm' || (k === 'odometer' && !odometerPhoto) ? null : (
                <Pressable key={k} style={styles.tile} disabled={busy} onPress={() => goTo(k)} accessibilityRole="button" accessibilityLabel={`Edit ${slotOf(k).label}`}>
                  <View style={styles.tilePhoto}>
                    {photos[k] ? <Image source={{ uri: photos[k] }} style={styles.previewImage} resizeMode="cover" /> : <NxIcon name={LOOK[k].icon} size={20} color={nx.red} />}
                  </View>
                  <Text style={styles.tileName}>{LOOK[k].short}</Text>
                  <Text style={styles.tileEdit}>Edit</Text>
                </Pressable>
              ),
            )}
          </View>
          <View style={styles.kmRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.kmLabel}>Starting odometer</Text>
              <Text style={styles.kmValue}>{`${readingNum.toLocaleString('en-IN')} km`}</Text>
            </View>
            <Pressable style={styles.change} disabled={busy} onPress={() => goTo('odometer')} accessibilityRole="button" accessibilityLabel="Change the starting odometer reading">
              <Text style={styles.changeText}>Change</Text>
            </Pressable>
          </View>
        </>
      ) : null}

      <View style={styles.foot}>
        {shot ? null : (
          <View style={styles.cameraOnly}>
            <NxIcon name="shield" size={13} color={nx.muted} />
            <Text style={styles.hint}>Live camera only · Gallery upload unavailable</Text>
          </View>
        )}
        <NxFormError message={error} />
        <View style={styles.actions}>
          {index > 0 && !shot ? (
            <Pressable style={styles.back} disabled={busy} onPress={() => goTo(keys[index - 1]!)} accessibilityRole="button" accessibilityLabel="Previous step">
              <NxIcon name="back" size={16} color={nx.tripInk} />
            </Pressable>
          ) : null}
          {current === 'selfie' || current === 'front' ? (
            photos[current] ? (
              <>
                {retake(current)}
                <NxButton title={nextTitle} trailingIcon="chevron" onPress={() => goTo(nextKey!)} style={styles.grow} />
              </>
            ) : (
              <NxButton title={opening === current ? 'Opening…' : LOOK[current].button} accessibilityLabel={takeLabel(current)} icon="camera" disabled={busy || !!opening} onPress={() => void take(current)} style={styles.grow} />
            )
          ) : null}
          {current === 'odometer' ? <NxButton title="Next: Review" trailingIcon="chevron" disabled={!done('odometer')} onPress={() => goTo('confirm')} style={styles.grow} /> : null}
          {current === 'confirm' ? <NxButton title={busy ? 'Submitting…' : submitLabel} trailingIcon="arrow" loading={busy} disabled={!allTaken || !(readingNum > 0)} onPress={() => void submit()} style={styles.grow} /> : null}
        </View>
        {testAccount && (current === 'selfie' || current === 'front') && !photos[current] ? (
          <NxButton compact title="Test mode · Skip photo" variant="ghost" onPress={() => goTo(nextKey!)} style={{ marginTop: 6 }} />
        ) : null}
        {testAccount && (current === 'odometer' || current === 'confirm') ? (
          <NxButton title="Test mode · Submit without photos" variant="secondary" disabled={busy || !(readingNum > 0)} onPress={() => void submitTest()} style={{ marginTop: 8 }} />
        ) : null}
      </View>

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
            if (slot === 'odometer') void readFrom(uri);
            // Swap in the copy that survives a refresh, unless the photo was retaken meanwhile.
            void keepablePhoto(uri).then((kept) => setPhotos((p) => (p[slot] === uri ? { ...p, [slot]: kept } : p)));
          }}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 13.5, lineHeight: 18, fontWeight: '700', color: nx.tripInk, textAlign: 'center' },
  about: { marginBottom: 6, fontSize: 10.5, lineHeight: 14, color: nx.tripMuted, textAlign: 'center' },
  empty: { alignItems: 'center', justifyContent: 'center', padding: 8, borderRadius: 14, borderWidth: 2, borderStyle: 'dashed', borderColor: '#F7CDD3', backgroundColor: '#FFF8F9' },
  emptyShort: { minHeight: 74 },
  emptyIcon: { width: 34, height: 34, borderRadius: 17, marginBottom: 4, backgroundColor: nx.redFill, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 12, fontWeight: '600', color: nx.tripInk, textAlign: 'center' },
  emptyText: { marginTop: 2, fontSize: 10.5, lineHeight: 15, color: nx.tripMuted, textAlign: 'center' },
  emptyAction: { fontSize: 12, fontWeight: '700', color: nx.tripRed, textAlign: 'center' },
  preview: { borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: nx.line, backgroundColor: nx.page },
  previewImage: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  fill: { flexGrow: 1, flexBasis: 80, minHeight: 80 },
  fixed: { height: 150 },
  liveChip: { position: 'absolute', top: 8, left: 8, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 12, backgroundColor: nx.white },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: nx.green },
  liveText: { fontSize: 10, fontWeight: '700', color: nx.green },
  retake: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: 38, paddingHorizontal: 13, borderRadius: 11, backgroundColor: nx.page },
  retakeText: { fontSize: 11.5, fontWeight: '700', color: nx.tripInk },
  retakeOver: { position: 'absolute', right: 8, bottom: 8, minHeight: 30, paddingHorizontal: 10, borderRadius: 8, backgroundColor: nx.white },
  odoLabel: { marginTop: 7, marginBottom: 4, fontSize: 11, fontWeight: '700', color: nx.tripMuted },
  odoBox: { flexDirection: 'row', alignItems: 'center', minHeight: 40, paddingLeft: 12, paddingRight: 10, borderWidth: 1, borderColor: nx.fieldLine, borderRadius: 10, backgroundColor: nx.white },
  odoInput: { flex: 1, minWidth: 0, fontSize: 16, fontWeight: '700', color: nx.tripInk, paddingVertical: 6, width: '100%' },
  odoUnitWrap: { alignSelf: 'stretch', justifyContent: 'center', marginLeft: 8, paddingLeft: 10, borderLeftWidth: 1, borderLeftColor: nx.line },
  odoUnit: { fontSize: 12, fontWeight: '700', color: nx.tripMuted },
  scanNote: { marginTop: 6, fontSize: 10.5, lineHeight: 15, color: nx.tripMuted, textAlign: 'center' },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, minWidth: 0, alignItems: 'center', padding: 6, borderRadius: 12, borderWidth: 1, borderColor: nx.line, backgroundColor: nx.white },
  tilePhoto: { alignSelf: 'stretch', height: 62, borderRadius: 8, overflow: 'hidden', backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  tileName: { marginTop: 5, fontSize: 11, fontWeight: '700', color: nx.tripInk },
  tileEdit: { fontSize: 10, fontWeight: '700', color: nx.tripRed },
  kmRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10, padding: 11, borderRadius: 12, borderWidth: 1, borderColor: nx.line, backgroundColor: nx.page },
  kmLabel: { fontSize: 10.5, color: nx.tripMuted },
  kmValue: { fontSize: 16, fontWeight: '700', color: nx.tripInk },
  change: { minHeight: 30, justifyContent: 'center', paddingHorizontal: 11, borderRadius: 8, backgroundColor: nx.redSoft },
  changeText: { fontSize: 11, fontWeight: '700', color: nx.tripRed },
  foot: { marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: nx.line },
  cameraOnly: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginBottom: 6 },
  hint: { fontSize: 10.5, lineHeight: 15, color: nx.muted },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  back: { width: 38, minHeight: 38, borderRadius: 11, backgroundColor: nx.page, alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1, minHeight: 38 },
});
