import type { Request } from "express";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { routes } from "~/shared";
import { createFrontendRenderer } from "../src/utilities/frontend";

const { getBestiaryMetaData, getCreatureMetaData, logMessage } = vi.hoisted(() => ({
	getBestiaryMetaData: vi.fn(),
	getCreatureMetaData: vi.fn(),
	logMessage: vi.fn(),
}));
vi.mock("@/utilities/database", () => ({ getBestiaryMetaData, getCreatureMetaData }));
vi.mock("@/utilities/middleware", () => ({}));
vi.mock("../src/utilities/logger", () => ({ log: { info: vi.fn(), log: logMessage } }));

const home = routes.routes.find(route => route.path === "/")!;
const bestiary = routes.routes.find(route => route.path === "/bestiary/view/:id")!;
const bestiaryEdit = routes.routes.find(route => route.path === "/bestiary/edit/:id")!;
const featureEdit = routes.routes.find(route => route.path === "/creature/edit/:id/:type/:aid")!;
const request = (id?: string) => ({ params: { id } }) as unknown as Request;
const bestiaryMetadata = { name: "Original bestiary", status: "public", creatureCount: 1, owner: { username: "tester" } };

let directory: string;
let manifestPath: string;

beforeEach(() => {
	directory = mkdtempSync(path.join(tmpdir(), "bestiary-frontend-"));
	mkdirSync(path.join(directory, ".vite"));
	manifestPath = path.join(directory, ".vite", "manifest.json");
	getBestiaryMetaData.mockReset().mockResolvedValue(null);
	getCreatureMetaData.mockReset().mockResolvedValue(null);
	logMessage.mockClear();
	vi.stubEnv("FRONTEND_HTML_CACHE_TTL_SECONDS", undefined);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	rmSync(directory, { recursive: true, force: true });
});

function writeBuild(marker = "original") {
	writeFileSync(path.join(directory, "index.html"), `<html><!-- meta tags -->${marker}</html>`);
	writeFileSync(manifestPath, JSON.stringify({
		"index.html": { file: "assets/main.js", isEntry: true, imports: ["shared"] },
		"shared": { file: "assets/shared.js" },
		[`src/views/${home.file}`]: { file: `assets/home-${marker}.js`, css: ["assets/home.css"], imports: ["shared"] },
		[`src/views/${bestiary.file}`]: { file: `assets/bestiary-${marker}.js` },
	}));
}

it("loads the template and preloads once, and pre-renders the static routes", async () => {
	writeBuild();
	const render = createFrontendRenderer(directory, true);
	writeBuild("rebuilt");

	const html = await render(home, request());
	expect(html).toContain("<title>Bestiary Builder</title>");
	expect(html).toContain("/assets/home-original.js");
	expect(html).toContain("/assets/home.css");
	expect(html).not.toContain("/assets/shared.js");
	expect(html).not.toContain("rebuilt");
	expect(getBestiaryMetaData).not.toHaveBeenCalled();

	const dynamic = await render(bestiary, request("one"));
	expect(dynamic).toContain("/assets/bestiary-original.js");
	expect(dynamic).not.toContain("rebuilt");
	expect(getBestiaryMetaData).toHaveBeenCalledWith("one");
	expect(await createFrontendRenderer(directory, true)(home, request())).toContain("/assets/home-rebuilt.js");
});

it("fails startup when the template is missing in production", () => {
	expect(() => createFrontendRenderer(directory, true)).toThrow("index.html");
});

it("fails startup when the manifest is missing in production", () => {
	writeBuild();
	rmSync(manifestPath);
	expect(() => createFrontendRenderer(directory, true)).toThrow("manifest.json");
});

it("warns and serves without preload tags when the manifest is malformed", async () => {
	writeBuild();
	writeFileSync(manifestPath, "null");
	const html = await createFrontendRenderer(directory, true)(home, request());
	expect(logMessage).toHaveBeenCalledWith("warning", expect.stringContaining(manifestPath));
	expect(html).toContain("<title>Bestiary Builder</title>");
	expect(html).not.toContain("modulepreload");
});

