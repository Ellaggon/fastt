# Base de certificacion operativa de tours

Status: partial
Document type: certification
Owner: Engineering / titular de Fastt
Last verified: 2026-12-10
Scope: fase 4, pasos 1 a 7; evidencia local sintetica, no certificacion alojada ni cobro real
Source of truth: paquetes locales identificados abajo, codigo candidato y fuentes historicas enlazadas
Related code/tests: scripts/beta-release-evidence.mjs, scripts/beta-release-evidence.test.mjs, tests/integration/tour-booking-e2e.test.ts, tests/financial/commission-agreement.test.ts
Review trigger: cambio de candidata, alcance, entorno, pruebas o disponibilidad del procesamiento documental

## Alcance y limites

El titular autorizo comenzar por tours y ejecutar el paso uno de la hoja de ruta:
fijar alcance, version y escenarios. Mercado Bolivia, beta tecnica sintetica, pago
externo simulado. No incluye alojamiento, dinero real, documentos personales,
condiciones comerciales reales aprobadas ni apertura comercial.

La candidata local es `0483abe6de12c877f1065929a8bc1802a47d6c5b`, arbol
`e6961aed69a960021a5067b27023f9afff0ed45f`. El trabajo estaba limpio antes de capturar.
No se ha vuelto a comprobar que este commit sea el deployment de Produccion.
La aprobacion de este analisis no autoriza publicar otra version.

## Organizacion y reproduccion

Procedimiento vigente: [version y evidencia](../../runbooks/beta-release-evidence.md).
Puertas de apertura: [beta privada](../../runbooks/private-beta-release.md).
La matriz conserva fuentes, pruebas, dependencias, brechas y criterios.
Responsable: Engineering; decisiones comerciales: titular.

Paquetes bajo `artifacts/beta-evidence/`, excluidos de Git:

| Paquete | Resultado y uso |
| --- | --- |
| `phase-four-step-one-0483abe6` | Intento offline fallido por dependencia ausente; conservar, no sumar como aprobado. |
| `phase-four-step-one-0483abe6-online` | Segundo intento independiente, dependencias fijadas descargadas sin scripts de instalacion. |

Cada paquete conserva identidad en `snapshot.json`, 3048 fuentes en `source.tar`
y `source/`, matriz en `plan.json`, ejecutor en `tooling/` y resultados/huellas
en `results/`, `results.json` y `checksums.json`. Sin credenciales operativas.

Archivo de fuentes del segundo intento, SHA-256:
`8b2917f67b5fa903781c8ffaaaa6fa64d34e092167b398fa8ece655d209a2c79`.

```sh
node scripts/beta-release-evidence.mjs verify artifacts/beta-evidence/phase-four-step-one-0483abe6-online
node scripts/beta-release-evidence.mjs measure artifacts/beta-evidence/phase-four-step-one-0483abe6-online
```

`phaseOneTechnicalComplete` no certifica la fase 4. Artefactos locales, sin custodia
externa acreditada: recuperar originales o repetir sin sobrescribir intentos.

## Matriz de escenarios

La matriz inicial identifica doce escenarios; las secciones de cada ensayo precisan
la cobertura local obtenida. Codigo y pruebas estaticas no certifican operacion alojada.

