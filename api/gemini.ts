import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { createGeminiRoutes } from "../src/server/routes/geminiRoutes.ts";

export default createVercelApiHandler((app) => {
  app.use(createGeminiRoutes());
});
