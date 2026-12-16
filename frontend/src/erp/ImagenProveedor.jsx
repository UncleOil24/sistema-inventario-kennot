// Imagen del detalle de materiales (sin precios ni cliente) para pedir precios a un proveedor por WhatsApp o correo.
// Se dibuja en un canvas: se ve en grande, se copia como imagen (pegar en WhatsApp Web) o se descarga en PNG.
import { useState, useEffect, useRef } from "react";
import { Modal } from "./ui";
import { idCot } from "./lib";

const ANCHO = 1100, MARGEN = 40, FILA_MIN = 34, FUENTE = 19;
const COLS = [{ t: "N°", w: 60 }, { t: "Descripción", w: 700 }, { t: "Unidad", w: 130 }, { t: "Cantidad", w: 130, der: true }];

function partir(ctx, texto, ancho) {
  const palabras = String(texto || "").split(/\s+/);
  const lineas = [];
  let actual = "";
  for (const p of palabras) {
    const prueba = actual ? `${actual} ${p}` : p;
    if (ctx.measureText(prueba).width > ancho && actual) { lineas.push(actual); actual = p; } else actual = prueba;
  }
  if (actual) lineas.push(actual);
  return lineas.length ? lineas : [""];
}

function dibujar(canvas, { titulo, subtitulo, lineas }) {
  const ctx = canvas.getContext("2d");
  ctx.font = `${FUENTE}px Arial, sans-serif`;
  const filas = lineas.map((l) => ({ ...l, partes: partir(ctx, l.desc, COLS[1].w - 20) }));
  const altoFila = (f) => Math.max(FILA_MIN, f.partes.length * (FUENTE + 6) + 12);
  const alto = 150 + filas.reduce((s, f) => s + altoFila(f), 0) + 70;
  const escala = 2; // nítida al hacer zoom en el celular
  canvas.width = ANCHO * escala; canvas.height = alto * escala;
  canvas.style.width = "100%";
  ctx.scale(escala, escala);
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, ANCHO, alto);
  ctx.fillStyle = "#1f2a36"; ctx.font = `bold 28px Arial, sans-serif`; ctx.fillText(titulo, MARGEN, 52);
  ctx.font = `17px Arial, sans-serif`; ctx.fillStyle = "#5b6673"; ctx.fillText(subtitulo, MARGEN, 82);
  // Cabecera
  let y = 110, x = MARGEN;
  ctx.fillStyle = "#2f6f68"; ctx.fillRect(MARGEN, y, ANCHO - 2 * MARGEN, 38);
  ctx.fillStyle = "#fff"; ctx.font = `bold ${FUENTE}px Arial, sans-serif`;
  for (const c of COLS) { ctx.textAlign = c.der ? "right" : "left"; ctx.fillText(c.t, c.der ? x + c.w - 12 : x + 10, y + 26); x += c.w; }
  y += 38;
  ctx.font = `${FUENTE}px Arial, sans-serif`;
  filas.forEach((f, k) => {
    const h = altoFila(f);
    ctx.fillStyle = k % 2 ? "#f3f6f8" : "#fff"; ctx.fillRect(MARGEN, y, ANCHO - 2 * MARGEN, h);
    ctx.fillStyle = "#1f2a36"; x = MARGEN;
    ctx.textAlign = "left"; ctx.fillText(String(k + 1), x + 10, y + 24); x += COLS[0].w;
    f.partes.forEach((p, j) => ctx.fillText(p, x + 10, y + 24 + j * (FUENTE + 6))); x += COLS[1].w;
    ctx.fillText(String(f.unidad || "").toUpperCase(), x + 10, y + 24); x += COLS[2].w;
    ctx.textAlign = "right"; ctx.font = `bold ${FUENTE}px Arial, sans-serif`; ctx.fillText(String(f.cantidad), x + COLS[3].w - 12, y + 24); ctx.font = `${FUENTE}px Arial, sans-serif`;
    ctx.strokeStyle = "#dde3e8"; ctx.beginPath(); ctx.moveTo(MARGEN, y + h); ctx.lineTo(ANCHO - MARGEN, y + h); ctx.stroke();
    y += h;
  });
  ctx.textAlign = "left"; ctx.fillStyle = "#5b6673"; ctx.font = `16px Arial, sans-serif`;
  ctx.fillText(`${filas.length} producto(s) · Favor indicar precio unitario neto, disponibilidad y plazo de entrega.`, MARGEN, y + 36);
}

