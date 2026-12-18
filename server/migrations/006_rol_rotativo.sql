-- Rol rotativo: un turno que alterna otros turnos por semanas (por ejemplo, una semana matutino y otra nocturno).
-- rotacion: lista JSON de ids de turnos en orden; rotacion_semanas: semanas en cada uno; fecha_ciclo: primer día de la rotación.
-- El turno que toca se calcula al vuelo para cada fecha. NULL: turno normal.
ALTER TABLE turnos ADD COLUMN rotacion TEXT;
ALTER TABLE turnos ADD COLUMN rotacion_semanas INTEGER;
ALTER TABLE turno_versiones ADD COLUMN rotacion TEXT;
ALTER TABLE turno_versiones ADD COLUMN rotacion_semanas INTEGER;
