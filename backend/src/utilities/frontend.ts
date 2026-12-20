import type { Request } from "express";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import { getAutomationCollectionMetaData, getAutomationMetaData, getBestiaryMetaData, getCreatureMetaData, getPrismaClient, isDatabaseConnected } from "@/utilities/database";
import { routes } from "~/shared";
import { app, isProduction } from "./constants";
import { createDynamicHtmlCache } from "./dynamicHtmlCache";
import { createHealthHandler } from "./health";
import { log } from "./logger";

// Middleware needs to be imported before frontend stuff
import "@/utilities/middleware";

const frontendPath = path.resolve(process.env.frontendPath ?? "../build/frontend");
const defaultHtmlCacheTtlSeconds = 3600;

function getHtmlCacheTtlMs() {
	const value = process.env.FRONTEND_HTML_CACHE_TTL_SECONDS;
	if (value !== undefined) {
		const seconds = Number(value);
		if (value.trim() && seconds >= 0 && Number.isInteger(seconds) && Number.isSafeInteger(seconds * 1000))
			return seconds * 1000;
		log.log("warning", `Invalid FRONTEND_HTML_CACHE_TTL_SECONDS; using ${defaultHtmlCacheTtlSeconds} seconds.`);
	}
	return defaultHtmlCacheTtlSeconds * 1000;
}

interface ManifestChunk { file: string; css?: string[]; imports?: string[]; isEntry?: boolean }

function readBuildFile(filePath: string, production: boolean) {
	try {
		return fs.readFileSync(filePath, "utf-8");
	}
	catch (error) {
		const message = `Could not read frontend build file ${filePath}: ${error}`;
		if (production && (error as NodeJS.ErrnoException).code === "ENOENT")
			throw new Error(message, { cause: error });
		log.log("warning", message);
		return null;
	}
}

function parseManifest(source: string) {
	const manifest = JSON.parse(source) as Record<string, ManifestChunk>;
	const isFileList = (value: unknown) => Array.isArray(value) && value.every(file => typeof file === "string");
	if (!manifest || typeof manifest !== "object" || Array.isArray(manifest) || Object.values(manifest).some(chunk => (
		!chunk || typeof chunk.file !== "string"
		|| (chunk.css !== undefined && !isFileList(chunk.css))
		|| (chunk.imports !== undefined && !isFileList(chunk.imports))
		|| (chunk.isEntry !== undefined && typeof chunk.isEntry !== "boolean")
	))) {
		throw new Error("Invalid Vite manifest structure");
	}
	return manifest;
}

const collectChunks = (manifest: Record<string, ManifestChunk>, key: string, found = new Set<string>()) => {
	if (Object.hasOwn(manifest, key) && !found.has(key)) {
		found.add(key);
		for (const imported of manifest[key].imports ?? [])
			collectChunks(manifest, imported, found);
	}
	return found;
};

/**
 * Tags that start downloading the page's own files with the main script. Otherwise the browser only asks for them once
 * that script has run, a round trip later.
 */
const getPreloadTags = (manifest: Record<string, ManifestChunk>, routeFile: string, loaded: Set<string>) => {
	const chunks = [...collectChunks(manifest, `src/views/${routeFile}`)].filter(key => !loaded.has(key)).map(key => manifest[key]);
	return [
		...chunks.flatMap(chunk => chunk.css ?? []).map(file => `<link rel="preload" as="style" crossorigin href="/${file}">`),
		...chunks.map(chunk => `<link rel="modulepreload" crossorigin href="/${chunk.file}">`)
	];
};

function getDefaultMetadata(route: routes.Route) {
	return {
		title: route.name ? `${route.name} | Bestiary Builder` : "Bestiary Builder",
		description: route.meta.description,
		image: null as string | null,
	};
}

async function getPageMetadata(route: routes.Route, paramId: string) {
	let { title, description, image } = getDefaultMetadata(route);
	if (route.path.startsWith("/bestiary/view") || route.path.startsWith("/bestiary/edit")) {
		const bestiary = await getBestiaryMetaData(paramId);
		if (!bestiary)
			return null;
		if (bestiary.status === "private") {
			title = "Private bestiary | Bestiary Builder";
			description = "A bestiary that is unavailable to anyone but its editors.";
		}
		else {
			title = `${bestiary.name} | Bestiary Builder`;
			description = `${bestiary.creatureCount} creature${bestiary.creatureCount !== 1 ? "s" : ""} created by ${bestiary.owner.username}.\n${bestiary.description?.length > 0 ? bestiary.description : "No description set."}`;
			image = bestiary.image?.length > 0 ? bestiary.image : null;
		}
	}
	else if (route.path.startsWith("/creature/view") || route.path.startsWith("/creature/edit")) {
		const creature = await getCreatureMetaData(paramId);
		if (!creature)
			return null;
		if (creature.bestiary.status === "private") {
			title = "Private creature | Bestiary Builder";
			description = "A creature that is unavailable to anyone but its editors.";
		}
		else {
			title = `${creature.stats.description.name} | Bestiary Builder`;
			description = `From bestiary ${creature.bestiary.name} created by ${creature.bestiary.owner.username}.\n${creature.stats.description.description?.length > 0 ? creature.stats.description.description : "No description set."}`;
			image = creature.stats.description.image?.length > 0 ? creature.stats.description.image : null;
		}
	}
	else if (route.path.startsWith("/armory/view") || route.path.startsWith("/armory/edit")) {
		const armory = await getAutomationCollectionMetaData(paramId);
		if (!armory)
			return null;
		if (armory.status === "private") {
			title = "Private armory | Bestiary Builder";
			description = "An armory that is unavailable to anyone but its editors.";
		}
		else {
			title = `${armory.name} | Bestiary Builder`;
			description = `${armory.automationCount} automation${armory.automationCount !== 1 ? "s" : ""} created by ${armory.owner.username}.\n${armory.description?.length > 0 ? armory.description : "No description set."}`;
			image = armory.image?.length > 0 ? armory.image : null;
		}
	}
	else if (route.path.startsWith("/automation/view") || route.path.startsWith("/automation/edit")) {
		const automation = await getAutomationMetaData(paramId);
		if (!automation)
			return null;
		if (automation.collection.status === "private") {
			title = "Private creature | Bestiary Builder";
			description = "A creature that is unavailable to anyone but its editors.";
		}
		else {
			title = `${automation.name} | Bestiary Builder`;
			description = `From collection ${automation.collection.name} created by ${automation.collection.owner.username}.\n${automation.description?.length > 0 ? automation.description : "No description set."}`;
		}
	}
	else {
		return null;
	}
	return { title, description, image };
}

