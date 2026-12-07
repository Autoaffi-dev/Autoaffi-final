import s from "./HomeSections.module.css";

const questions = [
  ["Do I need experience to start?", "No. Autoaffi is built for beginners and busy creators. If you can commit 15–30 minutes per day, Autoaffi helps you build a repeatable routine with clear next steps, better structure, and less guessing."],
  ["What is Autoaffi?", "Autoaffi is an all-in-one system for affiliate creators — built to remove friction, create consistency, and help you scale. You can discover commissionable offers, generate content workflows, track links cleanly, and follow a daily focus that keeps you moving forward."],
  ["How does Autoaffi help me earn more?", "Most people fail because they lack consistency, tracking, and a repeatable system. Autoaffi focuses on (1) offer discovery, (2) structured link + tracking, (3) faster content output, (4) lead workflows, and (5) daily guidance — so you can iterate winners faster."],
  ["Is affiliate marketing a scam?", "Affiliate marketing itself is legitimate: you recommend a product and earn commission when someone buys through your link. It becomes “scammy” when people overpromise, hide disclosures, or spam links. Autoaffi is built around transparency, value-first content, and long-term systems — not hype."],
  ["How quickly can I expect results?", "Results vary by niche and effort. Typically: Week 1 is setup + routine, Weeks 2–3 are consistent posting, Weeks 4–6 are optimization, and 60–90 days is where systems start compounding. Autoaffi is designed to shorten the trial-and-error phase and keep you consistent."],
  ["Can I use QR codes online and offline?", "Yes. Autoaffi supports QR-based flows for both online and offline growth. That includes merchandise-ready QR assets so you can drive traffic, capture leads, and track performance in a structured way."],
  ["Can I promote my own funnels or services?", "Yes. You can use your own links and offers. Autoaffi is designed to be your system — whether you’re promoting affiliate products, recurring tools, or your own funnel flow."],
  ["Can I cancel anytime?", "Yes. You can cancel at any time. Your access remains active until the end of your billing period, and you can request data deletion/export using the options in our Privacy pages."],
];

export default function FAQ() {
  return <section id="faq" className={s.section}>
    <h2>Frequently Asked <em>Questions</em></h2>
    <div className={s.faq}>{questions.map(([question, answer], i) => <details key={question} open={i === 0}>
      <summary>{question}</summary><p>{answer}</p>
    </details>)}</div>
  </section>;
}
