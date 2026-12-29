import fs from "node:fs";
import path from "node:path";
import {
  addCatalogItem,
  unpublishCatalogItem,
  verifyCatalogItem,
  type CatalogItem,
} from "../lib/catalog/discoveryCatalog";

const file = process.argv[2];
const action = process.argv[3];
if (!file || !action) {
  console.error("Usage: catalog-maintain <json-file> <add|verify|unpublish> ...");
  process.exit(1);
}

const resolved = path.resolve(file);
const parsed = JSON.parse(fs.readFileSync(resolved, "utf8")) as { source: string; items: CatalogItem[] };

if (action === "verify") {
  parsed.items = verifyCatalogItem(parsed.items, process.argv[4], new Date().toISOString());
} else if (action === "unpublish") {
  parsed.items = unpublishCatalogItem(parsed.items, process.argv[4]);
} else if (action === "add") {
  const item = JSON.parse(process.argv[4]) as CatalogItem;
  parsed.items = addCatalogItem(parsed.items, item);
} else {
  console.error("Unknown action");
  process.exit(1);
}

fs.writeFileSync(resolved, JSON.stringify(parsed, null, 2));
