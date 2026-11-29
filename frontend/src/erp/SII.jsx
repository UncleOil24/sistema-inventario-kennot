// Facturas y guías emitidas en el portal gratuito del SII: ficha para copiar los datos y lectura del PDF emitido.
// El sistema no se conecta al SII ni guarda la clave ni la firma electrónica.
import { useState, useEffect } from "react";
import { Modal, confirmar } from "./ui";
import { api, fmt, fecha, subirArchivo } from "./lib";
import { Recortador, esImagen, encuadrarSolo } from "./Respaldo";
import { verArchivo } from "./Visor";

const copiar = async (texto, notify) => {
  try { await navigator.clipboard.writeText(String(texto ?? "")); notify("✓ Copiado"); }
  catch { notify("No se pudo copiar: selecciónalo y copia con Ctrl+C", "danger"); }
};
function Dato({ label, valor, notify, falta }) {
  return (
    <div className="dato-sii">
      <span className="mini">{label}</span>
      <span className={falta ? "falta" : ""}>{valor || (falta ? "— falta en la ficha del cliente —" : "—")}</span>
      {valor ? <button className="btn btn-ghost btn-sm" onClick={() => copiar(valor, notify)}>Copiar</button> : <span />}
    </div>
  );
}

export function FichaSII({ venta, notify, onClose }) {
  const [d, setD] = useState(null);
  const [modo, setModo] = useState(null); // "cotizacion" | "oc"
  const [cargandoOC, setCargandoOC] = useState(false);
  const cargarFicha = () => api(`/ventas/${venta.id}/sii`).then((x) => { setD(x); setModo((m) => (m && (m !== "oc" || x.items_oc) ? m : x.modo)); }).catch((e) => { notify(e.message, "danger"); onClose(); });
  useEffect(() => { cargarFicha(); }, [venta.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const elegirModo = (m) => { setModo(m); api(`/ventas/${venta.id}/sii/modo`, { method: "POST", body: { modo: m } }).catch(() => {}); };
  const subirOC = async (archivo) => {
    if (!archivo) return;
    setCargandoOC(true);
    try {
      const r = await subirArchivo(`/ventas/${venta.id}/oc`, archivo);
      notify(`✓ OC${r.numero ? ` N° ${r.numero}` : ""} cargada: ${r.lineas} línea(s) · neto ${fmt(r.neto)}${Math.abs(r.neto - r.venta_neto) > 2 ? ` (la venta suma ${fmt(r.venta_neto)}: revisa)` : ""}`);
      setModo("oc"); api(`/ventas/${venta.id}/sii/modo`, { method: "POST", body: { modo: "oc" } }).catch(() => {});
      await cargarFicha();
    } catch (e) { notify(e.message, "danger"); }
    setCargandoOC(false);
  };
  const r = d?.receptor || {};
  const items = d ? (modo === "oc" && d.items_oc ? d.items_oc : d.items) : [];
  const detalleTexto = d ? items.map((i) => `${i.descripcion}\t${i.cantidad}\t${i.unidad}\t${i.precio_neto}`).join("\n") : "";
  return (
    <Modal titulo={`// Copiar al SII · ${venta.numero}`} onClose={onClose} ancho={820}
      footer={<><a className="btn btn-ghost" href="https://www.sii.cl" target="_blank" rel="noreferrer">Abrir portal del SII ↗</a><button className="btn btn-ghost" onClick={onClose}>Cerrar</button></>}>
      {!d ? <div className="cot-empty"><span className="spinner"></span>Cargando...</div> : <>
        <div className="mini" style={{ marginBottom: 8 }}>Emite con <strong>{d.emisor.razon_social || d.emisor.empresa}</strong>{d.emisor.rut ? ` (RUT ${d.emisor.rut})` : ""}{d.emisor.actividad ? ` · actividad ${d.emisor.actividad}` : ""}{d.emisor.giro ? ` · giro: ${d.emisor.giro}` : ""}. Copia cada dato al formulario del portal, en este orden.</div>
        {r.faltan?.length > 0 && <div className="aviso">Al cliente le falta {r.faltan.join(", ")}: complétalo en Clientes → Editar para que quede para la próxima vez.</div>}
        <div className="panel-titulo">Receptor</div>
        <Dato label="RUT" valor={r.rut} notify={notify} falta={!r.rut} />
        <Dato label="Razón social" valor={r.razon_social} notify={notify} />
        <Dato label="Giro" valor={r.giro} notify={notify} falta={!r.giro} />
        <Dato label="Dirección" valor={r.direccion} notify={notify} falta={!r.direccion} />
        <Dato label="Comuna" valor={r.comuna} notify={notify} falta={!r.comuna} />
        <div className="panel-titulo" style={{ marginTop: 10 }}>Referencias</div>
        <Dato label="Orden de compra" valor={d.referencias.oc} notify={notify} />
        <Dato label="ID solicitud" valor={d.referencias.id_solicitud} notify={notify} />
        <Dato label="Cotización" valor={d.referencias.cotizacion} notify={notify} />
        <div className="panel-titulo" style={{ marginTop: 10 }}>Facturar según</div>
        <div className="chips" style={{ alignItems: "center" }}>
          <button className={`chip ${modo === "cotizacion" ? "activo" : ""}`} onClick={() => elegirModo("cotizacion")}>Cotización (detalle de la venta)</button>
          <button className={`chip ${modo === "oc" ? "activo" : ""}`} disabled={!d.items_oc} title={d.items_oc ? "" : "Carga primero el PDF de la OC"} onClick={() => elegirModo("oc")}>Orden de compra{d.oc_detalle?.numero ? ` N° ${d.oc_detalle.numero}` : ""}</button>
          <label className="btn btn-ghost btn-sm" style={{ cursor: "pointer" }}>{cargandoOC ? "Leyendo OC..." : d.items_oc ? "⇪ Cargar otra OC" : "⇪ Cargar OC (PDF)"}
            <input type="file" accept=".pdf,image/*" style={{ display: "none" }} disabled={cargandoOC} onChange={(e) => subirOC(e.target.files?.[0])} /></label>
        </div>
        <div className="mini" style={{ marginTop: 4 }}>
          {modo === "oc"
            ? <>Líneas tal como vienen en la OC{d.oc_detalle?.archivo ? ` (${d.oc_detalle.archivo})` : ""}{d.oc_detalle && d.oc_detalle.cuadra === false ? <span style={{ color: "var(--warn)" }}> · ⚠ la OC suma {fmt(d.oc_detalle.neto)} neto y la venta {fmt(d.neto)}: revisa</span> : ""}.</>
            : <>Si la OC viene con detalle, cárgala y factura según la OC; si viene en una sola línea, factura según la cotización.{d.oc_pendiente ? " La OC de esta venta aún está pendiente." : ""}</>}
          {d.modo_cliente ? ` Este cliente suele facturarse según ${d.modo_cliente === "oc" ? "la OC" : "la cotización"}.` : ""}
        </div>
        <div className="panel-titulo" style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 8 }}>
          Detalle ({items.length} líneas, precios netos)
          <button className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={() => copiar(detalleTexto, notify)}>Copiar todo el detalle</button>
        </div>
        <table className="table table-compacta">
          <thead><tr><th>N°</th><th>Descripción</th><th>Cant.</th><th>Unidad</th><th>Precio neto</th><th>Total neto</th><th></th></tr></thead>
          <tbody>{items.map((i) => (
            <tr key={i.n}><td className="mini">{i.n}</td><td>{i.descripcion}</td><td>{i.cantidad}</td><td className="mini">{i.unidad}</td>
              <td className="price-cell">{fmt(i.precio_neto)}</td><td className="price-cell">{fmt(i.total_neto)}</td>
              <td><button className="btn btn-ghost btn-sm" onClick={() => copiar(i.descripcion, notify)}>Copiar</button></td></tr>
          ))}</tbody>
        </table>
        <div className="mini" style={{ textAlign: "right", marginTop: 6 }}>Neto {fmt(d.neto)} · IVA {fmt(d.iva)} · <strong>Total {fmt(d.total)}</strong>{d.falta_facturar < d.total ? ` · falta facturar ${fmt(d.falta_facturar)}` : ""}</div>
        <div className="panel-titulo" style={{ marginTop: 10 }}>Para la guía de despacho</div>
        <Dato label="Lugar de entrega" valor={d.entrega.lugar || [r.direccion, r.comuna].filter(Boolean).join(", ")} notify={notify} />
        <div className="mini" style={{ marginTop: 10 }}>Después de emitir, descarga el PDF del SII y súbelo con "Subir factura / guía del SII": queda registrado solo.</div>
      </>}
    </Modal>
  );
}

