import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { defineBoolean } from "firebase-functions/params";
import { GameError } from "./domain.mjs";
import { createService } from "./service.mjs";

initializeApp();
const mailEnabled = defineBoolean("INVITATION_EMAIL_ENABLED", { default: false });
const requireVerified = defineBoolean("REQUIRE_VERIFIED_EMAIL", { default: false });
export const gameApi = onCall({ region: "us-central1", maxInstances: 10, timeoutSeconds: 30 }, async request => {
  try {
    const execute = createService(getFirestore(), { mailEnabled: mailEnabled.value(), requireVerified: requireVerified.value() });
    return await execute(request.data?.action, request.data?.input, request.auth);
  } catch (error) {
    if (error instanceof GameError) throw new HttpsError(error.code, error.message);
    console.error("Falló una operación de sorteos", { code: error.code ?? "unknown" });
    throw new HttpsError("internal", "No pudimos completar la operación. Volvé a intentar.");
  }
});