| Escenario | Resultado local y limite vigente | Evidencia / pendiente |
| --- | --- | --- |
| Elegibilidad/publicacion | Solo fixture/preflight; documentos y elegibilidad alojada no certificados. | 2 / DOC-01 |
| Precio/moneda/politicas | Snapshots/rechazos aprobados en integracion, no alojados. | 3, 7 / FIN-02 |
| Concurrencia/cupo | Ultimo cupo y liberacion al cancelar aprobados; no prueba de carga. | 3, 7 |
| Expiracion/liberacion | Carrera y liberacion unica aprobadas; no todas las intercalaciones. | 3, 7 |
| Confirmacion/reintento | Reserva/linea/locks sin duplicados; sin captura bancaria. | 3, 7 / FIN-03 |
| Voucher/permisos | Consultas por propietario y estados aprobados; no UI alojada. | 4, 7 / FIN-02 |
| Prestacion/ausencia | Comandos y evidencia declarada; no acreditacion independiente. | 4, 7 / FIN-01 |
| Cancelacion por actor | Cupo/voucher/auditoria y log aprobados; no recepcion de correo. | 4, 7 / MAIL-02 |
| Cobro externo/conciliacion | Registros/revision enlazados; no banco ni interfaz alojada. | 5, 7 / FIN-02, FIN-03 |
| Comision/acuerdo | Acuerdo congelado/1% ficticio probado; no factura ni deuda exigible. | 5, 7 / FIN-01 |
| Devolucion/disputa/ajuste | Historial y reintentos aprobados; no transferencia ni arbitraje real. | 6, 7 / FIN-03 |
| Permisos financieros | Negativas runtime con Auth simulado; Auth real basico separado. | 2, 7 / FIN-02 |

Los numeros corresponden a la hoja de ruta de siete pasos acordada en la conversacion,
no a los numeros de fases del plan historico. La finalizacion corresponde al paso 7.

## Medicion inicial y evidencia historica

Paso 1: 3048 fuentes, 12 escenarios trazados y 5/5 indicadores del capturador.
Diez pruebas de herramientas y diez regresiones de contratos se conservan separadas.
Tipos: 2652 archivos, cero errores, ocho advertencias y 293 hints; sin build.
Runtime Node 24.4.1 / pnpm 9.15.4, no acredita Node 22.12.0 recomendado.
No hubo DB/Auth ni pruebas operativas en ese paso.

Las certificaciones de [finanzas](../financial/booking-payment-commission-cancellation-2026-09-28.md)
y [reservas](../tours/booking-flow-2026-09.md) son historicas, no corridas actuales.
El codigo actual ya recibe linea/version de acuerdo en comisiones; falta su ciclo integrado.
La comparacion de 130 rutas con `536afdbca9c2219a0f6b54e322f75e2d0748c096`
no identifica el arbol certificado en septiembre. Fuentes y diferencias completas estan
en `snapshot.json`. La fase 3 conserva el bloqueo documental y no se autoriza apertura.

## Paso 2: preparacion local ejecutada

Paso 2: fixtures autorizados en DB/Auth nuevos desechables, nunca operativos.
Ejecutor `scripts/beta-auth-access-drill.mjs --tour-rehearsal`, sin portal;
helper/tests `scripts/beta-tour-rehearsal{,.test}.mjs`, seis huellas posteriores a la base.

Evidencias locales independientes, cada una en `artifacts/beta-environments/`:

- `auth-access-e3bb1940-1415-40f0-bc95-bae8796de69b/report.json`: primer ensayo aprobado.
- `auth-access-1a58f817-2b0b-4b60-99e8-4119d33ff6cc/report.json`: repeticion final aprobada
  con huellas de fuentes; inicio 23:37:14 UTC, fin 23:37:28 UTC del 9 de diciembre.

Preparacion: DB/GoTrue desechables en loopback, sin `.env` operativo. Once controles
Auth/permisos aprobados: negativas anonimo/token/clave, proveedor sin Admin, revisor
sin negocio y ambos sin desembolsos. Nueve controles de fixture: borrador interno,
ventas apagadas, dos cupos, 100 BOB ficticios y sin reservas/pagos/documentos.
Correo log, sin credenciales externas; cuatro tests Node y ESLint aprobados.
Limpieza confirmada por etiqueta: cero contenedores y redes restantes.

`phaseTwoComplete=false` pertenece a recuperacion; para este paso consultar
`tourRehearsal.stepTwoPassed=true`, resultado y limpieza.

Limites: sin portal, R2, SMTP, MFA, documentos ni condiciones comerciales aprobadas.
La red Docker no bloquea todo egreso; la contencion es por destinos locales y ausencia
de secretos externos. Auth usa usuarios sinteticos autoconfirmados; BOB es un fixture.

