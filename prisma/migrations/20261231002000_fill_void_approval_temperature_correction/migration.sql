-- Q8 (COM-002): a client fill void above the policy amount waits for a second person.
ALTER TABLE "client_fuel_orders" ADD COLUMN "voidRequestedAt" TIMESTAMP(3);
ALTER TABLE "client_fuel_orders" ADD COLUMN "voidRequestedById" TEXT;
ALTER TABLE "client_fuel_orders" ADD COLUMN "voidRequestReason" TEXT;

-- Q24 (INV-001): optional temperature and density on the loading ticket and the discharge dip (ASTM 54B correction to 15 °C).
ALTER TABLE "waybills" ADD COLUMN "loadingTemperatureC" DECIMAL(5,2);
ALTER TABLE "waybills" ADD COLUMN "density15" DECIMAL(6,1);
ALTER TABLE "waybill_dippings" ADD COLUMN "temperatureC" DECIMAL(5,2);
ALTER TABLE "waybill_dippings" ADD COLUMN "density15" DECIMAL(6,1);
