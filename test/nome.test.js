import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { limparCampo, nomeChave, parValido } from "../nome.js";

describe("nome_chave", () => {
  it("trata maiúsculas e acentos como a mesma presença", () => {
    assert.equal(nomeChave("José", "Silva"), "jose silva");
    assert.equal(nomeChave("jose", "silva"), nomeChave("JOSÉ", "SILVA"));
    assert.equal(nomeChave("Conceição", "Ávila"), "conceicao avila");
  });

  it("não usa a chave no lugar do nome escrito", () => {
    assert.equal(limparCampo("  José   Silva  "), "José Silva");
    assert.equal(limparCampo("\nAna\tMaria"), "Ana Maria");
    assert.equal(limparCampo(12), "");
  });

  it("aceita de 2 a 80 caracteres depois da limpeza", () => {
    assert.equal(parValido("Ana", "Luz"), true);
    assert.equal(parValido("A", "Luz"), false);
    assert.equal(parValido("Ana", "L"), false);
    assert.equal(parValido("a".repeat(80), "bb"), true);
    assert.equal(parValido("a".repeat(81), "bb"), false);
  });
});
