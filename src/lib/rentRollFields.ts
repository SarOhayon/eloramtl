// The rent-roll columns the website reads (safe to use in the browser; see rentRoll.ts).
export type RollField = "unit" | "type" | "tenant" | "start" | "end" | "rent";
export const ROLL_FIELDS: { key: RollField; label: string }[] = [
  { key: "unit", label: "Suite number" },
  { key: "type", label: "Unit type" },
  { key: "tenant", label: "Tenant" },
  { key: "start", label: "Lease start" },
  { key: "end", label: "Lease end" },
  { key: "rent", label: "Current rent" },
];
