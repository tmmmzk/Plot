import type { PlainMessageKey, Translate } from "../i18n";
import type { SearchProblem, SearchProblemCode } from "../types/media";

const problemMessages: Record<SearchProblemCode, PlainMessageKey> = {
  late: "common.searchProblems.late",
  search_unreadable: "common.searchProblems.searchUnreadable",
  response_unreadable: "common.searchProblems.responseUnreadable",
  disabled: "common.searchProblems.disabled"
};

/** The providers that left results out, each with why: in the screen's language when Plot names the problem,
 * otherwise in the provider's own words. */
export function searchProblemsText(t: Translate, problems: SearchProblem[]) {
  return problems.map((problem) => {
    const key = problem.code ? problemMessages[problem.code] : undefined;
    return `${problem.provider_name}: ${key ? t(key) : problem.message}`;
  }).join(" / ");
}
