# Mapa de procesos de tours y apertura de beta

Status: active
Document type: canonical
Owner: Titular de Fastt / Engineering
Last verified: 2026-12-03
Scope: actores, pantallas, retornos y puertas de certificacion desde alta hasta beta
Source of truth: rutas y comandos existentes; contratos de Tours y runbook de beta enlazados
Related code/tests: src/pages/product/[id]/requirements.astro, src/pages/product/[id]/verification.astro, src/pages/product/[id]/preview.astro, src/pages/agreements/index.astro, src/pages/checkout/tours.astro, tests/integration/tour-booking-e2e.test.ts
Review trigger: cambio de navegacion, autorizacion, cobro, actores o alcance de beta

Lector: titular, diseno y agente implementador. Accion: recorrer el sistema normal,
localizar el responsable de un bloqueo y decidir que evidencia falta para abrir.
No es otro panel ni una nueva secuencia de formularios. Desarrolla el
[contrato de preparacion/publicacion](tour-preparation-publication.md) y conecta el
[procedimiento de beta](../../runbooks/private-beta-release.md). No los sustituye.

Diagramas editables Excalidraw: [recorrido normal](diagrams/05-recorrido-sistema-beta.excalidraw)
y [realizado frente a pendiente para beta](diagrams/06-preparacion-apertura-beta.excalidraw).
Este documento conserva el detalle canonico; actualizar ambos dibujos cuando cambie
el recorrido o su evidencia, sin interpretar el color de un actor como certificacion.

## Lectura de evidencia

- **L**: recorrido local sintetico observado; no acredita operacion real.
- **H**: evidencia historica con fecha y limites; revalidar ante cambios.
- **P**: pendiente de certificacion en el entorno alojado objetivo.
- **D**: decision comercial u operativa del titular, no del agente.

Una prueba automatizada, una visita a una pantalla, una revision documental y una
autorizacion de apertura son cosas diferentes. Ninguna flecha concede permisos.
El mapa representa el recorrido normal, no los reinicios y reparaciones de la prueba.

## 1. Proveedor, experiencia y acuerdo

```mermaid
flowchart TD
  Alta[Proveedor: alta y acceso] --> Negocio[Verificacion del negocio: identidad, entidad y fiscalidad]
  Alta --> Ficha[Mis experiencias: crear o continuar ficha]
  Ficha --> Preparar[Presentacion, programa, encuentro, fotos y participantes]
  Preparar --> Oferta[Opcion, horario, tarifa, condiciones y fechas con cupo]
  Oferta --> Requisitos[Gestion: Verificacion de la experiencia]
  Negocio --> Compartidos[Respaldos compartidos: consultar sin duplicar]
  Compartidos --> Requisitos
  Requisitos --> Detalle[Consultar requisito: sujeto, alcance, archivo e historial]
  Detalle -->|Enviar o renovar| Revision[Admin: ficha del proveedor y expediente del documento]
  Revision -->|Rechazo con motivo| Detalle
  Revision -->|Pendiente| Espera[Proveedor: esperar revision, sin reenviar]
  Revision -->|Aprobacion aplicable| Publicacion[Revisar publicacion]
  Espera -->|Consultar resultado| Requisitos
  Admin[Fastt: plantilla comun versionada] --> Aprobaciones[Aprobar y publicar plantilla por alcance]
  Aprobaciones --> Condiciones[Proveedor o representante: consultar condiciones comunes]
  Condiciones --> Facultades{Cuenta y facultades acreditadas?}
  Facultades -->|No| Representacion[Vincular cuenta y revisar representacion existente]
  Representacion --> Facultades
  Facultades -->|Si| Propuesta[Generar propuesta individual con copia fija]
  Propuesta --> Consentimiento[Representante: revisar y aceptar expresamente]
  Consentimiento --> Publicacion
  Requisitos --> Publicacion
  Publicacion --> Evaluacion{Resultado del servidor}
  Evaluacion -->|Resolver pendiente| Corregir[Formulario existente con retorno a publicacion]
  Corregir --> Publicacion
  Evaluacion -->|Esperar Fastt| Espera
  Evaluacion -->|Preparado| Activar[Activar oferta si falta: accion explicita]
  Activar --> Publicar[Confirmar publicacion: servidor reevalua]
  Publicar -->|Exito| Publicado[Experiencia publicada]
  Publicar -->|Nuevo bloqueo| Publicacion
```

