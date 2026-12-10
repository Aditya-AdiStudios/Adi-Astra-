import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { createVoiceRoutes } from "../src/server/routes/voiceRoutes.js";

export default createVercelApiHandler((app) => {
  app.use(createVoiceRoutes());
});