Dictamen: paso 2 aprobado para preparar reservas locales; fixtures anteriores eliminados.

## Paso 3: reservas locales ejecutadas

Suite `tests/integration/tour-booking-e2e.test.ts`, incluidos sus cinco casos previos.
Modo `--tour-reservations`; ejecutor/tests `scripts/beta-tour-reservations{,.test}.mjs`.
Fuentes sin commit indexadas por corrida, no el deployment productivo.

Corridas locales bajo `artifacts/beta-environments/`, sin mezclar resultados:

| Directorio | Resultado |
| --- | --- |
| `auth-access-4d0fc1f0-411a-4cfd-84a7-20945e8f8c50` | Fallo conservado: liberacion de cupo usa SQL incompatible y una asercion nueva compara categoria incorrecta. |
| `auth-access-09e7f579-d407-4041-aac7-414432d0735c` | Ocho casos aprobados tras correccion; no incluye la nueva carrera explicita de expiracion. |
| `auth-access-f74b6a5b-8100-4191-9d0f-a882229ca8e8` | Nueve casos aprobados, cero omitidos; conserva tambien los intentos adicionales de tipos. |
| `auth-access-390c14ce-f3e9-4c2f-b0f8-99224d755239` | Repeticion final tras formato: nueve aprobados, fuente indexada y limpieza confirmada. |

Defecto de producto: `InventoryHoldRepository.releaseHold` utilizaba `max(0, valor)`
como funcion escalar, inexistente en PostgreSQL. Se sustituyo solo por
`greatest(0, valor)`. La prueba de politicas se ajusto al contrato real de categorias
en minusculas; ese fallo era de la asercion, no evidencia de perdida de politicas.

Cobertura: competencia por ultimo cupo, liberacion unica al vencer, carrera de
limpieza/confirmacion ya vencida, snapshots inmutables ante cambios y reintento
con una reserva/linea/lock sin pago. Pasan los cinco casos previos de acuerdos,
compatibilidad y busqueda/hold/confirmacion por salida. No es carga ni todas las
intercalaciones del instante exacto de vencimiento; consultar casos en cada JSON.

PostgreSQL nuevo sintetico; Auth simulado en Vitest, real local en preflight separado,
no navegador E2E. Fixtures USD/catalogo internos, no publicacion ni cambio comercial.
Controles de preparacion anteriores a las reservas, no estado posterior a Vitest.

Vitest: 11,9 segundos locales; 2815 fuentes verificadas, dependencias locales,
sin configuracion operativa ni recursos restantes. Tipos en `f74b6a5b`:
dos copias incompletas fallidas conservadas; `typecheck-v2.json` completo,
cero errores, ocho advertencias, 293 hints. Sin build ni certificacion alojada.

Validacion adicional: seis pruebas de herramientas sin omitidas y ESLint de los
archivos afectados aprobados. La correccion SQL no se desplego en Produccion.

Dictamen: paso 3 aprobado en su alcance de integracion local. Cuatro escenarios de
la matriz tienen evidencia local delimitada: precio/politicas, ultimo cupo, vencimiento
y reintento de confirmacion. No se declaran 12/12 escenarios operativos certificados.
Siguiente: paso 4, operacion, cancelacion por actor y comunicaciones. Sigue pendiente
la certificacion alojada con documentos obligatorios de fase 3.

## Paso 4: operacion y ampliacion local

Ejecutor: `--tour-operations`, segun el runbook enlazado. Bajo
`artifacts/beta-environments/`, cada directorio `auth-access-` conserva su intento:

