import { GameError, requireValue, requireAccount, text, emailAddress, emailKey, usernameKey,
  createGame, invitePerson, answerInvitation, withdrawInvitation, launchGame, gameView, removeMember, usernameFromEmail, sharedInvitation, joinSharedGame, hasConfiguredName } from "./domain.mjs";

const escapeHtml = value => value.replace(/[&<>"']/gu, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const validId = value => { requireValue(typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/u.test(value), "invalid-argument", "Sorteo inválido."); return value; };

export function createService(db, { origin = "https://amigo-invisible-b52dd.web.app", mailEnabled = false, requireVerified = false } = {}) {
  const users = db.collection("accountProfiles");
  const handles = db.collection("accountUsernames");
  const games = db.collection("accountDraws");
  const invitations = db.collection("accountInvitations");
  const mail = db.collection("mail");
  const visibleProfile = profile => ({ ...profile, needsName: !hasConfiguredName(profile) });
  function requireName(profile) {
    requireValue(hasConfiguredName(profile), "failed-precondition", "Escribí tu nombre para continuar.");
  }
  async function syncName(account) {
    const joined = await games.where("accessUids", "array-contains", account.uid).get();
    await Promise.all(joined.docs.map(doc => db.runTransaction(async tx => {
      const [gameSnapshot, profileSnapshot] = await Promise.all([tx.get(doc.ref), tx.get(users.doc(account.uid))]);
      const draw = gameSnapshot.data();
      const profile = profileSnapshot.data();
      if (!draw || draw.phase === "deleted" || !profile || !hasConfiguredName(profile)) return;
      const updates = {};
      if (Object.hasOwn(draw.members, account.uid) &&
          (draw.members[account.uid].name !== profile.name || draw.members[account.uid].nameConfigured !== true)) {
        updates.members = { ...draw.members, [account.uid]: { ...draw.members[account.uid], name: profile.name, nameConfigured: true } };
      }
      if (draw.ownerId === account.uid && draw.ownerName !== profile.name) updates.ownerName = profile.name;
      if (Object.keys(updates).length) tx.update(doc.ref, updates);
    })));
  }
  async function pendingInvitations(account) {
    const snapshot = await invitations.where("key", "==", emailKey(account.email)).get();
    return snapshot.docs.map(doc => doc.data()).filter(invite => invite.status === "pending");
  }
  async function profileFor(account) {
    const doc = await users.doc(account.uid).get();
    requireValue(doc.exists, "failed-precondition", "Elegí tu nombre de usuario para continuar.");
    const profile = doc.data();
    // Se conserva el email actual de Auth como fuente de verdad.
    return { ...profile, email: account.email };
  }
  async function ensureProfile(account) {
    return db.runTransaction(async tx => {
      const ref = users.doc(account.uid);
      const existing = await tx.get(ref);
      if (existing.exists) return { ...existing.data(), email: account.email };
      const base = usernameFromEmail(account.email);
      for (let index = 0; index < 100; index++) {
        const suffix = index ? `_${index + 1}` : "";
        const username = base.slice(0, 24 - suffix.length) + suffix;
        const handleRef = handles.doc(username);
        const handle = await tx.get(handleRef);
        if (handle.exists && handle.data().uid !== account.uid) continue;
        const profile = { uid: account.uid, name: "", nameConfigured: false, username, email: account.email, createdAt: Date.now() };
        tx.set(handleRef, { uid: account.uid });
        tx.set(ref, profile);
        return profile;
      }
      throw new GameError("resource-exhausted", "No pudimos asignar tu usuario. Consultá con quien administra la app.");
    });
  }
  function invitationRecord(draw, invitation) {
    return { ...invitation, drawId: draw.id, title: draw.title, ownerName: draw.members[draw.ownerId]?.name || draw.ownerName, ownerId: draw.ownerId };
  }
  function mailRecord(draw, invitation) {
    const url = `${origin}/app/#invitacion/${draw.id}`;
    const subject = `Te invitaron a ${draw.title}`;
    return { to: [invitation.email], message: { subject,
      text: `${draw.ownerName} te invitó a «${draw.title}». Ingresá o creá una cuenta con este mismo email y aceptá la invitación: ${url}`,
      html: `<p>${escapeHtml(draw.ownerName)} te invitó a <strong>${escapeHtml(draw.title)}</strong>.</p><p>Ingresá o creá una cuenta con este mismo email y aceptá la invitación.</p><p><a href="${url}">Ver invitación</a></p>` },
      createdAt: Date.now() };
  }
  async function deliveries(draw) {
    if (!mailEnabled) return {};
    const result = {};
    await Promise.all(Object.keys(draw.invitations).map(async key => {
      const doc = await mail.doc(`${draw.id}_${key}`).get();
      const state = doc.data()?.delivery?.state;
      result[key] = state === "SUCCESS" ? "sent" : state === "ERROR" ? "error" : doc.exists ? "pending" : "not-sent";
    }));
    return result;
  }
  return async function execute(action, input, auth) {
    const account = requireAccount(auth, requireVerified);
    input ??= {};
    if (action === "ensureProfile") {
      const profile = await ensureProfile(account);
      if (hasConfiguredName(profile)) await syncName(account);
      return { profile: visibleProfile(profile), mailEnabled, requireVerified };
    }
    if (action === "setName") {
      const name = text(input.name, "Tu nombre");
      await db.runTransaction(async tx => {
        const previous = await tx.get(users.doc(account.uid));
        requireValue(previous.exists, "failed-precondition", "Volvé a ingresar para configurar tu nombre.");
        tx.update(previous.ref, { name, nameConfigured: true });
      });
      await syncName(account);
      return { profile: visibleProfile(await profileFor(account)) };
    }
    if (action === "saveProfile") {
      const name = text(input.name, "Tu nombre");
      const username = usernameKey(input.username);
      await db.runTransaction(async tx => {
        const [handle, existing] = await Promise.all([tx.get(handles.doc(username)), tx.get(users.doc(account.uid))]);
        requireValue(!handle.exists || handle.data().uid === account.uid, "already-exists", "Ese nombre de usuario ya está ocupado.");
        requireValue(!existing.exists || existing.data().username === username, "failed-precondition", "El nombre de usuario ya está definido para esta cuenta.");
        tx.set(handles.doc(username), { uid: account.uid });
        tx.set(users.doc(account.uid), { uid: account.uid, name, nameConfigured: true, username, email: account.email, createdAt: existing.data()?.createdAt ?? Date.now() });
      });
      return { profile: await profileFor(account) };
    }
    if (action === "session") {
      const doc = await users.doc(account.uid).get();
      return { profile: doc.exists ? { ...doc.data(), email: account.email } : null, mailEnabled, requireVerified };
    }
    if (action === "notifications") return { invitations: await pendingInvitations(account) };
    const profile = await profileFor(account);
    if (action === "dashboard") {
      const [mine, pending] = await Promise.all([
        games.where("accessUids", "array-contains", account.uid).get(),
        pendingInvitations(account),
      ]);
      return { games: mine.docs.filter(doc => doc.data().phase !== "deleted").map(doc => gameView(doc.data(), account.uid)).sort((a, b) => b.createdAt - a.createdAt),
        invitations: pending, mailEnabled };
    }
    if (action === "create") {
      requireName(profile);
      validId(input.requestId);
      const ref = games.doc(`${account.uid}_${input.requestId}`);
      await db.runTransaction(async tx => {
        const previous = await tx.get(ref);
        if (previous.exists) return;
        tx.create(ref, createGame(ref.id, profile, input, Date.now()));
      });
      return { id: ref.id };
    }
    const ref = games.doc(validId(input.drawId));
    if (action === "sharedInvitation") {
      return sharedInvitation((await ref.get()).data(), account);
    }
    if (action === "joinShared") {
      requireName(profile);
      await db.runTransaction(async tx => {
        const previous = await tx.get(ref);
        const draw = joinSharedGame(previous.data(), account, profile, Date.now());
        tx.set(ref, draw);
        const invitation = draw.invitations[emailKey(account.email)];
        if (invitation) tx.set(invitations.doc(`${ref.id}_${invitation.key}`), invitationRecord(draw, invitation));
      });
      return { accepted: true };
    }
    if (action === "delete") {
      await db.runTransaction(async tx => {
        const previous = await tx.get(ref);
        const draw = previous.data();
        requireValue(draw, "not-found", "No encontramos este sorteo.");
        requireValue(draw.ownerId === account.uid, "permission-denied", "Solo quien creó el sorteo puede eliminarlo.");
        // El marcador conserva solo la propiedad para reintentar la eliminación.
        tx.set(ref, { id: ref.id, ownerId: account.uid, phase: "deleted", deletedAt: draw.deletedAt ?? Date.now() });
      });
      // Limpiar en lotes permite borrar también sorteos con mucho historial.
      // Cada par invitación/correo se elimina atómicamente y puede reintentarse.
      const records = await invitations.where("drawId", "==", ref.id).get();
      for (let index = 0; index < records.docs.length; index += 200) {
        const batch = db.batch();
        for (const doc of records.docs.slice(index, index + 200)) {
          batch.delete(doc.ref);
          batch.delete(mail.doc(doc.id));
        }
        await batch.commit();
      }
      return { deleted: true };
    }
    if (action === "removeMember") {
      requireValue(typeof input.uid === "string" && input.uid.length > 0 && input.uid.length <= 128, "invalid-argument", "Participante inválido.");
      requireValue(["open", "drawn"].includes(input.expectedPhase), "invalid-argument", "Actualizá el sorteo antes de continuar.");
      let reset = false;
      await db.runTransaction(async tx => {
        const previous = await tx.get(ref);
        const draw = previous.data();
        const next = removeMember(draw, account.uid, input.uid, input.expectedPhase, Date.now());
        reset = draw.phase === "drawn" && next.phase === "open";
        tx.set(ref, next);
        for (const [key, invite] of Object.entries(next.invitations)) {
          if (invite.uid === input.uid && invite.status === "removed") {
            tx.set(invitations.doc(`${ref.id}_${key}`), invitationRecord(next, invite));
          }
        }
      });
      return { removed: true, reset };
    }
    if (action === "details") {
      const snapshot = await ref.get();
      const draw = snapshot.data();
      // Autorizar antes de consultar información de envíos.
      const view = gameView(draw, account.uid);
      return view.isOwner ? gameView(draw, account.uid, await deliveries(draw)) : view;
    }
    if (action === "invite") {
      const targetInput = text(input.target, "Email o @usuario", 254);
      let target;
      if (targetInput.includes("@") && !targetInput.startsWith("@")) {
        target = { email: emailAddress(targetInput) };
      } else {
        const handle = await handles.doc(usernameKey(targetInput)).get();
        const targetProfile = handle.exists ? await users.doc(handle.data().uid).get() : null;
        requireValue(targetProfile?.exists, "not-found", "No encontramos ese usuario. También podés invitar por email.");
        target = targetProfile.data();
      }
      requireValue(target.email !== account.email, "invalid-argument", "Ya sos el organizador. Podés elegir participar al crear el sorteo.");
      const recordId = `${ref.id}_${emailKey(target.email)}`;
      await db.runTransaction(async tx => {
        const previous = await tx.get(ref);
        const result = invitePerson(previous.data(), account.uid, target, Date.now());
        if (result.unchanged) return;
        tx.set(ref, result.draw);
        tx.set(invitations.doc(recordId), invitationRecord(result.draw, result.invitation));
        if (mailEnabled) tx.set(mail.doc(recordId), mailRecord(result.draw, result.invitation));
      });
      return { invited: true, mailEnabled };
    }
    if (action === "answer") {
      requireValue(typeof input.accept === "boolean", "invalid-argument", "Elegí aceptar o rechazar.");
      if (input.accept) requireName(profile);
      await db.runTransaction(async tx => {
        const previous = await tx.get(ref);
        const draw = answerInvitation(previous.data(), account, profile, input.accept);
        tx.set(ref, draw);
        tx.set(invitations.doc(`${ref.id}_${emailKey(account.email)}`), invitationRecord(draw, draw.invitations[emailKey(account.email)]));
      });
      return { accepted: input.accept };
    }
    if (action === "withdraw") {
      requireValue(typeof input.key === "string" && /^[a-f0-9]{64}$/u.test(input.key), "invalid-argument", "Invitación inválida.");
      await db.runTransaction(async tx => {
        const previous = await tx.get(ref);
        const draw = withdrawInvitation(previous.data(), account.uid, input.key);
        tx.set(ref, draw);
        tx.set(invitations.doc(`${ref.id}_${input.key}`), invitationRecord(draw, draw.invitations[input.key]));
      });
      return { withdrawn: true };
    }
    if (action === "resend") {
      requireValue(mailEnabled, "failed-precondition", "Todavía no está configurado el envío de invitaciones por email.");
      requireValue(typeof input.key === "string" && /^[a-f0-9]{64}$/u.test(input.key), "invalid-argument", "Invitación inválida.");
      await db.runTransaction(async tx => {
        const previous = await tx.get(ref);
        const draw = previous.data();
        const invitation = draw?.invitations[input.key];
        const outboxRef = mail.doc(`${ref.id}_${input.key}`);
        const outbox = await tx.get(outboxRef);
        requireValue(draw?.ownerId === account.uid, "permission-denied", "Solo quien creó el sorteo puede reenviar.");
        requireValue(draw.phase === "open" && invitation?.status === "pending", "failed-precondition", "La invitación ya no está pendiente.");
        requireValue(!outbox.exists || Date.now() - outbox.data().createdAt > 60000, "resource-exhausted", "Esperá un minuto antes de reenviar.");
        tx.set(outboxRef, mailRecord(draw, invitation));
      });
      return { queued: true };
    }
    if (action === "launch") {
      requireName(profile);
      await db.runTransaction(async tx => {
        const previous = await tx.get(ref);
        const draw = previous.data();
        if (draw?.ownerId === account.uid && draw.phase === "drawn") return;
        tx.set(ref, launchGame(draw, account.uid, Date.now()));
      });
      return { launched: true };
    }
    throw new GameError("invalid-argument", "Esta acción no existe.");
  };
}
