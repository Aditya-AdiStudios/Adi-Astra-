#!/usr/bin/env node
/**
 * Minimal production smoke test (Node 22 built-ins only, zero external dependencies).
 * Usage: npm run smoke (defaults to http://127.0.0.1:3000, override with SMOKE_BASE_URL or argv[2])
 */

const baseUrl = String(process.argv[2] || process.env.SMOKE_BASE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");

let failed = 0;

function pass(name, detail = "") {
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
}

function fail(name, detail = "") {
  failed++;
  console.error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

async function run() {
  // 1. GET /api/health -> assert 200
  try {
    const res = await fetch(`${baseUrl}/api/health`, {
      method: "GET",
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    if (res.status !== 200) {
      fail("GET /api/health", `expected HTTP 200, got ${res.status}: ${text.slice(0, 200)}`);
    } else if (!json || typeof json !== "object") {
      fail("GET /api/health", "response is not valid JSON");
    } else {
      pass("GET /api/health", `HTTP ${res.status} (status=${json.status || "ok"})`);
    }
  } catch (err) {
    fail("GET /api/health", err?.message || String(err));
  }

  // 2. POST /api/gemini/generate -> assert 200 JSON with text
  try {
    const res = await fetch(`${baseUrl}/api/gemini/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "ok" }),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    if (res.status !== 200) {
      fail("POST /api/gemini/generate", `expected HTTP 200, got ${res.status}: ${text.slice(0, 240)}`);
    } else if (!json || typeof json !== "object" || typeof json.text !== "string") {
      fail("POST /api/gemini/generate", `expected JSON body with text field, got: ${text.slice(0, 240)}`);
    } else {
      pass("POST /api/gemini/generate", `HTTP ${res.status} (model=${json.model || "unknown"})`);
    }
  } catch (err) {
    fail("POST /api/gemini/generate", err?.message || String(err));
  }

  if (failed > 0) {
    console.error(`\nSmoke suite finished with ${failed} failure(s).`);
    process.exit(1);
  }
  console.log("\nAll smoke checks passed.");
}

run();
