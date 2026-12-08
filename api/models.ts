import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { createModelsRoutes } from "../src/server/routes/modelsRoutes.js";

export default createVercelApiHandler((app) => {
  app.use(createModelsRoutes());
});
