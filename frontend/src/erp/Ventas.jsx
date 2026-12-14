import FichaFinanzas from "./FichaFinanzas";
import { useState, useEffect, useCallback, useRef } from "react";
import { Modal, Estado, ItemsEditor, Totales, PagosPanel, Etapa, EstadoFactura, confirmar, pedirTexto, solicitarGerencia, SolicitudesPendientes, GastoVenta, conAvisoDuplicado } from "./ui";
import { api, fmt, fecha, useProductos, precioSegun, TIPOS_GASTO, imprimirPDF, imprimirHTML, escaparHTML as h, nombreArchivo, estadoCompras , ultimosMeses } from "./lib";
import CuadroCompra, { imprimirCuadro } from "./CuadroCompra";
import { cuerpoOrden } from "./Compras";
import { AccionesVenta, PanelFacturas, HistorialVenta, conConfirmacion } from "./Recorrido";
import { BadgeRespaldo } from "./Respaldo";
import { AnularVenta } from "./AnularVenta";

// Períodos para filtrar (fechas en hora local de Chile)
const PERIODOS = [["todo", "Todas las fechas"], ["mes", "Este mes"], ["mes_pasado", "Mes pasado"], ["anio", "Este año"]];
const iso = (d) => d.toLocaleDateString("sv-SE");
function rangoPeriodo(p) {
  const hoy = new Date();
  if (p === "mes") return [iso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), iso(hoy)];
  if (p === "mes_pasado") return [iso(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)), iso(new Date(hoy.getFullYear(), hoy.getMonth(), 0))];
  if (p === "anio") return [iso(new Date(hoy.getFullYear(), 0, 1)), iso(hoy)];
  if (/^\d{4}-\d{2}$/.test(p)) { const [y, m] = p.split("-").map(Number); return [`${p}-01`, iso(new Date(y, m, 0))]; } // un mes en particular (cierre de mes)
  return [null, null];
}

// Filtros de la lista (se cuentan sobre lo cargado). Por defecto "Todas" (sin las anuladas: se ven con el filtro «Anuladas»).
const anul = (v) => v.estado === "anulada";
const FILTROS = {
  todas: ["Todas", (v) => !anul(v)],
  por_ejecutar: ["Por ejecutar", (v) => !anul(v) && ["registrada", "aceptada"].includes(v.etapa)],
  en_compra: ["En compra", (v) => !anul(v) && v.etapa === "aceptada"],
  listas: ["Listas para salir", (v) => !anul(v) && v.etapa === "lista"],
  despachadas: ["Despachadas", (v) => !anul(v) && v.etapa === "despachada"],
  entregadas: ["Entregadas", (v) => !anul(v) && v.etapa === "entregada"],
  por_aceptar: ["Por aceptar", (v) => !anul(v) && v.etapa === "registrada"],
  por_facturar: ["Por facturar", (v) => !anul(v) && v.estado_factura !== "facturada"],
  por_revisar: ["Por revisar (gerencia)", (v) => !anul(v) && v.respaldo?.gerencia && !v.respaldo.gerencia.cerrada],
  anuladas: ["Anuladas", anul],
};
const FILTROS_MODO = {
  comercial: ["todas", "por_facturar", "por_ejecutar", "en_compra", "listas", "despachadas", "entregadas"],
  operativo: ["todas", "por_ejecutar", "en_compra", "listas", "despachadas", "entregadas", "por_aceptar"],
  finanzas: ["todas", "por_facturar", "despachadas", "entregadas"],
};

