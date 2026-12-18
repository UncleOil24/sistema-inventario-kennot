import { useState, useEffect, useCallback } from "react";
import Dashboard, { InicioDepto } from "./erp/Dashboard";
import Ventas from "./erp/Ventas";
import Compras from "./erp/Compras";
import Proveedores from "./erp/Proveedores";
import Catalogo from "./erp/Catalogo";
import Cotizador from "./erp/Cotizador";
import Cotizaciones from "./erp/Cotizaciones";
import Clientes from "./erp/Clientes";
import Gastos from "./erp/Gastos";
import Inventario from "./erp/Inventario";
import Reportes from "./erp/Reportes";
import Config from "./erp/Config";
import Licitaciones from "./erp/Licitaciones";
import Cobranza from "./erp/Cobranza";
import PorPagar from "./erp/PorPagar";
import Iva from "./erp/Iva";
import LibroDocumentos from "./erp/LibroDocumentos";
import VisorGlobal from "./erp/Visor";
import Produccion from "./erp/Produccion";
import { setRolSesion, api, getToken, setToken, invalidarProductos, lineaDesdeProducto, API_URL, ultimaActividad, marcarActividad, LIMITE_INACTIVO } from "./erp/lib";
import Login from "./erp/Login";
import { Avisos, useDock, setSeccionDock } from "./erp/ui";
import Usuarios from "./erp/Usuarios";
import CambiarPassword from "./erp/CambiarPassword";
import Bandeja from "./erp/Bandeja";

