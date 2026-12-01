// The car button on the Drive page:
//   • Owner-cum-Driver: every trip type with its own on / off switch (stored on this phone via drivePrefs).
//   • Vendor Driver (fleet): Fleet Drive Controls — the paired vehicle on one line, then which types are on or off, grouped
//     into Drive live ringing and open fleet-eligible Bookings. Only the NESAM office changes them; nothing can be tapped.
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxDialog } from './Dialog';
import { NxIcon, type NxIconName } from './Icon';
import { NxBadge, NxButton, NxInfo, NxPanel } from './primitives';
import { useDriverData } from '../../context/DriverData';
import { updateDrivePrefs, useDrivePrefs } from '../../services/drivePrefs';
import { TRIP_NAMES } from '../../utils/tripName';
import { nx } from '../../theme/nx';

const DRIVE_TYPES = ['Local', 'Rental'] as const;
const FLEET_BOOKING_TYPES = ['One Way', 'Round Trip', 'Multicity', 'Airport'] as const;

const ABOUT: Record<string, { icon: NxIconName; note: string; fleetNote: string }> = {
  Local: { icon: 'pin', note: 'Pickup and drop in one city', fleetNote: 'City Pickup & Drop · rings while On Duty' },
  Rental: { icon: 'clock', note: 'Hourly packages', fleetNote: 'Hourly packages · rings while On Duty' },
  'One Way': { icon: 'arrow', note: 'Outstation drop', fleetNote: 'Accept open outstation drops for your fleet' },
  'Round Trip': { icon: 'refresh', note: 'Outstation, there and back', fleetNote: 'Accept open or request Round Trips via fleet' },
  Multicity: { icon: 'map', note: 'A tour through several cities', fleetNote: 'Accept open multi-city tours for your fleet' },
  Airport: { icon: 'navigate', note: 'Airport pickup and drop', fleetNote: 'Accept open airport transfers for your fleet' },
};

function PillEyebrow({ label }: { label: string }) {
  return (
    <View style={styles.eyebrowRow}>
      <View style={styles.eyebrowTag}>
        <View style={styles.eyebrowDot} />
        <Text style={styles.eyebrowText}>{label}</Text>
      </View>
    </View>
  );
}

interface RowProps {
  name: string;
  note: string;
  on: boolean;
  first?: boolean;
  /** Without it the row only reports On or Off. */
  onFlip?: () => void;
}

function TripTypeRow({ name, note, on, first, onFlip }: RowProps) {
  const body = (
    <>
      <View style={[styles.icon, on && styles.iconOn]}>
        <NxIcon name={ABOUT[name]!.icon} size={17} color={on ? nx.green : nx.muted} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.name}>{name}</Text>
        <Text style={styles.note}>{note}</Text>
      </View>
      {onFlip ? (
        <View style={[styles.track, on && styles.trackOn]}>
          <View style={[styles.thumb, on && styles.thumbOn]} />
        </View>
      ) : (
        <NxBadge label={on ? 'On' : 'Off'} tone={on ? 'green' : 'neutral'} />
      )}
    </>
  );
  if (!onFlip) {
    return <View style={[styles.row, first && { borderTopWidth: 0 }]} accessible accessibilityLabel={`${name} trips: ${on ? 'on' : 'off'}`}>{body}</View>;
  }
  return (
    <Pressable
      onPress={onFlip}
      style={({ pressed }) => [styles.row, first && { borderTopWidth: 0 }, pressed && { opacity: 0.8 }]}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`${name} trips`}
    >
      {body}
    </Pressable>
  );
}

interface Props {
  driverId: string;
  onClose: () => void;
}