// modo: comercial (registra ventas, sin costos) | operativo (ventas por ejecutar: aceptar, comprar, confirmar) | finanzas (cobros y márgenes)
export default function Ventas({ notify, esAdmin, puedeOperar, puedeVender, modo = "comercial", clientes, abrirVentaId, onAbierta, irACompra, filtroInicial, onVolver }) {
  const verCompras = puedeOperar && modo !== "comercial";
  const verCobros = esAdmin && modo === "finanzas";
  const [ventas, setVentas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filtroPago, setFiltroPago] = useState("");
  const [filtro, setFiltro] = useState(filtroInicial && FILTROS[filtroInicial] ? filtroInicial : "todas");
  useEffect(() => { if (filtroInicial && FILTROS[filtroInicial]) setFiltro(filtroInicial); }, [filtroInicial]);
  const [revision, setRevision] = useState(null);
  useEffect(() => { if (esAdmin) api("/ventas/revision-documentos").then(setRevision).catch(() => {}); }, [esAdmin]);
  const [busqueda, setBusqueda] = useState("");
  const [periodo, setPeriodo] = useState("todo"); // todo | mes | mes_pasado | anio
  const [nueva, setNueva] = useState(false);
  const [detalle, setDetalle] = useState(null);
  const [soloFaltan, setSoloFaltan] = useState(false); // ventas a las que les falta cedible o guía recepcionada

  const cargar = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams();
      if (filtroPago) p.append("estado_pago", filtroPago);
      if (busqueda) p.append("busqueda", busqueda);
      const [desde, hasta] = rangoPeriodo(periodo);
      if (desde) p.append("desde", desde);
      if (hasta) p.append("hasta", hasta);
      setVentas(await api(`/ventas?${p}`));
    } catch (e) { notify(e.message, "danger"); }
    finally { setLoading(false); }
  }, [filtroPago, busqueda, periodo, notify]);

  useEffect(() => { const t = setTimeout(cargar, 250); return () => clearTimeout(t); }, [cargar]);

  // Venta abierta ahora: si se cierra mientras se recarga (ej. al cerrar el cuadro de compra), no se vuelve a abrir
  const abierta = useRef(null);
  const verDetalle = useCallback(async (id, { refrescar = false } = {}) => {
    if (refrescar && abierta.current !== id) return;
    abierta.current = id;
    try { const v = await api(`/ventas/${id}`); if (abierta.current === id) setDetalle(v); } catch (e) { notify(e.message, "danger"); }
  }, [notify]);

  // Finanzas y Control (gerencia): cada venta se abre en su ficha de finanzas (números, cobro, compras, solicitudes)
  const [ficha, setFicha] = useState(null);
  const volverFicha = useRef(null);
  // Folios de facturas / guías que faltan o se repiten (antes en "Documentos emitidos"): aviso arriba en Finanzas
  const [folios, setFolios] = useState([]);
  useEffect(() => {
    if (!(modo === "finanzas" && esAdmin)) return;
    Promise.all(["kenott", "tactics"].map((e) => api(`/ventas/libro-documentos?empresa=${e}`).then((r) => r.avisos || []).catch(() => [])))
      .then((xs) => setFolios(xs.flat())).catch(() => {});
  }, [modo, esAdmin]); // al cerrar el detalle completo se vuelve a la ficha de Finanzas
  const conFicha = modo === "finanzas" && esAdmin;
  const abrir = useCallback((id) => (conFicha ? setFicha(id) : verDetalle(id)), [conFicha, verDetalle]);
  // Permite abrir una venta desde otra vista (tareas de Inicio, Cotizaciones...)
  const externa = useRef(null); // venta abierta desde otra pantalla: al cerrarla se vuelve allá
  useEffect(() => {
    if (abrirVentaId) { externa.current = abrirVentaId; abrir(abrirVentaId); onAbierta?.(); }
  }, [abrirVentaId, abrir, onAbierta]);
  const alCerrar = (id) => { if (externa.current === id) { externa.current = null; onVolver?.(); } };

  const activas = ventas.filter((v) => v.estado !== "anulada");
  const porCobrar = activas.reduce((s, v) => s + Number(v.total) - Number(v.monto_pagado), 0);
  const cuenta = (...e) => activas.filter((v) => e.includes(v.etapa)).length;
  const filtros = [...(FILTROS_MODO[modo] || FILTROS_MODO.comercial), ...(esAdmin ? ["por_revisar"] : []), "anuladas"];
  const conFaltantes = activas.filter((v) => v.respaldo?.faltan?.length).length;
  // Orden fijo por N° de venta, la más nueva arriba (la lista no se reordena al avanzar una venta)
  const nroV = (v) => Number(String(v.numero || "").replace(/\D/g, "")) || 0;
  const listadas = ventas.filter(FILTROS[filtro][1]).sort((a, b) => nroV(b) - nroV(a));
  // Ventas a las que les falta cedible o guía firmada: se despliegan bajo el botón rojo (no filtran la lista ni los totales)
  const faltantes = activas.filter((v) => v.respaldo?.faltan?.length).sort((a, b) => nroV(b) - nroV(a));
  const listActivas = listadas.filter((v) => v.estado !== "anulada");

  return (
    <>
      <div className="stats">
        <div className="stat-card"><div className="stat-label">Ventas{filtro !== "todas" ? ` · ${FILTROS[filtro][0].toLowerCase()}` : ""}</div><div className="stat-value">{listActivas.length}</div></div>
        {(() => { // Venta real desglosada: neto (lo que es de la empresa) + IVA (se cobra al cliente y se paga al SII cada mes)
          const neto = listActivas.reduce((s, v) => s + Number(v.subtotal || 0), 0); const tot = listActivas.reduce((s, v) => s + Number(v.total || 0), 0);
          return <div className="stat-card"><div className="stat-label">Ventas{filtro !== "todas" ? " del filtro" : ""}: total con IVA</div><div className="stat-value accent">{fmt(tot)}</div>
            <div className="mini">neto <b>{fmt(neto)}</b> + IVA <b>{fmt(tot - neto)}</b></div></div>; })()}
        {modo === "finanzas" && esAdmin && (() => {
          const iva = listActivas.reduce((s, v) => s + Number(v.total || 0) - Number(v.subtotal || 0), 0);
          return <div className="stat-card"><div className="stat-label">IVA de estas ventas (débito)</div><div className="stat-value" style={{ fontSize: 17 }}>{fmt(iva)}</div>
            <div className="mini">no es ganancia: va al SII (menos el IVA de las compras)</div></div>; })()}
        {esAdmin && modo === "finanzas"
          ? (() => { // Misma cuenta que el Inicio y la ficha: venta neta − compra real (o estimada) − gastos
            const u = listActivas.reduce((s, v) => s + (v.valores?.utilidad || 0), 0); const vn = listActivas.reduce((s, v) => s + (v.valores?.vendido || 0), 0);
            const est = listActivas.filter((v) => v.valores?.estimado).length;
            return <div className="stat-card"><div className="stat-label">Utilidad</div><div className="stat-value accent">{fmt(u)}</div>
              <div className="mini">{vn ? `${String(Math.round((u / vn) * 1000) / 10).replace(".", ",")}% · ` : ""}con compras y gastos reales{est ? ` (${est} venta(s) estimadas)` : ""}</div></div>; })()
          : <button type="button" className={`stat-card stat-clic ${filtro === "por_aceptar" ? "activo" : ""}`} onClick={() => setFiltro(filtro === "por_aceptar" ? "todas" : "por_aceptar")}><div className="stat-label">Por aceptar</div><div className="stat-value">{cuenta("registrada")}</div></button>}
        {modo === "finanzas" && <div className="stat-card"><div className="stat-label">Pagadas</div><div className="stat-value" style={{ color: "var(--success)", fontSize: 16 }}>{fmt(listActivas.reduce((s, v) => s + Number(v.monto_pagado || 0), 0))}</div>
          <div className="mini">{listActivas.filter((v) => v.estado_pago === "pagada").length} venta(s) pagadas{listActivas.some((v) => v.estado_pago === "parcial") ? ` · ${listActivas.filter((v) => v.estado_pago === "parcial").length} con pago parcial` : ""}</div></div>}
        {modo === "finanzas"
          ? <div className="stat-card"><div className="stat-label">Por cobrar</div><div className="stat-value" style={{ color: porCobrar > 0 ? "var(--danger)" : "var(--success)", fontSize: 16 }}>{fmt(porCobrar)}</div></div>
          : <button type="button" className={`stat-card stat-clic ${filtro === "en_compra" ? "activo" : ""}`} onClick={() => setFiltro(filtro === "en_compra" ? "todas" : "en_compra")}><div className="stat-label">En compra</div><div className="stat-value">{cuenta("aceptada")}</div></button>}
      </div>

      <div className="toolbar">
        <div className="search-wrap">
          <span className="search-icon">⌕</span>
          <input className="search-input" placeholder="Buscar por N°, ID, OC, cliente o factura..." value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
          {busqueda && <button type="button" className="search-clear" title="Borrar búsqueda" onClick={() => setBusqueda("")}>✕</button>}
        </div>
        <div className="chips">
          {filtros.map((k) => { const n = ventas.filter(FILTROS[k][1]).length; return (k === "todas" || n > 0 || filtro === k) && <button key={k} className={`chip ${filtro === k ? "activo" : ""}`} onClick={() => setFiltro(k)}>{FILTROS[k][0]}<span className="filtro-n">{n}</span></button>; })}
        </div>
        <select className="filter-select" value={periodo} onChange={(e) => setPeriodo(e.target.value)} title="Período de las ventas listadas">
          {PERIODOS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          <optgroup label="Por mes (cierre)">{ultimosMeses().map(([v, t]) => <option key={v} value={v}>{t}</option>)}</optgroup>
        </select>
        {modo === "finanzas" && (
          <select className="filter-select" value={filtroPago} onChange={(e) => setFiltroPago(e.target.value)}>
            <option value="">Todas</option>
            <option value="pendiente">Pendientes de pago</option>
            <option value="parcial">Pago parcial</option>
            <option value="pagada">Pagadas</option>
          </select>
        )}
        {conFaltantes > 0 && <button className={`chip chip-falta ${soloFaltan ? "activo" : ""}`} title="Ventas despachadas o facturadas sin la cedible o la guía firmada por el cliente"
          onClick={() => setSoloFaltan(!soloFaltan)}>⚠ Faltan doc. cedibles / guías ({conFaltantes})</button>}
        {puedeVender && modo === "comercial" && <button className="btn btn-primary" onClick={() => setNueva(true)}>+ Nueva venta</button>}
      </div>
      {soloFaltan && faltantes.length > 0 && <div className="aviso" style={{ marginTop: -4, marginBottom: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><strong>⚠ Ventas sin cedible o guía firmada ({faltantes.length})</strong>
          <button className="btn btn-sm" onClick={() => setSoloFaltan(false)}>Cerrar</button></div>
        {faltantes.map((v) => <div key={v.id} className="mini" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 4 }}>
          <button className="link" onClick={() => abrir(v.id)} title="Abrir la venta">{v.numero} · {v.cliente_nombre}</button>
          <span>falta: <strong>{v.respaldo.faltan.join(", ")}</strong></span>
          {v.fecha && <span>({fecha(v.fecha)})</span>}
          <button className="btn btn-sm" style={{ marginLeft: "auto" }} onClick={() => abrir(v.id)}>Ir a la venta →</button>
        </div>)}
        <div className="mini" style={{ marginTop: 6 }}>Abre la venta y sube la cedible o la guía firmada por el cliente en sus documentos.</div>
      </div>}
      <div className="mini" style={{ marginTop: -8, marginBottom: 10 }}>{modo === "operativo"
        ? "Cada venta muestra su avance y el siguiente paso: aceptar → comprar (cuadro de compra; ahí se confirma cuando llega todo) → hacer salir (cómo sale y quién la lleva) → cliente recibió, con los documentos de entrega en el mismo lugar."
        : modo === "finanzas" ? "Al entregarse, la venta pasa a cobranza; con la cedible firmada queda apta para factoring; al pagarse queda completada."
        : "Registra la venta, factúrala (filtro «Por facturar») y sigue su avance. La salida y la entrega las confirma Operativo; los documentos de entrega se suben en la misma venta."}</div>
      {esAdmin && revision?.cambios?.length > 0 && <RevisionDocumentos revision={revision} />}
      {modo === "finanzas" && folios.length > 0 && <AvisoFolios folios={folios} setFolios={setFolios} abrir={abrir} notify={notify} />}

      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Venta y cliente</th><th>{modo === "finanzas" ? "Orden de compra · ID" : "OC / ID"}</th><th>Estado</th><th>Total</th>{modo === "finanzas" && <th title="Neto, sin IVA: venta − costo (materiales + gastos) = utilidad">Resultado (neto)</th>}{modo === "finanzas" && <th title="Lo cobrado y lo que falta cobrar">Cobrado / falta</th>}{modo === "finanzas" && <th>Pago · vence</th>}{modo === "operativo" && <th>Compras</th>}<th></th></tr></thead>
          <tbody>
            {loading ? <tr className="empty-row"><td colSpan={10}><span className="spinner"></span>Cargando...</td></tr>
              : listadas.length === 0 ? <tr className="empty-row"><td colSpan={10}>// sin ventas en este filtro</td></tr>
              : listadas.map((v) => {
                const saldo = Number(v.total) - Number(v.monto_pagado);
                const vencida = v.estado !== "anulada" && saldo > 0 && v.fecha_vencimiento && v.fecha_vencimiento < new Date().toLocaleDateString("sv-SE");
                return (
                  <tr key={v.id} className={v.estado === "anulada" ? "fila-anulada" : ""}>
                    <td className="td-titulo"><div className="venta-titulo" style={{ fontSize: 14 }}><span className={v.estado === "anulada" ? "tachado" : ""}>{v.numero} · {v.cliente_nombre || "Sin cliente"}</span></div>
                      <div className="venta-sub" style={{ paddingLeft: 0 }}>{fecha(v.fecha)} · {v.empresa === "tactics" ? "Tactics" : "Kenott"}{v.documento ? ` · factura ${v.documento}` : ""}</div>
                      {modo === "finanzas" && v.estado !== "anulada" && <TiemposVenta v={v} />}
</td>
                    <td className="mini">{modo === "finanzas" ? <div className="oc-col">
                      <div><span>Orden de compra</span><b>{v.orden_compra_cliente || (v.oc_pendiente ? "pendiente" : "—")}</b></div>
                      <div><span>Fecha venta</span><b>{fecha(v.fecha)}</b></div>
                      {v.id_solicitud && <div><span>ID cliente</span><b className="id-solicitud">{v.id_solicitud}</b></div>}
                    </div> : <>{v.orden_compra_cliente || (v.oc_pendiente ? <span className="estado estado-warn">OC pendiente</span> : "—")}{v.id_solicitud && <div className="id-solicitud">ID {v.id_solicitud}</div>}</>}</td>
                    <td>{v.estado === "anulada" ? <Estado valor="anulada" /> : modo === "finanzas" ? <EstadoConFechas v={v} /> : <EstadoVenta v={v} />}{modo === "finanzas" && v.factorizada && <span className="badge-factoring" title="Factura cedida a factoring">🏦 Factorizada · {v.factorizada}</span>}</td>
                    <td className="price-cell">{fmt(v.total)}</td>
                    {modo === "finanzas" && <td>{v.valores ? <div className={`vcu ${v.valores.estimado ? "estimado" : ""}`} title={v.valores.estimado ? "Estimado: la compra aún no termina" : "Real"}>
                      <div><span>Venta</span><b>{fmt(v.valores.vendido)}</b></div>
                      <div><span>Costo</span><b>{fmt(v.valores.costo + v.valores.gastos)}</b></div>
                      <div className="vcu-u"><span>Utilidad{v.valores.estimado ? " est." : ""}</span><b style={{ color: v.valores.utilidad >= 0 ? "var(--success)" : "var(--danger)" }}>{fmt(v.valores.utilidad)} · {String(v.valores.pct).replace(".", ",")}%</b></div>
                    </div> : "—"}</td>}
                    {modo === "finanzas" && <td className="price-cell">{saldo <= 0.5 ? <span style={{ color: "var(--success)" }}>✓ cobrado</span>
                      : Number(v.monto_pagado) > 0 ? <><span style={{ color: "var(--success)" }}>{fmt(v.monto_pagado)}</span><div className="mini">falta {fmt(saldo)}</div></>
                      : <><span style={{ color: "var(--text3)" }}>$0</span><div className="mini">falta todo</div></>}</td>}
                    {modo === "finanzas" && <td>{(() => {
                      if (v.estado === "anulada") return <Estado valor="anulada" />;
                      if (v.estado_pago === "pagada") return <><span className="pago-chip pagada">✓ Pagada</span>{v.fecha_pago && <div className="fecha-bajo">{fecha(v.fecha_pago)}</div>}</>;
                      const dd = v.fecha_vencimiento ? Math.round((new Date(`${String(v.fecha_vencimiento).slice(0, 10)}T12:00:00`) - new Date(`${new Date().toLocaleDateString("sv-SE")}T12:00:00`)) / 864e5) : null;
                      return <><span className={`pago-chip ${vencida ? "vencida" : "pendiente"}`}>{vencida ? "Vencida" : v.estado_pago === "parcial" ? "Pago parcial" : "Pendiente"}</span>
                        {v.fecha_vencimiento && <div className="fecha-bajo">vence {fecha(v.fecha_vencimiento)}</div>}
                        {dd != null && <div className="fecha-bajo" style={{ color: dd < 0 ? "var(--danger)" : undefined }}>{dd < 0 ? `hace ${-dd} día(s)` : dd === 0 ? "hoy" : `en ${dd} día(s)`}</div>}</>;
                    })()}</td>}
                    {modo === "operativo" && <td>{["despachada", "entregada"].includes(v.etapa) ? <span className="estado-compras ec-ok">✓ Compras completas</span>
                      : (() => { const e = estadoCompras(v, v.compras); return <span className={`estado-compras ec-${e.clase}`} style={{ minWidth: 0 }}>{e.texto}{e.avance != null && <span className="ec-barra"><span style={{ width: `${Math.round(e.avance * 100)}%` }} /></span>}</span>; })()}</td>}
                    <td><div style={{ display: "flex", gap: 4, flexWrap: "nowrap" }}>
                      {(() => { // Despachada o entregada y facturada: el proceso terminó (solo falta el pago) → "Ver detalle"
                        const hacer = v.estado !== "anulada" && !v.respaldo?.completada && !(["despachada", "entregada"].includes(v.etapa) && v.estado_factura === "facturada");
                        if (conFicha) return <button className={`btn btn-sm ${hacer ? "btn-gestionar" : "btn-ghost"}`} onClick={() => abrir(v.id)} title="Números, cobro, factoring, gastos, compras y solicitudes de la venta">Ejecutar y revisar detalles</button>;
                        return <button className={`btn btn-sm ${hacer ? "btn-gestionar" : "btn-ghost"}`} onClick={() => verDetalle(v.id)}>{hacer ? "Gestionar" : "Ver detalle"}</button>; })()}
                    </div></td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>

      {nueva && <NuevaVenta clientes={clientes} notify={notify} onClose={() => setNueva(false)} onCreada={(v) => { setNueva(false); cargar(); verDetalle(v.id); }} />}
      {ficha && <FichaFinanzas ventaId={ficha} notify={notify} onCambio={cargar} onClose={() => { const id = ficha; setFicha(null); alCerrar(id); }} verCompleto={() => { const id = ficha; volverFicha.current = id; setFicha(null); verDetalle(id); }} />}
      {detalle && <DetalleVenta venta={detalle} modo={modo} esAdmin={esAdmin} verCompras={verCompras} verCobros={verCobros} puedeOperar={puedeOperar} puedeVender={puedeVender} notify={notify} irACompra={irACompra} onClose={() => { abierta.current = null; const volver = conFicha && volverFicha.current === detalle.id; volverFicha.current = null; setDetalle(null); if (volver) setFicha(detalle.id); else alCerrar(detalle.id); }} onCambio={() => { cargar(); verDetalle(detalle.id, { refrescar: true }); }} />}
    </>
  );
}

function NuevaVenta({ clientes, notify, onClose, onCreada }) {
  const productos = useProductos();
  const [items, setItems] = useState([]);
  const [form, setForm] = useState({ empresa: "kenott", cliente_id: "", cliente_nombre: "", id_solicitud: "", orden_compra_cliente: "", dias_credito: 30, pagada_al_contado: false, medio_pago: "efectivo", notas: "" });
  const cli = clientes.find((c) => String(c.id) === String(form.cliente_id));
  const tipo = cli?.tipo || "convenio";
  const [guardando, setGuardando] = useState(false);

  const guardar = async () => {
    setGuardando(true);
    try {
      const v = await conConfirmacion("/ventas", {
        ...form,
        cliente_id: form.cliente_id ? Number(form.cliente_id) : null,
        cliente_nombre: cli?.codigo === "P-001" ? form.cliente_nombre || null : null,
        dias_credito: form.pagada_al_contado ? 0 : Number(form.dias_credito),
        items: items.map((i) => ({ producto_id: i.producto_id, cantidad: Number(i.cantidad), precio: Number(i.precio) })),
      });
      notify(`✓ Venta ${v.numero} registrada`);
      onCreada(v);
    } catch (e) { notify(e.message, "danger"); }
    finally { setGuardando(false); }
  };

  return (
    <Modal titulo="// Nueva venta" onClose={onClose} ancho={720}
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={guardando || items.length === 0} onClick={guardar}>{guardando ? "Guardando..." : "Registrar venta"}</button>
      </>}>
      <div className="chips">
        {[["kenott", "Inversiones Kenott"], ["tactics", "Tactics Inversiones"]].map(([v, t]) => (
          <button key={v} className={`chip ${form.empresa === v ? "activo" : ""}`} onClick={() => setForm({ ...form, empresa: v })}>{form.empresa === v ? "● " : ""}{t}</button>
        ))}
      </div>
      <div className="fields-row">
        <div className="field">
          <label>Cliente</label>
          <select value={form.cliente_id} onChange={(e) => {
            // El plazo de pago viene de la ficha del cliente
            const c = clientes.find((x) => String(x.id) === e.target.value);
            setForm({ ...form, cliente_id: e.target.value, dias_credito: c ? c.plazo_pago_dias ?? 30 : 30 });
          }}>
            <option value="">— Sin cliente —</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.codigo ? `${c.codigo} · ` : ""}{c.nombre}</option>)}
          </select>
          {cli?.codigo === "P-001" && <input style={{ marginTop: 6 }} value={form.cliente_nombre} onChange={(e) => setForm({ ...form, cliente_nombre: e.target.value })} placeholder="Nombre del cliente para esta venta" />}
        </div>
        <div className="field">
          <label>ID del cliente o de la solicitud</label>
          <input value={form.id_solicitud} onChange={(e) => setForm({ ...form, id_solicitud: e.target.value })} placeholder={cli?.codigo && cli.codigo !== "P-001" ? `${cli.codigo} (del cliente)` : "Ej: 1422-20-COT26"} />
        </div>
      </div>
      <div className="fields-row">
        <div className="field">
          <label>N° orden de compra del cliente (si no hay OC, se identifica con el ID)</label>
          <input value={form.orden_compra_cliente} onChange={(e) => setForm({ ...form, orden_compra_cliente: e.target.value })} placeholder="Ej: 2401-55-SE26" />
        </div>
      </div>
      <div className="mini">Precio sugerido: <Estado valor={tipo} /> · lo puedes corregir por línea.</div>
      <ItemsEditor key={tipo} items={items} setItems={setItems} productos={productos} precioDe={(p) => precioSegun(p, tipo)} />
      <div className="mini">La factura no se pide ahora: Operativo acepta y compra, y cuando estén los productos se factura en Facturación.</div>
      <div className="fields-row">
        <label className="check">
          <input type="checkbox" checked={form.pagada_al_contado} onChange={(e) => setForm({ ...form, pagada_al_contado: e.target.checked })} />
          Pagada al contado
        </label>
        {form.pagada_al_contado ? (
          <div className="field">
            <label>Medio de pago</label>
            <select value={form.medio_pago} onChange={(e) => setForm({ ...form, medio_pago: e.target.value })}>
              {["efectivo", "transferencia", "tarjeta", "cheque"].map((m) => <option key={m}>{m}</option>)}
            </select>
          </div>
        ) : (
          <div className="field">
            <label>Plazo de pago (días){cli ? ` · ficha: ${cli.plazo_pago_dias ?? 30}${cli.base_vencimiento === "recepcion" ? " desde recepción" : ""}` : ""}</label>
            <input type="number" min="0" value={form.dias_credito} onChange={(e) => setForm({ ...form, dias_credito: e.target.value })} />
          </div>
        )}
      </div>
    </Modal>
  );
}

