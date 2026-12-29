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
  profileUrl: string;
  avatarUrl: string | null;
  followers: number | null;
  following: number | null;
  forksEarned: number | null;
  languages: Record<string, number> | null;
  publicRepositories: number | null;
  starsEarned: number | null;
  topLanguage: string | null;
  lastCommit: string | null;
  activeRepo: string | null;
  calendar: Record<string, number> | null;
  contributions: number | null;
  currentYearContributions: number | null;
  totalContributions: number | null;
  fetchedAt: string;
  partial: boolean;
  stale: boolean;
}

/** Only aggregate company activity and public profile fields may leave the backend. */
export interface GitlabActivity {
  username: string;
  profileUrl: string;
  avatarUrl: string | null;
  calendar: Record<string, number> | null;
  contributions: number | null;
  currentYearContributions: number | null;
  activeDays: number | null;
  lastContributionDate: string | null;
  memberProjects: number | null;
  topLanguage: string | null;
  mergeRequestsCreated: number | null;
  mergeRequestsMerged: number | null;
  issuesCreated: number | null;
  fetchedAt: string;
  partial: boolean;
  stale: boolean;
}
