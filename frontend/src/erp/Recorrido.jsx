// Acciones del recorrido de una venta (una OC = una venta):
// Operativo acepta y confirma (productos listos) → Comercial factura (una o varias facturas) → Operativo despacha → entregada.
import { useState } from "react";
import { api, fmt, fecha, hoyISO } from "./lib";
import { verArchivo } from "./Visor";
import { Recorrido, ETAPAS_VENTA, EstadoFactura, confirmar, pedirTexto, solicitarGerencia } from "./ui";
import { FichaSII, SubirSII, DocumentosSII } from "./SII";

// Llama a la API; si el servidor pide confirmación (409), pregunta y reintenta con { forzar: true }
export async function conConfirmacion(url, body = {}, method = "POST") {
  try {
    return await api(url, { method, body });
  } catch (e) {
    if (e.status === 409 && (await confirmar(`${e.message}`, { titulo: "Atención", boton: "Seguir de todas formas" }))) return api(url, { method, body: { ...body, forzar: true } });
    if (e.status === 409) e.cancelado = true;
    throw e;
  }
}

// Avance de la venta en una sola línea + la tarjeta "Siguiente paso" con lo que toca hacer ahora (y nada repetido abajo).
// Cuando sale: un solo formulario (cómo sale, quién la lleva, guía solo si aplica, si ya recibió). Al entregar: los
// documentos de entrega se suben ahí mismo y los avisos dicen solo lo que falta según la forma de entrega.
const PASOS = ["Aceptada", "En compras", "Material listo", "Salió", "Entregada", "Cobrada", "Completada"];
const FORMAS = [["factura", "Factura sin guía"], ["guia_factura", "Guía y factura"], ["guia", "Solo guía (factura después)"]];
const NOMBRE_DOC = { factura: "original", cedible: "cedible", guia: "original", guia_recepcion: "recepcionada", nota_credito: "Nota de crédito", recepcion: "Acta de recepción", oc: "OC del cliente", otro: "Otro", otro_respaldo: "Otro respaldo" };
const TIPOS_EDITAR = [["factura", "Factura original"], ["cedible", "Factura cedible"], ["guia", "Guía original"], ["guia_recepcion", "Guía recepcionada"], ["nota_credito", "Nota de crédito"], ["recepcion", "Acta de recepción"], ["otro", "Otro"]];
const nf = (f) => String(f || "").replace(/\D/g, "").replace(/^0+/, "");
const guiasDe = (g) => (String(g || "").match(/\d+/g) || []).map((x) => x.replace(/^0+/, "") || "0");

export function pasosVenta(v) {
  const e = v.etapa;
  const pagada = v.estado_pago === "pagada";
  const hecho = [e !== "registrada", ["lista", "despachada", "entregada"].includes(e), ["lista", "despachada", "entregada"].includes(e),
    ["despachada", "entregada"].includes(e), e === "entregada", pagada, e === "entregada" && pagada && v.estado_factura === "facturada"];
  const actual = hecho.findIndex((h) => !h);
  return PASOS.map((nombre, i) => ({ nombre: i === 5 && !hecho[5] && e === "entregada" ? "Por cobrar" : nombre, hecho: hecho[i], actual: i === actual }));
}

