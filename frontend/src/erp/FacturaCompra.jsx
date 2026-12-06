import { useState, useEffect } from "react";
import { conConfirmacion } from "./Recorrido";
import { ArchivoEncuadre } from "./Respaldo";
import { pedirTexto, Modal, Estado, SelectorProducto, RepartoLinea, repartoParaEnviar, PresentacionLinea, presentacionParaEnviar, precioDudoso, sugerenciaMedida, prepararLineas, EmpresaCompra, AvisoCamposClave, CuadreDocumento, confirmar, aplicarFactorPrecios, montosTrasFactor, TIPOS_GASTO } from "./ui";
import { api, fmt, subirArchivo, useProductos, invalidarProductos, cargarProductos, hoyISO, authFetch, API_URL, envaseEnFactura, TIPOS_PAGO, esGerenciaSesion, nombreCorto } from "./lib";
import { PreciosProducto } from "./Catalogo";

// Líneas a las que puede ir una línea de la factura ("Es para:"): las de la compra y las de la venta que no estaban en ella
function itemsPara(res) {
  const oc = (res?.orden_items || []).map((x) => ({ ...x, clave: `o${x.k}`, etiqueta: res.orden ? `${res.orden.numero} ${nombreCorto(res.orden.proveedor_nombre, 16)}`.trim() : "Pedido", grupo: res.orden ? `De esta compra ${res.orden.numero}` : "" }));
  // Compras abiertas (de esta venta y de este proveedor), cada una con su venta: se elige línea por línea
  const ab = (res?.compras_abiertas || []).flatMap((o) => o.items.map((x) => ({ ...x, clave: `q${o.id}:${x.k}`, orden_id: o.id, orden_venta: o.venta_id, etiqueta: `${o.numero} ${nombreCorto(o.proveedor, 16)}`.trim(),
    grupo: `Compra ${o.numero} · ${o.proveedor || ""} · ${o.venta_id === res.venta?.id ? "esta venta" : o.venta}` })));
  const pedidos = new Set([...oc, ...ab.filter((x) => x.orden_venta === res?.venta?.id)].map((x) => Number(x.producto_id)));
  const vt = (res?.venta_items || []).filter((x) => !pedidos.has(Number(x.producto_id)))
    .map((x) => ({ ...x, clave: `v${x.k}`, etiqueta: res.venta ? `${res.venta.numero} ${nombreCorto(res.venta.cliente, 18)}`.trim() : "Venta", grupo: `Por comprar en ${res.venta?.numero || "la venta"} (aún sin orden de compra)` }));
  return [...oc, ...ab, ...vt];
}
// Qué compra recibe cada línea, según lo elegido en "Es para:" (para el resumen y para registrar)
function compraDeLineas(res, lineas, ordenProp) {
  const its = itemsPara(res);
  const V = res?.venta?.id || null;
  const cuenta = new Map();
  for (const l of lineas) { const it = its.find((x) => x.clave === l.para && x.clave.startsWith("q")); if (it) cuenta.set(it.orden_id, (cuenta.get(it.orden_id) || 0) + 1); }
  const masUsada = (vid) => [...cuenta.entries()].filter(([oid]) => (res.compras_abiertas.find((o) => o.id === oid)?.venta_id || null) === vid).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const principal = ordenProp?.id || masUsada(V);
  const porVenta = {};
  for (const [oid] of cuenta) { const vid = res.compras_abiertas.find((o) => o.id === oid)?.venta_id; if (vid && vid !== V && !porVenta[vid]) porVenta[vid] = masUsada(vid); }
  return { its, V, principal, porVenta };
}

// "Subir factura de compra": Claude lee la factura del proveedor; se compara con nuestra compra (C-0001...) si existe,
// o se crea una compra nueva. Los precios entran al catálogo con la fecha de la factura y el PDF queda en la compra.
// props: orden (compra existente, opcional), gasto (si viene de Gastos, opcional),
// bandeja (documento de la bandeja: ya está subido y leído; se lee solo al abrir)
// ---- Borradores: lo que se está revisando se guarda solo en este equipo, para recuperarlo si se cierra la ventana ----
const CLAVE_BORR = "borradores_factura_compra";
const leerBorradores = () => { try { const o = JSON.parse(localStorage.getItem(CLAVE_BORR) || "{}"); const ahora = Date.now();
  return Object.fromEntries(Object.entries(o).filter(([, b]) => ahora - b.t < 2 * 86400e3)); } catch { return {}; } };
