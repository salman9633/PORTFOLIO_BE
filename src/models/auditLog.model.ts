import { Schema, model } from "mongoose";
import { clientMetadata } from "./clientMetadata.ts";

const schema = new Schema(
  {
    visitorId: String,
    method: { type: String, required: true },
    route: { type: String, required: true },
    status: Number,
    aborted: Boolean,
    durationMs: Number,
    createdAt: { type: Date, required: true, expires: 90 * 86400 },
    ...clientMetadata,
  },
  { collection: "audit_logs", versionKey: false },
);
schema.index({ visitorId: 1, createdAt: -1 });

/** One event per API response, linked to the visitor without duplicating contact or chat content. */
export const AuditLog = model("AuditLog", schema);
