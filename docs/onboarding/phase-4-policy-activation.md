# Activación controlada de la política comercial BO v1

Status: active
Document type: runbook
Owner: Provider Policy / Finance / Tours
Last verified: 2026-11-30
Scope: ratificación, activación controlada y reversión de políticas comerciales de tours BO v1
Source of truth: `CompliancePolicyVersion`, `CommercialPolicyApproval` y la [matriz BO v1](../domains/tours/policy-annex.md)
Related code/tests: `src/lib/commercial-policy/ratification.ts`, `src/pages/api/admin/commercial-policies/[versionId]/approvals.ts`, `db/migrations/2026-11-08_commercial_tour_policy_ratification.sql`, `tests/unit/commercial-policy-evaluate.test.ts`
Review trigger: incorporación de revisores, firma de una versión, cambio regulatorio o cambio de la modalidad de cobro

BO v1 requiere aprobar Políticas, Finanzas y Operaciones por combinación de titular,
territorio, actividad y cobro. Este documento no firma. El [anexo de alojamiento](../domains/lodging/policy-annex.md)
conserva sus reglas, fuera de esta cohorte.

## Decisión de producto implementada

- Las combinaciones se guardan versionadas por rol de jurisdicción (`holder`, `product`, `tax`, `payout`), titular, país, vertical y modelo de cobro.
- Sólo una versión `published`, vigente y firmada con `approvedBy`, `approvedAt` y `approvalReference` puede habilitar una capacidad.
- El diagnóstico está disponible en `GET /api/onboarding/commercial-policy?productId=...` y continúa en modo sombra por defecto.
- La aplicación de publicación y confirmación requiere el kill switch `FASTT_ENFORCE_COMMERCIAL_POLICY=true` **y** una cohorte explícita. Si la etapa no se declara, queda en `off`; desplegar código no cambia autorizaciones históricas.
- La evidencia sin alcance registrado se conserva como histórica y no satisface un requisito de producto. Una versión firmada puede declarar `evidenceScope: "provider"` sólo para una evidencia realmente global; la omisión exige alcance explícito de producto u operación.

## Acuerdo particular del proveedor

La implementación versionada está sujeta al [ADR 0007](../engineering/adr/0007-provider-commercial-agreement.md).
La excepción pre-lanzamiento fue aprobada el 2026-10-25 para integrar código desactivado;
no autoriza ejecutar ahora migraciones ni activar el requisito en producción.
El despliegue permanece desactivado por defecto y no exige acuerdos nuevos para reservar.

La declaración de cobro directo de Tours se guarda en `ProviderCommercialLine` sin
aprobar contratos ni activar una pasarela. El recorrido canónico está en
`/provider/settings/commercial-agreement`, con acceso permanente desde
Configuración. Actividad y licencias y Seguridad y permisos no contienen tareas
contractuales. Publicar tour ofrece «Configurar cobro», «Revisar condiciones» o
«Revisar propuesta» según la acción pendiente del proveedor, conservando la
experiencia y el retorno. Una solicitud manual anterior queda en revisión de Fastt;
una propuesta estándar preparada sí permite continuar al representante.
La experiencia es contexto de navegación;
el acuerdo pertenece al proveedor y a la línea Tours, no a una oferta individual.

`ProviderCommercialAgreement` conserva una fila por propuesta versionada de proveedor
y línea Tours. Sus estados son `requested`, `offered`, `accepted` y `withdrawn`.
La representación se revisa antes de emitir la propuesta y nombra al único usuario
autorizado para aceptarla. La aceptación registra la huella de la versión exacta.
Los términos emitidos y las versiones aceptadas se protegen contra modificación;
una corrección retira la propuesta y abre otra versión. No se inventan tasas ni se
presume aceptación desde un rol de cuenta.

