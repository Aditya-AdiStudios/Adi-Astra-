import crypto from "crypto";
import { Router } from "express";
import { authAdmin, dbAdmin } from "../core/firebaseAdmin.js";

export function createDeveloperUsersRoutes(): Router {
  const router = Router();

  const verifyFirebaseToken = async (req: any, res: any, next: any) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ error: "Missing or invalid authorization header" });
    }
    const token = authHeader.split("Bearer ")[1];
    try {
      const decoded = await authAdmin.verifyIdToken(token);
      req.user = decoded;
      next();
    } catch (err: any) {
      console.error("Token verification failed:", err.message);
      return res.status(401).json({ error: "Unauthorized user: " + err.message });
    }
  };

  router.get("/api/developer/users", verifyFirebaseToken, async (req: any, res: any) => {
    try {
      const devCode = String(req.headers["x-developer-code"] || "");
      const configuredDevPasscode = String(process.env.ADI_DEVELOPER_PASSCODE || "").trim();
      const passcodeMatches = Boolean(
        configuredDevPasscode &&
          devCode.length === configuredDevPasscode.length &&
          crypto.timingSafeEqual(Buffer.from(devCode), Buffer.from(configuredDevPasscode))
      );
      const allowlistedDeveloperEmails = new Set([
        "adistudios.ai.1010@gmail.com",
        "adistudios.ai.10101@gmail.com",
        "adityakushwaha5star@gmail.com",
      ]);
      const isAllowlistedEmail = Boolean(
        req.user?.email && allowlistedDeveloperEmails.has(String(req.user.email).toLowerCase())
      );
      const isDeveloper = isAllowlistedEmail || passcodeMatches;
      if (!isDeveloper) {
        return res.status(403).json({ error: "Unauthorized access. Developer mode required." });
      }

      const snapshot = await dbAdmin.collection("users").limit(50).get();
      const users = snapshot.docs.map((doc: any) => doc.data());
      users.sort((a: any, b: any) => (b.lastLogin || 0) - (a.lastLogin || 0));

      res.json({ users });
    } catch (err: any) {
      console.error(err);
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
