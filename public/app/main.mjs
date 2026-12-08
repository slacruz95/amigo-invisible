import { connectAccounts, friendlyError, continueWithEmail } from "./client.mjs?v=3";

const find = id => document.getElementById(id);
try {
  const familyAccess = localStorage.getItem("amigo-personal");
  find("family-link").hidden = !/^[a-f0-9]{64}$/u.test(familyAccess ?? "");
} catch {
  // Keep the family link hidden when local storage is unavailable.
}
const status = find("account-status");
const views = ["loading", "auth", "verify", "dashboard", "game", "invitation", "notification-inbox", "name-setup"];
let client;
let profile;
let mailEnabled = false;
let currentGame;
let generation = 0;
let busy = false;
let creationId;
let accountUid;
let refreshing = false;
let pendingInvites = [];
let displayedInvitation;
let pendingNameAction;

function withName(action) {
  if (!profile.needsName) return action();
  ++generation;
  pendingNameAction = action;
  find("display-name").value = "";
  show("name-setup");
  find("display-name").focus();
}

function invitationRoute() {
  return /^#invitacion\/([a-zA-Z0-9_-]{1,100})$/u.exec(location.hash)?.[1];
}

function show(id) {
  for (const view of views) find(view).hidden = view !== id;
  const signedIn = Boolean(client?.auth.currentUser && !client.auth.currentUser.isAnonymous);
  find("account-footer").hidden = !signedIn;
  find("dashboard-link").hidden = !profile;
  find("notifications-link").hidden = !profile;
  find("account-name").textContent = profile ? profile.name && !profile.needsName ? profile.name : `@${profile.username}` : "";
  find("invitation-notice").hidden = !profile || !pendingInvites.length || id !== "game";
  if (id === "auth") updateAccessTitle();
  for (const [link, active] of [["dashboard-link", id === "dashboard" || id === "game"], ["notifications-link", id === "notification-inbox" || id === "invitation"]]) {
    if (active) find(link).setAttribute("aria-current", "page");
    else find(link).removeAttribute("aria-current");
  }
}
function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
}
function button(label, action, secondary = false) {
  const node = element("button", label, secondary ? "secondary" : "");
  node.type = "button";
  node.onclick = () => run(action);
  return node;
}
async function run(action) {
  if (busy) return;
  busy = true;
  status.textContent = "Procesando…";
  const buttons = [...document.querySelectorAll("button")].filter(node => !node.disabled);
  buttons.forEach(node => { node.disabled = true; });
  try {
    await action();
    if (status.textContent === "Procesando…") status.textContent = "";
  } catch (error) {
    status.textContent = friendlyError(error);
  } finally {
    busy = false;
    buttons.filter(node => node.isConnected).forEach(node => { node.disabled = false; });
    updateLaunch();
  }
}
function onSubmit(id, action) {
  find(id).onsubmit = event => { event.preventDefault(); void run(action); };
}
function updateAccessTitle() {
  const fromInvitation = Boolean(invitationRoute());
  find("auth-title").textContent = fromInvitation ? "Continuá para aceptar la invitación" : "Entrá a tus sorteos";
  find("auth-invitation-hint").hidden = !fromInvitation;
}
function updateLaunch() {
  find("launch").disabled = busy || !currentGame || currentGame.phase !== "open" || currentGame.pending > 0 || currentGame.missingNames > 0 || currentGame.members.length < 2;
}
function invitationUrl(id) { return `${location.origin}/app/#invitacion/${id}`; }

