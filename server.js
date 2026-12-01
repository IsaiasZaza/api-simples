import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { neon } from "@neondatabase/serverless";
import { limparCampo, nomeChave, parValido } from "./nome.js";

export const MSG_VALIDACAO = "Informe nome e sobrenome com pelo menos 2 letras.";
export const MSG_CONFLITO = "Esta presença já está confirmada.";
export const MSG_CORPO = "Envie um objeto JSON com nome e sobrenome.";
export const MSG_REDE = "Não foi possível registrar agora. Tente de novo.";
export const MSG_RESTRITO = "Acesso restrito.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function carregarEnv(caminho = ".env") {
  if (!existsSync(caminho)) return;
  const texto = readFileSync(caminho, "utf8");
  for (const linha of texto.split(/\r?\n/)) {
    const limpa = linha.trim();
    if (!limpa || limpa.startsWith("#")) continue;
    const separador = limpa.indexOf("=");
    if (separador <= 0) continue;
    const chave = limpa.slice(0, separador).trim();
    let valor = limpa.slice(separador + 1).trim();
    if (
      (valor.startsWith('"') && valor.endsWith('"')) ||
      (valor.startsWith("'") && valor.endsWith("'"))
    ) {
      valor = valor.slice(1, -1);
    }
    if (process.env[chave] === undefined) process.env[chave] = valor;
  }
}

function tokenConfere(recebido, esperado) {
  if (!esperado || !recebido) return false;
  const informado = Buffer.from(recebido);
  const oficial = Buffer.from(esperado);
  if (informado.length !== oficial.length) return false;
  return timingSafeEqual(informado, oficial);
}

function autorizado(req, tokenAdmin) {
  const header = req.headers.authorization ?? "";
  const espaco = header.indexOf(" ");
  if (espaco === -1) return false;
  const esquema = header.slice(0, espaco);
  const token = header.slice(espaco + 1).trim();
  if (esquema.toLowerCase() !== "bearer") return false;
  return tokenConfere(token, tokenAdmin);
}

function codigoDe(erro) {
  if (!erro || typeof erro !== "object") return "";
  if (typeof erro.code === "string") return erro.code;
  if (erro.cause && typeof erro.cause === "object" && typeof erro.cause.code === "string") {
    return erro.cause.code;
  }
  return "";
}

function paraConfirmado(linha) {
  const criada = linha.created_at instanceof Date ? linha.created_at : new Date(linha.created_at);
  return {
    id: String(linha.id),
    nome: linha.nome,
    sobrenome: linha.sobrenome,
    createdAt: criada.toISOString(),
  };
}

function enviar(res, status, corpo) {
  const payload = corpo === undefined ? "" : JSON.stringify(corpo);
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Desfazer",
    "Cache-Control": "no-store",
  };
  if (payload) headers["Content-Type"] = "application/json; charset=utf-8";
  res.writeHead(status, headers);
  res.end(payload);
}

function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    const pedacos = [];
    let total = 0;
    let encerrado = false;
    req.on("data", (pedaco) => {
      if (encerrado) return;
      total += pedaco.length;
      if (total > 8192) {
        encerrado = true;
        reject(new Error("corpo grande"));
        req.destroy();
        return;
      }
      pedacos.push(pedaco);
    });
    req.on("end", () => {
      if (!encerrado) resolve(Buffer.concat(pedacos).toString("utf8"));
    });
    req.on("error", (erro) => {
      if (!encerrado) {
        encerrado = true;
        reject(erro);
      }
    });
  });
}

async function inserir(consultar, nome, sobrenome, chave) {
  try {
    const linhas = await consultar`
      INSERT INTO confirmacoes (nome, sobrenome, nome_chave)
      VALUES (${nome}, ${sobrenome}, ${chave})
      RETURNING id, nome, sobrenome, created_at
    `;
    return { conflito: false, linha: linhas[0] };
  } catch (erro) {
    if (codigoDe(erro) === "23505") return { conflito: true };
    throw erro;
  }
}

export function criarHandler({ consultar, tokenAdmin = "" }) {
  const desfazer = new Map();
  return async function handler(req, res) {
    try {
      await rotear(req, res, { consultar, tokenAdmin, desfazer });
    } catch (erro) {
      console.error(erro);
      if (!res.headersSent) enviar(res, 500, { message: MSG_REDE });
    }
  };
}

