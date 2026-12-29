import fs from "node:fs";
import path from "node:path";
import type { CatalogItem } from "./discoveryCatalog";
import type { ViralOriginal } from "../dashboard/viralObservations";

export function localPilotEnabled(): boolean {
  return process.env.AUTOAFFI_LOCAL_PILOT === "1" && process.env.NODE_ENV !== "production";
}

export function loadPilotOriginals(): ViralOriginal[] {
  const file = path.join(process.cwd(), "data/pilot/viral-observations.json");
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { source?: string; items?: ViralOriginal[] };
  if (parsed.source !== "synthetic-pilot-only" || !Array.isArray(parsed.items)) return [];
  return parsed.items;
}

export function loadPilotSuggestions(): CatalogItem[] {
  const file = path.join(process.cwd(), "data/pilot/suggestions.json");
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { source?: string; items?: CatalogItem[] };
  if (parsed.source !== "synthetic-pilot-only" || !Array.isArray(parsed.items)) return [];
  return parsed.items;
}

type PilotMemory = {
  hidden: Map<string, Set<string>>;
  saved: Map<string, Set<string>>;
  reported: Map<string, Set<string>>;
};

const memory: PilotMemory = {
  hidden: new Map(),
  saved: new Map(),
  reported: new Map(),
};

function bucket(map: Map<string, Set<string>>, userId: string): Set<string> {
  const current = map.get(userId) ?? new Set<string>();
  map.set(userId, current);
  return current;
}

export function pilotHiddenIds(userId: string): string[] {
  return [...bucket(memory.hidden, userId)];
}

export function pilotMark(userId: string, itemId: string, action: "hide" | "save" | "report"): void {
  const map = action === "hide" ? memory.hidden : action === "save" ? memory.saved : memory.reported;
  bucket(map, userId).add(itemId);
}

export function pilotSavedIds(userId: string): string[] {
  return [...bucket(memory.saved, userId)];
}
