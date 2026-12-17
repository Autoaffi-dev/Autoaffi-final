import { NextResponse } from "next/server";
import {
  administrativeContactFields,
  buildContactSuggestion,
  contactSourceMayBeViewed,
  VIEWABLE_CONTACT_SOURCES,
} from "@/lib/contact-manager/contactRelease";
import { questionFromVerifiedLead } from "@/lib/contact-manager/contactCustomerView";
import { contactReleaseConfigured, contactReleasePreview } from "@/lib/contact-manager/contactReleaseGateway";
import { getSupabaseAdmin, requireUserId } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ContactStatus =
  | "new"
  | "saved"
  | "contacted"
  | "replied"
  | "interested"
  | "follow_up"
  | "no_answer"
  | "stop_contact"
  | "successful"
  | "won"
  | "lost"
  | "archived";

type ContactTemperature = "cold" | "warm" | "hot";

type SupabaseAdminClient = any;

type ContactManagerActivity = {
  id: string;
  user_id: string;
  contact_manager_item_id: string;

  activity_type: string;
  title: string;
  description: string | null;

  previous_status: string | null;
  new_status: string | null;

  message_snapshot: string | null;
  notes_snapshot: string | null;

  next_follow_up_at: string | null;

  meta: Record<string, any>;

  created_at: string;
};

type ContactManagerItem = {
  id: string;
  user_id: string;

  source_type: string;
  source_record_id: string;
  source_label: string | null;
  source_url: string | null;

  name: string | null;
  title: string | null;
  description: string | null;
  email: string | null;
  phone: string | null;

  temperature: ContactTemperature;
  status: ContactStatus;

  next_step: string | null;
  suggested_opener: string | null;
  notes: string | null;

  last_touch_at: string | null;
  next_follow_up_at: string | null;

  is_archived: boolean;
  is_won: boolean;
  is_lost: boolean;
  do_not_contact: boolean;
  do_not_contact_reason: string | null;

  meta: Record<string, any>;

  created_at: string;
  updated_at: string;

  activities: ContactManagerActivity[];
  server_suggestion: string | null;
  guidance: string | null;
  question: string | null;
  contact_view: boolean;
  contact_suggest: boolean;
  contact_send: boolean;
};

function jsonError(status: number, payload: any) {
  return NextResponse.json(payload, { status });
}

function asString(value: unknown, fallback = "") {
  if (typeof value === "string") return value.trim();
  if (value === null || value === undefined) return fallback;
  return String(value).trim();
}

function normalizeTemperature(value: unknown): ContactTemperature {
  const raw = asString(value).toLowerCase();

  if (raw === "hot") return "hot";
  if (raw === "warm") return "warm";

  return "cold";
}

function normalizeStatus(value: unknown): ContactStatus {
  const raw = asString(value).toLowerCase();

  if (
    raw === "new" ||
    raw === "saved" ||
    raw === "contacted" ||
    raw === "replied" ||
    raw === "interested" ||
    raw === "follow_up" ||
    raw === "no_answer" ||
    raw === "stop_contact" ||
    raw === "successful" ||
    raw === "won" ||
    raw === "lost" ||
    raw === "archived"
  ) {
    return raw;
  }

  return "new";
}

function sourceDisplayName(sourceType: string, fallback?: string | null) {
  if (fallback) return fallback;

  switch (sourceType) {
    case "social-lead-engine":
      return "Social Lead Engine";
    case "business-finder":
      return "Business Finder";
    case "qr-leads":
      return "QR Leads";
    case "tracking-id-engine":
      return "Tracking ID Engine";
    case "gpt-store":
      return "GPT Store Lead";
    case "mlgs":
      return "MLGS";
    case "manual":
      return "Manual";
    default:
      return "Contact Manager";
  }
}

function displayTitle(row: any) {
  return (
    asString(row.title) ||
    asString(row.name) ||
    asString(row.email) ||
    asString(row.phone) ||
    "Untitled contact"
  );
}

function displayDescription(row: any) {
  return asString(row.description) || "No extra context yet.";
}