const TIPOS = { factura: "Factura", factura_exenta: "Factura exenta", guia: "Guía de despacho", nota_credito: "Nota de crédito", otro: "Otro", cedible: "Factura cedible", guia_recepcion: "Guía recepcionada" };
// Subir un documento de la venta (factura, guía o nota de crédito; original o copia cedible firmada). Se lee solo,
// pero TODO queda editable antes de guardar. Las fotos se encuadran solas y se pueden ajustar.
// inicial: { tipo, copia, recepcionada } para cuando se sube algo específico (ej. "cedible de la 161")
export function SubirSII({ venta, notify, onClose, onHecho, inicial = null, bandeja = null }) {
  const [leyendo, setLeyendo] = useState(false);
  const [d, setD] = useState(null);
  // Varios documentos de una vez: se leen y se confirman uno tras otro ("Guardar y seguir")
  const [cola, setCola] = useState([]);
  const [total, setTotal] = useState(1);
  const elegir = (lista) => { const fs = [...(lista || [])]; if (!fs.length) return; setTotal(fs.length); setCola(fs.slice(1)); leer(fs[0]); };
  const conLectura = (r) => {
    const firmado = !!r.acuse?.firmado;
    setD({ ...r, copia: inicial?.copia || r.copia || "original", tipo: inicial?.tipo && r.tipo !== "nota_credito" ? inicial.tipo : r.tipo,
      recepcionada: inicial?.recepcionada ?? firmado, recibido_por: r.acuse?.nombre || "", recepcion_fecha: r.acuse?.fecha || "", recepcion_lugar: r.acuse?.recinto || "",
      nc_efecto: "reemplaza", referencia: r.referencia_factura || "" });
  };
  // Documento subido por 📥 Documentos: se usa su lectura (ya hecha al subirlo)
  useEffect(() => {
    if (!bandeja) return;
    setLeyendo(true);
    api(`/ventas/${venta.id}/sii/leer-bandeja`, { method: "POST", body: { bandeja_id: bandeja.id } }).then(conLectura)
      .catch((e) => notify(e.message, "danger")).finally(() => setLeyendo(false));
  }, [bandeja?.id, venta.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [archivo, setArchivo] = useState(null);
  const [recortar, setRecortar] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const leer = async (f) => {
    if (!f) return;
    setLeyendo(true);
    try {
      const a = esImagen(f) ? await encuadrarSolo(f) : f;
      setArchivo(a);
      conLectura(await subirArchivo(`/ventas/${venta.id}/sii/leer`, a));
    } catch (e) { notify(e.message, "danger"); }
    finally { setLeyendo(false); }
  };
  // Si se ajusta la foto, se vuelve a subir la versión encuadrada (se guarda esa)
  const reencuadrada = async (f) => {
    setRecortar(false); setArchivo(f);
    try { const r = await subirArchivo(`/ventas/${venta.id}/sii/leer`, f); setD((x) => ({ ...x, archivo_token: r.archivo_token, nombre_archivo: r.nombre_archivo })); }
    catch (e) { notify(e.message, "danger"); }
  };
  const registrar = async () => {
    setGuardando(true);
    try {
      const r = await api(`/ventas/${venta.id}/sii/registrar`, { method: "POST", body: { tipo: d.tipo, folio: d.folio, fecha: d.fecha, monto: d.total, archivo_token: d.archivo_token,
        copia: d.copia, recepcionada: d.recepcionada, recibido_por: d.recibido_por, recepcion_fecha: d.recepcion_fecha, recepcion_lugar: d.recepcion_lugar,
        nc_efecto: d.nc_efecto, referencia: d.referencia, bandeja_id: bandeja?.id || d.bandeja_id || null } });
      notify(`✓ ${TIPOS[d.tipo]} N° ${d.folio}${d.copia === "cedible" ? " (cedible)" : ""} registrada en ${venta.numero}`);
      // Acuse firmado y venta despachada: ¿se marca "Cliente recibió" con los datos del acuse?
      if (r?.ofrecer_entrega && await confirmar(`El documento trae el acuse de recibo firmado${r.ofrecer_entrega.recibido_por ? ` por ${r.ofrecer_entrega.recibido_por}` : ""} el ${fecha(r.ofrecer_entrega.fecha)}.\n¿Marcar ${venta.numero} como entregada (cliente recibió)?`, { titulo: "Cliente recibió", boton: "Sí, marcar entregada" })) {
        try { await api(`/ventas/${venta.id}/entregar`, { method: "POST", body: r.ofrecer_entrega }); notify(`✓ ${venta.numero} entregada`); }
        catch (e) { notify(e.message, "danger"); }
      }
      // Quedan más documentos elegidos: se lee el siguiente
      if (cola.length) { const [sig, ...resto] = cola; setCola(resto); setD(null); leer(sig); return; }
      onHecho();
    } catch (e) { notify(e.message, "danger"); }
    finally { setGuardando(false); }
  };
  const set = (c) => setD((x) => ({ ...x, ...c }));
  const chip = (activo, txt, fn) => <button type="button" className={`empresa-btn ${activo ? "activo" : ""}`} onClick={fn}>{txt}</button>;
  return (
    <Modal titulo={`// Documento de la venta · ${venta.numero}`} onClose={onClose} ancho={640}
      footer={d && <>
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={guardando || !d.folio || d.tipo === "otro"} onClick={registrar}>{guardando ? "Guardando..." : cola.length ? `Guardar y seguir (${total - cola.length} de ${total})` : total > 1 ? `Guardar (${total} de ${total})` : "Guardar en la venta"}</button>
      </>}>
      {!d && bandeja ? <div className="mini"><span className="spinner"></span> {leyendo ? "Leyendo el documento subido..." : "No se pudo leer el documento"}</div>
      : !d ? (
        <div className="field">
          <label>Fotos o PDF de los documentos{inicial?.titulo ? ` · ${inicial.titulo}` : ""} <span className="mini">(puedes elegir varios de una vez: facturas, guías, cedibles)</span></label>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <label className="btn btn-ghost btn-sm">📷 Sacar foto<input type="file" accept="image/*" capture="environment" hidden disabled={leyendo} onChange={(e) => { elegir(e.target.files); e.target.value = ""; }} /></label>
            <label className="btn btn-ghost btn-sm">📁 Elegir archivo<input type="file" accept=".pdf,image/*" multiple hidden disabled={leyendo} onChange={(e) => { elegir(e.target.files); e.target.value = ""; }} /></label>
          </div>
          {leyendo && <div className="mini"><span className="spinner"></span> Leyendo el documento...</div>}
          <div className="mini">Se lee qué documento es (factura o guía, original o cedible, si trae el acuse de recibo firmado), el N°, la fecha y el monto. Revisas y cambias lo que haga falta antes de guardar.</div>
        </div>
      ) : <>
        {d.avisos?.length > 0 && <div className="aviso">{d.avisos.map((a) => <div key={a}>⚠ {a}</div>)}</div>}
        {archivo && esImagen(archivo) && <div className="mini" style={{ marginBottom: 6 }}>📷 {archivo.name} · {Math.round(archivo.size / 1024)} KB · encuadrada al papel <button className="link mini" onClick={() => setRecortar(true)}>✂ ajustar</button></div>}
        <div className="field"><label>¿Qué documento es?</label>
          <div className="empresa-btns" style={{ flexWrap: "wrap" }}>
            {chip(["factura", "factura_exenta"].includes(d.tipo), "Factura", () => set({ tipo: "factura" }))}
            {chip(d.tipo === "guia", "Guía de despacho", () => set({ tipo: "guia" }))}
            {chip(d.tipo === "nota_credito", "Nota de crédito", () => set({ tipo: "nota_credito", copia: "original" }))}
          </div></div>
        {d.tipo !== "nota_credito" && <div className="field"><label>Copia</label>
          <div className="empresa-btns">
            {chip(d.copia === "original", "Original", () => set({ copia: "original" }))}
            {chip(d.copia === "cedible", d.tipo === "guia" ? "Cedible (firmada por el cliente)" : "Cedible", () => set({ copia: "cedible" }))}
          </div></div>}
        {d.tipo !== "nota_credito" && <label className="mini" style={{ display: "flex", gap: 6, alignItems: "center", margin: "4px 0 8px" }}>
          <input type="checkbox" checked={!!d.recepcionada} onChange={(e) => set({ recepcionada: e.target.checked })} /> Trae el acuse de recibo firmado (recepcionada)</label>}
        {d.recepcionada && d.tipo !== "nota_credito" && <div className="fields-row tres">
          <div className="field"><label>Recibió</label><input value={d.recibido_por || ""} onChange={(e) => set({ recibido_por: e.target.value })} /></div>
          <div className="field"><label>Fecha de recepción</label><input type="date" value={d.recepcion_fecha || ""} onChange={(e) => set({ recepcion_fecha: e.target.value })} /></div>
          <div className="field"><label>Lugar</label><input value={d.recepcion_lugar || ""} onChange={(e) => set({ recepcion_lugar: e.target.value })} /></div>
        </div>}
        {d.tipo === "nota_credito" && <div className="field"><label>¿Qué hace la nota de crédito?</label>
          <div className="empresa-btns" style={{ flexWrap: "wrap" }}>
            {chip(d.nc_efecto === "reemplaza", "Anula o corrige una factura (se emite otra)", () => set({ nc_efecto: "reemplaza" }))}
            {chip(d.nc_efecto === "rebaja", "Rebaja el valor (descuento, devolución)", () => set({ nc_efecto: "rebaja" }))}
          </div>
          <input style={{ marginTop: 6 }} placeholder="N° de la factura que corrige" value={d.referencia || ""} onChange={(e) => set({ referencia: e.target.value })} /></div>}
        <div className="fields-row tres">
          <div className="field"><label>N°</label><input value={d.folio || ""} onChange={(e) => set({ folio: e.target.value })} /></div>
          <div className="field"><label>Fecha</label><input type="date" value={d.fecha || ""} onChange={(e) => set({ fecha: e.target.value })} /></div>
          <div className="field"><label>Total (con IVA)</label><input type="number" value={d.total || ""} onChange={(e) => set({ total: Number(e.target.value) })} /></div>
        </div>
        <div className="mini">
          Emisor: {d.razon_social_emisor || "—"} {d.rut_emisor ? `(${d.rut_emisor})` : ""} · Receptor: {d.razon_social_receptor || "—"}
          {d.referencia_oc ? ` · OC ${d.referencia_oc}` : ""}
        </div>
        <div className="mini" style={{ marginTop: 6 }}>
          {d.tipo === "guia" ? (d.copia === "cedible" || d.recepcionada ? "Se guarda como guía recepcionada (respaldo de la entrega)." : "Se anota el N° de guía en la venta.")
            : d.tipo === "nota_credito" ? (d.nc_efecto === "rebaja" ? "Rebaja lo facturado, el IVA del mes y lo que debe el cliente." : "Descuenta la factura que anula; la nueva factura se registra aparte.")
            : d.ya_registrada ? `La factura ya está registrada: se guarda como su copia ${d.copia === "cedible" ? "cedible" : "original"}.`
            : `Se registra como factura de la venta (falta facturar ${fmt(d.falta_facturar)}) y suma al IVA del mes${d.copia === "cedible" ? "; queda también como su copia cedible" : ""}.`}
        </div>
      </>}
      {recortar && archivo && <Recortador archivo={archivo} onClose={() => setRecortar(false)} onListo={reencuadrada} />}
    </Modal>
  );
}

// Lista de PDFs guardados en la venta
export function DocumentosSII({ venta, notify }) {
  const [docs, setDocs] = useState(null);
  useEffect(() => { api(`/ventas/${venta.id}/sii`).then((d) => setDocs(d.documentos)).catch(() => setDocs([])); }, [venta.id, venta.estado_factura, venta.guia_despacho]);
  if (!docs?.length) return null;
  return (
    <div className="mini" style={{ marginTop: 6 }}>
      Documentos del SII: {docs.map((x) => (
        <button key={x.id} className="link" style={{ marginRight: 8 }} onClick={() => verArchivo(`/ventas/${venta.id}/documentos/${x.id}`, x.nombre_archivo)}>
          📎 {TIPOS[x.tipo] || x.tipo} {x.folio}{x.fecha ? ` (${fecha(x.fecha)})` : ""}
        </button>
      ))}
    </div>
  );
}
