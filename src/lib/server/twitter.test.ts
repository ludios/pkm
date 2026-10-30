// Model-output: Claude Opus 5.5

import { describe, expect, it } from "vitest";
import { parse_archive_js, tweet_body, tweet_time, type Tweet } from "./twitter.ts";

/** @returns a tweet with `fields` and the archive's required ones */
function tweet(fields: Partial<Tweet>): Tweet {
	return { id_str: "1", created_at: "Sat May 13 21:29:46 +0000 2023", full_text: "", entities: {}, ...fields };
}

describe("parse_archive_js", () => {
	it("reads the array which an archive's data file assigns", () => {
		expect(parse_archive_js(`window.YTD.tweets.part0 = [ { "tweet": { "id_str": "5" } } ]`)).toEqual([{ tweet: { id_str: "5" } }]);
	});
});

describe("tweet_time", () => {
	it("reads Twitter's created_at", () => {
		expect(tweet_time(tweet({})).toISOString()).toBe("2023-05-13T21:29:46.000Z");
	});
});

describe("tweet_body", () => {
	it("expands t.co links and decodes the entities Twitter escapes", () => {
		const t = tweet({
			full_text: "a &lt;b&gt; &amp;lt; https://t.co/abc",
			entities:  { urls: [{ url: "https://t.co/abc", expanded_url: "https://example.com/x" }] },
		});
		expect(tweet_body(t, false)).toBe("a <b> &lt; https://example.com/x");
	});

	it("puts each photo's image, or a video's page, on a line of its own", () => {
		const t = tweet({
			full_text: "look https://t.co/m",
			extended_entities: {
				media: [
					{ url: "https://t.co/m", type: "photo", media_url_https: "https://pbs.twimg.com/media/A.jpg", expanded_url: "https://x.com/a/status/1/photo/1" },
					{ url: "https://t.co/m", type: "video", media_url_https: "https://pbs.twimg.com/thumb.jpg", expanded_url: "https://x.com/a/status/1/video/2" },
				],
			},
		});
		expect(tweet_body(t, false)).toBe("look\nhttps://pbs.twimg.com/media/A.jpg\nhttps://x.com/a/status/1/video/2");
	});

	it("starts a reply to a tweet which isn't a note with that tweet's URL", () => {
		const t = tweet({ full_text: "@someone yes", in_reply_to_status_id_str: "99", in_reply_to_screen_name: "someone" });
		expect(tweet_body(t, false)).toBe("https://x.com/someone/status/99\n@someone yes");
		expect(tweet_body(t, true)).toBe("@someone yes");
	});
});
