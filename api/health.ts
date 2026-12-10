import { initializeAuteRegistry } from "../src/server/aute/index.js";
import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { createHealthRoutes } from "../src/server/routes/healthRoutes.js";
import { createModelsRoutes } from "../src/server/routes/modelsRoutes.js";

export default createVercelApiHandler((app) => {
  initializeAuteRegistry();
  app.use(createHealthRoutes());
  app.use(createModelsRoutes());
});
