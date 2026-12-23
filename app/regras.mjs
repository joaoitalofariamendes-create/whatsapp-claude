// Quem entra como "trabalho" ou "pessoal" e para quem se pode enviar. Lógica pura, sem WhatsApp.
// Trabalho = contato que casa com contatos_trabalho, quem participa de grupos_trabalho e esses grupos. O resto é pessoal.
// Nomes: "Ana Lima" = exato; "Ana*" = começa com; "*Empresa*" = contém; "*" = todos. Sem acento e sem caixa.
// Só o nome salvo na agenda decide; o nome de perfil (que a outra pessoa escolhe) nunca decide.
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
export const casaNome = (nome, lista = []) => lista.some((c) => {
  const p = String(c), q = norm(p.replace(/^\*|\*$/g, "")), n = norm(nome);
  if (!p.endsWith("*")) return n === norm(p);
  return p.length > 1 && p.startsWith("*") ? n.includes(q) : n.startsWith(q);
});
export const semAparelho = (jid) => (typeof jid === "string" ? jid.replace(/:\d+@/, "@") : "");
const individual = (jid) => /@(s\.whatsapp\.net|lid)$/.test(jid);

export function criarAgenda(inicial = {}, { extras = [] } = {}) {
  const trabalho = (n) => typeof n === "string" && casaNome(n, extras);
  const porId = new Map();
  const ligar = (contato, ids) => { for (const k of ids) { contato.ids.add(k); porId.set(k, contato); } };
  const tirar = (contato) => { for (const k of contato.ids) porId.delete(k); };
  const juntar = (ids) => {
    const achados = [...new Set(ids.map((k) => porId.get(k)).filter(Boolean))];
    if (!achados.length) return null;
    const [base, ...resto] = achados;
    for (const c of resto) { tirar(c); ligar(base, c.ids); }
    return base;
  };
  if (inicial.versao === 2) {
    for (const c of inicial.contatos || []) if (typeof c.nome === "string") ligar({ nome: c.nome, ids: new Set() }, (c.ids || []).map(semAparelho).filter(individual));
  } else {
    const porNome = new Map();
    for (const [k, n] of Object.entries(inicial)) {
      if (typeof n !== "string" || !individual(semAparelho(k))) continue;
      if (!porNome.has(n)) porNome.set(n, { nome: n, ids: new Set() });
      ligar(porNome.get(n), [semAparelho(k)]);
    }
  }
  const nomeAgenda = (jids) => {
    for (const j of jids || []) { const c = porId.get(semAparelho(j)); if (c) return c.nome; }
    return null;
  };
  return {
    atualizar(contatos) {
      let mudou = false;
      for (const c of contatos || []) {
        if (!c || typeof c.name !== "string") continue;
        const ids = [...new Set([c.id, c.lid, c.phoneNumber].map(semAparelho).filter(individual))];
        if (!ids.length) continue;
        const antes = new Set(ids.map((k) => porId.get(k)));
        if (antes.size > 1) mudou = true;
        const atual = juntar(ids);
        const contato = atual || { nome: c.name, ids: new Set() };
        if (contato.nome !== c.name || ids.some((k) => porId.get(k) !== contato)) mudou = true;
        contato.nome = c.name;
        ligar(contato, ids);
      }
      return mudou;
    },
    vincular(lid, pn) {
      const ids = [semAparelho(lid), semAparelho(pn)];
      if (!ids.every(individual)) return false;
      const antes = ids.map((k) => porId.get(k));
      const contato = juntar(ids);
      if (!contato) return false;
      ligar(contato, ids);
      return antes.some((c) => c !== contato);
    },
    nome(jids) { return (jids || []).map((j) => nomeAgenda([j])).find((n) => n && trabalho(n)) || null; },
    nomeAgenda,
    dados: () => ({ versao: 2, contatos: [...new Set(porId.values())].map((c) => ({ nome: c.nome, ids: [...c.ids] })) }),
  };
}

function mencionados(conteudo) {
  for (const v of Object.values(conteudo || {})) {
    if (v && typeof v === "object" && Array.isArray(v.contextInfo?.mentionedJid)) return v.contextInfo.mentionedJid.map(semAparelho);
  }
  return [];
}

export function decidir(msg, { agenda, eu, grupos = new Set(), colegas = new Set(), todosGrupos = false }) {
  const k = msg?.key || {};
  const chat = k.remoteJid || "";
  if (chat.endsWith("@g.us")) {
    const trabalho = grupos.has(chat);
    if (!trabalho && !todosGrupos) return null;
    const meus = [eu?.id, eu?.lid].map(semAparelho).filter(Boolean);
    const mencao = mencionados(msg.conteudo).some((j) => meus.includes(j));
    return trabalho ? { tipo: "grupo", chat, nome: null, mencao } : { tipo: "pessoal", grupo: true, chat, nome: null, mencao };
  }
  if (!individual(chat)) return null;
  const nome = agenda.nome([chat, k.remoteJidAlt]);
  if (nome) return { tipo: "contato", chat, nome };
  const rotulo = !k.fromMe && msg.pushName ? msg.pushName : chat.split("@")[0];
  if ([chat, k.remoteJidAlt].map(semAparelho).some((j) => colegas.has(j))) return { tipo: "contato", chat, nome: `${rotulo} (grupo de trabalho)` };
  return { tipo: "pessoal", chat, nome: agenda.nomeAgenda([chat, k.remoteJidAlt]) || rotulo };
}

export function permitirEnvio(item, { agenda, buscarRegistro, grupos = new Set(), colegas = new Set(), todosGrupos = false }) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return { erro: "arquivo não é um objeto JSON" };
  const { destino, texto, id_da_mensagem_respondida: resp } = item;
  if (typeof destino !== "string" || !destino.trim()) return { erro: "falta 'destino' (jid da conversa, como gravado na entrada)" };
  if (typeof texto !== "string" || !texto.trim()) return { erro: "falta 'texto'" };
  if (resp != null && (typeof resp !== "string" || !resp.trim())) return { erro: "'id_da_mensagem_respondida' inválido" };
  const jid = destino.trim();
  const reg = resp ? buscarRegistro(resp) : null;
  if (jid.endsWith("@g.us")) {
    if (!grupos.has(jid) && !todosGrupos) return { erro: "grupo: só grupo de trabalho (config.json grupos_trabalho)" };
    if (resp && (!reg || reg.chat !== jid)) return { erro: "mensagem respondida não encontrada ou de outro grupo" };
    return { jid, responde_a: reg };
  }
  if (!individual(jid) || !(agenda.nomeAgenda([jid]) || colegas.has(jid))) return { erro: `destino não é contato da agenda nem colega de grupo de trabalho: ${jid}` };
  if (resp && (!reg || reg.chat !== jid)) return { erro: "mensagem respondida não encontrada ou de outra conversa" };
  return { jid, responde_a: reg };
}
