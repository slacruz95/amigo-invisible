import assert from "node:assert/strict";
import test from "node:test";
import { requireAccount, emailKey, usernameKey, createGame, invitePerson, answerInvitation,
  withdrawInvitation, launchGame, gameView, removeMember, usernameFromEmail, sharedInvitation, joinSharedGame, hasConfiguredName } from "../functions/domain.mjs";

const owner = { uid: "owner", name: "Ana", username: "ana", email: "ana@example.com" };
const guest = { uid: "guest", name: "Ana", username: "otra_ana", email: "guest@example.com" };
const account = (profile, verified = false) => ({ uid: profile.uid, token: { email: profile.email,
  email_verified: verified, firebase: { sign_in_provider: "password" } } });
const game = () => createGame("game-one", owner, { title: "Navidad" }, 1);
const invited = () => invitePerson(game(), owner.uid, guest, 2).draw;
const joined = () => answerInvitation(invited(), guest, guest, true);
const fails = (fn, code) => assert.throws(fn, error => error.code === code);

test("las cuentas anteriores distinguen nombres elegidos de usuarios automáticos", () => {
  assert.equal(hasConfiguredName({ name: "ana", username: "ana" }), false);
  assert.equal(hasConfiguredName({ name: "Ana", username: "ana" }), true);
  assert.equal(hasConfiguredName({ name: "ana", username: "ana", nameConfigured: true }), true);
  assert.equal(hasConfiguredName({ name: "Ana", username: "ana", nameConfigured: false }), false);
  assert.equal(hasConfiguredName({ name: "", username: "ana" }), false);
});

test("no se puede lanzar con un participante que aún no eligió nombre", () => {
  const draw = joined();
  draw.members[guest.uid] = { name: guest.username, username: guest.username };
  assert.equal(gameView(draw, owner.uid).missingNames, 1);
  fails(() => launchGame(draw, owner.uid, 3), "failed-precondition");
});

test("el usuario automático se obtiene del correo y cumple el formato del sistema", () => {
  assert.equal(usernameFromEmail("Seba95@example.com"), "seba95");
  assert.equal(usernameFromEmail("ana.perez@example.com"), "ana_perez");
  assert.equal(usernameKey(usernameFromEmail("a@example.com")), "a__");
  assert.equal(usernameFromEmail("unusuarioextremadamentelargo@example.com").length, 24);
});

