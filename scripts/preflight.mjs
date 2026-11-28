// Lists only missing/invalid setting NAMES. Reads process.env (and .env.local if present). Never prints values.
import { existsSync, readFileSync } from "node:fs";
if (existsSync(".env.local")) for (const l of readFileSync(".env.local", "utf8").split("\n")) {
  const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const checks = {
  SUPABASE_URL: (v) => /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(v), SUPABASE_SECRET_KEY: (v) => v.length > 20,
  RESEND_API_KEY: (v) => v.startsWith("re_"), RESEND_WEBHOOK_SECRET: (v) => v.startsWith("whsec_"),
  RESEND_FROM_EMAIL: (v) => /@/.test(v), RESEND_INBOUND_DOMAIN: (v) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(v),
  GEMINI_API_KEY: (v) => v.length > 20, APP_BASE_URL: (v) => /^https?:\/\//.test(v),
};
const bad = Object.entries(checks).filter(([k, ok]) => !process.env[k] || !ok(process.env[k])).map(([k]) => k);
console.log(bad.length ? `Missing or invalid: ${bad.join(", ")}` : "All settings present.");
process.exit(bad.length ? 1 : 0);
