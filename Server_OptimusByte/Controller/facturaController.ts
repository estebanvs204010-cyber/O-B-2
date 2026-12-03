import { Context, RouterContext } from "../Dependencies/dependencias.ts";
import { conexion } from "../Model/conexion.ts";

interface UsuarioJwt {
  sub?: string;
  rol?: string;
}

function obtenerIdUsuario(ctx: Context): number | null {
  const usuario = ctx.state.user as UsuarioJwt | undefined;
  const idUsuario = Number(usuario?.sub);
  return Number.isInteger(idUsuario) && idUsuario > 0 ? idUsuario : null;
}

function esObjetoJson(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

async function crearFacturaVentaRepuestos(
  ctx: Context,
  body: Record<string, unknown>,
  idAdmin: number | null,
) {
  const { response } = ctx;
  if (idAdmin === null) {
    response.status = 401;
    response.body = { success: false, message: "No se pudo identificar al administrador" };
    return;
  }

  const idClienteRaw = body.id_cliente;
  const idCliente = idClienteRaw === null || idClienteRaw === undefined || idClienteRaw === ""
    ? null
    : Number(idClienteRaw);
  const metodoPago = typeof body.metodo_pago === "string"
    ? body.metodo_pago.trim()
    : "Efectivo";
  const estadoPago = typeof body.estado_pago === "string"
    ? body.estado_pago.trim()
    : "Pendiente";
  const metodosPago = [
    "Efectivo",
    "Tarjeta Débito",
    "Tarjeta Crédito",
    "Transferencia Bancaria",
    "Wompi",
  ];

  if (
    idCliente !== null &&
    (!Number.isSafeInteger(idCliente) || idCliente <= 0)
  ) {
    response.status = 400;
    response.body = { success: false, message: "El cliente seleccionado no es válido" };
    return;
  }

  if (!metodosPago.includes(metodoPago)) {
    response.status = 400;
    response.body = { success: false, message: "El método de pago no es válido" };
    return;
  }

  if (!["Pendiente", "Pagada"].includes(estadoPago)) {
    response.status = 400;
    response.body = { success: false, message: "El estado de pago no es válido" };
    return;
  }

  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 50) {
    response.status = 400;
    response.body = {
      success: false,
      message: "Agrega entre 1 y 50 repuestos a la factura",
    };
    return;
  }

  const cantidades = new Map<number, number>();
  for (const item of body.items) {
    if (!esObjetoJson(item)) {
      response.status = 400;
      response.body = { success: false, message: "Hay un repuesto con datos inválidos" };
      return;
    }

    const idRepuesto = Number(item.id_repuesto);
    const cantidad = Number(item.cantidad);
    if (
      !Number.isSafeInteger(idRepuesto) || idRepuesto <= 0 ||
      !Number.isSafeInteger(cantidad) || cantidad <= 0
    ) {
      response.status = 400;
      response.body = {
        success: false,
        message: "Cada repuesto debe tener un identificador y una cantidad válida",
      };
      return;
    }

    const nuevaCantidad = (cantidades.get(idRepuesto) ?? 0) + cantidad;
    if (!Number.isSafeInteger(nuevaCantidad)) {
      response.status = 400;
      response.body = { success: false, message: "La cantidad solicitada no es válida" };
      return;
    }
    cantidades.set(idRepuesto, nuevaCantidad);
  }

  const fechaPago = estadoPago === "Pagada" ? new Date() : null;
  const resultado = await conexion.transaction(async (conn) => {
    if (idCliente !== null) {
      const clientes = await conn.query(
        `SELECT id_cliente FROM clientes WHERE id_cliente = ? AND activo = 1 FOR UPDATE`,
        [idCliente],
      );
      const cliente = Array.isArray(clientes) ? clientes[0] : undefined;
      if (!cliente) {
        return { error: "El cliente no existe o está inactivo" };
      }
    }

    const lineas: {
      id_repuesto: number;
      nombre: string;
      referencia: string;
      cantidad: number;
      precio_centavos: number;
      stock_actual: number;
    }[] = [];

    for (const [idRepuesto, cantidad] of [...cantidades].sort(([a], [b]) => a - b)) {
      const repuestos = await conn.query(
        `SELECT id_repuesto, nombre, referencia, precio_unitario,
                stock_actual, stock_reservado, activo
         FROM repuestos
         WHERE id_repuesto = ?
         FOR UPDATE`,
        [idRepuesto],
      );
      const repuesto = Array.isArray(repuestos) ? repuestos[0] : undefined;

      if (!repuesto || Number(repuesto.activo) !== 1) {
        return { error: `El repuesto #${idRepuesto} no está disponible` };
      }

      const stockActual = Number(repuesto.stock_actual);
      const stockReservado = Number(repuesto.stock_reservado ?? 0);
      const stockDisponible = stockActual - stockReservado;
      if (stockDisponible < cantidad) {
        return {
          error: `Stock insuficiente para "${repuesto.nombre}". Disponibles: ${Math.max(0, stockDisponible)}.`,
        };
      }

      const precioCentavos = Math.round(Number(repuesto.precio_unitario) * 100);
      if (!Number.isSafeInteger(precioCentavos) || precioCentavos < 0) {
        return { error: `El precio de "${repuesto.nombre}" no es válido` };
      }

      lineas.push({
        id_repuesto: Number(repuesto.id_repuesto),
        nombre: String(repuesto.nombre),
        referencia: String(repuesto.referencia),
        cantidad,
        precio_centavos: precioCentavos,
        stock_actual: stockActual,
      });
    }

    const totalCentavos = lineas.reduce(
      (total, linea) => total + linea.precio_centavos * linea.cantidad,
      0,
    );
    if (!Number.isSafeInteger(totalCentavos) || totalCentavos <= 0) {
      return { error: "El total de la venta debe ser mayor a cero" };
    }

    const ivaCentavos = Math.round(totalCentavos * 19 / 119);
    const subtotalCentavos = totalCentavos - ivaCentavos;
    const subtotal = subtotalCentavos / 100;
    const iva = ivaCentavos / 100;
    const total = totalCentavos / 100;

    const facturaCreada = await conn.execute(
      `INSERT INTO facturas (
         id_orden, id_cliente, id_administrador, subtotal, iva, total,
         estado_pago, metodo_pago, fecha_emision, fecha_pago
       ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, NOW(), ?)`,
      [idCliente, idAdmin, subtotal, iva, total, estadoPago, metodoPago, fechaPago],
    );
    const idFactura = Number(facturaCreada.lastInsertId);

    for (const linea of lineas) {
      const subtotalLinea = linea.precio_centavos * linea.cantidad / 100;
      await conn.execute(
        `INSERT INTO factura_detalles (
           id_factura, id_repuesto, cantidad, precio_unitario, subtotal
         ) VALUES (?, ?, ?, ?, ?)`,
        [
          idFactura,
          linea.id_repuesto,
          linea.cantidad,
          linea.precio_centavos / 100,
          subtotalLinea,
        ],
      );
      await conn.execute(
        `UPDATE repuestos SET stock_actual = stock_actual - ? WHERE id_repuesto = ?`,
        [linea.cantidad, linea.id_repuesto],
      );
      await conn.execute(
        `INSERT INTO movimientosinventario (
           id_repuesto, id_usuario, tipo_movimiento, cantidad,
           stock_anterior, stock_nuevo, motivo
         ) VALUES (?, ?, 'Salida', ?, ?, ?, ?)`,
        [
          linea.id_repuesto,
          idAdmin,
          linea.cantidad,
          linea.stock_actual,
          linea.stock_actual - linea.cantidad,
          `Venta directa - Factura #${idFactura}`,
        ],
      );
    }

    return { id_factura: idFactura, subtotal, iva, total, estado_pago: estadoPago };
  });

  if ("error" in resultado) {
    response.status = 400;
    response.body = { success: false, message: resultado.error };
    return;
  }

  response.status = 201;
  response.body = {
    success: true,
    message: `Factura #${resultado.id_factura} de repuestos emitida`,
    data: resultado,
  };
}

