import { Schema, model } from "mongoose";
import { clientMetadata } from "./clientMetadata.ts";

const schema = new Schema(
  {
    visitorId: { type: String, required: true, unique: true },
    firstSeenAt: { type: Date, required: true },
    lastSeenAt: Date,
    visitCount: { type: Number, min: 0, default: 0 },
    name: String,
    email: { type: String, trim: true, lowercase: true, maxlength: 254 },
    company: String,
    position: String,
    purpose: String,
    isAnonymous: Boolean,
    ipHash: String,
    ...clientMetadata,
  },
  { collection: "visitors", versionKey: false },
);

/**
 * Keep one profile per signed browser ID, including optional onboarding details, visit
 * counts and a keyed IP digest.
 */
export const Visitor = model("Visitor", schema);
