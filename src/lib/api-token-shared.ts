// Client-safe API-token types. The minting/verification logic lives in
// api-tokens.ts, which is server-only (it imports Prisma and node:crypto).

export const API_TOKEN_SCOPES = ["read", "full"] as const;
export type ApiTokenScopeValue = (typeof API_TOKEN_SCOPES)[number];

export const API_TOKEN_SCOPE_LABELS: Record<ApiTokenScopeValue, string> = {
  read: "Read-only",
  full: "Full access",
};

/** Lifetimes offered when minting a token. */
export const API_TOKEN_LIFETIMES = [
  { label: "No expiry", days: null },
  { label: "30 days", days: 30 },
  { label: "90 days", days: 90 },
  { label: "1 year", days: 365 },
] as const;
