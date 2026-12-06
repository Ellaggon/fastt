# Entornos y recuperación: evidencia del 3 de diciembre

Status: partial
Document type: certification
Owner: Engineering / titular del proyecto
Last verified: 2026-12-04
Scope: destinos locales, observación de Vercel y ensayo de recuperación PostgreSQL
Source of truth: artifacts/beta-environments y observaciones de Brave del 2026-12-03 y 2026-12-04
Related code/tests: scripts/beta-environment-audit.mjs, scripts/beta-environment-audit.test.mjs, scripts/beta-resource-probes.mjs, scripts/beta-restore-drill.mjs, scripts/beta-vercel-readonly.mjs
Review trigger: cambio de deployment, destinos, procedimiento de respaldo o criterios RPO/RTO

## Alcance y método

El titular seleccionó Vercel como candidato de beta. Se verificó el proyecto `fastt`
en Brave, sin desplegar, cambiar variables ni ampliar permisos. El procedimiento
repetible está en [operación PostgreSQL](../../engineering/supabase-migration.md).
Esta evidencia no reúne corridas históricas como si fueran una ejecución actual.

La candidata de fase 1 parte de `a40145777aeca03a6f4f4659142cd943bbc537d1`.
Las herramientas de este ensayo son cambios locales posteriores; no están desplegadas
ni convierten aquella revisión en una release nueva aprobada.

## Resultados medidos

- Ocho pruebas nuevas de clasificación lógica, ocultamiento de secretos y rechazo
  de destinos inseguros: aprobadas. ESLint de las cinco herramientas: aprobado.
- Configuración local: DB directa y pooler corresponden al mismo recurso lógico;
  Auth corresponde al mismo proyecto; imágenes y documentos usan buckets distintos.
  Falta declaración explícita de entorno. La base remota de tests es distinta,
  pero no se certificó como descartable ni se utilizó para restaurar.
- Cuatro sondas de solo lectura aprobadas: Auth, bucket de imágenes, bucket documental
  y caché. Artefacto: `artifacts/beta-environments/resource-probes-v1.json`.
- Vercel observado: dominio `fastt-five.vercel.app`, Production Ready, revisión
  `b32400812336c7dbe03ad2aa4b91a4f865dd062a`, distinta de la candidata; plan Hobby
  visible. Esto no acredita elegibilidad comercial ni aprobación de presupuesto.
- Consulta API de Vercel: HTTP 403 con la autorización CLI existente. Resultado
  conservado en `artifacts/beta-environments/vercel-readonly-final.json`.
  Los destinos efectivos de DB, Auth, archivos y caché del deployment siguen sin
  verificar. Las variables actuales tampoco prueban el runtime de un deployment viejo.
- Respaldo de `public` y `auth`: snapshot consistente obtenido, escritura de prueba
  rechazada por PostgreSQL y dump cifrado. Las primeras restauraciones fallaron;
  sus resultados negativos se conservan, no se computan como éxito.
  Se incorporaron `unaccent` y `pg_trgm`, dependencias existentes del esquema.
  La comparación de coordenadas flotantes usa sus bits, sin depender del formato
  decimal del servidor y sin excluir el resto de la fila.
- Ensayo final aprobado, separado de los intentos fallidos:
  `artifacts/beta-environments/restore-837309c5c78c4704925eff2000fba177/report.json`.
  Coinciden 186 tablas, 18.990 filas, huellas de contenido e inventario de columnas.
  Respaldo: 53,74 segundos; recuperación hasta datos verificados: 8,07 segundos.
  La fuente permaneció de solo lectura y el contenedor temporal fue eliminado.
  No es el RTO de la aplicación completa ni certifica propietarios, ACL o acceso Auth.

## Puertas para continuar

El cierre integral requiere aislamiento alojado, recuperación operativa de Auth y
aplicación, custodia independiente de claves y objetivos RPO/RTO aceptados. El procedimiento
vigente está en [recuperación de beta](../../runbooks/beta-recovery.md). Desconocido no
significa cero ni aprobado. No se cambiaron planes, firmas, cobros o decisiones documentales.

