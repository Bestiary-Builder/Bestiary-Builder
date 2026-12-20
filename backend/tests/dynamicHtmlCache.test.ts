import { expect, it, vi } from "vitest";
import { createDynamicHtmlCache } from "../src/utilities/dynamicHtmlCache";

vi.mock("../src/utilities/logger", () => ({ log: { info: vi.fn() } }));

it("evicts the least recently used render at the entry limit", async () => {
	const get = createDynamicHtmlCache(60000, 2);
	const render = vi.fn().mockResolvedValue({ html: "page", cacheable: true });
	await get("a", render);
	await get("b", render);
	await get("a", render);
	await get("c", render);
	await get("a", render);
	expect(render).toHaveBeenCalledTimes(3);
	await get("b", render);
	expect(render).toHaveBeenCalledTimes(4);
});

it("keeps the stored text within the byte limit and skips oversized pages", async () => {
	const get = createDynamicHtmlCache(60000, 10, 10);
	const small = vi.fn().mockResolvedValue({ html: "12345", cacheable: true });
	const oversized = vi.fn().mockResolvedValue({ html: "1234567890", cacheable: true });
	await get("a", small);
	await get("b", small);
	await get("b", small);
	expect(small).toHaveBeenCalledTimes(2);
	await get("a", small);
	expect(small).toHaveBeenCalledTimes(3);

	expect(await get("x", oversized)).toBe("1234567890");
	await get("x", oversized);
	expect(oversized).toHaveBeenCalledTimes(2);
	await get("a", small);
	expect(small).toHaveBeenCalledTimes(3);
});

it("retries a render after it rejects", async () => {
	const get = createDynamicHtmlCache(60000);
	const render = vi.fn().mockRejectedValueOnce(new Error("render failed")).mockResolvedValue({ html: "page", cacheable: true });
	await expect(get("a", render)).rejects.toThrow("render failed");
	expect(await get("a", render)).toBe("page");
	expect(render).toHaveBeenCalledTimes(2);
});
