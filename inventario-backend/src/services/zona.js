// Zona de trabajo: además de las regiones de Configuración (mp_regiones), se aceptan procesos de comunas
// vecinas (O'Higgins y Ñuble) que estén a menos de mp_radio_km por carretera desde Talca.
// Distancias aproximadas por camino desde Talca (km). Se usan para filtrar y para mostrar "📍 comuna · ~km".
const sinTildes = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const KM = {
  // Maule
  talca: 0, maule: 12, "san clemente": 18, pelarco: 20, "san rafael": 20, pencahue: 22, "san javier": 22, "rio claro": 30, "villa alegre": 30,
  "yerbas buenas": 40, "sagrada familia": 45, colbun: 45, molina: 50, linares: 50, curico: 66, longavi: 70, curepto: 70, romeral: 75, empedrado: 75,
  teno: 80, rauco: 80, retiro: 85, parral: 100, hualane: 100, licanten: 105, cauquenes: 110, constitucion: 110, chanco: 120, vichuquen: 120, pelluhue: 140,
  // O'Higgins
  chimbarongo: 95, tinguiririca: 110, chepica: 115, "san fernando": 120, placilla: 120, nancagua: 120, lolol: 125, "santa cruz": 130, palmilla: 135,
  malloa: 135, pumanque: 145, peralillo: 145, rengo: 145, "quinta de tilcoco": 155, "san vicente": 155, requinoa: 155, paredones: 170, marchigue: 165,
  pichidegua: 165, olivar: 170, peumo: 170, donihue: 170, rancagua: 175, coinco: 175, "la estrella": 175, machali: 180, coltauco: 180, "las cabras": 185,
  graneros: 190, codegua: 190, pichilemu: 190, mostazal: 200, litueche: 200, navidad: 220,
  // Ñuble
  niquen: 110, "san gregorio": 110, "san carlos": 125, "san nicolas": 140, chillan: 150, "san fabian": 150, "chillan viejo": 155, ninhue: 155,
  coihueco: 165, portezuelo: 165, quirihue: 165, bulnes: 175, pinto: 175, treguaco: 175, cobquecura: 180, "san ignacio": 180, quillon: 185,
  "el carmen": 185, ranquil: 195, pemuco: 195, coelemu: 200, yungay: 215,
};
// Las más largas primero: "chillan viejo" antes que "chillan", "san fernando" antes que "fernando"
const NOMBRES = Object.keys(KM).sort((a, b) => b.length - a.length);
const TILDES = { chillan: "Chillán", "chillan viejo": "Chillán Viejo", curico: "Curicó", "rio claro": "Río Claro", colbun: "Colbún", longavi: "Longaví", hualane: "Hualañé",
  licanten: "Licantén", vichuquen: "Vichuquén", constitucion: "Constitución", chepica: "Chépica", machali: "Machalí", requinoa: "Requínoa", marchigue: "Marchigüe",
  donihue: "Doñihue", niquen: "Ñiquén", quillon: "Quillón", ranquil: "Ránquil", "san nicolas": "San Nicolás", "san fabian": "San Fabián" };
const NOMBRE_BONITO = (c) => TILDES[c] || c.replace(/\b\w/g, (x) => x.toUpperCase());

// Comuna del proceso: primero el campo comuna/lugar de entrega, después el nombre de la unidad u organismo
// ("I. Municipalidad de San Carlos", "Hospital de Chillán").
function comunaDe(l) {
  for (const texto of [l.comuna, l.lugar_entrega, l.unidad, l.organismo]) {
    const t = ` ${sinTildes(texto).replace(/[^a-z0-9]+/g, " ")} `;
    if (t.trim().length < 3) continue;
    const c = NOMBRES.find((n) => t.includes(` ${n} `));
    // "maule" suelto también es el nombre de la región: solo cuenta como comuna si dice "municipalidad de maule"
    if (c === "maule" && !/municipalidad de maule/.test(t)) continue;
    if (c) return c;
  }
  return null;
}
const distanciaDe = (l) => { const c = comunaDe(l); return c == null ? null : { comuna: NOMBRE_BONITO(c), km: KM[c] }; };
const radioKm = (params) => { const v = Number(params.mp_radio_km); return Number.isFinite(v) && v > 0 ? v : 0; };
// Regiones vecinas que se revisan cuando hay radio (código API: 6 O'Higgins, 16 Ñuble)
const REGIONES_VECINAS = [[6, "higgins"], [16, "nuble"]];

module.exports = { comunaDe, distanciaDe, radioKm, REGIONES_VECINAS, KM };
