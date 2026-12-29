# Sincronización con GitHub Gist · entrega (Estándar 2.0)

## Qué cambió

| Archivo | Cambio |
|---|---|
| `index.html` | Reescrita la capa de datos y sincronización; interfaz del tracker conservada. Sigue siendo un solo archivo (el único recurso externo es SortableJS). |
| `fuentes/` | `motor.js` (motor sin DOM), `app.js` (interfaz), `plantilla.html`, `build.mjs`. `node fuentes/build.mjs` regenera `index.html`. |
| `tests/gist-sync.test.mjs` | 37 pruebas de aceptación. `node tests/gist-sync.test.mjs` (Node 20+). |

Cambios de comportamiento que debes conocer:

- Los datos ahora **viven primero en el dispositivo** (`localStorage`, clave `gameplay-tracker:state`). Antes solo existían en memoria y en el Gist.
- La sincronización es **cifrada**; ya no se escribe JSON legible en GitHub.
- El token y la frase **solo viven en memoria**: al recargar la página hay que desbloquear (⚙ → token + frase).
- La espera tras la última edición pasó de 10 s a **60 s** (el estándar); «Sincronizar ahora» la cancela.
- Ya no se siembran Crash/Kameo de ejemplo (una instalación vacía nunca debe sustituir el remoto). Tus datos reales llegan con **Migrar copia anterior**.
- Corregido: borrar un VOD dejaba TikToks huérfanos (el validador estricto los rechazaría). Ahora borra en cascada.

## Ficha del perfil

| Decisión | Valor |
|---|---|
| Identificador estable | `gameplay-tracker` |
| Formato y texto autenticado (AAD) | `gameplay-tracker.gist.v1` |
| Campo con datos de usuario | `data` = `{ games, items }` |
| Versión de datos | 1 |
| Nombre remoto al escribir | `gameplay-tracker-UUID.json` (1–8 archivos admitidos) |
| Clave local | `gameplay-tracker:state` (respaldos: `gameplay-tracker:backups`) |
| Validación específica | Juegos (id, name, color, archived) y elementos (vod → gameplay → tiktok): ids únicos, padres existentes y del tipo correcto, `status` dentro de las etapas del tipo, solo campos permitidos |

El bloque de cifrado es el de referencia (sección 6), sin modificar.

## Primer equipo

1. ⚙ → **Exportar cifrado** (o JSON legible) como respaldo.
2. Escribe el token (clásico con permiso `gist`) y pulsa **Probar conexión**: debe aparecer tu cuenta.
3. Si vienes de la versión anterior: **Migrar copia anterior** (lee tu Gist sin cifrar, crea uno secreto cifrado, lo descarga y verifica, y solo entonces cambia el vínculo). Si empiezas de cero: **Crear copia nueva** con la frase dos veces.
4. Espera a ver **Sincronizado** y guarda el ID del Gist y la frase en tu gestor de contraseñas.

## Segundo equipo

⚙ → token + frase + ID → **Vincular existente**. Aparece el resumen de la copia remota; al aceptar se guarda antes un respaldo local. Si ese equipo ya tenía datos distintos, aparece **Conflicto** (nunca se sustituye solo).

## Dónde quedan los datos legibles

- `localStorage` del navegador: estado completo, **sin token ni frase** (legible por quien tenga acceso al navegador).
- Exportaciones **JSON legible** y descargas de conflicto/respaldo (las confirmas una por una).
- El **Gist anterior** de la versión 1.0 y su historial: siguen legibles hasta que tú los borres.

## Recuperar un respaldo

⚙ → **Respaldos locales**. Se crean solos antes de aplicar una copia remota, resolver un conflicto, importar, restaurar o migrar (se conservan los 10 últimos). Cada copia se puede **restaurar** (cuenta como edición pendiente y pasa por la comparación normal) o **descargar**. Si el estado local se daña, el original queda aislado en `gameplay-tracker:state:isolated:<fecha>` y la app arranca vacía **sin subir nada**.

## Resultados de las pruebas (sección 9)

Todas con datos ficticios, GitHub **simulado** y reloj falso. El cifrado es el real (PBKDF2 600 000 + AES-GCM de Web Crypto).

| Prueba del estándar | Resultado | Dónde |
|---|---|---|
| Tres ediciones en <1 min + recarga; un solo envío | aprobado | grupo 1 |
| Doble cifrado con acentos/emojis (salt e IV distintos) | aprobado | grupo 2 |
| Variar frase, contenido, IV, formato o aplicación | aprobado | grupo 3 |
| Token como frase / anidado en datos; sin secretos en exportaciones, registros y almacenamiento | aprobado | grupo 4 |
| Dispositivo vacío ofrece restaurar | aprobado | grupo 5 |
| Edición en dos equipos o durante una subida | aprobado | grupo 6 |
| Respuesta perdida al crear / actualizar | aprobado | grupo 7 |
| Sin red, 401, 403 (permisos y límite), 404, 422, 429, 5xx, timeout | aprobado | grupo 8 |
| Cuota agotada, JSON roto, archivos ajenos, truncados, múltiples, Gist público | aprobado | grupo 9 |
| Migrar copia antigua y fallar a mitad | aprobado | grupo 10 |
| Leer/escribir copias de «una aplicación existente» | **sin probar** como tal: no existía una versión cifrada anterior de este tracker. Sustituto: un lector/escritor independiente del formato abre nuestro sobre y viceversa; un sobre YESS se rechaza | grupo 11 |

Extras: tabla de decisión completa, cambio de frase, exportar/importar, bloqueo/desvinculación, coordinación entre pestañas (Web Locks y arrendamiento de reserva) y validador estricto (grupo 12). Interfaz: 15 comprobaciones de humo en jsdom (alta de juego/VOD/gameplay/TikTok, guardado local, borrado en cascada, panel, confirmaciones). Resultado: **37/37 aprobadas**.

## Sin probar contra GitHub real

Las pruebas no tocan GitHub. Quedan por verificar contigo: cabeceras CORS y `X-OAuth-Scopes` reales, el listado `/gists` usado para localizar un Gist tras una respuesta perdida, límites de tasa reales, Web Locks en tu navegador, el tiempo de PBKDF2 en tu celular (cada comparación descifra una vez, cada subida cifra y vuelve a descifrar) y el arrastre con SortableJS.

## Diferencias, decisiones y observaciones

- **Token:** los tokens de granularidad fina no cubren Gists hasta donde sé; usa uno clásico con permiso `gist`. (Antes te dije «fine-grained o classic»: era impreciso.)
- **Exportar legible / importar:** reutilizan `cifrar` del bloque de referencia como validador (esquema + filtro de credenciales) en vez de duplicar su lógica; «Copia demasiado grande» se acepta ahí porque ocurre después de esas comprobaciones.
- **Archivos múltiples** en el Gist siempre se tratan como conflicto de revisión, aunque coincidan.
- **SortableJS** se carga desde cdnjs sin SRI. Como la página guarda token y frase en memoria, conviene incrustarlo o fijar su hash.
- **Preexistente, no tocado:** los TikToks sin padre (p. ej. los «Fragmento suelto» de Crash) no tienen dónde mostrarse en la interfaz; existen en los datos y se sincronizan.
- **Límite del estándar:** el filtro preventivo de credenciales puede marcar texto legítimo (p. ej. un título con «bearer »). El mensaje no imprime el texto marcado.
