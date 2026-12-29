import type { GithubActivity as Activity } from "../utils/types/index.ts";
import { z } from "zod";
import { configEnv } from "../config/env.ts";

const username = configEnv.GITHUB_USERNAME;
const api = "https://api.github.com";
const repoSchema = z.object({
  name: z.string(),
  forks_count: z.number(),
  fork: z.boolean(),
  language: z.string().nullable(),
  stargazers_count: z.number(),
  private: z.boolean(),
});
const commitSchema = z.object({
  commit: z.object({
    committer: z.object({ date: z.iso.datetime({ offset: true }) }),
  }),
  repository: z.object({ full_name: z.string(), private: z.literal(false) }),
});

/** Fetch only public GitHub data. Keep the token on GitHub API requests only. */
async function read(url: string, signal: AbortSignal) {
  const headers: Record<string, string> = {
    "User-Agent": "portfolio-activity",
    "Accept-Language": "en-US",
  };
  if (configEnv.GITHUB_TOKEN && new URL(url).origin === api)
    headers.Authorization = "Bearer " + configEnv.GITHUB_TOKEN;
  const response = await fetch(url, {
    signal,
    headers,
    redirect: "error",
  });
  if (!response.ok) throw Error("GitHub returned " + response.status);
  return response;
}

/** Count owned public repositories and stars, excluding forks from language ranking. */
async function repositories(signal: AbortSignal) {
  const languages = new Map<string, number>();
  let publicRepositories = 0,
    forksEarned = 0,
    starsEarned = 0;
  for (let page = 1; ; page++) {
    const response = await read(
      api +
        "/users/" +
        username +
        "/repos?type=owner&per_page=100&page=" +
        page,
      signal,
    );
    const rows = repoSchema.array().parse(await response.json());
    for (const repo of rows) {
      if (repo.private) continue;
      publicRepositories++;
      forksEarned += repo.forks_count;
      starsEarned += repo.stargazers_count;
      if (repo.language && !repo.fork)
        languages.set(repo.language, (languages.get(repo.language) ?? 0) + 1);
    }
    if (rows.length < 100) break;
  }
  const topLanguage =
    [...languages].sort(
      ([a, x], [b, y]) => y - x || a.localeCompare(b),
    )[0]?.[0] ?? null;
  return {
    publicRepositories,
    starsEarned,
    topLanguage,
    forksEarned,
    languages: Object.fromEntries(languages),
  };
}

/** Use the same public commit for the timestamp and active repository, even if it belongs to another owner. */
async function latestCommit(signal: AbortSignal) {
  const url =
    api +
    "/search/commits?q=author:" +
    username +
    "+is:public&sort=committer-date&order=desc&per_page=1";
  const data = z
    .object({ items: commitSchema.array() })
    .parse(await (await read(url, signal)).json());
  const latest = data.items[0];
  return {
    lastCommit: latest?.commit.committer.date ?? null,
    activeRepo: latest?.repository.full_name ?? null,
  };
}

/** Only accept the requested calendar heading. GitHub can fall back to a rolling year. */
async function contributions(
  signal: AbortSignal,
  year?: number,
  onCalendar?: (html: string, total: number) => void,
) {
  const range = year ? `?from=${year}-01-01&to=${year}-12-31` : "";
  const html = await (
    await read(
      "https://github.com/users/" + username + "/contributions" + range,
      signal,
    )
  ).text();
  const match = html.match(
    /([\d,]+|No)\s+contributions?\s+in\s+(the last year|\d{4})\b/i,
  );
  if (
    !match ||
    match[2].toLowerCase() !== (year ? String(year) : "the last year")
  )
    throw Error("Contribution total unavailable");
  const total =
    match[1].toLowerCase() === "no" ? 0 : Number(match[1].replaceAll(",", ""));
  onCalendar?.(html, total);
  return total;
}

