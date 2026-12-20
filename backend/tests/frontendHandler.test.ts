import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, expect, it } from "vitest";
import { createFrontendHandler } from "../src/utilities/frontendHandler";

let server: Server | undefined;

afterEach(async () => {
	if (server) {
		await new Promise<void>((resolve, reject) => {
			server!.close(error => error ? reject(error) : resolve());
			server!.closeAllConnections();
		});
		server = undefined;
	}
});

async function serveFrontend(dynamic: boolean, status = 200, cacheControl?: string) {
	const app = express();
	const route = { path: "/", name: "Test", file: "Test.vue", meta: { navbar: false, loggedIn: false, dynamic } };
	app.get(route.path, (_req, res, next) => {
		res.status(status);
		next();
	}, createFrontendHandler(route, async () => "<html>Test</html>", cacheControl));
	await new Promise<void>((resolve) => {
		server = app.listen(0, "127.0.0.1", resolve);
	});
	return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/`;
}

it("allows static frontend HTML to be stored and revalidated", async () => {
	const url = await serveFrontend(false);
	const response = await fetch(url);
	const etag = response.headers.get("ETag");
	expect(response.status).toBe(200);
	expect(response.headers.get("Cache-Control")).toBe("public, no-cache");
	expect(etag).toBeTruthy();
	await response.text();

	// Fetch otherwise adds a request Cache-Control: no-cache to manual conditional requests.
	const revalidated = await fetch(url, { cache: "force-cache", headers: { "If-None-Match": etag! } });
	expect(revalidated.status).toBe(304);
	expect(revalidated.headers.get("Cache-Control")).toBe("public, no-cache");
});

it("allows dynamic frontend HTML to be stored only by private caches", async () => {
	const response = await fetch(await serveFrontend(true));
	expect(response.status).toBe(200);
	expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
	await response.text();
});

it("does not allow storing frontend errors", async () => {
	const response = await fetch(await serveFrontend(false, 500));
	expect(response.status).toBe(500);
	expect(response.headers.get("Cache-Control")).toBe("no-store");
	await response.text();
});

it("does not allow storing the frontend fallback shell", async () => {
	const response = await fetch(await serveFrontend(false, 200, "no-store"));
	expect(response.status).toBe(200);
	expect(response.headers.get("Cache-Control")).toBe("no-store");
	await response.text();
});
