import type { QuizSubmissionResult } from "./schema";

/** Only shorten recurring fractions for display. Exports keep the saved value. */
export function displayPoints(value: number): string {
  return String(Number(value.toFixed(2)));
}

/** Raw grading defaults are not meaningful for ungraded or marketing results. */
export function reportScore(result: Pick<QuizSubmissionResult, "marketing" | "totalPointsPossible" | "percentageScore">): number | null {
  const value = result.marketing?.kind === "scorecard" ? result.marketing.overallScore :
    !result.marketing && result.totalPointsPossible > 0 ? result.percentageScore : null;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
}
export function reportOutcome(result: Pick<QuizSubmissionResult, "marketing" | "matchedTier">): string {
  return result.marketing?.title || result.matchedTier?.title || "";
}

export function reportIdentity(result: Pick<QuizSubmissionResult, "contact" | "respondentName">) {
  const email = result.contact?.email?.trim() || "";
  const label = result.contact?.name?.trim() || result.respondentName?.trim() || email || "Response";
  return { label, email };
}

export function reportResponseMatches(result: QuizSubmissionResult, query: string): boolean {
  const search = [result.contact?.name, result.contact?.email, result.respondentName, reportOutcome(result), ...(result.grading || []).flatMap(answer => [answer.questionTitle, answer.userAnswer])];
  return search.filter(Boolean).join(" ").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}