const styles = `
  @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@300;400;500;600&display=swap');
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  :root {
    /* Tema azul grisáceo con el turquesa de Tactics (algo más oscuro que claro) */
    --bg: #d8dfe7; --surface: #e9edf2; --surface2: #dbe2ea;
    --border: #c2ccd7; --border2: #a8b4c2;
    --accent: #26747b; --accent2: #1f5f65; --accent-rgb: 38,116,123;
    --danger: #b8382c; --success: #2a7f50;
    --text: #1a2330; --text2: #46536a; --text3: #6f7c8d;
    --mono: 'IBM Plex Mono', monospace; --sans: 'IBM Plex Sans', sans-serif;
  }
  body { background: var(--bg); color: var(--text); font-family: var(--sans); min-height: 100vh; color-scheme: light; }
  input, select, textarea { color-scheme: light; }
  /* Anula el layout de la plantilla de Vite (index.css) que centraba todo */
  #root { width: 100%; max-width: none; text-align: left; border: none; font-size: 14px; letter-spacing: normal; }
  .app { display: flex; flex-direction: column; min-height: 100vh; }
  .header { background: var(--surface); border-bottom: 1px solid var(--border); padding: 0 2rem; display: flex; align-items: center; justify-content: space-between; gap: 16px; height: 56px; position: sticky; top: 0; z-index: 100; }
  .header-brand { flex-shrink: 0; display: flex; align-items: center; gap: 10px; font-family: var(--mono); font-size: 13px; font-weight: 600; letter-spacing: 0.12em; color: var(--accent); text-transform: uppercase; }
  .header-brand span { color: var(--text3); }
  .header-brand.marca { text-transform: none; letter-spacing: 0.04em; font-size: 13px; gap: 6px; }
  .header-brand.marca .marca-de { font-size: 11px; font-weight: 400; color: var(--text3); }
  @media (max-width: 900px) { .header-brand.marca { display: none; } }
  .header-nav { display: flex; gap: 2px; overflow-x: auto; scrollbar-width: none; }
  .header-nav::-webkit-scrollbar { display: none; }
  .nav-sep { width: 1px; background: var(--border); margin: 8px 6px; flex-shrink: 0; }
  .nav-btn { background: none; border: none; cursor: pointer; padding: 6px 14px; border-radius: 4px; font-family: var(--mono); font-size: 11px; font-weight: 500; letter-spacing: 0.08em; color: var(--text2); text-transform: uppercase; transition: all 0.15s; }
  .nav-btn:hover { color: var(--text); background: var(--surface2); }
  .nav-btn.active { color: var(--accent); background: rgba(var(--accent-rgb),0.08); }
  .badge { background: var(--accent); color: #fff; border-radius: 10px; padding: 1px 7px; font-size: 10px; font-weight: 600; margin-left: 6px; }
  .main { flex: 1; padding: 2rem; max-width: 1400px; margin: 0 auto; width: 100%; }
  .toolbar { display: flex; gap: 12px; align-items: center; margin-bottom: 1.5rem; flex-wrap: wrap; }
  .search-wrap { position: relative; flex: 1; min-width: 220px; }
  .search-icon { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--text3); font-size: 14px; pointer-events: none; }
  .search-input { width: 100%; background: var(--surface); border: 1px solid var(--border); border-radius: 6px; padding: 9px 12px 9px 36px; font-family: var(--mono); font-size: 12px; color: var(--text); outline: none; transition: border-color 0.15s; }
  .search-input::placeholder { color: var(--text3); }
  .search-input:focus { border-color: var(--border2); }
  .filter-select { background: var(--surface); border: 1px solid var(--border); border-radius: 6px; padding: 9px 12px; font-family: var(--mono); font-size: 12px; color: var(--text2); outline: none; cursor: pointer; min-width: 130px; }
  .filter-select option { background: var(--surface2); }
  .btn { border: none; border-radius: 6px; padding: 9px 16px; cursor: pointer; font-family: var(--mono); font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; transition: all 0.15s; display: flex; align-items: center; gap: 6px; white-space: nowrap; }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn-primary { background: var(--accent); color: #fff; }
  .btn-primary:hover:not(:disabled) { background: var(--accent2); }
  .btn-ghost { background: var(--surface); border: 1px solid var(--border); color: var(--text2); }
  .btn-ghost:hover:not(:disabled) { border-color: var(--border2); color: var(--text); }
  .btn-danger { background: rgba(224,82,82,0.12); border: 1px solid rgba(224,82,82,0.3); color: var(--danger); }
  .btn-danger:hover:not(:disabled) { background: rgba(224,82,82,0.2); }
  .btn-success { background: rgba(76,175,125,0.12); border: 1px solid rgba(76,175,125,0.3); color: var(--success); }
  .btn-success:hover:not(:disabled) { background: rgba(76,175,125,0.2); }
  .btn-sm { padding: 5px 10px; font-size: 10px; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 1.5rem; }
  .stat-card { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 16px; }
  .stat-label { font-family: var(--mono); font-size: 12px; color: var(--text3); letter-spacing: 0.1em; text-transform: uppercase; margin-bottom: 6px; }
  .stat-value { font-family: var(--mono); font-size: 19px; font-weight: 600; color: var(--text); }
  .stat-value.accent { color: var(--accent); font-size: 17px; }
  .stat-card .mini { font-size: 13px; line-height: 1.45; }
  .table-wrap { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; overflow-x: auto; }
  .table { width: 100%; border-collapse: collapse; }
  .table th { background: var(--surface2); padding: 10px 14px; font-family: var(--mono); font-size: 10px; font-weight: 600; color: var(--text3); text-transform: uppercase; letter-spacing: 0.1em; text-align: left; border-bottom: 1px solid var(--border); white-space: nowrap; cursor: pointer; }
  .table th:hover { color: var(--text2); }
  .table td { padding: 11px 14px; border-bottom: 1px solid var(--border); font-size: 13px; vertical-align: middle; }
  .table tr:last-child td { border-bottom: none; }
  .table tr:hover td { background: rgba(0,0,0,0.02); }
  .id-cell { font-family: var(--mono); font-size: 11px; color: var(--text3); }
  .fila-similar td { background: rgba(240,190,40,0.18); }
  .fila-nuevo td { background: rgba(220,80,80,0.12); }
  .desc-cliente { width: 100%; background: transparent; border: 1px dashed var(--border); border-radius: 4px; padding: 4px 6px; color: var(--text); font-size: 13px; }
  .desc-cliente.nota { margin-top: 4px; font-size: 11px; font-family: var(--mono); color: var(--text2, var(--text3)); }
  .caso-select { background: var(--surface); border: 1px solid var(--border); color: var(--text); border-radius: 4px; font-size: 11px; padding: 1px 4px; }
  .presu-fila { padding: 8px 10px; border: 1px solid var(--border); border-radius: 6px; margin-bottom: 6px; }
  .presu-fila.presu-pasa { border-color: var(--danger); background: rgba(220,80,80,0.06); }
  .presu-cab { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: 13px; }
  .aging-barra { display: flex; height: 16px; border-radius: 8px; overflow: hidden; background: var(--surface2); margin: 6px 0 10px; }
  .aging-leyenda { display: flex; gap: 22px; flex-wrap: wrap; font-size: 15px; margin-bottom: 10px; } .aging-leyenda strong { font-size: 16px; } .aging-barra + .aging-leyenda ~ .mini { font-size: 13px; }
  .aging-leyenda i { display: inline-block; width: 14px; height: 14px; border-radius: 3px; margin-right: 7px; vertical-align: -1px; }
  .tramo-critico { color: var(--danger); border-color: var(--danger); }
  .recorrido { display: flex; gap: 4px; margin: 10px 0 14px; flex-wrap: wrap; }
  .recorrido .paso { flex: 1; min-width: 110px; display: flex; align-items: center; gap: 6px; padding: 7px 9px; border: 1px solid var(--border); border-radius: 6px; font-size: 12px; color: var(--text3); }
  .recorrido .paso.hecho { color: var(--success); border-color: rgba(76,175,125,0.35); }
  .recorrido .paso.actual { color: var(--accent); border-color: var(--accent); background: rgba(var(--accent-rgb),0.07); font-weight: 600; }
  .paso-num { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 50%; border: 1px solid currentColor; font-size: 10px; flex-shrink: 0; }
  .aviso-clave { font-size: 11.5px; padding: 6px 10px; margin: 0 0 8px; border-left: 3px solid var(--accent); background: rgba(var(--accent-rgb),0.07); border-radius: 4px; }
  .field.campo-clave > label { color: var(--accent); font-weight: 700; }
  .field.campo-clave input, .field.campo-clave select { border-color: rgba(var(--accent-rgb),0.6); border-width: 1.5px; }
  .field.campo-clave.vacio input, .field.campo-clave.vacio select { border-color: var(--danger); background: rgba(184,56,44,0.04); }
  .empresa-compra { padding: 6px 8px; border: 1.5px solid rgba(var(--accent-rgb),0.6); border-radius: 8px; background: rgba(var(--accent-rgb),0.04); }
  .empresa-compra.vacio { border-color: var(--danger); background: rgba(184,56,44,0.05); }
  .empresa-botones { display: flex; gap: 6px; }
  .empresa-btn { flex: 1; padding: 6px 8px; border-radius: 6px; border: 1.5px solid #c9d3d5; background: #fff; font-size: 12px; font-weight: 600; cursor: pointer; color: #555; }
  .empresa-btn.kenott.activo { background: #1f5f9e; border-color: #1f5f9e; color: #fff; }
  .empresa-btn.tactics.activo { background: #b5651d; border-color: #b5651d; color: #fff; }
  .empresa-aviso { font-size: 10.5px; margin-top: 4px; color: #666; line-height: 1.35; }
  .empresa-aviso .ok { color: var(--success); font-weight: 600; }
  .empresa-aviso .mal { color: var(--danger); font-weight: 600; }
  .accion-etapa { position: relative; padding: 14px 16px; border: 2px solid var(--accent); border-radius: 10px; margin: 4px 0 12px; background: rgba(var(--accent-rgb),0.07); }
  .accion-etapa::before { content: ""; position: absolute; top: -9px; left: calc(var(--flecha, 10%) - 8px); width: 14px; height: 14px; background: inherit; border-left: 2px solid var(--accent); border-top: 2px solid var(--accent); transform: rotate(45deg); background: #e4ecee; }
  .accion-etapa.etapa-lista, .accion-etapa.etapa-entregada { border-color: var(--success); background: rgba(76,175,125,0.08); }
  .accion-etapa.etapa-lista::before, .accion-etapa.etapa-entregada::before { border-color: var(--success); background: #e3eee8; }
  .accion-cabeza { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 6px; }
  .accion-paso { font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--accent); }
  .etapa-lista .accion-paso, .etapa-entregada .accion-paso { color: var(--success); }
  .accion-texto { font-size: 15px; color: var(--text); }
  .accion-barra { height: 8px; border-radius: 4px; background: rgba(0,0,0,0.08); margin: 10px 0 2px; overflow: hidden; }
  .accion-barra span { display: block; height: 100%; background: var(--success); border-radius: 4px; }
  .accion-botones { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-top: 12px; }
  .accion-info { margin-top: 12px; padding-top: 10px; border-top: 1px dashed var(--border2); font-size: 12px; color: var(--text2, #555); }
  .btn-grande { font-size: 11.5px; padding: 6px 13px; }
  .accion-etapa .btn-success.btn-grande { background: var(--success); color: #fff; border-color: var(--success); }
  @media (max-width: 640px) { .accion-etapa::before { display: none; } }
  .id-solicitud { font-family: var(--mono); font-size: 11px; color: var(--accent); font-weight: 600; }
  .price-cell { font-family: var(--mono); font-size: 12px; color: var(--accent); }
  .price-cell.compra { color: var(--text2); }
  .stock-cell { font-family: var(--mono); font-size: 12px; }
  .stock-low { color: var(--danger); }
  .stock-ok { color: var(--success); }
  .cat-badge { background: var(--surface2); border: 1px solid var(--border2); border-radius: 4px; padding: 2px 8px; font-family: var(--mono); font-size: 10px; color: var(--text2); }
  .actions { display: flex; gap: 6px; }
  .empty-row td { text-align: center; padding: 3rem; color: var(--text3); font-family: var(--mono); font-size: 12px; }
  .spinner { display: inline-block; width: 14px; height: 14px; border: 2px solid var(--border2); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.7s linear infinite; margin-right: 6px; vertical-align: middle; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .plegable { padding-top: 10px; padding-bottom: 10px; }
  .plegable-cab { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .plegable-titulo { font-family: var(--mono); font-size: 12px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; }
  .plegable-resumen { font-size: 13px; color: var(--text2, #555); }
  .ventas-cajas .caja-numeros { line-height: 1.5; } .embudo-caja.estimado { border-style: dashed; }
  .tarea-mas { margin: 2px 0 6px 44px; }
  .ff-cabecera { display: flex; flex-direction: column; gap: 4px; margin-bottom: 8px; }
  .ff-estado { font-size: 15px; font-weight: 600; padding: 8px 12px; border-radius: 8px; background: rgba(var(--accent-rgb), .08); border-left: 4px solid var(--accent); }
  .ff-estado.anulada { border-color: var(--danger); background: rgba(200, 40, 40, .06); }
  .ff-avisos { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
  .ff-aviso { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 12.5px; padding: 6px 10px; border-radius: 6px; background: rgba(232,163,61,.10); color: #8a5a00; }
  .ff-aviso.danger { background: rgba(200,40,40,.08); color: var(--danger); } .ff-aviso.info { background: rgba(var(--accent-rgb), .08); color: var(--accent); }
  .ff-valores { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; margin-bottom: 6px; }
  .ff-valores > div { display: flex; flex-direction: column; gap: 3px; padding: 12px 14px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface, #fff); }
  .ff-valores span { font-family: var(--mono); font-size: 11px; letter-spacing: .06em; text-transform: uppercase; color: var(--text3); }
  .ff-valores b { font-size: 21px; font-family: var(--mono); }
  .ff-valores em { font-style: normal; font-size: 11.5px; color: var(--text3); }
  .ff-valores.estimado > div { border-style: dashed; } .ff-valores .ff-utilidad { border-width: 2px; }
  .ff-nota-est { margin: 0 0 8px; color: #8a5a00; }
  .ff-fechas { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 6px; margin: 8px 0 12px; }
  .ff-fechas > div { display: flex; flex-direction: column; padding: 6px 8px; border-radius: 6px; border: 1px solid var(--border); }
  .ff-fechas > div:not(.ok):not(.ff-dias) > b { color: var(--text3); }
  .ff-fechas > div.ok, .ff-fechas .ff-dias { opacity: 1; } .ff-fechas span { font-size: 10.5px; text-transform: uppercase; color: var(--text3); font-family: var(--mono); }
  .ff-fechas b { font-size: 13px; } .ff-fechas em { font-style: normal; font-size: 10.5px; color: var(--text3); }
  .ff-docs { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; margin-top: 4px; }
  .ff-doc { text-align: left; } .ff-add { color: var(--accent); opacity: .8; } .ff-fechas > div:not(.ok) .ff-docs { opacity: 1; }
  .ff-dias { background: rgba(var(--accent-rgb), .08); }
  .ff-cobro { border: 2px solid rgba(var(--accent-rgb), .35); }
  .ff-solicitud { display: flex; justify-content: space-between; gap: 10px; align-items: center; padding: 6px 0; border-bottom: 1px dashed var(--border); flex-wrap: wrap; }
  .ff-resuelta { padding: 3px 0; color: var(--text3); }
  .rp-pendiente { background: rgba(232,163,61,.07); }
  .rp-tipo { display: inline-block; padding: 1px 6px; border-radius: 8px; font-weight: 600; background: rgba(var(--accent-rgb), .1); }
  .rp-tipo.alza { background: rgba(200,40,40,.1); color: var(--danger); } .rp-tipo.baja, .rp-tipo.precio_dudoso { background: rgba(232,163,61,.15); color: #8a5a00; }
  .rp-hist { margin: 4px 0 10px; }
  .badge-factoring { display: inline-block; margin: 4px 0 0 6px; padding: 2px 8px; border-radius: 10px; font-size: 11px; font-weight: 600; font-family: var(--mono); background: rgba(108, 60, 200, .1); color: #5b34b0; border: 1px solid rgba(108, 60, 200, .3); }
  .ff-accion { font-size: 12.5px !important; padding: 8px 14px !important; border-radius: 7px; letter-spacing: .03em; }
  .btn-factoring { background: rgba(108, 60, 200, .12); color: #4b2a9a; border: 1px solid rgba(108, 60, 200, .45); }
  .btn-factoring:hover { background: rgba(108, 60, 200, .2); }
  .pago-chip { display: inline-block; padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 700; font-family: var(--mono); letter-spacing: .04em; text-transform: uppercase; border: 1px solid; }
  .pago-chip.pendiente { background: rgba(214, 69, 65, .08); color: #b54a45; border-color: rgba(214, 69, 65, .3); }
  .pago-chip.vencida { background: rgba(214, 69, 65, .16); color: #a3302b; border-color: rgba(214, 69, 65, .5); }
  .pago-chip.pagada { background: rgba(47, 133, 90, .1); color: #2f7d4f; border-color: rgba(47, 133, 90, .35); }
  .oc-col { display: grid; gap: 3px; } .oc-col > div { display: flex; flex-direction: column; } .oc-col span { font-size: 10px; text-transform: uppercase; letter-spacing: .05em; color: var(--text3); } .oc-col b { font-size: 12.5px; font-weight: 500; font-family: var(--mono); }
  .vcu { display: grid; gap: 2px; min-width: 190px; font-size: 12.5px; }
  .vcu > div { display: flex; justify-content: space-between; gap: 10px; } .vcu span { color: var(--text3); } .vcu b { color: var(--text); font-family: var(--mono); }
  .vcu .vcu-u { border-top: 1px solid var(--border); padding-top: 2px; margin-top: 1px; }
  .vcu.estimado { font-style: italic; }
  .rep-periodo { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; margin: 0 0 14px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
  .rep-fechas { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--text3); }
  .rep-fechas input { padding: 6px 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface2); font: inherit; }
  .rep-kpis { grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)) !important; }
  .rep-iva { margin-top: 6px; padding-top: 6px; border-top: 1px dashed var(--border); font-size: 12.5px; color: var(--text3); } .rep-iva b { color: var(--text); font-family: var(--mono); }
  .rep-ivabox { display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: baseline; margin: 0 0 16px; padding: 10px 14px; border-radius: 10px; border: 1px solid var(--border); background: rgba(var(--accent-rgb), .05); font-size: 13.5px; }
  .rep-ivabox b { font-family: var(--mono); }
  .gasto-grupo { padding: 10px 12px; margin-bottom: 10px; }
  .gasto-grupo-cab { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; align-items: baseline; margin-bottom: 6px; }
  .gastos-acciones { display: flex; flex-direction: row !important; flex-wrap: wrap; gap: 4px; justify-content: flex-end; max-width: 380px; margin-left: auto; }
  .fecha-bajo { font-size: 11px; color: var(--text3); margin-top: 3px; font-family: var(--mono); white-space: nowrap; }
  .etapa-chips.con-fechas { align-items: flex-start; gap: 8px; } .chip-fecha { display: inline-flex; flex-direction: column; align-items: center; }
  .que-hacer-txt { font-size: 11.5px; margin-bottom: 4px; } .que-hacer-txt.hacer { color: var(--warn); font-weight: 600; } .que-hacer-txt.esperar { color: var(--text3); }
  .tarea-acciones.suaves { opacity: .6; } .tarea-acciones.suaves:hover { opacity: 1; }
  .embudo-cajas { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; margin: 6px 0 8px; }
  .embudo-caja { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface, #fff); cursor: pointer; text-align: left; font: inherit; }
  .embudo-caja:hover, .embudo-caja.activa { border-color: var(--accent); box-shadow: 0 0 0 2px rgba(var(--accent-rgb), .15); }
  .embudo-n { font-size: 22px; font-weight: 700; font-family: var(--mono); }
  .embudo-t { font-size: 12px; font-weight: 600; }
  .embudo-caja.warn .embudo-n { color: var(--warn); } .embudo-caja.danger .embudo-n { color: var(--danger); } .embudo-caja.success .embudo-n { color: var(--success); }
  .modal-overlay { position: fixed; inset: 0; background: rgba(20,35,25,0.35); display: flex; align-items: center; justify-content: center; z-index: 200; padding: 1rem; animation: fadeIn 0.15s ease; }
  @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
  .modal { background: var(--surface); border: 1px solid var(--border2); border-radius: 10px; width: 100%; max-width: 480px; animation: slideUp 0.2s ease; }
  @keyframes slideUp { from { transform: translateY(12px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
  .modal-header { padding: 18px 20px; border-bottom: 1px solid var(--border); display: flex; align-items: center; justify-content: space-between; }
  .modal-title { font-family: var(--mono); font-size: 13px; font-weight: 600; color: var(--text); letter-spacing: 0.05em; }
  .modal-close { background: none; border: none; color: var(--text3); cursor: pointer; font-size: 18px; line-height: 1; padding: 2px 6px; border-radius: 4px; }
  .modal-close:hover { color: var(--text); background: var(--surface2); }
  .modal-body { padding: 20px; display: flex; flex-direction: column; gap: 14px; }
  .modal-footer { padding: 16px 20px; border-top: 1px solid var(--border); display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
  .field { display: flex; flex-direction: column; gap: 5px; }
  .field label { font-family: var(--mono); font-size: 10px; color: var(--text3); text-transform: uppercase; letter-spacing: 0.08em; }
  .field input, .field select { background: var(--surface2); border: 1px solid var(--border); border-radius: 6px; padding: 9px 12px; font-family: var(--mono); font-size: 12px; color: var(--text); outline: none; transition: border-color 0.15s; width: 100%; }
  .field input:focus, .field select:focus { border-color: var(--accent); }
  .field select option { background: var(--surface2); }
  .fields-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .cot-empty { text-align: center; padding: 3rem 2rem; color: var(--text3); font-family: var(--mono); font-size: 12px; }
  .cot-table-wrap { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; margin-bottom: 1rem; }
  .cot-totals { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 16px 20px; display: flex; flex-direction: column; gap: 8px; margin-bottom: 1rem; }
  .total-row { display: flex; justify-content: space-between; align-items: center; }
  .total-label { font-family: var(--mono); font-size: 11px; color: var(--text2); text-transform: uppercase; letter-spacing: 0.08em; }
  .total-value { font-family: var(--mono); font-size: 13px; color: var(--text); }
  .total-row.grand .total-label { color: var(--accent); font-size: 12px; }
  .total-row.grand .total-value { font-size: 20px; color: var(--accent); font-weight: 600; }
  .divider { border: none; border-top: 1px solid var(--border); margin: 4px 0; }
  .qty-input { background: var(--surface2); border: 1px solid var(--border); border-radius: 4px; padding: 4px 8px; width: 60px; font-family: var(--mono); font-size: 12px; color: var(--text); outline: none; text-align: center; }
  .qty-input:focus { border-color: var(--accent); }
  .notif { position: fixed; bottom: 24px; right: 24px; background: var(--surface2); border: 1px solid var(--border2); border-radius: 8px; padding: 12px 18px; font-family: var(--mono); font-size: 12px; color: var(--text); z-index: 300; animation: slideUp 0.2s ease; display: flex; align-items: center; gap: 8px; }
  .notif.success { border-color: var(--success); color: var(--success); }
  .notif.danger { border-color: var(--danger); color: var(--danger); }
  .hist-card { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 16px 20px; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
  .hist-info { display: flex; flex-direction: column; gap: 4px; flex: 1; }
  .hist-nombre { font-size: 14px; font-weight: 500; color: var(--text); }
  .hist-meta { font-family: var(--mono); font-size: 11px; color: var(--text3); display: flex; gap: 16px; flex-wrap: wrap; }
  .hist-total { font-family: var(--mono); font-size: 14px; color: var(--accent); font-weight: 600; white-space: nowrap; }
  .hist-list { display: flex; flex-direction: column; gap: 10px; }
  .hist-detalle { margin-top: 12px; border-top: 1px solid var(--border); padding-top: 12px; }
  /* ---------- Login y sesión ---------- */
  .login-wrap { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 1rem; }
  .login-card { width: 100%; max-width: 360px; background: var(--surface); border: 1px solid var(--border2); border-radius: 10px; padding: 28px 24px; display: flex; flex-direction: column; gap: 14px; }
  .login-error { background: rgba(224,82,82,0.1); border: 1px solid rgba(224,82,82,0.3); color: var(--danger); border-radius: 6px; padding: 9px 12px; font-family: var(--mono); font-size: 12px; }
  .user-menu { position: relative; flex-shrink: 0; }
  .user-btn { display: flex; align-items: center; gap: 8px; background: none; border: 1px solid var(--border); border-radius: 18px; padding: 3px 10px 3px 3px; cursor: pointer; color: var(--text); font-family: var(--mono); font-size: 11px; }
  .user-btn:hover { border-color: var(--border2); }
  .user-avatar { width: 26px; height: 26px; border-radius: 50%; background: var(--accent); color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 600; font-size: 12px; }
  .rol-badge { font-family: var(--mono); font-size: 9px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; padding: 2px 6px; border-radius: 4px; border: 1px solid var(--border2); color: var(--text2); }
  .rol-admin { color: var(--accent); border-color: rgba(var(--accent-rgb),0.4); }
  .rol-gerencia { color: var(--accent); border-color: rgba(var(--accent-rgb),0.4); }
  .rol-comercial { color: var(--success); border-color: rgba(76,175,125,0.4); }
  .rol-operativo { color: var(--info); border-color: rgba(91,155,213,0.4); }
  .menu-fondo { position: fixed; inset: 0; z-index: 150; }
  .menu-pop { position: absolute; right: 0; top: calc(100% + 6px); z-index: 151; background: var(--surface2); border: 1px solid var(--border2); border-radius: 8px; min-width: 220px; box-shadow: 0 8px 24px rgba(20,35,25,0.15); display: flex; flex-direction: column; overflow: hidden; }
  .menu-info { padding: 12px 14px; border-bottom: 1px solid var(--border); display: flex; flex-direction: column; gap: 2px; font-size: 13px; }
  .menu-pop button { background: none; border: none; text-align: left; padding: 10px 14px; color: var(--text); font-family: var(--mono); font-size: 12px; cursor: pointer; }
  .menu-pop button:hover { background: rgba(0,0,0,0.04); }
  .menu-pop button.peligro { color: var(--danger); }
  .field input:disabled { opacity: 0.5; cursor: not-allowed; }
  @media (max-width: 768px) { .user-nombre, .user-btn .rol-badge { display: none; } .user-btn { padding: 3px; } }

  /* ---------- ERP ---------- */
  :root { --serie-1: #3987e5; --serie-2: #d95926; --warn: #b8740f; --info: #2f6fb0; }
  .mini { font-family: var(--mono); font-size: 11px; color: var(--text3); }
  .estado { display: inline-block; border-radius: 4px; padding: 2px 8px; font-family: var(--mono); font-size: 10px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; border: 1px solid; white-space: nowrap; }
  .estado-ok { color: var(--success); border-color: rgba(76,175,125,0.35); background: rgba(76,175,125,0.08); }
  .estado-warn { color: var(--warn); border-color: rgba(232,163,61,0.35); background: rgba(232,163,61,0.08); }
  .estado-danger { color: var(--danger); border-color: rgba(192,57,43,0.35); background: rgba(192,57,43,0.08); }
  .estado-info { color: var(--info); border-color: rgba(91,155,213,0.35); background: rgba(91,155,213,0.08); }
  .estado-neutral { color: var(--text2); border-color: var(--border2); background: var(--surface2); }
  .estado-muted { color: var(--text3); border-color: var(--border); background: transparent; text-decoration: line-through; }
  .fila-anulada td { opacity: 0.45; }
  .fila-raro td { background: rgba(192, 57, 43, 0.10); }
  .grupo-baja td { opacity: 0.55; } .grupo-baja td strong { text-decoration: line-through; }
  .grupo-botones { display: inline-flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 2px 6px; border: 1px dashed var(--border, #9ab); border-radius: 6px; }
  .reparto-linea { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; margin-top: 4px; } .reparto-linea label { display: inline-flex; gap: 4px; align-items: center; }
  .fila-elegir { display: flex; justify-content: space-between; width: 100%; padding: 7px 10px; background: none; border: none; border-bottom: 1px solid var(--border, #ddd); cursor: pointer; text-align: left; font: inherit; }
.fila-elegir:hover { background: rgba(0,0,0,0.05); }
.fila-stock td { opacity: 0.6; } .fila-stock td:nth-child(2), .fila-stock td.price-cell { text-decoration: line-through; }
  .aviso-envase { margin-top: 4px; padding: 5px 8px; border-radius: 6px; font-size: 12px; background: rgba(var(--accent-rgb), 0.10); border: 1px solid rgba(var(--accent-rgb), 0.35); }
  .panel { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 16px; margin-bottom: 1rem; display: flex; flex-direction: column; gap: 10px; min-width: 0; overflow-x: auto; }
  .modal .panel { background: var(--surface2); margin-bottom: 0; }
  .panel-titulo { font-family: var(--mono); font-size: 11px; font-weight: 600; color: var(--text2); text-transform: uppercase; letter-spacing: 0.08em; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .table-compacta td, .table-compacta th { padding: 7px 10px; font-size: 12px; }
  .table-compacta th { cursor: default; }
  .id-cell, .price-cell, .stock-cell { white-space: nowrap; }
  td.mini { white-space: normal; }
  .pago-form { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .pago-form input, .pago-form select { background: var(--surface); border: 1px solid var(--border); border-radius: 6px; padding: 7px 10px; font-family: var(--mono); font-size: 12px; color: var(--text); outline: none; flex: 1; min-width: 110px; }
  .pago-form input:focus { border-color: var(--accent); }
  .check { display: flex; align-items: center; gap: 8px; font-family: var(--mono); font-size: 12px; color: var(--text2); cursor: pointer; }
  .check input { accent-color: var(--accent); width: 16px; height: 16px; }
  .franja-edicion { position: sticky; top: 100px; z-index: 80; display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; background: #24384a; color: #f2f5f8; border-radius: 8px; padding: 10px 14px; margin-bottom: 12px; font-family: var(--mono); font-size: 12.5px; box-shadow: 0 2px 8px rgba(0,0,0,.12); }
  .franja-edicion span:first-child { font-weight: 700; }
  .franja-edicion .link { color: #ffd59a; margin-left: auto; }
  .panel-cotizando { background: #cfd8e2; border-color: #9fb0c2; }
  .tarea-monto { font-family: var(--mono); font-weight: 700; font-size: 14px; color: var(--accent2); white-space: nowrap; text-align: right; min-width: 110px; }
  .tarea-monto.sin { font-weight: 400; font-size: 11px; color: var(--text3); }
  .tarea-acciones { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; justify-content: flex-end; }
  .dato-sii { display: grid; grid-template-columns: 150px 1fr auto; gap: 10px; align-items: center; padding: 5px 0; border-bottom: 1px solid var(--border); font-size: 13.5px; }
  .dato-sii .falta { color: var(--warn); font-size: 12px; }
  .facturas-pendientes { border: 2px solid var(--warn); background: rgba(184,116,15,.07); box-shadow: 0 2px 10px rgba(184,116,15,.12); }
  .facturas-pendientes .panel-titulo { color: var(--warn); }
  .inicio-dos { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 14px; align-items: start; }
  .inicio-dos > .panel { margin: 0; }
  .aviso { background: rgba(232,163,61,0.08); border: 1px solid rgba(232,163,61,0.3); color: var(--warn); border-radius: 6px; padding: 10px 14px; font-family: var(--mono); font-size: 12px; margin-bottom: 1rem; }
  .items-editor { display: flex; flex-direction: column; gap: 10px; }
  .sugerencias { position: absolute; top: 100%; left: 0; right: 0; z-index: 10; background: var(--surface2); border: 1px solid var(--border2); border-radius: 6px; margin-top: 4px; max-height: 260px; overflow-y: auto; box-shadow: 0 8px 24px rgba(20,35,25,0.12); }
  .sugerencia { width: 100%; display: flex; justify-content: space-between; gap: 10px; background: none; border: none; border-bottom: 1px solid var(--border); padding: 9px 12px; color: var(--text); font-family: var(--sans); font-size: 13px; text-align: left; cursor: pointer; }
  .sugerencia:hover { background: rgba(var(--accent-rgb),0.08); }
  .sug-meta { font-family: var(--mono); font-size: 11px; color: var(--text3); white-space: nowrap; }
  .modal { max-height: calc(100vh - 2rem); display: flex; flex-direction: column; }
  .modal-body { overflow-y: auto; }
  /* Las secciones de una ventana mantienen su alto: se desplaza la ventana completa, no cada sección */
  .modal-body > * { flex-shrink: 0; }
  /* Botones de cada fila siempre a la vista, aunque la tabla sea más ancha que la pantalla */
  .table td:last-child:has(> .actions), .table th:last-child:empty { position: sticky; right: 0; z-index: 1; background: var(--surface); box-shadow: -8px 0 12px -6px rgba(20,35,25,0.10); }
  .table th:last-child:empty { background: var(--surface2); }
  .table tr:hover td:last-child:has(> .actions) { background: linear-gradient(rgba(0,0,0,0.02), rgba(0,0,0,0.02)), var(--surface); }
  .dash-titulo { font-family: var(--mono); font-size: 13px; font-weight: 600; color: var(--text); letter-spacing: 0.06em; text-transform: uppercase; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 1rem; }
  .clickable { cursor: pointer; transition: border-color 0.15s; }
  .clickable:hover { border-color: var(--border2); }
  .dash-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 520px), 1fr)); gap: 0 16px; }
  .cot-kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  .cot-kpis .stat-value { font-size: 18px; }
  .leyenda { display: flex; gap: 16px; font-family: var(--mono); font-size: 11px; color: var(--text2); }
  .leyenda i, .tooltip i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }
  .grafico-area { display: flex; gap: 8px; height: 220px; margin-top: 8px; }
  .grafico-eje { position: relative; font-family: var(--mono); font-size: 10px; color: var(--text3); min-width: 48px; }
  .grafico-eje span { position: absolute; right: 0; transform: translateY(50%); white-space: nowrap; }
  .grafico-barras { flex: 1; display: flex; position: relative; padding-bottom: 22px; }
  .grid-capa { position: absolute; inset: 0 0 22px 0; pointer-events: none; }
  .grid-line { position: absolute; left: 0; right: 0; border-top: 1px dashed var(--border); }
  .grid-line.base { border-top-style: solid; border-color: var(--border2); }
  .grupo { flex: 1; position: relative; display: flex; flex-direction: column; justify-content: flex-end; cursor: default; min-width: 0; }
  .grupo:hover { background: rgba(0,0,0,0.025); }
  .barras-par { display: flex; align-items: flex-end; justify-content: center; gap: 2px; height: 100%; }
  .barra { width: min(22px, 32%); border-radius: 4px 4px 0 0; min-height: 0; transition: height 0.3s; }
  .grupo-label { position: absolute; bottom: -18px; left: 0; right: 0; text-align: center; font-family: var(--mono); font-size: 10px; color: var(--text3); white-space: nowrap; }
  .tooltip { position: absolute; bottom: 60%; left: 50%; z-index: 5; background: var(--surface2); border: 1px solid var(--border2); border-radius: 6px; padding: 10px 12px; font-family: var(--mono); font-size: 11px; color: var(--text); white-space: nowrap; display: flex; flex-direction: column; gap: 4px; box-shadow: 0 8px 24px rgba(20,35,25,0.15); pointer-events: none; }
  .tooltip.izq { left: auto; right: 50%; }
  .grafico-vacio { position: absolute; inset: 0 0 22px 0; display: flex; align-items: center; justify-content: center; font-family: var(--mono); font-size: 12px; color: var(--text3); }
  @media (max-width: 768px) {
    .dash-grid { grid-template-columns: 1fr; }
    .header-brand { font-size: 11px; }
    .stats { grid-template-columns: repeat(2, 1fr); }
    .header { padding: 0 1rem; }
    .main { padding: 1rem; }
    .fields-row { grid-template-columns: 1fr; }
  }

  /* ---------- Bandeja de documentos ---------- */
  .bandeja { max-width: 980px; margin: 0 auto; }
  .bandeja-botones { display: flex; gap: 10px; flex-wrap: wrap; }
  .btn-grande-movil { min-height: 46px; font-size: 13px; padding: 10px 18px; }
  .bandeja-archivos { list-style: none; margin: 10px 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
  .bandeja-archivos li { display: flex; gap: 10px; align-items: center; justify-content: space-between; background: var(--surface2); border-radius: 6px; padding: 6px 10px; font-size: 12px; }
  .bandeja-archivos li span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .bandeja-lista { display: flex; flex-direction: column; gap: 8px; }
  .bandeja-doc { display: flex; gap: 12px; align-items: flex-start; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; }
  .bandeja-doc.estado-duplicado { border-color: var(--danger); }
  .bandeja-doc.estado-procesado { opacity: 0.85; }
  .bandeja-doc-tipo { flex-shrink: 0; width: 46px; height: 46px; border-radius: 8px; background: rgba(var(--accent-rgb),0.12); color: var(--accent); font-family: var(--mono); font-size: 11px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
  .bandeja-doc-cuerpo { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .bandeja-doc-titulo { font-weight: 600; font-size: 14px; }
  .bandeja-doc-quien { color: var(--text3); overflow-wrap: anywhere; }
  .bandeja-doc-acciones { display: flex; flex-direction: column; gap: 6px; flex-shrink: 0; }
  @media (max-width: 640px) {
    .bandeja-doc { flex-wrap: wrap; }
    .bandeja-doc-acciones { flex-direction: row; flex-wrap: wrap; width: 100%; }
    .bandeja-doc-acciones .btn { flex: 1 1 40%; min-height: 42px; }
    .btn-grande-movil { width: 100%; }
  }

  /* ---------- Ventas y cotizaciones ---------- */
  .col-desc { min-width: 220px; }
  .textarea { background: var(--surface2); border: 1px solid var(--border); border-radius: 6px; padding: 9px 12px; font-family: var(--sans); font-size: 12px; color: var(--text); outline: none; width: 100%; resize: vertical; }
  .select-linea { background: var(--surface2); border: 1px solid var(--border); border-radius: 4px; padding: 4px 6px; font-family: var(--mono); font-size: 11px; color: var(--text); max-width: 340px; width: 100%; }
  .nav-btn { padding: 6px 10px; }
  .menu-mas { position: relative; flex-shrink: 0; }
  .deptos-nav { gap: 6px; }
  .depto-btn { background: #cdd6e0; border: 1px solid #b4c0cd; cursor: pointer; padding: 8px 14px; border-radius: 6px; font-family: var(--mono); font-size: 12px; font-weight: 600; letter-spacing: 0.06em; color: var(--text2); text-transform: uppercase; display: flex; align-items: center; gap: 8px; }
  .depto-btn:hover { color: var(--text); background: #c2ccd8; }
  .depto-btn.active { color: #fff; border-color: var(--accent2); background: var(--accent); }
  .depto-num { display: inline-flex; width: 18px; height: 18px; border-radius: 50%; align-items: center; justify-content: center; font-size: 10px; background: #e9edf2; color: var(--text2); }
  .depto-btn.active .depto-num { background: #fff; color: var(--accent); }
  .secciones-nav { display: flex; gap: 2px; flex-wrap: wrap; padding: 6px 2rem; background: var(--bg); border-bottom: 1px solid var(--border); position: sticky; top: 56px; z-index: 90; }
  .que-hacer { border-color: var(--border2); }
  .adjudicado .adj-fila { display: grid; grid-template-columns: 110px 1fr auto; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--border); }
  .adjudicado .adj-fila strong { font-family: var(--mono); font-size: 18px; color: var(--text); }
  .adjudicado .adj-total { border-bottom: none; }
  .adjudicado .adj-total strong { color: var(--accent); font-size: 20px; }
  .adjudicado .adj-total span:first-child { font-family: var(--mono); font-size: 12px; text-transform: uppercase; color: var(--text2); }
  .tareas { display: flex; flex-direction: column; gap: 6px; }
  .tarea { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); }
  .tarea.urgente { border-color: rgba(232,163,61,0.55); background: rgba(232,163,61,0.06); }
  .tarea-icono { font-size: 18px; width: 26px; text-align: center; flex-shrink: 0; }
  .tarea-texto { flex: 1; font-size: 14px; color: var(--text); display: flex; flex-direction: column; gap: 2px; }
  .tarea-vacia { padding: 14px; color: var(--success); font-size: 14px; }
  .menu-pop-izq { left: 0; right: auto; min-width: 190px; }
  .menu-pop button.activo { color: var(--accent); }
  .subpestanas { margin-bottom: 16px; }
  .subpestanas .chip { font-size: 12.5px; padding: 8px 16px; }
  .header-nav { overflow: visible; }
  .fila-alerta td { background: color-mix(in srgb, var(--warn, #c98a00) 12%, transparent); }
  .badge-alerta { color: var(--danger); font-weight: 600; }
  .fila-periodo td { background: var(--surface); font-size: 14px; border-top: 3px solid var(--accent); padding-top: 10px; }
  .fila-grupo td { background: var(--surface2); font-size: 13px; color: var(--text); border-top: 2px solid var(--border2); }
  .fila-grupo-margen td { background: var(--surface2); border-top: none; }
  .tabla-documento td, .tabla-documento th { padding: 5px 7px; font-size: 11.5px; }
  .tabla-documento .btn-sm { font-size: 10px; padding: 3px 7px; letter-spacing: 0.02em; }
  .tabla-documento .select-linea, .tabla-documento .qty-input { font-size: 11px; }
  .tabla-documento .aviso { font-size: 11px; }
  .sugerencia-equivalente { margin-top: 4px; padding: 3px 6px; border-left: 3px solid var(--accent); background: rgba(var(--accent-rgb),0.06); border-radius: 3px; line-height: 1.35; }
  .simulador { margin-top: 10px; padding: 8px 10px; border: 1.5px solid rgba(var(--accent-rgb),0.5); border-radius: 8px; background: rgba(var(--accent-rgb),0.04); }
  .simulador .chip-fuera { text-decoration: line-through; opacity: 0.55; }
  .sim-grid { display: grid; grid-template-columns: minmax(260px, 1fr) minmax(0, 1.6fr); gap: 10px; align-items: start; }
  .sim-provs { border: 1px solid var(--border); border-radius: 8px; background: var(--surface); max-height: 460px; overflow-y: auto; }
  .sim-provs-head { display: flex; justify-content: space-between; gap: 6px; flex-wrap: wrap; padding: 6px 8px; font-size: 11px; color: var(--text3); border-bottom: 1px solid var(--border); position: sticky; top: 0; background: var(--surface); z-index: 1; }
  .sim-provs-head .activo { font-weight: 700; text-decoration: underline; }
  .sim-prov { display: flex; align-items: center; gap: 6px; padding: 4px 6px; border-bottom: 1px solid var(--border); }
  .sim-prov.sel { background: rgba(var(--accent-rgb),0.10); box-shadow: inset 3px 0 0 var(--accent); }
  .sim-prov.fuera .sim-prov-nombre b { text-decoration: line-through; opacity: .55; }
  .sim-sacar { display: flex; align-items: center; gap: 3px; font-size: 10px; color: var(--text3); white-space: nowrap; }
  .sim-prov-nombre { flex: 1; text-align: left; background: none; border: none; padding: 4px; cursor: pointer; font: inherit; display: flex; flex-direction: column; min-width: 0; }
  .sim-prov-nombre b { font-size: 12.5px; }
  .sim-caro { color: var(--danger); } .sim-ok { color: var(--success); } .sim-solo { color: #8a5a00; font-weight: 600; }
  .sim-detalle { border: 1px solid var(--border); border-radius: 8px; background: var(--surface); padding: 8px; min-height: 120px; max-height: 460px; overflow-y: auto; }
  .sim-detalle-titulo { margin-bottom: 6px; }
  .sim-tabla tr.sim-no-gana td { color: var(--text3); }
  .sim-escenarios { margin-top: 8px; } .sim-escenarios summary { cursor: pointer; font-size: 12px; font-weight: 600; }
  .fila-actual td { background: rgba(var(--accent-rgb),0.10); font-weight: 600; }
  .sim-opciones { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); gap: 8px; }
  .sim-opciones .sugerencia-caja { margin: 0; }
  .sim-cifra { font-weight: 700; font-size: 13px; margin: 2px 0; }
  .sim-bajar .activo { font-weight: 700; text-decoration: underline; }
  .sim-meta { display: block; width: 100%; text-align: left; background: var(--surface); border: 1px solid var(--border); border-radius: 6px; padding: 5px 8px; margin-top: 4px; font-size: 12px; cursor: pointer; }
  .sim-meta:hover { border-color: var(--accent); }
  .sim-cotizar { margin: 6px 0; padding: 8px 10px; border-radius: 6px; background: #fff7e6; border: 1px solid #f0d49a; font-size: 12px; }
  .sim-cotizar-fila { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 4px 0; border-top: 1px dashed #f0d49a; }
  .sim-decidir { display: inline-flex; gap: 8px; flex-wrap: wrap; font-size: 11px; }
  .sim-decidir label { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
  .ref-cotizar { color: #8a5a00; }
  @media (max-width: 760px) { .sim-grid { grid-template-columns: 1fr; } .sim-provs, .sim-detalle { max-height: none; } }
  .sim-resultado { margin-top: 8px; font-size: 12px; }
  .componente-linea { font-size: 11px; color: #555; display: flex; align-items: center; gap: 5px; margin-top: 3px; flex-wrap: wrap; }
  .fila-separador td { height: 10px; padding: 0 !important; background: transparent !important; border: none !important; }
  .fila-grupo td { border-bottom: 1px solid var(--border2); }
  .fila-alerta td { background: rgba(240,190,40,0.16); }
  .link { background: none; border: none; color: var(--info); cursor: pointer; font-family: var(--mono); font-size: 11px; padding: 2px 4px; text-align: left; }
  .link:hover:not(:disabled) { text-decoration: underline; }
  .link:disabled { color: var(--text3); cursor: not-allowed; }
  .chips { display: flex; gap: 6px; flex-wrap: wrap; }
  .chip { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 5px 12px; font-family: var(--mono); font-size: 11px; color: var(--text2); cursor: pointer; }
  .chip:hover { border-color: var(--border2); color: var(--text); }
  .chip.activo { border-color: var(--accent); color: var(--accent); background: rgba(var(--accent-rgb),0.08); }
  .chip-alerta { border-color: rgba(232,163,61,0.6); color: var(--warn); }
  .antiguo { color: var(--warn); }
  .lic-nueva { border-left: 3px solid var(--accent); }
  .link-mini { text-decoration: underline; cursor: pointer; }
  .chip strong { margin-left: 4px; color: var(--text); }
  .sugerencia-caja { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); }
  .barra-seleccion { display: flex; flex-direction: row; justify-content: flex-start; gap: 8px; align-items: center; flex-wrap: wrap; border-color: var(--accent); }
  .resumen-utilidad { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
  .resumen-utilidad > div, .vigente > div { display: flex; flex-direction: column; gap: 2px; }
  .resumen-utilidad strong, .vigente strong { font-family: var(--mono); font-size: 16px; color: var(--text); }
  .vigente { display: grid; grid-template-columns: 2fr repeat(4, 1fr); gap: 12px; background: var(--surface2); border: 1px solid var(--border); border-radius: 8px; padding: 14px; }
  .vigente-principal strong { font-size: 20px; color: var(--accent); }
  .vigente-principal .estado { align-self: flex-start; margin-top: 4px; }
  .ok-confirm { color: var(--success); margin-left: 4px; font-size: 11px; }
  .revisar-cell { max-width: 140px; min-width: 90px; white-space: normal; font-size: 10px; }
  .fields-row.tres { grid-template-columns: 1fr 1fr 1fr; }
  tfoot td { border-top: 1px solid var(--border2); background: var(--surface2); }
  tr.clickable { cursor: pointer; }
  @media (max-width: 768px) { .vigente { grid-template-columns: 1fr 1fr; } .fields-row.tres { grid-template-columns: 1fr; } }
  .progreso { height: 8px; background: var(--surface2); border-radius: 4px; overflow: hidden; margin-top: 8px; }
  .progreso > div { height: 100%; background: var(--accent); transition: width 0.4s; }
  @media print {
    body * { visibility: hidden; }
    .cuadro-imprimible, .cuadro-imprimible * { visibility: visible; color: #000 !important; background: #fff !important; }
    .cuadro-imprimible { position: absolute; left: 0; top: 0; width: 100%; }
    .cuadro-imprimible button.link, .cuadro-imprimible .btn { display: none; }
  }
  /* ---------- Celular y tablet (al final, para que mande sobre lo anterior) ---------- */
  @media (max-width: 768px) {
    .header { gap: 8px; }
    .header .deptos-nav { overflow-x: auto; flex-wrap: nowrap; min-width: 0; flex: 1 1 auto; }
    .header .depto-btn { white-space: nowrap; font-size: 11px; padding: 5px 8px; flex-shrink: 0; }
    .secciones-nav { flex-wrap: nowrap; overflow-x: auto; padding: 6px 1rem; -webkit-overflow-scrolling: touch; }
    .secciones-nav .nav-btn { white-space: nowrap; flex-shrink: 0; }
    .modal-overlay .modal { max-width: 100vw !important; }
    .modal-overlay { padding: 6px; }
  }
  @media (max-width: 700px) {
    /* Tablas de documentos (subir factura, documentos de proveedor): cada línea como tarjeta */
    .tabla-documento thead { display: none; }
    .tabla-documento, .tabla-documento tbody, .tabla-documento tr, .tabla-documento td { display: block; width: 100%; box-sizing: border-box; }
    .tabla-documento tr { border: 1px solid var(--border); border-radius: 10px; margin-bottom: 10px; padding: 8px; background: var(--surface); }
    .tabla-documento td { border: none !important; padding: 4px 6px !important; max-width: none !important; font-size: 13px; }
    .tabla-documento .select-linea { max-width: 100%; font-size: 13px; padding: 7px 8px; }
    .tabla-documento .qty-input { font-size: 15px; padding: 6px; min-width: 80px; }
    .tabla-documento .btn-sm { font-size: 12px; padding: 8px 12px; }
    .tabla-documento .aviso-envase { font-size: 13px; padding: 8px 10px; }
    .tabla-factura td:nth-child(3), .tabla-factura td:nth-child(4) { display: inline-block; width: 50%; vertical-align: top; }
    .tabla-factura td:nth-child(3)::before { content: "Cantidad"; display: block; font-size: 10px; color: var(--text3); text-transform: uppercase; }
    .tabla-factura td:nth-child(4)::before { content: "Neto unitario"; display: block; font-size: 10px; color: var(--text3); text-transform: uppercase; }
    .tabla-factura td:nth-child(6)::before { content: "Catálogo hoy"; display: block; font-size: 10px; color: var(--text3); text-transform: uppercase; }
    /* Listas de productos y de "Es para" más compactas: nombre en dos líneas, N° primero */
    .sugerencia { font-size: 12px; padding: 7px 10px; }
    .sugerencia > span:first-child { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .sug-meta { font-size: 11px; white-space: nowrap; }
    .select-linea option { font-size: 12px; }
  }
  @media (max-width: 520px) {
    .header .depto-btn { font-size: 0; padding: 6px 10px; }
    .header .depto-btn .depto-num { font-size: 13px; margin: 0; }
  }
  /* Respaldo de ventas y recortador de fotos */
  .empresa-btn.activo:not(.kenott):not(.tactics) { background: var(--accent); border-color: var(--accent); color: #fff; }
  .empresa-btn .mini { display: block; font-weight: 400; color: inherit; opacity: .8; }
  .respaldo-venta { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; margin: 10px 0; background: var(--surface, #fff); }
  .respaldo-titulo { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; }
  .respaldo-checks { display: flex; gap: 6px; flex-wrap: wrap; }
  .respaldo-check { font-size: 12px; padding: 3px 8px; border-radius: 12px; background: #eef1f2; color: #555; }
  .respaldo-check.ok { background: #e3f4e8; color: #1e7b3c; }
  .respaldo-check.falta { background: #fde4e4; color: #b42318; font-weight: 700; }
  .respaldo-docs { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
  .chip.chip-falta { border-color: #e5a0a0; color: #b42318; }
  .chip.chip-falta.activo { background: #b42318; color: #fff; }
  .recorte-zona { display: flex; justify-content: center; background: #222; border-radius: 6px; padding: 8px; }
  .recorte-caja { position: relative; display: inline-block; touch-action: none; user-select: none; line-height: 0; }
  .recorte-canvas { display: block; max-width: 100%; max-height: 60vh; }
  .recorte-sombra { position: absolute; background: rgba(0,0,0,.55); pointer-events: none; }
  .recorte-marco { position: absolute; border: 2px solid #fff; box-shadow: 0 0 0 1px #0006; cursor: move; touch-action: none; }
  .recorte-asa { position: absolute; width: 22px; height: 22px; background: #fff; border: 2px solid var(--accent); border-radius: 50%; touch-action: none; }
  .asa-tl { left: -11px; top: -11px; cursor: nwse-resize; } .asa-br { right: -11px; bottom: -11px; cursor: nwse-resize; }
  .asa-tr { right: -11px; top: -11px; cursor: nesw-resize; } .asa-bl { left: -11px; bottom: -11px; cursor: nesw-resize; }
  .asa-t { left: calc(50% - 11px); top: -11px; cursor: ns-resize; } .asa-b { left: calc(50% - 11px); bottom: -11px; cursor: ns-resize; }
  .asa-l { top: calc(50% - 11px); left: -11px; cursor: ew-resize; } .asa-r { top: calc(50% - 11px); right: -11px; cursor: ew-resize; }
  .bandeja-archivos li .link { margin-left: 6px; }
  /* Destino de cada línea de la factura */
  .destino-linea { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin-bottom: 6px; }
  .destino-linea.activo { background: #f3eefe; border: 1px dashed #a78bfa; border-radius: 6px; padding: 4px 6px; }
  .destino-linea .mini { flex-basis: 100%; }
  .aviso-fuera { font-size: 11px; color: #b42318; margin-top: 3px; }
  .reparto-factura { display: flex; flex-wrap: wrap; gap: 4px 12px; padding: 8px 10px; margin: 8px 0; border-radius: 6px; background: #eef6f7; font-size: 12px; }
  .complemento-elegido { margin-top: 4px; padding: 4px 8px; border-radius: 5px; background: #f3eefe; border-left: 3px solid #7c3aed; color: #5b21b6; font-weight: 600; font-size: 11px; }
  .aviso-parecido { margin-top: 4px; font-size: 11px; color: #8a5a00; }
  /* Ventanas minimizadas */
  .modal-minimizar { background: none; border: none; font-size: 20px; line-height: 1; cursor: pointer; color: var(--text2); padding: 0 8px; margin-left: auto; }
  .modal-minimizar + .modal-close { margin-left: 0; }
  .dock-minimizadas { position: fixed; left: 12px; bottom: 12px; display: flex; gap: 8px; flex-wrap: wrap; z-index: 1500; max-width: calc(100vw - 24px); }
  .dock-item { display: flex; align-items: center; gap: 8px; max-width: 320px; padding: 8px 12px; border-radius: 8px; border: 1px solid #7c3aed; background: #fff; color: #2b3038; font-size: 12px; font-weight: 600; box-shadow: 0 4px 14px rgba(0,0,0,.18); cursor: pointer; white-space: nowrap; }
  .dock-tit { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .dock-volver { font-size: 10px; text-transform: uppercase; color: #7c3aed; letter-spacing: .05em; }
  @media (max-width: 640px) { .dock-minimizadas { left: 8px; right: 8px; bottom: 8px; } .dock-item { flex: 1 1 100%; max-width: none; } }
  /* Celular: las tablas pasan a tarjetas (cada columna es "etiqueta: valor"; las etiquetas las pone etiquetarTablas) */
  @media (max-width: 640px) {
    .main .table:not(.tabla-documento):not(.no-tarjetas) thead { display: none; }
    .main .table:not(.tabla-documento):not(.no-tarjetas), .main .table:not(.tabla-documento):not(.no-tarjetas) tbody { display: block; width: 100%; }
    .main .table:not(.tabla-documento):not(.no-tarjetas) tr { display: block; border: 1px solid var(--border); border-radius: 10px; margin: 0 0 10px; padding: 6px 4px; background: var(--surface); }
    .main .table:not(.tabla-documento):not(.no-tarjetas) tr:hover td { background: none; }
    .main .table:not(.tabla-documento):not(.no-tarjetas) td { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; padding: 5px 10px !important; border: none !important; text-align: right; min-height: 0; position: static !important; box-shadow: none !important; }
    .main .table:not(.tabla-documento):not(.no-tarjetas) td::before { content: attr(data-label); font-family: var(--mono); font-size: 10px; letter-spacing: .06em; text-transform: uppercase; color: var(--text3); text-align: left; flex: 0 0 auto; max-width: 45%; }
    .main .table:not(.tabla-documento):not(.no-tarjetas) td[data-label=""]::before { display: none; }
    .table:not(.tabla-documento):not(.no-tarjetas) td[data-vacio="1"]:not([colspan]) { display: none !important; }
    .main .table:not(.tabla-documento):not(.no-tarjetas) td[data-label=""] { justify-content: flex-end; }
    .main .table:not(.tabla-documento):not(.no-tarjetas) td:first-child { font-weight: 600; }
    .main .table:not(.tabla-documento):not(.no-tarjetas) td.td-titulo { display: block; text-align: left; }
    .main .table:not(.tabla-documento):not(.no-tarjetas) td.td-titulo::before { display: none; }
    .main .table:not(.tabla-documento):not(.no-tarjetas) td > * { max-width: 100%; min-width: 0; overflow-wrap: anywhere; }
    .table:not(.tabla-documento):not(.no-tarjetas) td { overflow-wrap: anywhere; }
    .main .table:not(.tabla-documento):not(.no-tarjetas) td .actions, .main .table:not(.tabla-documento):not(.no-tarjetas) td > div[style*="nowrap"] { flex-wrap: wrap !important; justify-content: flex-end; }
    .main .table:not(.tabla-documento):not(.no-tarjetas) td .btn-sm { padding: 7px 10px; font-size: 11px; }
    .main .table:not(.tabla-documento):not(.no-tarjetas) .empty-row td, .main .table:not(.tabla-documento):not(.no-tarjetas) td[colspan] { display: block; text-align: center; }
    .main .table-wrap:has(> .table:not(.tabla-documento):not(.no-tarjetas)) { background: none; border: none; overflow: visible; }
    .main .table:not(.tabla-documento):not(.no-tarjetas) input, .main .table:not(.tabla-documento):not(.no-tarjetas) select { max-width: 100%; }
    .modal .table:not(.tabla-documento):not(.no-tarjetas) { font-size: 12px; }
    .modal { width: 100% !important; max-width: 100% !important; max-height: 100dvh; border-radius: 12px 12px 0 0; }
    .modal-overlay { align-items: flex-end; padding: 0 !important; }
    .modal-footer { flex-wrap: wrap; gap: 6px; }
    .modal-footer .btn { flex: 1 1 auto; }
  }
  @media (max-width: 640px) {
    .franja-edicion { position: static; padding: 8px 10px; font-size: 11.5px; }
    .bandeja-subir .empresa-btns { flex-direction: column; } .bandeja-subir .empresa-btn { width: 100%; }
    .main { padding-bottom: 70px; }
    .btn { min-height: 36px; }
    .chip { padding: 7px 12px; }
  }
  /* Avance de la venta por etapas */
  .avance-venta { list-style: none; display: flex; margin: 4px 0 10px; padding: 0; gap: 0; }
  .avance-venta li { flex: 1 1 0; display: flex; flex-direction: column; align-items: center; text-align: center; position: relative; font-size: 11px; color: var(--text3); padding: 0 2px; }
  .avance-venta li::before { content: ""; position: absolute; top: 13px; left: -50%; width: 100%; height: 3px; background: #d5dbe0; z-index: 0; }
  .avance-venta li:first-child::before { display: none; }
  .avance-venta li.hecho::before, .avance-venta li.actual::before { background: #2f9e5b; }
  .avance-punto { position: relative; z-index: 1; width: 28px; height: 28px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: #e6eaee; color: #6b7680; font-weight: 700; margin-bottom: 4px; border: 2px solid #d5dbe0; }
  .avance-venta li.hecho .avance-punto { background: #e3f4e8; color: #1e7b3c; border-color: #2f9e5b; }
  .avance-venta li.hecho { color: #1e7b3c; }
  .stat-clic { cursor: pointer; text-align: left; font: inherit; }
  .stat-clic:hover, .stat-clic.activo { border-color: var(--accent); }
  .venta-titulo { font-size: 15px; font-weight: 700; color: var(--text); line-height: 1.3; }
  .venta-sub { font-size: 11.5px; color: var(--text3); margin-top: 2px; padding-left: 14px; }
  .tachado { text-decoration: line-through; color: var(--text3); }
  .archivo-factura { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 8px 0; }
  .aviso-fila { font-size: 11.5px; color: var(--warn); margin-top: 3px; }
  .aviso-fila.peligro { color: var(--danger); }
  .th-ayuda { font-size: 9.5px; font-weight: 400; text-transform: none; letter-spacing: 0; color: var(--text3); margin-top: 2px; white-space: normal; max-width: 180px; }
  .ayuda-cuadro { margin: 6px 0 2px; color: var(--text3); }
  .situacion-linea { font-size: 11.5px; font-weight: 600; color: var(--text2); margin: 4px 0 2px; max-width: 230px; }
  .acciones-linea { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0; }
  .acciones-linea span { display: contents; }
  .btn-xs { font-size: 10.5px; padding: 3px 7px; }
  .mod-comparar { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .mod-caja { border: 1px solid var(--border); border-radius: 8px; padding: 10px; background: var(--surface2); }
  .mod-titulo { font-family: var(--mono); font-size: 10.5px; text-transform: uppercase; letter-spacing: .06em; color: var(--text3); margin-bottom: 4px; }
  .mod-opciones { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 6px; }
  .mod-opcion { text-align: left; border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; background: var(--surface); cursor: pointer; font: inherit; display: flex; flex-direction: column; gap: 2px; }
  .mod-opcion span { font-size: 11px; color: var(--text3); }
  .mod-opcion.activo { border-color: var(--accent); background: rgba(49,151,149,.08); box-shadow: 0 0 0 1px var(--accent) inset; }
  .mod-detalle { margin-top: 10px; }
  .mod-queda { margin-top: 10px; border-left: 3px solid var(--accent); padding: 6px 10px; background: var(--surface2); border-radius: 4px; }
  .mod-queda ul { margin: 0; padding-left: 18px; font-size: 12.5px; }
  @media (max-width: 700px) { .mod-comparar { grid-template-columns: 1fr; } .mod-opciones { grid-template-columns: 1fr; } }
  .chip-alerta { border-color: var(--danger) !important; color: var(--danger) !important; }
  .cubierto-con { margin-top: 4px; padding-top: 4px; border-top: 1px dashed var(--border); max-width: 240px; }
  .aviso-rojo-claro { color: #9b2c2c; background: rgba(229,62,62,.07); border-color: rgba(229,62,62,.35); }
  .compra-decidir { display: flex; gap: 10px; justify-content: space-between; align-items: center; flex-wrap: wrap; padding: 6px 0; border-bottom: 1px solid var(--border); }
  .fila-check { display: flex; gap: 8px; align-items: flex-start; padding: 5px 0; border-bottom: 1px solid var(--border); font-size: 13px; cursor: pointer; }
  .btn-rojo-claro { background: rgba(229,62,62,.08); color: #b83228; border: 1px solid rgba(229,62,62,.45); }
  .btn-rojo-claro:hover { background: rgba(229,62,62,.15); }
  .acciones-venta { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 8px; margin: 0 0 10px; padding: 10px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface2); }
  .accion-venta { display: flex; flex-direction: column; gap: 3px; }
  .accion-venta .btn { align-self: flex-start; }
  .accion-venta .mini { font-size: 10.5px; color: var(--text3); }
  .pasos-cuadro { margin: 6px 0 8px; }
  .pasos-barra { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .paso { border: 1px solid var(--border); background: var(--surface); border-radius: 18px; padding: 6px 12px; font: inherit; font-size: 12.5px; cursor: pointer; color: var(--text2); }
  .paso.activo { border-color: var(--accent); background: rgba(49,151,149,.1); color: var(--accent); font-weight: 600; }
  .paso.vacio { opacity: .6; }
  .paso.fin { border-color: rgba(76,175,125,.45); background: rgba(76,175,125,.1); color: #217a45; cursor: default; }
  .paso.alerta { border-color: var(--danger); color: var(--danger); }
  .paso.todo { margin-left: auto; }
  .paso-n { display: inline-block; min-width: 18px; padding: 0 5px; margin-left: 4px; border-radius: 9px; background: var(--surface2); font-size: 11px; }
  .paso-flecha { margin-left: 8px; color: var(--text3); }
  .paso-ayuda { margin-top: 4px; color: var(--text3); }
  .ordenes-grupo { display: flex; flex-wrap: wrap; gap: 6px; width: 100%; margin-bottom: 6px; }
  .orden-chip { display: flex; flex-direction: column; align-items: flex-start; border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px; background: var(--surface); cursor: pointer; font: inherit; text-align: left; }
  .orden-chip.activo { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent) inset; }
  @media (max-width: 700px) { .acciones-venta { grid-template-columns: 1fr 1fr; gap: 6px; padding: 8px; } .accion-venta .mini { display: none; } .accion-venta .btn { width: 100%; } .pasos-barra { flex-wrap: nowrap; overflow-x: auto; } .paso { white-space: nowrap; } .paso.todo { margin-left: 0; } }
  .sugerencia-libre { margin: 4px 0; padding: 4px 6px; border-left: 2px solid var(--accent); background: rgba(49,151,149,.06); max-width: 240px; }
  .material-toggle { display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; padding: 8px 10px; margin-bottom: 10px; border: 1px solid var(--accent); border-radius: 6px; background: rgba(49,151,149,.06); cursor: pointer; }
  .material-lineas table { width: 100%; }
  .material-lineas td, .material-lineas th { padding: 4px 6px; }
  .fila-destacada td { background: rgba(49,151,149,.18) !important; transition: background .4s; }
  .chip-dividida { margin-top: 6px; padding: 6px 8px; border: 1px solid #8e6bbf; border-radius: 6px; background: rgba(142,107,191,.10); color: #6b4a99; font-weight: 600; font-size: 12px; }
  .chip-dividida .mini { font-weight: 400; color: inherit; margin-top: 2px; }
  tr.fila-dividida td:first-child { box-shadow: inset 4px 0 0 #8e6bbf; }
  .como-viene { margin-top: 6px; padding: 6px 8px; border: 1px solid var(--border); border-radius: 6px; background: rgba(255,255,255,.35); }
  .opcion-unidad { display: flex; gap: 6px; align-items: flex-start; padding: 4px 6px; margin-top: 4px; border-radius: 5px; cursor: pointer; font-size: 12px; }
  .opcion-unidad.elegida { background: rgba(49,151,149,.12); outline: 1px solid var(--accent); }
  .opcion-unidad input[type=radio] { margin-top: 3px; }
  .como-viene-total { margin-top: 6px; font-weight: 700; color: var(--accent); font-size: 13px; }
  .origen-gasto { margin-top: 8px; padding: 6px 8px; border-left: 3px solid var(--accent); background: rgba(255,255,255,.4); }
  .pestana-productos { margin-top: 3px; padding: 1px 8px; font-size: 11px; border: 1px solid var(--border); border-radius: 10px; background: transparent; color: var(--accent); cursor: pointer; }
  .fila-productos td { background: rgba(49,151,149,.05); padding-top: 2px !important; }
  .sugerencias-prov { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
  .sugerencias-prov button { padding: 2px 8px; font-size: 12px; border: 1px solid var(--accent); border-radius: 12px; background: rgba(49,151,149,.08); color: var(--accent); cursor: pointer; }
  .avance-compras { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; font-size: 12px; font-weight: 700; color: var(--accent); }
  .avance-barra { display: inline-block; width: 90px; height: 6px; border-radius: 3px; background: var(--border); overflow: hidden; }
  .avance-barra i { display: block; height: 100%; background: var(--success); }
  .buscador-docs { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
  .buscador-docs input { flex: 1 1 260px; min-width: 0; }
  .buscador-docs select { flex: 0 1 180px; }
  .estado-compras { display: inline-flex; flex-direction: column; gap: 3px; padding: 4px 9px; border-radius: 6px; font-weight: 600; font-size: 11.5px; border: 1px solid transparent; min-width: 140px; }
  /* Tonos suaves, como los chips Entregada / Facturada, apenas más marcados */
  .ec-warn { background: rgba(214,158,46,.09); color: #8a5a00; border-color: rgba(214,158,46,.38); }
  .ec-info { background: rgba(49,130,206,.08); color: #1f5f99; border-color: rgba(49,130,206,.35); }
  .ec-ok-claro { background: rgba(76,175,125,.08); color: #2a7d50; border-color: rgba(76,175,125,.38); }
  .ec-ok { background: rgba(76,175,125,.11); color: #217a45; border-color: rgba(76,175,125,.42); }
  .ec-ok-oscuro { background: rgba(76,175,125,.14); color: #1b6b3b; border-color: rgba(76,175,125,.5); }
  .ec-neutral { background: var(--surface2); color: var(--text3); border-color: var(--border); }
  .ec-barra { display: block; height: 4px; background: rgba(0,0,0,.1); border-radius: 3px; overflow: hidden; }
  .ec-barra span { display: block; height: 100%; background: currentColor; }
  .fila-resumen td { background: var(--surface2); border-top: none; padding-top: 2px; }
  .resumen-compras { display: flex; gap: 16px; flex-wrap: wrap; font-size: 12.5px; color: var(--text2); }
  .sub-encabezado td { font-size: 10.5px; text-transform: uppercase; letter-spacing: .06em; color: var(--text3); background: var(--surface); padding-top: 6px; padding-bottom: 6px; }
  .etapa-chips { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; }
  .falta-completar { font-size: 11px; color: var(--warn); font-weight: 600; }
  .para-completar { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: 13px; padding: 8px 12px; border: 1px dashed var(--border2); border-radius: 10px; margin: 0 0 12px; }
  .pc-ok { color: var(--success); font-weight: 600; } .pc-falta { color: var(--danger); font-weight: 600; }
  .gerencia-cierre { padding: 10px 12px; border-radius: 10px; margin: 0 0 12px; border: 2px solid var(--warn); background: rgba(214,158,46,.08); font-size: 13px; }
  .gerencia-cierre.hecha { border-color: #2f7d4f; background: rgba(47,125,79,.08); }
  .consumo-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
  .consumo-grid > div { display: flex; flex-direction: column; gap: 6px; }
  /* ---- Ajuste a la pantalla: el contenido baja (se envuelve) en vez de salirse hacia la derecha ---- */
  .table td, .modal-body, .panel, .aviso { overflow-wrap: break-word; }
  .table td { max-width: 460px; }
  select, .select-linea { max-width: 100%; min-width: 0; text-overflow: ellipsis; }
  .tabla-documento td { max-width: 420px; }
  .tabla-documento .select-linea { width: 100%; }
  .aviso .btn, .btn-ajustable { white-space: normal; text-align: left; height: auto; line-height: 1.35; overflow-wrap: anywhere; }
  .modal-body { overflow-x: hidden; }
  .table td .actions { flex-wrap: wrap; max-width: 190px; justify-content: flex-end; }
  .table-compacta td .actions { max-width: 96px; }
  .modal-body .table-wrap { overflow-x: auto; max-width: 100%; }
  .col-estado { min-width: 150px; max-width: 210px; }
  .barra-avance { height: 6px; background: var(--surface2); border-radius: 3px; margin-top: 6px; overflow: hidden; } .barra-avance > div { height: 100%; background: var(--accent); }
  .panel-compras { display: grid !important; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; }
  .panel-compras .stat-card { min-width: 0; }
  .select-plan { border-style: dashed !important; color: var(--text2); background: transparent !important; }
  .resumen-cuadro .chip-warn { color: #8a5a00; } .resumen-cuadro .chip-info { color: #2b5c8a; } .resumen-cuadro .chip-ok { color: #1f7a45; } .resumen-cuadro .chip-danger { color: #b03030; border-color: rgba(176,48,48,.5); }
  .btn-gestionar { background: rgba(31,110,116,.13); color: #1c5f64; border: 1px solid rgba(31,110,116,.5); font-weight: 700; }
  .btn-gestionar:hover { background: rgba(31,110,116,.22); }
  .btn-gasto { background: rgba(214,158,46,.14); color: #7a5410; border: 1px solid rgba(214,158,46,.55); font-weight: 600; }
  .btn-gasto:hover { background: rgba(214,158,46,.24); }
  .btn-gasto .mini { color: #7a5410; opacity: .8; text-transform: none; letter-spacing: 0; }
  .cuadro-cerrado { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; border: 2px solid #2f7d4f; background: rgba(47,125,79,.08); }
  .visor-fondo { position: fixed; inset: 0; background: rgba(0,0,0,.6); z-index: 3000; display: flex; align-items: center; justify-content: center; }
  .visor { background: var(--surface, #fff); width: min(1100px, 96vw); height: 92vh; border-radius: 12px; display: flex; flex-direction: column; overflow: hidden; }
  .visor-barra { display: flex; gap: 6px; align-items: center; padding: 8px 10px; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
  .visor-nombre { flex: 1 1 200px; font-weight: 600; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .visor-cuerpo { flex: 1; overflow: auto; background: #3a3f45; display: flex; }
  .visor-img { margin: auto; padding: 20px; }
  .visor-img img { max-width: 100%; max-height: 80vh; transform-origin: center; transition: transform .15s; display: block; }
  .visor-pdf { flex: 1; width: 100%; border: 0; background: #fff; }
  @media (max-width: 640px) { .visor { width: 100vw; height: 100vh; border-radius: 0; } }
  .aviso-sistema { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 2000; background: var(--surface, #fff); border: 1px solid var(--accent); border-radius: 10px; padding: 8px 14px; box-shadow: 0 4px 18px rgba(0,0,0,.18); font-size: 13px; display: flex; gap: 10px; align-items: center; }
  .aviso-sistema button { margin-left: 8px; }
  .salida-form { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
  .salida-fila { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .salida-fila > span:first-child { min-width: 110px; font-size: 13px; color: var(--text2); }
  .salida-datos input { max-width: 200px; }
  .docs-entrega { border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; margin: 0 0 12px; display: flex; flex-direction: column; gap: 6px; }
  .docs-titulo { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .doc-fila { display: grid; grid-template-columns: 120px 1fr 1fr; gap: 8px; align-items: center; font-size: 13px; padding: 4px 0; border-top: 1px dashed var(--border); }
  .doc-fila > span { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .doc-chip { display: inline-flex; gap: 4px; align-items: center; background: var(--bg2, #f3f5f7); border-radius: 6px; padding: 2px 6px; }
  .doc-tipo { font-size: 11px; padding: 1px 2px; max-width: 120px; }
  .doc-falta { color: var(--danger); font-weight: 600; font-size: 12px; }
  .docs-avisos { display: flex; gap: 6px; flex-wrap: wrap; }
  .aviso-x { margin-left: 6px; color: inherit; }
  .cierre-venta { border: 2px solid var(--success); border-radius: 10px; padding: 10px 12px; margin: 0 0 12px; background: rgba(47,158,91,0.06); }
  .cierre-cifras { display: flex; gap: 14px; flex-wrap: wrap; margin-top: 6px; font-size: 13px; }
  .filtro-n { margin-left: 4px; opacity: .75; font-size: 11px; }
  @media (max-width: 600px) { .doc-fila { grid-template-columns: 1fr; } .salida-fila > span:first-child { min-width: 0; width: 100%; } .salida-datos input { max-width: none; flex: 1 1 140px; } }
  .avance-venta li.actual .avance-punto { background: #2f9e5b; color: #fff; border-color: #2f9e5b; box-shadow: 0 0 0 4px #2f9e5b33; }
  .avance-venta li.actual { color: #14532d; font-weight: 700; }
  .avance-venta em { font-style: normal; font-weight: 400; display: block; font-size: 10px; }
  .avance-falta { color: #b42318; }
  @media (max-width: 640px) {
    .avance-venta { flex-direction: column; gap: 6px; }
    .avance-venta li { flex-direction: row; text-align: left; gap: 8px; }
    .avance-venta li::before { display: none; }
    .avance-punto { margin: 0; width: 24px; height: 24px; flex: 0 0 auto; }
    .avance-venta em { display: inline; }
  }
  /* ---------- Recuadros cálidos (Inicio y Producción): encabezado con ícono, número y qué hacer; plegables ---------- */
  .calido { padding: 0; overflow: hidden; border-radius: 12px; display: flex; flex-direction: column; }
  .calido-cab { display: flex; align-items: center; gap: 14px; padding: 14px 16px; background: linear-gradient(180deg, rgba(232,163,61,.07), rgba(232,163,61,.02)); border-bottom: 1px solid var(--border); }
  .calido.tono-ok .calido-cab { background: linear-gradient(180deg, rgba(47,158,140,.09), rgba(47,158,140,.02)); }
  .calido.tono-info .calido-cab { background: linear-gradient(180deg, rgba(60,120,200,.08), rgba(60,120,200,.02)); }
  .calido.tono-quieto .calido-cab { background: linear-gradient(180deg, rgba(120,130,140,.08), rgba(120,130,140,.02)); }
  .calido-ico { font-size: 26px; width: 44px; height: 44px; border-radius: 12px; display: flex; align-items: center; justify-content: center; background: rgba(232,163,61,.15); flex: 0 0 auto; }
  .calido.tono-ok .calido-ico { background: rgba(47,158,140,.15); } .calido.tono-info .calido-ico { background: rgba(60,120,200,.13); } .calido.tono-quieto .calido-ico { background: rgba(120,130,140,.14); }
  .calido-tit { flex: 1; min-width: 0; }
  .calido-tit h3 { margin: 0; font-size: 15px; font-weight: 700; color: var(--text); font-family: inherit; letter-spacing: 0; text-transform: none; }
  .calido-tit h3 b { font-size: 20px; color: #b4630a; margin-right: 6px; }
  .calido.tono-ok .calido-tit h3 b { color: #1f7a6c; } .calido.tono-info .calido-tit h3 b { color: #2a5c9a; } .calido.tono-quieto .calido-tit h3 b { color: var(--text2); }
  .calido-tit p { margin: 2px 0 0; font-size: 12.5px; color: var(--text2); line-height: 1.45; }
  .calido-chips { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
  .calido-lista { display: flex; flex-direction: column; }
  .calido-fila { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; padding: 11px 16px; border-bottom: 1px solid var(--border); align-items: center; }
  .calido-fila.clickable { cursor: pointer; } .calido-fila.clickable:hover { background: rgba(232,163,61,.05); }
  .calido-nom { font-size: 13.5px; font-weight: 600; color: var(--text); line-height: 1.35; overflow-wrap: anywhere; }
  .calido-meta { display: flex; gap: 2px 6px; flex-wrap: wrap; align-items: center; font-size: 11.5px; color: var(--text3); margin-top: 3px; line-height: 1.5; }
  .calido-meta .estado { font-size: 10px; padding: 1px 7px; }
  .calido-monto { font-family: var(--mono); font-weight: 700; font-size: 14px; color: var(--accent2); white-space: nowrap; text-align: right; }
  .calido-acc { grid-column: 1 / -1; display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
  .calido-pie { padding: 9px 16px; display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--text3); margin-top: auto; }
  .calido-mas { background: none; border: none; color: var(--accent); font-family: var(--mono); font-size: 12px; cursor: pointer; padding: 0; }
  .calido-vacio { padding: 14px 16px; color: var(--success); font-size: 13px; }
  .inicio-dos { align-items: stretch; }
  /* Aviso "qué hacer ahora" (destacado) */
  .que-hacer-ahora { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; padding: 14px 16px; margin: 10px 0 6px; border: 1.5px solid rgba(232,163,61,.7); background: rgba(232,163,61,.10); border-radius: 12px; }
  .que-hacer-ahora .qha-ico { font-size: 28px; }
  .que-hacer-ahora .qha-txt { flex: 1 1 260px; min-width: 0; }
  .que-hacer-ahora h4 { margin: 0 0 4px; font-size: 15px; color: #8a4a06; }
  .que-hacer-ahora ol { margin: 0; padding-left: 18px; font-size: 12.5px; color: var(--text2); line-height: 1.6; }
  /* Botones de área: nombre corto en celular */
  .depto-corto { display: none; }
  /* ---------- Celular: nada fuera de la pantalla ---------- */
  @media (max-width: 700px) {
    .main { overflow-x: hidden; }
    .tarea { flex-wrap: wrap; align-items: flex-start; }
    .tarea-texto { min-width: 0; flex: 1 1 calc(100% - 44px); overflow-wrap: anywhere; }
    .tarea-monto { min-width: 0; text-align: left; margin-left: 38px; }
    .tarea-acciones { width: 100%; justify-content: flex-start; margin-left: 38px; width: calc(100% - 38px); }
    .tarea-acciones .btn { flex: 1 1 auto; }
    .tarea-mas { margin-left: 38px; }
    .hist-card { flex-direction: column; padding: 12px 14px; }
    .hist-card > div:last-child { align-items: stretch !important; width: 100%; }
    .hist-card > div:last-child > div:last-child { justify-content: stretch !important; }
    .hist-card > div:last-child > div:last-child > .btn { flex: 1 1 45%; }
    .hist-card .hist-total { text-align: left; }
    .hist-meta { gap: 6px 10px; }
    .hist-nombre { overflow-wrap: anywhere; }
    .calido-cab { padding: 12px; gap: 10px; }
    .calido-ico { width: 38px; height: 38px; font-size: 22px; }
    .calido-fila { padding: 10px 12px; }
    .calido-acc .btn { flex: 1 1 auto; }
    .que-hacer-ahora .btn { width: 100%; }
    .main .btn { white-space: normal; }
    .calido-cab { flex-wrap: wrap; } .calido-cab > span:last-child:not(.calido-ico) { width: 100%; }
    .calido-meta { line-height: 1.5; }
    .toolbar { flex-wrap: wrap; }
    .stats { grid-template-columns: 1fr 1fr !important; }
  }
  @media (max-width: 520px) {
    .header .depto-btn { font-size: 0; padding: 5px 8px; flex-direction: column; gap: 1px; }
    .header .depto-btn .depto-corto { display: block; font-size: 9.5px; letter-spacing: .03em; }
  }
  /* ---------- Ficha de licitación ---------- */
  .fl-cab { margin-bottom: 10px; }
  .fl-datos input, .fl-grupo input, .fl-grupo select, .fl-seccion .pago-form input, .stat-card input { background: var(--surface2); border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; font-family: var(--mono); font-size: 12px; color: var(--text); outline: none; width: 100%; box-sizing: border-box; }
  .fl-grupo input[type=file] { padding: 5px; }
  .fl-pasos { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 4px 0 14px; }
  .fl-paso { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 10px 12px; border: 1.5px solid var(--border); border-radius: 10px; background: var(--surface); cursor: pointer; text-align: left; font-family: inherit; }
  .fl-paso b { font-size: 14px; color: var(--text); } .fl-paso span { font-size: 11.5px; color: var(--text3); }
  .fl-paso.activo { border-color: var(--accent); background: rgba(47,158,140,.08); box-shadow: 0 0 0 3px rgba(47,158,140,.12); }
  .fl-paso.apagado { opacity: .55; }
  .fl-seccion { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; margin-bottom: 10px; background: var(--surface); }
  .fl-seccion h4 { margin: 0 0 8px; font-size: 14px; color: var(--text); font-weight: 700; }
  .fl-seccion.alerta { border-color: rgba(232,163,61,.7); background: rgba(232,163,61,.08); }
  .fl-alertas { margin: 0 0 6px; padding-left: 18px; font-size: 13px; line-height: 1.6; color: var(--text); }
  .fl-pregunta { border-left: 3px solid rgba(60,120,200,.4); padding: 6px 10px; margin-bottom: 6px; font-size: 13px; display: flex; flex-direction: column; gap: 3px; background: rgba(60,120,200,.04); border-radius: 0 8px 8px 0; }
  .fl-subir { display: block; border: 2px dashed var(--border2); border-radius: 10px; padding: 18px; text-align: center; cursor: pointer; font-size: 13px; color: var(--text2); background: rgba(47,158,140,.03); }
  .fl-subir:hover { border-color: var(--accent); } .fl-subir.ocupado { cursor: progress; opacity: .8; }
  .fl-archivos { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; }
  .fl-archivo { display: flex; justify-content: space-between; gap: 8px; align-items: center; font-size: 13px; padding: 5px 0; border-bottom: 1px dashed var(--border); flex-wrap: wrap; }
  .fl-compara { padding: 8px 12px; border-radius: 8px; margin-bottom: 6px; font-size: 13px; border: 1px solid var(--border); }
  .fl-compara.bien { border-color: rgba(47,158,140,.5); background: rgba(47,158,140,.07); } .fl-compara.mal { border-color: rgba(200,60,60,.5); background: rgba(200,60,60,.07); color: #8b1d1d; }
  .fl-grupo { display: grid; grid-template-columns: 2fr 1fr 1fr auto auto; gap: 6px; align-items: center; margin-bottom: 6px; }
  .fl-criterio { display: grid; grid-template-columns: 2fr 1fr auto; gap: 10px; align-items: center; padding: 6px 0; border-bottom: 1px dashed var(--border); }
  .fl-crit-barra { height: 10px; background: var(--border); border-radius: 6px; overflow: hidden; } .fl-crit-barra div { height: 100%; background: var(--accent); border-radius: 6px; }
  .fl-crit-peso { font-family: var(--mono); font-size: 15px; color: var(--accent2); min-width: 44px; text-align: right; }
  .fl-condiciones { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 8px; }
  .fl-condiciones > div { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 8px; background: rgba(120,130,140,.06); font-size: 13px; }
  .fl-condiciones span { font-size: 11px; color: var(--text3); text-transform: uppercase; letter-spacing: .04em; } .fl-condiciones em { font-size: 11.5px; color: var(--text3); font-style: normal; }
  .fl-doc { display: grid; grid-template-columns: auto 1fr auto; gap: 10px; align-items: start; padding: 10px; border: 1px solid var(--border); border-radius: 10px; margin-bottom: 6px; border-left-width: 4px; }
  .fl-doc.listo { border-left-color: #2f9e8c; background: rgba(47,158,140,.04); } .fl-doc.falta { border-left-color: #e8a33d; }
  .fl-doc-check input { width: 18px; height: 18px; margin-top: 2px; }
  .fl-doc-origen { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-top: 6px; } .fl-doc-origen .chip { font-size: 11px; padding: 3px 9px; }
  .fl-doc-acc { display: flex; flex-direction: column; gap: 4px; align-items: flex-end; }
  .fl-datos { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px; }
  .fl-datos > div { display: flex; flex-direction: column; gap: 2px; font-size: 13px; } .fl-datos span { font-size: 11px; color: var(--text3); text-transform: uppercase; }
  @media (max-width: 700px) {
    .fl-pasos { grid-template-columns: 1fr 1fr 1fr; gap: 4px; } .fl-paso { padding: 8px; } .fl-paso span { display: none; }
    .fl-grupo { grid-template-columns: 1fr 1fr !important; } .fl-grupo > input:first-of-type, .fl-grupo > input[type=file] { grid-column: 1 / -1; } .fl-criterio { grid-template-columns: 1fr auto; } .fl-crit-barra { grid-column: 1 / -1; order: 3; }
    .fl-doc { grid-template-columns: auto 1fr; } .fl-doc-acc { grid-column: 1 / -1; flex-direction: row; justify-content: flex-start; }
  }
  .ult-grupo { border: 1px solid var(--border); border-radius: 10px; margin-bottom: 10px; background: var(--surface); overflow: hidden; }
  .ult-cab { width: 100%; display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; align-items: center; padding: 10px 14px; background: none; border: none; cursor: pointer; text-align: left; font: inherit; color: var(--text); }
  .ult-cab:hover { background: var(--surface2, rgba(0,0,0,.03)); }
  .ult-input { width: 100%; font: inherit; font-size: 13px; padding: 4px 6px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--text); }
  .ult-input:hover { border-color: var(--border); }
  .ult-input:focus { border-color: var(--accent); background: var(--bg); outline: none; }
  .ult-precio { text-align: right; font-weight: 600; max-width: 110px; }
  .search-clear { position: absolute; right: 6px; top: 50%; transform: translateY(-50%); border: none; background: var(--border); color: var(--text2); width: 22px; height: 22px; border-radius: 50%; cursor: pointer; font-size: 11px; line-height: 22px; padding: 0; }
  .search-clear:hover { background: var(--danger); color: #fff; }
  .search-wrap .search-input { padding-right: 34px; }
  .lic-descartada { opacity: .5; background: transparent; border-style: dashed; filter: grayscale(.6); }
  .lic-descartada:hover { opacity: .85; filter: none; }
  .lic-descartada .hist-nombre { text-decoration: line-through; text-decoration-color: var(--text3); }
  .lic-sep-descartadas { margin: 18px 0 6px; padding-top: 10px; border-top: 2px dashed var(--border); font-family: var(--mono); font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--text3); }
  .fl-acciones-docs { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
  .fl-plantilla { margin-top: 4px; font-size: 12px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .fl-revision { margin-top: 4px; font-size: 12px; padding: 4px 8px; border-radius: 6px; line-height: 1.35; }
  .fl-revision.ok { background: rgba(47,158,140,.12); color: var(--success); }
  .fl-revision.firmar { background: rgba(214,158,46,.15); color: #8a6100; }
  .fl-revision.revisar { background: rgba(214,69,65,.12); color: var(--danger); }
  .boton-menu { position: relative; display: inline-flex; }
  .boton-menu .menu-fondo { position: fixed; inset: 0; z-index: 300; }
  .boton-menu-pop { position: absolute; left: 0; top: calc(100% + 6px); z-index: 301; min-width: 240px; background: var(--surface); border: 1px solid var(--border2); border-radius: 10px; box-shadow: 0 8px 24px rgba(0,0,0,.16); padding: 6px; display: flex; flex-direction: column; }
  .boton-menu-pop.arriba { top: auto; bottom: calc(100% + 6px); }
  .boton-menu-pop button { text-align: left; background: none; border: none; padding: 10px 12px; border-radius: 6px; cursor: pointer; font: inherit; font-size: 13px; color: var(--text); white-space: nowrap; }
  .boton-menu-pop button:hover { background: var(--surface2, rgba(0,0,0,.05)); }
`;

