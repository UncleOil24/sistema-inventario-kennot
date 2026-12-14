import { useState, useEffect } from "react";
import { Modal, Estado, confirmar } from "./ui";
import { api } from "./lib";

// Si el teléfono o el correo están escritos dentro del contacto, se muestran en su columna (solo en pantalla)
const fonoDe = (t) => { const m = String(t || "").match(/\+?56[\s.-]?\d(?:[\s.-]?\d){8}|\b[29](?:[\s.-]?\d){8}\b/); return m ? m[0].trim() : ""; };
const correoDe = (t) => (String(t || "").match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/) || [""])[0];
const VACIO = { nombre: "", razon_social: "", rut: "", contacto: "", telefono: "", email: "", direccion: "", comuna: "", rubro: "", tipo: "proveedor", notas: "", excluido: false, motivo_exclusion: "" };

export default function Proveedores({ esAdmin, proveedores, loading, recargar, notify }) {
  // Al entrar se vuelve a pedir la lista: los proveedores creados al registrar facturas, gastos o compras a mano aparecen al tiro
  useEffect(() => { recargar?.(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [unir, setUnir] = useState(null); // proveedor que se une con otro
  const [form, setForm] = useState(null); // null | objeto en edición
  const [guardando, setGuardando] = useState(false);
  const [busqueda, setBusqueda] = useState("");

  const lista = proveedores.filter((p) => {
    const q = busqueda.toLowerCase();
    return !q || [p.nombre, p.razon_social, p.rut, p.rubro, p.contacto, p.comuna].some((v) => (v || "").toLowerCase().includes(q));
  });

  const guardar = async () => {
    if (!form.nombre) return notify("El nombre es obligatorio", "danger");
    setGuardando(true);
    try {
      const antes = form.id ? proveedores.find((p) => p.id === form.id) : null;
      const nuevo = String(form.nombre).trim().toUpperCase();
      const renombra = antes && nuevo !== String(antes.nombre).toUpperCase();
      const existe = renombra && proveedores.find((p) => p.id !== form.id && String(p.nombre).toUpperCase() === nuevo);
      if (renombra && !(await confirmar(existe
        ? `Ya existe el proveedor ${nuevo}: ${antes.nombre} se juntará con él. Sus precios del catálogo, compras y documentos pasan a ${nuevo}.`
        : `El nombre ${antes.nombre} cambia a ${nuevo} en todo el sistema: precios del catálogo, planilla, compras y documentos cargados.`, { titulo: "Cambiar nombre del proveedor", boton: existe ? "Juntar" : "Cambiar nombre" }))) { setGuardando(false); return; }
      if (form.id) await api(`/proveedores/${form.id}`, { method: "PUT", body: form });
      else await api("/proveedores", { method: "POST", body: form });
      notify(renombra ? `✓ ${antes.nombre} ahora es ${nuevo} en todo el sistema` : form.id ? "✓ Proveedor actualizado" : "✓ Proveedor agregado");
      setForm(null);
      recargar();
    } catch (e) { notify(e.message, "danger"); }
    finally { setGuardando(false); }
  };

  const eliminar = async (p) => {
    if (!(await confirmar(`¿Eliminar a ${p.nombre}?\nSus órdenes de compra se conservan.`, { titulo: "Eliminar proveedor", boton: "Eliminar", peligro: true }))) return;
    try { await api(`/proveedores/${p.id}`, { method: "DELETE" }); notify("Proveedor eliminado", "danger"); recargar(); }
    catch (e) { notify(e.message, "danger"); }
  };

  const campo = (k, label, ph) => (
    <div className="field">
      <label>{label}</label>
      <input value={form[k] || ""} onChange={(e) => setForm({ ...form, [k]: e.target.value })} placeholder={ph} />
    </div>
  );

  return (
    <>
      <div className="toolbar">
        <div className="search-wrap">
          <span className="search-icon">⌕</span>
          <input className="search-input" placeholder="Buscar por nombre, RUT, rubro o comuna (ej. eléctrico, pinturas, EPP)..." value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
          {busqueda && <button type="button" className="search-clear" title="Borrar búsqueda" onClick={() => setBusqueda("")}>✕</button>}
        </div>
        <div className="mini">{proveedores.length} proveedores</div>
        <button className="btn btn-primary" onClick={() => setForm({ ...VACIO })}>+ Nuevo proveedor</button>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Nombre corto</th><th>Razón social / RUT</th><th>Tipo</th><th>Contacto</th><th>Teléfono</th><th>Email</th><th>Acciones</th></tr></thead>
          <tbody>
            {loading ? <tr className="empty-row"><td colSpan={7}><span className="spinner"></span>Cargando...</td></tr>
              : lista.length === 0 ? <tr className="empty-row"><td colSpan={7}>// sin proveedores</td></tr>
              : lista.map((p) => (
                <tr key={p.id}>
                  <td style={{ fontWeight: 500 }}>{p.nombre}{p.alias?.length > 0 && <div className="mini" title="Otros nombres: se reconocen como este proveedor">también: {p.alias.slice(0, 3).join(", ")}</div>}{p.rubro && <div className="mini">{p.rubro}</div>}{p.plazo_pago_dias > 0 && <div className="mini">paga a {p.plazo_pago_dias} días{Number(p.descuento_pronto_pago) > 0 ? ` · ${Number(p.descuento_pronto_pago)}% pronto pago` : ""}</div>}
                    {p.excluido && <div><span className="estado estado-warn" title={p.motivo_exclusion || ""}>Excluido del precio vigente</span></div>}</td>
                  <td className="mini">{p.razon_social || "—"}{p.rut ? ` · ${p.rut}` : ""}</td>
                  <td><Estado valor={p.tipo || "proveedor"} /></td>
                  <td className="mini" style={{ maxWidth: 300, minWidth: 180, whiteSpace: "normal", wordBreak: "break-word" }}>{p.contacto || "—"}</td>
                  <td className="mini" style={{ whiteSpace: "nowrap" }}>{p.telefono || fonoDe(p.contacto) || "—"}</td>
                  <td className="mini" style={{ whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: 260 }}>{p.email || correoDe(p.contacto) || "—"}{p.comuna && <div>{p.comuna}</div>}</td>
                  <td>
                    <div className="actions">
                      <button className="btn btn-ghost btn-sm" onClick={() => setForm({ ...p })}>Editar</button>
                      {esAdmin && <button className="btn btn-ghost btn-sm" title="Es el mismo proveedor que otro (ej. FERRECOM = MADESUR): se juntan" onClick={() => setUnir(p)}>Unir con…</button>}
                      {esAdmin && <button className="btn btn-danger btn-sm" onClick={() => eliminar(p)}>✕</button>}
                    </div>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>

      {form && (
        <Modal titulo={form.id ? "// Editar proveedor" : "// Nuevo proveedor"} onClose={() => setForm(null)}
          footer={<>
            <button className="btn btn-ghost" onClick={() => setForm(null)}>Cancelar</button>
            <button className="btn btn-primary" onClick={guardar} disabled={guardando}>{guardando ? "Guardando..." : "Guardar"}</button>
          </>}>
          <div className="fields-row">{campo("nombre", "Nombre corto", "Ej: MADESUR")}{campo("razon_social", "Razón social", "Ferretería Madesur SpA")}</div>
          <div className="fields-row">{campo("rut", "RUT", "76.000.000-0")}{campo("rubro", "Rubros (separados por coma)", "Eléctrico, gasfitería, pinturas, EPP...")}</div>
          <div className="field">
            <label>Tipo</label>
            <select value={form.tipo || "proveedor"} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
              <option value="proveedor">Proveedor (cotización / factura)</option>
              <option value="web">Tienda web (precio con IVA, se divide por 1,19)</option>
            </select>
          </div>
          {campo("contacto", "Contacto / vendedor", "Nombre, teléfono, correo")}
          <div className="fields-row">{campo("telefono", "Teléfono", "+569...")}{campo("email", "Email", "ventas@...")}</div>
          <div className="fields-row">{campo("direccion", "Dirección", "Ej: 14 Oriente 1186")}{campo("comuna", "Comuna", "Talca")}</div>
          <div className="fields-row tres">
            <div className="field"><label>Plazo de pago (días)</label>
              <input type="number" min="0" value={form.plazo_pago_dias ?? ""} onChange={(e) => setForm({ ...form, plazo_pago_dias: e.target.value === "" ? null : Number(e.target.value) })} placeholder="0 = contado" /></div>
            <div className="field"><label>Dcto. pronto pago (%)</label>
              <input type="number" min="0" step="0.5" value={form.descuento_pronto_pago ?? ""} onChange={(e) => setForm({ ...form, descuento_pronto_pago: e.target.value === "" ? null : Number(e.target.value) })} placeholder="Ej: 2" /></div>
            <div className="field"><label>Si se paga dentro de (días)</label>
              <input type="number" min="0" value={form.dias_pronto_pago ?? ""} onChange={(e) => setForm({ ...form, dias_pronto_pago: e.target.value === "" ? null : Number(e.target.value) })} placeholder="Ej: 10" /></div>
          </div>
          {esAdmin && (
            <div className="field">
              <label className="check">
                <input type="checkbox" checked={!!form.excluido} onChange={(e) => setForm({ ...form, excluido: e.target.checked })} />
                Excluir del precio vigente (sus cotizaciones quedan como historial, pero no compiten)
              </label>
              {form.excluido && <input value={form.motivo_exclusion || ""} onChange={(e) => setForm({ ...form, motivo_exclusion: e.target.value })} placeholder="Motivo (ej. es de Santiago, el flete sale más caro)" />}
            </div>
          )}
          {campo("notas", "Notas", "Condiciones de pago, vendedor, etc.")}
        </Modal>
      )}
      {unir && <UnirProveedor origen={unir} proveedores={proveedores} notify={notify} onClose={() => setUnir(null)} onHecho={() => { setUnir(null); recargar?.(); }} />}
    </>
  );
}

// Unir dos proveedores que son el mismo: todo lo del que sale pasa al que queda; el nombre que sale queda como alias
function UnirProveedor({ origen, proveedores, notify, onClose, onHecho }) {
  const [destino, setDestino] = useState("");
  const [uso, setUso] = useState(null);
  const [enviando, setEnviando] = useState(false);
  useEffect(() => { api(`/proveedores/${origen.id}/uso`).then(setUso).catch(() => setUso({})); }, [origen.id]);
  const dest = proveedores.find((p) => String(p.id) === String(destino));
  const hacer = async () => {
    if (!dest) return;
    setEnviando(true);
    try {
      await api(`/proveedores/${origen.id}`, { method: "PUT", body: { nombre: dest.nombre } });
      notify(`✓ ${origen.nombre} se unió con ${dest.nombre}: queda como otro nombre del mismo proveedor`, "success");
      onHecho();
    } catch (e) { notify(e.message, "danger"); } finally { setEnviando(false); }
  };
  return (
    <Modal titulo={`Unir ${origen.nombre} con otro proveedor`} onClose={onClose} ancho={520}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancelar</button><button className="btn btn-primary" disabled={!dest || enviando} onClick={hacer}>{enviando ? "Uniendo..." : dest ? `Unir con ${dest.nombre}` : "Unir"}</button></>}>
      <div className="field"><label>¿Con cuál proveedor es el mismo? (queda este nombre)</label>
        <select value={destino} onChange={(e) => setDestino(e.target.value)}>
          <option value="">— Elige el proveedor que queda —</option>
          {proveedores.filter((p) => p.id !== origen.id).map((p) => <option key={p.id} value={p.id}>{p.nombre}{p.razon_social ? ` · ${p.razon_social}` : ""}</option>)}
        </select></div>
      {uso && uso.precios != null && <div className="mini" style={{ marginBottom: 8 }}>
        Pasan a {dest ? dest.nombre : "el que elijas"}: <b>{uso.precios}</b> precios del catálogo · <b>{uso.productos}</b> productos · <b>{uso.compras}</b> compras · <b>{uso.ventas}</b> ventas · <b>{uso.cotizaciones}</b> cotizaciones, y lo aprendido de sus facturas.
      </div>}
      <div className="mini">«{origen.nombre}» queda como otro nombre de {dest ? dest.nombre : "ese proveedor"}: si vuelve a aparecer en una factura o planilla, se reconoce solo. Los datos que le falten (RUT, razón social, contacto) se completan con los de {origen.nombre}. Queda en el registro de cambios.</div>
    </Modal>
  );
}
