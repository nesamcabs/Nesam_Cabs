import { brandLookOf, type BrandLook } from "../../domain/brandLook";

/** A source's current logo as a small square mark on a white tile. Pass a look, or a stored brand id / shown brand name. */
export function BrandLogo({ brand, size = 16, className = "" }: { brand: BrandLook | string | null | undefined; size?: number; className?: string }) {
  const look = typeof brand === "string" || brand == null ? brandLookOf(brand) : brand;
  if (!look) return null;
  return (
    <span aria-hidden="true" className={`inline-grid shrink-0 place-items-center overflow-hidden rounded-md bg-white ${className}`} style={{ width: size, height: size }}>
      <img
        src={look.logo}
        alt=""
        width={size}
        height={size}
        draggable={false}
        className={look.cropMark ? "object-cover object-left" : "object-contain"}
        style={{ width: size, height: size, transform: look.zoom ? `scale(${look.zoom})` : undefined }}
      />
    </span>
  );
}
