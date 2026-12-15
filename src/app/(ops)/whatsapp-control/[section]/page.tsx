import { notFound } from "next/navigation";
import { NAV } from "@/modules/whatsapp-ops/ui/nav";

// Sections that arrive in later phases. Shows what's coming rather than
// mock numbers — the dashboard only ever shows real data.
export default async function Page({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  const item = NAV.find((n) => n.slug === section && n.phase > 3);
  if (!item) notFound();
  return (
    <section className="stack-l">
      <h1>{item.label}</h1>
      <div className="card placeholder">
        <span className="nav-phase">Phase {item.phase}</span>
        <p>{item.summary}</p>
        <p className="muted small">This section is built in phase {item.phase} of the rollout. It will show live data from the bot as soon as it ships.</p>
      </div>
    </section>
  );
}
