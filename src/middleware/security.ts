import type { RequestHandler } from "express";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { hash } from "../utils/commonFunctions.ts";
import { configEnv } from "../config/env.ts";
import { ApiError } from "../utils/apiError.ts";

const { FRONTEND_ORIGINS, SECURE_COOKIES, COOKIE_SECRET, ADMIN_API_KEY } =
  configEnv;

export const checkOrigin: RequestHandler = (req, res, next) => {
  const origin = req.get("Origin");
  res.set("Cache-Control", "no-store");
  if (origin && !FRONTEND_ORIGINS.includes(origin))
    return next(
      new ApiError(
        403,
        "ORIGIN_DENIED",
        "Requests from this site are not allowed.",
      ),
    );
  next();
};
export const visitorCookie: RequestHandler = (req, res, next) => {
  const id = req.signedCookies.vid;
  if (id) res.locals.id = id;
  else if (req.path === "/visit" || req.path === "/chat/start") {
    res.locals.id = randomUUID();
    res.cookie("vid", res.locals.id, {
      signed: true,
      httpOnly: true,
      secure: SECURE_COOKIES,
      // Keep the API cookie scoped to the portfolio when hosted on a separate site.
      partitioned: SECURE_COOKIES,
      sameSite: SECURE_COOKIES ? "none" : "lax",
      maxAge: 365 * 86400000,
    });
  }
  next();
};
export const requireAdmin: RequestHandler = (req, res, next) => {
  if (
    !timingSafeEqual(
      Buffer.from(hash(req.get("x-api-key") || "")),
      Buffer.from(hash(ADMIN_API_KEY)),
    )
  )
    return next(
      new ApiError(
        401,
        "ADMIN_UNAUTHORIZED",
        "A valid admin API key is required.",
      ),
    );
  next();
};
export const requireVisitor: RequestHandler = (_, res, next) =>
  res.locals.id
    ? next()
    : next(
        new ApiError(
          401,
          "VISITOR_REQUIRED",
          "Allow cookies and start a new chat.",
        ),
      );
