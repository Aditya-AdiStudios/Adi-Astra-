import { createApiGatewayRouter } from "../src/server/apiGatewayRoutes.js";
import { initializeAuteRegistry } from "../src/server/aute/index.js";
import {
  adiAstraRuntimeAvailability,
  getAI,
  getLiveAI,
} from "../src/server/core/aiClients.js";
import { createVercelApiHandler } from "../src/server/core/expressFactory.js";
import { authAdmin, dbAdmin } from "../src/server/core/firebaseAdmin.js";
import {
  ADI_VOICE_PROFILES,
  resolveCanonicalAdiVoice,
  resolveIndianLanguageMeta,
} from "../src/server/core/voiceProfiles.js";

export default createVercelApiHandler((app) => {
  initializeAuteRegistry();
  app.use(
    createApiGatewayRouter({
      getAI,
      getLiveAI,
      authAdmin,
      dbAdmin,
      resolveCanonicalAdiVoice,
      adiVoiceProfiles: ADI_VOICE_PROFILES,
      resolveIndianLanguageMeta,
      adiAstraRuntimeAvailability,
    })
  );
});
