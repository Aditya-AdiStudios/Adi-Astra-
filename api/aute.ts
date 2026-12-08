import { createAuteRoutes } from "../src/server/aute/auteRoutes.js";
import { initializeAuteRegistry } from "../src/server/aute/index.js";
import { hydrateAllSavedMcpToolsIntoRegistry } from "../src/server/aute/mcpClient.js";
import { globalToolRegistry } from "../src/server/aute/toolRegistry.js";
import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { getAuthAdmin } from "../src/server/core/firebaseAdmin.js";

export default createVercelApiHandler(async (app) => {
  initializeAuteRegistry();
  try {
    await Promise.race([
      hydrateAllSavedMcpToolsIntoRegistry(globalToolRegistry),
      new Promise<void>((resolve) => setTimeout(resolve, 2500)),
    ]);
  } catch {
    // Non-fatal on serverless cold start
  }
  app.use(createAuteRoutes({ authAdmin: getAuthAdmin() }));
});
