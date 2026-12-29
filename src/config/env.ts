import "dotenv/config";
import { z } from "zod";
import type { Provider } from "../utils/types/index.ts";

// Validate the portfolio settings once, before any controllers or services run.
const settings = z
  .object({
    NODE_ENV: z.string().default("development"),
    GITHUB_USERNAME: z
      .string()
      .regex(/^[a-zA-Z0-9-]{1,39}$/)
      .default("salman9633"),
    GITHUB_TOKEN: z.string().trim().optional(),
    GITLAB_USERNAME: z
      .string()
      .regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,254}$/)
      .default("salmanfaris9633"),
    GITLAB_TOKEN: z.string().trim().optional(),
    PORT: z.coerce.number().int().min(1).max(65535).default(8800),
    // Render must accept external traffic even if HOST was copied from local .env.
    HOST: z
      .string()
      .default("127.0.0.1")
      .transform((host) => (process.env.RENDER === "true" ? "0.0.0.0" : host)),
    TRUSTED_PROXIES: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((ip) => ip.trim())
          .filter(Boolean),
      ),
    MONGODB_URI: z.string().default("mongodb://127.0.0.1:27017/portfolio"),
    COOKIE_SECRET: z.string().min(32),
    ADMIN_API_KEY: z.string().min(32),
    FRONTEND_ORIGINS: z
      .string()
      .default(
        process.env.NODE_ENV === "production"
          ? "https://salmanfarisdev.vercel.app"
          : "http://localhost:3000",
      )
      .transform((s) => s.split(",").map((v) => v.trim().replace(/\/+$/, ""))),
    RESUME_PATH: z.string().default("assets/resume/Salman-Faris-Resume.pdf"),
    LOCAL_CHAT: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODEL: z
      .string()
      .optional()
      .transform((value) => value || "gemini-2.5-flash"),
    OPENAI_API_KEY: z.string().optional(),
    OPENAI_MODEL: z
      .string()
      .optional()
      .transform((value) => value || "gpt-4o-mini"),
    ANTHROPIC_API_KEY: z.string().optional(),
    ANTHROPIC_MODEL: z
      .string()
      .optional()
      .transform((value) => value || "claude-haiku-4-5"),
    DAILY_REQUESTS: z.coerce.number().int().positive().default(100),
    DAILY_TOKENS: z.coerce.number().int().positive().default(200000),
  })
  .parse(process.env);

/** Keep configured providers in the order used to break ties during selection. */
function buildProviders(): Provider[] {
  return [
    {
      provider: "gemini",
      model: settings.GEMINI_MODEL,
      key: settings.GEMINI_API_KEY,
    },
    {
      provider: "openai",
      model: settings.OPENAI_MODEL,
      key: settings.OPENAI_API_KEY,
    },
    {
      provider: "anthropic",
      model: settings.ANTHROPIC_MODEL,
      key: settings.ANTHROPIC_API_KEY,
    },
  ].filter(({ key }) => key);
}

// Server-only configuration. Import this object and select the fields a module needs.
export const configEnv = {
  ...settings,
  PROVIDERS: buildProviders(),
  SECURE_COOKIES: settings.NODE_ENV === "production",
};
