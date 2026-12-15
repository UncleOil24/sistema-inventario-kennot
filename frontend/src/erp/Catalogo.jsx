import { useState, useEffect, useCallback } from "react";
import { Modal, SelectorCategoria, SelectorProducto, confirmar, pedirTexto, InputProveedor } from "./ui";
import DocumentoProveedor from "./DocumentoProveedor";
import DocumentosCargados from "./DocumentosCargados";
import UltimosCargados from "./UltimosCargados";
import { api, fmt, fecha, hoyISO, invalidarProductos, haceMeses, descargar, contenidoDeNombre, useProductos } from "./lib";

// Unidad de medida: lista cerrada (M11)
const UNIDADES = ["UNIDAD", "METRO", "KILO", "SACO", "TINETA", "GALÓN", "ROLLO", "CAJA", "BOLSA", "PACK", "PAR", "JUEGO", "PLIEGO", "PLANCHA", "TIRA", "M2", "M3"];
const ORIGENES = [["", "Cotización de proveedor"], ["web", "Tienda / web (con IVA)"], ["oc_cliente", "Referencia: OC de cliente"], ["factura_sin_proveedor", "Referencia: factura sin proveedor"]];
const POR_PAGINA = 150;
const FILTROS = [
  ["", "Todos"],
  ["nuevos_sin_precio", "Nuevos sin precio (agregados al cotizar)"],
  ["aviso", "Con aviso en REVISAR"],
  ["sin_precio", "Sin precio (falta cotizar)"],
  ["sin_confirmar", "Con precio sin confirmar"],
  ["confirmados", "Confirmados"],
  ["antiguo", "Precio antiguo (volver a cotizar)"],
  ["sin_medida", "Sin medida (candados, cables...)"],
  ["unidad", "Unidad por revisar (no está en la lista)"],
  ["inactivos", "Desactivados (para reactivar)"],
];