export function TripTypesDialog({ driverId, onClose }: Props) {
  const { account, vehicleMissing, pairedCar, dutyTypesOff, autoOrBike } = useDriverData();
  const { driver, vehicle } = account;
  const fleet = !!driver.vendorId;
  const saved = useDrivePrefs(driverId).off;
  /** The switches as changed here and not yet saved; null until one is touched. */
  const [draft, setDraft] = useState<string[] | null>(null);
  const off = draft ?? saved;
  const changed = TRIP_NAMES.some((name) => off.includes(name) !== saved.includes(name));
  const flip = (name: string) => setDraft(off.includes(name) ? off.filter((x) => x !== name) : [...off, name]);
  // Nothing changes until Save; closing the dialog any other way leaves the switches as they were.
  const done = () => {
    if (changed) void updateDrivePrefs(driverId, (p) => ({ ...p, off }));
    onClose();
  };

  if (fleet) {
    return (
      <FleetDriveControls
        off={dutyTypesOff}
        autoOrBike={autoOrBike}
        onClose={onClose}
        vendorName={driver.vendorName || 'Your fleet'}
        fleetSuspended={driver.fleetSuspended}
        vehicleNumber={pairedCar?.number ?? ''}
        vehicleType={pairedCar?.category ?? ''}
        vehicleMissing={!!vehicleMissing}
      />
    );
  }

  const shownTypes: readonly string[] = autoOrBike ? DRIVE_TYPES : TRIP_NAMES;
  const activeCount = shownTypes.filter((n) => !off.includes(n)).length;
  return (
    <NxDialog
      visible
      onClose={onClose}
      hideHeader
      title="Trip types"
      footer={<NxButton title={changed ? 'Save' : 'Done'} icon={changed ? 'check' : undefined} onPress={done} />}
    >
      <NxPanel style={styles.fleetPanel}>
        <PillEyebrow label="ACTIVE SERVICES" />
        <View style={styles.fleetHead}>
          <View style={styles.fleetCarIcon}>
            <NxIcon name="car" size={18} color={nx.red} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.fleetPlate} numberOfLines={1}>
              {vehicle.vehicleNumber || 'Owner vehicle'}
            </Text>
            <Text style={styles.note} numberOfLines={1}>
              {vehicle.vehicleType || 'Choose which duties ring or appear for you'}
            </Text>
          </View>
          {/* How many are on, on the vehicle's own line. */}
          <NxBadge
            label={`${activeCount} of ${shownTypes.length} on`}
            tone={activeCount === 0 ? 'amber' : 'green'}
          />
        </View>
      </NxPanel>

      <TripGroups
        off={off}
        fleet={false}
        localOnly={autoOrBike}
        onFlip={flip}
      />

      {activeCount === 0 ? <NxInfo tone="amber" style={{ marginTop: 12 }}>Every trip type is off, so no new duties will show.</NxInfo> : null}
    </NxDialog>
  );
}

function TripGroups({ off, fleet, localOnly, onFlip }: { off: string[]; fleet: boolean; /** An auto or bike: no Bookings, so only the types that ring. */ localOnly?: boolean; onFlip?: (name: string) => void }) {
  return (
    <>
      <View style={styles.sectionBlock}>
        <PillEyebrow label="ON DRIVE · LIVE RINGING" />
        <View style={styles.groupCard}>
          {DRIVE_TYPES.map((name, i) => (
            <TripTypeRow
              key={name}
              name={name}
              note={fleet ? ABOUT[name]!.fleetNote : ABOUT[name]!.note}
              on={!off.includes(name)}
              first={i === 0}
              onFlip={onFlip ? () => onFlip(name) : undefined}
            />
          ))}
        </View>
      </View>

      {localOnly ? null : (
        <View style={styles.sectionBlock}>
          <PillEyebrow label={fleet ? 'BOOKINGS · OPEN FOR YOUR FLEET' : 'BOOKINGS · OPEN DUTIES'} />
          <View style={styles.groupCard}>
            {FLEET_BOOKING_TYPES.map((name, i) => (
              <TripTypeRow
                key={name}
                name={name}
                note={fleet ? ABOUT[name]!.fleetNote : ABOUT[name]!.note}
                on={!off.includes(name)}
                first={i === 0}
                onFlip={onFlip ? () => onFlip(name) : undefined}
              />
            ))}
          </View>
        </View>
      )}
    </>
  );
}

interface FleetProps {
  off: string[];
  autoOrBike?: boolean;
  onClose: () => void;
  vendorName: string;
  fleetSuspended: boolean;
  vehicleNumber: string;
  vehicleType: string;
  vehicleMissing: boolean;
}

