# Base de certificacion operativa de tours

Status: partial
Document type: certification
Owner: Engineering / titular de Fastt
Last verified: 2026-12-09
Scope: fase 4, pasos 1 a 5; evidencia local sintetica, no certificacion alojada ni cobro real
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

| Escenario | Brecha que debe resolver el ensayo | Siguiente paso |
| --- | --- | --- |
| Elegibilidad/publicacion | Negativas por requisitos pendientes, rechazados o vencidos; documentos alojados bloquean aceptacion hospedada. | 2 y fase 3 |
| Precio/moneda/politicas | Validar snapshots de tours ante cambios posteriores de tarifa y condiciones. | 3 |
| Concurrencia/cupo | Probar carrera por ultimo cupo de una salida, no heredar cobertura de alojamiento. | 3 |
| Expiracion/liberacion | Carrera entre vencimiento y confirmacion, con una sola liberacion del cupo. | 3 |
| Confirmacion/reintento | Respuesta perdida y repeticion sin duplicar reserva, inventario ni evidencia financiera. | 3 |
| Voucher/permisos | UI autenticada real por actor y negativas entre negocios; Auth simulado no acredita acceso alojado. | 4 |
| Prestacion/ausencia | Identificar comandos de tours y persistencia; fechas no equivalen a prestacion. | 4 |
| Cancelacion por actor | Repeticion, cupo, voucher y comunicaciones; separar tour de hotel. | 4 |
| Cobro externo/conciliacion | Identificar escritura/UI de tours; lectura y fixtures multi-room no acreditan el ciclo. | 5 |
| Comision/acuerdo | Validar integracion de linea y version de acuerdo, sin generar deuda real. | 5 |
| Devolucion/disputa/ajuste | Parciales/totales, repeticion y trazabilidad; handoff no equivale a dinero devuelto. | 6 |
| Permisos financieros | Negativas runtime y ausencia de elevacion; guardrails de codigo no sustituyen autorizacion real. | 2, 5 y 6 |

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

La afirmacion anterior sobre ausencia de escrituras corresponde solo al paso 1.
El paso 2 si escribio fixtures en DB/Auth nuevos, locales y desechables, nunca
en servicios operativos. El titular autorizo este alcance local y su limpieza.

Se reutilizo `scripts/beta-auth-access-drill.mjs --tour-rehearsal`, sin portal.
Helper y tests: `scripts/beta-tour-rehearsal{,.test}.mjs`. Sin cambio de negocio.
Son fuentes posteriores al commit base; el reporte conserva seis huellas.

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

Se amplio la suite existente `tests/integration/tour-booking-e2e.test.ts`, sin
desactivar sus cinco casos previos. El ejecutor agrega `--tour-reservations` y
`scripts/beta-tour-reservations.mjs`; sus pruebas de entorno estan en
`scripts/beta-tour-reservations.test.mjs`. Los cambios siguen sin commit y no son
el deployment productivo. La copia de fuentes de cada corrida identifica lo probado.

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

El ensayo solo usa PostgreSQL nuevo y sintetico. La suite usa respuestas Auth
simuladas; en la misma corrida, antes de Vitest, el preflight valida separadamente
Auth real local y permisos basicos. No es autenticacion de navegador end-to-end.
Los fixtures del E2E usan USD y clasificaciones de catalogo necesarias para la
busqueda dentro de esa base aislada; son datos ficticios, no cambio de moneda de beta
ni publicacion en el hosting. Los nueve controles de preparacion son previos a
crear reservas; no describen las tablas despues de Vitest.

Vitest duro 11,9 segundos, no latencia alojada. Reporte, JSON, log e indice conservan
2815 fuentes verificadas; dependencias locales por enlace, sin instalacion nueva.
Sin configuracion operativa en el hijo; cero contenedores y redes restantes.

Tipos en `f74b6a5b`: dos copias incompletas fallan con 10 y tres errores de archivos
ausentes. `typecheck-v2.json` incluye `services/`: 2650 archivos, cero errores,
ocho advertencias y 293 hints. Intentos separados; sin build ni certificacion alojada.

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

La base parcial conserva 2815 huellas y tipos sin errores. La ampliacion conserva
2820 fuentes verificadas por corrida, copia, casos, logs y limpieza. Tipos ampliados
en `c82b17e4/typecheck-v2.json`: 2655 archivos, cero errores, ocho advertencias y
294 hints; copia de 3037 fuentes, sin configuracion operativa. Siete pruebas
de herramientas y ESLint aprobados; no sumar estas ejecuciones como una sola.

La ampliacion reutiliza la cancelacion en `executeBookingCancellation`: el viajero
solo consulta y confirma su reserva con cotizacion vigente y motivo fijo. Se prueban
anonimo, otro usuario, origen ajeno, manipulacion de campos, cotizacion desconocida
y vencida, preview sin ledger y reintento sin duplicar.

Revision visual local en LibreWolf: `auth-access-ba116834-51ce-4aff-acaa-6a021e4a7b6a/`.
`browser-observation.json` conserva controles y hash: dialogo, cotizacion, bloqueo
durante carga, Escape/foco, conservar sin cancelar y confirmacion con voucher anulado.
Se corrigieron mensaje contradictorio, codigo de presentacion y etiqueta de estado.
Desktop observado; movil no certificado. Previo: `556c3422` y `68d5a179` fallaron
por exigir Admin al revisor limitado; `f45b0d85` creo reserva pero el proceso termino
no-cero. No se suman como aprobados. Ensayo final retirado; guardrails 151 aprobados
en 30 archivos, separados de integracion. Repetir con `--tour-browser` (20 min maximo).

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

Modo `--tour-finance`, mismo ejecutor aislado. Directorios `auth-access-`:
`af3178ef-f8a9-4fa2-bcd9-6466d4070d8a` fallo (import de esquema y prueba sin
contrapartida); `72fc582f-4ee8-4232-a25b-4f8f69670335` tres aprobados intermedios;
`df9ecb23-62bb-415c-9eeb-6c16ac8e9e60` tres finales aprobados; regresiones separadas
`d1059844-a897-4159-93ec-b08afd2df7fa` nueve reservas y
`c2718c3f-052c-45e3-8d6e-d8a24c17a13c` ocho operaciones aprobadas.

Controles: guest/otro negocio rechazados, staff sin pagos, owner autorizado;
referencias repetidas sin duplicado y con importe distinto rechazadas; importes
invalidos rechazados; contrato/pago/contrapartida coinciden o muestran discrepancia.
Comision identifica aceptacion congelada, rechaza ausencia y tasa/importe ajenos;
fixture de exencion cero, no tarifa comercial. Confirmar/conciliar no crea comision.

Dictamen limitado: registro y cotejo sintetico aprobados, sin banco ni dinero.
No acredita devengo por prestacion, base no-cero, factura o cobro de comision:
no hay comando operativo completo conectado para ese ciclo. Paso 5 comercial parcial;
no confundir snapshot probado con deuda exigible. Pendiente en backlog financiero.
