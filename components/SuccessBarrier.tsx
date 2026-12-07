import Image from "next/image";
import Icon from "./HomeIcon";
import s from "./HomeSections.module.css";

const weeks = [
  ["calendar","Week 1","Set up your niche, offers, tracking and daily routine (15–30 min/day)."],
  ["layers","Weeks 2–3","Post consistently + follow the daily focus. Start identifying what gets clicks."],
  ["edit","Weeks 4–6","Optimize winners, improve hooks/captions, and tighten your link + lead flow."],
  ["repeat","60–90 days","Scale what works: more output, stronger offers, and repeatable workflows."],
] as const;

export default function SuccessBarrier() {
  return <section id="success-barrier" className={s.section}>
    <h2>Increase Your Success with <em>Autoaffi</em></h2>
    <div className={s.split}><ol className={s.timeline}>{weeks.map(([icon,title,body]) =>
      <li key={title}><span className={s.icon}><Icon name={icon} /></span><div><h3>{title}</h3><p>{body}</p></div></li>)}</ol>
      <Image className={s.laptop} src="/media/laptop-studio.webp" alt="Laptop showing the Autoaffi Growth Hub dashboard" width={640} height={327} />
    </div><p className={s.note}>This is a suggested routine. Results depend on your audience, offers and consistency.</p>
  </section>;
}