| Sufijo de directorio | Resultado independiente |
| --- | --- |
| `6297afe4-c26d-4014-b441-1334661ae532` | Fallo: no-show cambia fecha, cancelacion sobrescribe auditoria y asercion espera 401 en vez de 403. |
| `a61e56a4-74ba-4115-a180-b712c4f5c787` | Fallo de asercion: nombre incorrecto de contador de inventario. |
| `8192d821-617d-47c0-a879-2f394359f889` | Fallo real: cancelar elimina lock sin decrementar cupo. |
| `0b352368-2caf-45bd-90ac-74e8bb461e1f` | Seis tests pasan; ejecutor rechaza por contar casos filtrados. No aceptar como corrida final. |
| `3bd4de24-5892-4e05-9628-731e9519c567` | Base parcial: seis seleccionados aprobados; nueve de reservas filtrados intencionalmente. |
| `b84e5a9e-3c01-4e6e-a5d7-e54e45b41083` | Regresion separada: nueve reservas aprobadas; cuatro de operaciones filtrados. |
| `8a0b4398-aefa-4243-bb48-0b67096c25a5` | Primera ampliacion: ocho operaciones aprobadas, cancelacion del viajero y avisos locales. |
| `c82b17e4-027f-4998-bebf-64f6e6d045d3` | Ocho operaciones aprobadas incluyendo cotizacion vencida y recuperacion de avisos interrumpidos. |
| `d1ef308f-a43d-4be1-853b-3690216e45a9` | Regresion posterior independiente: nueve reservas aprobadas. |

Correcciones locales, no desplegadas: no-show conserva fecha/actor al reintentar;
cancelacion reutiliza cotizacion y auditoria originales y rechaza cambio de motivo;
elimina locks y decrementa su cantidad dentro de la misma transaccion. Una reserva
cancelada sin auditoria recuperable requiere revision manual, no otra decision financiera.

Cobertura base: asistencia, nota, no-show y cancelacion por proveedor; permisos entre
negocios, voucher emitido/usado/anulado, cupo, ledger unico y ausencia de pagos.
La consulta del viajero no revela notas ni reservas ajenas. Pasan regresiones previas
de cancelacion financiera y matriz de check-in.

Ampliacion: 2820 fuentes verificadas y limpieza. `c82b17e4/typecheck-v2.json`:
cero errores, ocho advertencias, 294 hints; siete controles del ejecutor y ESLint
aprobados. Sin configuracion operativa; no sumar corridas independientes.

La ampliacion reutiliza la cancelacion en `executeBookingCancellation`: el viajero
solo consulta y confirma su reserva con cotizacion vigente y motivo fijo. Se prueban
anonimo, otro usuario, origen ajeno, manipulacion de campos, cotizacion desconocida
y vencida, preview sin ledger y reintento sin duplicar.

Revision visual local en LibreWolf: `auth-access-ba116834-51ce-4aff-acaa-6a021e4a7b6a/`.
`browser-observation.json` conserva controles y hash: dialogo, cotizacion, bloqueo
durante carga, Escape/foco, conservar sin cancelar y confirmacion con voucher anulado.
Se corrigieron mensaje contradictorio, codigo de presentacion y etiqueta de estado.
Solo desktop; movil no certificado. Fallos previos de permisos del ensayo conservados,
no aprobados. Recursos finales retirados; guardrails separados: 151 en 30 archivos.
Repetir con `--tour-browser` (20 min maximo).

Avisos de confirmacion/cancelacion para viajero y owner usan `DomainEventOutbox`
en la transaccion, sin tablas nuevas. Se prueban fallo de transporte, reintento,
bloqueo vencido, limite de intentos, deduplicacion y aislamiento del publicador de
cumplimiento. Log se registra como `logged`, nunca como entrega. Contrato y operacion:
[politicas](../../domains/tours/policies.md), seccion Cancelacion de una reserva propia.

Dictamen: integracion local ampliada aprobada; no cierra aceptacion alojada. Sin
deploy, correo externo, horario cron nuevo ni cambios productivos. Avisos apagados
por defecto; activar requiere probar transporte, destinatarios, remitente y horario.
No acredita todas las carreras concurrentes, limites horarios de no-show, prestacion
finalizada, UI alojada ni devolucion ejecutada. Puede prepararse el paso 5 local.

