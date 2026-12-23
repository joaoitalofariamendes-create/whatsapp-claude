import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { criarReamostrador, criarFila, criarConversa, nivel, QUADRO } from "./voz.mjs";
import { criarChamadas, telefone, relato } from "./chamadas.mjs";

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

test("reamostrador: 24k -> 16k em pedaços = inteiro, mantém voz e corta o que passa de 8 kHz", () => {
  const tom = (hz) => Int16Array.from({ length: 24000 }, (_, i) => 10000 * Math.sin((2 * Math.PI * hz * i) / 24000));
  const inteiro = criarReamostrador()(tom(1000)), r = criarReamostrador(), t = tom(1000), partes = [];
  for (let i = 0; i < t.length; i += 777) partes.push(...r(t.subarray(i, i + 777)));
  assert.deepEqual(partes, [...inteiro]);
  assert.ok(Math.abs(inteiro.length - 16000) <= 2);
  assert.ok(Math.abs(nivel(inteiro.subarray(100)) - 7071) < 150);
  assert.ok(nivel(criarReamostrador()(tom(11000)).subarray(100)) < 200);
});

test("fila: silêncio sem fala, fala inteira na ordem, e cala na hora ao interromper", () => {
  const f = criarFila();
  assert.equal(nivel(f.read()), 0);
  f.por(new Int16Array(QUADRO + 10).fill(5));
  assert.equal(nivel(f.read()), 0);
  f.fechar();
  assert.equal(f.read()[0], 5);
  assert.deepEqual([...f.read().subarray(8, 12)], [5, 5, 0, 0]);
  f.por(new Int16Array(QUADRO * 5).fill(9)); f.limpar();
  assert.equal(nivel(f.read()), 0);
  assert.equal(f.restanteMs, 0);
});

test("telefone: DDD ganha 55, internacional exige +, nome e lixo não passam", () => {
  assert.equal(telefone("(62) 90000-1234"), "5562900001234");
  assert.equal(telefone("062 3333-4444"), "556233334444");
  assert.equal(telefone("+1 415 555 2671"), "14155552671");
  assert.equal(telefone("5562900001234"), "5562900001234");
  for (const ruim of ["190", "Hotel", "90000-1234", "62 9000x-1234", ""]) assert.equal(telefone(ruim), null);
});

class WSFalso { static ult; readyState = 1; enviados = [];
  constructor() { WSFalso.ult = this; queueMicrotask(() => { this.onopen(); this.chega({ setupComplete: {} }); }); }
  send(s) { this.enviados.push(JSON.parse(s)); } close() { this.readyState = 3; }
  chega(o) { this.onmessage({ data: JSON.stringify(o) }); } }

test("conversa: interrupção limpa a fila e encerrar_ligacao termina com o resultado", async () => {
  const fila = criarFila(), c = criarConversa({ chave: "k", prompt: "p", fila, WS: WSFalso });
  await c.abrir(); c.comecar(true);
  const ws = WSFalso.ult, som = Buffer.alloc(48000, 7).toString("base64");
  assert.match(ws.enviados[1].realtimeInput.text, /Cumprimente/);
  ws.chega({ serverContent: { modelTurn: { parts: [{ inlineData: { data: som } }] }, outputTranscription: { text: "Oi" } } });
  assert.ok(fila.restanteMs > 900);
  ws.chega({ serverContent: { interrupted: true, inputTranscription: { text: "alô" } } });
  assert.equal(fila.restanteMs, 0);
  ws.chega({ toolCall: { functionCalls: [{ id: "1", name: "encerrar_ligacao", args: { resultado: "resolvido", resumo: "ok" } }] } });
  const f = await c.fim;
  assert.deepEqual([f.motivo, f.resultado.resumo, f.falas], ["concluida", "ok", [{ quem: "assistente", texto: "Oi" }, { quem: "pessoa", texto: "alô" }]]);
});

test("conversa: sem cota no primeiro modelo abre no segundo; nos dois = erro antes de discar", async () => {
  const pedidos = [], semCota = (ruins) => class extends WSFalso { constructor() { super(); const s = this.send.bind(this);
    this.send = (x) => { const m = JSON.parse(x).setup?.model; if (m) { pedidos.push(m); if (ruins-- > 0) { this.chega = () => {}; this.onclose({ code: 1011, reason: "quota" }); return; } } s(x); }; } };
  await criarConversa({ chave: "k", prompt: "p", fila: criarFila(), WS: semCota(1) }).abrir();
  assert.deepEqual(pedidos, ["models/gemini-4-live", "models/gemini-3.8-live"]);
  const c = criarConversa({ chave: "k", prompt: "p", fila: criarFila(), WS: semCota(2) });
  await assert.rejects(c.abrir(), /quota/);
  assert.equal((await c.fim).motivo, "erro");
});

test("conversa: Gemini cai no meio = motivo erro, sem travar", async () => {
  const c = criarConversa({ chave: "k", prompt: "p", fila: criarFila(), WS: WSFalso });
  await c.abrir(); c.comecar(true);
  WSFalso.ult.onclose({ code: 1011, reason: "x" });
  assert.equal((await c.fim).motivo, "erro");
});

