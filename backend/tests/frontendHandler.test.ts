import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { get } from "node:http";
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

async function serveFrontend(dynamic: boolean, status = 200, cacheControl?: string, html: string | null = "<html>Test</html>") {
	const app = express();
	const route = { path: "/", name: "Test", file: "Test.vue", meta: { navbar: false, loggedIn: false, dynamic } };
	app.get(route.path, (_req, res, next) => {
		res.status(status);
		next();
	}, createFrontendHandler(route, async () => html, cacheControl));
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

	// Use a raw request so Fetch doesn't add request Cache-Control: no-cache.
	const revalidated = await new Promise<{ status?: number; cacheControl?: string }>((resolve, reject) => {
		get(url, { headers: { "If-None-Match": etag! } }, (response) => {
			response.resume();
			resolve({ status: response.statusCode, cacheControl: response.headers["cache-control"] });
		}).on("error", reject);
	});
	expect(revalidated.status).toBe(304);
	expect(revalidated.cacheControl).toBe("public, no-cache");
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

it("returns an uncacheable 503 when the frontend template is unavailable", async () => {
	const response = await fetch(await serveFrontend(false, 200, undefined, null));
	expect(response.status).toBe(503);
	expect(response.headers.get("Cache-Control")).toBe("no-store");
	expect(await response.text()).toBe("Frontend build is unavailable.");
});
