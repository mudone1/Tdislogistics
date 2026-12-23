import type { Metadata, Viewport } from "next";
import { Inter, Inter_Tight } from "next/font/google";
import "./globals.css";
import Snowfall from "@/components/layout/Snowfall";
import { AppProvider } from "@/lib/store";
import { NotificationProvider } from "@/lib/notifications";
import ServiceWorkerRegister from "@/components/layout/ServiceWorkerRegister";

const inter = Inter({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  variable: "--font-inter",
  display: "swap",
});

const interTight = Inter_Tight({
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
  variable: "--font-inter-tight",
  display: "swap",
});

export const metadata: Metadata = {
  title: "TDIS Logistics — Agent Dashboard",
  description:
    "TDIS Logistics agent operations dashboard — manage airline balances, client bookings, staff performance and payments.",
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: "/icons/icon-192.png",
    apple: "/icons/apple-touch-icon.png",
  },
  // iPhone "Add to Home Screen" opens as an app, full-screen, like the
  // manifest's display:"standalone" (TDIS, 2026-12-23).
  appleWebApp: {
    capable: true,
    title: "TDIS",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#123B58",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${interTight.variable}`}>
      <body>
        <ServiceWorkerRegister />
        <NotificationProvider>
          <AppProvider>{children}</AppProvider>
        </NotificationProvider>
        <Snowfall />
      </body>
    </html>
  );
}
