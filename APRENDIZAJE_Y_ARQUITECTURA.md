# Aprendizaje y arquitectura

## Del dominio al informe

Attack Surface Lens es una aplicación Next.js con App Router, TypeScript y Tailwind. El navegador envía `{ "domain": "example.com" }` a `POST /api/scan`. La ruta usa el runtime de Node.js, aplica el límite de solicitudes, normaliza el nombre y consulta la caché. Si no hay un informe reciente, comprueba la resolución pública del nombre y ejecuta los cinco módulos en paralelo. Cada uno tiene su propio tiempo límite y devuelve un resultado o un error. Si la resolución inicial no se puede validar, se interrumpe la solicitud sin abrir conexiones hacia el dominio.

El navegador conserva hasta 25 informes en `localStorage`: se pueden reabrir, borrar uno por uno o borrar todos. Al borrar todos, se puede deshacer durante cinco segundos. Desde la cabecera del informe se puede descargar un resumen en Markdown listo para triage SOC (**Export Markdown**, generado en `src/lib/report-export.ts`), imprimir o guardar como PDF con un diseño claro optimizado (`@media print` en `src/app/globals.css`, **Print / Save PDF**) o bajar los datos completos en JSON (**Export JSON**), todo 100% en el navegador y sin librerías externas. El botón **Cargar escaneo de ejemplo (Demo)** usa datos simulados incluidos en la app; no consulta la API ni el dominio.

## Alcance pasivo y estado en Vercel

Los tres primeros módulos consultan fuentes públicas, sin contactar al servidor del dominio. El contacto directo se limita a un GET HTTPS normal para leer las cabeceras (uno por salto, con hasta tres redirecciones HTTPS validadas) y a una negociación TLS en el puerto 443. La app no rastrea páginas, escanea puertos, aplica fuerza bruta ni prueba exploits. El puntaje describe señales visibles: no certifica que el dominio sea seguro.

| Módulo | Fuente | Estado en Vercel | ¿Puntúa? |
| --- | --- | --- | --- |
| Subdominios | Registros públicos de certificados: crt.sh o Cert Spotter | **Limitado:** Cert Spotter consulta solo la primera página sin autenticación | No |
| DNS | DNS sobre HTTPS de Cloudflare | Funciona | Sí |
| Correo | DNS sobre HTTPS de Cloudflare | Funciona | Sí |
| Cabeceras HTTPS | Respuesta HTTPS pública final | Funciona | Sí |
| Certificado TLS | Negociación TLS pública | Funciona | Sí |

En Vercel, crt.sh puede fallar o agotar el tiempo de espera. Los escaneos de prueba de `mozilla.org`, `github.com` y `example.com` usaron Cert Spotter. Aunque el módulo se complete, la cobertura es parcial: los nombres son informativos, no puntúan y no prueban que un host siga activo. DNSSEC y CAA no se califican; DKIM solo comprueba selectores comunes y SPF estima las consultas sin expandir macros. La caché y el límite de solicitudes son locales a cada instancia de Vercel.

## Qué hace cada módulo

