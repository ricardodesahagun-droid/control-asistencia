// Textos base. Cada empresa debe revisarlos con su asesor legal y ajustarlos en Configuración.

export const AVISO_PRIVACIDAD = `AVISO DE PRIVACIDAD INTEGRAL PARA TRABAJADORES

{{EMPRESA}}, con domicilio en {{DOMICILIO}}, es responsable del tratamiento de sus datos personales conforme a la Ley Federal de Protección de Datos Personales en Posesión de los Particulares.

DATOS QUE SE RECABAN
- Identificación: nombre, número de empleado, CURP y puesto, que las disposiciones de la Secretaría del Trabajo y Previsión Social piden en cada registro.
- Registro de jornada: fecha y hora de entrada y salida, periodos de descanso, horas ordinarias y extraordinarias, incidencias (permisos, vacaciones, incapacidades, comisiones y otras) y lugar del registro (centro de trabajo, en ruta o domicilio de teletrabajo).
- Solo para personal en home office: el domicilio donde realiza el teletrabajo, que se usa únicamente para validar que el registro se hace desde ahí.
- Ubicación geográfica (GPS) ÚNICAMENTE en el momento en que usted registra su entrada o salida. El sistema NO rastrea su ubicación en ningún otro momento.
- Datos técnicos del registro: dirección IP y tipo de dispositivo/navegador.
- Si registra sin conexión a internet: la hora que marcaba su celular. El registro se guarda temporalmente en su celular y se borra de ahí en cuanto se envía al sistema.
- Solo si la empresa lo activa para su modalidad de trabajo: una fotografía tomada con la cámara de su celular en el momento del registro. La ven únicamente Administración y Recursos Humanos, no se procesa con reconocimiento facial y se borra automáticamente al cumplirse el plazo fijado por la empresa.
- Solo si la empresa lo activa: la llave pública de la llave de acceso de su celular. Al registrar, su celular le pide su huella, rostro o PIN; esa información nunca sale de su celular y el sistema no la recibe.
El sistema no recaba ni almacena huellas, plantillas faciales ni otros datos biométricos.

FINALIDADES
1. Cumplir la obligación de registrar electrónicamente la jornada laboral (artículo 132, fracción XXXIV, de la Ley Federal del Trabajo) y entregar dichos registros a la autoridad laboral cuando los solicite.
2. Verificar que el registro se realice en el lugar de trabajo acordado: el centro de trabajo asignado o, en teletrabajo, el domicilio registrado. Para personal sin lugar fijo de trabajo (en ruta), documentar dónde inicia y termina la jornada.
3. Administrar asistencia, incidencias, horas extraordinarias y nómina.
4. En su caso, confirmar que quien registra la entrada o salida es el propio trabajador (llave de acceso del celular o fotografía del registro).

TRANSFERENCIAS
Sus datos podrán ser entregados a la Secretaría del Trabajo y Previsión Social, autoridades jurisdiccionales y demás autoridades competentes cuando lo requieran conforme a la ley.

MEDIDAS DE SEGURIDAD
Acceso restringido por roles, contraseñas cifradas, conexión cifrada (HTTPS), registros inalterables con bitácora de auditoría y respaldos periódicos.

CONSERVACIÓN
Los registros de jornada se conservan durante la relación laboral y al menos un año después de que termine, conforme a las disposiciones de la Secretaría del Trabajo y Previsión Social.

DERECHOS ARCO
Usted puede ejercer sus derechos de Acceso, Rectificación, Cancelación y Oposición dirigiendo una solicitud al área de Recursos Humanos. Los registros de jornada no podrán cancelarse mientras exista la obligación legal de conservarlos.

CAMBIOS AL AVISO
Cualquier cambio a este aviso le será notificado a través de este mismo sistema y se le solicitará aceptarlo nuevamente.`;

export const ACUERDO_REGISTRO = `ACUERDO SOBRE EL MECANISMO DE REGISTRO ELECTRÓNICO DE LA JORNADA

Que celebran {{EMPRESA}} ("la Empresa") y el trabajador que acepta electrónicamente el presente documento ("el Trabajador"), con fundamento en el artículo 132, fracción XXXIV, de la Ley Federal del Trabajo.

PRIMERA. Mecanismo. Las partes acuerdan que el registro de la hora de inicio y de terminación de la jornada, así como de la salida y el regreso de los periodos de descanso cuando el Trabajador salga del lugar de trabajo, se realizará mediante este sistema electrónico, desde el dispositivo del Trabajador, con su número de empleado y contraseña personal e intransferible, capturando la ubicación GPS únicamente en el momento del registro. La modalidad del Trabajador (presencial, en ruta o home office) queda indicada en el sistema; en home office la ubicación se compara con el domicilio de teletrabajo acordado. Si el Trabajador labora en más de una modalidad, registra su jornada en cada una.

SEGUNDA. Hora oficial. La fecha y hora de cada registro es la del servidor del sistema, no la del dispositivo del Trabajador, salvo en el registro sin conexión previsto en la cláusula QUINTA.

TERCERA. Inalterabilidad. Los registros no pueden borrarse ni modificarse. Cualquier corrección se realiza mediante una solicitud justificada que conserva el registro original e indica quién la autorizó, cuándo y por qué.

CUARTA. Consulta. El Trabajador puede consultar en todo momento su historial de registros y jornadas en el propio sistema, y solicitar las aclaraciones y correcciones que procedan dentro del plazo de 15 días que señalan las disposiciones de la Secretaría del Trabajo y Previsión Social.

QUINTA. Registro sin conexión y omisiones. Si al registrar no hay conexión a internet, el sistema guarda el registro en el dispositivo del Trabajador con la hora del dispositivo, ajustada con su diferencia conocida contra el servidor, y lo envía en cuanto se recupera la conexión. Ese registro conserva su hora original, la hora sin ajustar del dispositivo y la hora en que llegó al servidor, y queda identificado como registro sin conexión para su revisión. El Trabajador no debe cerrar su sesión mientras tenga registros pendientes de envío. Si por cualquier otra falla del sistema, del dispositivo o de la energía no fuera posible registrar, el Trabajador deberá informarlo a su supervisor o a Recursos Humanos a la brevedad para que se documente la corrección.

SEXTA. Confidencialidad. El Trabajador se obliga a no compartir su contraseña. El registro realizado con sus credenciales se presume realizado por él.

SÉPTIMA. Teletrabajo. Para el Trabajador en home office, el registro de entrada y salida delimita su jornada y sirve también para respetar su derecho a la desconexión al término de ella (artículo 330-E de la Ley Federal del Trabajo).

OCTAVA. Valor probatorio. Las partes reconocen que los registros generados conforme a este acuerdo constituyen el registro electrónico de la jornada previsto en la Ley Federal del Trabajo.

La aceptación electrónica de este acuerdo queda registrada con fecha, hora, dirección IP y versión del documento.`;

export function rellenar(texto, empresa) {
  return texto
    .replaceAll('{{EMPRESA}}', empresa.nombre || '[NOMBRE DE LA EMPRESA]')
    .replaceAll('{{DOMICILIO}}', empresa.domicilio || '[DOMICILIO]');
}
