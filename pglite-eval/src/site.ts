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
 * Serves dist/ as a static host would: pages revalidated on every visit,
 * Vite's assets, whose names have a hash of their contents, cached for a
 * year, and, if asked, files precompressed with brotli unless already
 * compressed.
 */
export class Site {
	readonly server = http.createServer((request, response) => this.respond(request, response));
	/** Responses since the last `take_sent` */
	private sent: Sent[] = [];
	/** The brotli-compressed contents of each file in dist/ which isn't already compressed, if `listen` made them */
	private brotli = new Map<string, Buffer>();

	/**
	 * @param options.port   where to listen on localhost, or 0 for any free port
	 * @param options.brotli whether to compress the files first, as a real host
	 *                       would; that takes a while
	 * @returns the origin to load the site from
	 */
	async listen({ port, brotli }: { port: number; brotli: boolean }): Promise<string> {
		if (!fs.existsSync(path.join(dist, "index.html"))) {
			throw new Error(`there's no ${dist}index.html; build web/ first`);
		}
		if (brotli) {
			const compress = promisify(zlib.brotliCompress);
			const files = (fs.readdirSync(dist, { recursive: true }) as string[])
				.map((relative) => path.join(dist, relative))
				.filter((file) => path.extname(file) !== ".gz" && fs.statSync(file).isFile());
			await Promise.all(files.map(async (file) => {
				const compressed = await compress(fs.readFileSync(file), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
				this.brotli.set(file, compressed);
			}));
		}

		await new Promise<void>((resolve, reject) => {
			// Such as EADDRINUSE, which would otherwise be an unhandled 'error' event
			this.server.once("error", reject);
			this.server.listen(port, "127.0.0.1", () => {
				this.server.off("error", reject);
				resolve();
			});
		});
		return `http://localhost:${(this.server.address() as AddressInfo).port}`;
	}

	/** @returns the responses since the last call */
	take_sent(): Sent[] {
		const sent = this.sent;
		this.sent = [];
		return sent;
	}

	/** Answer a request without throwing, so that a malformed one can't stop the server */
	private respond(request: http.IncomingMessage, response: http.ServerResponse): void {
		try {
			this.send_file(request, response);
		} catch (error) {
			console.warn(`couldn't answer a request for ${request.url}: ${error}`);
			if (!response.headersSent) {
				response.writeHead(400);
			}
			response.end();
		}
	}

	private send_file(request: http.IncomingMessage, response: http.ServerResponse): void {
		const url_path = new URL(request.url!, "http://localhost").pathname;
		const relative = url_path === "/" ? "index.html" : decodeURIComponent(url_path.slice(1));
		const file = path.join(dist, relative);
		const stat = file.startsWith(dist) ? fs.statSync(file, { throwIfNoEntry: false }) : undefined;
		if (!stat?.isFile()) {
			response.writeHead(404).end();
			return;
		}

		const compressed = this.brotli.get(file);
		const use_brotli = compressed !== undefined && /\bbr\b/.test(request.headers["accept-encoding"] ?? "");
		const body = use_brotli ? compressed : fs.readFileSync(file);
		response.setHeader("Content-Type", content_types[path.extname(file)] ?? "application/octet-stream");
		response.setHeader("Cache-Control", relative.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache");
		response.setHeader("Vary", "Accept-Encoding");
		if (use_brotli) {
			response.setHeader("Content-Encoding", "br");
		}
		response.setHeader("Content-Length", body.length);
		response.end(body);
		this.sent.push({ path: relative, raw_bytes: stat.size, sent_bytes: body.length });
	}
}
