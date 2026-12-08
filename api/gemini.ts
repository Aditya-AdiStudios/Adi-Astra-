import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { createGeminiRoutes } from "../src/server/routes/geminiRoutes.js";
import { createVoiceRoutes } from "../src/server/routes/voiceRoutes.js";

export default createVercelApiHandler((app) => {
  app.use(createGeminiRoutes());
  app.use(createVoiceRoutes());
});
