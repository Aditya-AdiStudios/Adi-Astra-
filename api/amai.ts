import { createAmaiRoutes } from "../src/server/amai/amaiRoutes.ts";
import { initializeAuteRegistry } from "../src/server/aute/index.ts";
import { createAutomationRoutes } from "../src/server/automation/automationRoutes.ts";
import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { getAuthAdmin } from "../src/server/core/firebaseAdmin.ts";
import { createMemoryRoutes } from "../src/server/memory/memoryRoutes.ts";

export default createVercelApiHandler((app) => {
  initializeAuteRegistry();
  const resolvedAuthAdmin = getAuthAdmin();
  app.use(createAmaiRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createAutomationRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createMemoryRoutes({ authAdmin: resolvedAuthAdmin }));
});
