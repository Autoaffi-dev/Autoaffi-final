"use client";

import { motion } from "framer-motion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import Link from "next/link";

export default function SmartSuggestionsPage() {
  return (
    <main className="min-h-screen bg-gradient-to-b from-white to-slate-50 px-6 py-10 md:px-12">
      <div className="mx-auto flex max-w-5xl flex-col gap-8">
        <motion.header
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="space-y-3"
        >
          <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight">
            Smart Suggestions
          </h1>
          <p className="max-w-2xl text-sm md:text-base text-slate-600">
            Verified people, groups and pages will appear here. Autoaffi does
            not contact anyone for you.
          </p>
        </motion.header>

        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45 }}
        >
          <Card className="border-slate-200 shadow-sm">
            <CardHeader>
              <CardTitle className="text-base md:text-lg">
                Smart strategy tip
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm text-slate-700">
              <p>
                When verified suggestions are listed, choose a few and engage
                by hand. Until then:
              </p>
              <ul className="list-disc pl-5 space-y-1 text-xs md:text-sm">
                <li>Leave one helpful comment (no links).</li>
                <li>Save or like 1–2 posts you genuinely find useful.</li>
                <li>Connect or follow only if it fits your brand.</li>
              </ul>
              <p className="text-xs text-slate-500">
                This builds a real audience and keeps you compliant with
                platform rules.
              </p>
            </CardContent>
          </Card>
        </motion.div>

        <motion.section
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45 }}
          className="space-y-4"
        >
          <h2 className="text-base md:text-lg font-semibold text-slate-900">
            Suggested groups
          </h2>
          <Card className="border-slate-200 shadow-sm">
            <CardContent className="pt-6 text-sm text-slate-600">
              <p>No verified group suggestions yet.</p>
            </CardContent>
          </Card>
        </motion.section>

        <motion.section
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45 }}
          className="space-y-4"
        >
          <h2 className="text-base md:text-lg font-semibold text-slate-900">
            Other suggestions
          </h2>
          <Card className="border-slate-200 shadow-sm">
            <CardContent className="pt-6 text-sm text-slate-600">
              <p>No verified suggestions yet.</p>
            </CardContent>
          </Card>
        </motion.section>

        <p className="text-xs text-slate-500 mt-6">
          Looking for people <strong>outside</strong> your current network who
          already show interest in affiliate marketing or making money online?{" "}
          <Link
            href="/login/dashboard/lead-detection"
            className="text-amber-600 font-semibold hover:text-amber-700 transition-colors"
          >
            Try Lead Detection ↗
          </Link>
        </p>
      </div>
    </main>
  );
}
