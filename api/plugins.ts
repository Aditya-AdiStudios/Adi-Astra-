import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { authAdmin } from "../src/server/core/firebaseAdmin.js";
import { createPluginRoutes } from "../src/server/plugins/pluginRoutes.js";

export default createVercelApiHandler((app) => {
  app.use(createPluginRoutes({ authAdmin }));
});
