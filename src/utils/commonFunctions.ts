import { createHash } from "node:crypto";

/**
 * Return a SHA-256 hex digest for file change detection, cache keys and fixed-length
 * admin key comparisons.
 */
export const hash = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
