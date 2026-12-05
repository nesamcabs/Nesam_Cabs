import { useEffect, useRef, useState } from 'react';
import { useCustomerData } from '@core/context/CustomerData';
import { ratingPopupCandidate, ratingPopupDue, ratingPopupShown, type PopupMemory, type RatingPopupRules } from '@core/data/ratingPopup';
import { subscribeToRatingPopupRules } from '@core/services/ratingPopupService';
import { RatingCard } from '@/pages/ride/Rating';
import { Button, Dialog } from './ui';
import { msg, useT } from '@/i18n';
import './ratingPopup.css';

const STORE = 'nesam.ratingPopup';
/** Kept here too, so a browser that blocks storage still counts for as long as the page is open. */
let held: PopupMemory = {};

function readMemory(): PopupMemory {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    if (saved && typeof saved === 'object') return { ...held, ...saved };
  } catch {
    /* storage blocked or unreadable: use what this page remembers */
  }
  return held;
}

function writeMemory(next: PopupMemory) {
  held = next;
  try {
    localStorage.setItem(STORE, JSON.stringify(next));
  } catch {
    /* storage blocked: `held` still counts */
  }
}

/** Lets the page settle (or another popup close) before this one opens. */
const WAIT_MS = 1200;
const RETRY_MS = 4000;

/**
 * "Rate your driver" popup after a completed trip. The office sets whether it shows, how many times and for how many
 * hours. It is looked at when a trip completes, when the site opens and when the rider comes back to it, never on a timer
 * while they are busy, and it waits while another popup is open.
 */
export function RatingPopup({ blocked }: { blocked: boolean }) {
  const { profile, trips, tripsLoading } = useCustomerData();
  const [rules, setRules] = useState<RatingPopupRules | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [returned, setReturned] = useState(0);
  const t = useT();
  const uid = profile?.uid;

  // Nothing is shown until the office's setting has arrived (so "off" is respected), or when it cannot be read.
  useEffect(() => (uid ? subscribeToRatingPopupRules(setRules) : undefined), [uid]);

  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState === 'visible') setReturned((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, []);

  const candidateId = uid && rules && !tripsLoading ? ratingPopupCandidate(trips, rules, Date.now())?.id ?? null : null;
  const latest = useRef({ rules, openId });
  latest.current = { rules, openId };

  useEffect(() => {
    if (!candidateId || blocked) return undefined;
    let timer = 0;
    const tryOpen = () => {
      const { rules: now, openId: open } = latest.current;
      if (!now || open || document.visibilityState !== 'visible') return;
      if (!ratingPopupDue(candidateId, now, readMemory(), Date.now())) return;
      if (document.querySelector('.overlay')) {
        timer = window.setTimeout(tryOpen, RETRY_MS);
        return;
      }
      writeMemory(ratingPopupShown(candidateId, readMemory(), Date.now()));
      setOpenId(candidateId);
    };
    timer = window.setTimeout(tryOpen, WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [candidateId, blocked, returned]);

  // Signing out, or moving into the booking steps, puts the popup away.
  useEffect(() => {
    if (blocked || !uid) setOpenId(null);
  }, [blocked, uid]);

  const trip = openId ? trips.find((x) => x.id === openId) : undefined;
  if (!trip || !profile) return null;
  const rated = trip.rating != null;
  const close = () => setOpenId(null);

  return (
    <Dialog
      variant="sheet"
      className="rate-pop"
      title={msg('Trip completed')}
      subtitle={<>{trip.pickup.name} → {trip.drop.name}</>}
      onClose={close}
      footer={
        <Button block={rated} variant={rated ? 'primary' : 'secondary'} className={rated ? '' : 'rate-pop__later'} onClick={close}>
          {t(rated ? 'Done' : 'Later')}
        </Button>
      }
    >
      <RatingCard key={trip.id} trip={trip} profile={profile} />
    </Dialog>
  );
}
