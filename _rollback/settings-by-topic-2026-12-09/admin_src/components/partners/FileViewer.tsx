import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Icon } from "../ui";
import "../../styles/verificationReview.css";

/** One uploaded file, with the line shown under it (number or expiry, status). */
export interface ViewerFile {
  label: string;
  url: string;
  note?: ReactNode;
}

const isPdf = (url: string) => /\.pdf($|\?)/i.test(url);

/** Look-only full-screen viewer: the file opens inside the admin panel; Previous / Next walk through the others. */
export default function FileViewer({ files, index, onIndex, onClose }: { files: ViewerFile[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const file = files[index];
  const [broken, setBroken] = useState("");
  const step = useCallback((by: number) => onIndex((index + by + files.length) % files.length), [index, files.length, onIndex]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, step]);

  if (!file) return null;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={file.label} className="vrf-viewer fixed inset-0 flex flex-col" style={{ zIndex: 200 }}>
      <div className="vrf-viewer-head flex items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <strong className="block truncate text-[14px]">{file.label}</strong>
          <span className="text-[11px]">{index + 1} of {files.length}</span>
        </div>
        <a href={file.url} target="_blank" rel="noopener noreferrer" className="text-[12px] font-semibold underline">Open in new tab</a>
        <Button iconOnly icon="x" aria-label="Close document" onClick={onClose} />
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-3">
        {isPdf(file.url) ? (
          <iframe key={file.url} title={file.label} src={file.url} className="h-full w-full max-w-4xl rounded bg-white" />
        ) : broken === file.url ? (
          <p className="text-[13px]">This file could not be shown here. Use “Open in new tab”.</p>
        ) : (
          <img key={file.url} src={file.url} alt={file.label} onError={() => setBroken(file.url)} className="vrf-viewer-image max-h-full max-w-full object-contain" />
        )}
      </div>
      {file.note ? <div className="flex flex-wrap items-center justify-center gap-2 px-4 py-2 text-[13px] font-semibold">{file.note}</div> : null}
      <div className="vrf-viewer-foot flex flex-wrap items-center justify-center gap-2 px-4 py-3">
        <button type="button" className="vrf-nav" disabled={files.length < 2} onClick={() => step(-1)}><Icon name="chevron-left" size={16} />Previous</button>
        <button type="button" className="vrf-nav" autoFocus disabled={files.length < 2} onClick={() => step(1)}>Next<Icon name="chevron-right" size={16} /></button>
      </div>
    </div>,
    document.body,
  );
}