## Seguimiento del 4 de diciembre: recursos actuales

El titular pidió reformular el diseño sin contratar planes de pago. La ruta vigente
se añadió al runbook PostgreSQL: respaldos propios, certificación local y recuperación
medible; no exigir funciones gestionadas de pago. No cambia el alcance comercial elegido.

Observación de las cuatro consolas en Brave, de solo lectura:

- Supabase `fastt`, rama principal marcada Production y plan Free. La sección de
  respaldos indica que este plan no incluye respaldos del proyecto. La identidad
  observada coincide con DB/Auth de la configuración local.
- Upstash `fastt`, Free, TLS habilitado. Sin respaldos registrados y respaldo diario
  desactivado. El endpoint observado coincide con el configurado localmente.
- R2: imágenes en `first-step` y documentos en `fastt-documents-development`, ambos
  coinciden con la configuración local. El bucket documental tiene acceso público
  desactivado y no tiene dominio público asignado: esto es protección, no un bloqueo.
  El bucket de imágenes tiene acceso público y contiene además un prefijo documental
  histórico; no se abrieron sus archivos ni se determinó si contienen información sensible.
- Vercel: proyecto y sitio localizados, mismo deployment Production de la revisión
  anterior ya registrada. La lista de variables actuales no demuestra sus destinos
  efectivos. No se revelaron secretos, modificaron variables ni desplegó una revisión.

Ensayo nuevo de archivos, separado del ensayo PostgreSQL del día anterior:

- Resultado conservado en
  `artifacts/beta-environments/objects-2b43076e-26be-4175-ae82-1fb6cc85233e/report.json`.
- 69 objetos de imágenes y 11 documentales, 16.177.602 bytes en total.
- Copia cifrada y recuperación temporal con coincidencia SHA-256 por objeto;
  inventarios de origen estables. Recuperación local de bytes: 0,081 segundos,
  no RTO del servicio R2 ni de Fastt. El destino temporal fue eliminado.
- Diez pruebas de herramientas aprobadas en una corrida nueva: ocho de auditoría
  más dos de cifrado/restauración de objetos. No sumar como nuevas las ocho anteriores.

Continúa pendiente la periodicidad/retención externa de copias, recuperación operativa
de Auth/aplicación y aislamiento efectivo del hosting. No se certifica cierre de la fase
ni se impone comprar Supabase Pro o backups de Upstash para resolver estos pendientes.

### Mapa de conexiones: primer paso del alcance acotado

Artefacto: `artifacts/beta-environments/connection-map-2026-12-04.json`, contrastado
con el inventario nuevo `artifacts/beta-environments/config-2026-12-04-v2.json`.
Se registran los desconocidos como tales; no representan servicios ausentes ni aislados.

| Plano | Identificación demostrada | Conexiones y límite |
| --- | --- | --- |
| Desarrollo | Configuración local coincidente con las cuatro consolas | DB/Auth del mismo proyecto; buckets distintos; caché identificada. No es una base descartable ni prueba del proceso local en ejecución. |
| Producción Vercel | Proyecto, dominio, revisión y dashboard con sesión existente | Tres registros sintéticos visibles coinciden con la DB configurada localmente. No prueba identidad exacta de conexión ni aislamiento. |
| Preview Vercel | Deployment histórico de preparación de beta y homepage accesible | No es una candidata nueva; destinos efectivos de sus cinco servicios sin verificar. No ejecutar allí certificación con escrituras. |
| Certificación | Destinos temporales propios de los dos ensayos conservados | PostgreSQL sin red y recuperación de archivos en directorio privado; ambos eliminados. No existe por ello un staging alojado permanente certificado. |

La revisión local actual es `932ccece32df0ff5448aace0dbaa25f214467331`, distinta de
la candidata de fase 1 y del deployment Production. El Preview observado corresponde
en el panel a `5c02063c5ca3022ed4ae73c14aa03f50e1d82cf2`, rama
`codex/beta-service-readiness`. No se promovió ni desplegó código.

