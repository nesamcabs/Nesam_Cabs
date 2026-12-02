// Choosing a pickup or drop on its own page: the search box stays at the top, the suggestions scroll in
// the space left above the on-screen keyboard, and Back returns to the booking form.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { GeoPlace, LatLng, LocationItem } from '@core/types';
import { reverseGeocode } from '@core/services/geoService';
import { isValidLatLng } from '@core/utils/geo';
import { useDeviceLocation } from '@/lib/hooks';
import { LOCATION_HELP } from '@/lib/schedule';
import { msg, useT } from '@/i18n';
import { Icon } from '../Icon';
import type { PickerConfig } from '../LocationPicker';
import { PinDialog } from '../PinDialog';
import { useBackEntry } from './backEntry';
import type { TreeRow } from './model';
import { PlaceIcon } from './PlaceIcon';
import { SuggestionList, type Shortcut } from './SuggestionList';
import { usePlaceSuggestions } from './usePlaceSuggestions';

export interface PlaceSearchPageProps {
  config: PickerConfig;
  saved: LocationItem[];
  recent: GeoPlace[];
  /** The place already in the field, marked in the list. */
  value?: GeoPlace | null;
  /** A message to open with (e.g. why the current location could not be read). */
  notice?: string;
  onSelect: (place: GeoPlace) => void;
  onClose: () => void;
}

/** The part of the screen that is actually visible: shorter than the window while the keyboard is up. */
function useVisibleArea() {
  const read = () => {
    const vv = window.visualViewport;
    return { top: Math.round(vv?.offsetTop ?? 0), height: Math.round(vv?.height ?? window.innerHeight) };
  };
  const [area, setArea] = useState(read);
  useLayoutEffect(() => {
    const on = () => setArea(read());
    const vv = window.visualViewport;
    on();
    vv?.addEventListener('resize', on);
    vv?.addEventListener('scroll', on);
    window.addEventListener('resize', on);
    return () => {
      vv?.removeEventListener('resize', on);
      vv?.removeEventListener('scroll', on);
      window.removeEventListener('resize', on);
    };
  }, []);
  return area;
}

