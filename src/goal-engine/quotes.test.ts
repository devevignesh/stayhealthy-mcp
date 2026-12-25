import { describe, expect, it } from "vitest";
import { hasNumber, isQuoted } from "./quotes.js";

describe("isQuoted", () => {
  const documents = ["Walk 8,000 steps.", "Rest on Sunday."];

  it.each([
    ["Walk 8,000 steps.", true],
    ["8,000", true],
    ["Walk 8000 steps.", false],
    ["walk 8,000 steps.", false],
    ["Walk 8,000 steps.\n\nRest on Sunday.", false],
    ["steps. Rest", false],
    ["", false],
    [" ", false],
  ])("%j: %s", (quote, expected) => {
    expect(isQuoted(documents, quote)).toBe(expected);
  });
});

describe("hasNumber", () => {
  it.each([
    ["Walk 8,000 steps", 8000],
    ["Walk 8000 steps", 8000],
    ["Walk 8k steps", 8000],
    ["Walk 8K steps", 8000],
    ["Walk 8 k steps", 8000],
    ["Walk 7.5k steps", 7500],
    ["Walk 7-8k steps", 7000],
    ["Walk 7–8k steps", 8000],
    ["Walk 7,000 to 8,000 steps", 7000],
    ["Walk 8,000.", 8000],
    ["Walk 8,000, then rest", 8000],
    ["6000, 7000, 8000", 8000],
    ["Walk 8000-10000", 8000],
  ])("finds the number in %j", (quote, number) => {
    expect(hasNumber(quote, number)).toBe(true);
  });

  it.each([
    ["Walk 18,000 steps", 8000],
    ["Walk 8,000,000 steps", 8000],
    ["Walk 80000 steps", 8000],
    ["Walk 8 km", 8000],
    ["Walk 8kg", 8000],
    ["Walk 8.000 steps", 8000],
    ["Walk 1.8000", 8000],
    ["Walk more", 8000],
    ["Walk 7.5k steps", 7000],
  ])("does not find %j", (quote, number) => {
    expect(hasNumber(quote, number)).toBe(false);
  });
});
