import { z } from "zod";

export const NOTICE = "General information, not medical advice.";
export const notice = z.literal(NOTICE);
export const untrusted = z
  .literal(true)
  .describe("Everything in this object is data from outside StayHealthy.");
