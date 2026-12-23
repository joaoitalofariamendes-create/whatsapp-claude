import test from "node:test";
import assert from "node:assert/strict";
import { casaNome, criarAgenda, decidir, permitirEnvio } from "./regras.mjs";

const EU = { id: "5531900000000:7@s.whatsapp.net", lid: "111111:7@lid" };
const agendaBase = () => {
  const a = criarAgenda({}, { extras: ["*ACME*"] });
  a.atualizar([
    { id: "5531988887777@s.whatsapp.net", lid: "222@lid", name: "Carlos ACME Encarregado", notify: "Carlão" },
    { id: "5531977776666@s.whatsapp.net", name: "Tia Maria", notify: "ACME Maria" },
  ]);
  return a;
};
const msg = (remoteJid, extra = {}, conteudo = { conversation: "oi" }) => ({ key: { remoteJid, id: "X1", ...extra }, conteudo });

test("casaNome: exato, começa com, contém e todos", () => {
  assert.equal(casaNome("Carlos acme", ["*ACME*"]), true);
  assert.equal(casaNome("Gustavo", ["*ACME*"]), false);
  assert.equal(casaNome("Ána Lima", ["ana*"]), true);
  assert.equal(casaNome("Mariana", ["ana*"]), false);
  assert.equal(casaNome("Ana", ["Ana Lima"]), false);
  assert.equal(casaNome("Qualquer", ["*"]), true);
});

test("agenda: nome() só devolve contato ACME, pelo telefone e pelo LID; ignora o pushName; guarda também o pessoal", () => {
  const a = agendaBase();
  assert.equal(a.nome(["222@lid"]), "Carlos ACME Encarregado");
  assert.equal(a.nome(["5531988887777:3@s.whatsapp.net"]), "Carlos ACME Encarregado");
  assert.equal(a.nome(["5531977776666@s.whatsapp.net"]), null);
  assert.equal(a.nomeAgenda(["5531977776666@s.whatsapp.net"]), "Tia Maria");
  assert.deepEqual(a.dados().contatos.map((c) => c.nome).sort(), ["Carlos ACME Encarregado", "Tia Maria"]);
  a.atualizar([{ id: "5531900001111@s.whatsapp.net", notify: "Sem nome" }]);
  assert.equal(a.dados().contatos.length, 2);
});

test("agenda: contato renomeado sem ACME sai; atualização sem nome não muda nada", () => {
  const a = agendaBase();
  a.atualizar([{ id: "5531988887777@s.whatsapp.net", notify: "Outro" }]);
  assert.equal(a.nome(["222@lid"]), "Carlos ACME Encarregado");
  a.atualizar([{ id: "5531988887777@s.whatsapp.net", lid: "222@lid", name: "Carlos" }]);
  assert.equal(a.nome(["222@lid"]), null);
  assert.equal(a.nome(["5531988887777@s.whatsapp.net"]), null);
});

test("agenda: vínculo LID↔telefone (evento lid-mapping) estende contato conhecido; pessoal continua fora do trabalho", () => {
  const a = agendaBase();
  assert.equal(a.vincular("333@lid", "5531988887777@s.whatsapp.net"), true);
  assert.equal(a.nome(["333@lid"]), "Carlos ACME Encarregado");
  assert.equal(a.vincular("444@lid", "5531977776666@s.whatsapp.net"), true);
  assert.equal(a.nome(["444@lid"]), null);
  assert.equal(a.nomeAgenda(["444@lid"]), "Tia Maria");
  assert.equal(a.vincular("555@lid", "5531900001111@s.whatsapp.net"), false);
});

test("agenda: renomear sem ACME por UM identificador revoga todos os do contato", () => {
  const a = agendaBase();
  a.atualizar([{ id: "5531988887777@s.whatsapp.net", name: "Carlos pessoal" }]);
  assert.equal(a.nome(["222@lid"]), null);
  assert.equal(a.nome(["5531988887777@s.whatsapp.net"]), null);
  assert.equal(a.vincular("222@lid", "5531988887777@s.whatsapp.net"), false);
  assert.equal(a.nome(["222@lid"]), null);
  const b = agendaBase();
  b.atualizar([{ id: "222@lid", name: "Carlos" }]);
  assert.equal(b.nome(["5531988887777@s.whatsapp.net"]), null);
});

