import { useEffect, useRef, useState } from 'react';
import type { LatLng } from '@core/types';
import { DEFAULT_CENTER } from '@core/config/constants';
import { isValidLatLng } from '@core/utils/geo';
import { Icon } from './Icon';
import { Spinner } from './ui';
import type { MapPadding } from './RouteMap';

import { loadGoogleMaps, onGoogleMapsFailure } from '@/lib/googleMaps';
export { loadGoogleMaps, hasGoogleMapsWebKey } from '@/lib/googleMaps';

interface Props {
  pickup?: (LatLng & { name?: string }) | null;
  drop?: (LatLng & { name?: string }) | null;
  driver?: (LatLng & { label?: string; stale?: boolean }) | null;
  userLocation?: LatLng | null;
  path?: [number, number][] | null;
  basePath?: [number, number][] | null;
  padding: MapPadding;
  pinMode?: 'pickup' | 'drop' | null;
  onCenterChange?: (p: LatLng) => void;
  /** Pin mode only: where the map opens (the field's selection); see RouteMap. */
  pinStart?: LatLng | null;
  /** Finds the device's position for the locate button; the map then centres on it. */
  onLocate?: () => Promise<LatLng | null>;
  className?: string;
  label: string;
  onLoadError: () => void;
}

const markerIcon = (maps: any, color: string) => ({
  path: 'M12 2C7.6 2 4 5.6 4 10c0 5.5 8 12 8 12s8-6.5 8-12c0-4.4-3.6-8-8-8zm0 11a3 3 0 1 1 0-6 3 3 0 0 1 0 6z',
  fillColor: color, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 1.5, scale: 1.25, anchor: new maps.Point(12, 22),
});

