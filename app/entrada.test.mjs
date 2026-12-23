import test from "node:test";
import assert from "node:assert/strict";
import { criarAgenda } from "./regras.mjs";
import { criarEntrada, releituraAgenda, falhaDeAgenda, criarLog, chavesAusentes } from "./entrada.mjs";

const EU = { id: "5531900000000:7@s.whatsapp.net", lid: "111111:7@lid" };
const mencao = (id) => ({ key: { remoteJid: "123@g.us", id, participant: "9@lid" }, messageTimestamp: 1794826800,
  message: { extendedTextMessage: { text: "@Dono", contextInfo: { mentionedJid: ["111111@lid"] } } } });
const doLid = (id, lid = "222@lid") => ({ key: { remoteJid: lid, id }, messageTimestamp: 1794826800, message: { conversation: "oi" } });

test("mesma menção pelo histórico e ao vivo, com o nome do grupo ainda chegando: grava uma vez (achado 3)", async () => {
  let soltar;
  const gravados = [];
  const e = criarEntrada({ agenda: criarAgenda({}, { extras: ["*ACME*"] }), eu: () => EU, gravar: (r) => gravados.push(r), grupos: new Set(["123@g.us"]),
    nomeGrupo: () => new Promise((r) => { soltar = r; }) });
  const a = e.salvar(mencao("M1"), false);
  const b = e.salvar(mencao("M1"), true);
  soltar("Obra X");
  await Promise.all([a, b]);
  assert.equal(gravados.length, 1);
  assert.equal(gravados[0].nome, "Obra X");
  assert.equal(gravados[0].tipo, "grupo");
});

test("histórico por LID antes do contato e do vínculo: grava uma vez quando o vínculo chega (achado 2)", async () => {
  const agenda = criarAgenda({}, { extras: ["*ACME*"] });
  const gravados = [];
  const e = criarEntrada({ agenda, eu: () => EU, gravar: (r) => gravados.push(r), nomeGrupo: async () => "" });
  await e.salvar(doLid("H1"), false);
  assert.equal(gravados.length, 0);
  agenda.atualizar([{ id: "5531988887777@s.whatsapp.net", name: "Carlos ACME" }]);
  await e.reavaliar();
  assert.equal(gravados.length, 0);
  assert.equal(agenda.vincular("222@lid", "5531988887777@s.whatsapp.net"), true);
  await e.reavaliar();
  await e.reavaliar();
  assert.deepEqual(gravados.map((r) => [r.id, r.nome]), [["H1", "Carlos ACME"]]);
});

test("grupo fora da lista ao vivo não fica na espera; erro ao gravar libera o id para tentar de novo", async () => {
  const agenda = criarAgenda({}, { extras: ["*ACME*"] });
  agenda.atualizar([{ id: "222@lid", name: "Carlos ACME" }]);
  let falhar = true;
  const gravados = [];
  const e = criarEntrada({ agenda, eu: () => EU, nomeGrupo: async () => "",
    gravar: (r) => { if (falhar) throw new Error("disco"); gravados.push(r); } });
  await e.salvar({ ...mencao("V1"), key: { remoteJid: "999@g.us", id: "V1" } }, true);
  assert.equal(e.tamanhoEspera(), 0);
  await assert.rejects(e.salvar(doLid("V2"), true), /disco/);
  falhar = false;
  assert.equal(await e.salvar(doLid("V2"), true), true);
  assert.equal(gravados.length, 1);
});

test("falha DEPOIS de gravar (log, gatilho) não libera o id: a cópia seguinte não grava de novo", async () => {
  const agenda = criarAgenda({}, { extras: ["*ACME*"] });
  agenda.atualizar([{ id: "222@lid", name: "Carlos ACME" }]);
  const gravados = [], depois = [];
  const e = criarEntrada({ agenda, eu: () => EU, nomeGrupo: async () => "", gravar: (r) => gravados.push(r),
    depois: (r, aoVivo) => { depois.push([r.id, aoVivo]); throw new Error("log"); } });
  await e.salvar(doLid("S1"), true);
  await e.salvar(doLid("S1"), false);
  assert.equal(gravados.length, 1);
  assert.deepEqual(depois, [["S1", true]]);
});