function FleetDriveControls({ off, autoOrBike, onClose, vendorName, fleetSuspended, vehicleNumber, vehicleType, vehicleMissing }: FleetProps) {
  return (
    <NxDialog
      visible
      onClose={onClose}
      eyebrow={vendorName}
      title="Fleet Drive Controls"
      footer={<NxButton title="Done" onPress={onClose} />}
    >
      {/* The paired vehicle on one line: its number, and the category duties are matched to. */}
      <NxPanel style={styles.fleetPanel}>
        <View style={styles.fleetHead}>
          <View style={styles.fleetCarIcon}>
            <NxIcon name="car" size={18} color={nx.red} />
          </View>
          <Text style={[styles.fleetPlate, styles.fleetPlateLine]} numberOfLines={1}>
            {vehicleNumber || (vehicleMissing ? 'No vehicle paired' : 'Your fleet vehicle')}
          </Text>
          {vehicleType ? <Text style={styles.fleetType} numberOfLines={1}>{vehicleType}</Text> : null}
        </View>
      </NxPanel>

      {fleetSuspended ? (
        <NxInfo tone="red" icon="alert" style={styles.notice}>
          {vendorName} has put your profile on hold. New duties are paused until reactivated.
        </NxInfo>
      ) : vehicleMissing ? (
        <NxInfo tone="amber" icon="alert" style={styles.notice}>
          Ask {vendorName} to pair a vehicle with you. Duties match strictly to your paired vehicle category.
        </NxInfo>
      ) : null}

      {/* Drive live ringing vs open fleet-eligible bookings */}
      <TripGroups off={off} fleet localOnly={autoOrBike} />

      <Text style={styles.officeNote}>The NESAM office sets these. Call the office to change them.</Text>

      {(autoOrBike ? DRIVE_TYPES : TRIP_NAMES).every((n) => off.includes(n)) ? (
        <NxInfo tone="amber" style={{ marginTop: 12 }}>
          No duty type is on for you. Trips assigned directly by {vendorName} still arrive in My Trips{autoOrBike ? ' under Profile' : ''}.
        </NxInfo>
      ) : null}
    </NxDialog>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderColor: nx.lineSoft },
  icon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.page, borderWidth: 1, borderColor: nx.line },
  iconOn: { backgroundColor: nx.greenSoft, borderColor: nx.greenLine },
  name: { fontSize: 13.5, fontWeight: '600', color: nx.ink },
  note: { fontSize: 11.5, lineHeight: 16, fontWeight: '400', color: nx.muted, marginTop: 1 },
  track: { width: 46, height: 26, borderRadius: 13, padding: 3, backgroundColor: '#CBD2DC', justifyContent: 'center' },
  trackOn: { backgroundColor: nx.green },
  thumb: { width: 20, height: 20, borderRadius: 10, backgroundColor: nx.white },
  thumbOn: { alignSelf: 'flex-end' },
  // Eyebrow pills matching NESAM Partner cards
  eyebrowRow: { flexDirection: 'row', justifyContent: 'center' },
  eyebrowTag: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1, borderColor: '#FAD0D7', backgroundColor: nx.redSoft },
  eyebrowDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: nx.red },
  eyebrowText: { fontSize: 10, fontWeight: '700', letterSpacing: 0.9, color: '#C81E33' },
  // Fleet Drive Controls
  fleetPanel: { padding: 15, gap: 12, marginBottom: 4 },
  fleetHead: { flexDirection: 'row', alignItems: 'center', gap: 11 },  fleetCarIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: nx.redSoft, borderWidth: 1, borderColor: '#FAD0D7', alignItems: 'center', justifyContent: 'center' },
  fleetPlate: { fontSize: 16, fontWeight: '700', color: nx.ink, letterSpacing: -0.2 },
  fleetPlateLine: { flex: 1, minWidth: 0 },
  fleetType: { fontSize: 12.5, fontWeight: '600', color: nx.muted, flexShrink: 0, maxWidth: '45%' },
  notice: { marginTop: 10, marginBottom: 2 },
  sectionBlock: { marginTop: 14, gap: 8 },
  officeNote: { marginTop: 12, fontSize: 11.5, lineHeight: 17, color: nx.muted, textAlign: 'center' },
  groupCard: { backgroundColor: nx.white, borderWidth: 1, borderColor: '#E4E7EC', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 2 },
});
