// What the live map is given to draw, and the page the phone's WebView runs it in. The map itself is mapEngine.ts: the app
// sends it the data (`window.__update(data)`); it sends back taps on a pin and its own state
// ({ type: 'ready' | 'error' | 'select' | 'follow' }). The tile server is configurable (EXPO_PUBLIC_MAP_TILE_URL /
// _ATTRIBUTION) and defaults to OpenStreetMap — for production volumes point it at a tile provider you have an agreement with.
import { LEAFLET, MAP_CSS, MAP_ENGINE_JS } from './mapEngine';

export interface LatLng {
  lat: number;
  lng: number;
}

export type MapMarkerKind = 'pickup' | 'drop' | 'order' | 'next';

export interface MapMarker extends LatLng {
  id: string;
  kind: MapMarkerKind;
  /** Short text inside the pin (an order number, P, D). */
  label?: string;
  /** Shown in a tooltip when the pin is tapped. */
  title?: string;
  selected?: boolean;
  /** Approximate position (a published duty shows its area only until it is taken). */
  approx?: boolean;
}

export interface MapLine {
  from: LatLng;
  to: LatLng;
  tone: 'ink' | 'red';
  /** The road to follow, as [lat, lng] points: drawn solid in place of the straight dashed line. */
  path?: [number, number][];
}

/** A busy area: a soft red (very busy) or orange circle with its name on it. Tapping it sends { type: 'select', id }. */
export interface MapHeat extends LatLng {
  id: string;
  label: string;
  very?: boolean;
  selected?: boolean;
}

/** The driver's own position, with what the phone knows about it. */
export interface MapPosition extends LatLng {
  /** Metres; a ring is drawn when the reading is rough. */
  accuracy?: number;
  /** Degrees from north; given only while moving, and drawn as an arrow on the car. */
  heading?: number | null;
}

/** Pixels of the map covered by the app's panels, top and bottom. */
export interface MapInset {
  top: number;
  bottom: number;
}

export interface MapData {
  me: MapPosition | null;
  markers: MapMarker[];
  lines: MapLine[];
  heat?: MapHeat[];
  area: { centre: LatLng; radiusKm: number } | null;
  /** The map re-frames itself only when this changes (so a driver's own pan / zoom is kept between refreshes). */
  fitKey: string;
  /** How the driver's own position is drawn: the blue dot (default) or the red car with a soft pulse. */
  meStyle?: 'dot' | 'car';
  /** A full-screen home map: large zoom buttons, no Recentre button of its own (the screen draws it), softer tiles. */
  plain?: boolean;
  /** Keep the camera on the driver until they drag the map away. A new fitKey starts following again. */
  follow?: boolean;
  /** What to show when there is nothing to frame (no position yet). */
  view?: LatLng & { zoom: number };
  inset?: MapInset;
  /** A place picker: the map reports the point under its centre each time it stops moving ({ type: 'centre', lat, lng }). */
  pick?: boolean;
}

export type MapMessage = { type?: string; id?: string; on?: boolean; lat?: number; lng?: number };

export const MAP_TILE_URL = (process.env.EXPO_PUBLIC_MAP_TILE_URL ?? '').trim() || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const MAP_TILE_ATTRIBUTION = (process.env.EXPO_PUBLIC_MAP_TILE_ATTRIBUTION ?? '').trim() || '&copy; OpenStreetMap contributors';

/** Default view (Erode) before any position is known. */
export const MAP_CONFIG = { tileUrl: MAP_TILE_URL, attribution: MAP_TILE_ATTRIBUTION, view: { lat: 11.341, lng: 77.7172 } };

/** How long the map may take to load before the screen offers to try again. */
export const MAP_LOAD_TIMEOUT_MS = 20000;

export function buildMapHtml(): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="${LEAFLET.css}" integrity="${LEAFLET.cssIntegrity}" crossorigin="">
<style>html,body,#host{height:100%;width:100%;margin:0;padding:0;overflow:hidden;background:#EEF0F3}${MAP_CSS}</style></head>
<body><div id="host"></div>
<script src="${LEAFLET.js}" integrity="${LEAFLET.jsIntegrity}" crossorigin=""></script>
<script>${MAP_ENGINE_JS}</script>
<script>
(function(){
  function send(o){if(window.ReactNativeWebView){window.ReactNativeWebView.postMessage(JSON.stringify(o));}}
  if(!window.L){send({type:'error'});return;}
  var api=window.__nesamMapEngine(window.L,document.getElementById('host'),${JSON.stringify(MAP_CONFIG)},send);
  window.__update=api.update;
  send({type:'ready'});
})();
</script></body></html>`;
}
