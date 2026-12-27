import { Schema, model } from "mongoose";

/**
 * Share section validation between individual facts and the embedded active résumé
 * snapshot.
 */
export const factFields = {
  section: { type: String, required: true },
  detail: { type: String, required: true },
} as const;
const schema = new Schema(
  {
    version: { type: String, required: true },
    sortOrder: { type: Number, required: true },
    ...factFields,
  },
  { collection: "resume_facts", versionKey: false },
);

/**
 * Store one extracted section with its résumé version and original position so the
 * section order can be reconstructed.
 */
export const ResumeFact = model("ResumeFact", schema);
