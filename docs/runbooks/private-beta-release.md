# Liberacion de beta privada

Status: active
Document type: runbook
Owner: Titular del proyecto (operacion unipersonal)
Last verified: 2026-12-17
Scope: alcance seleccionado de piloto comercial privado y criterios pendientes de apertura
Source of truth: eleccion del titular del proyecto del 2026-11-05 y contratos enlazados
Related code/tests: src/lib/provider-documents.ts, src/lib/payout-rail/index.ts, tests/integration/document-gateway-live.test.ts, vercel.json
Review trigger: cambio de alcance, participantes, hosting o apertura

## Decision de alcance

Producción autorizada el 2026-12-07 solo como beta técnica: datos ficticios, sin clientes,
cobros ni documentos reales. Antes de publicar verificar versión, esquema y destino.
No modificar históricos ajenos. Correo solo al titular: `EMAIL_DELIVERY_MODE=restricted`
y `EMAIL_ALLOWED_TO`. Fallos destructivos solo en entornos desechables.

Preview único: https://fastt-certification-ellaggons-projects.vercel.app (Auth protegido).
Reutilizar alias; no abrir paralelos ni reactivar históricos. Sin cron de precios.
Al sustituir versión, validar DB/Auth aislados, firewall y retornos; bloquear anteriores.
No copiar conexiones ni archivos a Producción. Sin autorización para activar servicios.

El titular del proyecto eligio el 2026-11-05 el piloto comercial: la primera cohorte
debe poder recibir reservas reales cuando cumpla los controles de publicacion,
documentos, disponibilidad y operacion. El alcance esta decidido; la apertura NO
esta certificada. Estado de lanzamiento: BLOQUEADO hasta completar las puertas de
este runbook. No reinterpretar esta eleccion como permiso de merge o despliegue.

Una beta funcional no necesita todas las integraciones, pero si recorridos completos,
estados honestos y soporte. El numero pequeno de usuarios no reduce los requisitos de
aislamiento, permisos, respaldo ni seguridad documental. No se autoriza contratar,
cambiar variables, migrar datos ni habilitar trafico por publicar este documento.

Alcance aprobado 2026-12-11: tours Bolivia, un proveedor, invitacion y cupo dedicado;
sin alojamiento ni apertura. Ensayo local de cuenta sin roles internos, con acceso admin
denegado; cancelacion gratis antes de salir y no-show sin cargo. Evidencia: artefacto
privado `artifacts/beta-environments/provider-tour-draft.private.json`. Soporte del titular:
L-V 08:00-18:00 Bolivia; urgencias y proveedor real pendientes.

## Apertura elegida

### Operacion unipersonal temporal

Product, Operations, Finance y Engineering son funciones del titular, no departamentos
que contratar. Registrar verificaciones con identificador estable, sin exigir nombres
y apellidos aqui. Los contratos mantienen sus requisitos de identidad y representacion.

La asistencia automatizada ayuda con codigo y pruebas, no aprueba decisiones comerciales.
Revision externa solo ante exigencia aplicable de un tercero, contrato, norma o control
vigente: otra persona competente, distinta del titular. No requiere empleados ni segunda
firma rutinaria; no exime de obligaciones ni de firmas de proveedores.

Antes de invitar, el titular fija proveedores, reservas simultaneas, horario de soporte
y procedimiento ante su ausencia segun su capacidad real. La cohorte propuesta no es
un minimo: reducirla si no puede atenderla. No prometer soporte continuo sin cobertura;
pausar nuevas ventas si no puede atender incidencias y mantener gestion de las existentes.
Revisar esta restriccion al ampliar la cohorte o incorporar colaboradores.

Permitir reservas reales solo a una cohorte que cumpla todos los controles vigentes
de proveedor, producto y disponibilidad. Certificacion documental, cuando obligatoria,
y soporte/cancelacion probados son requisitos previos, no mejoras posteriores.
La preparacion de borradores y pruebas sinteticas es trabajo interno anterior a la
apertura, no el resultado comercial prometido. No simular aprobaciones para abrirla.

Modelo seleccionado para Bolivia: el viajero paga directamente al proveedor y Fastt
recibe por separado su remuneracion de intermediacion. Fastt no captura, custodia,
reparte ni reembolsa el importe del viajero. No requiere integrar una pasarela en Fastt.
La seleccion no acredita contratos firmados, tratamiento fiscal ni implementacion.
Finance y Operations deben ratificar condiciones, evidencias y responsabilidades.
Si una oferta exige cobro online por Fastt, queda fuera de este piloto.

