# Respaldo y recuperación de beta

Status: active
Document type: runbook
Owner: Engineering / titular del proyecto
Last verified: 2026-12-06
Scope: respaldos propios, ensayos aislados y recuperación acotada con los recursos existentes
Source of truth: scripts/beta-recovery-cycle.mjs y herramientas de recuperación enlazadas
Related code/tests: scripts/beta-restore-drill.mjs, scripts/beta-object-recovery.mjs, scripts/beta-environment-audit.test.mjs, scripts/beta-object-recovery.test.mjs, scripts/beta-recovery-cycle.test.mjs, tests/unit/beta-cache-recovery.test.ts, tests/unit/beta-auth-recovery.test.ts
Review trigger: cambio de destinos, custodia, horarios, política de retención o alcance de beta

La operación del esquema y las migraciones permanece en
[PostgreSQL](../engineering/supabase-migration.md). Este procedimiento no activa servicios
ni autoriza la apertura comercial de la [beta privada](private-beta-release.md).

## Auditar destinos y ensayar restauración sin contaminar la fuente

Responsable: Engineering; el titular acepta los objetivos de recuperación antes de abrir beta.
Objetivos aceptados por el titular el 2026-12-05: RTO máximo de 24 horas y RPO máximo
de 24 horas. Son criterios de aceptación, no garantías ni resultados certificados.
Medir RTO desde la interrupción simulada hasta recuperar acceso autenticado y recursos
necesarios; medir RPO desde el incidente hasta la captura consistente recuperable más
reciente. Incluir descarga, descifrado, configuración y validación, no solo restauración SQL.
Una ejecución manual satisfactoria no acredita continuidad diaria: comprobar marcadores
de corridas verificadas y registrar cualquier intervalo superior a 24 horas como incumplimiento.
Ejecutar desde la raíz del repositorio:

```bash
node --test scripts/beta-environment-audit.test.mjs
node scripts/beta-environment-audit.mjs artifacts/beta-environments/config-UNICO.json
node scripts/beta-resource-probes.mjs artifacts/beta-environments/probes-UNICO.json
node scripts/beta-restore-drill.mjs
node --test scripts/beta-object-recovery.test.mjs
node scripts/beta-object-recovery.mjs
```

El inventario compara recursos lógicos, no contraseñas ni formas de conexión: directo y
pooler de un mismo proyecto Supabase no acreditan aislamiento. Un destino desconocido no
equivale a un destino vacío. Las sondas solo consultan salud de Auth, buckets y caché con
la configuración local; no demuestran la configuración efectiva del deployment alojado.

El ensayo usa una transacción de origen repetible y de solo lectura, verifica que rechaza
escrituras y exporta un snapshot consistente de `public` y `auth`, incluyendo las
extensiones `unaccent` y `pg_trgm` requeridas por el esquema existente. Requiere Docker y la
imagen PostgreSQL 17. Cifra el dump con AES-256-GCM y restaura exclusivamente en un
contenedor nuevo, identificado por ejecución, sin red ni puertos publicados. Contrasta
conteos, huellas de filas e inventario de columnas y elimina solo su propio destino.
No ejecuta migraciones ni levanta la aplicación sobre los datos copiados.

Los resultados quedan en `artifacts/beta-environments/restore-<id>/report.json`.
El respaldo cifrado contiene datos de autenticación sensibles; su clave se conserva
separada en `artifacts/beta-environments/keys/`, ambos con permisos restrictivos. Esta
separación local no es custodia externa ni respaldo durable independiente. No adjuntar
claves, dumps, credenciales ni datos de usuarios a documentación o conversaciones.

Un fallo conserva resultado negativo, no una certificación. Incluso un ensayo aprobado
solo acredita esos esquemas: excluye objetos R2, configuración del servicio Auth,
otros esquemas gestionados, hosting y caché. El tiempo hasta datos verificados no es el
RTO de toda la aplicación. Propietarios y ACL no se restauran; los roles auxiliares se
crean sin login, por lo que tampoco certifica permisos operativos. El RPO requiere una
cadencia de respaldo demostrada; un dump
puntual no lo mide. Registrar objetivos aceptados y ensayar la recuperación completa.
Consultar las limitaciones de selección por esquema en la
[documentación oficial de pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html).

