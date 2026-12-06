import { useState, useEffect, useCallback } from "react";
import { Cargando } from "./ui";
import { api, fmt, hoyISO } from "./lib";

// Utilidad por cliente y por proveedor, ahorro frente a la opción 2 y precio cotizado vs. pagado
export default function Reportes({ notify }) {
  const [desde, setDesde] = useState(`${hoyISO().slice(0, 4)}-01-01`);
  const [hasta, setHasta] = useState(hoyISO());
  const [data, setData] = useState(null);

  const cargar = useCallback(async () => {
    setData(null);
    try { setData(await api(`/dashboard/reportes?desde=${desde}&hasta=${hasta}`)); }
    catch (e) { notify(e.message, "danger"); }
  }, [desde, hasta, notify]);
  useEffect(() => { cargar(); }, [cargar]);

  const t = data?.totales;
  const PER = [["semana", "Esta semana"], ["mes", "Este mes"], ["mes_ant", "Mes anterior"], ["3m", "Últimos 3 meses"], ["anio", "Este año"]];
  const elegir = (k) => {
    const h = hoyISO(); const d = new Date(`${h}T12:00:00`);
    const iso = (x) => x.toISOString().slice(0, 10);
    if (k === "semana") { const l = new Date(d); l.setDate(d.getDate() - ((d.getDay() + 6) % 7)); setDesde(iso(l)); setHasta(h); }
    else if (k === "mes") { setDesde(`${h.slice(0, 8)}01`); setHasta(h); }
    else if (k === "mes_ant") { const p = new Date(d.getFullYear(), d.getMonth() - 1, 1, 12); const u = new Date(d.getFullYear(), d.getMonth(), 0, 12); setDesde(iso(p)); setHasta(iso(u)); }
    else if (k === "3m") { const p = new Date(d); p.setMonth(d.getMonth() - 3); setDesde(iso(p)); setHasta(h); }
    else { setDesde(`${h.slice(0, 4)}-01-01`); setHasta(h); }
  };
  const activo = (() => {
    const h = hoyISO();
    if (hasta === h && desde === `${h.slice(0, 4)}-01-01`) return "anio";
    if (hasta === h && desde === `${h.slice(0, 8)}01`) return "mes";
    return null;
  })();
  const pctDe = (x) => (t.neto ? `${String(Math.round((x / t.neto) * 1000) / 10).replace(".", ",")}% del neto` : "");
  const Caja = ({ titulo, valor, color, sub, iva, conIva }) => <div className="stat-card rep-caja">
    <div className="stat-label">{titulo}</div><div className="stat-value" style={{ fontSize: 19, color }}>{fmt(valor)}</div>
    {sub && <div className="mini">{sub}</div>}
    {iva != null && <div className="rep-iva">con IVA <b>{fmt(conIva)}</b> · IVA <b>{fmt(iva)}</b></div>}
  </div>;
  return (
    <>
      <div className="rep-periodo">
        <span className="chips" style={{ margin: 0 }}>{PER.map(([k, x]) => <button key={k} className={`chip ${activo === k ? "activo" : ""}`} onClick={() => elegir(k)}>{x}</button>)}</span>
        <span className="rep-fechas">
          <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} aria-label="Desde" /> → <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} aria-label="Hasta" />
        </span>
      </div>
      {!data ? <Cargando /> : <>
        <div className="mini" style={{ margin: "0 0 8px" }}>Montos <b>netos (sin IVA)</b> arriba; debajo de cada uno, el monto con IVA y su IVA. La utilidad usa lo realmente comprado{t.estimadas ? ` (y lo estimado de ${t.estimadas} venta(s) que aún compran)` : ""}.</div>
        <div className="kpis rep-kpis">
          <Caja titulo="Ventas (neto)" valor={t.neto} color="var(--accent)" sub={`${t.ventas} venta(s)`} iva={t.iva_ventas} conIva={t.total} />
          <Caja titulo="Materiales (compras)" valor={t.materiales} sub={`${pctDe(t.materiales)}${t.materiales_estimado ? ` · incluye ${fmt(t.materiales_estimado)} estimado` : ""} · cotizado ${fmt(t.costo_cotizado)}`} iva={t.iva_compras} conIva={t.compras_con_iva} />
          <Caja titulo="Margen (venta − materiales)" valor={t.margen} sub={pctDe(t.margen)} />
          <Caja titulo="Gastos de ventas" valor={t.gastos_ventas} sub="flete, combustible, pionetas, comisiones…" iva={t.iva_gastos_ventas} conIva={t.gastos_ventas + t.iva_gastos_ventas} />
          <Caja titulo="Gastos generales" valor={t.gastos_generales} sub="no asociados a una venta" iva={t.iva_gastos_generales} conIva={t.gastos_generales + t.iva_gastos_generales} />
          <Caja titulo="Utilidad" valor={t.utilidad} color={t.utilidad >= 0 ? "var(--success)" : "var(--danger)"} sub={`${pctDe(t.utilidad)} · ventas − materiales − todos los gastos`} />
        </div>
        <div className="rep-ivabox">
          <b>IVA del período (aprox.)</b>
          <span>débito ventas <b>{fmt(t.iva_ventas)}</b></span><span>− crédito compras <b>{fmt(t.iva_compras)}</b></span><span>− crédito gastos <b>{fmt(t.iva_gastos_ventas + t.iva_gastos_generales)}</b></span>
          <span>= <b style={{ color: t.iva_neto > 0 ? "var(--danger)" : "var(--success)" }}>{t.iva_neto > 0 ? `a pagar ${fmt(t.iva_neto)}` : `a favor ${fmt(-t.iva_neto)}`}</b></span>
          <span className="mini">por fecha de venta; el IVA oficial de cada mes está en la pestaña IVA</span>
        </div>
        <div className="dash-grid">
          <div className="panel">
            <div className="panel-titulo">Utilidad por cliente</div>
            {data.por_cliente.length === 0 ? <div className="mini">Sin ventas en el período</div> : (
              <table className="table table-compacta">
                <thead><tr><th>Cliente</th><th>Ventas</th><th>Neto</th><th>Margen</th><th>Gastos</th><th>Utilidad</th></tr></thead>
                <tbody>{data.por_cliente.map((c) => (
                  <tr key={c.cliente}><td>{c.cliente}</td><td className="mini">{c.ventas}</td><td className="price-cell">{fmt(c.neto)}</td><td className="price-cell">{fmt(c.margen)}</td><td className="price-cell compra">{fmt(c.gastos)}</td><td className="price-cell">{fmt(c.utilidad)}</td></tr>
                ))}</tbody>
              </table>
            )}
          </div>
          <div className="panel">
            <div className="panel-titulo">Compras por proveedor</div>
            {data.por_proveedor.length === 0 ? <div className="mini">Sin ventas en el período</div> : (
              <table className="table table-compacta">
                <thead><tr><th>Proveedor</th><th>Compra</th><th>Venta</th><th>Margen</th><th title="Lo que se ahorró por comprarle a este proveedor y no a la opción 2 de cada producto">Ahorro vs. opción 2</th></tr></thead>
                <tbody>{data.por_proveedor.map((p) => (
                  <tr key={p.proveedor}><td>{p.proveedor}</td><td className="price-cell compra">{fmt(p.compra)}</td><td className="price-cell">{fmt(p.venta)}</td><td className="price-cell">{fmt(p.margen)}</td><td className="price-cell">{fmt(p.ahorro_vs_opcion2)}</td></tr>
                ))}</tbody>
              </table>
            )}
          </div>
        </div>
        <div className="panel">
          <div className="panel-titulo">Precio cotizado vs. pagado real <span className="mini">(órdenes de compra recibidas: sirve para detectar precios desactualizados)</span></div>
          {data.diferencias.length === 0 ? <div className="mini">Sin diferencias en el período</div> : (
            <table className="table table-compacta">
              <thead><tr><th>Venta</th><th>Orden</th><th>Proveedor</th><th>Producto</th><th>Cant.</th><th>Cotizado</th><th>Pagado</th><th>Diferencia</th></tr></thead>
              <tbody>{data.diferencias.map((d, i) => (
                <tr key={i}><td className="id-cell">{d.venta}</td><td className="id-cell">{d.orden}</td><td className="mini">{d.proveedor}</td><td>{d.producto}</td><td className="mini">{d.cantidad}</td><td className="price-cell compra">{fmt(d.cotizado)}</td><td className="price-cell compra">{fmt(d.pagado)}</td><td className="price-cell" style={{ color: d.diferencia > 0 ? "var(--danger)" : "var(--success)" }}>{d.diferencia > 0 ? "+" : ""}{fmt(d.diferencia)}</td></tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </>}
    </>
  );
}
