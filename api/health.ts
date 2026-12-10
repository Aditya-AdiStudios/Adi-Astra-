import { initializeAuteRegistry } from "../src/server/aute/index.ts";
import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { createHealthRoutes } from "../src/server/routes/healthRoutes.ts";
import { createModelsRoutes } from "../src/server/routes/modelsRoutes.ts";

export default createVercelApiHandler((app) => {
  initializeAuteRegistry();
  app.use(createHealthRoutes());
  app.use(createModelsRoutes());
});
