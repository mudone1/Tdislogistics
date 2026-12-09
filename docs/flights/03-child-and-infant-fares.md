# Child and infant fares by airline (research, 9 December 2026)

**Question:** how much does each airline charge for a child (2–11) and an infant (under 2, on an adult's lap), so `/flight` quotes them accurately?

**Short answer:** only three airlines publish clear percentages on their own sites (Air Peace, Ibom Air, Overland), and all three say **infant 10%, child 75%** of the adult fare. The others either publish no figure or say only that "discounted child and infant fares" exist. Every airline's booking system can price children and infants directly, so the accurate fix is to **ask the airlines for the real child and infant prices** in the existing TDIS searches, which today always ask for one adult.

## What each airline publishes

| Airline | Infant (under 2, on lap) | Child (2–11) | Where it comes from | How sure |
|---|---|---|---|---|
| **Air Peace** | 10% of adult fare, before tax | 75% of adult fare | [Official terms and conditions](https://flyairpeace.com/terms-and-conditions/) ([backup copy](https://backup.flyairpeace.com/terms-and-conditions/)) | High, with one caveat: another clause in the same terms says children 2–11 pay the full adult fare |
| **Ibom Air** | 10% of the accompanying adult's fare | 75% of adult fare | [Official "On board" page](https://www.ibomair.com/travel-information/on-board/); see also the [FAQs](https://www.ibomair.com/faqs/) and [terms](https://www.ibomair.com/terms-and-conditions/) | High |
| **Overland Airways** | 10% (the FAQ also says "90% rebate") | 75% of adult fare, all classes | [Official FAQ](https://www.overlandairways.com/Travel-Information/FAQ), [Special requirements](https://www.overlandairways.com/travel-information/specialrequirements) | High (the two pages disagree on the child age limit: under 11 vs under 12) |
| **Rano Air** | 10% | 75% | Third-party only ([TravelReap](https://travelreap.com/rano-air-booking/)); the [official FAQ](https://www.ranoair.com/faq/) has an infant-fare question, but its answer didn't show in the search results | Low, unverified |
| **Arik Air** | 10% | not found | Third-party only ([baggage guide](https://baggagebee.com/blog/arik-air-baggage-allowance/)); [arikair.com](https://www.arikair.com/) gives no figure | Low |
| **Aero Contractors** | "Infant fare" on lap; child fare if the infant has a seat | "Child fare", no figure | Third-party only ([hotels.ng](https://hotels.ng/flights/airlines/aero-contractors)) | Low |
| **Enugu Air** | "Eligible for infant fares", no figure | "Discounted child fares" with a paying adult; full fare if travelling alone | [Official carriage conditions, April 2026](https://enuguairlines.com/assets/CarriageConditionsEnuguAir-CiXmLrIf.pdf) | Rule confirmed, amount unknown |
| **XEJet** | "Eligible for infant fares", no figure | "Discounted child fares" with a paying adult; full fare if travelling alone | [Official conditions of carriage](https://www.xejet.com/conditions-of-carriage) | Rule confirmed, amount unknown |
| **ValueJet** | not published for cash fares | not published for cash fares | The [official fare rules](https://www.flyvaluejet.com/fare-rules) give the age bands, and loyalty redemptions at 10% (infant) and 75% (child) of points | Amount unknown |
| **United Nigeria** | not found | not found | Nothing official found; search results were for the US carrier United Airlines | Unknown |
| **International (TravelAtal)** | set by each airline and fare | set by each airline and fare | The industry norm is about 10% of the fare for a lap infant, with taxes charged in full ([IATA fare types](https://open-exam-prep.com/study-guides/iata-foundation/international-fare-construction-and-ticketing/passenger-type-fares-infants-children-youth-groups)) | Varies by flight |

Common to all of them: an infant is under 2 on the day of travel and sits on an adult's lap; there is one infant per adult; and an infant with its own seat pays the child fare.

## Why a percentage of the TDIS fare is still not exact

1. **Taxes and charges.** The fares TDIS gets back already include taxes and airport charges. The percentages above apply to the **base fare**: Air Peace says "exclusive of tax", and the norm is that taxes are not discounted. Taking 10% of a tax-inclusive fare therefore **under-prices infants**, and 75% of a tax-inclusive fare under-prices children slightly.
2. **Half the airlines don't publish a figure at all** (Enugu Air, XEJet, ValueJet, United Nigeria, Aero), and Rano and Arik figures come only from third-party sites.
3. **Fares change by fare class.** Promo classes sometimes have no child discount.

## What the TDIS searches can do

Every airline booking system TDIS already searches accepts children and infants. The searches currently always ask for **1 adult, 0 children, 0 infants**:

| Airline | Booking system TDIS searches | Can price children and infants? |
|---|---|---|
| Enugu Air, United Nigeria, XEJet | VARS (`booking.enuguairlines.ng`, `booking.flyunitednigeria.com`, `booking.xejet.com`) | Yes, the search form has child and infant counts |
| Rano Air | Videcom | Yes |
| ValueJet | ValueJet API (`adult=1&child=0&infant=0` today) | Yes, change the two numbers |
| Overland | Overland website | Yes |
| Air Peace, Aero, Arik, Ibom | FlyBro (`adults: 1, children: 0, infants: 0` today) | Yes, same fields |
| International | TravelAtal (`NumberOfChildren: 0, NumberOfInfants: 0` today); the Travelport code already prices adult, child and infant separately | Yes |

## Recommendation

1. **Now:** price children and infants per airline from this table, instead of one rule for everyone. Use 10% / 75% for Air Peace, Ibom and Overland (published by the airlines). Show every other airline's child and infant prices as "**confirmed by TDIS before ticketing**", rather than inventing a figure.
2. **Next, for exact prices:** have the existing TDIS searches ask each airline for the real child and infant prices when the customer has any. This changes the shared search code in the connector, so the WhatsApp bot gets the same accurate prices too. Start with ValueJet (an API parameter) and FlyBro (four airlines in one place), then VARS, Videcom, Overland and TravelAtal. It needs live testing against each airline, so it goes in its own change with the bot's tests.

**Status (9 December 2026):** step 1 is applied on `/flight`. Step 2 is not started.