async function answerInvite(invite, accept) {
  if (accept && profile.needsName) return withName(() => answerInvite(invite, true));
  if (accept && invite.viaLink) await client.api("joinShared", { drawId: invite.drawId });
  else if (!invite.viaLink || invite.pending) await client.api("answer", { drawId: invite.drawId, accept });
  await loadNotifications();
  if (accept) location.hash = `sorteo/${invite.drawId}`;
  else {
    history.replaceState(null, "", "#invitaciones");
    await route();
  }
}
function invitationCard(invite) {
  const item = element("li");
  const title = element("h3");
  const link = element("a", invite.title, "invitation-title-link");
  link.href = `#invitacion/${invite.drawId}`;
  title.append(link);
  item.append(title, element("p", `Invita ${invite.ownerName}`, "muted"));
  const actions = element("div", null, "card-actions");
  actions.append(button("Aceptar", () => answerInvite(invite, true)), button("Rechazar", () => answerInvite(invite, false), true));
  item.append(actions);
  return item;
}
function updateNotifications(invitations) {
  pendingInvites = invitations;
  const count = invitations.length;
  find("notification-count").textContent = String(count);
  find("notification-count").hidden = !count;
  find("notifications-link").setAttribute("aria-label", count ? `Invitaciones: ${count} pendientes` : "Invitaciones");
  find("invitation-notice-text").textContent = count === 1 ? "Tenés una invitación pendiente." : `Tenés ${count} invitaciones pendientes.`;
  find("invitation-notice").hidden = !profile || !count || find("game").hidden;
  find("empty-notifications").hidden = count > 0;
  find("notification-list").replaceChildren(...invitations.map(invitationCard));
}
async function loadNotifications() {
  const current = generation;
  const data = await client.api("notifications");
  if (current === generation && profile) updateNotifications(data.invitations);
}
async function loadInvitation(id) {
  const current = generation;
  displayedInvitation = undefined;
  let failure;
  try {
    const invitation = await client.api("sharedInvitation", { drawId: id });
    if (current !== generation) return;
    if (invitation.member) {
      history.replaceState(null, "", `#sorteo/${id}`);
      await withName(() => loadGame(id));
      return;
    }
    displayedInvitation = { ...invitation, viaLink: true };
  } catch (error) {
    if (current !== generation) return;
    if (!["functions/not-found", "functions/permission-denied", "functions/failed-precondition"].includes(error.code)) throw error;
    failure = error;
  }
  find("invitation-title").textContent = displayedInvitation?.title ?? "No podés sumarte a este sorteo";
  find("invitation-description").textContent = displayedInvitation ? `${displayedInvitation.ownerName} te invita a participar.` : failure.message;
  find("invitation-actions").hidden = !displayedInvitation;
  find("decline-invitation").textContent = displayedInvitation?.pending ? "Rechazar" : "Ahora no";
  find("invitation-switch-account").hidden = failure?.code !== "functions/permission-denied";
  show("invitation");
}

