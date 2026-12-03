// Medida de un producto según su nombre: cuánto trae una unidad y en qué (M, KG, L, UN).
// "MANGUERA 1/2 BICOLOR 25 M" → { n: 25, u: "M" } · "MANGUERA X MT." / "POR METRO" → { n: 1, u: "M" } · "CAJA 100 UN" → { n: 100, u: "UN" }
const U = { M: "M", MT: "M", MTS: "M", MTR: "M", METRO: "M", METROS: "M", KG: "KG", KILO: "KG", KILOS: "KG", L: "L", LT: "L", LTS: "L", LITRO: "L", LITROS: "L", UN: "UN", UNID: "UN", UNIDADES: "UN" };
function medidaDe(nombre) {
  const t = String(nombre || "").toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\./g, " ");
  if (/\b(?:X|POR)\s*(?:MT|MTS|MTR|METRO|M)\s*$/.test(t.trim()) || /\bPOR METRO\b/.test(t)) return { n: 1, u: "M" };
  if (/\b(?:X|POR)\s*(?:KG|KILO)\s*$/.test(t.trim())) return { n: 1, u: "KG" };
  const caja = t.match(/\b(?:CAJA|BOLSA|PACK|PAQUETE|PAQ|DISPLAY)\s*(?:DE|X|C\/)?\s*(\d{2,5})\b/);
  if (caja) return { n: Number(caja[1]), u: "UN" };
  // La última medida del nombre (la presentación suele ir al final): 25 M, 20 L, 25 KG, 100 UN
  const todas = [...t.matchAll(/(\d+(?:,\d+)?)\s*(MTS|MTR|METROS|METRO|MT|M|KG|KILOS|KILO|LTS|LT|LITROS|LITRO|L|UNIDADES|UNID|UN)\b/g)];
  const m = todas[todas.length - 1];
  if (!m) return null;
  const n = Number(m[1].replace(",", "."));
  return n > 0 ? { n, u: U[m[2]] } : null;
}
module.exports = { medidaDe };
