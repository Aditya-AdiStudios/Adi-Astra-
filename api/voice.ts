import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { createVoiceRoutes } from "../src/server/routes/voiceRoutes.ts";

export default createVercelApiHandler((app) => {
  app.use(createVoiceRoutes());
});