export function GoogleRouteMap({ pickup, drop, driver, userLocation, path, basePath, padding, pinMode = null, onCenterChange, pinStart = null, onLocate, className = '', label, onLoadError }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const overlays = useRef<any[]>([]);
  const centerCb = useRef(onCenterChange);
  centerCb.current = onCenterChange;
  const pinModeRef = useRef(pinMode);
  pinModeRef.current = pinMode;
  // Pin mode: true once the map sits on its starting point or the rider has dragged it.
  const pinSettled = useRef(false);
  const startRef = useRef(pinStart);
  startRef.current = pinStart;
  const [ready, setReady] = useState(false);
  const [fitTick, setFitTick] = useState(0);
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    let alive = true;
    const stopFailureListener = onGoogleMapsFailure(() => { if (alive) onLoadError(); });
    loadGoogleMaps().then((maps) => {
      if (!alive || !host.current) return;
      const opening = pinModeRef.current && startRef.current && isValidLatLng(startRef.current) ? startRef.current : null;
      if (opening) pinSettled.current = true;
      mapRef.current = new maps.Map(host.current, { center: opening ? { lat: opening.lat, lng: opening.lng } : DEFAULT_CENTER, zoom: opening ? 16 : 12, mapTypeControl: false, streetViewControl: false, fullscreenControl: false, clickableIcons: false, gestureHandling: 'greedy', ...(pinModeRef.current ? { cameraControl: false } : {}) });
      mapRef.current.addListener('dragstart', () => {
        pinSettled.current = true;
      });
      mapRef.current.addListener('idle', () => {
        if (!pinModeRef.current || !centerCb.current) return;
        const c = mapRef.current.getCenter();
        centerCb.current({ lat: c.lat(), lng: c.lng() });
      });
      setReady(true);
    }).catch(() => { if (alive) onLoadError(); });
    return () => { alive = false; stopFailureListener(); overlays.current.forEach((o) => o.setMap?.(null)); overlays.current = []; if (mapRef.current) window.google?.maps?.event?.clearInstanceListeners(mapRef.current); mapRef.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const map = mapRef.current, maps = window.google?.maps;
    if (!map || !maps || !ready) return;
    overlays.current.forEach((o) => o.setMap?.(null));
    overlays.current = [];
    const add = (overlay: any) => { overlays.current.push(overlay); return overlay; };
    const bounds = new maps.LatLngBounds();
    let count = 0;
    const addPoint = (p: LatLng) => { bounds.extend(p); count += 1; };
    const p = pickup && isValidLatLng(pickup) ? pickup : null;
    const d = drop && isValidLatLng(drop) ? drop : null;
    const line = path && path.length > 1 ? path : p && d ? [[p.lat, p.lng], [d.lat, d.lng]] as [number, number][] : null;
    const draw = (points: [number, number][], color: string, weight: number, opacity: number) => {
      add(new maps.Polyline({ map, path: points.map(([lat, lng]) => ({ lat, lng })), strokeColor: color, strokeWeight: weight, strokeOpacity: opacity, geodesic: false }));
      points.forEach(([lat, lng]) => addPoint({ lat, lng }));
    };
    if (basePath && basePath.length > 1) draw(basePath, '#9a96a0', 5, 0.72);
    if (line) { draw(line, '#ffffff', 9, 0.9); draw(line, '#17171c', 5, 0.95); }
    if (p) { add(new maps.Marker({ map, position: p, title: p.name ?? 'Pickup', icon: markerIcon(maps, '#22a85a') })); addPoint(p); }
    if (d) { add(new maps.Marker({ map, position: d, title: d.name ?? 'Destination', icon: markerIcon(maps, '#e8344c') })); addPoint(d); }
    if (userLocation && isValidLatLng(userLocation)) add(new maps.Marker({ map, position: userLocation, title: 'You', icon: { path: maps.SymbolPath.CIRCLE, fillColor: '#0d8a45', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 3, scale: 7 } }));
    if (driver && isValidLatLng(driver)) { add(new maps.Marker({ map, position: driver, title: driver.label ?? 'Driver', label: { text: '🚕', fontSize: '22px' } })); addPoint(driver); }
    if (pinMode) {
      // Placed once (the field's selection, else the device's position); later fixes never move the rider's pin.
      if (!pinSettled.current) {
        const start = pinStart && isValidLatLng(pinStart) ? pinStart : p ?? (userLocation && isValidLatLng(userLocation) ? userLocation : null);
        if (start) { map.setCenter({ lat: start.lat, lng: start.lng }); map.setZoom(16); pinSettled.current = true; }
      }
      return;
    }
    pinSettled.current = false;
    if (count > 1) map.fitBounds(bounds, padding);
    else if (count === 1) { map.setCenter(bounds.getCenter()); map.setZoom(15); }
    else if (userLocation && isValidLatLng(userLocation)) { map.setCenter(userLocation); map.setZoom(14); }
  }, [ready, pickup?.lat, pickup?.lng, drop?.lat, drop?.lng, driver?.lat, driver?.lng, driver?.stale, userLocation?.lat, userLocation?.lng, path, basePath, padding.top, padding.right, padding.bottom, padding.left, pinMode, pinStart?.lat, pinStart?.lng, fitTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const recenter = async () => {
    if (!onLocate) return setFitTick((n) => n + 1);
    if (locating) return;
    setLocating(true);
    try {
      const pos = await onLocate();
      pinSettled.current = true;
      const map = mapRef.current;
      if (pos && isValidLatLng(pos) && map) {
        map.setCenter({ lat: pos.lat, lng: pos.lng });
        map.setZoom(16);
      }
    } finally {
      setLocating(false);
    }
  };

  const pinStyle = { left: `calc(50% + ${(padding.left - padding.right) / 2}px)`, top: `calc(50% + ${(padding.top - padding.bottom) / 2}px)` };
  return <div className={`route-map ${className}`} role="region" aria-label={label}>
    <div ref={host} className="route-map__canvas" />
    {pinMode ? <div className="route-map__pin" style={pinStyle} aria-hidden="true"><span className={`map-drop map-drop--${pinMode}`} /><span className="map-drop__shadow" /></div> : null}
    <button type="button" className="route-map__recenter" onClick={() => void recenter()} disabled={locating} aria-label={onLocate ? 'Use my current location' : 'Recentre map'}>{locating ? <Spinner /> : <Icon name="navigation" size={20} />}</button>
  </div>;
}
