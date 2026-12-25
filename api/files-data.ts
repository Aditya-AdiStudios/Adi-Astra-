import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { getAuthAdmin } from "../src/server/core/firebaseAdmin.js";
import { createDataRoutes } from "../src/server/data/dataRoutes.js";
import { createCustomToolsRoutes } from "../src/server/developer/customToolsRoutes.js";
import { createFileRoutes } from "../src/server/files/fileRoutes.js";
import { createDeveloperUsersRoutes } from "../src/server/routes/developerUsersRoutes.js";
import { createNotificationRoutes } from "../src/server/notifications/notificationRoutes.js";

export default createVercelApiHandler((app) => {
  const resolvedAuthAdmin = getAuthAdmin();
  app.use(createFileRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createDataRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createCustomToolsRoutes({ authAdmin: resolvedAuthAdmin }));
  app.use(createDeveloperUsersRoutes());
  app.use(createNotificationRoutes({ authAdmin: resolvedAuthAdmin }));
});
