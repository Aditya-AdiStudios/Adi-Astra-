import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { getAuthAdmin } from "../src/server/core/firebaseAdmin.js";
import { createMultimodalRoutes } from "../src/server/multimodal/multimodalRoutes.js";
import { createCreativeRoutes } from "../src/server/routes/creativeRoutes.js";
import { createImageRoutes } from "../src/server/routes/imageRoutes.js";

export default createVercelApiHandler((app) => {
  app.use(createImageRoutes());
  app.use(createCreativeRoutes());
  app.use(createMultimodalRoutes({ authAdmin: getAuthAdmin() }));
});
