// Model-output: Claude Opus 5.5

// Serves the built benchmark pages on localhost, to run by hand in any
// browser. It needs only Node 22.18 or later, which runs TypeScript, so dist/
// and src/ can be copied to a machine which lacks this package's dependencies.
//
// Usage: node src/serve.ts [port, default 8000]

import { Site } from "./site.ts";

const port = Number(process.argv[2] ?? 8000);
if (!Number.isInteger(port)) {
	throw new Error(`the port must be an integer, not ${process.argv[2]}`);
}
const origin = await new Site().listen({ port, brotli: false });
console.log(`Serving dist/ at ${origin}, for example:`);
for (const page of ["/?db=idb://pkm", "/?db=opfs-ahp://pkm", "/opfs.html?files=100"]) {
	console.log(`\t${origin}${page}`);
}
