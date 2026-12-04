import { useState } from "react";
import FuelText from "../FuelText";
import { isBikeCategory } from "../../domain/verificationDocs";
import type { Raw } from "../../domain/partners";
import { mapVehicle, vehicleDocuments, type ComplianceState } from "../../services/vehicleService";
import type { Vehicle } from "../../types";
import { formatDate } from "../../utils/time";
import FileViewer, { type ViewerFile } from "./FileViewer";
import "../../styles/vehicleFiles.css";

const STATE_STYLE: Record<ComplianceState, string> = {
  Valid: "bg-green-50 text-green-700 border-green-200",
  Expiring: "bg-amber-50 text-amber-700 border-amber-200",
  Expired: "bg-red-50 text-red-700 border-red-200",
  Missing: "bg-gray-100 text-gray-500 border-gray-200",
};

/** A vehicle's papers and photos in one table; "Open" shows the file inside the panel. */
export default function VehicleDocumentTable({ raw }: { raw: Raw }) {
  const v = mapVehicle(raw as unknown as Vehicle);
  const docs = vehicleDocuments(v);
  const bike = isBikeCategory(v.category);
  const photos = v.photoUrl || v.roofCarrier || v.roofCarrierPhotoUrl || v.fuelType === "CNG" || bike
    ? [
        { label: bike ? "Front photo" : "Vehicle photo", url: v.photoUrl, show: true, note: "" },
        { label: "Back photo", url: v.backPhotoUrl, show: bike, note: "" },
        { label: "Roof carrier photo", url: v.roofCarrierPhotoUrl, show: !bike && (!!v.roofCarrier || v.fuelType === "CNG"), note: v.roofCarrier ? "Roof carrier fitted" : "CNG vehicle — roof carrier not declared" },
      ].filter((p) => p.show)
    : [];

  // Every uploaded file in the order of the table, so Next in the viewer walks down the rows.
  const value = (d: (typeof docs)[number]) => d.number || (d.expiry ? formatDate(d.expiry) || d.expiry : "Not recorded");
  const badge = (d: (typeof docs)[number]) => <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${STATE_STYLE[d.state]}`}>{d.state}</span>;
  const files: ViewerFile[] = [
    ...docs.flatMap((d) => {
      const note = <><span>{d.number ? `No. ${value(d)}` : d.expiry ? `Valid till ${value(d)}` : value(d)}</span>{badge(d)}</>;
      return [
        ...(d.url ? [{ label: d.label, url: d.url, note }] : []),
        ...(d.key === "rc" && v.rcBackDocUrl ? [{ label: `${d.label} — back`, url: v.rcBackDocUrl, note }] : []),
      ];
    }),
    ...photos.flatMap((p) => (p.url ? [{ label: p.label, url: p.url, note: p.note }] : [])),
  ];
  const [viewing, setViewing] = useState<number | null>(null);
  const open = (url: string | undefined, text = "Open") =>
    url ? <button type="button" className="vdx-open" onClick={() => setViewing(files.findIndex((f) => f.url === url))}>{text}</button> : <span className="vdx-none">No file</span>;

  return (
    <div className="vdx">
      <div className="vdx-table">
        <table>
          <thead>
            <tr><th>Document</th><th>Number / valid till</th><th>Status</th><th>File</th></tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.key}>
                <td><strong>{d.label}</strong>{!d.required && <small>If applicable</small>}{d.key === "rc" && v.fuelType ? <small><FuelText value={v.fuelType} /></small> : null}</td>
                <td>{value(d)}</td>
                <td>{badge(d)}</td>
                <td>
                  {open(d.url)}
                  {d.key === "rc" && v.rcBackDocUrl ? <> · {open(v.rcBackDocUrl, "Back")}</> : null}
                </td>
              </tr>
            ))}
            {photos.map((p) => (
              <tr key={p.label}>
                <td><strong>{p.label}</strong>{p.note ? <small>{p.note}</small> : null}</td>
                <td>—</td>
                <td>—</td>
                <td>{open(p.url)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {viewing !== null && <FileViewer files={files} index={viewing} onIndex={setViewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
