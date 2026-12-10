# Pendientes del proyecto

Status: active
Document type: canonical
Owner: Titular del proyecto y Engineering
Last verified: 2026-12-09
Scope: tareas pendientes priorizadas explicitamente por el titular; no es un inventario exhaustivo
Source of truth: decisiones del titular y fuentes vigentes enlazadas en cada tarea
Related code/tests: src/lib/email/sendTransactionalEmail.ts, tests/unit/transactional-email-brevo.test.ts
Review trigger: cambio de prioridad, resolucion de una tarea o preparacion de apertura externa

## Tareas aplazadas

- [ ] **FIN-01: completar devengo y cobro de comision de tours.**
  Detectado en el paso 5; no es una dependencia de AWS ni queda certificado por el ensayo local.
  Responsable: Engineering y titular/Finanzas para reglas comerciales.
  Conectar prestacion acreditada, cobro externo conciliado y base elegible no devuelta
  con el acuerdo aceptado de la reserva; no interpretar texto libre de base como formula.
  Hoy el snapshot contractual tiene comando interno probado, pero no un recorrido completo
  de devengo, factura y cobro de comision. Inscripcion de linea no acredita aceptacion.
  Cierre: recorrido sintetico integrado con comision no-cero y exencion expresa, negativas
  por ausencia de prestacion/cobro/acuerdo, reintentos y trazabilidad hasta su registro final.
  No habilitar deuda ni dinero real automaticamente. Ver [evidencia del paso 5](../../certifications/platform/tour-operational-baseline-2026-12-09.md).

- [ ] **MAIL-02: validar avisos de reserva en el entorno alojado.**
  Prioridad: aplazada por el titular; implementacion y ensayo local no acreditan entrega alojada.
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

- [ ] **DOC-01: reevaluar Oracle Always Free para el procesador documental.**
  Prioridad: aplazada por el titular tras rechazos del registro con metodo de pago.
  Responsable: Engineering; el titular completa cualquier verificacion personal y decide costes.
  Retomar solo si se resuelve el registro o cambian sus condiciones; no repetir altas ni activar pago.
  Comprobar capacidad gratuita real, compatibilidad del contenedor y limites antes de desplegar.
  Cierre: ejecucion alojada verificada de antivirus, PDF y OCR con documentos sinteticos,
  archivos privados, reintentos, recuperacion y alertas, sin depender de la laptop.
  Aplazar Oracle no cierra el requisito de procesamiento documental alojado de la beta.
  Contrato: [despliegue documental](../../runbooks/document-processing-deployment.md).
  Alternativas y restricciones: [servicios de Fastt](./service-landscape.md).
  AWS es otra candidata pendiente de confirmar activacion y beneficios gratuitos reales;
  entrar a su consola no acredita capacidad ni saldo. No crear recursos hasta comprobarlo.
  La dependencia es un ejecutor compatible para el contenedor, no Oracle ni AWS en particular.

- [ ] **MAIL-01: autenticar el remitente de correo transaccional.**
  Prioridad: aplazada por el titular; no bloquea pruebas internas controladas.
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