## Base comercial y supuestos por ratificar

La guia es activa como procedimiento de apertura; los supuestos siguientes no son
tarifas publicadas, contratos aceptados ni funcionalidades certificadas:

- Mercado inicial decidido: Bolivia. Confirmar entidad legal de Fastt y titular de cada
  proveedor; operar en Bolivia no demuestra donde esta constituida una empresa.
- Propuesta aprobada para la beta de tours: pago directo al proveedor en BOB, antes
  de la actividad, sin anticipo ni cobro por Fastt. Excluir depósitos/garantías de no-show;
  mostrar solo medios confirmados. La reserva no acredita pago ni obliga al proveedor
  o autoriza apertura.
- Precio, cobro y conciliación en BOB, sujetos al acuerdo del proveedor. No convertir
  tarifas USD ni modificar reservas, snapshots o acuerdos existentes; alojamiento queda
  fuera de esta decisión.
- Comisión beta: 1%, no exención. Base: servicio acreditado, efectivamente cobrado y no
  devuelto, excluidos impuestos y cargos identificables de terceros; sin desglose no se
  infiere una base elegible. Sin acuerdo no hay devengo. La vigencia propuesta es de 30
  días desde apertura expresamente autorizada, sin inicio ni renovación implícita;
  conciliación mensual y pago en 15 días tras el documento correspondiente. Prestación,
  tratamiento fiscal y emisión siguen pendientes de acreditación.
- Propuesta: cobros excepcionales por cancelacion/no-show quedan en revision humana;
  no generan comision automatica. Si no hubo cobro, no hay base de comision.
- Una exencion de comision durante beta tambien necesita acuerdo explicito con vigencia.
  No abrir ofertas sin resolver sus condiciones economicas.

El [acuerdo economico de tours](../domains/tours/commercial-terms.md) sigue en borrador:
sus tasas, plazos y reglas no quedan aprobados por esta guia. Alojamiento necesita su
aceptacion propia; no hereda automaticamente el contrato de tours. Revision legal y
contable local pendiente antes de usar contratos y mensajes con viajeros reales.

## Tres recorridos comerciales a certificar

### Reserva, prestacion y comision

1. Mostrar vendedor, precio total, moneda, momento/medios de pago, cancelacion y soporte.
2. Confirmar solo con elegibilidad, inventario y condiciones vigentes; conservar su version.
3. El proveedor cobra fuera de Fastt y registra referencia, importe y fecha del cobro.
4. Operations registra prestacion o incidencia. Una declaracion unilateral conserva
   estado reportado; no equivale a verificacion bancaria ni conciliacion.
5. Finance concilia el importe elegible cobrado y no devuelto, aplica el acuerdo vigente
   y prepara el documento fiscal/comercial correspondiente. El proveedor paga la comision
   a Fastt por separado; no hay descuento automatico del pago del viajero.

No mezclar reserva confirmada, pago reportado, servicio realizado, partida conciliada
y comision pagada. Estos son requisitos del flujo, no estados ya certificados del codigo.
Sin desglose suficiente de impuestos/extras o evidencia, mantener la partida pendiente.

### Cancelacion o ausencia

Conservar actor, fecha, condiciones aplicables y motivo. Cancelar/liberar inventario
segun el ciclo certificado sin borrar la reserva. Sin cobro: sin comision. Con cobro
retenido: revisar legitimidad contractual, evidencia y devolucion pendiente antes de
conciliar. La cancelacion del proveedor requiere asistencia al viajero y revision
operativa; no se simula una prestacion. No prometer penalizaciones automaticas sin
un mecanismo real de cobro y autorizacion contractual.

### Devolucion, disputa y ajuste

Fastt registra el caso y da seguimiento; el proveedor devuelve el dinero que recibio.
Solicitud de devolucion no significa devolucion completada. Suspender la partida de
comision discutida, conservar evidencias y ajustar la base cuando se resuelva. Si ya se
cobro la comision, documentar credito/devolucion conforme al acuerdo, sin reescribir
el snapshot original. Separar disputa viajero-proveedor de disputa proveedor-Fastt.

