import { assessSalon, privateDemoAnswer, SYNTHETIC_SALONS } from "../lib/business-agent/pilot";

const observedAt = "2026-12-22T00:00:00.000Z";
const results = SYNTHETIC_SALONS.map((salon) => assessSalon(salon, observedAt));

const knowledgeA = { hours: "Salon A fixture hours: 10-18." };
const knowledgeB = { hours: "Salon B fixture hours: 09-17." };

console.log(JSON.stringify({
  results,
  demo: [
    privateDemoAnswer("salon-a", "hours", knowledgeA),
    privateDemoAnswer("salon-a", "parking", knowledgeA),
    privateDemoAnswer("salon-b", "hours", knowledgeB),
  ],
}, null, 2));
