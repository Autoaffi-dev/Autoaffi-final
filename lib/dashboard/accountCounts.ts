const CUSTOMER_PLATFORMS = new Set([
  "tiktok",
  "instagram",
  "facebook",
  "youtube",
  "threads",
  "linkedin",
]);

export type SocialAccountCountRow = {
  platform?: string | null;
  status?: string | null;
};

/**
 * Same rule as Social Accounts: one connected account per known platform.
 * A platform counts when it has a row with status "connected".
 * Legacy platforms such as X are ignored.
 */
export function countConnectedSocialAccounts(rows: SocialAccountCountRow[]): number {
  const connected = new Set<string>();
  for (const row of rows) {
    const platform = String(row.platform || "").toLowerCase().trim();
    if (!CUSTOMER_PLATFORMS.has(platform)) continue;
    if (String(row.status || "") !== "connected") continue;
    connected.add(platform);
  }
  return connected.size;
}
