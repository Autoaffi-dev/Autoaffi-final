export type CostKind = "generation" | "rendering" | "storage" | "daily-job";
export type CostCertainty = "measured" | "assumed" | "unknown";

export type CostLine = {
  id: string;
  userId: string;
  kind: CostKind;
  certainty: CostCertainty;
  amount: number | null;
  unit: string;
};

export type CostSummary = {
  userId: string;
  measured: number;
  assumed: number;
  unknownCount: number;
  totalKnown: number;
  unknownTreatedAsZero: false;
  unit: string | null;
  conflicts: number;
};

export function summarizeUserCost(userId: string, lines: CostLine[]): CostSummary {
  const seen = new Map<string, CostLine>();
  let measured = 0;
  let assumed = 0;
  let unknownCount = 0;
  let conflicts = 0;
  let unit: string | null = null;

  for (const line of lines) {
    if (line.userId !== userId) continue;
    const previous = seen.get(line.id);
    if (previous) {
      if (previous.amount !== line.amount || previous.unit !== line.unit || previous.certainty !== line.certainty) {
        conflicts += 1;
      }
      continue;
    }
    seen.set(line.id, line);
    if (line.certainty === "unknown" || line.amount === null || !line.unit) {
      unknownCount += 1;
      continue;
    }
    if (unit && unit !== line.unit) {
      unknownCount += 1;
      continue;
    }
    unit = line.unit;
    if (line.certainty === "measured") measured += line.amount;
    else assumed += line.amount;
  }

  return {
    userId,
    measured,
    assumed,
    unknownCount,
    totalKnown: measured + assumed,
    unknownTreatedAsZero: false,
    unit,
    conflicts,
  };
}
