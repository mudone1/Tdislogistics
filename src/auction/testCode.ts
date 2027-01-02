/** Opens the practice room: sample lots on this device only, never real ones. Not a secret, and it never runs out. */
export const TEST_CODE = "TDIS-TEST";

export const isTestCode = (code: string) => code.toUpperCase().replace(/[^A-Z]/g, "") === "TDISTEST";
