import LotArt from "./LotArt";
import type { Lot } from "@/modules/auction/engine";

/** The product's photo, or the drawing that stands in for one in the demo. */
export default function LotPicture({ lot }: { lot: Lot }) {
  // eslint-disable-next-line @next/next/no-img-element -- already sized when staff upload it
  return lot.photo ? <img className="art photo" src={lot.photo} alt={lot.title} /> : <LotArt name={lot.art ?? "suitcase"} title={lot.title} />;
}
