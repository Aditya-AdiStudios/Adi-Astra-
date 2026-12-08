import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { createSupabaseRoutes } from "../src/server/routes/supabaseRoutes.js";

export default createVercelApiHandler((app) => {
  app.use(createSupabaseRoutes());
});