function renderDashboard(data) {
  mailEnabled = data.mailEnabled;
  updateNotifications(data.invitations);
  find("mail-notice").hidden = mailEnabled;
  const targetId = location.hash.split("/")[1];
  find("inbox-area").hidden = !data.invitations.length;
  const inbox = [...data.invitations].sort((a, b) => Number(b.drawId === targetId) - Number(a.drawId === targetId)).map(invitationCard);
  find("inbox").replaceChildren(...inbox);
  find("empty-games").hidden = data.games.length > 0;
  find("games").replaceChildren(...data.games.map(game => {
    const item = element("li", null, "game-card");
    const heading = element("div", null, "card-heading");
    heading.append(element("span", game.phase === "drawn" ? "Sorteado" : "Abierto", `badge ${game.phase === "drawn" ? "badge-drawn" : ""}`));
    item.append(heading, element("h3", game.title), element("p", game.isOwner ? "Organizás vos" : `Organiza ${game.ownerName}`, "muted"));
    const footer = element("div", null, "card-bottom");
    const count = `${game.members.length} ${game.members.length === 1 ? "participante" : "participantes"}`;
    footer.append(element("span", `${count}${game.pending ? ` · ${game.pending} por confirmar` : ""}`, "muted"));
    const link = element("a", game.phase === "drawn" && game.participating ? "Ver mi resultado" : "Abrir sorteo");
    link.href = `#sorteo/${game.id}`;
    footer.append(link);
    item.append(footer);
    return item;
  }));
  show("dashboard");
}
function renderGame(game) {
  currentGame = game;
  find("game-title").textContent = game.title;
  find("game-owner").textContent = game.isOwner ? "Organizás vos" : `Organiza ${game.ownerName}`;
  find("my-result").hidden = !game.recipient;
  find("result-waiting").hidden = Boolean(game.recipient);
  find("recipient").textContent = game.recipient?.name || "";
  find("recipient").style.setProperty("--recipient-length", String(game.recipient?.name.length || 9));
  const waiting = find("game-waiting");
  waiting.textContent = !game.participating ? "Este sorteo no tiene una asignación para vos." : game.wasReset ? "Cambió la lista. Falta volver a sortear." : game.isOwner ? "Cuando estén todos, lanzá el sorteo." : "Esperando a que se realice el sorteo.";
  find("management-title").textContent = game.isOwner ? "Organizar sorteo" : "El grupo";
  find("member-count").textContent = `(${game.members.length})`;
  find("members").replaceChildren(...game.members.map(member => {
    const name = member.nameConfigured === false ? "Nombre pendiente" : member.name || "Nombre pendiente";
    const row = element("li");
    const avatar = element("span", name.slice(0, 1).toLocaleUpperCase("es"), "avatar");
    avatar.setAttribute("aria-hidden", "true");
    const identity = element("div");
    identity.append(element("span", name, "member-name"));
    row.append(avatar, identity);
    if (game.isOwner) {
      const remove = button("Quitar", async () => {
        const message = game.phase === "drawn"
          ? `¿Quitar a ${name}? Se anularán todas las asignaciones. El sorteo volverá a estar abierto y tendrás que lanzarlo de nuevo.`
          : `¿Quitar a ${name} de este sorteo?`;
        if (!window.confirm(message)) return;
        const result = await client.api("removeMember", { drawId: game.id, uid: member.uid, expectedPhase: game.phase });
        await loadGame(game.id);
        status.textContent = result.reset ? "Participante quitado. Las asignaciones se anularon; podés volver a sortear." : "Participante quitado.";
      }, true);
      remove.setAttribute("aria-label", `Quitar a ${name} (@${member.username})`);
      remove.classList.add("remove-member");
      row.append(remove);
    }
    return row;
  }));
  find("organizer").hidden = !game.isOwner;
  find("invite-area").hidden = game.phase !== "open";
  find("launch-area").hidden = game.phase !== "open";
  find("invitation-link").value = invitationUrl(game.id);
  find("mail-notice").hidden = mailEnabled;
  const visibleInvitations = game.invitations.filter(invite => ["pending", "declined"].includes(invite.status));
  find("pending-invitations").hidden = !visibleInvitations.length;
  const labels = { pending: "Por confirmar", declined: "Rechazada" };
  const delivery = { "not-configured": "Email: envío sin configurar", "not-sent": "Email: sin enviar", pending: "Email: en cola", sent: "Email: enviado", error: "Email: falló el envío" };
  find("invitations").replaceChildren(...visibleInvitations.map(invite => {
    const item = element("li");
    item.append(element("p", invite.username ? `@${invite.username}` : invite.email, "invite-name"), element("span", labels[invite.status], "badge"));
    if (invite.status === "pending") {
      if (mailEnabled) item.append(element("p", delivery[invite.delivery], "muted"));
      if (game.phase === "open") {
        const actions = element("div", null, "card-actions");
        const withdraw = button("Retirar", async () => {
          if (!window.confirm(`¿Retirar la invitación de ${invite.username ? `@${invite.username}` : invite.email}?`)) return;
          await client.api("withdraw", { drawId: game.id, key: invite.key });
          await loadGame(game.id);
        }, true);
        withdraw.setAttribute("aria-label", `Retirar invitación de ${invite.username ? `@${invite.username}` : invite.email}`);
        actions.append(withdraw);
        if (mailEnabled) actions.append(button("Reenviar email", async () => {
          await client.api("resend", { drawId: game.id, key: invite.key });
          await loadGame(game.id);
          status.textContent = "Email agregado a la cola de envío.";
        }, true));
        item.append(actions);
      }
    }
    return item;
  }));
  find("launch-hint").textContent = game.pending ? `${game.pending} ${game.pending === 1 ? "persona por confirmar" : "personas por confirmar"}.` : game.missingNames ? "Falta que todos ingresen su nombre." : game.members.length < 2 ? "Mínimo: dos participantes." : "Todo listo para sortear.";
  updateLaunch();
  show("game");
}
async function loadDashboard() {
  const current = generation;
  const data = await client.api("dashboard");
  if (current === generation) renderDashboard(data);
}
async function loadGame(id) {
  const current = generation;
  try {
    const game = await client.api("details", { drawId: id });
    if (current === generation) renderGame(game);
  } catch (error) {
    if (current !== generation) return;
    if (!["functions/not-found", "functions/permission-denied"].includes(error.code)) throw error;
    currentGame = undefined;
    find("recipient").textContent = "";
    find("my-result").hidden = true;
    history.replaceState(null, "", "#");
    await route();
    status.textContent = "Este sorteo ya no está disponible para tu cuenta.";
  }
}
async function route() {
  ++generation;
  pendingNameAction = undefined;
  currentGame = undefined;
  if (!profile) {
    if (!client?.auth.currentUser) show("auth");
    return;
  }
  const [mode, id] = location.hash.slice(1).split("/");
  const current = generation;
  if (mode === "invitacion" || mode === "invitaciones") {
    await loadNotifications();
    if (current !== generation) return;
    if (mode === "invitacion" && invitationRoute()) await loadInvitation(id);
    else show("notification-inbox");
  } else if (mode === "sorteo" && id) await withName(() => Promise.all([loadGame(id), loadNotifications()]));
  else await loadDashboard();
}
async function loadAccount(user) {
  const current = ++generation;
  profile = undefined;
  currentGame = undefined;
  displayedInvitation = undefined;
  pendingNameAction = undefined;
  updateNotifications([]);
  if (user?.uid !== accountUid) {
    creationId = undefined;
    find("create-form").reset();
    find("invite-form").reset();
    find("create-area").open = false;
  }
  accountUid = user?.uid;
  if (!user || user.isAnonymous) { show("auth"); return; }
  show("loading");
  find("retry-account").hidden = true;
  try {
    const session = await client.api("ensureProfile");
    if (current !== generation) return;
    mailEnabled = session.mailEnabled;
    profile = session.profile;
    await route();
  } catch (error) {
    if (current !== generation) return;
    if (error.code === "functions/failed-precondition" && !user.emailVerified) show("verify");
    else { show("loading"); find("retry-account").hidden = false; status.textContent = friendlyError(error); }
  }
}

