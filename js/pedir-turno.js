/**
 * pedir-turno.js — Pedir turno (cliente/pedir-turno.html), devolución del 29/11.
 *
 * El cliente elige su mascota, los motivos (las vacunas y desparasitaciones, de las que su calendario
 * tiene sin dar) y un horario libre. Los horarios los calcula Pacientes con la duración de los motivos,
 * los días y el horario que configuró la veterinaria y los turnos que ya hay (DECISIONES.md, sección 1):
 * se muestran día por día, como botones, de a 7 días con «Ver más días».
 *
 * API (contrato-mascotas-turnos.md de Pacientes):
 *   GET  /api/pacientes/mascotas                              → sus mascotas
 *   GET  /api/pacientes/mascotas/{id}/calendario-sanitario    → para las vacunas
 *   GET  /api/pacientes/turnos/disponibles?desde=&dias=7&motivos=
 *   POST /api/pacientes/turnos { mascota_id, fecha, hora, motivos: [{ motivo, plan_sanitario_id? }] }
 * Todo texto de la API se inserta con el() (textContent).
 */
import { api } from './api.js';
import { exigirRol } from './auth.js';
import { el } from './ui.js';
import { MOTIVOS_TURNO } from './etiquetas.js';
import { dinero, textoPrecio } from './precio-turno.js';
import { hoyArgentina } from './rango-fechas.js';

await exigirRol('CLIENTE');

const form = document.getElementById('form-turno');
const estado = document.getElementById('estado');
const selectMascota = form.elements.mascota_id;
const $dias = document.getElementById('dias');
const $masDias = document.getElementById('mas-dias');
const $resumen = document.getElementById('resumen');
const $aviso = document.getElementById('aviso-calendario');

const MOTIVOS_DEL_CALENDARIO = { VACUNACION: 'VACUNA', DESPARASITACION: 'DESPARASITACION' };
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fechaCorta = (f) => f.split('-').reverse().join('/');
// "2026-12-03" → "Jueves 3 de diciembre"; con año para el resumen.
const diaLargo = (f, conAnio = false) => {
  const d = new Date(f + 'T12:00:00Z');
  const texto = `${DIAS[d.getUTCDay()]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}${conAnio ? ' de ' + d.getUTCFullYear() : ''}`;
  return texto.charAt(0).toUpperCase() + texto.slice(1);
};

let calendario = null;          // el de la mascota elegida (para vacunas y desparasitaciones)
let elegido = null;             // { fecha, hora, precio }
let siguiente = null;           // desde dónde pedir más días
let pedido = 0;                 // para ignorar respuestas viejas

/* ---------- Mascota ---------- */

async function cargarMascotas() {
  try {
    const { mascotas } = await api('/api/pacientes/mascotas');
    if (mascotas.length === 0) {
      estado.replaceChildren('Primero cargá a tu mascota en ', el('a', 'Mis mascotas', { href: '/cliente/mascotas.html' }), '.');
      return;
    }
    selectMascota.replaceChildren(...mascotas.map((m) => el('option', m.nombre, { value: m.id })));
    const pedida = new URLSearchParams(location.search).get('mascota');
    if (pedida && mascotas.some((m) => String(m.id) === pedida)) selectMascota.value = pedida;
    form.hidden = false;
    await cambioDeMascota();
  } catch {
    estado.textContent = 'No se pudieron cargar tus mascotas. Probá de nuevo en un momento.';
  }
}

async function cambioDeMascota() {
  calendario = null;
  document.querySelectorAll('.lista-plan').forEach((l) => l.replaceChildren());
  try {
    calendario = await api(`/api/pacientes/mascotas/${encodeURIComponent(selectMascota.value)}/calendario-sanitario`);
  } catch {
    calendario = null;
  }
  pintarCalendario();
  buscarHorarios();
}

/* ---------- Motivos y calendario ---------- */

const motivosMarcados = () => [...form.querySelectorAll('input[name="motivo"]:checked')].map((c) => c.value);
const planMarcados = (tipo) => [...document.querySelectorAll(`#campo-${tipo} input:checked`)].map((c) => Number(c.value));