| Módulo | Implementación y cómo interpretar el resultado |
| --- | --- |
| Subdominios | `src/lib/modules/crtsh.ts` consulta [crt.sh](https://crt.sh/) para buscar certificados públicos que contengan nombres bajo el dominio. Si falla o supera ocho segundos, usa la primera página de certificados no vencidos de Cert Spotter, sin clave de API y dentro del mismo tiempo límite. Quita el prefijo comodín, normaliza, filtra y deduplica. Cuenta los nombres válidos de la respuesta, pero muestra hasta 150. Un nombre en el registro no demuestra que el host siga operativo. No conecta a los subdominios descubiertos. |
| DNS | `src/lib/modules/dns.ts` pide A, AAAA, MX, NS y TXT al resolvedor DNS sobre HTTPS de Cloudflare. A y AAAA se reutilizan de la validación inicial. Se muestran el recuento por tipo y los valores en los datos sin procesar. Un MX nulo (`0 .`) indica que el dominio no acepta correo. La nota verifica la resolución y la presencia de NS; no evalúa DNSSEC ni CAA. |
| Correo | `src/lib/modules/email.ts` lee SPF en el TXT del dominio, busca DMARC bajo `_dmarc` y busca claves DKIM en selectores comunes bajo `_domainkey`. SPF identifica el calificador de `all` y estima los términos de consulta recursivos siguiendo destinos estáticos de `include` y `redirect` hasta el límite de diez. No simula un remitente específico ni expande macros. DMARC indica la política y si hay una dirección agregada en `rua`. Si un subdominio no publica su propio registro DMARC, el informe indica si hereda `sp` (o `p` si no hay `sp`) de su dominio organizativo. No encontrar DKIM entre estos selectores no prueba que el dominio no lo use. |
| Cabeceras HTTPS | `src/lib/modules/headers.ts` hace una consulta HTTPS normal y lee solo las cabeceras. Identifica la respuesta HTTPS final que se calificó y evalúa HSTS, CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy y Permissions-Policy. Algunas comprobaciones validan valores básicos; la presencia de una CSP no prueba que todas sus directivas sean seguras. |
| Certificado TLS | `src/lib/modules/tls.ts` abre una conexión TLS al puerto 443 y envía el nombre mediante SNI para obtener el certificado correcto. Registra el emisor, el sujeto, la vigencia, los días restantes y los nombres alternativos. Puede mostrar metadatos de un certificado que no pasa la validación de Node.js, pero lo identifica como no verificado, le asigna cero puntos y no le envía datos de aplicación. |

## Protección SSRF y DNS rebinding

SSRF significa que alguien intenta usar el servidor de la aplicación para conectarse a un destino que no debería ser accesible, como una IP interna. DNS rebinding intenta pasar primero una validación DNS y cambiar la respuesta antes de la conexión real. La aplicación evita esa segunda resolución:

1. `src/lib/validate/domain.ts` solo acepta nombres bajo un sufijo público de ICANN. Normaliza mayúsculas, un punto final e IDN a ASCII. Rechaza literales IP, localhost, sufijos internos, URLs, puertos y credenciales.
2. `src/lib/validate/resolve.ts` consulta los registros A y AAAA por DNS-over-HTTPS. Debe haber al menos una dirección y todas deben ser públicas. Si alguna es privada, loopback, link-local, CGNAT, multicast o reservada, se bloquea el host completo. El filtro incluye IPv6 y rechaza direcciones IPv4 mapeadas en IPv6.
3. Los módulos HTTPS y TLS **conectan directamente a una IP validada**. Pasan el nombre original para SNI y, en HTTPS, para `Host` y la identidad del certificado. Aunque el DNS cambie después de la comprobación, el socket se abre con la IP ya aprobada, no con el nombre.
4. El módulo de cabeceras sigue como máximo tres redirecciones. Cada destino vuelve a validarse (nombre, esquema HTTPS, puerto 443, sin credenciales, A y AAAA públicos) antes de fijar la IP del salto siguiente. Las consultas a crt.sh, Cert Spotter y Cloudflare usan URLs base fijas y no siguen redirecciones.
5. Se limita el tamaño del cuerpo de entrada, el JSON de las fuentes y las cabeceras HTTPS. No se lee el contenido de la página inspeccionada. Los tiempos se limitan a cinco segundos para la resolución inicial y entre ocho y doce segundos para cada módulo en paralelo, incluyendo las redirecciones.

## Puntaje y mantenimiento

La nota A–F de cada módulo evaluado usa un puntaje de seguridad de 0 a 100. El riesgo global es 100 menos el promedio ponderado: los pesos relativos son cabeceras 25, correo 25, TLS 20 y DNS 15. Subdominios es informativo y nunca afecta el puntaje. Un módulo con error no cuenta en el promedio y, si fallan todos los módulos evaluados, el riesgo no está disponible. No compares directamente puntajes calculados con distintos módulos evaluados. Para ajustar los pesos o los cortes de notas, editá `src/lib/scoring/index.ts` y sus pruebas. Las reglas de cada módulo se ajustan en su archivo.

- Usá Node.js 24 y ejecutá `npm ci`, `npm run dev`, `npm run lint`, `npm test` y `npm run build`. GitHub Actions ejecuta las tres últimas comprobaciones en PR y pushes a `main`.
- Para actualizar selectores DKIM, editá `DKIM_SELECTORS` en `src/lib/modules/email.ts`. Para cambios de formato en una fuente, actualizá su parser y agregá casos a `tests/modules.test.ts`.
- Si actualizás la validación, revisá los rangos especiales y el sufijo público; conservá casos de IPv4, IPv6, respuestas mixtas y redirecciones en `tests/validation.test.ts`. No reemplaces la conexión a una IP validada por un `fetch` directo al nombre.
- La caché guarda hasta 100 informes por 10 minutos. En Vercel, el límite es de 10 solicitudes por IP en una ventana móvil de 60 segundos **por instancia**. El contador vive en memoria, se reinicia con un arranque en frío y no se comparte entre instancias. Por eso, una ráfaga repartida entre varias instancias puede superar las diez solicitudes por minuto. Fuera de Vercel no se confía en cabeceras reenviadas por clientes y se usa una sola cuota compartida.
- Un escaneo sin caché suele hacer unas 18 solicitudes HTTP salientes (16 consultas DNS sobre HTTPS, una consulta de transparencia de certificados y una consulta de cabeceras HTTPS), más una conexión TLS. La expansión de SPF, la herencia de DMARC, las redirecciones y el uso de la fuente alternativa pueden sumar solicitudes.
- Antes de desplegar cambios, probá el demo y un dominio real. Si crt.sh está lento o indisponible, verificá si aparece Cert Spotter como fuente y, si ambas fuentes fallan, comprobá que los otros módulos sigan disponibles. El proyecto no requiere una base de datos, claves ni variables de entorno.
