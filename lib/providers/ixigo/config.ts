/** Verified against the public web client's v3 contract on 2026-12-16. */
export const IXIGO_BUS_CONTRACT = "buslist-v3-105";
export function busSearchEnabled() {
  return process.env.BUS_SEARCH_ENABLED !== "0";
}
