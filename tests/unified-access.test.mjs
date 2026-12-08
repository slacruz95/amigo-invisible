import assert from "node:assert/strict";
import test from "node:test";
import { continueWithEmail } from "../public/app/client.mjs";

const failure = code => Object.assign(new Error(code), { code });
test("una cuenta existente entra sin intentar registrarse", async () => {
  const account = { user: { uid: "existing" } };
  const client = { auth: {}, signInWithEmailAndPassword: async () => account,
    createUserWithEmailAndPassword: async () => assert.fail("No debe crear una cuenta") };
  assert.equal(await continueWithEmail(client, "ana@example.com", "password"), account);
});
test("un email nuevo se registra con los mismos datos", async () => {
  const auth = {};
  const client = { auth, signInWithEmailAndPassword: async () => { throw failure("auth/user-not-found"); },
    createUserWithEmailAndPassword: async (...args) => {
      assert.deepEqual(args, [auth, "ana@example.com", "password"]);
      return { user: { uid: "new" } };
    } };
  assert.equal((await continueWithEmail(client, "ana@example.com", "password")).user.uid, "new");
});
test("una contraseña incorrecta nunca reemplaza una cuenta existente", async () => {
  const original = failure("auth/invalid-credential");
  const client = { auth: {}, signInWithEmailAndPassword: async () => { throw original; },
    createUserWithEmailAndPassword: async () => { throw failure("auth/email-already-in-use"); } };
  await assert.rejects(continueWithEmail(client, "ana@example.com", "wrong"), error => error === original);
});
test("problemas de red y bloqueos de intentos no generan cuentas", async () => {
  for (const code of ["auth/network-request-failed", "auth/too-many-requests", "auth/wrong-password"]) {
    const client = { auth: {}, signInWithEmailAndPassword: async () => { throw failure(code); },
      createUserWithEmailAndPassword: async () => assert.fail("No debe crear una cuenta") };
    await assert.rejects(continueWithEmail(client, "ana@example.com", "password"), error => error.code === code);
  }
});
test("los errores al registrar se muestran sin fingir un ingreso correcto", async () => {
  const client = { auth: {}, signInWithEmailAndPassword: async () => { throw failure("auth/invalid-credential"); },
    createUserWithEmailAndPassword: async () => { throw failure("auth/weak-password"); } };
  await assert.rejects(continueWithEmail(client, "ana@example.com", "short"), error => error.code === "auth/weak-password");
});