## Paso 5: evidencia financiera local

Modo `--tour-finance`, ejecutor aislado. Historico inicial (exencion cero):
`auth-access-df9ecb23-62bb-415c-9eeb-6c16ac8e9e60`, tres casos aprobados.
Permisos, referencias y conciliacion probados; no acreditaba base no-cero ni ciclo
conectado. Intentos anteriores conservados en artefactos, no sumados como cobertura.
La ampliacion siguiente reemplaza ese limite tecnico, no autoriza deuda exigible.

## Ampliacion del 1%: 2026-12-10

Fuentes: `src/modules/financial/domain/tour-commission-assessment.ts`,
`tests/financial/tour-commission-one-percent.test.ts` y casos `step five:` del E2E.
Paquetes `auth-access-` bajo `artifacts/beta-environments/`, sin sumar intentos:
`a1c112be-7ab4-4c62-b597-637d99de5c2c` fallo de fixture por token compartido;
`cc549a13-2d48-4922-813b-58c7c9828c95` 49 aprobados, cobertura por grupo en
`coverage-summary.json`; `3d22e688-c586-47c9-a41d-360b0bb9b0b5` circuito conectado,
50 aprobados (45 decisiones y cinco integraciones), sin omitir seleccionados.
JSON/log/indices conservan casos y fuentes; intentos intermedios no eliminados.

F5-01..09: cobros, partidas/descuentos/impuestos, refunds, prestacion, acuerdo,
moneda/redondeo entero half-up, reintentos/concurrencia, documento/cobro y permisos.
USD 80 generan USD 0,80; dos registros USD 0,40 completan el importe. Locks
evitan snapshots/referencias duplicados; cambios incompatibles se rechazan.
El circuito conectado lee fuentes persistidas, exige conciliacion revisada y
prestacion declarada tras asistencia/fecha prevista; conserva desglose, asignaciones
y huella en auditoria. Fuentes modificadas invalidan el calculo. Sin tablas nuevas.
Endpoint y reproduccion: [runbook](../../runbooks/private-beta-release.md), finanzas.
Solo gestor autorizado, HTTP/DB loopback y flag apagado por defecto. No es UI/hosting.
Paso 5 tecnico sintetico conectado aprobado; no acredita prestacion independiente,
factura fiscal, dinero bancario ni deuda exigible. Refund posterior conserva original
sin asiento automatico. FIN-01 retiene habilitacion operativa/UI y ciclo fiscal.
Regresiones: `ba311197-28a7-4e3f-af44-da888b24a683` nueve reservas y
`7f4854bf-262f-4c2e-93e2-b8c3c5830e57` ocho operaciones. Ejecutores: ocho controles.
Tipos: `ca5a8a9d-6a22-4b7c-b105-33ac9d5a7dec/typecheck-v3.json`, cero errores,
ocho advertencias y 298 hints; intento v2 fallido conservado. Lint/documentacion
aprobados; 2824 fuentes verificadas por corrida y recursos propios retirados.

## Paso 6: devoluciones, disputas y ajustes locales

