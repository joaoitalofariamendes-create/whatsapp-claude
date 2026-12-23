import test from "node:test";
import assert from "node:assert/strict";
import { motivoAlerta, criarAlerta } from "./alerta.mjs";

const CFG = { contatos: ["Dario ACME", "Bento Corp ACME"], grupos: ["Obra Central"], palavras: ["urgente", "NF", "romaneio"], intervalo_min: 10 };
const rec = (o) => ({ id: "x", chat: "c1", tipo: "contato", nome: "Fulano ACME", hora: "10:05:00", texto: "oi", ...o });

test("motivo: contato, grupo (sem acento), menção, palavra, nada", () => {
  assert.equal(motivoAlerta(rec({ nome: "Dario ACME" }), CFG), "contato");
  assert.equal(motivoAlerta(rec({ tipo: "grupo", nome: "obra central" }), CFG), "grupo");
  assert.equal(motivoAlerta(rec({ tipo: "grupo", nome: "Outro", mencao: true }), CFG), "menção");
  assert.equal(motivoAlerta(rec({ texto: "É URGENTE" }), CFG), '"urgente"');
  assert.equal(motivoAlerta(rec({ texto: "segue a nf" }), CFG), '"NF"');
  assert.equal(motivoAlerta(rec({ texto: "conferência" }), CFG), null);
  assert.equal(motivoAlerta(rec({ nome: "Dario ACME", deMim: true }), CFG), null);
  const P = { contatos: ["André*", "Mateo*"] };
  assert.equal(motivoAlerta(rec({ nome: "Andre Projetos ACME" }), P), "contato");
  assert.equal(motivoAlerta(rec({ nome: "Mateo Silva ACME" }), P), "contato");
  assert.equal(motivoAlerta(rec({ nome: "Carlos André ACME" }), P), null);
  assert.equal(motivoAlerta(rec({ nome: "Dario ACME", atualiza: true }), CFG), null);
});

test("junta rajada da mesma conversa e conta as seguradas", async () => {
  let t = 0; const enviados = [];
  const alerta = criarAlerta({ cfg: CFG, enviar: async (s) => enviados.push(s), agora: () => t });
  assert.equal(await alerta(rec({ nome: "Dario ACME" })), true);
  t = 60000; assert.equal(await alerta(rec({ nome: "Dario ACME" })), false);
  assert.equal(await alerta(rec({ nome: "Bento Corp ACME", chat: "c2" })), true);
  t = 11 * 60000; assert.equal(await alerta(rec({ nome: "Dario ACME", texto: "e aí?" })), true);
  assert.equal(enviados.length, 3);
  assert.match(enviados[2], /\+1 mensagem/);
  assert.equal(await alerta(rec({ texto: "nada" })), false);
});

test("falha no envio não derruba", async () => {
  const alerta = criarAlerta({ cfg: CFG, enviar: async () => { throw new Error("off"); } });
  assert.equal(await alerta(rec({ nome: "Dario ACME" })), false);
});

import { emHorario } from "./alerta.mjs";
test("horário do alerta", () => {
  const H = { dias: [1, 2, 3, 4, 5, 6], inicio: 7, fim: 19 };
  assert.equal(emHorario(new Date(2026, 10, 10, 10, 0), H), true);
  assert.equal(emHorario(new Date(2026, 10, 10, 19, 0), H), false);
  assert.equal(emHorario(new Date(2026, 10, 10, 6, 59), H), false);
  assert.equal(emHorario(new Date(2026, 10, 15, 10, 0), H), false);
  assert.equal(emHorario(new Date(2026, 10, 15, 10, 0), undefined), true);
});
test("pessoal nunca alerta, nem com palavra-chave ou contatos ['*']", () => {
  const rec = { tipo: "pessoal", nome: "❤️ Leo", chat: "777@lid", texto: "urgente, me liga", hora: "15:00:00" };
  assert.equal(motivoAlerta(rec, { contatos: ["*"], palavras: ["urgente"] }), null);
});
