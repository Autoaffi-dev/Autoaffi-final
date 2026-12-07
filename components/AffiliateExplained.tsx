import CreatorPhoto from "./CreatorPhoto";
import Icon from "./HomeIcon";
import s from "./HomeSections.module.css";

export default function AffiliateExplained() {
  return <section id="affiliate-explained" className={s.section}>
    <div className={s.split}>
      <div><h2>What is <em>Affiliate Marketing</em> — and why do some people call it a scam?</h2>
        <p>When someone buys through your referral link, you may earn a commission.</p></div>
      <CreatorPhoto />
    </div>
    <div className={s.pair}>
      <article className={`${s.card} ${s.doubt}`}>
        <div className={s.cardHead}><span className={s.icon}><Icon name="shield" /></span><h3>Why people doubt it</h3></div>
        <ul>
          <li>Easy-money promises hide the work involved.</li>
          <li>Undisclosed commissions make paid recommendations look independent.</li>
          <li>Unwanted DMs and link spam give people good reason to be skeptical.</li>
        </ul>
      </article>
      <article className={`${s.card} ${s.trust}`}>
        <div className={s.cardHead}><span className={s.icon}><Icon name="handshake" /></span><h3>What earns trust</h3></div>
        <p>Show how the product works, explain who it suits and where it falls short, and tell readers when you may earn a commission.</p>
      </article>
    </div>
    <article className={s.growing}>
      <h3>Why it’s growing</h3>
      <p>Referral links give creators a way to earn from recommendations and brands a way to track the sales they generate.</p>
      <a href="https://www.forbes.com/councils/forbescommunicationscouncil/2025/03/25/why-and-how-brands-are-swapping-mlm-for-affiliate-marketing/" target="_blank" rel="noreferrer">Read the Forbes perspective ↗</a>
    </article>
  </section>;
}
