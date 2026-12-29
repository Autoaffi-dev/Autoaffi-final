/** Isolated Awin link model. Customer save stays closed while Awin is not beta-ready. */

const ALLOWED_HOSTS = new Set(["www.awin1.com", "awin1.com"]);

export type AwinLinkInput = {
  advertiserId: string;
  publisherId: string;
  destinationUrl: string;
  clickref: string;
  existingClickref?: string | null;
  expectedPublisherId?: string | null;
  approvedAdvertiserIds?: string[] | null;
};

export type AwinLinkResult =
  | { ok: true; affiliateLink: string; clickref: string; advertiserId: string }
  | { ok: false; error: string };

function digits(value: string): boolean {
  return /^[0-9]+$/.test(value);
}

export function buildIsolatedAwinLink(input: AwinLinkInput): AwinLinkResult {
  if (!digits(input.advertiserId)) return { ok: false, error: "AWIN_ADVERTISER_ID_REQUIRED" };
  if (!digits(input.publisherId)) return { ok: false, error: "AWIN_PUBLISHER_ID_REQUIRED" };
  if (!input.expectedPublisherId || !input.approvedAdvertiserIds) {
    return { ok: false, error: "AWIN_SERVER_CONFIG_REQUIRED" };
  }
  if (input.publisherId !== input.expectedPublisherId) {
    return { ok: false, error: "AWIN_ACCOUNT_MISMATCH" };
  }
  if (!input.approvedAdvertiserIds.includes(input.advertiserId)) {
    return { ok: false, error: "AWIN_ADVERTISER_NOT_APPROVED" };
  }
  if (!input.clickref.trim()) return { ok: false, error: "AWIN_CLICKREF_REQUIRED" };
  if (input.existingClickref && input.existingClickref !== input.clickref) {
    return { ok: false, error: "AWIN_CLICKREF_CONFLICT" };
  }

  let destination: URL;
  try {
    destination = new URL(input.destinationUrl);
  } catch {
    return { ok: false, error: "AWIN_DESTINATION_INVALID" };
  }
  if (destination.protocol !== "https:") return { ok: false, error: "AWIN_DESTINATION_PROTOCOL" };

  const link = new URL("https://www.awin1.com/cread.php");
  link.searchParams.set("awinmid", input.advertiserId);
  link.searchParams.set("awinaffid", input.publisherId);
  link.searchParams.set("ued", destination.toString());
  link.searchParams.set("clickref", input.clickref);

  if (!ALLOWED_HOSTS.has(link.hostname)) return { ok: false, error: "AWIN_HOST_REJECTED" };
  if (link.searchParams.get("awinmid") === "XXX") return { ok: false, error: "AWIN_PLACEHOLDER_REJECTED" };

  return {
    ok: true,
    affiliateLink: link.toString(),
    clickref: input.clickref,
    advertiserId: input.advertiserId,
  };
}

export function awinProductUrlIsNotTrackingLink(productUrl: string, affiliateLink: string): boolean {
  return productUrl === affiliateLink;
}
