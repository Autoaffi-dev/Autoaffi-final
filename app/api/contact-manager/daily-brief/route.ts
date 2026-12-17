import { NextResponse } from "next/server";
import { neutralDailyBrief, VIEWABLE_CONTACT_SOURCES } from "@/lib/contact-manager/contactRelease";
import { contactReleaseVerifiedCount } from "@/lib/contact-manager/contactReleaseGateway";
import { getSupabaseAdmin, requireUserId } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getTodayDate() {
  return new Date().toISOString().slice(0, 10);
}

export async function GET(req: Request) {
  try {
    const userId = await requireUserId(req);
    const supabase = getSupabaseAdmin();
    const today = getTodayDate();

    const { error } = await supabase
      .from("contact_manager_items")
      .select("id,source_type,status,do_not_contact,do_not_contact_reason")
      .eq("user_id", userId)
      .in("source_type", [...VIEWABLE_CONTACT_SOURCES])
      .limit(1);

    if (error) {
      return NextResponse.json(
        {
          ok: true,
          status: "withheld",
          brief: null,
          message: "The saved brief was withheld because current contacts could not be checked.",
        },
        { status: 200 }
      );
    }

    const verified = await contactReleaseVerifiedCount(userId);
    const brief = neutralDailyBrief(userId, today);
    if (verified !== null) {
      brief.summary = `Verified open replies: ${verified}.`;
      brief.meta = { ...brief.meta, basis: "verified", activeLeadCount: verified, verifiedOpenReplies: verified };
    }

    return NextResponse.json(
      {
        ok: true,
        mode: "live",
        status: "rebuilt",
        userId,
        briefDate: today,
        brief: {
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
          message_suggestions: null,
          messageSuggestions: null,
          meta: brief.meta,
        },
      },
      { status: 200 }
    );
  } catch (err: any) {
    const msg = err?.message || "CONTACT_MANAGER_DAILY_BRIEF_FAILED";
    const status = msg === "UNAUTHORIZED" ? 401 : 500;

    return NextResponse.json(
      {
        ok: false,
        error: msg,
        brief: null,
      },
      { status }
    );
  }
}
