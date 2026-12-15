import type { Metadata, Viewport } from "next";
import { Inter, Inter_Tight } from "next/font/google";
import "./ops.css";
import Snowfall from "@/components/layout/Snowfall";
import OpsShell from "@/modules/whatsapp-ops/ui/OpsShell";

const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-inter", display: "swap" });
const interTight = Inter_Tight({ subsets: ["latin"], weight: ["600", "700", "800"], variable: "--font-inter-tight", display: "swap" });

export const metadata: Metadata = {
  title: "TDIS · WhatsApp Operations",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#123B58" };

// Separate root layout: the ops dashboard has its own Supabase sign-in and
// doesn't load the agent dashboard's app state (Firestore/localStorage).
export default function OpsLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-NG" className={`${inter.variable} ${interTight.variable}`} suppressHydrationWarning>
      <body>
        <OpsShell>{children}</OpsShell>
        <Snowfall />
      </body>
    </html>
  );
}
