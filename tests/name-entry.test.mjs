import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("ingreso familiar por nombre desde sesiones independientes", async t => {
  const directory = await mkdtemp(join(tmpdir(), "amigo-entry-test-"));
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const server = spawn(process.execPath, ["local/server.mjs"], {
    cwd: new URL("../", import.meta.url),
    env: { ...process.env, AMIGO_LOCAL_PORT: String(port), AMIGO_LOCAL_DATA: join(directory, "data.json") },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  t.after(async () => {
    if (server.exitCode === null) {
      const exited = once(server, "exit");
      server.kill();
      await exited;
    }
    await rm(directory, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("El servidor no inició.")), 5000);
    server.stdout.once("data", () => { clearTimeout(timeout); resolve(); });
    server.once("error", error => { clearTimeout(timeout); reject(error); });
    server.once("exit", code => { clearTimeout(timeout); reject(new Error(`Servidor cerrado: ${code}`)); });
  });
  async function request(path, body, token) {
    const response = await fetch(`http://127.0.0.1:${port}/api/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }
  const admin = (await request("enter", { name: "admin1" })).data.token;
  const ana = (await request("register", { name: "Ana Pérez" })).data.token;
  const bruno = (await request("register", { name: "Bruno" })).data.token;

  await t.test("otra sesión obtiene el mismo participante sin token previo", async () => {
    const result = await request("enter", { name: "  ANA   PE\u0301REZ  " });
    assert.equal(result.status, 200);
    assert.equal(result.data.token, ana);
  });
  await t.test("se puede cambiar aunque se envíe un token anterior", async () => {
    const result = await request("enter", { name: "Bruno" }, ana);
    assert.equal(result.data.token, bruno);
  });
  await t.test("un error de escritura no registra otra persona", async () => {
    assert.equal((await request("enter", { name: "Ana Perze" })).status, 404);
    const roster = await request("admin", undefined, admin);
    assert.deepEqual(roster.data.names, ["Ana Pérez", "Bruno"]);
  });
  await t.test("registrar un nombre existente no lo duplica", async () => {
    assert.equal((await request("register", { name: "ana pérez" })).data.token, ana);
    assert.equal((await request("admin", undefined, admin)).data.names.length, 2);
  });
  await t.test("el resultado sigue disponible al ingresar desde otra sesión", async () => {
    assert.equal((await request("draw", { selected: ["Ana Pérez", "Bruno"], previousAudit: null }, admin)).status, 200);
    const access = (await request("enter", { name: "Ana Pérez" })).data.token;
    const participant = await request("participant", undefined, access);
    assert.equal(participant.data.name, "Ana Pérez");
    assert.equal(participant.data.recipient, "Bruno");
  });
});
