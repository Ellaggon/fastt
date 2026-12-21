# Pendientes del proyecto

Status: active
Document type: canonical
Owner: Titular del proyecto y Engineering
Last verified: 2026-12-17
Scope: tareas pendientes priorizadas explicitamente por el titular; no es un inventario exhaustivo
Source of truth: decisiones del titular y fuentes vigentes enlazadas en cada tarea
Related code/tests: src/lib/email/sendTransactionalEmail.ts, tests/unit/transactional-email-brevo.test.ts
Review trigger: cambio de prioridad, resolucion de una tarea o preparacion de apertura externa

## Trabajo autorizado pendiente de ejecucion

- [x] **SUP-01: soporte y continuidad interna.** UI principal aprobada sin reservas/correo.
  Evidencia: `artifacts/beta-evidence/support-candidate-f1084484/hosted-support-flow.json`.
  Rollback: apagar flag y revertir app, conservar historial.
  Beta principal: una sesión proveedora abrió Soporte, recibió Forbidden en
  Administración y volvió a Soporte sin perder sesión. Avisos solo simulados.
  Contacto: canal restringido del titular, L-V 08-18 Bolivia; no hay suplente.
  Ensayo de mesa: atender dos confirmados con la lista mínima bajo custodia del
  proveedor; no aceptar la solicitud incierta ni reservas fuera de Fastt. Al
  recuperar, conciliar esa solicitud y el cupo antes de reabrir. No cerrar
  ventas por horario de soporte. Cierre y reapertura probados en Docker:
  `artifacts/beta-environments/auth-access-26621573-f68b-4a9e-bbc7-79d5736f410a/report.json`.
  No acredita caída real, cobertura externa ni envío de avisos de soporte.

- [ ] **Validar avisos alojados de soporte antes de operar con proveedores reales.**
  Probar entrega al buzón autorizado y rechazo de destinos ajenos, con MAIL-01
  resuelto. La bandeja sigue siendo el registro principal.

- [ ] **FIN-01: completar devengo y cobro de comision de tours.**
  Paso 5: no depende de AWS; ensayo local no acredita operacion real.
  Responsable: Engineering y titular/Finanzas para reglas comerciales.
  Conectar prestacion acreditada, cobro externo conciliado y base elegible no devuelta
  con el acuerdo aceptado de la reserva; no interpretar texto libre de base como formula.
  Ensayo local conectado aprobado: prestacion declarada, conciliacion revisada,
  calculo y registros sinteticos; no sustituye devengo contable ni factura fiscal.
  Prioridad operativa: conectar cierre/prestacion y registro de comprobante con conciliacion.
  Revision UI principal: `artifacts/beta-environments/main-beta-operational-review-2026-12-11.json`.
  Solo lectura; permisos por verificar.
  Tambien corregir retorno sin scope, vocabulario hotelero y acceso por teclado a cobros.
  Acreditacion y ciclo fiscal/bancario pendientes, sin dependencia de AWS.
  Inscripcion de linea no acredita aceptacion.
  Cierre: recorrido sintetico integrado con comision no-cero y exencion expresa, negativas
  por ausencia de prestacion/cobro/acuerdo, reintentos y trazabilidad hasta su registro final.
  No habilitar deuda ni dinero real automaticamente. Ver [evidencia del paso 5](../../certifications/platform/tour-operational-baseline-2026-12-09.md).

### Cobertura FIN-01 y continuidad para agentes

Alcance de ensayo aprobado por el titular el 2026-12-10: tasa ficticia del 1% sobre
el servicio efectivamente cobrado y no devuelto, excluyendo impuestos y cargos de
terceros. Solo local, sintetico y desechable: no cambia acuerdos reales, no habilita
deuda, emision fiscal ni movimientos bancarios. La evidencia anterior cubre exencion
cero; no trasladarla como prueba de esta ampliacion.

Evidencia del 2026-12-10: 50 casos locales (45 de decision y cinco de integracion),
contrato ficticio del 1%: `tests/financial/tour-commission-one-percent.test.ts` y
`step five:` de `tests/integration/tour-booking-e2e.test.ts`.
No acredita cierre comercial; limites en el certificado enlazado.

