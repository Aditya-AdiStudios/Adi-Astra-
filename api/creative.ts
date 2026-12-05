import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { getAuthAdmin } from "../src/server/core/firebaseAdmin.ts";
import { createMultimodalRoutes } from "../src/server/multimodal/multimodalRoutes.ts";
import { createCreativeRoutes } from "../src/server/routes/creativeRoutes.ts";
import { createImageRoutes } from "../src/server/routes/imageRoutes.ts";

export default createVercelApiHandler((app) => {
  app.use(createImageRoutes());
  app.use(createCreativeRoutes());
  app.use(createMultimodalRoutes({ authAdmin: getAuthAdmin() }));
});