function normalizeActivity(row: any): ContactManagerActivity {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    contact_manager_item_id: String(row.contact_manager_item_id),

    activity_type: asString(row.activity_type, "system"),
    title: asString(row.title, "Activity"),
    description: row.description || null,

    previous_status: row.previous_status || null,
    new_status: row.new_status || null,

    message_snapshot: row.message_snapshot || null,
    notes_snapshot: row.notes_snapshot || null,

    next_follow_up_at: row.next_follow_up_at || null,

    meta: row.meta || {},

    created_at: row.created_at,
  };
}

async function suggestionForItem(
  userId: string,
  item: ContactManagerItem
): Promise<{ guidance: string | null; suggest: boolean; send: boolean } | null> {
  if (item.is_archived) return null;
  if (!contactReleaseConfigured()) return { guidance: null, suggest: false, send: false };
  if (item.source_type !== "qr-leads" && item.source_type !== "business-finder") return null;
  if (!item.email || !item.source_record_id) return { guidance: null, suggest: false, send: false };
  const preview = await contactReleasePreview({
    actorId: userId,
    action: item.source_type === "qr-leads" ? "explicit_request_one_reply" : "first_outreach",
    sourceType: item.source_type,
    sourceRecordId: item.source_record_id,
    recipient: item.email,
  });
  const suggestion = preview.suggest
    ? buildContactSuggestion({
        sourceType: item.source_type,
        ownerId: item.user_id,
        actorId: userId,
        stop: item,
        purpose: {
          recordedBy: "server",
          source: item.source_type,
          kind: item.source_type === "qr-leads" ? "explicit_request_one_reply" : "first_outreach",
          ownerId: item.user_id,
          recipientId: item.source_record_id,
        },
        priorServerSends: 0,
      })
    : null;
  return {
    guidance: suggestion?.allowed ? suggestion.text : null,
    suggest: preview.suggest === true,
    send: preview.send === true && preview.ok === true,
  };
}

async function attachVerifiedQuestions(supabase: ReturnType<typeof getSupabaseAdmin>, userId: string, items: ContactManagerItem[]) {
  const ids = items
    .filter((item) => item.source_type === "qr-leads" && item.source_record_id)
    .map((item) => item.source_record_id);
  if (ids.length === 0) return;
  const { data } = await supabase.from("qr_leads").select("id,user_id,email,message").eq("user_id", userId).in("id", ids);
  for (const item of items) {
    const lead = (data || []).find((row: { id?: unknown }) => String(row.id) === item.source_record_id) || null;
    item.question = questionFromVerifiedLead(item, lead);
  }
}

function normalizeContact(
  row: any,
  activities: ContactManagerActivity[]
): ContactManagerItem {
  const sourceType = asString(row.source_type, "manual");
  const sourceLabel = sourceDisplayName(sourceType, row.source_label);
  const administrative = administrativeContactFields(row);

  return {
    id: String(row.id),
    user_id: String(row.user_id),

    source_type: sourceType,
    source_record_id: asString(row.source_record_id),
    source_label: sourceLabel,
    source_url: row.source_url || null,

    name: row.name || null,
    title: displayTitle(row),
    description: displayDescription(row),
    email: row.email || null,
    phone: row.phone || null,

    temperature: normalizeTemperature(row.temperature),
    status: normalizeStatus(row.status),

    next_step: administrative.next_step,
    suggested_opener: administrative.suggested_opener,
    notes: row.notes || null,

    last_touch_at: row.last_touch_at || null,
    next_follow_up_at: administrative.next_follow_up_at,

    is_archived: Boolean(row.is_archived),
    is_won: Boolean(row.is_won),
    is_lost: Boolean(row.is_lost),
    do_not_contact: administrative.do_not_contact,
    do_not_contact_reason: administrative.do_not_contact_reason,

    meta: row.meta || {},

    created_at: row.created_at,
    updated_at: row.updated_at,

    activities,
    server_suggestion: null as string | null,
    guidance: null as string | null,
    question: null,
    contact_view: contactSourceMayBeViewed(sourceType),
    contact_suggest: false,
    contact_send: false,
  };
}

