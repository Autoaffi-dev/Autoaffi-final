import { createClient } from "@supabase/supabase-js";
import Link from "next/link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getAdminSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  return createClient(url, key, { auth: { persistSession: false } });
}

async function readTokenFromParams(params: any): Promise<string | null> {
  if (!params) return null;
  if (typeof params?.then === "function") {
    const resolved = await params;
    return (resolved?.token || null) as string | null;
  }
  return (params?.token || null) as string | null;
}

function buildThanksCopy(saved?: string) {
  if (saved === "one_reply") {
    return {
      kicker: "Autoaffi",
      headline: "Your details were received",
      body: ["A reply is possible only when the server has recorded the request. This page does not confirm a reply right."],
      micro: "The saved query does not prove that an email will be sent.",
    };
  }
  if (saved === "duplicate") {
    return {
      kicker: "Autoaffi",
      headline: "These details were already saved",
      body: ["No new email was promised."],
      micro: "A repeated form does not create another reply.",
    };
  }
  return {
    kicker: "Autoaffi",
    headline: "Your details were saved",
    body: ["No email was promised from this save."],
    micro: "A phone number or a saved form is not a request for a reply.",
  };
}

async function readSaved(searchParams: any): Promise<string> {
  if (!searchParams) return "details_only";
  const resolved = typeof searchParams?.then === "function" ? await searchParams : searchParams;
  return String(resolved?.saved || "details_only");
}

export default async function LeadThanksPage(props: any) {
  const token = await readTokenFromParams(props?.params);
  const saved = await readSaved(props?.searchParams);

  if (!token) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-neutral-950 text-white">
        <div className="max-w-md w-full rounded-2xl border border-white/10 bg-white/5 p-6">
          <h1 className="text-xl font-semibold">Missing token</h1>
          <p className="mt-2 text-white/70">This link is missing a token.</p>
        </div>
      </div>
    );
  }

  const supabase = getAdminSupabase();

  const { data: asset, error: assetErr } = await supabase
    .from("user_qr_assets")
    .select("token,product_type")
    .eq("token", token)
    .maybeSingle();

  if (assetErr) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-neutral-950 text-white">
        <div className="max-w-md w-full rounded-2xl border border-white/10 bg-white/5 p-6">
          <h1 className="text-xl font-semibold">Server error</h1>
          <p className="mt-2 text-white/70">{assetErr.message}</p>
        </div>
      </div>
    );
  }

  const copy = buildThanksCopy(saved);

  return (
    <div className="min-h-screen bg-neutral-950 text-white flex items-center justify-center p-6">
      <div className="max-w-2xl w-full rounded-3xl border border-white/10 bg-white/5 p-7 md:p-10">
        <div className="text-xs uppercase tracking-wider text-white/60">{copy.kicker}</div>

        <h1 className="mt-2 text-3xl md:text-4xl font-semibold leading-tight">
          {copy.headline}
        </h1>

        <div className="mt-4 space-y-3 text-white/75">
          {copy.body.map((p: string) => (
            <p key={p}>{p}</p>
          ))}
        </div>

        <div className="mt-6 text-[12px] text-white/50">{copy.micro}</div>

        <div className="mt-8 flex flex-col sm:flex-row gap-3">
          <Link
            href={`/l/${encodeURIComponent(token)}`}
            className="inline-flex items-center justify-center rounded-full border border-white/15 bg-white/5 px-6 py-3 text-sm font-semibold text-white hover:bg-white/10 transition"
          >
            Back to the page
          </Link>

          <Link
            href={`/`}
            className="inline-flex items-center justify-center rounded-full bg-yellow-300 px-6 py-3 text-sm font-semibold text-black hover:bg-yellow-200 transition"
          >
            Visit Autoaffi
          </Link>
        </div>

        <div className="mt-6 text-[11px] text-white/45">
          Token: {token}
        </div>
      </div>
    </div>
  );
}