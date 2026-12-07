import { connectAccounts, friendlyError } from "./client.mjs";

const find = id => document.getElementById(id);
try {
  const familyAccess = localStorage.getItem("amigo-personal");
  find("family-link").hidden = !/^[a-f0-9]{64}$/u.test(familyAccess ?? "");
} catch {
  // Keep the family link hidden when local storage is unavailable.
}
const status = find("account-status");
const views = ["loading", "auth", "verify", "profile", "dashboard", "game"];
let client;
let profile;
let mailEnabled = false;
let registration = false;
let currentGame;
let generation = 0;
let busy = false;
let creationId;
let accountUid;
let refreshing = false;

function show(id) {
  for (const view of views) find(view).hidden = view !== id;
  const signedIn = Boolean(client?.auth.currentUser && !client.auth.currentUser.isAnonymous);
  find("account-footer").hidden = !signedIn;
  find("dashboard-link").hidden = !profile;
  find("account-name").textContent = profile?.name ?? "";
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
function setRegistration(value) {
  registration = value;
  find("auth-title").textContent = registration ? "Creá tu cuenta" : "Entrá a tus sorteos";
  find("auth-submit").textContent = registration ? "Crear cuenta" : "Entrar";
  find("toggle-auth").textContent = registration ? "Ya tengo cuenta" : "Crear una cuenta";
  find("password").autocomplete = registration ? "new-password" : "current-password";
}
function updateLaunch() {
  find("launch").disabled = busy || !currentGame || currentGame.phase !== "open" || currentGame.pending > 0 || currentGame.members.length < 2;
}
function invitationUrl(id) { return `${location.origin}/app/#invitacion/${id}`; }

function renderDashboard(data) {
  mailEnabled = data.mailEnabled;
  find("mail-notice").hidden = mailEnabled;
  find("my-username").textContent = `@${profile.username}`;
  const targetId = location.hash.split("/")[1];
  find("inbox-area").hidden = !data.invitations.length;
  const inbox = data.invitations.sort((a, b) => Number(b.drawId === targetId) - Number(a.drawId === targetId)).map(invite => {
    const item = element("li");
    item.append(element("h3", invite.title), element("p", `${invite.ownerName} te invitó a participar.`));
    const actions = element("div", null, "card-actions");
    actions.append(button("Aceptar invitación", async () => {
      await client.api("answer", { drawId: invite.drawId, accept: true });
      location.hash = `sorteo/${invite.drawId}`;
    }), button("Rechazar", async () => {
      await client.api("answer", { drawId: invite.drawId, accept: false });
      await loadDashboard();
    }, true));
    item.append(actions);
    return item;
  });
  find("inbox").replaceChildren(...inbox);
  find("empty-games").hidden = data.games.length > 0;
  find("games").replaceChildren(...data.games.map(game => {
    const item = element("li");
    item.append(element("h3", game.title), element("p", game.isOwner ? "Organizás vos" : `Organiza ${game.ownerName}`, "muted"),
      element("p", `${game.phase === "drawn" ? "Sorteado" : "Inscripción abierta"} · ${game.members.length} ${game.members.length === 1 ? "participante" : "participantes"}${game.pending ? ` · ${game.pending} ${game.pending === 1 ? "invitación pendiente" : "invitaciones pendientes"}` : ""}`));
    const link = element("a", game.phase === "drawn" && game.participating ? "Ver mi resultado" : "Abrir sorteo");
    link.href = `#sorteo/${game.id}`;
    item.append(link);
    return item;
  }));
  if (location.hash.startsWith("#invitacion/") && !data.invitations.some(invite => invite.drawId === targetId)) {
    const game = data.games.find(game => game.id === targetId);
    if (game) { location.hash = `sorteo/${game.id}`; return; }
    status.textContent = "No hay una invitación pendiente para este sorteo con tu email. Revisá la cuenta con la que ingresaste o consultá con quien te invitó.";
  }
  show("dashboard");
}
function renderGame(game) {
  currentGame = game;
  find("game-title").textContent = game.title;
  find("game-phase").textContent = game.phase === "drawn" ? "SORTEO REALIZADO" : "PREPARANDO LA SORPRESA";
  find("game-owner").textContent = game.isOwner ? "Organizás vos" : `Organiza ${game.ownerName}`;
  find("my-result").hidden = !game.recipient;
  find("recipient").textContent = game.recipient?.name ?? "";
  find("recipient-username").textContent = game.recipient ? `@${game.recipient.username}` : "";
  find("game-waiting").textContent = game.phase === "drawn" ? (game.participating ? "Guardá la sorpresa hasta el intercambio." : "Organizaste este sorteo sin participar.") : "Cuando todas las personas acepten, el organizador podrá lanzar el sorteo.";
  find("member-count").textContent = `(${game.members.length})`;
  find("members").replaceChildren(...game.members.map(member => element("li", `${member.name} · @${member.username}`)));
  find("organizer").hidden = !game.isOwner;
  find("invite-area").hidden = game.phase !== "open";
  find("launch-area").hidden = game.phase !== "open";
  find("invitation-link").value = invitationUrl(game.id);
  find("empty-invitations").hidden = game.invitations.length > 0;
  const labels = { pending: "Pendiente de aceptar", accepted: "Aceptó", declined: "Rechazó", withdrawn: "Retirada" };
  const delivery = { "not-configured": "Email: envío sin configurar", "not-sent": "Email: sin enviar", pending: "Email: en cola", sent: "Email: enviado", error: "Email: falló el envío" };
  find("invitations").replaceChildren(...game.invitations.map(invite => {
    const item = element("li");
    item.append(element("p", invite.username ? `@${invite.username}` : invite.email), element("p", labels[invite.status], "muted"));
    if (invite.status === "pending") {
      item.append(element("p", delivery[invite.delivery], "muted"));
      if (game.phase === "open") {
        const actions = element("div", null, "card-actions");
        actions.append(button("Retirar invitación", async () => {
          if (!window.confirm(`¿Retirar la invitación de ${invite.username ? `@${invite.username}` : invite.email}?`)) return;
          await client.api("withdraw", { drawId: game.id, key: invite.key });
          await loadGame(game.id);
        }, true));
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
  find("launch-hint").textContent = game.pending ? `Faltan ${game.pending} respuestas. Podés esperar o retirar las invitaciones pendientes.` : game.members.length < 2 ? "Necesitás al menos dos participantes confirmados." : "Todos confirmaron. Ya podés lanzar el sorteo.";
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
  const game = await client.api("details", { drawId: id });
  if (current === generation) renderGame(game);
}
async function route() {
  ++generation;
  currentGame = undefined;
  if (!profile) return;
  const [mode, id] = location.hash.slice(1).split("/");
  if (mode === "sorteo" && id) await loadGame(id);
  else await loadDashboard();
}
async function loadAccount(user) {
  const current = ++generation;
  profile = undefined;
  currentGame = undefined;
  if (user?.uid !== accountUid) {
    creationId = undefined;
    find("profile-form").reset();
    find("create-form").reset();
    find("invite-form").reset();
    find("create-area").open = false;
  }
  accountUid = user?.uid;
  if (!user || user.isAnonymous) { show("auth"); return; }
  show("loading");
  find("retry-account").hidden = true;
  try {
    const session = await client.api("session");
    if (current !== generation) return;
    mailEnabled = session.mailEnabled;
    profile = session.profile;
    if (!profile) {
      find("display-name").value = user.displayName ?? "";
      show("profile");
    } else await route();
  } catch (error) {
    if (current !== generation) return;
    if (error.code === "functions/failed-precondition" && !user.emailVerified) show("verify");
    else { show("loading"); find("retry-account").hidden = false; status.textContent = friendlyError(error); }
  }
}

onSubmit("auth-form", async () => {
  const email = find("email").value.trim();
  const password = find("password").value;
  if (registration) await client.createUserWithEmailAndPassword(client.auth, email, password);
  else await client.signInWithEmailAndPassword(client.auth, email, password);
  find("password").value = "";
});
find("toggle-auth").onclick = () => {
  setRegistration(!registration);
  status.textContent = "";
};
find("google").onclick = () => run(async () => {
  const provider = new client.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  await client.signInWithPopup(client.auth, provider);
});
find("reset-password").onclick = () => run(async () => {
  const email = find("email");
  if (!email.reportValidity() || !email.value.trim()) { email.focus(); status.textContent = "Escribí tu email para recuperar la contraseña."; return; }
  await client.sendPasswordResetEmail(client.auth, email.value.trim(), { url: `${location.origin}/app/` });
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
onSubmit("profile-form", async () => {
  const data = await client.api("saveProfile", { name: find("display-name").value, username: find("username").value });
  profile = data.profile;
  await route();
});
onSubmit("create-form", async () => {
  creationId ??= crypto.randomUUID();
  const data = await client.api("create", { requestId: creationId, title: find("draw-title").value, participate: find("participate").checked });
  creationId = undefined;
  find("create-form").reset();
  location.hash = `sorteo/${data.id}`;
});
onSubmit("invite-form", async () => {
  const result = await client.api("invite", { drawId: currentGame.id, target: find("invite-target").value });
  find("invite-form").reset();
  await loadGame(currentGame.id);
  status.textContent = result.mailEnabled ? "Invitación creada. El email quedó en cola de envío." : "Invitación creada en la app. Podés compartir el enlace; el envío por email todavía no está configurado.";
});
find("launch").onclick = () => run(async () => {
  if (!window.confirm(`¿Lanzar «${currentGame.title}» entre ${currentGame.members.length} personas? Este sorteo no se podrá modificar.`)) return;
  await client.api("launch", { drawId: currentGame.id });
  await loadGame(currentGame.id);
});
find("copy-invitation").onclick = () => run(async () => {
  try { await navigator.clipboard.writeText(find("invitation-link").value); status.textContent = "Enlace copiado. Solo podrán aceptar los emails que invitaste."; }
  catch { find("invitation-link").select(); status.textContent = "Copiá el enlace seleccionado."; }
});
find("refresh-dashboard").onclick = () => run(loadDashboard);
find("refresh-game").onclick = () => run(() => loadGame(currentGame.id));
find("account-signout").onclick = () => run(async () => {
  await client.signOut(client.auth);
  history.replaceState(null, "", location.pathname);
  profile = undefined;
  find("auth-form").reset();
  setRegistration(false);
  status.textContent = "";
});
find("retry-account").onclick = () => run(() => loadAccount(client.auth.currentUser));
window.addEventListener("hashchange", () => { void run(route); });

async function refreshVisible() {
  if (busy || refreshing || !profile || document.visibilityState !== "visible") return;
  refreshing = true;
  const current = generation;
  try {
    if (!find("game").hidden && currentGame) await loadGame(currentGame.id);
    else if (!find("dashboard").hidden) await loadDashboard();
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