async function rotear(req, res, { consultar, tokenAdmin, desfazer }) {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const partes = url.pathname.split("/").filter(Boolean);
  const colecao = partes.length === 2 && partes[0] === "api" && partes[1] === "confirmacoes";
  const item = partes.length === 3 && partes[0] === "api" && partes[1] === "confirmacoes";

  if (!colecao && !item) {
    enviar(res, 404, { message: "Não encontrado." });
    return;
  }

  if (req.method === "OPTIONS") {
    enviar(res, 204);
    return;
  }

  if (colecao && req.method === "POST") {
    await criarConfirmacao(req, res, consultar, desfazer);
    return;
  }

  if (colecao && req.method === "GET") {
    if (!autorizado(req, tokenAdmin)) {
      enviar(res, 401, { message: MSG_RESTRITO });
      return;
    }
    await listarConfirmacoes(res, consultar);
    return;
  }

  if (item && req.method === "DELETE") {
    const idPedido = identificar(partes[2]);
    const segredo = typeof idPedido === "string" ? desfazer.get(idPedido) : "";
    const informado = req.headers["x-desfazer"];
    const recebido = Array.isArray(informado) ? informado[0] : informado;
    if (!tokenConfere(recebido, segredo) && !autorizado(req, tokenAdmin)) {
      enviar(res, 401, { message: MSG_RESTRITO });
      return;
    }
    const apagou = await apagarConfirmacao(res, consultar, partes[2]);
    if (apagou && typeof idPedido === "string") desfazer.delete(idPedido);
    return;
  }

  res.setHeader("Allow", colecao ? "GET, POST, OPTIONS" : "DELETE, OPTIONS");
  enviar(res, 405, { message: "Método não permitido." });
}

function identificar(idCodificado) {
  try {
    const id = decodeURIComponent(idCodificado);
    return UUID.test(id) ? id : null;
  } catch {
    return null;
  }
}

async function criarConfirmacao(req, res, consultar, desfazer) {
  let corpo;
  try {
    const texto = await lerCorpo(req);
    corpo = texto.trim() === "" ? null : JSON.parse(texto);
  } catch {
    enviar(res, 400, { message: MSG_CORPO });
    return;
  }

  if (corpo === null || typeof corpo !== "object" || Array.isArray(corpo)) {
    enviar(res, 400, { message: MSG_CORPO });
    return;
  }

  const nome = limparCampo(corpo.nome);
  const sobrenome = limparCampo(corpo.sobrenome);
  if (!parValido(nome, sobrenome)) {
    enviar(res, 400, { message: MSG_VALIDACAO });
    return;
  }

  if (!consultar) {
    console.error("DATABASE_URL ausente.");
    enviar(res, 500, { message: MSG_REDE });
    return;
  }

  const resultado = await inserir(consultar, nome, sobrenome, nomeChave(nome, sobrenome));
  if (resultado.conflito) {
    enviar(res, 409, { message: MSG_CONFLITO });
    return;
  }
  if (!resultado.linha) {
    enviar(res, 500, { message: MSG_REDE });
    return;
  }

  const confirmado = paraConfirmado(resultado.linha);
  const segredo = randomBytes(24).toString("base64url");
  desfazer.set(confirmado.id, segredo);
  enviar(res, 201, { ...confirmado, desfazer: segredo });
}

async function listarConfirmacoes(res, consultar) {
  if (!consultar) {
    console.error("DATABASE_URL ausente.");
    enviar(res, 500, { message: MSG_REDE });
    return;
  }

  const linhas = await consultar`
    SELECT id, nome, sobrenome, created_at
    FROM confirmacoes
    ORDER BY created_at ASC, id ASC
  `;
  const confirmados = linhas.map(paraConfirmado);
  enviar(res, 200, { total: confirmados.length, confirmados });
}

async function apagarConfirmacao(res, consultar, idCodificado) {
  const id = identificar(idCodificado);
  if (!id) {
    enviar(res, 400, { message: "Identificador inválido." });
    return false;
  }
  if (!consultar) {
    console.error("DATABASE_URL ausente.");
    enviar(res, 500, { message: MSG_REDE });
    return false;
  }

  let linhas;
  try {
    linhas = await consultar`
      DELETE FROM confirmacoes
      WHERE id = ${id}
      RETURNING id
    `;
  } catch (erro) {
    if (codigoDe(erro) === "22P02") {
      enviar(res, 400, { message: "Identificador inválido." });
      return false;
    }
    throw erro;
  }

  if (!linhas[0]) {
    enviar(res, 404, { message: "Confirmação não encontrada." });
    return false;
  }
  enviar(res, 204);
  return true;
}

function ehExecucaoDireta() {
  const entrada = process.argv[1];
  if (!entrada) return false;
  return path.resolve(entrada) === fileURLToPath(import.meta.url);
}

if (ehExecucaoDireta()) {
  carregarEnv();
  const consultar = process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null;
  if (!consultar) {
    console.warn("DATABASE_URL ausente. Confirmações não serão gravadas.");
  }
  if (!process.env.ADMIN_TOKEN) {
    console.warn("ADMIN_TOKEN ausente. A lista fica fechada.");
  }
  const porta = Number(process.env.PORT) || 3333;
  const host = process.env.HOST || "0.0.0.0";
  const servidor = createServer(
    criarHandler({ consultar, tokenAdmin: process.env.ADMIN_TOKEN ?? "" }),
  );
  servidor.listen(porta, host, () => {
    console.log(`API de confirmações na porta ${porta}`);
  });
}
