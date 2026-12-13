import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { acquireRefreshLock, decideRefreshLock, refreshLockExternalId, releaseRefreshLock } from "./refreshLock.ts";

const root = path.resolve(import.meta.dirname, "../..");

describe("refresh lock", () => {
  it("treats an active claim as busy and an expired claim as takeover", () => {
    const now = Date.parse("2026-12-13T12:00:00.000Z");
    assert.equal(
      decideRefreshLock({
        existing: null,
        nowMs: now,
        ttlMs: 60_000,
      }),
      "insert"
    );
    assert.equal(
      decideRefreshLock({
        existing: {
          external_id: refreshLockExternalId("social-lead-refresh"),
          claim_status: "claimed",
          claimed_at: "2026-12-13T11:59:30.000Z",
        },
        nowMs: now,
        ttlMs: 60_000,
      }),
      "busy"
    );
    assert.equal(
      decideRefreshLock({
        existing: {
          external_id: refreshLockExternalId("user:one"),
          claim_status: "claimed",
          claimed_at: "2026-12-13T11:00:00.000Z",
        },
        nowMs: now,
        ttlMs: 60_000,
      }),
      "takeover"
    );
  });

  it("does not run the body when the lock is busy, and continues when the lock store is unavailable", async () => {
    const busy = await acquireRefreshLock("social-lead-refresh", {
      from() {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          maybeSingle: async () => ({
            data: {
              scope: refreshLockExternalId("social-lead-refresh"),
              status: "claimed",
              claimed_at: new Date().toISOString(),
            },
            error: null,
          }),
        };
      },
    });
    assert.equal(busy.state, "busy");

    const unavailable = await acquireRefreshLock("user:one", {
      from() {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          maybeSingle: async () => ({ data: null, error: { message: "missing" } }),
        };
      },
    });
    assert.equal(unavailable.state, "unavailable");
  });

  it("keeps the scheduled scan and scopes customer refresh to the signed-in user", () => {
    const cron = fs.readFileSync(path.join(root, "app/api/cron/social-lead-refresh/route.ts"), "utf8");
    const route = fs.readFileSync(path.join(root, "app/api/dashboard/lead-opportunities/route.ts"), "utf8");
    const contact = fs.readFileSync(path.join(root, "app/api/leads-hub/send-to-contact-manager/route.ts"), "utf8");
    assert.match(cron, /engine: "global_distribution_v5_best_of_day"/);
    assert.match(cron, /skipped: "already_running"/);
    assert.match(cron, /include_reddit/);
    assert.match(route, /\.eq\("user_id", userId\)/);
    assert.doesNotMatch(route, /reddit/);
    assert.match(route, /offer_click_events/);
    assert.match(route, /sync is not called|sync-replies|business\/email\/sync-replies|event_type", "reply"/);
    assert.match(contact, /findReusableContact/);
    assert.match(contact, /\.eq\("user_id", userId\)/);
    assert.match(cron, /acquireRefreshLock\("social-lead-refresh"\)/);
    assert.match(route, /acquireRefreshLock\(`user:\$\{userId\}`\)/);
    assert.match(cron, /onConflict: "user_id,external_id"/);
    assert.match(route, /onConflict: "user_id,external_id"/);
    assert.match(route, /ignoreDuplicates: true/);
    const migration = fs.readFileSync(
      path.join(root, "supabase/migrations/20261213_lead_opportunity_dedupe.sql"),
      "utf8"
    );
    assert.match(migration, /create table if not exists public\.lead_refresh_locks/);
    assert.match(migration, /lead_signals_user_external_id_key/);
    assert.match(migration, /grant select, insert, update on table public\.lead_refresh_locks to service_role/);
  });
});

void releaseRefreshLock;