onSubmit("auth-form", async () => {
  const email = find("email").value.trim();
  const password = find("password").value;
  await continueWithEmail(client, email, password);
  find("password").value = "";
});
find("google").onclick = () => run(async () => {
  const provider = new client.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  await client.signInWithPopup(client.auth, provider);
});
find("reset-password").onclick = () => run(async () => {
  const email = find("email");
  if (!email.reportValidity() || !email.value.trim()) { email.focus(); status.textContent = "Escribí tu email para recuperar la contraseña."; return; }
  await client.sendPasswordResetEmail(client.auth, email.value.trim(), { url: `${location.origin}/app/${invitationRoute() ? location.hash : ""}` });
  status.textContent = "Si ese email tiene cuenta, recibirás un enlace para recuperar la contraseña. Revisá también spam.";
});
find("resend-verification").onclick = () => run(async () => {
  await client.sendEmailVerification(client.auth.currentUser, { url: `${location.origin}/app/` });
  status.textContent = "Enviamos el enlace de confirmación. Revisá también spam.";
});
find("check-verification").onclick = () => run(async () => {
  await client.reload(client.auth.currentUser);
  await client.auth.currentUser.getIdToken(true);
  await loadAccount(client.auth.currentUser);
});
onSubmit("name-form", async () => {
  const data = await client.api("setName", { name: find("display-name").value });
  profile = data.profile;
  const action = pendingNameAction;
  pendingNameAction = undefined;
  await (action ? action() : route());
});
find("name-back").onclick = event => {
  event.preventDefault();
  void run(async () => {
    history.replaceState(null, "", "#");
    await route();
  });
};
onSubmit("create-form", () => withName(async () => {
  creationId ??= crypto.randomUUID();
  const data = await client.api("create", { requestId: creationId, title: find("draw-title").value, participate: find("participate").checked });
  creationId = undefined;
  find("create-form").reset();
  location.hash = `sorteo/${data.id}`;
}));
onSubmit("invite-form", async () => {
  const result = await client.api("invite", { drawId: currentGame.id, target: find("invite-target").value });
  find("invite-form").reset();
  await loadGame(currentGame.id);
  status.textContent = result.mailEnabled ? "Invitación creada. Email en cola." : "Invitación creada. Compartí el enlace para avisarle.";
});
find("launch").onclick = () => run(async () => {
  if (!window.confirm(`¿Lanzar «${currentGame.title}» entre ${currentGame.members.length} personas? Este sorteo no se podrá modificar.`)) return;
  await client.api("launch", { drawId: currentGame.id });
  await loadGame(currentGame.id);
});
find("copy-invitation").onclick = () => run(async () => {
  try { await navigator.clipboard.writeText(find("invitation-link").value); status.textContent = "Enlace copiado."; }
  catch {
    const input = find("invitation-link");
    input.closest("details").open = true;
    input.focus();
    input.select();
    status.textContent = "Copiá el enlace seleccionado.";
  }
});
find("refresh-dashboard").onclick = () => run(loadDashboard);
find("refresh-game").onclick = () => run(() => loadGame(currentGame.id));
find("delete-game").onclick = () => run(async () => {
  const game = currentGame;
  if (!window.confirm(`¿Eliminar «${game.title}»? Se borrarán sus participantes, invitaciones y resultados. No se puede deshacer.`)) return;
  await client.api("delete", { drawId: game.id });
  history.replaceState(null, "", "#");
  await route();
  status.textContent = "Sorteo eliminado.";
});
async function signOutAccount() {
  const invitationHash = invitationRoute() ? location.hash : "";
  await client.signOut(client.auth);
  history.replaceState(null, "", location.pathname + invitationHash);
  profile = undefined;
  find("auth-form").reset();
  updateAccessTitle();
  status.textContent = "";
}
find("account-signout").onclick = () => run(signOutAccount);
find("invitation-switch-account").onclick = () => run(signOutAccount);
find("accept-invitation").onclick = () => run(() => answerInvite(displayedInvitation, true));
find("decline-invitation").onclick = () => run(() => answerInvite(displayedInvitation, false));
find("retry-account").onclick = () => run(() => loadAccount(client.auth.currentUser));
window.addEventListener("hashchange", () => { void run(route); });

async function refreshVisible() {
  if (busy || refreshing || !profile || document.visibilityState !== "visible") return;
  refreshing = true;
  const current = generation;
  try {
    if (!find("game").hidden && currentGame) await Promise.all([loadGame(currentGame.id), loadNotifications()]);
    else if (!find("dashboard").hidden) await loadDashboard();
    else if (!find("invitation").hidden || !find("notification-inbox").hidden) {
      await loadNotifications();
      if (current === generation && invitationRoute()) await loadInvitation(invitationRoute());
    }
  } catch (error) {
    if (current === generation) status.textContent = friendlyError(error);
  } finally { refreshing = false; }
}
setInterval(() => { void refreshVisible(); }, 15000);
window.addEventListener("focus", () => { void refreshVisible(); });

try {
  client = await connectAccounts();
  client.onAuthStateChanged(client.auth, user => { void loadAccount(user); });
} catch (error) {
  show("loading");
  status.textContent = friendlyError(error);
}