Administración publica las condiciones comunes en `/admin/commercial-agreement-templates`;
`/admin/commercial-agreement-signers` acredita al representante con evidencia verificada.
La ruta manual anterior redirige al catálogo. Solo las excepciones necesitan revisión
administrativa; la generación estándar no crea trabajo manual por proveedor.
El resumen administrativo distingue preparación automática, aceptación y vigencia.
El proveedor acepta con sesión autenticada, consentimiento y facultades vigentes, sin MFA
obligatorio durante esta beta. Administración conserva permisos y MFA para sus comandos.
El registro de aceptación no se presenta como una verificación MFA.
`/admin/commercial-policies` permite preparar requisitos generales y registrar las
tres aprobaciones existentes. La primera firma impide editar los requisitos de esa
versión; una corrección requiere un borrador nuevo.

La vigencia contractual se deriva de aceptación, fechas, modalidad e identidad
actual. Publicar y reservar también exige las políticas y evidencias aplicables.
La confirmación toma el contexto del hold persistido y validado. Si nació sin snapshot
de acuerdo, no se le impone uno retroactivamente; siguen vigentes los controles de
operación, propiedad e inventario. Si contiene acuerdo, se comprueba su versión exacta.
La aceptación particular no ratifica una política general. Los nuevos holds de tours
conservan la referencia del acuerdo y sus términos económicos; al confirmar se
comprueba la referencia y se conserva en el desglose de la reserva. Esto no acredita
cobros ni genera por sí solo una comisión cobrable.

## Transición del acuerdo versionado

### Catálogo y autoservicio desactivados por defecto

Antes de habilitar el catálogo o la generación estándar, certificar en una base aislada las
migraciones `2026-11-25_commercial_agreement_templates.sql`,
`2026-11-25_standard_agreement_generation.sql` y
`2026-11-25_agreement_template_approvals.sql`, en ese orden. La procedencia se conserva en el
JSON existente. No migrar una base alojada sin identificar y autorizar el destino.

Mantener `FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED=false` y
`FASTT_AGREEMENT_AUTOGENERATION_ENABLED=false` hasta certificar el entorno. Activarlas no amplía
la cohorte ni activa `enforce`, cobros o aceptación. La plantilla exige condiciones completas,
tres aprobaciones de la revisión exacta y publicación explícita; el firmante, evidencia vigente.
MFA no acepta automáticamente. Decisiones estructurales: ADR 0007.

### Preparación anterior y cohorte

En un despliegue autorizado en modo `prepare`, Administración → Acuerdos permite seleccionar
un proveedor y confirmar «Habilitar preparación». Requiere permiso financiero acotado al
proveedor, MFA reciente y confirmación explícita. Persiste fecha y administrador en
`ProviderCommercialLine` junto con auditoría, sin aceptar contratos ni activar `enforce`.
La operación es idempotente. Las autorizaciones por configuración anteriores siguen siendo
compatibles; el interruptor `off` prevalece sobre las habilitaciones persistidas.
La migración aditiva es `2026-11-24_commercial_agreement_preparation.sql`; aplicarla por
separado al destino aprobado antes de desplegar el código que consume sus columnas.
La lista de proveedores de `enforce` sigue siendo independiente: una habilitación de
preparación no incorpora proveedores a esa lista ni altera reservas, firmas o cobros.

Responsable de decisión y rollout: `adm1n`. La asignación no habilita a firmar por un proveedor
ni firma por un proveedor. La politica general conserva tres revisiones por area,
que puede registrar el mismo responsable autorizado segun la decision siguiente.

| Variable | Valor y alcance |
| --- | --- |
| `FASTT_TOUR_AGREEMENT_MODE` | `off` por defecto. `prepare` habilita preparación sin bloquear ventas; `enforce` exige acuerdo para nuevos holds/publicación en la cohorte. Un valor desconocido equivale a `off`. |
| `FASTT_TOUR_AGREEMENT_PROVIDER_IDS` | IDs explícitos separados por comas. Sin cohorte o con `*`, el gate permanece apagado. |
| `FASTT_TOUR_AGREEMENT_APPROVAL_REFERENCE` | Referencia no vacía a la aprobación real del rollout. No usar referencias de fixtures en un entorno operativo. |

