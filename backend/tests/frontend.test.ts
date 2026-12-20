import type { Request } from "express";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { routes } from "~/shared";
import { createFrontendRenderer } from "../src/utilities/frontend";

const { getBestiaryMetaData, logMessage } = vi.hoisted(() => ({
	getBestiaryMetaData: vi.fn(),
	logMessage: vi.fn(),
}));
vi.mock("@/utilities/database", () => ({ getBestiaryMetaData }));
vi.mock("@/utilities/middleware", () => ({}));
vi.mock("../src/utilities/logger", () => ({ log: { info: vi.fn(), log: logMessage } }));

const home = routes.routes.find(route => route.path === "/")!;
const bestiary = routes.routes.find(route => route.path === "/bestiary/view/:id")!;
const request = (id?: string) => ({ params: { id } }) as unknown as Request;

let directory: string;
let manifestPath: string;

beforeEach(() => {
	directory = mkdtempSync(path.join(tmpdir(), "bestiary-frontend-"));
	mkdirSync(path.join(directory, ".vite"));
	manifestPath = path.join(directory, ".vite", "manifest.json");
	getBestiaryMetaData.mockReset().mockResolvedValue(null);
	logMessage.mockClear();
});

afterEach(() => {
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
