import type { ErrorRequestHandler } from "express";
import { ApiError, ValidationError } from "../utils/apiError.ts";

/** Map parser failures without exposing raw payloads, stack traces or database details. */
function publicError(err: unknown) {
  if (err instanceof ApiError) return err;
  if (err instanceof Error && "status" in err) {
    if (err.status === 413)
      return new ApiError(
        413,
        "PAYLOAD_TOO_LARGE",
        "Request exceeds the 8 KB limit. Send less data.",
      );
    if (err.status === 400)
      return new ApiError(
        400,
        "INVALID_JSON",
        "Send a valid JSON request body.",
      );
    if (err.status === 415)
      return new ApiError(
        415,
        "UNSUPPORTED_ENCODING",
        "Send UTF-8 JSON without unsupported compression.",
      );
  }
  return new ApiError(
    500,
    "INTERNAL_ERROR",
    "Something went wrong. Please try again later.",
    undefined,
    { cause: err },
  );
}

/** SSE responses already have an HTTP status, so send failures as a terminal event. */
export const errors: ErrorRequestHandler = (err, req, res, next) => {
  const error = publicError(err);
  if (error.status >= 500 && error.cause)
    console.error(
      req.method,
      req.route?.path,
      error.code,
      error.cause instanceof Error ? error.cause.name : "Error",
    );
  if (res.writableEnded || res.destroyed) return;
  const body = {
    success: false,
    code: error.code,
    message: error.message,
    ...(error instanceof ValidationError && { fields: error.fields }),
    ...(error.retryAfter && { retryAfter: error.retryAfter }),
    ...(error.code === "UNAVAILABLE" && { online: false, status: "offline" }),
  };
  if (res.headersSent) {
    if (!String(res.getHeader("Content-Type")).startsWith("text/event-stream"))
      return next(err);
    res.end("event: error\ndata: " + JSON.stringify(body) + "\n\n");
    return;
  }
  if (error.retryAfter) res.set("Retry-After", String(error.retryAfter));
  res.status(error.status).json(body);
};
