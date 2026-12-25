import { expect, it } from "vitest";
import type { Profile } from "../goal-engine/index.js";
import type { CliIo } from "./io.js";
import { runProfile } from "./profile.js";

const now = new Date(2026, 11, 24);

async function setProfile(answers: string[], interactive = true) {
  const lines: string[] = [];
  const saved: Profile[] = [];
  const io: CliIo = {
    interactive,
    out: (text) => lines.push(text),
    err: (text) => lines.push(text),
    ask: async (question) => {
      lines.push(question);
      return answers.shift() ?? "";
    },
  };
  const save = (profile: Profile) => saved.push(profile);
  const code = await runProfile(["set"], io, save, now);
  return { code, saved: saved[0], text: lines.join("\n") };
}

it("saves the answers and explains the age", async () => {
  const { code, saved, text } = await setProfile(["1980", "Female", " no "]);
  expect(code).toBe(0);
  expect(saved).toEqual({
    birthYear: 1980,
    sex: "female",
    needsClinicianAdvice: false,
  });
  expect(text).toContain("counted as 45. It can be one year low");
  expect(text).toContain(
    "Has a clinician told you to limit physical activity, or do you have symptoms that make walking unsafe?",
  );
});

it("keeps a skipped safety question as unanswered", async () => {
  const { saved, text } = await setProfile(["1980", "", ""]);
  expect(saved).toMatchObject({ sex: null, needsClinicianAdvice: null });
  expect(text).toContain("cannot propose a walking goal yet");
});

it("refers a yes to a clinician", async () => {
  const { saved, text } = await setProfile(["1980", "", "yes"]);
  expect(saved?.needsClinicianAdvice).toBe(true);
  expect(text).toContain("Ask your clinician");
});

it.each([
  [["80"]],
  [["2026"]],
  [[""]],
  [["1980", "unknown"]],
  [["1980", "", "maybe"]],
])("saves nothing for %j", async (answers) => {
  const { code, saved, text } = await setProfile(answers);
  expect(code).toBe(1);
  expect(saved).toBeUndefined();
  expect(text).toContain("Nothing was saved.");
});

it("needs a person at a terminal", async () => {
  const { code, saved } = await setProfile(["1980", "", "no"], false);
  expect(code).toBe(1);
  expect(saved).toBeUndefined();
});
