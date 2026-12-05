import { createCodexRouter } from "../src/server/codexRoutes.ts";
import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { getAuthAdmin } from "../src/server/core/firebaseAdmin.ts";

export default createVercelApiHandler((app) => {
  app.use(createCodexRouter({ authAdmin: getAuthAdmin() }));
});
