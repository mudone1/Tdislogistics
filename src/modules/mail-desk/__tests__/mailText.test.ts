import { describe, expect, it } from "@jest/globals";
import { AIRLINE_EMAIL_CONFIG } from "@/modules/email-management/config/airlineEmailConfig";
import { draftFor, missingParts, parseMailRequest, requestTypeIn } from "../mailText";

const ticket = '{"airline":"IBOM","pnr":"ab12cd","passengers":["ADA OBI"],"route":"LOS-ABV","date":"2026-12-25","time":"15:00"}';

describe("airline mail drafts", () => {
  it("reads what staff ask for", () => {
    const asks = ["draft open", "draft united suspend", "draft void", "draft refund", "draft airpeace disrupted refund", "draft United reschedule 25 dec", "draft reschedule due to disruption", "draft"];
    expect(asks.map(requestTypeIn)).toEqual(["OPEN", "SUSPEND", "VOID", "REFUND", "REFUND_DISRUPTION", "RESCHEDULE", "RESCHEDULE_DISRUPTION", null]);
  });
  it("writes the saved format, with the To address first and contactus last", () => {
    const d = draftFor(parseMailRequest(ticket, "draft reschedule 25 dec 3pm"));
    expect(d.subject).toBe("URGENT REQUEST TO RESCHEDULE A TICKET");
    expect(d.mail).toBe("Dear Valued Partner,\n\nKindly reschedule ticket:\nAB12CD\nADA OBI\nLOS-ABV\n25/12/2026\n15:00");
    expect(d.emails).toHaveLength(6);
    expect(d.emails[0]).toBe("tmcaccounts@ibomair.com");
    expect(d.emails.at(-1)).toBe("contactus@tdislogistics.com");
    expect(draftFor(parseMailRequest(ticket, "draft suspend")).mail).toContain("Kindly suspend ticket:\nAB12CD\nADA OBI");
  });
  it("the first real request: a United ticket, disrupted, Lagos to Sokoto tomorrow", () => {
    const read = '{"airline":"UNITED","pnr":"AGZ75G","passengers":["HADIZA USMANDANGA"],"route":"LOS-SKO","date":"2026-12-24","time":null}';
    const d = draftFor(parseMailRequest(read, "Draft disrupted reschedule Lagos to sokoto\nTomorrow"));
    expect(d.subject).toBe("URGENT REQUEST TO RESCHEDULE A TICKET DUE TO DISRUPTION");
    expect(d.mail).toBe("Dear Valued Partner,\n\nKindly reschedule ticket due to disruption:\nAGZ75G\nHADIZA USMANDANGA\nLOS-SKO\n24/12/2026");
    expect(d.emails).toEqual(["travelagencydesk@flyunitednigeria.com", "Nnonyelum.ibemere@flyunitednigeria.com", "contactus@tdislogistics.com"]);
  });
  it("no airline's draft reaches the 12-in-a-row alert", () => {
    expect(Object.keys(AIRLINE_EMAIL_CONFIG)).toHaveLength(11);
    for (const a of Object.values(AIRLINE_EMAIL_CONFIG)) expect(a.recipients.length + 2).toBeLessThan(12);
  });
  it("asks for what is missing instead of guessing", () => {
    expect(missingParts(parseMailRequest("not json", "draft"))).toHaveLength(4);
    expect(missingParts(parseMailRequest(ticket.replace('"2026-12-25"', "null"), "draft reschedule"))).toEqual(["the new date"]);
  });
});