// GET /api/facturas — Listado general de facturas con filtros y métricas
export const GetFacturas = async (ctx: Context) => {
  const { request, response } = ctx;
  const url = request.url;
  const q = url.searchParams.get("q")?.trim() ?? "";
  const estado = url.searchParams.get("estado")?.trim() ?? "";

  try {
    let query = `
      SELECT f.id_factura, f.id_orden, f.id_administrador,
             f.id_cliente, f.referencia,
             f.subtotal, f.iva, f.total, f.estado_pago,
             f.metodo_pago, f.motivo_anulacion, f.fecha_emision, f.fecha_pago,
             CASE WHEN f.id_orden IS NULL THEN 'Compra de repuestos' ELSE o.tipo_servicio END as tipo_servicio,
             o.descripcion_problema, o.estado as estado_orden,
             v.placa, v.marca, v.modelo,
             c.nombre_completo as cliente_nombre, c.telefono as cliente_telefono, c.correo as cliente_correo,
             u.nombre_completo as admin_nombre
      FROM facturas f
      LEFT JOIN ordenestrabajo o ON o.id_orden = f.id_orden
      LEFT JOIN vehiculos v ON v.id_vehiculo = o.id_vehiculo
      LEFT JOIN clientes c ON c.id_cliente = COALESCE(v.id_cliente, f.id_cliente)
      LEFT JOIN usuarios u ON u.id_usuario = f.id_administrador
      WHERE 1=1
    `;
    const params: (string | number)[] = [];

    if (estado) {
      query += ` AND f.estado_pago = ?`;
      params.push(estado);
    }

    if (q) {
      query += ` AND (
        f.id_factura LIKE ? OR
        f.id_orden LIKE ? OR
        f.referencia LIKE ? OR
        v.placa LIKE ? OR
        c.nombre_completo LIKE ? OR
        f.metodo_pago LIKE ?
      )`;
      const termino = `%${q}%`;
      params.push(termino, termino, termino, termino, termino, termino);
    }

    query += ` ORDER BY f.id_factura DESC`;

    const facturas = await conexion.query(query, params);

    // Calcular métricas para el resumen
    const [resumenRaw] = await conexion.query(`
      SELECT 
        COUNT(*) as total_facturas,
        COALESCE(SUM(CASE WHEN estado_pago = 'Pagada' THEN total ELSE 0 END), 0) as total_recaudado,
        COUNT(CASE WHEN estado_pago = 'Pagada' THEN 1 END) as pagadas_count,
        COUNT(CASE WHEN estado_pago = 'Pendiente' THEN 1 END) as pendientes_count,
        COUNT(CASE WHEN estado_pago = 'Anulada' THEN 1 END) as anuladas_count
      FROM facturas
    `);

    response.status = 200;
    response.body = {
      success: true,
      data: facturas,
      resumen: {
        totalFacturas: Number(resumenRaw?.total_facturas ?? 0),
        totalRecaudado: Number(resumenRaw?.total_recaudado ?? 0),
        pagadasCount: Number(resumenRaw?.pagadas_count ?? 0),
        pendientesCount: Number(resumenRaw?.pendientes_count ?? 0),
        anuladasCount: Number(resumenRaw?.anuladas_count ?? 0),
      },
    };
  } catch (error) {
    console.error("[GET FACTURAS] Error:", error);
    response.status = 500;
    response.body = {
      success: false,
      message: error instanceof Error ? error.message : "Error al obtener las facturas",
    };
  }
};