// Imprimir desde la venta: cotización, interna simple (costos), cuadro de compra y órdenes de compra
function ImprimirVenta({ venta, esAdmin, verCompras, notify }) {
  const [abierto, setAbierto] = useState(false);
  const hacer = (fn) => Promise.resolve().then(fn).catch((e) => notify(e.message, "danger"));
  const ordenes = async () => {
    const os = (await api(`/ordenes-compra?venta_id=${venta.id}`)).filter((o) => o.estado !== "anulada");
    if (!os.length) return notify("Esta venta aún no tiene órdenes de compra", "danger");
    imprimirHTML(nombreArchivo("Ordenes de compra", venta.numero, venta.cliente_nombre, venta.orden_compra_cliente ? `OC ${venta.orden_compra_cliente}` : ""), os.map((o, k) => `<div${k ? ' style="page-break-before:always"' : ""}>${cuerpoOrden(o)}</div>`).join(""));
  };
  if (!abierto) return <button className="btn btn-ghost" title="Cotización, interna simple, cuadro de compra u órdenes de compra" onClick={() => setAbierto(true)}>🖨 Imprimir ▸</button>;
  return (
    <span className="grupo-botones">
      {venta.cotizacion_id && <button className="btn btn-ghost btn-sm" onClick={() => hacer(() => imprimirPDF(`/cotizaciones/${venta.cotizacion_id}/pdf`, null, nombreArchivo("Cotizacion", venta.numero, venta.cliente_nombre)))}>Cotización</button>}
      {esAdmin && <button className="btn btn-ghost btn-sm" title="Cotizado, caso, venta, compra, 3 mejores proveedores y utilidad" onClick={() => hacer(() => imprimirInternaSimple(venta.id))}>Interna simple</button>}
      {verCompras && <button className="btn btn-ghost btn-sm" onClick={() => hacer(() => imprimirCuadro(venta.id, esAdmin))}>Cuadro de compra</button>}
      {verCompras && <button className="btn btn-ghost btn-sm" onClick={() => hacer(ordenes)}>Órdenes de compra</button>}
      <button className="link mini" title="Cerrar" onClick={() => setAbierto(false)}>✕</button>
    </span>
  );
}