function renderHtml(template: string, route: routes.Route, preloads: string[], metadata = getDefaultMetadata(route)) {
	const title = metadata.title.replace(/"/g, "&quot;").trim();
	const description = metadata.description?.replace(/"/g, "&quot;").trim();
	const image = metadata.image;

	// Create metatags
	const metatags = [
		`<title>${title}</title>`,
		...routes.defaultMetaTags.map((tagInfo) => {
			const tagDef = { ...tagInfo };
			// Change content of tag:
			if (tagDef.name.includes("title") || tagDef.name.includes("name"))
				tagDef.content = title;

			if (tagDef.name.includes("description") && description)
				tagDef.content = description;

			if (tagDef.name.includes("image") && image)
				tagDef.content = image;
			else if (tagDef.name.includes("image") && route?.meta?.image)
				tagDef.content = route.meta.image;

			if (tagDef.name.includes("keywords") && route?.meta?.keywords)
				tagDef.content = route.meta.keywords;
			// Return new tag
			return `<meta ${tagDef.type}="${tagDef.name}" content="${tagDef.content}">`;
		})
	];
	return template.replace("<!-- meta tags -->", () => [...metatags, ...preloads].join("\n		"));
}

export function createFrontendRenderer(directory = frontendPath, production = isProduction) {
	const template = readBuildFile(path.join(directory, "index.html"), production);
	const manifestPath = path.join(directory, ".vite", "manifest.json");
	const manifestSource = readBuildFile(manifestPath, production);
	const preloads = new Map<string, string[]>();
	if (manifestSource !== null) {
		try {
			const manifest = parseManifest(manifestSource);
			const entry = Object.keys(manifest).find(key => manifest[key].isEntry);
			const loaded = entry ? collectChunks(manifest, entry) : new Set<string>();
			for (const file of new Set(routes.routes.map(route => route.file)))
				preloads.set(file, getPreloadTags(manifest, file, loaded));
		}
		catch (error) {
			preloads.clear();
			log.log("warning", `Could not use frontend manifest ${manifestPath}: ${error}`);
		}
	}

	const staticHtml = new Map<string, string>();
	if (template !== null) {
		for (const route of routes.routes.filter(r => !r.meta.dynamic)) {
			staticHtml.set(route.path, renderHtml(template, route, preloads.get(route.file) ?? []));
		}
	}

	const dynamicHtml = createDynamicHtmlCache(getHtmlCacheTtlMs());
	return async (route: routes.Route, req: Request) => {
		if (template === null)
			return null;
		const cachedStatic = staticHtml.get(route.path);
		if (cachedStatic !== undefined)
			return cachedStatic;

		const tags = preloads.get(route.file) ?? [];
		const id = req.params.id;
		if (!route.meta.dynamic || !id)
			return renderHtml(template, route, tags);

		return dynamicHtml(JSON.stringify([route.path, id]), async () => {
			const metadata = await getPageMetadata(route, id);
			return { html: renderHtml(template, route, tags, metadata ?? undefined), cacheable: metadata !== null };
		});
	};
}

// Readiness must bypass static files and the general database-error middleware.
app.get("/api/health", createHealthHandler(() => getPrismaClient().$queryRaw`SELECT 1`));

// Static frontend files (before any middleware)
log.info(`Reading frontend files from: "${frontendPath}"`);
app.use("/assets", express.static(path.join(frontendPath, "assets"), { immutable: true, maxAge: "1y", index: false }));
app.use("/assets", (req, res) => res.sendStatus(404));
// Let the frontend renderer serve the home page instead of the raw index.
app.use("/", express.static(frontendPath, { index: false }));

// Show error when no database is connected
app.use(async (req, res, next) => {
	if (req.url.startsWith("/server-error")) {
		res.status(500);
		return next();
	}
	if (isDatabaseConnected())
		return next();
	// API error
	if (req.url.startsWith("/api"))
		return res.status(500).json({ error: "Server having issues" });

	// Frontend error
	return res.redirect("/server-error");
});
