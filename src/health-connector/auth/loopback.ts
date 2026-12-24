import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { err, ok, type Result } from "../../shared/result.js";

export type CallbackError = "denied" | "timed_out" | "sign_in_error";

export interface LoopbackCallback {
  redirectUri: string;
  /** Settles once, with the authorization code or the reason there is none. */
  code: Promise<Result<string, CallbackError>>;
  close(): Promise<void>;
}

/** Listens on 127.0.0.1 for one OAuth callback carrying the expected state. */
export async function listenForCallback(
  state: string,
  timeoutMs: number,
): Promise<LoopbackCallback> {
  const { promise: code, resolve } =
    Promise.withResolvers<Result<string, CallbackError>>();

  const server = createServer((request, response) => {
    const url = URL.parse(request.url ?? "/", "http://127.0.0.1");
    const code = url?.searchParams.get("code");
    const failure = url?.searchParams.get("error");
    response.setHeader("content-type", "text/plain; charset=utf-8");
    // Anything else on this machine can reach the port, so keep waiting.
    if (
      url?.pathname !== "/" ||
      url.searchParams.get("state") !== state ||
      (!code && !failure)
    ) {
      response.writeHead(400).end("Not a valid sign-in response.");
      return;
    }
    const result: Result<string, CallbackError> = code
      ? ok(code)
      : err(failure === "access_denied" ? "denied" : "sign_in_error");
    response.once("close", () => resolve(result));
    response.end(
      result.ok
        ? "Sign-in received. You can close this tab and return to the terminal."
        : "Sign-in was not completed. You can close this tab and return to the terminal.",
    );
  });

  await new Promise<void>((listening, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", listening);
  });
  const timer = setTimeout(() => resolve(err("timed_out")), timeoutMs);
  const { port } = server.address() as AddressInfo;

  return {
    redirectUri: `http://127.0.0.1:${port}`,
    code,
    close: () =>
      new Promise((closed) => {
        clearTimeout(timer);
        server.close(() => closed());
        server.closeAllConnections();
      }),
  };
}
