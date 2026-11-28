# SEGEMAT · App de gestión

App para **SEGEMAT S.R.L.** (servicios generales: electricidad, Sheetrock, plomería, pintura, aire acondicionado, mantenimiento).

Funciona en el navegador, y se puede **instalar** en la computadora y en el celular (Android y iPhone).

## Qué hace

- **Inicio**: lo facturado y la ganancia del mes, lo que falta por cobrar, mantenimientos próximos e inventario bajo.
- **Facturas y cotizaciones**: con servicios del catálogo, materiales del inventario o líneas libres; descuento e ITBIS opcional. Estados: *pendiente*, *cobrada* o *anulada*. Se descargan en **PDF** con el logo, o se envían por **WhatsApp** (en el celular se comparte el PDF directamente; en la computadora se abre WhatsApp con el mensaje y un enlace para que el cliente vea y descargue la factura). Una cotización se convierte en factura con un clic.
- **Mapa** con pines de colores según el servicio (aire, Sheetrock, electricidad…), filtro por tipo y pines que parpadean cuando al cliente ya le toca mantenimiento. Al tocar un pin se abre la ficha del cliente con todo su historial y botones de WhatsApp, Waze y Google Maps.
- **Clientes** con su **pin en el mapa** (tocando el mapa, con la ubicación del celular o pegando un enlace de Google Maps), botones de WhatsApp, llamar y "cómo llegar", y su historial.
- **Servicios**: catálogo con precio normal, costo estimado y **precio de oferta** con fecha límite. Botón para **enviar ofertas por WhatsApp**.
- **Inventario**: costo, precio, existencia y aviso de mínimo. Al facturar materiales se descuentan solos (y vuelven si la factura se anula o se borra).
- **Mantenimientos**: "Lo hice hoy" (y la app avisa en 1, 2, 3, 6 o 12 meses) o "Programar una fecha". Se puede crear el cliente ahí mismo.
- **Alertas**: clientes a los que ya les toca mantenimiento, con botón para avisarles por WhatsApp. El mensaje y los días de anticipación se cambian en Ajustes.
- **Ganancias**: semana, mes, mes pasado, año o un rango de fechas (Desde/Hasta). Muestra lo que más ganancia deja (servicios y materiales). Ganancia neta = facturado sin ITBIS − costos − gastos. Gráfico por semanas o por meses, y servicios más vendidos. 
- **Gastos**: registro de todos los gastos por categoría, para ver la ganancia real (ganancia de los trabajos − gastos).
- **Usuarios** con teléfono: al crearlos se les envía por WhatsApp un enlace para que creen su propia clave (dura 7 días; sirve también si olvidan la clave). Roles *administrador* y *empleado*.
- **Actividad**: queda guardado quién hizo qué y cuándo.
- **Modo claro, oscuro o automático**.

## Cómo está hecha

- Cloudflare Workers (`src/worker.js`) + base de datos D1. Las tablas se crean solas la primera vez (`src/schema.js`), no hay que correr nada.
- La pantalla es HTML, CSS y JavaScript sin compilar (`public/`). Mapas con Leaflet + OpenStreetMap y PDF con jsPDF (incluidos en `public/vendor/`).
- No hay claves ni secretos en el repositorio. Las claves de los usuarios se guardan cifradas (PBKDF2).

## Publicar en Cloudflare (una sola vez)

1. Entra a <https://dash.cloudflare.com> con la cuenta de SEGEMAT.
2. En el menú de la izquierda: **Compute (Workers) → Workers & Pages** y pulsa **Create**.
3. Elige **Import a repository** (Importar un repositorio). Si lo pide, conecta GitHub y da acceso al repositorio **segemat**.
4. Selecciona **segemat** y pulsa **Deploy** sin cambiar nada. Cloudflare crea la base de datos sola.
5. Al terminar te da un enlace como `https://segemat.<tu-cuenta>.workers.dev`. Ábrelo: la primera vez pide crear el **administrador** (nombre, usuario y clave).

Después de eso, cada cambio que se suba a la rama principal en GitHub se publica solo.

## Probar en la computadora (para programadores)

```sh
npm install
npx wrangler dev
```

Abre <http://localhost:8787>.

Casi todas las pantallas (facturas, cotizaciones, ganancias, gastos, inventario, mantenimientos y alertas) tienen botón para **enviar por WhatsApp**.

## Roles y trabajos asignados

- **Administrador:** todo, incluso usuarios, roles y datos de la empresa.
- **Gerente:** todos los módulos, sin gestionar usuarios.
- **Técnico:** solo sus trabajos asignados; desde cada trabajo genera la factura, la envía y la marca cobrada. No ve ganancias ni costos.
- **Registro:** la persona abre `/#/registro`, llena sus datos y queda "sin rol" hasta que el administrador se lo asigna en Usuarios.
- **Trabajos asignados:** estados Pendiente, En atención y Resuelto, con fecha de creación y antigüedad.
- **Instructivo:** módulo con la guía de uso de toda la app.
- **Facturas por WhatsApp:** como imagen (se ve en el chat), PDF adjunto, las dos, o solo enlace.
