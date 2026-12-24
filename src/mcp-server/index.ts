import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { openAdviceBase } from "../advice-kb/index.js";
import { dataDirectory, openDatabase } from "../db/connection.js";
import { openHealthConnector } from "../health-connector/index.js";
import { SetupError } from "../shared/setup-error.js";
import { createServer } from "./server.js";
import { logToStderr } from "./tool.js";

try {
  const db = openDatabase(dataDirectory(process.env));
  const connector = openHealthConnector(db, process.env);
  const now = () => new Date();
  const advice = openAdviceBase(db, now);
  serveStdio(() => createServer({ connector, advice, log: logToStderr, now }));
} catch (error) {
  if (!(error instanceof SetupError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
