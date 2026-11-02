// Model-output: Claude Opus 5.5

import { link_origin, origins_for } from "#lib/server/app.ts";
import type { LayoutServerLoad } from "./$types";

export const load: LayoutServerLoad = ({ locals, url }) => ({
	username:    locals.session?.username ?? null,
	origins:     origins_for(url),
	link_origin: link_origin(url),
});
