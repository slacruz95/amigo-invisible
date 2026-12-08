import { createHash, randomInt } from "node:crypto";

export class GameError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export function requireValue(condition, code, message) {
  if (!condition) throw new GameError(code, message);
}
export function text(value, label, max = 60) {
  const result = typeof value === "string" ? value.normalize("NFC").trim().replace(/\s+/gu, " ") : "";
  requireValue(result.length > 0 && result.length <= max, "invalid-argument", `${label}: ingresá entre 1 y ${max} caracteres.`);
  return result;
}
export function emailAddress(value) {
  const email = text(value, "Email", 254).toLowerCase();
  requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email), "invalid-argument", "Ingresá un email válido.");
  return email;
}
export const emailKey = email => createHash("sha256").update(emailAddress(email)).digest("hex");
export function usernameKey(value) {
  const username = text(value, "Nombre de usuario", 25).toLowerCase().replace(/^@/u, "");
  requireValue(/^[a-z0-9_]{3,24}$/u.test(username), "invalid-argument", "El usuario debe tener entre 3 y 24 letras sin tildes, números o guion bajo.");
  return username;
}
export function usernameFromEmail(email) {
  const prefix = emailAddress(email).split("@")[0].normalize("NFKD").replace(/\p{M}/gu, "");
  const username = prefix.replace(/[^a-z0-9_]/gu, "_").slice(0, 24);
  return username.padEnd(3, "_");
}
export function hasConfiguredName(profile) {
  if (profile.nameConfigured === false) return false;
  return typeof profile.name === "string" && profile.name.trim().length > 0 &&
    (profile.nameConfigured === true || profile.name !== profile.username);
}
export function requireAccount(auth, requireVerified = false) {
  requireValue(auth?.uid && ["password", "google.com"].includes(auth.token?.firebase?.sign_in_provider), "unauthenticated", "Ingresá con Google o con email y contraseña.");
  const email = emailAddress(auth.token.email);
  requireValue(!requireVerified || auth.token.email_verified === true, "failed-precondition", "Confirmá tu correo antes de continuar.");
  return { uid: auth.uid, email };
}
export function requireOwner(draw, uid) {
  requireValue(draw && draw.phase !== "deleted", "not-found", "No encontramos este sorteo.");
  requireValue(draw.ownerId === uid, "permission-denied", "Solo quien creó el sorteo puede administrarlo.");
}
export function requireOpen(draw) {
  requireValue(draw.phase === "open", "failed-precondition", "Este sorteo ya se lanzó. Creá otro para volver a sortear.");
}
export function createGame(id, owner, input, now) {
  return { id, title: text(input.title, "Nombre del sorteo", 80), ownerId: owner.uid,
    ownerName: owner.name, ownerUsername: owner.username, phase: "open", createdAt: now,
    accessUids: [owner.uid], members: input.participate === false ? {} : {
      [owner.uid]: { name: owner.name, username: owner.username, nameConfigured: hasConfiguredName(owner) },
    }, invitations: {}, assignments: {} };
}
export function invitePerson(draw, actor, target, now) {
  requireOwner(draw, actor);
  requireOpen(draw);
  const key = emailKey(target.email);
  requireValue(!target.uid || !draw.members[target.uid], "already-exists", "Esa persona ya participa en el sorteo.");
  const previous = draw.invitations[key];
  requireValue(previous?.status !== "accepted", "already-exists", "Esa persona ya participa en el sorteo.");
  if (previous?.status === "pending") return { draw, invitation: previous, unchanged: true };
  requireValue(Object.values(draw.invitations).filter(invite => invite.status === "pending").length + Object.keys(draw.members).length < 100,
    "resource-exhausted", "Cada sorteo admite hasta 100 participantes, contando las invitaciones pendientes.");
  const invitation = { key, email: emailAddress(target.email), username: target.username ?? null,
    status: "pending", createdAt: now };
  return { draw: { ...draw, invitations: { ...draw.invitations, [key]: invitation } }, invitation, unchanged: false };
}
export function answerInvitation(draw, account, profile, accept) {
  requireValue(draw, "not-found", "No encontramos este sorteo.");
  requireOpen(draw);
  const key = emailKey(account.email);
  const invitation = draw.invitations[key];
  requireValue(invitation, "permission-denied", "Ingresá con el email al que se envió la invitación.");
  const status = accept ? "accepted" : "declined";
  if (invitation.status === status && (!accept || invitation.uid === account.uid)) return draw;
  requireValue(invitation.status === "pending", "failed-precondition", "Esta invitación ya fue respondida o retirada.");
  return { ...draw,
    invitations: { ...draw.invitations, [key]: { ...invitation, status, uid: account.uid } },
    members: accept ? { ...draw.members, [account.uid]: { name: profile.name, username: profile.username, nameConfigured: hasConfiguredName(profile) } } : draw.members,
    accessUids: accept ? [...new Set([...draw.accessUids, account.uid])] : draw.accessUids,
  };
}
export function sharedInvitation(draw, account) {
  requireValue(draw && draw.phase !== "deleted", "not-found", "Este sorteo ya no está disponible.");
  const member = draw.accessUids.includes(account.uid);
  if (!member) {
    requireValue(draw.phase === "open", "failed-precondition", "El sorteo ya se realizó y no admite nuevos participantes.");
    const invitation = draw.invitations[emailKey(account.email)];
    requireValue(!["removed", "withdrawn"].includes(invitation?.status) &&
      !Object.values(draw.invitations).some(invite => invite.uid === account.uid && invite.status === "removed"),
      "permission-denied", "Quien organiza retiró tu acceso. Pedile una nueva invitación.");
  }
  return { drawId: draw.id, title: draw.title,
    ownerName: draw.members[draw.ownerId]?.name || draw.ownerName,
    member, pending: draw.invitations[emailKey(account.email)]?.status === "pending" };
}
export function joinSharedGame(draw, account, profile, now) {
  sharedInvitation(draw, account);
  if (Object.hasOwn(draw.members, account.uid)) return draw;
  requireOpen(draw);
  const key = emailKey(account.email);
  const invitation = draw.invitations[key];
  requireValue(invitation?.status !== "accepted" || invitation.uid === account.uid,
    "permission-denied", "Esta invitación ya fue aceptada por otra cuenta.");
  const otherPending = Object.values(draw.invitations).filter(invite => invite.status === "pending" && invite.key !== key).length;
  requireValue(otherPending + Object.keys(draw.members).length < 100, "resource-exhausted", "El sorteo llegó a 100 participantes, contando las invitaciones pendientes.");
  return { ...draw,
    members: { ...draw.members, [account.uid]: { name: profile.name, username: profile.username, nameConfigured: hasConfiguredName(profile) } },
    accessUids: [...new Set([...draw.accessUids, account.uid])],
    invitations: { ...draw.invitations, [key]: { ...invitation, key, email: account.email,
      username: profile.username, status: "accepted", uid: account.uid, createdAt: invitation?.createdAt ?? now, source: invitation?.source ?? "link" } },
  };
}
export function withdrawInvitation(draw, actor, key) {
  requireOwner(draw, actor);
  requireOpen(draw);
  requireValue(draw.invitations[key]?.status === "pending", "failed-precondition", "Solo se pueden retirar invitaciones pendientes.");
  return { ...draw, invitations: { ...draw.invitations, [key]: { ...draw.invitations[key], status: "withdrawn" } } };
}
export function launchGame(draw, actor, now) {
  requireOwner(draw, actor);
  requireOpen(draw);
  requireValue(!Object.values(draw.invitations).some(invite => invite.status === "pending"), "failed-precondition", "Todavía hay invitaciones pendientes. Esperá sus respuestas o retiralas antes de lanzar.");
  const participants = Object.keys(draw.members);
  requireValue(participants.length >= 2 && participants.length <= 100, "failed-precondition", "Necesitás entre 2 y 100 participantes confirmados.");
  requireValue(Object.values(draw.members).every(hasConfiguredName), "failed-precondition", "Hay participantes que todavía deben configurar su nombre antes de sortear.");
  // Rechazar las autoasignaciones conserva una distribución uniforme.
  let recipients;
  do {
    recipients = [...participants];
    for (let i = recipients.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [recipients[i], recipients[j]] = [recipients[j], recipients[i]];
    }
  } while (participants.some((uid, index) => uid === recipients[index]));
  return { ...draw, phase: "drawn", drawnAt: now,
    assignments: Object.fromEntries(participants.map((uid, index) => [uid, recipients[index]])) };
}
export function removeMember(draw, actor, uid, expectedPhase, now) {
  requireOwner(draw, actor);
  if (!Object.hasOwn(draw.members, uid)) return draw;
  requireValue(draw.phase === expectedPhase, "failed-precondition", "El sorteo cambió. Actualizá la pantalla antes de quitar a esta persona.");
  requireValue(["open", "drawn"].includes(draw.phase), "failed-precondition", "No se puede modificar este sorteo.");
  const members = { ...draw.members };
  delete members[uid];
  const invitations = Object.fromEntries(Object.entries(draw.invitations).map(([key, invite]) =>
    [key, invite.uid === uid && invite.status === "accepted" ? { ...invite, status: "removed" } : invite]));
  const next = { ...draw, members, invitations,
    accessUids: draw.accessUids.filter(memberUid => memberUid !== uid || memberUid === draw.ownerId) };
  if (draw.phase === "drawn") {
    next.phase = "open";
    next.assignments = {};
    next.resetAt = now;
    delete next.drawnAt;
  }
  return next;
}
export function gameView(draw, uid, delivery = {}) {
  requireValue(draw && draw.phase !== "deleted", "not-found", "No encontramos este sorteo.");
  requireValue(draw.accessUids.includes(uid), "permission-denied", "No participás en este sorteo.");
  const owner = draw.ownerId === uid;
  const recipient = draw.assignments[uid];
  return { id: draw.id, title: draw.title, ownerName: draw.members[draw.ownerId]?.name || draw.ownerName, isOwner: owner,
    phase: draw.phase, createdAt: draw.createdAt, drawnAt: draw.drawnAt ?? null,
    members: Object.entries(draw.members).map(([memberUid, member]) => ({ ...member, nameConfigured: hasConfiguredName(member), ...(owner ? { uid: memberUid } : {}) })), participating: Boolean(draw.members[uid]),
    wasReset: draw.phase === "open" && Boolean(draw.resetAt),
    missingNames: Object.values(draw.members).filter(member => !hasConfiguredName(member)).length,
    recipient: recipient ? draw.members[recipient] : null,
    pending: Object.values(draw.invitations).filter(invite => invite.status === "pending").length,
    invitations: owner ? Object.values(draw.invitations).map(invite => ({ ...invite,
      email: invite.username ? null : invite.email, delivery: delivery[invite.key] ?? "not-configured" })) : [],
  };
}
