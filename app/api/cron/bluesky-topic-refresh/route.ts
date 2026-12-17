import { NextResponse } from "next/server";
import { isCronRequestAuthorized } from "@/lib/auth/cronAuth";
import {
  blueskyScheduledSearchEnabled,
  configuredBlueskyTopics,
  missingBlueskySearchSettings,
  summarizeBlueskyTopics,
} from "@/lib/leads/blueskySearch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Isolated Bluesky topic run. Off unless BLUESKY_SCHEDULED_SEARCH=true.
 * Cron auth is required first. force=true and every other query parameter
 * are ignored. This route does not read or write the global pool, lead
 * signals, scores, distribution, or Contact Manager.
 */
export async function GET(req: Request) {
  if (!isCronRequestAuthorized(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  if (!blueskyScheduledSearchEnabled(process.env)) {
    return NextResponse.json(
      {
        ok: false,
        error: "BLUESKY_SCHEDULED_SEARCH_DISABLED",
        state: "disabled",
        provider: "bluesky",
      },
      { status: 503 }
    );
  }

  const missing = missingBlueskySearchSettings(process.env);
  const topics = configuredBlueskyTopics(process.env);
  if (missing.length > 0 || !topics) {
    return NextResponse.json(
      {
        ok: false,
        error: "BLUESKY_CONFIGURATION_MISSING",
        missing: [...missing, ...(topics ? [] : ["BLUESKY_TOPIC_QUERIES"])],
      },
      { status: 503 }
    );
  }

  const summary = await summarizeBlueskyTopics({ queries: topics, limit: 5 });
  const persisted = false;
  if (summary.deferred) {
    return NextResponse.json(
      {
        ok: false,
        error: "BLUESKY_SEARCH_DEFERRED",
        topics: summary.topics,
        storedPeople: 0,
        persisted,
        customerVisible: false,
      },
      { status: 503 }
    );
  }
  if (!summary.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: "BLUESKY_SEARCH_FAILED",
        topics: summary.topics,
        storedPeople: 0,
        persisted,
        customerVisible: false,
      },
      { status: 502 }
    );
  }

  return NextResponse.json({
    ok: true,
    mode: "bluesky_topics_only",
    partial: summary.partial,
    empty: summary.empty,
    topics: summary.topics,
    storedPeople: 0,
    persisted,
    customerVisible: false,
  });
}