Las ramas se pueden preparar en paralelo; no obligan a repetir el alta por tour.
Fastt define condiciones comunes una vez por alcance/version. Cada proveedor acepta
su propuesta; confirmar una cuenta no acredita representacion ni acepta el acuerdo.
La via de representante externo no crea un empleado ni acceso operativo. La invitacion
de Equipo no es un paso del acuerdo comercial. El MFA administrativo sigue separado
de los controles del proveedor; el mapa no cambia la politica vigente.

## 2. Pagina, accion y retorno

`{tour}`, `{provider}`, `{case}` y `{booking}` son identidades del contexto validado.
Se conservan opcion, tarifa y retorno interno; no construir URLs con otro proveedor.

| Actor / pagina | Accion y resultado | Si hay bloqueo |
| --- | --- | --- |
| Proveedor: `/catalog/tours` y `/product/{tour}` | Crear, continuar o gestionar la experiencia. | Retomar la tarea calculada, no reiniciar formularios completos. |
| Proveedor: `/product/{tour}/presentation` y etapas de preparacion | Guardar contenido en la misma experiencia. | Conservar valores, explicar error y volver a la etapa correspondiente. |
| Proveedor: `/product/{tour}/departures`, tarifas y `/rates/calendar?scope=tour` | Configurar una opcion vendible, condiciones y fechas. | Precio en cola no equivale a precio materializado; esperar resultado del trabajo. |
| Proveedor: `/provider/settings/verification` | Identidad, Negocio y Datos fiscales del titular. | Corregir el requisito compartido aqui, sin copia por tour. |
| Proveedor: `/product/{tour}/requirements` | Resumen de operacion y respaldos aplicables. | Consultar el requisito concreto; negocio enlaza su verificacion propia. |
| Proveedor: `/product/{tour}/verification` | Detalle del requisito seleccionado por clave/version de politica. | Sesion, propiedad, sujeto, alcance y permisos vigentes; seleccion desconocida no se aproxima. |
| Admin: `/admin/providers/{provider}` y `/admin/cases/{case}` | Ver documentos por area y abrir solo su revision. | Documento pendiente, rechazado o vencido conserva estado y motivo independientes. |
| Admin: `/admin/commercial-agreement-templates` | Gestionar plantilla comun y sus aprobaciones. | Borrador o falta de cobertura no se ofrece como contrato vigente. |
| Admin: `/admin/commercial-agreement-signers` | Revisar facultades de una cuenta confirmada con respaldo existente. | No autorevision ni representacion automatica por pertenecer al equipo. |
| Representante: `/agreements` y confirmacion de acceso | Consultar condiciones y aceptar propuesta propia. | Cuenta incorrecta, facultades vencidas o propuesta no ofrecida no permiten aceptar. |
| Proveedor: `/provider/settings/commercial-agreement` | Consultar acuerdo de su negocio y siguiente accion. | No volver al formulario manual retirado ni fabricar condiciones por proveedor. |
| Proveedor: `/product/{tour}/preview` | Resolver pendiente, esperar revision o publicar. | Reevalua en servidor; no es otro gestor documental ni la ficha del viajero. |

Entrada permanente a requisitos: Gestion de la experiencia. Resumen y Publicacion
solo ofrecen atajos contextuales cuando corresponde. No anadir botones documentales
a Reservas, Actividades de hoy o al menu global. Verificacion reutiliza documentos
por sujeto y alcance; un respaldo del guia no se convierte en respaldo de otro guia.

## 3. Viajero y operacion posterior

