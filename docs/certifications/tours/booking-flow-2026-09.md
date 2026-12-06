# Certificación de ficha y checkout de tours — septiembre 2026

Status: pending-operational-evidence  
Document type: certification  
Owner: Tours / QA  
Last verified: 2026-12-03
Scope: ficha pública, selección, hold, checkout, confirmación, recuperación y persistencia del perfil de salida
Source of truth: código de ficha, inventario y checkout; esta página registra evidencia
Related code/tests: `src/pages/tours/`, `src/pages/booking/`, `tests/integration/tour-booking-e2e.test.ts`, `tests/catalog/tour-pdp-provider-preview-parity.test.ts`
Review trigger: completar la matriz pendiente o cambiar el contrato de ficha, hold o checkout

## Cierre automatizado

El código congela salida, tarifa, fechas, participantes, moneda, precio, preguntas y políticas en el hold. Checkout exige identidad, el `priceQuoteId` del hold y respuestas obligatorias. La confirmación es idempotente por hold, rechaza otra cuenta y recupera una reserva existente después de una respuesta perdida. Tours sólo admite pago al proveedor durante la experiencia.

Las pruebas focalizadas y la integración PostgreSQL aprobaron el 19 de septiembre de 2026. Incluyeron snapshot de preguntas, confirmación, reintento, propiedad, viaje y voucher.

## Evidencia de paridad de ficha — 2026-09-26

La ficha de proveedor y la pública comparten `src/pages/tours/[id]/index.astro`,
`TourGallery` y `TourDepartureSection`. La vista previa exige propiedad del proveedor,
se identifica como privada, excluye canonical/JSON-LD público y no monta el motor de
reserva, el CTA móvil, hold ni checkout. Si la descripción es demasiado breve o
repetitiva, muestra una alerta editorial con enlace directo a corregirla.

Validación aprobada:

- `tests/catalog/tour-pdp-provider-preview-parity.test.ts` y superficies relacionadas:
  23 pruebas.
- `PLAYWRIGHT_BROWSER=brave PLAYWRIGHT_BASE_URL=http://localhost:4321 PLAYWRIGHT_PUBLIC_CERTIFICATION=1 pnpm exec playwright test tests/e2e/public-marketplace-certification.spec.ts --project=brave --workers=1`.
- `pnpm run lint:tours`, `pnpm exec astro check` y `pnpm run build`.
- Presupuesto HTML local: `/tours` (300.006 B, 818 ms TTFB) y la ruta de destino de
  tours (321.035 B, 628 ms TTFB) quedaron dentro de sus límites. `/buscar/tours`
  excede su presupuesto HTML por 5.090 B y permanece como seguimiento de rendimiento.

La muestra local auditada sigue en vista previa y su descripción requiere revisión
editorial; la URL pública redirige al catálogo porque el tour no está publicado. Esto
confirma el aislamiento, pero no sustituye la matriz comercial con una oferta publicada
de datos reales.

## Matriz pendiente de ficha

- Dos tarifas con condiciones diferentes y cambio sin estado residual.
- Salida compartida con idiomas y grupo mixto.
- Salida privada como solicitud/cotización, sin hold instantáneo.
- Cupo agotado con alternativa útil.
- Galería con una/varias fotos, móvil, teclado y lector.
- Ficha útil sin fecha y sin coordenadas.

## Matriz pendiente de checkout

- Sin sesión y sesión vencida con retorno al mismo hold.
- Pregunta obligatoria ausente.
- Cambio de precio o tarifa.
- Último cupo y doble clic.
- Hold vencido.
- Pérdida de respuesta y recuperación.
- Política de pago incompatible.
- Reserva visible sólo para el comprador en `/trips`.

## Criterio de cierre

Todos los escenarios deben registrar `passed` en un proveedor controlado, sin datos personales en la evidencia. Un fallo abre una corrección ligada al escenario. No ampliar rollout basándose únicamente en fixtures o pruebas de superficie.

## Persistencia del perfil de salida — 2026-09-30

Tres escenarios aprobados contra PostgreSQL aislado mediante la ruta real:

```bash
pnpm exec vitest run tests/integration/tour-slot-profile-persistence.test.ts --reporter=dot
```

