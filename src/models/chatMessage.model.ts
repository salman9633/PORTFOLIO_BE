import { Schema, model } from "mongoose";

const schema = new Schema(
  {
    sessionId: { type: String, required: true },
    seq: { type: Number, required: true, min: 0 },
    role: { type: String, enum: ["user", "assistant"], required: true },
    content: { type: String, required: true },
    provider: String,
    model: String,
    inputTokens: Number,
    outputTokens: Number,
    createdAt: { type: Date, required: true, expires: 90 * 86400 },
  },
  { collection: "chat_messages", versionKey: false },
);
schema.index({ sessionId: 1, seq: 1 }, { unique: true });

/**
 * Store one user or assistant message for 90 days from creation. Each sequence number
 * is unique within its session.
 */
export const ChatMessage = model("ChatMessage", schema);
