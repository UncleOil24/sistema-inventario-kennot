import { useState, useEffect } from "react";
import { api, fmt, fecha } from "./lib";
import { Cargando } from "./ui";

// Libro de documentos emitidos: facturas, guías y notas de crédito de cada empresa, con su venta, estado y fotos.
// Avisa folios repetidos, saltos de numeración y guías sin factura fuera de plazo.
const NOMBRE = { factura: "Factura", guia: "Guía", nota_credito: "Nota de crédito" };
export default function LibroDocumentos({ notify, verVenta }) {
  const [empresa, setEmpresa] = useState("kenott");
  const [tipo, setTipo] = useState("");
  const [d, setD] = useState(null);
  useEffect(() => { setD(null); api(`/ventas/libro-documentos?empresa=${empresa}`).then(setD).catch((e) => notify(e.message, "danger")); }, [empresa, notify]);
  const lista = (d?.documentos || []).filter((x) => !tipo || x.tipo === tipo);
  return (
    <div>
      <div className="toolbar">
        <div className="chips">
          {[["kenott", "Kenott"], ["tactics", "Tactics"]].map(([v, t]) => <button key={v} className={`chip ${empresa === v ? "activo" : ""}`} onClick={() => setEmpresa(v)}>{t}</button>)}
        </div>
        <div className="chips">
          {[["", "Todos"], ["factura", "Facturas"], ["guia", "Guías"], ["nota_credito", "Notas de crédito"]].map(([v, t]) => <button key={v} className={`chip ${tipo === v ? "activo" : ""}`} onClick={() => setTipo(v)}>{t}<span className="filtro-n">{(d?.documentos || []).filter((x) => !v || x.tipo === v).length}</span></button>)}
        </div>
      </div>
      <div className="mini" style={{ margin: "-6px 0 10px" }}>Todos los documentos que emitió la empresa, registrados en sus ventas. 📎 = foto guardada (original / cedible o recepcionada).</div>
      {!d ? <Cargando /> : <>
        {d.avisos.length > 0 && <div className="aviso" style={{ marginBottom: 10 }}>{d.avisos.map((a, i) => <div key={i}>⚠ {a.texto}</div>)}</div>}
        {!lista.length ? <div className="empty">// sin documentos</div> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Documento</th><th>N°</th><th>Fecha</th><th>Venta · cliente</th><th>Monto</th><th>Estado</th><th>Fotos</th></tr></thead>
            <tbody>{lista.map((x, i) => (
              <tr key={`${x.tipo}${x.folio}${i}`} className="clickable" onClick={() => verVenta?.(x.venta_id)}>
                <td>{NOMBRE[x.tipo]}</td>
                <td className="id-cell">{x.folio}{x.referencia ? <div className="mini">corrige {x.referencia}</div> : null}</td>
                <td className="mini">{fecha(x.fecha)}</td>
                <td><b>{x.venta}</b> · {x.cliente || "—"}</td>
                <td className="price-cell" style={{ color: x.monto < 0 ? "var(--danger)" : undefined }}>{x.monto == null ? "—" : fmt(x.monto)}</td>
                <td><span className={`estado estado-${/atrasada/.test(x.estado) ? "danger" : /por cobrar|sin factura|parcial/.test(x.estado) ? "warn" : /cobrada|facturada/.test(x.estado) ? "ok" : "neutral"}`}>{x.estado}</span></td>
                <td className="mini">{x.original ? "📎 original" : "—"}{x.cedible ? ` · 📎 ${x.tipo === "guia" ? "recepcionada" : "cedible"}` : ""}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </>}
    </div>
  );
}
