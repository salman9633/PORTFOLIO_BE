import { Schema, model } from "mongoose";
import { clientMetadata } from "./clientMetadata.ts";

const schema = new Schema(
  {
    visitorId: { type: String, required: true },
    visitedAt: { type: Date, required: true },
    path: String,
    referrer: String,
    isNewVisitor: Boolean,
    ...clientMetadata,
  },
  { collection: "visits", versionKey: false },
);

/**
 * Record one counted visit with its entry path and referrer. These records supply the
 * total visit count.
 */
export const Visit = model("Visit", schema);
