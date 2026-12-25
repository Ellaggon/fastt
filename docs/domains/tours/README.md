# Dominio Tours

Status: active  
Document type: index  
Owner: Tours / Engineering  
Last verified: 2026-10-05
Scope: descubrimiento, ficha, reserva y operación del proveedor
Source of truth: documentos canónicos enlazados en este índice  
Review trigger: cambio del contrato o de las superficies públicas y del proveedor de tours

## Leer primero

- [Composición de cumplimiento](./compliance-policy-composition.md): familias, sustituciones, contratos históricos y simulación administrativa.

- [Negocios y experiencias: catálogo de encaje](./experience-business-catalog.md): tipos de proveedor, actividades, formatos, límites y mapa editable Excalidraw.

- [Políticas comerciales de tours](./policies.md): contrato, editor, preview y compatibilidad histórica.
- [Acuerdo económico inicial](./commercial-terms.md): propuesta de cobro directo, comisión, base, devengo y cancelaciones; pendiente de aceptación.
- [Matriz comercial BO v1](./policy-annex.md): borrador sin firma. No exige documentos nuevos hasta que Políticas, Finanzas y Operaciones Tours la ratifiquen.
- [Catalogo documental BO](./document-requirements-bo.md): propuesta por sujeto y departamento, fuentes, vacios de verificacion y minimo para Fastt; no habilita operaciones.
- [Playbooks del proveedor](./tour-provider-playbooks.md): cuatro flujos de trabajo; creación/publicación separadas en dos playbooks conectados, con datos y diagnóstico compartidos.
- [Preparar y publicar: dos playbooks](./tour-preparation-publication.md): contrato de separación, continuidad, pantallas y criterios de aceptación implementado en código local.
- [Contrato de interfaz de playbooks](./tour-playbook-ui-contract.md): cambios por componente, estilos actuales, formularios, tareas y publicación.
- [Navegación y verificación de playbooks](./tour-playbook-navigation-contract.md): identidades, compatibilidad, sesiones, ejecución y criterios de cierre.
- [Taxonomía de datos](../../engineering/tour-vertical-table-taxonomy.md): Product → Variant/tour_slot → RatePlan → inventario → reserva.
- [ADRs de Tours](../../engineering/adr/README.md): capacidades diferidas y expansiones de esquema.
- [Rollout canary](../../engineering/tours-rollout-canary.md): habilitación gradual.

## Operación y evidencia

- [Base operativa de tours](../../certifications/platform/tour-operational-baseline-2026-12-09.md):
  candidata y matriz de fase 4; separa regresiones locales, evidencia historica y escenarios pendientes.

- [Mapa de procesos y evidencia de beta](./marketplace-process-map.md): actores, paginas,
  retornos, certificaciones reutilizables y puertas pendientes de apertura.

- [Certificación multinacional técnica](../../certifications/tours/multinational-compliance-2026-10-31.md): BO/CL sintéticos, conservación de registros y archivo documental; no habilita países ni ratifica normativa.

- [Preparación y sesiones v2](../../certifications/tours/preparation-parity-2026-10-01.md): paridad local en escritorio/móvil y persistencia por producto en producción; revalidación de las últimas correcciones en producción y caso HTTP negativo pendientes.
- [Reparación de políticas incompatibles](../../runbooks/tour-policy-remediation.md).
- [Certificación de políticas](../../certifications/tours/policies-2026-09-21.md).
- [Certificación de ficha y checkout](../../certifications/tours/booking-flow-2026-09.md).
- [Certificación de verificación por línea](../../certifications/verification/line-gates-2026-09-26.md).
- [Auditoría de modos fiscales heredados](../../certifications/fiscality/legacy-invoicing-modes-2026-09-28.md): datos de producción clasificados sin mutar reservas.
- [Certificación financiera transversal](../../certifications/financial/booking-payment-commission-cancellation-2026-09-28.md): evidencia parcial de reserva, conciliación y cancelación; no certifica cobro real ni comisión aceptada.

Las certificaciones describen qué se probó en una fecha. Los documentos de este directorio definen el comportamiento vigente.

## Registro de realización de paseos

El proveedor registra la asistencia y declara la realización del paseo. La declaración queda
pendiente hasta que el viajero confirme o informe una discrepancia. La confirmación suma una
prestación acreditada. Las discrepancias abiertas quedan fuera del cálculo hasta su resolución.

El Centro de Mando permite resolver la discrepancia con permisos para el proveedor y MFA reciente.
Puede acreditar la prestación, registrar el incumplimiento o excluir la reserva sin atribuir culpa.
La decisión conserva el motivo y la referencia de evidencia. Los indicadores internos muestran
el historial y los últimos 90 días. El flujo conserva los cobros, reembolsos y reseñas originales.

Para validar el flujo en Preview, usa reservas sintéticas y cuentas distintas para proveedor,
viajero y administración. Comprueba que declarar el paseo deja el contador en cero y que
confirmarlo lo lleva a uno. En una segunda reserva, comprueba la exclusión de una discrepancia
abierta y su resolución con MFA. Las pruebas automatizadas están en
[tour-p2-runtime-trust.test.ts](../../../tests/integration/tour-p2-runtime-trust.test.ts).
