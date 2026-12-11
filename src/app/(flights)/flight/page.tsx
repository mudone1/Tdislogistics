import { CONTACT } from "@/flights/lib/config";
import { FlightsApp } from "@/flights/components/FlightsApp";

export default function Home() {
  const ig = CONTACT.instagram.replace(/^@/, "");
  return (
    <>
      <nav className="top">
        <div className="wrap">
          <img className="logo" src="/images/Tdis_logo.jpeg" alt="TDIS Logistics" width={110} height={39} />
          <div className="links">
            <a href={`tel:${CONTACT.phone.replace(/\s/g, "")}`} className="hide-sm">{CONTACT.phone}</a>
            <a href="#contact">Contact</a>
          </div>
        </div>
      </nav>

      <FlightsApp />

      <footer id="contact">
        <div className="wrap">
          <span><b>{CONTACT.company}</b> · {CONTACT.rc}</span>
          <span className="f-links">
            <a href={`tel:${CONTACT.phone.replace(/\s/g, "")}`}>{CONTACT.phone}</a>
            <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>
            <a href={`https://www.instagram.com/${ig}/`}>{CONTACT.instagram}</a>
            {CONTACT.address ? <span>{CONTACT.address}</span> : null}
          </span>
        </div>
      </footer>
    </>
  );
}
