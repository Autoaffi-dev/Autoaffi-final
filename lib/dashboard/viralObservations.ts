export type Observation = {
  observedAt: string;
  viewCount: number | null;
  corrected?: boolean;
};

export type ViralOriginal = {
  id: string;
  title: string;
  sourceName: string;
  sourceUrl: string;
  publishedAt: string | null;
  niche: string;
  audience: string | null;
  why: string;
  commentsOpen: boolean | null;
  deleted: boolean;
  observations: Observation[];
};

export type ViralSignal = {
  id: string;
  label: "no trend" | "observed change" | "supported acceleration" | "stats missing" | "original unavailable";
  detail: string;
  comparableCount: number;
};

function comparable(observations: Observation[]): Observation[] {
  return observations
    .filter((row) => row.viewCount !== null && Number.isFinite(row.viewCount))
    .slice()
    .sort((a, b) => a.observedAt.localeCompare(b.observedAt));
}

export function assessViralOriginal(original: ViralOriginal): ViralSignal {
  if (original.deleted || !original.sourceUrl) {
    return { id: original.id, label: "original unavailable", detail: "The original is missing or deleted. No growth claim is shown.", comparableCount: 0 };
  }
  const rows = comparable(original.observations);
  if (rows.length === 0) {
    return { id: original.id, label: "stats missing", detail: "No comparable public count is available.", comparableCount: 0 };
  }
  if (rows.length === 1) {
    return { id: original.id, label: "no trend", detail: "One observation is not a trend.", comparableCount: 1 };
  }
  if (rows.length === 2) {
    const delta = (rows[1].viewCount as number) - (rows[0].viewCount as number);
    return {
      id: original.id,
      label: "observed change",
      detail: `Two comparable counts changed by ${delta}. This is a change, not acceleration.`,
      comparableCount: 2,
    };
  }
  const first = (rows[1].viewCount as number) - (rows[0].viewCount as number);
  const second = (rows[2].viewCount as number) - (rows[1].viewCount as number);
  if (second > first && first >= 0) {
    return {
      id: original.id,
      label: "supported acceleration",
      detail: "Three comparable observations show a larger later increase. No percentage is claimed.",
      comparableCount: rows.length,
    };
  }
  return {
    id: original.id,
    label: "observed change",
    detail: "Three comparable observations are present, but the later increase is not larger.",
    comparableCount: rows.length,
  };
}

export function factualCommentDraft(original: ViralOriginal): string {
  return `I read “${original.title}” from ${original.sourceName}. One useful point I noticed: ${original.why}`;
}
