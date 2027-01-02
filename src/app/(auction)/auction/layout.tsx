import type { Metadata, Viewport } from "next";
import { Inter, Montserrat } from "next/font/google";
import "@/auction/auction.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const montserrat = Montserrat({ subsets: ["latin"], weight: ["600", "700", "800"], variable: "--font-montserrat", display: "swap" });

export const metadata: Metadata = {
  title: "TDIS Auction",
  description: "Bid live on gadgets, home items, fashion, vehicles and trips with TDIS Logistics. The highest bid when the clock stops gets the key.",
  manifest: "/auction.webmanifest",
  appleWebApp: { capable: true, title: "TDIS Auction", statusBarStyle: "default" },
  icons: { icon: "/auction/icon-192.png", apple: "/auction/apple-180.png" },
  robots: { index: false, follow: false }, // approved staff only
};

export const viewport: Viewport = { themeColor: "#001C8A", width: "device-width", initialScale: 1, viewportFit: "cover" };

// Separate root layout, like /flight and /ops: the auction is its own
// installable app and doesn't load the agent dashboard.
export default function AuctionLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-NG" className={`${inter.variable} ${montserrat.variable}`}>
      <body>{children}</body>
    </html>
  );
}