| Grupo | Variantes minimas | Resultado exigido |
| --- | --- | --- |
| F5-01 Cobro | Total, parcial, ausente, fallido, pendiente | Servicio elegible 100: comision 1; cobrado elegible 50: 0,50; sin cobro acreditado: no devengar. |
| F5-02 Base | Descuento, impuestos incluidos/separados, cargos de terceros, extras propios | Excluir partidas no elegibles sin descontarlas dos veces; desglose insuficiente bloquea calculo, no inventar asignaciones. |
| F5-03 Devolucion | Parcial, total, pendiente, posterior al devengo | Reducir solo servicio elegible devuelto; conservar original y ajuste trazable, sin ejecutar devoluciones reales. |
| F5-04 Prestacion | Realizada, pendiente, cancelada por cada actor, no-show | Asistencia no equivale a prestacion completada; sin evidencia o con excepcion, bloquear devengo automatico. |
| F5-05 Acuerdo | Aceptado al reservar, ausente, no aceptado, fuera de vigencia, exencion expresa, cambio posterior | Identidad/version/tasa congeladas y vigencia aplicable; no aplicar retroactivamente otro acuerdo ni convertir ausencia en cero. |
| F5-06 Moneda | Coincidencia, discrepancia, precision y redondeo | Sin conversion implicita; regla de redondeo explicita y pruebas de centavos/limites. |
| F5-07 Reintento | Respuesta perdida, duplicado, concurrencia, cambio de importe/referencia | Una obligacion/documento/registro por operacion; repeticion incompatible rechazada y auditoria conservada. |
| F5-08 Documento/cobro | Documento sintetico, referencia de cobro, pendiente, parcial, total, ajuste | Vincular base, acuerdo y operacion; emitir/registrar no equivale a pago bancario ni comprobante fiscal valido. |
| F5-09 Permisos | Viajero, proveedor ajeno, staff, gestor y administrador limitado | Solo autoridad prevista por comando; no elevar permisos ni sustituir IAM por correo permitido. |

Orden: verificar reglas; conectar devengo/documento/cobro sinteticos; ejecutar matriz
y regresiones; emitir dictamen sin declarar aprobados los alcances pendientes.

Cada corrida conserva identificador, fecha, entorno, commit base y huellas de cambios
sin commit, comando/dependencias, fixtures sin secretos, entrada/resultado esperado,
resultado real, pruebas omitidas, logs, fallos, limpieza e integridad. Cada caso debe
enlazar nombre/ruta de prueba y artefacto; estados: pendiente, aprobado, fallido o
bloqueado con causa. Conservar intentos fallidos y aprobados por separado; una prueba
unitaria no cierra integracion, UI, hosting ni entrega/cobro real.

Entrada para retomar: [indice de Tours](../tours/README.md), contrato vigente enlazado
alli, [procedimiento de beta](../../runbooks/private-beta-release.md) y certificacion
del paso 5 anterior. El indice descubre la evidencia; esta tarea define lo que sigue.
Actualizar la certificacion solo con corridas ejecutadas y referenciar desde aqui el
resultado final, exclusiones y siguiente trabajo. Si faltan artefactos, recuperarlos o
repetir: no reconstruir resultados de memoria ni sumar corridas historicas.

