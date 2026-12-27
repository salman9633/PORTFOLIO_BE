import { randomUUID } from "node:crypto";
import { ResumeFact, ResumeContext } from "../models/index.ts";
import { hash } from "../utils/commonFunctions.ts";
import { configEnv } from "../config/env.ts";
import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { encode } from "@toon-format/toon";

const { RESUME_PATH } = configEnv;

/** Load the active résumé snapshot shared by local answers and AI prompts. */
export const resume = () => ResumeContext.findOne({ active: true });
let pending: Promise<string> | undefined;

/**
 * Share one build across concurrent callers in this process. A forced build skips the
 * hash check when starting a new job.
 */
export function indexResume(force = false) {
  return (pending ??= build(force).finally(() => {
    pending = undefined;
  }));
}

/**
 * Extract text from a changed PDF, save ordered sections and publish the compiled
 * prompt under a new version.
 */
async function build(force: boolean) {
  const file = await readFile(RESUME_PATH);
  const fileHash = hash(file),
    previous = await resume();
  if (!force && previous?.fileHash === fileHash) return previous.version;
  const pdf = await getDocument({
    data: new Uint8Array(file),
    isEvalSupported: false,
  }).promise;
  let text = "";
  try {
    for (let page = 1; page <= pdf.numPages; page++) {
      const content = await (await pdf.getPage(page)).getTextContent();
      text +=
        " " +
        content.items.map((item) => ("str" in item ? item.str : "")).join(" ");
    }
  } finally {
    await pdf.destroy();
  }
  if (text.trim().length < 100 || text.length > 25000)
    throw Error("Unexpected resume length");
  const facts = parseFacts(text);
  const version = randomUUID();
  await ResumeFact.insertMany(
    facts.map((fact, sortOrder) => ({ ...fact, sortOrder, version })),
  );
  // Publish the snapshot in one write so a failed extraction or section insert leaves
  // the previous version available.
  await ResumeContext.replaceOne(
    { active: true },
    {
      active: true,
      version,
      fileHash,
      builtAt: new Date(),
      facts,
      toonText: encode({ facts }),
    },
    { upsert: true, runValidators: true },
  );
  return version;
}

/**
 * Split on known uppercase headings and keep the introductory text as the profile
 * section.
 */
function parseFacts(text: string) {
  const [profile, ...parts] = text
    .replace(/\s+/g, " ")
    .trim()
    .split(
      /\b(SKILLS|PROFESSIONAL EXPERIENCE|RELEVANT PROJECTS|EDUCATION|CERTIFICATIONS|LANGUAGES)\b/,
    );
  const facts = [{ section: "PROFILE", detail: profile.trim() }];
  for (let i = 0; i < parts.length; i += 2)
    facts.push({ section: parts[i], detail: parts[i + 1].trim() });
  return facts;
}
