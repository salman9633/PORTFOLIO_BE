import { Schema, model } from "mongoose";

const schema = new Schema(
  {
    provider: { type: String, required: true },
    date: { type: String, required: true },
    requests: { type: Number, default: 0 },
    tokens: { type: Number, default: 0 },
    inputTokens: Number,
    outputTokens: Number,
    cooldownUntil: Date,
  },
  { collection: "provider_usage", versionKey: false },
);
schema.index({ provider: 1, date: 1 }, { unique: true });

/**
 * Track requests, reserved and consumed tokens, and cooldowns in one record per
 * provider per UTC day.
 */
export const ProviderUsage = model("ProviderUsage", schema);
