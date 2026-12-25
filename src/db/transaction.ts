import type { Result } from "../shared/result.js";
import type { AppDatabase } from "./connection.js";

class Rollback extends Error {}

/** Undoes every change if the work returns an error or throws. */
export function inTransaction<T, E>(
  db: AppDatabase,
  work: () => Result<T, E>,
): Result<T, E> {
  let result: Result<T, E> | undefined;
  try {
    db.$client
      .transaction(() => {
        result = work();
        if (!result.ok) throw new Rollback();
      })
      .immediate();
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  if (result === undefined) throw new Error("The transaction did not run.");
  return result;
}