/** Join dated cells to their accessible labels. Reject counts inconsistent with the heading. */
function calendarDays(html: string, total: number) {
  const dates = new Map<string, string>();
  for (const [cell] of html.matchAll(/<td\b[^>]*>/gi)) {
    const date = cell.match(/data-date="(\d{4}-\d{2}-\d{2})"/)?.[1];
    const id = cell.match(/\bid="([^"]+)"/)?.[1];
    if (date && id) dates.set(id, date);
  }
  const days: Record<string, number> = {};
  for (const [, id, label] of html.matchAll(
    /<tool-tip[^>]*\bfor="([^"]+)"[^>]*>\s*([\d,]+|No) contributions? on /gi,
  )) {
    const date = dates.get(id);
    if (date)
      days[date] =
        label.toLowerCase() === "no" ? 0 : Number(label.replaceAll(",", ""));
  }
  const values = Object.values(days);
  return values.length &&
    values.length === dates.size &&
    values.reduce((n, v) => n + v, 0) === total
    ? days
    : null;
}

/** Read only public profile fields and share the signup date with calendar history. */
async function publicProfile(signal: AbortSignal) {
  return z
    .object({
      created_at: z.iso.datetime(),
      avatar_url: z.url(),
      followers: z.number(),
      following: z.number(),
    })
    .parse(await (await read(api + "/users/" + username, signal)).json());
}
const pastYears = new Map<number, { count: number; expires: number }>();

/** Sum complete calendar years since signup. Never publish a partial sum as a lifetime total. */
async function previousYears(
  signal: AbortSignal,
  currentYear: number,
  profile: ReturnType<typeof publicProfile>,
) {
  const joined = new Date((await profile).created_at).getUTCFullYear();
  if (joined < 2008 || joined > currentYear) throw Error("Invalid signup year");
  let sum = 0;
  // Limit bursts and reuse completed years across feed refreshes and retries.
  for (let start = joined; start < currentYear; start += 3) {
    const years = Array.from(
      { length: Math.min(3, currentYear - start) },
      (_, i) => start + i,
    );
    const counts = await Promise.all(
      years.map(async (year) => {
        const entry = pastYears.get(year);
        if (entry && entry.expires > Date.now()) return entry.count;
        const count = await contributions(
          AbortSignal.any([signal, AbortSignal.timeout(15000)]),
          year,
        );
        pastYears.set(year, { count, expires: Date.now() + 86400000 });
        return count;
      }),
    );
    sum += counts.reduce((a, b) => a + b, 0);
  }
  return sum;
}

/** Refresh independent metrics in parallel so a failed source does not hide the rest of the feed. */
export async function getGithubActivity() {
  const signal = AbortSignal.timeout(15000);
  const year = new Date().getUTCFullYear();
  let calendar: Activity["calendar"] = null;
  const profile = publicProfile(signal);
  const [repos, commit, rolling, current, past, user] =
    await Promise.allSettled([
      repositories(signal),
      latestCommit(signal),
      contributions(signal, undefined, (html, total) => {
        calendar = calendarDays(html, total);
      }),
      contributions(signal, year),
      previousYears(AbortSignal.timeout(60000), year, profile),
      profile,
    ]);
  const sources = [repos, commit, rolling, current, user];
  [repos, commit, rolling, current, past, user].forEach((r, i) => {
    if (r.status === "rejected")
      console.warn(
        "GitHub activity",
        ["repos", "commit", "calendar", "year", "history", "profile"][i],
        /^GitHub returned \d{3}$/.test(r.reason?.message)
          ? r.reason.message
          : "unavailable",
      );
  });
  const partial = [...sources, past].some((r) => r.status === "rejected");
  if (sources.every((r) => r.status === "rejected")) return null;
  return {
    username,
    profileUrl: "https://github.com/" + username,
    avatarUrl: user.status === "fulfilled" ? user.value.avatar_url : null,
    followers: user.status === "fulfilled" ? user.value.followers : null,
    following: user.status === "fulfilled" ? user.value.following : null,
    ...(repos.status === "fulfilled"
      ? repos.value
      : {
          publicRepositories: null,
          forksEarned: null,
          languages: null,
          starsEarned: null,
          topLanguage: null,
        }),
    ...(commit.status === "fulfilled"
      ? commit.value
      : { lastCommit: null, activeRepo: null }),
    calendar,
    contributions: rolling.status === "fulfilled" ? rolling.value : null,
    currentYearContributions:
      current.status === "fulfilled" ? current.value : null,
    totalContributions:
      current.status === "fulfilled" && past.status === "fulfilled"
        ? past.value + current.value
        : null,
    fetchedAt: new Date().toISOString(),
    partial,
    stale: false,
  };
}
