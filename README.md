# Control de asistencia

[![Pruebas](https://github.com/ricardodesahagun-droid/control-asistencia/actions/workflows/pruebas.yml/badge.svg)](https://github.com/ricardodesahagun-droid/control-asistencia/actions/workflows/pruebas.yml)
[![Licencia MIT](https://img.shields.io/badge/licencia-MIT-blue.svg)](LICENSE)

Sistema libre y gratuito para llevar el **registro electrónico de la jornada laboral** que exige el artículo 132, fracción XXXIV, de la Ley Federal del Trabajo (reforma publicada en el DOF el 1 de mayo de 2026).

Cada trabajador registra su entrada y su salida desde su celular, con su ubicación GPS. Recursos Humanos ve en tiempo real quién está trabajando, atiende las incidencias y genera reportes listos para presentar a la autoridad. Ningún registro se puede borrar ni alterar sin dejar rastro.

Sirve para cualquier giro y para tres formas de trabajar, que pueden convivir en la misma empresa:

- **Presencial** (oficina, sucursal, almacén, planta): el registro se valida contra la zona del centro de trabajo.
- **En ruta** (choferes, repartidores, vendedores de campo): se guarda dónde se hizo cada registro, sin zona fija y sin marcarlo "fuera de zona".
- **Home office** (teletrabajo): el registro se valida contra el domicilio registrado del trabajador. Si un día va a la oficina, cuenta como registro en ese centro.

También maneja turnos de 12 y 24 horas y turnos nocturnos.

<p align="center">
  <img src="docs/capturas/checar-chofer.png" alt="Pantalla de registro de un chofer en ruta" width="260">
  <img src="docs/capturas/checar-home-office.png" alt="Pantalla de registro de una persona en home office, dentro de su domicilio" width="260">
  <img src="docs/capturas/personal-movil.png" alt="Lista de personal en el celular" width="260">
</p>

![Tablero de Recursos Humanos con indicadores del día y mapa de centros de trabajo](docs/capturas/tablero.png)

> [!IMPORTANT]
> **Esto no es asesoría legal.** Es una herramienta gratuita de apoyo. Las disposiciones generales de la STPS que precisarán el ámbito de aplicación y las condiciones técnicas todavía pueden cambiar. Este sistema cubre lo que establece la ley y las buenas prácticas de evidencia. El aviso de privacidad y el acuerdo de registro que incluye son plantillas: revíselos con su abogado o asesor laboral antes de usarlos.

## Qué incluye

| Necesidad | Cómo la resuelve |
|---|---|
| Identificar a quien registra | Número de empleado y contraseña personal. Contraseñas cifradas, bloqueo tras intentos fallidos. Opcional, por modalidad: **llave de acceso del celular** (cada registro se confirma con la huella, el rostro o el PIN del propio celular; esa información nunca sale del teléfono) y **fotografía al registrar** (tomada en vivo, visible solo para Administración y RR. HH., se borra sola). Sin reconocimiento facial ni datos biométricos. |
| Entrada y salida con hora exacta | La hora la pone el **servidor**, no el teléfono. Se guarda la ubicación GPS, la precisión y la distancia al centro de trabajo. |
| Verificar el lugar | Cada centro de trabajo tiene una zona (geocerca) que se dibuja en un mapa; el personal en home office tiene la de su domicilio. Un registro fuera de zona queda marcado, o bien se impide, según la configuración. El personal en ruta nunca se bloquea: se guarda su ubicación. |
| Turnos de cualquier tipo | Días fijos (L a V, L a S) y rotativos (12x12, 24x24, 12x36), incluidos los que cruzan la medianoche. |
| Incidencias | Retardos, faltas, registros omitidos, horas extra, jornadas excedidas y registros fuera de zona, calculados automáticamente. Permisos, vacaciones e incapacidades se capturan como justificadas. |
| Correcciones con trazabilidad | El registro original **nunca se modifica**. Toda corrección es una solicitud con motivo que otra persona autoriza; el reporte muestra el valor original, el nuevo, quién lo pidió y quién lo aprobó. |
| Registros inalterables | La base de datos rechaza cualquier modificación o borrado de registros y de la bitácora. Además, cada registro lleva un sello SHA-256 encadenado: si alguien manipula el archivo directamente, la verificación de integridad lo detecta. |
| Reportes para la autoridad | Jornadas por día, resumen por trabajador (semanal, quincenal, mensual, horas extra), ficha individual imprimible con firmas, registros originales con ubicación y correcciones realizadas. Exportables a Excel (CSV) y PDF. |
| Acuerdo trabajador–empresa | Antes de su primer registro, cada trabajador acepta el aviso de privacidad y el acuerdo sobre el mecanismo de registro. La aceptación queda guardada con fecha, IP y versión del documento, como evidencia de que ambas partes acordaron el mecanismo de registro. El valor probatorio dependerá de las disposiciones que emita la STPS: revíselo con su asesor. |
| Respaldo | Respaldo automático diario con rotación, más respaldos manuales descargables. |
| Acceso por perfiles | Trabajador, Supervisor (solo sus centros), Recursos Humanos y Administrador. |

## Prueba rápida (5 minutos)

Requisitos: [Node.js 22.13 o más reciente](https://nodejs.org).

```bash
npm install
npm run demo      # carga una empresa de ejemplo (oficina, almacén, choferes y home office) con 14 días de registros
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
| `npm run respaldo` | Crea un respaldo inmediato en `data/respaldos/` |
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
