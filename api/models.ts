import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { createModelsRoutes } from "../src/server/routes/modelsRoutes.ts";

export default createVercelApiHandler((app) => {
  app.use(createModelsRoutes());
});
