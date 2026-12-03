import { Application, oakCors } from "./Dependencies/dependencias.ts";
import { AuthRouter } from "./Routes/authRoutes.ts";
import { ClienteRouter } from "./Routes/clienteRoutes.ts";
import { ClientePortalRouter } from "./Routes/clientePortalRoutes.ts";
import { UsuarioRouter } from "./Routes/usuarioRoutes.ts";
import { VehiculoRouter } from "./Routes/vehiculoRoutes.ts";
import { CitaRouter } from "./Routes/citaRoutes.ts";
import { MantenimientoRouter } from "./Routes/mantenimientoRoutes.ts";
import { NotificacionRouter } from "./Routes/notificacionRoutes.ts";
import { OrdenRouter } from "./Routes/ordenRoutes.ts";
import { SolicitudRepuestoRouter } from "./Routes/solicitudRepuestoRoutes.ts";
import { MecanicoPanelRouter } from "./Routes/mecanicoPanelRoutes.ts";
import { UploadRouter } from "./Routes/uploadRoutes.ts";
import { RepuestoRouter } from "./Routes/repuestoRoutes.ts";
import { AdminOrdenRouter } from "./Routes/adminOrdenRoutes.ts";
import { PedidoRepuestoRouter } from "./Routes/pedidoRepuestoRoutes.ts";
import { WompiRouter } from "./Routes/wompiRoutes.ts";
import { FacturaRouter } from "./Routes/facturaRoutes.ts";

const app = new Application();

const frontendUrl = Deno.env.get("FRONTEND_URL") || "http://localhost:4321";

app.use(
  oakCors({
    origin: (requestOrigin) => {
      if (!requestOrigin) return "*";
      const allowed = [
        frontendUrl,
        "http://localhost:4321",
        "http://127.0.0.1:4321",
        "http://localhost:3000",
      ];
      if (allowed.includes(requestOrigin) || requestOrigin.startsWith("http://localhost:")) {
        return requestOrigin;
      }
      return "*";
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "x-event-checksum",
      "Accept",
      "X-Requested-With",
    ],
  }),
);

const routes = [
  PaymentsRouter,
  AuthRouter,
  ClienteRouter,
  ClientePortalRouter,
  UsuarioRouter,
  VehiculoRouter,
  CitaRouter,
  MantenimientoRouter,
  NotificacionRouter,
  OrdenRouter,
  SolicitudRepuestoRouter,
  MecanicoPanelRouter,
  UploadRouter,
  RepuestoRouter,
  AdminOrdenRouter,
  PedidoRepuestoRouter,
  WompiRouter,
  FacturaRouter,
];

routes.forEach((router) => {
  app.use(router.routes());
  app.use(router.allowedMethods());
});

const portEnv = Deno.env.get("PORT");
const PORT = portEnv ? Number(portEnv) : 8002;

console.log(
  `Servidor OptimusByte sistema corriendo en http://localhost:${PORT}`,
);

await app.listen({ port: PORT });
