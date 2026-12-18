import "dotenv/config";

import assert from "node:assert/strict";
import { drizzle } from "drizzle-orm/node-postgres";

import {
  checkPostgresAndPostGis,
  closePool,
  connectors,
  listings,
  merchantBranches,
  merchants,
  postgisSql,
  productRelations,
  products,
  schema,
  shippingOptions,
  sources,
  volumePriceTiers,
  withTransaction,
} from "@/modules/db";

import { optimizeShoppingList } from "./index";

async function runPhase4Verification(): Promise<void> {
  console.log("[phase4:verify] Iniciando verificación end-to-end de Fase 4...");

  const health = await checkPostgresAndPostGis();
  console.log(
    `[OK] Base PostgreSQL + PostGIS operativa (${health.postgisVersion}).`
  );

  await withTransaction(
    async (client) => {
      const txDb = drizzle(client, { schema });

      const [connector] = await txDb
        .insert(connectors)
        .values({
          key: "phase4-verify-connector",
          name: "Conector Verificación Fase 4",
          version: "1.0.0",
          protocol: "structured_feed",
        })
        .returning();

      const [source] = await txDb
        .insert(sources)
        .values({
          connectorId: connector.id,
          name: "Fuente Verificación Fase 4",
          sourceType: "verify_tx",
          config: {},
        })
        .returning();

      // 3 comercios:
      // - Store A (clasificado, CABA Centro): cubre 3/3 líneas pero caro + envío publicado $2000
      // - Store B (pendiente_clasificacion, Caballito): cubre Arroz (con escala volumen qty>=5) + Leche ('desconocido'),
      //   Aceite está 'no_disponible', tiene sustituto equivalente para Aceite; envío gratis confirmado
      // - Store C (mayorista, CABA): cubre 2/3 líneas, envío 'no_informado' (subtotal bajo, nunca $0)
      const [storeA] = await txDb
        .insert(merchants)
        .values({
          sourceId: source.id,
          name: "Supermercado Completo A",
          establishmentType: "supermercado",
          classificationStatus: "clasificado",
          classificationConfidence: "0.9000",
          rawData: { verify: true },
        })
        .returning();

      const [storeB] = await txDb
        .insert(merchants)
        .values({
          sourceId: source.id,
          name: "Comercial Sin Rubro B",
          establishmentType: null,
          classificationStatus: "pendiente_clasificacion",
          classificationConfidence: null,
          rawData: { verify: true },
        })
        .returning();

      const [storeC] = await txDb
        .insert(merchants)
        .values({
          sourceId: source.id,
          name: "Mayorista Sin Tarifa Envio C",
          establishmentType: "mayorista",
          classificationStatus: "clasificado",
          classificationConfidence: "0.9100",
          rawData: { verify: true },
        })
        .returning();

      const [branchA] = await txDb
        .insert(merchantBranches)
        .values({
          merchantId: storeA.id,
          name: "Sucursal Centro",
          locality: "San Nicolás",
          province: "CABA",
          location: postgisSql.makePoint4326(-58.3816, -34.6037) as unknown as {
            x: number;
            y: number;
          },
        })
        .returning();

      const [branchB] = await txDb
        .insert(merchantBranches)
        .values({
          merchantId: storeB.id,
          name: "Sucursal Caballito",
          locality: "Caballito",
          province: "CABA",
          location: postgisSql.makePoint4326(-58.4362, -34.6186) as unknown as {
            x: number;
            y: number;
          },
        })
        .returning();

      const [branchC] = await txDb
        .insert(merchantBranches)
        .values({
          merchantId: storeC.id,
          name: "Sucursal La Plata",
          locality: "La Plata",
          province: "Buenos Aires",
          location: postgisSql.makePoint4326(-57.9545, -34.9214) as unknown as {
            x: number;
            y: number;
          },
        })
        .returning();

      // Productos normalizados
      const [pArroz] = await txDb
        .insert(products)
        .values({
          name: "Arroz Largo Fino",
          category: "Almacen",
          productType: "Arroz",
          brand: "Gallo",
          presentationUnit: "kg",
          quantity: "1",
          attributes: { sin_tacc: true },
        })
        .returning();

      const [pLeche] = await txDb
        .insert(products)
        .values({
          name: "Leche Entera Larga Vida",
          category: "Lacteos",
          productType: "Leche",
          brand: "Serenisima",
          presentationUnit: "l",
          quantity: "1",
          attributes: { entera: true },
        })
        .returning();

      const [pAceite] = await txDb
        .insert(products)
        .values({
          name: "Aceite de Girasol",
          category: "Almacen",
          productType: "Aceite",
          brand: "Natura",
          presentationUnit: "ml",
          quantity: "900",
          attributes: { girasol: true },
        })
        .returning();

      const [pAceiteEq] = await txDb
        .insert(products)
        .values({
          name: "Aceite de Girasol Puro",
          category: "Almacen",
          productType: "Aceite",
          brand: "Cocinero",
          presentationUnit: "ml",
          quantity: "900",
          attributes: { girasol: true },
        })
        .returning();

      const [pAceiteAlt] = await txDb
        .insert(products)
        .values({
          name: "Aceite de Girasol Familiar",
          category: "Almacen",
          productType: "Aceite",
          brand: "Cañuelas",
          presentationUnit: "l",
          quantity: "1.5",
          attributes: { girasol: true },
        })
        .returning();

      // Producto con atributo imprescindible faltante (NO debe sugerirse para pAceite)
      const [pAceiteSinAttr] = await txDb
        .insert(products)
        .values({
          name: "Aceite Mezcla Genérico",
          category: "Almacen",
          productType: "Aceite",
          brand: "X",
          presentationUnit: "ml",
          quantity: "900",
          attributes: {},
        })
        .returning();

      await txDb.insert(productRelations).values([
        {
          productId: pAceite.id,
          relatedProductId: pAceiteEq.id,
          relationType: "equivalente",
          notes: "Mismo girasol 900 ml",
        },
        {
          productId: pAceite.id,
          relatedProductId: pAceiteAlt.id,
          relationType: "alternativa",
          notes: "Envase familiar 1.5 L",
        },
      ]);

      const now = new Date();

      // Store A: 3/3 líneas disponibles, más caro + envío $2000
      await txDb.insert(listings).values([
        {
          merchantId: storeA.id,
          merchantBranchId: branchA.id,
          sourceId: source.id,
          productId: pArroz.id,
          rawTitle: "Arroz Largo Fino Gallo 1 kg",
          unitPrice: "2000.00",
          origen: "real",
          verificacion: "verificado",
          availabilityStatus: "disponible",
          observedAt: now,
        },
        {
          merchantId: storeA.id,
          merchantBranchId: branchA.id,
          sourceId: source.id,
          productId: pLeche.id,
          rawTitle: "Leche Entera Larga Vida Serenisima 1 l",
          unitPrice: "1800.00",
          origen: "real",
          verificacion: "verificado",
          availabilityStatus: "disponible",
          observedAt: now,
        },
        {
          merchantId: storeA.id,
          merchantBranchId: branchA.id,
          sourceId: source.id,
          productId: pAceite.id,
          rawTitle: "Aceite de Girasol Natura 900 ml",
          unitPrice: "2400.00",
          origen: "real",
          verificacion: "verificado",
          availabilityStatus: "disponible",
          observedAt: now,
        },
      ]);

      // Store B (pendiente_clasificacion): Arroz con escala qty>=5 ($1400 vs $1700), Leche con disponibilidad 'desconocido',
      // Aceite original 'no_disponible', más sustitutos equivalente + alternativa + sin atributo imprescindible
      const [listingBArroz] = await txDb
        .insert(listings)
        .values({
          merchantId: storeB.id,
          merchantBranchId: branchB.id,
          sourceId: source.id,
          productId: pArroz.id,
          rawTitle: "Arroz Largo Fino Gallo 1 kg",
          unitPrice: "1700.00",
          origen: "real",
          verificacion: "verificado",
          availabilityStatus: "disponible",
          observedAt: now,
        })
        .returning();

      await txDb.insert(volumePriceTiers).values({
        listingId: listingBArroz.id,
        minQuantity: 5,
        maxQuantity: 10,
        unitPrice: "1400.00",
      });

      await txDb.insert(listings).values([
        {
          merchantId: storeB.id,
          merchantBranchId: branchB.id,
          sourceId: source.id,
          productId: pLeche.id,
          rawTitle: "Leche Entera Larga Vida Serenisima 1 l",
          unitPrice: "1500.00",
          origen: "real",
          verificacion: "no_verificado",
          availabilityStatus: "desconocido",
          observedAt: now,
        },
        {
          merchantId: storeB.id,
          merchantBranchId: branchB.id,
          sourceId: source.id,
          productId: pAceite.id,
          rawTitle: "Aceite de Girasol Natura 900 ml",
          unitPrice: "2100.00",
          origen: "real",
          verificacion: "verificado",
          availabilityStatus: "no_disponible",
          observedAt: now,
        },
      ]);

      const [listingBAceiteEq] = await txDb
        .insert(listings)
        .values({
          merchantId: storeB.id,
          merchantBranchId: branchB.id,
          sourceId: source.id,
          productId: pAceiteEq.id,
          rawTitle: "Aceite de Girasol Puro Cocinero 900 ml",
          unitPrice: "1950.00",
          origen: "real",
          verificacion: "verificado",
          availabilityStatus: "disponible",
          observedAt: now,
        })
        .returning();

      await txDb.insert(listings).values([
        {
          merchantId: storeB.id,
          merchantBranchId: branchB.id,
          sourceId: source.id,
          productId: pAceiteAlt.id,
          rawTitle: "Aceite de Girasol Familiar Cañuelas 1.5 l",
          unitPrice: "2900.00",
          origen: "real",
          verificacion: "no_verificado",
          availabilityStatus: "disponible",
          observedAt: now,
        },
        {
          merchantId: storeB.id,
          merchantBranchId: branchB.id,
          sourceId: source.id,
          productId: pAceiteSinAttr.id,
          rawTitle: "Aceite Mezcla Genérico 900 ml",
          unitPrice: "1500.00",
          origen: "real",
          verificacion: "no_verificado",
          availabilityStatus: "disponible",
          observedAt: now,
        },
        // Listing origen='prueba' ultra barato que DEBE quedar excluido por defecto
        {
          merchantId: storeB.id,
          merchantBranchId: branchB.id,
          sourceId: source.id,
          productId: pAceite.id,
          rawTitle: "Aceite de Girasol Natura 900 ml SOLO PRUEBA",
          unitPrice: "10.00",
          origen: "prueba",
          verificacion: "verificado",
          availabilityStatus: "disponible",
          observedAt: now,
        },
      ]);

      // Store C (La Plata, envío no_informado): cubre 3/3 más barato en subtotal, pero envío 'no_informado'
      await txDb.insert(listings).values([
        {
          merchantId: storeC.id,
          merchantBranchId: branchC.id,
          sourceId: source.id,
          productId: pArroz.id,
          rawTitle: "Arroz Largo Fino Gallo 1 kg",
          unitPrice: "1500.00",
          origen: "real",
          verificacion: "verificado",
          availabilityStatus: "disponible",
          observedAt: now,
        },
        {
          merchantId: storeC.id,
          merchantBranchId: branchC.id,
          sourceId: source.id,
          productId: pLeche.id,
          rawTitle: "Leche Entera Larga Vida Serenisima 1 l",
          unitPrice: "1400.00",
          origen: "real",
          verificacion: "verificado",
          availabilityStatus: "disponible",
          observedAt: now,
        },
        {
          merchantId: storeC.id,
          merchantBranchId: branchC.id,
          sourceId: source.id,
          productId: pAceite.id,
          rawTitle: "Aceite de Girasol Natura 900 ml",
          unitPrice: "1900.00",
          origen: "real",
          verificacion: "verificado",
          availabilityStatus: "disponible",
          observedAt: now,
        },
      ]);

      await txDb.insert(shippingOptions).values([
        {
          merchantId: storeA.id,
          modality: "envio",
          costType: "tarifa_publicada",
          cost: "2000.00",
        },
        {
          merchantId: storeB.id,
          modality: "envio",
          costType: "envio_gratis_confirmado",
          cost: "0.00",
        },
        {
          merchantId: storeC.id,
          modality: "envio",
          costType: "no_informado",
          cost: null,
        },
      ]);

      // Lista de 3 líneas: 5 arroz + 1 leche + 2 aceites
      const requestItems = [
        { lineId: "l-arroz", query: "Arroz Largo Fino 1 kg", quantity: 5, productId: pArroz.id },
        { lineId: "l-leche", query: "Leche Entera 1 l", quantity: 1, productId: pLeche.id },
        { lineId: "l-aceite", query: "Aceite de Girasol 900 ml", quantity: 2, productId: pAceite.id },
      ];

      // 1. Sin autorizar sustituciones:
      //    - Store B cubre 2/3 líneas = 66.67% (aceite es 'no_disponible' y el de 'prueba' está excluido!)
      //    - Store A cubre 3/3 = 100% con envío confirmado ($10000+$1800+$4800+$2000 = $18600)
      //    - Store C cubre 3/3 con subtotal menor ($7500+$1400+$3800 = $12700), pero envío 'no_informado' (nunca $0!)
      const resNoSubs = await optimizeShoppingList(txDb, {
        items: requestItems,
        deliveryMode: "envio",
        minCoveragePct: 90,
        maxStores: 1,
      });

      assert.equal(resNoSubs.appliedOrigin, "real");
      assert.equal(resNoSubs.bestCostOption?.merchantId, storeA.id);
      assert.equal(resNoSubs.bestCostOption?.confirmedTotalCost, 18_600);
      assert.ok(
        resNoSubs.comparisonWarning?.includes("No informado"),
        "Debe advertir que Store C tiene menor subtotal pero envío 'no_informado'."
      );

      const evalStoreB = resNoSubs.evaluatedStores.find(
        (s) => s.merchantId === storeB.id
      );
      assert.ok(evalStoreB);
      assert.equal(evalStoreB.classificationStatus, "pendiente_clasificacion");
      assert.equal(evalStoreB.coveredLinesCount, 2);
      assert.equal(evalStoreB.totalLinesCount, 3);
      assert.equal(evalStoreB.lineCoveragePct, 66.67);
      // Verificar escala mayorista en Store B (5 arroces * $1400 = $7000)
      const arrozLineB = evalStoreB.coveredLines.find((l) => l.lineId === "l-arroz");
      assert.equal(arrozLineB?.appliedUnitPrice, 1400);
      assert.equal(arrozLineB?.lineSubtotal, 7000);
      assert.equal(arrozLineB?.appliedVolumeTier?.savingsTotalArs, 1500);
      // Verificar disponibilidad 'desconocido' preservada en Leche
      const lecheLineB = evalStoreB.coveredLines.find((l) => l.lineId === "l-leche");
      assert.equal(lecheLineB?.availabilityStatus, "desconocido");
      // Verificar Aceite faltante por 'no_disponible'
      assert.equal(evalStoreB.missingLines[0]?.reason, "no_disponible");

      // Verificar candidatos de sustitución separados en equivalentes y alternativas (y sin atributo imprescindible excluido)
      assert.equal(resNoSubs.substitutionCandidates.equivalentes.length, 1);
      assert.equal(
        resNoSubs.substitutionCandidates.equivalentes[0].candidateListingId,
        listingBAceiteEq.id
      );
      assert.equal(resNoSubs.substitutionCandidates.alternativas.length, 1);
      assert.ok(
        ![
          ...resNoSubs.substitutionCandidates.equivalentes,
          ...resNoSubs.substitutionCandidates.alternativas,
        ].some((c) => c.candidateProductId === pAceiteSinAttr.id),
        "Un producto sin el atributo imprescindible girasol=true no debe sugerirse."
      );
      console.log(
        "[OK] 1. Cobertura por líneas (2/3=66.67%), escalas por volumen (qty=5), disponibilidad 3 estados, envío no_informado y exclusión de origen='prueba' verificados."
      );

      // 2. Con autorización explícita del equivalente en Store B:
      //    Store B pasa a cubrir 3/3 = 100% con envío gratis confirmado: $7000 + $1500 + (2 * $1950) + $0 = $12400 -> gana bestCostOption!
      const resWithSub = await optimizeShoppingList(txDb, {
        items: requestItems,
        deliveryMode: "envio",
        minCoveragePct: 90,
        maxStores: 1,
        approvedSubstitutions: [
          {
            lineId: "l-aceite",
            listingId: listingBAceiteEq.id,
            productId: pAceiteEq.id,
            matchKind: "equivalente",
          },
        ],
      });

      assert.equal(resWithSub.bestCostOption?.merchantId, storeB.id);
      assert.equal(resWithSub.bestCostOption?.lineCoveragePct, 100);
      assert.equal(resWithSub.bestCostOption?.confirmedTotalCost, 12_400);
      const aceiteSubLine = resWithSub.bestCostOption?.coveredLines.find(
        (l) => l.lineId === "l-aceite"
      );
      assert.equal(aceiteSubLine?.matchKind, "equivalente");
      console.log(
        "[OK] 2. Sustitución explícitamente autorizada en Store B (pendiente_clasificacion) eleva cobertura a 100%, respeta etiqueta 'equivalente' y gana por costo confirmado ($12.400)."
      );

      // 3. Presupuesto máximo estricto ($10.000) -> bloquea todas las opciones con blockingDiagnostics sin relajar
      const resBudgetBlocked = await optimizeShoppingList(txDb, {
        items: requestItems,
        deliveryMode: "envio",
        minCoveragePct: 90,
        maxStores: 1,
        budget: { mode: "presupuesto_maximo", amountArs: 10_000 },
      });
      assert.equal(resBudgetBlocked.bestCostOption, null);
      assert.equal(resBudgetBlocked.blockingDiagnostics[0]?.code, "budget_exceeded");

      // 4. Radio PostGIS presencial 15 km desde Obelisco excluye Store C (La Plata ~53 km)
      const resNearCaba = await optimizeShoppingList(txDb, {
        items: requestItems,
        deliveryMode: "envio",
        minCoveragePct: 90,
        maxStores: 1,
        filters: {
          location: { lat: -34.6037, lng: -58.3816, radiusKm: 15 },
        },
      });
      assert.ok(
        resNearCaba.evaluatedStores.every((s) => s.merchantId !== storeC.id),
        "Store C (La Plata ~53 km) debe quedar excluido por radio presencial de 15 km."
      );
      console.log(
        "[OK] 3. Presupuesto máximo con blockingDiagnostics y filtro PostGIS presencial (15 km) verificados."
      );
    },
    { rollbackOnSuccess: true }
  );

  console.log(
    "[phase4:verify] Todas las verificaciones end-to-end de Fase 4 pasaron (transacción revertida sin datos residuales)."
  );
}

runPhase4Verification()
  .catch((error: unknown) => {
    console.error("[phase4:verify] Falló la verificación de Fase 4:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });
