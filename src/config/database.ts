import mongoose from "mongoose";
import * as models from "../models/index.ts";
import { configEnv } from "./env.ts";

const { MONGODB_URI } = configEnv;

export async function pingDatabase() {
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB is disconnected");
  await db.command({ ping: 1 });
}

export async function connectDatabase() {
  // Allow the driver its default 30 seconds to discover the Atlas primary.
  await mongoose.connect(MONGODB_URI);
  await Promise.all(Object.values(models).map((model) => model.init()));
}
