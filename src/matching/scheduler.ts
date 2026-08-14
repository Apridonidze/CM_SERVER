import { getDatabase } from "../config/mongodb.js";
import { rematchOpenRequirements } from "./rematch.js";

const DEFAULT_INTERVAL_MS = 15 * 60_000;

function intervalMs(): number {
  const configured = Number(process.env.REQUIREMENT_REMATCH_INTERVAL_MS);
  return Number.isFinite(configured) && configured >= 10_000 ? configured : DEFAULT_INTERVAL_MS;
}

export function startRequirementRematchScheduler(): () => Promise<void> {
  let stopped = false;
  let activeRun: Promise<void> | undefined;

  const run = () => {
    if (stopped || activeRun) return;
    activeRun = getDatabase()
      .then(rematchOpenRequirements)
      .then((summary) => {
        console.log(
          `[matcher] Scheduled reconciliation evaluated ${summary.evaluatedRequirements} open ` +
          `requirement(s); ${summary.requirementsWithMatches} have matches, ` +
          `${summary.failedRequirements} failed`,
        );
      })
      .catch((error: unknown) => {
        console.error("[matcher] Scheduled reconciliation failed", error);
      })
      .finally(() => {
        activeRun = undefined;
      });
  };

  const timer = setInterval(run, intervalMs());
  timer.unref();
  run();

  return async () => {
    stopped = true;
    clearInterval(timer);
    await activeRun;
  };
}
