import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { criarHandler, MSG_CONFLITO, MSG_VALIDACAO } from "../server.js";

function textoSql(partes) {
  return partes.join(" ").replace(/\s+/g, " ").trim();
}

function criarMemoria() {
  const linhas = [];
  let seq = 0;

  async function consultar(partes, ...valores) {
    const texto = textoSql(partes);
    if (/^insert into confirmacoes\s*\(\s*nome\s*,\s*sobrenome\s*,\s*nome_chave\s*\)/i.test(texto)) {
      const [nome, sobrenome, nome_chave] = valores;
      if (linhas.some((linha) => linha.nome_chave === nome_chave)) {
        const erro = new Error("duplicate key");
        erro.code = "23505";
        throw erro;
      }
      seq += 1;
      const linha = {
        id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
        nome,
        sobrenome,
        nome_chave,
        created_at: new Date(Date.UTC(2026, 11, 10, 21, 0, seq)),
      };
      linhas.push(linha);
      return [linha];
    }

    if (
      /^select id, nome, sobrenome, created_at from confirmacoes order by created_at asc, id asc/i.test(
        texto,
      )
    ) {
      return [...linhas].sort(
        (a, b) => a.created_at - b.created_at || a.id.localeCompare(b.id),
      );
    }

    if (/^delete from confirmacoes where id = /i.test(texto)) {
      const [id] = valores;
      const indice = linhas.findIndex((linha) => linha.id === id);
      if (indice === -1) return [];
      const [removida] = linhas.splice(indice, 1);
      return [{ id: removida.id }];
    }

    throw new Error(`SQL inesperado: ${texto}`);
  }

  return consultar;
}

async function subir(tokenAdmin = "segredo-da-anfitria") {
  const servidor = createServer(criarHandler({ consultar: criarMemoria(), tokenAdmin }));
  await new Promise((resolve) => servidor.listen(0, "127.0.0.1", resolve));
  const endereco = servidor.address();
  return {
    base: `http://127.0.0.1:${endereco.port}`,
    fechar() {
      return new Promise((resolve, reject) => {
        servidor.close((erro) => (erro ? reject(erro) : resolve()));
      });
    },
  };
}

async function postar(base, corpo, headers = { "Content-Type": "application/json" }) {
  return fetch(`${base}/api/confirmacoes`, {
    method: "POST",
    headers,
    body: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
  });
}

describe("POST /api/confirmacoes", () => {
  it("grava o nome como foi escrito e devolve o formato Confirmado", async () => {
    const api = await subir();
    try {
      const resposta = await postar(api.base, {
        nome: "  José  ",
        sobrenome: " Silva ",
        id: "id-do-cliente",
        createdAt: "1999-01-01T00:00:00.000Z",
      });
      assert.equal(resposta.status, 201);
      const corpo = await resposta.json();
      assert.deepEqual(Object.keys(corpo).sort(), ["createdAt", "desfazer", "id", "nome", "sobrenome"]);
      assert.equal(typeof corpo.desfazer, "string");
      assert.ok(corpo.desfazer.length >= 16);
      assert.equal(corpo.nome, "José");
      assert.equal(corpo.sobrenome, "Silva");
      assert.notEqual(corpo.id, "id-do-cliente");
      assert.notEqual(corpo.createdAt, "1999-01-01T00:00:00.000Z");
    } finally {
      await api.fechar();
    }
  });

  it("recusa a mesma presença ignorando maiúsculas e acentos", async () => {
    const api = await subir();
    try {
      const primeira = await postar(api.base, { nome: "José", sobrenome: "Silva" });
      assert.equal(primeira.status, 201);
      const segunda = await postar(api.base, { nome: "jose", sobrenome: "silva" });
      assert.equal(segunda.status, 409);
      assert.equal((await segunda.json()).message, MSG_CONFLITO);
      const terceira = await postar(api.base, { nome: "  JOSÉ ", sobrenome: "  SILVA  " });
      assert.equal(terceira.status, 409);
    } finally {
      await api.fechar();
    }
  });

  it("recusa nome curto, nome longo e corpo que não é objeto", async () => {
    const api = await subir();
    try {
      const curta = await postar(api.base, { nome: " A ", sobrenome: "Silva" });
      assert.equal(curta.status, 400);
      assert.equal((await curta.json()).message, MSG_VALIDACAO);

      const longa = await postar(api.base, { nome: "Ana", sobrenome: "s".repeat(81) });
      assert.equal(longa.status, 400);

      const lista = await postar(api.base, [{ nome: "Ana", sobrenome: "Silva" }]);
      assert.equal(lista.status, 400);

      const texto = await postar(api.base, "não é json");
      assert.equal(texto.status, 400);
    } finally {
      await api.fechar();
    }
  });
});

