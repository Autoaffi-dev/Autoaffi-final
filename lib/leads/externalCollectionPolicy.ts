/**
 * Lead-collection policy.
 * Each provider is refused on its own. There is no switch that turns them all on.
 */

export const EXTERNAL_LEAD_PROVIDERS = [
  "youtube",
  "bluesky",
  "reddit",
  "x",
  "instagram",
  "tiktok",
  "facebook",
  "meta",
  "threads",
  "telegram",
  "linkedin",
  "hacker_news",
  "devto",
  "apify",
  "mlgs",
] as const;

export type ExternalLeadProvider = (typeof EXTERNAL_LEAD_PROVIDERS)[number];

export const LEAD_COLLECTION_DISABLED_STATUS = 503;

const REASONS: Record<ExternalLeadProvider, string> = {
  youtube: "YouTube lead collection is off until written clarification.",
  bluesky: "Bluesky is excluded from lead collection.",
  reddit: "Reddit is excluded from lead collection.",
  x: "Public X lead collection is off.",
  instagram: "Instagram lead collection is off until written clarification.",
  tiktok: "TikTok lead collection is off.",
  facebook: "Facebook lead collection is off until written clarification.",
  meta: "Meta lead collection is off until written clarification.",
  threads: "Threads lead collection is off.",
  telegram: "Telegram lead collection is off.",
  linkedin: "LinkedIn lead collection is off.",
  hacker_news: "Hacker News lead collection is off.",
  devto: "Dev.to lead collection is off.",
  apify: "Apify is not connected.",
  mlgs: "Imported MLGS leads are not shown as Autoaffi opportunities.",
};

const PROVIDER_ALIASES: Record<string, ExternalLeadProvider> = {
  youtube: "youtube",
  yt: "youtube",
  youtu: "youtube",
  "youtu.be": "youtube",
  bluesky: "bluesky",
  bsky: "bluesky",
  reddit: "reddit",
  x: "x",
  twitter: "x",
  tw: "x",
  tweet: "x",
  "x.com": "x",
  "twitter.com": "x",
  instagram: "instagram",
  ig: "instagram",
  insta: "instagram",
  tiktok: "tiktok",
  facebook: "facebook",
  fb: "facebook",
  meta: "meta",
  threads: "threads",
  telegram: "telegram",
  linkedin: "linkedin",
  hacker_news: "hacker_news",
  hackernews: "hacker_news",
  hn: "hacker_news",
  devto: "devto",
  "dev.to": "devto",
  apify: "apify",
  mlgs: "mlgs",
};

/**
 * Stored lead_signals origins that may be shown or sent to Contact Manager.
 * Empty until a server writer is verified as first-party consent.
 * QR leads and Business Finder use their own tables and are not this list.
 */
export const PERMITTED_STORED_LEAD_ORIGINS: readonly string[] = [];

export type StoredLeadIdentity = {
  source?: string | null;
  source_platform?: string | null;
  source_type?: string | null;
};

export type LeadCollectionDecision = {
  allowed: boolean;
  state: "disabled";
  provider: ExternalLeadProvider;
  reason: string;
};

export function externalLeadCollectionDecision(
  provider: ExternalLeadProvider
): LeadCollectionDecision {
  return {
    allowed: false,
    state: "disabled",
    provider,
    reason: REASONS[provider],
  };
}

export function disabledExternalLeadCollection(input: {
  route: string;
  providers: readonly ExternalLeadProvider[];
}) {
  return {
    ok: false as const,
    state: "disabled" as const,
    error: "LEAD_COLLECTION_DISABLED",
    route: input.route,
    providers: input.providers.map((provider) => externalLeadCollectionDecision(provider)),
  };
}

function rawLeadTokens(row: StoredLeadIdentity): string[] {
  return [row.source, row.source_platform, row.source_type]
    .map((value) => String(value || "").trim().toLowerCase())
    .filter((value) => value.length > 0);
}

function leadTokens(row: StoredLeadIdentity): string[] {
  return rawLeadTokens(row).filter((value) => value !== "manual_scan");
}

export function prohibitedSocialLeadProvider(
  row: StoredLeadIdentity
): ExternalLeadProvider | null {
  for (const token of leadTokens(row)) {
    const alias = PROVIDER_ALIASES[token];
    if (alias) return alias;
    if (token.startsWith("youtube")) return "youtube";
    if (token.startsWith("bluesky")) return "bluesky";
    if (token.startsWith("reddit")) return "reddit";
    if (token.startsWith("telegram")) return "telegram";
    if (token.startsWith("twitter")) return "x";
    if (token.startsWith("instagram")) return "instagram";
    if (token.startsWith("tiktok")) return "tiktok";
    if (token.startsWith("facebook") || token.startsWith("meta")) return "meta";
    if (token.startsWith("threads")) return "threads";
    if (token.startsWith("linkedin")) return "linkedin";
    if (token.startsWith("hacker")) return "hacker_news";
    if (token.startsWith("devto") || token.startsWith("dev_to")) return "devto";
    if (token.startsWith("apify")) return "apify";
    if (token.startsWith("mlgs")) return "mlgs";
  }
  return null;
}

function storedLeadOriginAllowed(row: StoredLeadIdentity): boolean {
  if (prohibitedSocialLeadProvider(row)) return false;
  const parts = rawLeadTokens(row);
  if (parts.length === 0) return false;
  if (parts.some((part) => part === "manual_scan" || part.startsWith("manual_scan"))) {
    return false;
  }
  if (new Set(parts).size !== 1) return false;
  return PERMITTED_STORED_LEAD_ORIGINS.includes(parts[0]);
}

export function isActionableCustomerLead(row: StoredLeadIdentity): boolean {
  return storedLeadOriginAllowed(row);
}

export function socialLeadMayBecomeContact(row: StoredLeadIdentity): boolean {
  return storedLeadOriginAllowed(row);
}

/**
 * Synthetic social rows stay out of production even when the flag is set.
 * The flag never enables a real provider.
 */
export function mockSocialLeadsAllowed(input: {
  nodeEnv?: string | null;
  vercelEnv?: string | null;
  flag?: string | null;
}): boolean {
  if (input.nodeEnv === "production" || input.vercelEnv === "production") return false;
  return input.flag === "true";
}