// GET /api/facturas/:id — Detalle de una factura
export const GetFacturaPorId = async (ctx: RouterContext<"/api/facturas/:id">) => {
  const { params, response } = ctx;
  const idFactura = Number(params.id);

  if (!Number.isInteger(idFactura) || idFactura <= 0) {
    response.status = 400;
    response.body = { success: false, message: "ID de factura inválido" };
    return;
  }

  try {
    const [factura] = await conexion.query(
      `SELECT f.*, 
              o.tipo_servicio, o.descripcion_problema, o.trabajo_realizado, o.estado as estado_orden,
              v.placa, v.marca, v.modelo, v.anio,
             c.nombre_completo as cliente_nombre, c.telefono as cliente_telefono, c.correo as cliente_correo, c.direccion as cliente_direccion,
              u.nombre_completo as admin_nombre
       FROM facturas f
       LEFT JOIN ordenestrabajo o ON o.id_orden = f.id_orden
       LEFT JOIN vehiculos v ON v.id_vehiculo = o.id_vehiculo
      LEFT JOIN clientes c ON c.id_cliente = COALESCE(v.id_cliente, f.id_cliente)
       LEFT JOIN usuarios u ON u.id_usuario = f.id_administrador
       WHERE f.id_factura = ?`,
      [idFactura],
    );

    if (!factura) {
      response.status = 404;
      response.body = { success: false, message: "Factura no encontrada" };
      return;
    }

    // Repuestos utilizados en la orden
    let repuestos: any[] = [];
    if (factura.id_orden) {
      repuestos = await conexion.query(
        `SELECT ord.id_repuesto, ord.cantidad, ord.precio_usado,
                (ord.cantidad * ord.precio_usado) as subtotal,
                r.nombre, r.referencia, r.categoria
         FROM ordenrepuestos ord
         INNER JOIN repuestos r ON r.id_repuesto = ord.id_repuesto
         WHERE ord.id_orden = ?`,
        [factura.id_orden],
      );
    }

    const productosCompra = await conexion.query(
      `SELECT d.id_repuesto, d.cantidad, d.precio_unitario AS precio_usado,
              d.subtotal, r.nombre, r.referencia, r.categoria
       FROM factura_detalles d
       INNER JOIN repuestos r ON r.id_repuesto = d.id_repuesto
       WHERE d.id_factura = ?`,
      [idFactura],
    );

    response.status = 200;
    response.body = {
      success: true,
      data: {
        ...factura,
        repuestos,
        productosCompra,
      },
    };
  } catch (error) {
    console.error("[GET FACTURA ID] Error:", error);
    response.status = 500;
    response.body = {
      success: false,
      message: error instanceof Error ? error.message : "Error al obtener factura",
    };
  }
};