// Lo que se puede dar: en el calendario sin dar, sin una dosis anterior sin dar y sin otro turno.
function sePuedeDar(item) {
  const sinDar = calendario.eventos.filter((e) => !e.fecha_aplicada);
  const evento = sinDar.find((e) => e.plan_sanitario_id === item.id);
  if (!evento || evento.turno) return null;
  const plan = new Map(calendario.plan.map((p) => [p.id, p]));
  const anterior = sinDar.some((e) => {
    const p = plan.get(e.plan_sanitario_id);
    return p && p.aplicacion === item.aplicacion && p.orden < item.orden;
  });
  return anterior ? null : evento;
}

function pintarCalendario() {
  $aviso.replaceChildren();
  const marcados = motivosMarcados();
  const nombre = selectMascota.selectedOptions[0]?.textContent ?? 'tu mascota';
  for (const [motivo, tipo] of Object.entries(MOTIVOS_DEL_CALENDARIO)) {
    const campo = document.getElementById('campo-' + tipo);
    const lista = campo.querySelector('.lista-plan');
    campo.hidden = !marcados.includes(motivo);
    if (campo.hidden) continue;

    if (!calendario || calendario.eventos.length === 0) {
      campo.hidden = true;
      $aviso.append(el('span', `La veterinaria todavía no cargó el calendario sanitario de ${nombre}: pedí una consulta general y te lo cargan.`, { class: 'campo-error' }));
      continue;
    }
    const antes = new Set(planMarcados(tipo));
    const items = calendario.plan.filter((p) => p.tipo === tipo).map((p) => [p, sePuedeDar(p)]).filter(([, e]) => e);
    if (items.length === 0) {
      lista.replaceChildren(el('p', motivo === 'VACUNACION'
        ? `${nombre} no tiene vacunas pendientes en su calendario.`
        : `${nombre} no tiene desparasitaciones pendientes en su calendario.`, { class: 'ayuda' }));
      continue;
    }
    lista.replaceChildren(...items.map(([p, evento]) => {
      const casilla = el('input', '', { type: 'checkbox', value: p.id });
      casilla.checked = antes.has(p.id) || items.length === 1;
      casilla.addEventListener('change', buscarHorarios);
      const label = el('label', '', { class: 'casilla' });
      const cuando = evento.estado === 'VENCIDO' ? `vencida el ${fechaCorta(evento.fecha_programada)}` : `le toca el ${fechaCorta(evento.fecha_programada)}`;
      label.append(casilla, ' ' + p.nombre, el('span', `(${cuando})`, { class: 'ayuda' }));
      return label;
    }));
  }
}

// Lo que se manda: una vacunación por cada vacuna marcada. null si falta elegir algo.
function motivosParaEnviar() {
  const lista = [];
  for (const motivo of motivosMarcados()) {
    const tipo = MOTIVOS_DEL_CALENDARIO[motivo];
    if (!tipo) { lista.push({ motivo }); continue; }
    const ids = planMarcados(tipo);
    if (ids.length === 0) return null;
    lista.push(...ids.map((id) => ({ motivo, plan_sanitario_id: id })));
  }
  return lista.length ? lista : null;
}

form.querySelectorAll('input[name="motivo"]').forEach((c) => c.addEventListener('change', () => { pintarCalendario(); buscarHorarios(); }));
selectMascota.addEventListener('change', cambioDeMascota);

/* ---------- Días y horarios ---------- */

function limpiarHorarios(texto = '') {
  document.getElementById('error-horarios').hidden = true;
  $dias.replaceChildren(...(texto ? [el('p', texto, { class: 'ayuda' })] : []));
  $masDias.hidden = true;
  document.getElementById('duracion').textContent = '';
  elegido = null;
  $resumen.hidden = true;
}

async function buscarHorarios() {
  const motivos = motivosParaEnviar();
  if (!motivos) {
    limpiarHorarios('Elegí para qué es el turno (y, si es una vacunación o desparasitación, cuál) para ver los horarios libres.');
    return;
  }
  limpiarHorarios('Buscando horarios libres…');
  await pedirDias(hoyArgentina(), true);
}

