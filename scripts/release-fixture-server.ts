/**
 * Serves a directory the way GitHub serves a release, for the install and
 * update checks (#497): `/releases/latest` redirects to `/releases/tag/<tag>`,
 * and `/releases/download/<tag>/<file>` (or `/releases/latest/download/<file>`)
 * serves `<dir>/<file>`. Prints the base URL, then serves until killed.
 *
 *   bun scripts/release-fixture-server.ts <dir> <tag>
 */
import { existsSync } from "fs";
import path from "path";

const [dir, tag] = process.argv.slice(2);
if (!dir || !tag) {
  console.error("usage: release-fixture-server.ts <dir> <tag>");
  process.exit(2);
}

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(req): Response {
    const p = new URL(req.url).pathname;
    if (p === "/releases/latest") {
      return new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${server.port}/releases/tag/${tag}` } });
    }
    const m = /^\/releases\/(?:download\/([^/]+)|latest\/download)\/([^/]+)$/.exec(p);
    const file = m && (m[1] === undefined || m[1] === tag) ? path.join(dir, m[2]!) : null;
    return file && existsSync(file) ? new Response(Bun.file(file)) : new Response("Not Found", { status: 404 });
  },
});

console.log(`http://127.0.0.1:${server.port}/releases`);