Para Vercel, `scripts/beta-vercel-readonly.mjs` consulta únicamente GET usando la sesión
CLI existente y emite huellas, nunca valores secretos. Un HTTP 403 bloquea esa evidencia:
no ampliar permisos ni sustituirla por la sesión del navegador automáticamente. Las
variables actuales del proyecto tampoco demuestran las incorporadas a un deployment
anterior. Comparar commit desplegado con candidata y verificar destinos efectivos de
Preview y Production antes de pruebas alojadas con escrituras o documentos auténticos.

## Ruta de beta con los recursos existentes

Restricción del titular del 2026-12-04: no contratar planes de pago para resolver esta
verificación. La ausencia de respaldos gestionados en el panel no exige un upgrade.
Supabase recomienda exportaciones propias y copias externas para proyectos gratuitos:
[respaldo oficial](https://supabase.com/docs/guides/platform/backups).

1. Respaldar PostgreSQL y objetos cifrados con las herramientas siguientes. El ensayo
   de objetos verifica inventario estable, ETag y bytes en un destino temporal privado;
   no escribe en el origen y falla si supera sus límites preventivos.
2. Recuperar configuración, roles y acceso Auth: restaurar filas no demuestra login.
   Ejecutar `node scripts/beta-auth-access-drill.mjs --portal`: detiene el origen sintético,
   restaura Auth oficial y el baseline canónico con fixtures y levanta el portal SSR real
   en una copia sin `.env`. Reutiliza dependencias instaladas. Comprueba login por el
   endpoint real, paneles de proveedor y revisor, permisos cruzados y bytes de un PDF
   recuperado en S3 local Moto; no acredita seguridad ni disponibilidad de Cloudflare.
   Sin `--portal` solo comprueba identidad y guards, no el portal. Usa puertos de loopback;
   la red Docker no bloquea salida a Internet. No introducir cuentas reales ni cambiar MFA.
   El tiempo incluye restauración y verificaciones HTTP, no instalación del equipo,
   dependencias, hosting, DNS, SMTP, MFA ni recorrido manual. Las inspecciones del PDF
   son fixtures, no certificación antivirus. SIGTERM o Ctrl+C elimina solo sus recursos.
3. Probar reconstrucción de cachés y pérdida de contadores/espera de rollout sin vaciar
   Upstash real. No todo su estado es descartable ni requiere backup gestionado de pago.
4. Certificar en Docker descartable o en Preview separado autorizado. Un nombre distinto
   no aísla datos. Demostrar periodicidad, retención y custodia según las secciones siguientes.

El cierre sigue siendo funcional: destinos identificados, pruebas sin contaminación,
datos y archivos recuperables, acceso operativo recuperado y tiempos/pérdida máxima
aceptados y medidos. No exige un botón de backup de pago, PITR ni disponibilidad continua.
La retención aún requiere decisión del titular; la cadencia diaria y los objetivos anteriores
requieren evidencia del ejecutor real y no se deducen de un ensayo puntual. No activar cron, nuevos servicios,
subidas de copias, cambios de plan ni despliegues mediante este procedimiento escrito.
La apertura comercial mantiene las puertas del runbook de beta y la elegibilidad de
los planes utilizados; no se convierte en prueba interna sin decisión del titular.

## Corrida consolidada y límites de automatización

```bash
node scripts/beta-recovery-cycle.mjs --run
```

El coordinador ejecuta pruebas de herramientas, pruebas simuladas de caché/sesión y
los dos ensayos de recuperación en secuencia. Usa un lock local para evitar solapamiento,
crea evidencia nueva por ejecución y no sustituye ni suma resultados históricos. Si
encuentra un lock, investigar la ejecución antes de retirarlo; no forzar una segunda.

El informe del ciclo enlaza los resultados individuales y distingue aprobación de
recuperación de datos de aprobación de toda la fase. Las pruebas de sesión usan un
servicio de identidad simulado: prueban lógica de la aplicación, no restauración del
servicio Supabase Auth. Las pruebas de caché no vacían Upstash ni usan credenciales reales.

El coordinador por sí solo no instala horarios ni sube copias. La automatización
autorizada se describe abajo; no implica custodia independiente ni garantiza cadencia.

No afirmar consistencia conjunta entre filas y objetos solo porque ambos respaldos pasan:
comprobar sus referencias y ventana de captura. No declarar RTO de la aplicación a partir
del tiempo de restaurar tablas o bytes. La evidencia fechada y las exclusiones están en
[la certificación de entornos](../certifications/platform/environment-recovery-2026-12-03.md).

## Copia externa y horario autorizados

El titular autorizó el 2026-12-04 conservar copias cifradas de base y archivos en el
bucket privado documental existente de Cloudflare, sin subir claves ni cambiar planes.
El comando separado es:

```bash
node scripts/beta-backup-cloud-copy.mjs --upload artifacts/beta-environments/cycle-ID/report.json
```

Solo admite una corrida aprobada y el recurso documental autorizado. Lista el
almacenamiento de la cuenta antes de escribir y se detiene ante inventario incompleto
o presupuesto excedido: 32 MiB por envío, 1 GB total de cuenta y 512 MiB en el prefijo
de recuperación. Son límites preventivos propios, no límites de facturación del proveedor
ni garantía de costo futuro cero. No compra capacidad ni borra para liberar espacio.
Usa nombres por corrida y escritura condicional; un objeto existente solo se reutiliza
si su descarga coincide. Descarga y autentica las copias con claves locales. Los archivos
de origen, credenciales y claves no se suben; el manifiesto contiene solo metadatos de
recuperación. `recovery-backups/` se excluye de nuevas copias para impedir recursión.

Programador local sin IA: instalar con `node scripts/beta-backup-scheduler.mjs --install`
en macOS. El LaunchAgent `com.fastt.daily-backup` revisa cada cinco minutos; el código
solo ejecuta el respaldo durante **09:00-09:59 de Bolivia**, sin conversiones de Chile.
La tarea anterior de Codex queda pausada; no reactivarla en paralelo. El agente usa rutas
absolutas, permisos del usuario y ningún secreto en su plist. Si cambia la ruta de Node
o del proyecto, reinstalar. Consultar `launchctl print gui/$(id -u)/com.fastt.daily-backup`;
los registros están en `artifacts/beta-environments/daily/scheduler{,-error}.log`.
Para detenerlo: `launchctl bootout gui/$(id -u)/com.fastt.daily-backup`.
No cambiar credenciales ni eludir rechazos. El diagnóstico conserva categorías
sanitizadas, nunca URLs. Pruebas: `scripts/beta-backup-scheduler.test.mjs`.
Cada intento guarda su resultado; solo una corrida nueva y copia externa verificadas
crean el marcador diario que impide duplicados. La recuperación manual autorizada usa
`--run-now`, queda identificada como `manual-recovery` y no prueba ejecución automática.
Fuera de ventana el modo automático omite sin conectar. No garantiza continuidad sin
equipo encendido, sesión de usuario, Docker y red disponibles. Si el equipo no está
disponible durante esa hora, no se fuerza una copia tardía. Codex puede estar cerrado.
Nunca contar omisiones, fallos o pruebas manuales como éxito automático. La primera
ejecución nativa omitió correctamente la copia ya existente; aún falta observar una
copia nueva completada por el programador, no solo su instalación.

No hay borrado ni rotación automática de copias: acordar retención antes de alcanzarse
el presupuesto preventivo. Las claves existentes se importaron a Bitwarden; las futuras
requieren nueva custodia. Falta recuperar desde otro dispositivo antes de certificar pérdida
del equipo. El mismo bucket/cuenta R2 tampoco protege frente a pérdida de esa cuenta
o eliminación de todo el bucket. No declarar custodia independiente completa ni cierre
integral de la fase por la existencia del horario.

## Contención de Preview sin contratar otra base

La regla WAF **Contain Preview - beta isolation** contiene los deployments históricos.
No desactivarla globalmente: una excepción debe identificar un hostname revisado y
mantener Vercel Authentication. El WAF no revoca credenciales, aísla builds ni sustituye
permisos SQL. El control HTTP local de solo lectura tampoco equivale a aislamiento.
Referencia: [reglas WAF](https://vercel.com/docs/vercel-firewall/vercel-waf/rule-configuration).

Preparación de Preview funcional: el titular creó **fastt-preview** en São Paulo.
Con las credenciales locales se verificó el destino antes de escribir, base vacía y
cero usuarios; se aplicó el baseline y el verificador canónico confirmó 158 tablas sin
drift. No se copiaron datos operativos. Se retiró acceso al esquema `public`, tablas,
secuencias y funciones de `anon`/`authenticated` (y uso/ejecución de `PUBLIC`), incluidos
grants futuros de `postgres`. La aplicación accede por SQL; Auth sigue respondiendo.
La consulta anónima sin filas pasó de 200 a 401. No habilitar Data API ni restaurar grants
sin revisar el modelo de acceso. Evidencia: `artifacts/beta-environments/preview-bootstrap-2026-12-04.json`.

Se creó `fastt-preview-images` privado; `fastt-documents-staging` estaba vacío. El token
generado por el titular quedó limitado a ambos, Object Read & Write, treinta días.
Se comprobó listado permitido en ambos y 403 en los dos buckets operativos, sin descargar
ni escribir archivos. La configuración privada permanece en `.env.preview.local`,
ignorando Git y sin sustituir `.env`. No usar el token administrativo de todos los buckets.

El 2026-12-05 se completó una importación inicialmente parcial en Vercel. Tras recargar
se comprobaron las 16 entradas nuevas, Secret y solo Preview; las entradas operativas
conservaron Producción/Desarrollo sin editar valores. También quedaron solo en Producción
la URL SQL alternativa, claves auxiliares Auth, Upstash y el secreto de integraciones.
Evidencia: `artifacts/beta-environments/vercel-preview-scope-2026-12-05.json`.
Los valores write-only no se compararon después del guardado. La corrida de deployment
y acceso del 2026-12-05 está en `artifacts/beta-environments/preview-runtime-2026-12-05.json`:
Preview nuevo READY, excepción WAF solo para ese hostname, Vercel Authentication vigente,
histórico bloqueado y Producción sin cambios. No acredita login ni subida de archivos.
`scripts/vercel-preview-isolation.mjs`, llamado por `astro.config.mjs`, rechaza un build
Preview con otra instancia, URLs alternativas inconsistentes, buckets operativos o
integraciones externas activas. Pruebas: `scripts/vercel-preview-isolation.test.mjs`.
El guard está incluido en ese deployment; valida configuración, no permisos ni conectividad,
y no protege deployments anteriores. La caché local no certifica
contadores distribuidos; el pipeline documental permanece apagado hasta certificarlo.

## Custodia de claves fuera del equipo

El 2026-12-06 el titular autorizó la importación en su bóveda personal de Bitwarden en
Brave. La interfaz confirmó 36 notas en cuatro carpetas y sincronización completa:
La depuración posterior dejó 20 activos: ocho claves, 11 grupos de configuración y una
guía con las cuatro referencias. Los 16 redundantes se enviaron a papelera, sin vaciarla.
Evidencia sin secretos: `artifacts/beta-environments/bitwarden-custody-2026-12-06.json`.
No se borraron originales. El JSON temporal de importación se eliminó; no se subió a R2.

1. Mantener contraseña maestra y recuperación de la bóveda bajo control del titular,
   accesibles sin depender de este equipo; nunca introducirlas en informes ni chats.
2. Relacionar cada manifiesto remoto con sus dos claves. `key_base64`, campo oculto,
   representa exactamente 32 bytes: decodificar antes de descifrar. No subir claves a R2.
3. Recuperar ambas claves desde otro dispositivo y autenticar la copia descargada en un
   destino seguro. Sigue pendiente: la importación sincronizada no prueba ese recorrido.
4. Custodiar claves nuevas en cada corrida. La importación actual no automatiza futuras
   claves ni permite borrar antiguas. No reimportar todo: Bitwarden puede crear duplicados.
   `node scripts/beta-vault-custody.mjs --prepare` prepara un JSON privado con secretos;
   requiere autorización del destino, revisión de duplicados y eliminación al terminar.

El respaldo diario no certifica custodia futura ni recuperación independiente. Formato:
[importación oficial de Bitwarden](https://bitwarden.com/help/condition-bitwarden-import/).

