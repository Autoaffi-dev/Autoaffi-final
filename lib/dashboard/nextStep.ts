export type NextStepInput = {
  unsavedWork: boolean;
  offerCount: number | null;
  savedDraftCount: number | null;
  latestDraftId: string | null;
  latestDraftTitle?: string | null;
  latestDraftChannel?: "posts" | "reels" | null;
  socialCount: number | null;
  niche: string | null;
  audience?: string | null;
  readsFailed?: boolean;
};

export type NextStep = {
  id: "continue-unsaved" | "save-offer" | "create-draft" | "continue-draft" | "export-draft";
  title: string;
  reason: string;
  href: string;
  why: string;
  socialOptional: boolean;
};

export function decideNextStep(input: NextStepInput): NextStep {
  const nicheNote = input.niche
    ? `This suggestion uses the topic saved on this account: ${input.niche}.`
    : "No topic is saved yet. General guidance is shown until you add one in Settings. Personalize suggestions is optional.";
  const audienceNote = input.audience
    ? ` Audience saved on this account: ${input.audience}.`
    : " No audience is saved yet.";

  if (input.readsFailed) {
    return {
      id: "create-draft",
      title: "Saved work could not be read",
      reason: "Offers, profile, or drafts could not be read. Nothing is treated as missing.",
      href: "/login/dashboard/content-optimizer/posts",
      why: "A failed read is not the same as an empty account.",
      socialOptional: true,
    };
  }

  if (input.unsavedWork) {
    const channel = input.latestDraftChannel === "reels" ? "reels" : "posts";
    return {
      id: "continue-unsaved",
      title: "Continue your unsaved draft",
      reason: "You have text that is not saved yet. A new suggestion will not replace it.",
      href: `/login/dashboard/content-optimizer/${channel}`,
      why: `${nicheNote}${audienceNote} Unsaved work stays until you save or leave it.`,
      socialOptional: true,
    };
  }

  if (input.offerCount === 0) {
    return {
      id: "save-offer",
      title: "Save your own link or choose an allowed offer",
      reason: "A post needs a real offer link. A connected social account is not required.",
      href: "/login/dashboard/affiliate",
      why: `${nicheNote}${audienceNote} No saved offer was found on this account.`,
      socialOptional: true,
    };
  }

  if ((input.savedDraftCount ?? 0) === 0) {
    return {
      id: "create-draft",
      title: "Create a draft with your saved offer",
      reason: "Your offer is saved. The next useful step is a draft that keeps that link.",
      href: "/login/dashboard/content-optimizer/posts",
      why: `${nicheNote}${audienceNote} ${input.offerCount ?? "Unknown"} saved offer(s). No saved draft yet.`,
      socialOptional: (input.socialCount ?? 0) === 0,
    };
  }

  const editor = input.latestDraftChannel === "reels" ? "reels" : "posts";
  const draftHref = input.latestDraftId
    ? `/login/dashboard/content-optimizer/${editor}?draft=${encodeURIComponent(input.latestDraftId)}`
    : `/login/dashboard/content-optimizer/${editor}`;

  const draftTitle = input.latestDraftTitle?.trim();
  return {
    id: "continue-draft",
    title: "Continue your draft",
    reason: draftTitle
      ? `Saved draft: ${draftTitle}. Open it to keep editing. Copying is still available, and nothing is published from here.`
      : "A saved draft is on this account. Open it to keep editing. Publishing stays manual.",
    href: draftHref,
    why: `${nicheNote}${audienceNote} ${input.savedDraftCount} saved draft(s). Growth Plan step 3 counts a saved draft, not a copied post.`,
    socialOptional: (input.socialCount ?? 0) === 0,
  };
}

export function buildDailyIdea(input: {
  niche: string | null;
  audience?: string | null;
  offerTitle: string | null;
  offerId: string | null;
  offerSource?: string | null;
  dayKey: string;
}): {
  dayKey: string;
  nicheLabel: string;
  audienceLabel: string;
  general: boolean;
  postAngle: string;
  reelAngle: string;
  offerId: string | null;
  offerTitle: string | null;
  linkPath: string | null;
  reelOfferId: string | null;
  reelLinkPath: string | null;
} {
  const nicheLabel = input.niche?.trim() || "general";
  const audienceLabel = input.audience?.trim() || "a general audience";
  const offerTitle = input.offerTitle?.trim() || null;
  const cj = String(input.offerSource || "").toLowerCase() === "cj";
  const offerBit = offerTitle ? ` Mention ${offerTitle} only after the useful point.` : " Add your saved link only after the useful point.";
  const reelOfferBit = cj
    ? " Do not attach a CJ offer in Reels."
    : offerTitle
      ? ` Mention ${offerTitle} only after the useful point.`
      : " Add your saved link only after the useful point.";
  return {
    dayKey: input.dayKey,
    nicheLabel,
    audienceLabel,
    general: !input.niche,
    postAngle: `For ${nicheLabel} and ${audienceLabel} on ${input.dayKey}: share one practical tip.${offerBit}`,
    reelAngle: `15-second reel for ${nicheLabel} and ${audienceLabel}: one tip, one proof.${reelOfferBit}`,
    offerId: input.offerId,
    offerTitle,
    linkPath: input.offerId ? `/go/offer/${input.offerId}` : null,
    reelOfferId: cj ? null : input.offerId,
    reelLinkPath: !cj && input.offerId ? `/go/offer/${input.offerId}` : null,
  };
}
