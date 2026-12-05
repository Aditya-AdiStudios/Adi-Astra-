import { createAuteRoutes } from "../src/server/aute/auteRoutes.ts";
import { initializeAuteRegistry } from "../src/server/aute/index.ts";
import { hydrateAllSavedMcpToolsIntoRegistry } from "../src/server/aute/mcpClient.ts";
import { globalToolRegistry } from "../src/server/aute/toolRegistry.ts";
import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { getAuthAdmin } from "../src/server/core/firebaseAdmin.ts";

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