- Inserción y actualización del perfil conservan íntegramente las filas de `DailyInventory`, incluidas fechas, cupos y `reservedCount` positivo. La actualización conserva `TourSlotProfile.createdAt`.
- Una edición normal conserva íntegramente `VariantInventoryConfig`. El cambio explícito del cupo predeterminado conserva su horizonte y `createdAt`, sin modificar fechas existentes.
- `maxPax` actualiza el máximo de grupo en perfil y `VariantCapacity`; el cupo predeterminado se inicializa cuando falta o cambia con la acción explícita del formulario.

La autenticación y el refresco de caché están simulados; las lecturas y escrituras PostgreSQL son reales. Los fixtures se eliminan al terminar. Esta evidencia no certifica autenticación real ni sustituye la matriz comercial pendiente.

## Recorrido local sintetico del 3 de diciembre de 2026

Ampliacion de evidencia, no sustitucion de la matriz historica pendiente.
Responsable de ejecucion: agente Codex con autorizacion del titular; MFA administrativo
completado por el titular. Portal local en terminal visible de VS Code, LibreWolf y
base de desarrollo alojada previamente autorizada; no era staging aislado.
Integracion automatizada adicional sobre PostgreSQL local desechable.

Version: arbol de trabajo con cambios sin commit. Referencia Git observada al registrar
esta evidencia: `536afdbca9c2219a0f6b54e322f75e2d0748c096`. Esa referencia **no identifica por si sola**
el codigo probado ni un despliegue. Para certificar una liberacion se debe fijar el
diff/version final y repetir las comprobaciones en el entorno objetivo.

Observado desde la interfaz, con documentos y condiciones expresamente sinteticos:

1. Credencial del guia, habilitacion del operador, itinerario, seguridad y seguro
   conservaron revisiones independientes. Las aprobaciones de prueba no acreditan
   personas, permisos o cobertura reales. La carga no aprobo por si sola.
2. Publicacion reevaluada por servidor; oferta activada y experiencia publicada.
3. Precio y cupo configurados desde calendario. Se corrigio la falta de refresco de
   `SearchUnitView` al terminar la materializacion de precios. Se ejecuto el trabajador
   habitual para los trabajos de prueba; **no se certifico su planificacion autonoma**.
4. Se corrigio moneda de la proyeccion: conserva la de `EffectivePricing`, no etiqueta
   BOB como USD. Busqueda, hold, checkout y confirmacion coincidieron en BOB 122.
5. Checkout dejo de presentar el total como impuestos adicionales: servicio BOB 122,
   adicionales BOB 0 y total BOB 122. Datos del viajero exclusivamente ficticios.
6. Confirmacion con voucher y reserva visible en la cola Proximas del proveedor,
   dos adultos, salida 4 de diciembre a las 09:00. Saldo pendiente; ningun cobro.

Referencias locales de la muestra (pueden dejar de existir; no son fixtures reutilizables):
producto `df7746a8-f728-4254-925e-a1e5a510ee7f`, reserva
`b5bd45c2-58a1-4b7c-ba55-ac3ef7c55537`, consulta en
`/trips/b5bd45c2-58a1-4b7c-ba55-ac3ef7c55537` y
`/booking/b5bd45c2-58a1-4b7c-ba55-ac3ef7c55537` con la sesion correspondiente.
No crear otra reserva para sustituir una respuesta perdida sin consultar la existente.

Pruebas ejecutadas y observadas durante el trabajo:

- Lote focalizado: 67 pruebas en nueve archivos, incluyendo decisiones de publicacion,
  autorizacion, API de publicacion/seleccion, acuerdo, navegacion y proyeccion de precio.
- Despues del ajuste de cargos: dos pruebas de navegacion/desglose aprobadas.
- Tres guardrails de pureza de lectura y precio canonico aprobados.
- Cinco casos de `tests/integration/tour-booking-e2e.test.ts` aprobaron en PostgreSQL
  aislado, incluidos cambio de identidad/modalidad y snapshots incompatibles.
- ESLint de archivos afectados y `git diff --check` aprobados. `astro check`:
  cero errores, ocho advertencias y 291 hints. No se atribuye un build nuevo a esta corrida.

Los lotes se superponen: no sumar sus recuentos como cobertura unica. Los resultados
de consola y observaciones UI constan en la conversacion de ejecucion; no existe aun
un paquete durable completo de capturas, reportes y huellas del diff. Los logs temporales
no son evidencia permanente. Repetir y archivar la corrida de liberacion antes de abrir.