```mermaid
flowchart TD
  Descubrir[Viajero: catalogo y ficha publica] --> Seleccion[Fecha, participantes, opcion y tarifa]
  Seleccion --> Disponible{Oferta disponible y elegible?}
  Disponible -->|No| Alternativa[Corregir seleccion o consultar otra fecha]
  Alternativa --> Seleccion
  Disponible -->|Si| Hold[Reservar cupo: hold y precio congelado]
  Hold --> Checkout[Checkout: identidad, respuestas, condiciones y total]
  Checkout --> Confirmar[Confirmar reserva: controles del servidor e idempotencia]
  Confirmar -->|Expiro o fallo| Recuperar[Recuperar reserva existente o volver a consultar]
  Recuperar --> Seleccion
  Confirmar -->|Exito| Viaje[Tus viajes: confirmacion y voucher]
  Viaje --> Cola[Proveedor: Reservas y detalle]
  Cola --> Prestacion[Presentacion y cierre del servicio]
  Cola --> Incidencia[Cancelacion, ausencia, cambio o disputa]
  Incidencia --> Avisar[Notificar y asistir; conservar condiciones e historial]
  Prestacion --> Cobro[Proveedor registra cobro externo con evidencia]
  Avisar --> Ajuste[Resolver devolucion o ajuste segun corresponda]
  Cobro --> Conciliar[Finanzas concilia cobro, servicio y acuerdo aceptado]
  Ajuste --> Conciliar
  Conciliar --> Comision[Comision o exencion pactada; documento correspondiente]
```

Paginas de referencia: `/tours`, `/tours/{tour}`, `/checkout/tours`, `/trips`,
`/trips/{booking}`, `/booking?scope=tour`, `/booking/{booking}` y `/booking/day-of`.
Los parametros del hold/cotizacion vienen del servidor y no se inventan al navegar.
La rama financiera expresa el resultado exigido por el runbook: **no afirma que todo
su recorrido este implementado o certificado**. Reserva confirmada no prueba pago,
prestacion, conciliacion, factura ni comision cobrada. Fastt no custodia el pago del
viajero en el piloto de cobro directo; los reembolsos externos requieren seguimiento.

## 4. Mapa de evidencia reutilizable

