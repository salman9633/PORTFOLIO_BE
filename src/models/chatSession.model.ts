import { Schema, model } from "mongoose";

const schema = new Schema(
  {
    visitorId: { type: String, required: true },
    sessionId: { type: String, required: true, unique: true },
    provider: { type: String, required: true },
    model: { type: String, required: true },
    startedAt: { type: Date, required: true },
    lastMessageAt: { type: Date, required: true, expires: 90 * 86400 },
    messageCount: { type: Number, default: 0, min: 0 },
    inputTokens: Number,
    outputTokens: Number,
    busyUntil: Date,
  },
  { collection: "chat_sessions", versionKey: false },
);
schema.index({ visitorId: 1, startedAt: -1 });

/**
 * Track one conversation’s provider, token totals and reply lock. Sessions expire
 * after 90 days without a message.
 */
export const ChatSession = model("ChatSession", schema);
