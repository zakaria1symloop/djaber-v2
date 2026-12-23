// 04 §13 « Evidence »: the extract a report carries — up to 10 messages of the conversation. With a reported message:
// that message, at most the 4 that followed it, and the ones before it up to 10 in all. With no message reported (a
// conversation or a customer is reported): the 10 last messages (run of 22/12, SAF-007: the extract stopped at 6).
export const EXCERPT_MAX = 10;
/** `AgentInsight.detail` of the insight a reported AI message leaves for its agent (03 §24 SAFE-03): `reported_by_team:<reason>`. */
export const REPORTED_INSIGHT_DETAIL = 'reported_by_team';
export const EXCERPT_AFTER_MAX = 4;

/** `before` = the pivot and what precedes it, newest first; `after` = what follows it, oldest first. Returned oldest first. */
export const excerptWindow = <T>(before: readonly T[], after: readonly T[]): T[] => {
  const tail = after.slice(0, EXCERPT_AFTER_MAX);
  return [...before.slice(0, EXCERPT_MAX - tail.length).reverse(), ...tail];
};
