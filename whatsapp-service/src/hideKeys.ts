// The encryption library prints whole sessions, private keys included, when a
// contact's keys are renewed. The line stays in the logs, the session doesn't.

function isSession(value: unknown): boolean {
  return !!value && typeof value === "object" && ("currentRatchet" in value || "indexInfo" in value || "privKey" in value);
}

export function withoutKeys(args: unknown[]): unknown[] {
  return args.map((a) => (isSession(a) ? "[session hidden]" : a));
}

export function hideKeysFromLogs(target: Console = console): void {
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    const print = target[level].bind(target);
    target[level] = (...args: unknown[]) => print(...withoutKeys(args));
  }
}
