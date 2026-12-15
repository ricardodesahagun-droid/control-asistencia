# Cómo contribuir

Gracias por querer mejorar este proyecto. Es gratuito y abierto para que cualquier empresa en México pueda cumplir con el registro electrónico de jornada sin pagar licencias.

## Formas de ayudar

- **Probarlo y reportar fallas.** Abra un [reporte de falla](../../issues/new/choose) con los pasos para reproducirla, qué esperaba que pasara y qué pasó. Si es en el celular, diga el modelo y el navegador.
- **Proponer mejoras.** Cuéntenos qué necesita su empresa o su giro. Antes de escribir código para un cambio grande, abra una propuesta para comentarlo.
- **Revisar los textos legales.** Si es abogado laboralista o especialista en protección de datos, sus comentarios sobre el aviso de privacidad y el acuerdo de registro (en `server/plantillas.js`) valen muchísimo.
- **Mejorar la documentación.** Instrucciones más claras ayudan a quien no es técnico.

## Preparar el entorno

Requisitos: Node.js 22.13 o más reciente.

```bash
npm install
npm run demo    # datos de ejemplo
npm run dev     # reinicia el servidor al guardar cambios
npm test        # pruebas automáticas
```

## Reglas del proyecto

- **Sin dependencias nuevas** salvo que sean indispensables. El sistema debe poder instalarse sin compilar nada.
- **Los registros nunca se modifican ni se borran.** Cualquier cambio que toque `checadas`, `correcciones` o `bitacora` debe conservar el dato original y la cadena de sellos. Si cambia cómo se calcula un sello, los registros anteriores deben seguir verificándose.
- **Seguridad primero.** Toda ruta nueva valida permisos en el servidor, usa consultas parametrizadas y valida la entrada. En el navegador, use la plantilla `html` de `public/js/ui.js`, que escapa todo valor.
- **Privacidad.** No agregue rastreo continuo de ubicación, biométricos ni envío de datos a terceros.
- **Textos en español claro**, pensados para personal de Recursos Humanos y trabajadores, no para programadores.
- **Agregue o actualice pruebas** en `test/` para lo que cambie, y verifique que `npm test` pase.

## Enviar un cambio

1. Haga un fork y cree una rama con un nombre descriptivo (`mejora/reporte-mensual`, `falla/turno-nocturno`).
2. Haga sus cambios con pruebas.
3. Abra un pull request explicando qué cambia y por qué. Si cambia la interfaz, incluya una captura.

Al participar, acepta seguir el [Código de conducta](CODE_OF_CONDUCT.md).