test("agenda: renomear para outro nome ACME vale para todos os identificadores", () => {
  const a = agendaBase();
  a.atualizar([{ id: "222@lid", name: "Carlos ACME Supervisor" }]);
  assert.equal(a.nome(["5531988887777@s.whatsapp.net"]), "Carlos ACME Supervisor");
});

test("agenda: salva e recarrega com os vínculos; arquivo antigo (só nomes) agrupa pelo nome", () => {
  const a = agendaBase();
  a.vincular("333@lid", "5531988887777@s.whatsapp.net");
  const b = criarAgenda(JSON.parse(JSON.stringify(a.dados())), { extras: ["*ACME*"] });
  b.atualizar([{ id: "333@lid", name: "Carlos" }]);
  assert.equal(b.nome(["222@lid"]), null);
  assert.equal(b.nome(["5531988887777@s.whatsapp.net"]), null);
  const velho = criarAgenda({ "222@lid": "Carlos ACME", "5531988887777@s.whatsapp.net": "Carlos ACME", "9@lid": "Ana ACME" }, { extras: ["*ACME*"] });
  velho.atualizar([{ id: "222@lid", name: "Carlos" }]);
  assert.equal(velho.nome(["5531988887777@s.whatsapp.net"]), null);
  assert.equal(velho.nome(["9@lid"]), "Ana ACME");
});

test("agenda: unir telefone e LID que estavam separados conta como mudança e a revogação vale após recarregar", () => {
  const a = criarAgenda({}, { extras: ["*ACME*"] });
  a.atualizar([{ id: "5531988887777@s.whatsapp.net", name: "Contato ACME" }]);
  a.atualizar([{ id: "222@lid", name: "Contato ACME" }]);
  assert.equal(a.atualizar([{ id: "5531988887777@s.whatsapp.net", lid: "222@lid", name: "Contato ACME" }]), true);
  const b = criarAgenda(JSON.parse(JSON.stringify(a.dados())), { extras: ["*ACME*"] });
  b.atualizar([{ id: "5531988887777@s.whatsapp.net", name: "Pessoal" }]);
  assert.equal(b.nome(["222@lid"]), null);
});

test("decidir: conversa individual só com contato ACME da agenda (LID ou telefone)", () => {
  const a = agendaBase();
  assert.deepEqual(decidir(msg("222@lid"), { agenda: a, eu: EU }), { tipo: "contato", chat: "222@lid", nome: "Carlos ACME Encarregado" });
  assert.equal(decidir(msg("999@lid", { remoteJidAlt: "5531988887777@s.whatsapp.net" }), { agenda: a, eu: EU }).tipo, "contato");
  assert.equal(decidir(msg("5531977776666@s.whatsapp.net"), { agenda: a, eu: EU }).tipo, "pessoal");
  assert.equal(decidir(msg("5531955554444@s.whatsapp.net"), { agenda: a, eu: EU }).tipo, "pessoal");
  assert.equal(decidir(msg("222@lid", { fromMe: true }), { agenda: a, eu: EU }).tipo, "contato");
});

test("decidir: grupo de trabalho entra inteiro (marcando a menção); grupo pessoal nunca, nem com @", () => {
  const a = agendaBase();
  const G = new Set(["123@g.us"]);
  const mencao = (jids) => ({ extendedTextMessage: { text: "@Dono vê isso", contextInfo: { mentionedJid: jids } } });
  assert.deepEqual(decidir(msg("123@g.us"), { agenda: a, eu: EU, grupos: G }), { tipo: "grupo", chat: "123@g.us", nome: null, mencao: false });
  assert.equal(decidir(msg("123@g.us", {}, mencao(["111111@lid"])), { agenda: a, eu: EU, grupos: G }).mencao, true);
  assert.equal(decidir(msg("123@g.us", { fromMe: true }), { agenda: a, eu: EU, grupos: G }).tipo, "grupo");
  assert.equal(decidir(msg("999@g.us", {}, mencao(["111111@lid"])), { agenda: a, eu: EU, grupos: G }), null);
  assert.equal(decidir(msg("999@g.us"), { agenda: a, eu: EU }), null);
  assert.equal(decidir(msg("status@broadcast"), { agenda: a, eu: EU, grupos: G }), null);
});

