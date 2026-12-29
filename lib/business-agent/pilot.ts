export type PilotOutcome = "agent-only" | "website-and-agent" | "manual-or-decline";

export type ObservedFact = {
  label: string;
  value: string;
  source: string;
  observedAt: string;
};

export type SalonExample = {
  id: string;
  name: string;
  websiteWorks: boolean | null;
  documentedServiceNeed: boolean | null;
  documentedSiteDefects: string[];
  unknownFields: string[];
};

export type PilotResult = {
  companyId: string;
  outcome: PilotOutcome;
  facts: ObservedFact[];
  reason: string;
  uncertainty: string;
  recommendation: string;
  canDecline: true;
};

export function assessSalon(example: SalonExample, observedAt: string): PilotResult {
  const facts: ObservedFact[] = [
    { label: "websiteWorks", value: String(example.websiteWorks), source: "synthetic-fixture", observedAt },
    { label: "documentedServiceNeed", value: String(example.documentedServiceNeed), source: "synthetic-fixture", observedAt },
    { label: "documentedSiteDefects", value: example.documentedSiteDefects.join("; ") || "none recorded", source: "synthetic-fixture", observedAt },
  ];

  if (example.unknownFields.length > 0 || example.websiteWorks === null || example.documentedServiceNeed === null) {
    return {
      companyId: example.id,
      outcome: "manual-or-decline",
      facts,
      reason: "The example does not contain enough confirmed facts.",
      uncertainty: `Unknown: ${example.unknownFields.join(", ") || "website or service need"}. A missing observation is not proof that a feature is absent.`,
      recommendation: "Check the salon by hand, or decline. No contact is sent.",
      canDecline: true,
    };
  }

  if (example.websiteWorks && example.documentedSiteDefects.length > 0 && example.documentedServiceNeed) {
    return {
      companyId: example.id,
      outcome: "website-and-agent",
      facts,
      reason: "The fixture records both a service need and specific website defects.",
      uncertainty: "Defects are fixture facts, not a live crawl.",
      recommendation: "Offer a private website-and-agent demo. The owner can decline.",
      canDecline: true,
    };
  }

  if (example.documentedSiteDefects.length > 0 && !example.documentedServiceNeed) {
    return {
      companyId: example.id,
      outcome: "manual-or-decline",
      facts,
      reason: "A website defect alone is not enough to offer both a new site and an agent.",
      uncertainty: "Service need is not documented.",
      recommendation: "Check the salon by hand, or decline. No contact is sent.",
      canDecline: true,
    };
  }

  if (example.websiteWorks && example.documentedServiceNeed) {
    return {
      companyId: example.id,
      outcome: "agent-only",
      facts,
      reason: "The fixture says the current website works and records a service need an agent could answer.",
      uncertainty: "Service need is limited to the fixture.",
      recommendation: "Offer a private agent demo on the existing site. The owner can decline.",
      canDecline: true,
    };
  }

  return {
    companyId: example.id,
    outcome: "manual-or-decline",
    facts,
    reason: "The fixture does not show a clear need.",
    uncertainty: "Absence of a recorded defect is not proof the salon needs nothing, and not proof it needs a new site.",
    recommendation: "Manual check or decline.",
    canDecline: true,
  };
}

export function privateDemoAnswer(
  companyId: string,
  question: string,
  knowledge: Record<string, string>,
  knowledgeCompanyId = companyId
): {
  companyId: string;
  answer: string;
  handoff: boolean;
} {
  if (knowledgeCompanyId !== companyId) {
    return {
      companyId,
      answer: "That knowledge belongs to another salon. A person should answer.",
      handoff: true,
    };
  }
  const known = knowledge[question];
  if (!known) {
    return {
      companyId,
      answer: "I do not have that fact for this salon. A person should answer.",
      handoff: true,
    };
  }
  return { companyId, answer: known, handoff: false };
}

export const SYNTHETIC_SALONS: SalonExample[] = [
  {
    id: "salon-a",
    name: "Synthetic Salon A",
    websiteWorks: true,
    documentedServiceNeed: true,
    documentedSiteDefects: [],
    unknownFields: [],
  },
  {
    id: "salon-b",
    name: "Synthetic Salon B",
    websiteWorks: true,
    documentedServiceNeed: false,
    documentedSiteDefects: ["Booking button returns an error in the fixture"],
    unknownFields: [],
  },
  {
    id: "salon-d",
    name: "Synthetic Salon D",
    websiteWorks: true,
    documentedServiceNeed: true,
    documentedSiteDefects: ["Booking button returns an error in the fixture"],
    unknownFields: [],
  },
  {
    id: "salon-c",
    name: "Synthetic Salon C",
    websiteWorks: null,
    documentedServiceNeed: null,
    documentedSiteDefects: [],
    unknownFields: ["opening hours", "whether online booking exists"],
  },
];
