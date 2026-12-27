import { z } from "zod";

/** Only explicitly public messages cross the API boundary. Keep internal errors in cause. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter?: number;

  constructor(
    status: number,
    code: string,
    message: string,
    retryAfter?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** Preserve specific API errors and give unexpected failures an operation-specific message. */
export function controllerError(error: unknown, code: string, message: string) {
  return error instanceof ApiError
    ? error
    : new ApiError(500, code, message, undefined, { cause: error });
}

/** Expose validation issues for request fields only, never data from internal services. */
export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const field = String(issue.path[0] ?? "body");
    const label = field.charAt(0).toUpperCase() + field.slice(1);
    fields[field] ??=
      field === "email"
        ? "Enter a valid email address or leave it blank."
        : field === "message"
          ? "Enter a message between 1 and 500 characters."
          : issue.code === "too_big"
            ? label + " must be at most " + issue.maximum + " characters."
            : field === "body"
              ? "Send a JSON object with the required fields."
              : "Check the value for " + field + ".";
  }
  throw new ValidationError(fields);
}

export class ValidationError extends ApiError {
  readonly fields: Record<string, string>;

  constructor(fields: Record<string, string>) {
    super(
      400,
      "VALIDATION_ERROR",
      Object.values(fields)[0] ?? "Check the submitted fields.",
    );
    this.fields = fields;
  }
}
