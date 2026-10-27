// Model-output: Claude Opus 5.5

// Only Node's own modules, so that serve.ts runs without this package's dependencies

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import zlib from "node:zlib";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));

const content_types: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript",
	".wasm": "application/wasm",
	".data": "application/octet-stream",
	".gz": "application/gzip",
};

/** A response the server sent */
export type Sent = { path: string; raw_bytes: number; sent_bytes: number };

/**
 * Serves dist/ as a static host would: Vite's content-hashed assets cached
 * for a year, and, if asked, precompressed with brotli unless already
 * compressed.
 */
export class Site {
	readonly server = http.createServer((request, response) => this.respond(request, response));
	/** Responses since the last `take_sent` */
	private sent: Sent[] = [];
	/** Whether to compress what isn't already compressed */
	private readonly compress: boolean;
	/** The brotli-compressed contents of each file in dist/ which isn't already compressed */
	private brotli = new Map<string, Buffer>();

	/** @param options.brotli whether to compress files, as a real host would; that takes a while */
	constructor(options: { brotli: boolean }) {
		this.compress = options.brotli;
	}

	/**
	 * @param port where to listen on localhost, or 0 for any free port
	 * @returns the origin to load the site from, once every file is compressed
	 */
	async listen(port = 0): Promise<string> {
		if (!fs.existsSync(path.join(dist, "index.html"))) {
			throw new Error(`there's no ${dist}index.html; build web/ first`);
		}
		if (this.compress) {
			const brotli = promisify(zlib.brotliCompress);
			const files = (fs.readdirSync(dist, { recursive: true }) as string[])
				.map((relative) => path.join(dist, relative))
				.filter((file) => path.extname(file) !== ".gz" && fs.statSync(file).isFile());
			await Promise.all(files.map(async (file) => {
				const compressed = await brotli(fs.readFileSync(file), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
				this.brotli.set(file, compressed);
			}));
		}

		await new Promise<void>((resolve) => this.server.listen(port, "127.0.0.1", resolve));
		return `http://localhost:${(this.server.address() as AddressInfo).port}`;
	}

	/** @returns the responses since the last call */
	take_sent(): Sent[] {
		const sent = this.sent;
		this.sent = [];
		return sent;
	}

	private respond(request: http.IncomingMessage, response: http.ServerResponse): void {
		const url_path = new URL(request.url!, "http://localhost").pathname;
		const relative = url_path === "/" ? "index.html" : decodeURIComponent(url_path.slice(1));
		const file = path.join(dist, relative);
		if (!file.startsWith(dist) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
			response.writeHead(404).end();
			return;
		}

		const ext = path.extname(file);
		const raw = fs.readFileSync(file);
		let body: Buffer = raw;
		response.setHeader("Content-Type", content_types[ext] ?? "application/octet-stream");
		response.setHeader("Cache-Control", relative === "index.html" ? "no-cache" : "public, max-age=31536000, immutable");
		response.setHeader("Vary", "Accept-Encoding");
		const compressed = this.brotli.get(file);
		if (compressed && /\bbr\b/.test(request.headers["accept-encoding"] ?? "")) {
			body = compressed;
			response.setHeader("Content-Encoding", "br");
		}
		response.setHeader("Content-Length", body.length);
		response.end(body);
		this.sent.push({ path: relative, raw_bytes: raw.length, sent_bytes: body.length });
	}
}
