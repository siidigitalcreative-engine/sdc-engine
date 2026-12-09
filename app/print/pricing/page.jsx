import { redirect } from "next/navigation";

/* The tables moved to the Lockers page. Old links and bookmarks land there
   rather than on a missing page. */
export default function PricingMoved() {
  redirect("/lockers?tab=tables");
}
