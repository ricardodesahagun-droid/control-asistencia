-- Modalidades de trabajo: no todos trabajan en un lugar fijo.
--   presencial: checa en su centro de trabajo (oficina, sucursal, planta) con geocerca.
--   ruta      : choferes, repartidores, vendedores de campo. Se guarda la ubicación de cada registro,
--               pero nunca se bloquea ni se marca "fuera de zona".
--   remoto    : home office / teletrabajo (LFT arts. 330-A a 330-K). La geocerca es el domicilio
--               registrado para el teletrabajo; si no hay domicilio, solo se guarda la ubicación.
ALTER TABLE empleados ADD COLUMN modalidad TEXT NOT NULL DEFAULT 'presencial'
  CHECK (modalidad IN ('presencial','ruta','remoto'));
ALTER TABLE empleados ADD COLUMN domicilio_direccion TEXT;
ALTER TABLE empleados ADD COLUMN domicilio_lat REAL;
ALTER TABLE empleados ADD COLUMN domicilio_lng REAL;
ALTER TABLE empleados ADD COLUMN domicilio_radio_m INTEGER;

-- Dónde se hizo cada registro: 'centro', 'domicilio' o 'ruta'. Forma parte del sello (hash) de la checada.
ALTER TABLE checadas ADD COLUMN lugar TEXT CHECK (lugar IS NULL OR lugar IN ('centro','domicilio','ruta'));
