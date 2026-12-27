/** A conversation entry shared by history responses and provider requests. */
export type Message = { role: "assistant" | "user"; content: string };

/** Server-side model configuration. Local résumé matching needs no API key. */
export type Provider = {
  provider: string;
  model: string;
  key: string | undefined;
};

/** A heading and its extracted text, used for local résumé lookup. */
export type ResumeSection = { section: string; detail: string };

/** Public GitHub feed. Null metrics indicate missing data, while zero is a real count. */
export interface GithubActivity {
  username: string;
  publicRepositories: number | null;
  starsEarned: number | null;
  topLanguage: string | null;
  lastCommit: string | null;
  activeRepo: string | null;
  contributions: number | null;
  currentYearContributions: number | null;
  totalContributions: number | null;
  fetchedAt: string;
  partial: boolean;
  stale: boolean;
}
