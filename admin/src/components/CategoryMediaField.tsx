import { useEffect, useId, useState } from 'react';
import { categoryMediaProblem, compressCategoryImage, formatBytes } from '../services/categoryMedia';
import Icon from './ui/Icon';

export default function CategoryMediaField({ label, kind, plateText, value, file, disabled, onChange, hideLabel }: {
  label: string;
  /** The heading above already names it. */
  hideLabel?: boolean;
  /** Decides how small the image is made: icons are tiny, car images a little larger. */
  kind: 'icon' | 'car';
  /** Car images: the category name that is written on the yellow number plate. */
  plateText?: string;
  value: string;
  file: File | null;
  disabled: boolean;
  onChange: (file: File | null, clear?: boolean) => void;
}) {
  const id = useId();
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [compressing, setCompressing] = useState(false);
  // The picked file as chosen. Every compression starts from this, so changing the name re-writes the plate cleanly
  // (never on top of an earlier compressed copy).
  const [original, setOriginal] = useState<File | null>(null);
  const plate = kind === 'car' ? (plateText ?? '').trim() : '';

  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Upload → (write the name on the number plate) → compress → store. Runs when a file is picked and again if the name changes.
  useEffect(() => {
    if (!original) return;
    let stale = false;
    const timer = window.setTimeout(async () => {
      setCompressing(true);
      try {
        const result = await compressCategoryImage(original, kind, plate || undefined);
        if (stale) return;
        setError('');
        const size = result.bytes < result.originalBytes
          ? `Compressed ${formatBytes(result.originalBytes)} → ${formatBytes(result.bytes)} (${result.width}×${result.height}).`
          : `Already small (${formatBytes(result.bytes)}), kept as is.`;
        const plateNote = result.plate === 'stamped' ? ` Number plate: “${plate.toUpperCase()}” added.`
          : result.plate === 'not-found' ? ' No yellow number plate was found in this image, so the name was not added.' : '';
        setNote(size + plateNote);
        onChange(result.file);
      } catch (err) {
        if (!stale) setError(err instanceof Error ? err.message : 'The image could not be compressed.');
      } finally {
        if (!stale) setCompressing(false);
      }
    }, 350);
    return () => { stale = true; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [original, plate, kind]);

  // A car image that is already saved: write the name on it without uploading the picture again.
  const stampSaved = async () => {
    setError('');
    setNote('');
    setCompressing(true);
    try {
      const res = await fetch(value, { mode: 'cors' });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/jpeg' ? 'jpg' : 'webp';
      setOriginal(new File([blob], `car.${ext}`, { type: blob.type || 'image/webp' }));
    } catch {
      setError('The saved image could not be read by the browser. Choose the car image file again to add the name.');
      setCompressing(false);
    }
  };

  const src = preview || value;
  return <div className="vcm-media">
    {hideLabel ? null : <p className="vcm-media-name">{label}</p>}
    <div className="vcm-stage">
      {compressing ? <span role="status">Preparing image…</span>
        : src ? <img src={src} alt={`${label} preview`} /> : <span>No image selected</span>}
    </div>
    <div className="vcm-media-actions">
      <label className="vcm-pick">
        <Icon name="upload" size={14} />
        <span>{src ? 'Change image' : 'Upload image'}</span>
        <input id={id} type="file" accept="image/png,image/jpeg,image/webp" disabled={disabled || compressing} aria-label={label}
          onChange={e => {
            const chosen = e.target.files?.[0];
            e.target.value = '';
            if (!chosen) return;
            setNote('');
            const problem = categoryMediaProblem(chosen);
            setError(problem);
            if (!problem) setOriginal(chosen);
          }} />
      </label>
      {src && !compressing ? <button type="button" className="vcm-remove" disabled={disabled} onClick={() => { setError(''); setNote(''); setOriginal(null); onChange(null, true); }}>Remove image</button> : null}
      {kind === 'car' && plate && !file && value && !compressing ? (
        <button type="button" className="vcm-plate" disabled={disabled} onClick={() => void stampSaved()}>
          Write “{plate.toUpperCase()}” on the number plate
        </button>
      ) : null}
    </div>
    {note ? <p role="status" className="vcm-note">{note}</p> : null}
    {error ? <p role="alert" className="vcm-error">{error}</p> : null}
  </div>;
}