it("allows development startup without a build and requires a restart to pick it up", async () => {
	const render = createFrontendRenderer(directory, false);
	expect(logMessage).toHaveBeenCalledWith("warning", expect.stringContaining("index.html"));
	expect(logMessage).toHaveBeenCalledWith("warning", expect.stringContaining(manifestPath));
	writeBuild();
	expect(await render(home, request())).toBeNull();
	expect(await render(bestiary, request("one"))).toBeNull();
	expect(getBestiaryMetaData).not.toHaveBeenCalled();
});

it("renders in development without the manifest", async () => {
	writeBuild();
	rmSync(manifestPath);
	const html = await createFrontendRenderer(directory, false)(home, request());
	expect(logMessage).toHaveBeenCalledWith("warning", expect.stringContaining(manifestPath));
	expect(html).toContain("<title>Bestiary Builder</title>");
	expect(html).not.toContain("modulepreload");
});

it("keeps dynamic HTML for one hour from generation, even when it is hit or the entity becomes private", async () => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(0);
	writeBuild();
	const render = createFrontendRenderer(directory, true);
	getBestiaryMetaData.mockResolvedValueOnce(bestiaryMetadata).mockResolvedValue({ ...bestiaryMetadata, status: "private" });

	const generated = await render(bestiary, request("one"));
	expect(generated).toContain("<title>Original bestiary | Bestiary Builder</title>");
	vi.setSystemTime(3599999);
	expect(await render(bestiary, request("one"))).toBe(generated);
	expect(getBestiaryMetaData).toHaveBeenCalledTimes(1);

	vi.setSystemTime(3600000);
	expect(await render(bestiary, request("one"))).toContain("<title>Private bestiary | Bestiary Builder</title>");
	expect(getBestiaryMetaData).toHaveBeenCalledTimes(2);
});

it("keys dynamic renders by route and entity ID, not query or feature parameters", async () => {
	writeBuild();
	const render = createFrontendRenderer(directory, true);
	getBestiaryMetaData.mockResolvedValue(bestiaryMetadata);
	getCreatureMetaData.mockResolvedValue({ bestiary: bestiaryMetadata, stats: { description: { name: "Test creature" } } });

	await render(bestiary, request("one"));
	await render(bestiary, request("two"));
	await render(bestiaryEdit, request("one"));
	expect(getBestiaryMetaData).toHaveBeenCalledTimes(3);

	const featureRequest = { params: { id: "one", type: "action", aid: "1" }, query: { source: "preview" } } as unknown as Request;
	const otherFeature = { params: { id: "one", type: "trait", aid: "2" }, query: { source: "other" } } as unknown as Request;
	const html = await render(featureEdit, featureRequest);
	expect(html).toContain("<title>Test creature | Bestiary Builder</title>");
	expect(await render(featureEdit, otherFeature)).toBe(html);
	expect(getCreatureMetaData).toHaveBeenCalledTimes(1);
});

it("deduplicates concurrent dynamic renders", async () => {
	writeBuild();
	const render = createFrontendRenderer(directory, true);
	getBestiaryMetaData.mockResolvedValue(bestiaryMetadata);
	const [first, second] = await Promise.all([render(bestiary, request("one")), render(bestiary, request("one"))]);
	expect(first).toContain("<title>Original bestiary | Bestiary Builder</title>");
	expect(second).toBe(first);
	expect(getBestiaryMetaData).toHaveBeenCalledTimes(1);
});

it("does not cache generic HTML when the database lookup returns no metadata", async () => {
	writeBuild();
	const render = createFrontendRenderer(directory, true);
	getBestiaryMetaData.mockResolvedValueOnce(null).mockResolvedValue(bestiaryMetadata);
	expect(await render(bestiary, request("one"))).toContain("<title>View Bestiary | Bestiary Builder</title>");
	expect(await render(bestiary, request("one"))).toContain("<title>Original bestiary | Bestiary Builder</title>");
	expect(getBestiaryMetaData).toHaveBeenCalledTimes(2);
});

it("lets deployments disable storage of dynamic renders", async () => {
	vi.stubEnv("FRONTEND_HTML_CACHE_TTL_SECONDS", "0");
	writeBuild();
	const render = createFrontendRenderer(directory, true);
	getBestiaryMetaData.mockResolvedValue(bestiaryMetadata);
	await render(bestiary, request("one"));
	await render(bestiary, request("one"));
	expect(getBestiaryMetaData).toHaveBeenCalledTimes(2);
});
