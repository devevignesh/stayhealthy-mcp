import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { dataDirectory, openDatabase } from "../db/connection.js";
import {
  createConsentLog,
  createHealthConnector,
  createTokenStore,
  keychain,
} from "../health-connector/index.js";
import { SetupError } from "../shared/setup-error.js";
import { createServer } from "./server.js";
import { logToStderr } from "./tool.js";

try {
  const db = openDatabase(dataDirectory(process.env));
  const connector = createHealthConnector({
    store: createTokenStore(keychain, process.env),
    consent: createConsentLog(db, () => new Date()),
  });
  serveStdio(() => createServer({ connector, log: logToStderr }));
} catch (error) {
  if (!(error instanceof SetupError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