// GET /api/facturas/ordenes-disponibles — Órdenes que no tienen factura emitida
export const GetOrdenesParaFacturar = async (ctx: Context) => {
  const { response } = ctx;

  try {
    const ordenes = await conexion.query(`
      SELECT o.id_orden, o.estado, o.tipo_servicio, o.descripcion_problema,
             v.placa, v.marca, v.modelo,
             c.id_cliente, c.nombre_completo as cliente_nombre, c.telefono as cliente_telefono
      FROM ordenestrabajo o
      INNER JOIN vehiculos v ON v.id_vehiculo = o.id_vehiculo
      INNER JOIN clientes c ON c.id_cliente = v.id_cliente
      LEFT JOIN facturas f ON f.id_orden = o.id_orden
      WHERE f.id_factura IS NULL OR f.estado_pago = 'Anulada'
      ORDER BY o.id_orden DESC
    `);

    response.status = 200;
    response.body = { success: true, data: ordenes };
  } catch (error) {
    console.error("[GET ORDENES PARA FACTURAR] Error:", error);
    response.status = 500;
    response.body = {
      success: false,
      message: error instanceof Error ? error.message : "Error al consultar órdenes disponibles",
    };
  }
};

// GET /api/facturas/repuestos-disponibles — Catálogo con stock reservable
export const GetRepuestosParaFacturar = async (ctx: Context) => {
  const { response } = ctx;

  try {
    const repuestos = await conexion.query(`
      SELECT id_repuesto, referencia, nombre, precio_unitario,
             stock_actual, stock_reservado
      FROM repuestos
      WHERE activo = 1
      ORDER BY nombre
    `);

    response.status = 200;
    response.body = { success: true, data: repuestos };
  } catch (error) {
    console.error("[GET REPUESTOS PARA FACTURAR] Error:", error);
    response.status = 500;
    response.body = {
      success: false,
      message: error instanceof Error ? error.message : "Error al consultar repuestos disponibles",
    };
  }
};

