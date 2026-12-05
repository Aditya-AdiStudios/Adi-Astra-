import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { createGeminiRoutes } from "../src/server/routes/geminiRoutes.ts";
import { createVoiceRoutes } from "../src/server/routes/voiceRoutes.ts";

export default createVercelApiHandler((app) => {
  app.use(createGeminiRoutes());
  app.use(createVoiceRoutes());
});
