// Finanzas · resumen de las ventas del período: terminadas (números reales), en ejecución (estimados),
// por cobrar y anuladas. Cada recuadro abre su lista y cada venta su ficha de Finanzas.
import { useState, useEffect, useCallback } from "react";
import { api, fmt, fecha, hoyISO } from "./lib";

const lunesDe = (iso) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
const menosDias = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
export const PERIODOS_INICIO = [
  ["semana", "Esta semana", (h) => lunesDe(h)],
  ["mes", "Este mes", (h) => `${h.slice(0, 8)}01`],
  ["30", "Últimos 30 días", (h) => menosDias(h, 30)],
  ["90", "Últimos 3 meses", (h) => menosDias(h, 90)],
  ["anio", "Todo el año", (h) => `${h.slice(0, 4)}-01-01`],
];
const ETAPA = { registrada: "Nueva", aceptada: "En compra", lista: "Lista para salir", despachada: "Despachada", entregada: "Entregada" };

export default function ResumenVentas({ notify, irA }) {
  const [periodo, setPeriodo] = useState(() => { try { return localStorage.getItem("resumen_ventas_periodo") || "anio"; } catch { return "anio"; } });
  const [d, setD] = useState(null);
  const [grupo, setGrupo] = useState(null);
  const cargar = useCallback(async () => {
    const hoy = hoyISO();
    const desde = (PERIODOS_INICIO.find(([v]) => v === periodo) || PERIODOS_INICIO[4])[2](hoy);
    try { setD(await api(`/ventas/resumen-periodo?desde=${desde}&hasta=${hoy}`)); } catch (e) { notify(e.message, "danger"); }
  }, [periodo, notify]);
  useEffect(() => { cargar(); }, [cargar]);
  const elegir = (v) => { setPeriodo(v); try { localStorage.setItem("resumen_ventas_periodo", v); } catch { /* */ } };
  const r = d?.resumen;
  const pct = (u, v) => (v ? `${String(Math.round((u / v) * 1000) / 10).replace(".", ",")}%` : "—");
  const lista = d && grupo ? d.items.filter((x) => (grupo === "ventas" ? x.grupo !== "anuladas" : grupo === "por_cobrar" ? x.grupo !== "anuladas" && x.saldo > 0.5 : x.grupo === grupo)) : [];
  const caja = (g, titulo, cuerpo, clase = "") => <button type="button" className={`embudo-caja ${clase} ${grupo === g ? "activa" : ""}`} onClick={() => setGrupo(grupo === g ? null : g)}>{titulo}{cuerpo}</button>;

  return (
    <div className="panel embudo">
      <div className="panel-titulo" style={{ fontSize: 14, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
        <span>💼 Ventas del período {r && <span className="mini">· utilidad total {fmt(r.ventas.utilidad)} ({pct(r.ventas.utilidad, r.ventas.vendido)})</span>}</span>
        <span className="chips" style={{ margin: 0 }}>{PERIODOS_INICIO.map(([v, t]) => <button key={v} className={`chip ${periodo === v ? "activo" : ""}`} onClick={() => elegir(v)}>{t}</button>)}</span>
      </div>
      {!r ? <div className="mini"><span className="spinner"></span>Cargando…</div> : <>
        <div className="embudo-cajas ventas-cajas">
          {caja("ventas", <><span className="embudo-n">{r.ventas.cantidad}</span><span className="embudo-t">Ventas</span></>,
            <span className="mini">{fmt(r.ventas.vendido)} neto (sin IVA)</span>)}
          {caja("terminadas", <><span className="embudo-n">{r.terminadas.cantidad}</span><span className="embudo-t">Terminadas (real)</span></>,
            <span className="mini caja-numeros">venta {fmt(r.terminadas.vendido)}<br />compra {fmt(r.terminadas.costo)} · gastos {fmt(r.terminadas.gastos)}<br /><b>utilidad {fmt(r.terminadas.utilidad)} ({pct(r.terminadas.utilidad, r.terminadas.vendido)})</b></span>, "success")}
          {caja("ejecucion", <><span className="embudo-n">{r.ejecucion.cantidad}</span><span className="embudo-t">En ejecución · <i>estimado</i></span></>,
            <span className="mini caja-numeros">venta {fmt(r.ejecucion.vendido)}<br />costo est. {fmt(r.ejecucion.costo)} · gastos {fmt(r.ejecucion.gastos)}<br /><b>utilidad est. {fmt(r.ejecucion.utilidad)} ({pct(r.ejecucion.utilidad, r.ejecucion.vendido)})</b></span>, "warn estimado")}
          {caja("por_cobrar", <><span className="embudo-n">{r.por_cobrar.cantidad}</span><span className="embudo-t">Por cobrar</span></>,
            <span className="mini">{fmt(r.por_cobrar.saldo)} con IVA{r.por_cobrar.vencido > 0 ? <b style={{ color: "var(--danger)" }}> · vencido {fmt(r.por_cobrar.vencido)}</b> : ""}</span>, r.por_cobrar.vencido > 0 ? "danger" : "")}
          {caja("anuladas", <><span className="embudo-n">{r.anuladas.cantidad}</span><span className="embudo-t">Anuladas</span></>, <span className="mini">no suman</span>)}
        </div>
        {!grupo && <div className="mini">Venta, costo, gastos y utilidad son <b>netos, sin IVA</b>; lo <b>por cobrar</b> es el total <b>con IVA</b> que paga el cliente (el IVA no es ganancia: se paga al SII cada mes; ver pestaña IVA). Toca un recuadro para ver sus ventas; «Ejecutar y revisar» abre la ficha con cobro, factoring, gastos y compras. Lo <i>estimado</i> se calcula con lo comprado + pedido + lo que falta según lo cotizado.</div>}
        {grupo && <div className="table-wrap" style={{ marginTop: 8 }}>
          {lista.length === 0 ? <div className="mini">No hay ventas en este grupo.</div> : <table className="table table-compacta">
            <thead><tr><th>Venta</th><th>Cliente</th><th>Fecha</th><th>Etapa</th><th style={{ textAlign: "right" }}>Venta<div className="mini" style={{ textTransform: "none" }}>neto, sin IVA</div></th><th style={{ textAlign: "right" }}>Costo<div className="mini" style={{ textTransform: "none" }}>neto, sin IVA</div></th><th style={{ textAlign: "right" }}>Gastos<div className="mini" style={{ textTransform: "none" }}>neto, sin IVA</div></th><th style={{ textAlign: "right" }}>Utilidad<div className="mini" style={{ textTransform: "none" }}>neto, sin IVA</div></th><th style={{ textAlign: "right" }}>Saldo por cobrar<div className="mini" style={{ textTransform: "none" }}>total con IVA</div></th><th></th></tr></thead>
            <tbody>{lista.map((x) => { const v = x.valores; return <tr key={x.id} className={x.grupo === "anuladas" ? "fila-anulada" : ""}>
              <td className="id-cell">{x.numero}<div className="mini">{x.empresa === "tactics" ? "Tactics" : "Kenott"}</div></td><td>{x.cliente || "—"}</td>
              <td className="mini">{fecha(x.fecha)}<div>{x.dias} día(s)</div></td><td className="mini">{x.grupo === "anuladas" ? "Anulada" : ETAPA[x.etapa] || x.etapa}{x.estado_factura !== "facturada" && x.grupo !== "anuladas" ? <div>sin facturar</div> : null}</td>
              <td className="price-cell">{v ? fmt(v.vendido) : "—"}</td><td className="price-cell">{v ? fmt(v.costo) : "—"}{v?.estimado && <div className="mini">estimado</div>}</td>
              <td className="price-cell">{v ? fmt(v.gastos) : "—"}</td>
              <td className="price-cell" style={{ color: v && v.utilidad < 0 ? "var(--danger)" : undefined }}>{v ? fmt(v.utilidad) : "—"}{v && <div className="mini">{String(v.pct).replace(".", ",")}%{v.estimado ? " est." : ""}</div>}</td>
              <td className="price-cell" style={{ color: x.vencida ? "var(--danger)" : undefined }}>{x.grupo === "anuladas" ? "—" : fmt(x.saldo)}{x.vencida && <div className="mini">vencido</div>}</td>
              <td>{x.grupo !== "anuladas" && <button className="btn btn-ghost btn-sm" onClick={() => irA("ventas", x.id)}>Ejecutar y revisar →</button>}</td>
            </tr>; })}</tbody>
          </table>}
          {lista.length > 0 && <div className="mini" style={{ marginTop: 6 }}>Venta, costo, gastos y utilidad: <b>neto, sin IVA</b>. Saldo por cobrar: <b>total con IVA</b> (lo que el cliente debe pagar).</div>}
        </div>}
      </>}
    </div>
  );
}
