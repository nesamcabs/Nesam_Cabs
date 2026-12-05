// The "Start Local Duty" button, on the Drive page and after a duty has closed. Immediate Local and Rental requests ring only
// while a Local Duty is running, so this is where a driver starts one (StartDutyDialog; then the photo check and the slide).
import React, { useState } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { useDriverData } from '../../context/DriverData';
import { NxButton } from './primitives';
import { StartDutyDialog } from './StartDutyDialog';

export function StartLocalDuty({ style }: { style?: StyleProp<ViewStyle> }) {
  const { refreshShifts } = useDriverData();
  const [open, setOpen] = useState(false);
  return (
    <>
      <NxButton title="Start Local Duty" trailingIcon="arrow" onPress={() => setOpen(true)} style={style} />
      {open ? <StartDutyDialog onClose={() => setOpen(false)} onCreated={refreshShifts} /> : null}
    </>
  );
}
