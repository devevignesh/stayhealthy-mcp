import { expect, it } from "vitest";
import { setUpAdvice } from "../../tests/support/advice.js";
import { ageFrom, isBirthYear, loadProfile, saveProfile } from "./profile.js";

const t = setUpAdvice();
const now = new Date(2026, 11, 24);

it("keeps one profile, which can be changed", () => {
  expect(loadProfile(t.db)).toBeNull();
  const first = { birthYear: 1980, sex: "male", needsClinicianAdvice: false };
  saveProfile(t.db, { ...first, sex: "male" }, now);
  expect(loadProfile(t.db)).toEqual(first);
  const second = { birthYear: 1990, sex: null, needsClinicianAdvice: null };
  saveProfile(t.db, second, now);
  expect(loadProfile(t.db)).toEqual(second);
});

it("works out the lowest possible age", () => {
  expect(ageFrom(1980, now)).toBe(45);
  expect(ageFrom(1980, new Date(2027, 0, 1))).toBe(46);
});

it.each([
  [1899, false],
  [1900, true],
  [2025, true],
  [2026, false],
  [1980.5, false],
  [Number.NaN, false],
])("birth year %d is valid: %s", (year, expected) => {
  expect(isBirthYear(year, now)).toBe(expected);
});

it("refuses to store an unchecked birth year", () => {
  const wrong = { birthYear: 3000, sex: null, needsClinicianAdvice: false };
  expect(() => saveProfile(t.db, wrong, now)).toThrow();
});
