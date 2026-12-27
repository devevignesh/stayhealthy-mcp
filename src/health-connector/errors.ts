import { cliCommand } from "../shared/project.js";
import type { HealthError } from "./api/client.js";

export interface Explanation {
  message: string;
  nextStep: string;
}

const signIn = () => `Sign in to Google Health: ${cliCommand("auth google")}`;

/** Plain wording for the user, shared by the CLI and the MCP tools. */
export function explainHealthError(error: HealthError): Explanation {
  switch (error) {
    case "not_connected":
      return {
        message: "StayHealthy is not connected to Google Health.",
        nextStep: `Set it up: ${cliCommand("setup")}`,
      };
    case "reauth_required":
      return { message: "The Google sign-in has expired.", nextStep: signIn() };
    case "scope_missing":
      return {
        message: "You have not allowed Google to share this data.",
        nextStep: `Sign in again and tick every box: ${cliCommand("auth google")}`,
      };
    case "account_not_linked":
      return {
        message: "This Google account is not linked to Google Health.",
        nextStep:
          "Sign in to the Google Health app with this account, then try again.",
      };
    case "rate_limited":
      return {
        message: "Google Health is receiving too many requests.",
        nextStep: "Wait a few minutes, then try again.",
      };
    case "unavailable":
      return {
        message: "Google Health did not answer the request.",
        nextStep:
          "Try again later. If it keeps failing, check that the Google Health API is enabled in your Google Cloud project.",
      };
    case "invalid_response":
      return {
        message: "Google Health sent a reply StayHealthy does not understand.",
        nextStep:
          "Try again later. If it keeps failing, StayHealthy may need an update.",
      };
  }
}
