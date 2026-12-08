import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { createPuterRoutes } from "../src/server/routes/puterRoutes.js";

export default createVercelApiHandler((app) => {
  app.use(createPuterRoutes());
});
