import type { AppDatabase } from "../db/connection.js";
import { profile } from "../db/schema.js";

export const SAFETY_QUESTION =
  "Has a clinician told you to limit physical activity, or do you have symptoms that make walking unsafe?";

export const SEXES = ["female", "male", "other"] as const;
export type Sex = (typeof SEXES)[number];

export interface Profile {
  birthYear: number;
  sex: Sex | null;
  /** The answer to the safety question. Null if it was not answered. */
  needsClinicianAdvice: boolean | null;
}

const EARLIEST_BIRTH_YEAR = 1900;

export const isBirthYear = (year: number, now: Date): boolean =>
  Number.isInteger(year) &&
  year >= EARLIEST_BIRTH_YEAR &&
  year < now.getFullYear();

/** Can be one year low, because the birthday may not have come yet. */
export const ageFrom = (birthYear: number, now: Date): number =>
  now.getFullYear() - birthYear - 1;

export function loadProfile(db: AppDatabase): Profile | null {
  return (
    db
      .select({
        birthYear: profile.birthYear,
        sex: profile.sex,
        needsClinicianAdvice: profile.needsClinicianAdvice,
      })
      .from(profile)
      .get() ?? null
  );
}

export function saveProfile(db: AppDatabase, value: Profile, now: Date): void {
  if (!isBirthYear(value.birthYear, now)) {
    throw new Error("The birth year was not checked.");
  }
  const row = { ...value, updatedAt: now.toISOString() };
  db.insert(profile)
    .values({ id: 1, ...row })
    .onConflictDoUpdate({ target: profile.id, set: row })
    .run();
}
