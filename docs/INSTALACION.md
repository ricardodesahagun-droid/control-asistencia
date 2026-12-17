# Guía de instalación y operación

Esta guía es para la persona que instalará el sistema en la empresa (área de sistemas o un proveedor de confianza).

¿Dudas con la instalación? Escriba por WhatsApp al [56 5348 1370](https://wa.me/525653481370).

## 1. Qué necesita

- Un servidor o VPS con Linux (1 CPU, 1 GB de RAM y 10 GB de disco alcanzan para varios cientos de trabajadores), o una PC de la empresa que esté siempre encendida.
- Opcional: un dominio o subdominio, por ejemplo `asistencia.miempresa.com`, apuntando a la IP del servidor. Sin dominio, el sistema usa una dirección gratuita basada en la IP del servidor (vea la sección 2).
- Los puertos 80 y 443 abiertos hacia internet, para que los celulares del personal lleguen desde cualquier lugar.
- Docker y Docker Compose.

> **¿Por qué HTTPS?** Los navegadores solo entregan la ubicación GPS a sitios seguros. Sin HTTPS, el personal no podrá checar desde su celular.

## 2. Instalación desde un panel, sin terminal (Hostinger)

Probada en un VPS de Hostinger (plan KVM 1). No necesita escribir comandos ni comprar un dominio.

1. Contrate un VPS. Al elegir el sistema, vaya a la pestaña **Aplicación** y elija **Ubuntu 24.04 with Docker**. No elija "Docker and Traefik": Traefik ocupa los puertos 80 y 443 que necesita este sistema. Si no aparece, elija **Ubuntu 24.04** en la pestaña Sistema operativo.
2. Guarde la contraseña de root en un lugar seguro. La clave SSH y el escáner de malware son opcionales.
3. Cuando el VPS esté listo, abra [hpanel.hostinger.com/vps](https://hpanel.hostinger.com/vps), elija su servidor y, en el menú de la izquierda, entre a **Administrador de Docker → Proyectos** (en inglés: *Docker Manager*). Dé clic en **Componer** (*Compose*) y elija **Componer desde URL** (*Compose from URL*). Escriba:
   - URL: `https://raw.githubusercontent.com/ricardodesahagun-droid/control-asistencia/main/docker-compose.yml`
   - Nombre del proyecto: `asistencia`
4. Dé clic en **Implementar** (*Deploy*). En menos de un minuto el proyecto aparece **En ejecución**. Dé clic en los tres puntos **⋮** junto a **Administrar** y elija **Ver registros**: ahí aparecen dos avisos: la dirección del sistema (`Su sistema de asistencia está en: https://…sslip.io`) y el **código de instalación**.
5. Abra la dirección, escriba el código y complete la configuración inicial. **Hágalo en cuanto termine la instalación**: el código impide que otra persona cree la cuenta de administrador, pero conviene no dejar el sistema sin configurar.
6. Recomendado: en el menú del VPS, **Seguridad → Firewall**, cree reglas para aceptar solo los puertos 22 (SSH), 80 (HTTP) y 443 (HTTPS, TCP y UDP), y actívela.

Para actualizar, en **Administrador de Docker → Proyectos**, dé clic en los tres puntos **⋮** del proyecto y elija **Actualizar** (descarga la versión nueva y conserva los datos).

El sistema queda en una dirección gratuita formada con la IP del servidor (vea *Sin dominio* en la sección 2b). Para cambiarla después por un dominio propio se necesita la **Consola web** del panel; vea *Con dominio propio* en la sección 2b.

Si usa otro proveedor con un panel que instale proyectos de Docker Compose desde una URL, los pasos son los mismos.

## 2b. Instalación con Docker desde la terminal

No necesita descargar el código: solo un archivo de configuración. El sistema se descarga ya listo desde GitHub.

```bash
mkdir control-asistencia && cd control-asistencia
curl -fsSLO https://raw.githubusercontent.com/ricardodesahagun-droid/control-asistencia/main/docker-compose.yml
docker compose up -d
docker compose logs caddy | grep "está en"     # muestra la dirección del sistema
```

**Sin dominio**, el sistema queda en una dirección como `https://203-0-113-10.sslip.io`, formada con la IP pública del servidor. [sslip.io](https://sslip.io) es un servicio gratuito que traduce ese nombre a la IP; para averiguar la IP, el sistema consulta una vez `api.ipify.org` (o `ifconfig.me`) al arrancar. Sirve para empezar el mismo día, pero la dirección cambia si cambia la IP del servidor.

**Con dominio propio** (recomendado para uso permanente), apunte el DNS a la IP del servidor y, antes de `docker compose up -d`, cree el archivo `.env`:

```bash
echo "DOMINIO=asistencia.miempresa.com" > .env
```

Si ya había arrancado sin dominio, cree el `.env` y ejecute `docker compose up -d` otra vez. Los datos se conservan; solo cambia la dirección, y el personal tendrá que volver a agregarla a su pantalla de inicio.

Caddy obtiene y renueva el certificado HTTPS automáticamente. Abra la dirección del sistema y complete la configuración inicial: nombre de la empresa, giro, zona horaria y la cuenta del administrador. La pantalla pide el **código de instalación**, que aparece con `docker compose logs app`; así nadie más puede crear la cuenta de administrador si encuentra la dirección antes que usted. El código cambia cada vez que el servidor se reinicia (o puede fijarlo con la variable `CODIGO_INSTALACION`).

Los datos (base de datos y respaldos) quedan en el volumen de Docker `datos`, que se conserva aunque actualice o reinicie los contenedores. Sin Docker, quedan en la carpeta `data/`.

Opciones del archivo `.env` (todas opcionales): `DOMINIO`, `TZ` (zona horaria, por omisión `America/Mexico_City`), `RESPALDO_HORA` (por omisión `03:00`), `RESPALDOS_CONSERVAR` (por omisión `30`) y `VERSION`. Con `VERSION` sin definir, el sistema recibe las correcciones de la versión 1.x; para fijar una versión exacta escriba, por ejemplo, `VERSION=1.0.1`.

## 3. Instalación sin Docker

Descargue el código (`git clone https://github.com/ricardodesahagun-droid/control-asistencia.git`) y, dentro de la carpeta:

```bash
npm ci --omit=dev
cp .env.example .env      # COOKIE_SECURE=true y TRUST_PROXY=1 si usará un proxy con HTTPS
npm start
```

Coloque delante un proxy con HTTPS (Caddy, Nginx, IIS) que reenvíe al puerto 3000, y mantenga el proceso activo con un servicio del sistema (systemd, PM2 o NSSM en Windows).

## 4. Puesta en marcha en la empresa

1. **Configuración** (Administrador): datos de la empresa, **RFC o registro patronal** (las disposiciones de la STPS piden al menos uno en cada registro), logotipo, tolerancia de retardo y cómo llaman a sus lugares de trabajo (Centro de trabajo, Sucursal, Obra…). Decida si permite el **registro sin conexión** (activado de forma predeterminada). **Revise con su asesor legal el aviso de privacidad y el acuerdo de registro** y ajústelos.
2. **Centros de trabajo**: busque la dirección o toque el mapa en la entrada del lugar y defina el radio permitido (100 a 200 m funciona bien con el GPS de un celular).
3. **Turnos**: use las plantillas (Administrativo, matutino, vespertino, nocturno, partido, 12x12 diurno y nocturno, 24x24, 12x36). La duración va de la hora de entrada a la de salida; si incluye una comida que no cuenta como jornada, indique sus minutos (por ejemplo, de 9 a 6 con una hora de comida: 9 horas y 60 minutos). Si la persona no puede salir del lugar durante su descanso, ese tiempo sí cuenta como jornada (art. 64 LFT): deje 0. Para personal que se alterna en 24x24, cree dos turnos con fechas de inicio distintas (grupo A y grupo B). Cuando cambie un horario o reasigne a alguien, indique desde qué día aplica: los días anteriores se siguen calculando con lo que tenían.
4. **Personal**: dé de alta a cada trabajador con su número de empleado, **CURP y puesto** (los piden las disposiciones de la STPS), centro de trabajo, turno y modalidad: *Presencial*, *En ruta* (reparto, servicio técnico, ventas o supervisión de campo) o *Home office*. A quien trabaja desde casa márquele su domicilio en el mapa; si no lo marca, su registro solo guarda la ubicación. Para personal en ruta y en home office, el centro de trabajo indica a qué base pertenecen y qué supervisor los ve. Al dar de baja a alguien, indique su último día de trabajo: después de esa fecha no aparecen faltas. El sistema propone una contraseña temporal; entréguela en persona. En su primer ingreso, el trabajador elige su propia contraseña y acepta los documentos.
5. **Instalar en el celular**: el trabajador abre la dirección del sistema en Chrome o Safari y elige "Agregar a pantalla de inicio". Queda como una aplicación más.
6. **Opcional: verificar que quien checa es el trabajador**. En *Configuración → Verificación de identidad al checar*, elija para qué modalidades se pide:
   - **Llave de acceso del celular**: cada trabajador registra su celular una vez (en *Mi cuenta* o en la pantalla de checar) y desde entonces confirma cada registro con su huella, rostro o PIN. Esa información nunca sale del celular; el sistema solo recibe una firma. Si alguien cambia o pierde su celular, en *Personal* use **Quitar llave** y que registre la del nuevo. Requiere que el celular tenga bloqueo de pantalla y un navegador actualizado (Chrome o Safari). La llave queda ligada a la dirección del sistema: si después cambia a un dominio propio, el personal deberá registrar su llave de nuevo.
   - **Fotografía al registrar**: se toma en vivo con la cámara frontal (no se puede elegir una foto guardada). Solo Administración y RR. HH. la ven, en *Reportes → Registros originales*, y cada consulta queda en la bitácora. Se borra sola al cumplir el plazo que usted fije (90 días de forma predeterminada); del registro queda su huella SHA-256. **Si la activa, agréguela a su aviso de privacidad** y revíselo con su asesor legal.

## 5. Uso diario

- **Trabajador**: abre la app, verifica que el anillo del reloj esté en verde (dentro de la zona) y toca "Registrar entrada" o "Registrar salida". Si sale a comer, registra su salida y su regreso como una salida y una entrada: el sistema las junta en la misma jornada. **Sin señal** puede registrar igual: el celular guarda el registro y lo envía solo en cuanto vuelve la conexión (no debe cerrar sesión mientras haya registros por enviar; deben enviarse en máximo 7 días). Si olvidó registrar, usa "Avisar de un registro que faltó" en *Mi historial*.
- **Supervisor**: en el *Tablero* ve quién está trabajando, los retardos, las faltas y los registros fuera de zona de sus centros; aprueba o rechaza las correcciones de su gente.
- **Recursos Humanos**: captura permisos, vacaciones, incapacidades, comisiones y fallas técnicas; revisa correcciones y los registros marcados "sin conexión"; genera reportes.

## 6. Cuando la autoridad solicite los registros

En *Reportes*:

- **Ficha individual para la autoridad**: un trabajador y un periodo, lista para imprimir o guardar en PDF, con espacio para firmas.
- **Registros originales con ubicación**: cada registro con folio, hora exacta, coordenadas, precisión del GPS y sello de integridad.
- **Correcciones realizadas**: qué se cambió, valor original, quién lo pidió, quién lo autorizó y por qué.

Cada reporte se descarga en Excel (CSV), en JSON o se imprime en PDF, con el nombre y el RFC o registro patronal de la empresa y la CURP y el puesto de cada trabajador.

Además, en *Bitácora y respaldo* → *Verificar ahora* puede demostrar que ningún registro fue alterado. Desde la consola del servidor: `npm run verificar` (con Docker: `docker compose exec app npm run verificar`). Guarde el total de registros y el último sello de cada verificación: si una verificación posterior muestra menos registros, alguien borró los más recientes.

## 7. Respaldos

- Se crea uno automático cada día (por defecto a las 03:00) y se conservan los últimos 30. Puede descargarlos desde *Bitácora y respaldo*.
- Con Docker, para copiarlos al servidor: `docker compose cp app:/app/data/respaldos ./respaldos`. Sin Docker están en `data/respaldos/`.
- **Un respaldo que vive en el mismo disco no protege contra la pérdida del servidor.** Configure la copia automática fuera del servidor (abajo).
- **Los respaldos que descarga del sistema no están cifrados** y contienen datos personales (nombres, CURP, domicilios de home office, ubicaciones de cada registro). Guárdelos cifrados (por ejemplo, en una unidad con BitLocker o en un archivo comprimido con contraseña) y no los envíe por correo ni mensajería.
- Al actualizar a una versión que cambia la estructura de la base de datos, el sistema guarda antes una copia llamada `antes-de-actualizar_….db` en la misma carpeta de respaldos.
- Para restaurar, verifique antes el respaldo (la verificación lo abre en solo lectura y no lo modifica):
  - Sin Docker: `npm run verificar -- ruta/al/respaldo.db`
  - Con Docker: `docker compose cp respaldo.db app:/tmp/respaldo.db` y luego `docker compose exec app npm run verificar -- /tmp/respaldo.db`

  Luego:
  - Sin Docker: detenga el sistema, borre `data/asistencia.db-wal` y `data/asistencia.db-shm` si existen, reemplace `data/asistencia.db` por el respaldo y vuelva a iniciar.
  - Con Docker:
    ```bash
    docker compose stop app
    docker compose cp respaldo.db app:/app/data/asistencia.db
    docker compose run --rm --user root app sh -c "rm -f /app/data/asistencia.db-wal /app/data/asistencia.db-shm && chown node:node /app/data/asistencia.db"
    docker compose start app
    ```

### Respaldo fuera del servidor

Cada vez que se crea un respaldo, el sistema puede enviar una copia **cifrada** a un almacenamiento en la nube compatible con S3. El archivo se cifra en su servidor (AES-256-GCM) con una clave que solo conoce la empresa; el proveedor de almacenamiento no puede leerlo. Se conservan las 30 copias más recientes (cámbielo con `RESPALDOS_REMOTOS_CONSERVAR`).

**1. Abra el almacenamiento.** Dos opciones con 10 GB gratis, suficientes para años de registros:

- **Backblaze B2** (recomendado): cree una cuenta en [backblaze.com](https://www.backblaze.com/sign-up/cloud-storage). En **Buckets → Create a Bucket**, póngale un nombre único y déjelo **Private**. En los datos del bucket copie el **Endpoint** (por ejemplo, `s3.us-west-004.backblazeb2.com`). En **Lifecycle Settings** elija *Keep only the last version of the file*, para que las copias viejas se borren de verdad. Luego, en **Application Keys → Add a New Application Key**, dé acceso solo a ese bucket, con permiso *Read and Write*. Copie el **keyID** y la **applicationKey**: la segunda solo se muestra una vez.
- **Cloudflare R2**: en el panel de Cloudflare, **R2 → Create bucket**. Luego **Manage API tokens → Create API token**, con permiso *Object Read & Write* solo para ese bucket. Copie el **Access Key ID**, el **Secret Access Key** y la dirección *S3 API* (`https://<cuenta>.r2.cloudflarestorage.com`).

**2. Invente la clave de cifrado.** Una frase de al menos 12 caracteres, por ejemplo cuatro palabras al azar. **Guárdela en un lugar seguro fuera del servidor** (un gestor de contraseñas o en papel, en la caja fuerte): sin ella, las copias no se pueden recuperar, ni siquiera con ayuda del proveedor.

**3. Agregue las variables.** En el panel de Hostinger, en el proyecto del **Administrador de Docker**, agregue estas variables de entorno; con la terminal, póngalas en el archivo `.env` junto a `docker-compose.yml`. Después vuelva a implementar el proyecto (o ejecute `docker compose up -d`); los datos se conservan.

```
RESPALDO_S3_URL=s3.us-west-004.backblazeb2.com
RESPALDO_S3_BUCKET=nombre-de-su-bucket
RESPALDO_S3_ACCESS_KEY=keyID o Access Key ID
RESPALDO_S3_SECRET_KEY=applicationKey o Secret Access Key
RESPALDO_CLAVE=la frase que inventó
```

La región se deduce de la dirección; si su proveedor la exige aparte, agregue `RESPALDO_S3_REGION`. Las copias quedan en la carpeta `jornada-libre/` del bucket (se cambia con `RESPALDO_S3_PREFIJO`).

**4. Compruébelo.** En *Bitácora y respaldo*, dé clic en **Crear respaldo ahora**. El recuadro debe decir *Copia cifrada fuera del servidor: activa* y el archivo `asistencia_….db.gz.cifrado` debe aparecer en el bucket. Si algo falla, el recuadro muestra lo que respondió el almacenamiento. Cada envío, exitoso o no, queda en la bitácora.

**Para recuperar una copia**, descárguela del bucket y descífrela. El resultado es un respaldo normal que se verifica y restaura como se explica arriba:

- Sin Docker: `npm run descifrar -- asistencia_….db.gz.cifrado` (pide la clave).
- Con Docker, en la carpeta donde descargó el archivo:
  ```bash
  docker run --rm -it --user root -v "$PWD:/x" ghcr.io/ricardodesahagun-droid/control-asistencia:1 node scripts/descifrar-respaldo.js /x/asistencia_….db.gz.cifrado
  ```

## 8. Seguridad: recomendaciones

- Use siempre HTTPS (con Docker ya está resuelto).
- Limite quién tiene acceso al servidor y a los datos (volumen `datos` o carpeta `data/`): ahí están los datos personales del personal.
- Dé el perfil de Administrador al menor número de personas posible. Recursos Humanos no necesita ser administrador.
- Dé de baja (no borre) a quien deje la empresa: sus registros se conservan y su acceso se bloquea.
- Mantenga el sistema actualizado: `docker compose pull && docker compose up -d` (sin Docker: `git pull && npm ci --omit=dev` y reinicie el servicio). Antes de actualizar, descargue un respaldo.
- Si un administrador pierde su contraseña: `docker compose exec app npm run crear-admin -- admin "Nombre"`.

## 9. Medidas de seguridad incluidas

| Medida | Detalle |
|---|---|
| Instalación | La configuración inicial pide un código de un solo uso que solo aparece en el registro del servidor, para que nadie más pueda crear la cuenta de administrador. |
| Contraseñas | Cifradas con scrypt y sal única. Mínimo 8 caracteres con letras y números. Cambio obligatorio en el primer ingreso. |
| Fuerza bruta | Bloqueo de la cuenta tras 5 intentos fallidos (15 min) y límite de intentos por IP. El mensaje de error es el mismo si el usuario no existe, si la contraseña es incorrecta o si la cuenta está bloqueada. |
| Sesiones | Cookie `HttpOnly`, `Secure` y `SameSite=Strict`; caducan por inactividad (30 min administración, 12 h trabajadores). Se cierran al cambiar la contraseña o el perfil. |
| CSRF | Token por sesión y validación de origen en toda petición que modifica datos. |
| Cabeceras | Política de seguridad de contenido estricta, sin scripts en línea, sin incrustación en otros sitios, HSTS con HTTPS. |
| Permisos | Cada operación se valida en el servidor según el perfil; un supervisor solo ve a su personal. |
| Datos | Consultas parametrizadas, validación de toda entrada, escape de toda salida, CSV protegido contra fórmulas maliciosas. |
| Evidencia | Registros y bitácora inmodificables en la base de datos, con cadena de sellos SHA-256 verificable. Las correcciones requieren dos personas: quien las solicita no puede autorizarlas. |
| Privacidad | Sin reconocimiento facial ni datos biométricos: la llave de acceso usa el desbloqueo del celular y esa información nunca sale de él; la fotografía opcional solo la ven Administración y RR. HH. y se borra sola. La ubicación solo se toma al momento de registrar, nunca de forma continua. El supervisor no ve la CURP, el domicilio ni las coordenadas de los registros hechos en casa: solo si fueron dentro o fuera del domicilio y a qué distancia. Administración y RR. HH. sí los ven. |
