import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import Snowfall from "@/components/layout/Snowfall";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: "TDIS Logistics · Compare flights and get a quote",
  description:
    "Search flights across Nigeria's airlines, compare fares side by side and download a professional flight quotation, ready to share on WhatsApp or Instagram.",
};

export const viewport: Viewport = { themeColor: "#FFFFFF", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-NG" className={inter.variable}>
      <body>
        {children}
        <Snowfall />
      </body>
    </html>
  );
}