Resultado de la ampliacion: calculo en unidades menores enteras, redondeo half-up,
partidas explicitas sin conversion ni asignacion inferida; snapshots y referencias
con exclusion mutua por identidad. Corrida final:
`artifacts/beta-environments/auth-access-3d22e688-c586-47c9-a41d-360b0bb9b0b5/`.
Documento/cobro son referencias ficticias; no factura fiscal ni conexion bancaria.
Ajustes son reevaluaciones conservando el original, no asientos automaticos.
El circuito local lee fuentes persistidas y conserva desglose/asignaciones, huellas,
documento y cobros en auditoria de reserva. Paso 5 tecnico local completado;
FIN-01 sigue abierto solo para habilitacion operativa, UI y ciclo fiscal/contable.
Paso 6 local: devoluciones/disputas/ajustes conectados, 27 casos aprobados en
`auth-access-6c267780-0861-4fce-8b85-dc4048a60629`; original e historial preservados,
sin transferencias, notas fiscales ni resolucion externa de disputas.
Paso 7 integrado local: 94 casos aprobados en una DB nueva, paquete
`auth-access-4cc0e6f9-ac35-49b5-b1de-cde1074c0ff7`; no suma resultados historicos.
Dictamen y fuentes: [base operativa de tours](../../certifications/platform/tour-operational-baseline-2026-12-09.md).
FIN-02 y MAIL-02 cerrados en ensayo. Siguiente: interfaz FIN-01 y dictamen de
[beta interna](../../runbooks/private-beta-release.md). Para apertura real quedan
operación y contabilidad, DOC-01, MAIL-01 y evidencia bancaria FIN-03 según alcance.
No autoriza fondos ni ventas.

## Validacion alojada y tareas aplazadas

- [x] **Limpiar los Previews obsoletos de Fastt.** Retirados los 43 antiguos;
  queda el Preview estable, con inicio de sesion y retorno de recuperacion verificados.
  revisar Site URL y retornos de Auth (inicio, confirmacion y recuperacion) y enlaces del runbook.
  Conservar un Preview activo y protegido, con DB/Auth separados; mantener el anterior bloqueado
  solo si sirve para comparacion o reversión. Con aprobacion de borrado, retirar los demas y
  comprobar acceso y recuperacion en el activo, sin cambiar el dominio ni Auth de la beta principal.

- [x] **FIN-02: validar devoluciones, disputas y ajustes en el entorno alojado.**
  Prioridad: preparar ensayo en el Preview protegido, sin promover a Producción.
  Responsable: Engineering; titular autoriza candidata, destino, despliegue y efectos permitidos.
  Punto de partida: [certificacion local, paso 6](../../certifications/platform/tour-operational-baseline-2026-12-09.md),
  `tests/financial/tour-commission-adjustments.test.ts` y casos `step six:` de
  `tests/integration/tour-booking-e2e.test.ts`. Corrida local de referencia:
  `artifacts/beta-environments/auth-access-6c267780-0861-4fce-8b85-dc4048a60629/coverage-summary.json`.
  Es evidencia de 27 casos locales, no de interfaz, sesion o ejecucion alojadas.
  Entrada: identificar version y esquema compatibles, destinos efectivos, respaldo y rollback;
  mantener datos ficticios, dinero real desactivado, correo restringido y documentos personales fuera.
  Ejecucion: preparar comandos/interfaz aptos para el entorno objetivo y sus permisos;
  desplegar la candidata autorizada y recorrer con sesiones reales de prueba la devolucion
  parcial/total, pendiente/fallida, disputa abierta y ambas resoluciones, ajustes sucesivos,
  moneda/excesos, revision obsoleta y reintentos concurrentes. Verificar persistencia y auditoria
  originales, no solo respuestas HTTP; medir tiempos y comprobar errores visibles y limpieza.
  El endpoint `src/pages/api/internal/financial/tour-commission-rehearsal.ts` es solo local:
  no quitar sus barreras ni activar su flag remotamente para aparentar cobertura alojada.
  Reserva dedicada y acuerdo ficticio creados juntos con
  `src/scripts/seed-preview-tour-finance.ts`. Preview: propietario cerró y concilió
  100 BOB ficticios; devolución parcial de 40 BOB ajustó la comisión de 1 a 0,60 BOB.
  Reintento mantuvo un solo ajuste, original intacto y sin transferencia.
  Preview: devolución total dejó comisión cero; disputa bloqueó hasta resolverla.
  Pasaron rechazos por pendiente, moneda, exceso y huella obsoleta; concurrencia
  sin duplicados. Fallida dejó delta cero. Docker y Preview: repetir la misma
  revisión conserva fecha y ajuste. Preview retirado; auditoría intacta.
  Permisos Preview: ambos roles devolvieron 403; reserva con 4 ajustes y firewall restablecido.
  Cierre: evidencia nueva con deployment/fuentes, roles, escenarios, resultados, latencias,
  integridad y limpieza; ningun caso seleccionado omitido o fallido sin dictamen explicito.
  Mantener limite: saldo a favor y documento sintetico no acreditan transferencia ni nota fiscal.
  Avance del 2026-12-11: el titular autorizo elegir destino y ejecutar; beta principal en
  Produccion, `dpl_6oMxQpRv1L1XzqqwvbJHCQSn1EvF` promovida y dominio confirmado.
  Rollback: `dpl_HKK7ysm11bTQszDp8u5BpAmsoiZj`. Evidencia `beta-main-release-*`
  bajo `artifacts/beta-environments/`; smoke `v3`: 5/5; panel con sesion existente observado.
  Documentos/dinero/avisos/ensayo local apagados. No certifica reservas ni entrega de avisos.
  Sin fixtures principales ni nuevos roles; no sustituir operacion por ensayo.
  Preview: 158 tablas sin deriva; correo log, sin cron productivo. Cuenta confirmada y
  `/trips` verificados; una excepcion de hostname con Auth Vercel, antiguos bloqueados.
  Evidencia: `hosted-preview-*-2026-12-11.*` y `beta-main-candidate-preparation-2026-12-11.*`.
  Sin fixtures remotos nuevos ni reservas/correo certificados.