test("áudio de quem entra é baixado antes de gravar; falha no download grava o registro com o erro", async () => {
  const agenda = criarAgenda({}, { extras: ["*ACME*"] });
  agenda.atualizar([{ id: "222@lid", name: "Dario ACME" }]);
  const audio = (id) => ({ key: { remoteJid: "222@lid", id }, messageTimestamp: 1794826800,
    message: { audioMessage: { seconds: 12, ptt: true, mimetype: "audio/ogg; codecs=opus" } } });
  const gravados = [], baixados = [];
  let falhar = false;
  const e = criarEntrada({ agenda, eu: () => EU, nomeGrupo: async () => "", gravar: (r) => gravados.push(r),
    baixarMidia: async (msg, rec) => { if (falhar) throw new Error("rede"); baixados.push(msg.key.id); return `${rec.id}.ogg`; } });
  await e.salvar(audio("A1"), true);
  falhar = true;
  await e.salvar(audio("A2"), true);
  await e.salvar(doLid("T1"), true);
  assert.deepEqual(baixados, ["A1"]);
  assert.deepEqual(gravados.map((r) => [r.id, r.midia, r.arquivo || null, r.erro_midia || null]),
    [["A1", "audioMessage", "A1.ogg", null], ["A2", "audioMessage", null, "rede"], ["T1", null, null, null]]);
});

test("nomeMidia: ids diferentes nunca dão o mesmo arquivo, nem só por maiúscula", async () => {
  const { nomeMidia } = await import("./entrada.mjs");
  const nomes = ["A/B", "AB", "abc", "ABC", "3AD2596A9C57BE10BD6E"].map((i) => nomeMidia(i));
  assert.equal(new Set(nomes.map((n) => n.toLowerCase())).size, 5);
  assert.equal(nomeMidia("AB"), nomeMidia("AB"));
  assert.match(nomeMidia("A/B"), /^[0-9a-f]{64}\.ogg$/);
  assert.equal(nomeMidia("A/B", "jpg"), nomeMidia("A/B").replace(/\.ogg$/, ".jpg"));
});

test("imagem (28/11): baixa só do trabalho; pessoal nunca; do histórico só as recentes; falha grava o erro", async () => {
  const agenda = criarAgenda({}, { extras: ["*ACME*"] });
  agenda.atualizar([{ id: "222@lid", name: "Dario ACME" }, { id: "333@lid", name: "Tia Rosa" }]);
  const agora = Math.floor(Date.now() / 1000);
  const img = (id, de, ts = agora) => ({ key: { remoteJid: de, id }, messageTimestamp: ts,
    message: { imageMessage: { mimetype: "image/jpeg", caption: "nota" } } });
  const gravados = [], baixados = [];
  let falhar = false;
  const e = criarEntrada({ agenda, eu: () => EU, nomeGrupo: async () => "", gravar: (r) => gravados.push(r),
    baixarMidia: async (msg, rec) => { if (falhar) throw new Error("rede"); baixados.push(rec.id); return `${rec.id}.jpg`; } });
  await e.pronto("agenda"); await e.pronto("colegas");
  await e.salvar(img("I1", "222@lid"), true);
  await e.salvar(img("I2", "333@lid"), true);
  await e.salvar(img("I3", "222@lid", agora - 10 * 86400), false);
  await e.salvar(img("I4", "222@lid", agora - 3600), false);
  falhar = true;
  await e.salvar(img("I5", "222@lid"), true);
  assert.deepEqual(baixados, ["I1", "I4"]);
  assert.deepEqual(gravados.map((r) => [r.id, r.tipo, r.texto, r.arquivo || null, r.erro_midia || null]),
    [["I1", "contato", "nota", "I1.jpg", null], ["I2", "pessoal", "nota", null, null], ["I3", "contato", "nota", null, null],
     ["I4", "contato", "nota", "I4.jpg", null], ["I5", "contato", "nota", null, "rede"]]);
});

test("áudio já gravado sem arquivo, que volta pelo histórico: baixa e grava só uma linha de atualização", async () => {
  const agenda = criarAgenda({}, { extras: ["*ACME*"] });
  agenda.atualizar([{ id: "222@lid", name: "Dario ACME" }]);
  const audio = { key: { remoteJid: "222@lid", id: "AUD1" }, messageTimestamp: 1794826800,
    message: { audioMessage: { seconds: 9, ptt: true } } };
  const gravados = [];
  const e = criarEntrada({ agenda, eu: () => EU, nomeGrupo: async () => "", gravar: (r) => gravados.push(r),
    ja: new Set(["AUD1"]), semArquivo: new Set(["AUD1"]), baixarMidia: async (m, r) => `${r.id}.ogg` });
  assert.equal(await e.salvar(audio, false), true);
  assert.equal(await e.salvar(audio, false), false);
  assert.deepEqual(gravados, [{ id: "AUD1", atualiza: true, tipo: "contato", chat: "222@lid", data: gravados[0].data, arquivo: "AUD1.ogg" }]);
});