test("permitirEnvio: contato ACME ou colega; grupo de trabalho com ou sem menção", () => {
  const a = agendaBase();
  const regs = { M1: { id: "M1", chat: "123@g.us", tipo: "grupo" }, M2: { id: "M2", chat: "222@lid", tipo: "contato" } };
  const ctx = { agenda: a, buscarRegistro: (id) => regs[id] || null, grupos: new Set(["123@g.us"]) };
  assert.deepEqual(permitirEnvio({ destino: "222@lid", texto: "ok" }, ctx), { jid: "222@lid", responde_a: null });
  assert.equal(permitirEnvio({ destino: "5531977776666@s.whatsapp.net", texto: "ok" }, ctx).jid, "5531977776666@s.whatsapp.net");
  assert.match(permitirEnvio({ destino: "5531955554444@s.whatsapp.net", texto: "ok" }, ctx).erro, /agenda/);
  assert.deepEqual(permitirEnvio({ destino: "123@g.us", texto: "ok", id_da_mensagem_respondida: "M1" }, ctx), { jid: "123@g.us", responde_a: regs.M1 });
  assert.deepEqual(permitirEnvio({ destino: "123@g.us", texto: "ok" }, ctx), { jid: "123@g.us", responde_a: null });
  assert.match(permitirEnvio({ destino: "123@g.us", texto: "ok", id_da_mensagem_respondida: "M2" }, ctx).erro, /outro grupo/);
  assert.match(permitirEnvio({ destino: "456@g.us", texto: "ok" }, ctx).erro, /grupo de trabalho/);
  assert.equal(permitirEnvio({ destino: "777@lid", texto: "ok" }, { ...ctx, colegas: new Set(["777@lid"]) }).jid, "777@lid");
  assert.match(permitirEnvio({ destino: "456@g.us", texto: "ok", id_da_mensagem_respondida: "M1" }, ctx).erro, /grupo de trabalho/);
  assert.match(permitirEnvio({ destino: "222@lid", texto: "ok", id_da_mensagem_respondida: "M1" }, ctx).erro, /outra conversa/);
  assert.match(permitirEnvio({ destino: "222@lid", texto: "  " }, ctx).erro, /texto/);
  assert.match(permitirEnvio([1], ctx).erro, /objeto/);
});

test("permitirEnvio: grupo fora da lista atual recusa mesmo com registro legado", () => {
  const a = agendaBase();
  const regs = { L1: { id: "L1", chat: "999@g.us", tipo: "grupo" }, M1: { id: "M1", chat: "123@g.us", tipo: "grupo" } };
  const ctx = { agenda: a, buscarRegistro: (id) => regs[id] || null, grupos: new Set(["123@g.us"]) };
  assert.match(permitirEnvio({ destino: "999@g.us", texto: "ok", id_da_mensagem_respondida: "L1" }, ctx).erro, /grupo de trabalho/);
  assert.equal(permitirEnvio({ destino: "123@g.us", texto: "ok", id_da_mensagem_respondida: "M1" }, ctx).jid, "123@g.us");
});

test("agenda: contatos_trabalho entram sem ACME no nome (Joana*, sem acento); o resto não", () => {
  const a = criarAgenda({}, { extras: ["Joana*"] });
  a.atualizar([{ id: "1@s.whatsapp.net", name: "Joána Compras" }, { id: "2@s.whatsapp.net", name: "Tia Ana" }]);
  assert.equal(a.nome(["1@s.whatsapp.net"]), "Joána Compras");
  assert.equal(a.nome(["2@s.whatsapp.net"]), null);
  assert.equal(criarAgenda(a.dados(), { extras: ["Joana*"] }).nome(["1@s.whatsapp.net"]), "Joána Compras");
});