describe("GET /api/confirmacoes", () => {
  it("exige o token e devolve as mais antigas primeiro", async () => {
    const api = await subir();
    try {
      const semToken = await fetch(`${api.base}/api/confirmacoes`);
      assert.equal(semToken.status, 401);
      const negado = await semToken.json();
      assert.equal(negado.confirmados, undefined);

      const errado = await fetch(`${api.base}/api/confirmacoes`, {
        headers: { Authorization: "Bearer outro" },
      });
      assert.equal(errado.status, 401);

      await postar(api.base, { nome: "Beatriz", sobrenome: "Alves" });
      await postar(api.base, { nome: "Miguel", sobrenome: "Costa" });

      const resposta = await fetch(`${api.base}/api/confirmacoes`, {
        headers: { Authorization: "Bearer segredo-da-anfitria" },
      });
      assert.equal(resposta.status, 200);
      const corpo = await resposta.json();
      assert.equal(corpo.total, 2);
      assert.deepEqual(
        corpo.confirmados.map((item) => item.nome),
        ["Beatriz", "Miguel"],
      );
      assert.equal(corpo.confirmados.some((item) => "desfazer" in item), false);
    } finally {
      await api.fechar();
    }
  });

  it("fica fechada quando o servidor não tem ADMIN_TOKEN", async () => {
    const api = await subir("");
    try {
      const resposta = await fetch(`${api.base}/api/confirmacoes`, {
        headers: { Authorization: "Bearer qualquer" },
      });
      assert.equal(resposta.status, 401);
    } finally {
      await api.fechar();
    }
  });
});

describe("DELETE /api/confirmacoes/:id", () => {
  it("apaga só com o mesmo token e não aparece na lista", async () => {
    const api = await subir();
    try {
      const criada = await (await postar(api.base, { nome: "Lia", sobrenome: "Pires" })).json();
      const semToken = await fetch(`${api.base}/api/confirmacoes/${criada.id}`, { method: "DELETE" });
      assert.equal(semToken.status, 401);

      const apagada = await fetch(`${api.base}/api/confirmacoes/${criada.id}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer segredo-da-anfitria" },
      });
      assert.equal(apagada.status, 204);

      const lista = await fetch(`${api.base}/api/confirmacoes`, {
        headers: { Authorization: "Bearer segredo-da-anfitria" },
      });
      const corpo = await lista.json();
      assert.equal(corpo.total, 0);
    } finally {
      await api.fechar();
    }
  });

  it("a pessoa desfaz a própria assinatura com o segredo, uma vez", async () => {
    const api = await subir();
    try {
      const criada = await (await postar(api.base, { nome: "Lia", sobrenome: "Pires" })).json();
      const errado = await fetch(`${api.base}/api/confirmacoes/${criada.id}`, {
        method: "DELETE",
        headers: { "X-Desfazer": "outro-segredo" },
      });
      assert.equal(errado.status, 401);

      const apagada = await fetch(`${api.base}/api/confirmacoes/${criada.id}`, {
        method: "DELETE",
        headers: { "X-Desfazer": criada.desfazer },
      });
      assert.equal(apagada.status, 204);

      const deNovo = await fetch(`${api.base}/api/confirmacoes/${criada.id}`, {
        method: "DELETE",
        headers: { "X-Desfazer": criada.desfazer },
      });
      assert.equal(deNovo.status, 401);
    } finally {
      await api.fechar();
    }
  });
});
