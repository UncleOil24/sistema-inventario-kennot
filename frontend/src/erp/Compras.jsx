import { useRef, useState, useEffect, useCallback } from "react";
import { verArchivo } from "./Visor";
import { pedirTexto, SelectorProducto, DeshacerRegistro, solicitarGerencia, SolicitudesPendientes, Modal, Estado, ItemsEditor, Totales, PagosPanel, confirmar, RepartoLinea, repartoParaEnviar, Cargando, EmpresaCompra, AvisoCamposClave } from "./ui";
import { api, fmt, fecha, useProductos, TIPOS_PAGO, nombreTipoPago, imprimirHTML, escaparHTML as h, nombreArchivo, hoyISO, estadoCompras, ultimosMeses, nombreCorto, subirArchivo } from "./lib";
import DocumentoProveedor from "./DocumentoProveedor";
import FacturaCompra from "./FacturaCompra";
import AgruparCompras from "./AgruparCompras";
import CuadroCompra from "./CuadroCompra";

// Compras: las gestiona Operativo; Comercial solo consulta el avance. Los pagos a proveedores son de Finanzas (gerencia).
export default function Compras({ notify, esAdmin, puedeOperar, proveedores, onPreciosCambio, abrirOrdenId, onAbierta, onVolver }) {
  const [ordenes, setOrdenes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filtro, setFiltro] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [editando, setEditando] = useState(null); // null | "nueva" | orden
  const [detalle, setDetalle] = useState(null);
  const [cuadroDe, setCuadroDe] = useState(null); // venta cuyo cuadro de compra está abierto
  const [costosDe, setCostosDe] = useState(null); // cotización cuyo costo cotizado se revisa (gerencia)
  const [documento, setDocumento] = useState(false);
  const [facturaNueva, setFacturaNueva] = useState(false);
  const [agrupar, setAgrupar] = useState(false);
  // Una sola lista por N° de venta; se filtra por en qué va cada venta (ya no por semana o mes)
  const periodo = "todo";
  const [ventasSinOrden, setVentasSinOrden] = useState([]);
  const [mesSel, setMesSel] = useState(""); // "" = todos los meses; "2026-12" = ventas de ese mes (para ir cerrando meses)
  const [abiertos, setAbiertos] = useState(new Set()); // períodos abiertos a mano (además del más reciente)
  const [ventasAbiertas, setVentasAbiertas] = useState(new Set());
  const alternar = (set, fn, k) => { const n = new Set(set); n.has(k) ? n.delete(k) : n.add(k); fn(n); };

  const cargar = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams();
      if (filtro === "porpagar") { p.append("estado", "recibida"); }
      if (busqueda) p.append("busqueda", busqueda);
      const [data0, vs] = await Promise.all([api(`/ordenes-compra?${p}`), busqueda ? Promise.resolve([]) : api("/ventas").catch(() => [])]);
      let data = data0;
      if (filtro === "porpagar") data = data.filter((o) => o.estado_pago !== "pagada");
      setOrdenes(data);
      // Ventas activas sin ninguna orden todavía (pendientes por comprar): también se muestran
      const conOrden = new Set(data0.map((o) => o.venta_id).filter(Boolean));
      setVentasSinOrden((vs || []).filter((v) => v.estado !== "anulada" && ["registrada", "aceptada"].includes(v.etapa) && !conOrden.has(v.id)));
    } catch (e) { notify(e.message, "danger"); }
    finally { setLoading(false); }
  }, [filtro, busqueda, notify]);

  useEffect(() => { const t = setTimeout(cargar, 250); return () => clearTimeout(t); }, [cargar]);

  // Cada venta en su grupo: por comprar · en compra · completadas · anuladas
  const delMes = (g) => !mesSel || String(g.venta ? g.venta.fecha : g.ordenes[0]?.fecha || "").startsWith(mesSel);
  const base = (periodos(ordenes, "todo", true, ventasSinOrden)[0]?.grupos || []).filter(delMes);
  const conteo = { "": 0, por_comprar: 0, en_compra: 0, completadas: 0, anuladas: 0 };
  for (const g of base) { const c = categoriaCompra(g); conteo[c] = (conteo[c] || 0) + 1; if (c !== "anuladas") conteo[""]++; }
  const lista = (() => {
    if (filtro === "porpagar") return periodos(ordenes, "todo", false).map((p) => ({ ...p, grupos: p.grupos.filter(delMes) }));
    const gs = base.filter((g) => {
      const c = categoriaCompra(g);
      return filtro === "" ? c !== "anuladas" : c === filtro;
    }).map((g) => (filtro === "anuladas" || !g.venta ? g : { ...g }));
    return gs.length ? [{ clave: "todo", titulo: "Todas", grupos: gs }] : [];
  })();

  const verDetalle = async (id) => {
    try { setDetalle(await api(`/ordenes-compra/${id}`)); } catch (e) { notify(e.message, "danger"); }
  };
  const refrescar = (id) => { cargar(); if (id) verDetalle(id); };

  // Permite abrir una orden desde otra vista (p.ej. el cuadro de compra de una venta); al cerrarla se vuelve allá
  const externa = useRef(null);
  useEffect(() => {
    if (abrirOrdenId) { externa.current = abrirOrdenId; verDetalle(abrirOrdenId); onAbierta?.(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abrirOrdenId]);

  const activas = ordenes.filter((o) => o.estado === "recibida");

  return (
    <>
      <PanelCompras recargar={ordenes} esAdmin={esAdmin} mes={mesSel} />

      <div className="toolbar">
        <div className="search-wrap">
          <span className="search-icon">⌕</span>
          <input className="search-input" placeholder="Buscar por N° de orden, proveedor, factura o N° de venta..." value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
          {busqueda && <button type="button" className="search-clear" title="Borrar búsqueda" onClick={() => setBusqueda("")}>✕</button>}
        </div>

        {puedeOperar && <button className="btn btn-ghost" onClick={() => setAgrupar(true)} title="Junta lo que falta comprar (o lo pedido) de varias ventas: imprimir, Excel y crear órdenes por proveedor">Agrupar compras</button>}
        {puedeOperar && <button className="btn btn-primary" onClick={() => setFacturaNueva(true)} title="Factura de un proveedor: se asocia a una compra pendiente o crea una nueva, y los precios pasan al catálogo">⇪ Subir factura de compra</button>}
        {puedeOperar && <button className="btn btn-ghost" onClick={() => setDocumento(true)} title="Cotización del proveedor: actualiza el historial de precios">⇪ Cotización proveedor</button>}
      </div>
      {!puedeOperar && <div className="mini" style={{ marginBottom: 10 }}>Vista de consulta: las compras las gestiona el departamento Operativo.</div>}
      {puedeOperar && proveedores.length === 0 && <div className="aviso">Para crear órdenes de compra primero registra al menos un proveedor en la pestaña Proveedores.</div>}

      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
        <select className="filter-select" style={{ maxWidth: 220 }} value={mesSel} onChange={(e) => setMesSel(e.target.value)} title="Ventas de un mes (por la fecha de la venta), para ir cerrando meses">
          <option value="">Todos los meses</option>
          {ultimosMeses().map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
        {mesSel && (() => { // Resumen del mes: qué quedó pendiente
          const vs = base.filter((g) => g.venta && g.venta.estado !== "anulada");
          return <span className="mini">{vs.length} venta(s) del mes · por comprar {conteo.por_comprar || 0} · en compra {conteo.en_compra || 0} · completadas {conteo.completadas || 0}
</span>; })()}
      </div>
      <div className="chips" style={{ marginBottom: 10 }}>
        {FILTROS_COMPRAS.filter(([v]) => v !== "porpagar" || esAdmin).map(([v, t, ayuda]) => (
          <button key={v || "todas"} className={`chip ${filtro === v ? "activo" : ""}`} title={ayuda} onClick={() => setFiltro(v)}>{t}{v !== "porpagar" && <span className="chip-n"> {conteo[v] ?? 0}</span>}</button>
        ))}
        {esAdmin && <RevisionCompras abrirCuadro={puedeOperar ? setCuadroDe : null} />}
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th colSpan={3}>Venta y cliente</th><th>Órdenes de compra</th><th>Compras (neto)</th><th>Estado de compras</th><th></th></tr></thead>
          <tbody>
            {loading ? <tr className="empty-row"><td colSpan={7}><span className="spinner"></span>Cargando...</td></tr>
              : lista.length === 0 ? <tr className="empty-row"><td colSpan={7}>// no hay ventas en «{(FILTROS_COMPRAS.find(([v]) => v === filtro) || [])[1]}»</td></tr>
              : lista.map((p, i) => {
                const buscando = !!busqueda.trim();
                const abierto = buscando || periodo === "todo" || (i === 0) !== abiertos.has(p.clave);
                const total = p.grupos.reduce((s, g) => s + g.ordenes.filter((o) => o.estado !== "anulada").reduce((a, o) => a + Number(o.total), 0), 0);
                return (
                  <PeriodoCompras key={p.clave} p={p} total={total} abierto={abierto} conTitulo={periodo !== "todo"}
                    onToggle={() => alternar(abiertos, setAbiertos, p.clave)}>
                    {abierto && p.grupos.map((g) => (
                      <GrupoCompras key={g.clave} g={g} verDetalle={verDetalle} esAdmin={esAdmin} revisarCostos={setCostosDe} abrirCuadro={puedeOperar ? setCuadroDe : null} abierto={buscando || ventasAbiertas.has(`${p.clave}|${g.clave}`)}
                        onToggle={() => alternar(ventasAbiertas, setVentasAbiertas, `${p.clave}|${g.clave}`)} />
                    ))}
                  </PeriodoCompras>
                );
              })}
          </tbody>
        </table>
      </div>

      {costosDe && <RevisarCostoCotizado cotizacionId={costosDe} notify={notify} onClose={(cambio) => { setCostosDe(null); if (cambio) cargar(); }} />}
      {cuadroDe && <CuadroCompra ventaId={cuadroDe} esAdmin={esAdmin} notify={notify} irACompra={(id) => { setCuadroDe(null); verDetalle(id); }} onClose={() => { setCuadroDe(null); cargar(); }} />}
      {agrupar && <AgruparCompras notify={notify} onClose={() => setAgrupar(false)} onCreadas={() => cargar()} />}
      {facturaNueva && <FacturaCompra notify={notify} proveedores={proveedores} onClose={() => setFacturaNueva(false)} onListo={(o) => { onPreciosCambio?.(); refrescar(o?.id); }} />}
      {documento && <DocumentoProveedor notify={notify} proveedores={proveedores} esGerencia={esAdmin} onClose={() => { setDocumento(false); onPreciosCambio?.(); }} />}
      {editando && (
        <FormOrden orden={editando === "nueva" ? null : editando} proveedores={proveedores} notify={notify}
          onClose={() => setEditando(null)}
          onGuardada={(o) => { setEditando(null); refrescar(o.id); }} />
      )}
      {detalle && (
        <DetalleOrden orden={detalle} esAdmin={esAdmin} puedeOperar={puedeOperar} notify={notify} onClose={() => { const id = detalle.id; setDetalle(null); if (externa.current === id) { externa.current = null; onVolver?.(); } }}
          onEditar={() => { setEditando(detalle); setDetalle(null); }}
          onCambio={(precios) => { refrescar(detalle.id); if (precios) onPreciosCambio?.(); }}
          onEliminada={() => { setDetalle(null); cargar(); }} />
      )}
    </>
  );
}

// Filtros de Compras: por en qué va cada venta
const FILTROS_COMPRAS = [
  ["", "Todas", "Todas las ventas activas (sin las anuladas)"],
  ["por_comprar", "Por comprar", "Sin órdenes, o con productos que aún no tienen compra"],
  ["en_compra", "En compra", "Órdenes hechas, esperando que lleguen"],
  ["completadas", "Completadas", "Todo comprado y recibido (listas, despachadas o entregadas)"],
  ["anuladas", "Anuladas", "Ventas anuladas o con todas sus compras anuladas"],
  ["porpagar", "Sin pagar al proveedor", "Compras recibidas que falta pagar"],
];
function categoriaCompra(g) {
  const vivas = g.ordenes.filter((o) => o.estado !== "anulada");
  if (g.venta?.estado === "anulada" || (g.ordenes.length > 0 && !vivas.length)) return "anuladas";
  if (!g.venta) return vivas.some((o) => o.estado !== "recibida") ? "en_compra" : "completadas";
  const est = estadoCompras(g.venta, { ordenes: vivas.length, recibidas: vivas.filter((o) => o.estado === "recibida").length, material_completo: g.venta.material_completo });
  if (est.clase === "warn") return "por_comprar";
  if (["lista", "despachada", "entregada"].includes(g.venta.etapa) || est.clase === "ok-claro") return "completadas";
  return "en_compra";
}

// Recuadros de arriba: ventas por etapa (sin montos) · costo de materiales realizado vs proyectado · cómo se pagaron las compras del mes
function PanelCompras({ recargar, esAdmin, mes }) {
  const [d, setD] = useState(null);
  useEffect(() => { api(`/ordenes-compra/panel${mes ? `?mes=${mes}` : ""}`).then(setD).catch(() => {}); }, [recargar, mes]);
  const nombreMes = mes ? (ultimosMeses().find(([v]) => v === mes) || [])[1] : null;
  if (!d) return <div className="stats"><div className="stat-card"><span className="spinner"></span></div></div>;
  const v = d.ventas, c = d.costo, p = d.pago;
  const fila = (t, n, color) => <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><span>{t}</span><strong style={{ color }}>{n}</strong></div>;
  const pct = c && c.proyectado ? Math.round((c.realizado / c.proyectado) * 100) : 0;
  return (
    <div className="stats panel-compras">
      <div className="stat-card"><div className="stat-label">Ventas · {v.total} {nombreMes ? `de ${nombreMes}` : "activas"}</div>
        <div className="mini" style={{ marginTop: 6 }}>
          {fila("📝 Por aceptar", v.registrada, "var(--warn)")}
          {fila("🛒 En compra", v.aceptada, "var(--accent)")}
          {fila("✓ Material listo", v.lista)}
          {fila("🚚 Despachadas", v.despachada)}
          {fila("✓ Entregadas", v.entregada, "var(--success)")}
        </div></div>
      {esAdmin && c && <div className="stat-card"><div className="stat-label">Costo de materiales · {c.ventas} ventas {c.todas ? `de ${nombreMes}` : "en curso"}</div>
        <div className="mini" style={{ marginTop: 6 }}>
          {fila("Comprado (realizado)", fmt(c.realizado))}
          {fila("Proyectado (cuadros)", fmt(c.proyectado))}
          <div className="barra-avance" title={`${pct}% de lo proyectado ya está comprado`}><div style={{ width: `${Math.min(100, pct)}%` }} /></div>
          {c.sin_precio > 0 ? <div style={{ color: "var(--warn)", marginTop: 4 }}>⚠ {c.sin_precio} producto(s) sin precio: el proyectado queda corto</div> : <div style={{ marginTop: 4 }}>neto, sin IVA</div>}
        </div></div>}
      {esAdmin && p && <div className="stat-card"><div className="stat-label">Forma de pago de compras · {nombreMes || "este mes"}</div>
        <div className="mini" style={{ marginTop: 6 }}>
          {fila("💳 Crédito empresa", fmt(p.credito_empresa))}
          {fila("💵 Contado", fmt(p.contado))}
          {fila("📅 Crédito proveedor", fmt(p.credito_proveedor))}
          {fila("📦 Para inventario", fmt(p.inventario))}
          <div style={{ marginTop: 4 }}>total {fmt(p.total)} con IVA · no incluye gastos</div>
        </div></div>}
    </div>
  );
}

const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const dia = (f) => { const d = new Date(String(f || "").slice(0, 10) + "T12:00:00"); return isNaN(d) ? new Date() : d; };
function clavePeriodo(f, modo) {
  const d = dia(f);
  if (modo === "todo") return { clave: "todo", titulo: "Todas" };
  if (modo === "mes") return { clave: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, titulo: `${MESES[d.getMonth()]} ${d.getFullYear()}` };
  const lunes = new Date(d); lunes.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const domingo = new Date(lunes); domingo.setDate(lunes.getDate() + 6);
  const corto = (x) => `${x.getDate()} ${MESES[x.getMonth()].slice(0, 3).toLowerCase()}`;
  return { clave: lunes.toISOString().slice(0, 10), titulo: `Semana del ${corto(lunes)} al ${corto(domingo)} ${domingo.getFullYear()}` };
}

// Cada venta va en el período de su compra más reciente (así no se repite); las compras sueltas, por su propia fecha
// conAnuladas=false: no se muestran las ventas anuladas ni las que tienen todas sus órdenes anuladas (se ven con el filtro «Anuladas»)
function periodos(ordenes, modo, conAnuladas = false, ventasSinOrden = []) {
  const mapa = new Map();
  const poner = (per, g) => { if (!mapa.has(per.clave)) mapa.set(per.clave, { ...per, grupos: [] }); mapa.get(per.clave).grupos.push(g); };
  for (const v of ventasSinOrden) poner(clavePeriodo(v.fecha, modo), { clave: `v${v.id}`, venta: v, ordenes: [] });
  for (const g0 of grupos(ordenes)) {
    const g = conAnuladas || g0.venta ? g0 : { ...g0, ordenes: g0.ordenes.filter((o) => o.estado !== "anulada") };
    if (!conAnuladas && (g.venta?.estado === "anulada" || !g.ordenes.some((o) => o.estado !== "anulada"))) continue;
    if (!g.ordenes.length) continue;
    if (g.venta) {
      // La venta queda en el período de su fecha (no se mueve al llegar compras nuevas)
      poner(clavePeriodo(g.venta.fecha || g.ordenes[0]?.fecha, modo), g);
    } else {
      const porPer = new Map();
      for (const o of g.ordenes) { const per = clavePeriodo(o.fecha, modo); if (!porPer.has(per.clave)) porPer.set(per.clave, { per, ordenes: [] }); porPer.get(per.clave).ordenes.push(o); }
      for (const { per, ordenes: os } of porPer.values()) poner(per, { clave: g.clave, venta: null, ordenes: os });
    }
  }
  const lista = [...mapa.values()].sort((a, b) => (a.clave < b.clave ? 1 : -1));
  // Orden por N° de venta (la más nueva arriba); compras sin venta al final; órdenes por N° de compra
  const nro = (g) => Number(String(g.venta?.numero || "").replace(/\D/g, "")) || 0;
  for (const p of lista) {
    p.grupos.sort((a, b) => (!a.venta) - (!b.venta) || nro(b) - nro(a));
    for (const g of p.grupos) g.ordenes.sort((a, b) => String(a.numero || "").localeCompare(String(b.numero || ""), "es", { numeric: true }));
  }
  return lista;
}

function PeriodoCompras({ p, total, abierto, conTitulo, onToggle, children }) {
  if (!conTitulo) return <>{children}</>;
  const ventas = p.grupos.filter((g) => g.venta).length;
  const sueltas = p.grupos.find((g) => !g.venta)?.ordenes.length || 0;
  return (
    <>
      <tr className="fila-periodo" onClick={onToggle} style={{ cursor: "pointer" }}>
        <td colSpan={4}><strong>{abierto ? "▾" : "▸"} {p.titulo}</strong> <span className="mini">· {ventas} venta(s){sueltas ? ` · ${sueltas} compra(s) suelta(s)` : ""}</span></td>
        <td className="price-cell"><strong>{fmt(total)}</strong></td>
        <td colSpan={2}></td>
      </tr>
      {children}
    </>
  );
}

// Agrupa las órdenes por la venta para la que se compró (una OC del cliente = una venta); las demás van en "Compras sueltas"
function grupos(ordenes) {
  const mapa = new Map();
  for (const o of ordenes) {
    const clave = o.venta ? `v${o.venta.id}` : o.destino === "inventario" ? "inventario" : "sueltas";
    if (!mapa.has(clave)) mapa.set(clave, { clave, venta: o.venta, ordenes: [] });
    mapa.get(clave).ordenes.push(o);
  }
  const lista = [...mapa.values()];
  // La venta con la orden más nueva primero; las sueltas al final
  lista.sort((a, b) => (a.clave === "sueltas") - (b.clave === "sueltas") || Math.max(...b.ordenes.map((o) => o.id)) - Math.max(...a.ordenes.map((o) => o.id)));
  return lista;
}

// Gerencia: lo comprado (neto) contra el costo cotizado y la venta, para ver si se mantiene el margen
// Detalle de costos de la venta (gerencia). Primero lo estimado (avisado como tal); al final, lo REAL: precios concretados con proveedores
function MargenCompra({ venta, vivas, revisar, terminado }) {
  const neto = Number(venta.subtotal) || 0;
  if (!neto) return null;
  const recibido = vivas.filter((o) => o.estado === "recibida").reduce((s, o) => s + Number(o.subtotal || 0), 0);
  const pedido = vivas.filter((o) => o.estado !== "recibida").reduce((s, o) => s + Number(o.subtotal || 0), 0);
  const gastos = Number(venta.gastos_neto) || 0;
  const cotizado = Number(venta.costo_cotizado) || 0, proyectado = Number(venta.costo_proyectado) || 0;
  const sinPrecio = Number(venta.cotizado_sin_precio) || 0;
  const util = neto - recibido - gastos, m = Math.round((util / neto) * 1000) / 10;
  const pct = (x) => (x ? Math.round(((neto - x) / neto) * 1000) / 10 : null);
  const link = revisar && <button className="link mini" style={{ marginLeft: 8 }} onClick={(e) => { e.stopPropagation(); revisar(); }}>ver costos cotizados</button>;
  return (
    <tr className="fila-grupo-margen">
      <td colSpan={7} className="mini" style={{ paddingTop: 0 }}>
        <div style={{ color: "var(--text3)" }}>
          ≈ <strong>Precios estimativos</strong> (antes de comprar): cotizado {cotizado > neto ? <span style={{ color: "var(--danger)" }}>{fmt(cotizado)} ⚠ mayor que la venta, revisar</span>
            : sinPrecio ? <span>{fmt(cotizado)} · <em>incompleto: {sinPrecio} línea(s) sin precio al cotizar</em></span> : <>{fmt(cotizado)} (margen {pct(cotizado)}%)</>}
          {" · "}proyectado en el cuadro {fmt(proyectado)}{proyectado ? ` (margen ${pct(proyectado)}%)` : ""}{link}
        </div>
        <div style={{ marginTop: 4, padding: "6px 10px", borderRadius: 6, background: terminado ? "rgba(46,125,50,.10)" : "rgba(214,158,46,.10)" }}>
          <strong>{terminado ? "✓ Resumen real" : "Resumen real hasta ahora"}</strong> (precios concretados con proveedores):
          {" "}venta neta <strong>{fmt(neto)}</strong> − compras <strong>{fmt(recibido)}</strong>{gastos ? <> − gastos <strong>{fmt(gastos)}</strong></> : ""}
          {" "}= utilidad <strong style={{ color: m < 15 ? "var(--danger)" : "var(--success)" }}>{fmt(util)} ({m}%)</strong>
          {!terminado && <span style={{ color: "var(--warn)" }}> · faltan compras{pedido ? ` (pedido ${fmt(pedido)} aún sin recibir)` : ""}: la utilidad final será menor</span>}
        </div>
      </td>
    </tr>
  );
}

// Gerencia: costo de cada línea de la cotización, para encontrar y corregir la que quedó mal (solo el costo interno)
function RevisarCostoCotizado({ cotizacionId, notify, onClose }) {
  const [d, setD] = useState(null);
  const [nuevos, setNuevos] = useState({});
  const [motivo, setMotivo] = useState("");
  const [guardando, setGuardando] = useState(false);
  useEffect(() => { api(`/cotizaciones/${cotizacionId}/costos`).then(setD).catch((e) => { notify(e.message, "danger"); onClose(false); }); }, [cotizacionId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <Modal titulo="// Costos cotizados" onClose={() => onClose(false)}><Cargando /></Modal>;
  const lineas = [...d.lineas].sort((a, b) => b.sospechosa - a.sospechosa || b.total_costo - a.total_costo);
  const costoDe = (l) => (nuevos[l.k] !== undefined && nuevos[l.k] !== "" ? Number(nuevos[l.k]) : l.costo);
  const total = d.lineas.reduce((s, l) => s + costoDe(l) * l.cantidad, 0);
  const cambios = d.lineas.filter((l) => nuevos[l.k] !== undefined && nuevos[l.k] !== "" && Number(nuevos[l.k]) !== l.costo).map((l) => ({ k: l.k, costo: Number(nuevos[l.k]) }));
  const guardar = async () => {
    setGuardando(true);
    try { await api(`/cotizaciones/${cotizacionId}/costos`, { method: "PUT", body: { cambios, motivo } }); notify(`✓ Costo cotizado corregido (${cambios.length} línea(s))`); onClose(true); }
    catch (e) { notify(e.message, "danger"); } finally { setGuardando(false); }
  };
  const sosp = d.lineas.filter((l) => l.sospechosa).length;
  return (
    <Modal titulo={`// Costos cotizados · ${d.empresa === "tactics" ? "Tactics" : "Kenott"} N${d.numero} · ${d.cliente || ""}`} onClose={() => onClose(false)} ancho={1050}
      footer={<>
        <span className="mini" style={{ marginRight: "auto" }}>Costo cotizado: {fmt(d.costo_total)} → <strong>{fmt(total)}</strong> · venta neta {fmt(d.subtotal)} · margen {d.subtotal ? Math.round(((d.subtotal - total) / d.subtotal) * 1000) / 10 : 0}%</span>
        <button className="btn btn-ghost" onClick={() => onClose(false)}>Cerrar</button>
        <button className="btn btn-primary" disabled={!cambios.length || !motivo.trim() || guardando} onClick={guardar}>{guardando ? "Guardando..." : `Guardar ${cambios.length || ""} corrección(es)`}</button>
      </>}>
      <div className="mini" style={{ marginBottom: 8 }}>
        Solo cambia el <strong>costo interno</strong> con que se cotizó (para comparar con lo comprado). No cambia precios, totales ni el documento enviado al cliente.
        {sosp > 0 ? <span style={{ color: "var(--danger)", fontWeight: 600 }}> ⚠ {sosp} línea(s) con costo mayor que su precio de venta: van primero.</span> : " Ordenadas por costo total, de mayor a menor."}
      </div>
      <div className="table-wrap">
        <table className="table table-compacta">
          <thead><tr><th className="col-desc">Producto cotizado</th><th>Cant.</th><th>Precio venta</th><th>Costo unit.</th><th>Costo total</th><th>Venta total</th></tr></thead>
          <tbody>
            {lineas.map((l) => (
              <tr key={l.k} className={l.sospechosa ? "fila-alerta" : ""}>
                <td>{l.descripcion}{l.nombre && l.nombre !== l.descripcion && <div className="mini">{l.nombre}</div>}
                  {l.sospechosa && <div className="mini" style={{ color: "var(--danger)" }}>⚠ el costo es mayor que el precio de venta: revisa unidad o un cero de más</div>}
                  {l.corregido && <div className="mini">corregido el {l.corregido.fecha} (antes {fmt(l.corregido.antes)}): {l.corregido.motivo}</div>}</td>
                <td className="mini">{l.cantidad} {l.unidad}</td>
                <td className="price-cell">{fmt(l.precio)}</td>
                <td><input className="qty-input" style={{ width: 100 }} type="number" value={nuevos[l.k] ?? l.costo} onChange={(e) => setNuevos({ ...nuevos, [l.k]: e.target.value })} /></td>
                <td className="price-cell compra">{fmt(Math.round(costoDe(l) * l.cantidad))}</td>
                <td className="price-cell">{fmt(l.total_venta)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="field" style={{ marginTop: 8 }}><label>Motivo de la corrección</label>
        <input value={motivo} placeholder="Ej: costo del piso estaba por caja, no por m²" onChange={(e) => setMotivo(e.target.value)} /></div>
    </Modal>
  );
}

function GrupoCompras({ g, verDetalle, esAdmin, abierto, onToggle, abrirCuadro, revisarCostos }) {
  const [verAnuladas, setVerAnuladas] = useState(false);
  const vivas = g.ordenes.filter((o) => o.estado !== "anulada");
  const anuladas = g.ordenes.length - vivas.length;
  const total = vivas.reduce((s, o) => s + Number(o.total), 0);
  const recibidas = vivas.filter((o) => o.estado === "recibida").length;
  const saldo = vivas.filter((o) => o.estado === "recibida").reduce((s, o) => s + Number(o.total) - Number(o.monto_pagado), 0);
  // Venta anulada, o todas sus órdenes anuladas: la fila se ve en gris
  const dadaDeBaja = g.venta?.estado === "anulada" || (g.ordenes.length > 0 && vivas.length === 0);
  const est = g.venta ? estadoCompras(g.venta, { ordenes: vivas.length, recibidas, material_completo: g.venta.material_completo }) : null;
  const sub = g.venta ? [g.venta.orden_compra_cliente && `OC cliente ${g.venta.orden_compra_cliente}`, g.venta.id_solicitud && `ID ${g.venta.id_solicitud}`, g.venta.empresa === "tactics" ? "Tactics" : "Kenott"].filter(Boolean).join(" · ") : "";
  const accion = est && abrirCuadro && g.venta.estado !== "anulada" && est.accion !== "Ver"; // hay algo que hacer: botón destacado
  const puedeCuadro = est && abrirCuadro && g.venta.estado !== "anulada";
  return (
    <>
      <tr className="fila-separador"><td colSpan={7}></td></tr>
      <tr className={`fila-grupo${dadaDeBaja ? " grupo-baja" : ""}`} onClick={onToggle} style={{ cursor: "pointer" }}>
        <td colSpan={3} className="td-titulo">
          {g.venta ? <>
            <div className="venta-titulo">{abierto ? "▾" : "▸"} <span className={g.venta.estado === "anulada" ? "tachado" : ""}>{g.venta.numero} · {g.venta.cliente_nombre || "Sin cliente"}</span></div>
            <div className="venta-sub">{sub}</div>
          </> : <div className="venta-titulo">{abierto ? "▾" : "▸"} {g.clave === "inventario" ? "📦 Compras para el inventario (bodega de materiales)" : "Compras sin venta"}</div>}
        </td>
        <td className="mini">{vivas.length} activa{vivas.length === 1 ? "" : "s"}{anuladas ? <span style={{ color: "var(--text3)" }}> · {anuladas} anulada{anuladas === 1 ? "" : "s"}</span> : ""}</td>
        <td className="price-cell" title="Compras netas (sin IVA); el IVA es crédito de la empresa">{fmt(vivas.reduce((a, o) => a + Number(o.subtotal || 0), 0))} <span className="mini">neto</span>
          <div className="mini" style={{ color: "var(--text3)" }}>+ IVA {fmt(vivas.reduce((a, o) => a + Number(o.iva || 0), 0))}</div>
          {esAdmin && g.venta && g.venta.estado !== "anulada" && Number(g.venta.subtotal) > 0 && (() => {
            const terminado = categoriaCompra(g) === "completadas";
            const real = vivas.filter((o) => o.estado === "recibida").reduce((a, o) => a + Number(o.subtotal || 0), 0) + Number(g.venta.gastos_neto || 0);
            const venta = Number(g.venta.subtotal), util = venta - real, m = Math.round((util / venta) * 1000) / 10;
            return terminado
              ? <div className="mini" style={{ color: m < 15 ? "var(--danger)" : "var(--success)", fontWeight: 600 }} title="Real: venta neta − compras recibidas − gastos de la venta">✓ utilidad real {fmt(util)} ({m}%)</div>
              : <div className="mini" style={{ color: "var(--warn)" }} title="Aún faltan compras: el costo final se conoce al registrar las facturas">≈ estimado · proyectado {fmt(g.venta.costo_proyectado || 0)}</div>;
          })()}
          {esAdmin && saldo > 0 ? <div className="mini">por pagar {fmt(saldo)}</div> : null}</td>
        <td>{est && <span className={`estado-compras ec-${est.clase}`}>{est.texto}{est.avance != null && <span className="ec-barra"><span style={{ width: `${Math.round(est.avance * 100)}%` }} /></span>}</span>}</td>
        <td><div style={{ display: "flex", gap: 4, flexWrap: "nowrap", justifyContent: "flex-end" }}>
          {puedeCuadro && <button className="btn btn-sm btn-gestionar" title={accion ? est.accion : "Abrir el cuadro de compra"} onClick={(e) => { e.stopPropagation(); abrirCuadro(g.venta.id); }}>Gestionar</button>}
          <button className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); onToggle(); }}>{abierto ? "Cerrar" : "Ver detalle"}</button>
        </div></td>
      </tr>
      {abierto && g.venta && <tr className="fila-resumen"><td colSpan={7}>
        <div className="resumen-compras">
          <span><b>{vivas.length}</b> órdenes activas</span><span><b>{recibidas}</b> recibidas</span><span><b>{vivas.length - recibidas}</b> por recibir</span>
          {anuladas > 0 && <span style={{ color: "var(--text3)" }}><b>{anuladas}</b> anuladas</span>}
          <span>Compras <b>{fmt(vivas.reduce((a, o) => a + Number(o.subtotal || 0), 0))}</b> neto + IVA {fmt(vivas.reduce((a, o) => a + Number(o.iva || 0), 0))} = {fmt(total)}</span>
        </div>
      </td></tr>}
      {abierto && esAdmin && g.venta && vivas.length > 0 && <MargenCompra venta={g.venta} vivas={vivas} terminado={categoriaCompra(g) === "completadas"} revisar={g.venta.cotizacion_id ? () => revisarCostos(g.venta.cotizacion_id) : null} />}
      {abierto && g.ordenes.length > 0 && <tr className="sub-encabezado"><td style={{ paddingLeft: 28 }}>N° compra</td><td>Fecha</td><td>Proveedor</td><td>N° factura proveedor</td><td>Total (con IVA)</td><td>Estado</td><td></td></tr>}
      {abierto && vivas.map((o) => <FilaOrden key={o.id} o={o} verDetalle={verDetalle} sangria />)}
      {abierto && anuladas > 0 && <tr><td colSpan={7} className="mini" style={{ paddingLeft: 28 }}><button className="link mini" onClick={() => setVerAnuladas(!verAnuladas)}>{verAnuladas ? "▾" : "▸"} {anuladas} anulada{anuladas === 1 ? "" : "s"} {verAnuladas ? "· ocultar" : "· ver"}</button></td></tr>}
      {abierto && verAnuladas && g.ordenes.filter((o) => o.estado === "anulada").map((o) => <FilaOrden key={o.id} o={o} verDetalle={verDetalle} sangria />)}
    </>
  );
}

function FilaOrden({ o, verDetalle, sangria }) {
  return (
    <tr className={o.estado === "anulada" ? "fila-anulada" : ""}>
      <td className="id-cell" style={sangria ? { paddingLeft: 28 } : undefined}>{sangria ? "└ " : ""}{o.numero}</td>
      <td className="mini">{fecha(o.fecha)}</td>
      <td>{o.proveedor_nombre}</td>
      <td className="mini">{o.documento || "—"}</td>
      <td className="price-cell">{fmt(o.total)}</td>
      <td><Estado valor={o.estado} /></td>
      <td><div className="actions"><button className="btn btn-ghost btn-sm" onClick={() => verDetalle(o.id)}>Ver</button></div></td>
    </tr>
  );
}

// Elegir la venta para la que se compra (ventas no anuladas, las más nuevas primero)
function SelectorVenta({ valor, onChange, disabled, etiquetaActual }) {
  const [ventas, setVentas] = useState(null);
  useEffect(() => { api("/ventas?ligero=1").then((vs) => setVentas(vs.filter((v) => v.estado !== "anulada"))).catch(() => setVentas([])); }, []);
  // Mientras carga (o si la venta no está en la lista) se muestra la venta real, nunca "Sin venta" por error
  const falta = valor && !(ventas || []).some((v) => v.id === Number(valor));
  return (
    <select value={valor || ""} disabled={disabled || !ventas} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      {falta && <option value={valor}>{etiquetaActual || `Venta asignada${ventas ? "" : " (cargando…)"}`}</option>}
      <option value="">— Sin venta (compra suelta) —</option>
      {(ventas || []).map((v) => <option key={v.id} value={v.id}>{v.numero} · {v.cliente_nombre || "Sin cliente"}{v.orden_compra_cliente ? ` · OC ${v.orden_compra_cliente}` : ""}{v.id_solicitud ? ` · ID ${v.id_solicitud}` : ""}</option>)}
    </select>
  );
}

function FormOrden({ orden, proveedores, notify, onClose, onGuardada }) {
  const productos = useProductos();
  const [items, setItems] = useState(() => orden?.items || []);
  const [form, setForm] = useState({
    proveedor_id: orden?.proveedor_id || proveedores[0]?.id || "",
    documento: orden?.documento || "",
    fecha_vencimiento: orden?.fecha_vencimiento || "",
    notas: orden?.notas || "",
    venta_id: orden?.venta_id || null,
    empresa: orden?.empresa || "",
  });
  const [guardando, setGuardando] = useState(false);

  const guardar = async () => {
    setGuardando(true);
    try {
      const body = {
        ...form,
        proveedor_id: Number(form.proveedor_id),
        items: items.map((i) => ({ producto_id: i.producto_id, cantidad: Number(i.cantidad), precio: Number(i.precio) })),
      };
      const o = orden
        ? await api(`/ordenes-compra/${orden.id}`, { method: "PUT", body })
        : await api("/ordenes-compra", { method: "POST", body });
      notify(`✓ Orden ${o.numero} guardada`);
      onGuardada(o);
    } catch (e) { notify(e.message, "danger"); }
    finally { setGuardando(false); }
  };

  return (
    <Modal titulo={orden ? `// Editar ${orden.numero}` : "// Nueva orden de compra"} onClose={onClose} ancho={720}
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={guardando || items.length === 0 || !form.proveedor_id} onClick={guardar}>
          {guardando ? "Guardando..." : "Guardar borrador"}
        </button>
      </>}>
      <div className="fields-row">
        <div className="field">
          <label>Proveedor</label>
          <select value={form.proveedor_id} onChange={(e) => setForm({ ...form, proveedor_id: e.target.value })}>
            {proveedores.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </select>
        </div>
        <div className="field">
          <label>N° factura proveedor (opcional)</label>
          <input value={form.documento} onChange={(e) => setForm({ ...form, documento: e.target.value })} placeholder="Ej: 88123" />
        </div>
      </div>
      <div className="fields-row">
        {!orden && (
          <div className="field">
            <label>Para la venta (opcional)</label>
            <SelectorVenta valor={form.venta_id} onChange={(venta_id) => setForm({ ...form, venta_id })} />
          </div>
        )}
        <div className="field campo-clave">
          <label>★ Empresa que compra</label>
          <select value={form.empresa} onChange={(e) => setForm({ ...form, empresa: e.target.value })}>
            <option value="">{form.venta_id ? "La de la venta" : "— Elegir —"}</option>
            <option value="kenott">Kenott</option>
            <option value="tactics">Tactics</option>
          </select>
          <div className="mini">Debe ser la empresa a nombre de quien vendrá la factura: su IVA se descuenta ahí.</div>
        </div>
      </div>
      <ItemsEditor items={items} setItems={setItems} productos={productos} precioDe={(p) => p.precio_compra} etiquetaPrecio="Costo neto" />
      <div className="fields-row">
        <div className="field">
          <label>Vencimiento del pago</label>
          <input type="date" value={form.fecha_vencimiento} onChange={(e) => setForm({ ...form, fecha_vencimiento: e.target.value })} />
        </div>
        <div className="field">
          <label>Notas</label>
          <input value={form.notas} onChange={(e) => setForm({ ...form, notas: e.target.value })} />
        </div>
      </div>
      <div className="mini">La orden queda como borrador hasta que la marques como <strong>recibida</strong>.</div>
    </Modal>
  );
}

// Repartir una compra ya registrada entre varias ventas (si se subió en el lugar equivocado o cubre varias ventas)
function RepartirCompra({ orden, notify, onClose, onListo }) {
  const [items, setItems] = useState(null);
  const [guardando, setGuardando] = useState(false);
  useEffect(() => {
    api(`/ordenes-compra/${orden.id}/repartir`).then((d) => setItems(d.items.map((i) => ({ ...i, producto: { id: i.producto_id }, reparto_de: i.producto_id }))))
      .catch((e) => { notify(e.message, "danger"); onClose(); });
  }, [orden.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const guardar = async () => {
    setGuardando(true);
    try {
      const r = await api(`/ordenes-compra/${orden.id}/repartir`, { method: "POST", body: { items: items.map((i) => ({ indice: i.indice, reparto: repartoParaEnviar(i) })) } });
      notify(r.partes.length > 1 ? `✓ Repartida: ${r.partes.map((p) => p.numero).join(" + ")}` : "Sin cambios: todo quedó en la misma venta");
      onListo();
    } catch (e) { notify(e.message, "danger"); setGuardando(false); }
  };
  return (
    <Modal titulo={`// Repartir ${orden.numero} entre ventas`} onClose={onClose} ancho={820}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancelar</button><button className="btn btn-primary" disabled={!items || guardando} onClick={guardar}>{guardando ? "Guardando..." : "Repartir"}</button></>}>
      {!items ? <Cargando /> : <>
        <div className="mini" style={{ marginBottom: 8 }}>Indica cuánto de cada producto va a cada venta. Se crea una compra por venta con el mismo documento ({orden.documento || "sin N°"}); el IVA se reparte en proporción y en Por pagar sigue siendo una sola factura.</div>
        <table className="table table-compacta"><tbody>
          {items.map((i) => (
            <tr key={i.indice}><td>{i.descripcion_cliente || i.nombre}<div className="mini">{Math.round(Number(i.cantidad) * 1000) / 1000} {i.unidad} · {fmt(i.precio)} c/u</div>
              <RepartoLinea l={i} onChange={(r) => setItems((xs) => xs.map((x) => (x.indice === i.indice ? { ...x, reparto: r } : x)))} /></td></tr>
          ))}
        </tbody></table>
      </>}
    </Modal>
  );
}

export function DetalleOrden({ orden, esAdmin, puedeOperar, notify, onClose, onEditar, onCambio, onEliminada, abrirCuadro }) {
  const [linea, setLinea] = useState(null);
  const [subir, setSubir] = useState(false);
  const [repartirAbierto, setRepartirAbierto] = useState(false);
  const [registrarPrecios, setRegistrarPrecios] = useState(true);
  const [factura, setFactura] = useState(orden.documento || "");
  const [fact, setFact] = useState({ fecha_factura: orden.fecha_factura || "", fecha_vencimiento: orden.fecha_vencimiento || "", empresa: orden.empresa || "", tipo_pago: orden.tipo_pago || "credito_empresa" });
  const guardarFactura = () => accion(
    () => api(`/ordenes-compra/${orden.id}/factura`, { method: "PUT", body: { documento: factura, fecha_factura: fact.fecha_factura || undefined, fecha_vencimiento: fact.fecha_vencimiento || undefined, empresa: fact.empresa || null, tipo_pago: fact.tipo_pago } }),
    factura ? "✓ Factura del proveedor guardada" : "✓ Guardado"
  );

  const accion = async (fn, ok, precios = false) => {
    try { await fn(); notify(ok); onCambio(precios); } catch (e) { notify(e.message, "danger"); }
  };
  const recibir = () => accion(
    () => api(`/ordenes-compra/${orden.id}/recibir`, { method: "POST", body: { registrar_precios: registrarPrecios, documento: factura || undefined } }),
    registrarPrecios ? "✓ Compra recibida — precios registrados" : "✓ Compra recibida", registrarPrecios
  );
  const anular = async () => {
    if (await confirmar(`¿Anular la orden ${orden.numero}?`, { titulo: "Anular orden de compra", boton: "Anular", peligro: true })) accion(() => api(`/ordenes-compra/${orden.id}/anular`, { method: "POST" }), "Orden anulada");
  };
  const eliminar = async () => {
    if (!(await confirmar(`¿Descartar el borrador ${orden.numero}? Se elimina y sus productos vuelven a "por comprar".`, { titulo: "Descartar orden", boton: "Descartar", peligro: true }))) return;
    try { await api(`/ordenes-compra/${orden.id}`, { method: "DELETE" }); notify("Borrador descartado", "danger"); onEliminada(); }
    catch (e) { notify(e.message, "danger"); }
  };

  const imprimir = () => imprimirHTML(nombreArchivo("Orden de compra", orden.numero, orden.proveedor_nombre, orden.venta?.numero || orden.venta_numero, orden.venta?.cliente_nombre || orden.venta_cliente), cuerpoOrden(orden));
  // Un solo botón: un borrador se descarta (gerencia lo elimina; si no, queda anulado); una compra enviada o recibida se anula
  const quitar = () => (orden.estado === "borrador" && esAdmin ? eliminar() : orden.estado !== "borrador" && !esAdmin
    ? solicitarGerencia({ accion: "anular_compra", texto: `Anular la compra ${orden.numero} (${orden.proveedor_nombre}).`, orden_id: orden.id, notify, onHecho: () => onCambio?.(false) })
    : anular());

  return (
    <Modal titulo={`// Compra ${orden.numero}`} onClose={onClose} ancho={960}
      footer={<>
        <button className="btn btn-ghost" onClick={imprimir}>🖨 Imprimir</button>
        {orden.estado === "borrador" && puedeOperar && <button className="btn btn-ghost" onClick={onEditar}>Editar</button>}
        {orden.estado === "recibida" && puedeOperar && !(Number(orden.monto_pagado) > 0) && <button className="btn btn-ghost" title="Si esta compra cubre productos de varias ventas, o se cargó a la venta equivocada" onClick={() => setRepartirAbierto(true)}>Repartir entre ventas</button>}
        {puedeOperar && orden.estado !== "anulada" && <button className="btn btn-ghost" style={{ color: "var(--danger)" }} onClick={quitar}>{orden.estado === "borrador" ? "Descartar" : esAdmin ? "Anular" : "Solicitar anulación"}</button>}
        {orden.estado === "borrador" && puedeOperar && <button className="btn btn-success" onClick={recibir}>✓ Marcar recibida</button>}
        {orden.estado !== "anulada" && puedeOperar && !(orden.documentos || []).length && !(orden.estado === "recibida" && orden.documento) && <button className="btn btn-primary" title={orden.estado === "recibida" ? "Recibida sin factura: sube la factura para dejar los precios reales" : "Registrar la factura del proveedor"} onClick={() => setSubir(true)}>⇪ Subir factura</button>}
        {orden.estado === "recibida" && puedeOperar && <DeshacerRegistro orden_id={orden.id} esGerencia={esAdmin} notify={notify} onHecho={() => { onCambio?.(); if (esAdmin) onClose(); }} />}
        <button className="btn btn-ghost" onClick={onClose}>Cerrar</button>
      </>}>
      <SolicitudesPendientes orden_id={orden.id} esGerencia={esAdmin} notify={notify} onCambio={() => onCambio?.(false)} />
      <div className="hist-meta">
        <span>{fecha(orden.fecha)}</span>
        <span>{orden.proveedor_nombre}</span>
        {orden.notas && orden.venta_id && <span>{orden.notas}</span>}
        {orden.documento && <span>Factura {orden.documento}{orden.fecha_factura ? ` del ${fecha(orden.fecha_factura)}` : ""}</span>}
        {orden.grupo?.length > 1 && <span className="estado estado-info" title="Misma factura repartida entre ventas: se paga junta">Factura repartida: {orden.grupo.map((g) => `${g.numero}${g.venta_numero ? ` (${g.venta_numero} ${nombreCorto(g.venta_cliente, 14)})` : " (sin venta)"}`).join(" + ")}</span>}
        {orden.empresa && <span>{orden.empresa === "kenott" ? "Kenott" : "Tactics"}</span>}
        <span title="Tipo de pago">{nombreTipoPago(orden.tipo_pago)}</span>
        {orden.fecha_recepcion && <span title="Fecha en que se registró en el sistema">Registrada {fecha(orden.fecha_recepcion)}</span>}
        {/* Contado o tarjeta/línea de la empresa: al proveedor queda pagada; solo el crédito del proveedor tiene vencimiento */}
        {orden.tipo_pago === "credito_proveedor" ? orden.fecha_vencimiento && <span>Vence {fecha(orden.fecha_vencimiento)}{orden.fecha_factura ? " (desde la fecha de la factura)" : ""}</span>
          : orden.estado === "recibida" && <span style={{ color: "var(--success)" }}>Pagada al comprar</span>}
        {orden.creado_por && <span>Por {orden.creado_por}</span>}
        <Estado valor={orden.estado} />
      </div>
      <VentaDeCompra orden={orden} puede={puedeOperar && orden.estado !== "anulada"} onCambiar={(venta_id, motivo) => accion(() => api(`/ordenes-compra/${orden.id}/venta`, { method: "PUT", body: { venta_id, motivo } }), venta_id ? "✓ Compra pasada a la otra venta" : "Compra quitada de la venta (queda suelta)")} />
      <ArchivoFactura orden={orden} puede={puedeOperar} notify={notify} onCambio={() => onCambio?.(false)} />
      {orden.grupo?.length > 1 && <FacturaRepartida orden={orden} esAdmin={esAdmin} notify={notify} onCambio={() => onCambio?.(true)} />}
      {orden.notas && !orden.venta_id && <div className="mini">{orden.notas}</div>}
      <div className="table-wrap">
        <table className="table table-compacta">
          <thead><tr><th>Producto</th><th>Cant.</th><th>Costo unit.</th><th>Total</th>{orden.estado === "recibida" && puedeOperar && <th></th>}</tr></thead>
          <tbody>
            {orden.items.map((i, k) => (
              <tr key={k}>
                <td>{i.descripcion_cliente || i.nombre}{i.presentacion && <div className="mini">{i.presentacion}</div>}</td>
                <td className="mini">{Math.round(Number(i.cantidad) * 1000) / 1000} {i.unidad}
                  {orden.libres?.[k] > 0 && <div style={{ color: "var(--accent)" }} title="Lo que no cubre ninguna línea de la venta: se puede usar en otra línea u otra venta (ya se compró…)">{Math.round(orden.libres[k] * 1000) / 1000} libre</div>}</td>
                <td className="price-cell compra">{fmt(i.precio)}</td>
                <td className="price-cell">{fmt(i.precio * i.cantidad)}</td>
                {orden.estado === "recibida" && puedeOperar && <td>{esAdmin
                  ? <button className="btn btn-ghost btn-sm" title="Corregir cantidad, presentación o precio; marcar lo que no vino; quitar el producto" onClick={() => setLinea({ k, it: i })}>✎ Modificar</button>
                  : <button className="link mini" onClick={() => solicitarGerencia({ accion: "otro", texto: `Corregir ${i.nombre} en la compra ${orden.numero} (cantidad, presentación, precio o lo que no vino).`, orden_id: orden.id, referencia: `${orden.numero} · ${i.nombre}`.slice(0, 120), notify })}>✎ Solicitar corrección</button>}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Totales subtotal={orden.subtotal} iva={orden.iva} total={orden.total} />
      {linea && <ModificarLinea orden={orden} linea={linea} notify={notify} onClose={() => setLinea(null)} onHecho={() => { setLinea(null); onCambio?.(true); }} />}
      {(orden.estado === "recibida" || (orden.notas_credito || []).length > 0) && <NotasCreditoCompra orden={orden} puede={puedeOperar} esAdmin={esAdmin} notify={notify} onCambio={() => onCambio(false)} />}
      {subir && <FacturaCompra orden={orden} notify={notify} onClose={() => setSubir(false)} onListo={() => onCambio(true)} />}
      {repartirAbierto && <RepartirCompra orden={orden} notify={notify} onClose={() => setRepartirAbierto(false)} onListo={() => { setRepartirAbierto(false); onCambio(false); }} />}
      {orden.estado !== "anulada" && puedeOperar && (
        <div className="panel" style={{ marginTop: 10 }}>
          <div className="panel-titulo">Factura del proveedor</div>
          <AvisoCamposClave />
          <div className="fields-row">
            <div className={`field campo-clave ${factura ? "" : "vacio"}`}><label>★ N° factura</label><input value={factura} onChange={(e) => setFactura(e.target.value)} placeholder="Ej: 88123" /></div>
            <div className={`field campo-clave ${fact.fecha_factura ? "" : "vacio"}`}><label>★ Fecha factura</label><input type="date" value={fact.fecha_factura} onChange={(e) => setFact({ ...fact, fecha_factura: e.target.value })} /></div>
          </div>
          <div className="fields-row">
            <EmpresaCompra valor={fact.empresa} conDocumento={false} ventaEmpresa={orden.venta_empresa || null} onChange={(empresa) => setFact({ ...fact, empresa })} />
            <div className="field"><label>Vence el pago</label><input type="date" value={fact.fecha_vencimiento} onChange={(e) => setFact({ ...fact, fecha_vencimiento: e.target.value })} /></div>
          </div>
          <div className="field campo-clave"><label>★ Tipo de pago</label>
            <select value={fact.tipo_pago} onChange={(e) => setFact({ ...fact, tipo_pago: e.target.value })}>
              {TIPOS_PAGO.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
            <div className="mini">{fact.tipo_pago === "credito_proveedor" ? "Queda en Por pagar con el plazo del proveedor." : "Al recibir la compra queda pagada al proveedor (no aparece en Por pagar)."}</div></div>
          <div className="mini">Si dejas el vencimiento vacío se calcula con el plazo de pago del proveedor. El IVA de la factura se descuenta en el mes de la factura, en la empresa que compra.</div>
          <div style={{ textAlign: "right", marginTop: 6 }}><button className="btn btn-ghost btn-sm" onClick={guardarFactura}>Guardar factura</button></div>
        </div>
      )}
      {orden.estado === "borrador" && (
        <>
          <label className="check">
            <input type="checkbox" checked={registrarPrecios} onChange={(e) => setRegistrarPrecios(e.target.checked)} />
            Al recibir, guardar lo pagado en el historial de precios del proveedor (recalcula el precio vigente)
          </label>
        </>
      )}
      {esAdmin && (orden.estado === "recibida" || (orden.documento && orden.estado !== "anulada")) && (
        <PagosPanel
          key={orden.monto_pagado}
          doc={orden.grupo?.length > 1 ? { ...orden, total: orden.grupo.reduce((x, g) => x + g.total, 0), monto_pagado: orden.grupo.reduce((x, g) => x + (g.pagado || 0), 0) } : orden}
          tipo="pago"
          onRegistrar={(body) => accion(() => api(`/ordenes-compra/${orden.id}/pagos`, { method: "POST", body }), "✓ Pago registrado")}
          onEliminar={esAdmin ? async (p) => (await confirmar("¿Eliminar este pago?", { titulo: "Eliminar pago", boton: "Eliminar", peligro: true })) && accion(() => api(`/pagos/${p.id}`, { method: "DELETE" }), "Pago eliminado") : null}
        />
      )}
    </Modal>
  );
}

// Hoja de la orden de compra (blanco y negro), para imprimir directo (también desde la venta)
export function cuerpoOrden(orden) {
  const its = orden.items || [];
  return `<h1>Orden de compra ${h(orden.numero)} · ${h(orden.proveedor_nombre || "")}</h1>
    <div class="sub">${[orden.empresa === "tactics" ? "Tactics Inversiones SpA" : orden.empresa === "kenott" ? "Inversiones Kenott SpA" : "", `fecha ${fecha(orden.fecha)}`, orden.notas || "", orden.documento ? `factura ${h(orden.documento)}` : ""].filter(Boolean).map(h).join(" · ")}</div>
    <table><colgroup><col style="width:30px"><col style="width:20px"><col><col style="width:72px"><col style="width:55px"><col style="width:85px"><col style="width:90px"></colgroup>
    <thead><tr><th class="num">N°</th><th class="chk"></th><th>Material</th><th class="cen">Unidad</th><th class="num">Cant.</th><th class="num">Precio unit.</th><th class="num">Total</th></tr></thead><tbody>
    ${its.map((i, k) => `<tr><td class="num">${k + 1}</td><td class="chk">☐</td><td>${h(i.descripcion_cliente || i.nombre)}${Number(i.pack) > 1 ? (() => { const n = Math.ceil(Number(i.cantidad) / i.pack); const sobra = n * i.pack - Number(i.cantidad); return `<div class="mini">Comprar ${n} pack${n > 1 ? "s" : ""} de ${i.pack}${sobra ? ` (sobran ${sobra})` : ""}</div>`; })() : ""}</td><td class="cen">${h(i.unidad || "")}</td><td class="num">${Number(i.cantidad)}</td><td class="num">${fmt(i.precio)}</td><td class="num">${fmt(Number(i.precio) * Number(i.cantidad))}</td></tr>`).join("")}
    </tbody></table>
    <div class="pie">Neto ${fmt(orden.subtotal)} · IVA ${fmt(orden.iva)} · <strong>Total ${fmt(orden.total)}</strong></div>`;
}

// Notas de crédito del proveedor: rebajan lo por pagar de la compra y el IVA crédito del mes
function NotasCreditoCompra({ orden, puede, esAdmin, notify, onCambio }) {
  const ncs = orden.notas_credito || [];
  const [form, setForm] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    setGuardando(true);
    try { await api(`/ordenes-compra/${orden.id}/nota-credito`, { method: "POST", body: form }); notify(`✓ Nota de crédito ${form.folio} registrada`); setForm(null); onCambio(); }
    catch (e) { notify(e.message, "danger"); }
    finally { setGuardando(false); }
  };
  const quitar = async (nc) => {
    if (!esAdmin) return solicitarGerencia({ accion: "quitar_nc_compra", texto: `Quitar la nota de crédito ${nc.folio} de ${orden.numero}.`, orden_id: orden.id, datos: { nc_id: nc.id }, referencia: `${orden.numero} · NC ${nc.folio}`, notify, onHecho: onCambio });
    if (!(await confirmar(`¿Quitar la nota de crédito ${nc.folio} (${fmt(nc.total)})?`, { titulo: "Quitar nota de crédito", boton: "Quitar", peligro: true }))) return;
    try { await api(`/ordenes-compra/${orden.id}/nota-credito/${nc.id}`, { method: "DELETE" }); notify("Nota de crédito quitada"); onCambio(); }
    catch (e) { notify(e.message, "danger"); }
  };
  const neto = Number(form?.neto) || 0;
  return (
    <div className="mini" style={{ margin: "6px 0" }}>
      {ncs.map((nc) => <div key={nc.id}>🧾 Nota de crédito <b>{nc.folio}</b> · {fecha(nc.fecha)} · neto {fmt(nc.neto)} + IVA {fmt(nc.iva)} = <b>{fmt(nc.total)}</b>{nc.motivo ? ` · ${nc.motivo}` : ""} <span style={{ color: "var(--text3)" }}>(rebaja lo por pagar y el IVA crédito)</span>
        {puede && <button className="link mini" style={{ marginLeft: 6 }} onClick={() => quitar(nc)}>quitar</button>}</div>)}
      {puede && !form && <button className="link mini" onClick={() => setForm({ folio: "", fecha: hoyISO(), neto: "", iva: "", total: "", motivo: "" })}>+ Nota de crédito del proveedor</button>}
      {form && <div className="salida-fila salida-datos" style={{ marginTop: 6 }}>
        <input placeholder="N° NC" value={form.folio} onChange={(e) => setForm({ ...form, folio: e.target.value })} />
        <input type="date" value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value })} />
        <input type="number" placeholder="Neto" value={form.neto} onChange={(e) => setForm({ ...form, neto: e.target.value, iva: "", total: "" })} />
        <span>IVA {fmt(Math.round(neto * 0.19))} · total {fmt(Math.round(neto * 1.19))}</span>
        <input placeholder="Motivo (devolución, descuento…)" value={form.motivo} onChange={(e) => setForm({ ...form, motivo: e.target.value })} />
        <button className="btn btn-success btn-sm" disabled={guardando || !form.folio || !(neto > 0)} onClick={guardar}>Guardar</button>
        <button className="link mini" onClick={() => setForm(null)}>cancelar</button>
      </div>}
    </div>
  );
}

// ✎ Modificar un producto de una compra ya registrada (gerencia). Pantalla en 3 partes: qué dice la factura y cómo
// quedó; "¿Qué pasó?" (tarjetas con explicación); "Así queda" (vista previa en palabras). Todo queda en el historial.
const OPCIONES_MOD = [
  ["modificar", "Cantidad o precio mal leídos", "La factura se leyó mal. Ej.: eran 4 bidones de 5 L, no 20."],
  ["otro_producto", "Era otro producto del catálogo", "Facturaron otra cosa. Ej.: unión simple, no unión americana."],
  ["linea", "Cubre otra línea del pedido", "La factura está bien, pero quedó conectada a la línea equivocada de la venta (ej. el aceite marcado como codo)."],
  ["venta", "Es para otra venta", "Este producto (o una parte) se compró para otra venta."],
  ["orden", "Va a otra compra de la misma factura", "La factura está repartida y esto va en la otra compra."],
  ["inventario", "Va a inventario (bodega)", "Sobró o se compró para tener en bodega."],
  ["no_vino", "No vino una parte", "Lo que no llegó vuelve a \"por comprar\" en la venta."],
  ["quitar", "No corresponde: quitar", "Sale de esta compra. Si era de la venta, vuelve a \"por comprar\"."],
];
const MOTIVOS_RAPIDOS = { linea: "conectada a la línea equivocada", modificar: "mal leído", otro_producto: "era otro producto", venta: "es de otra venta", orden: "va en la otra compra", inventario: "sobrante a bodega", no_vino: "no llegó", quitar: "no corresponde" };
function ModificarLinea({ orden, linea, notify, onClose, onHecho }) {
  const it = linea.it;
  const productos = useProductos();
  const [accion, setAccion] = useState("modificar");
  const [f, setF] = useState({ cantidad: String(it.cantidad), factor: "1", precio: String(Math.round(Number(it.precio) * 100) / 100), no_vino: "1", motivo: "", mover: String(it.cantidad) });
  const [producto, setProducto] = useState(null);
  const [ventaId, setVentaId] = useState("");
  const [ordenId, setOrdenId] = useState("");
  const [ventas, setVentas] = useState([]);
  const [guardando, setGuardando] = useState(false);
  const [lineasVenta, setLineasVenta] = useState(null);
  const [lineaSel, setLineaSel] = useState("");
  useEffect(() => { if (orden.venta_id) api(`/ventas/${orden.venta_id}`).then((v) => setLineasVenta(v.items || [])).catch(() => setLineasVenta([])); }, [orden.venta_id]);
  useEffect(() => { api("/ventas?ligero=1").then((vs) => setVentas(vs.filter((v) => v.estado !== "anulada" && v.id !== orden.venta_id))).catch(() => {}); }, [orden.venta_id]);
  const otras = (orden.grupo || []).filter((g) => g.id !== orden.id);
  const cant = Number(f.cantidad) || 0; const factor = Number(f.factor) > 0 ? Number(f.factor) : 1; const precio = Number(f.precio) || 0;
  const mov = Math.min(Number(it.cantidad), Number(f.mover) > 0 ? Number(f.mover) : 0);
  const antes = Number(it.cantidad) * Number(it.precio);
  const moviendo = ["venta", "orden", "inventario"].includes(accion);
  const despues = accion === "quitar" ? 0 : accion === "no_vino" ? (Number(it.cantidad) - (Number(f.no_vino) || 0)) * Number(it.precio)
    : moviendo ? (Number(it.cantidad) - mov) * Number(it.precio) : accion === "otro_producto" ? antes : cant * precio;
  const vSel = ventas.find((v) => String(v.id) === String(ventaId));
  const oSel = otras.find((g) => String(g.id) === String(ordenId));
  const destinoTxt = accion === "venta" ? (vSel ? `${vSel.numero} ${nombreCorto(vSel.cliente_nombre, 20)}` : "la otra venta") : accion === "orden" ? (oSel ? oSel.numero : "la otra compra") : "inventario";
  const listo = !guardando && f.motivo.trim() && (
    accion === "modificar" ? cant > 0 : accion === "linea" ? lineaSel !== "" : accion === "otro_producto" ? !!producto : accion === "venta" ? !!ventaId && mov > 0 : accion === "orden" ? !!ordenId && mov > 0 : accion === "inventario" ? mov > 0 : true);
  const boton = accion === "linea" ? `Conectar con la línea ${lineaSel !== "" ? Number(lineaSel) + 1 : "…"}` : accion === "modificar" ? "Guardar corrección" : accion === "otro_producto" ? `Cambiar a N° ${producto?.codigo ?? "…"}` : moviendo ? `Mover ${mov} a ${destinoTxt}` : accion === "no_vino" ? `Marcar ${f.no_vino} que no vino` : "Quitar de la compra";
  const guardar = async () => {
    setGuardando(true);
    try {
      const body = moviendo ? { accion: "mover", cantidad: mov, destino: accion === "venta" ? { tipo: "venta", venta_id: Number(ventaId) } : accion === "orden" ? { tipo: "orden", orden_id: Number(ordenId) } : { tipo: "inventario" }, motivo: f.motivo }
        : accion === "otro_producto" ? { accion, producto_id: producto.id, motivo: f.motivo }
        : { accion, cantidad: cant, factor, precio, no_vino: Number(f.no_vino), motivo: f.motivo };
      if (accion === "linea") {
        await api(`/ventas/${orden.venta_id}/linea-comprada`, { method: "POST", body: { indice: Number(lineaSel), orden_id: orden.id, item: linea.k, motivo: f.motivo } });
        notify(`✓ ${it.nombre}: ahora cubre la línea ${Number(lineaSel) + 1} del pedido`); onHecho(); return;
      }
      const r = await api(`/ordenes-compra/${orden.id}/linea/${linea.k}`, { method: "POST", body });
      notify(`✓ ${r.texto}`); onHecho();
    } catch (e) { notify(e.message, "danger"); } finally { setGuardando(false); }
  };
  const ventaTxt = orden.venta_numero ? `${orden.venta_numero} ${nombreCorto(orden.venta_cliente, 20)}` : "sin venta";
  const verFactura = (orden.documentos || [])[0] ? () => verArchivo(`/ordenes-compra/${orden.id}/documentos/${orden.documentos[0].id}`, orden.documentos[0].nombre_archivo)
    : orden.archivo_factura ? () => verArchivo(orden.archivo_factura.url, orden.archivo_factura.nombre) : null;
  // "Así queda": en palabras
  const queda = [];
  if (accion === "linea") {
    const lv = lineaSel !== "" ? (lineasVenta || [])[Number(lineaSel)] : null;
    queda.push(lv ? `La línea ${Number(lineaSel) + 1} «${lv.descripcion_cliente || lv.nombre}» pasa a ${it.nombre} (N° ${it.codigo ?? "—"}) y queda cubierta con esta compra a ${fmt(it.precio)}` : "Elige la línea del pedido que cubre este producto");
    if (lv) queda.push(`Lo que pide el cliente no cambia (se anota "antes: ${lv.nombre}"). Si otra línea quedó con este producto por error, revísala: volverá a "por comprar" si nada la cubre`);
  } else if (accion === "modificar") {
    queda.push(`${it.nombre}: ${Math.round(cant * factor * 1000) / 1000} ${it.unidad || ""} a ${fmt(precio / factor)} = ${fmt(cant * precio)} neto (antes ${fmt(antes)})`);
    queda.push(`Costo de ${ventaTxt}: ${Math.round(cant * precio) === Math.round(antes) ? "no cambia" : `${cant * precio > antes ? "sube" : "baja"} ${fmt(Math.abs(cant * precio - antes))}`}`);
    queda.push(`Catálogo: el precio de ${orden.proveedor_nombre} pasa a ${fmt(precio / factor)} por ${String(it.unidad || "unidad").toLowerCase()}`);
  } else if (accion === "otro_producto") {
    queda.push(producto ? `La línea pasa a N° ${producto.codigo} ${producto.nombre} (mismo ${it.cantidad} × ${fmt(it.precio)})` : "Elige el producto correcto");
    queda.push(`${it.nombre} vuelve a "por comprar" en ${ventaTxt} si era de la venta, y su precio de esta factura sale del catálogo`);
    if (producto) queda.push(`El precio ${fmt(it.precio)} de ${orden.proveedor_nombre} queda en N° ${producto.codigo}`);
  } else if (moviendo) {
    queda.push(`${mov} de ${it.cantidad} ${it.unidad || ""} pasan a ${destinoTxt} (${fmt(mov * Number(it.precio))} neto)`);
    queda.push(`Costo de ${ventaTxt}: baja ${fmt(mov * Number(it.precio))}${accion === "venta" && vSel ? ` · costo de ${vSel.numero}: sube lo mismo` : ""}`);
    queda.push(`${orden.numero} queda en ${fmt(Number(orden.subtotal) - mov * Number(it.precio))} neto; la factura sigue sumando lo mismo entre sus compras`);
  } else if (accion === "no_vino") {
    queda.push(`No vinieron ${f.no_vino} ${it.unidad || ""}: vuelven a "por comprar" en ${ventaTxt}`);
    queda.push(`${orden.numero} baja ${fmt((Number(f.no_vino) || 0) * Number(it.precio))} neto: revisa que calce con la factura`);
  } else {
    queda.push(`${it.nombre} sale de ${orden.numero} (${fmt(antes)} neto). Si era de ${ventaTxt}, vuelve a "por comprar"`);
  }
  return <Modal titulo={`// Corregir · ${it.nombre}`} onClose={onClose} ancho={760}
    footer={<><button className="btn btn-ghost" onClick={onClose}>Cancelar</button><button className={`btn ${accion === "quitar" ? "btn-danger" : "btn-primary"}`} disabled={!listo} title={!f.motivo.trim() ? "Escribe el motivo" : undefined} onClick={guardar}>{guardando ? "Guardando..." : boton}</button></>}>
    <div className="aviso" style={{ marginBottom: 10 }}>Corrige esta línea cuando la factura se leyó o se asignó mal. Todo queda en el historial.</div>
    <div className="mod-comparar">
      <div className="mod-caja"><div className="mod-titulo">Qué dice la factura</div>
        <div>{it.descripcion_proveedor || it.presentacion || it.nombre}</div>
        <div className="mini">{orden.proveedor_nombre}{orden.documento ? ` · factura ${orden.documento}` : ""}{it.presentacion ? ` · ${it.presentacion}` : ""}</div>
        {verFactura ? <button className="btn btn-ghost btn-sm" style={{ marginTop: 6 }} onClick={verFactura}>📄 Ver factura</button> : <div className="mini" style={{ color: "var(--warn)" }}>Sin archivo de la factura</div>}
      </div>
      <div className="mod-caja"><div className="mod-titulo">Cómo quedó en el sistema</div>
        <div><strong>{it.codigo != null ? `N° ${it.codigo} · ` : ""}{it.nombre}</strong></div>
        <div className="mini">{Math.round(Number(it.cantidad) * 1000) / 1000} {it.unidad} × {fmt(it.precio)} = {fmt(antes)} neto</div>
        <div className="mini">{orden.numero} · {ventaTxt}</div>
      </div>
    </div>
    <div className="mod-titulo" style={{ margin: "12px 0 6px" }}>¿Qué pasó?</div>
    <div className="mod-opciones">
      {OPCIONES_MOD.filter(([v]) => (v !== "orden" || otras.length) && (v !== "linea" || orden.venta_id)).map(([v, t, d]) => (
        <button key={v} type="button" className={`mod-opcion ${accion === v ? "activo" : ""}`} onClick={() => { setAccion(v); if (!f.motivo || Object.values(MOTIVOS_RAPIDOS).includes(f.motivo)) setF((x) => ({ ...x, motivo: MOTIVOS_RAPIDOS[v] })); }}>
          <strong>{t}</strong><span>{d}</span></button>))}
    </div>
    <div className="mod-detalle">
      {accion === "modificar" && <>
        <div className="fields-row tres">
          <div className="field"><label>Cantidad de la factura</label><input type="number" value={f.cantidad} onChange={(e) => setF({ ...f, cantidad: e.target.value })} /></div>
          <div className="field"><label>1 de la factura = N {it.unidad}</label><input type="number" value={f.factor} onChange={(e) => setF({ ...f, factor: e.target.value })} />
            <span className="mini">⇄ si es al revés (25 de la factura = 1 rollo) usa {Number(f.factor) > 0 && Number(f.factor) < 1 ? "este valor" : "0,04 (= 1/25)"}</span></div>
          <div className="field"><label>Precio neto de la factura (por esa unidad)</label><input type="number" value={f.precio} onChange={(e) => setF({ ...f, precio: e.target.value })} />
            {factor !== 1 && <span className="mini" style={{ color: "var(--primary)" }}>→ {fmt(precio / factor)} por {String(it.unidad || "unidad").toLowerCase()}</span>}</div>
        </div>
      </>}
      {accion === "linea" && <div className="field"><label>¿Qué línea del pedido cubre este producto?</label>
        {!orden.venta_id ? <span className="mini">Esta compra no es de una venta.</span> : !lineasVenta ? <span className="mini">Cargando el pedido…</span> :
        <select value={lineaSel} onChange={(e) => setLineaSel(e.target.value)}><option value="">— elige la línea —</option>
          {lineasVenta.map((x, k) => <option key={k} value={k} disabled={Number(x.producto_id) === Number(it.producto_id)}>{k + 1}. {x.descripcion_cliente || x.nombre} · {x.cantidad} {x.unidad}{x.codigo != null ? ` · hoy N° ${x.codigo}` : ""}{Number(x.producto_id) === Number(it.producto_id) ? " (ya es este producto)" : ""}</option>)}
        </select>}
        <span className="mini">Ej.: «Aceite mezcla 2 tiempos» del pedido quedó con el N° del codo: elige esa línea para que quede con este aceite.</span></div>}
      {accion === "otro_producto" && <div className="field"><label>Producto correcto del catálogo</label>
        <SelectorProducto valor={producto} productos={productos.filter((p) => p.id !== Number(it.producto_id))} precioDe={(p) => p.precio_compra} onChange={setProducto} permitirNinguno={false} />
        <span className="mini">Si no existe, créalo primero en Catálogo (+ Nuevo producto) y vuelve aquí.</span></div>}
      {moviendo && <div className="fields-row">
        <div className="field"><label>¿Cuántos se mueven? (de {it.cantidad})</label><input type="number" value={f.mover} onChange={(e) => setF({ ...f, mover: e.target.value })} /><span className="mini">Una parte divide la línea.</span></div>
        {accion === "venta" && <div className="field"><label>¿A qué venta?</label>
          <select value={ventaId} onChange={(e) => setVentaId(e.target.value)}><option value="">— elige la venta —</option>
            {ventas.map((v) => <option key={v.id} value={v.id}>{v.numero} · {nombreCorto(v.cliente_nombre, 30)}</option>)}</select>
          <span className="mini">Si esa venta ya tiene una compra de esta misma factura, se suma ahí; si no, se crea con la misma factura.</span></div>}
        {accion === "orden" && <div className="field"><label>¿A qué compra de la factura?</label>
          <select value={ordenId} onChange={(e) => setOrdenId(e.target.value)}><option value="">— elige la compra —</option>
            {otras.map((g) => <option key={g.id} value={g.id}>{g.numero}{g.venta_numero ? ` · ${g.venta_numero} ${nombreCorto(g.venta_cliente, 18)}` : " · sin venta"}</option>)}</select></div>}
        {accion === "inventario" && <div className="mini" style={{ alignSelf: "center" }}>📦 Queda en la bodega de materiales con su costo; se usa después con "OK stock".</div>}
      </div>}
      {accion === "no_vino" && <div className="field"><label>¿Cuántos {it.unidad} no vinieron?</label><input type="number" value={f.no_vino} onChange={(e) => setF({ ...f, no_vino: e.target.value })} /></div>}
    </div>
    <div className="field" style={{ marginTop: 8 }}><label>Motivo (obligatorio, queda en el historial)</label><input value={f.motivo} placeholder="Ej.: eran 4 bidones de 5 L, no 20" onChange={(e) => setF({ ...f, motivo: e.target.value })} /></div>
    <div className="mod-queda"><div className="mod-titulo">Así queda</div><ul>{queda.map((q, n) => <li key={n}>{q}</li>)}</ul></div>
  </Modal>;
}

// Venta de la compra: se muestra la venta real (nunca "Sin venta" mientras carga). Cambiarla pide confirmación y motivo.
function VentaDeCompra({ orden, puede, onCambiar }) {
  const [cambiando, setCambiando] = useState(false);
  const [nueva, setNueva] = useState(orden.venta_id || null);
  const actual = orden.venta_id ? `${orden.venta_numero || "Venta"}${orden.venta_cliente ? ` · ${nombreCorto(orden.venta_cliente, 40)}` : ""}` : "Sin venta (compra suelta)";
  const confirmarCambio = async () => {
    if ((nueva || null) === (orden.venta_id || null)) return setCambiando(false);
    const texto = nueva
      ? `El costo de esta compra (${fmt(orden.subtotal)} neto) pasa de ${orden.venta_numero || "sin venta"} a la venta elegida, y sus productos cuentan como comprados allá.`
      : `La compra queda suelta: su costo (${fmt(orden.subtotal)} neto) sale de ${orden.venta_numero} y sus productos vuelven a "por comprar" en esa venta.`;
    const motivo = await pedirTexto(`${texto}\n\n¿Por qué se cambia? (queda en el historial)`, { titulo: nueva ? "Cambiar la venta de la compra" : "Quitar la compra de la venta" });
    if (!motivo || !motivo.trim()) return;
    onCambiar(nueva, motivo.trim());
    setCambiando(false);
  };
  return (
    <div className="field">
      <label>Para la venta</label>
      <div className="mini" style={{ marginTop: -4, marginBottom: 4 }}>A qué venta se carga el costo de esta compra.</div>
      {!cambiando ? (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <strong>{actual}</strong>
          {puede && <button className="btn btn-ghost btn-sm" onClick={() => { setNueva(orden.venta_id || null); setCambiando(true); }}>Cambiar venta</button>}
        </div>
      ) : (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <SelectorVenta valor={nueva} etiquetaActual={actual} onChange={setNueva} />
          <button className="btn btn-primary btn-sm" onClick={confirmarCambio}>{nueva ? "Pasar a esa venta" : "Quitar de la venta"}</button>
          <button className="btn btn-ghost btn-sm" onClick={() => setCambiando(false)}>Cancelar</button>
        </div>
      )}
    </div>
  );
}

// Archivo de la factura: siempre a la vista. Si no quedó en esta compra se busca en la otra compra de la misma
// factura o en 📥 Documentos; si no existe, se puede adjuntar.
function ArchivoFactura({ orden, puede, notify, onCambio }) {
  const [subiendo, setSubiendo] = useState(false);
  const docs = orden.documentos || [];
  const adjuntar = async (f) => {
    if (!f) return;
    setSubiendo(true);
    try { await subirArchivo(`/ordenes-compra/${orden.id}/adjuntar`, f); notify("✓ Archivo de la factura adjuntado"); onCambio(); }
    catch (e) { notify(e.message, "danger"); } finally { setSubiendo(false); }
  };
  const volverPedida = async () => {
    const m = await pedirTexto(`${orden.numero} vuelve a "pedida" (sin factura). Sus productos dejan de contar como recibidos hasta que subas la factura.\n\n¿Motivo?`, { titulo: "Volver a pedida", valor: "se marcó recibida por error, aún no llega" });
    if (!m || !m.trim()) return;
    try { await api(`/ordenes-compra/${orden.id}/volver-pedida`, { method: "POST", body: { motivo: m.trim() } }); notify(`✓ ${orden.numero} volvió a pedida`); onCambio(); }
    catch (e) { notify(e.message, "danger"); }
  };
  if (orden.estado === "borrador" && !docs.length) return null;
  return (
    <div className="archivo-factura">
      {docs.map((d) => <button key={d.id} className="btn btn-ghost btn-sm" onClick={() => verArchivo(`/ordenes-compra/${orden.id}/documentos/${d.id}`, d.nombre_archivo)}>📄 Ver factura{d.folio ? ` ${d.folio}` : ""}</button>)}
      {!docs.length && orden.archivo_factura && <button className="btn btn-ghost btn-sm" title={orden.archivo_factura.nombre} onClick={() => verArchivo(orden.archivo_factura.url, orden.archivo_factura.nombre)}>📄 Ver factura <span className="mini">({orden.archivo_factura.origen})</span></button>}
      {!docs.length && !orden.archivo_factura && <span className="mini" style={{ color: "var(--warn)" }}>{orden.estado === "recibida" && !orden.documento ? "⚠ Recibida sin factura" : "Sin archivo de la factura"}</span>}
      {!docs.length && puede && orden.estado === "recibida" && !orden.documento && !orden.archivo_factura && <button className="btn btn-ghost btn-sm" title="Se dio por recibida por error y aún no llega: vuelve a pedida (paso ② del cuadro)" onClick={volverPedida}>↶ Volver a pedida (aún no llega)</button>}
      {!docs.length && puede && orden.estado !== "anulada" && <label className="btn btn-ghost btn-sm" style={{ cursor: "pointer" }}>{subiendo ? "Subiendo…" : "📎 Adjuntar archivo"}
        <input type="file" accept="image/*,application/pdf,.xml" style={{ display: "none" }} disabled={subiendo} onChange={(e) => adjuntar(e.target.files?.[0])} /></label>}
    </div>
  );
}

// Factura repartida en varias compras: qué quedó en cada una, la suma, y avisos (dos compras para la misma venta,
// el mismo producto en dos compras). Gerencia puede unir las de la misma venta.
function FacturaRepartida({ orden, esAdmin, notify, onCambio }) {
  const g = orden.grupo || [];
  const suma = g.reduce((a, x) => a + Number(x.subtotal || 0), 0);
  const porVenta = new Map();
  for (const x of g) { const k = x.destino === "inventario" ? "inv" : String(x.venta_id || "sin"); porVenta.set(k, [...(porVenta.get(k) || []), x]); }
  const dobles = [...porVenta.values()].filter((xs) => xs.length > 1);
  const prodEn = new Map();
  for (const x of g) for (const it of x.items || []) if (it.producto_id) prodEn.set(it.producto_id, [...(prodEn.get(it.producto_id) || []), { numero: x.numero, nombre: it.nombre, cantidad: Number(it.cantidad) }]);
  const repetidos = [...prodEn.values()].filter((xs) => new Set(xs.map((y) => y.numero)).size > 1);
  const unir = async (a, b) => {
    const motivo = await pedirTexto(`${b.numero} se une a ${a.numero}: quedan en una sola compra (misma factura, misma venta). Sus productos y montos se suman; ${b.numero} queda anulada.\n\n¿Motivo?`, { titulo: "Unir compras", placeholder: "misma factura y misma venta" });
    if (motivo === null) return;
    try { await api(`/ordenes-compra/${a.id}/unir`, { method: "POST", body: { con_id: b.id, motivo: motivo || undefined } }); notify(`✓ ${b.numero} unida a ${a.numero}`); onCambio(); }
    catch (e) { notify(e.message, "danger"); }
  };
  return (
    <div className="panel" style={{ marginTop: 8 }}>
      <div className="panel-titulo">Factura {orden.documento || ""} {orden.proveedor_nombre} · repartida en {g.length} compras</div>
      <div className="mini" style={{ marginBottom: 6 }}>Una sola factura cargada en varias compras (una por venta). Aquí ves qué quedó en cada una. La suma debe calzar con el neto de la factura.</div>
      <table className="table table-compacta no-tarjetas"><tbody>
        {g.map((x) => (
          <tr key={x.id} style={x.id === orden.id ? { background: "rgba(49,151,149,.08)" } : undefined}>
            <td style={{ whiteSpace: "nowrap" }}><strong>{x.numero}</strong>{x.id === orden.id && <div className="mini">esta compra</div>}</td>
            <td className="mini">{x.destino === "inventario" ? "📦 inventario" : x.venta_numero ? `${x.venta_numero} · ${nombreCorto(x.venta_cliente, 18)}` : "sin venta"}</td>
            <td className="mini">{(x.items || []).map((it) => `${it.nombre} (${Math.round(Number(it.cantidad) * 1000) / 1000})`).join(" · ")}</td>
            <td className="price-cell compra">{fmt(x.subtotal)}</td>
          </tr>))}
        <tr><td colSpan={3} className="mini" style={{ textAlign: "right" }}>Suma neto de la factura</td><td className="price-cell"><strong>{fmt(suma)}</strong></td></tr>
      </tbody></table>
      {dobles.map((xs) => <div key={xs.map((x) => x.id).join("-")} className="aviso-fila peligro">⚠ {xs.map((x) => x.numero).join(" y ")} son de la misma factura y van a la misma {xs[0].destino === "inventario" ? "bodega" : "venta"}: deberían ser una sola compra.
        {esAdmin && <> <button className="link mini" onClick={() => unir(xs[0], xs[1])}>Unir {xs[1].numero} en {xs[0].numero}</button></>}</div>)}
      {repetidos.map((xs, n) => <div key={n} className="aviso-fila">⚠ {xs[0].nombre} aparece en {xs.map((y) => `${y.numero} (${y.cantidad})`).join(" y ")}: revisa que no esté contado dos veces.</div>)}
    </div>
  );
}

// ⚠ Revisión de todas las ventas abiertas: cubiertos de más, factura repetida, compras con los mismos productos
function RevisionCompras({ abrirCuadro }) {
  const [datos, setDatos] = useState(null);
  const [abierto, setAbierto] = useState(false);
  useEffect(() => { api("/ordenes-compra/revision").then(setDatos).catch(() => setDatos([])); }, []);
  if (!datos || !datos.length) return null;
  return <>
    <button className="chip chip-alerta" title="Ventas con compras para revisar: llegó de más, factura repetida o mismos productos en dos compras" onClick={() => setAbierto(true)}>⚠ Revisar compras <span className="chip-n">{datos.length}</span></button>
    {abierto && <Modal titulo="// Compras para revisar" onClose={() => setAbierto(false)} ancho={860}>
      <div className="mini" style={{ marginBottom: 8 }}>Ventas donde algo no calza: llegó más de lo pedido, la misma factura en dos compras o dos compras con los mismos productos. Abre el cuadro para corregir.</div>
      {datos.map((v) => (
        <div key={v.venta_id} className="panel" style={{ marginBottom: 8 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><strong>{v.numero}</strong><span className="mini">{nombreCorto(v.cliente, 30)}</span>
            {abrirCuadro && <button className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={() => { setAbierto(false); abrirCuadro(v.venta_id); }}>Abrir cuadro</button>}</div>
          {v.avisos.map((a, n) => <div key={n} className={`aviso-fila ${a.tipo === "misma_factura" ? "" : "peligro"}`}>⚠ {a.texto}</div>)}
        </div>))}
    </Modal>}
  </>;
}
