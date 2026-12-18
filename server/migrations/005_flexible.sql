-- Horario flexible: el turno define los días y las horas de trabajo, pero no una hora fija de entrada.
-- No se calculan retardos; todo lo registrado en un día laboral es la jornada de ese día.
ALTER TABLE turnos ADD COLUMN flexible INTEGER NOT NULL DEFAULT 0;
ALTER TABLE turno_versiones ADD COLUMN flexible INTEGER NOT NULL DEFAULT 0;