1. Verificar la aceptación del ADR y programar por separado la operación sobre la base objetivo.
   La excepción pre-lanzamiento aceptada el 2026-10-25 no se presenta como métrica ni incidente
   existente, y la aprobación del merge no equivale a autorización para ejecutar la migración ahora.
2. Mantener `off` en todos los entornos operativos. Respaldar la base y usar el runner incremental
   `pnpm db:migrate:apply-one` documentado en [operación PostgreSQL](../engineering/supabase-migration.md)
   con `--dry-run --file <ruta>` para planificar, y sin `--dry-run` para aplicar primero
   `2026-10-24_provider_commercial_agreements.sql` y después
   `2026-10-25_provider_commercial_agreement_access.sql`. No ejecutar el baseline sobre una base existente.
3. Verificar columnas, FKs, índices únicos de versión/propuesta pendiente, trigger de inmutabilidad
   y RLS. Con el gate en `off`, certificar reservas y páginas sin depender de la tabla nueva.
4. En un entorno aislado, configurar `prepare`, la referencia de aprobación y una cohorte explícita.
   Certificar permisos, MFA, firma designada, hash/versiones e identidad. Un esquema ausente debe
   corregirse antes de continuar; no ocultar ese error como aceptación o dato vacío.
5. Preparar la cohorte operativa mediante solicitud, oferta revisada y aceptación real del firmante.
   No hacer backfill de `accepted`, no presumir 0 % y no modificar reservas históricas.
   Antes de `enforce`, el responsable verifica que el 100 % de la cohorte tenga acuerdo vigente,
   identidad consistente y las aprobaciones generales independientes que correspondan.
6. Certificar un hold anterior al corte y otro nuevo; el primero confirma con sus términos y
   vencimiento originales. El nuevo conserva versión/hash y rechaza acuerdo ausente, vencido,
   cambiado o identidad inconsistente. Proveedores fuera de cohorte mantienen el comportamiento anterior.
7. Cambiar únicamente esa cohorte a `enforce`, desplegar y observar holds/confirmaciones, errores
   `COMMERCIAL_AGREEMENT_REQUIRED`/`COMMERCIAL_AGREEMENT_CHANGED`, errores de esquema y latencia.
   No ampliar mientras existan rechazos inesperados o divergencias en el recorrido.
8. Ante una regresión, volver a `off` y desplegar. Conservar tablas, firmas y snapshots; nunca
   borrar evidencia para revertir el requisito. Repetir las certificaciones antes de reactivar.

Los tests usan referencias y aceptaciones ficticias sólo en bases aisladas. No prueban aceptación
comercial en producción. Estos switches tampoco habilitan cobros, comisión exigible ni liquidaciones.

## Aprobación requerida por política general

Por cada una de las combinaciones BO v1, Políticas, Finanzas y Operaciones Tours deben registrar:

1. Evidencia aceptada, obligatoriedad, propietario de revisión y acción correctiva.
2. Capacidades afectadas: publicar, reservar, cobrar, pagar e integrar.
3. Fecha de inicio, fecha de término si aplica, responsable que aprueba y referencia del expediente.
4. Criterio de revisión para cambios de titular, país, actividad y modelo de cobro.

