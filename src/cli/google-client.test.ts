import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openDownloads, readClientFile } from "./google-client.js";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "stayhealthy-downloads-"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

function save(name: string, content: unknown, time = 1000) {
  const path = join(folder, name);
  writeFileSync(
    path,
    typeof content === "string" ? content : JSON.stringify(content),
  );
  utimesSync(path, time, time);
  return path;
}
const desktop = (id: string) => ({
  installed: { client_id: id, client_secret: "marker-secret", project_id: "p" },
});

it("picks the newest Desktop app client", () => {
  save("client_secret_a.json", desktop("a"), 1000);
  save("client_secret_b.json", desktop("b"), 2000);
  save("client_secret_web.json", { web: {} }, 3000);
  save("client_secret_part.json", '{"inst', 4000);
  save("other.json", desktop("other"), 5000);

  expect(openDownloads(folder).newest()).toEqual({
    path: join(folder, "client_secret_b.json"),
    client: { clientId: "b", clientSecret: "marker-secret" },
    projectId: "p",
  });
});

it("tells a replaced file from the one that was there", () => {
  const downloads = openDownloads(folder);
  save("client_secret.json", desktop("old"), 1000);
  const known = downloads.versions();
  expect(downloads.newest(known)).toBeNull();

  save("client_secret.json", desktop("new"), 2000);
  expect(downloads.newest(known)?.client.clientId).toBe("new");
});

it("offers another way when Downloads cannot be read", () => {
  expect(() => openDownloads(join(folder, "none")).newest()).toThrow(
    "--client-file",
  );
});

it("rejects a wrong file without quoting it", () => {
  const path = save("web.json", { web: { client_secret: "marker-secret" } });
  expect(() => readClientFile(path)).toThrow("Desktop app");
  expect(() => readClientFile(path)).not.toThrow("marker-secret");
});
