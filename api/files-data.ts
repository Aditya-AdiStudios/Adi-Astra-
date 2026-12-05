import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { getAuthAdmin } from "../src/server/core/firebaseAdmin.ts";
import { createDataRoutes } from "../src/server/data/dataRoutes.ts";
import { createCustomToolsRoutes } from "../src/server/developer/customToolsRoutes.ts";
import { createFileRoutes } from "../src/server/files/fileRoutes.ts";
import { createDeveloperUsersRoutes } from "../src/server/routes/developerUsersRoutes.ts";

export default createVercelApiHandler((app) => {
  const resolvedAuthAdmin = getAuthAdmin();
  app.use(createFileRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createDataRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createCustomToolsRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createDeveloperUsersRoutes());
});
