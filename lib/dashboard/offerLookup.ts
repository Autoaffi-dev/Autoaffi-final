export type OfferLookupResult =
  | { status: "found"; offer: { id: string; source?: string | null; title?: string | null } }
  | { status: "missing" }
  | { status: "read_error" }
  | { status: "unauthorized" }
  | { status: "cj_blocked" };

export async function lookupOwnedOffer(input: {
  offerId: string;
  channel: "posts" | "reels";
}): Promise<OfferLookupResult> {
  try {
    const res = await fetch(`/api/affiliate/products/list?id=${encodeURIComponent(input.offerId)}`, { cache: "no-store" });
    if (res.status === 401) return { status: "unauthorized" };
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.ok) return { status: "read_error" };
    const items = Array.isArray(body.items) ? body.items : [];
    const offer = items.find((row: { id?: string }) => row.id === input.offerId) || null;
    if (!offer) return { status: "missing" };
    if (input.channel === "reels" && String(offer.source || "").toLowerCase() === "cj") {
      return { status: "cj_blocked" };
    }
    return { status: "found", offer };
  } catch {
    return { status: "read_error" };
  }
}