Modo `--tour-refunds`; fuentes: casos `step six:` del E2E,
`tests/financial/tour-commission-adjustments.test.ts` y mismo endpoint de ensayo.
Paquetes `auth-access-`: `27811fd0-d7c4-4987-98e7-19da3afdb11a` fallo de replay
concurrente por orden JSON; `091e1e91-27d7-4b9e-b57a-edfd434edcb5` 27 intermedios;
`6c267780-0861-4fce-8b85-dc4048a60629` final, 27 aprobados (21 decisiones, seis
integraciones), sin omitir seleccionados. Huellas canonicas corrigen el replay.
F6-01 parcial/total/impuestos/saldos; F6-02 pendiente/fallida/exceso; F6-03 disputa
abierta/aceptada/desestimada; F6-04 acuerdo/moneda/importes; F6-05 cancelacion y
ledger sin transferencia; F6-06 repeticion y cadena de ajustes. Permisos y revision
obsoleta probados en integracion. Dos llamadas concurrentes producen un solo ajuste.
La comision original permanece inmutable; cada ajuste guarda entradas, fuentes,
actor y diferencia. USD 80 devueltos en dos tramos reducen comision USD 0,80 a cero;
el saldo a favor no ejecuta transferencia ni genera nota fiscal. Disputas conservan
resolucion; cerrarlas no crea devolucion ni permite reabrirlas mediante un replay.
Tras ajustar, nuevos cobros/documentos requieren revision manual, no automatismo.
Dictamen: paso 6 tecnico local aprobado; no acredita UI/hosting, arbitraje real,
prestacion independiente, banco ni asiento fiscal/contable. Paso 7 registrado abajo.
Regresiones: `d46a65bc-710b-43a2-9d8c-bf93e2b458d9` 50 financieras,
`f8c9e362-ca7f-42af-bcfa-3b0a7a8a6e3a` ocho operaciones y
`f69122d3-eb28-429a-9b95-ab4ab4df620c` nueve reservas; nueve controles del ejecutor.
Indices verifican 2825 fuentes por corrida; limpieza propia confirmada.
Tipos: `477ed8df-7d2a-4230-8713-84468ee0fb18/typecheck-v4.json`, cero errores,
ocho advertencias y 300 hints; v3 fallido conservado. Lint y documentos aprobados.

## Paso 7: recorrido integrado y dictamen

`--tour-integrated`, misma DB/Auth nuevos por corrida y fuentes indexadas. Paquetes
`auth-access-48ffc502-12f3-4dbf-bed8-cfa90361d5ed` inicial y
`auth-access-4cc0e6f9-ac35-49b5-b1de-cde1074c0ff7` final: 94 aprobados cada uno,
sin sumar intentos. Bloques: nueve reservas, seis operaciones de tours, 50 financieros,
27 devoluciones y dos recorridos `step seven:`. Un caso de navegador filtrado,
ningun seleccionado omitido. Excluye suplementos de alojamiento del modo operaciones.
Recorridos: servicio prestado hasta cobro/disputa/refund/ajuste con contrato inmutable;
reserva cancelada hasta cupo libre/voucher anulado/registro de refund sin comision.
El ejecutor comprueba retiro de contenedores/red por etiqueta y genera
`integratedVerdict`: integracion local aprobada, hosting/dinero/apertura no aprobados.
Once controles del ejecutor, lint y documentacion aprobados. `typecheck-v4.json`:
cero errores, ocho advertencias, 300 hints. Vitest 11,035 s locales, no latencia alojada.
`coverage-summary.json` relaciona casos/bloques, limites y pendientes;
`quality-gates.json` y los indices conservan integridad de fuentes/herramientas.
Dictamen: paso 7 de integracion local aprobado; no son doce puertas comerciales
cerradas. Para retomar, ver [pendientes](../../domains/platform/project-backlog.md):
FIN-01/02/03, DOC-01 y MAIL-01/02. Sin deploy, costes ni movimiento de fondos.

## Primera salida desde la ficha nueva en Preview

Se reutilizó la evidencia de retenciones, cierre y reapertura, cancelación y reserva
sintética de La Paz del [runbook](../../runbooks/private-beta-release.md).

La revisión `5239bd67` creó la opción desde «Continuar ficha». El envío nativo
de la tarifa usaba GET y quedaba en un bucle. La revisión `4505a214` volvió a
ejecutar el script al navegar al formulario y eliminó el GET por defecto.
Pasaron 26 pruebas relacionadas. En Brave se guardaron tarifa, condiciones y
una fecha. PostgreSQL confirmó 100 BOB por participante, 3 de 3 categorías de
condiciones, y el 27 de diciembre de 2026 a las 09:00 de La Paz con 12 cupos y
cero plazas reservadas. La pantalla mostró cancelación flexible de 24 horas.

