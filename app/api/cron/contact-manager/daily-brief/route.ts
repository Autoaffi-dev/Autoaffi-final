import { NextResponse } from "next/server";
import { neutralDailyBrief, VIEWABLE_CONTACT_SOURCES } from "@/lib/contact-manager/contactRelease";
import { contactReleaseVerifiedCount } from "@/lib/contact-manager/contactReleaseGateway";
import { getSupabaseAdmin } from "@/lib/supabase/server";
import { isCronRequestAuthorized } from "@/lib/auth/cronAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type DailyBriefPayload = {
  userId: string;
  briefDate: string;
  title: string;
  summary: string;
  priorityFocus: string;
  manualLeadTask: string;
  warning: string;
  successTask: string;
  hotLeadIds: string[];
  warmLeadIds: string[];
  followUpLeadIds: string[];
  noAnswerLeadIds: string[];
  successfulLeadIds: string[];
  planItems: Array<{
    type: string;
    title: string;
    description: string;
    priority: "high" | "medium" | "low";
  }>;
  messageSuggestions: {
    firstContact: string;
    followUp: string;
    noAnswer: string;
    successful: string;
  } | null;
  meta: Record<string, unknown>;
};

function getTodayDate() {
  return new Date().toISOString().slice(0, 10);
}

async function buildDailyBriefForUser(userId: string, briefDate: string): Promise<DailyBriefPayload> {
  const brief = neutralDailyBrief(userId, briefDate);
  const verified = await contactReleaseVerifiedCount(userId);
  if (verified === null) return brief;
  return {
    ...brief,
    summary: `Verified open replies: ${verified}.`,
    meta: { ...brief.meta, basis: "verified", activeLeadCount: verified, verifiedOpenReplies: verified },
  };
}

export async function GET(req: Request) {
  try {
    if (!isCronRequestAuthorized(req)) {
      return NextResponse.json(
        {
          ok: false,
          error: "UNAUTHORIZED_CRON",
        },
        { status: 401 }
      );
    }

    const supabase = getSupabaseAdmin();
    const briefDate = getTodayDate();

    const { data: itemsData, error: itemsError } = await supabase
      .from("contact_manager_items")
      .select("user_id,source_type")
      .eq("is_archived", false)
      .in("source_type", [...VIEWABLE_CONTACT_SOURCES])
      .limit(5000);

    if (itemsError) {
      return NextResponse.json(
        {
          ok: false,
          error: "CONTACT_MANAGER_ITEMS_READ_FAILED",
          details: itemsError.message,
        },
        { status: 500 }
      );
    }

    const userIds = Array.from(
      new Set(
        (itemsData || [])
          .map((item: { user_id?: string | null }) => item.user_id)
          .filter((userId: string | null | undefined): userId is string => Boolean(userId))
      )
    );

    if (userIds.length === 0) {
      return NextResponse.json(
        {
          ok: true,
          mode: "live",
          briefDate,
          generated: 0,
          message: "No Contact Manager users found.",
        },
        { status: 200 }
      );
    }

    const payloads = await Promise.all(userIds.map(async (userId) => {
      const brief = await buildDailyBriefForUser(userId, briefDate);

      return {
        user_id: brief.userId,
        brief_date: brief.briefDate,
        title: brief.title,
        summary: brief.summary,
        priority_focus: brief.priorityFocus,
        manual_lead_task: brief.manualLeadTask,
        warning: brief.warning,
        success_task: brief.successTask,
        hot_lead_ids: brief.hotLeadIds,
        warm_lead_ids: brief.warmLeadIds,
        follow_up_lead_ids: brief.followUpLeadIds,
        no_answer_lead_ids: brief.noAnswerLeadIds,
        successful_lead_ids: brief.successfulLeadIds,
        plan_items: brief.planItems,
        message_suggestions: brief.messageSuggestions ?? {},
        meta: brief.meta,
        updated_at: new Date().toISOString(),
      };
    }));

    const { error: upsertError } = await supabase
      .from("contact_manager_daily_briefs")
      .upsert(payloads, {
        onConflict: "user_id,brief_date",
      });

    if (upsertError) {
      return NextResponse.json(
        {
          ok: false,
          error: "CONTACT_MANAGER_DAILY_BRIEF_UPSERT_FAILED",
          details: upsertError.message,
        },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        mode: "live",
        briefDate,
        generated: payloads.length,
        users: userIds.length,
      },
      { status: 200 }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "CONTACT_MANAGER_DAILY_BRIEF_CRON_FAILED";
    return NextResponse.json(
      {
        ok: false,
        error: message,
      },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  return GET(req);
}
