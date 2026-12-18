import { hash } from "./util";

/** Sandbox shipping-label API: returns a carrier reference and a ZPL-style label body. */
export function createCarrierLabel(s: { code: string; recipient: string; address: string; weight_kg: string | number }) {
  const ref = `RSX${(hash(s.code) % 1e9).toString().padStart(9, "0")}`;
  const label = [
    "^XA", "^FO40,40^A0N,40,40^FDRouteSphere Sandbox Carrier^FS",
    `^FO40,100^A0N,30,30^FDTo: ${s.recipient}^FS`, `^FO40,140^A0N,26,26^FD${s.address}^FS`,
    `^FO40,190^A0N,26,26^FDWeight: ${s.weight_kg} kg  Ref: ${s.code}^FS`,
    `^FO40,240^BCN,100,Y,N,N^FD${ref}^FS`, "^XZ",
  ].join("\n");
  return { carrierRef: ref, label };
}
