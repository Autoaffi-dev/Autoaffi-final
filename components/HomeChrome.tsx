"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useState } from "react";
import s from "./HomeSections.module.css";

function Brand() {
  return <Link href="/" className={s.brand}><Image src="/media/autoaffi-mark.webp" alt="" width={42} height={42} />Autoaffi</Link>;
}

export function HomeHeader() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <header className={s.header} onKeyDown={event => {
      if (event.key === "Escape" && open) { setOpen(false); trigger.current?.focus(); }
    }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <div className={s.headerInner}>
        <Brand />
        <button ref={trigger} className={s.toggle} aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open} aria-controls="home-navigation" onClick={() => setOpen(!open)}>
          <span aria-hidden="true">{open ? "×" : "☰"}</span>
        </button>
        <nav id="home-navigation" aria-label="Main navigation" className={s.nav} data-open={open}>
          <Link href="/#pricing" onClick={() => setOpen(false)}>Pricing</Link>
          <Link className={s.login} href="/login" onClick={() => setOpen(false)}>Log in</Link>
        </nav>
      </div>
    </header>
  );
}

const links = [
  ["Pricing", "/#pricing"], ["FAQ", "/#faq"], ["Log in", "/login"],
  ["Privacy", "/privacy"], ["Terms", "/terms"], ["Data Deletion", "/data-deletion"],
];

export function HomeFooter() {
  return (
    <footer className={s.footer}><div className={s.footInner}>
      <Brand />
      <nav aria-label="Footer navigation">{links.map(([label, url]) => <Link href={url} key={url}>{label}</Link>)}
        <a href="mailto:support@autoaffi.com">Contact</a>
      </nav>
      <small>© {new Date().getFullYear()} Autoaffi. All rights reserved.</small>
      <small>We do not guarantee earnings. Results vary by niche, consistency, offer quality and execution.</small>
    </div></footer>
  );
}