const escribirBorradores = (o) => { try { localStorage.setItem(CLAVE_BORR, JSON.stringify(o)); } catch { /* lleno o bloqueado: no se guarda */ } };
const quitarBorrador = (id) => { const o = leerBorradores(); delete o[id]; escribirBorradores(o); };
const haceCuanto = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} día(s)`; };

// venta: si se sube desde el cuadro de compra de una venta (las líneas se calzan con esa venta)
export default function FacturaCompra({ orden: ordenProp, gasto, bandeja, venta, todoGasto, notify, onClose, onListo, proveedores = [] }) {
  // "Cargar en C-…": la factura entra a la orden que ya existe para este proveedor en esta venta (sin crear otra compra)
  const [ordenElegida, setOrdenElegida] = useState(null);
  const orden = ordenElegida || ordenProp;
  const [releer, setReleer] = useState(0);
  // Al abrir se cargan de nuevo los productos: así los precios son los de hoy (aunque el detalle se haya subido en otro equipo)
  useState(() => invalidarProductos());
  const productos = useProductos();
  const gerencia = esGerenciaSesion();
  const [verPrecios, setVerPrecios] = useState(null);
  // Si la lista de productos llega (o cambia) después de leer, se actualiza el precio de cada línea
  useEffect(() => {
    if (!productos.length) return;
    setLineas((ls) => ls.map((l) => {
      if (!l.producto) return l;
      const p = productos.find((x) => x.id === l.producto.id);
      return p && (Number(p.precio_compra) || 0) !== (Number(l.producto.precio_compra) || 0) ? { ...l, producto: { ...l.producto, precio_compra: Number(p.precio_compra) || 0, proveedor: p.proveedor } } : l;
    }));
  }, [productos]);
  const [archivo, setArchivo] = useState(null);
  const [leyendo, setLeyendo] = useState(false);
  const [res, setRes] = useState(null);
  const [enc, setEnc] = useState(null);
  const [lineas, setLineas] = useState([]);
  const [guardando, setGuardando] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [ventas, setVentas] = useState([]); // para mandar líneas a otra venta, como complemento o como gasto
  useEffect(() => { api("/ventas?ligero=1").then((vs) => setVentas((vs || []).filter((v) => v.estado !== "anulada"))).catch(() => {}); }, []);

  // Borradores de este mismo lugar (este documento de la bandeja, esta compra, esta venta o una factura suelta)
  const lugar = (b) => (bandeja ? b.bandeja_id === bandeja.id : orden ? b.orden_id === orden.id : venta ? b.venta_id === venta.id && !b.orden_id && !b.bandeja_id : !b.orden_id && !b.bandeja_id && !b.venta_id);
  const [borradores, setBorradores] = useState(() => Object.entries(leerBorradores()).map(([id, b]) => ({ id, ...b })).filter(lugar).sort((a, b) => b.t - a.t));
  const [faltaArchivo, setFaltaArchivo] = useState(false);
  const [archivoNuevo, setArchivoNuevo] = useState(null);
  // Cada cambio se guarda (sin esperar a registrar)
  useEffect(() => {
    if (!res?.archivo_token || resultado) return;
    const t = setTimeout(() => {
      const o = leerBorradores();
      o[res.archivo_token] = { t: Date.now(), proveedor: enc?.proveedor || "", documento: enc?.documento || "", archivo: res.archivo || bandeja?.nombre_archivo || "",
        bandeja_id: bandeja?.id || null, orden_id: orden?.id || null, venta_id: venta?.id || null, res, enc, lineas };
      escribirBorradores(o);
    }, 700);
    return () => clearTimeout(t);
  }, [res, enc, lineas, resultado]); // eslint-disable-line react-hooks/exhaustive-deps
  const recuperar = async (b) => {
    setRes(b.res); setEnc(b.enc); setLineas(b.lineas); setBorradores([]);
    try {
      const v = await api("/ordenes-compra/factura/archivo", { method: "POST", body: { token: b.res.archivo_token } });
      if (v.vivo) return;
      if (b.bandeja_id) {
        const n = await api("/ordenes-compra/factura/archivo", { method: "POST", body: { bandeja_id: b.bandeja_id } });
        quitarBorrador(b.id); setRes({ ...b.res, archivo_token: n.archivo_token });
      } else setFaltaArchivo(true);
    } catch { setFaltaArchivo(true); }
  };
  const adjuntarDeNuevo = async () => {
    if (!archivoNuevo) return;
    try {
      const n = await subirArchivo("/ordenes-compra/factura/archivo", archivoNuevo);
      quitarBorrador(res.archivo_token); setRes({ ...res, archivo_token: n.archivo_token, archivo: n.archivo }); setFaltaArchivo(false);
      notify("Archivo adjuntado: sigue donde quedaste");
    } catch (e) { notify(e.message, "danger"); }
  };
  const descartar = (b) => { quitarBorrador(b.id); setBorradores((x) => x.filter((y) => y.id !== b.id)); };

  useEffect(() => { if (releer) leer(); }, [releer]); // eslint-disable-line react-hooks/exhaustive-deps
  const cargarEnOrden = async (id) => {
    try { const o = await api(`/ordenes-compra/${id}`); setOrdenElegida(o); setRes(null); setLineas([]); setReleer((x) => x + 1); }
    catch (e) { notify(e.message, "danger"); }
  };
  const leer = async () => {
    if (!archivo && !bandeja) return;
    setLeyendo(true);
    try {
      let r;
      if (bandeja) r = await api("/ordenes-compra/factura/leer", { method: "POST", body: { bandeja_id: bandeja.id, orden_id: orden?.id || undefined } });
      else if (orden) {
        const fd = new FormData();
        fd.append("archivo", archivo);
        fd.append("orden_id", orden.id);
        const resp = await authFetch(`${API_URL}/api/ordenes-compra/factura/leer`, { method: "POST", body: fd });
        const d = await resp.json();
        if (!d.ok) throw new Error(d.error || "No se pudo leer");
        r = d.data;
      } else r = await subirArchivo("/ordenes-compra/factura/leer", archivo, venta ? { venta_id: venta.id } : {});
      const prods = await cargarProductos().catch(() => productos);
      setRes(r);
      const e = r.encabezado;
      setEnc({
        proveedor: e.proveedor || orden?.proveedor_nombre || "", documento: e.numero_documento || "", fecha: e.fecha || hoyISO(),
        neto: r.totales.neto, iva: r.totales.iva, total: r.control.precios_incluyen_iva && r.control.total_documento ? r.control.total_documento : r.totales.total,
        orden_id: orden?.id || "", empresa: e.empresa_documento || orden?.empresa || gasto?.empresa || "", razon_social: e.razon_social, rut: e.rut, tipo_pago: orden?.tipo_pago || "credito_empresa",
      });
      const items = (r.orden_items || []).map((x) => ({ ...x, clave: `o${x.k}` }));
      // Se conectan solas con la compra (la elegida o la abierta de este proveedor para esta venta)
      const auto = itemsPara(r).filter((x) => x.clave.startsWith("o") || (x.clave.startsWith("q") && x.orden_venta === (r.venta?.id || null) && r.compras_abiertas.find((o) => o.id === x.orden_id)?.es_proveedor));
      const ls0 = prepararLineas(r.lineas.map((l) => ({ ...l, reparto_de: l.producto?.id, omitir: false, accion: l.producto && l.calce !== "parecido" ? "existente" : "nuevo", nuevo: { nombre: String(l.descripcion).toUpperCase(), unidad: (l.unidad || "UNIDAD").toUpperCase() } })), auto.length ? auto : items, prods);
      // "Gasto con detalle" desde 📥 Documentos: todas las líneas parten como gasto general (se puede cambiar línea por línea)
      // Producto del catálogo que es caja/envase y la factura viene por unidad (200 tornillos = 2 cajas de 100): se convierte solo, avisado y con "Deshacer"
      const ls1 = ls0.map((l) => {
        if (l.accion !== "existente" || !l.producto) return l;
        const e = envaseEnFactura(l, prods.find((x) => x.id === l.producto.id) || l.producto);
        return e ? { ...l, cantidad: e.cantidad, precio_neto: e.precio, envase_ok: true, envase_auto: { cantidad: l.cantidad, precio: l.precio_neto, contenido: e.contenido } } : l;
      });
      setLineas(todoGasto ? ls1.map((l) => ({ ...l, destino: { tipo: "gasto", gasto_tipo: "general", venta_id: bandeja?.venta_id || "" }, para: "" })) : ls1);
    } catch (e) { notify(e.message, "danger"); }
    finally { setLeyendo(false); }
  };

  useEffect(() => { if (bandeja && !borradores.length) leer(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (i, c) => setLineas((ls) => ls.map((l) => (l.i === i ? { ...l, ...c } : l)));
  // Dividir una línea en dos (ej. 3 potes: 1 para esta venta y 2 para otra): cada parte elige su destino
  const [dividiendo, setDividiendo] = useState(null); // { i, cant }
  // Llegó más de lo pedido: la línea se pasa a la unidad del catálogo (si venía en pack) y se divide: lo pedido queda en
  // la venta y lo que sobra va a 📦 Inventario con su costo (misma factura)
  const sobraAInventario = (i, sobra, f) => setLineas((ls) => {
    const k = ls.findIndex((x) => x.i === i); const l = ls[k];
    if (!l || !(sobra > 0)) return ls;
    const fac = Number(f) || 1;
    const base = fac === 1 ? l : { ...l, cantidad: Math.round(Number(l.cantidad) * fac * 1000) / 1000, precio_neto: Math.round((Number(l.precio_neto) / fac) * 100) / 100,
      factor: 1, factor_modo: "dir", factor_n: undefined, envase_ok: true };
    const cant = Number(base.cantidad);
    if (!(sobra < cant)) return ls;
    const nuevaI = Math.max(...ls.map((x) => x.i)) + 1;
    const parte = { ...base, i: nuevaI, cantidad: sobra, para: "", destino: { tipo: "inventario" }, reparto: [], decidir: false, dividida_de: l.i,
      total_linea: base.total_linea ? Math.round((Number(base.total_linea) * sobra) / cant) : base.total_linea };
    const resto = { ...base, cantidad: Math.round((cant - sobra) * 1000) / 1000, total_linea: base.total_linea ? Number(base.total_linea) - parte.total_linea : base.total_linea };
    return [...ls.slice(0, k), resto, parte, ...ls.slice(k + 1)];
  });
  // Quitar una parte de una línea dividida: su cantidad vuelve a la línea de la que salió
  const quitarParte = (i) => setLineas((ls) => {
    const parte = ls.find((l) => l.i === i);
    const origen = parte && ls.find((l) => l.i === parte.dividida_de);
    if (!parte || !origen) return ls;
    return ls.filter((l) => l.i !== i).map((l) => (l.i === origen.i ? { ...l, cantidad: Math.round(((Number(l.cantidad) || 0) + (Number(parte.cantidad) || 0)) * 1000) / 1000,
      total_linea: l.total_linea ? Number(l.total_linea) + (Number(parte.total_linea) || 0) : l.total_linea } : l))
      .map((l) => (l.dividida_de === i ? { ...l, dividida_de: origen.i } : l));
  });
  const dividirLinea = (i, n) => setLineas((ls) => {
    const k = ls.findIndex((l) => l.i === i);
    const l = ls[k]; const cant = Number(l?.cantidad) || 0; n = Number(n);
    if (!l || !(n > 0) || n >= cant) return ls;
    const nueva = { ...l, i: Math.max(...ls.map((x) => x.i)) + 1, cantidad: n, para: "", destino: null, reparto: [], renombrar: undefined, decidir: false,
      total_linea: l.total_linea ? Math.round((Number(l.total_linea) * n) / cant) : l.total_linea, dividida_de: l.i };
    // El reparto de lo que queda se ajusta a la nueva cantidad (se descuenta desde el final)
    let sobra = (l.reparto || []).reduce((s2, r) => s2 + Number(r.cantidad || 0), 0) - (cant - n);
    const reparto = [...(l.reparto || [])].reverse().map((r) => { const q = Math.min(Number(r.cantidad || 0), Math.max(0, sobra)); sobra -= q; return { ...r, cantidad: Number(r.cantidad || 0) - q }; }).reverse().filter((r) => r.cantidad > 0);
    const resto = { ...l, cantidad: cant - n, reparto, total_linea: l.total_linea ? Number(l.total_linea) - nueva.total_linea : l.total_linea };
    return [...ls.slice(0, k), resto, nueva, ...ls.slice(k + 1)];
  });
  const esGasto = (l) => l.destino?.tipo === "gasto";
  const activas = lineas.filter((l) => !l.omitir && (esGasto(l) || (l.accion === "nuevo" ? l.nuevo.nombre : l.producto)));
  const ventaActual = res?.venta?.id || null;
  // Freno "llega más de lo pedido": el producto de esta venta ya está cubierto (recibido u OK stock) y esta factura deja de más
  const vaAEstaVenta = (l) => !esGasto(l) && l.accion === "existente" && l.producto && (!l.destino || l.destino.tipo === "compra");
  const sobraDe = (l) => {
    if (!res?.venta || !vaAEstaVenta(l) || l.sobra_ok) return null;
    const pid = Number(l.producto.id);
    const vi = (res.venta_items || []).filter((x) => Number(x.producto_id) === pid);
    if (!vi.length) return null;
    const pedido = vi.reduce((a, x) => a + Number(x.cantidad || 0), 0);
    const recibido = vi.reduce((a, x) => a + Number(x.recibido || 0), 0);
    const stock = vi.reduce((a, x) => a + Number(x.stock || 0), 0);
    const f = (x) => (Number(x.cantidad) || 0) * (Number(x.factor) > 0 ? Number(x.factor) : 1);
    const estaFactura = activas.filter((x) => vaAEstaVenta(x) && Number(x.producto.id) === pid && !x.sobra_ok).reduce((a, x) => a + f(x), 0);
    const exceso = Math.round((recibido + stock + estaFactura - pedido) * 1000) / 1000;
    return exceso > 0.001 && (recibido + stock) > 0 ? { pedido, recibido, stock, exceso, unidad: l.producto.unidad || "" } : null;
  };
  const mapa = res ? compraDeLineas(res, activas, orden) : { its: [], V: null, principal: null, porVenta: {} };
  // "Este producto no está en esta venta": la línea va a la venta desde donde se sube, pero ninguna línea de la venta lo pide.
  // Se buscan las ventas abiertas que sí lo piden (mismo producto o 2+ palabras en común) para sugerirlas.
  const NO_PAL = new Set(["DE", "LA", "EL", "LOS", "LAS", "CON", "PARA", "POR", "EN", "UN", "UNA", "Y", "X", "TIPO", "UNIDAD", "UND", "UN."]);
  const palF = (t) => new Set(String(t || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^A-Z0-9]+/).filter((w) => w && !NO_PAL.has(w) && (w.length > 1 || /\d/.test(w))));
  // 2+ palabras en común y al menos una es palabra de verdad (no solo números como 1/2 o 20)
  const comunes = (a, b) => { const c = [...a].filter((w) => b.has(w)); return c.some((w) => /[A-Z]{3,}/.test(w)) ? c.length : 0; };
  const nombreDe = (l) => `${l.producto?.nombre || l.nuevo?.nombre || ""} ${l.descripcion || ""}`;
  const fueraDe = (l) => {
    if (!res?.venta || esGasto(l) || l.fuera_ok || (l.destino?.tipo && l.destino.tipo !== "compra")) return null;
    const it = l.para ? mapa.its.find((x) => x.clave === l.para) : null;
    if (it && (it.clave.startsWith("v") || it.clave.startsWith("o") || (it.clave.startsWith("q") && (it.orden_venta || null) === res.venta.id))) return null;
    const pid = Number(l.producto?.id) || null;
    const vi = res.venta_items || [];
    if (pid && vi.some((x) => Number(x.producto_id) === pid)) return null;
    const mias = palF(nombreDe(l));
    if (vi.some((x) => comunes(mias, palF(x.nombre)) >= 2)) return null;
    const cand = [];
    for (const v of ventas) {
      if (v.id === res.venta.id || ["entregada", "pagada", "terminada"].includes(v.etapa)) continue;
      (v.items || []).forEach((x, k) => {
        if (x.complemento_de) return;
        const mismo = pid && Number(x.producto_id) === pid;
        const c = comunes(mias, palF(`${x.descripcion_cliente || ""} ${x.nombre || ""}`));
        if (mismo || c >= 2) cand.push({ v, k, x, puntos: (mismo ? 100 : 0) + c });
      });
    }
    return { cand: cand.sort((a, b) => b.puntos - a.puntos).slice(0, 3) };
  };
  const fueras = activas.filter((l) => fueraDe(l));
  // ¿Toda la factura es de otra venta? (todas las líneas fuera, con la misma venta como primera sugerencia)
  const otraVentaTodo = (() => {
    const deVenta = activas.filter((l) => !esGasto(l) && !(l.destino?.tipo && l.destino.tipo !== "compra"));
    if (!res?.venta || !deVenta.length || fueras.length !== deVenta.length) return null;
    const vs = deVenta.map((l) => fueraDe(l).cand[0]?.v?.id || null);
    return vs[0] && vs.every((x) => x === vs[0]) ? ventas.find((v) => v.id === vs[0]) : null;
  })();
  const mandarAVenta = (l, c) => set(l.i, { destino: { tipo: "venta", venta_id: String(c.v.id), orden_id: "", indice: String(c.k) }, para: "" });
  // Lo elegido en "Es para" por fila (para marcarlo en las demás filas): clave → [{ fila, cant }]
  const usadosPor = (i) => {
    const u = {};
    lineas.forEach((l, n) => { if (l.i === i || l.omitir || !l.para || String(l.para).startsWith("c")) return; (u[l.para] = u[l.para] || []).push({ fila: n + 1, cant: (Number(l.cantidad) || 0) * (Number(l.factor) || 1) }); });
    return u;
  };
  // Resumen: qué compra recibe la factura
  const resumenCompras = (() => {
    if (!res) return [];
    const m = new Map();
    const sumar = (k) => m.set(k, (m.get(k) || 0) + 1);
    const num = (oid) => res.compras_abiertas?.find((o) => o.id === Number(oid))?.numero;
    for (const l of activas) {
      const d = l.destino || {};
      if (d.tipo === "gasto") { sumar(`gasto ${d.venta_id ? (ventas.find((v) => String(v.id) === String(d.venta_id))?.numero || "de venta") : "general"}`); continue; }
      if (d.tipo === "inventario") { sumar("📦 inventario (bodega de materiales)"); continue; }
      if (d.tipo === "venta" || d.tipo === "complemento") { const vn = ventas.find((v) => String(v.id) === String(d.venta_id))?.numero || "otra venta"; sumar(d.orden_id ? `${num(d.orden_id) || "compra"} (${vn})` : `compra nueva de ${vn}`); continue; }
      const it = mapa.its.find((x) => x.clave === l.para);
      if (it?.clave.startsWith("q") && (it.orden_venta || null) !== mapa.V) { sumar(`${num(mapa.porVenta[it.orden_venta]) || "compra"} (otra venta)`); continue; }
      const p = orden?.numero || num(mapa.principal);
      sumar(p ? p : `compra nueva${res.venta ? ` de ${res.venta.numero}` : ""}`);
    }
    return [...m.entries()];
  })();
  // Destino incompleto (falta elegir venta o línea): no se puede registrar
  const destinoIncompleto = activas.some((l) => (l.destino?.tipo === "venta" && !l.destino.venta_id) || (l.destino?.tipo === "complemento" && (!l.destino.venta_id || l.destino.indice === "" || l.destino.indice == null)));
  // Cómo queda repartida la factura (neto de las líneas)
  const repartoFactura = (() => {
    const m = new Map();
    const sumar = (k, v) => m.set(k, (m.get(k) || 0) + v);
    for (const l of activas) {
      const v = Math.round(Number(l.precio_neto) * Number(l.cantidad)) || 0;
      const d = l.destino || {};
      const vn = (id) => ventas.find((x) => String(x.id) === String(id))?.numero || "otra venta";
      if (d.tipo === "gasto") sumar(`Gasto ${d.venta_id ? vn(d.venta_id) : "general"}`, v);
      else if (d.tipo === "inventario") sumar("📦 Inventario", v);
      else if (d.tipo === "venta" || d.tipo === "complemento") sumar(vn(d.venta_id), v);
      else sumar(orden ? `Esta compra (${orden.numero})` : res?.venta ? `Esta compra (${res.venta.numero})` : "Esta compra", v);
    }
    return [...m.entries()];
  })();
  const neto = activas.reduce((s, l) => s + Math.round(Number(l.precio_neto) * Number(l.cantidad)), 0);

  const registrar = async () => {
    if (res.ya_registrada?.length && !(await confirmar(`Este documento ya está registrado: ${res.ya_registrada.map((o) => `${o.numero} (${o.venta})`).join(", ")}.\n\nGuardarlo otra vez DUPLICA el monto (dos compras y doble IVA). Si parte de la factura era para otra venta, no la subas de nuevo: abre la compra ya registrada y usa "Repartir entre ventas".`, { titulo: "Documento ya registrado", boton: "Guardar igual", peligro: true }))) return;
    if (!res.ya_registrada?.length && res.mismo_monto?.length && !(await confirmar(`Ya hay una compra de ${enc.proveedor} por el mismo monto (${fmt(res.mismo_monto[0].total)}): ${res.mismo_monto.map((o) => `${o.numero} · doc ${o.documento || "—"} · ${o.venta}`).join(", ")}.\n\n¿Es otra factura de verdad? Si es la misma (o su guía), no la registres: duplica el gasto y baja la utilidad.`, { titulo: "¿Compra repetida?", boton: "Es otra factura: registrar", peligro: true }))) return;
    setGuardando(true);
    try {
      const r = await api("/ordenes-compra/factura/registrar", {
        method: "POST",
        body: {
          ...enc, archivo_token: res.archivo_token, orden_id: enc.orden_id || null, gasto_id: gasto?.id || null, bandeja_id: res.bandeja_id || null, ...(venta ? { venta_id: venta.id } : {}),
          ...(() => { // la compra que recibe se decide por lo elegido en cada línea
            const opv = { ...mapa.porVenta, ...Object.fromEntries(activas.filter((l) => l.destino?.tipo === "venta" && l.destino.orden_id).map((l) => [l.destino.venta_id, l.destino.orden_id])) };
            return { orden_id: orden?.id || mapa.principal || null, ordenes_por_venta: opv };
          })(),
          lineas: activas.map((l) => {
            const d = l.destino || {};
            if (d.tipo === "gasto") return { destino: { tipo: "gasto", gasto_tipo: d.gasto_tipo || "general", venta_id: d.venta_id || null, descripcion: d.descripcion || "", catalogo: !!d.catalogo },
              descripcion: l.descripcion, cantidad: Number(l.cantidad), precio: Number(l.precio_neto),
              ...(d.catalogo ? (l.accion === "existente" && l.producto ? { producto_id: l.producto.id, calce: l.calce } : l.accion === "nuevo" && l.nuevo?.nombre ? { nuevo: l.nuevo, unidad: l.unidad } : {}) : {}) };
            // "Es para" una línea de esta venta (o de su compra): todo queda en esta venta, aunque otra venta use ese N° del catálogo
            const it = mapa.its.find((x) => x.clave === l.para);
            const deEsta = it && (it.clave.startsWith("o") || it.clave.startsWith("v") || (it.clave.startsWith("q") && (it.orden_venta || null) === mapa.V));
            const deOtra = it && it.clave.startsWith("q") && (it.orden_venta || null) !== mapa.V;
            const reparto = deEsta && mapa.V ? [{ venta_id: mapa.V, cantidad: Number(l.cantidad) }] : deOtra ? [{ venta_id: it.orden_venta, cantidad: Number(l.cantidad) }] : repartoParaEnviar(l);
            const base = presentacionParaEnviar({ ...l, para: it?.clave.startsWith("q") ? "" : l.para }, reparto); // bidón 5 L → litros, con su costo por litro
            // Línea de una compra abierta: la compra principal la recibe por su posición; otra compra de esta venta, por la línea de la venta
            if (it?.clave.startsWith("q")) {
              if (deEsta && it.orden_id === mapa.principal) base.para = { tipo: "orden", indice: it.k };
              else if (deEsta) { const vk = (res.venta_items || []).find((x) => Number(x.producto_id) === Number(it.producto_id)); base.para = vk ? { tipo: "venta", indice: vk.k } : undefined; }
              else { base.para = undefined; base.cubre_otra = { venta_id: it.orden_venta, producto_id: it.producto_id }; }
            }
            const otra = (d.tipo === "venta" || d.tipo === "complemento") && d.venta_id;
            if (d.tipo === "inventario") return {
              producto_id: l.accion === "existente" ? l.producto?.id : null, nuevo: l.accion === "nuevo" ? l.nuevo : null,
              descripcion: l.descripcion, unidad: l.unidad, marca: l.marca, calce: l.calce, ...base, para: undefined, cubre_otra: undefined,
              renombrar: l.accion === "existente" && l.producto && l.renombrar && l.renombrar.trim() && l.renombrar.trim() !== l.producto.nombre ? l.renombrar.trim() : null,
              reparto: [{ inventario: true, cantidad: base.cantidad }],
            };
            return {
              producto_id: l.accion === "existente" ? l.producto.id : null, nuevo: l.accion === "nuevo" ? l.nuevo : null,
              descripcion: l.descripcion, unidad: l.unidad, marca: l.marca, calce: l.calce, ...base,
              renombrar: l.accion === "existente" && l.producto && l.renombrar && l.renombrar.trim() && l.renombrar.trim() !== l.producto.nombre ? l.renombrar.trim() : null,
              ...(otra ? { reparto: [{ venta_id: Number(d.venta_id), cantidad: base.cantidad }],
                para: d.tipo === "complemento" ? { tipo: "complemento", indice: Number(d.indice), venta_id: Number(d.venta_id) } : undefined,
                cubre_otra: d.tipo === "venta" && d.indice !== "" && d.indice != null ? { venta_id: Number(d.venta_id), indice: Number(d.indice) } : undefined } : {}),
            };
          }),
        },
      });
      invalidarProductos();
      quitarBorrador(res.archivo_token);
      setResultado(r);
      notify(r.orden ? `✓ Factura registrada en ${r.orden.numero}${r.gastos?.length ? ` + ${r.gastos.length} gasto(s)` : ""}` : `✓ Factura registrada como ${r.gastos?.length || 0} gasto(s)`);
    } catch (e) { notify(e.message, "danger"); }
    finally { setGuardando(false); }
  };

  if (resultado) {
    return (
      <Modal titulo={`// Factura registrada${resultado.orden ? ` · ${resultado.orden.numero}` : " como gasto"}`} onClose={() => { onListo?.(resultado.orden); onClose(); }} ancho={760}
        footer={<>{!bandeja && !orden && <button className="btn btn-ghost" onClick={() => { onListo?.(resultado.orden); setResultado(null); setRes(null); setEnc(null); setLineas([]); setArchivo(null); }}>⇪ Subir otra factura</button>}
          <button className="btn btn-primary" onClick={() => { onListo?.(resultado.orden); onClose(); }}>Listo</button></>}>
        {resultado.ventas_completas?.length > 0 && <ConfirmarListas ventas={resultado.ventas_completas} notify={notify} />}
        {resultado.dudosos?.length > 0 && <div className="aviso-envase" style={{ borderColor: "var(--danger)", marginBottom: 6 }}>⚠ Precio dudoso, no se cambió el catálogo (quedó en "revisar"): {resultado.dudosos.map((d) => `N° ${d.codigo} ${d.nombre}: ${fmt(d.precio)} vs ${fmt(d.antes)}`).join(" · ")}</div>}
        {resultado.gastos?.length > 0 && <div className="mini" style={{ marginBottom: 6 }}>Gastos: {resultado.gastos.map((g) => `${g.descripcion} ${fmt(g.monto)} (IVA crédito ${fmt(g.iva)})${g.venta ? ` → ${g.venta}` : " → gasto general"}`).join(" · ")}</div>}
        {resultado.orden && <div className="mini">
          Compra <strong>{resultado.orden.numero}</strong> recibida con la factura {resultado.orden.documento} · {resultado.precios} precios al catálogo (fecha de la factura)
          {resultado.productos_nuevos ? ` · ${resultado.productos_nuevos} productos nuevos en POR CLASIFICAR` : ""}{gasto ? " · el gasto se reemplazó por esta compra" : ""}.
          {resultado.reparto?.length > 1 && <div>Repartida entre ventas: {resultado.reparto.map((p) => `${p.numero} ${fmt(p.total)}`).join(" · ")} (misma factura, se paga junta).</div>}
          {resultado.compras_ajustadas?.length > 0 && <div>Se quitaron de otra compra (ya venían en esta factura): {resultado.compras_ajustadas.map((c) => `${c.numero}${c.anulada ? " (quedó vacía y se anuló)" : ""}`).join(", ")}.</div>}
          {resultado.renombrados ? <div>{resultado.renombrados} descripción(es) del catálogo actualizada(s).</div> : null}
          {resultado.no_vinieron?.length > 0 && <div style={{ color: "var(--danger)" }}>No vino: {resultado.no_vinieron.map((x) => `${x.nombre} (${x.cantidad})`).join(", ")}. Vuelve a "por comprar" en el cuadro de su venta.</div>}
        </div>}
        {resultado.alzas.length > 0 && (
          <div className="aviso" style={{ marginTop: 8 }}>
            <strong>Alza de precio (más de 10%):</strong> quedaron marcados en REVISAR y gerencia recibe el aviso.
            <ul style={{ margin: "6px 0 0 18px" }}>{resultado.alzas.map((a) => <li key={a.producto_id}>{a.nombre}: {fmt(a.antes)} → {fmt(a.ahora)} (+{a.pct}%)</li>)}</ul>
          </div>
        )}
        {resultado.cambios_precio.length > 0 && (
          <table className="table table-compacta" style={{ marginTop: 8 }}>
            <thead><tr><th>N°</th><th>Producto</th><th>Antes</th><th>Ahora</th><th>Proveedor</th></tr></thead>
            <tbody>{resultado.cambios_precio.map((c) => <tr key={c.codigo}><td className="id-cell">{c.codigo}</td><td>{c.nombre}</td><td className="price-cell compra">{c.antes ? fmt(c.antes) : "sin precio"}</td><td className="price-cell">{fmt(c.despues)}</td><td className="mini">{c.proveedor}</td></tr>)}</tbody>
          </table>
        )}
      </Modal>
    );
  }

  return (
    <Modal titulo={`// Subir factura de compra${orden ? ` · ${orden.numero}` : ""}${res?.venta ? ` · para ${res.venta.numero}${res.venta.cliente ? ` · ${res.venta.cliente}` : ""}` : venta ? ` · para ${venta.numero}${venta.cliente_nombre ? ` · ${venta.cliente_nombre}` : ""}` : ""}`} onClose={onClose} ancho="min(1600px, 98vw)"
      footer={res ? <>
        <span className="mini" style={{ marginRight: "auto" }}>{activas.length} de {lineas.length} líneas · neto {fmt(neto)}</span>
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        {!enc.empresa && <span className="mini" style={{ color: "var(--danger)" }}>Elige la empresa que compra</span>}
        {destinoIncompleto && <span className="mini" style={{ color: "var(--warn)" }}>Falta elegir la venta o la línea de destino</span>}
        {fueras.length > 0 && <span className="mini" style={{ color: "var(--danger)" }}>Hay productos que no están en {res.venta?.numero}: elige en la línea marcada ⚠</span>}
        {activas.some((l) => sobraDe(l)) && <span className="mini" style={{ color: "var(--danger)" }}>Hay productos que ya estaban cubiertos: elige en la línea marcada ⚠</span>}
        {activas.some((l) => !esGasto(l) && precioDudoso(l)) && <span className="mini" style={{ color: "var(--danger)" }}>Hay precios dudosos: convierte o confirma en la línea marcada ⚠</span>}
        {activas.some((l) => l.decidir && !esGasto(l)) && <span className="mini" style={{ color: "var(--warn)" }}>Define en las líneas marcadas si es el mismo producto o uno nuevo</span>}
        <button className="btn btn-primary" disabled={fueras.length > 0 || faltaArchivo || !activas.length || !enc.proveedor || !enc.documento || !enc.empresa || guardando || destinoIncompleto || activas.some((l) => l.decidir && !esGasto(l)) || activas.some((l) => !esGasto(l) && precioDudoso(l)) || activas.some((l) => sobraDe(l))} onClick={registrar}>
          {guardando ? "Guardando..." : "Registrar factura"}
        </button>
      </> : <>
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={(!archivo && !bandeja) || leyendo} onClick={leer}>{leyendo ? <><span className="spinner"></span>Leyendo la factura...</> : "Leer factura"}</button>
      </>}>
      {!res ? (
        <>
          {borradores.length > 0 && <div className="aviso" style={{ marginBottom: 10 }}>
            <strong>Tienes {borradores.length === 1 ? "una factura sin terminar" : `${borradores.length} facturas sin terminar`}</strong> (se cerró la ventana antes de registrar):
            {borradores.map((b) => <div key={b.id} style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 4, flexWrap: "wrap" }}>
              <span>{b.documento ? `N° ${b.documento}` : b.archivo || "factura"}{b.proveedor ? ` de ${b.proveedor}` : ""} · {(b.lineas || []).length} líneas · {haceCuanto(b.t)}</span>
              <button className="btn btn-primary btn-sm" onClick={() => recuperar(b)}>Recuperar</button>
              <button className="btn btn-ghost btn-sm" onClick={() => descartar(b)}>Descartar</button>
            </div>)}
            {bandeja && <div className="mini" style={{ marginTop: 4 }}>O <button className="link" onClick={() => { borradores.forEach(descartar); leer(); }}>leer el documento de nuevo</button>.</div>}
          </div>}
          <div className="mini">
            Sube el PDF o la foto de la factura del proveedor. El sistema lee el N°, la fecha, los montos y cada producto, {orden ? `lo compara con la compra ${orden.numero}` : "la asocia a una compra pendiente o crea una compra nueva"} y
            pasa los precios al catálogo con la fecha de la factura. Nada se guarda hasta que confirmes.
            {gasto && <> El gasto <strong>{gasto.descripcion || ""} {fmt(gasto.monto)}</strong> se reemplazará por la compra.</>}
          </div>
<div className="aviso-clave" style={{ marginTop: 8 }}>⚠ Cada factura se sube <strong>una sola vez</strong> al sistema. Si sirve a varias ventas, se reparte al subirla (en "Para:" de cada línea) o después con "Repartir entre ventas" en la compra. Subirla de nuevo duplica el monto y el IVA.</div>
          {bandeja ? <div style={{ marginTop: 8 }}>Documento de la bandeja: <strong>{bandeja.nombre_archivo}</strong>{leyendo ? " · leyendo..." : ""}</div>
            : <ArchivoEncuadre accept=".pdf,.jpg,.jpeg,.png,.webp,.xml" archivo={archivo} onChange={setArchivo} />}
        </>
      ) : (
        <>
          {faltaArchivo && <div className="aviso" style={{ marginBottom: 8 }}>
            <strong>Recuperaste lo trabajado, pero el archivo ya no está en el servidor.</strong> Adjunta de nuevo la factura (no se vuelve a leer, tus líneas quedan igual):
            <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 4, flexWrap: "wrap" }}>
              <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.xml" onChange={(e) => setArchivoNuevo(e.target.files?.[0] || null)} />
              <button className="btn btn-primary btn-sm" disabled={!archivoNuevo} onClick={adjuntarDeNuevo}>Adjuntar</button>
            </div></div>}
          <AvisoCamposClave />
          {(() => {
            // Productos que también necesitan otras ventas: se dice cuáles, para no confundir proyectos
            const propia = res.venta?.id;
            const otras = new Map();
            for (const l of lineas) for (const c of l.ventas_pendientes || []) if (c.venta_id !== propia) otras.set(c.venta_id, `${c.numero}${c.cliente ? ` · ${c.cliente}` : ""}`);
            return otras.size > 0 && <div className="aviso" style={{ margin: "0 0 8px" }}>
              {res.venta ? <>Esta compra es de <strong>{res.venta.numero}{res.venta.cliente ? ` · ${res.venta.cliente}` : ""}</strong>. </> : null}
              Algunos productos también los necesita{otras.size > 1 ? "n" : ""} <strong>{[...otras.values()].join(" / ")}</strong>: en cada línea, "Para:" dice cuánto va a cada venta.</div>;
          })()}
          <div className="fields-row tres">
            <div className={`field campo-clave ${enc.proveedor ? "" : "vacio"}`}>
              <label>★ Proveedor {res.proveedor_existente ? "" : "(nuevo)"}</label>
              <input list="lista-prov-fc" value={enc.proveedor} onChange={(e) => setEnc({ ...enc, proveedor: e.target.value.toUpperCase() })} />
              <datalist id="lista-prov-fc">{proveedores.map((p) => <option key={p.id} value={p.nombre} />)}</datalist>
              {(res.proveedores_parecidos || []).filter((n) => n !== enc.proveedor).map((n) => <div key={n} className="mini" style={{ color: "var(--warn)" }}>⚠ Parece el mismo proveedor que «{n}». <button className="link mini" onClick={() => setEnc({ ...enc, proveedor: n })}>Usar «{n}»</button> · si son el mismo, únelos en Proveedores → Unir.</div>)}
            </div>
            <div className={`field campo-clave ${enc.documento ? "" : "vacio"}`}><label>★ N° factura</label><input value={enc.documento} onChange={(e) => setEnc({ ...enc, documento: e.target.value })} /></div>
            <div className={`field campo-clave ${enc.fecha ? "" : "vacio"}`}><label>★ Fecha factura</label><input type="date" value={enc.fecha} onChange={(e) => setEnc({ ...enc, fecha: e.target.value })} /></div>
            <div className="field campo-clave"><label>★ Tipo de pago</label><select value={enc.tipo_pago} onChange={(e) => setEnc({ ...enc, tipo_pago: e.target.value })}>{TIPOS_PAGO.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></div>
          </div>
          <div className="fields-row tres">
            <div className="field campo-clave"><label>★ Neto</label><input type="number" value={enc.neto} onChange={(e) => setEnc({ ...enc, neto: e.target.value })} /></div>
            <div className="field campo-clave"><label>★ IVA</label><input type="number" value={enc.iva} onChange={(e) => setEnc({ ...enc, iva: e.target.value })} /></div>
            <div className="field campo-clave"><label>★ Total</label><input type="number" value={enc.total} onChange={(e) => setEnc({ ...enc, total: e.target.value })} /></div>
          </div>
          <div className="fields-row tres">
            <EmpresaCompra valor={enc.empresa} detectada={res.encabezado.empresa_documento} ventaEmpresa={res.venta?.empresa || orden?.empresa || null}
              onChange={(empresa) => setEnc({ ...enc, empresa })} />
          </div>
          <div className="pago-form">
            {res.control.precios_incluyen_iva && <span className="estado estado-info">Precios venían con IVA: ya se dividieron por 1,19</span>}
            <CuadreDocumento control={res.control} lineas={lineas} onAplicar={(f) => { const nl = aplicarFactorPrecios(lineas, f); setLineas(nl); setEnc({ ...enc, ...montosTrasFactor(nl, res.control) }); }} />
          </div>
          {otraVentaTodo && <div className="aviso" style={{ borderColor: "var(--danger)" }}>⚠ Ningún producto de esta factura está en {res.venta.numero}. <strong>Parece de {otraVentaTodo.numero}</strong> {nombreCorto(otraVentaTodo.cliente_nombre, 24)}.
            <div style={{ marginTop: 6 }}><button className="btn btn-primary btn-sm" onClick={() => fueras.forEach((l) => { const c = fueraDe(l).cand.find((x) => x.v.id === otraVentaTodo.id); if (c) mandarAVenta(l, c); })}>Cambiar todo a {otraVentaTodo.numero}</button></div></div>}
          {!otraVentaTodo && fueras.length > 0 && <div className="aviso" style={{ borderColor: "var(--danger)" }}>⚠ {fueras.length} producto(s) de esta factura no están en {res.venta.numero}. En cada línea marcada elige de qué venta es (se crea una compra por venta con la misma factura), inventario o gasto.</div>}
          {res.orden_sugerida && !orden && <div className="aviso" style={{ borderColor: "var(--accent)" }}>📌 {enc.proveedor || "Este proveedor"} ya tiene en esta venta la <strong>{res.orden_sugerida.numero}</strong> ({res.orden_sugerida.estado === "borrador" ? "pedida, sin factura" : "recibida sin factura"}). Para no duplicar, carga la factura ahí.
            <div style={{ marginTop: 6 }}><button className="btn btn-primary btn-sm" onClick={() => cargarEnOrden(res.orden_sugerida.id)}>Cargar en {res.orden_sugerida.numero}</button> <span className="mini">· o sigue para crear una compra nueva</span></div></div>}
          {!res.ya_registrada?.length && res.mismo_monto?.length > 0 && <div className="aviso" style={{ color: "var(--danger)" }}>⚠ Ya hay una compra de este proveedor por el mismo monto: {res.mismo_monto.map((o) => `${o.numero} (doc ${o.documento || "—"}, ${o.venta})`).join(", ")}. Revisa que no sea la misma factura o su guía.</div>}
          {res.ya_registrada?.length > 0 && <div className="aviso" style={{ color: "var(--danger)" }}>⚠ Este documento ya está registrado: {res.ya_registrada.map((o) => `${o.numero} (${o.venta})`).join(", ")}. Guardarlo otra vez duplica el monto; para pasar parte a otra venta usa "Repartir entre ventas" en esa compra.</div>}
          {res.orden && res.faltan.length > 0 && <div className="aviso">En la compra {res.orden.numero} y no en la factura: {res.faltan.map((f) => `${f.nombre} (${f.cantidad})`).join(" · ")}</div>}
          {res.truncado && <div className="aviso">La factura es muy larga y la lectura pudo quedar incompleta.</div>}
          <div className="table-wrap">
            <table className="table table-compacta tabla-documento tabla-factura">
              <thead><tr><th></th><th>En la factura</th><th>Cant.</th><th>Neto unit.</th><th className="col-desc">Producto nuestro</th><th>Catálogo hoy</th>{res.orden && <th>vs compra</th>}</tr></thead>
              <tbody>
                {lineas.map((l) => (
                  <tr key={l.i} className={`${l.omitir ? "fila-anulada" : (l.alza && !(Number(l.factor) > 1)) || l.diferencia ? "fila-alerta" : ""} ${l.dividida_de != null || lineas.some((x) => x.dividida_de === l.i) ? "fila-dividida" : ""}`}>
                    <td><input type="checkbox" checked={!l.omitir} onChange={(e) => set(l.i, { omitir: !e.target.checked })} title="Incluir" /></td>
                    <td>{l.descripcion}
                      {l.omitir && <div className="aviso-fuera">Queda fuera: su monto y su IVA no se registran. <button className="link" onClick={() => set(l.i, { omitir: false, destino: { tipo: "gasto", gasto_tipo: "general", venta_id: ventaActual } })}>Es un gasto (recupera IVA)</button></div>}<div className="mini">{[l.codigo_proveedor, l.marca, l.unidad].filter(Boolean).join(" · ")}</div>
                      {(() => { // Línea dividida: cada parte lo dice claro, con cuánto lleva cada una
                        const raiz = l.dividida_de ?? (lineas.some((x) => x.dividida_de === l.i) ? l.i : null);
                        if (raiz == null) return null;
                        const partes = lineas.filter((x) => x.i === raiz || x.dividida_de === raiz);
                        const n = partes.findIndex((x) => x.i === l.i) + 1;
                        const total = partes.reduce((a, x) => a + (Number(x.cantidad) || 0), 0);
                        return <div className="chip-dividida">✂ Parte {n} de {partes.length} · esta: {l.cantidad} de {Math.round(total * 1000) / 1000}
                          {l.dividida_de != null && lineas.some((x) => x.i === l.dividida_de) && <button className="btn btn-ghost btn-xs" style={{ marginLeft: 6 }} title="Elimina esta parte: su cantidad vuelve a la parte 1" onClick={() => quitarParte(l.i)}>✕ Quitar esta parte</button>}
                          <div className="mini">{partes.map((x, k) => `${k + 1}ª: ${x.cantidad} → ${x.destino?.tipo === "inventario" ? "inventario" : x.destino?.tipo === "gasto" ? "gasto" : x.destino?.tipo === "venta" ? "otra venta" : "esta venta"}`).join(" · ")}</div></div>;
                      })()}
                      {!l.omitir && Number(l.cantidad) > 1 && (dividiendo?.i === l.i
                        ? <div className="mini dividir-linea">Separar <input className="qty-input" style={{ width: 50 }} type="number" min="1" max={Number(l.cantidad) - 1} value={dividiendo.cant} onChange={(e) => setDividiendo({ i: l.i, cant: e.target.value })} /> de {l.cantidad}
                            <button className="link" onClick={() => { dividirLinea(l.i, dividiendo.cant); setDividiendo(null); }}>dividir</button> · <button className="link" onClick={() => setDividiendo(null)}>cancelar</button></div>
                        : <button className="btn btn-ghost btn-xs" style={{ marginTop: 4 }} title="Para repartir esta línea entre esta venta, otra venta o el inventario (cada parte con su destino)" onClick={() => setDividiendo({ i: l.i, cant: 1 })}>✂ Dividir línea</button>)}</td>
                    <td><input className="qty-input" style={{ width: 60 }} type="number" value={l.cantidad} onChange={(e) => set(l.i, { cantidad: e.target.value })} /></td>
                    <td><input className="qty-input" style={{ width: 90 }} type="number" value={l.precio_neto} onChange={(e) => set(l.i, { precio_neto: e.target.value })} />
                      {Number(l.factor) > 0 && Number(l.factor) !== 1 && l.producto && <div className="mini" style={{ color: "var(--primary)" }}>→ {fmt(Number(l.precio_neto) / Number(l.factor))} por {String(l.producto.unidad || "unidad").toLowerCase()}</div>}</td>
                    <td>
                      {!l.omitir && <DestinoLinea l={l} ventas={ventas} ventaActual={ventaActual} onChange={(destino) => set(l.i, destino?.tipo === "inventario" ? { destino, para: "" } : { destino })} />}
                      {!l.omitir && (() => { const f = fueraDe(l); if (!f) return l.fuera_ok ? <div className="mini">✓ agregado a {res.venta?.numero} aunque no estaba: {l.fuera_ok}</div> : null;
                        return <div className="aviso-envase" style={{ borderColor: "var(--danger)" }}>⚠ <strong>Este producto no está en {res.venta.numero}</strong>{f.cand.length ? ". Lo piden:" : ": ninguna venta abierta lo pide."}
                          <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                            {f.cand.map((c) => <button key={`${c.v.id}:${c.k}`} className="btn btn-primary btn-sm" onClick={() => mandarAVenta(l, c)}>Es para {c.v.numero} · {(c.x.descripcion_cliente || c.x.nombre || "").slice(0, 30)} ({c.x.cantidad})</button>)}
                            <button className="btn btn-ghost btn-sm" onClick={() => set(l.i, { destino: { tipo: "inventario" }, para: "" })}>→ Inventario</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => set(l.i, { destino: { tipo: "gasto", gasto_tipo: "general", venta_id: "" }, para: "" })}>Gasto general</button>
                            <button className="btn btn-ghost btn-sm" onClick={async () => { const m = await pedirTexto(`¿Por qué va a ${res.venta.numero} si la venta no lo pide? (ej. el cliente lo pidió después)`, { titulo: "Agregar a esta venta" }); if (m && m.trim()) set(l.i, { fuera_ok: m.trim() }); }}>Agregar a {res.venta.numero}</button>
                          </div><div className="mini" style={{ marginTop: 4 }}>Si es el mismo producto con otro nombre, elígelo arriba en "Es para".</div></div>; })()}
                      {!l.omitir && (() => { const sb = sobraDe(l); if (!sb) return l.sobra_ok ? <div className="mini">✓ confirmado aunque ya estaba cubierto: {l.sobra_ok}</div> : null;
                        return <div className="aviso-envase" style={{ borderColor: "var(--danger)" }}>⚠ Ya cubierto en {res.venta.numero}: pide {sb.pedido} {sb.unidad}{sb.recibido ? ` · ya llegaron ${sb.recibido}` : ""}{sb.stock ? ` · ${sb.stock} con stock` : ""}. Con esta factura sobran <strong>{sb.exceso}</strong>.
                          <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                            <button className="btn btn-primary btn-sm" onClick={() => set(l.i, { destino: { tipo: "inventario" }, para: "" })}>→ Inventario (reponer bodega)</button>
                            <button className="btn btn-ghost btn-sm" onClick={async () => { const m = await pedirTexto("¿Por qué va igual a esta venta? (ej. se quita el OK stock, la otra compra era otra cosa)", { titulo: "Ya estaba cubierto" }); if (m && m.trim()) set(l.i, { sobra_ok: m.trim() }); }}>Es para esta venta igual…</button>
                          </div><div className="mini" style={{ marginTop: 4 }}>Si era otro producto, cámbialo arriba. Si el OK stock estaba mal, quítalo después en el cuadro (deshacer).</div></div>; })()}
                      {!esGasto(l) && <>
                      <select className="select-linea" value={l.accion} onChange={(e) => set(l.i, { accion: e.target.value })} style={{ marginBottom: 4 }}>
                        <option value="existente">Producto del catálogo</option>
                        <option value="nuevo">Producto nuevo (POR CLASIFICAR)</option>
                      </select>
                      {l.accion === "existente"
                        ? <><SelectorProducto valor={l.producto} candidatos={l.candidatos} productos={productos} precioDe={(p) => p.precio_compra} onChange={(p) => set(l.i, { producto: p, calce: "exacto", renombrar: undefined })} />
                          {gerencia && l.producto && (l.renombrar === undefined
                            ? <div><button className="link mini" title="Cambiar la descripción del producto en el catálogo al registrar" onClick={() => set(l.i, { renombrar: l.producto.nombre })}>✎ editar descripción</button></div>
                            : <div style={{ marginTop: 4 }}>
                                <input className="qty-input" style={{ width: "100%", textAlign: "left" }} aria-label="Nueva descripción del producto" value={l.renombrar} onChange={(e) => set(l.i, { renombrar: e.target.value.toUpperCase() })} />
                                <div className="mini">{l.renombrar.trim() && l.renombrar.trim() !== l.producto.nombre ? <>Al registrar, N° {l.producto.codigo} se llamará así en todo el catálogo.</> : "Sin cambios en la descripción."} <button className="link mini" onClick={() => set(l.i, { renombrar: undefined })}>cancelar</button></div>
                              </div>)}</>
                        : <input className="qty-input" style={{ width: "100%", textAlign: "left" }} value={l.nuevo.nombre} onChange={(e) => set(l.i, { nuevo: { ...l.nuevo, nombre: e.target.value.toUpperCase() } })} />}
                      {l.accion === "existente" && <Estado valor={l.calce} />}
                      <PresentacionLinea l={l} productos={productos} complementos={res.complementos || []} onChange={(c) => set(l.i, c)} onSobraInventario={(sobra, f) => sobraAInventario(l.i, sobra, f)}
                        items={l.destino?.tipo === "inventario" ? [] : mapa.its} usados={usadosPor(l.i)} />
                      {(() => {
                        if (l.destino?.tipo && l.destino.tipo !== "compra") return null;
                        const it = mapa.its.find((x) => x.clave === l.para);
                        const deEsta = it && (it.clave.startsWith("o") || it.clave.startsWith("v") || (it.clave.startsWith("q") && (it.orden_venta || null) === mapa.V));
                        if (it && !deEsta) return <div className="mini reparto-linea">→ va a la otra venta de esa compra ({it.grupo.split(" · ").pop()})</div>;
                        if (deEsta && mapa.V) return <div className="mini reparto-linea">→ {res.venta?.numero} (esta venta){Number(l.cantidad) > 1 ? " · para dar una parte a otra venta usa ✂ dividir línea" : ""}</div>;
                        return <RepartoLinea l={l} onChange={(r) => set(l.i, { reparto: r })} />;
                      })()}
                      {l.accion === "existente" && l.producto && (() => { const pr = productos.find((x) => x.id === l.producto.id) || l.producto; const e = envaseEnFactura(l, pr); return e ? (
                        <div className="aviso-envase">Facturado por unidad: {l.cantidad} un = {e.cantidad} envase(s) de {e.contenido} a ${e.precio.toLocaleString("es-CL")}.
                          <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                            <button className="btn btn-primary btn-sm" onClick={() => set(l.i, { cantidad: e.cantidad, precio_neto: e.precio, envase_ok: true })}>Convertir a {e.cantidad} envase(s)</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => set(l.i, { envase_ok: true })}>Está bien así</button></div></div>) : null; })()}
                      {l.envase_auto && <div className="aviso-envase" style={{ borderColor: "var(--success)" }}>✓ Convertido solo: {l.envase_auto.cantidad} un a {fmt(l.envase_auto.precio)} → <strong>{l.cantidad} envase(s) de {l.envase_auto.contenido} a {fmt(Number(l.precio_neto))}</strong>
                        <div style={{ marginTop: 6 }}><button className="btn btn-ghost btn-sm" onClick={() => set(l.i, { cantidad: l.envase_auto.cantidad, precio_neto: l.envase_auto.precio, envase_auto: null })}>Deshacer (dejar por unidad)</button></div></div>}
                      </>}
                      {esGasto(l) && l.destino?.catalogo && <>
                        <select className="select-linea" value={l.accion} onChange={(e) => set(l.i, { accion: e.target.value })} style={{ margin: "4px 0" }}>
                          <option value="existente">Producto del catálogo</option>
                          <option value="nuevo">Producto nuevo (POR CLASIFICAR)</option>
                        </select>
                        {l.accion === "existente"
                          ? <SelectorProducto valor={l.producto} candidatos={l.candidatos} productos={productos} precioDe={(p) => p.precio_compra} onChange={(p) => set(l.i, { producto: p, calce: "exacto" })} />
                          : <input className="qty-input" style={{ width: "100%", textAlign: "left" }} value={l.nuevo?.nombre || ""} onChange={(e) => set(l.i, { nuevo: { ...(l.nuevo || {}), nombre: e.target.value.toUpperCase() } })} />}
                      </>}
                    </td>
                    <td className="mini">
                      {esGasto(l) ? (l.destino?.catalogo ? "va al catálogo (sin venta)" : "no va al catálogo") : l.accion === "existente" && l.producto ? (Number(l.producto.precio_compra) > 0 ? <>{fmt(l.producto.precio_compra)} {l.producto.proveedor}
                        {(() => { // Se compara el precio POR UNIDAD (factura ÷ "1 de la factura = N"), no el del pack
                          const unit = Number(l.precio_neto) / (Number(l.factor) > 0 ? Number(l.factor) : 1), cat = Number(l.producto.precio_compra);
                          const pct = Math.round((unit / cat - 1) * 100);
                          if (precioDudoso(l)) return null;
                          return pct > 10 ? <div style={{ color: "var(--danger)" }}>▲ alza {pct}%</div> : unit < cat * 0.99 ? <div style={{ color: "var(--success)" }}>más barato</div> : null; })()}
                        {!esGasto(l) && (() => { const d = precioDudoso(l); if (!d) return l.precio_confirmado ? <div className="mini">✓ precio confirmado: {l.precio_confirmado}</div> : null;
                          const sm = sugerenciaMedida(l, l.producto);
                          return <div className="aviso-envase" style={{ borderColor: "var(--danger)" }}>⚠ Precio dudoso: {fmt(d.unit)} por {String(l.producto.unidad || "unidad").toLowerCase()} vs {fmt(d.cat)} hoy ({d.r < 1 ? `${Math.round(d.r * 100)}% del actual` : `${Math.round(d.r * 10) / 10} veces`}). {d.r < 1 ? "¿Viene por metro/unidad y el catálogo es rollo/caja?" : "¿Viene por caja/rollo y el catálogo es por unidad?"}
                            <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                              {sm && <button className="btn btn-primary btn-sm" onClick={() => set(l.i, { factor_modo: "inv", factor_n: sm.n, factor: 1 / sm.n })}>Convertir: {sm.n} de la factura = 1</button>}
                              <button className="btn btn-ghost btn-sm" onClick={() => { const m = window.prompt("¿Por qué es correcto este precio? (queda registrado)"); if (m && m.trim()) set(l.i, { precio_confirmado: m.trim() }); }}>Es correcto…</button>
                            </div></div>; })()}</> : <>
                        <span style={{ color: "var(--success)" }}>sin precio en el catálogo: se llena con esta factura</span>
                        {gerencia && <div><button className="link mini" onClick={() => setVerPrecios(l.producto)}>ver precios de N° {l.producto.codigo}</button></div>}
                        {(() => { const par = (l.candidatos || []).find((c) => c.id !== l.producto.id && Number(c.precio_compra) > 0); return par ? <div className="aviso-parecido">Parecido con precio: N° {par.codigo} {par.nombre} {fmt(par.precio_compra)} <button className="link mini" onClick={() => set(l.i, { producto: par, calce: "exacto", renombrar: undefined })}>usar este</button></div> : null; })()}
                      </>) : "—"}
                    </td>
                    {res.orden && <td className="mini">{l.para ? "✓ asociada a mano (ver abajo del producto)" : l.diferencia || "✓"}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {resumenCompras.length > 0 && <div className="reparto-factura resumen-compras"><b>Esta factura recibe:</b> {resumenCompras.map(([k, n]) => <span key={k}>{k} ({n} línea{n > 1 ? "s" : ""})</span>)}
            <span className="mini">· se decide por lo elegido en "Es para" de cada línea</span></div>}
          {repartoFactura.length > 1 && <div className="reparto-factura">Así queda la factura (neto): {repartoFactura.map(([k, v]) => <span key={k}><b>{k}</b> {fmt(v)}</span>)}
            <span className="mini">· el IVA se reparte en la misma proporción: todo queda como crédito fiscal, con el mismo N° de factura.</span></div>}
          {verPrecios && <PreciosProducto producto={verPrecios} puedeConfirmar={gerencia} proveedores={proveedores} notify={notify} onClose={() => setVerPrecios(null)} onCambio={() => {}} />}
          <div className="mini">Los precios entran al catálogo con la fecha de la factura y las reglas de siempre (mismo proveedor: el más reciente; entre proveedores: el más barato; los confirmados se respetan).</div>
        </>
      )}
    </Modal>
  );
}

