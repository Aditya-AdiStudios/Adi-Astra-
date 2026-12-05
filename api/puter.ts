import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { createPuterRoutes } from "../src/server/routes/puterRoutes.ts";

export default createVercelApiHandler((app) => {
  app.use(createPuterRoutes());
});
