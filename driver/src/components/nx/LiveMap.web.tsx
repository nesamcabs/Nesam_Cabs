// Live map (browser): the shared map (mapEngine.ts) drawn straight into the app's own page, so a finger, a trackpad and a
// mouse reach it like any other control. It is deliberately not inside an iframe: a sandboxed frame runs apart from the page,
// where touch and zoom input can fail to arrive. Leaflet is loaded once, checked against its integrity hash.
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { nx } from '../../theme/nx';
import { LEAFLET, MAP_CSS, MAP_ENGINE_JS } from './mapEngine';
import { MAP_CONFIG, MAP_LOAD_TIMEOUT_MS, type MapData, type MapInset, type MapMessage } from './mapHtml';
import { MapState } from './MapState';

export type { LatLng, MapData, MapInset, MapLine, MapMarker, MapPosition } from './mapHtml';

interface MapApi {
  update: (data: MapData) => void;
  destroy: () => void;
}
type Factory = (leaflet: unknown, host: HTMLElement, config: typeof MAP_CONFIG, send: (message: MapMessage) => void) => MapApi;
type MapWindow = Window & { L?: unknown; __nesamMapEngine?: Factory };

let loading: Promise<{ leaflet: unknown; create: Factory }> | null = null;

/** Adds the map's styles, its code and Leaflet to the page, once. A failed load is forgotten, so it can be tried again. */
function loadMap(): Promise<{ leaflet: unknown; create: Factory }> {
  if (loading) return loading;
  loading = new Promise<{ leaflet: unknown; create: Factory }>((resolve, reject) => {
    const page = window as MapWindow;
    const add = <K extends 'link' | 'style' | 'script'>(tag: K, key: string, set: (el: HTMLElementTagNameMap[K]) => void) => {
      document.querySelector(`[data-nx-map="${key}"]`)?.remove();
      const el = document.createElement(tag);
      el.setAttribute('data-nx-map', key);
      set(el);
      document.head.appendChild(el);
    };
    add('link', 'leaflet-css', (el) => {
      el.rel = 'stylesheet';
      el.integrity = LEAFLET.cssIntegrity;
      el.crossOrigin = 'anonymous';
      el.href = LEAFLET.css;
    });
    add('style', 'css', (el) => {
      el.textContent = MAP_CSS;
    });
    add('script', 'engine', (el) => {
      el.textContent = MAP_ENGINE_JS;
    });
    const timer = setTimeout(() => reject(new Error('The map took too long to load.')), MAP_LOAD_TIMEOUT_MS);
    const done = () => {
      clearTimeout(timer);
      if (page.L && page.__nesamMapEngine) resolve({ leaflet: page.L, create: page.__nesamMapEngine });
      else reject(new Error('The map did not start.'));
    };
    if (page.L) return done();
    add('script', 'leaflet', (el) => {
      el.integrity = LEAFLET.jsIntegrity;
      el.crossOrigin = 'anonymous';
      el.onload = done;
      el.onerror = () => {
        clearTimeout(timer);
        reject(new Error('The map library could not be downloaded.'));
      };
      el.src = LEAFLET.js;
    });
  }).catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

interface Props {
  data: MapData;
  height?: number;
  fill?: boolean;
  /** What the app's panels cover, so the driver stays in the part that can be seen. */
  inset?: MapInset;
  onSelect?: (id: string) => void;
  /** The camera started or stopped following the driver. */
  onFollowChange?: (on: boolean) => void;
  /** A place picker's map (data.pick) came to rest with this point under its centre. */
  onCentre?: (at: { lat: number; lng: number }) => void;
  label?: string;
}

function LiveMapView({ data, height = 300, fill, inset, onSelect, onFollowChange, onCentre, label = 'Map' }: Props) {
  const host = useRef<HTMLDivElement | null>(null);
  const api = useRef<MapApi | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const payload = JSON.stringify(inset ? { ...data, inset } : data);
  const handlers = useRef({ onSelect, onFollowChange, onCentre });
  useEffect(() => {
    handlers.current = { onSelect, onFollowChange, onCentre };
  }, [onSelect, onFollowChange, onCentre]);

  useEffect(() => {
    let alive = true;
    loadMap()
      .then(({ leaflet, create }) => {
        if (!alive || !host.current) return;
        api.current = create(leaflet, host.current, MAP_CONFIG, (message) => {
          if (message.type === 'select' && message.id) handlers.current.onSelect?.(message.id);
          else if (message.type === 'follow') handlers.current.onFollowChange?.(message.on === true);
          else if (message.type === 'centre' && typeof message.lat === 'number' && typeof message.lng === 'number') handlers.current.onCentre?.({ lat: message.lat, lng: message.lng });
        });
        setState('ready');
      })
      .catch(() => {
        if (alive) setState('failed');
      });
    return () => {
      alive = false;
      api.current?.destroy();
      api.current = null;
    };
  }, [attempt]);

  useEffect(() => {
    if (state === 'ready') api.current?.update(JSON.parse(payload) as MapData);
  }, [state, payload]);

  return (
    <View style={[styles.wrap, fill ? styles.wrapFill : { height }]} accessibilityLabel={label}>
      {React.createElement('div', { ref: host, style: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } })}
      <MapState
        state={state}
        onRetry={() => {
          setState('loading');
          setAttempt((n) => n + 1);
        }}
      />
    </View>
  );
}

/** Redrawn only when what it shows changes, not each time the page around it ticks. */
export const LiveMap = React.memo(LiveMapView);

const styles = StyleSheet.create({
  wrap: { width: '100%', borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: nx.line, backgroundColor: '#EEF0F3' },
  wrapFill: { flex: 1, width: '100%', borderRadius: 0, borderWidth: 0 },
});
