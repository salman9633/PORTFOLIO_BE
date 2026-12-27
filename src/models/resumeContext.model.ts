import { Schema, model } from "mongoose";
import { factFields } from "./resumeFact.model.ts";
const schema = new Schema(
  {
    active: { type: Boolean, unique: true, required: true },
    version: { type: String, required: true },
    fileHash: { type: String, required: true },
    builtAt: { type: Date, required: true },
    facts: [new Schema(factFields, { _id: false })],
    toonText: { type: String, required: true },
  },
  { collection: "resume_context", versionKey: false },
);

/**
 * Keep the active résumé snapshot with embedded sections for local replies and TOON
 * text for AI prompts.
 */
export const ResumeContext = model("ResumeContext", schema);
