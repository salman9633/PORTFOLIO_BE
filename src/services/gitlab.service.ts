import { z } from "zod";
import { configEnv } from "../config/env.ts";
import type { GitlabActivity } from "../utils/types/index.ts";

const { GITLAB_USERNAME: username, GITLAB_TOKEN: token } = configEnv;
const host = "https://gitlab.com";
const api = host + "/api/v4";
const identity = z.object({ username: z.string() });

/** Send credentials only to fixed GitLab API paths. Never follow a redirect with a PAT. */
async function read(path: string, signal: AbortSignal, authenticated = false) {
  const response = await fetch((authenticated ? api : host) + path, {
    signal,
    redirect: "error",
    headers: authenticated && token ? { "PRIVATE-TOKEN": token } : {},
  });
  if (!response.ok) throw Error("GitLab returned " + response.status);
  return response;
}

/** Use the public profile for the avatar, never the authenticated account's private fields. */
async function avatar(signal: AbortSignal) {
  const result = await (
    await read("/api/v4/users?username=" + username, signal)
  ).json();
  const profile = identity
    .extend({ avatar_url: z.url().nullable() })
    .array()
    .parse(result)
    .find((row) => row.username.toLowerCase() === username.toLowerCase());
  if (!profile) throw Error("Profile unavailable");
  return profile.avatar_url;
}

/** GitLab's public calendar records daily activity, including non-commit contributions. */
async function calendar(signal: AbortSignal) {
  const days = z
    .record(z.iso.date(), z.number().int().nonnegative())
    .parse(
      await (
        await read("/users/" + username + "/calendar.json", signal)
      ).json(),
    );
  const year = String(new Date().getUTCFullYear());
  const active = Object.keys(days)
    .filter((day) => days[day] > 0)
    .sort();
  return {
    calendar: days,
    contributions: active.reduce((n, d) => n + days[d], 0),
    currentYearContributions: active.reduce(
      (n, d) => n + (d.startsWith(year + "-") ? days[d] : 0),
      0,
    ),
    activeDays: active.length,
    lastContributionDate: active.at(-1) ?? null,
  };
}

/** Read pagination totals when available and count pages otherwise. Discard all row details. */
async function count(path: string, signal: AbortSignal) {
  let total = 0;
  for (let page = 1; page <= 50; page++) {
    const res = await read(path + "&per_page=100&page=" + page, signal, true);
    const header = res.headers.get("x-total");
    if (header && /^\d+$/.test(header)) {
      await res.body?.cancel();
      return Number(header);
    }
    const rows = await res.json();
    if (!Array.isArray(rows)) throw Error("Invalid page");
    total += rows.length;
    if (rows.length < 100 && !res.headers.get("x-next-page")) return total;
  }
  throw Error("Too many pages");
}

/** Retain only project IDs internally for language lookups. */
async function memberIds(signal: AbortSignal) {
  const ids = new Set<number>();
  for (let page = 1; page <= 50; page++) {
    const res = await read(
      "/projects?membership=true&simple=true&order_by=id&per_page=100&page=" +
        page,
      signal,
      true,
    );
    const rows = z
      .array(z.object({ id: z.number().int().positive() }))
      .parse(await res.json());
    for (const row of rows) ids.add(row.id);
    if (!res.headers.get("x-next-page") && rows.length < 100) return [...ids];
  }
  throw Error("Too many pages");
}

const primaryLanguages = new Map<
  number,
  { name: string | null; expires: number }
>();

/** Cache each project's dominant language for a day so retries can reuse completed work. */
async function primaryLanguage(id: number, signal: AbortSignal) {
  const saved = primaryLanguages.get(id);
  if (saved && saved.expires > Date.now()) return saved.name;
  const res = await read("/projects/" + id + "/languages", signal, true);
  const languages = z
    .record(z.string(), z.number().nonnegative())
    .parse(await res.json());
  const name =
    Object.entries(languages)
      .filter(([, share]) => share > 0)
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))[0]?.[0] ?? null;
  primaryLanguages.set(id, { name, expires: Date.now() + 86400000 });
  return name;
}

/** Match GitHub's one vote per project. Limit parallel requests and skip inaccessible repositories. */
async function rankLanguages(ids: number[], signal: AbortSignal) {
  const votes = new Map<string, number>();
  let incomplete = false;
  for (let i = 0; i < ids.length; i += 4) {
    if (signal.aborted) {
      incomplete = true;
      break;
    }
    const batch = await Promise.allSettled(
      ids.slice(i, i + 4).map((id) => primaryLanguage(id, signal)),
    );
    for (const row of batch) {
      if (row.status === "rejected") incomplete = true;
      else if (row.value) votes.set(row.value, (votes.get(row.value) ?? 0) + 1);
    }
  }
  const name =
    [...votes].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))[0]?.[0] ??
    null;
  return { name, incomplete };
}

/** Verify the configured account before publishing any account-wide counts. */
async function account(signal: AbortSignal) {
  const user = identity.parse(await (await read("/user", signal, true)).json());
  if (user.username.toLowerCase() !== username.toLowerCase())
    throw Error("Account mismatch");
}

/** Keep failed metrics null and log only the source and sanitized status. */
function value<T>(result: PromiseSettledResult<T>, source: string) {
  if (result.status === "fulfilled") return result.value;
  const message = result.reason?.message;
  console.warn(
    "GitLab activity",
    source,
    /^GitLab returned \d{3}$/.test(message) ? message : "unavailable",
  );
  return null;
}

/** Fetch anonymous and authenticated metrics independently within the same request deadline. */
export async function getGitlabActivity(): Promise<GitlabActivity | null> {
  const signal = AbortSignal.timeout(15000);
  const verified = token ? account(signal) : null;
  const metric = (path: string) =>
    verified ? verified.then(() => count(path, signal)) : Promise.resolve(null);
  const memberships = verified
    ? verified.then(() => memberIds(signal))
    : Promise.resolve(null);
  const [profile, days, projects, created, merged, issues, languages] =
    await Promise.allSettled([
      avatar(signal),
      calendar(signal),
      memberships,
      metric("/merge_requests?scope=created_by_me&state=all"),
      metric("/merge_requests?scope=created_by_me&state=merged"),
      metric("/issues?scope=created_by_me&state=all"),
      memberships.then((ids) =>
        ids ? rankLanguages(ids, AbortSignal.timeout(30000)) : null,
      ),
    ]);
  const stats = value(days, "calendar");
  const ranking = value(languages, "languages");
  const result = {
    username,
    profileUrl: host + "/" + username,
    avatarUrl: value(profile, "profile"),
    calendar: stats?.calendar ?? null,
    contributions: stats?.contributions ?? null,
    currentYearContributions: stats?.currentYearContributions ?? null,
    activeDays: stats?.activeDays ?? null,
    lastContributionDate: stats?.lastContributionDate ?? null,
    memberProjects: value(projects, "projects")?.length ?? null,
    topLanguage: ranking?.name ?? null,
    mergeRequestsCreated: value(created, "requests"),
    mergeRequestsMerged: value(merged, "merged"),
    issuesCreated: value(issues, "issues"),
    fetchedAt: new Date().toISOString(),
    stale: false,
    partial:
      !!ranking?.incomplete ||
      [profile, days, projects, created, merged, issues, languages].some(
        (r) => r.status === "rejected",
      ),
  };
  if (
    !stats &&
    profile.status === "rejected" &&
    [projects, created, merged, issues].every(
      (r) => r.status === "rejected" || r.value === null,
    )
  )
    return null;
  return result;
}