- [ ] **FIN-03: verificar devoluciones bancarias reales sin confundirlas con registros.**
  Prioridad: pendiente futuro; no hay autorizacion para mover dinero ni contratar un procesador.
  Responsable: titular/Finanzas define contrato y alcance; Engineering implementa lo aprobado.
  Contrato vigente: [activacion de dinero real](../../payments/live-money-activation.md).
  Fastt no procesa ni devuelve fondos de tours actualmente. Primero decidir si solo registrara
  evidencia de devolucion ejecutada por el proveedor, o si se propone cambiar ese rol comercial.
  Ruta de evidencia externa: aprobar acceso limitado a comprobantes/red bancaria del proveedor,
  conciliar importe, moneda, destinatario, fecha, referencia y estado definitivo contra cobro
  original y cotizacion aplicable; cubrir parcial/total, rechazo, pendiente, duplicados y reversos.
  Enmascarar datos bancarios; no incluir claves ni datos personales en logs/artefactos publicos.
  Ruta de ejecucion por Fastt, solo con decision posterior: aprobar paises, monedas, rail,
  reembolsos/disputas, costes actuales y controles legales; implementar y certificar adaptador
  en sandbox antes de solicitar una prueba real limitada con autorizacion y limites explicitos.
  No activar flags de dinero real por completar pruebas locales o FIN-02, ni asumir que verificar
  una cuenta bancaria concede permiso para reembolsar. Un webhook o un registro interno no bastan.
  Cierre: evidencia protegida del estado final confirmada por el rail/banco autorizado,
  conciliacion sin duplicados ni excesos y ajustes trazables de comision; registrar diferencias
  y pendientes. Cualquier documento fiscal requiere validacion independiente del regimen aplicable.

- [x] **MAIL-02: validar avisos de reserva en Preview aislado.**
  Estado: entrega, recuperacion, agotamiento y limpieza de fixtures dedicados aprobados.
  Responsable: Engineering; el titular autoriza candidata, destino y buzones de prueba.
  No requiere AWS por si mismo: necesita desplegar una candidata compatible en el hosting elegido,
  mantener destinatarios restringidos y comprobar confirmacion/cancelacion con reservas sinteticas.
  Verificar esquema existente, remitente, cuotas gratuitas actuales, cron autenticado y rollback
  antes de activar `FASTT_BOOKING_NOTIFICATIONS_ENABLED`; hoy permanece apagado por defecto.
  Cierre: evidencia nueva del envio desde esa version, recepcion visible, reintentos, recuperacion
  de bloqueos, agotamiento visible, ausencia de duplicacion por reintento y limpieza de fixtures.
  No certificar entrega exactamente una vez ante caida posterior a aceptacion remota.
  Depende de MAIL-01 antes de destinatarios reales; no habilitar terceros ni costes automaticamente.
  Contrato: [cancelacion y avisos](../tours/policies.md).
  Evidencia local y limites: [base operativa de tours](../../certifications/platform/tour-operational-baseline-2026-12-09.md).
  Avance del 2026-12-11: 23 casos vigentes de transporte/restriccion/probe aprobados en
  `artifacts/beta-environments/hosted-tours-mail-tests-current-2026-12-11.json`.
  Primer reporte contaminado por copias historicas: no contar 1334 como cobertura vigente.
  Preview: Schedule log aprobado. Cron operativo preparado, apagado; activacion pendiente.

