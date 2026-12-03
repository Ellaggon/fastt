# Version y evidencia de una candidata de beta

Status: active
Document type: runbook
Owner: Engineering / titular de Fastt
Last verified: 2026-12-03
Scope: congelar fuentes, relacionar escenarios y conservar ejecuciones reproducibles sin activar servicios
Source of truth: scripts/beta-release-evidence.mjs y scripts/beta-evidence-plan.json
Related code/tests: scripts/beta-release-evidence.test.mjs, tests/unit/verification-lifecycle-coherence.test.ts, tests/integration/tour-booking-e2e.test.ts
Review trigger: nueva candidata, cambio de escenarios, runtime, lockfile o evidencia requerida

Lector: agente de Engineering y titular que confirma alcance. Accion: producir una
referencia verificable para las siguientes puertas del
[runbook de beta](private-beta-release.md), no una autorizacion de apertura.
Complementa el [mapa de procesos](../domains/tours/marketplace-process-map.md).

## Estrategia y limites

1. Seleccionar un commit existente, no una rama movil ni una carpeta con cambios
   funcionales sin identificar. El archivo de fuentes proviene de `git archive`;
   no incluye `.git`, `.env` local, sesiones, dumps ni archivos ignorados.
2. Conservar SHA-256 del archivo y de cada fuente, arbol Git, runtime, gestor y
   lockfile. La herramienta puede agregarse despues del commit candidato: se captura
   separadamente en `tooling/`. No afirmar que el commit contiene esa herramienta.
3. La matriz versionada enlaza escenarios, codigo, pruebas y documentos historicos.
   Cada escenario conserva responsable de la siguiente fase mediante su fase y
   pendiente explicito. El titular conserva las decisiones comerciales.
4. Ejecutar comprobaciones nuevas sobre la copia exacta con dependencias reconstruidas
   desde el lockfile. No son pruebas con otra DB: este paquete no lleva credenciales
   y no ejecuta las integraciones PostgreSQL ni una prueba UI como sustitucion oculta.
5. Mantener cada intento, incluidos fallos. Nunca sobrescribir una corrida para
   aparentar exito. Una nueva candidata o herramienta requiere otro paquete.

Los cambios de desarrollo se hacen en el proyecto normal. La copia solo verifica
reconstruccion e identidad; no es otro sistema operativo ni reemplaza las pruebas
visibles que habra que hacer en las siguientes fases.

## Capturar y ejecutar

Revisar primero `git status --short`, commit y alcance. El capturador rechaza cambios
funcionales no confirmados. Tolera cambios documentales y de estas herramientas,
pero los enumera como excluidos de las fuentes candidatas. No ejecutar commit, merge
ni despliegue automaticamente para superar ese rechazo.

```bash
node --test scripts/beta-release-evidence.test.mjs
node scripts/beta-release-evidence.mjs capture artifacts/beta-evidence/<identificador-unico>
node artifacts/beta-evidence/<identificador-unico>/tooling/beta-release-evidence.mjs run artifacts/beta-evidence/<identificador-unico>
node scripts/beta-release-evidence.mjs verify artifacts/beta-evidence/<identificador-unico>
node scripts/beta-release-evidence.mjs measure artifacts/beta-evidence/<identificador-unico>
```

La instalacion usa `--offline --frozen-lockfile --ignore-scripts`: no actualiza
dependencias ni ejecuta postinstall. Si falta un paquete local, el intento falla y
conserva el motivo. Tras autorizar acceso al registro, capturar otro paquete y pasar
`--download-dependencies` a `run`; sigue usando lockfile y omitiendo scripts de ciclo
de instalacion. No reutilizar el intento fallido.

El entorno hijo solo recibe rutas basicas y `FASTT_DATA_ENV=test`, sin variables de
servicios, `NODE_OPTIONS` ni banderas de produccion heredadas. La copia no contiene
`.env.test`; el setup de pruebas mantiene sus controles de aislamiento. No pasar
credenciales operativas para forzar un exito. Agregar integracion aislada en otra
puerta, con su procedimiento autorizado, no al grupo sin credenciales.

Los grupos ejecutan Vitest con reporte JSON y log; Astro check conserva log y codigo
de salida. Un grupo con cero pruebas, archivo faltante, tests omitidos, fallo o timeout
no pasa. Este paquete no afirma build productivo, UI autenticada, rendimiento,
entrega de correo ni certificacion alojada. Runtime observado y recomendado se
registran por separado; una corrida en Node 24 no acredita Node 22.

## Que se conserva

- `source.tar`, `snapshot.json`: fuentes reconstruibles, commit/arbol y huellas.
- `plan.json`: alcance y matriz exactos de esa corrida.
- `tooling/`: ejecutor capturado, independiente de futuras ediciones del proyecto.
- `results/*.json` y `results/*.log`: resultados nuevos por grupo, sin mezclar fechas.
- `results.json`: comandos, inicio/fin, resultados y escenarios pendientes.
- `checksums.json`: indice de integridad del paquete, salvo dependencias y generados
  de la copia. Las fuentes originales se verifican con sus propias huellas.

El indice detecta alteraciones accidentales; no es firma digital ni proteccion contra
un actor capaz de reescribir simultaneamente evidencia e indice. No incorporar secretos
ni resultados de documentos personales. Si luego se necesita evidencia privada, definir
retencion y destino seguro antes de incluirla.

Los paquetes locales estan en `artifacts/`, fuera de Git. Antes de una liberacion se
deben conservar en el destino de artefactos aprobado y verificar la descarga. No
confundir una carpeta local con backup externo, firma ni evidencia de despliegue.

## Comparacion con certificaciones anteriores

El paquete conserva revision del documento, fecha declarada y hash. Esa fecha no
identifica el codigo historicamente probado. La referencia Git de diciembre solo
permite listar cambios entre dos puntos conocidos; no demostrar que el arbol local
antiguo coincidiera con ella. Una referencia inexistente deja comparacion desconocida.

Los resultados actuales se atribuyen solo a los tests ejecutados ahora. Los escenarios
con DB, navegador, documentos autenticos, hosting o decisiones comerciales quedan
pendientes aunque sus unitarias pasen. Los enlaces historicos permiten reutilizar
contexto y seleccionar regresiones, nunca sumar sus pruebas como corrida actual.

## Medicion y criterio de salida

| Indicador | Umbral de cierre tecnico |
| --- | --- |
| Identidad | Commit/arbol exactos y archivo de fuentes verificado. |
| Integridad | Todas las fuentes y archivos de evidencia indexados coinciden con sus huellas. |
| Trazabilidad | Todos los escenarios tienen codigo, evidencia previa y pendiente/fase explicitos. |
| Conservacion | Cada comprobacion nueva tiene comando, fechas, log y resultado; los fallos no se borran. |
| Regresion seleccionada | Instalacion fijada, grupos previstos sin omitidas y tipos aprobados. |

`phaseOneTechnicalComplete=true` exige los cinco indicadores. No es un porcentaje de
madurez del sistema ni certifica las fases siguientes. El titular confirma que el
alcance/commit son la candidata que quiere llevar adelante. Se puede comenzar la
verificacion de entornos con esa referencia sin abrir ventas; una candidata posterior
requiere capturar otra version y reevaluar los escenarios afectados.

## Reversion

No hay migraciones, datos ni flags que revertir. Conservar el intento y su fallo;
seleccionar otra candidata o corregir el proceso en el proyecto normal y capturar
un paquete nuevo. No borrar pruebas anteriores ni cambiar el snapshot para hacerlo pasar.