// Hoja interna simple de la venta (no se entrega al cliente)
async function imprimirInternaSimple(ventaId) {
  const d = await api(`/ventas/${ventaId}/interna-simple`);
  const v = d.venta; const t = d.totales;
  const $ = (n) => (n == null ? "" : fmt(n));
  const prov = (o) => (o ? `<td${o.usado ? ' style="font-weight:bold"' : ""}>${h(o.proveedor)}</td><td class="num"${o.usado ? ' style="font-weight:bold"' : ""}>${$(o.precio)}</td>` : "<td></td><td></td>");
  const cuerpo = `<h1>Interna simple · ${h(v.numero)} · ${h(v.cliente || "Sin cliente")}</h1>
    <div class="sub">${[v.empresa === "tactics" ? "Tactics" : "Kenott", v.orden_compra_cliente ? `OC ${h(v.orden_compra_cliente)}` : "", v.id_solicitud ? `ID ${h(v.id_solicitud)}` : "", "NO ENTREGAR AL CLIENTE"].filter(Boolean).join(" · ")}</div>
    <table style="font-size:9px"><colgroup><col style="width:24px"><col><col style="width:52px"><col style="width:56px"><col style="width:56px"><col style="width:66px"><col style="width:52px"><col style="width:66px"><col style="width:52px"><col style="width:66px"><col style="width:52px"><col style="width:34px"><col style="width:62px"><col style="width:62px"><col style="width:58px"><col style="width:40px"></colgroup>
    <thead><tr><th class="num">N°</th><th>Producto cotizado</th><th class="cen">Caso</th><th class="num">P. venta</th><th class="num">P. compra</th><th>Proveedor 1</th><th class="num">$</th><th>Proveedor 2</th><th class="num">$</th><th>Proveedor 3</th><th class="num">$</th><th class="num">Cant.</th><th class="num">T. venta</th><th class="num">T. compra</th><th class="num">Utilidad</th><th class="num">%</th></tr></thead><tbody>
    ${d.filas.map((f) => `<tr${f.caso === "similar" ? ' style="background:#fff2cc"' : f.caso === "nuevo" ? ' style="background:#f8d7da"' : ""}><td class="num">${f.n}</td><td>${h(f.producto)}${f.parecido ? `<div class="mini">≈ precios de ${h(f.parecido)}</div>` : ""}</td><td class="cen">${h(f.caso_txt)}</td><td class="num">${$(f.precio)}</td><td class="num">${f.costo ? $(f.costo) : "sin precio"}</td>${[0, 1, 2].map((n) => prov(f.proveedores[n])).join("")}<td class="num">${f.cantidad}</td><td class="num">${$(f.total_venta)}</td><td class="num">${$(f.total_compra)}</td><td class="num"${f.utilidad < 0 ? ' style="color:#c00;font-weight:bold"' : ""}>${$(f.utilidad)}</td><td class="num">${f.margen ?? ""}</td></tr>`).join("")}
    </tbody></table>
    <div class="pie">Venta neta <strong>${fmt(t.venta)}</strong> · compra neta <strong>${fmt(t.compra)}</strong> · utilidad <strong>${fmt(t.utilidad)}</strong>${t.margen != null ? ` (${t.margen}%)` : ""}${t.sin_costo ? ` · ${t.sin_costo} línea(s) sin precio de compra no suman` : ""}</div>
    <div class="mini">En negrita, el proveedor de la línea. Caso: Exacto = mismo producto · Similar = equivalente · Sin catálogo = precio a mano. ≈ = el producto no tiene precios en el catálogo; se muestran los de un producto parecido.</div>`;
  imprimirHTML(nombreArchivo("Interna simple", v.numero, v.cliente_nombre || v.cliente, v.orden_compra_cliente ? `OC ${v.orden_compra_cliente}` : ""), cuerpo, { horizontal: true });
}

