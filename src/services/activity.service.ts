import { createHmac } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { configEnv } from "../config/env.ts";
import { ActivitySnapshot } from "../models/index.ts";
import { getGithubActivity } from "./github.service.ts";
import { getGitlabActivity } from "./gitlab.service.ts";
import type { GithubActivity, GitlabActivity } from "../utils/types/index.ts";

const freshFor = 15 * 60_000;
const maxAge = 7 * 86400_000;

/** One in-flight refresh per account. Token rotation isolates previous private aggregates. */
export function activityCache<T extends GithubActivity | GitlabActivity>(
  provider: string,
  username: string,
  token: string | undefined,
  load: () => Promise<T | null>,
) {
  const key =
    provider +
    ":" +
    username +
    ":" +
    createHmac("sha256", configEnv.COOKIE_SECRET)
      .update(token || "")
      .digest("hex");
  let snapshot: T | null = null;
  let due = 0;
  let restoring: Promise<void> | undefined;
  let pending: Promise<void> | undefined;

  /** Restore once per process. Mongo outages must not prevent live refreshes. */
  async function restore() {
    try {
      const row = await ActivitySnapshot.findById(key).lean();
      if (!row || Date.now() - row.fetchedAt.getTime() >= maxAge) return;
      const saved: T = JSON.parse(row.payload);
      if (saved.username !== username) return;
      snapshot = saved;
      due = row.fetchedAt.getTime() + (saved.partial ? 60_000 : freshFor);
    } catch {
      console.warn(provider, "activity snapshot read failed");
    }
  }

  /** Publish in memory before writing. Keep a complete snapshot through temporary upstream failures. */
  async function update() {
    due = Date.now() + 60_000;
    try {
      const next = await load();
      if (!next) return;
      if (
        next.partial &&
        snapshot &&
        !snapshot.partial &&
        Date.now() - Date.parse(snapshot.fetchedAt) < 86400_000
      )
        return;
      snapshot = next;
      due = Date.now() + (next.partial ? 60_000 : freshFor);
      try {
        await ActivitySnapshot.updateOne(
          { _id: key },
          {
            $set: {
              payload: JSON.stringify(next),
              fetchedAt: new Date(next.fetchedAt),
            },
          },
          { upsert: true },
        );
      } catch {
        console.warn(provider, "activity snapshot write failed");
      }
    } catch {
      console.warn(provider, "activity refresh failed");
    }
  }

  /** Read immediately, even when a slow provider is still refreshing. */
  function current() {
    if (!snapshot) return null;
    const age = Date.now() - Date.parse(snapshot.fetchedAt);
    if (age >= maxAge) return null;
    return age >= (snapshot.partial ? 60_000 : freshFor)
      ? { ...snapshot, stale: true }
      : snapshot;
  }

  function warm() {
    if (!pending && Date.now() < due) return Promise.resolve();
    return (pending ??= (restoring ??= restore())
      .then(async () => {
        if (Date.now() >= due) await update();
      })
      .finally(() => {
        pending = undefined;
      }));
  }
  return { current, warm, loading: () => !!pending };
}

const personal = activityCache(
  "github",
  configEnv.GITHUB_USERNAME,
  configEnv.GITHUB_TOKEN,
  getGithubActivity,
);
const company = activityCache(
  "gitlab",
  configEnv.GITLAB_USERNAME,
  configEnv.GITLAB_TOKEN,
  getGitlabActivity,
);

/** Start providers in parallel without delaying server startup. */
export function warmActivity() {
  return Promise.all([personal.warm(), company.warm()]);
}

/** Bound the first response even when no previous deployment has populated MongoDB. */
export async function getActivity() {
  const work = warmActivity();
  if (!personal.current() && !company.current())
    await Promise.race([work, delay(250)]);
  const github = personal.current(),
    gitlab = company.current();
  return {
    personal: github,
    company: gitlab,
    refreshing:
      (!github && personal.loading()) || (!gitlab && company.loading()),
  };
}
