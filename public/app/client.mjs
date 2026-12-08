const sdk = "https://www.gstatic.com/firebasejs/11.10.0";
export async function connectAccounts() {
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  const [app, authSdk, functionsSdk, response] = await Promise.all([
    import(`${sdk}/firebase-app.js`), import(`${sdk}/firebase-auth.js`),
    import(`${sdk}/firebase-functions.js`), local ? null : fetch("/__/firebase/init.json"),
  ]);
  if (!local && !response.ok) throw new Error("No pudimos cargar la configuración de la app.");
  const config = local ? { apiKey: "demo-key", authDomain: "localhost", projectId: "demo-amigo-invisible" } : await response.json();
  const instance = app.initializeApp(config, "accounts");
  const auth = authSdk.getAuth(instance);
  auth.languageCode = "es";
  const functions = functionsSdk.getFunctions(instance, "us-central1");
  if (local) {
    authSdk.connectAuthEmulator(auth, `http://${location.hostname}:9099`, { disableWarnings: true });
    functionsSdk.connectFunctionsEmulator(functions, location.hostname, 5002);
  }
  const callable = functionsSdk.httpsCallable(functions, "gameApi");
  return { ...authSdk, auth, api: async (action, input = {}) => (await callable({ action, input })).data };
}

export function friendlyError(error) {
  const messages = {
    "auth/invalid-credential": "Revisá la contraseña o continuá con Google si usaste ese método.",
    "auth/user-not-found": "Revisá la contraseña o continuá con Google si usaste ese método.",
    "auth/wrong-password": "Revisá la contraseña o recuperala desde «Olvidé mi contraseña».",
    "auth/email-already-in-use": "Revisá la contraseña o continuá con Google si usaste ese método.",
    "auth/weak-password": "Usá una contraseña de al menos 6 caracteres.",
    "auth/invalid-email": "Revisá el email.",
    "auth/too-many-requests": "Hubo muchos intentos. Esperá unos minutos y volvé a intentar.",
    "auth/popup-closed-by-user": "Se cerró el ingreso con Google. Podés volver a intentarlo.",
    "auth/popup-blocked": "Permití la ventana de Google en tu navegador y volvé a intentar.",
    "auth/account-exists-with-different-credential": "Ya tenés una cuenta con ese correo. Ingresá con el método que usaste al registrarte.",
    "auth/operation-not-allowed": "Este método de ingreso todavía no está habilitado. Probá con email y contraseña.",
    "auth/network-request-failed": "No pudimos conectar. Revisá tu conexión y volvé a intentar.",
    "functions/unavailable": "No pudimos conectar con los sorteos. Volvé a intentar en unos minutos.",
  };
  return messages[error.code] ?? error.message ?? "No pudimos completar la operación.";
}

export async function continueWithEmail(client, email, password) {
  try {
    return await client.signInWithEmailAndPassword(client.auth, email, password);
  } catch (loginError) {
    if (!["auth/user-not-found", "auth/invalid-credential"].includes(loginError.code)) throw loginError;
    try {
      return await client.createUserWithEmailAndPassword(client.auth, email, password);
    } catch (registrationError) {
      if (registrationError.code === "auth/email-already-in-use") throw loginError;
      throw registrationError;
    }
  }
}
