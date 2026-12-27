import { Schema, model } from "mongoose";

const schema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    text: { type: String, required: true },
    createdAt: { type: Date, required: true, expires: 86400 },
  },
  { collection: "answers", versionKey: false },
);

/**
 * Cache a suggested opening reply for 24 hours. The key includes the résumé version,
 * answer mode and normalized question.
 */
export const Answer = model("Answer", schema);
