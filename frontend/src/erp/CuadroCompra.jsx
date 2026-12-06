import { useState, useEffect, useCallback, useMemo, Fragment } from "react";
import { Modal, Cargando, Estado, confirmar, pedirTexto, BotonesSolicitud, GastoVenta } from "./ui";
import { AnularVenta, PasarInventario } from "./AnularVenta";
import { HistorialVenta } from "./Recorrido";
import { api, fmt, descargar, imprimirHTML, escaparHTML as h, textoCompra, nombreArchivo, TIPOS_GASTO, nombreCorto } from "./lib";
import FacturaCompra from "./FacturaCompra";
import { conConfirmacion } from "./Recorrido";
import { DetalleOrden } from "./Compras";

// Cuadro de compra de una venta (Operativo y gerencia): todos los materiales en una tabla, con quién comprar cada uno.
// El sistema sugiere ("más barato" o "menos proveedores", hasta 10% más caro para juntar), tú eliges, y las órdenes
// se crean solo cuando las pides. Las facturas y boletas se suben todas juntas y quedan con el proveedor real.
const ESTADO_LINEA = {
  por_comprar: ["Por comprar", "warn"], pedido: ["En orden (no comprado)", "info"], parcial: ["Parcial", "warn"], comprado: ["Comprado", "ok"], stock: ["Stock", "neutral"],
};

const AVISO_SEL = "Selecciona productos para generar la orden";
// Marcas de un precio: vigencia de la cotización, pack y calce dudoso (parecido/equivalente = por confirmar)
const hoyTxt = () => new Date().toLocaleDateString("sv-SE");
export const vigencia = (o) => (!o?.valido_hasta ? null : o.valido_hasta < hoyTxt() ? "vencida" : o.valido_hasta === hoyTxt() ? "vence hoy" : null);
const porConfirmar = (o) => o?.calce === "parecido" || o?.calce === "equivalente";
const marcas = (o) => [vigencia(o), o?.pack ? `pack x${o.pack}` : null, porConfirmar(o) ? "⚠ por confirmar" : null].filter(Boolean);
const textoPack = (cant, pack) => { const n = Math.ceil(cant / pack); const sobra = n * pack - cant; return `${cant} un = ${n} pack${n > 1 ? "s" : ""} de ${pack}${sobra ? ` (sobran ${sobra})` : ""}`; };
// Proveedor de relleno o precio de internet: no es dónde se compra (hay que elegir la tienda real)
const PROV_GENERICO = new Set(["WEB", "INTERNET", "OTRO", "OTROS", "COTIZAR", "POR COTIZAR", "VARIOS", "PENDIENTE", "POR DEFINIR", "SIN PROVEEDOR"]);
const esProvGenerico = (p) => PROV_GENERICO.has(String(p || "").trim().toUpperCase());
// Grupos del resumen de arriba (también filtran la tabla)
const GRUPO_LINEA = (l) => (l.sobra > 0 ? "sobra" : ["por_comprar", "parcial"].includes(l.estado) ? "por_comprar" : l.estado === "pedido" ? "pedido" : ["comprado", "stock"].includes(l.estado) ? "comprado" : "otro");
const diasDesde = (f) => Math.floor((Date.now() - new Date(String(f).slice(0, 10) + "T12:00:00")) / 86400e3);
const fmtCant = (n) => (Number.isInteger(n) ? n : Math.round(n * 100) / 100).toLocaleString("es-CL");

