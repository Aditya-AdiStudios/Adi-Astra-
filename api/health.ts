import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { createHealthRoutes } from "../src/server/routes/healthRoutes.ts";

export default createVercelApiHandler((app) => {
  app.use(createHealthRoutes());
});
