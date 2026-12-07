import Icon from "./HomeIcon";
import s from "./HomeSections.module.css";

const features = [
  ["layers","Offer & Product Discovery","Find offers for your audience in one place."],
  ["chart","Link Tracking","See which saved links get clicks."],
  ["repeat","Recurring Programs","Discover offers that pay on eligible renewals."],
  ["gem","High-Ticket Opportunities","Explore higher-value offers that fit your niche."],
  ["people","Growth Engine","Find leads and organize follow-ups."],
  ["reel","Reels & Content Generator","Draft hooks, captions and scripts for short videos."],
  ["qr","QR Marketing","Connect printed materials to your online offers."],
  ["focus","AI Coach + Daily Focus","Give your next work session a clear priority."],
] as const;

export default function WhyChoose() {
  return <section id="why-choose" className={s.section}>
    <h2>Why Choose <em>Autoaffi</em></h2>
    <p className={s.lead}>Autoaffi is built to remove friction and create consistency — the two things most affiliates struggle with. No hype. Just a real system you can run daily.</p>
    <div className={s.grid}>{features.map(([icon,title,body]) => <article key={title} className={s.feature}>
      <span className={s.icon}><Icon name={icon} /></span><div><h3>{title}</h3><p>{body}</p></div>
    </article>)}</div>
  </section>;
}