Limites: checkout habilitado solo en configuracion local y cohorte del proveedor de
prueba; no despliegue ni activacion productiva. No certifica cancelacion UI, concurrencia
alojada, recuperacion de cuenta/correo, procesamiento documental hospedado, devoluciones,
conciliacion, comision real, restauracion o alertas. No habilita operaciones ni convierte
aprobaciones sinteticas en verificaciones reales. La fase E tiene recorrido feliz local
completo; **la certificacion comercial/alojada sigue abierta**.

El [mapa de procesos](../../domains/tours/marketplace-process-map.md) conecta esta evidencia
con las anteriores y con las puertas del runbook de beta, sin declarar cerradas sus brechas.

## Version congelada y evidencia reproducible de beta

Registro del 3 de diciembre de 2026 para la primera puerta de preparacion de beta.
No cambia el estado pendiente de certificacion alojada de este documento.

- Candidata funcional: commit `a40145777aeca03a6f4f4659142cd943bbc537d1`, arbol
  `973e431c60ad41439f4f4c45e667bbf23dafe3c6`. El repositorio estaba limpio al seleccionar
  esta referencia; no es el arbol sin commit usado en la observacion local anterior.
- Archivo completo: 3.005 fuentes con SHA-256 individuales; SHA-256 de `source.tar`:
  `7af8e7a7812d71782177945787051f9a07cfda9030bfea2f0cfc699ef29020cc`.
- Paquete local: `artifacts/beta-evidence/a4014577-phase1-v5`. Esta carpeta esta fuera
  de Git; conservarla antes de limpiar artefactos y transferirla al destino aprobado
  antes de una liberacion. No hay backup externo ni firma digital acreditados aqui.
- Herramienta y matriz agregadas despues de la candidata, capturadas aparte en el
  paquete. No se atribuyen al commit funcional ni alteran su archivo de fuentes.
- Runtime observado: Node `v24.4.1`, pnpm `9.15.4`, macOS arm64. `.nvmrc` recomienda
  `v22.12.0`; estos resultados no acreditan esa version ni otro hosting.

La reconstruccion usa lockfile congelado, sin scripts de instalacion ni configuracion
operativa. Los primeros intentos offline fallaron por un paquete ausente del cache;
se conservaron sus resultados. Una corrida posterior con acceso al registro paso.
El paquete final incorpora controles adicionales de identidad, alteracion y archivos
inesperados; no combina resultados de las corridas anteriores.

| Comprobacion de esta candidata | Resultado de la corrida final |
| --- | --- |
| Reconstruccion desde lockfile | Aprobada. |
| Pruebas del verificador de evidencia | 10 aprobadas; detectan runtime distinto, fuentes/archivo alterados y evidencia incompleta. |
| Logica, API adaptada y guardrails seleccionados | 164 aprobadas en 22 archivos; cero omitidas. |
| Renderizado seleccionado | 26 aprobadas en cinco archivos; cero omitidas. |
| Tipos | Aprobados: cero errores, ocho advertencias y 291 hints. |

La matriz registra 12 escenarios y ocho fuentes documentales previas, manteniendo
fecha, hash y limites de cada documento. Siete escenarios tienen regresiones
seleccionadas nuevas; cinco quedan sin ejecucion operativa en esta puerta. Los doce
conservan pendientes para certificar la operacion alojada o aprobar decisiones reales.
Las 190 pruebas de candidata y las diez de herramienta son lotes distintos; no se
suman a pruebas historicas como certificacion integral.

La comparacion contra `536afdbca9c2219a0f6b54e322f75e2d0748c096` identifica 72 rutas
cambiadas: clasificacion/verificacion, navegacion, decisiones de publicacion, proyeccion
de precios/moneda, desglose de checkout y sus pruebas/documentacion. Esa referencia
anterior no identifica exactamente el arbol historicamente probado: el diff es una
comparacion entre puntos Git conocidos, no una prueba de vigencia de la evidencia vieja.

Medir con el [procedimiento reproducible](../../runbooks/beta-release-evidence.md).
Medicion final: cinco de cinco indicadores tecnicos aprobados; verificacion posterior
del paquete aprobada. No es un porcentaje de certificacion comercial del sistema.
Cinco indicadores deben pasar: identidad, integridad, trazabilidad, conservacion y
regresion seleccionada. El cierre tecnico permite pasar a verificar entornos con
esta candidata; el titular confirma alcance/version. No autoriza apertura, contratos,
migraciones, despliegue ni herencia de aprobaciones sinteticas. La fase 2 debe resolver
entorno objetivo, runtime, aislamiento y restauracion antes de certificar operaciones.
