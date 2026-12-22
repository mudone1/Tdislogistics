export const AIRPORT_ALIASES: Record<string, string> = {
  enugu: "ENU",
  enugn: "ENU",
  enu: "ENU",

  lagos: "LOS",
  los: "LOS",

  abuja: "ABV",
  abv: "ABV",
  fct: "ABV",

  "port harcourt": "PHC",
  portharcourt: "PHC",
  "port-harcourt": "PHC",
  ph: "PHC",
  phc: "PHC",

  ilorin: "ILR",
  ilr: "ILR",

  kano: "KAN",
  kan: "KAN",

  owerri: "QOW",
  benin: "BNI",
  "benin city": "BNI",
  calabar: "CBQ",
  uyo: "QUO",
  ibom: "QUO",
  akure: "AKR",
  yola: "YOL",
  maiduguri: "MIU",
  sokoto: "SKO",
  kaduna: "KAD",
  jos: "JOS",
  minna: "MXJ",
  warri: "QRW",

  asaba: "ABB",
  bauchi: "BCU",
  gombe: "GMO",
  katsina: "DKA",
  gusau: "QUS", // Zamfara (XeJet), TDIS 2026-12-22
  jalingo: "JAL", // Taraba
  gateway: "GWI", // Ogun's Gateway airport
  ogun: "GWI",
  iperu: "GWI", // the Gateway airport's town
  yenagoa: "BIA",
  ekiti: "EKK",
  anambra: "ANA",
  accra: "ACC",
  ibadan: "IBA",

  // Airport codes as staff write them ("R Abv-Qrw 18 Dec"). Codes that are
  // also everyday words or names (ANA) are left out.
  qow: "QOW", bni: "BNI", cbq: "CBQ", quo: "QUO", akr: "AKR", yol: "YOL",
  miu: "MIU", sko: "SKO", kad: "KAD", mxj: "MXJ", qrw: "QRW", abb: "ABB",
  bcu: "BCU", gmo: "GMO", dka: "DKA", bia: "BIA", ekk: "EKK", iba: "IBA",
  acc: "ACC", qus: "QUS", jal: "JAL", gwi: "GWI",

  // International (searched via Google Flights). Recognising these here keeps
  // "Lagos to Dubai 20th Dec" on the fast no-AI path — the AI step can take
  // most of the 60s request budget when Gemini is slow, leaving no time to
  // search. Only full names and codes that aren't English words.
  london: "LON", // all London airports (Air Peace flies Gatwick)
  heathrow: "LHR",
  gatwick: "LGW",
  lhr: "LHR",
  lgw: "LGW",
  manchester: "MAN",
  birmingham: "BHX",
  dubai: "DXB",
  dxb: "DXB",
  sharjah: "SHJ",
  "abu dhabi": "AUH",
  doha: "DOH",
  jeddah: "JED",
  medina: "MED",
  madinah: "MED",
  riyadh: "RUH",
  istanbul: "IST",
  ist: "IST",
  cairo: "CAI",
  "addis ababa": "ADD",
  addis: "ADD",
  nairobi: "NBO",
  nbo: "NBO",
  kigali: "KGL",
  johannesburg: "JNB",
  joburg: "JNB",
  jnb: "JNB",
  "cape town": "CPT",
  casablanca: "CMN",
  dakar: "DKR",
  abidjan: "ABJ",
  banjul: "BJL",
  freetown: "FNA",
  monrovia: "ROB",
  douala: "DLA",
  lome: "LFW",
  cotonou: "COO",
  paris: "CDG",
  cdg: "CDG",
  amsterdam: "AMS",
  frankfurt: "FRA",
  "new york": "JFK",
  jfk: "JFK",
  houston: "IAH",
  atlanta: "ATL",
  washington: "IAD",
  toronto: "YYZ",
  mumbai: "BOM",
  delhi: "DEL",
  "new delhi": "DEL",
  beijing: "PEK",
  guangzhou: "CAN",
  "kuala lumpur": "KUL",
};

export const AIRPORT_NAMES_BY_LENGTH = Object.keys(AIRPORT_ALIASES).sort((a, b) => b.length - a.length);
