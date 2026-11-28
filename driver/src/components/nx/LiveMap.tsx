// Live map (Android / iOS): the shared map (mapEngine.ts) inside a WebView. No Maps SDK key is needed. Taps on a pin come
// back through onSelect; new data is pushed into the page without reloading it, so the map never flickers on refresh. A map
// that fails to load, or whose WebView the system closes to free memory, is loaded again.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { nx } from '../../theme/nx';
import { MAP_LOAD_TIMEOUT_MS, buildMapHtml, type MapData, type MapInset, type MapMessage } from './mapHtml';
import { MapState } from './MapState';

export type { LatLng, MapData, MapInset, MapLine, MapMarker, MapPosition } from './mapHtml';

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
  const ref = useRef<WebView>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  const html = useMemo(() => buildMapHtml(), []);
  const payload = JSON.stringify(inset ? { ...data, inset } : data);

  useEffect(() => {
    if (state === 'ready') ref.current?.injectJavaScript(`window.__update && window.__update(${payload});true;`);
  }, [state, payload]);

  useEffect(() => {
    if (state !== 'loading') return undefined;
    const timer = setTimeout(() => setState('failed'), MAP_LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [state, attempt]);

  const reload = () => {
    setState('loading');
    setAttempt((n) => n + 1);
  };

  const onMessage = (e: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(e.nativeEvent.data) as MapMessage;
      if (msg.type === 'ready') setState('ready');
      else if (msg.type === 'error') setState('failed');
      else if (msg.type === 'select' && msg.id) onSelect?.(msg.id);
      else if (msg.type === 'follow') onFollowChange?.(msg.on === true);
      else if (msg.type === 'centre' && typeof msg.lat === 'number' && typeof msg.lng === 'number') onCentre?.({ lat: msg.lat, lng: msg.lng });
    } catch {
      /* not ours */
    }
  };

  return (
    <View style={[styles.wrap, fill ? styles.wrapFill : { height }]} accessibilityLabel={label}>
      <WebView
        key={attempt}
        ref={ref}
        source={{ html, baseUrl: 'https://nesam.local/' }}
        originWhitelist={['*']}
        onMessage={onMessage}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        nestedScrollEnabled
        // The map pans and zooms itself: the WebView must not scroll, bounce or zoom the page under the finger.
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        scalesPageToFit={false}
        setBuiltInZoomControls={false}
        textZoom={100}
        style={styles.web}
        onError={() => setState('failed')}
        onRenderProcessGone={reload}
        onContentProcessDidTerminate={reload}
      />
      <MapState state={state} onRetry={reload} />
    </View>
  );
}

/** Redrawn only when what it shows changes, not each time the page around it ticks. */
export const LiveMap = React.memo(LiveMapView);

const styles = StyleSheet.create({
  wrap: { width: '100%', borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: nx.line, backgroundColor: '#EEF0F3' },
  wrapFill: { flex: 1, width: '100%', borderRadius: 0, borderWidth: 0 },
  web: { flex: 1, backgroundColor: '#EEF0F3' },
});
