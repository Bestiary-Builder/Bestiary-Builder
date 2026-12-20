import type { Request, Response } from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { app } from "@/utilities/constants";
import "../src/logic/main/search";
import "../src/logic/main/user";

const { getGlobalStats, getUser, statsRequest } = vi.hoisted(() => ({
	getGlobalStats: vi.fn(),
	getUser: vi.fn(),
	statsRequest: vi.fn(),
}));

vi.mock("@/utilities/constants", async () => {
	const { default: express } = await import("express");
	const app = express();
	app.use("/api/stats", (_req, _res, next) => {
		statsRequest();
		next();
	});
	return { app };
});
vi.mock("@/utilities/database", () => ({ getGlobalStats, getUser }));
vi.mock("@/utilities/logger", () => ({ log: { info: vi.fn() } }));
vi.mock("../src/logic/main/login", () => ({
	requireUser: (req: Request, _res: Response, next: () => void) => {
		Object.assign(req, { user: { id: "signed-in", email: "private@example.com" } });
		next();
	},
}));

let server: Server;
let baseUrl: string;

beforeAll(async () => {
	await new Promise<void>((resolve) => {
		server = app.listen(0, "127.0.0.1", resolve);
	});
	baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
	await new Promise<void>((resolve, reject) => {
		server.close(error => error ? reject(error) : resolve());
		server.closeAllConnections();
	});
});

it("caches successful stats for five minutes and deduplicates refreshes without caching errors", async () => {
	const now = vi.spyOn(Date, "now").mockReturnValue(0);
	const url = `${baseUrl}/api/stats`;
	getGlobalStats.mockResolvedValueOnce(null);
	const failure = await fetch(url);
	expect(failure.status).toBe(500);
	expect(failure.headers.get("Cache-Control")).toBe("no-store");
	await failure.json();

	const stats = { creatures: 3, bestiaries: 2, users: 1 };
	let finishRefresh!: (value: typeof stats) => void;
	const refresh = new Promise<typeof stats>((resolve) => {
		finishRefresh = resolve;
	});
	getGlobalStats.mockReturnValueOnce(refresh).mockResolvedValue({ ...stats, creatures: 4 });
	const responses = Promise.all([fetch(url), fetch(url)]);
	try {
		await vi.waitFor(() => expect(statsRequest).toHaveBeenCalledTimes(3));
		expect(getGlobalStats).toHaveBeenCalledTimes(2);
	}
	finally {
		finishRefresh(stats);
	}
	for (const response of await responses) {
		expect(response.headers.get("Cache-Control")).toBe("public, max-age=60");
		expect(await response.json()).toEqual(stats);
	}

	now.mockReturnValue(299999);
	expect(await fetch(url).then(response => response.json())).toEqual(stats);
	expect(getGlobalStats).toHaveBeenCalledTimes(2);
	now.mockReturnValue(300000);
	expect(await fetch(url).then(response => response.json())).toEqual({ ...stats, creatures: 4 });
	expect(getGlobalStats).toHaveBeenCalledTimes(3);
});

it("sets a two-minute private cache policy only on successful public profiles", async () => {
	getUser.mockResolvedValueOnce({ id: "profile", username: "Tester", email: "private@example.com" }).mockResolvedValueOnce(null);
	const profile = await fetch(`${baseUrl}/api/user/profile`);
	expect(profile.headers.get("Cache-Control")).toBe("private, max-age=120");
	expect(await profile.json()).toEqual({ id: "profile", username: "Tester" });

	const missing = await fetch(`${baseUrl}/api/user/missing`);
	expect(missing.status).toBe(404);
	expect(missing.headers.get("Cache-Control")).toBe("no-store");
	await missing.json();

	const signedIn = await fetch(`${baseUrl}/api/user`);
	expect(signedIn.headers.get("Cache-Control")).toBeNull();
	expect(await signedIn.json()).toMatchObject({ id: "signed-in" });
});
