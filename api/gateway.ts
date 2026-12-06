import { createApiGatewayRouter } from "../src/server/apiGatewayRoutes.ts";
import { initializeAuteRegistry } from "../src/server/aute/index.ts";
import {
  adiAstraRuntimeAvailability,
  getAI,
  getLiveAI,
} from "../src/server/core/aiClients.ts";
import { createVercelApiHandler } from "../src/server/core/expressFactory.ts";
import { authAdmin, dbAdmin } from "../src/server/core/firebaseAdmin.ts";
import {
  ADI_VOICE_PROFILES,
  resolveCanonicalAdiVoice,
  resolveIndianLanguageMeta,
} from "../src/server/core/voiceProfiles.ts";

export default createVercelApiHandler((app) => {
  try {
    initializeAuteRegistry();
  } catch (err: any) {
    console.warn("[Gateway] Optional AUTE registry init warning:", err?.message || err);
  }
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