Operations define canal, responsable, horario y escalamiento antes de abrir. Solicitar
solo referencias necesarias; no recopilar PAN/CVV, claves bancarias ni extractos completos
como evidencia rutinaria. El modelo de intermediacion no elimina responsabilidades.

## Brechas de implementacion del modelo

Engineering debe verificar UI, API, notificaciones y contratos por linea antes de la
apertura. `src/lib/policies/policy-business-contract.ts` permite `prepayment` y declara
`platformCollectsFunds: true` para hotel; tours admite `pay_at_property` sin cobro por
plataforma. Revisar consumidores y limitar las ofertas del piloto en servidor, sin
cambiar globalmente contratos existentes ni relajar readiness para admitirlas.

`src/lib/payments/live-money-activation.ts` mantiene el ejecutor no disponible. No
activar sus flags para registrar pagos externos ni para cobrar manualmente la comision.
Certificar que confirmaciones, emails y pantallas no afirmen que Fastt cobro o garantiza
una devolucion. Probar permisos del registro de cobro, auditoria, idempotencia, cambios
de condiciones y aislamiento entre proveedores. Conciliacion manual inicial solo con
procedimiento aprobado, acceso restringido y trazabilidad; nunca como pago simulado.

## Alcance por funcion

- Auth y equipo: login, logout, recuperacion, invitaciones, roles y aislamiento entre
  proveedores deben funcionar de extremo a extremo. Certificar entrega de correo real
  a destinatarios controlados y limites de reenvio antes de abrir invitaciones.
- Catalogo, tarifas y calendario: habilitar edicion y consulta a la cohorte despues de
  probar persistencia, permisos, invalidacion de cache y errores recuperables. Mostrar
  readiness real; un borrador no se convierte en oferta vendible por pertenecer a beta.
- Inventario y reservas: probar concurrencia, hold, expiracion, confirmacion idempotente
  y cancelacion. Durante el piloto comercial usar cupo dedicado a Fastt o un procedimiento
  certificado de conciliacion; no vender el mismo cupo externo sin control de conflictos.
- Documentos: recopilar requisitos y mostrar estado real. No ofrecer carga de originales
  sensibles cuando almacenamiento/inspeccion no esten operativos y certificados. Mantener
  consulta existente solo segun permisos y controles tecnicos vigentes. No abrir originales
  sin inspeccion ni sustituirla por revision humana. Un resultado limpio requiere revision
  humana posterior y no demuestra autenticidad.
- Integraciones: mostrar estado honesto; no presentar conectores sin certificar como
  conectados. Channex/otros channel managers quedan en sandbox hasta certificar mappings,
  sincronizacion inicial, reintentos, ACK, reservas modificadas/canceladas y scheduler.
- iCal: solo habilitar tras prueba de importacion/exportacion, antiguedad visible y manejo
  de conflictos. No prometer tiempo real ni usar un feed desactualizado como unica garantia
  para cupo compartido. Si no se cumple, mantener operacion manual con cupo dedicado.
- Financial: consultas y registros existentes, con distincion entre datos preparatorios,
  simulados y movimientos reales. No ofrecer cobros, reembolsos o payouts no implementados.
- Identidad externa, bureau fiscal e IA: fuera del alcance inicial. La ausencia del servicio
  no equivale a verificacion positiva ni habilita una capacidad bloqueada.

## Documentos e integraciones: implementacion pendiente

Verificar gates UI/API/cron en servidor, desactivados para capacidades no disponibles;
ocultar botones no basta. Probar permisos, doble envio y caida del servicio sin exito
simulado ni cola ilimitada. Pausar/drenar trabajos conservando archivos e historial.
Fixtures locales no certifican procesamiento hospedado. Aprobar hosting/costo antes de
desplegar; Render no es obligatorio. No usar laptops, correo o scanners publicos para
documentos reales. Aplicar el runbook documental enlazado.

## Orden de ejecucion y control de salida

Antes de verificar entornos, [fijar version y evidencia de la candidata](beta-release-evidence.md).
Su cierre tecnico no sustituye ninguna puerta operativa ni la aprobacion del titular.

Usar el [mapa de procesos y evidencia](../domains/tours/marketplace-process-map.md)
para recorrer actores y paginas, reutilizar certificaciones con sus limites y localizar
la puerta pendiente. El recorrido local de publicacion/reserva no cierra este registro.

