"use client";

export default function LeadDetectionPage() {
  return (
    <main className="min-h-screen bg-gradient-to-b from-white to-slate-50 px-6 py-10 md:px-12">
      <div className="mx-auto max-w-5xl">
        <h1 className="mb-4 text-3xl font-extrabold md:text-4xl">Lead Detection</h1>
        <p className="mb-8 text-sm text-slate-600">
          External social lead collection is turned off. Public comments are not
          scanned or shown as leads.
        </p>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-base font-medium text-slate-900">
            No public leads are available
          </p>
          <p className="mt-2 text-sm text-slate-600">
            YouTube, Bluesky, Reddit and other public sources are not fetched.
            People who send a QR lead or use Business Finder are unchanged.
          </p>
        </div>
      </div>
    </main>
  );
}
