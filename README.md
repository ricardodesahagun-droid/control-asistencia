# Jornada Libre

**Control de asistencia y registro electrónico de jornada, gratuito y de código abierto.**

[![Pruebas](https://github.com/ricardodesahagun-droid/control-asistencia/actions/workflows/pruebas.yml/badge.svg)](https://github.com/ricardodesahagun-droid/control-asistencia/actions/workflows/pruebas.yml)
[![Licencia MIT](https://img.shields.io/badge/licencia-MIT-blue.svg)](LICENSE)

**[Página del proyecto](https://jornadalibre.tech)** · **[Pruébelo en línea](https://demo.jornadalibre.tech)** · **[Guía de instalación](docs/INSTALACION.md)**

Sistema libre y gratuito para llevar el **registro electrónico de la jornada laboral** que exige el artículo 132, fracción XXXIV, de la Ley Federal del Trabajo (reforma publicada en el DOF el 1 de mayo de 2026), conforme a las [disposiciones de la STPS publicadas en el DOF el 16 de diciembre de 2026](https://dof.gob.mx/nota_detalle.php?codigo=5807804&fecha=16/12/2026).

Cada trabajador registra su entrada y su salida desde su celular (o desde una computadora), con su ubicación GPS. Si no hay señal, el celular guarda el registro con su hora y lo envía en cuanto vuelve la conexión. Recursos Humanos ve en tiempo real quién está trabajando, atiende las incidencias y genera reportes listos para presentar a la autoridad. Ningún registro se puede borrar ni alterar sin dejar rastro.

Sirve para cualquier giro y para tres formas de trabajar, que pueden convivir en la misma empresa:

- **Presencial** (oficina, sucursal, almacén, planta): el registro se valida contra la zona del centro de trabajo.
- **En ruta** (reparto, servicio técnico, ventas o supervisión de campo): se guarda dónde se hizo cada registro, sin zona fija y sin marcarlo "fuera de zona".
- **Home office** (teletrabajo): el registro se valida contra el domicilio registrado del trabajador. Si un día va a la oficina, cuenta como registro en ese centro.

También maneja turnos de 12 y 24 horas, turnos nocturnos, turnos partidos, horario flexible, roles rotativos por semana y la salida a comer.

<p align="center">
  <img src="docs/capturas/checar-chofer.png" alt="Pantalla de registro de una persona que trabaja en ruta" width="260">
  <img src="docs/capturas/checar-home-office.png" alt="Pantalla de registro de una persona en home office, dentro de su domicilio" width="260">
  <img src="docs/capturas/personal-movil.png" alt="Lista de personal en el celular" width="260">
</p>

![Tablero de Recursos Humanos con indicadores del día y mapa de centros de trabajo](docs/capturas/tablero.png)

> [!IMPORTANT]
> **Esto no es asesoría legal.** Es una herramienta gratuita de apoyo. El aviso de privacidad y el acuerdo de registro que incluye son plantillas: revíselos con su abogado o asesor laboral antes de usarlos.

## Quién está obligado y desde cuándo

Las disposiciones de la STPS (DOF, 16 de diciembre de 2026; en vigor el 1 de enero de 2027) miden el tamaño **por centro de trabajo**:

| Personas en el centro de trabajo | Registro electrónico obligatorio desde |
|---|---|
| 251 o más | 1 de mayo de 2027 |
| 51 a 250 | 1 de enero de 2029 |
| 11 a 50 | 1 de enero de 2030 |
| 1 a 10 | No obligatorio; pueden usarlo de forma voluntaria |

Quedan exceptuados del registro electrónico, entre otros, el autotransporte, las tripulaciones y el ferrocarril, los agentes de comercio y vendedores que trabajan fuera de la empresa, el trabajo del hogar y a domicilio, y el personal de confianza y las jefaturas con autonomía sobre su horario. Pueden usarlo de forma voluntaria. La excepción es solo del registro electrónico: los límites de jornada y el pago de horas extra siguen aplicando. Consulte el texto oficial y a su asesor para su caso.

### Lo que piden las disposiciones y cómo lo cubre el sistema

| Requisito | En el sistema |
|---|---|
| Fecha, hora de inicio y de fin de la jornada | La hora la pone el servidor. |
| Horas ordinarias y extraordinarias | Calculadas por día según el horario asignado; en los reportes, como números que Excel puede sumar. |
| Periodos de descanso | La salida y el regreso de comida se agrupan en una sola jornada; si no se registran, se descuenta la comida del horario. |
| Incidencias | Retardos, faltas, omisiones y horas extra automáticas; permisos, vacaciones, incapacidades, comisiones y fallas técnicas capturadas por RR. HH. |
| Patrón: nombre o razón social y RFC o registro patronal | En *Configuración*; aparecen en todos los reportes. |
| Trabajador: nombre, CURP y puesto | En *Personal*; el tablero avisa si faltan. |
| Hora automática, inalterabilidad y trazabilidad | Registros que no se pueden borrar ni modificar, sellos SHA-256 encadenados y correcciones autorizadas por otra persona. |
| Entrega en JSON, CSV o PDF | Los tres formatos desde *Reportes*. |
| Registro alternativo ante fallas de conexión o de energía | El celular guarda el registro sin conexión y lo envía después, con su hora original, marcado como "sin conexión". Si no fue posible registrar, se documenta con una corrección autorizada. |
| Consulta y aclaraciones del trabajador | *Mi historial* y solicitudes de corrección. |
| Conservación | Nada se borra; respaldos automáticos diarios. |
| Datos biométricos solo si son estrictamente necesarios | No usa biométricos: la llave del celular no envía la huella ni el rostro. |

## Qué incluye

| Necesidad | Cómo la resuelve |
|---|---|
| Identificar a quien registra | Número de empleado y contraseña personal. Contraseñas cifradas, bloqueo tras intentos fallidos. Opcional, por modalidad: **llave de acceso del celular** (cada registro se confirma con la huella, el rostro o el PIN del propio celular; esa información nunca sale del teléfono) y **fotografía al registrar** (tomada en vivo, visible solo para Administración y RR. HH., se borra sola). Sin reconocimiento facial ni datos biométricos. |
| Entrada y salida con hora exacta | La hora la pone el **servidor**, no el teléfono. Se guarda la ubicación GPS, la precisión y la distancia al centro de trabajo. Si la empresa no exige la zona, también se puede registrar sin ubicación, por ejemplo desde una computadora. |
| Sin señal | El celular guarda el registro con su hora (corregida con su diferencia contra el servidor) y lo envía al volver la conexión. Queda marcado como "sin conexión" con la hora del celular y la de llegada, para que RR. HH. lo revise. La empresa puede desactivarlo. |
| Verificar el lugar | Cada centro de trabajo tiene una zona (geocerca) que se dibuja en un mapa; el personal en home office tiene la de su domicilio. Un registro fuera de zona queda marcado, o bien se impide, según la configuración. El personal en ruta nunca se bloquea: se guarda su ubicación. |
| Turnos de cualquier tipo | Días fijos (L a V, L a S) y rotativos (12x12, 24x24, 12x36), incluidos los que cruzan la medianoche, con tiempo de comida que no cuenta como jornada. Horario flexible, sin hora fija de entrada (choferes, ventas, campo): no marca retardos y las horas extra se cuentan por las horas del día. Roles rotativos: alternan turnos por semanas (matutino, vespertino, nocturno) y el sistema sabe cuál toca cada semana. Turnos partidos y salidas a comer: varias entradas y salidas en un día forman una sola jornada. Cambiar un turno o reasignarlo aplica desde la fecha que se indique: los días anteriores no cambian. |
| Incidencias | Retardos, faltas, registros omitidos, horas extra (dobles y triples por semana, con los topes de cada año de la reforma de 40 horas, y las horas que pasan de la jornada semanal máxima), días de descanso trabajados (art. 73), domingos con prima dominical (solo si el domingo es día laboral en su turno o si no tiene turno asignado), avisos de límites legales (más de 12 h en un día, más de 4 h extra en un día o en más de 4 días, más horas extra de las permitidas en la semana), jornadas excedidas y registros fuera de zona, calculados automáticamente. Permisos, vacaciones, incapacidades, comisiones y fallas técnicas se capturan como justificadas. Las bajas guardan el último día de trabajo, así que después no aparecen faltas. |
| Correcciones con trazabilidad | El registro original **nunca se modifica**. Toda corrección es una solicitud con motivo que otra persona autoriza; el reporte muestra el valor original, el nuevo, quién lo pidió y quién lo aprobó. |
| Registros inalterables | La base de datos rechaza cualquier modificación o borrado de registros y de la bitácora. Además, cada registro lleva un sello SHA-256 encadenado: si alguien manipula el archivo directamente, la verificación de integridad lo detecta. |
| Reportes para la autoridad | Jornadas por día, resumen por trabajador (semanal, quincenal, mensual, horas ordinarias y extra), ficha individual imprimible con firmas, registros originales con ubicación y correcciones realizadas. Con los datos del patrón y la CURP y el puesto de cada trabajador. Exportables a Excel (CSV), JSON y PDF. |
| Acuerdo trabajador–empresa | Antes de su primer registro, cada trabajador acepta el aviso de privacidad y el acuerdo sobre el mecanismo de registro. La aceptación queda guardada con fecha, IP y versión del documento, como evidencia de que ambas partes acordaron el mecanismo de registro. El valor probatorio dependerá de las disposiciones que emita la STPS: revíselo con su asesor. |
| Respaldo | Respaldo automático diario con rotación, más respaldos manuales descargables. Copia cifrada opcional fuera del servidor (Backblaze B2, Cloudflare R2 o cualquier almacenamiento S3). |
| Acceso por perfiles | Trabajador, Supervisor (solo sus centros), Recursos Humanos y Administrador. |

## Prueba rápida (5 minutos)

Requisitos: [Node.js 22.13 o más reciente](https://nodejs.org).

```bash
npm install
npm run demo      # carga una empresa de ejemplo (oficina, almacén, personal en ruta y home office) con 14 días de registros
npm start
```

Abra `http://localhost:3000`. Todos los usuarios de la demostración usan la contraseña `Demo2026`:

| Usuario | Perfil |
|---|---|
| `admin` | Administrador |
| `rrhh01` | Recursos Humanos |
| `SUP01` | Supervisora del CEDIS (almacén y choferes) |
| `O001` | Trabajadora de oficina (presencial) |
| `C001` | Chofer (en ruta) |
| `R001` | Diseñadora en home office |
| `C003` | Repartidor que todavía no acepta el aviso de privacidad |

Para probar el checado en la computadora, abra las herramientas de desarrollo del navegador (F12) → *Sensors* → *Location* y elija una ubicación.

Para empezar con su propia empresa, borre la carpeta `data/` (o no ejecute `npm run demo`): al abrir el sistema verá la pantalla de configuración inicial.

### Demostración pública

Puede probarla en **[demo.jornadalibre.tech](https://demo.jornadalibre.tech)**, sin instalar nada.

Con la variable `MODO_DEMO=true` el sistema se vuelve una demostración abierta: crea la empresa de ejemplo al arrancar, la reinicia cada día a las 04:00 (hora del centro de México; se cambia con `DEMO_REINICIO`), va agregando en vivo las entradas y salidas del día y muestra en la pantalla de ingreso botones para entrar con un clic. Para que ningún visitante deje fuera a los demás, no se pueden cambiar contraseñas, bloquear cuentas, editar ni dar de baja las cuentas de ejemplo, ni cambiar el nombre, los documentos o el logotipo de la empresa. **Nunca la active en una empresa real: borra todos los datos cada día.**

## Instalación para uso real

El GPS de los celulares **solo funciona con HTTPS**. La forma más sencilla es con Docker, que incluye Caddy para obtener el certificado automáticamente. No necesita descargar el código ni comprar un dominio para empezar, solo un archivo:

```bash
mkdir control-asistencia && cd control-asistencia
curl -fsSLO https://raw.githubusercontent.com/ricardodesahagun-droid/control-asistencia/main/docker-compose.yml
docker compose up -d
docker compose logs caddy | grep "está en"     # muestra la dirección del sistema
docker compose logs app | grep "Código"        # código para la configuración inicial
```

¿Sin terminal? En un VPS de Hostinger se instala desde el panel ([hpanel.hostinger.com/vps](https://hpanel.hostinger.com/vps) → su servidor → Administrador de Docker → Componer → Componer desde URL). Vea los pasos en la [guía de instalación](docs/INSTALACION.md#2-instalación-desde-un-panel-sin-terminal-hostinger).

Sin dominio, la dirección será del tipo `https://203-0-113-10.sslip.io`. Para usar su propio dominio, escriba `DOMINIO=asistencia.miempresa.com` en un archivo `.env` junto al `docker-compose.yml`.

Vea la guía completa en [docs/INSTALACION.md](docs/INSTALACION.md): requisitos del servidor, alta del personal, respaldos, actualización y recomendaciones de seguridad.

## Comandos

| Comando | Para qué sirve |
|---|---|
| `npm start` | Inicia el sistema |
| `npm run demo` | Carga datos de demostración (`-- --reiniciar` borra la base actual). Para una demostración pública que se reinicia sola, vea `MODO_DEMO` |
| `npm run crear-admin -- <numero> "<Nombre>"` | Crea o recupera una cuenta de administrador desde el servidor |
| `npm run respaldo` | Crea un respaldo inmediato en `data/respaldos/` (y lo envía cifrado fuera del servidor si está configurado) |
| `npm run descifrar` | Descifra una copia `.db.gz.cifrado` descargada del almacenamiento externo |
| `npm run verificar` | Comprueba que ningún registro haya sido alterado (también acepta la ruta de un respaldo) |
| `npm test` | Ejecuta las pruebas automáticas |

## Más capturas

| Reportes para la autoridad | Centros de trabajo con su zona |
|---|---|
| ![Reporte de jornadas por día](docs/capturas/reportes.png) | ![Mapa de centros de trabajo](docs/capturas/centros.png) |

## Tecnología

Node.js, Express y SQLite (incluido en Node, sin compilar nada). La interfaz es una aplicación web instalable en el celular (PWA), sin frameworks, con mapas de OpenStreetMap. Todo queda en el servidor de la empresa: ningún dato se envía a terceros, salvo dos consultas a OpenStreetMap: las imágenes del mapa (OpenStreetMap ve qué zona se está mostrando) y las búsquedas de direcciones que RR. HH. hace al ubicar un centro de trabajo o el domicilio de alguien en home office.

## Cómo participar

Este proyecto es una aportación a la comunidad y mejora con sus comentarios.

- ¿Encontró una falla o tiene una idea? [Abra un reporte](https://github.com/ricardodesahagun-droid/control-asistencia/issues/new/choose).
- ¿Quiere aportar código o mejorar los textos? Lea [CONTRIBUTING.md](CONTRIBUTING.md).
- ¿Encontró un problema de seguridad? No lo publique: siga [SECURITY.md](SECURITY.md).

## Licencia

MIT: puede usarlo, modificarlo y distribuirlo libremente, también con fines comerciales. Se entrega sin garantía.
