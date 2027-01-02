import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

// GET — a lot's picture. Public: it shows a product and nothing else.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const photo = await prisma.auctionPhoto.findUnique({ where: { id: (await params).id } });
  if (!photo) return new Response("Not found", { status: 404 });
  return new Response(photo.data, {
    headers: { "content-type": photo.mime, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'", "cache-control": "public, max-age=31536000, immutable" },
  });
}
