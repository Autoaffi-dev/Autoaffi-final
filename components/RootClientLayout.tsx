"use client";

import { SessionProvider } from "next-auth/react";
import { usePathname } from "next/navigation";
import Navbar from "./Navbar";
import Footer from "./Footer";
import { HomeHeader, HomeFooter } from "./HomeChrome";

export default function RootClientLayout({ children }: { children: React.ReactNode }) {
  const home = usePathname() === "/";
  return (
    <SessionProvider>
      <div className="flex min-h-screen flex-col">
        {home ? <HomeHeader /> : <Navbar />}
        <main className="flex-1 pt-16">{children}</main>
        {home ? <HomeFooter /> : <Footer />}
      </div>
    </SessionProvider>
  );
}
