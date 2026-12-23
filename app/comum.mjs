// Pasta, configuração e chaves usadas pela ponte e pelo conector. Tudo da pessoa fica em ~/.whatsapp-claude (config.json,
// .env, dados/, sessao/), fora da pasta do código. Não usar AppData: o Claude Desktop da Microsoft Store enxerga lá uma cópia
// isolada, e a ponte não veria os pedidos do conector.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const RAIZ = process.env.WHATSAPP_CLAUDE_DIR || path.join(os.homedir(), ".whatsapp-claude");
export const DADOS = path.join(RAIZ, "dados");
export const SESSAO = path.join(RAIZ, "sessao");
export const ARQ_CONFIG = path.join(RAIZ, "config.json");
export const ARQ_ENV = path.join(RAIZ, ".env");

export function lerConfig() {
  if (fs.existsSync(ARQ_ENV)) process.loadEnvFile(ARQ_ENV);
  if (!fs.existsSync(ARQ_CONFIG)) { console.error(`Falta ${ARQ_CONFIG}: rode o INSTALAR.bat.`); process.exit(1); }
  return JSON.parse(fs.readFileSync(ARQ_CONFIG, "utf8"));
}