export function PlaceSearchPage(props: PlaceSearchPageProps) {
  const { saved, recent, notice, onClose } = props;
  // The booking form hands over both ends of the trip: this one page can be switched between them.
  const [swapped, setSwapped] = useState(false);
  const pair = props.config.pair;
  const { config, value, onSelect } = swapped && pair ? pair : props;
  const rest = !pair ? null : swapped ? { end: props.config.end, place: props.value } : { end: pair.config.end, place: pair.value };
  const uid = useId();
  const titleId = `${uid}-title`;
  const listId = `${uid}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const t = useT();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [reject, setReject] = useState('');
  const [message, setMessage] = useState(notice ?? '');
  const [mapMode, setMapMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [locTried, setLocTried] = useState(false);
  const { error: locError, permission, locating, locate } = useDeviceLocation(false);
  const model = usePlaceSuggestions({ config, query, saved, recent, enabled: true });
  const area = useVisibleArea();
  // Bumped on every newer intent (a pick, typing, opening the map, leaving the page) so a slow current-location lookup can't overwrite it.
  const intent = useRef(0);
  useEffect(
    () => () => {
      intent.current += 1;
    },
    [],
  );

  useBackEntry(() => {
    if (mapMode) {
      setMapMode(false);
      return true;
    }
    onClose();
    return false;
  });

  // Focus inside the tap that opened the page, so the phone shows its keyboard straight away.
  useLayoutEffect(() => {
    if (!mapMode) inputRef.current?.focus({ preventScroll: true });
  }, [mapMode]);

  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = before;
    };
  }, []);

  useEffect(() => {
    setActive(-1);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [query]);

  useEffect(() => {
    if (active >= 0) bodyRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (p: LocationItem | GeoPlace) => {
    if (!isValidLatLng(p as Partial<LatLng>)) return;
    const picked = p as GeoPlace;
    const why = config.check?.(picked) ?? '';
    if (why) {
      setReject(why);
      if (bodyRef.current) bodyRef.current.scrollTop = 0;
      return;
    }
    intent.current += 1;
    inputRef.current?.blur();
    onSelect(picked);
    onClose();
  };

  const useCurrent = async () => {
    setReject('');
    setMessage('');
    setLocTried(true);
    setBusy(true);
    const mine = ++intent.current;
    try {
      const pos = await locate();
      if (!pos || mine !== intent.current) return;
      const found = await reverseGeocode(pos);
      if (mine !== intent.current) return;
      choose({ ...found, type: 'current' });
    } catch {
      if (mine !== intent.current) return;
      setMessage(msg('We couldn’t read your address. Please search for it instead.'));
    } finally {
      setBusy(false);
    }
  };

  const openMap = () => {
    intent.current += 1;
    setMapMode(true);
  };

  if (mapMode)
    return (
      <PinDialog
        title={config.title}
        mode={config.pinMode ?? 'pickup'}
        initial={value}
        check={config.check}
        onBack={() => setMapMode(false)}
        onConfirm={(p) => {
          setMapMode(false);
          choose(p);
        }}
      />
    );

  const shortcuts: Shortcut[] = [];
  const finding = busy || locating;
  if (config.allowCurrent) shortcuts.push({ id: 'current', title: finding ? msg('Finding you…') : msg('My location'), subtitle: msg('Use device GPS'), busy: finding, onClick: () => void useCurrent() });
  if (config.pinMode) shortcuts.push({ id: 'map', title: msg('Choose on map'), subtitle: msg('Drop an exact pin'), onClick: openMap });

  const locNote = locTried && !finding ? (locError ? LOCATION_HELP[locError.kind] : permission === 'denied' || permission === 'blocked' ? LOCATION_HELP.blocked : '') : '';
  const compact = area.height < 520;

  const switchEnd = () => {
    intent.current += 1;
    // Rendered during the tap, so the search box is in its new row while the phone still allows the keyboard.
    flushSync(() => {
      setSwapped((s) => !s);
      setQuery('');
      setActive(-1);
      setReject('');
      setMessage('');
      setLocTried(false);
    });
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    inputRef.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    // The page may sit above a dialog; its own keys must not reach that dialog.
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'Tab') e.stopPropagation();
    if (e.target !== inputRef.current) return;
    const n = model.rows.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (!n ? -1 : e.key === 'ArrowDown' ? (i + 1) % n : i <= 0 ? n - 1 : i - 1));
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && active >= 0) {
      const row = model.rows[active];
      if (row?.expandable && row.open !== (e.key === 'ArrowRight')) {
        e.preventDefault();
        model.toggle(row);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target: TreeRow | undefined = model.rows[active] ?? (query.trim() ? model.rows.find((r) => r.node.place) : undefined);
      if (!target) inputRef.current?.blur();
      else if (target.node.place) choose(target.node.place);
      else model.toggle(target);
    }
  };

  // The search box (and its clear button) is the same in the single field and in the route card.
  const typing = (
    <>
      <input
        ref={inputRef}
        className="ps-search__input"
        type="text"
        inputMode="search"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${uid}-opt-${active}` : undefined}
        aria-label={config.title}
        value={query}
        placeholder={config.placeholder ?? t('City, area or landmark')}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="search"
        onChange={(e) => {
          intent.current += 1;
          setQuery(e.target.value);
          setReject('');
          setMessage('');
        }}
      />
      {query ? (
        <button
          type="button"
          className="ps-search__clear"
          aria-label={t('Clear')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setQuery('');
            inputRef.current?.focus();
          }}
        >
          <PlaceIcon kind="close" size={17} />
        </button>
      ) : null}
    </>
  );

  // From is always the top row and To the bottom one; the end being chosen holds the search box.
  const routeRow = (end: 'pickup' | 'drop') => {
    const label = (
      <>
        <span className="ps-route__mark" aria-hidden="true" />
        <span className="ps-route__label">{t(end === 'pickup' ? 'From' : 'To')}</span>
      </>
    );
    if (end === config.end)
      return (
        <div className="ps-route__row is-on" data-end={end}>
          {label}
          {typing}
        </div>
      );
    if (rest?.end !== end) return null;
    const name = rest.place?.name || rest.place?.address;
    return (
      <button type="button" className="ps-route__row ps-route__other" data-end={end} onMouseDown={(e) => e.preventDefault()} onClick={switchEnd}>
        {label}
        <span className={`ps-route__value ${name ? '' : 'is-empty'}`}>{name || t(end === 'pickup' ? 'Pickup location' : 'Drop location')}</span>
      </button>
    );
  };

  return createPortal(
    <div className="ps-overlay" onKeyDown={onKeyDown} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={`ps-page ${compact ? 'is-compact' : ''}`}
        style={{ '--ps-top': `${area.top}px`, '--ps-height': `${area.height}px` } as React.CSSProperties}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-mode={config.pinMode ?? 'any'}
      >
        <header className="ps-bar">
          {/* Not shown on screen; it still names the page for screen readers. */}
          <h2 id={titleId} className="sr-only">{config.title}</h2>
          <button type="button" className="ps-back" aria-label={t('Back to booking')} onClick={onClose}>
            <PlaceIcon kind="back" size={20} />
          </button>
          {config.end ? (
            <div className="ps-route" data-no-reveal>
              {routeRow('pickup')}
              {routeRow('drop')}
            </div>
          ) : (
            <div className="ps-search" data-no-reveal>
              <span className="ps-search__mark" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 21s-7-6.2-7-11a7 7 0 0114 0c0 4.8-7 11-7 11z" />
                  <circle cx="12" cy="10" r="2.5" />
                </svg>
              </span>
              {typing}
            </div>
          )}
        </header>
        <div
          ref={bodyRef}
          id={listId}
          role="listbox"
          aria-label={t('Suggestions')}
          className="ps-body"
          // Tapping a suggestion keeps the keyboard where it is, so the list does not jump under the finger.
          onMouseDown={(e) => e.preventDefault()}
          // Scrolling the list puts the keyboard away and gives the list the whole screen.
          onTouchMove={() => document.activeElement === inputRef.current && inputRef.current?.blur()}
        >
          <SuggestionList
            model={model}
            query={query}
            active={active}
            idPrefix={`${uid}-opt`}
            shortcuts={query.trim() ? [] : shortcuts}
            selectedId={value?.id}
            onPick={(row) => row.node.place && choose(row.node.place)}
            notices={
              <>
                {reject ? (
                  <p className="ps-note ps-note--error" role="alert">
                    <Icon name="warning" size={16} /> {t(reject)}
                  </p>
                ) : null}
                {message || locNote ? (
                  <p className="ps-note" role="status">
                    <Icon name="info" size={16} /> {t(message || locNote)}
                  </p>
                ) : null}
              </>
            }
          />
          {query.trim() && config.pinMode && !model.searching ? (
            <button type="button" className="ps-footmap" onClick={openMap}>
              <PlaceIcon kind="map" size={18} /> Can’t find it? Choose on map
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