- [ ] **OPS-01: evaluar GitHub Actions para ejecutar el respaldo diario sin laptop.**
  Prioridad: futura, aplazada por el titular; no migrar ni desactivar el programador local ahora.
  Responsable: Engineering; el titular autoriza transferencia de credenciales y cualquier coste.
  Conservar R2 privado como destino de las copias cifradas ya verificadas; evaluar solo el ejecutor.
  Revisar condiciones de uso, cuotas vigentes, Docker, horario de Bolivia y retrasos del programador.
  La seguridad local existente no acredita la del runner: limitar credenciales, proteger el codigo
  ejecutable y evitar secretos, datos o respaldos en logs y artefactos publicos.
  Cierre: corrida alojada completa con restauracion e integridad verificadas, custodia de claves,
  alertas de fallo y copia vencida, y reversión documentada; retirar launchd solo tras validar reemplazo.
  No sustituye el alojamiento del procesador documental.
  Procedimiento vigente: [respaldo y recuperacion](../../runbooks/beta-recovery.md).

- [ ] **DOC-01: alojar antivirus, PDF y OCR.**
  Aplazado por el titular: AWS no activado; Oracle tambien aplazado.
  Responsable: Engineering; el titular completa cualquier verificacion personal y decide costes.
  Retomar solo si se resuelve el registro o cambian sus condiciones; no repetir altas ni activar pago.
  Comprobar capacidad gratuita real, compatibilidad del contenedor y limites antes de desplegar.
  Cierre: ejecucion alojada verificada de antivirus, PDF y OCR con documentos sinteticos,
  archivos privados, reintentos, recuperacion y alertas, sin depender de la laptop.
  No bloquea desarrollo ni ensayos sinteticos de reservas/soporte/finanzas;
  si bloquea documentos reales y alta que los exija. No simular aprobaciones.
  Contrato: [despliegue documental](../../runbooks/document-processing-deployment.md).
  Alternativas y restricciones: [servicios de Fastt](./service-landscape.md).
  AWS es otra candidata pendiente de confirmar activacion y beneficios gratuitos reales;
  entrar a su consola no acredita capacidad ni saldo. No crear recursos hasta comprobarlo.
  La dependencia es un ejecutor compatible para el contenedor, no Oracle ni AWS en particular.

- [ ] **MAIL-01: autenticar el remitente de correo transaccional.**
  Aplazada por el titular hasta después de la beta interna; falta dominio controlado.
  Responsable: Engineering; el titular decide cualquier dominio o coste, sin contratacion automatica.
  Retomar antes de habilitar correo para proveedores reales.
  Revisar el remitente temporal admitido por Brevo o un dominio bajo control del titular;
  no inventar direcciones ni desactivar protecciones del destinatario.
  Cierre: verificar autenticacion del mensaje recibido y ausencia de la advertencia actual,
  conservando evidencia del entorno y remitente utilizados. Recepcion no equivale a autenticacion.
  Contexto y evidencia: [servicios de Fastt](./service-landscape.md).

## Mantenimiento

Registrar aqui tareas accionables, no informes de sesion ni copias de especificaciones.
Actualizar estado y prioridad al decidir el titular. Al completar una tarea, conservar
solo la referencia al cambio o evidencia que demuestra su cierre y retirar detalles obsoletos.
