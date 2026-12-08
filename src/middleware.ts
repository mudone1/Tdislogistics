import { NextResponse, type NextRequest } from "next/server";

// Skyline (public flight search and quotations) is built inside this app under
// /skyline but served on its own subdomain. A request on a Skyline host is
// rewritten into /skyline, so skyline.<domain>/ shows the Skyline page and none
// of the staff dashboard (pages or API) is reachable from that host.
//
// Skyline hosts: any host starting with "skyline." (also skyline.localhost for
// local testing), plus the comma-separated list in SKYLINE_HOSTS, e.g.
// SKYLINE_HOSTS=tdis-skyline.vercel.app,flights.example.com
export function isSkylineHost(host: string | null, extra = process.env.SKYLINE_HOSTS ?? ""): boolean {
  const h = (host ?? "").split(":")[0]!.toLowerCase();
  if (!h) return false;
  if (h.startsWith("skyline.")) return true;
  return extra.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).includes(h);
}

/** Where a request on a Skyline host should go: null = serve as is, "404" = not available there. */
export function skylinePath(pathname: string): string | null | "404" {
  if (pathname === "/skyline" || pathname.startsWith("/skyline/")) return null;
  if (pathname.startsWith("/_next/") || pathname.startsWith("/api/skyline/")) return null;
  if (pathname.startsWith("/api/")) return "404"; // dashboard API stays off the public host
  return pathname === "/" ? "/skyline" : `/skyline${pathname}`;
}

export function middleware(req: NextRequest) {
  if (!isSkylineHost(req.headers.get("host"))) return NextResponse.next();
  const target = skylinePath(req.nextUrl.pathname);
  if (target === null) return NextResponse.next();
  if (target === "404") return new NextResponse("Not found", { status: 404 });
  const url = req.nextUrl.clone();
  url.pathname = target;
  return NextResponse.rewrite(url);
}

export const config = {
  // Skip Next's own static files; everything else passes through the check above.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