// Raíz: decide entre pantalla de login y el sistema
export default function Root() {
  const [usuario, setUsuario] = useState(null);
  const [verificando, setVerificando] = useState(() => !!getToken());
  const [aviso, setAviso] = useState("");
  const [reintentando, setReintentando] = useState(false);

  // Al cargar, si hay token guardado, se valida contra el backend
  useEffect(() => {
    if (!getToken()) return undefined;
    // Si el servidor se está reiniciando (recién publicado) o no hay red, se reintenta: la sesión NO se cierra.
    // Solo un 401 (sesión vencida o contraseña cambiada) vuelve al login.
    let vivo = true; let espera = null;
    const tokenInicial = getToken();
    const probar = () => api("/auth/me")
      .then((u) => { if (vivo) { setUsuario(u); setVerificando(false); } })
      .catch((e) => {
        if (!vivo) return;
        // Solo se borra si sigue siendo el mismo token: si ya entró con otro mientras esto respondía, no se toca
        if (e.status === 401) { if (getToken() === tokenInicial) setToken(null); setVerificando(false); return; }
        setReintentando(true); espera = setTimeout(probar, 4000);
      });
    probar();
    return () => { vivo = false; clearTimeout(espera); };
  }, []);

  // Sin uso por 3 horas (en ninguna pestaña) la sesión se cierra sola
  useEffect(() => {
    if (!usuario) return undefined;
    const revisar = () => {
      if (!getToken()) { setUsuario(null); return; } // otra pestaña cerró la sesión
      const u = ultimaActividad();
      if (!u) { marcarActividad(); return; } // primera vez con esta versión: se empieza a contar desde ahora
      if (Date.now() - u > LIMITE_INACTIVO) { setToken(null); setUsuario(null); setAviso("Se cerró la sesión por 3 horas sin uso. Vuelve a entrar."); }
    };
    const alCambiar = (e) => { if (e.key === "kennot_token" && !e.newValue) revisar(); };
    window.addEventListener("storage", alCambiar);
    const id = setInterval(revisar, 60e3);
    document.addEventListener("visibilitychange", revisar);
    window.addEventListener("focus", revisar);
    revisar();
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", revisar); window.removeEventListener("focus", revisar); window.removeEventListener("storage", alCambiar); };
  }, [usuario]);

  // Cualquier 401 (token vencido, contraseña cambiada, usuario desactivado) vuelve al login
  useEffect(() => {
    const salir = (e) => { setToken(null); setUsuario(null); setAviso(e.detail || "Tu sesión expiró"); };
    window.addEventListener("sesion-expirada", salir);
    return () => window.removeEventListener("sesion-expirada", salir);
  }, []);

  const cerrarSesion = () => { setToken(null); setUsuario(null); setAviso(""); };

  return (
    <>
      <style>{styles}</style>
      <AvisosSistema />
      <VisorGlobal />
      {verificando ? (
        <div className="login-wrap"><span className="spinner"></span>{reintentando && <div className="mini" style={{ marginTop: 10 }}>Conectando con el servidor (puede estar actualizándose)… tu sesión sigue abierta.</div>}</div>
      ) : usuario ? (
        <App key={usuario.id} usuario={usuario} onLogout={cerrarSesion} />
      ) : (
        <Login aviso={aviso} onEntrar={(u) => { setAviso(""); setUsuario(u); }} />
      )}
    </>
  );
}


