import Icon from "./HomeIcon";
import s from "./HomeSections.module.css";

const steps = [
  ["target", "Pick a niche and goal", "Define what you want: extra income, recurring focus, or high-ticket wins."],
  ["layers", "Choose and save offers", "Search offers, save winners, and keep your system clean and trackable."],
  ["reel", "Create a post or Reel", "Use structured hooks/captions/reels workflows to publish consistently."],
  ["qr", "Capture leads online or with QR", "Capture leads online/offline, follow up, and scale what proves results."],
] as const;

export default function HowItWorks() {
  return <section id="how-it-works" className={s.section}>
    <h2>How <em>Autoaffi</em> Works</h2>
    <ol className={s.steps}>{steps.map(([icon, label, body]) =>
      <li key={label}><Icon name={icon} /><div><span>{label}</span><p>{body}</p></div></li>)}
    </ol>
    <p className={s.note}>This is not about luck. It’s about running a simple system long enough for the data to show what wins.</p>
  </section>;
}
