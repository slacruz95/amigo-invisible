import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { createService } from "../functions/service.mjs";

const project = "demo-amigo-invisible";
const authUrl = "http://127.0.0.1:9099";
const functionUrl = `http://127.0.0.1:5002/${project}/us-central1/gameApi`;
test("cuentas, permisos, invitaciones y sorteo con Firebase emulado", { skip: !process.env.FIRESTORE_EMULATOR_HOST }, async t => {
  const suffix = randomUUID().slice(0, 8);
  async function signup(name, domain = "example.com") {
    const email = `${name}-${suffix}@${domain}`;
    const response = await fetch(`${authUrl}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "local-test-password", returnSecureToken: true }),
    });
    assert.equal(response.status, 200);
    return { ...await response.json(), email };
  }
  async function call(user, action, input) {
    const response = await fetch(functionUrl, {
      method: "POST", headers: { "Content-Type": "application/json", ...(user ? { Authorization: `Bearer ${user.idToken}` } : {}) },
      body: JSON.stringify({ data: { action, input } }),
    });
    return response.json();
  }
  const owner = await signup("owner");
  const other = await signup("other");
  const user = name => `${name}_${suffix}`;
  await t.test("el usuario se crea automáticamente y mantiene unicidad entre dominios", async () => {
    const first = await signup("automatic");
    const second = await signup("automatic", "other.example.com");
    const result = await call(first, "ensureProfile");
    assert.ok(result.result.profile.username.startsWith("automatic_"));
    assert.equal(result.result.profile.name, "");
    assert.equal(result.result.profile.needsName, true);
    assert.equal((await call(first, "create", { requestId: randomUUID(), title: "Sin nombre" })).error.status, "FAILED_PRECONDITION");
    assert.equal((await call(first, "setName", { name: "  " })).error.status, "INVALID_ARGUMENT");
    const configured = (await call(first, "setName", { name: "  Ana   María  " })).result.profile;
    assert.equal(configured.name, "Ana María");
    assert.equal(configured.needsName, false);
    assert.equal(configured.username, result.result.profile.username);
    assert.equal((await call(first, "ensureProfile")).result.profile.username, result.result.profile.username);
    const collision = (await call(second, "ensureProfile")).result.profile;
    assert.equal(collision.username, result.result.profile.username.slice(0, 22) + "_2");
    const concurrent = await signup("concurrent");
    const attempts = await Promise.all([call(concurrent, "ensureProfile"), call(concurrent, "ensureProfile")]);
    assert.equal(attempts[0].result.profile.username, attempts[1].result.profile.username);
  });
  await t.test("registro sin confirmar email y username único", async () => {
    assert.equal((await call(owner, "session")).result.profile, null);
    assert.ok((await call(owner, "saveProfile", { name: "Ana", username: user("ana") })).result.profile);
    assert.equal((await call(other, "saveProfile", { name: "Otra Ana", username: user("ana") })).error.status, "ALREADY_EXISTS");
    assert.ok((await call(other, "saveProfile", { name: "Otra Ana", username: user("otra") })).result.profile);
  });
  let drawId;
  await t.test("crear varios sorteos es idempotente por solicitud", async () => {
    const requestId = randomUUID();
    drawId = (await call(owner, "create", { requestId, title: "Familia" })).result.id;
    assert.equal((await call(owner, "create", { requestId, title: "Familia" })).result.id, drawId);
    assert.ok((await call(owner, "create", { requestId: randomUUID(), title: "Trabajo" })).result.id);
    assert.ok((await call(other, "create", { requestId: randomUUID(), title: "Amigos" })).result.id);
    assert.equal((await call(owner, "dashboard")).result.games.length, 2);
    assert.equal((await call(other, "dashboard")).result.games.length, 1);
  });
  await t.test("un usuario ajeno no puede leer ni administrar sorteos de otro", async () => {
    assert.equal((await call(null, "dashboard")).error.status, "UNAUTHENTICATED");
    assert.equal((await call(other, "details", { drawId })).error.status, "PERMISSION_DENIED");
    assert.equal((await call(other, "invite", { drawId, target: "nobody@example.com" })).error.status, "PERMISSION_DENIED");
    assert.equal((await call(other, "launch", { drawId })).error.status, "PERMISSION_DENIED");
  });
  await t.test("invitar por username y aceptar desde la cuenta destinataria", async () => {
    assert.equal((await call(owner, "invite", { drawId, target: `@${user("otra")}` })).result.mailEnabled, false);
    const inbox = (await call(other, "dashboard")).result.invitations;
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].drawId, drawId);
    const notifications = (await call(other, "notifications")).result.invitations;
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].drawId, drawId);
    assert.deepEqual((await call(owner, "notifications")).result.invitations, []);
    assert.equal((await call(null, "notifications")).error.status, "UNAUTHENTICATED");
    assert.equal((await call(owner, "launch", { drawId })).error.status, "FAILED_PRECONDITION");
    assert.ok((await call(other, "answer", { drawId, accept: true })).result.accepted);
    assert.deepEqual((await call(other, "notifications")).result.invitations, []);
    assert.equal((await call(other, "details", { drawId })).result.members.length, 2);
  });
  let future;
  await t.test("una invitación por email se conserva antes de crear la cuenta", async () => {
    const email = `future-${suffix}@example.com`;
    await call(owner, "invite", { drawId, target: email });
    await call(owner, "invite", { drawId, target: email });
    assert.equal((await call(owner, "details", { drawId })).result.pending, 1);
    future = await signup("future");
    assert.equal((await call(future, "notifications")).result.invitations[0].drawId, drawId);
    await call(future, "saveProfile", { name: "Futuro", username: user("future") });
    assert.equal((await call(future, "dashboard")).result.invitations[0].drawId, drawId);
    await call(future, "answer", { drawId, accept: true });
  });
  await t.test("lanzamientos concurrentes conservan un único resultado privado", async () => {
    const results = await Promise.all([call(owner, "launch", { drawId }), call(owner, "launch", { drawId })]);
    assert.ok(results.every(result => result.result.launched));
    const views = await Promise.all([owner, other, future].map(async person => (await call(person, "details", { drawId })).result));
    assert.ok(views.every(view => view.phase === "drawn" && view.recipient && !view.assignments));
    assert.equal(new Set(views.map(view => view.recipient.username)).size, 3);
    assert.deepEqual(views[1].invitations, []);
    assert.equal((await call(owner, "invite", { drawId, target: "late@example.com" })).error.status, "FAILED_PRECONDITION");
    assert.equal((await call(owner, "details", { drawId })).result.recipient.username, views[0].recipient.username);
  });
  await t.test("Firestore bloquea la lectura directa de asignaciones", async () => {
    const response = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${project}/databases/(default)/documents/accountDraws/${drawId}`);
    assert.equal(response.status, 403);
  });
  await t.test("quitar participantes valida al dueño y protege el sorteo frente a pantallas desactualizadas", async () => {
    const id = (await call(owner, "create", { requestId: randomUUID(), title: "Quitar participantes" })).result.id;
    await call(owner, "invite", { drawId: id, target: other.email });
    await call(other, "answer", { drawId: id, accept: true });
    assert.equal((await call(other, "removeMember", { drawId: id, uid: owner.localId, expectedPhase: "open" })).error.status, "PERMISSION_DENIED");
    assert.equal((await call(owner, "removeMember", { drawId: id, uid: other.localId, expectedPhase: "open" })).result.removed, true);
    assert.equal((await call(other, "details", { drawId: id })).error.status, "PERMISSION_DENIED");
    await call(owner, "invite", { drawId: id, target: other.email });
    await call(other, "answer", { drawId: id, accept: true });
    await call(owner, "launch", { drawId: id });
    assert.equal((await call(owner, "removeMember", { drawId: id, uid: other.localId, expectedPhase: "open" })).error.status, "FAILED_PRECONDITION");
    assert.equal((await call(owner, "details", { drawId: id })).result.phase, "drawn");
    assert.equal((await call(owner, "removeMember", { drawId: id, uid: other.localId, expectedPhase: "drawn" })).result.reset, true);
    const game = (await call(owner, "details", { drawId: id })).result;
    assert.equal(game.phase, "open");
    assert.equal(game.wasReset, true);
    assert.equal(game.recipient, null);
    assert.equal(game.members.length, 1);
  });
  await t.test("eliminar quita el sorteo y sus invitaciones sin afectar otros sorteos", async () => {
    const id = (await call(owner, "create", { requestId: randomUUID(), title: "Eliminar sorteo" })).result.id;
    await call(owner, "invite", { drawId: id, target: future.email });
    assert.ok((await call(future, "notifications")).result.invitations.some(invite => invite.drawId === id));
    assert.equal((await call(other, "delete", { drawId: id })).error.status, "PERMISSION_DENIED");
    assert.equal((await call(owner, "delete", { drawId: id })).result.deleted, true);
    assert.equal((await call(owner, "delete", { drawId: id })).result.deleted, true);
    assert.equal((await call(owner, "details", { drawId: id })).error.status, "NOT_FOUND");
    assert.ok(!(await call(owner, "dashboard")).result.games.some(game => game.id === id));
    assert.ok(!(await call(future, "notifications")).result.invitations.some(invite => invite.drawId === id));
    assert.equal((await call(future, "answer", { drawId: id, accept: true })).error.status, "FAILED_PRECONDITION");
    assert.equal((await call(owner, "details", { drawId })).result.phase, "drawn");
  });
  await t.test("el correo de recuperación se genera con Firebase Auth", async () => {
    const response = await fetch(`${authUrl}/identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=demo-key`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestType: "PASSWORD_RESET", email: owner.email }),
    });
    assert.equal(response.status, 200);
  });
  await t.test("un enlace general permite aceptar con un email no invitado previamente", async () => {
    const newcomer = await signup("shared-link");
    await call(newcomer, "ensureProfile");
    const id = (await call(owner, "create", { requestId: randomUUID(), title: "Enlace familiar" })).result.id;
    assert.equal((await call(newcomer, "notifications")).result.invitations.length, 0);
    assert.equal((await call(newcomer, "details", { drawId: id })).error.status, "PERMISSION_DENIED");
    const preview = (await call(newcomer, "sharedInvitation", { drawId: id })).result;
    assert.equal(preview.title, "Enlace familiar");
    assert.equal(preview.member, false);
    assert.equal(preview.members, undefined);
    assert.equal((await call(null, "joinShared", { drawId: id })).error.status, "UNAUTHENTICATED");
    assert.equal((await call(newcomer, "joinShared", { drawId: id })).error.status, "FAILED_PRECONDITION");
    await call(newcomer, "setName", { name: "Invitada" });
    const responses = await Promise.all([call(newcomer, "joinShared", { drawId: id }), call(newcomer, "joinShared", { drawId: id })]);
    assert.ok(responses.every(response => response.result.accepted));
    assert.equal((await call(owner, "details", { drawId: id })).result.members.length, 2);
    await call(owner, "removeMember", { drawId: id, uid: newcomer.localId, expectedPhase: "open" });
    assert.equal((await call(newcomer, "joinShared", { drawId: id })).error.status, "PERMISSION_DENIED");
    await call(owner, "invite", { drawId: id, target: newcomer.email });
    assert.equal((await call(newcomer, "joinShared", { drawId: id })).result.accepted, true);
    assert.equal((await call(newcomer, "notifications")).result.invitations.length, 0);
    await call(owner, "launch", { drawId: id });
    const originalRecipient = (await call(owner, "details", { drawId: id })).result.recipient.username;
    await call(newcomer, "setName", { name: "Florencia" });
    const renamed = (await call(owner, "details", { drawId: id })).result;
    assert.equal(renamed.phase, "drawn");
    assert.equal(renamed.recipient.name, "Florencia");
    assert.equal(renamed.recipient.username, originalRecipient);
    assert.equal((await call(other, "sharedInvitation", { drawId: id })).error.status, "FAILED_PRECONDITION");
    assert.equal((await call(other, "joinShared", { drawId: id })).error.status, "FAILED_PRECONDITION");
    await call(owner, "delete", { drawId: id });
    assert.equal((await call(newcomer, "sharedInvitation", { drawId: id })).error.status, "NOT_FOUND");
  });
  await t.test("cola real de invitaciones preparada sin fingir entrega ni duplicar envíos", async () => {
    const require = createRequire(new URL("../functions/package.json", import.meta.url));
    const { initializeApp, deleteApp } = require("firebase-admin/app");
    const { getFirestore } = require("firebase-admin/firestore");
    const app = initializeApp({ projectId: project }, `mail-test-${suffix}`);
    const db = getFirestore(app);
    try {
      const service = createService(db, { mailEnabled: true });
      const auth = { uid: owner.localId, token: { email: owner.email, firebase: { sign_in_provider: "password" } } };
      const created = await service("create", { requestId: randomUUID(), title: '<Familia & amigos>' }, auth);
      await service("invite", { drawId: created.id, target: `@${user("otra")}` }, auth);
      let view = await service("details", { drawId: created.id }, auth);
      assert.equal(view.invitations[0].delivery, "pending");
      assert.equal(view.invitations[0].email, null);
      const outbox = db.collection("mail").doc(`${created.id}_${view.invitations[0].key}`);
      const message = (await outbox.get()).data();
      assert.deepEqual(message.to, [other.email]);
      assert.ok(message.message.html.includes("&lt;Familia &amp; amigos&gt;"));
      await service("invite", { drawId: created.id, target: `@${user("otra")}` }, auth);
      assert.equal((await outbox.get()).data().createdAt, message.createdAt);
      await outbox.update({ delivery: { state: "SUCCESS" } });
      view = await service("details", { drawId: created.id }, auth);
      assert.equal(view.invitations[0].delivery, "sent");
      await assert.rejects(service("resend", { drawId: created.id, key: view.invitations[0].key }, auth), error => error.code === "resource-exhausted");
      await outbox.update({ createdAt: Date.now() - 61000 });
      await service("resend", { drawId: created.id, key: view.invitations[0].key }, auth);
      assert.equal((await outbox.get()).data().delivery, undefined);
      assert.equal((await service("delete", { drawId: created.id }, auth)).deleted, true);
      assert.equal((await outbox.get()).exists, false);
      assert.equal((await db.collection("accountInvitations").where("drawId", "==", created.id).get()).size, 0);
      const deleted = (await db.collection("accountDraws").doc(created.id).get()).data();
      assert.equal(deleted.phase, "deleted");
      assert.equal(deleted.assignments, undefined);
      assert.equal(deleted.members, undefined);
    } finally { await deleteApp(app); }
  });
});
