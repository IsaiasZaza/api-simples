export function limparCampo(valor) {
  if (typeof valor !== "string") return "";
  return valor.trim().replace(/\s+/g, " ");
}

export function nomeChave(nome, sobrenome) {
  return `${nome} ${sobrenome}`.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

export function parValido(nome, sobrenome) {
  return nome.length >= 2 && nome.length <= 80 && sobrenome.length >= 2 && sobrenome.length <= 80;
}
