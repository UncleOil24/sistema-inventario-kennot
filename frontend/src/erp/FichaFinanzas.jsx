// Finanzas y Control · ficha de una venta para gerencia: en qué está (igual que en Comercial y Operativo),
// los números (vendido, comprado, gastos, utilidad real o estimada), el cobro (factoring incluido), las compras
// con sus avisos, las solicitudes de las otras áreas y los documentos pendientes. Sin productos ni pasos de entrega.
import { useState, useEffect, useCallback } from "react";
import { api, fmt, fecha, TIPOS_GASTO, subirArchivo } from "./lib";
import { Modal, Cargando, PagosPanel, ResolverSolicitud, confirmar, conAvisoDuplicado, pedirTexto, BotonComercial } from "./ui";
import { DetalleOrden } from "./Compras";
import { AnularVenta } from "./AnularVenta";
import { verArchivo } from "./Visor";
import { SubirSII } from "./SII";

const ETAPA = { registrada: "Nueva", aceptada: "En compra", lista: "Material listo", despachada: "Despachada", entregada: "Entregada" };

export default function FichaFinanzas({ ventaId, notify, onClose, onCambio, verCompleto }) {
  const [d, setD] = useState(null);
  const [cobrar, setCobrar] = useState(null); // null | "transferencia" | "factoring"
  const [gasto, setGasto] = useState({ tipo: "flete", monto: "", descripcion: "" });
  const [enviando, setEnviando] = useState(false);
  const [compra, setCompra] = useState(null);
  const [conAnuladas, setConAnuladas] = useState(false);
  const [factoring, setFactoring] = useState(null);
  const [subir, setSubir] = useState(null);
  const [anular, setAnular] = useState(null); // venta completa para anularla (solo gerencia) // documento a adjuntar (factura, guía, recepción): mismo flujo que Comercial/Operativo // { entidad, comision, monto, fecha } // compra abierta encima de la ficha: al cerrarla se vuelve aquí
  const verCompra = async (id) => { try { setCompra(await api(`/ordenes-compra/${id}`)); } catch (e) { notify(e.message, "danger"); } };
  const okRevisado = (a) => hecho(() => api(`/ventas/${ventaId}/avisos`, { method: "POST", body: { clave: a.clave, motivo: `OK revisado: ${a.texto}`.slice(0, 200) } }), "✓ Aviso revisado");
  const cargar = useCallback(async () => {
    try { setD(await api(`/ventas/${ventaId}/finanzas`)); } catch (e) {
      // Si el servidor aún no tiene la ficha (se está actualizando), se abre la ficha normal para no quedar en "Cargando"
      if (/Ruta no encontrada|404/.test(e.message || "")) { notify("El servidor aún se está actualizando: se abre el detalle normal", "warn"); verCompleto?.(); return; }
      notify(e.message, "danger");
    }
  }, [ventaId, notify]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { cargar(); }, [cargar]);
  const hecho = async (fn, ok) => {
    setEnviando(true);
    try { await fn(); notify(ok); await cargar(); onCambio?.(); } catch (e) { if (!e.cancelado) notify(e.message, "danger"); } finally { setEnviando(false); }
  };
  const agregarGasto = () => hecho(async () => {
    const r = await conAvisoDuplicado((okDup) => api("/gastos", { method: "POST", body: { ...gasto, monto: Number(gasto.monto), venta_id: ventaId, confirmar_duplicado: okDup } }));
    if (!r) throw Object.assign(new Error("Cancelado"), { cancelado: true });
    setGasto({ tipo: "flete", monto: "", descripcion: "" });
  }, "✓ Gasto agregado").catch(() => {});

  if (!d) return <Modal titulo="// Venta" onClose={onClose} ancho={1000}><Cargando /></Modal>;
  const { venta: v, valores: x, fechas: f } = d;
  const pendientes = d.solicitudes.filter((s) => s.estado === "pendiente");
  const resueltas = d.solicitudes.filter((s) => s.estado !== "pendiente").slice(0, 5);
  const avisos = [...d.avisos, ...d.avisos_compras.map((a) => ({ ...a, nivel: "warn" })), ...d.avisos_gastos.map((a) => ({ ...a, nivel: "warn" }))];
  const est = x.estimado;
  const factorizada = d.cobros.find((p) => p.medio === "factoring");

  return (
    <Modal titulo={`// ${v.numero} · ${v.cliente || "Sin cliente"}`} onClose={onClose} ancho={1000}
      footer={d && <>
        {v.estado !== "anulada" && v.saldo > 0.5 && <button className="btn btn-primary ff-accion" onClick={() => setCobrar(cobrar === "transferencia" ? null : "transferencia")}>💰 Registrar cobro</button>}
        {v.estado !== "anulada" && v.saldo > 0.5 && <BotonComercial className="btn btn-ghost ff-accion" texto="📌 Seguimiento de pago (Comercial)" tipo="venta" refId={v.id} referencia={`Venta ${v.numero} · ${v.cliente_nombre || ""} · falta cobrar $${Math.round(v.saldo).toLocaleString("es-CL")}`}
          sugerencias={["Haz seguimiento al pago con el cliente", "Confirma con el cliente la fecha de pago", "Pide el comprobante de pago"]} notify={notify} />}
        {v.estado !== "anulada" && !factorizada && d.cobros.length + (v.saldo > 0.5 ? 1 : 0) > 0 && <button className="btn btn-factoring ff-accion" title="Ceder la factura: la comisión queda como gasto financiero y baja la utilidad"
          onClick={() => setFactoring({ entidad: "", comision: "", monto: String(v.saldo > 0.5 ? v.saldo : ""), fecha: new Date().toLocaleDateString("sv-SE") })}>🏦 Ceder a factoring</button>}
        {d.gerencia && !d.gerencia.cerrada && <button className="btn btn-success ff-accion" disabled={enviando} onClick={async () => {
          const n = await pedirTexto(`Aprobar y cerrar ${v.numero}. Nota u observación (opcional; queda en la venta):`, { titulo: "Revisión de gerencia", valor: "Confirmada", sugerencias: ["Confirmada", "Confirmada: margen bajo por flete", "Confirmada: gastos revisados", "Confirmada: factoring registrado"], placeholder: "Confirmada", boton: "✓ Aprobar y cerrar" });
          if (n === null || n === undefined || n === false) return;
          hecho(() => api(`/ventas/${v.id}/cierre-gerencia`, { method: "POST", body: { nota: n || "" } }), `✓ ${v.numero} cerrada por gerencia`);
        }}>✓ Aprobar y cerrar</button>}
        <span style={{ flex: 1 }} />
        {v.estado !== "anulada" && <button className="btn btn-danger btn-sm" title="Solo gerencia: la venta sale de los montos; el catálogo, precios y proveedores no se tocan" onClick={async () => { try { setAnular(await api(`/ventas/${v.id}`)); } catch (e) { notify(e.message, "danger"); } }}>Anular venta</button>}
        <button className="btn btn-ghost" onClick={verCompleto} title="La ficha completa de la venta (productos, pasos y documentos de entrega)">Ver detalle completo</button>
        <button className="btn btn-ghost" onClick={onClose}>Cerrar</button>
      </>}>
      <div className="ff-cabecera">
        <span className="mini">{v.empresa === "tactics" ? "Tactics" : "Kenott"}{v.orden_compra_cliente ? ` · OC ${v.orden_compra_cliente}` : ""}{v.id_solicitud ? ` · ID ${v.id_solicitud}` : ""}</span>
        <div className={`ff-estado ${v.estado === "anulada" ? "anulada" : ""}`}>📍 {d.en_que_esta}
          {factorizada && <span className="badge-factoring">🏦 Factorizada · {factorizada.factoring_entidad || "factoring"}{Number(factorizada.factoring_comision) > 0 ? ` · comisión ${fmt(factorizada.factoring_comision)}` : ""}</span>}</div>
      </div>

      {avisos.length > 0 && <div className="ff-avisos">{avisos.map((a, k) => (
        <div key={k} className={`ff-aviso ${a.nivel}`}><span>{a.nivel === "danger" ? "⛔" : a.nivel === "info" ? "ℹ" : "⚠"} {a.texto}
          {a.orden_id && <button className="link mini" onClick={() => verCompra(a.orden_id)}> ver compra →</button>}</span>
          {a.clave && <button className="btn btn-ghost btn-xs" disabled={enviando} title="Ya lo revisé: no mostrar más este aviso en esta venta" onClick={() => okRevisado(a)}>✓ OK, revisado</button>}</div>))}</div>}
      {d.avisos_revisados > 0 && <div className="mini" style={{ margin: "-4px 0 8px", color: "var(--text3)" }}>{d.avisos_revisados} aviso(s) ya marcados como revisados.</div>}

      {/* Números de la venta: grandes */}
      <div className={`ff-valores ${est ? "estimado" : ""}`}>
        <div><span>Vendido (neto, sin IVA)</span><b>{fmt(x.vendido)}</b><em>+ IVA {fmt(v.total - v.nc_total - x.vendido)} = total {fmt(v.total - v.nc_total)} (el IVA se paga al SII)</em></div>
        <div><span>{est ? "Costo estimado (neto)" : "Comprado (neto)"}</span><b>{fmt(x.costo)}</b>
          <em>{est ? `comprado ${fmt(x.comprado)} · pedido ${fmt(x.pedido)} · falta ${fmt(x.falta)}` : `costo cotizado ${fmt(x.costo_cotizado)}`}{x.inventario ? ` · bodega ${fmt(x.inventario)}` : ""}</em></div>
        <div><span>Gastos (neto)</span><b>{fmt(x.gastos)}</b><em>{x.n_gastos} registrado(s)</em></div>
        <div className="ff-utilidad"><span>{est ? "Utilidad estimada" : "Utilidad real"}</span><b style={{ color: x.utilidad >= 0 ? "var(--success)" : "var(--danger)" }}>{fmt(x.utilidad)}</b><em>{String(x.pct).replace(".", ",")}% del neto</em></div>
      </div>
      {est && <div className="mini ff-nota-est">⏳ En ejecución: el costo y la utilidad son <b>estimados</b> (lo comprado + lo pedido + lo que falta comprar según lo cotizado). Se vuelven reales cuando llega todo.</div>}

      {/* Tiempos y documentos: cada paso con su fecha, sus documentos (ver) y adjuntar; lo mismo que ven Comercial y Operativo */}
      {(() => {
        const docs = d.documentos || [];
        const NOM = { oc: "OC cliente", factura: "Factura", cedible: "Factura cedible", guia: "Guía", guia_recepcion: "Guía recepcionada", recepcion: "Acta recepción", nota_credito: "NC", otro: "Otro", otro_respaldo: "Respaldo" };
        const ver = (lista, k) => verArchivo(lista.map((x) => ({ path: `/ventas/${v.id}/documentos/${x.id}`, nombre: x.nombre_archivo, titulo: `${NOM[x.tipo] || x.tipo}${x.folio ? ` N° ${x.folio}` : ""} · ${v.numero}` })), k);
        const linksDe = (tipos) => { const xs = docs.filter((x) => tipos.includes(x.tipo)); return xs.map((x, k) => <button key={x.id} className="link mini ff-doc" onClick={() => ver(xs, k)}>📄 {NOM[x.tipo] || x.tipo}{x.folio ? ` ${x.folio}` : ""}</button>); };
        const adjuntarOC = () => { const i = document.createElement("input"); i.type = "file"; i.accept = "application/pdf,image/*"; i.onchange = async () => { const f = i.files?.[0]; if (!f) return; try { await subirArchivo(`/ventas/${v.id}/oc`, f); notify("✓ OC del cliente adjuntada"); cargar(); onCambio?.(); } catch (e) { notify(e.message, "danger"); } }; i.click(); };
        const cajas = [
          ["Venta", f.venta, <>{v.cotizacion_id && <button className="link mini ff-doc" onClick={() => verArchivo(`/cotizaciones/${v.cotizacion_id}/pdf?ver=1`, `Cotización ${v.numero}.pdf`)}>📄 Cotización</button>}{linksDe(["oc"])}
            {!docs.some((x) => x.tipo === "oc") && <button className="link mini ff-add" onClick={adjuntarOC}>＋ adjuntar OC</button>}</>],
          ["Factura", f.factura, <>{linksDe(["factura", "cedible", "nota_credito"])}<button className="link mini ff-add" onClick={() => setSubir({ tipo: "factura" })}>＋ adjuntar</button></>],
          ["Salida", f.salida, <>{linksDe(["guia"])}<button className="link mini ff-add" onClick={() => setSubir({ tipo: "guia" })}>＋ guía</button></>],
          ["Entrega", f.entrega, <>{linksDe(["guia_recepcion", "recepcion"])}{docs.filter((x) => x.tipo === "cedible" && x.recepcionada).length ? <span className="mini" style={{ color: "var(--success)" }}>✓ factura cedible firmada</span> : null}<button className="link mini ff-add" onClick={() => setSubir({ tipo: "guia", recepcionada: true })}>＋ recepción</button></>],
          ["Pago", f.pago, <>{linksDe(["otro_respaldo", "otro"])}</>],
        ];
        return <div className="ff-fechas">
          {cajas.map(([t, fe, extra]) => <div key={t} className={fe ? "ok" : ""}><span>{t}</span><b>{fe ? fecha(fe) : "—"}</b><div className="ff-docs">{extra}</div></div>)}
          <div className="ff-dias"><span>{d.dias.terminada ? "Ejecución" : "Lleva"}</span><b>{d.dias.ejecucion ?? 0} día(s)</b><em>{d.dias.terminada ? "de la venta al pago" : "desde la venta"}</em></div>
        </div>;
      })()}

      {/* Cobro */}
      <div className="panel ff-cobro">
        <div className="panel-titulo" style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
          <span>💰 Estado de pago: {v.estado === "anulada" ? <b style={{ color: "var(--muted)" }}>Venta anulada · no se cobra</b> : v.saldo <= 0.5 ? <b style={{ color: "var(--success)" }}>✓ Pagado</b>
            : <b style={{ color: "var(--danger)" }}>{v.monto_pagado > 0 ? `Pago parcial · faltan ${fmt(v.saldo)}` : `Pendiente · ${fmt(v.saldo)}`}</b>}
            {v.estado !== "anulada" && <span className="mini"> · total {fmt(v.total - v.nc_total)}{f.vence && v.saldo > 0 ? ` · vence ${fecha(f.vence)}${d.dias.vence_en != null ? (d.dias.vence_en < 0 ? ` (vencido hace ${-d.dias.vence_en} días)` : ` (en ${d.dias.vence_en} días)`) : ""}` : ""}</span>}</span>

        </div>

        {cobrar && <Modal titulo={`💰 Registrar cobro · ${v.numero}`} ancho={640} onClose={() => setCobrar(null)}>
          <PagosPanel key={cobrar + v.monto_pagado} doc={{ total: v.total - v.nc_total, monto_pagado: v.monto_pagado, pagos: d.cobros }} tipo="cobro" medioInicial={cobrar}
          onRegistrar={(body) => hecho(() => api(`/ventas/${v.id}/cobros`, { method: "POST", body }), body.medio === "factoring" ? "✓ Factoring registrado (comisión como gasto)" : "✓ Cobro registrado").then(() => setCobrar(null))}
          onEliminar={async (p) => (await confirmar("¿Eliminar este cobro?", { titulo: "Eliminar cobro", boton: "Eliminar", peligro: true })) && hecho(() => api(`/pagos/${p.id}`, { method: "DELETE" }), "Cobro eliminado")} />
        </Modal>}

        {d.cobros.length > 0 && <table className="table table-compacta"><tbody>{d.cobros.map((p) => <tr key={p.id}><td className="mini">{fecha(p.fecha)}</td><td className="mini">{p.medio}{p.factoring_entidad ? ` ${p.factoring_entidad}` : ""}{Number(p.factoring_comision) > 0 ? ` · comisión ${fmt(p.factoring_comision)}` : ""}</td><td className="price-cell">{fmt(p.monto)}</td><td className="mini">{p.registrado_por || ""}</td></tr>)}</tbody></table>}
      </div>

      {/* Solicitudes de Comercial y Operativo */}
      {(pendientes.length > 0 || resueltas.length > 0) && <div className="panel">
        <div className="panel-titulo">📨 Solicitudes de esta venta {pendientes.length > 0 && <span className="mini" style={{ color: "var(--danger)" }}>· {pendientes.length} por resolver</span>}</div>
        {pendientes.map((s) => <div key={s.id} className="ff-solicitud">
          <div><b>{s.accion_texto}</b>{s.referencia ? ` · ${s.referencia}` : ""}<div className="mini">{s.solicitado_por} · {fecha(s.createdAt)} · {s.motivo}</div></div>
          <ResolverSolicitud s={s} notify={notify} onHecho={() => { cargar(); onCambio?.(); }} /></div>)}
        {resueltas.map((s) => <div key={s.id} className="mini ff-resuelta">{s.estado === "aprobada" ? "✓" : "✕"} {s.accion_texto}{s.referencia ? ` · ${s.referencia}` : ""} · {s.resuelto_por || ""}{s.respuesta ? ` · ${s.respuesta}` : ""}</div>)}
      </div>}

      {/* Revisión final de gerencia */}
      {d.gerencia?.cerrada && <div className="gerencia-cierre hecha"><b>✓ Revisada y cerrada por gerencia</b> · {d.gerencia.por} · {fecha(d.gerencia.fecha)}{d.gerencia.nota ? ` · ${d.gerencia.nota}` : ""}</div>}

      {/* Compras: resumen por orden */}
      <div className="panel">
        <div className="panel-titulo">🛒 Compras registradas <span className="mini">· {d.compras.filter((c) => c.estado !== "anulada").length} orden(es){d.avance?.lineas ? ` · ${d.avance.pct}% del material` : ""} · toca una para ver sus productos</span>
          {d.compras.some((c) => c.estado === "anulada") && <button className="link mini" style={{ marginLeft: 8 }} onClick={() => setConAnuladas(!conAnuladas)}>{conAnuladas ? "ocultar anuladas" : `ver ${d.compras.filter((c) => c.estado === "anulada").length} anulada(s)`}</button>}</div>
        {d.compras.length === 0 ? <div className="mini">Sin órdenes de compra{ETAPA[v.etapa] ? ` (${ETAPA[v.etapa]})` : ""}.</div> : <table className="table table-compacta">
          <thead><tr><th>N°</th><th>Proveedor</th><th>Factura</th><th>Fecha</th><th style={{ textAlign: "right" }}>Neto</th><th>En qué está</th></tr></thead>
          <tbody>{d.compras.filter((c) => conAnuladas || c.estado !== "anulada").map((c) => <tr key={c.id} className={`clickable ${c.estado === "anulada" ? "fila-anulada" : ""}`} title="Abrir la compra" onClick={() => verCompra(c.id)}>
            <td className="id-cell">{c.numero}</td><td>{c.proveedor || "—"}{c.destino === "inventario" ? <div className="mini">→ bodega</div> : null}</td>
            <td className="mini">{c.documento || (c.estado === "recibida" ? <span style={{ color: "var(--warn)" }}>sin N°</span> : "—")}</td><td className="mini">{fecha(c.fecha)}</td>
            <td className="price-cell">{fmt(c.neto)}</td><td className="mini" style={{ color: c.estado === "recibida" ? "var(--success)" : c.estado === "anulada" ? "var(--text3)" : "var(--warn)" }}>{c.estado_texto}{c.estado === "recibida" && c.estado_pago && c.estado_pago !== "pagada" ? " · por pagar" : ""}</td></tr>)}</tbody>
        </table>}
      </div>

      {/* Gastos */}
      <div className="panel">
        <div className="panel-titulo">💸 Gastos de la venta <span className="mini">· {fmt(x.gastos)} neto</span></div>
        {v.estado === "anulada" && <div className="mini" style={{ marginBottom: 6 }}>⚠ La venta se anuló: estos gastos no se recuperan y pasaron a <b>gastos generales</b> como «Pérdida por venta {v.numero} anulada».</div>}
        {d.gastos.length > 0 && <table className="table table-compacta"><tbody>{d.gastos.map((g) => <tr key={g.id}>
          <td className="mini">{fecha(g.fecha)}</td><td>{TIPOS_GASTO[g.tipo] || g.tipo}</td><td className="mini">{g.descripcion || ""}{g.proveedor ? ` · ${g.proveedor}` : ""}{!g.con_documento && <span style={{ color: "var(--warn)" }}> · sin documento</span>}</td>
          <td className="price-cell">{fmt(g.neto)}</td></tr>)}</tbody></table>}
        <div className="pago-form" style={{ marginTop: 6 }}>
          <select value={gasto.tipo} onChange={(e) => setGasto({ ...gasto, tipo: e.target.value })}>{Object.entries(TIPOS_GASTO).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
          <input inputMode="numeric" placeholder="Monto" value={gasto.monto ? Number(gasto.monto).toLocaleString("es-CL") : ""} onChange={(e) => setGasto({ ...gasto, monto: e.target.value.replace(/\D/g, "") })} />
          <input placeholder="Detalle (opcional)" value={gasto.descripcion} onChange={(e) => setGasto({ ...gasto, descripcion: e.target.value })} />
          <button className="btn btn-ghost btn-sm" disabled={enviando || !(Number(gasto.monto) > 0)} onClick={agregarGasto}>+ Agregar gasto</button>
        </div>
      </div>
      {anular && <AnularVenta venta={anular} notify={notify} onClose={() => setAnular(null)} onHecho={() => { setAnular(null); cargar(); onCambio?.(); }} />}
      {subir && <SubirSII venta={{ id: v.id, numero: v.numero, empresa: v.empresa }} notify={notify} inicial={subir} onClose={() => setSubir(null)} onHecho={() => { setSubir(null); cargar(); onCambio?.(); }} />}
      {factoring && <Modal titulo={`// Factoring · ${v.numero}`} onClose={() => setFactoring(null)} ancho={560}
        footer={<><button className="btn btn-ghost" onClick={() => setFactoring(null)}>Cancelar</button>
          <button className="btn btn-primary" disabled={enviando || !factoring.entidad.trim() || !(Number(factoring.comision) > 0)} onClick={() => {
            const body = v.saldo > 0.5
              ? api(`/ventas/${v.id}/cobros`, { method: "POST", body: { medio: "factoring", monto: v.saldo, fecha: factoring.fecha, factoring_entidad: factoring.entidad, factoring_comision: Number(factoring.comision) } })
              : api(`/ventas/${v.id}/factoring-pago`, { method: "POST", body: { entidad: factoring.entidad, comision: Number(factoring.comision), fecha: factoring.fecha } });
            hecho(() => body, "✓ Factoring registrado: la comisión quedó como gasto financiero").then(() => setFactoring(null));
          }}>Registrar factoring</button></>}>
        <div className="mini" style={{ marginBottom: 8 }}>{d.apta_factoring.length ? `✓ Factura ${d.apta_factoring.join(", ")} apta (cedible firmada).` : "⚠ Aún no hay cedible firmada: revisa que el factoring la acepte."}
          {v.saldo > 0.5 ? " Se cede todo lo que falta cobrar: la venta queda PAGADA (y si ya está entregada y facturada, terminada)." : " La venta ya está cobrada: el último cobro queda como factoring."} La <b>comisión</b> se guarda como gasto financiero de la venta y baja la utilidad real.</div>
        <div className="fields-row">
          <div className="field"><label>★ Entidad de factoring</label><input value={factoring.entidad} placeholder="Ej.: Tanner, Security" onChange={(e) => setFactoring({ ...factoring, entidad: e.target.value })} /></div>
          <div className="field"><label>Fecha</label><input type="date" value={factoring.fecha} onChange={(e) => setFactoring({ ...factoring, fecha: e.target.value })} /></div>
        </div>
        <div className="fields-row">
          {v.saldo > 0.5 && <div className="field"><label>Monto cedido (lo que falta cobrar)</label><input value={fmt(v.saldo)} disabled /></div>}
          <div className="field"><label>★ Comisión cobrada (gasto)</label><input inputMode="numeric" value={factoring.comision ? Number(factoring.comision).toLocaleString("es-CL") : ""} placeholder="Ej.: 25.000" onChange={(e) => setFactoring({ ...factoring, comision: e.target.value.replace(/\D/g, "") })} /></div>
        </div>
        {Number(factoring.comision) > 0 && <div className="mini">Utilidad real queda en {fmt(x.utilidad - Number(factoring.comision))} (antes {fmt(x.utilidad)}).</div>}
      </Modal>}
      {compra && <DetalleOrden orden={compra} esAdmin puedeOperar notify={notify} onClose={() => { setCompra(null); cargar(); }}
        onCambio={() => { verCompra(compra.id); cargar(); }} onEliminada={() => { setCompra(null); cargar(); }} />}
    </Modal>
  );
}