| Parte | Evidencia disponible | Limite para beta |
| --- | --- | --- |
| Preparacion y sesiones | H: [paridad y persistencia](../../certifications/tours/preparation-parity-2026-10-01.md). | Hay pendientes desplegados; cambios posteriores requieren revalidacion. |
| Elegibilidad por linea | H: [puertas por linea](../../certifications/verification/line-gates-2026-09-26.md). | Funciones puras historicas; no usar su matriz como politica actual ni prueba de navegador. |
| Composicion y territorio | H: [cumplimiento multinacional](../../certifications/tours/multinational-compliance-2026-10-31.md). | Sintetico BO/CL; no certifica normativa ni habilita paises. |
| Acuerdos y publicacion/reserva | L: [registro de ficha y checkout, ampliacion de diciembre](../../certifications/tours/booking-flow-2026-09.md#recorrido-local-sintetico-del-3-de-diciembre-de-2026). | Recorrido feliz local; aceptaciones de prueba no son contratos reales. |
| Documentos | H/L: [procedimiento y evidencia local](../../runbooks/document-processing-deployment.md). | P: pipeline alojado y continuidad; inspeccion limpia no demuestra autenticidad. |
| Finanzas | H: [certificacion parcial transversal](../../certifications/financial/booking-payment-commission-cancellation-2026-09-28.md). | P/D: acuerdo real, cobro externo, conciliacion, disputas y documentos fiscales. |
| Apertura | P/D: [registro go/no-go](../../runbooks/private-beta-release.md#registro-de-apertura-y-decision-gono-go). | No hay autorizacion de apertura por completar este mapa. |

No sumar recuentos de pruebas de distintas fechas como una unica certificacion.
Revisar version, entorno y escenarios antes de reutilizar evidencia. Certificacion
tecnica interna no sustituye revision legal, fiscal ni documentos autenticos.

## 5. Del recorrido local a la beta

**Estado actual: recorrido local completado; apertura comercial no autorizada.**
Version y evidencia se fijan con el [procedimiento de candidata](../../runbooks/beta-release-evidence.md),
antes de comenzar la verificacion alojada. Su resultado no cambia los pendientes siguientes.
"Falta certificar" no significa "falta construir desde cero". El codigo, las pruebas
y los servicios existentes se reutilizan; las brechas de implementacion se corrigen
solo cuando la comprobacion concreta las identifica.

```mermaid
flowchart TD
  subgraph Hecho[REALIZADO EN DESARROLLO CON DATOS SINTETICOS]
    A[Plantilla comun y aceptacion del representante]
    B[Documentos de prueba revisados y tour publicado]
    C[Busqueda, cupo, checkout, confirmacion y voucher]
    D[Reserva visible para viajero y proveedor: BOB 122]
    A --> B --> C --> D
  end
  D --> Tecnico
  D --> Comercial
  subgraph Tecnico[FALTA CERTIFICAR EN EL ENTORNO ALOJADO]
    T1[Destinos, aislamiento y restauracion]
    T2[Documentos, correo, permisos y trabajos automaticos]
    T3[Reserva completa, concurrencia, expiracion y cancelacion]
    T4[Cobro externo, conciliacion, disputas y recuperacion]
    T1 --> T2 --> T3 --> T4
  end
  subgraph Comercial[FALTA APROBAR O VERIFICAR PARA OPERAR]
    R1[Condiciones reales y encuadre legal-fiscal]
    R2[Proveedores, representantes y respaldos autenticos]
    R3[Cohorte, cupos, presupuesto y horario de soporte]
    R1 --> R2 --> R3
  end
  T4 --> Puerta{Evidencia completa y autorizacion expresa?}
  R3 --> Puerta
  Puerta -->|No| Cierre[No abrir: resolver la brecha identificada]
  Puerta -->|Si| Beta[Beta limitada: seguimiento antes de ampliar]
```

| Bloque | Ya realizado o disponible | Que falta para operar |
| --- | --- | --- |
| Acuerdos y documentos | Flujo local sintetico de plantilla, firmante, aceptacion y revisiones. | Condiciones reales aprobadas; aceptacion y respaldos autenticos de cada proveedor admitido. |
| Publicacion y reserva | Tour publicado, reserva confirmada, voucher y consulta del proveedor; precio/moneda coherentes. | Repetir en el hosting objetivo y cubrir fallos, ultimo cupo, expiracion y cancelacion con evidencia durable. |
| Infraestructura | Adaptadores, almacenamiento, workers y controles en codigo; configuracion local inventariada. | Comprobar destinos efectivos, aislamiento, capacidad, plan comercial, cuotas, restauracion y ejecucion sin laptop ni comandos del agente. |
| Cuenta y comunicaciones | Sesiones usadas en la prueba; recuperacion y correo tienen superficies/adaptadores. | Certificar recuperacion, permisos negativos y entrega real de avisos a cuentas controladas. |
| Dinero y continuidad | Reserva sin cobro; componentes financieros, soporte y observabilidad existentes. | Certificar cobro externo, conciliacion/comision, devoluciones/disputas, alertas y pausa/recuperacion; aprobar soporte y apertura. |

Primero verificar destinos efectivos y capacidad del entorno; simultaneamente el
titular puede preparar condiciones y cohorte. Despues certificar documentos/correo,
operacion, finanzas e incidentes. Las pruebas destructivas usan datos aislados; el
smoke posterior al despliegue no crea reservas ficticias sobre cupo real vendible.
No exige otra base por defecto: exige demostrar el aislamiento de la seleccionada.

Cada puerta necesita version exacta (incluidos cambios sin commit), entorno, actor
responsable, escenario, resultado esperado/obtenido, evidencia sin secretos y pendientes.
Si faltan trazas durables se repite el escenario antes del cierre, no se reconstruye
un exito supuesto. La certificacion final se enlaza desde el indice de Tours y desde
el runbook; no se crea un informe independiente por cada sesion.

El titular puede asumir Product, Operations y Finance; el agente aporta implementacion
y pruebas, no aprobaciones comerciales ni revisores ficticios. Fijar limites segun
capacidad de soporte y medir colas, errores y cuotas. Apertura, contratacion, migracion
y despliegue requieren sus autorizaciones; este mapa no los ejecuta.
