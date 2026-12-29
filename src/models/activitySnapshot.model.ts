import { Schema, model } from "mongoose";

// Keep only public response data. Expire abandoned account snapshots after a week.
const schema = new Schema(
  {
    _id: { type: String, required: true },
    payload: { type: String, required: true },
    fetchedAt: { type: Date, required: true, expires: 604800 },
  },
  { collection: "activity_snapshots", versionKey: false },
);

export const ActivitySnapshot = model("ActivitySnapshot", schema);