Seguir el [orden del checklist](#1-cierre-interno-proveedor-ficticio-sin-ventas).
Preview no debe escribir en Producción. No reutilizar fastt backup sin decisión y preservación.
En entorno aislado verificar precios y políticas congelados, concurrencia, expiración e
idempotencia; ensayar reversión preservando reservas y evidencia.

El destino runtime puede consultarse con `GET /api/internal/observability/destination-fingerprints`,
usando `FASTT_INFRA_HEALTH_TOKEN` o una sesión con permiso interno de cumplimiento. Devuelve
huellas de DB/Auth, nunca URLs ni credenciales; es de solo lectura y no certifica aislamiento
ni restauración.

Los ensayos parciales no certifican apertura. Las autorizaciones limitadas de
los ADR 0007/0008 no se amplian: no autorizan migracion o activacion productiva por el
hecho de elegir el piloto. Tampoco se autoriza contratar Render u otro servicio pago.

## Registro de apertura y decision go/no-go

Ensayos locales sinteticos de tours (pasos 2 a 7 de la hoja de ruta operativa):

```sh
node --test scripts/beta-tour-rehearsal.test.mjs scripts/beta-tour-reservations.test.mjs scripts/beta-portal-recovery.test.mjs
node scripts/beta-auth-access-drill.mjs --tour-rehearsal
node scripts/beta-auth-access-drill.mjs --tour-reservations
node scripts/beta-auth-access-drill.mjs --tour-operations
node scripts/beta-auth-access-drill.mjs --tour-browser
node scripts/beta-auth-access-drill.mjs --tour-finance
node scripts/beta-auth-access-drill.mjs --tour-refunds
node scripts/beta-auth-access-drill.mjs --tour-integrated
```

Requiere Docker e imagenes del ejecutor. Cada comando crea DB/Auth nuevos y retira
sus recursos incluso si falla; no combinar con `--portal` ni usar datos personales.
El preflight valida Auth real, proveedor/revisor limitados, borrador BOB y dos cupos
sin reservas. Correo en log, archivos sin configurar y dinero real desactivado.

Reservas exige nueve casos seleccionados; operaciones exige ocho, sin omitir ninguno
seleccionado. Vitest filtra los casos del otro paso y simula Auth, separado del preflight.
Operaciones cubre proveedor, voucher, cancelacion propia del viajero y avisos en log;
no entrega real de correo, hosting ni documentos. `--tour-browser` abre un acceso
local sintetico durante 20 minutos; cerrar con SIGINT, sin credenciales reales.
Finanzas exige 50 casos y `financeTests.passed`: 45 decisiones y cinco integraciones
de tours. Incluye registro externo, conciliacion, snapshot contractual y circuito
conectado de prestacion declarada, calculo del 1%, documento y cobros sinteticos.
El endpoint `src/pages/api/internal/financial/tour-commission-rehearsal.ts` exige
`FASTT_TOUR_FINANCE_REHEARSAL_ENABLED=true`, datos de test, HTTP y DB en loopback,
sesion con gestion de pagos y reserva propia del negocio. El test habilita el flag;
no activarlo en configuracion operativa. Comandos: `complete_service`, `assess`,
`document`, `record_collection`; esquema en `src/lib/financial/tourCommissionRehearsal.ts`.
Conserva entradas, fuentes y resultado en auditoria de reserva, sin tablas nuevas.
Cambiar fuentes invalida el calculo; reintentos compatibles no duplican registros.
No prueba banco, deuda exigible, prestacion independiente ni factura fiscal.

Devoluciones exige 27 casos (21 decisiones y seis integraciones) y `refundTests.passed`.
Reutiliza el endpoint local anterior: `open_dispute`, `resolve_dispute` y `adjust`.
El ajuste exige desglose/asignaciones actuales, referencia unica y
`expectedSourceFingerprint` del calculo o ajuste anterior, mas conciliacion revisada.
Conserva original e historial; disputas abiertas y fuentes obsoletas bloquean.
Resolucion de disputa no mueve dinero; devolucion pendiente no se cuenta como realizada.
Devolucion total permite ajustar a cero, no crear un devengo nuevo sin cobro previo.
Tras un ajuste, documento/cobro adicional quedan bloqueados para revision manual.
No sustituye fiscalidad, banco, arbitraje ni una interfaz operativa alojada.

Integrado: DB nueva, 94 casos (9 reservas, 6 operaciones de tours, 50 financieros,
27 devoluciones y 2 recorridos: prestación hasta ajuste y cancelación sin devengo).
No sumar corridas previas, preparación de navegador ni casos suplementarios.
Correo log y Auth simulado (preflight real separado); sin navegador ni servidor persistente.
En `artifacts/beta-environments/auth-access-<id>/report.json` revisar `result`,
`resourcesRemoved`, bloque ejecutado y para integrado los cinco grupos,
`integratedTests.passed` e `integratedVerdict.localIntegrationPassed`.
Conservar fuentes, SHA-256 y log. Dependencias locales; no copiar .env al hijo.
Loopback sin secretos externos no bloquea egreso. No acredita hosting ni dinero real.
Ver [evidencia y limites](../certifications/platform/tour-operational-baseline-2026-12-09.md).

En cada apertura/ampliacion, enlazar certificacion fechada sin secretos desde el indice.
Cada puerta necesita entorno, commit probado, responsable, resultado
y referencia a evidencia. En operacion unipersonal, identificar al titular y la funcion
asumida; no registrar equipos inexistentes ni presentar auto-revision como independiente.

### 1. Cierre interno: proveedor ficticio, sin ventas

Seguir el primer punto abierto. Tachar solo con evidencia; si se bloquea, anotar la causa.
- [x] 1.1 FIN-01 UI: Preview verificó Cobros, términos de tours, navegación con teclado,
  retorno y consulta de personal sin controles de escritura. Las tres rutas normales
  rechazan escritura de personal en regresión local con rol simulado. No acredita
  escritura ni rechazo alojados; el formulario privado tampoco los sustituye.
- [x] 1.2 [Candidata](beta-release-evidence.md) `40fa8ae8`: pruebas, tipos e integridad aprobados;
  lint sin errores. En Docker pasaron migración y soporte; se retiraron los recursos.
  En Preview: Cobros, cancelación de cero horas y Soporte por rol; la candidata recompilada
  mostró Incidencias de cupo vacía. Se revocó el permiso temporal y se comprobó el bloqueo.
- [x] 1.3 Dictamen de Engineering, 2026-12-18: **go interno, solo en Preview aislado**.
  `189d6b61` corrige el no-go del login interno: vuelve a Soporte, carga Incidencias con
  permiso y rechaza a personal. PR fusionado en `cdb7c2ee`; diez controles aprobados.
  Rama temporal eliminada; despliegue en Producción no certificado.
  Permiso revocado y firewall restaurado. Sin ventas, cobros ni cambios en Producción.
  Apertura real bloqueada; ver [pendientes](../domains/platform/project-backlog.md).

### 2. Apertura real: bloqueada hasta aprobar la fase 1

- [ ] 2.1 Titular: planes elegibles para uso comercial, presupuesto y cuotas aprobados.
  Netlify descartado para el piloto por latencia y region fija; evaluar Cloudflare
  Workers cerca de Sao Paulo. Sin autorizacion de migracion o gasto adicional.
- [ ] 2.2 Engineering: destinos efectivos de Preview/Production verificados, staging aislado
  y [restauración con claves recuperadas fuera del equipo](beta-recovery.md) probada.
- [ ] 2.3 Security/Operations: documentos obligatorios y procesamiento hospedado certificados;
  permisos negativos, inspeccion, revision humana y recuperacion probados.
- [ ] 2.4 MAIL-01: autenticar dominio, activar y observar cola real; probar soporte y bloqueo a terceros.
- [ ] 2.5 Finance y asesor local: entidad, contratos, base/tasa/moneda, impuestos, vencimiento,
  devoluciones y mecanismo separado de comision aprobados por linea y proveedor.
- [ ] 2.6 Product: proveedor acreditado, cohorte, oferta, cupo, políticas y pago aceptados por versión.
- [ ] 2.7 Operations: acordar cobertura, canal y lista offline con el proveedor; ensayar incidente.
- [ ] 2.8 Engineering: observabilidad, rollback, limites de admision y alertas comprobados.
- [ ] 2.9 Engineering/Operations: catalogo, disponibilidad, hold/confirm/cancel, pago externo,
  conciliacion y excepciones probados; emails reales entregados a cuentas controladas.
- [ ] 2.10 Product y responsables anteriores: decision go explicita sobre evidencia vigente.

### Evidencia previa y decisiones de alcance

- [x] Borrador comercial de tours actualizado para la primera cohorte.
- [x] Integración local histórica: 94 casos y limpieza verificada; no certifica otra versión.
- [x] Preview único protegido: limpieza, acceso y recuperación verificados.

- [x] Cierre/reapertura local: dos tarifas, fecha vecina y reserva confirmada intactas.
- [x] Corrección de cierre desplegada en la beta principal.
- [x] Bandeja de incidencias de cupo accesible en la beta con sesión administrativa.
- [x] En Preview, ambas tarifas del 21 dic bloquearon retenciones al cerrar y las
  admitieron al reabrir; el 22 y la reserva confirmada no cambiaron.
- [x] Cancelación sintética del viajero en Preview con avisos desactivados.
  La reserva quedó cancelada, el voucher dejó de ser válido y se liberó una
  plaza (ocho a siete; el bloqueo vinculado pasó de uno a cero).
- [x] Preview restringido: un aviso de confirmación y otro de cancelación para la
  misma reserva en el buzón autorizado. Sin avisos al proveedor ni duplicados al
  reintentar la misma retención, rechazada tras la cancelación.
- [x] Recuperación en Docker y Preview: fallo previo a envío, un aviso recibido y sin reenvío.
- [x] Soporte y continuidad interna (SUP-01).
- [x] Conciliación y ajustes sintéticos alojados (FIN-02): ambos roles no autorizados
  recibieron rechazo del servidor y el Preview volvió a quedar bloqueado.
- [x] Aviso de soporte en Preview: un envío en Brevo, recibido en Tutamail.
- [x] MAIL-02: Schedule, agotamiento y limpieza en Preview.
- [x] La Paz: ficha y reglas de ensayo en Preview.
- [x] La Paz: reserva de ensayo vinculada al acuerdo v2; 0,80 BOB, ensayo revertido.
- [x] Dominio y remitente aplazados; no autenticados. DOC-01 alojado también queda fuera.

Si una puerta falla, registrar no-go y resolverla antes de admitir viajeros. No sustituir
hosting certificado por laptop ni suprimir documentos obligatorios para mantener costo
cero. Si el plan gratuito no permite uso comercial o no soporta controles esenciales,
presentar alternativa viable o costo para aprobacion; sin solucion, mantener cierre.

Tras go: desplegar el commit certificado con autorizacion, ejecutar smoke controlado
sin cargos ni reservas ficticias sobre cupo vendible y abrir solo la cohorte aprobada.
Supervisar diariamente reservas, incidencias, errores, latencia, colas y cuotas durante
la primera semana. Comparar semanalmente costos/consumo y conciliar comisiones por el
periodo acordado. Ampliar solo tras revision explicita de evidencia, no por calendario.

Ante doble venta, fuga de datos, error de precio/cobro o perdida de inspeccion requerida,
pausar nuevas operaciones afectadas; conservar gestion de reservas existentes y soporte.
Registrar responsables, comunicacion y recuperacion. Reabrir solo tras corregir y
recertificar el recorrido afectado. Esta guia no ejecuta merge, despliegue ni apertura.

Pruebas existentes relevantes, no ejecutables contra produccion como certificacion:

- Documentos: `tests/integration/document-gateway-live.test.ts`,
  `tests/integration/document-inspection-worker.test.ts` y
  `tests/integration/provider-document-submission-recovery.test.ts`.
- Elegibilidad: `tests/integration/provider-governance.test.ts`.
- Inventario/reservas: `tests/integration/inventory-hold.test.ts`,
  `tests/integration/inventory-flow.test.ts` y
  `tests/integration/booking-operations-lifecycle.test.ts`.
- Equipo: `tests/integration/provider-team-invitations.test.ts`.

Ante crecimiento de cola o consumo, limitar nuevas solicitudes antes del agotamiento;
no cancelar servicios ni eliminar evidencia automaticamente.

## Fuentes vigentes

- [Servicios y hosting pausado](../domains/platform/service-landscape.md).
- [Procesamiento documental](document-processing-deployment.md).
- [Operacion de integraciones](../engineering/provider-integration-operations-runbook.md).
- [Activacion de dinero real](../payments/live-money-activation.md).
- [Observabilidad](../performance-observability.md).

La aprobación interna no autoriza ventas.