const BORRADOR_VACIO = { cliente_id: "", tipo_precio: "convenio", nombre_cotizacion: "", validez_dias: 30, notas: "", id_solicitud: "", plazo_entrega: "", cliente_nombre_doc: "", items: [] };

// Departamentos (Estructura del sistema, 4-nov-2026). Cada uno con sus secciones; cada persona ve solo el suyo y gerencia todo.
const DEPTOS = [
  { id: "comercial", nombre: "Comercial", area: "Área Comercial", roles: ["comercial", "usuario"], secciones: [
    ["inicio", "Inicio"], ["licitaciones", "Merc. Público"], ["cotizaciones", "Cotizaciones"], ["ventas", "Ventas"], ["bandeja", "📥 Documentos"], ["clientes", "Clientes"], ["catalogo", "Catálogo"]] },
  { id: "operativo", nombre: "Operativo", area: "Área Operativa", roles: ["operativo"], secciones: [
    ["inicio", "Inicio"], ["ventas", "Ventas"], ["compras", "Compras"], ["inventario", "📦 Inventario"], ["bandeja", "📥 Documentos"], ["proveedores", "Proveedores"], ["catalogo", "Catálogo"]] },
  { id: "finanzas", nombre: "Finanzas y Control", area: "Área Finanzas y Control", roles: [], secciones: [
    ["inicio", "Resumen"], ["produccion", "Producción"], ["cobranza", "Ventas y cobranza"], ["por-pagar", "Por pagar"], ["iva", "IVA"], ["ventas", "Ventas y cobros", "oculta"], ["gastos", "Gastos"], ["reportes", "Reportes"]] },
];
const ROL_TEXTO = { admin: "administrador", gerencia: "gerencia", comercial: "comercial", operativo: "operativo", usuario: "usuario" };