Una consulta nueva de solo lectura confirmó existencia de los marcadores sintéticos de
reserva, producto y proveedor observados en Production. No se añadieron marcadores,
no se cambiaron sus estados y no se leyeron datos personales. La coincidencia requiere
tratar el aislamiento como no demostrado, incluso si los nombres de entorno son distintos.

La inspección de Source/Output en Vercel identifica la revisión y la función SSR, pero
no proporciona las huellas de sus conexiones. El diagnóstico existente `infra-region`
escribe claves temporales de caché; deliberadamente no se invocó como prueba de solo
lectura. El siguiente cierre de esta puerta requiere atestación de destinos del runtime
o configuración verificable de cada deployment, sin revelar secretos. El mapa está
producido; la verificación del aislamiento alojado permanece pendiente, no aprobada.

### Contraste dirigido de variables del mismo día

La lista inicial era parcial: buscar por nombre mostró variables adicionales. No se
debe interpretar una fila no visible como configuración inexistente. El mapa JSON fue
actualizado con esta evidencia de configuración actual, separada del runtime anterior:

| Recurso | Configuración actual observada | Resultado de aislamiento |
| --- | --- | --- |
| PostgreSQL | Pooler, URL alternativa y directa con entradas comunes para Production y Preview | No hay separación demostrada en estas entradas. Valores secretos no revelados. |
| Auth | URL y claves de Supabase con entradas comunes para Production y Preview | No hay separación demostrada. No se copian claves al informe. |
| Imágenes | Cuenta y bucket R2 para All Environments | Identificadores no credenciales contrastados con consola/local: mismo bucket. Se ocultaron de nuevo tras comprobarlos. |
| Documentos | Búsqueda R2_DOCUMENTS sin resultados | Falta configuración documental separada en las variables de proyecto observadas; no prueba ausencia en el runtime previo. |
| Caché | URL y token REST comunes a Production y Preview | No hay separación demostrada. Valores secretos no revelados. |

La clasificación explícita `FASTT_DATA_ENV` tampoco devuelve resultados en las variables
de proyecto. No se cambiaron asignaciones ni se revelaron contraseñas/tokens. Estos
hallazgos permiten continuar el resto del plan sin renovar acceso CLI; su rechazo sigue
siendo una limitación de la lectura automática, no de toda la auditoría por navegador.
Los ensayos destructivos continúan restringidos a destinos locales propios y aislados.

## Dictamen de la corrida consolidada

Resultado del 2026-12-04: **aprobado para recuperación acotada de datos y bytes**,
no para apertura ni para recuperación operativa completa de Fastt. Esta corrida es
nueva y no suma como propias las pruebas o mediciones del día anterior.

Evidencia principal:
`artifacts/beta-environments/cycle-2df88aeb-808f-4700-a0c5-3b8ef931c9a8/report.json`.
El informe enlaza los dos ensayos individuales y conserva el resultado de simulación.

- Trece pruebas Node de herramientas y siete pruebas Vitest de caché/sesión: aprobadas.
- Snapshot nuevo de 186 tablas y 18.989 filas, restaurado con conteos, huellas de filas
  e inventario de columnas coincidentes. Recuperación verificada: 13,84 segundos.
  El origen rechazó escrituras y el contenedor aislado fue eliminado.
- Ochenta objetos recuperados con integridad comprobada. Recuperación de bytes en
  disco temporal: 0,167 segundos. Inventarios de origen estables y destino eliminado.
- Caché vacía reconstruida desde su fuente simulada; un fallo de esa fuente no se
  interpreta como recuperación exitosa. Perder el estado de espera del rollout reinicia
  su ventana, no permite expansión inmediata. No se hicieron llamadas remotas en esas pruebas.
- La lógica de sesión consulta identidad de nuevo ante pérdida de caché y rechaza una
  identidad inválida o una petición sin sesión. El servicio de identidad estaba simulado:
  esto no certifica recuperación real de Supabase Auth, configuración, correo o MFA.
- ESLint y formato de las herramientas/pruebas nuevas: aprobados.

La ejecución repetible está en `scripts/beta-recovery-cycle.mjs --run` y el procedimiento
canónico en [recuperación de beta](../../runbooks/beta-recovery.md). No quedó instalado
un horario automático ni se subieron copias fuera del equipo. El coordinador mantiene
explícitamente negativos esos controles y el cierre integral de la fase.

