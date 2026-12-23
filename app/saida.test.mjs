import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buscarRegistro, processarCaixa, criarFilaPedidos, _reiniciar } from "./saida.mjs";

function montar() {
  _reiniciar();
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "caixa-"));
  fs.mkdirSync(path.join(raiz, "pendentes"), { recursive: true });
  const pend = (nome, c) => fs.writeFileSync(path.join(raiz, "pendentes", nome), typeof c === "string" ? c : JSON.stringify(c));
  const ler = (pasta) => fs.readdirSync(path.join(raiz, pasta)).map((n) => ({ n, j: JSON.parse(fs.readFileSync(path.join(raiz, pasta, n), "utf8")) }));
  return { raiz, pend, ler };
}
const permitir = (item) => (item && item.destino === "ok@lid" && item.texto ? { jid: "ok@lid", responde_a: null } : { erro: "não permitido" });

test("processarCaixa: envia o permitido, recusa o resto, JSON quebrado e BOM", async () => {
  const { raiz, pend, ler } = montar();
  pend("a.json", { destino: "ok@lid", texto: "oi" });
  pend("b.json", { destino: "outro@lid", texto: "oi" });
  pend("c.json", "{quebrado");
  pend("d.json", "\uFEFF" + JSON.stringify({ destino: "ok@lid", texto: "bloco de notas" }));
  pend("e.json.tmp", "{}");
  const envios = [];
  const r = await processarCaixa(raiz, { permitir, enviar: async (m) => { envios.push(m); return `WA${envios.length}`; } });
  assert.deepEqual(r.map((x) => [x.arquivo, x.ok]), [["a.json", true], ["b.json", false], ["c.json", false], ["d.json", true]]);
  assert.deepEqual(envios.map((e) => e.jid), ["ok@lid", "ok@lid"]);
  assert.equal(ler("enviadas").find((x) => x.n.endsWith("_a.json")).j.enviado.id_whatsapp, "WA1");
  const err = Object.fromEntries(ler("erros").map((x) => [x.n.replace(/^\d+_/, ""), x.j]));
  assert.equal(err["b.json"].erro, "não permitido");
  assert.match(err["c.json"].erro, /JSON inválido/);
  assert.equal(err["c.json"].conteudo, "{quebrado");
  assert.deepEqual(fs.readdirSync(path.join(raiz, "pendentes")), ["e.json.tmp"]);
  assert.deepEqual(fs.readdirSync(path.join(raiz, "enviando")), []);
});

test("processarCaixa: falha no envio vai para erros; sobra em enviando não é reenviada", async () => {
  const { raiz, pend, ler } = montar();
  fs.mkdirSync(path.join(raiz, "enviando"));
  fs.writeFileSync(path.join(raiz, "enviando", "velho.json"), JSON.stringify({ destino: "ok@lid", texto: "x" }));
  pend("a.json", { destino: "ok@lid", texto: "oi" });
  let chamadas = 0;
  const r = await processarCaixa(raiz, { permitir, enviar: async () => { chamadas++; throw new Error("sem conexão"); } });
  assert.equal(chamadas, 1);
  assert.deepEqual(r.map((x) => x.ok), [false, false]);
  const err = ler("erros").map((x) => x.j.erro).sort();
  assert.match(err[0], /parou no meio/);
  assert.equal(err[1], "sem conexão");
});

test("buscarRegistro: procura nos arquivos do dia, do mais novo ao mais velho; id parcial não casa", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "entrada-"));
  fs.writeFileSync(path.join(dir, "2026-11-09.jsonl"), JSON.stringify({ id: "M1", chat: "1@g.us", tipo: "grupo" }) + "\nlixo\n");
  fs.writeFileSync(path.join(dir, "2026-11-10.jsonl"), JSON.stringify({ id: "M2", chat: "2@lid", tipo: "contato" }) + "\n");
  assert.equal(buscarRegistro(dir, "M1").chat, "1@g.us");
  assert.equal(buscarRegistro(dir, "M2").tipo, "contato");
  assert.equal(buscarRegistro(dir, "M"), null);
  assert.equal(buscarRegistro(path.join(dir, "nao_existe"), "M1"), null);
});

test("fila de pedidos de histórico: tick sobreposto não repete o mesmo pedido", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pedidos-"));
  fs.writeFileSync(path.join(dir, "a.json"), JSON.stringify({ chat: "222@lid" }));
  let soltar, chamadas = 0;
  const tick = criarFilaPedidos({ dir, resolver: () => ({ ancora: { id: "X" } }),
    buscar: () => { chamadas++; return new Promise((r) => { soltar = r; }); } });
  const t1 = tick();
  await new Promise((r) => setImmediate(r));
  await tick();
  soltar();
  await t1;
  assert.equal(chamadas, 1);
  assert.equal(fs.readdirSync(path.join(dir, "feitos")).length, 1);
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith(".json")), []);
});
