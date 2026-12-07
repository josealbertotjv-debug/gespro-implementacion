/* =====================================================================
   GesPro Pulse · Telemetría en Tiempo Real de Demos Comerciales
   ---------------------------------------------------------------------
   Auto-descubre los sitios demo desplegados en Nginx (/etc/nginx/sites-enabled/erp-*)
   y analiza en sólo lectura sus registros de acceso (/var/log/nginx/erp-*-access.log*
   incluyendo rotados .1 y .gz, sobreviviendo a los refrescos nocturnos de BD).

   Filtra bots de Internet (404/.env/scanners) y llamadas pasivas de refresco
   de insignias para medir exclusivamente uso real de prospectos:
     · si el demo fue usado o nunca revisado;
     · cuándo fue la última vez que lo revisaron (fecha/hora exacta y relativa);
     · cuántos ingresos/sesiones reales tuvo y si hay actividad en la última hora;
     · qué módulos exploraron (lecturas GET) y cuáles probaron activamente (escrituras).

   Cero dependencias externas · Sólo lectura · Nunca expone IPs de visitantes.
   ===================================================================== */

import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

export const CATALOGO_DEMOS = {
  demo: {
    nombre: 'Demostración Pública',
    cliente: 'Visitantes Web / Prospectos',
    tipo: 'Sandbox público',
    sector: 'Multisectorial',
    orden: 5,
  },
  metax: {
    nombre: 'Demo METAX',
    cliente: 'METAX (Demo Insignia)',
    tipo: 'Demo dedicado',
    sector: 'Distribución Industrial',
    orden: 1,
  },
  servolab: {
    nombre: 'Demo Servolab, C.A.',
    cliente: 'Servolab, C.A.',
    tipo: 'Demo dedicado',
    sector: 'Laboratorio y Equipos Médicos',
    orden: 2,
  },
  rmca: {
    nombre: 'Demo Richard Meyer, C.A. (RMCA)',
    cliente: 'Richard Meyer, C.A. (RMCA)',
    tipo: 'Demo dedicado',
    sector: 'Importación y Distribución',
    orden: 3,
  },
  despachos: {
    nombre: 'Demo Despachos Médicos',
    cliente: 'Despachos Médicos',
    tipo: 'Demo dedicado',
    sector: 'Sector Salud e Insumos',
    orden: 4,
  },
};

export const CATALOGO_MODULOS_DEMO = [
  { id: 'dashboard', nombre: 'Panel Ejecutivo', icono: '📊' },
  { id: 'cxc', nombre: 'Ventas y CxC', icono: '🧾' },
  { id: 'pedidos', nombre: 'Cotizaciones y Pedidos', icono: '📝' },
  { id: 'crm', nombre: 'CRM y Vendedores', icono: '🎯' },
  { id: 'pos', nombre: 'Punto de Venta (POS)', icono: '🛒' },
  { id: 'cxp', nombre: 'Compras y CxP', icono: '📥' },
  { id: 'inventario', nombre: 'Inventario y Despachos', icono: '📦' },
  { id: 'bancos', nombre: 'Bancos y Tesorería', icono: '🏦' },
  { id: 'contabilidad', nombre: 'Contabilidad', icono: '📚' },
  { id: 'reportes', nombre: 'Reportes e IA', icono: '🤖' },
  { id: 'costos', nombre: 'Costos e Importaciones', icono: '🚢' },
  { id: 'rrhh', nombre: 'RRHH y Nómina', icono: '👥' },
  { id: 'manufactura', nombre: 'Manufactura', icono: '🏭' },
  { id: 'comprobantes', nombre: 'Comprobantes QR / Portal', icono: '📲' },
  { id: 'proyectos', nombre: 'Proyectos y SSL', icono: '📐' },
  { id: 'config', nombre: 'Configuración / GP Mensajes', icono: '⚙️' },
];

