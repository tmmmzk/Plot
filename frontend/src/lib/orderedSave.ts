import { t } from "../i18n";
export type SaveStep<T, K extends string> = {
  key: K;
  run: (current: T) => Promise<T>;
};

export class PartialSaveError<T, K extends string> extends Error {
  readonly savedValue: T;
  readonly completedSteps: K[];

  constructor(
    message: string,
    savedValue: T,
    completedSteps: K[],
    cause?: unknown
  ) {
    super(message);
    this.name = "PartialSaveError";
    this.savedValue = savedValue;
    this.completedSteps = completedSteps;
    (this as Error & { cause?: unknown }).cause = cause;
  }
}

export async function runOrderedSave<T, K extends string>(initial: T, steps: SaveStep<T, K>[]) {
  let current = initial;
  const completedSteps: K[] = [];
  for (const step of steps) {
    try {
      current = await step.run(current);
      completedSteps.push(step.key);
    } catch (cause) {
      const message = typeof cause === "object" && cause !== null && "message" in cause
        ? String(cause.message)
        : t("common.orderedSave.saveFailed");
      throw new PartialSaveError(message, current, completedSteps, cause);
    }
  }
  return { value: current, completedSteps };
}