// Cambiar el producto de una línea de la venta (el cliente cambió de opinión). La cotización queda como se envió.
function CambiarProducto({ venta, indice, verCompras, notify, onClose, onHecho }) {
  const linea = venta.items[indice];
  const productos = useProductos();
  const [q, setQ] = useState("");
  const [elegido, setElegido] = useState(null);
  const [precio, setPrecio] = useState(String(Math.round(linea.precio)));
  const [cantidad, setCantidad] = useState(String(linea.cantidad));
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  // Medidas escritas distinto valen igual: 1 1/2 = 1.1/2 = 1-1/2 ; 1/2X1 = 1/2 X 1
  const norm = (x) => String(x).toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/(\d)X(\d)/g, "$1 X $2").replace(/(^|[^0-9A-Z./])(\d+)(?:\s+|-|\.)(\d+\/\d+)/g, "$1$2.$3").replace(/"/g, "");
  const palabras = norm(q.trim()).split(/\s+/).filter(Boolean);
  const lista = palabras.length ? productos.filter((p) => { const t = norm(`${p.codigo} ${p.nombre}`); return p.activo !== false && palabras.every((w) => t.includes(w)); }).slice(0, 25) : [];
  const guardar = async () => {
    if (!motivo.trim()) return notify("Escribe el motivo del cambio", "danger");
    setEnviando(true);
    try {
      const r = await api(`/ventas/${venta.id}/cambiar-producto`, { method: "POST", body: { indice, producto_id: elegido.id, precio, cantidad, motivo } });
      notify(`✓ ${linea.nombre} → ${elegido.nombre}${r.total_cambio ? ` · el total neto cambia ${r.total_cambio > 0 ? "+" : ""}${fmt(r.total_cambio)}` : ""}`);
      onHecho();
    } catch (e) { notify(e.message, "danger"); setEnviando(false); }
  };
  return (
    <Modal titulo="// Cambiar producto de la venta" onClose={onClose} ancho={680}
      footer={<>{elegido && <button className="btn btn-primary" disabled={enviando} onClick={guardar}>Cambiar producto</button>}<button className="btn btn-ghost" onClick={onClose}>Cancelar</button></>}>
      <div style={{ marginBottom: 10 }}>Ahora: <strong>{linea.nombre}</strong> <span className="mini">· {linea.cantidad} {linea.unidad} · {fmt(linea.precio)} c/u</span></div>
      <div className="mini" style={{ marginBottom: 10 }}>Úsalo cuando el cliente cambia de opinión. Cambia la venta y lo que hay que comprar; la cotización queda como se envió. Si la línea ya tiene orden de compra, primero anula o descarta esa orden.</div>
      {!elegido ? <>
        <input autoFocus className="input-mini" style={{ width: "100%", padding: "6px 8px", marginBottom: 6 }} placeholder="Buscar producto nuevo (ej. perno 1/2 1.1/2)" value={q} onChange={(e) => setQ(e.target.value)} />
        <div style={{ maxHeight: 320, overflowY: "auto" }}>
          {lista.map((p) => (
            <button key={p.id} className="fila-elegir" onClick={() => setElegido(p)}>
              <span>{p.nombre} <span className="mini">· N° {p.codigo} · {p.unidad}</span></span>
              {verCompras && <span className="mini">{Number(p.precio_compra) > 0 ? `${fmt(p.precio_compra)} ${p.proveedor || ""}` : "sin precio"}</span>}
            </button>
          ))}
          {palabras.length > 0 && !lista.length && <div className="mini">No hay productos con esas palabras. Si no existe, agrégalo primero en Catálogo.</div>}
        </div>
      </> : <>
        <div style={{ marginBottom: 8 }}>Nuevo: <strong>{elegido.nombre}</strong> <span className="mini">· {elegido.unidad}{verCompras ? ` · compra ${Number(elegido.precio_compra) > 0 ? fmt(elegido.precio_compra) : "sin precio"}` : ""}</span> <button className="link mini" onClick={() => setElegido(null)}>cambiar</button></div>
        <div className="fields-row">
          <div className="field"><label>Precio de venta c/u (neto)</label><input value={precio} onChange={(e) => setPrecio(e.target.value.replace(/[^\d]/g, ""))} /></div>
          <div className="field" style={{ maxWidth: 140 }}><label>Cantidad</label><input value={cantidad} onChange={(e) => setCantidad(e.target.value.replace(/[^\d.,]/g, "").replace(",", "."))} /></div>
        </div>
        <div className="field"><label>Motivo (queda en el historial)</label><input autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej.: el cliente pidió pernos de 1 1/2 en vez de 1 1/4" /></div>
        {Number(precio) * Number(cantidad) !== Number(linea.precio) * Number(linea.cantidad) && <div className="aviso">El total de la venta cambia {fmt(Number(precio) * Number(cantidad) - Number(linea.precio) * Number(linea.cantidad))} neto. Si ya hay factura, revisa la facturación.</div>}
      </>}
    </Modal>
  );
}

