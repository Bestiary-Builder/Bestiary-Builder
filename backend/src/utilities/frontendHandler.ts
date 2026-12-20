import type { Request, RequestHandler } from "express";
import type { routes } from "~/shared";

export function createFrontendHandler(
	route: routes.Route,
	getHtml: (route: routes.Route, req: Request) => Promise<string | null>,
	cacheControl = route.meta.dynamic ? "private, no-cache" : "public, no-cache",
): RequestHandler {
	return async (req, res) => {
		res.setHeader("Cache-Control", "no-store");
		const html = await getHtml(route, req);
		if (html === null)
			return res.status(503).type("text").send("Frontend build is unavailable.");
		if (res.statusCode === 200)
			res.setHeader("Cache-Control", cacheControl);
		return res.send(html);
	};
}
