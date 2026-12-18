// Resumen de cotizaciones enviadas en un período (semana, mes…): cuántas siguen pendientes, cuántas se ganaron
// (venta), cuántas se perdieron y cuántas vencieron sin marcar. Cada grupo abre su lista para resolverla ahí mismo.
import { useState, useEffect, useCallback } from "react";
import { api, fmt, fecha, fichaMP, hoyISO } from "./lib";
import { motivoRechazo, pedirTexto, BotonComercial } from "./ui";
import { AceptarCotizacion } from "./Cotizaciones";

const lunesDe = (iso) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
const menosDias = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
const PERIODOS = [
  ["semana", "Esta semana", (h) => lunesDe(h)],
  ["mes", "Este mes", (h) => `${h.slice(0, 8)}01`],
  ["30", "Últimos 30 días", (h) => menosDias(h, 30)],
  ["90", "Últimos 3 meses", (h) => menosDias(h, 90)],
];
const GRUPOS = [
  ["enviadas", "Enviadas", "todo lo cotizado y enviado en el período", ""],
  ["pendientes", "Esperando respuesta", "enviadas, aún sin aceptar ni rechazar", "warn"],
  ["sin_marcar", "Vencidas sin marcar", "pasó su validez y nadie marcó qué pasó", "danger"],
  ["ganadas", "Ganadas (venta)", "aceptadas: ya son venta", "success"],
  ["perdidas", "Perdidas", "rechazadas o no adjudicadas", ""],
];

