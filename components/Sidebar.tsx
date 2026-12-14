"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BadgePercent,
  Brain,
  Clapperboard,
  Contact,
  CreditCard,
  FileText,
  LayoutDashboard,
  Megaphone,
  Radar,
  Settings,
  Share2,
  Wallet,
  Zap,
} from "lucide-react";
import { setMobileNav, subscribeMobileNav } from "@/lib/dashboard/mobileNav";

const groups = [
  {
    label: "Today",
    links: [
      { name: "Dashboard", href: "/login/dashboard", icon: LayoutDashboard },
      { name: "Affiliate Offers", href: "/login/dashboard/affiliate", icon: BadgePercent },
      { name: "Posts", href: "/login/dashboard/content-optimizer/posts", icon: FileText },
      { name: "Reels & Shorts", href: "/login/dashboard/content-optimizer/reels", icon: Clapperboard },
    ],
  },
  {
    label: "Opportunities",
    links: [
      { name: "Leads Hub", href: "/login/dashboard/leads-hub", icon: Radar },
      { name: "Contact Manager", href: "/login/dashboard/contact-manager", icon: Contact },
    ],
  },
  {
    label: "Account",
    links: [
      { name: "Social Accounts", href: "/login/dashboard/social-accounts", icon: Share2 },
      { name: "Campaigns", href: "/login/dashboard/campaigns", icon: Megaphone },
      { name: "Settings", href: "/login/dashboard/settings", icon: Settings },
    ],
  },
  {
    label: "Also available",
    links: [
      { name: "Smart Suggestions", href: "/login/dashboard/smart-suggestions", icon: Brain },
      { name: "Lead Detection", href: "/login/dashboard/lead-detection", icon: Radar },
      { name: "Payments & Integrations", href: "/login/dashboard/payments-integrations", icon: Wallet },
      { name: "Payouts", href: "/login/dashboard/payouts", icon: Zap },
    ],
  },
];

export default function Sidebar() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [billingMessage, setBillingMessage] = useState("");

  useEffect(() => subscribeMobileNav(setOpen), []);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 768px)");
    const closeOnDesktop = () => {
      if (media.matches) setMobileNav(false);
    };
    closeOnDesktop();
    media.addEventListener("change", closeOnDesktop);
    return () => media.removeEventListener("change", closeOnDesktop);
  }, []);

  async function openBilling() {
    setBillingMessage("");
    try {
      const response = await fetch("/api/billing/portal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const body = (await response.json().catch(() => null)) as { url?: string } | null;
      if (response.ok && body?.url) {
        window.location.assign(body.url);
        return;
      }
      setBillingMessage("Billing could not be opened.");
    } catch {
      setBillingMessage("Billing could not be opened.");
    }
  }

  return (
    <>
      {open ? (
        <button
          type="button"
          aria-label="Close menu"
          className="fixed inset-0 z-30 bg-black/50 md:hidden"
          onClick={() => setMobileNav(false)}
        />
      ) : null}
      <aside
        className={`${
          open ? "fixed top-16 bottom-0 left-0 z-40 flex w-72" : "hidden"
        } max-w-full flex-col overflow-x-hidden overflow-y-auto border-r border-slate-800 bg-slate-950 p-4 text-slate-200 md:sticky md:top-16 md:bottom-auto md:left-auto md:z-auto md:flex md:h-[calc(100vh-4rem)] md:max-h-[calc(100vh-4rem)] md:w-64 md:shrink-0`}
      >
        <nav className="flex-1 space-y-5" aria-label="Dashboard">
          {groups.map((group) => (
            <div key={group.label}>
              <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">
                {group.label}
              </p>
              <div className="space-y-1">
                {group.links.map((link) => {
                  const Icon = link.icon;
                  const active = pathname === link.href;
                  return (
                    <Link
                      key={link.href}
                      href={link.href}
                      onClick={() => setMobileNav(false)}
                      className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                        active
                          ? "bg-yellow-500 text-slate-900"
                          : "text-slate-300 hover:bg-slate-800 hover:text-white"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {link.name}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
          <div>
            <button
              type="button"
              onClick={() => void openBilling()}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <CreditCard className="h-4 w-4 shrink-0" />
              Billing
            </button>
            {billingMessage ? <p className="px-3 pt-1 text-xs text-slate-400">{billingMessage}</p> : null}
          </div>
        </nav>
        <footer className="mt-auto border-t border-slate-800 pt-4 text-xs text-slate-600">
          © {new Date().getFullYear()} Autoaffi
        </footer>
      </aside>
    </>
  );
}
