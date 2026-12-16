import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";
import staticHosting from "@convex-dev/static-hosting/convex.config";
import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  httpPrefix: "/api",
  env: { FIRECRAWL_API_KEY: v.optional(v.string()) },
});
app.use(rateLimiter);
app.use(staticHosting, { httpPrefix: "/" });

export default app;
