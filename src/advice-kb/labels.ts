export const TOPICS = ["walking", "exercise", "sleep", "nutrition"] as const;
export type Topic = (typeof TOPICS)[number];

/** Raise this whenever a topic rule changes, so stored topics are redone. */
export const TOPIC_RULES_VERSION = 1;

const words = (list: string) => new RegExp(`\\b(?:${list})\\b`, "i");

const TOPIC_RULES: Record<Topic, RegExp> = {
  walking: words(
    "walk(?:s|ed|er|ers|ing)?|strolls?|strolling|hik(?:e|es|ing)|treadmills?|pedometers?|step counts?|daily steps|[\\d,]*\\d(?:k|,000)? steps|steps (?:a|per|each|every) day",
  ),
  exercise: words(
    "exercis(?:e|es|ed|ing)|workouts?|work(?:ing)? out|training|cardio|aerobics?|gym|jog(?:s|ging)?|running|cycling|swimming|yoga|pilates|squats?|push-?ups?|physical activity|weight ?lifting|stretching",
  ),
  sleep: words(
    "sleep(?:s|ing|y)?|slept|asleep|naps?|napping|bedtime|insomnia|melatonin|circadian",
  ),
  nutrition: words(
    "nutrition(?:al)?|diets?|dietary|eat(?:s|ing)?|foods?|meals?|breakfast|lunch|dinner|snacks?|protein|carbs?|carbohydrates?|calories?|fib(?:er|re)|vitamins?|sugar|vegetables?|fruits?|fasting",
  ),
};

/** Only a filter. An item without a topic can still be found. */
export function topicsIn(text: string): Topic[] {
  return TOPICS.filter((topic) => TOPIC_RULES[topic].test(text));
}

const AGE = String.raw`(?:1[01]\d|120|[1-9]\d?)`;
// "over 60 minutes", "over 60,000" and "over 60%" are not ages.
const NOT_A_QUANTITY = String.raw`(?![\d%+]|[.,]\d|[\s-]*(?:percent|min(?:ute)?s?|h(?:ou)?rs?|sec(?:ond)?s?|days?|weeks?|months?|years?|steps?|k?cal(?:ories)?|k?m|kilomet(?:er|re)s?|met(?:er|re)s?|miles?|f(?:ee)?t|k?g|grams?|mg|ml|kilos?|lbs?|pounds?|ounces?|oz|bpm|beats?|reps?|sets?|times|laps?|mph|kmh|km/h|degrees?|people|studies)\b)`;
const YEARS_OLD = String.raw`\s*years?(?: old| of age)\b`;
const LIMIT = String.raw`(?:over|under|above|below|past|older than|younger than)(?: the age of| age)?`;
const PEOPLE = String.raw`(?:adults|people|men|women|patients|those|anyone|everyone|someone)`;
const DECADE = String.raw`(?:[2-9]0'?s|(?:twen|thir|for|fif|six|seven|eigh|nine)ties)`;

const AGE_MENTIONS = new RegExp(
  [
    String.raw`\b${PEOPLE} (?:who are |aged )?${LIMIT} ${AGE} years\b`,
    String.raw`\b${LIMIT} ${AGE}(?:${YEARS_OLD}|${NOT_A_QUANTITY})`,
    String.raw`\b(?:aged?|ages) ${AGE}(?:\s*(?:-|–|—|to|and)\s*${AGE}\b| and (?:over|older|above|up|under|younger)\b)?(?![\d%])`,
    String.raw`\b${AGE}[\s-]years?[\s-]olds?\b`,
    String.raw`\b${AGE}${YEARS_OLD}`,
    String.raw`\b${AGE} (?:and|or) (?:over|older|younger)\b`,
    String.raw`\b[1-9]\d\+${NOT_A_QUANTITY}`,
    String.raw`\bin (?:your|their|his|her|my|our) (?:early |mid[- ]|late )?${DECADE}\b`,
  ].join("|"),
  "gi",
);

const CLINICAL_TERMS = new RegExp(
  `\\b(?:${[
    // Diseases
    "(?:pre-?)?diabet(?:es|ic)",
    "hypertension",
    "high blood pressure",
    "high cholesterol",
    "heart (?:disease|attacks?|failure|conditions?)",
    "(?:kidney|liver|lung) disease",
    "cancer",
    "strokes?",
    "arrhythmias?",
    "atrial fibrillation",
    "asthma",
    "COPD",
    "(?:osteo)?arthritis",
    "osteoporosis",
    "depression",
    "anxiety",
    "dementia",
    "alzheimer'?s",
    "parkinson'?s",
    "epilepsy",
    "sleep apno?ea",
    "insomnia",
    "obesity",
    "an(?:a)?emia",
    "neuropathy",
    "gout",
    "migraines?",
    // Symptoms
    "(?:(?:chest|joint|knee|hip|back|foot|heel|leg|muscle|neck|shoulder) )?pain",
    "dizz(?:y|iness)",
    "faint(?:ing|ness)",
    "short(?:ness)? of breath",
    "palpitations?",
    "nausea",
    "numbness",
    "swelling",
    "fever",
    "fatigue",
    // Medications
    "medications?",
    "metformin",
    "insulin",
    "(?:\\w{1,20})?statins?",
    "beta[- ]blockers?",
    "ACE inhibitors?",
    "blood thinners?",
    "warfarin",
    "aspirin",
    "ibuprofen",
    "semaglutide",
    "ozempic",
    "wegovy",
    "lisinopril",
    "levothyroxine",
    "antidepressants?",
    "corticosteroids?",
  ].join("|")})\\b`,
  "gi",
);

const uniqueMatches = (text: string, pattern: RegExp) => [
  ...new Set(Array.from(text.matchAll(pattern), ([match]) => match)),
];

/** Exact phrases that look like ages. */
export const findAgeMentions = (text: string): string[] =>
  uniqueMatches(text, AGE_MENTIONS);

/** Exact words that name a disease, symptom or medication. */
export const findClinicalTerms = (text: string): string[] =>
  uniqueMatches(text, CLINICAL_TERMS);
