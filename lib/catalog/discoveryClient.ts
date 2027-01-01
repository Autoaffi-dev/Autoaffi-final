import { catalogLinkAllowed, productionCatalogLinkAllowed, type CatalogItem } from "./discoveryCatalog";
import type { ViralOriginal, ViralSignal } from "../dashboard/viralObservations";

export type DiscoveryAction = "hide" | "save" | "decline" | "report";
type Source = "catalog" | "pilot";
type Surface = "suggestions" | "viral";
type Suggestion = CatalogItem & { kind: "group" | "page"; label: string };
type Idea = CatalogItem & { kind: "viral_idea" };
type Original = ViralOriginal & { signal: ViralSignal; commentDraft: string };
type Items = { suggestions: Suggestion; viral: Idea | Original };

export type DiscoveryFeed<S extends Surface> = {
  source: Source;
  userId: string;
  items: Items[S][];
  note: string;
};

function endpoint(source: Source) {
  return source === "pilot" ? "/api/dashboard/discovery-pilot" : "/api/dashboard/discovery-catalog";
}

export class DiscoveryAccessError extends Error {}
export class DiscoveryConflictError extends Error {}

function checkAccess(status: number) {
  if (status === 401) throw new DiscoveryAccessError("Log in to continue.");
  if (status === 403) throw new DiscoveryAccessError("This feature requires Pro or Elite.");
}

function validItem(item: unknown, source: Source, surface: Surface) {
  if (!item || typeof item !== "object") return false;
  const row = item as Record<string, unknown>;
  if (typeof row.id !== "string" || !row.id.trim() || typeof row.title !== "string" ||
      typeof row.why !== "string" || typeof row.sourceUrl !== "string") return false;
  if (source === "pilot" ? !catalogLinkAllowed(row.sourceUrl) : !productionCatalogLinkAllowed(row.sourceUrl)) return false;
  if (surface === "suggestions") return (row.kind === "group" || row.kind === "page") && typeof row.label === "string";
  if (source === "catalog") return row.kind === "viral_idea" && typeof row.angle === "string";
  const original = item as Original;
  return !("kind" in row) && Array.isArray(original.observations) &&
    typeof original.signal?.label === "string" && typeof original.signal.detail === "string" &&
    typeof original.commentDraft === "string";
}

export async function readDiscovery<S extends Surface>(
  surface: S, signal: AbortSignal
): Promise<DiscoveryFeed<S>> {
  const read = (source: Source) => fetch(`${endpoint(source)}?surface=${surface}`, { cache: "no-store", signal });
  let source: Source = process.env.NODE_ENV === "production" ? "catalog" : "pilot";
  let res = await read(source);
  if (source === "pilot" && res.status === 404) {
    source = "catalog";
    res = await read(source);
  }
  checkAccess(res.status);
  const body = await res.json().catch(() => null);
  const userId = typeof body?.userId === "string" ? body.userId.trim() : "";
  if (!res.ok || body?.ok !== true || !userId || (source === "pilot") !== (body.pilot === true) ||
      !Array.isArray(body.items) || !body.items.every((item: unknown) => validItem(item, source, surface))) {
    throw new Error("Could not load this list. Try again.");
  }
  return { source, userId, items: body.items, note: source === "pilot" ? body.sourceNote || "" : "" };
}

export async function updateDiscovery(source: Source, itemId: string, action: DiscoveryAction, editorUserId: string) {
  if (source === "catalog" && action !== "hide") throw new Error("This choice is unavailable.");
  if (!editorUserId.trim()) throw new Error("Could not confirm your choice. Try again.");
  const res = await fetch(endpoint(source), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ itemId, action, editorUserId }),
  });
  checkAccess(res.status);
  const body = await res.json().catch(() => null);
  if (res.status === 409 || body?.error === "EDITOR_SESSION_MISMATCH") {
    throw new DiscoveryConflictError("Could not confirm your choice. Try again.");
  }
  if (!res.ok || body?.ok !== true) {
    throw new Error("Could not confirm your choice. Try again.");
  }
}
