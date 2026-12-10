import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { createGeminiRoutes } from "../src/server/routes/geminiRoutes.js";

export default createVercelApiHandler((app) => {
  app.use(createGeminiRoutes());
});
