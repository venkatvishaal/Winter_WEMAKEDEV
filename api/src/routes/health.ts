import { json, type Reply } from "../lib/http.ts";

// GET /health
export const health = async (): Promise<Reply> => json(200, { ok: true, version: process.env.GIT_SHA ?? "unknown" });
