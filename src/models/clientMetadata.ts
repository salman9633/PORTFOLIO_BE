import { Schema } from "mongoose";

/** Shared snapshot of the request origin. Private addresses may have no location. */
export const clientMetadata = {
  ipAddress: String,
  userAgent: String,
  location: new Schema(
    { country: String, region: String, city: String, timeZone: String },
    { _id: false },
  ),
};
