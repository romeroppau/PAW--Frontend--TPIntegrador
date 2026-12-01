/**
 * horario.js — El horario de atención que configuró la veterinaria (Entrega 5), para los campos de
 * hora de los turnos (agenda y chequeo de adopción).
 *
 * Datos: GET /api/pacientes/horario → { dias: [1, …, 6], apertura: "09:00", cierre: "19:00", franjas: [{ apertura, cierre }, …] }
 * dias: los días que se atiende (1 = lunes … 7 = domingo; Configuración, devolución del 29/11).
 * (contrato-mascotas-turnos.md del repo Pacientes). franjas tiene una (de corrido) o dos (horario
 * cortado, por ejemplo de 09:00 a 13:00 y de 16:00 a 19:00). Un turno puede empezar dentro de alguna
 * franja, hasta un minuto antes de su cierre. La regla la aplica Pacientes al guardar; acá solo sirve
 * para que el campo no ofrezca horas fuera del día y para explicar el horario.
 */
import { api } from './api.js';

const POR_DEFECTO = { dias: [1, 2, 3, 4, 5, 6], apertura: '08:00', cierre: '20:00', franjas: [{ apertura: '08:00', cierre: '20:00' }] };

// Si no se puede leer (por ejemplo, sin conexión), el de siempre: el servidor igual valida.
export async function horarioDeAtencion() {
  try {
    const { dias, apertura, cierre, franjas } = await api('/api/pacientes/horario');
    if (!apertura || !cierre) return POR_DEFECTO;
    return { dias: dias?.length ? dias : POR_DEFECTO.dias, apertura, cierre, franjas: franjas?.length ? franjas : [{ apertura, cierre }] };
  } catch {
    return POR_DEFECTO;
  }
}

// [1, 2, 3, 4, 5, 6] → "de lunes a sábado"; [1, 3, 5] → "los lunes, miércoles y viernes"; los 7 → "todos los días".
export function textoDias(dias = POR_DEFECTO.dias) {
  const plural = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados', 'domingos'];
  const singular = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
  const d = [...dias].sort((a, b) => a - b);
  if (d.length === 7) return 'todos los días';
  if (d.length > 2 && d.at(-1) - d[0] === d.length - 1) return `de ${singular[d[0] - 1]} a ${singular[d.at(-1) - 1]}`;
  const nombres = d.map((x) => plural[x - 1]);
  const ultimo = nombres.pop();
  return 'los ' + (nombres.length ? `${nombres.join(', ')} y ${ultimo}` : ultimo);
}

// "de 09:00 a 13:00 y de 16:00 a 19:00"
export function textoHorario({ apertura, cierre, franjas }) {
  return (franjas ?? [{ apertura, cierre }]).map((f) => `de ${f.apertura} a ${f.cierre}`).join(' y ');
}

// "20:00" → "19:59"
function unMinutoAntes(hora) {
  const [h, m] = hora.split(':').map(Number);
  const total = h * 60 + m - 1;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

// Pone el rango a un <input type="time"> (de la primera apertura al último cierre: el corte del
// mediodía no se puede marcar en el campo, lo avisa la ayuda y lo valida el servidor) y, si se pasa,
// el texto de ayuda que lo explica.
export function aplicarHorario(input, horario, ayuda = null) {
  input.min = horario.apertura;
  input.max = unMinutoAntes(horario.cierre);
  if (ayuda) ayuda.textContent = `Horario de atención: ${textoHorario(horario)}.`;
}
