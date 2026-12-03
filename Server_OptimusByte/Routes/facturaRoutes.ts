import { Router } from "../Dependencies/dependencias.ts";
import {
  GetFacturas,
  GetFacturaPorId,
  GetOrdenesParaFacturar,
  GetRepuestosParaFacturar,
  PostCrearFactura,
  PutActualizarFactura,
  DeleteAnularFactura,
} from "../Controller/facturaController.ts";
import { authMiddleware, permitirRoles } from "../Middlewares/validarJWT.ts";

const FacturaRouter = new Router();

FacturaRouter.get(
  "/api/facturas",
  authMiddleware,
  permitirRoles("Admin"),
  GetFacturas,
);

FacturaRouter.get(
  "/api/facturas/ordenes-disponibles",
  authMiddleware,
  permitirRoles("Admin"),
  GetOrdenesParaFacturar,
);

FacturaRouter.get(
  "/api/facturas/repuestos-disponibles",
  authMiddleware,
  permitirRoles("Admin"),
  GetRepuestosParaFacturar,
);

FacturaRouter.get(
  "/api/facturas/:id",
  authMiddleware,
  permitirRoles("Admin"),
  GetFacturaPorId,
);

FacturaRouter.post(
  "/api/facturas",
  authMiddleware,
  permitirRoles("Admin"),
  PostCrearFactura,
);

FacturaRouter.put(
  "/api/facturas/:id",
  authMiddleware,
  permitirRoles("Admin"),
  PutActualizarFactura,
);

FacturaRouter.delete(
  "/api/facturas/:id/anular",
  authMiddleware,
  permitirRoles("Admin"),
  DeleteAnularFactura,
);

export { FacturaRouter };

