import { openLink } from "@/modules/aviation-news/shortLinks";

export const dynamic = "force-dynamic";

// A news story's short link (see shortLinks.ts): on to the newspaper's page.
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const plain = (text: string, status: number) => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
  try {
    const url = await openLink(code);
    if (!url) return plain("This news link is wrong or has expired. News links work for 90 days.", 404);
    return new Response(null, { status: 302, headers: { location: url, "cache-control": "no-store", "x-robots-tag": "noindex" } });
  } catch (err) {
    console.error("[aviation-news] short link failed:", err);
    return plain("This link can't be opened just now. Please try again in a minute.", 503);
  }
}
