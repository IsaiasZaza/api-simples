CREATE TABLE confirmacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome text NOT NULL,
  sobrenome text NOT NULL,
  nome_chave text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (nome_chave)
);