test("áudio legado de grupo FORA da lista que volta pelo histórico: não baixa nada", async () => {
  const audio = { key: { remoteJid: "999@g.us", id: "P1", participant: "9@lid" }, messageTimestamp: 1794826800,
    message: { audioMessage: { seconds: 5 } } };
  let baixou = 0;
  const gravados = [];
  const e = criarEntrada({ agenda: criarAgenda({}, { extras: ["*ACME*"] }), eu: () => EU, nomeGrupo: async () => "", gravar: (r) => gravados.push(r),
    grupos: new Set(["123@g.us"]), ja: new Set(["P1"]), semArquivo: new Set(["P1"]), baixarMidia: async () => { baixou++; return "x.ogg"; } });
  assert.equal(await e.salvar(audio, false), false);
  assert.equal(baixou, 0);
  assert.equal(gravados.length, 0);
});

test("áudio que falhou no download e volta pelo histórico na MESMA execução: baixa uma vez", async () => {
  const agenda = criarAgenda({}, { extras: ["*ACME*"] });
  agenda.atualizar([{ id: "222@lid", name: "Dario ACME" }]);
  const audio = { key: { remoteJid: "222@lid", id: "F1" }, messageTimestamp: 1794826800, message: { audioMessage: { seconds: 5 } } };
  let falhar = true, tentativas = 0;
  const gravados = [];
  const e = criarEntrada({ agenda, eu: () => EU, nomeGrupo: async () => "", gravar: (r) => gravados.push(r),
    baixarMidia: async (m, r) => { tentativas++; if (falhar) throw new Error("rede"); return `${r.id}.ogg`; } });
  await e.salvar(audio, true);
  falhar = false;
  await e.salvar(audio, false);
  await e.salvar(audio, false);
  assert.equal(tentativas, 2);
  assert.deepEqual(gravados.map((r) => [r.id, r.atualiza || false, r.arquivo || null]), [["F1", false, null], ["F1", true, "F1.ogg"]]);
});

test("pessoal: espera agenda/colegas; depois grava tipo pessoal com o nome da agenda e baixa o áudio", async () => {
  const agenda = criarAgenda({}, { extras: ["*ACME*"] });
  agenda.atualizar([{ id: "777@lid", name: "❤️ Leo" }]);
  const agora = Math.floor(Date.now() / 1000);
  const audio = (id, ts = agora) => ({ key: { remoteJid: "777@lid", id }, messageTimestamp: ts, pushName: "Victor", message: { audioMessage: { seconds: 30 } } });
  const gravados = [], baixados = [], depois = [];
  const e = criarEntrada({ agenda, eu: () => EU, nomeGrupo: async () => "", gravar: (r) => gravados.push(r),
    depois: (r, aoVivo) => depois.push([r.id, r.tipo, aoVivo]), baixarMidia: async (m, r) => { baixados.push(r.id); return `${r.id}.ogg`; } });
  await e.salvar(audio("P1"), false);
  await e.salvar(doLid("C1", "888@lid"), false);
  assert.equal(gravados.length, 0);
  agenda.atualizar([{ id: "888@lid", name: "Ana ACME" }]);
  await e.reavaliar();
  assert.deepEqual(gravados.map((r) => [r.id, r.tipo]), [["C1", "contato"]]);
  await e.pronto("colegas");
  assert.equal(gravados.length, 1);
  await e.pronto("agenda");
  await e.salvar(audio("P2"), true);
  await e.salvar(audio("P3", agora - 10 * 86400), false);
  assert.deepEqual(gravados.slice(1).map((r) => [r.id, r.tipo, r.nome, r.arquivo || null]),
    [["P1", "pessoal", "❤️ Leo", "P1.ogg"], ["P2", "pessoal", "❤️ Leo", "P2.ogg"], ["P3", "pessoal", "❤️ Leo", null]]);
  assert.deepEqual(baixados, ["P1", "P2"]);
  assert.deepEqual(depois.filter((d) => d[1] === "pessoal").map((d) => d[0]), ["P1", "P2", "P3"]);
  assert.equal(e.tamanhoEspera(), 0);
});