export default function EmbudoCotizaciones({ notify, irA, gerencia = false, onVer, sinAviso = false }) {
  const [periodo, setPeriodo] = useState(() => { try { return localStorage.getItem("embudo_periodo") || "mes"; } catch { return "mes"; } });
  const [data, setData] = useState(null);
  const [grupo, setGrupo] = useState(null);
  const [aceptar, setAceptar] = useState(null);
  const [enviando, setEnviando] = useState(null);
  const cargar = useCallback(async () => {
    const hoy = hoyISO();
    const desde = (PERIODOS.find(([v]) => v === periodo) || PERIODOS[1])[2](hoy);
    try { setData(await api(`/cotizaciones/embudo?desde=${desde}&hasta=${hoy}`)); } catch (e) { notify(e.message, "danger"); }
  }, [periodo, notify]);
  useEffect(() => { cargar(); }, [cargar]);
  const elegirPeriodo = (v) => { setPeriodo(v); try { localStorage.setItem("embudo_periodo", v); } catch { /* */ } };

  const estado = async (c, nuevo, motivo) => {
    setEnviando(c.id);
    try { await api(`/cotizaciones/${c.id}/estado`, { method: "POST", body: { estado: nuevo, motivo } }); notify(nuevo === "rechazada" ? `✓ ${c.numero} marcada perdida` : `✓ ${c.numero} sigue esperando respuesta`); await cargar(); }
    catch (e) { notify(e.message, "danger"); } finally { setEnviando(null); }
  };
  const rechazar = async (c) => { const m = await motivoRechazo(`cotización N° ${c.numero}`); if (m) estado(c, "rechazada", m); };
  const reabrir = async (c) => {
    const m = await pedirTexto(`¿Qué se sabe de la cotización N° ${c.numero}? (queda como nota)`, { titulo: "Sigue esperando respuesta", placeholder: "Ej.: el cliente aún evalúa; responde la próxima semana", boton: "Sigue pendiente" });
    if (m !== null && m !== undefined && m !== false) estado(c, "cotizacion", m || null);
  };
  const abrirAceptar = async (c) => { try { setAceptar(await api(`/cotizaciones/${c.id}`)); } catch (e) { notify(e.message, "danger"); } };

  const r = data?.resumen;
  const lista = data && grupo ? data.items.filter((x) => (grupo === "enviadas" ? true : grupo === "revisar" ? x.revisar : x.grupo === grupo)) : [];
  return (
    <div className="panel embudo">
      <div className="panel-titulo" style={{ fontSize: 14, display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
        <span>📊 Cotizaciones enviadas {r?.tasa != null && <span className="mini">· se gana {r.tasa}% de las respondidas</span>}</span>
        <span className="chips" style={{ margin: 0 }}>{PERIODOS.map(([v, t]) => <button key={v} className={`chip ${periodo === v ? "activo" : ""}`} onClick={() => elegirPeriodo(v)}>{t}</button>)}</span>
      </div>
      {!r ? <div className="mini"><span className="spinner"></span>Cargando…</div> : <>
        <div className="embudo-cajas">
          {GRUPOS.map(([g, t, ayuda, color]) => (
            <button key={g} type="button" className={`embudo-caja ${color} ${grupo === g ? "activa" : ""}`} title={ayuda} onClick={() => setGrupo(grupo === g ? null : g)}>
              <span className="embudo-n">{r[g].cantidad}</span>
              <span className="embudo-t">{t}</span>
              <span className="mini">{fmt(r[g].monto)} neto</span>
            </button>
          ))}
        </div>
        {r.revisar > 0 && grupo !== "revisar" && !sinAviso && <div className="que-hacer-ahora">
          <span className="qha-ico">⚠️</span>
          <div className="qha-txt">
            <h4>Qué hacer ahora: {r.revisar} {r.revisar === 1 ? "cotización esperando respuesta ya cerró o venció" : "cotizaciones esperando respuesta ya cerraron o vencieron"}</h4>
            <ol><li>Abre cada una en el portal.</li><li>Mira si la ganamos o no.</li><li>Márcala <b>Ganada</b> (pasa a venta) o <b>Perdida</b> (con su motivo).</li></ol>
          </div>
          <button className="btn btn-primary" onClick={() => setGrupo("revisar")}>Revisar {r.revisar === 1 ? "la cotización" : `las ${r.revisar}`} ahora →</button>
        </div>}
        {!grupo && <div className="mini">Toca un recuadro para ver sus cotizaciones y resolverlas aquí (ganada, perdida, revisar en el portal).</div>}
        {grupo && <div className="table-wrap" style={{ marginTop: 8 }}>
          {lista.length === 0 ? <div className="mini">No hay cotizaciones en este grupo.</div> : <table className="table table-compacta">
            <thead><tr><th>N°</th><th>Cliente / ID</th><th>Enviada</th><th style={{ textAlign: "right" }}>Neto</th><th>Estado</th><th>¿Qué hacer?</th></tr></thead>
            <tbody>{lista.map((c) => {
              const portal = fichaMP(c.id_solicitud);
              return <tr key={c.id}>
                <td><span className="id-cell">{c.numero}</span><div className="mini">{c.empresa === "tactics" ? "Tactics" : "Kenott"}</div></td>
                <td>{c.cliente || "—"}<div className="mini">{c.id_solicitud ? `ID ${c.id_solicitud}` : ""}{c.nombre ? ` · ${c.nombre}` : ""}</div></td>
                <td className="mini">{fecha(c.fecha)}<div>hace {c.dias} día(s)</div></td>
                <td style={{ textAlign: "right" }}>{fmt(c.neto)}</td>
                <td className="mini">
                  {c.grupo === "ganadas" ? <span style={{ color: "var(--success)" }}>✓ Venta</span> : c.grupo === "perdidas" ? <span>✗ Perdida{c.motivo ? `: ${c.motivo}` : ""}</span>
                    : c.grupo === "sin_marcar" ? <span style={{ color: "var(--danger)" }}>Vencida sin marcar</span> : <span style={{ color: "var(--warn)" }}>Esperando respuesta</span>}
                  {c.mp && c.grupo !== "ganadas" && <div>{c.mp.cerro ? "⏱ ya cerró en el portal" : c.mp.cierre ? `cierra ${fecha(c.mp.cierre)}` : "Mercado Público"}{c.mp.estado ? ` · ${c.mp.estado}` : ""}</div>}
                </td>
                <td>{(() => {
                  const accion = c.grupo === "ganadas" ? null : c.grupo === "perdidas" ? null
                    : c.mp?.cerro ? { t: "Ya cerró → mira el resultado en el Portal y marca Ganada o Perdida", clase: "hacer" }
                    : c.grupo === "sin_marcar" ? { t: "Venció sin respuesta → marca qué pasó", clase: "hacer" }
                    : c.mp?.cierre ? { t: `Esperando al cliente · cierra ${fecha(c.mp.cierre)}`, clase: "esperar" }
                    : portal ? { t: "Esperando adjudicación: revisa el Portal de vez en cuando", clase: "esperar" }
                    : { t: "Pregunta al cliente y marca el resultado", clase: "hacer" };
                  return accion && <div className={`que-hacer-txt ${accion.clase}`}>{accion.clase === "hacer" ? "👉 " : "⏳ "}{accion.t}</div>;
                })()}
                <div className={`tarea-acciones ${c.mp && !c.mp.cerro && c.grupo === "pendientes" ? "suaves" : ""}`} style={{ flexWrap: "wrap" }}>
                  {portal && c.grupo !== "ganadas" && <a className="btn btn-ghost btn-sm" href={portal} target="_blank" rel="noreferrer" title="Ver el resultado en Mercado Público">Portal ↗</a>}
                  {["pendientes", "sin_marcar"].includes(c.grupo) && <>
                    <button className="btn btn-success btn-sm" disabled={enviando === c.id} onClick={() => abrirAceptar(c)}>✓ Ganada</button>
                    <button className="btn btn-ghost btn-sm" disabled={enviando === c.id} onClick={() => rechazar(c)}>✗ Perdida</button>
                    {c.grupo === "sin_marcar" && <button className="btn btn-ghost btn-sm" disabled={enviando === c.id} onClick={() => reabrir(c)}>Sigue pendiente</button>}
                  </>}
                  {gerencia && ["pendientes", "sin_marcar"].includes(c.grupo) && <BotonComercial texto="📌 A Comercial" tipo="cotizacion" refId={c.id} referencia={`Cotización N° ${c.numero} · ${c.cliente || ""}${c.id_solicitud ? ` · ID ${c.id_solicitud}` : ""}`}
                    sugerencias={["Revisa el estado en el portal y márcala Ganada o Perdida", "Llama al cliente y pregunta por la respuesta", "Haz seguimiento a esta cotización"]} notify={notify} />}
                  {c.venta_id ? <button className="btn btn-ghost btn-sm" onClick={() => irA("ventas", c.venta_id)}>Ver venta →</button>
                    : <button className="btn btn-ghost btn-sm" onClick={() => (onVer ? onVer(c.id) : irA("cotizaciones-buscar", c.numero))}>{onVer ? "Ver productos" : "Abrir →"}</button>}
                </div></td>
              </tr>;
            })}</tbody>
          </table>}
        </div>}
      </>}
      {aceptar && <AceptarCotizacion cot={aceptar} notify={notify} onClose={() => setAceptar(null)}
        onHecho={(venta) => { setAceptar(null); cargar(); if (venta?.id) irA("ventas", venta.id); }} />}
    </div>
  );
}