function countBy(items: ContactManagerItem[], status: ContactStatus) {
  return items.filter((item) => item.status === status).length;
}

function countTemperature(
  items: ContactManagerItem[],
  temperature: ContactTemperature
) {
  return items.filter((item) => item.temperature === temperature).length;
}

function groupBySource(items: ContactManagerItem[]) {
  const map = new Map<
    string,
    {
      sourceType: string;
      sourceLabel: string;
      count: number;
      hot: number;
      warm: number;
      cold: number;
    }
  >();

  for (const item of items) {
    const existing =
      map.get(item.source_type) ||
      ({
        sourceType: item.source_type,
        sourceLabel: item.source_label || sourceDisplayName(item.source_type),
        count: 0,
        hot: 0,
        warm: 0,
        cold: 0,
      } satisfies {
        sourceType: string;
        sourceLabel: string;
        count: number;
        hot: number;
        warm: number;
        cold: number;
      });

    existing.count += 1;

    if (item.temperature === "hot") existing.hot += 1;
    if (item.temperature === "warm") existing.warm += 1;
    if (item.temperature === "cold") existing.cold += 1;

    map.set(item.source_type, existing);
  }

  return Array.from(map.values()).sort((a, b) => b.count - a.count);
}

function groupPipeline(items: ContactManagerItem[]) {
  return {
    new: items.filter((item) => item.status === "new"),
    saved: items.filter((item) => item.status === "saved"),
    contacted: items.filter((item) => item.status === "contacted"),
    replied: items.filter((item) => item.status === "replied"),
    interested: items.filter((item) => item.status === "interested"),
    follow_up: items.filter((item) => item.status === "follow_up"),
    no_answer: items.filter((item) => item.status === "no_answer"),
    stop_contact: items.filter(
      (item) => item.status === "stop_contact" || item.do_not_contact
    ),
    successful: items.filter(
      (item) => item.status === "successful" || item.status === "won"
    ),
    won: items.filter((item) => item.status === "won"),
    lost: items.filter((item) => item.status === "lost"),
    archived: items.filter((item) => item.status === "archived"),
  };
}

function buildTabCounts(items: ContactManagerItem[]) {
  return {
    new_leads: items.filter(
      (item) => item.status === "new" || item.status === "saved"
    ).length,
    contacted: items.filter((item) => item.status === "contacted").length,
    follow_up: items.filter((item) => item.status === "follow_up").length,
    replied_interested: items.filter(
      (item) => item.status === "replied" || item.status === "interested"
    ).length,
    no_answer: items.filter((item) => item.status === "no_answer").length,
    stop_contact: items.filter(
      (item) => item.status === "stop_contact" || item.do_not_contact
    ).length,
    successful: items.filter(
      (item) => item.status === "successful" || item.status === "won"
    ).length,
  };
}

