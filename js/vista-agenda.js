/**
 * vista-agenda.js — Qué se ve en la agenda (panel/agenda.html): o la agenda del día, o un solo formulario
 * (nuevo turno, reprogramar o urgencia). Lo comparten js/agenda.js y js/urgencia.js (devolución del 29/11).
 */
const FORMULARIOS = ['seccion-turno', 'seccion-urgencia'];

// Muestra solo el formulario con ese id, sin la agenda del día; con null, vuelve la agenda.
export function mostrarSolo(id) {
  for (const f of FORMULARIOS) document.getElementById(f).hidden = f !== id;
  document.getElementById('vista-agenda').hidden = id !== null;
  if (id) document.getElementById(id).scrollIntoView({ block: 'start' });
}