export function AccionesVenta({ venta, puedeOperar, esAdmin, notify, onCambio, abrirCuadro }) {
  const [enviando, setEnviando] = useState(false);
  const r = venta.respaldo || {};
  const [salida, setSalida] = useState(null);
  const [recibioEd, setRecibio] = useState(null);
  const [subir, setSubir] = useState(null); // { tipo, copia, recepcionada, titulo }
  const [notaCierre, setNotaCierre] = useState("");
  if (venta.estado === "anulada") return null;
  const hacer = async (fn, ok) => {
    setEnviando(true);
    try { await fn(); notify(ok); setSalida(null); onCambio(); }
    catch (e) { if (!e.cancelado) notify(e.message, "danger"); }
    finally { setEnviando(false); }
  };
  const c = venta.compras || { ordenes: 0, recibidas: 0 };
  const facturas = (venta.facturas || []).filter((f) => f.tipo !== "nota_credito");
  const forma = r.forma || venta.forma_entrega || "factura";
  const pasos = pasosVenta(venta);
  // Lo que ya está en los documentos subidos (factura cedible / guía con el acuse firmado) llena el formulario,
  // para que Operativo no escriba datos distintos a los del documento
  const docsV = venta.documentos || [];
  const acuse = docsV.filter((d) => d.recepcionada).sort((a, b) => String(b.recepcion_fecha || b.fecha || "").localeCompare(String(a.recepcion_fecha || a.fecha || "")))[0];
  const guiasDoc = docsV.filter((d) => ["guia", "guia_recepcion"].includes(d.tipo) && /\d/.test(d.folio || "")).map((d) => d.folio);
  const guiaIni = /\d/.test(venta.guia_despacho || "") ? venta.guia_despacho : [...new Set(guiasDoc)].join(", ");
  const formaIni = r.forma || venta.forma_entrega || (guiasDoc.length ? (facturas.length ? "guia_factura" : "guia") : "factura");
  const s = salida || { forma: FORMAS.some(([v]) => v === formaIni) ? formaIni : forma, modo: "despacho", fecha: acuse?.recepcion_fecha || acuse?.fecha || hoyISO(), guia: guiaIni,
    recibido: !!acuse, recibido_por: acuse?.recibido_por || "" };
  const recibio = recibioEd || { fecha: acuse?.recepcion_fecha || hoyISO(), recibido_por: acuse?.recibido_por || "" };
  const desdeDoc = !salida && acuse ? `${acuse.tipo === "guia_recepcion" || acuse.tipo === "guia" ? "Guía" : "Factura"} ${acuse.folio || ""} con acuse firmado`.replace("  ", " ") : null;
  const faltaSalida = s.forma === "factura" && !facturas.length ? "Falta la factura: esta venta se entrega sin guía, Comercial debe emitirla primero."
    : s.forma !== "factura" && !/\d/.test(s.guia || "") ? "Anota el N° de guía de despacho." : null;
  const confirmarSalida = async () => {
    let motivo = "";
    if (faltaSalida) {
      if (!esAdmin) return notify(faltaSalida, "danger");
      motivo = await pedirTexto(`${faltaSalida}\nComo gerencia puedes avanzar igual: ¿por qué? (queda en el historial)`, { titulo: "Avanzar igual", placeholder: "Ej.: retiro urgente, la factura se emite mañana", obligatorio: true, boton: "Avanzar igual" });
      if (!motivo) return;
    }
    const entrega = s.modo === "retiro" || s.recibido;
    hacer(() => api(`/ventas/${venta.id}/salida`, { method: "POST", body: { ...s, motivo_excepcion: motivo } }), entrega ? `✓ ${venta.numero} entregada` : `✓ ${venta.numero} despachada`);
  };

  // Siguiente paso según la etapa
  let texto = null; let cuerpo = null;
  if (venta.etapa === "registrada") {
    texto = puedeOperar ? "Venta nueva: revísala y acéptala para empezar a comprar." : "Esperando que Operativo la acepte y compre.";
    cuerpo = puedeOperar && <div className="accion-botones">
      <button className="btn btn-primary btn-grande" disabled={enviando} onClick={() => hacer(() => api(`/ventas/${venta.id}/aceptar`, { method: "POST" }), `✓ ${venta.numero} aceptada`)}>✓ Aceptar venta</button>
      {abrirCuadro && <button className="btn btn-ghost" onClick={abrirCuadro}>Cuadro de compra</button>}</div>;
  } else if (venta.etapa === "aceptada") {
    texto = !c.ordenes ? "Falta generar las órdenes de compra." : c.recibidas >= c.ordenes && !c.material_completo
      ? `Compras al ${c.avance?.pct ?? 0}% · órdenes recibidas: ${c.recibidas} de ${c.ordenes}, pero faltan productos por comprar (sin orden o que no vinieron). Revísalos en el cuadro de compra.`
      : `Compras al ${c.avance?.pct ?? 0}% · órdenes recibidas: ${c.recibidas} de ${c.ordenes}. Cuando llegue todo se confirma desde el cuadro de compra.`;
    cuerpo = <>
      {c.ordenes > 0 && <div className="accion-barra" title="Avance de compras: lo que ya llegó o sale de bodega, según el costo de cada producto"><span style={{ width: `${c.avance ? c.avance.pct : Math.round((c.recibidas / c.ordenes) * 100)}%` }} /></div>}
      {c.avance && <div className="mini">{c.avance.compradas} de {c.avance.lineas} productos completos</div>}
      {abrirCuadro && <div className="accion-botones"><button className="btn btn-primary" onClick={abrirCuadro}>Abrir cuadro de compra</button></div>}
    </>;
  } else if (venta.etapa === "lista") {
    texto = `Material listo. ${facturas.length ? `Facturada (${facturas.map((f) => f.numero).join(", ")}).` : "Aún sin factura (Comercial)."}`;
    cuerpo = puedeOperar && <div className="salida-form">
      <div className="salida-fila"><span>¿Cómo sale?</span>
        <div className="empresa-btns">{FORMAS.map(([v, t]) => <button key={v} type="button" className={`empresa-btn ${s.forma === v ? "activo" : ""}`} onClick={() => setSalida({ ...s, forma: v })}>{t}</button>)}</div></div>
      <div className="salida-fila"><span>¿Quién lo lleva?</span>
        <div className="empresa-btns">{[["despacho", "Despachamos"], ["retiro", "Cliente retira"]].map(([v, t]) => <button key={v} type="button" className={`empresa-btn ${s.modo === v ? "activo" : ""}`} onClick={() => setSalida({ ...s, modo: v })}>{t}</button>)}</div></div>
      <div className="salida-fila salida-datos">
        <input type="date" value={s.fecha} onChange={(e) => setSalida({ ...s, fecha: e.target.value })} aria-label="Fecha de salida" />
        {s.forma !== "factura" && <input placeholder="N° guía (varias: 185, 186)" value={s.guia} onChange={(e) => setSalida({ ...s, guia: e.target.value })} title="Si sale con más de una guía, escríbelas separadas por coma" />}
        {s.modo === "despacho" && <label className="mini"><input type="checkbox" checked={s.recibido} onChange={(e) => setSalida({ ...s, recibido: e.target.checked })} /> Ya lo recibió</label>}
        {(s.recibido || s.modo === "retiro") && <input placeholder="Quién recibió / retiró" value={s.recibido_por} onChange={(e) => setSalida({ ...s, recibido_por: e.target.value })} />}
      </div>
      {desdeDoc && <div className="mini" style={{ color: "var(--success)" }}>✓ Datos tomados de la {desdeDoc}: ya lo recibió{acuse.recibido_por ? ` (${acuse.recibido_por})` : ""}, fecha {fecha(acuse.recepcion_fecha || acuse.fecha)}. Revisa y confirma.</div>}
      {faltaSalida && <div className="mini" style={{ color: "var(--warn)" }}>⚠ {faltaSalida}{esAdmin ? " (gerencia puede avanzar igual con un motivo)" : ""}</div>}
      <div className="accion-botones"><button className="btn btn-primary btn-grande" disabled={enviando || (faltaSalida && !esAdmin)} onClick={confirmarSalida}>
        {s.modo === "retiro" || s.recibido ? "✓ Confirmar entrega" : "🚚 Confirmar salida"}</button></div>
    </div>;
  } else if (venta.etapa === "despachada") {
    texto = `Despachada el ${fecha(venta.despacho_fecha)}${/\d/.test(venta.guia_despacho || "") ? ` · guía ${venta.guia_despacho}` : ""}. ¿El cliente ya recibió?`;
    cuerpo = puedeOperar && <div className="salida-fila salida-datos">
      {!recibioEd && acuse && <span className="mini" style={{ color: "var(--success)" }}>✓ El documento {acuse.folio || ""} ya trae el acuse firmado: confirma la recepción</span>}
      <input type="date" value={recibio.fecha} onChange={(e) => setRecibio({ ...recibio, fecha: e.target.value })} aria-label="Fecha de recepción" />
      <input placeholder="Quién recibió (opcional)" value={recibio.recibido_por} onChange={(e) => setRecibio({ ...recibio, recibido_por: e.target.value })} />
      <button className="btn btn-success" disabled={enviando} onClick={() => hacer(() => api(`/ventas/${venta.id}/entregar`, { method: "POST", body: recibio }), `✓ ${venta.numero} entregada`)}>✓ Cliente recibió</button>
    </div>;
  } else if (venta.etapa === "entregada") {
    texto = `Entregada el ${fecha(venta.entrega_fecha)}${venta.recibido_por ? ` · recibió ${venta.recibido_por}` : ""}. ${venta.estado_pago === "pagada" ? "Pagada." : "Por cobrar (Finanzas)."}${venta.estado_factura !== "facturada" ? " ⚠ Aún falta facturar." : ""}`;
  }

  // Documentos de entrega (desde que sale)
  const docs = venta.documentos || [];
  const docsDe = (tipo, folio) => docs.filter((d) => d.tipo === tipo && (!folio || !d.folio || nf(d.folio) === nf(folio)));
  // Se ve en el visor (con todos los documentos de la venta para pasar con ‹ ›), sin descargar
  const abrir = (d) => { const lista = docs.map((x) => ({ path: `/ventas/${venta.id}/documentos/${x.id}`, nombre: x.nombre_archivo, titulo: `${NOMBRE_DOC[x.tipo] || x.tipo}${x.folio ? ` N° ${x.folio}` : ""} · ${venta.numero}` })); verArchivo(lista, docs.findIndex((x) => x.id === d.id)); };
  const cambiarTipo = async (d, tipo) => { try { await api(`/ventas/${venta.id}/documentos/${d.id}`, { method: "PUT", body: { tipo, recepcionada: ["cedible", "guia_recepcion", "recepcion"].includes(tipo) } }); notify("✓ Tipo cambiado"); onCambio(); } catch (e) { notify(e.message, "danger"); } };
  const quitarAviso = async (clave) => {
    const motivo = await pedirTexto(`¿Por qué se quita el aviso "${clave}"? Queda anotado en la venta.`, { titulo: "Quitar aviso", placeholder: "Ej.: pagada, no se necesita la cedible", obligatorio: true, boton: "Quitar aviso" });
    if (motivo) hacer(() => api(`/ventas/${venta.id}/avisos`, { method: "POST", body: { clave, motivo } }), "Aviso quitado");
  };
  const mostrarAviso = (clave) => hacer(() => api(`/ventas/${venta.id}/avisos`, { method: "POST", body: { clave, mostrar: true } }), "Aviso visible otra vez");
  const Doc = ({ d }) => <span className="doc-chip">
    <button className="link" title={`${d.nombre_archivo}${d.recibido_por ? ` · recibió ${d.recibido_por}` : ""}${d.recepcion_fecha ? ` · ${fecha(d.recepcion_fecha)}` : ""}${d.recepcion_lugar ? ` · ${d.recepcion_lugar}` : ""}`} onClick={() => abrir(d)}>📎 {NOMBRE_DOC[d.tipo] || d.tipo}{d.recepcionada ? " ✓ firmada" : ""}</button>
    {puedeOperar && <select className="doc-tipo" value={d.tipo} title="Cambiar tipo" onChange={(e) => cambiarTipo(d, e.target.value)}>{TIPOS_EDITAR.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}
  </span>;
  const salio = ["despachada", "entregada"].includes(venta.etapa);
  const llevaGuia = forma !== "factura";
  const subirBtn = (inicial) => puedeOperar && <button className="btn btn-ghost btn-sm" onClick={() => setSubir(inicial)}>📷 subir</button>;
  const usados = new Set();
  const filasDocs = [
    ...facturas.map((f) => {
      const orig = docsDe("factura", f.numero); const ced = docsDe("cedible", f.numero);
      [...orig, ...ced].forEach((d) => usados.add(d.id));
      return <div key={`f${f.id}`} className="doc-fila"><b>Factura {f.numero}</b>
        <span>{orig.length ? orig.map((d) => <Doc key={d.id} d={d} />) : <span className="mini">original: en el SII</span>}</span>
        <span>{ced.length ? ced.map((d) => <Doc key={d.id} d={d} />) : forma === "guia" ? <span className="mini">cedible: no aplica</span> : salio ? <><span className="doc-falta">cedible firmada: falta</span>{subirBtn({ tipo: "factura", copia: "cedible", recepcionada: true, titulo: `cedible factura ${f.numero}` })}</> : <span className="mini">cedible: al entregar</span>}</span></div>;
    }),
    // Una fila por cada guía (una venta puede llevar varias: "185, 186")
    ...(llevaGuia ? (guiasDe(venta.guia_despacho).length ? guiasDe(venta.guia_despacho) : [null]).map((g) => {
      const orig = docsDe("guia", g); const rec = docsDe("guia_recepcion", g);
      [...orig, ...rec].forEach((d) => usados.add(d.id));
      return <div key={`guia${g}`} className="doc-fila"><b>Guía {g || "—"}</b>
        <span>{orig.map((d) => <Doc key={d.id} d={d} />)}{!orig.length && <span className="mini">original: {g ? "en el SII" : "sin N° aún"}</span>}</span>
        <span>{rec.length ? rec.map((d) => <Doc key={d.id} d={d} />) : salio ? <><span className="doc-falta">recepcionada: falta</span>{subirBtn({ tipo: "guia", copia: "cedible", recepcionada: true, titulo: `guía ${g || ""} recepcionada` })}</> : <span className="mini">recepcionada: al entregar</span>}</span></div>;
    }) : []),
  ];
  const otros = docs.filter((d) => !usados.has(d.id));
  const cierre = venta.cierre;

  return (
    <div className="avance-venta-panel">
      <ol className="avance-venta">
        {pasos.map((p, i) => (
          <li key={i} className={p.hecho ? "hecho" : p.actual ? "actual" : ""}>
            <span className="avance-punto">{p.hecho ? "✓" : i + 1}</span>
            <span className="avance-nombre">{p.nombre}{p.actual && <em> · aquí va</em>}</span>
          </li>
        ))}
      </ol>
      {texto && <div className={`accion-etapa etapa-${venta.etapa}`}>
        <div className="accion-cabeza">
          <span className="accion-paso">Siguiente paso</span>
          {puedeOperar && venta.etapa !== "registrada" && !esAdmin && <button className="link mini" title="Deshacer un paso lo hace gerencia: se le envía la solicitud"
            onClick={() => solicitarGerencia({ accion: "retroceder_venta", texto: `Deshacer el último paso de ${venta.numero}.`, venta_id: venta.id, notify, onHecho: onCambio })}>↺ solicitar deshacer último paso</button>}
          {esAdmin && venta.etapa !== "registrada" && <button className="link mini" disabled={enviando}
            onClick={async () => {
              const motivo = await pedirTexto("¿Por qué se deshace el último paso? Queda registrado en el historial de la venta.", { titulo: "Deshacer último paso", placeholder: "Ej.: se marcó despachada por error", obligatorio: true, boton: "Deshacer" });
              if (motivo) hacer(() => api(`/ventas/${venta.id}/retroceder`, { method: "POST", body: { motivo } }), "Paso deshecho (queda en el historial)");
            }}>↺ deshacer último paso</button>}
        </div>
        <div className="accion-texto">{texto}</div>
        {cuerpo}
      </div>}
      {(salio || docs.length > 0) && <div className="docs-entrega">
        <div className="docs-titulo"><b>Documentos de entrega</b>
          <span className="mini">Forma: {puedeOperar ? <select value={forma} onChange={(e) => hacer(() => api(`/ventas/${venta.id}/forma-entrega`, { method: "PUT", body: { forma: e.target.value } }), "Forma de entrega cambiada")}>{FORMAS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select> : FORMAS.find(([v]) => v === forma)?.[1]}</span>
          {puedeOperar && <button className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={() => setSubir({})}>+ Subir documento</button>}
        </div>
        {filasDocs}
        {!facturas.length && <div className="doc-fila"><b>Factura</b><span className="mini">aún sin factura (Comercial)</span></div>}
        {otros.length > 0 && <div className="doc-fila"><b>Otros</b><span>{otros.map((d) => <Doc key={d.id} d={d} />)}</span></div>}
        {(r.faltan || []).length > 0 && <div className="docs-avisos">{r.faltan.map((f) => <span key={f} className="estado estado-danger">Falta {f}{esAdmin && <button className="link mini aviso-x" title="Quitar este aviso (gerencia)" onClick={() => quitarAviso(f)}>✕</button>}</span>)}</div>}
        {(r.apagados || []).length > 0 && <div className="mini" style={{ color: "var(--text3)" }}>{r.apagados.map((a) => <div key={a.clave}>Aviso "{a.clave}" quitado · {a.motivo}{a.por !== "automático" ? ` · ${a.por} ${a.fecha || ""}` : ""}{esAdmin && a.por !== "automático" && <> · <button className="link mini" onClick={() => mostrarAviso(a.clave)}>volver a mostrar</button></>}</div>)}</div>}
        {(r.apta_factoring || []).length > 0 && <div className="mini" style={{ color: "var(--success)" }}>✓ Factura {r.apta_factoring.join(", ")} apta para factoring (cedible firmada)</div>}
      </div>}
      {["despachada", "entregada"].includes(venta.etapa) && !r.completada && <div className="para-completar">
        <b>Para completar:</b>
        {[["Entregada", venta.etapa === "entregada"], ["Facturada", venta.estado_factura === "facturada"], ["Pagada", venta.estado_pago === "pagada"]].map(([t, ok]) =>
          <span key={t} className={ok ? "pc-ok" : "pc-falta"}>{ok ? "✓" : "✗"} {t}</span>)}
        {(r.para_completar || []).some((x) => x.startsWith("pago")) && <span className="mini">· el pago se registra en Finanzas → Cobranza{Number(venta.monto_pagado) > 0 ? ` (falta pagar ${fmt(Number(venta.total) - Number(venta.nc_total || 0) - Number(venta.monto_pagado))})` : ""}</span>}
        {venta.estado_factura !== "facturada" && puedeOperar && <button className="btn btn-ghost btn-sm" onClick={() => setSubir({ tipo: "factura" })}>📷 Subir factura</button>}
      </div>}
      {r.gerencia && <div className={`gerencia-cierre ${r.gerencia.cerrada ? "hecha" : ""}`}>
        {r.gerencia.cerrada
          ? <><b>✓ Cerrada por gerencia</b> · {r.gerencia.por} · {fecha(r.gerencia.fecha)}{r.gerencia.nota ? ` · ${r.gerencia.nota}` : ""}
            {esAdmin && <button className="link mini" style={{ marginLeft: 8 }} onClick={async () => {
              const nota = await pedirTexto("¿Por qué se reabre la revisión?", { titulo: "Reabrir revisión", obligatorio: true, boton: "Reabrir" });
              if (nota) hacer(() => api(`/ventas/${venta.id}/cierre-gerencia`, { method: "POST", body: { reabrir: true, nota } }), "Revisión reabierta");
            }}>reabrir</button>}</>
          : <><b>Gerencia: pendiente de revisión</b> <span className="mini">· la venta está completada (entregada, facturada y pagada)</span>
            {esAdmin && <span style={{ display: "inline-flex", gap: 6, marginLeft: 8, alignItems: "center", flexWrap: "wrap" }}>
              <input className="input-sm" placeholder="Nota (opcional): ej. margen bajo por flete" value={notaCierre} onChange={(e) => setNotaCierre(e.target.value)} style={{ minWidth: 220 }} />
              <button className="btn btn-success btn-sm" disabled={enviando} onClick={() => hacer(() => api(`/ventas/${venta.id}/cierre-gerencia`, { method: "POST", body: { nota: notaCierre } }), `✓ ${venta.numero} cerrada por gerencia`)}>✓ Dar por cerrada</button>
            </span>}</>}
      </div>}
      {cierre && esAdmin && <div className="cierre-venta">
        <b>✓ Venta completada · cierre del {fecha(cierre.fecha)}</b>
        <div className="cierre-cifras">
          <span>Vendido <b>{fmt(cierre.vendido)}</b></span><span>Comprado <b>{fmt(cierre.comprado)}</b></span><span>Gastos <b>{fmt(cierre.gastos)}</b></span>
          <span>Utilidad real <b style={{ color: cierre.utilidad >= 0 ? "var(--success)" : "var(--danger)" }}>{fmt(cierre.utilidad)} ({String(cierre.margen_pct).replace(".", ",")}%)</b></span>
          <span className="mini">costo cotizado {fmt(cierre.costo_cotizado)}{cierre.dias_oc_pago != null ? ` · ${cierre.dias_oc_pago} días de la venta al pago` : ""}</span>
        </div>
      </div>}
      <div className="mini" style={{ marginTop: 6 }}>
        {[["Registró", venta.creado_por], ["Aceptó", venta.aceptada_por], ["Confirmó productos", venta.lista_por], ["Salida", venta.despacho_por]]
          .filter(([, q]) => q).map(([t, q]) => `${t}: ${q}`).join(" · ")}
      </div>
      {subir && <SubirSII venta={venta} notify={notify} inicial={subir} onClose={() => setSubir(null)} onHecho={() => { setSubir(null); onCambio(); }} />}
    </div>
  );
}

// Facturas de la venta: una OC puede tener varias facturas, hasta completar el total
export function PanelFacturas({ venta, puedeVender, notify, onCambio, esAdmin: esAdminFact = false }) {
  // Las notas de crédito que rebajan la venta bajan también lo que hay que facturar
  const objetivo = Number(venta.total) - Number(venta.nc_total || 0);
  const falta = Math.max(0, Math.round(objetivo - Number(venta.monto_facturado || 0)));
  const [form, setForm] = useState({ numero: "", fecha: hoyISO(), monto: "" });
  const [enviando, setEnviando] = useState(false);
  const facturas = venta.facturas || [];
  const [sii, setSii] = useState(null); // "ficha" | "subir"
  const registrar = async () => {
    setEnviando(true);
    try {
      await conConfirmacion(`/ventas/${venta.id}/facturas`, { ...form, monto: form.monto === "" ? undefined : Number(form.monto) });
      notify(`✓ Factura ${form.numero} registrada`);
      setForm({ numero: "", fecha: hoyISO(), monto: "" });
      onCambio();
    } catch (e) { notify(e.message, "danger"); }
    finally { setEnviando(false); }
  };
  const cerrar = async (abrir) => {
    const ok = abrir || await confirmar(`La venta tiene facturado ${fmt(venta.monto_facturado || 0)} de ${fmt(venta.total)}.\n¿La(s) factura(s) cubren toda la venta? Quedará como Facturada y saldrá de "Facturas por emitir".`, { titulo: "Dar por facturada", boton: "Sí, está facturada" });
    if (!ok) return;
    try { await api(`/ventas/${venta.id}/facturas/cerrar`, { method: "POST", body: { abrir } }); notify(abrir ? "Facturación reabierta" : "✓ Venta facturada"); onCambio(); }
    catch (e) { notify(e.message, "danger"); }
  };
  const quitar = async (f) => {
    if (!esAdminFact) return solicitarGerencia({ accion: "quitar_factura_venta", texto: `Quitar la factura ${f.numero} de ${venta.numero}.`, venta_id: venta.id, datos: { factura_id: f.id }, referencia: `${venta.numero} · factura ${f.numero}`, notify, onHecho: onCambio });
    const motivo = await pedirTexto(`¿Por qué se quita la factura ${f.numero}? Queda registrado y se avisa a gerencia.`, { titulo: "Quitar factura", placeholder: "Ej.: se anuló con nota de crédito / N° mal escrito", obligatorio: true, boton: "Quitar", peligro: true });
    if (!motivo) return;
    try { await api(`/ventas/${venta.id}/facturas/${f.id}?motivo=${encodeURIComponent(motivo)}`, { method: "DELETE", body: { motivo } }); notify("Factura quitada (queda en el historial)"); onCambio(); }
    catch (e) { notify(e.message, "danger"); }
  };
  return (
    <div className="panel">
      <div className="panel-titulo" style={{ display: "flex", gap: 8, alignItems: "center" }}>
        Facturas <EstadoFactura valor={venta.estado_factura} />
        <span className="mini" style={{ marginLeft: "auto" }}>Facturado {fmt(venta.monto_facturado || 0)} de {fmt(objetivo)}{Number(venta.nc_total) > 0 ? ` (venta ${fmt(venta.total)} − NC ${fmt(venta.nc_total)})` : ""}{falta > 0 ? ` · falta ${fmt(falta)}` : ""}</span>
      </div>
      {venta.estado !== "anulada" && (
        <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
          <button className="btn btn-ghost btn-sm" onClick={() => setSii("ficha")}>📋 Copiar al SII</button>
          <button className="btn btn-primary btn-sm" onClick={() => setSii("subir")}>⇪ Subir factura / guía del SII</button>
        </div>
      )}
      {sii === "ficha" && <FichaSII venta={venta} notify={notify} onClose={() => setSii(null)} />}
      {sii === "subir" && <SubirSII venta={venta} notify={notify} onClose={() => setSii(null)} onHecho={() => { setSii(null); onCambio(); }} />}
      <DocumentosSII venta={venta} notify={notify} />
      {facturas.length > 0 ? (
        <table className="table table-compacta">
          <tbody>{facturas.map((f) => (
            <tr key={f.id}>
              <td className="id-cell">N° {f.numero}</td><td className="mini">{fecha(f.fecha)}</td>
              <td className="price-cell">{fmt(f.monto)}</td><td className="mini">{f.notas || ""}{f.creado_por ? ` · ${f.creado_por}` : ""}</td>
              <td>{puedeVender && venta.estado !== "anulada" && <button className="btn btn-danger btn-sm" onClick={() => quitar(f)}>✕</button>}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : <div className="mini">Sin facturas todavía.</div>}
      {puedeVender && venta.estado !== "anulada" && falta > 0 && facturas.length > 0 && (
        <div className="aviso" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          Falta {fmt(falta)} por facturar. Si la factura ya cubre toda la venta (por ejemplo, se anotó el neto o cambió algún precio):
          <button className="btn btn-success btn-sm" onClick={() => cerrar(false)}>✓ Dar por facturada</button>
        </div>
      )}
      {puedeVender && venta.factura_cerrada && falta > 0 && <div className="mini">Dada por facturada con {fmt(venta.monto_facturado)} de {fmt(venta.total)}. <button className="btn btn-ghost btn-sm" onClick={() => cerrar(true)}>Reabrir</button></div>}
      {puedeVender && venta.estado !== "anulada" && falta > 0 && !venta.factura_cerrada && (
        <div className="pago-form">
          <input placeholder="N° factura" value={form.numero} onChange={(e) => setForm({ ...form, numero: e.target.value })} />
          <input type="date" value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value })} />
          <input type="number" placeholder={`Monto con IVA (vacío = ${fmt(falta)})`} value={form.monto} onChange={(e) => setForm({ ...form, monto: e.target.value })} />
          <button className="btn btn-primary btn-sm" disabled={enviando || !form.numero.trim()} onClick={registrar}>+ Registrar factura</button>
        </div>
      )}
    </div>
  );
}

// Historial de la venta: cada paso, quién y cuándo; los retrocesos y facturas quitadas con su motivo
const ICONO = { paso: "•", factura: "🧾", retroceso: "↺", factura_quitada: "✕", anulacion: "⛔" };
export function HistorialVenta({ venta, abiertoInicial = false }) {
  const [abierto, setAbierto] = useState(abiertoInicial);
  const h = venta.historial || [];
  const alertas = h.filter((x) => ["retroceso", "factura_quitada", "anulacion"].includes(x.tipo)).length;
  return (
    <div className="panel">
      <div className="panel-titulo clickable" onClick={() => setAbierto(!abierto)} style={{ cursor: "pointer" }}>
        {abierto ? "▾" : "▸"} Historial ({h.length + 1}){alertas ? <span className="badge-alerta"> · {alertas} corrección(es)</span> : null}
      </div>
      {abierto && (
        <table className="table table-compacta"><tbody>
          <tr><td className="mini">{fecha(venta.createdAt || venta.fecha)}</td><td>• Registró la venta</td><td className="mini">{venta.creado_por || ""}</td></tr>
          {h.map((x) => (
            <tr key={x.id} className={["retroceso", "factura_quitada", "anulacion"].includes(x.tipo) ? "fila-alerta" : ""}>
              <td className="mini">{new Date(x.createdAt).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" })}</td>
              <td>{ICONO[x.tipo] || "•"} {x.texto}{x.motivo && <div className="mini">Motivo: {x.motivo}</div>}</td>
              <td className="mini">{x.por || ""}</td>
            </tr>
          ))}
        </tbody></table>
      )}
    </div>
  );
}