test("pessoal: só um dos dois prontos (metadata falhou ou agenda atrasada) mantém a espera; ACME chegando depois vira trabalho", async () => {
  for (const unico of ["agenda", "colegas"]) {
    const agenda = criarAgenda({}, { extras: ["*ACME*"] });
    const gravados = [];
    const e = criarEntrada({ agenda, eu: () => EU, nomeGrupo: async () => "", gravar: (r) => gravados.push(r) });
    await e.salvar(doLid("L1", "888@lid"), true);
    await e.pronto(unico);
    assert.equal(gravados.length, 0, unico);
    agenda.atualizar([{ id: "888@lid", name: "Bruno ACME" }]);
    await e.reavaliar();
    assert.deepEqual(gravados.map((r) => [r.id, r.tipo]), [["L1", "contato"]], unico);
  }
});

test("áudio pessoal já gravado sem arquivo que volta pelo histórico: antigo nunca baixa; recente só depois de pronto", async () => {
  const agenda = criarAgenda({}, { extras: ["*ACME*"] });
  agenda.atualizar([{ id: "777@lid", name: "❤️ Leo" }]);
  const agora = Math.floor(Date.now() / 1000);
  const audio = (id, ts) => ({ key: { remoteJid: "777@lid", id }, messageTimestamp: ts, message: { audioMessage: { seconds: 5 } } });
  const gravados = [], baixados = [];
  const e = criarEntrada({ agenda, eu: () => EU, nomeGrupo: async () => "", gravar: (r) => gravados.push(r),
    ja: new Set(["V1", "N1"]), semArquivo: new Set(["V1", "N1"]), baixarMidia: async (m, r) => { baixados.push(r.id); return `${r.id}.ogg`; } });
  assert.equal(await e.salvar(audio("N1", agora - 60), false), false);
  await e.pronto("agenda"); await e.pronto("colegas");
  assert.equal(await e.salvar(audio("V1", agora - 10 * 86400), false), false);
  assert.equal(await e.salvar(audio("V1", agora - 10 * 86400), false), false);
  assert.equal(await e.salvar(audio("N1", agora - 60), false), true);
  assert.deepEqual(baixados, ["N1"]);
  assert.deepEqual(gravados.map((r) => [r.id, r.tipo, r.atualiza]), [["N1", "pessoal", true]]);
});

test("releituraAgenda: sucesso solta o buffer ANTES de liberar e o contato do buffer vira trabalho", async () => {
  const agenda = criarAgenda({}, { extras: ["*ACME*"] });
  const gravados = [];
  const e = criarEntrada({ agenda, eu: () => EU, nomeGrupo: async () => "", gravar: (r) => gravados.push(r) });
  await e.pronto("colegas");
  await e.salvar(doLid("G1", "888@lid"), false);
  let falhas = 0, flushes = 0;
  const ok = await releituraAgenda({ entrada: e, falhas: () => falhas, resync: async () => {},
    flush: () => { flushes++; agenda.atualizar([{ id: "888@lid", name: "Ana ACME" }]); } });
  assert.equal(ok, true);
  assert.equal(flushes, 1);
  assert.deepEqual(gravados.map((r) => [r.id, r.tipo, r.nome]), [["G1", "contato", "Ana ACME"]]);
});

test("releituraAgenda: falha interna ou prazo grava o pessoal com a agenda salva; contato ACME salvo segue trabalho", async () => {
  for (const caso of ["falha interna", "prazo"]) {
    const agenda = criarAgenda({}, { extras: ["*ACME*"] });
    agenda.atualizar([{ id: "888@lid", name: "Ana ACME" }]);
    const gravados = [];
    let falhas = 0, flushes = 0;
    const e = criarEntrada({ agenda, eu: () => EU, nomeGrupo: async () => "", gravar: (r) => gravados.push(r) });
    await e.pronto("colegas");
    await e.salvar({ ...doLid("P1", "777@lid"), pushName: "Victor" }, false);
    await e.salvar(doLid("G1", "888@lid"), false);
    const r = releituraAgenda({ entrada: e, falhas: () => falhas, flush: () => flushes++,
      resync: async () => { if (caso === "prazo") throw new Error("prazo esgotado"); falhas += 2; } });
    if (caso === "prazo") await assert.rejects(r, /prazo/); else assert.equal(await r, false);
    assert.equal(flushes, 1, caso);
    assert.deepEqual(gravados.map((x) => [x.id, x.tipo, x.nome]).sort(), [["G1", "contato", "Ana ACME"], ["P1", "pessoal", "Victor"]], caso);
  }
});

