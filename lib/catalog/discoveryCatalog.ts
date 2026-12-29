export type CatalogKind = "viral_idea" | "group" | "page";
export type CatalogStatus = "draft" | "verified" | "unpublished";

export type CatalogItem = {
  id: string;
  kind: CatalogKind;
  title: string;
  sourceName: string;
  sourceUrl: string;
  publishedAt: string | null;
  verifiedAt: string | null;
  expiresAt: string | null;
  language: string;
  region: string | null;
  niche: string;
  status: CatalogStatus;
  why: string;
  angle: string;
  rules: string | null;
  growthClaim: boolean;
  observations: number;
  audience?: string | null;
};

const ALLOWED_HOSTS = new Set([
  "example.com",
  "www.example.com",
  "facebook.com",
  "www.facebook.com",
]);

const PRODUCTION_HOSTS = new Set(["facebook.com", "www.facebook.com"]);

export function catalogLinkAllowed(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    return ALLOWED_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function productionCatalogLinkAllowed(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    return PRODUCTION_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function visibleCatalogItems(
  items: CatalogItem[],
  input: { niche: string | null; audience?: string | null; hiddenIds: string[]; nowIso: string; kind?: CatalogKind | CatalogKind[] }
): CatalogItem[] {
  const kinds = input.kind ? (Array.isArray(input.kind) ? input.kind : [input.kind]) : null;
  const hidden = new Set(input.hiddenIds);
  const niche = (input.niche || "").trim().toLowerCase();
  const audience = (input.audience || "").trim().toLowerCase();
  const seen = new Set<string>();
  const visible: CatalogItem[] = [];

  for (const item of items) {
    if (item.status !== "verified") continue;
    if (hidden.has(item.id)) continue;
    if (kinds && !kinds.includes(item.kind)) continue;
    if (!catalogLinkAllowed(item.sourceUrl)) continue;
    if (item.expiresAt && item.expiresAt <= input.nowIso) continue;
    if (niche && item.niche.trim().toLowerCase() !== niche) continue;
    if (audience && item.audience && item.audience.trim().toLowerCase() !== audience) continue;
    const key = `${item.kind}|${item.sourceUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);
    visible.push(item);
  }
  return visible;
}

export function ideaLabel(item: CatalogItem): "aktuell idé" | "observed change" {
  if (item.growthClaim && item.observations >= 2) return "observed change";
  return "aktuell idé";
}

export function addCatalogItem(items: CatalogItem[], item: CatalogItem): CatalogItem[] {
  return [...items.filter((row) => row.id !== item.id), { ...item, status: "draft" }];
}

export function verifyCatalogItem(items: CatalogItem[], id: string, verifiedAt: string): CatalogItem[] {
  return items.map((item) => (item.id === id ? { ...item, status: "verified", verifiedAt } : item));
}

export function unpublishCatalogItem(items: CatalogItem[], id: string): CatalogItem[] {
  return items.map((item) => (item.id === id ? { ...item, status: "unpublished" } : item));
}