La ficha quedó en borrador con tarifa y ventas desactivadas. La revisión de
publicación conservó los pendientes de cobertura, verificación y contratación.
Evidencia local en `first-departure-result.json` bajo los artefactos alojados del
ensayo P2P.

## Hora de salida en la confirmación de Preview

El ensayo del 27/12/2026 detectó que la reserva del 30/12 mostraba
09:30 (hora base) y omitía las 10:00 configuradas para esa fecha.
La confirmación ahora consulta la salida por variante, fecha y proveedor.
Usa la hora base si la salida no tiene una específica.

Pasaron dos pruebas de integración en PostgreSQL desechable.
En la candidata `fastt-b4z2ip93o`, LibreWolf confirmó una reserva sintética
y mostró las 10:00 de La Paz. PostgreSQL confirmó las 10:00 en la reserva
y el voucher, con cero transacciones de pago. El comprobante anterior
conserva su hora histórica. Revalidar al cambiar la lectura de la salida
o la creación del comprobante.

### Confirmación sintética en Cloudflare Workers

El 28/12/2026, en el Worker protegido fastt-workers-rehearsal, revisión
`a117d558`, LibreWolf obtuvo una retención y confirmó la reserva sintética de
La Paz con respuestas HTTP 200. PostgreSQL Preview confirmó estado
`confirmed`, importe de 100 BOB, un comprobante y cero transacciones de pago.
Se reutilizó la salida ya certificada. El reintento envió el nombre sintético
exigido y se hizo después de liberar una retención vencida exclusivamente
de esa salida mediante el servicio de inventario. Evidencia limitada al
escenario sintético de reserva. La carga de imágenes desde FAST y la primera
ejecución automática del cron de ensayo quedan pendientes.

### Carga y lectura privada de imágenes en Cloudflare Workers

El 28/12/2026, en la revisión `779298d3`, LibreWolf con sesión de proveedor
cargó un PNG sintético desde FAST a `fastt-preview-images`. FAST completó la
carga mediante su registro habitual y abrió la imagen mediante una URL
firmada desde el Worker protegido. PostgreSQL Preview confirmó una única
carga completada, asociada al producto sintético. El bucket siguió privado
y la autorización CORS se limitó al origen de ensayo, conservando la regla
existente. Revalidar si cambian el origen, el bucket, la firma o el control
de acceso al producto.

### Admisión de La Paz en Cloudflare Preview

El 28/12/2026, el Worker protegido `e5dd7ee2-0121-4f1a-89d9-9988634499d9`
evaluó el estado del emisor para el producto sintético asignado. Pasaron
12 pruebas dirigidas, el control de tipos y la compilación. Se reutilizó
la salida certificada del 30/12 y se amplió de tres a cuatro plazas,
conservando las tres reservas previas.

LibreWolf obtuvo una retención HTTP 200 y usó la misma cotización en
las tres confirmaciones reales:

| Estado sintético del guía asignado | Confirmación |
| --- | --- |
| Suspendido con credencial verificada | HTTP 423, política comercial bloqueada |
| Restituido con credencial pendiente | HTTP 423, política comercial bloqueada |
| Restituido con credencial verificada | HTTP 200, reserva confirmada |

Los eventos de ensayo quedaron en la auditoría de Supabase Preview.
El guía terminó activo y la credencial quedó verificada. PostgreSQL
confirmó una sola reserva nueva y cero transacciones de pago. Revalidar
si cambian el alcance del Worker, el evaluador o la confirmación.

### Primera ejecución automática del cron de Cloudflare

El 29/12/2026 a las 10:00 UTC, Cloudflare registró una invocación
programada exitosa y su mensaje de aplicación con el mismo identificador.
R2 conservó un registro para esa ventana con dos documentos sintéticos
y cero correos. La prueba local previa de reintento devolvió un registro
creado y un duplicado omitido. La comprobación alojada observó una
ejecución automática y un único registro, sin disparar una repetición.
