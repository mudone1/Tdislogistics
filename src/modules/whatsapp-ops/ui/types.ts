// Shapes returned by /api/ops/whatsapp/* (kept in sync with status.ts / control.ts).
export type ControlStateValue = "RUNNING" | "PAUSED_MANUAL" | "SUSPENDED_AUTO";

export interface ControlStateView {
  scope: string;
  state: ControlStateValue;
  reason: string | null;
  changedBy: string;
  changedByEmail: string | null;
  changedAt: string;
  version: number;
}

export interface OpsChannel {
  id: string;
  label: string;
  connectionState: string | null;
  lastHeartbeatAt: string | null;
}

export interface OpsFeature {
  key: string;
  label: string;
  description: string;
  state: "ON" | "OFF" | "DEFAULT";
  changedByEmail: string | null;
  changedAt: string | null;
}

export interface OpsStatus {
  channelId: string;
  channels: OpsChannel[];
  features: OpsFeature[];
  generatedAt: string;
  todayStartsAt: string;
  connection: { state: "CONNECTED" | "DISCONNECTED" | "NEEDS_PAIRING" | "UNKNOWN"; since: string | null; detail: unknown };
  risk: { severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | null; open: number } | null; // null: not scored
  bot: {
    state: ControlStateValue | "PARTIALLY_PAUSED";
    pausedWorkflows: string[];
    lastAppliedAt: string | null;
    lastAppliedDetail: { scope?: string; to?: string; version?: number } | null;
  };
  controls: ControlStateView[];
  today: { received: number; sent: number; answered: number; failedSends: number; deferred: number; ignored: number };
  outboxHeld: number;
  recentActions: { at: string; email: string | null; action: string; target: string | null; detail: { reason?: string; from?: string; to?: string } | null }[];
}

export interface OpsMe {
  userId: string;
  email: string | null;
  role: "ops_admin" | "ops_viewer";
}
