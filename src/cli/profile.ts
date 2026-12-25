import {
  ageFrom,
  isBirthYear,
  type Profile,
  SAFETY_QUESTION,
  SEXES,
} from "../goal-engine/index.js";
import type { CliIo } from "./io.js";

const INTRO = `StayHealthy uses these answers to check walking goals.
They stay on this Mac. AI clients can see your age, but not your birth year or sex.`;

export async function runProfile(
  args: readonly string[],
  io: CliIo,
  save: (profile: Profile) => void,
  now: Date,
): Promise<number> {
  if (args[0] !== "set" || args.length > 1) {
    io.err("Usage: npm run cli -- profile set");
    return 1;
  }
  if (!io.interactive) {
    io.err("Setting your profile needs an interactive terminal.");
    return 1;
  }
  io.out(INTRO);
  const answer = async (question: string) =>
    (await io.ask(question)).trim().toLowerCase();

  const year = await answer("\nBirth year, such as 1980: ");
  const birthYear = /^\d{4}$/.test(year) ? Number(year) : Number.NaN;
  if (!isBirthYear(birthYear, now)) {
    return nothingSaved(io, "That is not a valid birth year.");
  }
  const sexAnswer = await answer(
    `Sex (${SEXES.join(", ")}), or press Enter to skip: `,
  );
  const sex = SEXES.find((value) => value === sexAnswer) ?? null;
  if (sexAnswer !== "" && sex === null) {
    return nothingSaved(io, `Type ${SEXES.join(", ")} or press Enter.`);
  }
  const safety = await answer(`${SAFETY_QUESTION}\nyes or no: `);
  if (!["yes", "no", ""].includes(safety)) {
    return nothingSaved(io, "Type yes or no.");
  }
  const needsClinicianAdvice = safety === "" ? null : safety === "yes";

  save({ birthYear, sex, needsClinicianAdvice });
  io.out(
    `\nSaved. Your age is counted as ${ageFrom(birthYear, now)}. It can be one year low, because only your birth year is stored.`,
  );
  if (needsClinicianAdvice === null) {
    io.out(
      "You did not answer the safety question, so StayHealthy cannot propose a walking goal yet.",
    );
  }
  if (needsClinicianAdvice) {
    io.out(
      "StayHealthy will not propose walking goals. Ask your clinician how much walking is safe for you. If you have an active goal, you can stop it with: npm run cli -- goals cancel",
    );
  }
  return 0;
}

function nothingSaved(io: CliIo, reason: string): number {
  io.err(`${reason} Nothing was saved.`);
  return 1;
}
