import { createAmaiRoutes } from "../src/server/amai/amaiRoutes.js";
import { initializeAuteRegistry } from "../src/server/aute/index.js";
import { createAutomationRoutes } from "../src/server/automation/automationRoutes.js";
import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { getAuthAdmin } from "../src/server/core/firebaseAdmin.js";
import { createMemoryRoutes } from "../src/server/memory/memoryRoutes.js";

export default createVercelApiHandler((app) => {
  initializeAuteRegistry();
  const resolvedAuthAdmin = getAuthAdmin();
  app.use(createAmaiRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createAutomationRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createMemoryRoutes({ authAdmin: resolvedAuthAdmin }));
});