function montar(op = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lig_")), discadas = [], avisos = [], mgr = new EventEmitter();
  mgr.ringing = new Map(); mgr.destroy = async () => {};
  const novaCall = () => { const c = new EventEmitter(); c.state = {}; c.subscribe = () => {}; c.receiver = { subscribe: () => new EventEmitter() };
    c.desligou = 0; c.hangup = async () => { c.desligou++; }; return c; };
  mgr.place = async (jid) => { const c = novaCall(); discadas.push({ jid, c }); return c; };
  const conversa = () => { let r; const fim = new Promise((ok) => (r = ok)); return { fim, abrir: async () => {}, ouvir() {}, encerrar: (motivo) => r({ motivo, falas: [] }),
    comecar() { if (!op.demora) r({ motivo: "concluida", resultado: { resumo: "feito" }, falas: [{ quem: "pessoa", texto: "oi" }] }); } }; };
  const ch = criarChamadas({ dir, dono: "Dono", chave: "k", cfg: { atender_apos_s: 0.05, ...op.cfg }, conversa, resumo: async () => "resumo",
    voip: { createCallManager: () => mgr, CallStatus: { Active: "active" }, entersState: op.entra || (async () => {}), createAudioPlayer: () => Object.assign(new EventEmitter(), { play() {}, stop() {} }) },
    avisarDono: async (t) => avisos.push(t), resolver: async (d) => (d === "ruim" ? { erro: "sem WhatsApp" } : { jid: "55@s.whatsapp.net" }) });
  const pedir = (id, p) => fs.writeFileSync(path.join(dir, "pendentes", `lig_${id}.json`), JSON.stringify({ destino: "x", objetivo: "teste", nome: "Ana", pedido_em: Date.now(), ...p }));
  const ler = (id) => JSON.parse(fs.readFileSync(path.join(dir, `lig_${id}.json`), "utf8"));
  const tocar = (id = "C1", extra = {}) => { let aceitas = 0; const o = { id, caller: "9@lid", name: "Zé", isGroup: false, accept: async () => { aceitas++; return novaCall(); }, ...extra };
    mgr.ringing.set(id, o); mgr.emit("incoming", o); return () => aceitas; };
  return { dir, ch, mgr, discadas, avisos, pedir, ler, tocar };
}

test("ligar: disca uma vez, desliga no fim, grava resultado e avisa o dono", async () => {
  const m = montar(); await m.ch.conectar({});
  m.pedir("1"); await m.ch.tick(); await m.ch.tick();
  assert.equal(m.discadas.length, 1);
  assert.equal(m.discadas[0].c.desligou, 1);
  assert.equal(m.ler("1").status, "concluida");
  assert.deepEqual(m.avisos, ["📞 Liguei para Ana\nfeito"]);
});

test("ligar: não disca com destino ruim, pedido velho, limite do dia ou desligado", async () => {
  const m = montar({ cfg: { max_por_dia: 1 } }); await m.ch.conectar({});
  m.pedir("1", { destino: "ruim" }); await m.ch.tick();
  m.pedir("2", { pedido_em: Date.now() - 6 * 60000 }); await m.ch.tick();
  assert.equal(m.discadas.length, 0);
  m.pedir("3"); await m.ch.tick(); m.pedir("4"); await m.ch.tick();
  assert.equal(m.discadas.length, 1);
  assert.match(m.ler("4").erro, /limite de 1/);
  assert.match(relato(m.ler("4")), /Não cheguei a ligar/);
  const d = montar({ cfg: { ligar: false } }); await d.ch.conectar({}); d.pedir("1"); await d.ch.tick();
  assert.equal(d.discadas.length, 0);
});

test("ligar: ninguém atende = nao_atendeu e desliga", async () => {
  const m = montar({ entra: async () => { throw new Error("tempo"); } }); await m.ch.conectar({});
  m.pedir("1"); await m.ch.tick();
  assert.equal(m.ler("1").status, "nao_atendeu");
  assert.equal(m.discadas[0].c.desligou, 1);
});

test("desligar no meio encerra a ligação", async () => {
  const m = montar({ demora: true }); await m.ch.conectar({});
  m.pedir("1"); const t = m.ch.tick(); await espera(50);
  fs.writeFileSync(path.join(m.dir, "lig_1.desligar"), ""); await t;
  assert.equal(m.ler("1").motivo, "cancelada");
  assert.match(relato(m.ler("1")), /cancelada/);
});

test("atender: só depois da espera, e nunca se o dono pegou, se é grupo ou se está desligado", async () => {
  const m = montar(); await m.ch.conectar({});
  const a = m.tocar(); assert.equal(a(), 0); await espera(150); assert.equal(a(), 1);
  assert.match(m.avisos[0], /Atendi Zé/);
  const b = m.tocar("C2"); m.mgr.emit("endedElsewhere", "C2", "accepted", {}); await espera(120); assert.equal(b(), 0);
  const g = m.tocar("C3", { isGroup: true }); await espera(120); assert.equal(g(), 0);
  fs.writeFileSync(path.join(m.dir, "atendimento.json"), JSON.stringify({ ativo: false }));
  const d = m.tocar("C4"); await espera(120); assert.equal(d(), 0);
});

test("ponte reiniciou no meio: ligação antiga vira erro, não fica em andamento", () => {
  const m = montar();
  fs.writeFileSync(path.join(m.dir, "lig_9.json"), JSON.stringify({ id: "lig_9", status: "em_andamento" }));
  criarChamadas({ dir: m.dir, voip: {}, dono: "Dono" });
  assert.equal(m.ler("9").status, "erro");
});
