-- Esquema inicial del sistema de control de asistencia.
-- Las tablas `checadas` y `bitacora` son de SOLO INSERCIÓN: los triggers impiden modificarlas o borrarlas.

CREATE TABLE empresa (
  id                INTEGER PRIMARY KEY CHECK (id = 1),
  nombre            TEXT NOT NULL,
  rfc               TEXT,
  domicilio         TEXT,
  industria         TEXT NOT NULL DEFAULT 'seguridad',
  zona_horaria      TEXT NOT NULL DEFAULT 'America/Mexico_City',
  tolerancia_min    INTEGER NOT NULL DEFAULT 10,
  etiqueta_centro   TEXT NOT NULL DEFAULT 'Servicio',
  color_primario    TEXT NOT NULL DEFAULT '#1e3a5f',
  logo              TEXT,
  exigir_geocerca   INTEGER NOT NULL DEFAULT 0,
  precision_max_m   INTEGER NOT NULL DEFAULT 150,
  limite_jornada_h  REAL NOT NULL DEFAULT 12,
  aviso_privacidad  TEXT NOT NULL DEFAULT '',
  acuerdo_registro  TEXT NOT NULL DEFAULT '',
  version_documentos INTEGER NOT NULL DEFAULT 1,
  actualizado_en    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE centros (
  id          INTEGER PRIMARY KEY,
  nombre      TEXT NOT NULL,
  cliente     TEXT,
  direccion   TEXT,
  lat         REAL NOT NULL,
  lng         REAL NOT NULL,
  radio_m     INTEGER NOT NULL DEFAULT 150,
  activo      INTEGER NOT NULL DEFAULT 1,
  creado_en   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- tipo 'semanal': dias = máscara "1111100" (lunes..domingo)
-- tipo 'ciclico': dias_trabajo / dias_descanso a partir de fecha_ciclo (ej. 24x24 = 1/1, 12x36 = 1/1 con 12 h)
CREATE TABLE turnos (
  id            INTEGER PRIMARY KEY,
  nombre        TEXT NOT NULL,
  hora_inicio   TEXT NOT NULL,             -- HH:MM
  horas         REAL NOT NULL,             -- duración de la jornada
  tipo          TEXT NOT NULL DEFAULT 'semanal' CHECK (tipo IN ('semanal','ciclico')),
  dias          TEXT NOT NULL DEFAULT '1111100',
  dias_trabajo  INTEGER NOT NULL DEFAULT 1,
  dias_descanso INTEGER NOT NULL DEFAULT 1,
  fecha_ciclo   TEXT,                      -- YYYY-MM-DD (día 1 del ciclo)
  activo        INTEGER NOT NULL DEFAULT 1,
  creado_en     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE empleados (
  id                  INTEGER PRIMARY KEY,
  numero              TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nombre              TEXT NOT NULL,
  puesto              TEXT,
  curp                TEXT,
  rol                 TEXT NOT NULL DEFAULT 'empleado' CHECK (rol IN ('admin','rrhh','supervisor','empleado')),
  centro_id           INTEGER REFERENCES centros(id),
  turno_id            INTEGER REFERENCES turnos(id),
  activo              INTEGER NOT NULL DEFAULT 1,
  password_hash       TEXT NOT NULL,
  debe_cambiar_pw     INTEGER NOT NULL DEFAULT 1,
  intentos_fallidos   INTEGER NOT NULL DEFAULT 0,
  bloqueado_hasta     TEXT,
  creado_en           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Centros que supervisa cada supervisor
CREATE TABLE supervisor_centros (
  supervisor_id INTEGER NOT NULL REFERENCES empleados(id),
  centro_id     INTEGER NOT NULL REFERENCES centros(id),
  PRIMARY KEY (supervisor_id, centro_id)
);

-- Aceptación del aviso de privacidad y del acuerdo sobre el mecanismo de registro (prueba plena, art. 132 XXXIV)
CREATE TABLE consentimientos (
  id           INTEGER PRIMARY KEY,
  empleado_id  INTEGER NOT NULL REFERENCES empleados(id),
  documento    TEXT NOT NULL CHECK (documento IN ('aviso_privacidad','acuerdo_registro')),
  version      INTEGER NOT NULL,
  texto_hash   TEXT NOT NULL,
  ip           TEXT,
  user_agent   TEXT,
  fecha        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE sesiones (
  token_hash   TEXT PRIMARY KEY,
  empleado_id  INTEGER NOT NULL REFERENCES empleados(id),
  csrf         TEXT NOT NULL,
  ip           TEXT,
  user_agent   TEXT,
  creada_en    TEXT NOT NULL,
  ultimo_uso   TEXT NOT NULL
);

-- Registro de entrada/salida. Inmutable. Hora SIEMPRE del servidor (UTC).
CREATE TABLE checadas (
  id             INTEGER PRIMARY KEY,
  empleado_id    INTEGER NOT NULL REFERENCES empleados(id),
  tipo           TEXT NOT NULL CHECK (tipo IN ('entrada','salida')),
  fecha_hora     TEXT NOT NULL,
  origen         TEXT NOT NULL DEFAULT 'movil' CHECK (origen IN ('movil','correccion')),
  centro_id      INTEGER REFERENCES centros(id),
  lat            REAL,
  lng            REAL,
  precision_m    REAL,
  distancia_m    REAL,
  dentro_geocerca INTEGER,
  ip             TEXT,
  user_agent     TEXT,
  registrado_por INTEGER REFERENCES empleados(id),
  correccion_id  INTEGER,
  hash_prev      TEXT NOT NULL,
  hash           TEXT NOT NULL
);
CREATE INDEX idx_checadas_emp_fecha ON checadas(empleado_id, fecha_hora);
CREATE INDEX idx_checadas_fecha ON checadas(fecha_hora);

-- Solicitudes de corrección. El registro original nunca se altera.
-- tipo 'modificar': cambia la hora efectiva de una checada existente
-- tipo 'agregar'  : agrega una checada omitida (al aprobarse se inserta con origen 'correccion')
-- tipo 'anular'   : marca una checada como no válida (duplicada/errónea) sin borrarla
CREATE TABLE correcciones (
  id               INTEGER PRIMARY KEY,
  empleado_id      INTEGER NOT NULL REFERENCES empleados(id),
  tipo             TEXT NOT NULL CHECK (tipo IN ('modificar','agregar','anular')),
  checada_id       INTEGER REFERENCES checadas(id),
  tipo_checada     TEXT CHECK (tipo_checada IN ('entrada','salida')),
  valor_original   TEXT,
  valor_nuevo      TEXT,
  motivo           TEXT NOT NULL,
  solicitado_por   INTEGER NOT NULL REFERENCES empleados(id),
  solicitado_en    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  estatus          TEXT NOT NULL DEFAULT 'pendiente' CHECK (estatus IN ('pendiente','aprobada','rechazada')),
  resuelto_por     INTEGER REFERENCES empleados(id),
  resuelto_en      TEXT,
  comentario       TEXT
);
CREATE INDEX idx_correcciones_checada ON correcciones(checada_id, estatus);

-- Incidencias justificadas capturadas por RR. HH. (permisos, vacaciones, incapacidades...)
CREATE TABLE incidencias (
  id           INTEGER PRIMARY KEY,
  empleado_id  INTEGER NOT NULL REFERENCES empleados(id),
  tipo         TEXT NOT NULL CHECK (tipo IN ('permiso','vacaciones','incapacidad','falta_justificada','descanso','otro')),
  fecha_inicio TEXT NOT NULL,
  fecha_fin    TEXT NOT NULL,
  motivo       TEXT NOT NULL,
  creado_por   INTEGER NOT NULL REFERENCES empleados(id),
  creado_en    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  cancelada    INTEGER NOT NULL DEFAULT 0
);

-- Bitácora de auditoría encadenada por hash (SHA-256)
CREATE TABLE bitacora (
  id         INTEGER PRIMARY KEY,
  fecha      TEXT NOT NULL,
  actor_id   INTEGER,
  actor      TEXT,
  accion     TEXT NOT NULL,
  entidad    TEXT,
  entidad_id INTEGER,
  detalle    TEXT,
  ip         TEXT,
  hash_prev  TEXT NOT NULL,
  hash       TEXT NOT NULL
);
CREATE INDEX idx_bitacora_fecha ON bitacora(fecha);

CREATE TRIGGER checadas_no_update BEFORE UPDATE ON checadas
BEGIN SELECT RAISE(ABORT, 'Las checadas son inmutables: use una corrección'); END;
CREATE TRIGGER checadas_no_delete BEFORE DELETE ON checadas
BEGIN SELECT RAISE(ABORT, 'Las checadas no pueden borrarse'); END;
CREATE TRIGGER bitacora_no_update BEFORE UPDATE ON bitacora
BEGIN SELECT RAISE(ABORT, 'La bitácora es inmutable'); END;
CREATE TRIGGER bitacora_no_delete BEFORE DELETE ON bitacora
BEGIN SELECT RAISE(ABORT, 'La bitácora no puede borrarse'); END;
CREATE TRIGGER consentimientos_no_update BEFORE UPDATE ON consentimientos
BEGIN SELECT RAISE(ABORT, 'Los consentimientos son inmutables'); END;
CREATE TRIGGER consentimientos_no_delete BEFORE DELETE ON consentimientos
BEGIN SELECT RAISE(ABORT, 'Los consentimientos no pueden borrarse'); END;
CREATE TRIGGER correcciones_no_delete BEFORE DELETE ON correcciones
BEGIN SELECT RAISE(ABORT, 'Las correcciones no pueden borrarse'); END;
-- Una corrección resuelta ya no puede cambiar
CREATE TRIGGER correcciones_resueltas BEFORE UPDATE ON correcciones
WHEN OLD.estatus <> 'pendiente'
BEGIN SELECT RAISE(ABORT, 'La corrección ya fue resuelta'); END;
-- Los empleados nunca se borran (baja lógica)
CREATE TRIGGER empleados_no_delete BEFORE DELETE ON empleados
BEGIN SELECT RAISE(ABORT, 'Los empleados no se borran: use baja (activo = 0)'); END;