export default function CuadroCompra({ ventaId, notify, onClose, irACompra, esAdmin }) {
  const [data, setData] = useState(null);
  const [sel, setSel] = useState(new Set());
  const [verGrupo, setVerGrupoRaw] = useState(null); // paso: por_comprar (① crear órdenes), pedido (② órdenes creadas), comprado (③), "" = todo
  const setVerGrupo = (g) => { setVerGrupoRaw(g); setSel(new Set()); };
  const [abiertas, setAbiertas] = useState(() => new Set()); // líneas con "Cubierto con" a la vista
  const [ocupado, setOcupado] = useState(false);
  const [subir, setSubir] = useState(false);
  const [buscar, setBuscar] = useState(null); // índice de la línea donde se busca precio
  const [yaDe, setYaDe] = useState(null); // línea que ya se compró pero quedó conectada con otra
  const [nuevoGasto, setNuevoGasto] = useState(false);
  const [editarLista, setEditarLista] = useState(false);
  // La compra se abre encima del cuadro; al cerrarla se vuelve al cuadro (no se pierde lo que se estaba haciendo)
  const [compra, setCompra] = useState(null);
  const [facturaDe, setFacturaDe] = useState(null); // compra en borrador a la que se sube la factura desde la línea
  const [ayuda, setAyuda] = useState(() => { try { return localStorage.getItem("cuadro_ayuda") !== "no"; } catch { return true; } });
  const cambiarAyuda = () => { const n = !ayuda; setAyuda(n); try { localStorage.setItem("cuadro_ayuda", n ? "si" : "no"); } catch { /* sin almacenamiento */ } };
  const verCompra = async (id) => { try { setCompra(await api(`/ordenes-compra/${id}`)); } catch (e) { notify(e.message, "danger"); } };
  const [elegir, setElegir] = useState(null); // { l } una línea · { ls } las marcadas

  const cargar = useCallback(async () => {
    try { setData(await api(`/ventas/${ventaId}/cuadro-compra`)); }
    catch (e) { notify(e.message, "danger"); onClose(); }
  }, [ventaId, notify, onClose]);
  useEffect(() => { cargar(); }, [cargar]);
  // Lo libre de otras compras que calza con líneas pedidas o por comprar (💡) y las facturas subidas sin procesar
  const [libresV, setLibresV] = useState({});
  const [sinProcesar, setSinProcesar] = useState([]);
  useEffect(() => {
    if (!data) return;
    api(`/ventas/${ventaId}/libres`).then(setLibresV).catch(() => setLibresV({}));
    api("/bandeja?estado=por_procesar").then((r) => setSinProcesar((r?.documentos || []).filter((d) => d.clase === "compra"))).catch(() => setSinProcesar([]));
  }, [data, ventaId]);
  const [libreDe, setLibreDe] = useState(null);
  const [conectarGasto, setConectarGasto] = useState(null); // gasto que era material de la venta
  const [verProd, setVerProd] = useState(() => new Set()); // compras desplegadas en "Compras y gastos de la venta" // línea para elegir entre lo libre
  const [facturaBandeja, setFacturaBandeja] = useState(null); // { bandeja, orden }

  const lineas = data?.lineas || [];
  const marcadas = lineas.filter((l) => sel.has(l.indice));

  if (!data) return <Modal titulo="// Cuadro de compra" onClose={onClose} ancho="min(1600px, 98vw)"><Cargando /></Modal>;
  const { venta, sugerencias, resumen_proveedores, totales, ordenes, gastos } = data;
  const anulada = venta.estado === "anulada";
  // Para "Es material de esta venta" (gasto → compra): las líneas en su posición de la venta
  const ventaConItems = { ...venta, items: (data.lineas || []).reduce((arr, l) => { arr[l.indice] = { ...l, costo: l.costo ?? l.costo_unit }; return arr; }, []) };
  // Venta ya con el material listo (o despachada / entregada): el cuadro queda solo de consulta; gerencia puede "Editar compras"
  const yaLista = !anulada && ["lista", "despachada", "entregada"].includes(venta.etapa);
  const soloVer = anulada || (yaLista && !editarLista);
  const porComprar = lineas.filter((l) => l.estado === "por_comprar");
  const borradores = ordenes.filter((o) => o.estado === "borrador");
  const paso = verGrupo !== null ? verGrupo : lineas.some((l) => GRUPO_LINEA(l) === "por_comprar") && !soloVer ? "por_comprar" : lineas.some((l) => GRUPO_LINEA(l) === "pedido") ? "pedido" : yaLista ? "" : "comprado";
  const revision = revisarCompras(ordenes);
  // "Ver y resolver": baja a lo que hay que revisar y lo destaca unos segundos
  const irA = (ids, paso2) => {
    if (paso2 !== undefined) setVerGrupo(paso2);
    setTimeout(() => {
      const els = ids.map((id) => document.getElementById(id)).filter(Boolean);
      if (!els.length) return;
      els[0].scrollIntoView({ behavior: "smooth", block: "center" });
      els.forEach((el) => { el.classList.add("fila-destacada"); setTimeout(() => el.classList.remove("fila-destacada"), 3000); });
    }, 150);
  };
  // Ir a una orden borrador en el paso ②, ya elegida (para subir factura, modificar, descartar o "ya se compró")
  const resolverOrden = (o) => {
    const ks = lineas.filter((l) => (l.compras || []).some((c) => c.id === o.id && c.estado === "borrador")).map((l) => l.indice);
    setVerGrupoRaw("pedido"); setSel(new Set(ks));
    irA(ks.map((k) => `linea-${k}`));
  };
  const porRevisar = [...revision.values()].filter((a) => a.some((x) => x.tipo === "repetida" || x.tipo === "misma_factura" || x.tipo === "mismo_monto")).length;

  const ejecutar = async (fn, ok) => {
    setOcupado(true);
    try { const r = await fn(); if (ok) notify(typeof ok === "function" ? ok(r) : ok); setSel(new Set()); await cargar(); }
    catch (e) { if (!e.cancelado) notify(e.message, "danger"); }
    finally { setOcupado(false); }
  };
  const asignar = (asignaciones, msg) => ejecutar(() => api(`/ventas/${ventaId}/asignar`, { method: "POST", body: { asignaciones } }), msg);

  // La sugerencia se aplica a lo marcado (o a todo lo por comprar si no hay nada marcado) y solo cambia
  // las líneas donde el proveedor es distinto; antes se muestra qué cambia
  const aplicarSugerencia = async (modo, listaDada, tituloDado, todoLoPorComprar = false) => {
    const lista = listaDada || sugerencias[modo];
    if (!lista.length) return notify(listaDada ? "Los productos ya están con esos proveedores: no hay nada que cambiar" : "No hay precios para sugerir: carga cotizaciones de proveedores", listaDada ? undefined : "danger");
    // El simulador decide sobre todo lo que falta comprar (no solo lo marcado)
    const destino = sel.size && !todoLoPorComprar ? new Set(sinOrden(marcadas).map((l) => l.indice)) : null;
    if (destino && !destino.size) return notify("Los productos marcados ya tienen orden de compra o están comprados", "danger");
    const porIndice = new Map(lineas.map((l) => [l.indice, l]));
    const cambios = lista.filter((a) => (!destino || destino.has(a.indice)) && porIndice.get(a.indice)?.proveedor !== a.proveedor);
    if (!cambios.length) return notify("Los productos ya están con esos proveedores: no hay nada que cambiar");
    const detalle = cambios.slice(0, 15).map((a) => { const l = porIndice.get(a.indice); return `• ${l.nombre}: ${l.proveedor === "SIN PROVEEDOR" ? "—" : l.proveedor} → ${a.proveedor}${a.ref ? ` (ref. ${a.ref.proveedor} ${fmt(a.ref.precio)})` : ` (${fmt(a.precio)})`}`; }).join("\n");
    if (!(await confirmar(`${destino ? `Sobre los ${destino.size} producto(s) marcados` : "Sobre todos los productos por comprar"}, cambian ${cambios.length}:\n${detalle}${cambios.length > 15 ? `\n… y ${cambios.length - 15} más` : ""}\n\nLos que no tienen precio de proveedor, los pedidos y los comprados no se tocan. Cambia el costo y el margen de la venta.`, { titulo: tituloDado || (modo === "barato" ? "Más barato por producto" : "Menos proveedores"), boton: "Aplicar" }))) return;
    asignar(cambios.map((a) => ({ indice: a.indice, proveedor: a.proveedor, costo: a.precio, ref: a.ref || undefined })), `✓ ${cambios.length} producto(s) cambiados de proveedor`);
  };
  const cambiarLinea = async (l, valor) => {
    if (valor === "__buscar") return setBuscar(l.indice);
    if (valor === "__otro") return setElegir({ l });
    if (valor === "COTIZAR" || valor === "OTROS") return asignar([{ indice: l.indice, proveedor: valor, costo: null }], valor === "COTIZAR" ? `${l.nombre}: queda para cotizar (con precio de referencia)` : undefined);
    const o = l.opciones.find((x) => x.proveedor === valor);
    asignar([{ indice: l.indice, proveedor: valor, costo: o ? o.precio : null }]);
  };
  // Se puede marcar todo (para la solicitud, el pedido o imprimir), pero órdenes y proveedor solo para lo que falta comprar:
  // lo que ya tiene orden o está comprado no se duplica
  // "parcial": faltó una parte (ej. no vino 1 de 4): la orden nueva es solo por lo que falta, con el proveedor que se elija
  const sinOrden = (ls) => ls.filter((l) => l.estado === "por_comprar" || (l.estado === "parcial" && !(Number(l.pedido) > 0)));
  const avisoOmitidos = (n) => n > 0 ? ` · ${n} ya tenían orden o estaban compradas: se omitieron` : "";
  const asignarMarcadas = async () => {
    if (!sel.size) return notify(AVISO_SEL, "danger");
    const ls = sinOrden(marcadas);
    if (!ls.length) return notify("Los productos marcados ya tienen orden de compra o están comprados", "danger");
    setElegir({ ls, omitidos: marcadas.length - ls.length });
  };
  // Una orden por cada proveedor elegido en las líneas marcadas ("Comprar con"): no se cambia el proveedor de ninguna línea
  const crearOrden = async () => {
    if (!sel.size) return notify(AVISO_SEL, "danger");
    const ls = sinOrden(marcadas);
    if (!ls.length) return notify("Los productos marcados ya tienen orden de compra o están comprados: no se duplican", "danger");
    const genericos = ls.filter((l) => l.proveedor && l.proveedor !== "SIN PROVEEDOR" && !["COTIZAR", "OTROS"].includes(l.proveedor) && esProvGenerico(l.proveedor));
    if (genericos.length) return notify(`"${genericos[0].proveedor}" es un precio de internet, no una tienda: elige el proveedor real de ${genericos.slice(0, 3).map((l) => l.nombre).join(", ")}${genericos.length > 3 ? ` y ${genericos.length - 3} más` : ""} (o usa "Asignar proveedor…")`, "danger");
    const sinProv = ls.filter((l) => !l.proveedor || l.proveedor === "SIN PROVEEDOR");
    if (sinProv.length) return notify(`Elige el proveedor de: ${sinProv.slice(0, 3).map((l) => l.nombre).join(", ")}${sinProv.length > 3 ? ` y ${sinProv.length - 3} más` : ""}`, "danger");
    const grupos = new Map();
    for (const l of ls) { if (!grupos.has(l.proveedor)) grupos.set(l.proveedor, []); grupos.get(l.proveedor).push(l); }
    const repetir = ls.filter((l) => l.no_vino && l.proveedor.toUpperCase() === String(l.no_vino.proveedor).toUpperCase());
    const omitidos = marcadas.length - ls.length;
    const texto = [...grupos].map(([p, g]) => { const n = g.reduce((s2, l) => s2 + l.total_compra, 0); return `• ${p}: ${g.length} prod. · ${fmt(n)} neto · ${fmt(Math.round(n * 1.19))} con IVA`; }).join("\n");
    if (!(await confirmar(`Se ${grupos.size === 1 ? "creará 1 orden" : `crearán ${grupos.size} órdenes`} (borrador), cada producto con el proveedor que tiene elegido:\n${texto}${repetir.length ? `\n\nOjo: ${repetir.map((l) => l.nombre).join(", ")} no vino antes con ese mismo proveedor.` : ""}${omitidos ? `\n\n${omitidos} marcado(s) ya tenían orden o estaban comprados: se omiten.` : ""}`, { titulo: "Crear órdenes", boton: grupos.size === 1 ? "Crear orden" : "Crear órdenes" }))) return;
    ejecutar(() => api("/ventas/agrupar/ordenes", { method: "POST", body: { lineas: ls.map((l) => ({ venta_id: ventaId, indice: l.indice, proveedor: l.proveedor })) } }),
      (r) => `✓ ${r.creadas.map((c) => `${c.numero} a ${c.proveedor}`).join(" · ")}`);
  };
  const imprimir = () => imprimirCuadroDatos(data, esAdmin);
  const excelCuadro = () => descargar(`/ventas/${ventaId}/cuadro-excel`).catch((e) => notify(e.message, "danger"));
  // OK stock: la línea (o parte) sale de bodega; con registro en Inventario su costo promedio pasa a la venta (sin registro = stock antiguo, $0)
  const okStock = async (l) => {
    const falta = Math.max(0, l.cantidad - (l.stock || 0) - (l.recibido || 0) - (l.pedido || 0)) + (l.stock || 0);
    const inv = l.inventario;
    if (!inv && !(await confirmar(`"${l.nombre}" no tiene registro en 📦 Inventario.\n\nSolo úsalo si es stock antiguo que existe en bodega: sale con costo $0 para esta venta.`, { titulo: "Stock antiguo (sin registro)", boton: "Sí, es stock antiguo" }))) return;
    const sug = inv ? Math.min(falta || l.cantidad, inv.stock) : falta || l.cantidad;
    const r = await pedirTexto(`¿Cuántos de "${l.nombre}" salen de stock? (pide ${l.cantidad} ${l.unidad || ""})${inv ? `\n\n📦 En el inventario (bodega de materiales) hay ${inv.stock}, costo promedio ${fmt(inv.costo_prom)} c/u: ese costo pasa a esta venta.` : "\n\nNo hay registro en el inventario: sale como stock antiguo (costo $0)."}`, { titulo: "OK stock", valor: String(sug) });
    if (r == null) return;
    const n = Number(String(r).replace(",", "."));
    if (!(n > 0) || n > l.cantidad) return notify(`Cantidad entre 1 y ${l.cantidad}`, "danger");
    ejecutar(() => api(`/ventas/${ventaId}/stock`, { method: "POST", body: { indice: l.indice, cantidad: n } }), n < l.cantidad ? `${n} de stock: faltan ${l.cantidad - n} por comprar` : "✓ Sale de stock");
  };
  // Usar lo que hay en bodega en todas las líneas que pueden (cada una hasta lo que falta)
  const enBodega = (data?.lineas || []).filter((l) => l.inventario?.stock > 0 && ["por_comprar", "parcial"].includes(l.estado));
  const faltaDe = (l) => Math.max(0, l.cantidad - (l.stock || 0) - (l.recibido || 0) - (l.pedido || 0)) + (l.stock || 0);
  const usarBodegaTodo = async () => {
    const lista = enBodega.map((l) => ({ l, n: Math.min(faltaDe(l) || l.cantidad, l.inventario.stock) })).filter((x) => x.n > 0);
    if (!(await confirmar(`Sale de 📦 bodega:\n${lista.map(({ l, n }) => `• ${l.nombre}: ${n} ${l.unidad || ""} a ${fmt(l.inventario.costo_prom)} c/u`).join("\n")}\n\nEse costo pasa a esta venta. Lo que falte sigue por comprar.`, { titulo: "Usar bodega primero", boton: "Usar bodega" }))) return;
    ejecutar(async () => { for (const { l, n } of lista) await api(`/ventas/${ventaId}/stock`, { method: "POST", body: { indice: l.indice, cantidad: n } }); }, `✓ ${lista.length} producto(s) salen de bodega`);
  };
  const sobraABodega = async (l) => {
    if (!(await confirmar(`Llegaron ${l.llego_total} y la venta pide ${l.llego_total - l.sobra}.\n\nLas ${l.sobra} de más pasan a 📦 Inventario con su costo (misma factura): salen del costo de esta venta y quedan guardadas para usarlas después.`, { titulo: "Pasar a bodega", boton: `Pasar ${l.sobra} a bodega` }))) return;
    ejecutar(() => api(`/ventas/${ventaId}/sobra-a-bodega`, { method: "POST", body: { indice: l.indice } }), (r) => `✓ A bodega: ${r.hechos.join(", ")}`);
  };
  const quitarStock = (l) => ejecutar(() => api(`/ventas/${ventaId}/stock`, { method: "POST", body: { indice: l.indice, cantidad: 0 } }), "Ya no sale de stock");
  // La línea quedó "por comprar" o "no vino" aunque se compró (la factura la conectó con otra línea): se elige
  // el producto de la compra con que quedó registrado y la línea pasa a ese producto (queda comprada)
  // Precio con documento de un producto equivalente (misma medida): queda en la línea y también en el producto de la línea
  const usarEquivalente = async (l, e) => {
    try {
      await api(`/ventas/${ventaId}/precio-linea`, { method: "POST", body: { indice: l.indice, proveedor: e.opcion.proveedor, precio: e.opcion.precio, desde_producto_id: e.producto_id, guardar: true } });
      notify(`✓ ${l.nombre}: ${e.opcion.proveedor} ${fmt(e.opcion.precio)} (guardado también en N° ${l.codigo ?? l.producto_id})`); cargar();
    } catch (err) { notify(err.message, "danger"); }
  };
  const yaComprado = (l) => setYaDe(l);
  const conectarComprado = async (l, orden_id, item) => {
    try { await api(`/ventas/${ventaId}/linea-comprada`, { method: "POST", body: { indice: l.indice, orden_id, item } }); notify(`✓ ${l.nombre}: conectada con lo comprado`); setYaDe(null); cargar(); }
    catch (e) { notify(e.message, "danger"); }
  };
  // Lo que no vino: se elige otro proveedor solo para lo que falta y se crea su orden (lo ya comprado no se toca)
  const comprarConOtro = (l) => { setSel(new Set([l.indice])); setElegir({ ls: [l], omitidos: 0, faltante: true }); };
  const descartar = async () => {
    if (!(await confirmar(`¿Descartar ${borradores.length} orden(es) en borrador (${borradores.map((o) => o.numero).join(", ")})?\nSus productos vuelven a "por comprar".`, { titulo: "Descartar borradores", boton: "Descartar", peligro: true }))) return;
    ejecutar(() => api(`/ventas/${ventaId}/descartar-borradores`, { method: "POST" }), (r) => `✓ Descartadas: ${r.descartadas.join(", ")}`);
  };
  const conectarLibre = async (l, c) => {
    const otra = !c.esta_venta;
    const txt = `«${l.descripcion_cliente || l.nombre}» queda cubierta con ${c.libre < (l.necesita || l.cantidad) ? c.libre : (l.necesita || l.cantidad)} de ${c.numero} ${c.proveedor}${c.documento ? ` (F ${c.documento})` : ""}: ${c.nombre} a ${fmt(c.precio)}.`
      + (otra ? `\nEs un sobrante de ${c.venta_numero} (no cubre nada allá): pasa a esta venta con la misma factura.` : "")
      + `\nSi la línea estaba pedida en una orden borrador, sale de esa orden (si queda vacía, se descarta).`;
    if (!(await confirmar(txt, { titulo: "Ya se compró en otra factura", boton: "Conectar" }))) return;
    setLibreDe(null);
    ejecutar(() => api(`/ventas/${ventaId}/conectar-libre`, { method: "POST", body: { indice: l.indice, orden_id: c.orden_id, k: c.k, motivo: "ya se compró en otra factura" } }),
      (r) => `✓ Conectada con ${r.compra}${r.ordenes?.length ? ` · sale de ${r.ordenes.join(", ")}` : ""}`);
  };
  const subirFacturaA = async (id) => { try { setFacturaDe(await api(`/ordenes-compra/${id}`)); } catch (e) { notify(e.message, "danger"); } };
  const descartarOrden = async (c) => {
    if (!(await confirmar(`¿Descartar la orden ${c.numero} (${c.proveedor}, borrador sin factura)?\nSus productos vuelven a "por comprar" y se puede elegir otro proveedor.`, { titulo: "Descartar orden", boton: "Descartar", peligro: true }))) return;
    ejecutar(() => api(`/ordenes-compra/${c.id}`, { method: "DELETE" }), `✓ ${c.numero} descartada: sus productos vuelven a "por comprar"`);
  };
  // Compra repetida sin factura (ej. marcada recibida y después llegó la factura en otra compra): se anula y queda la con factura
  const anularRepetida = async (o, otra) => {
    const motivo = await pedirTexto(`Se anula ${o.numero} (${o.proveedor_nombre}, sin factura, ${fmt(o.subtotal)} neto) y queda ${otra.numero}${otra.documento ? ` con la factura ${otra.documento}` : ""}.\nEl costo de la venta baja ${fmt(o.subtotal)}.\n\n¿Motivo? (queda en el historial)`, { titulo: `Anular ${o.numero} repetida`, placeholder: "repetida: la factura está en " + otra.numero });
    if (motivo === null) return;
    ejecutar(() => api(`/ordenes-compra/${o.id}/anular`, { method: "POST", body: { motivo: motivo || `repetida de ${otra.numero}` } }), `✓ ${o.numero} anulada: queda ${otra.numero}`);
  };
  const confirmarListos = () => ejecutar(() => conConfirmacion(`/ventas/${ventaId}/confirmar`), `✓ ${venta.numero}: productos listos`);
  const toggle = (i) => setSel((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  const marcarProveedor = (prov) => setSel(new Set(porComprar.filter((l) => l.proveedor === prov).map((l) => l.indice)));

  return (
    <Modal titulo={`// Cuadro de compra · ${venta.numero} · ${venta.cliente_nombre || "Sin cliente"}`} onClose={onClose} ancho="min(1600px, 98vw)"
      footer={<>
        <button className="btn btn-ghost" onClick={imprimir}>🖨 Imprimir</button>
        <button className="btn btn-ghost" onClick={excelCuadro}>↓ Excel del cuadro</button>
        {!soloVer && borradores.length > 0 && <button className="btn btn-ghost" disabled={ocupado} onClick={descartar}>Descartar borradores ({borradores.length})</button>}
        {!soloVer && <button className="btn btn-primary" onClick={() => setSubir(true)}>⇪ Subir facturas y boletas</button>}
        <button className="btn btn-ghost" onClick={onClose}>Cerrar</button>
      </>}>
      <div className="cuadro-imprimible">
        {!anulada && <AccionesVenta venta={venta} lineas={lineas} esAdmin={esAdmin} notify={notify} cargar={cargar} onGasto={() => setNuevoGasto(true)} onCerrar={onClose} />}
        {yaLista && (() => {
          const etapaTxt = { lista: "Material listo", despachada: "Venta despachada", entregada: "Venta entregada" }[venta.etapa];
          const fecha_ = venta.entrega_fecha || venta.despacho_fecha || venta.lista_fecha;
          return <div className="panel cuadro-cerrado">
            <strong>✓ {etapaTxt}{fecha_ ? ` el ${String(fecha_).slice(0, 10).split("-").reverse().join("-")}` : ""}</strong>
            <span className={`estado estado-${venta.estado_factura === "facturada" ? "ok" : "warn"}`}>{venta.estado_factura === "facturada" ? `Facturada${venta.facturas?.length ? ` (N° ${venta.facturas.join(", ")})` : ""}` : "Por facturar"}</span>
            {venta.etapa === "entregada" && <span className={`estado estado-${venta.estado_pago === "pagada" ? "ok" : "warn"}`}>{venta.estado_pago === "pagada" ? "Pagada" : "Por cobrar"}</span>}
            <span className="mini">Compras terminadas: solo detalle.</span>
            {esAdmin && <button className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={() => setEditarLista(!editarLista)}>{editarLista ? "Volver al detalle" : "✎ Editar compras"}</button>}
          </div>;
        })()}
        {lineas.some((l) => l.sobra > 0) && <div className="aviso" style={{ color: "var(--danger)", margin: "6px 0" }}>⚠ Llegó más de lo pedido en {lineas.filter((l) => l.sobra > 0).length} producto(s) ({lineas.filter((l) => l.sobra > 0).map((l) => l.nombre).slice(0, 3).join(", ")}{lineas.filter((l) => l.sobra > 0).length > 3 ? "…" : ""}): revisa si hay una compra o factura repetida. El gasto de más baja la utilidad. <button className="btn btn-ghost btn-xs" onClick={() => irA(lineas.filter((l) => l.sobra > 0).map((l) => `linea-${l.indice}`), "")}>👁 Ver y resolver</button></div>}
        {(() => { // Pasos: ① crear órdenes → ② órdenes creadas → ③ comprado. Abre en el paso que corresponde.
          const n = { por_comprar: 0, pedido: 0, comprado: 0, sobra: 0 };
          for (const l of lineas) { const g = GRUPO_LINEA(l); if (g in n) n[g]++; if (g === "sobra") n.comprado++; }
          const pasos = [["por_comprar", "① Crear órdenes", n.por_comprar, "Productos sin orden: elige proveedor y crea las órdenes."],
            ["pedido", "② Órdenes creadas", n.pedido, "Órdenes creadas, aún no compradas (sin documento): sube la factura cuando llegue el material, o descarta la que no se pidió."],
            ["comprado", "③ Comprado", n.comprado, "Material recibido o de bodega: revisa y corrige si algo no calza."]];
          const actual = paso;
          // % de avance: lo que pide la venta (según costo) que ya llegó o sale de bodega
          const av = (() => { let tot = 0, ok = 0; for (const l of lineas) { const c = Number(l.cantidad) || 0; if (!(c > 0)) continue; const w = Math.max(1, Number(l.compra_unit) || 0) * c;
            const cub = ["comprado", "stock"].includes(l.estado) ? c : Math.min(c, (Number(l.recibido) || 0) + (Number(l.stock) || 0)); tot += w; ok += w * (cub / c); } return tot ? Math.floor((ok / tot) * 100) : 0; })();
          return <div className="pasos-cuadro">
            <div className="pasos-barra">
              {pasos.map(([v, t, c], k) => <button key={v} className={`paso ${actual === v ? "activo" : ""} ${c === 0 ? "vacio" : ""}`} onClick={() => setVerGrupo(v)}>{t} <span className="paso-n">{c}</span>{k < 2 && <span className="paso-flecha">→</span>}</button>)}
              {totales.todo_comprado && <span className="paso fin">✓ Material listo</span>}
              <span className="avance-compras" title="Avance de compras: lo que pide la venta (según su costo) que ya llegó o sale de bodega">Compras {av}%<span className="avance-barra"><i style={{ width: `${av}%` }} /></span></span>
              <button className={`paso todo ${actual === "" ? "activo" : ""}`} onClick={() => setVerGrupo("")}>Todo {lineas.length}</button>
              {n.sobra > 0 && <button className="paso alerta" onClick={() => setVerGrupo("comprado")}>⚠ Sobra {n.sobra}</button>}
            </div>
            {actual && <div className="mini paso-ayuda">{pasos.find((p) => p[0] === actual)?.[3]}</div>}
          </div>;
        })()}
        {porRevisar > 0 && <div className="aviso" style={{ margin: "6px 0", color: "var(--danger)" }}>⚠ {porRevisar} compra(s) para revisar: factura repetida, mismos productos o mismo monto en dos compras. <button className="btn btn-ghost btn-xs" style={{ marginLeft: 6 }} onClick={() => irA([...revision.entries()].filter(([, a]) => a.some((x) => ["repetida", "misma_factura", "mismo_monto"].includes(x.tipo))).map(([id]) => `compra-${id}`))}>👁 Ver y resolver</button></div>}
        {(() => { const viejos = ordenes.filter((o) => o.estado === "borrador" && diasDesde(o.fecha || o.createdAt) >= 3);
          return !soloVer && viejos.length > 0 && <div className="aviso" style={{ margin: "6px 0" }}>⏳ {viejos.length === 1 ? "Compra en borrador" : `${viejos.length} compras en borrador`} hace días: {viejos.map((o) => <span key={o.id} style={{ whiteSpace: "nowrap" }}><button className="link" title="Ver la compra" onClick={() => verCompra(o.id)}>{o.numero} {o.proveedor_nombre} ({diasDesde(o.fecha || o.createdAt)} días)</button>
            {" "}<button className="btn btn-ghost btn-xs" title="Va al paso ② con esta orden elegida: Subir factura, Modificar, Descartar o Ya se compró en otra factura" onClick={() => resolverOrden(o)}>👁 Resolver</button></span>).reduce((a, b) => [a, " · ", b])}. ¿Se pidió, se compró en otro lado o se descarta?</div>; })()}
        {venta.orden_compra_cliente && <div className="mini">OC del cliente: <strong>{venta.orden_compra_cliente}</strong></div>}

        {!soloVer && totales.todo_comprado && ["registrada", "aceptada"].includes(venta.etapa) && (
          <div className="panel" style={{ borderColor: "var(--success)", background: "rgba(47,158,91,0.07)", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <strong style={{ color: "var(--success)" }}>✓ Todo el material está comprado o en stock</strong>
            <span className="mini">Confirma para que la venta pase a "Material listo" y Operativo pueda hacerla salir.</span>
            <button className="btn btn-primary" disabled={ocupado} onClick={confirmarListos}>Confirmar productos listos</button>
          </div>
        )}

        {!soloVer && paso === "por_comprar" && porComprar.length === 0 && <div className="panel" style={{ borderColor: "var(--success)" }}><strong style={{ color: "var(--success)" }}>✓ Todo tiene orden</strong> <span className="mini">· para comprar algo con otro proveedor, ve a ② y usa Modificar o Descartar orden.</span></div>}
        {!soloVer && enBodega.length > 0 && ["por_comprar", ""].includes(paso) && <div className="panel" style={{ borderColor: "var(--accent)" }}>
          <div className="panel-titulo">📦 En bodega hay material para {enBodega.length} producto(s) de esta venta</div>
          <div className="mini" style={{ marginBottom: 6 }}>Úsalo antes de comprar: su costo pasa a esta venta y baja el stock. Lo que falte sigue por comprar.</div>
          {enBodega.map((l) => <div key={l.indice} className="mini">• {l.nombre}: hay {l.inventario.stock} {l.unidad} a {fmt(l.inventario.costo_prom)} c/u (pide {l.cantidad})</div>)}
          <button className="btn btn-primary btn-sm" style={{ marginTop: 6, width: "auto", alignSelf: "flex-start" }} disabled={ocupado} onClick={usarBodegaTodo}>Usar bodega primero</button>
        </div>}
        {!soloVer && ["por_comprar", ""].includes(paso) && porComprar.length > 0 && (
          <div className="panel">
            <div className="panel-titulo">Sugerencia para lo que falta comprar ({porComprar.length} productos)</div>
            <div className="mini" style={{ marginBottom: 6 }}>Solo es una ayuda: antes de cambiar muestra "producto: antes → después". Lo que eliges a mano en cada línea es lo que va a la orden.</div>
            <SimuladorProveedores lineas={lineas} onAplicar={(lista, titulo) => aplicarSugerencia(null, lista, titulo, true)} />
          </div>
        )}

        {!soloVer && paso === "pedido" && <BarraOrdenes lineas={lineas} sel={sel} setSel={setSel} ordenes={ordenes} subirFacturaA={subirFacturaA} verCompra={verCompra} descartarOrden={descartarOrden}
          libresV={libresV} onYaCompro={(l) => setLibreDe(l)} sinProcesar={sinProcesar} ventaId={ventaId} onProcesar={(bandeja, orden) => setFacturaBandeja({ bandeja, orden })} />}
        {paso === "comprado" && <BarraComprado lineas={lineas} sel={sel} setSel={setSel} verCompra={verCompra} esAdmin={esAdmin} venta={venta} notify={notify} cargar={cargar} />}
        {!soloVer && ["por_comprar", ""].includes(paso) && porComprar.length > 0 && (
          <div className="panel barra-seleccion">
            {sel.size ? <strong>{sel.size} marcado(s) · {fmt(marcadas.reduce((a, l) => a + (Number(l.total_compra) || 0), 0))} neto</strong> : <strong style={{ color: "var(--warn)" }}>{AVISO_SEL} ↓</strong>}
            {porComprar.length > 0 && <button className="btn btn-ghost btn-sm" title="Marca todos los productos que faltan comprar" onClick={() => setSel(new Set(porComprar.map((l) => l.indice)))}>☑ Marcar todo lo por comprar ({porComprar.length})</button>}
            <button className="btn btn-ghost btn-sm" disabled={ocupado} onClick={asignarMarcadas}>Asignar proveedor…</button>
            <button className="btn btn-primary btn-sm" disabled={ocupado} onClick={crearOrden} title="Una orden por cada proveedor elegido en las líneas marcadas">Crear orden(es)</button>
            <BotonesSolicitud notify={notify} lineas={() => marcadas.map((l) => ({ venta_id: ventaId, indice: l.indice }))} />
            {(() => { const sp = porComprar.filter((l) => !(l.compra_unit > 0)); return sp.length > 0 && <button className="btn btn-ghost btn-sm" title="Marca los productos por comprar que no tienen precio, para pedir cotización" onClick={() => setSel(new Set(sp.map((l) => l.indice)))}>Sin precio ({sp.length})</button>; })()}
            {sel.size > 0 && <button className="link mini" onClick={() => setSel(new Set())}>Quitar marcas</button>}
          </div>
        )}

        {ayuda && <div className="mini ayuda-cuadro">Elige el proveedor de cada producto, crea las órdenes y sube las facturas cuando llegue el material. Cada producto dice en qué va y qué botón usar.</div>}
        <div style={{ textAlign: "right" }}><button className="link mini" onClick={cambiarAyuda}>ⓘ {ayuda ? "Ocultar ayudas" : "Mostrar ayudas"}</button></div>
        <div className="table-wrap">
          <table className="table table-compacta">
            <thead><tr>
              {(!soloVer || paso === "comprado") && <th><input type="checkbox" disabled={soloVer} checked={lineas.length > 0 && lineas.every((l) => sel.has(l.indice))} onChange={(e) => setSel(e.target.checked ? new Set(lineas.map((l) => l.indice)) : new Set())} title="Marcar todo (las órdenes se crean solo con lo que falta comprar)" /></th>}
              <th className="col-desc">Producto{ayuda && <div className="th-ayuda">Lo que pidió el cliente</div>}</th><th>Cant.</th>
              <th>Estado{ayuda && <div className="th-ayuda">En qué va y qué falta</div>}</th>
              <th>Comprar con{ayuda && <div className="th-ayuda">Proveedor y precio. ★ = más barato · 🔍 busca otros</div>}</th>
              <th>Compra unit.{ayuda && <div className="th-ayuda">Costo neto</div>}</th><th>Total compra{ayuda && <div className="th-ayuda">Sin IVA</div>}</th>
              <th>Venta unit.{ayuda && <div className="th-ayuda">Precio al cliente</div>}</th><th>Margen{ayuda && <div className="th-ayuda">Ganancia neta</div>}</th>
            </tr></thead>
            <tbody>
              {lineas.filter((l) => !paso || GRUPO_LINEA(l) === paso || (paso === "comprado" && GRUPO_LINEA(l) === "sobra")).map((l) => {
                const [txt, tono] = ESTADO_LINEA[l.estado] || [l.estado, "neutral"];
                const borr = (l.compras || []).filter((c) => c.estado === "borrador");
                const conOrden = l.estado === "pedido" && borr.length > 0;
                const bloqueada = soloVer || l.estado === "comprado" || l.estado === "stock" || conOrden;
                const recibidas = (l.compras || []).filter((c) => c.estado === "recibida");
                // Precio real: promedio de lo recibido (puede venir en varias compras); lo que falta, al precio cotizado
                const recs = l.estado !== "stock" ? (l.compras || []).filter((c) => c.estado === "recibida" && Number(c.cantidad) > 0) : [];
                const recQ = recs.reduce((a, c) => a + Number(c.cantidad), 0);
                const necQ = Math.max(0, l.cantidad - (l.stock || 0));
                const cr = recQ > 0 ? { ...recs[0], precio: Math.round(recs.reduce((a, c) => a + Number(c.precio) * Number(c.cantidad), 0) / recQ),
                  total: Math.round(Math.min(recQ, necQ) * (recs.reduce((a, c) => a + Number(c.precio) * Number(c.cantidad), 0) / recQ) + Math.max(0, necQ - recQ) * (Number(l.compra_unit) || 0)) } : null;
                const real = l.estado === "comprado" ? cr : null; // comprado: se muestra el proveedor real (parcial sigue eligiendo proveedor)
                return (
                  <tr key={l.indice} id={`linea-${l.indice}`} className={l.estado === "stock" ? "fila-stock" : !(l.compra_unit > 0) ? "fila-alerta" : ""}>
                    {(!soloVer || paso === "comprado") && <td><input type="checkbox" checked={sel.has(l.indice)} onChange={() => toggle(l.indice)} /></td>}
                    <td>{l.nombre}<div className="mini">{l.codigo ? `N° ${l.codigo}` : ""}</div>
                      {l.caso === "similar" && l.nombre_catalogo && l.nombre_catalogo !== l.nombre && <div className="mini" style={{ color: "var(--warn)" }} title="Los precios de las opciones son de este producto del catálogo: revisa que cumpla lo que pidió el cliente">precios de: {l.nombre_catalogo}</div>}
                      {l.complemento_de && <div className="mini" style={{ color: "var(--accent)" }}>↳ complemento de: {l.complemento_de}</div>}</td>
                    <td className="mini">{l.cantidad} {l.unidad}</td>
                    <td className="col-estado">
                      <span className={`estado estado-${tono}`} style={{ cursor: (l.compras.length || l.stock) ? "pointer" : undefined }} title={(l.compras.length || l.stock) ? "Toca para ver con qué está cubierto" : undefined}
                        onClick={() => (l.compras.length || l.stock) && setAbiertas((a) => { const n = new Set(a); if (n.has(l.indice)) n.delete(l.indice); else n.add(l.indice); return n; })}>{txt}{(l.compras.length || l.stock) ? (abiertas.has(l.indice) ? " ▴" : " ▾") : ""}</span>
                      <div className="situacion-linea">{l.estado === "stock" ? "🏠 Sale de bodega"
                        : l.estado === "comprado" ? `✅ Comprado y recibido${recibidas[0] ? ` · ${recibidas[0].numero} ${recibidas[0].proveedor}${recibidas[0].documento ? ` · F ${recibidas[0].documento}` : " · sin factura"}` : ""}`
                        : conOrden ? `📝 Solo en orden borrador (aún no comprado, sin documento) · ${borr.map((c) => `${c.numero} ${c.proveedor}`).join(", ")}${borr[0]?.fecha ? ` · hace ${diasDesde(borr[0].fecha)} día(s)` : ""}`
                        : l.estado === "parcial" ? `📦 Llegó una parte: faltan ${fmtCant(Math.max(0, (l.necesita || 0) - (l.recibido || 0)))}`
                        : l.estado === "por_comprar" ? (l.compras?.length ? "🛒 Por comprar (lo pedido no alcanza)" : "🛒 Por comprar · sin orden") : ""}</div>
                      {!soloVer && libresV[l.indice]?.length > 0 && (() => { const c = libresV[l.indice][0]; return <div className="mini sugerencia-libre">💡 {c.numero} {c.proveedor} trae {c.nombre} ({c.libre} libre{c.esta_venta ? "" : ` · sobrante de ${c.venta_numero}`})
                        <div><button className="btn btn-ghost btn-xs" onClick={() => conectarLibre(l, c)}>Conectar</button></div></div>; })()}
                      {["pedido", "parcial"].includes(l.estado) && l.necesita > 0 && <div className="mini" style={{ whiteSpace: "nowrap" }}>llegó {fmtCant(l.recibido)} de {fmtCant(l.necesita)}</div>}
                      {l.sobra > 0 && <div className="mini" style={{ color: "var(--danger)", fontWeight: 600, whiteSpace: "nowrap" }} title="Llegó más de lo que pide la venta: puede ser la misma factura registrada dos veces. El gasto de más baja la utilidad.">⚠ llegaron {fmtCant(l.llego_total)} de {fmtCant(l.llego_total - l.sobra)}{esAdmin && !anulada && <div><button className="btn btn-ghost btn-xs" onClick={() => sobraABodega(l)}>📦 Pasar {fmtCant(l.sobra)} a bodega</button></div>}</div>}
                      {l.inventario && ["por_comprar", "parcial"].includes(l.estado) && !soloVer && <div className="mini sugerencia-libre">📦 Bodega: {l.inventario.stock} {l.unidad} a {fmt(l.inventario.costo_prom)} c/u
                        <div><button className="btn btn-ghost btn-xs" onClick={() => okStock(l)}>Usar de bodega</button></div></div>}
                      {l.stock > 0 && <div className="mini">{l.stock} de stock{l.stock < l.cantidad ? ` · faltan ${l.cantidad - l.stock}` : ""}{!soloVer && <> · <button className="link mini" onClick={() => quitarStock(l)}>deshacer</button></>}</div>}
                      {!soloVer && !l.inventario && ["por_comprar", "parcial"].includes(l.estado) && <div><button className="link mini" style={{ color: "var(--text3)" }} title="Sin registro en 📦 Inventario: solo si existe en bodega desde antes (costo $0 para la venta)" onClick={() => okStock(l)}>stock antiguo (sin registro)</button></div>}
                      {l.no_vino && <div className="mini" style={{ color: "var(--danger)" }}>no vino en {l.no_vino.orden} ({l.no_vino.proveedor})
                        {!soloVer && <div><button className="link mini" onClick={() => comprarConOtro(l)}>Comprar con otro proveedor</button></div>}</div>}
                      {((!soloVer && !conOrden && ["por_comprar", "parcial", "pedido"].includes(l.estado)) || (l.sobra > 0 && (!soloVer || esAdmin))) && (ordenes || []).some((o) => o.estado === "recibida" && (o.items || []).some((it) => Number(it.producto_id) !== Number(l.producto_id))) && <div><button className="link mini" title="Si ya se compró pero quedó conectado con otra línea (ej. la factura lo asoció a otro producto)" onClick={() => yaComprado(l)}>ya se compró…</button></div>}
                      {(l.compras.length > 0 || l.stock > 0) && (abiertas.has(l.indice) || (() => { const t = (Number(l.stock) || 0) + l.compras.reduce((x, c) => x + (Number(c.cantidad) || 0), 0); return !l.comparte?.length && t - (Number(l.cantidad) || 0) > 0.001; })()) && (() => {
                        // Cubierto con: stock + cada compra (lo que llegó y lo pedido); de más si pasa lo que pide la venta
                        const total = (Number(l.stock) || 0) + l.compras.reduce((x, c) => x + (Number(c.cantidad) || 0), 0);
                        const pide = Number(l.cantidad) || 0;
                        const deMas = !l.comparte?.length && total - pide > 0.001;
                        return <div className="cubierto-con">
                          <span className="mini" style={{ color: "var(--text3)" }}>Cubierto con:</span>
                          {l.stock > 0 && <span className="mini"> 🏠 {fmtCant(l.stock)} de stock</span>}
                          {l.compras.map((c) => <div key={c.id + c.numero}><button className="link mini" onClick={() => verCompra(c.id)}>{c.numero} {c.proveedor}</button>
                            {c.cantidad > 0 && <span className="mini" style={{ color: "var(--muted)", whiteSpace: "nowrap" }}> · {fmtCant(c.cantidad)} {c.estado === "recibida" ? `llegó${c.documento ? "" : " (sin factura)"}` : c.estado === "borrador" ? "en borrador" : "pedido"}</span>}</div>)}
                          {(l.compras.length + (l.stock > 0 ? 1 : 0)) > 1 && <div className="mini" style={{ color: deMas ? "var(--danger)" : "var(--text3)", fontWeight: deMas ? 600 : 400 }}>= {fmtCant(total)} de {fmtCant(pide)}{deMas ? ` · ⚠ cubierto de más (${fmtCant(total - pide)})` : ""}{l.comparte?.length ? " (repartido con otras líneas)" : ""}</div>}
                        </div>; })()}
                      {l.comparte?.length > 0 && <div className="mini" style={{ color: "var(--warn)" }} title="Lo comprado de este producto se reparte entre las líneas de arriba hacia abajo">⚠ mismo N° del catálogo que la línea {l.comparte.join(", ")}: lo comprado se reparte entre ellas{l.caso === "similar" ? ". Si son productos distintos (ej. tapa 1x4 y tabla 1x8), al subir la factura elige esta línea en «Es para», o usa «ya se compró…»" : ""}</div>}
                      
                    </td>
                    <td>
                      {real ? <span><strong>{real.proveedor}</strong> <span className="mini">· {fmt(real.precio)}</span></span> :
                      conOrden ? <span><strong>{borr[0].proveedor}</strong> <span className="mini">· {fmt(borr[0].precio)} · orden {borr[0].numero}</span></span> :
                      <select className={`select-linea ${l.estado === "por_comprar" && !l.compras?.length ? "select-plan" : ""}`} style={{ minWidth: 170 }} disabled={bloqueada || ocupado} title={bloqueada ? "No se puede cambiar el proveedor: ver el aviso de abajo" : undefined} value={l.proveedor} onChange={(e) => cambiarLinea(l, e.target.value)}>
                        {!l.opciones.some((o) => o.proveedor === l.proveedor) && <option value={l.proveedor}>{l.proveedor === "SIN PROVEEDOR" ? "— Elegir —" : l.proveedor}</option>}
                        {l.opciones.map((o, k) => (
                          <option key={o.proveedor} value={o.proveedor}>{o.proveedor} · {fmt(o.precio)}{k === 0 ? " ★" : ""}{marcas(o).length ? ` · ${marcas(o).join(" · ")}` : ""}</option>
                        ))}
                        <option value="__buscar">🔍 Buscar precio en el catálogo…</option>
                        <option value="__otro">Elegir otro proveedor…</option>
                        {l.proveedor !== "COTIZAR" && <option value="COTIZAR">📋 Dejar para COTIZAR (mantiene el precio de referencia)</option>}
                        {l.proveedor !== "OTROS" && <option value="OTROS">Otro proveedor (OTROS, con precio de referencia)</option>}
                      </select>}
                      {!real && !bloqueada && esProvGenerico(l.proveedor) && !["COTIZAR", "OTROS", "SIN PROVEEDOR"].includes(l.proveedor) && <div className="mini" style={{ color: "var(--info, #2b6cb0)" }} title="Es un precio visto en internet: al crear la orden hay que elegir la tienda real">🌐 precio de internet: elige dónde comprar</div>}
                      {!real && l.cotizar_ref && ["COTIZAR", "OTROS"].includes(l.proveedor) && <div className="mini ref-cotizar" title="Precio del proveedor que tenía, para comparar cuando llegue la cotización">
                        ref. {l.cotizar_ref.proveedor} {fmt(l.cotizar_ref.precio)}{l.cotizar_ref.motivo ? ` · ${l.cotizar_ref.motivo}` : ""}</div>}
                      {bloqueada && <div className="mini" style={{ color: "var(--warn)", whiteSpace: "nowrap" }} title={soloVer ? "La venta está lista: para cambiar proveedores usa ✎ Editar compras" : l.estado === "stock" ? "Se cubre con stock de bodega: no se compra" : conOrden ? "Ya tiene orden: para cambiar el proveedor usa Modificar orden o Descartar orden" : "Ya está comprado: para corregir cantidad o precio abre la compra (C-…) y usa ✎ Modificar"}>
                        🔒 {soloVer ? "venta lista" : l.estado === "stock" ? "sale de bodega" : conOrden ? `ya tiene orden ${borr[0].numero}` : "ya comprado"}</div>}
                      {!real && !bloqueada && <button className="link mini" style={{ display: "block" }} title="Todos los precios de este producto y de productos parecidos del catálogo" onClick={() => setBuscar(l.indice)}>🔍 buscar precio</button>}
                      {!real && !conOrden && (() => { const o = l.opciones.find((x) => x.proveedor === l.proveedor); if (!o) return null; const v = vigencia(o); return <div className="mini">{l.estado === "por_comprar" && !l.compras?.length && <div style={{ color: "var(--warn)", fontWeight: 600 }} title="El proveedor y el precio son el plan (del catálogo); todavía no hay orden ni factura">📝 plan · aún sin comprar</div>}
                        {o.fecha ? `precio del ${o.fecha.split("-").reverse().join("-")}` : "precio cotizado"}{l.opciones.length > 1 ? ` · ${l.opciones.length} opciones` : ""}
                        {v && <div style={{ color: "var(--danger)" }} title={`Cotización válida hasta ${o.valido_hasta}`}>⚠ cotización {v}: confirmar precio</div>}
                        {o.medida_distinta ? <div style={{ color: "var(--danger)", fontWeight: 600 }} title="La descripción del proveedor trae otra medida que lo pedido">⚠ otra medida: {o.descripcion}</div>
                          : porConfirmar(o) && <div style={{ color: "var(--warn)" }} title={o.descripcion || ""}>⚠ por confirmar: {o.descripcion || "producto parecido"}</div>}
                        {o.pack && <div><strong>{textoPack(l.cantidad - (l.stock || 0), o.pack)}</strong></div>}
                        {o.vendedor && <div>vendedor: {o.vendedor}</div>}</div>; })()}
                      {!real && !bloqueada && (l.equivalentes || []).map((e) => (
                        <div key={e.producto_id} className="mini sugerencia-equivalente" title={e.opcion.descripcion || ""}>
                          💡 Con la misma medida, en N° {e.codigo} {e.nombre}: <strong>{e.opcion.proveedor} {fmt(e.opcion.precio)}</strong> · {String(e.opcion.fecha || "").split("-").reverse().join("-")}{e.opcion.documento ? ` · ${e.opcion.documento}` : ""}
                          {" "}<button className="link mini" disabled={ocupado} onClick={() => usarEquivalente(l, e)}>Usar</button>
                        </div>))}
                    </td>
                    <td className="price-cell compra" title={cr && !real ? `Llegaron ${recQ} a ${fmt(cr.precio)}; lo que falta, al precio cotizado` : undefined}>{cr ? fmt(cr.precio) : l.compra_unit > 0 ? fmt(l.compra_unit) : "sin precio"}</td>
                    <td className="price-cell compra">{fmt(cr ? cr.total : l.total_compra)}</td>
                    <td className="price-cell">{fmt(l.venta_unit)}</td>
                    {l.complemento_de ? <td className="mini" title="Va con otra línea: no tiene precio propio, su costo es de la venta">complemento</td> :
                    (() => { // Con lo comprado de verdad, el margen usa ese precio (no el que se cotizó)
                      const tv = l.venta_unit * l.cantidad; const tc = cr ? cr.total : l.total_compra;
                      const m = cr ? Math.round(tv - tc) : l.margen; const mp = cr ? (tv ? Math.round((m / tv) * 100) : 0) : l.margen_pct;
                      return <td className="mini" style={{ color: m < 0 ? "var(--danger)" : undefined }} title={cr ? "Margen con el precio real de la compra" : "Margen con el precio cotizado"}>{fmt(m)} · {mp}%
                      {l.compra_unit > 0 && l.compra_unit > l.venta_unit && <div><span className="estado estado-danger" title="El precio de compra es mayor que el de venta">⚠ pérdida</span><div style={{ color: "var(--danger)" }}>revisar unidad / presentación del costo</div></div>}
                      {l.estado !== "stock" && l.compra_unit > 0 && l.venta_unit > 0 && l.margen_pct >= 75 && <div style={{ color: "var(--warn)" }}>⚠ margen muy alto: revisar unidad / presentación</div>}
                      {Number(l.total_compra) > Number(totales.venta) && Number(totales.venta) > 0 && <div style={{ color: "var(--danger)", fontWeight: 700 }}>⚠ este producto cuesta más que toda la venta: revisar precio / presentación (¿tambor, saco, caja?)</div>}</td>; })()}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mini">★ = más barato. Las fechas son las del último precio de cada proveedor. Cambiar el proveedor cambia el costo y el margen de la venta.</div>

        {conectarGasto && <GastoVenta ventas={[ventaConItems]} notify={notify} onClose={() => setConectarGasto(null)} onListo={() => { setConectarGasto(null); cargar(); }}
          inicial={{ gasto: conectarGasto, gasto_id: conectarGasto.id, venta_id: venta.id, total: Number(conectarGasto.monto), iva: Number(conectarGasto.iva) || 0, descripcion: conectarGasto.descripcion,
            tipo_documento: Number(conectarGasto.iva) > 0 ? "factura" : "boleta", documento: String(conectarGasto.comprobante || "").replace(/^(FACT|BOL)\.?\s*/i, ""),
            proveedor: String(conectarGasto.descripcion || "").split(" · ").slice(1).join(" ") || "", fecha: String(conectarGasto.fecha || "").slice(0, 10), empresa: conectarGasto.empresa || venta.empresa }} />}
        {nuevoGasto && <GastoVenta ventas={[ventaConItems]} notify={notify} onClose={() => setNuevoGasto(false)} onListo={() => { setNuevoGasto(false); cargar(); }} inicial={{ venta_id: venta.id, empresa: venta.empresa }} />}
        {(ordenes.length > 0 || gastos.length > 0) && (
          <div className="panel">
            <div className="panel-titulo">Compras y gastos de la venta</div>
            <div className="mini" style={{ marginBottom: 6 }}>Cada compra y gasto cargado a esta venta. ⚠ marca las que conviene revisar (sin factura, factura repetida o mismos productos en dos compras).</div>
            <table className="table table-compacta">
              <thead><tr><th>Compra</th><th>Proveedor</th><th>Documento</th><th>Estado</th><th>Neto</th></tr></thead>
              <tbody>
                {ordenes.map((o) => { const avs = revision.get(o.id) || []; const abierta = verProd.has(o.id); return (<Fragment key={o.id}>
                  <tr id={`compra-${o.id}`} className={avs.some((a) => a.tipo === "repetida") ? "fila-alerta" : undefined}>
                    <td><button className="link" onClick={() => verCompra(o.id)}>{o.numero}</button>
                      <div><button className="pestana-productos" title="Ver qué productos trae esta compra" onClick={() => { const n = new Set(verProd); if (abierta) n.delete(o.id); else n.add(o.id); setVerProd(n); }}>{abierta ? "▾" : "▸"} {(o.items || []).length} producto(s)</button></div></td>
                    <td>{o.proveedor_nombre}
                      {avs.map((a, k) => <div key={k} className={`aviso-fila ${a.tipo === "repetida" ? "peligro" : ""}`}>{a.texto}
                        {a.anular && esAdmin && <> · <button className="link mini" onClick={() => anularRepetida(a.anular, a.con)}>Anular {a.anular.numero} (la sin factura)</button></>}
                        {a.con && <> · <button className="link mini" onClick={() => verCompra(a.con.id)}>ver {a.con.numero}</button></>}</div>)}
                    </td><td className="mini">{o.documento || "—"}</td><td><Estado valor={o.estado} />{o.estado === "borrador" && <div className="mini" style={{ color: "var(--text3)" }}>orden sin comprar · no hay documento</div>}</td>
                    <td className="price-cell compra">{fmt(o.subtotal)}</td>
                  </tr>
                  {abierta && <tr className="fila-productos"><td></td><td colSpan={4}>
                    {(o.items || []).map((it, k) => <div key={k} className="mini">• {it.nombre} · {Math.round(Number(it.cantidad) * 1000) / 1000} {String(it.unidad || "").toLowerCase()} × {fmt(it.precio)} = {fmt(Math.round(Number(it.cantidad) * Number(it.precio)))}</div>)}
                    {!(o.items || []).length && <div className="mini">Sin productos</div>}
                    {(() => { const suma = Math.round((o.items || []).reduce((a, it) => a + Number(it.cantidad) * Number(it.precio || 0), 0));
                      return Math.abs(suma - Number(o.subtotal)) > 10 && <div className="mini" style={{ color: "var(--danger)" }}>⚠ Los productos suman {fmt(suma)} y la compra {fmt(o.subtotal)} neto: falta el precio de algún producto. Corrígelo en <button className="link mini" onClick={() => verCompra(o.id)}>{o.numero}</button> → ✎ Modificar.</div>; })()}
                  </td></tr>}
                  </Fragment>); })}
                {gastos.map((g) => (
                  <tr key={`g${g.id}`}><td className="mini">Gasto</td><td>{g.descripcion}</td><td className="mini">{g.comprobante || "—"}</td><td><span className="estado estado-neutral">{TIPOS_GASTO[g.tipo] || g.tipo}</span><div className="mini">{Number(g.iva) > 0 ? `factura · IVA ${fmt(g.iva)} (crédito)` : "sin documento o boleta · no recupera IVA"}</div>
                    {esAdmin && !anulada && <button className="link mini" title="Era material de la venta (ej. aspersores): pasa a compra y cubre esos productos, sin duplicar el monto" onClick={() => setConectarGasto(g)}>↔ Conectar a productos</button>}</td><td className="price-cell compra">{fmt(g.monto)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="panel">
          <div className="resumen-utilidad">
            <div><span className="stat-label">Compra planificada</span><strong style={{ color: totales.compra > totales.venta ? "var(--danger)" : undefined }}>{fmt(totales.compra)}</strong><span className="mini">{totales.compra > totales.venta ? "⚠ revisar: supera la venta (algún costo mal cargado)" : "neto"}</span></div>
            <div><span className="stat-label">Comprado (facturas y boletas)</span><strong>{fmt(totales.compras_real)}</strong><span className="mini">recibido</span></div>
            <div><span className="stat-label">Total venta</span><strong>{fmt(totales.venta)}</strong><span className="mini">neto</span></div>
            <div><span className="stat-label">Gastos de la venta</span><strong>−{fmt(totales.gastos)}</strong><span className="mini">flete, combustible, otros · neto (sin IVA)</span></div>
            <div><span className="stat-label">{totales.todo_comprado ? "Utilidad real" : "Utilidad estimada"}</span>
              <strong style={{ color: totales.utilidad_actual >= 0 ? "var(--success)" : "var(--danger)" }}>{fmt(totales.utilidad_actual)}</strong>
              <span className="mini">{totales.todo_comprado ? "con lo realmente comprado" : `lo comprado + ${fmt(totales.falta_comprar)} por comprar`}</span></div>
          </div>
        </div>
      </div>
      {elegir && <ElegirProveedor proveedores={data.proveedores} linea={elegir.l || (elegir.faltante ? elegir.ls[0] : undefined)} lineas={elegir.ls} onClose={() => setElegir(null)}
        onElegir={(prov, precio) => {
          const e = elegir; setElegir(null);
          if (e.faltante) {
            const l = e.ls[0]; const falta = Math.max(0, l.cantidad - (l.stock || 0) - (l.recibido || 0) - (l.pedido || 0));
            return ejecutar(() => api("/ventas/agrupar/ordenes", { method: "POST", body: { lineas: [{ venta_id: ventaId, indice: l.indice, proveedor: prov }] } }),
              (r) => `✓ ${l.nombre}: orden ${r.creadas.map((c) => c.numero).join(", ")} con ${prov} por lo que falta (${falta} ${l.unidad || ""})`);
          }
          if (e.l) asignar([{ indice: e.l.indice, proveedor: prov, costo: precio }], `✓ ${e.l.nombre}: ${prov}`);
          else asignar(e.ls.map((l) => ({ indice: l.indice, proveedor: prov })), `✓ ${e.ls.length} producto(s) asignados a ${prov}${avisoOmitidos(e.omitidos)}`);
        }} />}
      {yaDe && <Modal titulo={`// Ya se compró · ${yaDe.nombre}`} onClose={() => setYaDe(null)} ancho={820}>
        <div className="aviso" style={{ marginBottom: 8 }}>Úsalo cuando el producto se compró con <strong>otro nombre o código</strong> en una factura ya registrada.</div>
        <div className="mini" style={{ marginBottom: 8 }}>Elige el producto de las compras de esta venta con que se compró «{yaDe.nombre}». La línea pasa a ese producto y queda comprada; la descripción del cliente no cambia y queda anotado "antes: …".</div>
        <table className="table table-compacta"><thead><tr><th>Compra</th><th className="col-desc">Producto comprado</th><th>Cant.</th><th></th></tr></thead><tbody>
          {(ordenes || []).filter((o) => o.estado !== "anulada").flatMap((o) => (o.items || []).map((it, n) => (
            <tr key={`${o.id}:${n}`}><td className="mini">{o.numero} · {o.proveedor_nombre}</td><td>{it.nombre}</td><td className="mini">{it.cantidad}</td>
              <td>{Number(it.producto_id) === Number(yaDe.producto_id) ? <span className="mini">es el mismo producto</span>
                : o.estado !== "recibida" ? <span className="mini">{o.estado} · sin factura</span>
                : <button className="btn btn-ghost btn-sm" onClick={() => conectarComprado(yaDe, o.id, n)}>Es este</button>}</td></tr>)))}
        </tbody></table>
      </Modal>}
      {compra && <DetalleOrden orden={compra} esAdmin={esAdmin} puedeOperar notify={notify} onClose={() => { setCompra(null); cargar(); }}
        onEditar={() => { const id = compra.id; setCompra(null); irACompra?.(id); }} onCambio={() => verCompra(compra.id)} onEliminada={() => { setCompra(null); cargar(); }} />}
      {buscar != null && <BuscarPrecio ventaId={ventaId} indice={buscar} notify={notify} onClose={() => setBuscar(null)} onHecho={() => { setBuscar(null); cargar(); }} />}
      {/* Mismo registro de facturas que 📥 Documentos y Compras: "→ Esta compra / Otra venta / Gasto", ✂ dividir, "Es para" */}
      {libreDe && <Modal titulo={`// Ya se compró en otra factura · ${libreDe.descripcion_cliente || libreDe.nombre}`} onClose={() => setLibreDe(null)} ancho={760}>
        <div className="mini" style={{ marginBottom: 8 }}>Solo se muestra lo <strong>libre</strong>: lo que no cubre ninguna línea de esta ni de otra venta. Lo que ya está asignado (ej. un adhesivo por venta) nunca aparece aquí.</div>
        {!(libresV[libreDe.indice] || []).length ? <div className="mini">No hay nada libre que calce con este producto. Si se compró, sube la factura en su orden.</div> :
          (libresV[libreDe.indice] || []).map((c) => <div key={`${c.orden_id}:${c.k}`} className="compra-decidir">
            <div><strong>{c.numero}</strong> {c.proveedor}{c.documento ? ` · F ${c.documento}` : ""} · {c.nombre} · {fmt(c.precio)}<div className="mini">{c.libre} libre · {c.esta_venta ? "de esta venta" : `sobrante de ${c.venta_numero} ${nombreCorto(c.venta_cliente, 18)}`}{c.mismo ? " · mismo producto" : " · parecido"}</div></div>
            <button className="btn btn-primary btn-sm" onClick={() => conectarLibre(libreDe, c)}>Conectar</button>
          </div>)}
      </Modal>}
      {facturaBandeja && <FacturaCompra bandeja={facturaBandeja.bandeja} orden={facturaBandeja.orden} proveedores={data.proveedores} notify={notify} onListo={() => cargar()} onClose={() => { setFacturaBandeja(null); cargar(); }} />}
      {facturaDe && <FacturaCompra orden={facturaDe} proveedores={data.proveedores} notify={notify} onListo={() => cargar()} onClose={() => { setFacturaDe(null); cargar(); }} />}
      {subir && <FacturaCompra venta={venta} proveedores={data.proveedores} notify={notify} onListo={() => cargar()} onClose={() => { setSubir(false); cargar(); }} />}
    </Modal>
  );
}

// Hoja para imprimir (Carta horizontal): productos agrupados por proveedor, con casilla para marcar a mano
export function imprimirCuadroDatos(data, esAdmin) {
  const { venta, totales } = data; const lineas = data.lineas || [];
  const grupos = new Map();
  for (const l of lineas) { if (!grupos.has(l.proveedor)) grupos.set(l.proveedor, []); grupos.get(l.proveedor).push(l); }
  const prov = [...grupos.entries()].sort((a, b) => (a[0] === "SIN PROVEEDOR") - (b[0] === "SIN PROVEEDOR") || a[0].localeCompare(b[0]));
  const contacto = Object.fromEntries((data.resumen_proveedores || []).map((p) => [p.proveedor, p.contacto]));
  const cuerpo = `<h1>Cuadro de compra · ${h(venta.numero)} · ${h(venta.cliente_nombre || "Sin cliente")}</h1>
    <div class="sub">${[venta.orden_compra_cliente ? `OC ${h(venta.orden_compra_cliente)}` : "", venta.id_solicitud ? `ID ${h(venta.id_solicitud)}` : "", `impreso el ${new Date().toLocaleDateString("es-CL")}`].filter(Boolean).join(" · ")}</div>
    ${prov.map(([p, ls]) => `<div class="grupo"><h2><span>${h(p === "SIN PROVEEDOR" ? "Sin proveedor elegido" : p)}${contacto[p] ? ` <span class="mini">· ${h(contacto[p])}</span>` : ""}</span><span>${ls.length} prod. · ${fmt(ls.reduce((s2, l) => s2 + l.total_compra, 0))}</span></h2>
      <table><colgroup><col style="width:46px"><col style="width:18px"><col><col style="width:38px"><col style="width:66px"><col style="width:70px"><col style="width:80px"><col style="width:70px"></colgroup><thead><tr><th>N°</th><th class="chk"></th><th>Producto</th><th class="num">Cant.</th><th class="cen">Unidad</th><th class="num">Precio unit.</th><th class="num">Total</th><th class="obs">Compra</th></tr></thead><tbody>
      ${ls.map((l) => `<tr${l.estado === "stock" ? ' style="text-decoration:line-through;color:#777"' : ""}><td>${h(l.codigo || "")}</td><td class="chk">${l.estado === "stock" ? "✓" : "☐"}</td><td>${h(l.nombre)}${l.stock > 0 && l.estado !== "stock" ? `<div class="mini">${l.stock} de stock · comprar ${l.cantidad - l.stock}</div>` : ""}${l.no_vino ? `<div class="aviso">no vino en ${h(l.no_vino.orden)} (${h(l.no_vino.proveedor)})</div>` : ""}${l.complemento_de ? `<div class="mini">↳ complemento de: ${h(l.complemento_de)}</div>` : ""}</td><td class="num">${l.cantidad}</td><td class="cen">${h(l.unidad || "")}</td>
        <td class="num">${l.compra_unit > 0 ? fmt(l.compra_unit) : "sin precio"}</td><td class="num">${fmt(l.total_compra)}</td><td class="obs">${h(textoCompra(l.estado, l.compras.map((c) => c.numero)))}</td></tr>`).join("")}
      </tbody></table></div>`).join("")}
    <div class="pie">Total compra: <strong>${fmt(lineas.reduce((s2, l) => s2 + l.total_compra, 0))}</strong> neto · falta comprar ${fmt(totales.falta_comprar)}${esAdmin ? ` · venta ${fmt(totales.venta)} · utilidad ${fmt(totales.utilidad_actual)}` : ""}</div>`;
  imprimirHTML(nombreArchivo("Cuadro de compra", venta.numero, venta.cliente_nombre, venta.orden_compra_cliente ? `OC ${venta.orden_compra_cliente}` : venta.id_solicitud), cuerpo);
}
// Desde la venta: trae el cuadro y lo imprime
export async function imprimirCuadro(ventaId, esAdmin) {
  imprimirCuadroDatos(await api(`/ventas/${ventaId}/cuadro-compra`), esAdmin);
}

// Buscar precio para una línea: todos los proveedores del producto y de productos parecidos del catálogo
// (precios cargados en otro producto escrito distinto). Al usar uno de un parecido, se puede guardar en el producto de la línea.
function BuscarPrecio({ ventaId, indice, notify, onClose, onHecho }) {
  const [d, setD] = useState(null);
  const [q, setQ] = useState("");
  const [guardar, setGuardar] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const cargar = useCallback((texto) => {
    setD(null);
    api(`/ventas/${ventaId}/buscar-precio?indice=${indice}${texto ? `&q=${encodeURIComponent(texto)}` : ""}`)
      .then((r) => { setD(r); setQ((x) => x || r.q); }).catch((e) => { notify(e.message, "danger"); onClose(); });
  }, [ventaId, indice, notify, onClose]);
  useEffect(() => { cargar(""); }, [cargar]);
  const usar = async (o, desde) => {
    setOcupado(true);
    try {
      await api(`/ventas/${ventaId}/precio-linea`, { method: "POST", body: { indice, proveedor: o.proveedor, precio: o.precio, desde_producto_id: desde || null, guardar: !!desde && guardar } });
      notify(`✓ ${d.linea.nombre}: ${o.proveedor} ${fmt(o.precio)}${desde && guardar ? " · guardado en el catálogo" : ""}`);
      onHecho();
    } catch (e) { notify(e.message, "danger"); setOcupado(false); }
  };
  const fechaTxt = (f) => (f ? f.split("-").reverse().join("-") : "");
  // "No cumple" (ej. fotocelda 5A cuando se pide 10A): ese precio deja de competir para ese producto
  const noCumple = async (o) => {
    if (!o.id) return;
    const motivo = await pedirTexto(`¿Por qué el precio de ${o.proveedor} (${o.descripcion || fmt(o.precio)}) no cumple?`, { titulo: "No cumple la especificación", placeholder: "Ej.: es de 5A, se pide 10A", obligatorio: true, boton: "No cumple" });
    if (!motivo) return;
    try { await api(`/precios/${o.id}/no-cumple`, { method: "POST", body: { motivo } }); notify(`Precio de ${o.proveedor} descartado para ese producto`); cargar(q === d?.q ? "" : q); }
    catch (e) { notify(e.message, "danger"); }
  };
  const filas = (ops, desde, actual) => ops.map((o, k) => (
    <tr key={o.proveedor}>
      <td><strong>{o.proveedor}</strong>{k === 0 ? " ★" : ""}{actual && actual === o.proveedor ? <span className="mini"> · elegido</span> : ""}
        {o.vendedor && <div className="mini">vendedor: <strong>{o.vendedor}</strong></div>}
        {o.descripcion && <div className="mini" title="Así lo escribió el proveedor">{o.descripcion}</div>}
        {marcas(o).length > 0 && <div className="mini" style={{ color: vigencia(o) ? "var(--danger)" : "var(--warn)" }}>{marcas(o).join(" · ")}</div>}</td>
      <td className="price-cell compra">{fmt(o.precio)}{o.pack ? <div className="mini">c/u (pack x{o.pack})</div> : null}</td>
      <td className="mini">{fechaTxt(o.fecha)}{o.documento ? <div>{o.documento}</div> : null}{o.valido_hasta ? <div>válida hasta {fechaTxt(o.valido_hasta)}</div> : null}</td>
      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
        {o.id && !desde && <button className="btn btn-ghost btn-sm" style={{ marginRight: 4 }} disabled={ocupado} title="No cumple la especificación (medida, potencia, amperaje…): deja de competir" onClick={() => noCumple(o)}>No cumple</button>}
        <button className="btn btn-primary btn-sm" disabled={ocupado} onClick={() => usar(o, desde)}>Usar</button></td>
    </tr>
  ));
  return (
    <Modal titulo="// Buscar precio" onClose={onClose} ancho={760} footer={<button className="btn btn-ghost" onClick={onClose}>Cerrar</button>}>
      {!d ? <Cargando /> : <>
        <div style={{ marginBottom: 10 }}><strong>{d.linea.nombre}</strong> <span className="mini">· N° {d.linea.codigo} · {d.linea.unidad} · ahora {d.linea.proveedor} {d.linea.costo ? fmt(d.linea.costo) : "sin precio"}</span></div>
        <div className="panel-titulo">Precios de este producto</div>
        {d.propios.length ? <table className="table table-compacta"><tbody>{filas(d.propios, null, d.linea.proveedor)}</tbody></table>
          : <div className="aviso" style={{ marginBottom: 8 }}>Este producto no tiene precios en el catálogo. Busca abajo si el precio quedó cargado en un producto escrito distinto.</div>}
        <div className="panel-titulo" style={{ marginTop: 14 }}>Productos parecidos del catálogo con precio</div>
        <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
          <input className="input-mini" style={{ flex: 1, padding: "5px 8px" }} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && cargar(q)} placeholder="Ej: perno 1/2 x 1 1/4" />
          <button className="btn btn-ghost btn-sm" onClick={() => cargar(q)}>Buscar</button>
        </div>
        <label className="mini" style={{ display: "block", marginBottom: 8 }}><input type="checkbox" checked={guardar} onChange={(e) => setGuardar(e.target.checked)} /> Al usar un precio de un producto parecido, guardarlo también en N° {d.linea.codigo} (así la próxima vez sale solo)</label>
        {!d.parecidos.length ? <div className="mini">No hay productos parecidos con precio. Prueba con menos palabras (ej. "perno 1/2").</div>
          : d.parecidos.map((p) => (
            <div key={p.id} style={{ borderTop: "1px solid var(--border, #ddd)", padding: "6px 0" }}>
              <div>{p.nombre} <span className="mini">· N° {p.codigo} · {p.unidad}{p.unidad !== d.linea.unidad ? " ⚠ otra unidad" : ""} · {p.parecido}% parecido</span></div>
              <table className="table table-compacta"><tbody>{filas(p.opciones, p.id)}</tbody></table>
            </div>
          ))}
      </>}
    </Modal>
  );
}

// Nombres de relleno: sirven como nota en la línea, pero no son proveedores (no se crean órdenes a ellos)
const RELLENO = ["OTRO", "OTROS", "COTIZAR", "POR COTIZAR", "A COTIZAR", "VARIOS", "PENDIENTE", "POR DEFINIR", "SIN PROVEEDOR", "SIN IDENTIFICAR", "SISTEMA", "?", "-", "X"];
const esRelleno = (s) => RELLENO.includes(String(s || "").trim().toUpperCase().replace(/\.$/, ""));

// Elegir proveedor de una lista (todos los proveedores, buscando por nombre), con los precios que tenga el producto.
// linea: una línea (se puede poner precio) · lineas: varias marcadas (cada una toma su precio con ese proveedor)
function ElegirProveedor({ proveedores, linea, lineas, onElegir, onClose }) {
  const [q, setQ] = useState("");
  const [elegido, setElegido] = useState(null);
  const [precio, setPrecio] = useState("");
  const precios = new Map();
  if (linea) for (const o of linea.opciones) precios.set(o.proveedor, o.precio);
  const cuenta = new Map();
  if (lineas) for (const l of lineas) for (const o of l.opciones) cuenta.set(o.proveedor, (cuenta.get(o.proveedor) || 0) + 1);
  const Q = q.trim().toUpperCase();
  const todos = [...new Set([...precios.keys(), ...cuenta.keys(), ...proveedores])].filter((p) => !esRelleno(p));
  const filtrados = todos.filter((p) => !Q || p.includes(Q))
    .sort((a, b) => (precios.has(b) - precios.has(a)) || ((precios.get(a) || 0) - (precios.get(b) || 0)) || ((cuenta.get(b) || 0) - (cuenta.get(a) || 0)) || a.localeCompare(b));
  const nuevo = Q && !todos.includes(Q) ? Q : null;
  const tomar = (p) => {
    if (lineas) return onElegir(p, null);
    setElegido(p); setPrecio(precios.has(p) ? String(precios.get(p)) : "");
  };
  const confirmarLinea = () => {
    const n = Number(String(precio).replace(/[^\d]/g, ""));
    onElegir(elegido, n > 0 ? n : null);
  };
  return (
    <Modal titulo={linea ? "// Elegir proveedor" : `// Asignar proveedor a ${lineas.length} producto(s)`} onClose={onClose} ancho={560}
      footer={<>{elegido && <button className="btn btn-primary" onClick={confirmarLinea}>Usar {elegido}</button>}<button className="btn btn-ghost" onClick={onClose}>Cancelar</button></>}>
      {linea && <div style={{ marginBottom: 8 }}><strong>{linea.nombre}</strong> <span className="mini">· {linea.cantidad} {linea.unidad} · ahora {linea.proveedor} {linea.compra_unit > 0 ? fmt(linea.compra_unit) : "sin precio"}</span></div>}
      {!elegido ? <>
        <input autoFocus className="input-mini" style={{ width: "100%", padding: "6px 8px", marginBottom: 8 }} placeholder="Buscar proveedor (ej. bac)" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (filtrados[0] || nuevo)) tomar(filtrados[0] || nuevo); }} />
        <div style={{ maxHeight: 340, overflowY: "auto" }}>
          {filtrados.slice(0, 80).map((p) => (
            <button key={p} className="fila-elegir" onClick={() => tomar(p)}>
              <span>{p}</span>
              <span className="mini">{precios.has(p) ? fmt(precios.get(p)) : cuenta.has(p) ? `precio en ${cuenta.get(p)} de ${lineas.length}` : ""}</span>
            </button>
          ))}
          {!filtrados.length && !nuevo && <div className="mini">No hay proveedores con ese nombre.</div>}
        </div>
        {!Q && <div className="mini" style={{ marginTop: 8 }}>Sin proveedor definido (se puede crear la orden; no se guarda como proveedor):{" "}
          {["OTROS", "COTIZAR"].map((n) => <button key={n} className="btn btn-ghost btn-sm" style={{ marginLeft: 4 }} onClick={() => tomar(n)}>{n}</button>)}</div>}
        {nuevo && <div style={{ marginTop: 8 }}>
          <button className="btn btn-ghost btn-sm" onClick={() => tomar(nuevo)}>Usar «{nuevo}» {esRelleno(nuevo) ? "(sin proveedor definido)" : "(proveedor nuevo)"}</button>
          <div className="mini">{esRelleno(nuevo) ? `"${nuevo}" no se guarda como proveedor ni con precios en el catálogo, pero se puede crear la orden de compra con ese nombre.` : "No se guarda en ninguna parte hasta crear la orden de compra."}</div>
        </div>}
      </> : <>
        <div style={{ marginBottom: 8 }}>Proveedor: <strong>{elegido}</strong> <button className="link mini" onClick={() => setElegido(null)}>cambiar</button></div>
        <div className="field"><label>Precio unitario neto{precios.has(elegido) ? " (del catálogo)" : ""}</label>
          <input autoFocus value={precio} onChange={(e) => setPrecio(e.target.value)} onKeyDown={(e) => e.key === "Enter" && confirmarLinea()} placeholder={elegido === linea.proveedor && linea.compra_unit > 0 ? `vacío = mantener ${fmt(linea.compra_unit)}` : "vacío = queda sin precio"} /></div>
      </>}
    </Modal>
  );
}


// --- Simular proveedores: cuánto cuesta comprar con menos proveedores -------------------------------------------
// Cada producto por comprar va al más barato entre los proveedores que quedan. Si nadie más lo tiene, o si saltaría
// mucho de precio (falta un buen segundo precio), queda POR COTIZAR con el precio de referencia: así el total no se
// infla por falta de datos y se sabe qué recotizar.
const NO_PROV = new Set(["SIN PROVEEDOR", "COTIZAR", "OTROS"]);
const SALTO = 0.25; // más de 25% sobre lo más barato: se sugiere recotizar en vez de pagar la diferencia
const opcionesDe = (l) => l.opciones.filter((o) => !o.medida_distinta && !NO_PROV.has(o.proveedor) && Number(o.precio) > 0).sort((a, b) => a.precio - b.precio);
const pctTxt = (d, t) => `${Math.round((Math.abs(d) / (t || 1)) * 1000) / 10}%`;

// decision: Map(indice → "mover" | "dejar" | "cotizar")
function asignarCon(pendientes, permitidos, decision = new Map(), umbral = SALTO) {
  const asign = []; const cotizar = []; const sinPrecio = [];
  for (const l of pendientes) {
    const ops = opcionesDe(l);
    const mejor = ops[0];
    const perm = ops.find((o) => !permitidos || permitidos.has(o.proveedor));
    const dec = decision.get(l.indice);
    const ref = mejor ? { proveedor: mejor.proveedor, precio: mejor.precio } : l.cotizar_ref || null;
    if (dec === "cotizar") { cotizar.push({ l, ref, motivo: "marcado para cotizar" }); continue; }
    if (dec === "dejar" && mejor) { asign.push({ indice: l.indice, proveedor: mejor.proveedor, precio: mejor.precio, total: mejor.precio * l.cant, dejado: true }); continue; }
    if (!perm) { if (ref) cotizar.push({ l, ref, motivo: mejor ? `solo lo tenía ${mejor.proveedor}` : "sin precio" }); else sinPrecio.push(l); continue; }
    if (mejor && perm !== mejor && perm.precio > mejor.precio * (1 + umbral) && dec !== "mover") {
      cotizar.push({ l, ref, alt: perm, salto: true, motivo: `subiría ${pctTxt(perm.precio - mejor.precio, mejor.precio)} al sacarlo de ${mejor.proveedor}` });
      continue;
    }
    asign.push({ indice: l.indice, proveedor: perm.proveedor, precio: perm.precio, total: perm.precio * l.cant });
  }
  const porProv = new Map();
  for (const a of asign) { const x = porProv.get(a.proveedor) || { proveedor: a.proveedor, lineas: 0, total: 0 }; x.lineas++; x.total += a.total; porProv.set(a.proveedor, x); }
  const conocido = asign.reduce((s, a) => s + a.total, 0);
  const estimado = cotizar.reduce((s, c) => s + (c.ref?.precio || 0) * c.l.cant, 0);
  return { asign, cotizar, sinPrecio, conocido, estimado, total: conocido + estimado, proveedores: [...porProv.values()].sort((a, b) => b.total - a.total) };
}
// Todos los proveedores con precio para algún producto pendiente
const provDe = (pendientes) => new Set(pendientes.flatMap((l) => opcionesDe(l).map((o) => o.proveedor)));
// Escenarios: se saca de a un proveedor según el criterio; lo que nadie más tiene queda por cotizar (no se pierde)
//  encarece: el que menos sube el costo (sin mandar productos a cotizar si se puede) · productos: el que tiene menos productos · monto: el que suma menos
function escenarios(pendientes, criterio = "encarece") {
  let quedan = new Set(asignarCon(pendientes, provDe(pendientes)).proveedores.map((p) => p.proveedor));
  const out = [];
  for (let paso = 0; paso < 40; paso++) {
    const r = asignarCon(pendientes, quedan);
    const usados = new Set(r.proveedores.map((p) => p.proveedor));
    quedan = usados;
    out.push({ n: usados.size, r, quedan: new Set(usados), sacado: out.length ? out[out.length - 1].proximo : null });
    if (usados.size <= 1) break;
    let mejor = null;
    for (const p of r.proveedores) {
      const prueba = new Set(usados); prueba.delete(p.proveedor);
      const x = asignarCon(pendientes, prueba);
      const nuevosCot = x.cotizar.length - r.cotizar.length;
      const puntaje = criterio === "productos" ? [p.lineas, nuevosCot, x.total]
        : criterio === "monto" ? [p.total, nuevosCot, x.total]
        : [nuevosCot, x.conocido + x.estimado];
      const menor = (x2, y2) => { for (let i = 0; i < x2.length; i++) if (x2[i] !== y2[i]) return x2[i] < y2[i]; return false; };
      if (!mejor || menor(puntaje, mejor.puntaje)) mejor = { p: p.proveedor, puntaje, prueba };
    }
    if (!mejor) break;
    out[out.length - 1].proximo = mejor.p;
    quedan = mejor.prueba;
  }
  return out;
}
// Menos proveedores con tolerancia: un proveedor sale si todos sus productos los tiene otro de los que quedan
// a no más de T% sobre el precio más barato de ese producto
function consolidar(pendientes, T) {
  let quedan = new Set(asignarCon(pendientes, provDe(pendientes)).proveedores.map((p) => p.proveedor));
  for (let cambio = true; cambio;) {
    cambio = false;
    const r = asignarCon(pendientes, quedan, new Map(), 9);
    for (const p of [...r.proveedores].sort((a, b) => a.lineas - b.lineas || a.total - b.total)) {
      if (quedan.size <= 1) break;
      const resto = new Set(quedan); resto.delete(p.proveedor);
      const suyos = r.asign.filter((a) => a.proveedor === p.proveedor).map((a) => pendientes.find((l) => l.indice === a.indice));
      const ok = suyos.every((l) => { const ops = opcionesDe(l); const alt = ops.find((o) => resto.has(o.proveedor)); return alt && alt.precio <= ops[0].precio * (1 + T); });
      if (ok) { quedan = resto; cambio = true; break; }
    }
  }
  return quedan;
}

function SimuladorProveedores({ lineas, onAplicar }) {
  const [abierto, setAbierto] = useState(false);
  const [fuera, setFuera] = useState(new Set());
  const [sel, setSel] = useState(null); // proveedor cuyos productos se ven a la derecha
  const [orden, setOrden] = useState("facil");
  const [criterio, setCriterio] = useState("encarece");
  const [decision, setDecision] = useState(new Map()); // indice → mover | dejar | cotizar
  const pendientes = useMemo(() => lineas.filter((l) => l.estado === "por_comprar" && !l.complemento_de).map((l) => ({ ...l, cant: Math.max(0, l.cantidad - (l.stock || 0)) })).filter((l) => l.cant > 0), [lineas]);
  const disponibles = useMemo(() => [...provDe(pendientes)], [pendientes]);
  const base = useMemo(() => asignarCon(pendientes, null), [pendientes]);
  const permitidos = useMemo(() => new Set(disponibles.filter((p) => !fuera.has(p))), [disponibles, fuera]);
  const sim = useMemo(() => asignarCon(pendientes, permitidos, decision), [pendientes, permitidos, decision]);
  // Tres opciones de arriba: más barato, hasta 10% y hasta 30% más caro por producto
  const opciones = useMemo(() => {
    if (!pendientes.length) return [];
    return [["Más barato por producto", null], ["Hasta 10% más caro por producto", 0.10], ["Hasta 30% más caro por producto", 0.30]].map(([titulo, T]) => {
      const quedan = T == null ? new Set(base.proveedores.map((p) => p.proveedor)) : consolidar(pendientes, T);
      const r = asignarCon(pendientes, quedan, new Map(), 9);
      return { titulo, T, quedan, r, fuera: new Set(disponibles.filter((p) => !quedan.has(p))) };
    });
  }, [pendientes, base, disponibles]);
  const esc = useMemo(() => (pendientes.length ? escenarios(pendientes, criterio) : []), [pendientes, criterio]);
  // Cada proveedor: lo que se le compra y cuánto cuesta sacarlo (o qué quedaría por cotizar)
  const filas = useMemo(() => {
    if (!abierto) return [];
    return disponibles.map((p) => {
      const x = sim.proveedores.find((y) => y.proveedor === p);
      const cotiza = pendientes.filter((l) => opcionesDe(l).some((o) => o.proveedor === p)).length;
      if (fuera.has(p) || !x) return { proveedor: p, fuera: fuera.has(p), lineas: 0, total: 0, cotiza, extra: 0, aCotizar: 0 };
      const sin = new Set(permitidos); sin.delete(p);
      const r = asignarCon(pendientes, sin, decision);
      return { proveedor: p, fuera: false, lineas: x.lineas, total: x.total, cotiza, extra: r.conocido - sim.conocido + (r.estimado - sim.estimado), aCotizar: r.cotizar.length - sim.cotizar.length };
    }).sort((a, b) => (a.fuera !== b.fuera ? (a.fuera ? 1 : -1)
      : orden === "monto" ? b.total - a.total
      : (a.lineas === 0) !== (b.lineas === 0) ? (a.lineas === 0 ? 1 : -1)
      : a.aCotizar - b.aCotizar || a.extra - b.extra || a.lineas - b.lineas));
  }, [abierto, disponibles, sim, fuera, permitidos, pendientes, orden, decision]);
  if (!pendientes.length || disponibles.length < 2) return null;
  // Margen de la venta con lo ya comprado/pedido + lo simulado
  const ventaNeta = lineas.reduce((s, l) => s + Number(l.total_venta || 0), 0);
  const fijo = lineas.filter((l) => !pendientes.some((p) => p.indice === l.indice)).reduce((s, l) => s + Number(l.total_compra || 0), 0);
  const margen = (t) => (ventaNeta ? Math.round(((ventaNeta - fijo - t) / ventaNeta) * 1000) / 10 : 0);
  const masQue = (t) => t - base.total;
  const abrirCon = (f) => { setFuera(new Set(f)); setDecision(new Map()); setSel(null); setAbierto(true); setTimeout(() => document.getElementById("sim-detalle")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60); };
  const toggle = (p) => setFuera((f) => { const n = new Set(f); n.has(p) ? n.delete(p) : n.add(p); return n; });
  const decidir = (indice, d) => setDecision((m) => { const n = new Map(m); if (!d) n.delete(indice); else n.set(indice, d); return n; });
  // Lista para aplicar: cambios de proveedor + lo que queda por cotizar (con su referencia)
  const listaDe = (r) => {
    const actual = new Map(lineas.map((l) => [l.indice, l.proveedor]));
    return [
      ...r.asign.filter((a) => actual.get(a.indice) !== a.proveedor).map((a) => ({ indice: a.indice, proveedor: a.proveedor, precio: a.precio })),
      ...r.cotizar.filter((c) => actual.get(c.l.indice) !== "COTIZAR").map((c) => ({ indice: c.l.indice, proveedor: "COTIZAR", precio: c.ref?.precio || null, ref: c.ref ? { ...c.ref, motivo: c.motivo } : null })),
    ];
  };
  const aplicar = (r, titulo) => onAplicar(listaDe(r), titulo);
  // Pasos "bajar a N proveedores"
  const metas = [15, 12, 10, 8].filter((n) => n < base.proveedores.length);
  const pasoPara = (n) => esc.find((e) => e.n <= n);
  // Detalle del proveedor elegido
  const detalle = sel ? pendientes.map((l) => {
    const op = opcionesDe(l).find((o) => o.proveedor === sel);
    if (!op) return null;
    const asig = sim.asign.find((a) => a.indice === l.indice);
    const cot = sim.cotizar.find((c) => c.l.indice === l.indice);
    const otros = opcionesDe(l).filter((o) => o.proveedor !== sel && permitidos.has(o.proveedor));
    return { l, precio: op.precio, gana: asig?.proveedor === sel, quien: cot ? "COTIZAR" : asig?.proveedor, cot, sig: otros[0] || null };
  }).filter(Boolean).sort((a, b) => (a.gana === b.gana ? b.precio * b.l.cant - a.precio * a.l.cant : a.gana ? -1 : 1)) : [];
  const Dif = ({ d }) => {
    if (!d.sig) return <span className="sim-solo">solo él lo tiene{d.gana || d.cot ? " · si lo sacas queda por cotizar" : ""}</span>;
    const du = d.sig.precio - d.precio;
    if (du === 0) return <span className="mini">mismo precio</span>;
    return du > 0
      ? <span className="sim-ok">{sel} más barato: ahorra {fmt(du)} c/u · {fmt(du * d.l.cant)} ({pctTxt(du, d.sig.precio)})</span>
      : <span className="sim-caro">{d.sig.proveedor} más barato por {fmt(-du)} c/u · {fmt(-du * d.l.cant)} ({pctTxt(du, d.precio)})</span>;
  };
  const QueHacer = ({ l, c }) => (
    <span className="sim-decidir">
      {c?.salto && <label><input type="radio" checked={decision.get(l.indice) === "mover"} onChange={() => decidir(l.indice, "mover")} /> mover igual ({c.alt.proveedor} {fmt(c.alt.precio)})</label>}
      {c && c.ref && <label><input type="radio" checked={decision.get(l.indice) === "dejar"} onChange={() => decidir(l.indice, "dejar")} /> dejar con {c.ref.proveedor}</label>}
      <label><input type="radio" checked={!!c && (!decision.get(l.indice) || decision.get(l.indice) === "cotizar")} onChange={() => decidir(l.indice, "cotizar")} /> cotizar</label>
      {decision.has(l.indice) && <button className="link mini" onClick={() => decidir(l.indice, null)}>deshacer</button>}
    </span>
  );
  return (
    <div className="simulador">
      {/* Tres opciones y "bajar a" */}
      <div className="sim-opciones">
        {opciones.map((o) => (
          <div key={o.titulo} className="sugerencia-caja">
            <strong>{o.titulo}</strong>
            <div className="sim-cifra">{o.quedan.size} proveedores · {fmt(o.r.total)} neto</div>
            <div className="mini">{masQue(o.r.total) > 0 ? <span className="sim-caro">+{fmt(masQue(o.r.total))} ({pctTxt(masQue(o.r.total), base.total)}) sobre lo más barato</span> : <span className="sim-ok">lo más barato</span>}{ventaNeta ? ` · margen ${margen(o.r.total)}%` : ""}</div>
            {o.r.cotizar.length > 0 && <div className="mini sim-solo">{o.r.cotizar.length} por cotizar (sin otro precio)</div>}
            <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
              <button className="btn btn-ghost btn-sm" onClick={() => abrirCon(o.fuera)}>Ver detalle</button>
              <button className="btn btn-ghost btn-sm" onClick={() => aplicar(o.r, o.titulo)}>Aplicar</button>
            </div>
          </div>
        ))}
        {metas.length > 0 && <div className="sugerencia-caja sim-bajar">
          <strong>Bajar a pocos proveedores</strong>
          <div className="mini">criterio: {[["encarece", "lo que menos encarece"], ["productos", "menos productos"], ["monto", "menos compra ($)"]].map(([v, t], k) => <span key={v}>{k ? " · " : ""}<button className={`link mini ${criterio === v ? "activo" : ""}`} onClick={() => setCriterio(v)}>{t}</button></span>)}</div>
          {metas.map((n) => { const e = pasoPara(n); if (!e) return null; const d = masQue(e.r.total); return (
            <button key={n} className="sim-meta" onClick={() => abrirCon(disponibles.filter((p) => !e.quedan.has(p)))}>
              <b>{e.n}</b> proveedores · {d > 0 ? <span className="sim-caro">+{fmt(d)} ({pctTxt(d, base.total)})</span> : "mismo costo"}{ventaNeta ? ` · margen ${margen(e.r.total)}%` : ""}{e.r.cotizar.length ? <span className="sim-solo"> · {e.r.cotizar.length} por cotizar</span> : ""}
            </button>); })}
        </div>}
      </div>
      {!abierto ? <button className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => setAbierto(true)}>⚖ Elegir proveedores uno por uno</button> : <div id="sim-detalle" style={{ marginTop: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <strong>⚖ Elegir proveedores</strong>
          <span><button className="link mini" onClick={() => { setFuera(new Set()); setDecision(new Map()); }}>incluir todos</button> · <button className="link mini" onClick={() => setAbierto(false)}>cerrar</button></span>
        </div>
        <div className="sim-resultado">
          Quedan <strong>{sim.proveedores.length} proveedores</strong> · <strong>{fmt(sim.conocido)}</strong> neto con precio conocido
          {sim.cotizar.length > 0 && <> + <strong>{fmt(sim.estimado)}</strong> estimado de {sim.cotizar.length} por cotizar (a precio de referencia)</>}
          {" · "}{masQue(sim.total) > 0 ? <span className="sim-caro">▲ {fmt(masQue(sim.total))} más que lo más barato ({pctTxt(masQue(sim.total), base.total)})</span> : <span className="sim-ok">lo más barato</span>}
          {ventaNeta > 0 && <> · margen <strong>{margen(sim.total)}%</strong> (más barato {margen(base.total)}%)</>}
        </div>
        {sim.cotizar.length > 0 && <div className="sim-cotizar">
          <b>Por cotizar ({sim.cotizar.length}):</b> se mantiene el precio de referencia; quedan en el cuadro como COTIZAR para pedir precio.
          {sim.cotizar.map((c) => <div key={c.l.indice} className="sim-cotizar-fila">
            <span>{c.l.nombre} <span className="mini">· {c.l.cant} · ref. {c.ref ? `${c.ref.proveedor} ${fmt(c.ref.precio)}` : "sin precio"} · {c.motivo}</span></span>
            <QueHacer l={c.l} c={c} />
          </div>)}
        </div>}
        <div className="mini" style={{ margin: "4px 0 6px" }}>Solo lo que falta comprar ({pendientes.length} productos). Marca "sacar" para quitar un proveedor: sus productos pasan al más barato entre los que quedan; si nadie más lo tiene o subiría más de {Math.round(SALTO * 100)}%, queda por cotizar. Toca el nombre para ver sus productos.</div>
        <div className="sim-grid">
          <div className="sim-provs">
            <div className="sim-provs-head">
              <span>{disponibles.length} proveedores</span>
              <span>ordenar: <button className={`link mini ${orden === "facil" ? "activo" : ""}`} onClick={() => setOrden("facil")}>más fácil de sacar</button> · <button className={`link mini ${orden === "monto" ? "activo" : ""}`} onClick={() => setOrden("monto")}>monto</button></span>
            </div>
            {filas.map((f) => (
              <div key={f.proveedor} className={`sim-prov ${sel === f.proveedor ? "sel" : ""} ${f.fuera ? "fuera" : ""}`}>
                <label className="sim-sacar" title={f.fuera ? "Volver a incluirlo" : "Sacarlo de la compra"}>
                  <input type="checkbox" checked={f.fuera} onChange={() => toggle(f.proveedor)} /> sacar
                </label>
                <button className="sim-prov-nombre" onClick={() => setSel(sel === f.proveedor ? null : f.proveedor)}>
                  <b>{f.proveedor}</b>
                  <span className="mini">
                    {f.fuera ? "sacado" : f.lineas ? `${f.lineas} prod. · ${fmt(f.total)}` : `no gana ningún producto (cotiza ${f.cotiza})`}
                    {!f.fuera && f.lineas > 0 && <> · {f.extra > 0 ? <>sacarlo cuesta <b>{fmt(f.extra)}</b> más</> : "sacarlo no cambia el costo"}{f.aCotizar > 0 && <span className="sim-solo"> · {f.aCotizar} quedarían por cotizar</span>}</>}
                  </span>
                </button>
              </div>
            ))}
          </div>
          <div className="sim-detalle">
            {!sel ? <div className="mini" style={{ padding: 10 }}>← Toca un proveedor para ver qué productos tiene, quién es el siguiente y la diferencia de precio.</div> : <>
              <div className="sim-detalle-titulo"><b>{sel}</b>{fuera.has(sel) ? " (sacado)" : ""} <button className="link mini" onClick={() => toggle(sel)}>{fuera.has(sel) ? "volver a incluir" : "sacar"}</button></div>
              {!detalle.length ? <div className="mini">No cotiza productos de los que faltan comprar.</div> : (
                <table className="table table-compacta sim-tabla">
                  <thead><tr><th>Producto</th><th>Cant.</th><th>Precio {sel}</th><th>Siguiente</th><th>Diferencia</th><th>Qué hacer</th></tr></thead>
                  <tbody>{detalle.map((d) => (
                    <tr key={d.l.indice} className={d.gana ? "" : "sim-no-gana"}>
                      <td>{d.l.nombre}{!d.gana && d.quien && <div className="mini">hoy va {d.quien === "COTIZAR" ? "por cotizar" : `con ${d.quien}`}</div>}</td>
                      <td>{d.l.cant}</td>
                      <td>{fmt(d.precio)}</td>
                      <td>{d.sig ? <>{d.sig.proveedor} {fmt(d.sig.precio)}</> : "—"}</td>
                      <td><Dif d={d} /></td>
                      <td>{d.cot ? <QueHacer l={d.l} c={d.cot} /> : decision.get(d.l.indice) === "cotizar" ? <button className="link mini" onClick={() => decidir(d.l.indice, null)}>no cotizar</button> : <button className="link mini" title="Dejarlo para cotizar (mantiene este precio como referencia)" onClick={() => decidir(d.l.indice, "cotizar")}>cotizar</button>}</td>
                    </tr>))}</tbody>
                </table>)}
              <div className="mini">Arriba los que hoy se le compran; abajo (en gris) los que cotiza pero otro tiene más barato. Verde: {sel} es más barato · rojo: otro es más barato.</div>
            </>}
          </div>
        </div>
        <div style={{ marginTop: 8, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button className="btn btn-primary btn-sm" disabled={!listaDe(sim).length} onClick={() => aplicar(sim, `Comprar con ${sim.proveedores.length} proveedores`)}>Aplicar esta selección</button>
          <span className="mini">Antes de cambiar muestra la lista "producto: antes → después". Lo pedido, lo comprado y el stock no se tocan.</span>
        </div>
      </div>}
    </div>
  );
}

// Revisión de las compras de una venta: misma factura en dos compras, recibida sin factura, mismos productos o mismo
// proveedor y monto en dos compras (posible compra repetida). Se muestra junto a cada compra.
const provNorm = (p) => String(p || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\b(COMERCIAL(IZADORA)?|SOCIEDAD|SPA|LTDA|LIMITADA|S\.?A\.?|E\.?I\.?R\.?L\.?|Y CIA|CIA|IMPORTADORA|DISTRIBUIDORA)\b/g, "").replace(/[^A-Z0-9]/g, "");
const folioNorm = (d) => String(d || "").replace(/[^0-9A-Z]/gi, "").replace(/^0+/, "").toUpperCase();
export function revisarCompras(ordenes) {
  const act = (ordenes || []).filter((o) => o.estado !== "anulada");
  const av = new Map(act.map((o) => [o.id, []]));
  const firma = (o) => new Map((o.items || []).map((it) => [Number(it.producto_id), Number(it.cantidad) || 0]));
  for (const o of act) if (o.estado === "recibida" && !o.documento) av.get(o.id).push(o.manual
    ? { tipo: "manual", texto: "✎ Registrada a mano, sin N° de documento" }
    : { tipo: "sin_factura", texto: "⚠ Recibida sin factura (precios del catálogo, no de la factura)" });
  for (let i = 0; i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
    const a = act[i], b = act[j];
    const fa = folioNorm(a.documento), fb = folioNorm(b.documento);
    // Solo folios de verdad (con números): "m.libre", "s/n" o "boleta" no son el N° de una factura
    if (fa && fa === fb && /\d/.test(fa)) {
      const suma = Number(a.subtotal) + Number(b.subtotal);
      av.get(a.id).push({ tipo: "misma_factura", con: b, texto: `Misma factura que ${b.numero} (suma ${fmt(suma)} neto): ¿repartida o repetida?` });
      av.get(b.id).push({ tipo: "misma_factura", con: a, texto: `Misma factura que ${a.numero} (suma ${fmt(suma)} neto): ¿repartida o repetida?` });
    }
    const ma = firma(a), mb = firma(b);
    const comunesK = [...ma.keys()].filter((k) => mb.has(k));
    const comunes = comunesK.length;
    const mayor = Math.max(ma.size, mb.size);
    const igualCant = comunesK.filter((k) => Math.abs(ma.get(k) - mb.get(k)) < 0.001).length;
    // Mismos productos: casi la misma lista en las dos compras (y con las mismas cantidades); una borrador no cuenta (aún no se compra)
    const mismosProductos = a.estado !== "borrador" && b.estado !== "borrador" && mayor > 0 && comunes >= Math.ceil(mayor * 0.6) && igualCant >= Math.ceil(comunes * 0.6);
    const mismoProv = provNorm(a.proveedor_nombre) && provNorm(a.proveedor_nombre) === provNorm(b.proveedor_nombre);
    const mismoMonto = Math.abs(Number(a.subtotal) - Number(b.subtotal)) <= Math.max(10, Number(a.subtotal) * 0.005);
    if (mismosProductos && !(fa && fa === fb)) {
      const sinFact = !a.documento && b.documento ? a : !b.documento && a.documento ? b : null;
      for (const [x, y] of [[a, b], [b, a]]) av.get(x.id).push({ tipo: "repetida", con: y, anular: sinFact === x ? x : null,
        texto: `⚠ Parece repetida de ${y.numero}${y.documento ? ` (factura ${y.documento})` : ""}: ${comunes} producto(s) iguales${mismoProv ? ", mismo proveedor" : ""}` });
    } else if (mismoProv && mismoMonto && !(fa && fa === fb)) {
      for (const [x, y] of [[a, b], [b, a]]) av.get(x.id).push({ tipo: "mismo_monto", con: y, texto: `⚠ Mismo proveedor y monto que ${y.numero}` });
    }
  }
  return av;
}

// Acciones de la venta, arriba del cuadro: cada una con una frase breve. Anular va en rojo claro (es importante).
function AccionesVenta({ venta, lineas, esAdmin, notify, cargar, onGasto, onCerrar }) {
  const [modal, setModal] = useState(null);
  const [hist, setHist] = useState(null);
  const recibidos = lineas.some((l) => (l.compras || []).some((c) => c.estado === "recibida"));
  const cambiarFecha = async () => {
    const f = await pedirTexto(`Nueva fecha de ${venta.numero} (AAAA-MM-DD). Solo cambia el mes en que se ve la venta; el IVA va por la fecha de cada factura.`, { titulo: "Cambiar fecha de la venta", valor: String(venta.fecha || "").slice(0, 10) });
    if (!f) return;
    const motivo = await pedirTexto("¿Por qué se cambia? (queda en el historial)", { titulo: "Motivo", valor: "Se cotizó y registró en este mes" });
    if (!motivo) return;
    try { await api(`/ventas/${venta.id}/fecha`, { method: "PUT", body: { fecha: f.trim(), motivo } }); notify("✓ Fecha de la venta cambiada"); cargar(); } catch (e) { notify(e.message, "danger"); }
  };
  const verHistorial = async () => { try { setHist(await api(`/ventas/${venta.id}`)); } catch (e) { notify(e.message, "danger"); } };
  const acc = [
    ["💲 Agregar gasto", "Flete, bencina, pionetas u otro gasto de esta venta.", onGasto, "btn-ghost", true],
    ["📦 Pasar a inventario", "Lo comprado de uno, algunos o todos los productos va a la bodega de materiales.", () => setModal("inventario"), "btn-ghost", esAdmin && recibidos],
    ["📅 Cambiar fecha", "Mes en que se ve la venta (cierre de mes).", cambiarFecha, "btn-ghost", esAdmin],
    ["🕘 Ver historial", "Quién hizo qué y cuándo en esta venta.", verHistorial, "btn-ghost", true],
    ["⚠ Anular compras y venta", "Sale de los montos; las compras van a inventario o se anulan. Si está facturada, pide la nota de crédito.", () => setModal("anular"), "btn-rojo-claro", esAdmin],
  ].filter((a) => a[4]);
  return (
    <div className="acciones-venta">
      {acc.map(([t, d, fn, cls]) => <div key={t} className="accion-venta"><button className={`btn btn-sm ${cls}`} onClick={fn}>{t}</button><span className="mini">{d}</span></div>)}
      {modal === "inventario" && <PasarInventario venta={venta} lineas={lineas} notify={notify} onClose={() => setModal(null)} onAnular={esAdmin}
        onHecho={(todos) => { setModal(todos ? "anular" : null); cargar(); }} />}
      {modal === "anular" && <AnularVenta venta={venta} notify={notify} onClose={() => setModal(null)} onHecho={() => { setModal(null); cargar(); onCerrar?.(); }} />}
      {hist && <Modal titulo={`// Historial · ${venta.numero}`} onClose={() => setHist(null)} ancho={720}><HistorialVenta venta={hist} abiertoInicial /></Modal>}
    </div>
  );
}

// ② Órdenes creadas: las órdenes en borrador agrupadas, y las acciones arriba (se marcan productos o la orden completa)
function BarraOrdenes({ lineas, sel, setSel, ordenes, subirFacturaA, verCompra, descartarOrden, libresV = {}, onYaCompro, sinProcesar = [], ventaId, onProcesar }) {
  const borr = ordenes.filter((o) => o.estado === "borrador");
  const marcadasOrd = [...new Set(lineas.filter((l) => sel.has(l.indice)).flatMap((l) => (l.compras || []).filter((c) => c.estado === "borrador").map((c) => c.id)))];
  const elegida = marcadasOrd.length === 1 ? borr.find((o) => o.id === marcadasOrd[0]) : null;
  const marcarOrden = (id) => setSel(new Set(lineas.filter((l) => (l.compras || []).some((c) => c.id === id && c.estado === "borrador")).map((l) => l.indice)));
  if (!borr.length) return <div className="panel"><span className="mini">No hay órdenes esperando factura.</span></div>;
  return (
    <div className="panel barra-seleccion">
      {(() => { // Facturas subidas a 📥 Documentos sin procesar, de un proveedor con orden pedida en esta venta
        const norm = (x) => String(x || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const pares = sinProcesar.map((d) => ({ d, o: borr.find((o) => norm(o.proveedor_nombre) && (norm(d.proveedor).includes(norm(o.proveedor_nombre)) || norm(o.proveedor_nombre).includes(norm(d.proveedor)))) || (d.venta_id === ventaId ? borr[0] : null) })).filter((x) => x.o && norm(x.d.proveedor || "x"));
        return pares.length > 0 && <div className="aviso" style={{ width: "100%", marginBottom: 6 }}>📥 Hay factura(s) subidas sin procesar de estos proveedores:
          {pares.map(({ d, o }) => <div key={d.id} style={{ marginTop: 4 }}>{d.proveedor}{d.folio ? ` · F ${d.folio}` : ""}{d.total ? ` · ${fmt(d.total)}` : ""} <button className="btn btn-primary btn-xs" onClick={() => onProcesar(d, o)}>Procesar en {o.numero}</button></div>)}</div>;
      })()}
      <div className="ordenes-grupo">
        {borr.map((o) => { const n = (o.items || []).length; return <button key={o.id} className={`orden-chip ${marcadasOrd.includes(o.id) ? "activo" : ""}`} onClick={() => marcarOrden(o.id)}>
          <strong>{o.numero} {o.proveedor_nombre}</strong><span className="mini">{n} producto(s) · {fmt(o.subtotal)} neto · hace {diasDesde(o.fecha || o.createdAt)} día(s)</span></button>; })}
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        {elegida ? <strong>{elegida.numero} {elegida.proveedor_nombre}:</strong> : <strong style={{ color: "var(--warn)" }}>{marcadasOrd.length > 1 ? "Marca productos de una sola orden" : "Elige una orden (o marca sus productos) ↓"}</strong>}
        <button className="btn btn-ghost btn-sm" disabled={!elegida} title="Baja directo a los productos de esta orden en la tabla" onClick={() => {
          const ks = lineas.filter((l) => sel.has(l.indice)).map((l) => l.indice);
          const el = ks.length ? document.getElementById(`linea-${Math.min(...ks)}`) : null;
          if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); ks.forEach((k) => { const f = document.getElementById(`linea-${k}`); if (f) { f.classList.add("fila-destacada"); setTimeout(() => f.classList.remove("fila-destacada"), 2500); } }); }
        }}>👁 Ver productos</button>
        <button className="btn btn-primary btn-sm" disabled={!elegida} onClick={() => subirFacturaA(elegida.id)}>⇪ Subir factura</button>
        <button className="btn btn-ghost btn-sm" disabled={!elegida} title="Cambiar proveedor, cantidad o precio de la orden" onClick={() => verCompra(elegida.id)}>Modificar orden</button>
        <button className="btn btn-ghost btn-sm" style={{ color: "var(--danger)" }} disabled={!elegida} onClick={() => descartarOrden({ id: elegida.id, numero: elegida.numero, proveedor: elegida.proveedor_nombre })}>Descartar orden</button>
        {(() => { const una = sel.size === 1 ? lineas.find((l) => sel.has(l.indice)) : null; return <button className="btn btn-ghost btn-sm" disabled={!una} title={una ? (libresV[una.indice]?.length ? "Hay algo libre que calza: conéctalo" : "No hay nada libre que calce") : "Marca un producto"} onClick={() => onYaCompro(una)}>Ya se compró en otra factura{una && libresV[una.indice]?.length ? ` (💡 ${libresV[una.indice].length})` : ""}</button>; })()}
        {sel.size > 0 && <button className="link mini" onClick={() => setSel(new Set())}>Quitar marcas</button>}
      </div>
    </div>
  );
}

// ③ Comprado: acciones arriba sobre los productos marcados
function BarraComprado({ lineas, sel, setSel, verCompra, esAdmin, venta, notify, cargar }) {
  const [inv, setInv] = useState(false);
  const marcadas = lineas.filter((l) => sel.has(l.indice));
  const compras = [...new Map(marcadas.flatMap((l) => (l.compras || []).filter((c) => c.estado === "recibida")).map((c) => [c.id, c])).values()];
  return (
    <div className="panel barra-seleccion">
      {marcadas.length ? <strong>{marcadas.length} marcado(s)</strong> : <strong style={{ color: "var(--text3)" }}>Marca productos para corregir o pasar a inventario ↓</strong>}
      <button className="btn btn-ghost btn-sm" disabled={compras.length !== 1} title={compras.length > 1 ? "Están en varias compras: marca productos de una" : "Abre la compra: ✎ en cada producto para corregir"} onClick={() => verCompra(compras[0].id)}>✎ Corregir{compras.length === 1 ? ` en ${compras[0].numero}` : ""}</button>
      <button className="btn btn-ghost btn-sm" disabled={compras.length !== 1} onClick={() => verCompra(compras[0].id)}>📄 Ver factura</button>
      {esAdmin && <button className="btn btn-ghost btn-sm" disabled={!compras.length} onClick={() => setInv(true)}>📦 Pasar a inventario</button>}
      {sel.size > 0 && <button className="link mini" onClick={() => setSel(new Set())}>Quitar marcas</button>}
      {inv && <PasarInventario marcarTodo venta={venta} lineas={marcadas} notify={notify} onClose={() => setInv(false)} onHecho={() => { setInv(false); setSel(new Set()); cargar(); }} />}
    </div>
  );
}
