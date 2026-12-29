import express from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import { configEnv } from "./src/config/env.ts";
import { connectDatabase } from "./src/config/database.ts";
import {
  checkOrigin,
  requireAdmin,
  visitorCookie,
} from "./src/middleware/security.ts";
import { apiLimit } from "./src/middleware/rateLimits.ts";
import { auditCapture } from "./src/middleware/auditCapture.middleware.ts";
import { errors } from "./src/middleware/errorHandler.ts";
import { ApiError } from "./src/utils/apiError.ts";
import { indexResume } from "./src/services/resume.service.ts";
import { warmActivity } from "./src/services/activity.service.ts";
import routes from "./src/routes/index.ts";

const { PORT, HOST, FRONTEND_ORIGINS, COOKIE_SECRET } = configEnv;

export const app = express();
// Only known reverse proxies can supply a forwarded client address.
if (configEnv.TRUSTED_PROXIES.length)
  app.set("trust proxy", configEnv.TRUSTED_PROXIES);
app.use(
  helmet(),
  checkOrigin,
  cors({ origin: FRONTEND_ORIGINS, credentials: true }),
  express.json({ limit: "8kb" }),
  cookieParser(COOKIE_SECRET),
);
app.use("/api", visitorCookie);
app.use(apiLimit);
app.use(["/api", "/admin"], auditCapture);
app.use("/admin", requireAdmin);
app.use(routes);
app.use((_, __, next) =>
  next(new ApiError(404, "NOT_FOUND", "The requested endpoint was not found.")),
);
app.use(errors);
try {
  await connectDatabase();
} catch (error) {
  if (!(
    error instanceof Error && error.name === "MongooseServerSelectionError"
  ))
    throw error;
  console.error(
    "MongoDB server selection timed out. Check cluster availability, network access and the Atlas IP access list.",
  );
  process.exit(1);
}
if (configEnv.NODE_ENV !== "test") {
  void warmActivity();
  setInterval(() => void warmActivity(), 60000).unref();
}
const refresh = () =>
  indexResume().catch((err) =>
    console.error("Resume indexing failed", err.message),
  );
await refresh();
setInterval(refresh, 300000).unref();
export const server = app.listen(PORT, HOST, () =>
  console.log("Portfolio API listening on http://" + HOST + ":" + PORT),
);
