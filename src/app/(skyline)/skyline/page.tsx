import { CONTACT } from "@/skyline/lib/config";
import { SkylineApp } from "@/skyline/components/SkylineApp";

const PARTNERS = [
  ["Enugu Air", "ea_logo.svg"], ["United Nigeria", "unn_logo.svg"], ["XeJet", "xe_logo.svg"], ["Rano Air", "rn_logo.svg"],
  ["ValueJet", "vj_logo.svg"], ["Air Peace", "p4_logo.svg"], ["Ibom Air", "z9_logo.svg"], ["Arik Air", "w3_logo.svg"], ["Aero Contractors", "ng_logo.svg"],
];

export default function Home() {
  return (
    <>
      <nav className="top">
        <div className="wrap">
          <div className="logo-plate"><img src="/skyline/brand/tdis-logo.jpeg" alt="TDIS Logistics" width={96} height={34} /></div>
          <div className="brand-word"><span>Skyline</span></div>
          <div className="links">
            <a href="#how" className="hide-sm">How it works</a>
            <a href="#airlines" className="hide-sm">Airlines</a>
            <a href="#contact" className="hide-sm">Contact</a>
            <a href="#search" className="pill-btn" style={{ color: "#1b0f06" }}>Get a quote</a>
          </div>
        </div>
      </nav>

      <SkylineApp />

      <section className="block wrap" id="how">
        <div className="eyebrow"><i /> How it works</div>
        <h2 className="sec">From search to shareable quote in three steps</h2>
        <div className="how">
          <div><span className="n">1</span><h3>Search your way</h3><p>Pick airports and dates, or simply type “Abuja to Lagos tomorrow”. Both give the same results.</p></div>
          <div><span className="n">2</span><h3>Compare and choose</h3><p>See every airline side by side, with times, duration, seats left and fare rules. Download them all in one image, or tap the flight you want.</p></div>
          <div><span className="n">3</span><h3>Download your quote</h3><p>A quotation with the correct per-passenger and total prices, sized for Instagram and sharp on WhatsApp.</p></div>
        </div>
      </section>

      <section className="block wrap" id="airlines" style={{ paddingTop: 10 }}>
        <div className="eyebrow"><i /> Airlines</div>
        <h2 className="sec">Fares from the airlines you know</h2>
        <div className="partners">
          {PARTNERS.map(([name, logo]) => <span key={name} title={name}><img src={`/skyline/airlines/${logo}`} alt={name} width={110} height={38} /></span>)}
        </div>
      </section>

      <footer id="contact">
        <div className="wrap">
          <b style={{ color: "#fff" }}>Skyline</b> · {CONTACT.company} · {CONTACT.rc}<br />
          Phone: {CONTACT.phone} · WhatsApp: {CONTACT.whatsapp} · Email: {CONTACT.email} · {CONTACT.address}<br />
          <span style={{ opacity: 0.7 }}>Quotations are not tickets. Fares are subject to availability until ticketed.</span>
        </div>
      </footer>
    </>
  );
}