// POST /api/facturas — Emitir nueva factura
export const PostCrearFactura = async (ctx: Context) => {
  const { request, response } = ctx;
  const idAdmin = obtenerIdUsuario(ctx);

  try {
    const body = await request.body.json();
    if (esObjetoJson(body) && body.tipo === "repuestos") {
      await crearFacturaVentaRepuestos(ctx, body, idAdmin);
      return;
    }

    const idOrden = Number(body.id_orden);
    const subtotal = Number(body.subtotal);
    const iva = body.iva !== undefined ? Number(body.iva) : Math.round(subtotal * 0.19);
    const total = subtotal + iva;
    const metodoPago = body.metodo_pago ? String(body.metodo_pago).trim() : "Efectivo";
    const estadoPago = body.estado_pago ? String(body.estado_pago).trim() : "Pendiente";

    if (!Number.isInteger(idOrden) || idOrden <= 0) {
      response.status = 400;
      response.body = { success: false, message: "Debe seleccionar una orden de trabajo válida" };
      return;
    }

    if (isNaN(subtotal) || subtotal < 0) {
      response.status = 400;
      response.body = { success: false, message: "El subtotal debe ser un número válido mayor o igual a 0" };
      return;
    }

    // Verificar si la orden ya tiene factura activa
    const [facturaExistente] = await conexion.query(
      `SELECT id_factura, estado_pago FROM facturas WHERE id_orden = ? AND estado_pago <> 'Anulada'`,
      [idOrden],
    );

    if (facturaExistente) {
      response.status = 400;
      response.body = {
        success: false,
        message: `La orden #${idOrden} ya cuenta con la factura activa #${facturaExistente.id_factura}`,
      };
      return;
    }

    const fechaPago = estadoPago === "Pagada" ? new Date() : null;

    const res = await conexion.execute(
      `INSERT INTO facturas (
         id_orden, id_administrador, subtotal, iva, total,
         estado_pago, metodo_pago, fecha_emision, fecha_pago
       ) VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), ?)`,
      [idOrden, idAdmin, subtotal, iva, total, estadoPago, metodoPago, fechaPago],
    );

    const idFactura = Number(res.lastInsertId);

    response.status = 201;
    response.body = {
      success: true,
      message: `Factura #${idFactura} emitida exitosamente`,
      data: { id_factura: idFactura, total, estado_pago: estadoPago },
    };
  } catch (error) {
    console.error("[POST CREAR FACTURA] Error:", error);
    response.status = 500;
    response.body = {
      success: false,
      message: error instanceof Error ? error.message : "Error al emitir la factura",
    };
  }
};

// PUT /api/facturas/:id — Actualizar estado o método de pago
export const PutActualizarFactura = async (ctx: RouterContext<"/api/facturas/:id">) => {
  const { params, request, response } = ctx;
  const idFactura = Number(params.id);

  if (!Number.isInteger(idFactura) || idFactura <= 0) {
    response.status = 400;
    response.body = { success: false, message: "ID de factura inválido" };
    return;
  }

  try {
    const body = await request.body.json();
    const estadoPago = body.estado_pago ? String(body.estado_pago).trim() : null;
    const metodoPago = body.metodo_pago ? String(body.metodo_pago).trim() : null;
    const motivoAnulacion = body.motivo_anulacion ? String(body.motivo_anulacion).trim().slice(0, 300) : null;

    const [facturaActual] = await conexion.query(
      `SELECT id_factura, estado_pago FROM facturas WHERE id_factura = ?`,
      [idFactura],
    );

    if (!facturaActual) {
      response.status = 404;
      response.body = { success: false, message: "Factura no encontrada" };
      return;
    }

    const updates: string[] = [];
    const values: any[] = [];

    if (estadoPago) {
      updates.push("estado_pago = ?");
      values.push(estadoPago);

      if (estadoPago === "Pagada") {
        updates.push("fecha_pago = NOW()");
      } else if (estadoPago === "Pendiente") {
        updates.push("fecha_pago = NULL");
      }
    }

    if (metodoPago) {
      updates.push("metodo_pago = ?");
      values.push(metodoPago);
    }

    if (motivoAnulacion !== null) {
      updates.push("motivo_anulacion = ?");
      values.push(motivoAnulacion);
    }

    if (updates.length === 0) {
      response.status = 400;
      response.body = { success: false, message: "No se proporcionaron campos para actualizar" };
      return;
    }

    values.push(idFactura);
    await conexion.execute(
      `UPDATE facturas SET ${updates.join(", ")} WHERE id_factura = ?`,
      values,
    );

    response.status = 200;
    response.body = {
      success: true,
      message: `Factura #${idFactura} actualizada correctamente`,
    };
  } catch (error) {
    console.error("[PUT ACTUALIZAR FACTURA] Error:", error);
    response.status = 500;
    response.body = {
      success: false,
      message: error instanceof Error ? error.message : "Error al actualizar la factura",
    };
  }
};

