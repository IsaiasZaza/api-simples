# API de confirmação do jantar

Confirma presença somente no jantar (21h, 10 de dezembro de 2026). O convite Next.js encaminha `/api/confirmacoes` para cá. `DATABASE_URL` e `ADMIN_TOKEN` ficam só neste servidor.

## Banco na Neon

1. Crie um projeto Postgres em [Neon](https://neon.tech).
2. Copie a connection string.
3. Copie `.env.example` para `.env` (não commite o `.env`) e preencha:

- `DATABASE_URL` — connection string da Neon.
- `ADMIN_TOKEN` — código que a anfitriã cola em `/confirmados`.

## Tabela

Rode no editor SQL da Neon:

```sql
CREATE TABLE confirmacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome text NOT NULL,
  sobrenome text NOT NULL,
  nome_chave text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (nome_chave)
);
```

`nome_chave` é nome + espaço + sobrenome, depois de trim, colapsar espaços, minúsculas e remover acentos. O banco recusa a mesma presença duas vezes. `nome` e `sobrenome` guardam o que a pessoa escreveu.

## Rodar

```bash
npm install
npm run dev
```

A API escuta em `http://127.0.0.1:3333`. No convite, `API_URL` aponta para essa origem (o padrão já é essa URL).

- `POST /api/confirmacoes` — público. Corpo: `{ "nome", "sobrenome" }`. Resposta 201 no formato `{ id, nome, sobrenome, createdAt }`.
- `GET /api/confirmacoes` — `Authorization: Bearer <ADMIN_TOKEN>`. Resposta: `{ "total", "confirmados" }`, mais antigas primeiro.
- `DELETE /api/confirmacoes/:id` — o mesmo token. Não há botão de apagar no convite.

Sem o token, a lista responde 401 e não devolve nomes.