Referencia obligatoria; no inferir fiscalidad desde el producto. Revisar guias SIN:
[persona natural](https://siatinfo.impuestos.gob.bo/index.php/requisitos-para-la-inscripcion/requisitos-para-obtener-el-nit-para-personas),
[juridica](https://siatanexo.impuestos.gob.bo/index.php/requisitos-para-la-inscripcion/procedimientos-y-requisitos-para-obtener-el-nit-para-personas-juridicas)
y [actividad](https://siatinfo.impuestos.gob.bo/index.php/actividades-economicas).

## Operación mientras haya una sola persona

Decision expresa del titular del 2026-11-08: un responsable puede revisar las tres areas.
Se conservan tres registros (`policy`, `finance`, `tour_operations`), cada uno con permiso,
MFA reciente, fecha y referencia. No hay firma automatica ni cuentas ficticias. La ultima
revision publica atomicamente solo un contrato completo; la primera congela su contenido.
Esto sustituye exigir tres identidades distintas, no una revision externa exigida por ley o
contrato ni el segundo control de otros comandos. No ratifica BO v1 ni habilita ventas.

### Roadmap de la primera puerta

Beta compartida 2026-11-10: siete definiciones tecnicas y dieciocho versiones publicadas,
dieciseis reglas y 54 aprobaciones del titular mediante sesion real/MFA. Inicio 10/11;
no se cambiaron flags, cohortes ni estado del tour. Publicacion no equivale a rollout.

1. **Admision:** empresa/equipo o persona/guia propio; paseo urbano cultural a pie,
   departamento La Paz, cobro directo; excluir transporte, alimentos y mezclas.
2. **Aplicabilidad:** seis familias por via, con fuente, sujeto, alcance y accion.
3. **Selectores:** admision unica, sin vacios ni solapamientos.
4. **Versiones:** referencias publicadas exactas; separar pais titular/fiscal/producto.
5. **Certificacion aislada:** ambas vias en La Paz ciudad/El Alto; rechazar otro departamento,
   pais, ruta mixta, excluidos, datos/firmas/familias faltantes y fechas fuera de vigencia.
   Salida: motor, simulacion y comandos coinciden; documentos pendientes no son falta de cobertura.
6. **Ratificacion completada; rollout pendiente:** corregido el guard SQL heredado mediante
   `2026-11-10_versioned_policy_publication_guard.sql`, probado con las 18 piezas en base
   desechable. Solo lectura en beta: ambas vias cubiertas en La Paz/El Alto; fuera de alcance
   bloquea. Tour ficticio: forma juridica guardada, en revision; sin acreditar. Rollout pendiente.

Cierre: ambas vias reconocen cobertura sin conflictos; fuera de alcance falla con motivo;
UI y servidor coinciden. No exige aprobar documentos ficticios ni firmar acuerdos: esas
son puertas independientes. Expandir a otro departamento/pais repite revision y aprobacion.

Propuesta: aprobar el paquete en una operacion atomica
con MFA, huella, versiones congeladas y auditoria por area/version; un cambio invalida
la confirmacion y un fallo revierte todo. Luego cola documental por excepciones y avisos.
Aplicar reglas y vencimientos automaticamente; no autoaprobar suficiencia de seguros,
permisos ambiguos ni cambios de politica. PR separadas.

### Migracion puntual y reversion

Beta compartida autorizada 2026-11-09: respaldo privado de public (esquema/datos),
restaurado en PostgreSQL 17 sin red con unaccent/pg_trgm y funciones auth vacias de
compatibilidad. No respalda auth/storage ni objetos. Se probaron migracion y reversion
en la copia; luego el runner aplico `2026-11-08_single_responsible_policy_approvals.sql`
en beta. Conserva unicidad por area; no firmas. Evidencia privada ignorada por Git:
`artifacts/policy-backups/pre-policy-20261109/` (dump, checksum y manifiesto del paquete).
Reversion: `scripts/db/rollback-single-responsible-policy-approvals.sql`; bloquea escrituras
durante la comprobacion y falla sin borrar datos si ya hay varias areas del mismo firmante.
En ese caso no eliminar firmas: revisar compatibilidad antes de revertir codigo.

## Secuencia de activación

1. Aplicar las migraciones de `ProviderHolderProfile` y contrato comercial a la base que atiende el entorno objetivo.
2. Cargar las versiones aprobadas y verificar el diagnóstico de una muestra de proveedores sin activar el flag.
3. Activar el flag en un entorno de pruebas y certificar publicar y confirmar reserva para cada combinación aprobada.
4. Ejecutar `pnpm audit:commercial-evidence-migration` contra el entorno objetivo. Es sólo lectura y clasifica evidencia como histórica genérica, pendiente, vencida o con alcance que aún requiere coincidencia de política. Para producción se exige `FASTT_DATA_ENV=production` y `FASTT_AUDIT_DATABASE_FINGERPRINT` con el fingerprint esperado; el informe devuelve el fingerprint efectivo y rechaza una conexión que no coincida. Así no puede confundirse un inventario de pruebas con uno operativo.
5. Activar por cohorte, en este orden: `staging`, `allowlist`, `percentage`, `general`. Si el diagnóstico difiere de la autorización actual, volver a `off`, conservar el inventario y corregir la política o la evidencia; nunca editar aprobaciones históricas para hacerlas encajar.

## Configuración de cohorte

| Variable                                     | Uso                                                                                                                           |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `FASTT_ENFORCE_COMMERCIAL_POLICY`            | Kill switch. Debe ser `true` para considerar cualquier cohorte.                                                               |
| `FASTT_COMMERCIAL_POLICY_ROLLOUT_STAGE`      | `off`, `staging`, `allowlist`, `percentage` o `general`. El valor por defecto es `off`.                                       |
| `FASTT_COMMERCIAL_POLICY_STAGING_HOSTS`      | Hosts separados por coma admitidos durante `staging`.                                                                         |
| `FASTT_COMMERCIAL_POLICY_DEPLOYMENT_ENV`     | Si vale `staging`, la etapa `staging` también queda admitida aunque el host no esté en la lista.                              |
| `FASTT_COMMERCIAL_POLICY_PROVIDER_ALLOWLIST` | IDs de proveedor separados por coma que forman el canary inicial.                                                             |
| `FASTT_COMMERCIAL_POLICY_ROLLOUT_PERCENT`    | Porcentaje estable posterior al allowlist.                                                                                    |
| `FASTT_AUDIT_DATABASE_FINGERPRINT`           | Sólo para auditorías de producción: fingerprint esperado de la base objetivo; evita certificar por error una base de pruebas. |

La certificación de cada cohorte debe incluir un proveedor sólo hotel, uno sólo tour y uno mixto.
La decisión se calcula en servidor con el ID del proveedor; ni cabeceras ni parámetros de URL pueden
activar el contrato. Los tours mantienen su puerta comercial estricta ya existente mientras la cohorte
amplía el contrato a las demás ofertas.

## Contexto y transición que deben conservarse

El titular se declara explícitamente como persona o entidad; no se deduce del nombre,
correo ni volumen. Nombre público y nombre legal tienen fines distintos. País del titular,
residencia fiscal, país del producto y beneficiario se evalúan según su función.
La modalidad de cobro se declara por línea comercial en `ProviderCommercialLine`;
una línea nueva no hereda permisos ni modalidad de otra. El valor histórico de la cuenta
no autoriza automáticamente una línea.

Cambiar titular, jurisdicción, actividad o cobro exige reevaluar las capacidades afectadas.
`not_applicable` proviene del diagnóstico, nunca de una elección libre de la interfaz.
Las semillas de gestión de casos no son una ratificación comercial. La versión y el
snapshot contractual de reservas anteriores deben conservarse.

Este runbook consolida los antiguos planes `phase-4-assessment.md`,
`phase-4-closure-plan.md` y `phase-4-research-decisions-2026-09-15.md`.
El contrato particular de vivienda está en el [anexo de alojamiento](../domains/lodging/policy-annex.md).
La firma real, la evidencia aplicable y la certificación por entorno siguen siendo puertas
operativas: eliminar los planes duplicados no las declara cumplidas.
