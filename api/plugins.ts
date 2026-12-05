import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { authAdmin } from "../src/server/core/firebaseAdmin.ts";
import { createPluginRoutes } from "../src/server/plugins/pluginRoutes.ts";

export default createVercelApiHandler((app) => {
  app.use(createPluginRoutes({ authAdmin }));
});