test("decidir: participante de grupo de trabalho entra sem estar na agenda; desconhecido vira pessoal", () => {
  const a = criarAgenda({}, { extras: ["*ACME*"] });
  const m = (chat, extra = {}) => ({ key: { remoteJid: chat, id: "X", ...extra }, conteudo: { conversation: "oi" }, pushName: "Jana" });
  const colegas = new Set(["5562999990000@s.whatsapp.net"]);
  assert.deepEqual(decidir(m("5562999990000@s.whatsapp.net"), { agenda: a, eu: EU, colegas }), { tipo: "contato", chat: "5562999990000@s.whatsapp.net", nome: "Jana (grupo de trabalho)" });
  assert.deepEqual(decidir(m("5562911112222@s.whatsapp.net"), { agenda: a, eu: EU, colegas }), { tipo: "pessoal", chat: "5562911112222@s.whatsapp.net", nome: "Jana" });
  assert.equal(decidir(m("5562999990000@s.whatsapp.net", { fromMe: true }), { agenda: a, eu: EU, colegas }).nome, "5562999990000 (grupo de trabalho)");
});

test("decidir: conversa pessoal leva o nome da agenda do Dono; grupo pessoal continua fora", () => {
  const a = criarAgenda({}, { extras: ["*ACME*"] });
  a.atualizar([{ id: "5562988880000@s.whatsapp.net", lid: "777@lid", name: "❤️ Leo" }]);
  const m = (chat, extra = {}) => ({ key: { remoteJid: chat, id: "X", ...extra }, conteudo: { audioMessage: {} }, pushName: "Victor" });
  assert.deepEqual(decidir(m("777@lid"), { agenda: a, eu: EU }), { tipo: "pessoal", chat: "777@lid", nome: "❤️ Leo" });
  assert.equal(decidir(m("777@lid", { fromMe: true }), { agenda: a, eu: EU }).nome, "❤️ Leo");
  assert.equal(decidir(m("999@g.us"), { agenda: a, eu: EU, grupos: new Set(["123@g.us"]) }), null);
  assert.equal(decidir(m("status@broadcast"), { agenda: a, eu: EU }), null);
});

test("nome(): LID com nome pessoal não esconde o telefone ACME ainda não vinculado", () => {
  const a = criarAgenda({}, { extras: ["*ACME*"] });
  a.atualizar([{ id: "555@lid", name: "Bruno pessoal" }, { id: "5531911112222@s.whatsapp.net", name: "Bruno ACME" }]);
  assert.equal(a.nome(["555@lid", "5531911112222@s.whatsapp.net"]), "Bruno ACME");
  assert.deepEqual(decidir(msg("555@lid", { remoteJidAlt: "5531911112222@s.whatsapp.net" }), { agenda: a, eu: EU }), { tipo: "contato", chat: "555@lid", nome: "Bruno ACME" });
  assert.equal(decidir(msg("555@lid"), { agenda: a, eu: EU }).nome, "Bruno pessoal");
});

test("todos_os_grupos (27/11): envio para grupo fora da lista só com a opção ligada", () => {
  const item = { destino: "999@g.us", texto: "oi" };
  const opc = { agenda: agendaBase(), buscarRegistro: () => null, grupos: new Set(["123@g.us"]) };
  assert.ok(permitirEnvio(item, opc).erro);
  assert.deepEqual(permitirEnvio(item, { ...opc, todosGrupos: true }), { jid: "999@g.us", responde_a: null });
  assert.equal(decidir(msg("999@g.us"), { agenda: agendaBase(), eu: EU, grupos: new Set() }), null);
  assert.equal(decidir(msg("999@g.us"), { agenda: agendaBase(), eu: EU, grupos: new Set(), todosGrupos: true }).grupo, true);
});