function DetalleVenta({ venta, modo, esAdmin, verCompras, verCobros, puedeOperar, puedeVender, notify, onClose, onCambio, irACompra }) {
  const [cuadro, setCuadro] = useState(false);
  const [cambiar, setCambiar] = useState(null); // índice de la línea a cambiar de producto
  const puedeCambiar = venta.estado !== "anulada" && (puedeVender || puedeOperar);
  const editaDatos = puedeVender && modo === "comercial";
  const [datos, setDatos] = useState({ plazo_pago_dias: venta.plazo_pago_dias ?? "", base_vencimiento: venta.base_vencimiento || "factura", orden_compra_cliente: venta.orden_compra_cliente || "", id_solicitud: venta.id_solicitud || "", cliente_id: venta.cliente_id || "" });
  const r = venta.resumen;
  const [clientes, setClientes] = useState([]);
  useEffect(() => { if (editaDatos) api("/clientes").then((l) => setClientes(Array.isArray(l) ? l : l?.clientes || [])).catch(() => {}); }, [editaDatos]);

  const accion = async (fn, ok) => {
    try { await fn(); notify(ok); onCambio(); } catch (e) { notify(e.message, "danger"); }
  };
  const [anulando, setAnulando] = useState(false);
  const [gastoNuevo, setGastoNuevo] = useState(false);
  const anular = () => setAnulando(true);
  const guardarDatos = () => {
    // El plazo solo se manda si cambió (recalcula el vencimiento)
    const { plazo_pago_dias, base_vencimiento, ...resto } = datos;
    const body = { ...resto };
    if (String(body.cliente_id || "") === String(venta.cliente_id || "")) delete body.cliente_id;
    if (String(plazo_pago_dias) !== String(venta.plazo_pago_dias ?? "") && plazo_pago_dias !== "") body.plazo_pago_dias = Number(plazo_pago_dias);
    if (base_vencimiento !== (venta.base_vencimiento || "factura")) body.base_vencimiento = base_vencimiento;
    accion(() => api(`/ventas/${venta.id}/datos`, { method: "PUT", body }), "✓ Datos guardados");
  };
  const cambioDatos = String(datos.plazo_pago_dias) !== String(venta.plazo_pago_dias ?? "") || datos.base_vencimiento !== (venta.base_vencimiento || "factura") || datos.orden_compra_cliente !== (venta.orden_compra_cliente || "") || datos.id_solicitud !== (venta.id_solicitud || "") || String(datos.cliente_id || "") !== String(venta.cliente_id || "");

  return (
    <Modal titulo={`// Venta ${venta.numero}`} onClose={onClose} ancho={780}
      footer={<>
        {esAdmin && venta.estado !== "anulada" && <button className="btn btn-danger" onClick={anular}>Anular venta</button>}
        {!esAdmin && (puedeOperar || puedeVender) && venta.estado !== "anulada" && <button className="btn btn-ghost" style={{ color: "var(--danger)" }}
          onClick={() => solicitarGerencia({ accion: "anular_venta", texto: `Anular la venta ${venta.numero} (${venta.cliente_nombre || ""}).`, venta_id: venta.id, notify, onHecho: onCambio })}>Solicitar anulación</button>}
        {anulando && <AnularVenta venta={venta} notify={notify} onClose={() => setAnulando(false)} onHecho={() => { setAnulando(false); onCambio(); }} />}
        {(puedeOperar || esAdmin) && venta.estado !== "anulada" && venta.etapa !== "registrada" && <button className="btn btn-gasto" onClick={() => setGastoNuevo(true)}>💲 Agregar gasto</button>}
        {gastoNuevo && <GastoVenta ventas={[venta]} notify={notify} onClose={() => setGastoNuevo(false)} onListo={() => { setGastoNuevo(false); onCambio(); }} inicial={{ venta_id: venta.id, empresa: venta.empresa }} />}
        <ImprimirVenta venta={venta} esAdmin={esAdmin} verCompras={verCompras} notify={notify} />
        {/* En compra, el acceso al cuadro está en el Siguiente paso; después queda solo este, para consultar */}
        {verCompras && venta.estado !== "anulada" && !(["registrada", "aceptada"].includes(venta.etapa) && puedeOperar) && <button className="btn btn-ghost" onClick={() => setCuadro(true)}>Cuadro de compra</button>}
        <button className="btn btn-ghost" onClick={onClose}>Cerrar</button>
      </>}>
      <SolicitudesPendientes venta_id={venta.id} esGerencia={esAdmin} notify={notify} onCambio={onCambio} />
      {venta.estado === "anulada" && venta.motivo_anulacion && <div className="aviso">Anulada{venta.anulada_por ? ` por ${venta.anulada_por}` : ""}{venta.anulada_fecha ? ` el ${fecha(venta.anulada_fecha)}` : ""}: {venta.motivo_anulacion}</div>}
      <div className="hist-meta">
        <span title="Fecha de la venta: define en qué mes se ve (cierre de mes). La OC del cliente y las facturas tienen sus propias fechas">{fecha(venta.fecha)}
          {esAdmin && venta.estado !== "anulada" && <button className="link mini" style={{ marginLeft: 4 }} onClick={async () => {
            const f = await pedirTexto(`Nueva fecha de la venta ${venta.numero} (AAAA-MM-DD). Solo cambia el mes en que se ve la venta; el IVA se calcula con las fechas de las facturas.`, { titulo: "Cambiar fecha de la venta", valor: String(venta.fecha).slice(0, 10) });
            if (!f) return;
            const motivo = await pedirTexto("¿Por qué se cambia? (queda en el historial)", { titulo: "Motivo", valor: "Se cotizó y registró en este mes" });
            if (!motivo) return;
            try { await api(`/ventas/${venta.id}/fecha`, { method: "PUT", body: { fecha: f.trim(), motivo } }); notify("✓ Fecha de la venta cambiada"); onCambio(); } catch (e) { notify(e.message, "danger"); }
          }}>✎</button>}</span>
        <span>{venta.cliente_nombre || "Sin cliente"}</span>
        {venta.id_solicitud && <span className="id-solicitud">ID {venta.id_solicitud}</span>}
        {venta.plazo_pago_dias != null && <span>Plazo {Number(venta.plazo_pago_dias) === 0 ? "contado" : `${venta.plazo_pago_dias} días desde ${venta.base_vencimiento === "recepcion" ? "la recepción" : "la factura"}`}</span>}
        {venta.fecha_vencimiento && <span>Vence {fecha(venta.fecha_vencimiento)}</span>}
        {venta.creado_por && <span>Por {venta.creado_por}</span>}
        {venta.orden_compra_cliente && <span>OC {venta.orden_compra_cliente}</span>}
        {venta.oc_pendiente && <span className="estado estado-warn" title="Se sabe que viene la OC, pero aún no llega">OC pendiente</span>}
        {venta.oc_pendiente && venta.estado !== "anulada" && editaDatos && <button className="btn btn-primary btn-sm" onClick={async () => {
          const oc = await pedirTexto(`N° de orden de compra de ${venta.numero}`, { titulo: "Registrar OC", placeholder: "Ej: 3385-400-SE26", obligatorio: true });
          if (oc) accion(() => api(`/ventas/${venta.id}/datos`, { method: "PUT", body: { orden_compra_cliente: oc } }), `✓ OC ${oc} registrada`);
        }}>Registrar OC</button>}
        <Estado valor={venta.empresa || "kenott"} /> {venta.estado === "anulada" && <Estado valor="anulada" />} {verCobros && <Estado valor={venta.estado_pago} />}
      </div>
      {venta.notas && <div className="mini">{venta.notas}</div>}
      <AccionesVenta venta={venta} puedeOperar={puedeOperar && modo !== "comercial"} puedeVender={puedeVender && modo !== "operativo"} esAdmin={esAdmin} notify={notify} onCambio={onCambio}
        abrirCuadro={verCompras ? () => setCuadro(true) : null} />
      {venta.estado !== "anulada" && editaDatos && (
        <div className="fields-row">
          <div className="field">
            <label>N° orden de compra del cliente</label>
            <input value={datos.orden_compra_cliente} onChange={(e) => setDatos({ ...datos, orden_compra_cliente: e.target.value })} />
          </div>
          <div className="field" style={{ maxWidth: 120 }}>
            <label>Plazo (días)</label>
            <input type="number" min="0" value={datos.plazo_pago_dias} onChange={(e) => setDatos({ ...datos, plazo_pago_dias: e.target.value })} />
          </div>
          <div className="field" style={{ maxWidth: 150 }}>
            <label>Desde</label>
            <select value={datos.base_vencimiento} onChange={(e) => setDatos({ ...datos, base_vencimiento: e.target.value })}>
              <option value="factura">la factura</option><option value="recepcion">la recepción</option>
            </select>
          </div>
          <div className="field">
            <label>Cliente</label>
            <select value={datos.cliente_id} onChange={(e) => { const c = clientes.find((x) => String(x.id) === e.target.value); setDatos({ ...datos, cliente_id: e.target.value, id_solicitud: c && /^\d+$/.test(c.codigo || "") && !(datos.id_solicitud || "").startsWith(c.codigo) ? c.codigo : datos.id_solicitud }); }}>
              <option value="">{venta.cliente_id ? "—" : `Sin asociar (${venta.cliente_nombre || "sin nombre"})`}</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.codigo ? `${c.codigo} · ` : ""}{c.nombre}</option>)}
            </select>
          </div>
          <div className="field">
            <label>ID del cliente o solicitud</label>
            <div style={{ display: "flex", gap: 6 }}>
              <input value={datos.id_solicitud} onChange={(e) => setDatos({ ...datos, id_solicitud: e.target.value })} />
              {cambioDatos && <button className="btn btn-success btn-sm" onClick={guardarDatos}>Guardar</button>}
            </div>
          </div>
        </div>
      )}
      <HistorialVenta venta={venta} />
      {(modo !== "operativo" || venta.facturas?.length > 0) && <PanelFacturas venta={venta} esAdmin={esAdmin} puedeVender={editaDatos || (puedeVender && modo === "finanzas" && esAdmin)} notify={notify} onCambio={onCambio} />}
      <div className="table-wrap">
        <table className="table table-compacta">
          <thead><tr><th>Producto</th><th>Cant.</th><th>Precio</th>{verCompras && <th>Costo</th>}{verCompras && <th>Proveedor</th>}<th>Total</th>{puedeCambiar && <th title="Si el cliente pide otro producto en vez de este">Cambio<div className="th-ayuda">Si el cliente pide otro producto</div></th>}</tr></thead>
          <tbody>
            {venta.items.map((i, k) => (
              <tr key={k}>
                <td>{i.complemento_de ? "↳ " : ""}{i.descripcion_cliente || i.nombre}{i.complemento_de && <div className="mini" style={{ color: "var(--accent)" }}>complemento de: {i.complemento_de} (sin precio, se compra aparte)</div>}{i.cambio && <div className="mini" title={`Cambiado el ${i.cambio.fecha}`}>antes: {i.cambio.antes}</div>}</td>
                <td className="mini">{i.cantidad} {i.unidad}</td>
                <td className="price-cell">{fmt(i.precio)}</td>
                {verCompras && <td className="price-cell compra">{fmt(i.costo)}</td>}
                {verCompras && <td className="mini">{i.proveedor || "—"}</td>}
                <td className="price-cell">{fmt(i.precio * i.cantidad)}</td>
                {puedeCambiar && <td><button className="link mini" title="El cliente pidió otro producto en vez de este: se elige el nuevo del catálogo, se recalcula precio y costo, y queda en el historial" onClick={() => setCambiar(k)}>⇄ cambiar producto</button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Totales subtotal={venta.subtotal} iva={venta.iva} total={venta.total} />
      {esAdmin && verCobros && r && (
        <div className="panel">
          <div className="panel-titulo">Utilidad de la venta</div>
          <div className="resumen-utilidad">
            <div><span className="stat-label">Margen bruto</span><strong>{fmt(r.margen)}</strong><span className="mini">{r.margen_pct}% del neto</span></div>
            <div><span className="stat-label">Gastos</span><strong>−{fmt(r.gastos)}</strong><span className="mini">{venta.gastos.length} registrados</span></div>
            <div><span className="stat-label">Utilidad</span><strong style={{ color: r.utilidad >= 0 ? "var(--success)" : "var(--danger)" }}>{fmt(r.utilidad)}</strong><span className="mini">con costo cotizado</span></div>
            {r.utilidad_real !== null && <div><span className="stat-label">Utilidad real</span><strong>{fmt(r.utilidad_real)}</strong><span className="mini">con lo comprado ({fmt(r.compras_real)})</span></div>}
          </div>
          {venta.gastos.length > 0 && (
            <table className="table table-compacta">
              <tbody>{venta.gastos.map((g) => (
                <tr key={g.id}><td className="mini">{fecha(g.fecha)}</td><td>{TIPOS_GASTO[g.tipo] || g.tipo}</td><td className="mini">{g.descripcion || ""}</td><td className="price-cell">{fmt(g.monto)}</td></tr>
              ))}</tbody>
            </table>
          )}
          <GastoRapido ventaId={venta.id} notify={notify} onCreado={onCambio} />
          {venta.ordenes.length > 0 && (
            <div className="mini">Órdenes de compra: {venta.ordenes.map((o) => (
              <button key={o.id} className="link" onClick={() => irACompra?.(o.id)}>{o.numero} {o.proveedor_nombre} ({o.estado})</button>
            ))}</div>
          )}
        </div>
      )}
      {verCompras && !verCobros && venta.ordenes?.length > 0 && (
        <div className="mini">Órdenes de compra: {venta.ordenes.map((o) => (
          <button key={o.id} className="link" onClick={() => irACompra?.(o.id)}>{o.numero} {o.proveedor_nombre} ({o.estado})</button>
        ))}</div>
      )}
      {verCobros && <PagosPanel
        key={venta.monto_pagado}
        doc={venta}
        tipo="cobro"
        onRegistrar={(body) => accion(() => api(`/ventas/${venta.id}/cobros`, { method: "POST", body }), "✓ Cobro registrado")}
        onEliminar={esAdmin ? async (p) => (await confirmar("¿Eliminar este cobro?", { titulo: "Eliminar cobro", boton: "Eliminar", peligro: true })) && accion(() => api(`/pagos/${p.id}`, { method: "DELETE" }), "Cobro eliminado") : null}
      />}
      {cambiar != null && <CambiarProducto venta={venta} indice={cambiar} verCompras={verCompras} notify={notify} onClose={() => setCambiar(null)} onHecho={() => { setCambiar(null); onCambio(); }} />}
      {cuadro && <CuadroCompra ventaId={venta.id} esAdmin={esAdmin} notify={notify} irACompra={irACompra} onClose={() => { setCuadro(false); onCambio(); }} />}
    </Modal>
  );
}

// Agregar un gasto (flete, combustible, comisión) asociado a la venta
// Fechas de la venta en la lista de Finanzas: venta → entrega → pago, y cuántos días lleva (o tomó) el pedido
function TiemposVenta({ v }) {
  const hoy = new Date().toLocaleDateString("sv-SE");
  const pagada = v.estado_pago === "pagada";
  const fin = pagada ? (v.fecha_pago || hoy) : hoy;
  const dias = Math.max(0, Math.round((new Date(String(fin).slice(0, 10) + "T12:00:00") - new Date(String(v.fecha).slice(0, 10) + "T12:00:00")) / 864e5));
  return <div className="mini" style={{ color: "var(--text3)" }}><b>{pagada ? `${dias} día(s) de la venta al pago` : `lleva ${dias} día(s)`}</b></div>;
}

// Finanzas: cada estado con su fecha debajo (entrega, factura, pago)
function EstadoConFechas({ v }) {
  const r = v.respaldo || {};
  const celda = (chip, f, k) => <div key={k} className="chip-fecha">{chip}<div className="fecha-bajo">{f ? fecha(f) : "\u00a0"}</div></div>;
  return <div className="etapa-chips con-fechas">
    {celda(<Etapa valor={v.etapa} />, v.etapa === "entregada" ? v.entrega_fecha : v.etapa === "despachada" ? v.despacho_fecha : null, "e")}
    {v.etapa !== "registrada" && celda(<EstadoFactura valor={v.estado_factura} />, v.fecha_factura, "f")}
    {r.completada && celda(<span className="estado estado-ok">✓ Completada</span>, null, "c")}
    {r.gerencia && celda(r.gerencia.cerrada ? <span className="estado estado-ok" style={{ background: "#2f7d4f", color: "#fff" }}>✓ Cerrada</span> : <span className="estado estado-warn">Gerencia: pendiente</span>, r.gerencia.cerrada ? r.gerencia.fecha : null, "g")}
  </div>;
}

function GastoRapido({ ventaId, notify, onCreado }) {
  const [form, setForm] = useState({ tipo: "flete", monto: "", descripcion: "" });
  const [enviando, setEnviando] = useState(false);
  const guardar = async () => {
    setEnviando(true);
    try {
      if (!(await conAvisoDuplicado((ok) => api("/gastos", { method: "POST", body: { ...form, monto: Number(form.monto), venta_id: ventaId, confirmar_duplicado: ok } })))) return;
      notify("✓ Gasto agregado");
      setForm({ tipo: "flete", monto: "", descripcion: "" });
      onCreado();
    } catch (e) { notify(e.message, "danger"); }
    finally { setEnviando(false); }
  };
  return (
    <div className="pago-form">
      <select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
        {Object.entries(TIPOS_GASTO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <input type="number" placeholder="Monto" value={form.monto} onChange={(e) => setForm({ ...form, monto: e.target.value })} />
      <input placeholder="Detalle (opcional)" value={form.descripcion} onChange={(e) => setForm({ ...form, descripcion: e.target.value })} />
      <button className="btn btn-ghost btn-sm" disabled={enviando || !(Number(form.monto) > 0)} onClick={guardar}>+ Gasto</button>
    </div>
  );
}


// Gerencia: resultado de la revisión automática de las fotos ya subidas (factura / guía · original / cedible · recepcionada)
function RevisionDocumentos({ revision }) {
  const [abierto, setAbierto] = useState(false);
  return <div className="panel" style={{ marginBottom: 10 }}>
    <button className="link" onClick={() => setAbierto(!abierto)}>{abierto ? "▾" : "▸"} Revisión de fotos de documentos ({fecha(revision.fecha)}): {revision.revisadas} revisadas, {revision.cambios.length} reclasificadas</button>
    {abierto && <ul className="mini" style={{ margin: "6px 0 0 18px" }}>
      {revision.cambios.map((c, i) => <li key={i}><b>{c.venta}</b> · N° {c.folio}: {c.antes} → <b>{c.despues}</b></li>)}
    </ul>}
    {abierto && <div className="mini" style={{ marginTop: 4 }}>Recuerda: tanto la factura como la guía tienen copia original y cedible; la cedible firmada (con acuse de recibo) es la que respalda la entrega. Si alguna quedó mal, ábrela en la venta y usa "cambiar tipo".</div>}
  </div>;
}

// Estado de la venta en una sola fila: ENTREGADA · FACTURADA · COMPLETADA · GERENCIA, y qué falta para completar
function EstadoVenta({ v }) {
  const r = v.respaldo || {};
  return <div className="etapa-chips">
    <Etapa valor={v.etapa} />
    {v.etapa !== "registrada" && <EstadoFactura valor={v.estado_factura} />}
    {v.estado_pago === "pagada" && !r.completada && <span className="estado estado-ok">Pagada</span>}
    {r.completada ? <span className="estado estado-ok">✓ Completada</span> : r.faltan?.length ? <BadgeRespaldo respaldo={r} /> : null}
    {r.gerencia && (r.gerencia.cerrada
      ? <span className="estado estado-ok" style={{ background: "#2f7d4f", color: "#fff" }} title={`${r.gerencia.por} · ${fecha(r.gerencia.fecha)}${r.gerencia.nota ? ` · ${r.gerencia.nota}` : ""}`}>✓ Cerrada por gerencia</span>
      : <span className="estado estado-warn">Gerencia: pendiente</span>)}
    {/* Lo que falta para completar: el pago en rojo (entrega y factura ya se ven en sus propios avisos) */}
    {(r.para_completar || []).filter((x) => x.startsWith("pago")).map((x) => <span key={x} className="estado estado-danger" title="Falta que el cliente pague">{x.includes("saldo") ? `Pago pendiente ${x.slice(x.indexOf("("))}` : "Pago pendiente"}</span>)}
  </div>;
}

// Folios que faltan en la numeración: cada uno dice entre qué ventas cae (o en qué venta anulada está) y se abre con un clic
function AvisoFolios({ folios, setFolios, abrir, notify }) {
  const saltos = folios.filter((a) => a.tipo === "salto" && a.items?.length);
  const otros = folios.filter((a) => !(a.tipo === "salto" && a.items?.length));
  const Ir = ({ r }) => r ? <button className="link" onClick={() => abrir(r.venta_id)} title="Abrir esta venta">{r.folio ? `N° ${r.folio} · ` : ""}{r.venta} {r.cliente}{r.fecha ? ` (${fecha(r.fecha)})` : ""}</button> : <span className="mini">—</span>;
  const revisado = async (a, n) => {
    try {
      await api("/ventas/folios-revisados", { method: "POST", body: { empresa: a.empresa, doc: a.doc, n } });
      setFolios((xs) => xs.map((x) => x === a ? { ...x, items: x.items.filter((i) => i.n !== n) } : x));
      notify(`✓ ${a.nombre} N° ${n} marcada como revisada: no se vuelve a avisar`);
    } catch (e) { notify(e.message, "danger"); }
  };
  const agregarGuia = async (a, i) => {
    try {
      await api(`/ventas/${i.antes.venta_id}/agregar-guia`, { method: "POST", body: { n: i.n } });
      setFolios((xs) => xs.map((x) => x === a ? { ...x, items: x.items.filter((y) => y.n !== i.n) } : x));
      notify(`✓ Guía ${i.n} agregada a ${i.antes.venta}. Sube su foto en la venta (Entrega → ＋ recepción)`);
    } catch (e) { notify(e.message, "danger"); }
  };
  if (!saltos.length && !otros.length) return null;
  return <div className="aviso" style={{ marginBottom: 10 }}>
    {otros.map((a, k) => <div key={"o" + k}>⚠ {a.texto}</div>)}
    {saltos.map((a, k) => <div key={"s" + k} style={{ marginTop: k || otros.length ? 8 : 0 }}>
      <strong>⚠ {a.quien}: faltan en el sistema {a.items.length === 1 ? "el número" : "los números"} {a.items.map((i) => i.n).join(", ")}</strong>
      {a.items.map((i) => <div key={i.n} className="mini" style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginTop: 3, paddingLeft: 14 }}>
        <span>N° {i.n}:</span>
        {i.anulada ? <>está en la venta anulada <Ir r={i.anulada} /></>
          : i.antes && i.despues && i.antes.venta_id === i.despues.venta_id
            ? <>seguramente es de <button className="link" onClick={() => abrir(i.antes.venta_id)}>{i.antes.venta} {i.antes.cliente}</button> (esa venta tiene la N° {i.antes.folio} y la N° {i.despues.folio}, pero no la {i.n})
              {a.doc === "guia" && <button className="btn btn-sm btn-primary" onClick={() => agregarGuia(a, i)}>Es de {i.antes.venta}: agregarla</button>}</>
            : <>cae entre <Ir r={i.antes} /> y <Ir r={i.despues} /></>}
        <button className="btn btn-sm" style={{ marginLeft: "auto" }} onClick={() => revisado(a, i.n)} title="Ya lo revisé (por ejemplo, anulado en el SII): no avisar más">✓ Revisado</button>
      </div>)}
    </div>)}
    <div className="mini" style={{ marginTop: 8 }}>Toca una venta para abrirla y revisar. Si el documento es de esa venta, súbelo ahí («Ejecutar y revisar» → Factura / Guía). Si se anuló en el SII, marca «✓ Revisado».</div>
  </div>;
}