async function pedirDias(desde, deCero) {
  const yo = ++pedido;
  const codigos = motivosParaEnviar().map((m) => m.motivo).join(',');
  try {
    const r = await api(`/api/pacientes/turnos/disponibles?desde=${desde}&dias=7&motivos=${encodeURIComponent(codigos)}`);
    if (yo !== pedido) return;
    if (deCero) $dias.replaceChildren();
    document.getElementById('duracion').textContent = `El turno dura ${r.duracion} minutos.`;
    $dias.append(...r.dias.map(dia));
    siguiente = r.siguiente;
    $masDias.hidden = !siguiente;
    if (!$dias.querySelector('.dia-turnos')) {
      $dias.replaceChildren(el('p', siguiente ? 'No hay horarios libres en estos días.' : 'No hay horarios libres en los próximos 60 días.', { class: 'ayuda' }));
    }
  } catch (e) {
    if (yo !== pedido) return;
    $dias.replaceChildren(el('p', e.datos?.error ?? 'No se pudieron cargar los horarios. Probá de nuevo en un momento.', { class: 'campo-error' }));
  }
}

function dia({ fecha, horarios }) {
  const caja = el('div', '', { class: 'dia-turnos' });
  caja.append(el('h3', diaLargo(fecha)));
  const botones = el('div', '', { class: 'horarios' });
  botones.append(...horarios.map(({ hora, precio }) => {
    const boton = el('button', '', { type: 'button', class: 'horario', 'aria-pressed': 'false', 'aria-label': `${diaLargo(fecha)} a las ${hora}` });
    boton.append(el('span', hora));
    if (precio?.descuento) boton.append(el('small', `${precio.descuento} % off`));
    boton.addEventListener('click', () => elegir({ fecha, hora, precio }, boton));
    return boton;
  }));
  caja.append(botones);
  return caja;
}

$masDias.addEventListener('click', () => { if (siguiente) pedirDias(siguiente, false); });

/* ---------- Confirmar ---------- */

function elegir(turno, boton) {
  elegido = turno;
  $dias.querySelectorAll('.horario').forEach((b) => b.setAttribute('aria-pressed', String(b === boton)));
  const motivos = motivosParaEnviar().map((m) => {
    if (!m.plan_sanitario_id) return MOTIVOS_TURNO[m.motivo];
    const p = calendario.plan.find((x) => x.id === m.plan_sanitario_id);
    return `${MOTIVOS_TURNO[m.motivo]}: ${p?.nombre ?? ''}`;
  });
  const filas = [
    ['Mascota', selectMascota.selectedOptions[0].textContent],
    ['Para', motivos.join(' · ')],
    ['Cuándo', `${diaLargo(turno.fecha, true)} a las ${turno.hora}`],
    ['Precio de la consulta', turno.precio ? textoPrecio(turno.precio) : ''],
  ];
  document.getElementById('detalle-turno').replaceChildren(...filas.filter(([, v]) => v).flatMap(([t, v]) => [el('dt', t), el('dd', v)]));
  $resumen.hidden = false;
  $resumen.scrollIntoView({ block: 'nearest' });
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!elegido) return;
  const boton = document.getElementById('confirmar');
  boton.disabled = true;
  try {
    const { turno } = await api('/api/pacientes/turnos', {
      metodo: 'POST',
      cuerpo: { mascota_id: Number(selectMascota.value), fecha: elegido.fecha, hora: elegido.hora, motivos: motivosParaEnviar() },
    });
    form.hidden = true;
    document.getElementById('texto-listo').textContent =
      `${turno.mascota.nombre} tiene turno el ${diaLargo(turno.fecha, true).toLowerCase()} a las ${turno.hora}`
      + (turno.precio ? ` (consulta: ${dinero(turno.precio.final)})` : '') + '. Te llega el aviso por WhatsApp.';
    document.getElementById('listo').hidden = false;
  } catch (e) {
    // 409: otro lo sacó mientras tanto; 400: alguna regla (por ejemplo, la anticipación). El aviso va
    // arriba de los horarios, que se vuelven a pedir para elegir entre los que siguen libres.
    const campos = Object.values(e.datos?.campos ?? {});
    const mensaje = campos[0] ?? e.datos?.error ?? 'No se pudo pedir el turno. Probá de nuevo.';
    await buscarHorarios();
    const $error = document.getElementById('error-horarios');
    $error.textContent = mensaje;
    $error.hidden = false;
    $error.scrollIntoView({ block: 'nearest' });
  } finally {
    boton.disabled = false;
  }
});

document.getElementById('otro-turno').addEventListener('click', () => {
  document.getElementById('listo').hidden = true;
  form.hidden = false;
  buscarHorarios();
});

cargarMascotas();