// DELETE /api/facturas/:id/anular — Anular factura
export const DeleteAnularFactura = async (ctx: RouterContext<"/api/facturas/:id/anular">) => {
  const { params, request, response } = ctx;
  const idFactura = Number(params.id);

  if (!Number.isInteger(idFactura) || idFactura <= 0) {
    response.status = 400;
    response.body = { success: false, message: "ID de factura inválido" };
    return;
  }

  try {
    let motivo = "Anulada por administración";
    try {
      const body = await request.body.json();
      if (body.motivo && String(body.motivo).trim()) {
        motivo = String(body.motivo).trim().slice(0, 300);
      }
    } catch (_) {}

    const resultado = await conexion.transaction(async (conn) => {
      const facturas = await conn.query(
        `SELECT id_factura, id_orden, id_administrador, estado_pago
         FROM facturas
         WHERE id_factura = ?
         FOR UPDATE`,
        [idFactura],
      );
      const factura = Array.isArray(facturas) ? facturas[0] : undefined;
      if (!factura) return { noEncontrada: true };
      if (factura.estado_pago === "Anulada") return { yaAnulada: true };

      if (factura.id_orden === null && factura.id_administrador !== null) {
        const detallesResult = await conn.query(
          `SELECT d.id_repuesto, d.cantidad, r.stock_actual
           FROM factura_detalles d
           INNER JOIN repuestos r ON r.id_repuesto = d.id_repuesto
           WHERE d.id_factura = ?
           ORDER BY d.id_repuesto
           FOR UPDATE`,
          [idFactura],
        );
        const detalles = Array.isArray(detallesResult) ? detallesResult : [];
        const idAdmin = obtenerIdUsuario(ctx);

        for (const detalle of detalles) {
          const cantidad = Number(detalle.cantidad);
          const stockActual = Number(detalle.stock_actual);
          await conn.execute(
            `UPDATE repuestos SET stock_actual = stock_actual + ? WHERE id_repuesto = ?`,
            [cantidad, detalle.id_repuesto],
          );
          await conn.execute(
            `INSERT INTO movimientosinventario (
               id_repuesto, id_usuario, tipo_movimiento, cantidad,
               stock_anterior, stock_nuevo, motivo
             ) VALUES (?, ?, 'Entrada', ?, ?, ?, ?)`,
            [
              detalle.id_repuesto,
              idAdmin,
              cantidad,
              stockActual,
              stockActual + cantidad,
              `Anulación Factura #${idFactura}`,
            ],
          );
        }
      }

      await conn.execute(
        `UPDATE facturas
         SET estado_pago = 'Anulada', motivo_anulacion = ?
         WHERE id_factura = ?`,
        [motivo, idFactura],
      );
      return { anulada: true };
    });

    if ("noEncontrada" in resultado) {
      response.status = 404;
      response.body = { success: false, message: "Factura no encontrada" };
      return;
    }

    response.status = 200;
    response.body = {
      success: true,
      message: "yaAnulada" in resultado
        ? `La factura #${idFactura} ya estaba anulada`
        : `Factura #${idFactura} anulada con éxito`,
    };
  } catch (error) {
    console.error("[DELETE ANULAR FACTURA] Error:", error);
    response.status = 500;
    response.body = {
      success: false,
      message: error instanceof Error ? error.message : "Error al anular la factura",
    };
  }
};

