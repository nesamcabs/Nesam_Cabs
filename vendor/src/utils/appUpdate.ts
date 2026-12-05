// Forced app update (settings/updates.appUpdate, admin sidebar Updates → App Update). Pure.

/** Whether `current` is an older version than `minimum` ("1.0.10" is newer than "1.0.9"). */
export function olderThan(current: string, minimum: string): boolean {
  const parts = (v: string) => v.trim().split('.').map((x) => Number.parseInt(x, 10) || 0);
  const a = parts(current), b = parts(minimum);
  for (let i = 0; i < 3; i += 1) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d < 0;
  }
  return false;
}

/** The store link when this app must be updated, else ''. An unknown version or a half-filled rule never blocks. */
export function updateLink(settings: unknown, app: 'driver' | 'vendor' | 'customer', current: string | null | undefined): string {
  const rule = (settings as { appUpdate?: Record<string, { on?: unknown; minVersion?: unknown; url?: unknown }> } | null | undefined)?.appUpdate?.[app];
  if (!rule || rule.on !== true || !current) return '';
  const minimum = typeof rule.minVersion === 'string' ? rule.minVersion : '';
  const url = typeof rule.url === 'string' ? rule.url : '';
  return /^\d+(\.\d+){0,2}$/.test(minimum) && url.startsWith('https://') && olderThan(current, minimum) ? url : '';
}
