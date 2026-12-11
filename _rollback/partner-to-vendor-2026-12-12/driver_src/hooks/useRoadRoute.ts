// The road from the driver to where they are going, for drawing on the ride map. The server works it out (getGoogleRoute);
// it is asked once for each leg, and again only when the driver has left that road. Without an answer the map keeps its
// straight dashed line.
import { useEffect, useRef, useState } from 'react';
import { callPublicBackend } from '../services/backend';

type Point = { lat: number; lng: number };
type Path = [number, number][];

const OFF_ROAD_KM = 0.2;
const ASK_AGAIN_MS = 30000;

/** Where the driver is along the path: the stretch they are nearest to, and how far from it. */
function nearest(path: Path, at: Point): { index: number; km: number } {
  const kx = 111.32 * Math.cos((at.lat * Math.PI) / 180);
  const ky = 110.57;
  let best = { index: 0, km: Infinity };
  for (let i = 0; i + 1 < path.length; i++) {
    const ax = (path[i]![1] - at.lng) * kx;
    const ay = (path[i]![0] - at.lat) * ky;
    const dx = (path[i + 1]![1] - at.lng) * kx - ax;
    const dy = (path[i + 1]![0] - at.lat) * ky - ay;
    const length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
    const km = Math.hypot(ax + t * dx, ay + t * dy);
    if (km < best.km) best = { index: i, km };
  }
  return best;
}

/** The road still ahead, starting at the driver; null until the server has given one. `leg` names this journey. */
export function useRoadRoute(leg: string, from: Point | null, to: Point | null): Path | null {
  const [road, setRoad] = useState<{ leg: string; path: Path } | null>(null);
  const asked = useRef({ leg: '', at: 0 });
  const path = road && road.leg === leg ? road.path : null;
  const ahead = path && from ? nearest(path, from) : null;

  useEffect(() => {
    if (!from || !to || (ahead && ahead.km <= OFF_ROAD_KM)) return;
    if (asked.current.leg === leg && Date.now() - asked.current.at < ASK_AGAIN_MS) return;
    asked.current = { leg, at: Date.now() };
    callPublicBackend<{ origin: Point; destination: Point }, { route: { path: Path; estimated: boolean } }>('getGoogleRoute', {
      origin: { lat: from.lat, lng: from.lng },
      destination: { lat: to.lat, lng: to.lng },
    })
      .then(({ route }) => {
        // A straight-line estimate is no road, and an answer for an earlier leg is out of date.
        if (asked.current.leg === leg && !route.estimated && route.path.length > 1) setRoad({ leg, path: route.path });
      })
      .catch(() => undefined);
  }, [leg, from?.lat, from?.lng, to?.lat, to?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!path || !from || !ahead) return null;
  return [[from.lat, from.lng], ...path.slice(ahead.index + 1)];
}