export default function Catalogo({ esAdmin, esGerencia, notify, enCotizacion, onCotizar, proveedores }) {
  const [productos, setProductos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busqueda, setBusqueda] = useState("");
  const [categoria, setCategoria] = useState("Todas");
  const [revision, setRevision] = useState("");
  const [categorias, setCategorias] = useState([]);
  const [resumen, setResumen] = useState(null);
  const [llenados, setLlenados] = useState(null);
  const [mostrar, setMostrar] = useState(POR_PAGINA);
  const [editar, setEditar] = useState(null);
  const [precios, setPrecios] = useState(null);
  const [documento, setDocumento] = useState(false);
  const [cargados, setCargados] = useState(false);
  const [ultimos, setUltimos] = useState(false);
  const [revUnidades, setRevUnidades] = useState(false);
  const [repetidos, setRepetidos] = useState(false);

  const cargar = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams();
      if (busqueda) p.append("busqueda", busqueda);
      if (categoria !== "Todas") p.append("categoria", categoria);
      if (revision) p.append("revision", revision);
      setProductos(await api(`/productos?${p}`));
      setMostrar(POR_PAGINA);
    } catch (e) { notify(e.message, "danger"); }
    finally { setLoading(false); }
  }, [busqueda, categoria, revision, notify]);

  useEffect(() => { const t = setTimeout(cargar, 300); return () => clearTimeout(t); }, [cargar]);

  const cargarCategorias = useCallback(() => {
    api("/productos/categorias").then(setCategorias).catch(() => {});
    api("/productos/resumen").then(setResumen).catch(() => {});
    api("/productos/llenados").then(setLlenados).catch(() => {});
  }, []);
  useEffect(() => { cargarCategorias(); }, [cargarCategorias]);

  // Tras cambiar un precio: refresca lista, resumen y el catálogo en memoria del cotizador
  const refrescar = () => { invalidarProductos(); cargar(); cargarCategorias(); };

  const tot = (resumen || []).reduce((a, r) => ({
    items: a.items + r.items, con_precio: a.con_precio + r.con_precio, sin_precio: a.sin_precio + r.sin_precio,
    confirmados: a.confirmados + r.confirmados, con_aviso: a.con_aviso + r.con_aviso, antiguos: a.antiguos + (r.antiguos || 0),
  }), { items: 0, con_precio: 0, sin_precio: 0, confirmados: 0, con_aviso: 0, antiguos: 0 });

  const cols = esAdmin ? 11 : 7;

  return (
    <>
      <div className="stats">
        <div className="stat-card clickable" onClick={() => setRevision("")}><div className="stat-label">Productos</div><div className="stat-value">{tot.items.toLocaleString("es-CL")}</div></div>
        <div className="stat-card clickable" onClick={() => setRevision("sin_confirmar")}><div className="stat-label">Con precio</div><div className="stat-value">{tot.con_precio.toLocaleString("es-CL")}</div><div className="mini">{tot.confirmados} confirmados · <span className="link-mini" onClick={(e) => { e.stopPropagation(); setRevision("antiguo"); }}>{tot.antiguos} antiguos</span></div></div>
        <div className="stat-card clickable" onClick={() => setRevision("sin_precio")}><div className="stat-label">Sin precio</div><div className="stat-value" style={{ color: tot.sin_precio ? "var(--warn)" : "var(--success)" }}>{tot.sin_precio.toLocaleString("es-CL")}</div><div className="mini">falta cotizar</div></div>
        <div className="stat-card clickable" onClick={() => setRevision("aviso")}><div className="stat-label">Por revisar</div><div className="stat-value" style={{ color: tot.con_aviso ? "var(--danger)" : "var(--success)" }}>{tot.con_aviso.toLocaleString("es-CL")}</div><div className="mini">avisos en REVISAR</div></div>
      </div>

      <div className="toolbar">
        <div className="search-wrap">
          <span className="search-icon">⌕</span>
          <input className="search-input" placeholder='Palabras en cualquier orden, con o sin tilde. Ej: "tuberia pvc 20", "pino 2x4"' value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
          {busqueda && <button type="button" className="search-clear" title="Borrar búsqueda" onClick={() => setBusqueda("")}>✕</button>}
        </div>
        <select className="filter-select" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
          <option value="Todas">Todas las categorías</option>
          {categorias.map((c) => <option key={c.categoria} value={c.categoria}>{c.categoria} ({c.cantidad})</option>)}
        </select>
        <select className="filter-select" value={revision} onChange={(e) => setRevision(e.target.value)}>
          {FILTROS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
        {esAdmin && <button className="btn btn-ghost" onClick={() => setDocumento(true)} title="Cotización o factura de proveedor (PDF o foto)">⇪ Documento proveedor</button>}
        {esAdmin && <button className="btn btn-ghost" onClick={() => setUltimos(true)} title="Lo último que entró: por documento de proveedor, por cotización nuestra o a mano. Para corregir precio o descripción">🕘 Últimos cargados</button>}
        {esAdmin && <button className="btn btn-ghost" onClick={() => setCargados(true)} title="Los últimos documentos de proveedores subidos, para no volver a subirlos">Documentos cargados</button>}
        {esAdmin && <button className="btn btn-ghost" title="Excel con los productos agregados en el sistema que aún no tienen precio, para cotizarlos" onClick={() => descargar("/productos/exportar/para-cotizar", `Productos_nuevos_para_cotizar_${hoyISO()}.xlsx`).catch((e) => notify(e.message, "danger"))}>↓ Para cotizar</button>}
        {esGerencia && <button className="btn btn-ghost" title="Catálogo completo en el formato LISTADO_CONSOLIDADO_FERRETERIA (siguiente versión), con hojas por categoría, resumen, registro de cambios, extras y cotizaciones" onClick={() => descargar("/productos/exportar/planilla").then(() => notify("✓ Planilla descargada")).catch((e) => notify(e.message, "danger"))}>↓ Planilla actualizada</button>}
        {esGerencia && <button className="btn btn-ghost" title="Productos que por el nombre son caja, bolsa o paquete pero tienen unidad UNIDAD" onClick={() => setRevUnidades(true)}>📏 Revisar unidades</button>}
        {esGerencia && <button className="btn btn-ghost" title="Productos con la misma descripción, para unirlos en uno" onClick={() => setRepetidos(true)}>Repetidos</button>}
        <button className="btn btn-primary" onClick={() => setEditar({ nombre: "", categoria: categoria !== "Todas" ? categoria : (categorias[0]?.categoria || ""), unidad: "UNIDAD" })}>+ Nuevo producto</button>
      </div>

      {(revision === "sin_precio" || revision === "aviso" || revision === "antiguo") && resumen && (
        <div className="panel">
          <div className="panel-titulo">{revision === "sin_precio" ? "Productos sin precio por categoría (para pedir cotización)" : revision === "antiguo" ? "Precios antiguos por categoría (pedir cotización nueva)" : "Avisos por categoría"}</div>
          {revision === "sin_precio" && llenados && (
            <div className="mini" style={{ marginBottom: 8 }}>
              Este mes se llenaron <strong>{llenados.total_mes}</strong> precios que faltaban ({llenados.con_facturas} con facturas de compra) · faltan <strong>{llenados.faltan}</strong> sin precio: descárgalos con "↓ Para cotizar".
            </div>
          )}
          <div className="chips">
            {resumen.filter((r) => (revision === "sin_precio" ? r.sin_precio : revision === "antiguo" ? r.antiguos : r.con_aviso) > 0).map((r) => (
              <button key={r.categoria} className={`chip ${categoria === r.categoria ? "activo" : ""}`} onClick={() => setCategoria(categoria === r.categoria ? "Todas" : r.categoria)}>
                {r.categoria} <strong>{revision === "sin_precio" ? r.sin_precio : revision === "antiguo" ? r.antiguos : r.con_aviso}</strong>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="table-wrap">
        <table className="table table-compacta">
          <thead>
            <tr>
              <th>N°</th><th className="col-desc">Descripción</th><th>Unidad</th>
              {esAdmin && <th>P. compra</th>}
              {esAdmin && <th>Proveedor</th>}
              <th>Convenio</th><th>Particular</th>
              {esAdmin && <th>Opción 2</th>}
              {esAdmin && <th>Opción 3</th>}
              {esAdmin && <th>Revisar</th>}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {loading ? <tr className="empty-row"><td colSpan={cols}><span className="spinner"></span>Cargando...</td></tr>
              : productos.length === 0 ? <tr className="empty-row"><td colSpan={cols}>// sin resultados</td></tr>
              : productos.slice(0, mostrar).map((p) => {
                const sinPrecio = !(Number(p.precio_convenio) > 0);
                return (
                  <tr key={p.id}>
                    <td className="id-cell">{p.codigo ?? "—"}</td>
                    <td>
                      {p.nombre}
                      <div className="mini">{p.categoria}{p.certificacion ? ` · ${p.certificacion}` : ""}{p.modelo_equivalente ? ` · ${p.modelo_equivalente}` : ""}{esAdmin && p.fecha_precio ? ` · act. ${fecha(p.fecha_precio)}` : ""}{p.precio_antiguo && <span className="antiguo" title="Precio antiguo: conviene pedir cotización nueva"> · ⏱ precio {haceMeses(p.fecha_precio)}</span>}</div>
                    </td>
                    <td className="mini">{p.unidad}{!UNIDADES.includes(p.unidad) && <span title="Unidad que no está en la lista: revisar" style={{ color: "var(--warn)" }}> ⚠</span>}</td>
                    {esAdmin && <td className="price-cell compra">{sinPrecio ? "—" : fmt(p.precio_compra)}{p.confirmado && <span className="ok-confirm" title="Precio confirmado">✓</span>}</td>}
                    {esAdmin && <td className="mini">{p.proveedor || "—"}</td>}
                    <td className="price-cell">{sinPrecio ? <span className="mini">sin precio</span> : fmt(p.precio_convenio)}</td>
                    <td className="price-cell">{sinPrecio ? "" : fmt(p.precio_particular)}</td>
                    {esAdmin && <td className="mini">{p.opcion2_proveedor ? `${p.opcion2_proveedor} ${fmt(p.opcion2_precio)}` : "—"}</td>}
                    {esAdmin && <td className="mini">{p.opcion3_proveedor ? `${p.opcion3_proveedor} ${fmt(p.opcion3_precio)}` : "—"}</td>}
                    {esAdmin && <td className="mini revisar-cell" title={p.revisar || ""}>{p.confirmado ? <span style={{ color: "var(--success)" }}>OK CONFIRM.</span> : p.revisar || ""}</td>}
                    <td>
                      <div className="actions">
                        {esAdmin && <button className="btn btn-ghost btn-sm" onClick={() => setPrecios(p)}>Precios</button>}
                        {p.activo === false
                          ? esGerencia && <button className="btn btn-success btn-sm" onClick={async () => {
                            try { await api(`/productos/${p.id}?activar=1`, { method: "DELETE" }); notify("✓ Producto reactivado"); invalidarProductos(); cargar(); } catch (e) { notify(e.message, "danger"); }
                          }}>↺ Reactivar</button>
                          : esGerencia && <button className="btn btn-ghost btn-sm" onClick={() => setEditar(p)}>Editar</button>}
                        {onCotizar && <button className={`btn btn-sm ${enCotizacion(p.id) ? "btn-success" : "btn-ghost"}`} onClick={() => onCotizar(p)}>
                          {enCotizacion(p.id) ? "✓ En cot." : "+ Cotizar"}
                        </button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
      <div className="toolbar" style={{ marginTop: 10 }}>
        <span className="mini">{productos.length.toLocaleString("es-CL")} productos{productos.length > mostrar ? ` · mostrando ${mostrar}` : ""}
          {productos[0]?._aproximado && <strong style={{ color: "var(--warn, #b5651d)" }}> · no hay exactos para "{busqueda}": se muestran los parecidos (revisa cómo está escrito)</strong>}</span>
        {productos.length > mostrar && <button className="btn btn-ghost btn-sm" onClick={() => setMostrar((m) => m + POR_PAGINA * 2)}>Ver más</button>}
      </div>

      {editar && <EditarProducto producto={editar} esAdmin={esAdmin} esGerencia={esGerencia} categorias={categorias} proveedores={proveedores} notify={notify}
        onClose={() => setEditar(null)} onGuardado={() => { setEditar(null); refrescar(); }} />}
      {revUnidades && <RevisarUnidades notify={notify} onClose={() => { setRevUnidades(false); refrescar(); }} />}
      {repetidos && <Repetidos notify={notify} onClose={() => { setRepetidos(false); refrescar(); }} />}
      {cargados && <DocumentosCargados notify={notify} onClose={() => setCargados(false)} />}
      {ultimos && <UltimosCargados notify={notify} onClose={() => setUltimos(false)} onEditar={setEditar} onPrecios={setPrecios} onCambio={refrescar} />}
      {documento && <DocumentoProveedor notify={notify} proveedores={proveedores} categorias={categorias} esGerencia={esGerencia} onClose={() => { setDocumento(false); refrescar(); }} />}
      {precios && <PreciosProducto producto={precios} puedeConfirmar={esGerencia} proveedores={proveedores} notify={notify}
        onClose={() => setPrecios(null)} onCambio={refrescar} />}
    </>
  );
}

function EditarProducto({ producto, esAdmin, esGerencia, categorias, proveedores, notify, onClose, onGuardado }) {
  const nuevo = !producto.id;
  const [form, setForm] = useState({ ...producto, precio_compra: "", proveedor: "" });
  const [similares, setSimilares] = useState(null); // M9: parecidos encontrados antes de crear
  const [fusionar, setFusionar] = useState(null); // gerencia: producto repetido a juntar con este
  const [guardando, setGuardando] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const guardar = async () => {
    if (!form.nombre?.trim()) return notify("La descripción es obligatoria", "danger");
    setGuardando(true);
    try {
      const body = {
        nombre: form.nombre, categoria: form.categoria, unidad: form.unidad, codigo: form.codigo || undefined,
        certificacion: form.certificacion || "", ficha_tecnica: form.ficha_tecnica || "", modelo_equivalente: form.modelo_equivalente || "",
        ...(esGerencia ? { contenido: Number(form.contenido) > 1 ? Number(form.contenido) : null, formato_de: form.formato_de || null } : {}),
      };
      if (nuevo) {
        if (esAdmin && Number(form.precio_compra) > 0) Object.assign(body, { precio_compra: Number(form.precio_compra), proveedor: form.proveedor });
        try {
          await api("/productos", { method: "POST", body: { ...body, forzar: !!similares } });
        } catch (e) {
          // M9: hay productos parecidos; se muestran y se puede crear igual (M10: otra marca, calidad o medida)
          if (e.status === 409 && !similares) {
            const r = await api(`/productos/similares?nombre=${encodeURIComponent(form.nombre)}&categoria=${encodeURIComponent(form.categoria || "")}`);
            setSimilares(r);
            notify(e.message, "danger");
            return;
          }
          throw e;
        }
      } else {
        await api(`/productos/${producto.id}`, { method: "PUT", body });
      }
      notify(nuevo ? "✓ Producto creado" : "✓ Producto actualizado");
      onGuardado();
    } catch (e) { notify(e.message, "danger"); }
    finally { setGuardando(false); }
  };

  const desactivar = async () => {
    if (!(await confirmar(`¿Desactivar "${producto.nombre}"?\nNo se borra: deja de aparecer en el catálogo y en las búsquedas, y se puede reactivar desde el filtro "Desactivados".`, { titulo: "Desactivar producto", boton: "Desactivar", peligro: true }))) return;
    try { const r = await api(`/productos/${producto.id}`, { method: "DELETE" }); notify(r.message || "Producto desactivado", "danger"); onGuardado(); }
    catch (e) { notify(e.message, "danger"); }
  };

  return (
    <Modal titulo={nuevo ? "// Nuevo producto" : `// Editar N° ${producto.codigo ?? ""}`} onClose={onClose}
      footer={<>
        {!nuevo && esGerencia && <button className="btn btn-danger" onClick={desactivar}>Desactivar</button>}
        <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" onClick={guardar} disabled={guardando}>{guardando ? "Guardando..." : "Guardar"}</button>
      </>}>
      {nuevo && <div className="mini">Un producto parecido pero distinto (otra calidad, marca o medida) va como línea aparte.</div>}
      {similares && (
        <div className="aviso">
          <strong>¿Ya existe?</strong> Hay productos parecidos:
          <ul style={{ margin: "6px 0 6px 18px" }}>{similares.map((x) => <li key={x.id}>N° {x.codigo ?? x.id} · {x.nombre} <span className="mini">({x.unidad}{x.precio_compra ? ` · ${fmt(x.precio_compra)}` : ""} · {x.parecido}% parecido)</span></li>)}</ul>
          Si es el mismo, cancela y usa ese. Si es otra marca, calidad o medida, pulsa <strong>Guardar</strong> otra vez para crearlo como línea aparte.
        </div>
      )}
      <div className="field">
        <label>Descripción estándar</label>
        <input value={form.nombre || ""} onChange={(e) => set("nombre", e.target.value)} placeholder='Ej: TUBERÍA PVC HIDRÁULICA PRESIÓN 20 MM X 6 MT' />
      </div>
      <div className="fields-row">
        <div className="field">
          <label>Categoría</label>
          {esGerencia ? <SelectorCategoria value={form.categoria || ""} onChange={(v) => set("categoria", v)} categorias={categorias} />
            : <div className="mini" style={{ paddingTop: 8 }}>Queda en <strong>POR CLASIFICAR</strong> para que gerencia lo revise.</div>}
        </div>
        <div className="field">
          <label>Unidad</label>
          <select value={form.unidad || "UNIDAD"} onChange={(e) => set("unidad", e.target.value)}>
            {form.unidad && !UNIDADES.includes(form.unidad) && <option value={form.unidad}>{form.unidad} (por revisar: elige una de la lista)</option>}
            {UNIDADES.map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </div>
        {esGerencia && (
          <div className="field">
            <label>Contenido por envase (unidades)</label>
            <input type="number" min="0" value={form.contenido ?? ""} placeholder={contenidoDeNombre(form.nombre) ? `según el nombre: ${contenidoDeNombre(form.nombre)}` : "vacío = se vende suelto"}
              onChange={(e) => set("contenido", e.target.value)} />
            {!form.contenido && contenidoDeNombre(form.nombre) && <button type="button" className="link mini" onClick={() => set("contenido", contenidoDeNombre(form.nombre))}>Usar {contenidoDeNombre(form.nombre)} (dice el nombre)</button>}
            {(Number(form.contenido) > 1 || contenidoDeNombre(form.nombre)) && (form.unidad || "UNIDAD") === "UNIDAD" && <span className="mini" style={{ color: "var(--warn)" }}>Si el precio es por caja o bolsa, la unidad debería ser CAJA, BOLSA o PACK.</span>}
          </div>
        )}
      </div>
      {esGerencia && !nuevo && <FormatoDe form={form} set={set} />}
      <details open={!!(form.certificacion || form.ficha_tecnica || form.modelo_equivalente) || /EPP/i.test(form.categoria || "")}>
        <summary className="mini" style={{ cursor: "pointer", marginBottom: 8 }}>Datos técnicos (EPP y licitaciones)</summary>
        <div className="fields-row">
          <div className="field"><label>Certificación</label><input value={form.certificacion || ""} onChange={(e) => set("certificacion", e.target.value)} placeholder="Ej: ISP, NCh 461" /></div>
          <div className="field"><label>Modelo equivalente</label><input value={form.modelo_equivalente || ""} onChange={(e) => set("modelo_equivalente", e.target.value)} placeholder='Ej: tipo MSA V-Gard' /></div>
        </div>
        <div className="field"><label>Ficha técnica (enlace al PDF)</label><input value={form.ficha_tecnica || ""} onChange={(e) => set("ficha_tecnica", e.target.value)} placeholder="https://..." />
          {form.ficha_tecnica && /^https?:\/\//.test(form.ficha_tecnica) && <a className="link" href={form.ficha_tecnica} target="_blank" rel="noreferrer">Abrir ficha ↗</a>}</div>
      </details>
      {!nuevo && esGerencia && (
        <div className="panel">
          <div className="panel-titulo">¿Está repetido?</div>
          {!fusionar
            ? <button className="btn btn-ghost btn-sm" onClick={async () => { try { setFusionar(await api(`/productos/similares?nombre=${encodeURIComponent(producto.nombre)}&categoria=${encodeURIComponent(producto.categoria || "")}&excluir=${producto.id}`)); } catch (e) { notify(e.message, "danger"); } }}>Buscar repetidos de este producto</button>
            : fusionar.length === 0 ? <div className="mini">No encontré productos parecidos.</div>
            : <>
              <div className="mini">Fusionar junta el historial de precios del repetido en este producto; las cotizaciones, ventas y compras que lo usaban pasan a este, y el repetido queda inactivo.</div>
              {fusionar.map((x) => (
                <div key={x.id} className="pago-form" style={{ marginTop: 6 }}>
                  <span style={{ flex: 1 }}>N° {x.codigo ?? x.id} · {x.nombre} <span className="mini">({x.parecido}%)</span></span>
                  <button className="btn btn-danger btn-sm" onClick={async () => {
                    if (!(await confirmar(`¿Fusionar "${x.nombre}" dentro de "${producto.nombre}"?\nEl repetido queda inactivo.`, { titulo: "Fusionar productos", boton: "Fusionar", peligro: true }))) return;
                    try { await api(`/productos/${producto.id}/fusionar`, { method: "POST", body: { duplicado_id: x.id } }); notify("✓ Productos fusionados"); onGuardado(); }
                    catch (e) { notify(e.message, "danger"); }
                  }}>Fusionar aquí</button>
                </div>
              ))}
            </>}
        </div>
      )}
      {nuevo && esAdmin && (
        <div className="fields-row">
          <div className="field">
            <label>Precio compra neto (opcional)</label>
            <input type="number" value={form.precio_compra} onChange={(e) => set("precio_compra", e.target.value)} />
          </div>
          <div className="field">
            <label>Proveedor</label>
            <InputProveedor value={form.proveedor} mayus lista={proveedores.map((p) => p.nombre)} onChange={(v) => set("proveedor", v)} />
            <datalist id="lista-proveedores">{proveedores.map((p) => <option key={p.id} value={p.nombre} />)}</datalist>
          </div>
        </div>
      )}
      {!nuevo && <div className="mini">Los precios se cambian en <strong>Precios</strong>: cada precio queda en el historial con su fecha.</div>}
    </Modal>
  );
}

const PRECIO_VACIO = { proveedor: "", precio: "", con_iva: false, total_linea: "", cantidad: "", fecha: "", documento: "", descripcion_proveedor: "", marca: "", calce: "exacto", origen: "", descuento_pct: "", descuento_desde: "" };

export function PreciosProducto({ producto: inicial, puedeConfirmar, proveedores, notify, onClose, onCambio, pie, aviso }) {
  const [producto, setProducto] = useState(inicial);
  const [hist, setHist] = useState(null);
  const [form, setForm] = useState({ ...PRECIO_VACIO, fecha: hoyISO() });
  const [porTotal, setPorTotal] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [verCambios, setVerCambios] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const cargar = useCallback(async () => {
    try { setHist(await api(`/productos/${inicial.id}/precios`)); } catch (e) { notify(e.message, "danger"); }
  }, [inicial.id, notify]);
  useEffect(() => { cargar(); }, [cargar]);

  const despues = (p, msg) => { setProducto(p); cargar(); onCambio(); notify(msg); };
  const accion = async (fn, msg) => {
    try { despues(await fn(), msg); } catch (e) { notify(e.message, "danger"); }
  };

  const agregar = async () => {
    setEnviando(true);
    try {
      const body = { ...form };
      if (porTotal) delete body.precio; else { delete body.total_linea; }
      const r = await api(`/productos/${producto.id}/precios`, { method: "POST", body });
      despues(r.producto, `✓ Precio ${r.precio.proveedor} ${fmt(r.precio.precio)} registrado`);
      setForm({ ...PRECIO_VACIO, fecha: form.fecha });
    } catch (e) { notify(e.message, "danger"); }
    finally { setEnviando(false); }
  };
  const descartar = async (pr) => {
    const motivo = await pedirTexto(`Motivo para descartar el precio de ${pr.proveedor} ${fmt(pr.precio)}:`, { titulo: "Descartar precio", placeholder: "otra medida, otra calidad, precio antiguo...", boton: "Descartar", obligatorio: true });
    if (motivo) accion(() => api(`/precios/${pr.id}/descartar`, { method: "POST", body: { motivo } }), "Precio descartado");
  };

  const sinPrecio = !(Number(producto.precio_compra) > 0);
  const precioPrevio = porTotal
    ? (Number(form.total_linea) > 0 && Number(form.cantidad) > 0 ? Number(form.total_linea) / Number(form.cantidad) : 0)
    : Number(form.precio) || 0;
  const neto = Math.round(form.con_iva ? precioPrevio / 1.19 : precioPrevio);

  return (
    <Modal titulo={`// Precios · N° ${producto.codigo ?? ""}`} onClose={onClose} ancho={980}
      footer={<>{pie}<button className="btn btn-ghost" onClick={onClose}>Cerrar</button></>}>
      {aviso}
      <div className="hist-nombre">{producto.nombre} <span className="mini">{producto.unidad} · {producto.categoria}</span></div>

      <div className="vigente">
        <div className="vigente-principal">
          <span className="stat-label">Precio compra vigente</span>
          <strong>{sinPrecio ? "Sin precio" : fmt(producto.precio_compra)}</strong>
          <span className="mini">{producto.proveedor || "—"}{producto.fecha_precio ? ` · ${fecha(producto.fecha_precio)}` : ""}</span>
          {producto.confirmado ? <span className="estado estado-ok">✓ Confirmado</span> : !sinPrecio && <span className="estado estado-warn">Sin confirmar</span>}
        </div>
        <div><span className="stat-label">Convenio</span><strong>{fmt(producto.precio_convenio)}</strong></div>
        <div><span className="stat-label">Particular</span><strong>{fmt(producto.precio_particular)}</strong></div>
        <div><span className="stat-label">Opción 2</span><strong>{producto.opcion2_proveedor ? fmt(producto.opcion2_precio) : "—"}</strong><span className="mini">{producto.opcion2_proveedor || ""}</span></div>
        <div><span className="stat-label">Opción 3</span><strong>{producto.opcion3_proveedor ? fmt(producto.opcion3_precio) : "—"}</strong><span className="mini">{producto.opcion3_proveedor || ""}</span></div>
      </div>
      {producto.revisar && !producto.confirmado && <div className="aviso" style={{ marginBottom: 0 }}>REVISAR: {producto.revisar}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {puedeConfirmar && !sinPrecio && !producto.confirmado && <button className="btn btn-success btn-sm" onClick={() => accion(() => api(`/productos/${producto.id}/confirmar`, { method: "POST", body: {} }), "✓ Precio confirmado")}>✓ Confirmar precio vigente</button>}
        {puedeConfirmar && producto.confirmado && <button className="btn btn-ghost btn-sm" onClick={() => accion(() => api(`/productos/${producto.id}/desconfirmar`, { method: "POST" }), "Confirmación quitada")}>Quitar confirmación</button>}
        <span className="mini" style={{ alignSelf: "center" }}>Un precio confirmado solo lo reemplaza una cotización nueva más barata.</span>
      </div>

      {!puedeConfirmar && <div className="mini">Los precios los carga gerencia, o entran solos al subir cotizaciones y facturas de proveedores.</div>}
      {puedeConfirmar && <div className="panel">
        <div className="panel-titulo">Cargar precio de proveedor</div>
        <div className="fields-row tres">
          <div className="field">
            <label>Proveedor</label>
            <InputProveedor value={form.proveedor} mayus lista={proveedores.map((p) => p.nombre)} onChange={(v) => set("proveedor", v)} placeholder="MADESUR, CYC..." />
            <datalist id="lista-proveedores-precio">{proveedores.map((p) => <option key={p.id} value={p.nombre} />)}</datalist>
          </div>
          {porTotal ? (
            <div className="fields-row" style={{ gap: 6 }}>
              <div className="field"><label>Total línea</label><input type="number" value={form.total_linea} onChange={(e) => set("total_linea", e.target.value)} /></div>
              <div className="field"><label>Cantidad</label><input type="number" value={form.cantidad} onChange={(e) => set("cantidad", e.target.value)} /></div>
            </div>
          ) : (
            <div className="field"><label>Precio unitario</label><input type="number" value={form.precio} onChange={(e) => set("precio", e.target.value)} /></div>
          )}
          <div className="field"><label>Fecha</label><input type="date" value={form.fecha} onChange={(e) => set("fecha", e.target.value)} /></div>
        </div>
        <div className="fields-row tres">
          <div className="field"><label>N° cotización / factura</label><input value={form.documento} onChange={(e) => set("documento", e.target.value)} placeholder="COT MA00041930" /></div>
          <div className="field"><label>Marca</label><input value={form.marca} onChange={(e) => set("marca", e.target.value)} /></div>
          <div className="field">
            <label>Calce</label>
            <select value={form.calce} onChange={(e) => set("calce", e.target.value)}>
              <option value="exacto">Exacto</option><option value="equivalente">Equivalente (otra marca)</option><option value="parecido">Parecido</option>
            </select>
          </div>
        </div>
        <div className="field"><label>Descripción del proveedor (tal cual viene)</label><input value={form.descripcion_proveedor} onChange={(e) => set("descripcion_proveedor", e.target.value)} /></div>
        <div className="fields-row tres">
          <div className="field">
            <label>Origen del precio</label>
            <select value={form.origen} onChange={(e) => { set("origen", e.target.value); if (e.target.value === "web") set("con_iva", true); }}>
              {ORIGENES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
          </div>
          <div className="field"><label>Descuento por volumen (%)</label><input type="number" value={form.descuento_pct} onChange={(e) => set("descuento_pct", e.target.value)} placeholder="Opcional" /></div>
          <div className="field"><label>Desde cantidad</label><input type="number" value={form.descuento_desde} onChange={(e) => set("descuento_desde", e.target.value)} placeholder="Ej: 50" /></div>
        </div>
        {(form.descuento_pct || form.origen.startsWith("oc") || form.origen.startsWith("factura")) && <div className="mini">
          {form.descuento_pct ? "El descuento queda anotado, pero el precio de compra se guarda a precio lista (no siempre se compra volumen). " : ""}
          {form.origen === "oc_cliente" || form.origen === "factura_sin_proveedor" ? "Precio de referencia: cualquier cotización real de proveedor lo reemplaza." : ""}
        </div>}
        <div className="pago-form">
          <label className="check"><input type="checkbox" checked={form.con_iva} onChange={(e) => set("con_iva", e.target.checked)} />Precio con IVA (web/tienda) — se divide por 1,19</label>
          <label className="check"><input type="checkbox" checked={porTotal} onChange={(e) => setPorTotal(e.target.checked)} />Solo tengo el total de la línea</label>
          <span className="mini" style={{ marginLeft: "auto" }}>Neto unitario: <strong style={{ color: "var(--accent)" }}>{neto ? fmt(neto) : "—"}</strong></span>
          <button className="btn btn-primary btn-sm" disabled={enviando || !form.proveedor || !neto} onClick={agregar}>{enviando ? "Guardando..." : "+ Registrar precio"}</button>
        </div>
        {form.calce === "parecido" && <div className="mini" style={{ color: "var(--warn)" }}>Si es otra calidad, marca o medida, conviene crear un producto aparte en vez de cargarlo aquí.</div>}
      </div>}

      <div className="panel">
        <div className="panel-titulo">
          Historial de precios
          <button className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={() => setVerCambios((v) => !v)}>{verCambios ? "Ver precios" : "Ver registro de cambios"}</button>
        </div>
        {!hist ? <span className="mini"><span className="spinner"></span>Cargando...</span> : verCambios ? (
          hist.cambios.length === 0 ? <div className="mini">Sin cambios registrados</div> : (
            <table className="table table-compacta">
              <thead><tr><th>Fecha</th><th>Usuario</th><th>Campo</th><th>Antes</th><th>Después</th><th>Motivo</th></tr></thead>
              <tbody>{hist.cambios.map((c) => (
                <tr key={c.id}><td className="mini">{new Date(c.createdAt).toLocaleString("es-CL")}</td><td className="mini">{c.usuario}</td><td className="mini">{c.campo}</td><td className="mini">{c.antes}</td><td className="mini">{c.despues}</td><td className="mini">{c.motivo}</td></tr>
              ))}</tbody>
            </table>
          )
        ) : hist.precios.length === 0 ? <div className="mini">Sin precios registrados</div> : (
          <table className="table table-compacta">
            <thead><tr><th>Fecha</th><th>Proveedor</th><th>Neto unit.</th><th>Documento</th><th>Descripción proveedor</th><th>Calce</th><th></th></tr></thead>
            <tbody>{hist.precios.map((pr) => (
              <tr key={pr.id} className={pr.descartado ? "fila-anulada" : ""}>
                <td className="mini">{fecha(pr.fecha)}</td>
                <td className="mini">{pr.proveedor}{pr.origen === "web" ? " (web)" : pr.origen === "oc_cliente" ? " (ref. OC cliente)" : pr.origen === "factura_sin_proveedor" ? " (ref. factura)" : ""}{pr.descuento_pct ? <div>dcto {Number(pr.descuento_pct)}%{pr.descuento_desde ? ` desde ${Number(pr.descuento_desde)}` : ""}</div> : null}</td>
                <td className="price-cell compra">{fmt(pr.precio)}</td>
                <td className="mini">{pr.documento || "—"}</td>
                <td className="mini">{pr.descripcion_proveedor || ""}{pr.marca ? ` · ${pr.marca}` : ""}{pr.descartado ? ` · DESCARTADO: ${pr.motivo || ""}` : ""}</td>
                <td className="mini">{pr.calce || ""}</td>
                <td>
                  <div className="actions">
                    {pr.descartado
                      ? <button className="btn btn-ghost btn-sm" onClick={() => accion(() => api(`/precios/${pr.id}/restaurar`, { method: "POST" }), "Precio restaurado")}>Restaurar</button>
                      : <>
                        {puedeConfirmar && <button className="btn btn-ghost btn-sm" title="Usar y confirmar este precio" onClick={() => accion(() => api(`/productos/${producto.id}/confirmar`, { method: "POST", body: { precio_id: pr.id } }), `✓ Confirmado ${pr.proveedor}`)}>Usar</button>}
                        <button className="btn btn-danger btn-sm" title="Descartar" onClick={() => descartar(pr)}>✕</button>
                      </>}
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </Modal>
  );
}



// Mismo producto en otro formato (por metro / rollo 25 m / rollo 100 m): una factura de uno calcula el precio de los otros
function FormatoDe({ form, set }) {
  const productos = useProductos();
  const base = form.formato_de ? productos.find((p) => p.id === Number(form.formato_de)) : null;
  const hermanos = productos.filter((p) => p.id !== form.id && ((form.formato_de && (p.id === Number(form.formato_de) || Number(p.formato_de) === Number(form.formato_de))) || Number(p.formato_de) === form.id));
  return (
    <div className="panel">
      <div className="panel-titulo">Mismo producto, otro formato</div>
      <div className="mini" style={{ marginBottom: 6 }}>Ej: manguera por metro, rollo 25 m y rollo 100 m. Al registrar una factura de uno, los otros reciben su precio calculado (marcado como "calculado").</div>
      <SelectorProducto valor={base} productos={productos.filter((p) => p.id !== form.id)} precioDe={(p) => p.precio_compra} onChange={(p) => set("formato_de", p ? (p.formato_de || p.id) : null)} />
      {hermanos.length > 0 && <div className="mini" style={{ marginTop: 6 }}>Formatos unidos: {hermanos.map((p) => `N° ${p.codigo} ${p.nombre}`).join(" · ")}</div>}
    </div>
  );
}

function RevisarUnidades({ notify, onClose }) {
  const [lista, setLista] = useState(null);
  const [marcados, setMarcados] = useState({});
  const [guardando, setGuardando] = useState(false);
  useEffect(() => { api("/productos/revisar-unidades").then((r) => { setLista(r); setMarcados(Object.fromEntries(r.map((p) => [p.id, p.sugerida]))); }).catch((e) => notify(e.message, "danger")); }, [notify]);
  const cambios = Object.entries(marcados).filter(([, u]) => u).map(([id, unidad]) => ({ id: Number(id), unidad }));
  const guardar = async () => {
    setGuardando(true);
    try { const r = await api("/productos/corregir-unidades", { method: "POST", body: { cambios } }); notify(`✓ ${r.cambiados} unidad(es) corregida(s)`); invalidarProductos(); onClose(); }
    catch (e) { notify(e.message, "danger"); } finally { setGuardando(false); }
  };
  return (
    <Modal titulo="// Revisar unidades" onClose={onClose} ancho={760}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cerrar</button>
        <button className="btn btn-primary" disabled={!cambios.length || guardando} onClick={guardar}>{guardando ? "Guardando..." : `Corregir ${cambios.length}`}</button></>}>
      <div className="mini" style={{ marginBottom: 8 }}>Por el nombre son caja, bolsa o paquete, pero la unidad dice UNIDAD. Así el precio de una factura por unidad se confunde con el de la caja. Desmarca los que estén bien.</div>
      {!lista ? <div className="mini">Cargando…</div> : !lista.length ? <div className="mini">✓ No hay productos por revisar.</div> :
        lista.map((p) => (
          <div key={p.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
            <input type="checkbox" checked={!!marcados[p.id]} onChange={(e) => setMarcados((m) => ({ ...m, [p.id]: e.target.checked ? p.sugerida : "" }))} />
            <span className="mini">N° {p.codigo}</span><span style={{ flex: 1, minWidth: 180 }}>{p.nombre}</span>
            <span className="mini">{p.unidad || "—"} →</span>
            <select className="select-linea" style={{ width: 120 }} value={marcados[p.id] || p.sugerida} disabled={!marcados[p.id]} onChange={(e) => setMarcados((m) => ({ ...m, [p.id]: e.target.value }))}>
              {UNIDADES.map((u) => <option key={u} value={u}>{u}</option>)}</select>
          </div>))}
    </Modal>
  );
}

function Repetidos({ notify, onClose }) {
  const [grupos, setGrupos] = useState(null);
  const cargar = useCallback(() => api("/productos/repetidos").then(setGrupos).catch((e) => notify(e.message, "danger")), [notify]);
  useEffect(() => { cargar(); }, [cargar]);
  const unir = async (queda, sale) => {
    if (!(await confirmar(`¿Unir N° ${sale.codigo} dentro de N° ${queda.codigo}?\n"${sale.nombre}"\nSus precios, cotizaciones, ventas y compras pasan a N° ${queda.codigo}. N° ${sale.codigo} queda inactivo.`, { titulo: "Unir productos repetidos", boton: "Unir", peligro: true }))) return;
    try { await api(`/productos/${queda.id}/fusionar`, { method: "POST", body: { duplicado_id: sale.id } }); notify(`✓ N° ${sale.codigo} unido a N° ${queda.codigo}`); invalidarProductos(); cargar(); }
    catch (e) { notify(e.message, "danger"); }
  };
  return (
    <Modal titulo="// Productos repetidos" onClose={onClose} ancho={820} footer={<button className="btn btn-ghost" onClick={onClose}>Cerrar</button>}>
      <div className="mini" style={{ marginBottom: 8 }}>Productos con la misma descripción. Elige cuál queda; el otro pasa a él con todo su historial. Se une de a un par, con confirmación.</div>
      {!grupos ? <div className="mini">Cargando…</div> : !grupos.length ? <div className="mini">✓ No hay productos repetidos.</div> :
        grupos.map((g) => (
          <div key={g.map((p) => p.id).join("-")} className="panel" style={{ marginBottom: 8 }}>
            {g.map((p) => (
              <div key={p.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "4px 0" }}>
                <span className="mini">N° {p.codigo}</span><span style={{ flex: 1, minWidth: 160 }}>{p.nombre}</span>
                <span className="mini">{p.unidad} · {Number(p.precio_compra) > 0 ? `${fmt(p.precio_compra)} ${p.proveedor || ""}` : "sin precio"}</span>
                {g.filter((x) => x.id !== p.id).map((x) => <button key={x.id} className="btn btn-ghost btn-sm" onClick={() => unir(p, x)}>Queda N° {p.codigo}, unir N° {x.codigo}</button>)}
              </div>))}
          </div>))}
    </Modal>
  );
}