const MODULO_POR_SEGMENTO = {
  dashboard: 'dashboard',
  cxc: 'cxc',
  cobros: 'cxc',
  'retenciones-recibidas': 'cxc',
  terceros: 'cxc',
  pedidos: 'pedidos',
  descuentos: 'pedidos',
  cotizaciones: 'pedidos',
  crm: 'crm',
  campo: 'crm',
  arm: 'crm',
  marketing: 'crm',
  comisiones: 'crm',
  pos: 'pos',
  cxp: 'cxp',
  pagos: 'cxp',
  ordenes: 'cxp',
  inventario: 'inventario',
  envios: 'inventario',
  bancos: 'bancos',
  tesoreria: 'bancos',
  reintegros: 'bancos',
  contabilidad: 'contabilidad',
  reportes: 'reportes',
  asistente: 'reportes',
  ayuda: 'reportes',
  costeo: 'costos',
  importaciones: 'costos',
  rrhh: 'rrhh',
  manufactura: 'manufactura',
  comprobantes: 'comprobantes',
  portal: 'comprobantes',
  tienda: 'comprobantes',
  cupones: 'comprobantes',
  proyectos: 'proyectos',
  'seguridad-laboral': 'proyectos',
  mensajes: 'config',
  seniat: 'config',
  config: 'config',
  empresas: 'config',
  soporte: 'config',
};

/* Peticiones pasivas/de arranque que hace el navegador automáticamente en cada carga de pantalla */
const RUTA_PASIVA_RE = /^\/api\/(estado|sesion|logout|demo|empresa\/logo|comprobantes\/resumen|inventario\/alertas|ordenes\/resumen|pedidos\/resumen|avisos|crm\/conteo|config\/webhooks\/resumen|mensajes\/erp\/resumen|config\/secciones|config\/bcv|config\/tasa|config\/tasa-entre|config\/monedas|config\/impuestos|config\/roles|config\/paises|config\/empresa|seguridad|seniat\/estado|ayuda)(\/|$)/;

const BOT_UA_RE = /(bot|crawler|spider|zgrab|censys|masscan|nuclei|python-requests|go-http-client|curl\/|wget\/|uptimerobot|pingdom|headless|ahrefs|semrush|mj12bot|bytespider)/i;

const MESES_EN = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

const OFFSET_VE_MS = -4 * 60 * 60_000;

function formatearFechaHoraVE(ms) {
  const iso = new Date(ms + OFFSET_VE_MS).toISOString();
  return {
    dia: iso.slice(0, 10),
    hora: iso.slice(11, 16),
    fechaHora: `${iso.slice(0, 10)} ${iso.slice(11, 16)}`,
  };
}

