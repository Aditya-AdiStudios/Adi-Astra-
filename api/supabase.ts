import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { createSupabaseRoutes } from "../src/server/routes/supabaseRoutes.ts";

export default createVercelApiHandler((app) => {
  app.use(createSupabaseRoutes());
});