// Destino de una línea de la factura: esta compra, otra venta (con una compra abierta suya o compra nueva),
// complemento de una línea de otra venta, o gasto (con su parte del IVA como crédito fiscal)
function DestinoLinea({ l, ventas, ventaActual, onChange }) {
  const d = l.destino || { tipo: "compra" };
  const [compras, setCompras] = useState({});
  const otras = ventas.filter((v) => v.id !== ventaActual);
  const vSel = ventas.find((v) => String(v.id) === String(d.venta_id));
  useEffect(() => {
    if (d.tipo !== "venta" || !d.venta_id || compras[d.venta_id]) return;
    api(`/ordenes-compra?venta_id=${d.venta_id}`).then((os) => setCompras((c) => ({ ...c, [d.venta_id]: (os || []).filter((o) => !["anulada", "recibida"].includes(o.estado)) }))).catch(() => {});
  }, [d.tipo, d.venta_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const cambiarTipo = (tipo) => onChange(tipo === "compra" ? null
    : tipo === "gasto" ? { tipo, gasto_tipo: "general", venta_id: ventaActual || "" }
    : tipo === "inventario" ? { tipo }
    : { tipo, venta_id: "", orden_id: "", indice: "" });
  const corto = (v) => `${v.numero} · ${String(v.cliente_nombre || "").replace(/^(I\.?\s*)?MUNICIPALIDAD DE /i, "Muni ").slice(0, 28)}`;
  return (
    <div className={`destino-linea ${d.tipo !== "compra" ? "activo" : ""}`}>
      <select className="select-linea" aria-label="Destino de la línea" value={d.tipo} onChange={(e) => cambiarTipo(e.target.value)}>
        <option value="compra">→ Esta compra</option>
        <option value="venta">→ Otra venta</option>
        <option value="complemento">→ Complemento en otra venta</option>
        <option value="gasto">→ Gasto (recupera IVA)</option>
        <option value="inventario">→ Inventario (bodega de materiales)</option>
      </select>
      {d.tipo === "inventario" && <div className="mini">📦 Queda en el inventario (bodega de materiales, no la de documentos) con su costo. No es gasto todavía: pasa a costo de una venta cuando se use con "OK stock". Su IVA es crédito de la empresa.</div>}
      {(d.tipo === "venta" || d.tipo === "complemento") && (
        <select className="select-linea" aria-label="Venta de destino" value={d.venta_id || ""} onChange={(e) => onChange({ ...d, venta_id: e.target.value, orden_id: "", indice: "" })}>
          <option value="">— elige la venta —</option>
          {otras.map((v) => <option key={v.id} value={v.id}>{corto(v)}</option>)}
        </select>)}
      {d.tipo === "venta" && d.venta_id && (
        <select className="select-linea" aria-label="Compra de esa venta" value={d.orden_id || ""} onChange={(e) => onChange({ ...d, orden_id: e.target.value })}>
          <option value="">Compra nueva de {vSel?.numero} (misma factura)</option>
          {(compras[d.venta_id] || []).map((o) => <option key={o.id} value={o.id}>{o.numero} · {o.proveedor_nombre} · {fmt(o.total)}</option>)}
        </select>)}
      {d.tipo === "venta" && vSel && (
        <select className="select-linea" aria-label="Línea de esa venta" value={d.indice ?? ""} onChange={(e) => onChange({ ...d, indice: e.target.value })}>
          <option value="">Línea de esa venta: la que tenga el mismo producto</option>
          {(vSel.items || []).map((it, k) => it.complemento_de ? null : <option key={k} value={k}>es para: {(it.descripcion_cliente || it.nombre || "").slice(0, 60)} · {it.cantidad}</option>)}
        </select>)}
      {d.tipo === "complemento" && vSel && (() => {
        // ¿La otra venta ya tiene esta línea? Entonces no es complemento: se asigna directo a esa línea
        const NO = new Set(["PARA", "TIPO", "MARCA", "UNIDAD", "COLOR", "BLANCO", "NEGRO", "GRIS"]);
        const pal = (t) => new Set(String(t || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^A-Z0-9]+/).filter((w) => w.length > 3 && !NO.has(w)));
        const mias = pal(`${l.descripcion} ${l.producto?.nombre || ""}`);
        const k = (vSel.items || []).findIndex((it) => !it.complemento_de && ((l.producto && Number(it.producto_id) === Number(l.producto.id)) || [...pal(`${it.descripcion_cliente || ""} ${it.nombre || ""}`)].filter((w) => mias.has(w)).length >= 1));
        if (k < 0) return null;
        const it = vSel.items[k];
        return <div className="aviso-fuera" style={{ flexBasis: "100%" }}>⚠ {vSel.numero} ya tiene «{(it.descripcion_cliente || it.nombre || "").slice(0, 50)}» en su venta: no es complemento.
          <button className="link" onClick={() => onChange({ tipo: "venta", venta_id: d.venta_id, orden_id: "", indice: String(k) })}>Asignar directo a esa línea</button></div>;
      })()}
      {d.tipo === "complemento" && vSel && (
        <select className="select-linea" aria-label="Línea de esa venta" value={d.indice ?? ""} onChange={(e) => onChange({ ...d, indice: e.target.value })}>
          <option value="">— complemento de… —</option>
          {(vSel.items || []).map((it, k) => it.complemento_de ? null : <option key={k} value={k}>{(it.descripcion_cliente || it.nombre || "").slice(0, 60)}</option>)}
        </select>)}
      {d.tipo === "gasto" && <>
        <select className="select-linea" aria-label="Tipo de gasto" value={d.gasto_tipo} onChange={(e) => onChange({ ...d, gasto_tipo: e.target.value })}>
          {TIPOS_GASTO.filter(([v]) => v !== "mano_obra").map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
        <select className="select-linea" aria-label="Venta del gasto" value={d.venta_id || ""} onChange={(e) => onChange({ ...d, venta_id: e.target.value })}>
          {ventaActual && <option value={ventaActual}>De esta venta</option>}
          <option value="">Gasto general (sin venta)</option>
          {otras.map((v) => <option key={v.id} value={v.id}>{corto(v)}</option>)}
        </select>
        <label className="mini" style={{ display: "flex", gap: 6, alignItems: "center", flexBasis: "100%" }}>
          <input type="checkbox" checked={!!d.catalogo} onChange={(e) => onChange({ ...d, catalogo: e.target.checked })} />
          📦 Dejar en catálogo (guarda el precio de este proveedor, sin cargarlo a una venta)</label>
        <div className="mini">{d.catalogo ? "El costo va como gasto (IVA crédito) y el producto con su precio queda en el catálogo para cotizar después." : "No crea producto ni cambia precios; su IVA queda como crédito de la empresa de la factura."}</div>
      </>}
      {d.tipo === "complemento" && <div className="mini">Se agrega a esa venta sin precio para el cliente; su costo es de esa venta.</div>}
    </div>
  );
}

// Con esta factura la venta quedó con todo el material: se confirma "productos listos" aquí mismo (desde Compras)
function ConfirmarListas({ ventas, notify }) {
  const [hechas, setHechas] = useState([]);
  const confirmarUna = async (v) => {
    try { await conConfirmacion(`/ventas/${v.id}/confirmar`); setHechas((h) => [...h, v.id]); notify(`✓ ${v.numero}: productos listos`); }
    catch (e) { if (!e.cancelado) notify(e.message, "danger"); }
  };
  return <div className="panel" style={{ borderColor: "var(--success)", background: "rgba(47,158,91,0.07)", marginBottom: 8 }}>
    {ventas.map((v) => <div key={v.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <strong style={{ color: "var(--success)" }}>✓ {v.numero}: todo el material está comprado</strong>
      {hechas.includes(v.id) ? <span className="mini">confirmada · pasa a "Material listo"</span>
        : <button className="btn btn-success btn-sm" onClick={() => confirmarUna(v)}>Confirmar productos listos</button>}
    </div>)}
  </div>;
}