export async function GET(req: Request) {
  try {
    const userId = await requireUserId(req);
    const supabase = getSupabaseAdmin() as SupabaseAdminClient;

    const url = new URL(req.url);

    const limit = Math.min(Number(url.searchParams.get("limit") || 200), 500);
    const includeArchived = url.searchParams.get("includeArchived") === "true";
    const statusFilter = asString(url.searchParams.get("status"));
    const temperatureFilter = asString(url.searchParams.get("temperature"));
    const sourceTypeFilter = asString(url.searchParams.get("sourceType"));

    let query = supabase
      .from("contact_manager_items")
      .select(
        [
          "id",
          "user_id",
          "source_type",
          "source_record_id",
          "source_label",
          "source_url",
          "name",
          "title",
          "description",
          "email",
          "phone",
          "temperature",
          "status",
          "next_step",
          "suggested_opener",
          "notes",
          "last_touch_at",
          "next_follow_up_at",
          "is_archived",
          "is_won",
          "is_lost",
          "do_not_contact",
          "do_not_contact_reason",
          "meta",
          "created_at",
          "updated_at",
        ].join(",")
      )
      .eq("user_id", userId)
      .in("source_type", [...VIEWABLE_CONTACT_SOURCES])
      .order("updated_at", { ascending: false })
      .limit(limit);

    if (!includeArchived) {
      query = query.eq("is_archived", false);
    }

    if (statusFilter) {
      query = query.eq("status", statusFilter);
    }

    if (temperatureFilter) {
      query = query.eq("temperature", temperatureFilter);
    }

    if (sourceTypeFilter) {
      query = query.eq("source_type", sourceTypeFilter);
    }

    const { data, error } = await query;

    if (error) {
      return jsonError(500, {
        ok: false,
        error: "CONTACT_MANAGER_OVERVIEW_FAILED",
        details: error.message,
      });
    }

    const rawRows = data || [];
    const itemIds = rawRows.map((row: any) => String(row.id)).filter(Boolean);

    let activitiesByItem = new Map<string, ContactManagerActivity[]>();

    if (itemIds.length > 0) {
      const { data: activityRows, error: activityError } = await supabase
        .from("contact_manager_activity_log")
        .select(
          [
            "id",
            "user_id",
            "contact_manager_item_id",
            "activity_type",
            "title",
            "description",
            "previous_status",
            "new_status",
            "message_snapshot",
            "notes_snapshot",
            "next_follow_up_at",
            "meta",
            "created_at",
          ].join(",")
        )
        .eq("user_id", userId)
        .in("contact_manager_item_id", itemIds)
        .order("created_at", { ascending: false });

      if (activityError) {
        return jsonError(500, {
          ok: false,
          error: "CONTACT_MANAGER_ACTIVITY_LOG_FAILED",
          details: activityError.message,
        });
      }

      for (const row of activityRows || []) {
        const activity = normalizeActivity(row);
        const current =
          activitiesByItem.get(activity.contact_manager_item_id) || [];

        current.push(activity);
        activitiesByItem.set(activity.contact_manager_item_id, current);
      }
    }

    const items = await Promise.all(
      rawRows.map(async (row: any) => {
        const item = normalizeContact(row, activitiesByItem.get(String(row.id)) || []);
        const decision = item.is_archived ? null : await suggestionForItem(userId, item);
        item.server_suggestion = decision?.guidance ?? null;
        item.guidance = decision?.guidance ?? null;
        item.contact_suggest = decision?.suggest === true;
        item.contact_send = decision?.send === true;
        return item;
      })
    );
    await attachVerifiedQuestions(supabase, userId, items);

    const activeItems = items.filter((item) => !item.is_archived);
    const pipeline = groupPipeline(items);
    const tabCounts = buildTabCounts(activeItems);

    return NextResponse.json({
      ok: true,
      mode: "live",
      userId,
      count: items.length,
      counts: {
        all: items.length,

        new: countBy(items, "new"),
        saved: countBy(items, "saved"),
        contacted: countBy(items, "contacted"),
        replied: countBy(items, "replied"),
        interested: countBy(items, "interested"),
        follow_up: countBy(items, "follow_up"),
        no_answer: countBy(items, "no_answer"),
        stop_contact: items.filter(
          (item) => item.status === "stop_contact" || item.do_not_contact
        ).length,
        successful: items.filter(
          (item) => item.status === "successful" || item.status === "won"
        ).length,
        won: countBy(items, "won"),
        lost: countBy(items, "lost"),
        archived: countBy(items, "archived"),

        hot: countTemperature(items, "hot"),
        warm: countTemperature(items, "warm"),
        cold: countTemperature(items, "cold"),

        active: activeItems.length,
        doNotContact: items.filter((item) => item.do_not_contact).length,
        needsFollowUp: items.filter(
          (item) =>
            item.next_follow_up_at &&
            new Date(item.next_follow_up_at).getTime() <= Date.now()
        ).length,
      },
      bySource: groupBySource(items),
      tabCounts,
      pipeline,
      items,
    });
  } catch (err: any) {
    const msg = err?.message || "Unknown error";
    const status = msg === "UNAUTHORIZED" ? 401 : 500;

    return jsonError(status, {
      ok: false,
      error: msg,
    });
  }
}