test("cuentas reales sin confirmación obligatoria por ahora", () => {
  assert.deepEqual(requireAccount(account(owner)), { uid: "owner", email: owner.email });
  const google = account(owner, true);
  google.token.firebase.sign_in_provider = "google.com";
  assert.equal(requireAccount(google).uid, owner.uid);
  fails(() => requireAccount(account(owner), true), "failed-precondition");
  assert.equal(requireAccount(account(owner, true), true).uid, "owner");
  fails(() => requireAccount({ uid: "anonymous", token: { firebase: { sign_in_provider: "anonymous" } } }), "unauthenticated");
});
test("cada usuario puede crear varios sorteos independientes", () => {
  const first = game();
  const second = createGame("game-two", guest, { title: "Amigos", participate: false }, 2);
  assert.equal(first.ownerId, owner.uid);
  assert.equal(second.ownerId, guest.uid);
  assert.deepEqual(second.members, {});
  assert.deepEqual(first.members[owner.uid], { name: owner.name, username: owner.username, nameConfigured: true });
});
test("usuarios únicos canónicos y emails independientes del nombre", () => {
  assert.equal(usernameKey(" @ANA_95 "), "ana_95");
  assert.equal(emailKey(" Guest@Example.com "), emailKey(guest.email));
  fails(() => usernameKey("ana/perez"), "invalid-argument");
});
test("se puede invitar por email a alguien que todavía no tiene cuenta", () => {
  const result = invitePerson(game(), owner.uid, { email: guest.email }, 2);
  assert.equal(result.invitation.status, "pending");
  assert.deepEqual(Object.keys(result.draw.members), [owner.uid]);
  assert.equal(game().invitations[emailKey(guest.email)], undefined);
});
test("invitar dos veces no duplica ni vuelve a enviar", () => {
  const draw = invited();
  const result = invitePerson(draw, owner.uid, guest, 3);
  assert.equal(result.unchanged, true);
  assert.equal(Object.keys(result.draw.invitations).length, 1);
});
test("no se puede volver a invitar por email a quien ya aceptó", () => {
  fails(() => invitePerson(joined(), owner.uid, { email: guest.email }, 4), "already-exists");
});
test("solo el organizador administra su sorteo", () => {
  fails(() => invitePerson(game(), guest.uid, guest, 2), "permission-denied");
  fails(() => withdrawInvitation(invited(), guest.uid, emailKey(guest.email)), "permission-denied");
  fails(() => launchGame(joined(), guest.uid, 4), "permission-denied");
});
test("la invitación solo la puede aceptar el email destinatario", () => {
  fails(() => answerInvitation(invited(), owner, owner, true), "permission-denied");
  const accepted = joined();
  assert.equal(accepted.invitations[emailKey(guest.email)].status, "accepted");
  assert.deepEqual(accepted.accessUids, [owner.uid, guest.uid]);
  assert.equal(Object.keys(accepted.members).length, 2);
  assert.deepEqual(answerInvitation(accepted, guest, guest, true), accepted);
});
test("una invitación pendiente impide lanzar aunque haya dos participantes", () => {
  const pending = invitePerson(joined(), owner.uid, { email: "third@example.com" }, 4).draw;
  fails(() => launchGame(pending, owner.uid, 5), "failed-precondition");
  const withdrawn = withdrawInvitation(pending, owner.uid, emailKey("third@example.com"));
  assert.equal(launchGame(withdrawn, owner.uid, 5).phase, "drawn");
});
test("rechazar no agrega a la persona al sorteo", () => {
  const declined = answerInvitation(invited(), guest, guest, false);
  assert.equal(declined.members[guest.uid], undefined);
  assert.equal(declined.invitations[emailKey(guest.email)].status, "declined");
  fails(() => answerInvitation(declined, guest, guest, true), "failed-precondition");
});
test("cada participante ve solo su resultado incluso si es organizador", () => {
  const draw = launchGame(joined(), owner.uid, 5);
  const ownView = gameView(draw, owner.uid);
  const guestView = gameView(draw, guest.uid);
  assert.equal(ownView.recipient.username, guest.username);
  assert.equal(guestView.recipient.username, owner.username);
  assert.equal(ownView.assignments, undefined);
  assert.deepEqual(guestView.invitations, []);
  fails(() => gameView(draw, "stranger"), "permission-denied");
});
test("el sorteo no admite cambios después de lanzarse", () => {
  const draw = launchGame(joined(), owner.uid, 5);
  fails(() => launchGame(draw, owner.uid, 6), "failed-precondition");
  fails(() => invitePerson(draw, owner.uid, { email: "third@example.com" }, 6), "failed-precondition");
  fails(() => answerInvitation(draw, guest, guest, true), "failed-precondition");
});
test("nadie se saca a sí mismo y todos reciben una asignación distinta", () => {
  let draw = game();
  for (let i = 0; i < 30; i++) {
    const person = { uid: `uid${i}`, name: "Nombre repetido", username: `user${i}`, email: `user${i}@example.com` };
    draw = invitePerson(draw, owner.uid, person, 2).draw;
    draw = answerInvitation(draw, person, person, true);
  }
  const launched = launchGame(draw, owner.uid, 3);
  assert.equal(Object.keys(launched.assignments).length, 31);
  assert.equal(new Set(Object.values(launched.assignments)).size, 31);
  assert.ok(Object.entries(launched.assignments).every(([uid, recipient]) => uid !== recipient));
  assert.equal(game().phase, "open");
});
test("quitar un participante revoca el acceso y permite volver a invitarlo", () => {
  const original = joined();
  const removed = removeMember(original, owner.uid, guest.uid, "open", 5);
  assert.equal(removed.members[guest.uid], undefined);
  assert.equal(removed.invitations[emailKey(guest.email)].status, "removed");
  fails(() => gameView(removed, guest.uid), "permission-denied");
  assert.equal(invitePerson(removed, owner.uid, guest, 6).invitation.status, "pending");
  assert.ok(original.members[guest.uid]);
  assert.deepEqual(removeMember(removed, owner.uid, guest.uid, "open", 6), removed);
});
test("solo el dueño puede quitar y conserva su administración si deja de participar", () => {
  fails(() => removeMember(joined(), guest.uid, owner.uid, "open", 5), "permission-denied");
  const removed = removeMember(joined(), owner.uid, owner.uid, "open", 5);
  assert.equal(removed.members[owner.uid], undefined);
  assert.ok(removed.accessUids.includes(owner.uid));
  assert.equal(gameView(removed, owner.uid).isOwner, true);
});
test("quitar después del sorteo requiere reconocer la fase y anula todas las asignaciones", () => {
  const drawn = launchGame(joined(), owner.uid, 5);
  fails(() => removeMember(drawn, owner.uid, guest.uid, "open", 6), "failed-precondition");
  const removed = removeMember(drawn, owner.uid, guest.uid, "drawn", 6);
  assert.equal(removed.phase, "open");
  assert.equal(removed.drawnAt, undefined);
  assert.deepEqual(removed.assignments, {});
  assert.equal(gameView(removed, owner.uid).recipient, null);
  assert.equal(gameView(removed, owner.uid).wasReset, true);
});
test("un sorteo eliminado no se puede leer ni modificar", () => {
  const deleted = { id: "game-one", ownerId: owner.uid, phase: "deleted", deletedAt: 7 };
  fails(() => gameView(deleted, owner.uid), "not-found");
  fails(() => invitePerson(deleted, owner.uid, guest, 8), "not-found");
  fails(() => removeMember(deleted, owner.uid, guest.uid, "open", 8), "not-found");
});
test("el enlace permite sumarse sin una invitación previa por email", () => {
  const preview = sharedInvitation(game(), guest);
  assert.equal(preview.title, "Navidad");
  assert.equal(preview.member, false);
  assert.equal(preview.pending, false);
  assert.equal(preview.members, undefined);
  assert.equal(preview.assignments, undefined);
  const joined = joinSharedGame(game(), guest, guest, 2);
  assert.ok(joined.members[guest.uid]);
  assert.equal(joined.invitations[emailKey(guest.email)].status, "accepted");
  assert.deepEqual(joinSharedGame(joined, guest, guest, 3), joined);
});
test("el enlace no permite volver a entrar después de ser quitado", () => {
  const removed = removeMember(joined(), owner.uid, guest.uid, "open", 3);
  fails(() => sharedInvitation(removed, guest), "permission-denied");
  fails(() => joinSharedGame(removed, guest, guest, 4), "permission-denied");
  const reinvited = invitePerson(removed, owner.uid, guest, 5).draw;
  assert.ok(joinSharedGame(reinvited, guest, guest, 6).members[guest.uid]);
});
test("el enlace no agrega personas a un sorteo realizado o eliminado", () => {
  const stranger = { uid: "stranger", email: "stranger@example.com", name: "Otro", username: "otro" };
  const drawn = launchGame(joined(), owner.uid, 3);
  fails(() => joinSharedGame(drawn, stranger, stranger, 4), "failed-precondition");
  assert.equal(sharedInvitation(drawn, guest).member, true);
  fails(() => sharedInvitation({ phase: "deleted" }, guest), "not-found");
});
test("el enlace respeta el límite de participantes y consume una invitación reservada", () => {
  const full = game();
  for (let i = 0; i < 99; i++) full.members[`uid${i}`] = { name: "Invitado", username: `user${i}` };
  fails(() => joinSharedGame(full, guest, guest, 2), "resource-exhausted");
  delete full.members.uid98;
  const reserved = invitePerson(full, owner.uid, guest, 2).draw;
  assert.equal(Object.keys(joinSharedGame(reserved, guest, guest, 3).members).length, 100);
});
