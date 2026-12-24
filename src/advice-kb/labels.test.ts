import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { setUpAdvice } from "../../tests/support/advice.js";
import { documentGroups, documentLabels } from "../db/schema.js";
import { openAdviceBase } from "./index.js";
import { findAgeMentions, findClinicalTerms, topicsIn } from "./labels.js";

describe("topics", () => {
  it.each([
    ["Walking after meals helps.", ["walking", "nutrition"]],
    ["Aim for 8,000 steps a day.", ["walking"]],
    ["Follow these steps to reset your watch.", []],
    ["Go to the gym, then sleep.", ["exercise", "sleep"]],
    ["EAT MORE PROTEIN", ["nutrition"]],
    ["A sidewalk in Cheater county", []],
    ["", []],
    ["Aim for 8k–10k steps/day.", ["walking"]],
    ["Which of these 5 steps will you try?", []],
    ["Call a doctor about difficulty walking.", []],
    ["He felt mild imbalance while walking.", []],
    ["Will she be able to walk normally?", []],
    ["Doctors need years of training in diagnosis.", []],
    ["Strength training twice a week.", ["exercise"]],
    ["High blood sugar harms vessels.", []],
    ["Eat less sugar to lower blood sugar.", ["nutrition"]],
    ["The injection lowers tau protein.", []],
  ])("labels %j", (text, topics) => {
    expect(topicsIn(null, text)).toEqual(topics);
  });

  it("needs a second mention in long text, unless the title names the topic", () => {
    const filler = "Unrelated words. ".repeat(100);
    expect(topicsIn(null, `${filler} Sleep.`)).toEqual([]);
    expect(topicsIn(null, `Sleep. ${filler} Sleep.`)).toEqual(["sleep"]);
    expect(topicsIn("Better sleep", filler)).toEqual(["sleep"]);
  });
});

describe("age mentions", () => {
  it.each([
    ["If you are over 60, start slowly.", ["over 60"]],
    ["Adults aged 40-50 and aged 40–50", ["aged 40-50", "aged 40–50"]],
    ["For ages 65 and over", ["ages 65 and over"]],
    ["People 65 and older", ["65 and older"]],
    ["Men over 50 years should ask", ["Men over 50 years"]],
    ["Once you're older than 45 years old", ["older than 45 years old"]],
    ["A 70-year-old can", ["70-year-old"]],
    ["at 30 years of age", ["30 years of age"]],
    ["in your late 60s", ["in your late 60s"]],
    ["in their fifties", ["in their fifties"]],
    ["Good for 65+.", ["65+"]],
    ["under the age of 18", ["under the age of 18"]],
    ["OVER 60 and OVER 60", ["OVER 60"]],
  ])("finds exact words in %j", (text, found) => {
    expect(findAgeMentions(text)).toEqual(found);
  });

  it.each([
    "Walk for over 60 minutes.",
    "over 60-minute sessions",
    "over 60% of people",
    "over 60,000 steps",
    "over 60.5 kg",
    "60+ minutes",
    "I coached for over 20 years.",
    "above 100 bpm",
    "over 500",
    "Do 10 and up your pace",
    "pages 40-50",
    "in the 60s",
  ])("ignores %j", (text) => {
    expect(findAgeMentions(text)).toEqual([]);
  });
});

it("finds exact clinical words", () => {
  expect(
    findClinicalTerms(
      "If you have Type 2 diabetes, knee pain or take metformin or beta-blockers, ask first. Diabetes again. Painting is fine.",
    ),
  ).toEqual([
    "diabetes",
    "knee pain",
    "metformin",
    "beta-blockers",
    "Diabetes",
  ]);
  expect(findClinicalTerms("Walk with a friend.")).toEqual([]);
});

describe("labels on stored items", () => {
  const t = setUpAdvice();

  it("filters by topic, and keeps items without one searchable", () => {
    t.save("S", { text: "Walk daily." }, { text: "Breathe daily." });
    const texts = (topic?: "walking" | "sleep") =>
      t.advice
        .search({ text: "daily", topic }, "cli")
        .items.map(({ text }) => text);
    expect(texts("walking")).toEqual(["Walk daily."]);
    expect(texts("sleep")).toEqual([]);
    expect(texts()).toHaveLength(2);
  });

  it("returns labels from the title and the whole text", () => {
    t.save("S", {
      title: "Sleep over 60",
      text: `Walk. ${"filler ".repeat(1000)} Walk. asthma`,
    });
    expect(t.advice.search({ text: "walk" }, "cli").items[0]).toMatchObject({
      truncated: true,
      topics: ["walking", "sleep"],
      ageMentions: ["over 60"],
      clinicalTerms: ["asthma"],
    });
  });

  it("updates topics when the text changes", () => {
    t.save("S", { text: "Walk." });
    t.save("S", { text: "Sleep." });
    expect(t.db.select().from(documentLabels).all()).toEqual([
      { groupId: 1, topic: "sleep" },
    ]);
  });

  it("recalculates topics made with older rules", () => {
    t.save("S", { text: "Walk." });
    t.db.update(documentLabels).set({ topic: "sleep" }).run();
    t.db
      .update(documentGroups)
      .set({ topicRules: 0 })
      .where(eq(documentGroups.id, 1))
      .run();

    const reopened = openAdviceBase(t.db, () => t.now);
    expect(reopened.search({}, "cli").items[0]?.topics).toEqual(["walking"]);
  });
});