### Seguimiento posterior: copia externa y programación

Tras autorización explícita del titular se ejecutó la copia externa, no solo su
preparación. Evidencia:
`artifacts/beta-environments/cloud-copy-0e15e663-241a-4b73-aee8-9e99c5d42016/report.json`.
Se conservaron dos archivos cifrados y un manifiesto sin claves en el bucket privado
existente; 23.125.249 bytes. Las tres descargas coincidieron con sus SHA-256. El dump
descargado autenticó y coincidió con el previamente restaurado; los 80 archivos del
archivo remoto se recuperaron de nuevo en un directorio temporal, luego eliminado.
No se reejecutó PostgreSQL sobre la descarga: se comprobó identidad exacta del dump
ya restaurado y su autenticación. No se enviaron claves ni se cambiaron permisos.

La consola mostró cuotas incluidas y consumo bajo; además, la herramienta midió en vivo
los tres buckets (16.177.602 bytes antes del envío) y aplicó sus límites preventivos.
Referencia de paneles: `artifacts/beta-environments/cloudflare-quota-2026-12-04.json`.
La medición de facturación y el inventario tienen períodos distintos; no se extrapolan.

Automatización **Respaldo diario cifrado de Fastt**, ACTIVE. La regla inicial con zona
explícita fue aceptada, pero su próxima ejecución calculada no correspondía a Bolivia.
Se corrigió a comprobaciones cron locales de Santiago a las 09:00 y 10:00 y un control
de aplicación que solo inicia a las 09:00-09:59 de Bolivia y evita duplicados diarios.
Tres pruebas nuevas verifican verano/invierno, margen dentro de la hora y duplicados.
La próxima comprobación nominal observada es 2026-12-05T12:00Z: a esa hora el control
debe omitir; la segunda, 13:00Z, corresponde a las nueve de Bolivia. Depende del equipo
y Codex, y no se certifica cumplimiento futuro solo por guardar una regla.

Prueba manual del proceso actualizado aprobada:
`artifacts/beta-environments/cycle-8f557aef-3032-4ec3-9e58-7c7b41e355da/report.json`.
Incluye 16 pruebas de herramientas y siete de simulación. Conserva 80 archivos originales,
excluyendo el prefijo de copias que ya existe en R2; no hubo crecimiento recursivo.
Esta corrida no se suma con la anterior como un único resultado.

La copia está fuera del equipo, pero las claves todavía no tienen custodia fuera de él;
el destino sigue en la misma cuenta/bucket R2. Permanecen sin certificar recuperación
operativa de Auth, referencias DB/archivos e aislamiento alojado. No se aceptaron objetivos
RPO/RTO ni se autorizó retención con borrado. El resultado integral sigue siendo parcial.

La activación recibida durante la configuración produjo una corrida nueva aprobada
(`cycle-5702f1a0-1e2b-477b-b761-05063195bc5d/report.json`) y una copia externa verificada
(`cloud-copy-d4fea4fb-84ee-49d1-aba1-269482d0f018/report.json`), bajo el mismo directorio
de artefactos. No se usó una corrida histórica ni se enviaron claves. Esa activación
fuera de la hora acordada motivó la corrección anterior; no acredita el horario deseado.

El control HTTP local existente pasó 56 pruebas, pero no se activó en Vercel.
Posteriormente se publicó una contención más restrictiva en **fastt**: WAF
`Environment Equals Preview` → `Deny`. El Preview histórico devolvió 403 con sesión
de Brave; Producción respondió 200 sin credenciales y cargó la configuración del proveedor
con sesión. No había otros custom rules ni bypass de sistema. Evidencia:
`artifacts/beta-environments/preview-containment-2026-12-04.json`.
Es bloqueo HTTP reversible, no staging funcional ni aislamiento de recursos, builds o
procesos externos. No se desplegó código ni se revocaron credenciales compartidas.
El titular no dispone aún de medio externo para claves: su custodia sigue pendiente,
incluidas las claves nuevas de cada corrida. Procedimiento en el runbook enlazado.
