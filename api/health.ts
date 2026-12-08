import { initializeAuteRegistry } from "../src/server/aute/index.js";
import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { createHealthRoutes } from "../src/server/routes/healthRoutes.js";

export default createVercelApiHandler((app) => {
  initializeAuteRegistry();
  app.use(createHealthRoutes());
});
