import fs from "node:fs";
import path from "node:path";
import { productionCatalogLinkAllowed, type CatalogItem } from "./discoveryCatalog";

const EXAMPLE_HOST = /(^|\.)example\.com$/i;

export function productionCatalogItemAllowed(item: CatalogItem): boolean {
  if (item.status !== "verified") return false;
  if (!item.verifiedAt || !item.publishedAt) return false;
  if (!productionCatalogLinkAllowed(item.sourceUrl)) return false;
  try {
    const host = new URL(item.sourceUrl).hostname.toLowerCase();
    if (EXAMPLE_HOST.test(host) || host === "example.com") return false;
  } catch {
    return false;
  }
  return true;
}

export function loadProductionCatalog(): CatalogItem[] {
  const file = path.join(process.cwd(), "data/catalog/production.json");
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { source?: string; items?: CatalogItem[] };
  if (parsed.source !== "production" || !Array.isArray(parsed.items)) return [];
  return parsed.items.filter(productionCatalogItemAllowed);
}