test("falhaDeAgenda: só desistência/estacionamento da coleção de contatos", () => {
  assert.equal(falhaDeAgenda("failed to sync critical_unblock_low from v3, giving up"), true);
  assert.equal(falhaDeAgenda("critical_unblock_low blocked on missing key from v0, parking after 2 attempts"), true);
  assert.equal(falhaDeAgenda("failed to sync critical_unblock_low from v3, forcing snapshot retry"), false);
  assert.equal(falhaDeAgenda("failed to sync regular_high from v3, giving up"), false);
  assert.equal(falhaDeAgenda({ name: "critical_unblock_low" }), false);
});

test("criarLog: falha da agenda é contada em qualquer LOG (pino real, logger filho); LOG só filtra a impressão", () => {
  for (const nivel of [undefined, "warn", "error", "fatal", "silent", "debug"]) {
    let falhas = 0;
    const impresso = [];
    const log = criarLog(nivel || "silent", { aoFalharAgenda: () => { falhas++; }, saida: { write: (l) => impresso.push(JSON.parse(l).msg) } });
    const filho = log.child({ class: "chats" });
    filho.warn({ name: "critical_unblock_low" }, "failed to sync critical_unblock_low from v3, giving up");
    log.warn({ name: "critical_unblock_low" }, "critical_unblock_low blocked on missing key from v0, parking after 2 attempts");
    filho.info({}, "failed to sync critical_unblock_low from v3, forcing snapshot retry");
    filho.error({}, "erro qualquer");
    assert.equal(falhas, 2, String(nivel));
    const esperado = { warn: 3, debug: 4, error: 1, fatal: 0, silent: 0 }[nivel || "silent"];
    assert.equal(impresso.length, esperado, String(nivel));
  }
});

test("chave ausente da agenda: id tirado do erro que o Baileys loga (14/11, pedido ao celular)", () => {
  const erro = new Error('failed to find key "AAAAAQ+/z=" to decode mutation');
  const args = [{ name: "critical_unblock_low", error: erro.stack }, "critical_unblock_low blocked on missing key from v0, parking after 2 attempts"];
  assert.deepEqual(chavesAusentes(args), ["AAAAAQ+/z="]);
  assert.deepEqual(chavesAusentes(["outra coisa"]), []);
});

test("pessoal sem nome de agenda (14/11): mensagem do Dono usa o nome de perfil do outro lado, não o número", async () => {
  const gravados = [];
  const rotulos = new Map([["555@lid", "Lúcia"]]);
  const e = criarEntrada({ agenda: criarAgenda({}, { extras: ["*ACME*"] }), eu: () => EU, nomeGrupo: async () => "", gravar: (r) => gravados.push(r), rotulos });
  await e.pronto("colegas"); await e.pronto("agenda");
  const m = (id, remoteJid, fromMe, pushName) => ({ key: { remoteJid, id, fromMe }, messageTimestamp: 1794826800, pushName, message: { conversation: "oi" } });
  await e.salvar(m("A", "555@lid", true), false);
  await e.salvar(m("B", "666@lid", true), false);
  await e.salvar(m("C", "666@lid", false, "Marina"), false);
  await e.salvar(m("D", "666@lid", true), false);
  assert.deepEqual(gravados.map((r) => [r.id, r.nome]), [["A", "Lúcia"], ["B", "666"], ["C", "Marina"], ["D", "Marina"]]);
});

test("todos_os_grupos (27/11): grupo fora da lista grava como pessoal com grupo:true, nome do grupo e meuNome", async () => {
  const gravados = [];
  const base = { agenda: criarAgenda({}, { extras: ["*ACME*"] }), eu: () => EU, gravar: (r) => gravados.push(r), nomeGrupo: async () => "Família" };
  const sem = criarEntrada({ ...base });
  sem.pronto("agenda"); await sem.pronto("colegas");
  await sem.salvar({ key: { remoteJid: "999@g.us", id: "G0", participant: "9@lid" }, messageTimestamp: 1794826800, message: { conversation: "oi" } }, true);
  assert.equal(gravados.length, 0);
  const com = criarEntrada({ ...base, todosGrupos: true, meuNome: "Pedro" });
  com.pronto("agenda"); await com.pronto("colegas");
  await com.salvar({ key: { remoteJid: "999@g.us", id: "G1", participant: "9@lid" }, messageTimestamp: 1794826800, message: { conversation: "oi" } }, true);
  await com.salvar({ key: { remoteJid: "999@g.us", id: "G2", fromMe: true }, messageTimestamp: 1794826801, message: { conversation: "eu" } }, true);
  assert.deepEqual(gravados.map((r) => [r.tipo, r.grupo, r.nome]), [["pessoal", true, "Família"], ["pessoal", true, "Família"]]);
  assert.equal(gravados[1].de, "Pedro");
});
