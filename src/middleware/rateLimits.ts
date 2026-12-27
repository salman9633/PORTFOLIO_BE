import { rateLimit } from "express-rate-limit";
import type { RequestHandler } from "express";
import { ApiError } from "../utils/apiError.ts";

const handler: RequestHandler = (_, res, next) => {
  const retryAfter = Math.max(1, Number(res.getHeader("Retry-After")) || 60);
  const minutes = Math.ceil(retryAfter / 60);
  const wait =
    minutes >= 60
      ? Math.ceil(minutes / 60) + " hour" + (minutes > 60 ? "s" : "")
      : minutes + " minute" + (minutes > 1 ? "s" : "");
  next(
    new ApiError(
      429,
      "RATE_LIMITED",
      "Too many requests. Try again in " + wait + ".",
      retryAfter,
    ),
  );
};
const byVisitor = (limit: number, windowMs: number) =>
  rateLimit({
    handler,
    limit,
    windowMs,
    keyGenerator: (_, res) => res.locals.id,
  });

export const apiLimit = rateLimit({
  handler,
  windowMs: 60000,
  limit: 90,
  skip: (req) => req.path === "/health",
});
export const startLimit = rateLimit({ handler, windowMs: 60000, limit: 10 });
export const messageLimit = rateLimit({ handler, windowMs: 60000, limit: 15 });
export const visitorLimits = [byVisitor(5, 60000), byVisitor(20, 86400000)];