function App({ usuario: usuarioInicial, onLogout }) {
  const [usuario, setUsuario] = useState(usuarioInicial);
  const esGerencia = ["admin", "gerencia"].includes(usuario.rol);
  setRolSesion(usuario.rol);
  const esAdmin = esGerencia; // "ve todo": márgenes, utilidades, configuración
  const veCostos = esGerencia || ["comercial", "operativo"].includes(usuario.rol);
  const puedeOperar = esGerencia || usuario.rol === "operativo";
  const puedeVender = esGerencia || ["comercial", "usuario"].includes(usuario.rol);
  const deptos = DEPTOS.filter((d) => esGerencia || d.roles.includes(usuario.rol));
  const [depto, setDepto] = useState(() => {
    try { const g = localStorage.getItem("depto"); if (deptos.some((d) => d.id === g)) return g; } catch { /* */ }
    return deptos[0]?.id || "comercial";
  });
  const elegirDepto = (id) => { setDepto(id); setView("inicio"); try { localStorage.setItem("depto", id); } catch { /* */ } };
  const dep = deptos.find((d) => d.id === depto) || deptos[0];
  const [menuUsuario, setMenuUsuario] = useState(false);
  const [menuMas, setMenuMas] = useState(false);
  const [cambiarPass, setCambiarPass] = useState(false);
  const [view, setView] = useState("inicio");
  const [volverA, setVolverA] = useState(null); // { depto, view } de donde se vino a abrir una venta o compra
  const [notif, setNotif] = useState(null);
  const [clientes, setClientes] = useState([]);
  const [loadingClientes, setLoadingClientes] = useState(false);
  const [proveedores, setProveedores] = useState([]);
  const [loadingProveedores, setLoadingProveedores] = useState(false);
  const [borrador, setBorrador] = useState(BORRADOR_VACIO); // cotización en armado
  const [ventaAbrir, setVentaAbrir] = useState(null);
  const [filtroVentas, setFiltroVentas] = useState(null);
  const [licAbrir, setLicAbrir] = useState(null); // proceso de Mercado Público a abrir directo (desde Inicio)
  const [ordenAbrir, setOrdenAbrir] = useState(null);
  // Bandeja de documentos: cuántos hay por procesar y archivos compartidos desde otra app del celular
  const [porProcesar, setPorProcesar] = useState(0);
  const [compartidos, setCompartidos] = useState(null);
  useEffect(() => { api("/bandeja/resumen").then((r) => setPorProcesar(r.por_procesar || 0)).catch(() => {}); }, [view]);
  useEffect(() => {
    if (!/[?&]compartido=1/.test(window.location.search) || !("caches" in window)) return;
    (async () => {
      try {
        const cache = await caches.open("compartidos");
        const claves = await cache.keys();
        const files = [];
        for (const req of claves) {
          const r = await cache.match(req);
          const nombre = decodeURIComponent(r.headers.get("X-Nombre") || "documento");
          files.push(new File([await r.blob()], nombre, { type: r.headers.get("Content-Type") || "application/octet-stream" }));
          await cache.delete(req);
        }
        if (files.length) {
          setCompartidos(files);
          const d = deptos.find((x) => x.secciones.some(([sid]) => sid === "bandeja"));
          if (d) setDepto(d.id);
          setView("bandeja");
        }
      } catch { /* sin archivos */ }
      window.history.replaceState(null, "", window.location.pathname);
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const showNotif = useCallback((msg, type = "success") => {
    setNotif({ msg, type });
    setTimeout(() => setNotif(null), type === "danger" ? 4500 : 2800);
  }, []);

  const fetchClientes = useCallback(async () => {
    setLoadingClientes(true);
    try { setClientes(await api("/clientes")); }
    catch { showNotif("Error al cargar clientes", "danger"); }
    finally { setLoadingClientes(false); }
  }, [showNotif]);
  const fetchProveedores = useCallback(async () => {
    setLoadingProveedores(true);
    try { setProveedores(await api("/proveedores")); }
    catch { showNotif("Error al cargar proveedores", "danger"); }
    finally { setLoadingProveedores(false); }
  }, [showNotif]);
  useEffect(() => { fetchClientes(); fetchProveedores(); }, [fetchClientes, fetchProveedores]);

  // Agregar al cotizador desde el catálogo
  const enCotizacion = (id) => borrador.items.some((i) => i.producto_id === id);
  const cotizarProducto = (p) => {
    if (enCotizacion(p.id)) { showNotif("Ya está en la cotización"); return; }
    const cliente = clientes.find((c) => String(c.id) === String(borrador.cliente_id));
    const tipo = borrador.tipo_precio || cliente?.tipo || "convenio";
    setBorrador((b) => ({ ...b, items: [...b.items, lineaDesdeProducto(p, tipo)] }));
    showNotif("✓ Agregado a la cotización");
  };

  const [filtroCot, setFiltroCot] = useState("");
  const [abrirCot, setAbrirCot] = useState(null);
  useEffect(() => { if (view !== "cotizaciones") setAbrirCot(null); }, [view]); // solo abre una vez el detalle pedido desde Merc. Público
  const [buscarCot, setBuscarCot] = useState(""); // abrir Cotizaciones ya buscando (desde Merc. Público: "Ver cotización")
  // Ir a una sección (desde tareas o enlaces): en el departamento actual si la tiene; si no, en el primero que la tenga
  const irA = (vista, id) => {
    let v = vista;
    if (vista === "cotizaciones-seguir") { setFiltroCot("enviadas"); v = "cotizaciones"; }
    else if (vista === "cotizaciones-buscar") { setFiltroCot("enviadas"); setBuscarCot(String(id || "")); v = "cotizaciones"; }
    else if (vista === "cotizaciones") setFiltroCot(["borrador", "espera_proveedor", "enviadas"].includes(id) ? id : "borrador");
    if (vista === "dashboard") v = "inicio";
    // Facturación y Despachos ahora son filtros de Ventas
    if (vista === "facturacion") { v = "ventas"; setFiltroVentas("por_facturar"); }
    else if (vista === "despachos") { v = "ventas"; setFiltroVentas("listas"); }
    else if (vista === "ventas") setFiltroVentas("todas");
    if (vista === "licitaciones" || vista === "cotizar") v = vista;
    const base = v === "cotizar" ? "cotizaciones" : v;
    if (!dep.secciones.some(([s]) => s === base)) {
      const otro = deptos.find((d) => d.secciones.some(([s]) => s === base));
      if (otro) { setDepto(otro.id); try { localStorage.setItem("depto", otro.id); } catch { /* */ } }
    }
    // Al abrir una venta o compra desde otra pantalla, al cerrarla se vuelve a donde estaba
    if ((v === "ventas" || v === "compras") && id) setVolverA({ depto: dep.id, view });
    if (v === "ventas" && id) setVentaAbrir(id);
    if (v === "licitaciones" && id) setLicAbrir(id);
    if (v === "compras" && id) setOrdenAbrir(id);
    setView(v);
  };
  const volver = () => {
    const x = volverA; setVolverA(null);
    if (!x) return;
    if (x.depto !== dep.id) { setDepto(x.depto); try { localStorage.setItem("depto", x.depto); } catch { /* */ } }
    setView(x.view);
  };
  const verVenta = (id) => irA("ventas", id);
  const verOrden = (id) => irA("compras", id);

  const seccionActiva = view === "cotizar" ? "cotizaciones" : view;

  // En el celular las tablas se ven como tarjetas: cada celda lleva el nombre de su columna
  useEffect(() => {
    let pend = false;
    const etiquetar = () => {
      pend = false;
      document.querySelectorAll("table.table:not(.tabla-documento):not(.no-tarjetas)").forEach((t) => {
        const ths = t.tHead?.rows?.[0]?.cells;
        if (!ths) return;
        const nombres = [];
        for (const th of ths) for (let k = 0; k < (th.colSpan || 1); k++) nombres.push(((th.firstChild && th.firstChild.nodeType === 3 ? th.firstChild.textContent : th.innerText) || "").trim());
        for (const tb of t.tBodies) for (const tr of tb.rows) {
          let c = 0;
          for (const td of tr.cells) {
            const n = td.colSpan > 1 ? "" : nombres[c] || "";
            if (td.getAttribute("data-label") !== n) td.setAttribute("data-label", n);
            // Celdas vacías ("—") no se muestran en la tarjeta del celular
            const vacio = !td.querySelector("input,select,button,a,textarea,img,svg") && /^[\s—-]*$/.test(td.textContent || "") ? "1" : "0";
            if (td.getAttribute("data-vacio") !== vacio) td.setAttribute("data-vacio", vacio);
            c += td.colSpan || 1;
          }
        }
      });
    };
    const obs = new MutationObserver(() => { if (!pend) { pend = true; requestAnimationFrame(etiquetar); } });
    obs.observe(document.body, { childList: true, subtree: true });
    etiquetar();
    return () => obs.disconnect();
  }, []);

  // Ventanas minimizadas: su sección queda abierta (oculta) para no perder lo que tenían; se vuelve con la barra de abajo
  setSeccionDock({ depto: dep.id, view });
  const minimizados = useDock();
  const vivas = [...new Map(minimizados.filter((m) => m.seccion && m.seccion.view !== "inicio" && !(m.seccion.depto === dep.id && m.seccion.view === view))
    .map((m) => [`${m.seccion.depto}|${m.seccion.view}`, m.seccion])).values()];
  const restaurar = (m) => {
    if (m.seccion) { if (m.seccion.depto !== dep.id) { setDepto(m.seccion.depto); try { localStorage.setItem("depto", m.seccion.depto); } catch { /* */ } } setView(m.seccion.view); }
    m.restaurar();
  };
  // eslint-disable-next-line no-unused-vars
  const renderSeccion = (v, d) => (
    <>
          {v === "inicio" && d.id === "comercial" && <InicioDepto depto="comercial" notify={showNotif} irA={irA} />}
          {v === "inicio" && d.id === "operativo" && <InicioDepto depto="operativo" notify={showNotif} irA={irA} />}
          {v === "inicio" && d.id === "finanzas" && <Dashboard notify={showNotif} irA={irA} esAdmin={esAdmin} depto="finanzas" />}
          {v === "catalogo" && (
            <Catalogo esAdmin={veCostos} esGerencia={esGerencia} notify={showNotif} enCotizacion={enCotizacion} onCotizar={puedeVender ? cotizarProducto : null} proveedores={proveedores} />
          )}
          {(v === "cotizar" || v === "cotizaciones") && (
            <div className="chips subpestanas">
              {puedeVender && <button className={`chip ${v === "cotizar" ? "activo" : ""}`} onClick={() => setView("cotizar")}>{borrador.id ? `✎ Editando N°${borrador.numero}` : borrador.items.length > 0 ? `✎ Cotización en preparación (${borrador.items.length})` : "＋ Nueva cotización"}</button>}
              {[["borrador", "En ejecución"], ["espera_proveedor", "Esperando proveedor"], ["enviadas", "Enviadas"]].map(([t, txt]) => (
                <button key={t} className={`chip ${v === "cotizaciones" && (filtroCot || "enviadas") === t ? "activo" : ""}`} onClick={() => { setFiltroCot(t); setView("cotizaciones"); }}>{txt}</button>
              ))}
            </div>
          )}
          {v === "cotizar" && (
            <Cotizador borrador={borrador} setBorrador={setBorrador} clientes={clientes} esAdmin={veCostos} notify={showNotif}
              irAClientes={() => setView("clientes")} onGuardada={(cot) => { setFiltroCot(cot?.estado === "cotizacion" ? "enviadas" : cot?.estado || "borrador"); setView("cotizaciones"); }} />
          )}
          {v === "cotizaciones" && (
            <Cotizaciones key={`${filtroCot || "enviadas"}:${buscarCot}:${abrirCot || ""}`} tab={filtroCot || "enviadas"} buscarInicial={buscarCot} abrirId={abrirCot} onBuscado={() => setBuscarCot("")} esAdmin={veCostos} esGerencia={esGerencia} notify={showNotif} verVenta={verVenta}
              onEditar={(b) => { setBorrador(b); setView("cotizar"); }}
              onVenta={(v) => verVenta(v.id)} />
          )}
          {v === "licitaciones" && (
            <Licitaciones abrirCodigo={licAbrir} onAbierta={() => setLicAbrir(null)} esAdmin={puedeVender} notify={showNotif} clientes={clientes} recargarClientes={fetchClientes}
              onCotizar={(b) => { setBorrador(b); setView("cotizar"); }}
              onVerCotizacion={(c) => { setFiltroCot(c.estado === "borrador" ? "borrador" : c.estado === "espera_proveedor" ? "espera_proveedor" : "enviadas"); setBuscarCot(c.sol || String(c.numero)); setAbrirCot(c.id); setView("cotizaciones"); }} />
          )}
          {d.id === "finanzas" && esGerencia && (v === "cobranza" || v === "ventas") && (
            <div className="chips subpestanas">
              <button className={`chip ${v === "ventas" ? "activo" : ""}`} onClick={() => setView("ventas")}>Todas las ventas y cobros</button>
              <button className={`chip ${v === "cobranza" ? "activo" : ""}`} onClick={() => setView("cobranza")}>Cobranza (por cobrar)</button>
            </div>
          )}
          {v === "ventas" && (
            <Ventas key={d.id} modo={d.id} notify={showNotif} esAdmin={esGerencia} puedeOperar={puedeOperar} puedeVender={puedeVender} clientes={clientes}
              abrirVentaId={ventaAbrir} onAbierta={() => setVentaAbrir(null)} irACompra={verOrden} filtroInicial={filtroVentas} irA={irA} onVolver={volverA ? volver : undefined} />
          )}
          {v === "clientes" && <Clientes esAdmin={esGerencia} clientes={clientes} loading={loadingClientes} recargar={fetchClientes} notify={showNotif} />}
          {v === "compras" && (
            <Compras notify={showNotif} esAdmin={esGerencia} puedeOperar={puedeOperar} proveedores={proveedores} onPreciosCambio={invalidarProductos}
              abrirOrdenId={ordenAbrir} onAbierta={() => setOrdenAbrir(null)} onVolver={volverA ? volver : undefined} />
          )}
          {v === "bandeja" && <Bandeja notify={showNotif} puedeOperar={puedeOperar} esGerencia={esGerencia} proveedores={proveedores} compartidos={compartidos} onCompartidosUsados={() => setCompartidos(null)} />}
          {v === "inventario" && <Inventario notify={showNotif} esGerencia={esGerencia} />}
          {v === "proveedores" && (
            <Proveedores esAdmin={esGerencia} proveedores={proveedores} loading={loadingProveedores} recargar={fetchProveedores} notify={showNotif} />
          )}
          {v === "produccion" && esGerencia && <Produccion notify={showNotif} irA={irA} />}
          {v === "por-pagar" && esGerencia && <PorPagar notify={showNotif} />}
          {v === "iva" && esGerencia && <Iva notify={showNotif} irA={irA} />}
          {v === "libro" && esGerencia && <LibroDocumentos notify={showNotif} verVenta={verVenta} />}
          {v === "cobranza" && esGerencia && <Cobranza notify={showNotif} verVenta={(id) => { setVentaAbrir(id); setView("ventas"); }} irA={irA} />}
          {v === "gastos" && esGerencia && <Gastos notify={showNotif} />}
          {v === "reportes" && esGerencia && <Reportes notify={showNotif} />}
          {v === "config" && esGerencia && <Config notify={showNotif} />}
          {v === "usuarios" && esGerencia && <Usuarios notify={showNotif} yo={usuario} />}
    </>
  );

  return (
    <>
      <div className="app">
        <header className="header">
          <div className="header-brand marca" title="Sistema SyncroGes-Control de KenTacs — Comercialización, control y gestión automatizada"><span>▣</span>Sistema SyncroGes-Control<span className="marca-de">de KenTacs</span></div>
          <nav className="header-nav deptos-nav">
            {deptos.map((d, k) => (
              <button key={d.id} className={`depto-btn ${d.id === dep.id ? "active" : ""}`} onClick={() => elegirDepto(d.id)}>
                <span className="depto-num">{DEPTOS.indexOf(d) + 1}</span>{d.area || d.nombre}<span className="depto-corto">{d.nombre.split(" ")[0]}</span>
              </button>
            ))}
          </nav>
          <div className="user-menu">
            <button className="user-btn" onClick={() => setMenuUsuario((m) => !m)}>
              <span className="user-avatar">{usuario.nombre.trim().charAt(0).toUpperCase()}</span>
              <span className="user-nombre">{usuario.nombre.split(" ")[0]}</span>
              <span className={`rol-badge rol-${usuario.rol}`}>{ROL_TEXTO[usuario.rol] || usuario.rol}</span>
            </button>
            {menuUsuario && (
              <>
                <div className="menu-fondo" onClick={() => setMenuUsuario(false)} />
                <div className="menu-pop">
                  <div className="menu-info">
                    <strong>{usuario.nombre}</strong>
                    <span className="mini">{usuario.email}</span>
                  </div>
                  {esGerencia && <button onClick={() => { setMenuUsuario(false); setView("config"); }}>Configuración</button>}
                  {esGerencia && <button onClick={() => { setMenuUsuario(false); setView("usuarios"); }}>Usuarios</button>}
                  <button onClick={() => { setMenuUsuario(false); setCambiarPass(true); }}>Cambiar contraseña</button>
                  <button className="peligro" onClick={onLogout}>Cerrar sesión</button>
                </div>
              </>
            )}
          </div>
        </header>
        <nav className="secciones-nav">
          {dep.secciones.filter(([, , oculta]) => !oculta).map(([sid, texto]) => (
            <button key={sid} className={`nav-btn ${seccionActiva === sid || (sid === "cobranza" && seccionActiva === "ventas" && dep.id === "finanzas") ? "active" : ""}`} onClick={() => { if (sid === "cotizaciones") { setFiltroCot("enviadas"); setView("cotizaciones"); return; } if (sid === "cobranza" && dep.id === "finanzas") { setFiltroVentas("todas"); setView("ventas"); return; } setView(sid); }}>
              {texto}{sid === "cotizaciones" && borrador.items.length > 0 && <span className="badge" title="Productos en la cotización que estás armando">{borrador.items.length}</span>}
              {sid === "bandeja" && porProcesar > 0 && <span className="badge" title="Documentos por procesar">{porProcesar}</span>}
            </button>
          ))}
          {(view === "config" || view === "usuarios") && <span className="nav-btn active">{view === "config" ? "Configuración" : "Usuarios"}</span>}
        </nav>

        <main className="main">
          {[{ depto: dep.id, view }, ...vivas].map((sec) => {
            const actual = sec.depto === dep.id && sec.view === view;
            return <div key={`${sec.depto}|${sec.view}`} style={actual ? undefined : { display: "none" }}>{renderSeccion(sec.view, deptos.find((x) => x.id === sec.depto) || dep)}</div>;
          })}
        </main>
      </div>

      {cambiarPass && <CambiarPassword notify={showNotif} onClose={() => setCambiarPass(false)} />}
      {usuario.debe_cambiar_clave && (
        <CambiarPassword obligatorio notify={showNotif} onClose={() => setUsuario((u) => ({ ...u, debe_cambiar_clave: false }))} onSalir={onLogout} />
      )}
      {notif && <div className={`notif ${notif.type}`}>{notif.msg}</div>}
      <Avisos />
      {minimizados.length > 0 && (
        <div className="dock-minimizadas" role="region" aria-label="Ventanas minimizadas">
          {minimizados.map((m) => <button key={m.id} className="dock-item" title="Volver a esta ventana" onClick={() => restaurar(m)}><span className="dock-tit">▢ {m.titulo}</span><span className="dock-volver">abrir</span></button>)}
        </div>
      )}
    </>
  );
}

/* global __VERSION__ */
// Avisos del sistema: "Conectando con el servidor…" cuando tarda, y "Hay una versión nueva · Actualizar" al publicar cambios
function AvisosSistema() {
  const [lento, setLento] = useState(false);
  const [nueva, setNueva] = useState(false);
  useEffect(() => {
    const f = (e) => setLento(!!e.detail);
    window.addEventListener("conexion-lenta", f);
    return () => window.removeEventListener("conexion-lenta", f);
  }, []);
  // El servidor (Render) se duerme tras ~15 min sin uso y tarda en despertar: mientras el sistema esté abierto
  // se le da un toque cada 10 min para que siga despierto
  useEffect(() => {
    if (!import.meta.env.PROD) return undefined;
    const id = setInterval(() => { fetch(`${API_URL}/`, { cache: "no-store" }).catch(() => {}); }, 10 * 60e3);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (!import.meta.env.PROD) return undefined;
    const revisar = () => fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" }).then((r) => r.json())
      .then((j) => { if (j?.version && j.version !== __VERSION__) setNueva(true); }).catch(() => {});
    const id = setInterval(revisar, 3 * 60e3);
    const alVolver = () => { if (document.visibilityState === "visible") revisar(); };
    document.addEventListener("visibilitychange", alVolver);
    revisar();
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", alVolver); };
  }, []);
  if (!lento && !nueva) return null;
  return <div className="aviso-sistema">
    {nueva && <span>Hay una versión nueva del sistema <button className="btn btn-primary btn-sm" onClick={() => window.location.reload()}>Actualizar</button></span>}
    {lento && !nueva && <span><span className="spinner"></span> Conectando con el servidor…</span>}
  </div>;
}
