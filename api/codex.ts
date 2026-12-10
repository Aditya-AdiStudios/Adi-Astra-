import { createCodexRouter } from "../src/server/codexRoutes.js";
import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { getAuthAdmin } from "../src/server/core/firebaseAdmin.js";

export default createVercelApiHandler((app) => {
  app.use(createCodexRouter({ authAdmin: getAuthAdmin() }));
});
