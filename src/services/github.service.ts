import type { GithubActivity as Activity } from "../utils/types/index.ts";
import { z } from "zod";
import { configEnv } from "../config/env.ts";

const username = configEnv.GITHUB_USERNAME;
const api = "https://api.github.com";
const repoSchema = z.object({
  name: z.string(),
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

/** Fetch only public GitHub data. Limit the entire refresh to one timeout window. */
async function read(url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    signal,
    headers: { "User-Agent": "portfolio-activity", "Accept-Language": "en-US" },
  });
  if (!response.ok) throw Error("GitHub returned " + response.status);
  return response;
}

/** Count owned public repositories and stars, excluding forks from language ranking. */
async function repositories(signal: AbortSignal) {
  const languages = new Map<string, number>();
  let publicRepositories = 0,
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
  return { publicRepositories, starsEarned, topLanguage };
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
async function contributions(signal: AbortSignal, year?: number) {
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
  return match[1].toLowerCase() === "no"
    ? 0
    : Number(match[1].replaceAll(",", ""));
}

let joined: number | undefined;
const pastYears = new Map<number, { count: number; expires: number }>();

/** Sum complete calendar years since signup. Never publish a partial sum as a lifetime total. */
async function previousYears(signal: AbortSignal, currentYear: number) {
  if (joined === undefined) {
    const profile = await (
      await read(api + "/users/" + username, signal)
    ).json();
    const year = new Date(
      z.iso.datetime().parse(profile.created_at),
    ).getUTCFullYear();
    if (year < 2008 || year > currentYear) throw Error("Invalid signup year");
    joined = year;
  }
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
        const count = await contributions(signal, year);
        pastYears.set(year, { count, expires: Date.now() + 86400000 });
        return count;
      }),
    );
    sum += counts.reduce((a, b) => a + b, 0);
  }
  return sum;
}

/** Refresh independent metrics in parallel so a failed source does not hide the rest of the feed. */
async function refresh() {
  const signal = AbortSignal.timeout(9000);
  const year = new Date().getUTCFullYear();
  const [repos, commit, rolling, current, past] = await Promise.allSettled([
    repositories(signal),
    latestCommit(signal),
    contributions(signal),
    contributions(signal, year),
    previousYears(signal, year),
  ]);
  const sources = [repos, commit, rolling, current];
  const partial = [...sources, past].some((r) => r.status === "rejected");
  if (
    partial &&
    cached &&
    !cached.partial &&
    new Date(cached.fetchedAt).getUTCFullYear() === year
  )
    return { ...cached, stale: true };
  if (sources.every((r) => r.status === "rejected")) return null;
  return {
    username,
    ...(repos.status === "fulfilled"
      ? repos.value
      : { publicRepositories: null, starsEarned: null, topLanguage: null }),
    ...(commit.status === "fulfilled"
      ? commit.value
      : { lastCommit: null, activeRepo: null }),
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

let cached: Activity | null = null;
let nextRefresh = 0;
let pending: Promise<Activity | null> | undefined;

/** Share concurrent page loads, cache complete feeds for 15 minutes and back off on upstream failures. */
export async function getGithubActivity(): Promise<Activity | null> {
  if (Date.now() < nextRefresh) return cached;
  return (pending ??= refresh()
    .then((result) => {
      cached = result;
      nextRefresh =
        Date.now() +
        (result && !result.partial && !result.stale ? 900000 : 60000);
      return result;
    })
    .finally(() => {
      pending = undefined;
    }));
}
