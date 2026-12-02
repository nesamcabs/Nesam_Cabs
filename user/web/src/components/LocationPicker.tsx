// What a pickup or drop field offers, and a way to open its search page from a button.
import type { GeoPlace, LatLng, LocationItem } from '@core/types';
import { PlaceSearchPage } from './placeSearch/PlaceSearchPage';

export interface PickerConfig {
  title: string;
  allowCurrent?: boolean;
  check?: (p: GeoPlace) => string;
  popular: GeoPlace[];
  popularLabel?: string;
  near?: LatLng | null;
  pinMode?: 'pickup' | 'drop';
  /** The booking form's pickup/drop fields: which end of the trip this is. The page then shows a From / To card. */
  end?: 'pickup' | 'drop';
  /** The other end, shown as the card's second row; tapping it switches the same page to that end. */
  pair?: { config: PickerConfig; value: GeoPlace | null; onSelect: (p: GeoPlace) => void };
  // Airport-only pickers: search shows just the places this accepts (plus matching `popular` entries).
  resultFilter?: (p: GeoPlace) => boolean;
  subtitle?: string;
  placeholder?: string;
  emptyText?: string;
}

export function LocationPicker({
  config,
  value = null,
  saved,
  recent,
  onSelect,
  onClose,
}: {
  config: PickerConfig;
  /** The field's current place: marked in the list, and "Choose on map" opens on it. */
  value?: GeoPlace | null;
  saved: LocationItem[];
  recent: GeoPlace[];
  onSelect: (p: GeoPlace) => void;
  onClose: () => void;
}) {
  return <PlaceSearchPage config={config} value={value} saved={saved} recent={recent} onSelect={onSelect} onClose={onClose} />;
}
export default LocationPicker;