const LINEA_NGINX_RE = /^(\S+) \S+ \S+ \[(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-]\d{4})\] "([A-Z]+) ([^" ]+) [^"]+" (\d{3}) \d+(?: "[^"]*" "([^"]*)")?/;

function capitalizarSlug(slug) {
  return String(slug || '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((p) => (p.length <= 4 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1)))
    .join(' ');
}

export function parsearLineaNginx(linea) {
  const m = LINEA_NGINX_RE.exec(linea);
  if (!m) return null;
  const [, ip, dd, mon, yyyy, hh, mm, ss, tz, metodo, urlRaw, statusStr, ua = ''] = m;
  const mesIdx = MESES_EN[mon];
  if (mesIdx === undefined) return null;
  const sign = tz.startsWith('-') ? -1 : 1;
  const tzH = Number(tz.slice(1, 3));
  const tzM = Number(tz.slice(3, 5));
  const offsetMin = sign * (tzH * 60 + tzM);
  const utcMs = Date.UTC(Number(yyyy), mesIdx, Number(dd), Number(hh), Number(mm), Number(ss)) - offsetMin * 60_000;
  const ve = formatearFechaHoraVE(utcMs);
  return {
    ip,
    ms: utcMs,
    dia: ve.dia,
    hora: ve.hora,
    fechaHora: ve.fechaHora,
    metodo,
    ruta: urlRaw.split('?')[0],
    status: Number(statusStr),
    ua,
  };
}

export function clasificarRutaDemo(metodo, ruta) {
  if (!ruta || !ruta.startsWith('/api/')) return null;
  if (metodo === 'POST' && (ruta === '/api/login' || ruta === '/api/demo/entrar' || ruta === '/api/login/segundo-factor')) {
    return { tipo: 'login', modulo: null };
  }
  if (RUTA_PASIVA_RE.test(ruta)) return null;
  const seg = ruta.split('/')[2] || '';
  const modulo = MODULO_POR_SEGMENTO[seg];
  if (!modulo) return null;
  /* En `config`, sólo cuenta si hay escritura o si abre explícitamente pantallas de gestión */
  if (seg === 'config' && metodo === 'GET' && !/^\/api\/config\/(usuarios|agentes|auditoria|formatos|integraciones|webhooks|parametros|descuentos)/.test(ruta)) {
    return null;
  }
  return {
    tipo: metodo === 'GET' || metodo === 'HEAD' ? 'lectura' : 'escritura',
    modulo,
  };
}

export function textoRelativoDemo(ms, ahoraMs = Date.now()) {
  if (!ms) return 'Nunca revisado';
  const diffMin = Math.max(0, Math.round((ahoraMs - ms) / 60_000));
  if (diffMin < 2) return 'Hace instantes';
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `Hace ${diffH} h`;
  const diffD = Math.round(diffH / 24);
  if (diffD === 1) return 'Ayer';
  if (diffD <= 45) return `Hace ${diffD} días`;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Auto-descubre demos desde /etc/nginx/sites-enabled y /var/log/nginx */
export function descubrirDemos({ nginxDir = '/etc/nginx/sites-enabled', logDir = '/var/log/nginx' } = {}) {
  const encontrados = new Map();

  if (existsSync(nginxDir)) {
    let entries = [];
    try { entries = readdirSync(nginxDir); } catch { entries = []; }
    for (const file of entries) {
      const m = /^erp-([a-z0-9-]+)$/.exec(file);
      if (!m) continue;
      const clave = m[1];
      if (clave.startsWith('campo') || clave === 'prod' || clave === 'produccion') continue;
      let txt = '';
      try { txt = readFileSync(join(nginxDir, file), 'utf8'); } catch { continue; }
      const portMatch = /proxy_pass\s+http:\/\/127\.0\.0\.1:(\d{4})/.exec(txt);
      const puerto = portMatch ? Number(portMatch[1]) : null;
      if (puerto === 4300) continue; // producción nunca entra como demo

      const snMatch = /server_name\s+([^;]+);/.exec(txt);
      const hosts = snMatch ? snMatch[1].trim().split(/\s+/).filter((h) => h && h !== '_') : [];
      const hostPrincipal = hosts.find((h) => h.endsWith('.gespro.ai')) || hosts[0] || '';
      const logMatch = /access_log\s+(\/[^\s;]+)/.exec(txt);
      const logBase = logMatch ? logMatch[1] : join(logDir, `erp-${clave}-access.log`);

      const meta = CATALOGO_DEMOS[clave] || {
        nombre: `Demo ${capitalizarSlug(clave)}`,
        cliente: capitalizarSlug(clave),
        tipo: 'Demo dedicado',
        sector: 'Prospecto comercial',
        orden: 50,
      };
      encontrados.set(clave, {
        clave,
        nombre: meta.nombre,
        cliente: meta.cliente,
        tipo: meta.tipo,
        sector: meta.sector,
        orden: meta.orden ?? 50,
        url: hostPrincipal ? `https://${hostPrincipal}` : null,
        dominio: hostPrincipal || null,
        puerto,
        logBase,
      });
    }
  }

  /* Respaldo: si existe algún log erp-*-access.log sin sitio descubierto */
  if (existsSync(logDir)) {
    let logs = [];
    try { logs = readdirSync(logDir); } catch { logs = []; }
    for (const f of logs) {
      const m = /^erp-([a-z0-9-]+)-access\.log$/.exec(f);
      if (!m) continue;
      const clave = m[1];
      if (clave === 'campo' || clave === 'prod' || encontrados.has(clave)) continue;
      const meta = CATALOGO_DEMOS[clave] || {
        nombre: `Demo ${capitalizarSlug(clave)}`,
        cliente: capitalizarSlug(clave),
        tipo: 'Demo dedicado',
        sector: 'Prospecto comercial',
        orden: 50,
      };
      encontrados.set(clave, {
        clave,
        nombre: meta.nombre,
        cliente: meta.cliente,
        tipo: meta.tipo,
        sector: meta.sector,
        orden: meta.orden ?? 50,
        url: null,
        dominio: null,
        puerto: null,
        logBase: join(logDir, f),
      });
    }
  }

  return [...encontrados.values()].sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre, 'es'));
}

function leerArchivosLog(logBase) {
  if (!logBase) return [];
  const lastSlash = logBase.lastIndexOf('/');
  const dir = lastSlash >= 0 ? logBase.slice(0, lastSlash) : '.';
  const baseName = lastSlash >= 0 ? logBase.slice(lastSlash + 1) : logBase;
  if (!existsSync(dir)) return [];

  let files = [];
  try {
    files = readdirSync(dir)
      .filter((f) => f === baseName || f.startsWith(`${baseName}.`))
      .map((f) => join(dir, f));
  } catch {
    return [];
  }
  const lineas = [];
  for (const full of files) {
    try {
      const st = statSync(full);
      if (!st.isFile() || st.size === 0 || st.size > 25 * 1024 * 1024) continue;
      const buf = readFileSync(full);
      const txt = full.endsWith('.gz') ? gunzipSync(buf).toString('utf8') : buf.toString('utf8');
      for (const l of txt.split('\n')) if (l) lineas.push(l);
    } catch {
      /* archivo rotándose o sin permiso puntual: continuar sin romper */
    }
  }
  return lineas;
}

function redactarLecturaComercial(demo, { ahoraMs }) {
  if (!demo.usado) {
    return 'Aún no registra ingresos reales de clientes (sólo tráfico automático de Internet). Conviene confirmar si el prospecto recibió el enlace y sus credenciales de acceso.';
  }
  const horasDesde = demo.ultimaRevisionMs ? (ahoraMs - demo.ultimaRevisionMs) / 3600_000 : 9999;
  const topMods = demo.modulosUsados.slice(0, 3).map((m) => m.nombre);
  const modsTxt = topMods.length ? topMods.join(', ') : 'el panel inicial';
  if (demo.activoAhora) {
    return `¡Prospecto revisando el demo en este momento! Está explorando ${modsTxt}. Excelente ventana para seguimiento en vivo.`;
  }
  if (horasDesde <= 48) {
    return demo.pruebasEscritura > 0
      ? `Interés alto reciente (${demo.ultimaRevisionRelativa}): realizó ${demo.pruebasEscritura} prueba(s) operativa(s) en ${modsTxt}. Momento ideal para agendar reunión de cierre.`
      : `Revisó el demo recientemente (${demo.ultimaRevisionRelativa}) enfocándose en ${modsTxt}. Conviene escribirle para acompañarlo en una prueba guiada.`;
  }
  if (horasDesde <= 168) {
    return `Última revisión ${demo.ultimaRevisionRelativa.toLowerCase()} (${demo.ingresos} ingreso(s) en el período). Mostró mayor interés en ${modsTxt}.`;
  }
  return `Sin actividad desde ${demo.ultimaRevisionRelativa.toLowerCase()} (revisó ${modsTxt}). Conviene retomar contacto comercial para validar dudas o enviar propuesta.`;
}

/**
 * Núcleo puro de análisis (sin I/O de disco ni red: se prueba directo en unitarias).
 * `lineasPorDemo`: Array<{ ...metaDemo, lineas: string[], enLinea?: boolean, latenciaMs?: number }>
 */
export function analizarUsoDemos(lineasPorDemo = [], { dias = 14, ahoraMs = Date.now() } = {}) {
  const ventanaDias = Math.min(Math.max(Number(dias) || 14, 1), 30);
  const corteMs = ahoraMs - ventanaDias * 86400_000;
  const corte24hMs = ahoraMs - 86400_000;
  const corte1hMs = ahoraMs - 3600_000;

  /* Genera el esqueleto continuo de los últimos `ventanaDias` días (en hora Venezuela -04:00) */
  const offsetVE = -4 * 60 * 60_000;
  const diaVE = (ms) => new Date(ms + offsetVE).toISOString().slice(0, 10);
  const diasLista = [];
  for (let i = ventanaDias - 1; i >= 0; i--) {
    diasLista.push(diaVE(ahoraMs - i * 86400_000));
  }
  const serieGlobalMap = new Map(diasLista.map((dia) => [dia, { dia, total: 0, ingresos: 0, lecturas: 0, escrituras: 0, porDemo: {} }]));
  const modGlobalMap = new Map(CATALOGO_MODULOS_DEMO.map((m) => [m.id, { ...m, total: 0, lecturas: 0, escrituras: 0, demosSet: new Set() }]));

  const demosAnalizados = [];

  for (const d of lineasPorDemo) {
    let ingresos = 0;
    let lecturas = 0;
    let escrituras = 0;
    let acciones24h = 0;
    let acciones1h = 0;
    let ultimaRevisionMs = null;
    let ultimaRevisionTexto = null;
    let ultimaRevisionHistoricaMs = null;
    let ultimaRevisionHistoricaTexto = null;
    const visitantesSet = new Set();
    const diasActivosSet = new Set();
    const modMap = new Map();
    const diarioDemo = new Map(diasLista.map((dia) => [dia, { dia, total: 0, ingresos: 0, escrituras: 0 }]));

    for (const linea of d.lineas || []) {
      const ev = parsearLineaNginx(linea);
      if (!ev) continue;
      if (ev.status < 200 || ev.status >= 300) continue;
      if (BOT_UA_RE.test(ev.ua)) continue;

      const clasif = clasificarRutaDemo(ev.metodo, ev.ruta);
      if (!clasif) continue;

      if (!ultimaRevisionHistoricaMs || ev.ms > ultimaRevisionHistoricaMs) {
        ultimaRevisionHistoricaMs = ev.ms;
        ultimaRevisionHistoricaTexto = ev.fechaHora;
      }

      if (ev.ms < corteMs) continue;

      if (!ultimaRevisionMs || ev.ms > ultimaRevisionMs) {
        ultimaRevisionMs = ev.ms;
        ultimaRevisionTexto = ev.fechaHora;
      }

      visitantesSet.add(`${ev.ip}|${ev.dia}`);
      diasActivosSet.add(ev.dia);
      if (ev.ms >= corte24hMs) acciones24h++;
      if (ev.ms >= corte1hMs) acciones1h++;

      const sDia = serieGlobalMap.get(ev.dia);
      const dDia = diarioDemo.get(ev.dia);

      if (clasif.tipo === 'login') {
        ingresos++;
        if (sDia) {
          sDia.ingresos++;
          sDia.total++;
          sDia.porDemo[d.clave] = (sDia.porDemo[d.clave] || 0) + 1;
        }
        if (dDia) { dDia.ingresos++; dDia.total++; }
      } else {
        const esEsc = clasif.tipo === 'escritura';
        if (esEsc) escrituras++; else lecturas++;
        if (sDia) {
          sDia.total++;
          if (esEsc) sDia.escrituras++; else sDia.lecturas++;
          sDia.porDemo[d.clave] = (sDia.porDemo[d.clave] || 0) + 1;
        }
        if (dDia) {
          dDia.total++;
          if (esEsc) dDia.escrituras++;
        }

        const metaMod = CATALOGO_MODULOS_DEMO.find((x) => x.id === clasif.modulo) || { id: clasif.modulo, nombre: clasif.modulo, icono: '🔹' };
        if (!modMap.has(metaMod.id)) {
          modMap.set(metaMod.id, {
            id: metaMod.id,
            nombre: metaMod.nombre,
            icono: metaMod.icono,
            lecturas: 0,
            escrituras: 0,
            total: 0,
            ultimaVezMs: null,
            ultimaVez: null,
          });
        }
        const mm = modMap.get(metaMod.id);
        mm.total++;
        if (esEsc) mm.escrituras++; else mm.lecturas++;
        if (!mm.ultimaVezMs || ev.ms > mm.ultimaVezMs) {
          mm.ultimaVezMs = ev.ms;
          mm.ultimaVez = ev.fechaHora;
        }

        const gm = modGlobalMap.get(metaMod.id);
        if (gm) {
          gm.total++;
          if (esEsc) gm.escrituras++; else gm.lecturas++;
          gm.demosSet.add(d.clave);
        }
      }
    }

    const totalInteracciones = lecturas + escrituras;
    const usado = totalInteracciones > 0 || ingresos > 0;
    const ultMsFinal = ultimaRevisionMs || ultimaRevisionHistoricaMs;
    const ultTxtFinal = ultimaRevisionTexto || ultimaRevisionHistoricaTexto;
    const horasDesde = ultMsFinal ? (ahoraMs - ultMsFinal) / 3600_000 : null;
    const activoAhora = acciones1h > 0;

    let estadoUso = 'sin_uso';
    let estadoEtiqueta = 'Sin revisar';
    if (activoAhora) { estadoUso = 'en_vivo'; estadoEtiqueta = 'Activo ahora'; }
    else if (usado && horasDesde != null && horasDesde <= 72) { estadoUso = 'caliente'; estadoEtiqueta = 'Revisado reciente'; }
    else if (usado) { estadoUso = 'tibio'; estadoEtiqueta = 'Usado en período'; }
    else if (ultMsFinal) { estadoUso = 'frio'; estadoEtiqueta = 'Sin uso reciente'; }

    const modulosUsados = [...modMap.values()]
      .sort((a, b) => b.total - a.total || b.escrituras - a.escrituras)
      .map((m) => ({
        ...m,
        pct: totalInteracciones > 0 ? Math.round((m.total / totalInteracciones) * 1000) / 10 : 0,
        ultimaVezRelativa: textoRelativoDemo(m.ultimaVezMs, ahoraMs),
        probado: m.escrituras > 0,
      }));

    const item = {
      clave: d.clave,
      nombre: d.nombre,
      cliente: d.cliente,
      tipo: d.tipo,
      sector: d.sector,
      url: d.url || null,
      dominio: d.dominio || null,
      puerto: d.puerto || null,
      enLinea: d.enLinea !== undefined ? !!d.enLinea : true,
      latenciaMs: d.latenciaMs ?? null,
      usado,
      activoAhora,
      estadoUso,
      estadoEtiqueta,
      ingresos,
      sesionesEstimadas: Math.max(ingresos, visitantesSet.size),
      lecturas,
      pruebasEscritura: escrituras,
      totalInteracciones,
      acciones24h,
      acciones1h,
      diasActivos: diasActivosSet.size,
      ultimaRevisionMs: ultMsFinal,
      ultimaRevision: ultTxtFinal,
      ultimaRevisionRelativa: textoRelativoDemo(ultMsFinal, ahoraMs),
      modulosCount: modulosUsados.length,
      modulosUsados,
      serieDiaria: [...diarioDemo.values()],
    };
    item.lecturaComercial = redactarLecturaComercial(item, { ahoraMs });
    demosAnalizados.push(item);
  }

  /* Ordenar: activos ahora → más recientes → más interacciones → sin uso al final */
  demosAnalizados.sort((a, b) =>
    Number(b.activoAhora) - Number(a.activoAhora)
    || Number(b.usado) - Number(a.usado)
    || (b.ultimaRevisionMs || 0) - (a.ultimaRevisionMs || 0)
    || b.totalInteracciones - a.totalInteracciones);

  const modulosTop = [...modGlobalMap.values()]
    .filter((m) => m.total > 0)
    .sort((a, b) => b.total - a.total)
    .map(({ demosSet, ...m }) => ({ ...m, demosCount: demosSet.size, demos: [...demosSet] }));

  const totalDemos = demosAnalizados.length;
  const demosEnLinea = demosAnalizados.filter((d) => d.enLinea).length;
  const demosUsados = demosAnalizados.filter((d) => d.usado).length;
  const demosSinUso = totalDemos - demosUsados;
  const demosActivosAhora = demosAnalizados.filter((d) => d.activoAhora).length;
  const totalIngresos = demosAnalizados.reduce((a, d) => a + d.ingresos, 0);
  const totalInteracciones = demosAnalizados.reduce((a, d) => a + d.totalInteracciones, 0);
  const totalPruebas = demosAnalizados.reduce((a, d) => a + d.pruebasEscritura, 0);
  const ultimaRevisionGlobal = demosAnalizados.reduce((max, d) => (d.ultimaRevisionMs && (!max || d.ultimaRevisionMs > max.ultimaRevisionMs) ? d : max), null);

  return {
    generadoEn: new Date(ahoraMs).toISOString(),
    ventanaDias,
    resumen: {
      totalDemos,
      demosEnLinea,
      demosUsados,
      demosSinUso,
      demosActivosAhora,
      pctDemosUsados: totalDemos ? Math.round((demosUsados / totalDemos) * 100) : 0,
      totalIngresos,
      totalInteracciones,
      totalPruebas,
      moduloMasProbado: modulosTop[0] ? { nombre: modulosTop[0].nombre, icono: modulosTop[0].icono, total: modulosTop[0].total, demosCount: modulosTop[0].demosCount } : null,
      ultimaRevisionGlobal: ultimaRevisionGlobal
        ? { demo: ultimaRevisionGlobal.nombre, clave: ultimaRevisionGlobal.clave, fechaHora: ultimaRevisionGlobal.ultimaRevision, relativa: ultimaRevisionGlobal.ultimaRevisionRelativa }
        : null,
    },
    serieDiaria: [...serieGlobalMap.values()],
    modulosTop,
    catalogoModulos: CATALOGO_MODULOS_DEMO,
    demos: demosAnalizados,
  };
}

async function comprobarSaludDemo(puerto) {
  if (!puerto) return { enLinea: true, latenciaMs: null };
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 900);
  try {
    const r = await fetch(`http://127.0.0.1:${puerto}/api/estado`, { signal: ctrl.signal });
    return { enLinea: r.ok, latenciaMs: Math.max(1, Date.now() - t0) };
  } catch {
    return { enLinea: false, latenciaMs: null };
  } finally {
    clearTimeout(timer);
  }
}

/* Caché ligera de 10 s para soportar refresco en tiempo real sin sobrecargar el VPS */
const cache = new Map();
const CACHE_TTL_MS = 10_000;

export async function obtenerTelemetriaDemos({ dias = 14, forzar = false, nginxDir, logDir } = {}) {
  const d = Math.min(Math.max(Number(dias) || 14, 1), 30);
  const claveCache = `${d}|${nginxDir || ''}|${logDir || ''}`;
  const hit = cache.get(claveCache);
  if (!forzar && hit && Date.now() - hit.t < CACHE_TTL_MS) {
    return hit.datos;
  }

  const descubiertos = descubrirDemos({ nginxDir, logDir });
  const salud = await Promise.all(descubiertos.map((x) => comprobarSaludDemo(x.puerto)));
  const entradas = descubiertos.map((meta, i) => ({
    ...meta,
    enLinea: salud[i].enLinea,
    latenciaMs: salud[i].latenciaMs,
    lineas: leerArchivosLog(meta.logBase),
  }));

  const datos = analizarUsoDemos(entradas, { dias: d });
  cache.set(claveCache, { t: Date.now(), datos });
  return datos;
}