export default function ImagenProveedor({ cot, empresa = "Kenott", notify, onClose }) {
  const canvas = useRef(null);
  const items = cot.items || [];
  const [cuales, setCuales] = useState("todas");
  const [texto, setTexto] = useState("catalogo");
  const lineas = items
    .filter((i) => cuales === "todas" || !(Number(i.costo) > 0))
    .map((i) => ({ desc: (texto === "cliente" ? i.descripcion_cliente || i.nombre : i.nombre || i.descripcion_cliente) || "", unidad: i.unidad, cantidad: Number(i.cantidad) || 0 }));
  useEffect(() => {
    if (!canvas.current) return;
    dibujar(canvas.current, { titulo: `Solicitud de precios · ${empresa}`, subtitulo: `Ref. ${idCot(cot)} · ${new Date().toLocaleDateString("es-CL")}`, lineas });
  }, [cuales, texto, cot.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const blob = () => new Promise((r) => canvas.current.toBlob(r, "image/png"));
  const copiar = async () => {
    try { await navigator.clipboard.write([new window.ClipboardItem({ "image/png": blob() })]); notify("✓ Imagen copiada: pégala en WhatsApp o en el correo (Ctrl+V)"); }
    catch { notify("Este navegador no deja copiar imágenes: usa «Descargar imagen»", "danger"); }
  };
  const bajar = async () => {
    const url = URL.createObjectURL(await blob());
    const a = document.createElement("a"); a.href = url; a.download = `Pedido_${idCot(cot)}.png`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  const compartir = async () => {
    const f = new File([await blob()], `Pedido_${idCot(cot)}.png`, { type: "image/png" });
    try { await navigator.share({ files: [f], title: `Solicitud de precios ${idCot(cot)}` }); } catch { /* cancelado */ }
  };
  const puedeCompartir = typeof navigator !== "undefined" && navigator.canShare?.({ files: [new File([""], "a.png", { type: "image/png" })] });
  return (
    <Modal titulo={`// Imagen para proveedor · ${idCot(cot)}`} onClose={onClose} ancho={1100}
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cerrar</button>
        {puedeCompartir && <button className="btn btn-ghost" onClick={compartir}>📤 Compartir</button>}
        <button className="btn btn-ghost" onClick={bajar}>↓ Descargar imagen</button>
        <button className="btn btn-primary" onClick={copiar}>📋 Copiar imagen</button>
      </>}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8, alignItems: "center" }}>
        <button className={`chip ${cuales === "todas" ? "activo" : ""}`} onClick={() => setCuales("todas")}>Todas las líneas ({items.length})</button>
        <button className={`chip ${cuales === "sin_costo" ? "activo" : ""}`} onClick={() => setCuales("sin_costo")}>Solo sin precio de compra ({items.filter((i) => !(Number(i.costo) > 0)).length})</button>
        <span className="mini" style={{ marginLeft: 8 }}>Descripción:</span>
        <button className={`chip ${texto === "catalogo" ? "activo" : ""}`} onClick={() => setTexto("catalogo")}>la nuestra</button>
        <button className={`chip ${texto === "cliente" ? "activo" : ""}`} onClick={() => setTexto("cliente")}>como la pidió el cliente</button>
      </div>
      <div className="mini" style={{ marginBottom: 8 }}>Sin precios ni datos del cliente: solo el detalle de materiales. «Copiar imagen» y pegar en WhatsApp Web o en el correo.</div>
      {lineas.length ? <canvas ref={canvas} style={{ border: "1px solid var(--border)", borderRadius: 8 }} /> : <div className="cot-empty">// no hay líneas con ese filtro</div>}
    </Modal>
  );
}
