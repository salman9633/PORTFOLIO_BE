import type { RequestHandler } from "express";
import { AuditLog } from "../models/index.ts";
import { locateClient } from "../services/geoIp.service.ts";

/** Share one GeoIP lookup with the controller and audit completed or interrupted responses, including SSE. */
export const auditCapture: RequestHandler = (req, res, next) => {
  if (res.locals.clientMetadata) return next();
  const createdAt = new Date();
  const metadata = {
    ...locateClient(req.ip),
    userAgent: req.get("user-agent")?.slice(0, 256),
  };
  res.locals.clientMetadata = metadata;

  // Only log matched route templates. URLs, request bodies and headers may contain private data.
  function capture() {
    res.off("finish", capture);
    res.off("close", capture);
    const event = {
      ...metadata,
      visitorId: res.locals.id,
      route: req.route?.path ?? "unmatched",
      method: req.method,
      status: res.headersSent ? res.statusCode : undefined,
      aborted: !res.writableFinished,
      createdAt,
      durationMs: Date.now() - createdAt.getTime(),
    };
    void AuditLog.create(event).catch(() =>
      console.error("Failed to save audit event"),
    );
  }
  res.once("finish", capture);
  res.once("close", capture);
  next();
};
