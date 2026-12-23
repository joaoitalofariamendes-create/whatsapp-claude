// Mantém a ponte rodando: caiu, religa em 30 s. Para de vez só quando ela sai com 0 (já havia outra) ou 3 (desconectada
// pelo celular: precisa parear de novo pelo CONECTAR.bat).
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const PONTE = fileURLToPath(new URL("./ponte.mjs", import.meta.url));
(function rodar() {
  spawn(process.execPath, [PONTE], { stdio: "ignore", windowsHide: true })
    .on("exit", (c) => { if (c !== 0 && c !== 3) setTimeout(rodar, 30000); });
})();
