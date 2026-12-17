-- v1.3: Disposiciones de la STPS para el registro electrónico de la jornada (DOF 16-dic-2026).

-- Datos del patrón: nombre o razón social y RFC o registro patronal (disposición Cuarta).
ALTER TABLE empresa ADD COLUMN registro_patronal TEXT;
-- Registro alternativo (disposición Séptima): si el celular no tiene señal, guarda el registro con su hora
-- y lo envía al recuperar la conexión. La empresa puede desactivarlo.
ALTER TABLE empresa ADD COLUMN permitir_contingencia INTEGER NOT NULL DEFAULT 1;

-- Registros hechos sin conexión. Forman parte del sello (hash) de la checada:
--   contingencia    : 1 si el registro se guardó en el celular sin conexión y llegó después.
--   hora_dispositivo: hora que marcaba el reloj del celular al registrar (sin ajustar).
--   recibido_en     : hora del servidor en que el registro llegó.
-- fecha_hora es la hora estimada del registro: la del celular, ajustada con la diferencia que tenía contra el servidor.
ALTER TABLE checadas ADD COLUMN contingencia INTEGER;
ALTER TABLE checadas ADD COLUMN hora_dispositivo TEXT;
ALTER TABLE checadas ADD COLUMN recibido_en TEXT;
-- Identificador que genera el celular para no guardar dos veces el mismo registro si se reenvía.
ALTER TABLE checadas ADD COLUMN id_cliente TEXT;
CREATE UNIQUE INDEX idx_checadas_id_cliente ON checadas(empleado_id, id_cliente) WHERE id_cliente IS NOT NULL;

-- Tiempo de comida o descanso que no cuenta como jornada (LFT arts. 63 y 64). Si el trabajador registra su
-- salida y su regreso, se usa lo registrado; si no, se descuenta este tiempo.
ALTER TABLE turnos ADD COLUMN descanso_min INTEGER NOT NULL DEFAULT 0;

-- Historial del horario de cada turno: cambiar un turno no altera el cálculo de los días anteriores.
CREATE TABLE turno_versiones (
  id            INTEGER PRIMARY KEY,
  turno_id      INTEGER NOT NULL REFERENCES turnos(id),
  desde         TEXT NOT NULL,             -- YYYY-MM-DD: primer día en que aplica
  hora_inicio   TEXT NOT NULL,
  horas         REAL NOT NULL,
  descanso_min  INTEGER NOT NULL DEFAULT 0,
  tipo          TEXT NOT NULL,
  dias          TEXT NOT NULL,
  dias_trabajo  INTEGER NOT NULL,
  dias_descanso INTEGER NOT NULL,
  fecha_ciclo   TEXT,
  creado_en     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (turno_id, desde)
);

-- Historial de turnos asignados a cada trabajador: reasignar no altera el cálculo de los días anteriores.
CREATE TABLE asignaciones_turno (
  id          INTEGER PRIMARY KEY,
  empleado_id INTEGER NOT NULL REFERENCES empleados(id),
  turno_id    INTEGER REFERENCES turnos(id),  -- NULL: sin turno desde esa fecha
  desde       TEXT NOT NULL,                  -- YYYY-MM-DD
  creado_por  INTEGER REFERENCES empleados(id),
  creado_en   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (empleado_id, desde)
);

-- Periodos de baja: después del último día de trabajo no se esperan jornadas (ni se marcan faltas).
CREATE TABLE bajas (
  id          INTEGER PRIMARY KEY,
  empleado_id INTEGER NOT NULL REFERENCES empleados(id),
  ultimo_dia  TEXT NOT NULL,                  -- YYYY-MM-DD: último día laborado
  reingreso   TEXT,                           -- YYYY-MM-DD: primer día de trabajo al reactivarse
  motivo      TEXT,
  creado_por  INTEGER REFERENCES empleados(id),
  creado_en   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_bajas_empleado ON bajas(empleado_id);

-- Nuevos tipos de incidencia que mencionan las disposiciones: comisiones y fallas técnicas.
-- SQLite no permite cambiar una restricción CHECK: se reconstruye la tabla (nada hace referencia a ella).
CREATE TABLE incidencias_v13 (
  id           INTEGER PRIMARY KEY,
  empleado_id  INTEGER NOT NULL REFERENCES empleados(id),
  tipo         TEXT NOT NULL CHECK (tipo IN ('permiso','vacaciones','incapacidad','falta_justificada','descanso','comision','falla_tecnica','otro')),
  fecha_inicio TEXT NOT NULL,
  fecha_fin    TEXT NOT NULL,
  motivo       TEXT NOT NULL,
  creado_por   INTEGER NOT NULL REFERENCES empleados(id),
  creado_en    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  cancelada    INTEGER NOT NULL DEFAULT 0
);
INSERT INTO incidencias_v13 (id, empleado_id, tipo, fecha_inicio, fecha_fin, motivo, creado_por, creado_en, cancelada)
  SELECT id, empleado_id, tipo, fecha_inicio, fecha_fin, motivo, creado_por, creado_en, cancelada FROM incidencias;
DROP TABLE incidencias;
ALTER TABLE incidencias_v13 RENAME TO incidencias;
CREATE INDEX idx_incidencias_emp ON incidencias(empleado_id, fecha_inicio);
