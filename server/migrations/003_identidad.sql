-- Verificación de identidad al checar (opcional, por modalidad):
--   llave : llave de acceso del celular (passkey). El celular pide huella, rostro o PIN; el sistema solo recibe una firma.
--   selfie: fotografía tomada con la cámara en el momento del registro. Se borra sola después de `selfie_dias`.
-- Las listas guardan modalidades separadas por comas, por ejemplo 'remoto,ruta'.
ALTER TABLE empresa ADD COLUMN llave_modalidades TEXT NOT NULL DEFAULT '';
ALTER TABLE empresa ADD COLUMN selfie_modalidades TEXT NOT NULL DEFAULT '';
ALTER TABLE empresa ADD COLUMN selfie_dias INTEGER NOT NULL DEFAULT 90;

-- Una llave por trabajador. Si cambia de celular, RR. HH. quita la anterior y el trabajador registra la nueva.
CREATE TABLE llaves (
  id            INTEGER PRIMARY KEY,
  empleado_id   INTEGER NOT NULL UNIQUE REFERENCES empleados(id),
  credencial_id TEXT NOT NULL UNIQUE,
  llave_publica TEXT NOT NULL,           -- JWK
  algoritmo     INTEGER NOT NULL,        -- COSE: -7 ES256, -257 RS256, -8 EdDSA
  contador      INTEGER NOT NULL DEFAULT 0,
  rp_id         TEXT NOT NULL,           -- dirección del sistema para la que se registró
  dispositivo   TEXT,
  creada_en     TEXT NOT NULL,
  ultimo_uso    TEXT
);

-- Cómo se verificó la identidad en cada registro: 'llave', 'selfie' o 'llave+selfie'.
-- Ambos campos forman parte del sello (hash) de la checada; la foto puede borrarse, su huella SHA-256 queda.
ALTER TABLE checadas ADD COLUMN verificacion TEXT;
ALTER TABLE checadas ADD COLUMN selfie_sha256 TEXT;

-- Fotografías de los registros. No son inmutables: se borran al cumplir el plazo de conservación.
CREATE TABLE selfies (
  checada_id  INTEGER PRIMARY KEY REFERENCES checadas(id),
  empleado_id INTEGER NOT NULL REFERENCES empleados(id),
  imagen      BLOB NOT NULL,
  creada_en   TEXT NOT NULL
);
CREATE INDEX idx_selfies_fecha ON selfies(creada_en);
