import type { ResumeSection } from "./types/index.ts";

/**
 * Use the first matching keyword rule to format a résumé section locally. Suggest
 * other topics when no section matches.
 */
export function localAnswer(facts: ResumeSection[], question: string) {
  const rules: [RegExp, string][] = [
    [/skill|stack|technolog|framework|backend|frontend|programming/i, "SKILLS"],
    [/project|built|banking|e-commerce|blind stick/i, "RELEVANT PROJECTS"],
    [
      /work|job|experience|employer|career|pixel mind|tactus/i,
      "PROFESSIONAL EXPERIENCE",
    ],
    [/education|degree|college/i, "EDUCATION"],
    [/certif/i, "CERTIFICATIONS"],
    [/language|speak/i, "LANGUAGES"],
    [
      /salman|contact|email|phone|who|about|^hi\b|hello|location|linkedin|github/i,
      "PROFILE",
    ],
  ];
  const section = rules.find(([pattern]) => pattern.test(question))?.[1];
  const detail = facts.find((f) => f.section === section)?.detail;
  if (!detail)
    return "I couldn't find that in Salman's resume. Try asking about his skills, projects or work experience.";
  return detail
    .replace(
      / (Programming|Backend & Frameworks|Frontend|Databases|Messaging & Queues|DevOps & Cloud|Integrations|Tools):/g,
      "\n$1:",
    )
    .replace(
      / (Node.js Developer|Software Developer|MEAN Stack Intern|Personal Banking Management Application|Smart Blind Stick) —/g,
      "\n\n$1 —",
    );
}
